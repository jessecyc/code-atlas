/**
 * Sequence / swimlane mode: one lane per participating component, one row per step on
 * the chosen path, arrows between lanes. Error hops are dashed, async hops dotted, and
 * both are labelled in text. Rows are focusable and select the step (Enter/Space).
 * The lane headers are a separate sticky strip, so every row keeps its component context
 * while the rows scroll (UX-12).
 */
import { useEffect, useMemo, useRef, type KeyboardEvent } from 'react';
import type { ArchNode, Flow } from '@codeatlas/shared';
import { laneOf, lanesForWalk, stepIndex, stepNumbering, transitionLabel, type Walk } from './flowModel';
import { STEP_KIND } from './stepKinds';
import { shortId } from '../../lib/nav';

const LANE_W = 184;
/** height of the sticky lane-header strip */
const HEAD_H = 56;
const ROW_H = 58;
const PAD = 16;
/** space above the first row inside the rows drawing */
const ROWS_TOP = 8;

function clip(text: string, px: number): string {
  const max = Math.max(4, Math.floor(px / 6.8));
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function FlowSequence({
  flow,
  walk,
  currentId,
  nodesById,
  onSelect,
}: {
  flow: Flow;
  walk: Walk;
  currentId: string;
  nodesById: Map<string, ArchNode>;
  onSelect: (stepId: string) => void;
}) {
  const steps = stepIndex(flow);
  const numbers = useMemo(() => stepNumbering(flow), [flow]);
  const lanes = lanesForWalk(flow, walk);
  const width = Math.max(lanes.length * LANE_W + PAD * 2, 420);
  const height = ROWS_TOP + walk.entries.length * ROW_H + 24;
  const laneX = (id: string) => PAD + lanes.indexOf(id) * LANE_W + LANE_W / 2;
  const currentPos = walk.entries.findIndex((e) => e.stepId === currentId);
  const laneName = (id: string) => nodesById.get(id)?.name ?? shortId(id);

  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector('.seq-row.current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [currentId]);

  const onKey = (e: KeyboardEvent, id: string) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      onSelect(id);
    }
  };

  return (
    <div className="flow-seq-scroll" ref={box}>
      <div className="flow-seq-heads" style={{ width }} aria-hidden>
        <svg className="flow-seq" width={width} height={HEAD_H} viewBox={`0 0 ${width} ${HEAD_H}`}>
          {lanes.map((id, i) => {
            const x = PAD + i * LANE_W;
            return (
              <g key={id}>
                <rect className="seq-lane-bg" x={x + 4} y={HEAD_H - 8} width={LANE_W - 8} height={8} />
                <rect className="seq-lane-head" x={x + 8} y={6} width={LANE_W - 16} height={40} rx={8} />
                <text className="seq-lane-title" x={x + LANE_W / 2} y={26} textAnchor="middle">
                  {clip(laneName(id), LANE_W - 28)}
                  <title>{laneName(id)}</title>
                </text>
                <text className="seq-lane-sub" x={x + LANE_W / 2} y={40} textAnchor="middle">
                  {clip(nodesById.get(id)?.kind ?? 'component', LANE_W - 28)}
                </text>
                <line className="seq-lifeline" x1={x + LANE_W / 2} y1={46} x2={x + LANE_W / 2} y2={HEAD_H} />
              </g>
            );
          })}
        </svg>
      </div>
      <svg
        className="flow-seq"
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="group"
        aria-label={`Sequence view: ${walk.entries.length} steps across ${lanes.length} components (${lanes.map(laneName).join(', ')}). Each row is a step; focus a row and press Enter to inspect it.`}
      >
        <defs>
          <marker id="seq-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" style={{ fill: 'var(--text-2)' }} />
          </marker>
          <marker id="seq-arrow-on" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" style={{ fill: 'var(--accent)' }} />
          </marker>
          <marker id="seq-arrow-error" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" style={{ fill: 'var(--danger)' }} />
          </marker>
          <marker id="seq-arrow-async" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" style={{ fill: 'none', stroke: 'var(--info)', strokeWidth: 1.5 }} />
          </marker>
        </defs>

        {lanes.map((id, i) => {
          const x = PAD + i * LANE_W;
          return (
            <g key={id} aria-hidden>
              <rect className="seq-lane-bg" x={x + 4} y={0} width={LANE_W - 8} height={height - 4} rx={8} />
              <line className="seq-lifeline" x1={x + LANE_W / 2} y1={0} x2={x + LANE_W / 2} y2={height - 12} />
            </g>
          );
        })}

        {walk.entries.map((entry, i) => {
          const s = steps.get(entry.stepId);
          if (!s) return null;
          const y = ROWS_TOP + i * ROW_H + ROW_H / 2;
          const num = numbers.get(s.id);
          const numText = num?.main ? `${num.n}.` : '↳';
          const x2 = laneX(laneOf(s));
          const prev = entry.from ? steps.get(entry.from) : null;
          const x1 = prev ? laneX(laneOf(prev)) : null;
          const kind = entry.via?.kind ?? 'normal';
          const status = s.id === currentId ? 'current' : i < currentPos ? 'visited' : 'ahead';
          const marker =
            kind === 'error' ? 'seq-arrow-error' : kind === 'async' ? 'seq-arrow-async' : status !== 'ahead' ? 'seq-arrow-on' : 'seq-arrow';
          const K = STEP_KIND[s.kind];
          const via = entry.via ? transitionLabel(entry.via) : '';
          // labels sit to the right of the step's activation box when there is room, else above the arrow
          const selfHop = x1 !== null && x1 === x2;
          const rightX = x2 + (selfHop ? 38 : 16);
          const rightSpace = width - rightX - 8;
          const useRight = x1 === null || selfHop || rightSpace >= 210;
          const labelX = useRight ? rightX : Math.min(x1, x2) + 10;
          const labelW = useRight ? Math.min(rightSpace, 380) : Math.abs(x2 - x1) - 20;
          return (
            <g
              key={entry.stepId}
              className={`seq-row ${status} k-${kind}`}
              role="button"
              tabIndex={0}
              aria-current={status === 'current' ? 'step' : undefined}
              aria-label={`${num?.label ?? 'Branch step'}: ${s.title}. ${K.label} in ${laneName(laneOf(s))}.${via ? ` ${via}.` : ''}`}
              onClick={() => onSelect(s.id)}
              onKeyDown={(e) => onKey(e, s.id)}
            >
              <rect className="seq-hit" x={2} y={y - ROW_H / 2 + 2} width={width - 4} height={ROW_H - 4} rx={8} />
              {x1 === null ? (
                <circle className="seq-start" cx={x2} cy={y} r={5} />
              ) : x1 === x2 ? (
                <path className="seq-arrow" d={`M ${x2 + 6} ${y - 14} h 22 v 14 h -16`} markerEnd={`url(#${marker})`} fill="none" />
              ) : (
                <line className="seq-arrow" x1={x1} y1={y} x2={x2 + (x2 > x1 ? -7 : 7)} y2={y} markerEnd={`url(#${marker})`} />
              )}
              <rect className="seq-activation" x={x2 - 5} y={y - 13} width={10} height={26} rx={3} />
              <text className="seq-label" x={labelX} y={y - 8}>
                {clip(`${numText} ${s.title}`, labelW)}
                <title>{`${num?.label ?? 'Branch step'} · ${laneName(laneOf(s))}`}</title>
              </text>
              <text className="seq-via" x={labelX} y={y + 17}>
                {clip(`${K.label}${via ? ` · ${via}` : ''}`, labelW)}
              </text>
            </g>
          );
        })}
      </svg>
      {walk.loopsBackTo ? (
        <p className="xs subtle" style={{ padding: '0 16px' }}>
          After the last step the flow loops back to {(() => {
            const n = numbers.get(walk.loopsBackTo);
            return n?.main ? `step ${n.n}` : (n?.label.toLowerCase() ?? 'an earlier step');
          })()}
          {walk.loopVia?.condition ? ` (${walk.loopVia.condition})` : ''}.
        </p>
      ) : null}
    </div>
  );
}
