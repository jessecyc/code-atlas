/**
 * Text mode: the non-animated, fully accessible equivalent of the graph. An ordered list
 * of the chosen path with branch alternatives as buttons, plus the steps that are not on
 * the current path (and why), so nothing is hidden.
 */
import { useEffect, useMemo, useRef } from 'react';
import type { ArchNode, Flow, FlowTransition } from '@codeatlas/shared';
import { EvidenceBadge } from '../../components/Evidence';
import { shortId } from '../../lib/nav';
import { isDecision, stepIndex, stepNumbering, stepsOffWalk, transitionLabel, validNext, type Walk } from './flowModel';
import { STEP_KIND, TRANSITION_KIND } from './stepKinds';

export function FlowTextView({
  flow,
  walk,
  currentId,
  nodesById,
  onSelect,
  onChoose,
}: {
  flow: Flow;
  walk: Walk;
  currentId: string;
  nodesById: Map<string, ArchNode>;
  onSelect: (stepId: string) => void;
  onChoose: (fromStepId: string, t: FlowTransition) => void;
}) {
  const steps = stepIndex(flow);
  const numbers = useMemo(() => stepNumbering(flow), [flow]);
  const numText = (id: string) => {
    const n = numbers.get(id);
    return n?.main ? `step ${n.n}` : n ? n.label.charAt(0).toLowerCase() + n.label.slice(1) : 'a branch step';
  };
  const off = stepsOffWalk(flow, walk);
  const currentPos = walk.entries.findIndex((e) => e.stepId === currentId);
  const name = (id: string | null) => (id ? (nodesById.get(id)?.name ?? shortId(id)) : null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector('.flow-text-item.current')?.scrollIntoView({ block: 'nearest' });
  }, [currentId]);

  return (
    <div className="flow-text" ref={box}>
      <ol className="flow-text-list">
        {walk.entries.map((entry, i) => {
          const s = steps.get(entry.stepId);
          if (!s) return null;
          const K = STEP_KIND[s.kind];
          const status = s.id === currentId ? 'current' : i < currentPos ? 'visited' : 'ahead';
          const nx = validNext(s, steps);
          const alts = isDecision(s, steps) || nx.some((t) => t.kind === 'error' || t.kind === 'loop') ? nx : [];
          const chosen = walk.entries[i + 1]?.stepId;
          const num = numbers.get(s.id);
          return (
            <li key={s.id} className={`flow-text-item ${status}`} aria-current={status === 'current' ? 'step' : undefined}>
              <button type="button" className="flow-text-head" onClick={() => onSelect(s.id)}>
                <span className="flow-text-num" aria-hidden title={num?.main ? `Step ${num.n} of the main path` : num?.label}>
                  {num?.main ? num.n : '↳'}
                </span>
                <span className="grow">
                  <span className="flow-text-title">{s.title}</span>
                  <span className="flow-text-meta">
                    {num && !num.main ? <>{num.label} · </> : null}
                    <K.Icon size={12} aria-hidden /> {K.label}
                    {name(s.componentId ?? s.nodeId) ? <> · {name(s.componentId ?? s.nodeId)}</> : null}
                    {status === 'current' ? <strong> · current step</strong> : status === 'visited' ? ' · visited' : null}
                  </span>
                </span>
                {s.evidence.status !== 'source-confirmed' ? <EvidenceBadge status={s.evidence.status} /> : null}
              </button>
              {entry.via && entry.via.kind !== 'normal' ? (
                <p className="flow-text-via">
                  Reached via: <strong>{TRANSITION_KIND[entry.via.kind].label}</strong>
                  {entry.via.condition ? (
                    <>
                      {' '}
                      — <code>{entry.via.condition}</code>
                    </>
                  ) : null}
                </p>
              ) : null}
              {s.description ? <p className="flow-text-desc">{s.description}</p> : null}
              {alts.length ? (
                <div className="flow-text-alts" role="group" aria-label={`Possible continuations after ${numText(s.id)}`}>
                  <span className="xs subtle">This step can continue to:</span>
                  {alts.map((t) => {
                    const target = steps.get(t.stepId);
                    const TK = TRANSITION_KIND[t.kind];
                    return (
                      <button
                        key={`${t.stepId}-${t.kind}`}
                        type="button"
                        className="ca-chip"
                        aria-pressed={chosen === t.stepId}
                        onClick={() => onChoose(s.id, t)}
                      >
                        {TK.Icon ? <TK.Icon size={12} aria-hidden /> : null}
                        {transitionLabel(t) || TK.label} → {target?.title ?? t.stepId}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
      {walk.loopsBackTo ? (
        <p className="small muted">
          The last step loops back to {numText(walk.loopsBackTo)}
          {walk.loopVia?.condition ? (
            <>
              {' '}
              while <code>{walk.loopVia.condition}</code>
            </>
          ) : null}
          . Looping is shown once, not repeated.
        </p>
      ) : null}
      {off.length ? (
        <section className="flow-text-off" aria-labelledby="flow-off-title">
          <h3 id="flow-off-title" className="ca-block-title">
            Not on the chosen path ({off.length})
          </h3>
          <p className="xs subtle">These steps belong to other branches. Choose the branch at a decision step to walk through them.</p>
          <ul className="ca-list">
            {off.map((s) => {
              const K = STEP_KIND[s.kind];
              return (
                <li key={s.id}>
                  <button type="button" className="ca-linkbtn small" onClick={() => onSelect(s.id)}>
                    {s.title}
                  </button>{' '}
                  <span className="xs subtle">
                    — {numbers.get(s.id)?.label ?? 'Branch step'} · {K.label}
                    {name(s.componentId ?? s.nodeId) ? ` in ${name(s.componentId ?? s.nodeId)}` : ''}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
