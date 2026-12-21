/** The first map: a few boxes in fixed columns and the arrows between them. Used on the Overview (small) and on the Map. */
import { useLayoutEffect, useRef, useState } from 'react';
import type { StartMap as StartMapData } from '@codeatlas/shared';
import { MapList, MapSummary } from './MapList';
import { MapPicture } from './MapPicture';
import { narrowest } from './route';
import './map.css';

export interface StartMapProps {
  map: StartMapData;
  /** Overview: less space, no words on arrows, the whole picture opens the Map */
  small?: boolean;
  selectedId?: string | null;
  onSelect?: (boxId: string | null) => void;
}

/** Width of an element, known before the first paint and kept up to date. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const seen = new ResizeObserver(() => setWidth(el.clientWidth));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return [ref, width] as const;
}

/**
 * Boxes can be pressed when `onSelect` is given. Without it the map is only looked at, so it can stand inside a link.
 * Where the picture would not fit, the same parts and connections are shown as text.
 */
export function StartMap({ map, small = false, selectedId = null, onSelect }: StartMapProps) {
  const [ref, width] = useWidth();
  const fits = width >= narrowest(map, small);
  return (
    <div ref={ref} className={small ? 'start-map small' : 'start-map'}>
      {width === 0 ? null : fits ? (
        <MapPicture map={map} width={width} small={small} selectedId={selectedId} onSelect={onSelect} />
      ) : small ? (
        <MapSummary map={map} />
      ) : (
        <MapList map={map} selectedId={selectedId} onSelect={onSelect} />
      )}
    </div>
  );
}
