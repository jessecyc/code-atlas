/** One step in detail: what the word means, when it happens, its code, and what can go wrong there. */
import type { DoorStep } from '@codeatlas/shared';
import { Place } from '../../components/ui';
import { useProjectParams } from '../../lib/hooks';
import { count, STEP_MEANING } from '../../lib/words';
import { ExplainPanel } from '../ask/ExplainPanel';
import { Breakable } from './Breakable';
import { CodeLines } from './CodeLines';
import { conditionWords, isInWords } from './conditions';
import { InWords } from './StepList';
import { STEP_ICONS } from './stepIcons';
import { isCodeText } from './steps';
import { WhatFollows } from './WhatFollows';

export function StepText({ step }: { step: DoorStep }) {
  const isCode = isCodeText(step);
  return (
    <span className={isCode ? 'flow-step-text literal' : 'flow-step-text'} lang="und" dir="auto">
      {isCode ? <Breakable text={step.text} /> : step.text}
    </span>
  );
}

export function StepDetail({ step }: { step: DoorStep }) {
  const { projectId, rev } = useProjectParams();
  const Icon = STEP_ICONS[step.word];
  const line = step.ref?.line;
  return (
    <div className="flow-step-detail">
      <h3>
        <Icon size={16} aria-hidden />
        {step.word} <StepText step={step} />
      </h3>
      <p className="flow-step-meaning">{step.graph ? 'A step of a graph the code puts together, under the name it has there.' : STEP_MEANING[step.word]}</p>
      {step.when ? <Needed when={step.when} place={step.place} /> : null}
      {step.graph ? (
        <p className="flow-step-when">
          <WhatFollows graph={step.graph} next="" />
          {step.graph.pickedBy && !step.graph.open ? (
            <span className="flow-step-next">
              <code>
                <Breakable text={step.graph.pickedBy} />
              </code>{' '}
              picks it while it runs
            </span>
          ) : null}
        </p>
      ) : null}
      {step.ref ? <CodeLines place={step.ref} /> : null}
      <Options step={step} />
      <CanGoWrong step={step} />
      {step.ref && line ? (
        <ExplainPanel projectId={projectId} rev={rev} subject={{ type: 'code', path: step.ref.path, startLine: line, endLine: step.ref.endLine ?? line }} title="Explain this step" />
      ) : null}
    </div>
  );
}

/** What it needs in words and, where these are words of ours, exactly as the code says it. */
function Needed({ when, place }: { when: string; place: string }) {
  const isCode = conditionWords(when, place).every((p) => p.code);
  return (
    <div className="flow-step-when">
      <p>
        Only when <InWords condition={when} place={place} />
      </p>
      {isCode || isInWords(when) ? null : (
        <p>
          In the code:{' '}
          <code>
            <Breakable text={when} />
          </code>
        </p>
      )}
    </div>
  );
}

const OPTIONS_SHOWN = 6;

/** What the code names as possible, when only a run can tell which one it is. */
function Options({ step: { word, decidedWhileRunning } }: { step: DoorStep }) {
  if (!decidedWhileRunning.length) return null;
  const rest = decidedWhileRunning.length - OPTIONS_SHOWN;
  return (
    <div className="flow-step-options">
      <h4>{word === 'Could not be followed' ? 'It could be one of these' : 'Decided while it runs: one of these'}</h4>
      <ul>
        {decidedWhileRunning.slice(0, OPTIONS_SHOWN).map((option) => (
          <li key={option}>
            <code>{option}</code>
          </li>
        ))}
        {rest > 0 ? <li>and {rest} more</li> : null}
      </ul>
    </div>
  );
}

function CanGoWrong({ step: { canGoWrong } }: { step: DoorStep }) {
  if (!canGoWrong.length) return null;
  return (
    <details className="flow-step-wrong">
      <summary>What can go wrong here ({count(canGoWrong.length, 'way')})</summary>
      <ul>
        {canGoWrong.map((w) => (
          <li key={`${w.text} ${w.ref?.line ?? ''}`}>
            <span lang="und" dir="auto">
              {w.text}
            </span>
            {w.ref ? <Place place={w.ref} /> : null}
          </li>
        ))}
      </ul>
    </details>
  );
}
