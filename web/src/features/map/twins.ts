import type { MapBox, Quote } from '@codeatlas/shared';
import { useDoors, useProjectParams } from '../../lib/hooks';

/** What the project says about having two versions of one part, word for word; null when it says nothing. */
export function useTwinQuote({ versions }: MapBox): Quote | null {
  const { projectId, rev } = useProjectParams();
  const doors = useDoors(projectId, rev, versions.length > 0);
  const isHere = (path: string) => versions.some((v) => path.startsWith(v.folder));
  return doors.data?.twins.find((t) => isHere(t.a.ref.path) && isHere(t.b.ref.path))?.quote ?? null;
}
