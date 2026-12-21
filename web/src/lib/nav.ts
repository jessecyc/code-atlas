/**
 * Navigation conventions: every target maps to a stable, shareable address in the app, and back/forward restores it.
 *
 * Addresses:
 *   /                                     all projects
 *   /import, /settings, /help             app pages
 *   /p/:pid                               Overview
 *   /p/:pid/explore?box=&folder=          Map; ?view=diagram&node=&edge=&lens=... is the detailed diagram
 *   /p/:pid/flows?door=                   What it can do; /flows/:flowId?step= is one path drawn as a picture
 *   /p/:pid/facts?section=                Facts (FactsSection)
 *   /p/:pid/code?path=&line=&end=         Code
 *   /p/:pid/learn?tab=&stop=&group=       Learn (tab=ideas|progress; without it the guided tour)
 *   /p/:pid/changes?from=&to=             What changed
 *   /p/:pid/saved                         Saved places and notes
 *   /p/:pid/settings                      Project settings
 * On top of any project page (the page below stays as it is):
 *   ?concept=<id>&text=plain|works|deep   an idea explained (?cdepth=0..5 in older links)
 *   ?ask=1                                the Ask panel
 *   ?open=read-again|save|download|mistake   a dialog of the project menu (layout/ProjectDialogs.tsx)
 * ?rev=<id> shows an older version of the project; without it, the newest. Older addresses: lib/oldAddresses.ts.
 */
import { levelOfDepth, TEXT_LEVELS, type FactRef, type FactsSection, type InsightTarget, type NavTarget, type SourceRef, type TextLevel } from '@codeatlas/shared';
import { FACTS_SECTIONS } from './words';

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

/** Facts section of a "coverage" target: a section of today, or an anchor of the former page. */
const CHECK_ANCHORS = new Set(['contradictions', 'uncertainties', 'entry-points', 'partial-flows']);
export function coverageSection(section: string | null | undefined): FactsSection {
  const today = FACTS_SECTIONS.find((s) => s.id === section)?.id;
  return today ?? (section && CHECK_ANCHORS.has(section) ? 'check' : 'read');
}

/** URL for a navigation target. `rev` pins a version that is not the newest. */
export function targetUrl(pid: string, t: InsightTarget, rev?: string | null): string {
  const base = projectBase(pid);
  const r = rev ?? undefined;
  switch (t.type) {
    case 'home':
      return `${base}${qs({ rev: r })}`;
    case 'map':
      return `${base}/explore${qs({ box: t.boxId, folder: t.folder, rev: r })}`;
    case 'node':
      return `${base}/explore${qs({ view: 'diagram', node: t.nodeId, lens: t.lens, rev: r })}`;
    case 'edge':
      return `${base}/explore${qs({ view: 'diagram', edge: t.edgeId, rev: r })}`;
    case 'doors':
      return `${base}/flows${qs({ rev: r })}`;
    case 'door':
      return `${base}/flows${qs({ door: t.doorId, rev: r })}`;
    case 'flow':
      return `${base}/flows/${encodeURIComponent(t.flowId)}${qs({ step: t.stepId, rev: r })}`;
    case 'facts':
      return `${base}/facts${qs({ section: t.section, rev: r })}`;
    case 'coverage':
      return `${base}/facts${qs({ section: coverageSection(t.section), rev: r })}`;
    case 'code':
      return `${base}/code${qs({ path: t.path, line: t.startLine, end: t.endLine, rev: r })}`;
    case 'concept':
      return `${base}/learn${qs({ concept: t.conceptId, text: t.depth === undefined ? null : levelOfDepth(t.depth), rev: r })}`;
    case 'learn':
      return `${base}/learn`;
    case 'ask':
      return `${base}${qs({ ask: 1, rev: r })}`;
  }
}

/** The line of code a fact or a reference points to. */
export function placeUrl(pid: string, ref: FactRef | SourceRef, rev?: string | null): string {
  const startLine = ('line' in ref ? ref.line : ref.startLine) ?? undefined;
  return targetUrl(pid, { type: 'code', path: ref.path, startLine, endLine: ref.endLine }, rev);
}

/** Addresses of the detailed diagram, with or without `view=diagram`: old links must keep opening it. */
const DIAGRAM_PARAMS = ['node', 'edge', 'lens', 'level', 'expand', 'collapse', 'focus', 'isolate', 'flow', 'pfrom', 'pto'];
export function showsDiagram(search: string): boolean {
  const sp = new URLSearchParams(search);
  if (sp.has('box')) return false;
  return sp.get('view') === 'diagram' || sp.get('view') === 'table' || DIAGRAM_PARAMS.some((k) => sp.has(k));
}

/** The text level in an address: `text` (not `level`, which the detailed diagram uses), or `cdepth` / `depth` (0..5) in older links. */
export function levelFromSearch(search: string): TextLevel | null {
  const sp = new URLSearchParams(search);
  const level = TEXT_LEVELS.find((l) => l.level === sp.get('text'))?.level;
  if (level) return level;
  const old = sp.get('cdepth') ?? sp.get('depth');
  return old && /^[0-5]$/.test(old) ? levelOfDepth(Number(old)) : null;
}

/**
 * Open an idea on top of the current page, so closing it returns to the exact position. Pass a level; a number (0..5)
 * writes the older `cdepth`, which the idea panel reads until it uses levelFromSearch().
 */
export function withConceptOverlay(currentSearch: string, conceptId: string, level?: TextLevel | number): string {
  const sp = new URLSearchParams(currentSearch);
  sp.set('concept', conceptId);
  sp.delete('cdepth');
  sp.delete('text');
  if (typeof level === 'number') sp.set('cdepth', String(level));
  else if (level) sp.set('text', level);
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
      return 'Overview';
    case 'node':
      return `Part ${shortId(t.nodeId)}`;
    case 'edge':
      return 'A connection on the map';
    case 'flow':
      return 'A path step by step';
    case 'code':
      return `${t.path}${t.startLine ? `:${t.startLine}` : ''}`;
    case 'concept':
      return `Idea ${shortId(t.conceptId)}`;
    case 'coverage':
      return 'What was read';
  }
}

/** Short display name for an id like "comp:server/routes" -> "server/routes" */
export function shortId(id: string): string {
  return id.replace(/^[a-z-]+:/, '');
}
