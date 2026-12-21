/**
 * The steps as a list. Steps that happen one after the other in the same file stand beside the name of that file. What
 * happens inside a step of a graph, and each of several ways of which only one is taken, stands below the step.
 */
import { Fragment, type ReactNode } from 'react';
import { CircleAlert } from 'lucide-react';
import { count } from '../../lib/words';
import { Breakable } from './Breakable';
import { conditionLine, conditionWords } from './conditions';
import { StepText } from './StepDetail';
import { STEP_ICONS } from './stepIcons';
import { byPlace, groupSummary, isMainStep, SAME_CONDITION, treeOf, waysOf, withInside, type Condition, type NumberedStep, type PlaceGroup, type StepNode } from './steps';
import { WhatFollows } from './WhatFollows';

export interface StepViewProps {
  steps: NumberedStep[];
  currentId: string;
  onStep: (id: string) => void;
  /** details of the current step, shown right below it when there is no room beside */
  detail: ReactNode;
}

interface ListProps extends Omit<StepViewProps, 'steps'> {
  folded: boolean;
}

const holds = (nodes: StepNode[], id: string): boolean => withInside(nodes).some((s) => s.step.id === id);

/** `folded`: one line per file and per inside of a step, except where the current step is. */
export function StepList({ steps, ...list }: StepViewProps & { folded: boolean }) {
  const tree = treeOf(steps);
  return (
    <ol className="flow-steps">
      {byPlace(tree, (a, b) => isMainStep(a) !== isMainStep(b)).map((group) => (
        <li key={group.key} className="flow-steps-group">
          <PlaceName group={group} />
          {list.folded && !isMainStep(group.steps[0]) && !holds(group.steps, list.currentId) ? (
            <Folded steps={group.steps} onStep={list.onStep} />
          ) : (
            <Rows nodes={group.steps} following={tree} {...list} />
          )}
        </li>
      ))}
    </ol>
  );
}

function PlaceName({ group }: { group: PlaceGroup }) {
  return (
    <div className="flow-steps-place">
      {group.folder ? (
        <>
          {group.folder}
          <wbr />
        </>
      ) : null}
      <strong>{group.file}</strong>
    </div>
  );
}

/** `following`: the list the steps are taken from, to see which one comes next */
function Rows({ nodes, following, ...list }: ListProps & { nodes: StepNode[]; following: StepNode[] }) {
  return (
    <ol className="flow-steps-rows" start={nodes[0].n}>
      {nodes.map((s) => (
        <li key={s.step.id}>
          <StepRow entry={s} next={following[following.indexOf(s) + 1] ?? null} current={s.step.id === list.currentId} onOpen={() => list.onStep(s.step.id)} />
          {s.step.id === list.currentId ? list.detail : null}
          {s.inside.length ? <Inside of={s} {...list} /> : null}
        </li>
      ))}
    </ol>
  );
}

/** What happens inside a step: its steps, or the ways of which one is taken. */
function Inside({ of, ...list }: ListProps & { of: StepNode }) {
  if (of.step.ways) {
    return (
      <div className="flow-steps-inside">
        {waysOf(of.inside).map((way) => (
          <section key={way[0].step.id} className="flow-way" aria-label={way[0].way ? `${way[0].way.lead} ${conditionLine(way[0].way.code ?? '', way[0].step.place)}` : undefined}>
            {way[0].way ? <WayText way={way[0].way} place={way[0].step.place} /> : null}
            <Rows nodes={way} following={way} {...list} />
          </section>
        ))}
      </div>
    );
  }
  return (
    <div className="flow-steps-inside">
      {list.folded && !holds(of.inside, list.currentId) ? (
        <Folded steps={withInside(of.inside)} onStep={list.onStep} />
      ) : (
        byPlace(of.inside).map((group) => (
          <div key={group.key}>
            {group.steps[0].step.place === of.step.place ? null : <PlaceName group={group} />}
            <Rows nodes={group.steps} following={of.inside} {...list} />
          </div>
        ))
      )}
    </div>
  );
}

function StepRow({ entry: { step, n, condition }, next, current, onOpen }: { entry: NumberedStep; next: NumberedStep | null; current: boolean; onOpen: () => void }) {
  const Icon = STEP_ICONS[step.word];
  return (
    <button type="button" className={step.graph ? 'flow-step main' : 'flow-step'} data-step={step.id} aria-current={current ? 'step' : undefined} onClick={onOpen}>
      <span className="flow-step-n">{n}</span>
      <span className="flow-step-word">
        <Icon size={15} aria-hidden />
        {step.word}
      </span>
      <span className="flow-step-what">
        <StepText step={step} />
        {condition ? <ConditionText condition={condition} place={step.place} /> : null}
        {step.ways ? <WaysCount ways={step.ways} /> : null}
        {step.graph ? <WhatFollows graph={step.graph} next={next?.step.graph ? next.step.text : null} /> : null}
        {step.canGoWrong.length ? (
          <span className="flow-step-risk">
            <CircleAlert size={13} aria-hidden />
            Can stop here in {count(step.canGoWrong.length, 'way')}
          </span>
        ) : null}
      </span>
    </button>
  );
}

function Folded({ steps, onStep }: { steps: NumberedStep[]; onStep: (id: string) => void }) {
  const [first] = steps;
  const last = steps[steps.length - 1];
  return (
    <button type="button" className="flow-step folded" onClick={() => onStep(first.step.id)} aria-expanded={false}>
      <span className="flow-step-n">{first.n === last.n ? first.n : `${first.n} to ${last.n}`}</span>
      <span className="flow-step-what">{groupSummary({ steps })}</span>
    </button>
  );
}

export function WaysCount({ ways }: { ways: number }) {
  return <span className="flow-step-next">Only one of {count(ways, 'way')} is taken</span>;
}

/** "When `system` is `"agent"`", "Or when `system` is in `MODES`": the heading of one of several ways. */
export function WayText({ way, place }: { way: Condition; place: string }) {
  return (
    <span className="flow-way-when">
      {way.lead} <InWords condition={way.code ?? ''} place={place} />
    </span>
  );
}

/** "Only when `req.body.tab` is `'zip'`": the same words in the list and in the picture. */
export function ConditionText({ condition, place }: { condition: Condition; place: string }) {
  return (
    <span className={condition.lead === SAME_CONDITION ? 'flow-step-condition same' : 'flow-step-condition'}>
      {condition.lead}
      {condition.code ? (
        <>
          {' '}
          <InWords condition={condition.code} place={place} />
        </>
      ) : null}
    </span>
  );
}

/** A condition in words, with the names of the code as code. */
export function InWords({ condition, place }: { condition: string; place: string }) {
  return conditionWords(condition, place).map(({ text, code }, i) =>
    code ? (
      <code key={i}>
        <Breakable text={text} />
      </code>
    ) : (
      <Fragment key={i}>{text}</Fragment>
    ),
  );
}
