/**
 * Derive the NavTarget that best describes the current in-app location (used for bookmarks,
 * feedback and notes). The URL itself always restores the exact view; the NavTarget lets the
 * server detect when the bookmarked entity no longer exists in a newer revision (stale flag).
 */
import type { Depth, NavTarget } from '@codeatlas/shared';
import { conceptName, flowName, nodeLabel, stepTitle, targetText, type NameIndex } from './names';

export function deriveViewTarget(pathname: string, search: string, hash = ''): NavTarget {
  const sp = new URLSearchParams(search);
  // a concept overlay on top of any page is the most specific thing the user is looking at
  const overlay = sp.get('concept');
  if (overlay) {
    const raw = sp.get('cdepth');
    const d = raw === null || raw === '' ? NaN : Number(raw);
    return { type: 'concept', conceptId: overlay, depth: Number.isInteger(d) && d >= 0 && d <= 5 ? (d as Depth) : undefined };
  }
  const m = /^\/p\/[^/]+(?:\/([^/]+)(?:\/([^/]+))?)?\/?$/.exec(pathname);
  const section = m?.[1] ?? '';
  const sub = m?.[2] ? decodeURIComponent(m[2]) : '';
  switch (section) {
    case 'explore': {
      const node = sp.get('node');
      const edge = sp.get('edge');
      if (edge) return { type: 'edge', edgeId: edge };
      if (node) return { type: 'node', nodeId: node, lens: (sp.get('lens') as never) ?? undefined };
      return { type: 'home' };
    }
    case 'flows': {
      const flowId = sub || sp.get('flow');
      if (flowId) return { type: 'flow', flowId, stepId: sp.get('step') ?? undefined };
      return { type: 'home' };
    }
    case 'code': {
      const path = sp.get('path');
      if (path) {
        const line = Number(sp.get('line'));
        const end = Number(sp.get('end'));
        return {
          type: 'code',
          path,
          startLine: Number.isFinite(line) && line > 0 ? line : undefined,
          endLine: Number.isFinite(end) && end > 0 ? end : undefined,
        };
      }
      return { type: 'home' };
    }
    case 'knowledge': {
      const c = sp.get('c');
      if (c) return { type: 'concept', conceptId: c };
      return { type: 'home' };
    }
    case 'learn': {
      const path = sp.get('path');
      const lesson = sp.get('lesson');
      if (path && lesson) return { type: 'lesson', pathId: path, lessonId: lesson };
      return { type: 'home' };
    }
    case 'coverage':
      return { type: 'coverage', section: hash.replace(/^#/, '') || undefined };
    default:
      return { type: 'home' };
  }
}

const SECTION_LABELS: Record<string, string> = {
  '': 'Project home',
  explore: 'Architecture',
  flows: 'Flows',
  code: 'Code',
  knowledge: 'Knowledge',
  learn: 'Learn',
  coverage: 'Coverage',
  changes: 'Changes',
  workspace: 'Workspace',
};

/**
 * A friendly default label for a bookmark of the current view. Names come from `names` (analysis data the
 * app already loaded); ids are never shown: without a name, the label says what kind of thing it is.
 */
export function defaultViewLabel(pathname: string, search: string, hash = '', names?: NameIndex | null): string {
  const m = /^\/p\/[^/]+(?:\/([^/]+))?/.exec(pathname);
  const section = SECTION_LABELS[m?.[1] ?? ''] ?? 'View';
  const t = deriveViewTarget(pathname, search, hash);
  switch (t.type) {
    case 'node': {
      const l = nodeLabel(t.nodeId, names);
      return `${section} — ${l.name}${l.detail ? ` ${l.detail}` : ''}`;
    }
    case 'edge':
      return `${section} — relationship`;
    case 'flow': {
      const name = flowName(t.flowId, names);
      const step = t.stepId ? stepTitle(t.flowId, t.stepId, names) : null;
      return `Flow — ${name ?? 'walkthrough'}${step ? ` (step: ${step})` : ''}`;
    }
    case 'code':
      return `Code — ${t.path}${t.startLine ? `:${t.startLine}` : ''}`;
    case 'concept':
      return `Concept — ${conceptName(t.conceptId)}`;
    case 'lesson': {
      const title = names?.lessons.get(t.lessonId);
      return title ? `Lesson — ${title}` : 'Lesson';
    }
    case 'coverage':
      return `Coverage${t.section ? ` — ${t.section}` : ''}`;
    case 'home':
      return section;
  }
}

/** Human description of what a bookmark/report points to; page-level views fall back to the page name. */
export function describeViewTarget(target: NavTarget, url?: string, names?: NameIndex | null): string {
  if (target.type === 'home' && url) {
    try {
      const u = new URL(url, 'http://local');
      return defaultViewLabel(u.pathname, u.search, u.hash, names);
    } catch {
      return 'Project home';
    }
  }
  return targetText(target, names);
}
