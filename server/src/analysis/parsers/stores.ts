/**
 * Post-pass for calls that reach a database or an outside service through its own library. The call says what is done,
 * the import says to whom: `stripe.customers.create()` counts when `stripe` was made from the "stripe" package, in
 * whichever file of the project that happened.
 */
import type { ParsedDataAccess, ParsedHttpCall, SymbolInfo } from '@codeatlas/shared';
import { resourceForServicePackage } from '../resources.js';
import type { PackageOrigin, Project, ProjectFile } from './callers.js';
import type { CallMeta, FileLink, StoreSite } from './linkTypes.js';
import { jsPackageName } from './resolve.js';

const LIBRARY: Record<StoreSite['via'], RegExp> = {
  supabase: /^@supabase\//,
  drizzle: /^drizzle-orm(\/|$)/,
  mongodb: /^mongodb$/,
  firestore: /^@?firebase(-admin)?(\/|$)|^@google-cloud\/firestore$/,
  prisma: /^@prisma\/client(\/|$)/,
};

export function settleStores(project: Project): void {
  const usesPrisma = project.files.some(({ pf }) => pf.path.endsWith('.prisma') || pf.imports.some((i) => i.packageName === '@prisma/client'));
  for (const file of project.files) {
    const { pf, link } = file;
    if (!link.storeSites.length) continue;
    for (const site of link.storeSites) {
      if (!site.sure && !isFrom(project, file, site) && !(usesPrisma && isHandedInPrisma(site))) continue;
      // one that was recognised by its name already
      if (pf.dataAccess.some((d) => d.line === site.line && d.via === site.via && d.target === site.target)) continue;
      const fact: ParsedDataAccess = { kind: site.kind, target: site.target, statement: `${site.target ?? site.client}.${site.operation}`, line: site.line, via: site.via, fromSymbolId: site.scope?.id ?? null };
      pf.dataAccess.push(fact);
      markRecognised(link.calls, site.line, (callee) => callee === site.callee || site.callee.startsWith(callee));
    }
    pf.dataAccess.sort((a, b) => a.line - b.line);
  }
}

function isFrom(project: Project, { link }: ProjectFile, site: StoreSite): boolean {
  const origin = project.packageOf(link, site.client, site.scope);
  return !!origin && (LIBRARY[site.via].test(origin.module) || (site.via === 'prisma' && origin.imported === 'PrismaClient'));
}

/** `ctx.db.post.findMany()` in a project with Prisma: the client came in as an argument */
const isHandedInPrisma = (site: StoreSite): boolean => site.via === 'prisma' && /(^|\.)(prisma|db|tx)$/.test(site.client);

function markRecognised(calls: CallMeta[], line: number, is: (callee: string) => boolean): void {
  for (const c of calls) if (c.call.line === line && is(c.call.callee)) c.external = true;
}

// ---------------------------------------------------------------------------------------------------------------
// services
// ---------------------------------------------------------------------------------------------------------------

/** preparing a client, listening and checking a signature stay on this computer */
const STAYS_HERE = /^(on|once|off|use|with\w*|set\w+|close|end|destroy|toString|then|catch|constructEvent\w*|generateTestHeader\w*|getPublicUrl|generate_presigned_\w+|get_paginator|get_waiter|onAuthStateChange|getSession|parse\w*|Table|Bucket|Object|login|starttls|ehlo|quit|connect)$/;
/** a call on the package itself is a request only when it says so: sgMail.send(...), not nodemailer.createTransport(...) */
const SENDS = /^(send\w*|upload\w*|publish\w*|invoke\w*|sync_detailed)$/i;
const NOT_WORTH_A_STEP = new Set(['ext:sentry', 'ext:huggingface', 'ext:discord', 'ext:yahoo-finance']);
/** parts of Supabase that are not its database */
const SUPABASE_PARTS = /\.(auth|storage|functions)\b|\.rpc$/;
/** functions of firebase/auth, firebase/storage and firebase/functions that ask Firebase */
const FIREBASE_ASKS = /^(signIn(?!WithRedirectResult)\w+|signOut|createUser\w*|send\w+|update(Profile|Email|Password)|deleteUser|upload\w*|getDownloadURL|deleteObject|listAll|list|verifyIdToken|getUser\w*|setCustomUserClaims)$/;

export function settleServices(project: Project): void {
  // finding out where an object comes from takes time, and most projects ask only one or two services, if any
  if (!project.files.some(({ pf, link }) => pf.imports.some((i) => serviceOfPackage(link, i.specifier)))) return;
  for (const file of project.files) {
    const { pf, link } = file;
    if (link.lang === 'other') continue;
    const found: ParsedHttpCall[] = [];
    const origins = new Map<string, PackageOrigin | null>();
    const originOf = (expr: string, scope: SymbolInfo | null): PackageOrigin | null => {
      const key = `${scope?.id ?? ''} ${expr}`;
      if (!origins.has(key)) origins.set(key, project.packageOf(link, expr, scope));
      return origins.get(key) ?? null;
    };
    for (const meta of link.calls) {
      const { callee, line } = meta.call;
      if (meta.external || meta.paramRoot || meta.call.resolvedSymbolId) continue;
      const name = callee.slice(callee.lastIndexOf('.') + 1);
      if (STAYS_HERE.test(name)) continue;
      const service = serviceOf(link, originOf, meta, callee, name);
      if (!service) continue;
      meta.external = true;
      if (!found.some((h) => h.line === line && h.service === service)) found.push({ method: null, url: null, line, via: callee, fromSymbolId: meta.scope?.id ?? null, service });
    }
    if (found.length) pf.httpCalls = [...pf.httpCalls, ...found].sort((a, b) => a.line - b.line);
  }
}

/** the outside service behind a package: "@sendgrid/mail", or "google.cloud.storage" in Python */
function serviceOfPackage(link: FileLink, module: string): ReturnType<typeof resourceForServicePackage> {
  const service = resourceForServicePackage(link.lang === 'js' ? (jsPackageName(module) ?? module) : module.split('.')[0]) ?? resourceForServicePackage(module);
  return service?.kind === 'external' && !NOT_WORTH_A_STEP.has(service.id) ? service : null;
}

function serviceOf(link: FileLink, originOf: (expr: string, scope: SymbolInfo | null) => PackageOrigin | null, meta: CallMeta, callee: string, name: string): string | null {
  const member = callee.includes('.');
  // only names that lead to an import can belong to a package
  const origin = originOf(member ? callee.slice(0, callee.lastIndexOf('.')) : callee, meta.scope);
  const service = origin && serviceOfPackage(link, origin.module);
  if (!service) return null;
  if (service.id === 'ext:supabase') return SUPABASE_PARTS.test(callee) ? service.name : null;
  if (service.id === 'ext:firebase') return FIREBASE_ASKS.test(member ? name : origin.imported) ? service.name : null;
  if (!member) return null;
  // stripe.Charge.create(...) on the package itself; nodemailer.createTransport(...) only prepares
  return origin.direct && callee.split('.').length < 3 && !SENDS.test(name) ? null : service.name;
}
