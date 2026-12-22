/** "To change this about the feature, open that file": worked out from the layers its files are in. */
import type { BlueprintLayer, JourneyStop } from '@codeatlas/shared';

export interface ChangePlace {
  what: string;
  /** the files to open, in the order in which they run, with the functions that take part */
  files: { path: string; runs: JourneyStop['runs'] }[];
}

const MAX_FUNCTIONS = 3;

export function changePlaces(stops: JourneyStop[]): ChangePlace[] {
  const in_ = (layer: BlueprintLayer) => {
    const files = new Map<string, JourneyStop['runs']>();
    for (const s of stops) if (s.layer === layer) files.set(s.path, [...(files.get(s.path) ?? []), ...s.runs]);
    return [...files].map(([path, runs]) => ({ path, runs: [...new Map(runs.map((r) => [`${r.name}${r.line}`, r])).values()].slice(0, MAX_FUNCTIONS) }));
  };
  const logic = in_('logic');
  const asksAi = stops.some((s) => s.layer === 'services' && s.does.some((d) => d.kind === 'asks-ai'));
  const asked = stops.some((s) => s.layer === 'entrance' && s.via);
  const places: ChangePlace[] = [
    { what: 'What people see and press', files: in_('screens') },
    { what: 'What happens, and by which rules', files: logic },
    { what: asksAi ? 'What is asked of AI, and what is done with the answer' : 'What is asked of another service', files: in_('services') },
    { what: 'What is kept, and how', files: in_('data') },
    { what: asked ? (logic.length ? 'What the screen may send, and what it gets back' : 'What happens with the request, and what comes back') : 'How it is started', files: in_('entrance') },
  ];
  return places.filter((p) => p.files.length);
}
