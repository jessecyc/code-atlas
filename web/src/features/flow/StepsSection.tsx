/**
 * "What happens, step by step": the list or the picture on the left, the current step with its code beside it. Back and
 * Next move the highlight. Without room for two columns the details stand below the current step and Back and Next
 * stay at the lower edge.
 */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { DoorStep, StartMap } from '@codeatlas/shared';
import { Button, Section, Segmented } from '../../components/ui';
import { useReducedMotion } from '../../lib/hooks';
import { count } from '../../lib/words';
import { StepDetail } from './StepDetail';
import { StepList } from './StepList';
import { StepPicture } from './StepPicture';
import { scrollTopFor } from './scroll';
import { LONG_LIST, numbered } from './steps';
import './flow.css';

export type StepView = 'list' | 'picture';

/** narrowest section with room for the steps and the code side by side */
const TWO_COLUMNS = 860;
/** usual height of the panel once its code has arrived */
const PANEL_HEIGHT = 480;

/** Measured before the first paint, so a small screen never shows the wide layout first. */
function useHasRoom(minWidth: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [hasRoom, setHasRoom] = useState(true);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    setHasRoom(box.getBoundingClientRect().width >= minWidth);
    const observer = new ResizeObserver(([entry]) => setHasRoom(entry.contentRect.width >= minWidth));
    observer.observe(box);
    return () => observer.disconnect();
  }, [minWidth]);
  return [ref, hasRoom] as const;
}

interface Props {
  steps: DoorStep[];
  helperSteps: number;
  /** the step in the address; the first one without it */
  stepId: string | null;
  onStep: (id: string) => void;
  view: StepView;
  onView: (view: StepView) => void;
  /** names and sorts the columns of the picture */
  map: StartMap | null;
}

export function StepsSection({ steps, helperSteps, stepId, onStep, view, onView, map }: Props) {
  const [box, hasRoom] = useHasRoom(TWO_COLUMNS);
  const [unfolded, setUnfolded] = useState(false);
  const at = Math.max(0, steps.findIndex((s) => s.id === stepId));
  const current = steps[at];
  useStepInView(box, stepId && current.id, hasRoom);

  const isLong = steps.length > LONG_LIST;
  const entries = numbered(steps);
  const walk = <Walk at={at} total={steps.length} onGo={(i) => onStep(steps[i].id)} />;
  const shared = { steps: entries, currentId: current.id, onStep, detail: hasRoom ? null : <StepDetail step={current} /> };
  return (
    <Section
      id="steps"
      title="What happens, step by step"
      note="Read from the code, in order. CodeAtlas never runs the project."
      actions={
        steps.length > 1 ? (
          <Segmented
            label="How the steps are shown"
            size="sm"
            options={[
              { value: 'list', label: 'As a list' },
              { value: 'picture', label: 'As a picture' },
            ]}
            value={view}
            onChange={onView}
          />
        ) : null
      }
    >
      <div ref={box} className={hasRoom ? 'flow-steps-layout' : 'flow-steps-layout narrow'}>
        <div>
          {isLong && view === 'list' ? (
            <p className="flow-steps-fold">
              {unfolded ? `All ${steps.length} steps are shown.` : 'A long one: steps in the same file, or inside another step, are folded into one line.'}
              <button type="button" className="ui-link" onClick={() => setUnfolded(!unfolded)}>
                {unfolded ? 'Fold them' : `Show all ${steps.length} steps`}
              </button>
            </p>
          ) : null}
          {view === 'picture' ? <StepPicture {...shared} map={map} /> : <StepList {...shared} folded={isLong && !unfolded} />}
          {helperSteps ? (
            <p className="flow-steps-foot">
              {count(helperSteps, 'smaller step')} that only {helperSteps === 1 ? 'prepares' : 'prepare'} values {helperSteps === 1 ? 'is' : 'are'} left out.
            </p>
          ) : null}
        </div>
        {hasRoom ? (
          <aside className="flow-steps-aside" aria-label="This step">
            {walk}
            <StepDetail step={current} />
          </aside>
        ) : (
          <div className="flow-steps-dock">{walk}</div>
        )}
        <p className="sr-only" aria-live="polite">
          {stepId ? `Step ${at + 1} of ${steps.length}: ${current.word} ${current.text}` : ''}
        </p>
      </div>
    </Section>
  );
}

function Walk({ at, total, onGo }: { at: number; total: number; onGo: (index: number) => void }) {
  return (
    <div className="flow-steps-walk">
      <span>
        Step {at + 1} of {total}
      </span>
      {total > 1 ? (
        <>
          <Button size="sm" disabled={at === 0} onClick={() => onGo(at - 1)}>
            <ChevronLeft size={15} aria-hidden /> Back
          </Button>
          <Button size="sm" variant="primary" disabled={at === total - 1} onClick={() => onGo(at + 1)}>
            Next <ChevronRight size={15} aria-hidden />
          </Button>
        </>
      ) : null}
    </div>
  );
}

/**
 * Keep the chosen step and its code on screen while Back and Next are pressed, and when the details move beside or below
 * the steps. Nothing moves before a step was chosen.
 */
function useStepInView(box: RefObject<HTMLElement | null>, stepId: string | null, hasRoom: boolean) {
  const still = useReducedMotion();
  useEffect(() => {
    const step = stepId && box.current?.querySelector(`[data-step="${CSS.escape(stepId)}"]`)?.closest('li');
    // the project page scrolls inside this element (layout/ProjectLayout)
    const page = document.getElementById('project-content');
    const section = box.current?.closest('section');
    if (!step || !page || !section) return;
    const offset = page.scrollTop - page.getBoundingClientRect().top;
    const span = (el: Element) => {
      const { top, bottom } = el.getBoundingClientRect();
      return { top: top + offset, bottom: bottom + offset };
    };
    const aside = box.current?.querySelector('aside');
    const panel = aside && span(aside);
    const seen = { top: page.scrollTop, bottom: page.scrollTop + page.clientHeight };
    page.scrollTo({ top: scrollTopFor({ seen, section: span(section), step: span(step), panel: panel ? { ...panel, bottom: Math.max(panel.bottom, panel.top + PANEL_HEIGHT) } : null }), behavior: still ? 'auto' : 'smooth' });
    // `still` only decides how, not when
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepId, hasRoom]);
}
