/**
 * Navigation conventions: every target maps to a stable, shareable address in the app, and back/forward restores it.
 *
 * Addresses:
 *   /                                     all projects
 *   /import, /settings, /help             app pages
 *   /p/:pid?feature=&file=                Architecture; one feature followed, or one file chosen
 *   /p/:pid/features?id=&view=table       Features
 *   /p/:pid/files?path=                   Files; one file with everything connected to it
 *   /p/:pid/data                          Data
 *   /p/:pid/code?path=&line=&end=         the code itself
 *   /p/:pid/settings                      Project settings
 * On top of any project page: ?ask=1 (the Ask panel), ?open=read-again.
 * ?rev=<id> shows an older version of the project, ?v=2 the second of two versions of a server. Older addresses:
 * lib/oldAddresses.ts.
 */
import type { FactRef, InsightTarget, SourceRef } from '@codeatlas/shared';

export function projectBase(pid: string): string {
  return `/p/${encodeURIComponent(pid)}`;
}

function qs(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

/** "file:server/index.js" and "sym:server/index.js#start" are about a file; other parts have no page of their own */
export function pathOfNode(nodeId: string): string | null {
  return /^(?:file|sym):([^#]+)/.exec(nodeId)?.[1] ?? null;
}

/** URL for a navigation target. `rev` pins a version that is not the newest. */
export function targetUrl(pid: string, t: InsightTarget, rev?: string | null): string {
  const base = projectBase(pid);
  const r = rev ?? undefined;
  switch (t.type) {
    case 'node': {
      const path = pathOfNode(t.nodeId);
      return path ? `${base}/files${qs({ path, rev: r })}` : `${base}${qs({ rev: r })}`;
    }
    case 'doors':
    case 'flow':
      return `${base}/features${qs({ rev: r })}`;
    case 'door':
      return `${base}/features${qs({ id: t.doorId, rev: r })}`;
    case 'code':
      return `${base}/code${qs({ path: t.path, line: t.startLine, end: t.endLine, rev: r })}`;
    case 'ask':
      return `${base}${qs({ ask: 1, rev: r })}`;
    default:
      return `${base}${qs({ rev: r })}`;
  }
}

/** The line of code a fact or a reference points to. */
export function placeUrl(pid: string, ref: FactRef | SourceRef, rev?: string | null): string {
  const startLine = ('line' in ref ? ref.line : ref.startLine) ?? undefined;
  return targetUrl(pid, { type: 'code', path: ref.path, startLine, endLine: ref.endLine }, rev);
}

export function withoutParam(currentSearch: string, ...keys: string[]): string {
  const sp = new URLSearchParams(currentSearch);
  for (const k of keys) sp.delete(k);
  const s = sp.toString();
  return s ? `?${s}` : '';
}
