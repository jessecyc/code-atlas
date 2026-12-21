/**
 * State of the detailed diagram in its address, so that a link opens the same view:
 *   ?view=diagram&node=&edge=&level=A1|A2|A3&expand=&collapse=&lines=data|code&near=1&helpers=1
 * Older links used `lens`, `focus` and `isolate`; they are still understood.
 */
import type { FactsSection } from '@codeatlas/shared';
import type { LineChoice, ViewLevel } from './types';

export interface DiagramPlace {
  node: string | null;
  edge: string | null;
  /** null: chosen by the size of the project */
  level: ViewLevel | null;
  expand: string[];
  collapse: string[];
  lines: LineChoice;
  /** only the chosen part and what it is connected to */
  near: boolean;
  helpers: boolean;
}

const list = (v: string | null): string[] => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);

export function readDiagram(search: string): DiagramPlace {
  const sp = new URLSearchParams(search);
  const level = sp.get('level');
  const lines = sp.get('lines') ?? { data: 'data', dependency: 'code' }[sp.get('lens') ?? ''];
  return {
    node: sp.get('node') || null,
    edge: sp.get('edge') || null,
    level: level === 'A1' || level === 'A2' || level === 'A3' ? level : null,
    expand: list(sp.get('expand')),
    collapse: list(sp.get('collapse')),
    lines: lines === 'data' || lines === 'code' ? lines : 'all',
    near: Boolean(sp.get('node')) && (sp.get('near') === '1' || sp.get('isolate') === '1'),
    helpers: sp.get('helpers') === '1',
  };
}

/** parameters of the former diagram that mean nothing any more */
const GONE = ['lens', 'focus', 'isolate', 'flow', 'pfrom', 'pto'];

/** The address after a change; everything that is not about the diagram stays. */
export function diagramSearch(search: string, change: Partial<DiagramPlace> = {}): string {
  const place = { ...readDiagram(search), ...change };
  const sp = new URLSearchParams(search);
  for (const key of GONE) sp.delete(key);
  const values: Record<keyof DiagramPlace, string | null> = {
    node: place.node,
    edge: place.edge,
    level: place.level,
    expand: place.expand.join(','),
    collapse: place.collapse.join(','),
    lines: place.lines === 'all' ? null : place.lines,
    near: place.near && place.node ? '1' : null,
    helpers: place.helpers ? '1' : null,
  };
  sp.set('view', 'diagram');
  for (const [key, value] of Object.entries(values)) {
    if (value) sp.set(key, value);
    else sp.delete(key);
  }
  return `?${sp.toString()}`;
}

/** Former views that were lists of facts drawn as boxes: where their content is now. */
export function betterPlace(search: string): { what: string; section: FactsSection } | null {
  switch (new URLSearchParams(search).get('lens')) {
    case 'deployment':
      return { what: 'How this project is started', section: 'start' };
    case 'schema':
      return { what: 'The data this project keeps', section: 'data' };
    case 'knowledge':
      return { what: 'The libraries this project uses', section: 'libraries' };
    default:
      return null;
  }
}
