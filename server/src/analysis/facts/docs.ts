/**
 * Four literal comparisons between the documents and the files. Each one is about something a document spells out
 * exactly (a command, a link, an address, a setting); what a document merely talks about is never judged.
 */
import type { FactRef, SettingFact } from '@codeatlas/shared';
import { folderOf, nameOf, type FactsContext } from './context.js';
import { documentedCommands } from './commands.js';
import { cleanPath } from './places.js';
import { sameAddress, type Server } from './servers.js';
import { templateMentions } from './settings.js';

export interface DocFinding {
  what: string;
  ref: FactRef;
}
export interface DocFindings {
  commands: DocFinding[];
  links: DocFinding[];
  addresses: DocFinding[];
  settings: DocFinding[];
  /** how many of each were compared, for "all of them are right" */
  compared: { commands: number; links: number };
}

/** diaries and plans describe how things were or may become */
const HISTORY = /(^|\/)(changelog|history|progress|plan|todo|roadmap|releases?|migration|upgrading|decisions?|adr)[^/]*\.mdx?$|(^|\/)(adr|rfcs?|archive|results|research|reports?)\//i;

export function compareDocuments(ctx: FactsContext, settings: SettingFact[], servers: Server[], allAddressesKnown: boolean): DocFindings {
  const documents = ctx.paths.filter((p) => /\.mdx?$/i.test(p) && ctx.contents.has(p) && ctx.isOwn(p) && !ctx.isTest(p) && !HISTORY.test(p));
  const out: DocFindings = { commands: [], links: [], addresses: [], settings: [], compared: { commands: 0, links: 0 } };
  for (const path of documents) {
    compareCommands(ctx, path, out);
    compareLinks(ctx, path, out);
    if (allAddressesKnown && servers.length) compareAddresses(ctx, path, servers, out);
  }
  out.settings = unknownSettings(ctx, documents, settings);
  return out;
}

function scriptNames(ctx: FactsContext, file: RegExp): Set<string> {
  return new Set(ctx.manifests.filter((m) => file.test(nameOf(m.path))).flatMap((m) => m.scripts.map((s) => s.name)));
}

function compareCommands(ctx: FactsContext, path: string, out: DocFindings): void {
  const npm = scriptNames(ctx, /^package\.json$/);
  const make = scriptNames(ctx, /^(GNU)?makefile$/i);
  for (const { command, line } of documentedCommands(ctx, path)) {
    const m = /^(npm run|make) ([\w:.-]+)/.exec(command);
    const known = m?.[1] === 'make' ? make : npm;
    if (!m || !known.size) continue;
    out.compared.commands++;
    if (!known.has(m[2])) out.commands.push({ what: `${m[1]} ${m[2]}`, ref: { path, line } });
  }
}

function compareLinks(ctx: FactsContext, path: string, out: DocFindings): void {
  // files left out on import would make every link to them look broken
  if (ctx.input.snapshot.truncated) return;
  let inBlock = false;
  ctx.lines(path).forEach((text, i) => {
    if (/^\s*(```|~~~)/.test(text)) inBlock = !inBlock;
    if (inBlock) return;
    for (const m of text.replace(/`[^`]*`/g, '').matchAll(/\]\(<?(?![a-z][a-z0-9+.-]*:|#|\/\/)([^)>#\s]+)(?:#[^)\s>]*)?>?(?:\s+["'][^"']*["'])?\)/gi)) {
      const target = targetOf(path, m[1]);
      if (target === null) continue;
      out.compared.links++;
      if (!exists(ctx, target)) out.links.push({ what: m[1], ref: { path, line: i + 1 } });
    }
  });
}

/** null when the link leaves the project or holds a blank that a person fills in */
function targetOf(document: string, link: string): string | null {
  if (/[<{$*]/.test(link)) return null;
  let decoded = link.replace(/\?.*$/, '');
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // a lone % is part of the name
  }
  const path = cleanPath(decoded.startsWith('/') ? decoded : `${folderOf(document)}/${decoded}`);
  return path.startsWith('..') || path === '' ? null : path;
}

function exists(ctx: FactsContext, path: string): boolean {
  if (ctx.files.has(path) || ctx.files.has(`${path}/`)) return true;
  return ctx.paths.some((p) => p.startsWith(`${path}/`) || (p.endsWith('/') && path.startsWith(p)));
}

function compareAddresses(ctx: FactsContext, path: string, servers: Server[], out: DocFindings): void {
  const routes = servers.flatMap((s) => s.routes.map((r) => ({ method: r.method, parts: sameAddress(r.path).split('/') })));
  const firstWords = new Set(routes.map((r) => firstWord(r.parts)));
  ctx.lines(path).forEach((text, i) => {
    for (const m of text.matchAll(/\b(GET|POST|PUT|PATCH|DELETE)\s+`?(\/[\w{}:/.<>-]+)/g)) {
      const parts = sameAddress(m[2].replace(/[.,:]+$/, '')).split('/');
      // an address that shares nothing with this server may belong to someone else's
      if (!firstWords.has(firstWord(parts))) continue;
      const answered = routes.some((r) => (r.method === m[1] || r.method === 'ALL') && r.parts.length === parts.length && r.parts.every((p, k) => p === parts[k] || p === '{}' || parts[k] === '{}'));
      if (!answered) out.addresses.push({ what: `${m[1]} ${m[2].replace(/[.,:]+$/, '')}`, ref: { path, line: i + 1 } });
    }
  });
}

/** "/api/v1/notes/{}" -> "notes" */
const firstWord = (parts: string[]): string => parts.find((p) => p && p !== '{}' && !/^(api|v\d+)$/.test(p)) ?? '';

/** names a document explains as settings although no other file of the project contains them */
function unknownSettings(ctx: FactsContext, documents: string[], settings: SettingFact[]): DocFinding[] {
  const known = new Set(settings.flatMap((s) => [s.name, ...s.aliases]));
  const prefixes = new Set([...known].flatMap((n) => (n.includes('_') ? [n.slice(0, n.indexOf('_') + 1)] : [])));
  const found = new Map<string, FactRef>();
  for (const [name, { ref }] of templateMentions(ctx)) if (!known.has(name)) found.set(name, ref);
  for (const path of documents) {
    ctx.lines(path).forEach((text, i) => {
      for (const m of text.matchAll(/`(?:export )?([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)(?:=[^`]*)?`/g)) {
        const sentence = text.split(/[.!?]\s/).find((s) => s.includes(m[1])) ?? text;
        const meant = prefixes.has(m[1].slice(0, m[1].indexOf('_') + 1)) || /\b(environment|env|settings?|variables?)\b|\.env/i.test(sentence);
        if (meant && !known.has(m[1]) && !found.has(m[1])) found.set(m[1], { path, line: i + 1 });
      }
    });
  }
  if (!found.size) return [];
  const others = [...ctx.contents].filter(([path]) => !/\.(md|mdx|rst|txt)$/i.test(path));
  return [...found].filter(([name, ref]) => !others.some(([path, text]) => path !== ref.path && text.includes(name))).map(([what, ref]) => ({ what, ref }));
}
