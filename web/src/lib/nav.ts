/**
 * Navigation conventions - the backbone of bidirectional navigation (BRD core invariant).
 * Every NavTarget maps to a stable, shareable in-app URL. Browser back/forward restores context.
 *
 * Routes:
 *   /                                   project library
 *   /import                             import + onboarding
 *   /settings, /help                    global pages
 *   /p/:pid                             project home
 *   /p/:pid/explore?node=&edge=&lens=&focus=&expand=&view=graph|table
 *   /p/:pid/flows[/:flowId]?step=&mode=graph|sequence|text
 *   /p/:pid/code?path=&line=&end=
 *   /p/:pid/knowledge?c=<conceptId>
 *   /p/:pid/learn?path=&lesson=
 *   /p/:pid/coverage[#section]
 *   /p/:pid/changes?from=&to=
 *   /p/:pid/workspace                   bookmarks, notes, exports
 * Global overlays (work on any project page, preserve the underlying view):
 *   ?concept=<conceptId>&cdepth=<0-5>   concept drawer
 *   ?ask=1                              ask drawer (scope from current selection)
 * Revision pinning: ?rev=<revisionId> (omitted = active revision)
 */
import type { NavTarget } from '@codeatlas/shared';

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

/** URL for a navigation target. `rev` pins a non-active revision. */
export function targetUrl(pid: string, t: NavTarget, rev?: string | null): string {
  const base = projectBase(pid);
  const r = rev ?? undefined;
  switch (t.type) {
    case 'home':
      return `${base}${qs({ rev: r })}`;
    case 'node':
      return `${base}/explore${qs({ node: t.nodeId, lens: t.lens, rev: r })}`;
    case 'edge':
      return `${base}/explore${qs({ edge: t.edgeId, rev: r })}`;
    case 'flow':
      return `${base}/flows/${encodeURIComponent(t.flowId)}${qs({ step: t.stepId, rev: r })}`;
    case 'code':
      return `${base}/code${qs({ path: t.path, line: t.startLine, end: t.endLine, rev: r })}`;
    case 'concept':
      return `${base}/knowledge${qs({ c: t.conceptId, depth: t.depth, rev: r })}`;
    case 'lesson':
      return `${base}/learn${qs({ path: t.pathId, lesson: t.lessonId })}`;
    case 'coverage':
      return `${base}/coverage${qs({ rev: r })}${t.section ? `#${t.section}` : ''}`;
  }
}

/**
 * Open a concept as an overlay on top of the CURRENT location so the user returns
 * to the exact architecture/flow/code position when closing it.
 */
export function withConceptOverlay(currentSearch: string, conceptId: string, depth?: number): string {
  const sp = new URLSearchParams(currentSearch);
  sp.set('concept', conceptId);
  if (depth !== undefined) sp.set('cdepth', String(depth));
  else sp.delete('cdepth');
  return `?${sp.toString()}`;
}

export function withoutParam(currentSearch: string, ...keys: string[]): string {
  const sp = new URLSearchParams(currentSearch);
  for (const k of keys) sp.delete(k);
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export function targetLabel(t: NavTarget): string {
  switch (t.type) {
    case 'home':
      return 'Project home';
    case 'node':
      return `Component ${t.nodeId.replace(/^[a-z]+:/, '')}`;
    case 'edge':
      return 'Relationship';
    case 'flow':
      return 'Flow walkthrough';
    case 'code':
      return `${t.path}${t.startLine ? `:${t.startLine}` : ''}`;
    case 'concept':
      return `Concept ${t.conceptId.replace(/^concept:/, '')}`;
    case 'lesson':
      return 'Lesson';
    case 'coverage':
      return 'Coverage';
  }
}

/** Short display name for an id like "comp:server/routes" -> "server/routes" */
export function shortId(id: string): string {
  return id.replace(/^[a-z-]+:/, '');
}
