/**
 * Step-by-step player: previous / next, play / pause, reset, jump-to-step, branch
 * chooser at decision steps and "Step 3 of 9" progress. Keyboard: ←/→ and Space are
 * handled by the Flow lab page; all controls are also plain buttons.
 *
 * Numbers follow the step numbering rule (flowModel.stepNumbering): main-path steps are
 * "Step N of M" (M = main path length), other steps are labelled as branch steps
 * ("Error branch of step 4"), so the same step has the same number on every page.
 */
import { useId } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw, Split } from 'lucide-react';
import type { Flow, FlowTransition } from '@codeatlas/shared';
import { Kbd } from '../../components/ui';
import { isDecision, stepIndex, transitionLabel, validNext, type StepNumber, type Walk } from './flowModel';
import { TRANSITION_KIND } from './stepKinds';

export function FlowStepper({
  flow,
  walk,
  numbers,
  mainLength,
  currentId,
  playing,
  reducedMotion,
  onGo,
  onPrev,
  onNext,
  onTogglePlay,
  onReset,
  onChoose,
}: {
  flow: Flow;
  walk: Walk;
  numbers: Map<string, StepNumber>;
  mainLength: number;
  currentId: string;
  playing: boolean;
  reducedMotion: boolean;
  onGo: (stepId: string) => void;
  onPrev: () => void;
  onNext: () => void;
  onTogglePlay: () => void;
  onReset: () => void;
  onChoose: (fromStepId: string, t: FlowTransition) => void;
}) {
  const uid = useId();
  const steps = stepIndex(flow);
  const pos = walk.entries.findIndex((e) => e.stepId === currentId);
  const total = walk.entries.length;
  const current = steps.get(currentId);
  const atEnd = pos === total - 1;
  const decision = current && isDecision(current, steps) ? validNext(current, steps) : [];
  const chosenNext = walk.entries[pos + 1]?.stepId;
  const pct = total > 1 ? Math.round((Math.max(pos, 0) / (total - 1)) * 100) : 100;
  const num = numbers.get(currentId);
  const short = (id: string) => {
    const n = numbers.get(id);
    return n?.main ? `step ${n.n}` : n ? n.label.charAt(0).toLowerCase() + n.label.slice(1) : 'an earlier step';
  };

  return (
    <div className="flow-stepper" role="group" aria-label="Flow playback controls">
      <div className="stepper-row">
        <div className="stepper-buttons">
          <button type="button" className="btn sm icon" onClick={onReset} aria-label="Reset to the first step" title="Reset">
            <RotateCcw size={14} aria-hidden />
          </button>
          <button type="button" className="btn sm" onClick={onPrev} disabled={pos <= 0} aria-label="Previous step" title="Previous (←)">
            <ChevronLeft size={15} aria-hidden /> Prev
          </button>
          <button
            type="button"
            className="btn sm primary stepper-play"
            onClick={onTogglePlay}
            disabled={atEnd && !playing}
            aria-pressed={playing}
            title={playing ? 'Pause (Space)' : 'Play (Space)'}
          >
            {playing ? <Pause size={14} aria-hidden /> : <Play size={14} aria-hidden />} {playing ? 'Pause' : 'Play'}
          </button>
          <button type="button" className="btn sm" onClick={onNext} disabled={atEnd} aria-label="Next step" title="Next (→)">
            Next <ChevronRight size={15} aria-hidden />
          </button>
        </div>

        <div className="stepper-progress">
          <span className="stepper-count" title={`The main path (default walk) has ${mainLength} steps; branch steps are numbered by the main-path step they leave from.`}>
            {num?.main ? (
              <>
                Step <strong>{num.n}</strong> of {mainLength}
              </>
            ) : (
              <>
                <strong>{num?.label ?? '–'}</strong> <span className="subtle">· main path: {mainLength} steps</span>
              </>
            )}
          </span>
          <span className="stepper-bar" aria-hidden>
            <span style={{ width: `${pct}%` }} />
          </span>
        </div>

        <label className="stepper-jump" htmlFor={`${uid}-jump`}>
          <span className="xs subtle">Jump to</span>
          <select id={`${uid}-jump`} className="select" value={pos >= 0 ? currentId : ''} onChange={(e) => onGo(e.target.value)}>
            {pos < 0 ? <option value="">—</option> : null}
            {walk.entries.map((e) => {
              const n = numbers.get(e.stepId);
              return (
                <option key={e.stepId} value={e.stepId}>
                  {n?.main ? `${n.n}.` : '↳'} {steps.get(e.stepId)?.title ?? e.stepId}
                  {n && !n.main ? ` (${n.label.charAt(0).toLowerCase()}${n.label.slice(1)})` : ''}
                </option>
              );
            })}
          </select>
        </label>

        <span className="stepper-keys xs subtle" aria-hidden>
          <Kbd>←</Kbd> <Kbd>→</Kbd> step · <Kbd>Space</Kbd> play
          {reducedMotion ? ' · reduced motion' : ''}
        </span>
      </div>

      {decision.length ? (
        <div className="stepper-branches" role="group" aria-label="Choose which branch to follow">
          <span className="stepper-branch-label">
            <Split size={14} aria-hidden /> Choose which path to follow:
          </span>
          {decision.map((t) => {
            const TK = TRANSITION_KIND[t.kind];
            const target = steps.get(t.stepId);
            return (
              <button
                key={`${t.stepId}-${t.kind}`}
                type="button"
                className={`ca-chip branch-${t.kind}`}
                aria-pressed={chosenNext === t.stepId}
                onClick={() => onChoose(currentId, t)}
              >
                {TK.Icon ? <TK.Icon size={12} aria-hidden /> : null}
                <span>{transitionLabel(t) || TK.label}</span>
                <span className="subtle">→ {target?.title ?? t.stepId}</span>
              </button>
            );
          })}
        </div>
      ) : atEnd ? (
        <div className="stepper-end xs subtle">
          End of this path
          {walk.loopsBackTo ? ` — it loops back to ${short(walk.loopsBackTo)}${walk.loopVia?.condition ? ` (${walk.loopVia.condition})` : ''}` : ''}
          {current && !walk.loopsBackTo && validNext(current, steps).some((t) => t.kind === 'error' || t.kind === 'loop')
            ? ' — error and loop transitions from here are not followed automatically; pick one in the inspector to follow it'
            : ''}
          . Use Reset to start again or pick another branch at a decision step.
        </div>
      ) : null}
    </div>
  );
}
