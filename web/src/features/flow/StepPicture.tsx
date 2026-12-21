/**
 * The same steps as a picture: one column for each part of the map that takes part (what is seen, what does the work,
 * what is stored, what is outside), and the way from one to the next. Numbers and highlight are those of the list.
 */
import { Fragment, type CSSProperties } from 'react';
import { CircleAlert } from 'lucide-react';
import type { StartMap } from '@codeatlas/shared';
import { listText } from '../../lib/words';
import { StepText } from './StepDetail';
import { ConditionText, WaysCount, WayText, type StepViewProps } from './StepList';
import { STEP_ICONS } from './stepIcons';
import { pictureOf, SAME_CONDITION, type NumberedStep, type PictureCard } from './steps';
import { WhatFollows } from './WhatFollows';

/** a card lists this many steps; the rest is one press away */
const STEPS_SHOWN = 5;

export function StepPicture({ steps, currentId, onStep, detail, map }: StepViewProps & { map: StartMap | null }) {
  const { columns, cards } = pictureOf(steps, map);
  const at = (card: PictureCard) => columns.findIndex((c) => c.id === card.column);
  return (
    <div className="flow-picture" style={{ '--columns': columns.length } as CSSProperties}>
      <div className="flow-picture-heads" aria-hidden>
        {columns.map((c) => (
          <div key={c.id}>{c.label}</div>
        ))}
      </div>
      <ol className="flow-picture-cards">
        {cards.map((card, i) => (
          <Fragment key={card.key}>
            {i > 0 ? <Way from={at(cards[i - 1])} to={at(card)} /> : null}
            <li className={`flow-picture-card ${card.column}`} style={{ '--column': at(card) + 1 } as CSSProperties}>
              <p className="flow-picture-where">
                <span className="flow-picture-column">{columns[at(card)].label}</span>
                <span className="flow-picture-files">{filesText(card)}</span>
              </p>
              <CardSteps card={card} currentId={currentId} onStep={onStep} />
              {card.steps.some((s) => s.step.id === currentId) ? detail : null}
            </li>
          </Fragment>
        ))}
      </ol>
    </div>
  );
}

const FILES_SHOWN = 2;
/** where the code of a card is; what is read or saved, and who is contacted, names itself */
function filesText({ column, files }: PictureCard): string {
  if (column !== 'see' && column !== 'work') return '';
  const rest = files.length - FILES_SHOWN;
  return rest > 0 ? `${files.slice(0, FILES_SHOWN).join(', ')} and ${rest} more` : listText(files);
}

function CardSteps({ card, currentId, onStep }: { card: PictureCard } & Pick<StepViewProps, 'currentId' | 'onStep'>) {
  const at = card.steps.findIndex((s) => s.step.id === currentId);
  const all = at >= STEPS_SHOWN || card.steps.length <= STEPS_SHOWN + 1;
  const shown = all ? card.steps : card.steps.slice(0, STEPS_SHOWN);
  const next = card.steps[STEPS_SHOWN];
  return (
    <ol className="flow-picture-steps" start={card.steps[0].n}>
      {shown.map((s) => (
        <li key={s.step.id}>
          <PictureStep entry={s} current={s.step.id === currentId} onOpen={() => onStep(s.step.id)} />
        </li>
      ))}
      {all ? null : (
        <li>
          <button type="button" className="ui-link" onClick={() => onStep(next.step.id)}>
            {card.steps.length - STEPS_SHOWN} more steps
          </button>
        </li>
      )}
    </ol>
  );
}

function PictureStep({ entry: { step, n, condition, way }, current, onOpen }: { entry: NumberedStep; current: boolean; onOpen: () => void }) {
  const Icon = STEP_ICONS[step.word];
  return (
    <button type="button" className="flow-picture-step" data-step={step.id} aria-current={current ? 'step' : undefined} onClick={onOpen}>
      <span className="flow-step-n">{n}</span>
      <span>
        {way ? <WayText way={way} place={step.place} /> : null}
        <span className="flow-picture-word">
          <Icon size={13} aria-hidden />
          {step.word}
          {step.canGoWrong.length ? (
            <span className="flow-picture-risk" title="Something can go wrong here">
              <CircleAlert size={13} aria-label="Something can go wrong here" />
            </span>
          ) : null}
        </span>
        <StepText step={step} />
        {condition && condition.lead !== SAME_CONDITION ? <ConditionText condition={condition} place={step.place} /> : null}
        {step.ways ? <WaysCount ways={step.ways} /> : null}
        {step.graph ? <WhatFollows graph={step.graph} next="" /> : null}
      </span>
    </button>
  );
}

/** The line from one card to the next. */
function Way({ from, to }: { from: number; to: number }) {
  const direction = to === from ? 'down' : to > from ? 'right' : 'left';
  return <li className={`flow-picture-way ${direction}`} style={{ '--from': Math.min(from, to) + 1, '--span': Math.abs(to - from) + 1 } as CSSProperties} aria-hidden />;
}
