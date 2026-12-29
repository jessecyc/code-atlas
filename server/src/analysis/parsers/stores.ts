/**
 * Post-pass for calls that reach a database or an outside service through its own library. The call says what is done,
 * the import says to whom: `stripe.customers.create()` counts when `stripe` was made from the "stripe" package, in
 * whichever file of the project that happened.
 */
import type { ParsedDataAccess, ParsedHttpCall } from '@codeatlas/shared';
import { resourceForServicePackage } from '../resources.js';
import type { Project, ProjectFile } from './callers.js';
import type { CallMeta, StoreSite } from './linkTypes.js';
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
  for (const file of project.files) {
    const { pf, link } = file;
    if (link.lang === 'other') continue;
    const found: ParsedHttpCall[] = [];
    for (const meta of link.calls) {
      const { callee, line } = meta.call;
      if (meta.external || meta.paramRoot || meta.call.resolvedSymbolId) continue;
      const name = callee.slice(callee.lastIndexOf('.') + 1);
      if (STAYS_HERE.test(name)) continue;
      const service = serviceOf(project, file, meta, callee, name);
      if (!service) continue;
      meta.external = true;
      if (!found.some((h) => h.line === line && h.service === service)) found.push({ method: null, url: null, line, via: callee, fromSymbolId: meta.scope?.id ?? null, service });
    }
    if (found.length) pf.httpCalls = [...pf.httpCalls, ...found].sort((a, b) => a.line - b.line);
  }
}

function serviceOf(project: Project, file: ProjectFile, meta: CallMeta, callee: string, name: string): string | null {
  const member = callee.includes('.');
  // only names that lead to an import can belong to a package
  const origin = project.packageOf(file.link, member ? callee.slice(0, callee.lastIndexOf('.')) : callee, meta.scope);
  if (!origin) return null;
  const service = resourceForServicePackage(file.link.lang === 'js' ? (jsPackageName(origin.module) ?? origin.module) : origin.module.split('.')[0]) ?? resourceForServicePackage(origin.module);
  if (!service || service.kind !== 'external' || NOT_WORTH_A_STEP.has(service.id)) return null;
  if (service.id === 'ext:supabase') return SUPABASE_PARTS.test(callee) ? service.name : null;
  if (service.id === 'ext:firebase') return FIREBASE_ASKS.test(member ? name : origin.imported) ? service.name : null;
  if (!member) return null;
  // stripe.Charge.create(...) on the package itself; nodemailer.createTransport(...) only prepares
  return origin.direct && callee.split('.').length < 3 && !SENDS.test(name) ? null : service.name;
}
