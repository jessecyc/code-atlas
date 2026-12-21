/**
 * One line of the detailed diagram. It follows the corners of the layout around the boxes, and says what it does when it
 * is pointed at or belongs to what was chosen.
 */
import { memo, useState } from 'react';
import { EdgeLabelRenderer, type Edge, type EdgeProps } from '@xyflow/react';
import { headOf, roundedPath, type Point } from '../map/linePath';
import type { VisibleEdge } from './types';

export interface LineData extends Record<string, unknown> {
  line: VisibleEdge;
  /** null when the simple layout was used: straight from box to box */
  way: Point[] | null;
  look: 'plain' | 'on' | 'off';
  /** where its words are shown without pointing at it; null: only when pointed at */
  wordAt: Point | null;
}
export type LineEdge = Edge<LineData, 'line'>;

/** The middle of the longest level piece, where words are easiest to read. */
export function wordPlace(way: Point[]): Point {
  const pieces = way.slice(1).map((b, i) => ({ a: way[i], b, length: Math.hypot(b.x - way[i].x, b.y - way[i].y) * (b.y === way[i].y ? 2 : 1) }));
  const { a, b } = pieces.sort((p, q) => q.length - p.length)[0];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

const Line = memo(function Line({ id, sourceX, sourceY, targetX, targetY, data }: EdgeProps<LineEdge>) {
  const [pointed, setPointed] = useState(false);
  if (!data) return null;
  const way = data.way ?? [
    { x: sourceX, y: sourceY },
    { x: targetX, y: targetY },
  ];
  const path = roundedPath(way);
  const look = pointed ? 'on' : data.look;
  const word = pointed ? wordPlace(way) : data.wordAt;
  return (
    <g className={`dg-line ${look}`} onMouseEnter={() => setPointed(true)} onMouseLeave={() => setPointed(false)}>
      <path d={path} className="react-flow__edge-interaction" strokeWidth={14} strokeOpacity={0} fill="none" />
      <path id={id} d={path} className="dg-line-path" />
      <path d={headOf(way)} className="dg-line-head" />
      {word ? (
        <EdgeLabelRenderer>
          <span className={pointed ? 'dg-word on' : 'dg-word'} style={{ transform: `translate(-50%, -50%) translate(${word.x}px, ${word.y}px)` }}>
            {data.line.verbs.join(', ')}
          </span>
        </EdgeLabelRenderer>
      ) : null}
    </g>
  );
});

export const lineTypes = { line: Line };
