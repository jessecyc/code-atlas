/** What an arrow of the map says, as a sentence: "asks Server for data", "reads from and saves to Files on this computer". */
import type { MapArrow, StartMap } from '@codeatlas/shared';

const AROUND: Record<string, [before: string, after?: string]> = {
  'asks for data': ['asks', 'for data'],
  reads: ['reads from'],
  saves: ['saves to'],
  'reads and saves': ['reads from and saves to'],
};

/** The words before and after the name of the part the arrow leads to. */
export function aroundName(verb: string): [before: string, after: string] {
  const [before, after = ''] = AROUND[verb] ?? [verb];
  return [before, after];
}

export const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** completes a sentence that starts with the part the arrow comes from */
export function arrowText(verb: string, to: string): string {
  return [aroundName(verb)[0], to, aroundName(verb)[1]].filter(Boolean).join(' ');
}

/** "opens Web page; starts Start program" */
export function whatItDoes(map: StartMap, boxId: string): string {
  const title = new Map(map.boxes.map((b) => [b.id, b.title]));
  return map.arrows
    .filter((a: MapArrow) => a.from === boxId && title.has(a.to))
    .map((a) => arrowText(a.verb, title.get(a.to)!))
    .join('; ');
}
