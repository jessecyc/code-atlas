/** Two servers of one project that answer the same addresses, and what the author wrote about having both. */
import type { EntryPoint, Quote, TwinServers } from '@codeatlas/shared';
import type { UnitInfo } from '../build/context.js';
import { basename } from '../build/util.js';
import { addressOf, isCatchAll, sameAddress } from '../flows/route-table.js';
import { refOf, type DoorContext } from './context.js';

const MIN_SHARED = 5;
const MIN_PART = 0.6;

/** one spelling for the same address written for two frameworks */
export const addressKey = (ep: EntryPoint): string => sameAddress(addressOf(ep));

export interface TwinPair {
  units: [string, string];
  facts: TwinServers;
}

export function findTwins(cx: DoorContext): TwinPair[] {
  const byServer = new Map<string, EntryPoint[]>();
  for (const ep of cx.entryPoints) {
    if (ep.kind !== 'http-route' || cx.isTooling(ep.ref.path)) continue;
    const server = cx.serverOf(ep.ref.path);
    byServer.set(server, [...(byServer.get(server) ?? []), ep]);
  }
  const servers = [...byServer];
  return servers.flatMap(([a, ofA], i) =>
    servers.slice(i + 1).flatMap(([b, ofB]): TwinPair[] => {
      const listed = (eps: EntryPoint[]) => new Map(eps.filter((ep) => !isCatchAll(ep.route ?? '')).map((ep) => [addressKey(ep), ep]));
      const [x, y] = [listed(ofA), listed(ofB)];
      const shared = [...x.keys()].filter((k) => y.has(k)).length;
      if (shared < MIN_SHARED || shared < MIN_PART * Math.min(x.size, y.size)) return [];
      const only = (own: EntryPoint[], other: Map<string, EntryPoint>) => [...new Set(own.filter((ep) => cx.plumbing(ep) === null && !other.has(addressKey(ep))).map(addressOf))];
      return [{ units: [a, b], facts: { a: serverRef(cx, ofA), b: serverRef(cx, ofB), shared, onlyA: only(ofA, y), onlyB: only(ofB, x), quote: quoteAbout(cx, a, b) } }];
    }),
  );
}

/** the file with most addresses stands for its server */
function serverRef(cx: DoorContext, eps: EntryPoint[]): TwinServers['a'] {
  const files = new Map<string, EntryPoint[]>();
  for (const ep of eps) files.set(ep.ref.path, [...(files.get(ep.ref.path) ?? []), ep]);
  const [path, own] = [...files].sort((a, b) => b[1].length - a[1].length)[0];
  const language = cx.boxOf(path)?.title;
  return { title: language ? `${path} (${language})` : path, ref: refOf(own[0].ref) };
}

// ---------------------------------------------------------------------------------------------------------------
// The author's words
// ---------------------------------------------------------------------------------------------------------------

const MAX_QUOTE = 240;
const RELATES = /\b(both|either|otherwise|instead|same|fallback|falls? back|whichever|twin|unless)\b/i;
const COMMENT = /^\s*(?:\/\/+|#+(?!!)|\*(?!\/)|\/\*+)\s?(.*?)(?:\*\/)?\s*$/;

/** A comment, or a sentence of a document, that names both servers and says how they relate. */
function quoteAbout(cx: DoorContext, a: string, b: string): Quote | null {
  const names = (id: string) => namesOf(cx.ctx.units.find((u) => u.id === id));
  const [ofA, ofB] = [names(a), names(b)];
  const fits = (text: string) => RELATES.test(text) && ofA.some((n) => n.test(text)) && ofB.some((n) => n.test(text));
  const found = cx.ctx.eligibleFiles().flatMap((f) => {
    const { path, fileClass } = f.inv;
    if (!f.content || fileClass === 'test' || !/\.(m?[jt]sx?|cjs|py|sh|md|txt)$/i.test(path)) return [];
    const isDocument = fileClass === 'doc';
    return paragraphsOf(f.content, isDocument).filter((p) => fits(p.text)).map((p) => ({ ...p, path, isDocument }));
  });
  // a comment beside the code before a document, and the shortest one: it is about this and nothing else
  const [best] = found.sort((x, y) => Number(x.isDocument) - Number(y.isDocument) || x.text.length - y.text.length);
  return best && best.text.length <= MAX_QUOTE ? { text: best.text, ref: { path: best.path, line: best.line } } : null;
}

/** words a person uses for a server: its folder, its language, its framework */
function namesOf(unit: UnitInfo | undefined): RegExp[] {
  if (!unit) return [];
  const languages = unit.frameworks.some((f) => /express|koa|fastify|hono|nest|next/i.test(f)) ? ['Node', 'Node\\.js', 'JavaScript', 'TypeScript'] : ['Python'];
  return [...languages, ...unit.frameworks, ...unit.folders.filter(Boolean).map((f) => `${basename(f)}/`)].map((n) => new RegExp(`(?<![\\w-])${n}(?![\\w-])`));
}

function paragraphsOf(content: string, isDocument: boolean): { text: string; line: number }[] {
  const out: { text: string; line: number }[] = [];
  let open = false;
  content.split(/\r?\n/).forEach((raw, i) => {
    const text = (isDocument ? raw : (COMMENT.exec(raw)?.[1] ?? '')).trim();
    if (!text) open = false;
    else if (open) out[out.length - 1].text += ` ${text}`;
    else {
      out.push({ text, line: i + 1 });
      open = true;
    }
  });
  return out;
}
