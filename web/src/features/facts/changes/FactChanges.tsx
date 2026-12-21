import { Minus, Pencil, Plus, type LucideIcon } from 'lucide-react';
import type { FactChange } from '@codeatlas/shared';
import { Fact, Index } from '../../../components/ui';
import { useFirst } from '../FactGroups';
import { changesByArea } from './changes';
import './changes.css';

const SIGN: Record<FactChange['change'], { Icon: LucideIcon; words: string }> = {
  new: { Icon: Plus, words: 'New' },
  gone: { Icon: Minus, words: 'Gone' },
  changed: { Icon: Pencil, words: 'Changed' },
};
/** the sentence of a check-up item does not say by itself that it is new or solved */
const CHECK_WORDS: Record<FactChange['change'], string> = { new: 'New: ', gone: 'No longer there: ', changed: '' };

/** The facts that are different, by section of the Facts page. */
export function FactChanges({ facts }: { facts: FactChange[] }) {
  return changesByArea(facts).map(({ area, label, changes }) => (
    <section key={area} className="fact-group" aria-label={label}>
      <h3>{label}</h3>
      <AreaLines label={label} changes={changes} />
    </section>
  ));
}

function AreaLines({ label, changes }: { label: string; changes: FactChange[] }) {
  const { shown, more } = useFirst(changes);
  return (
    <>
      <Index label={label}>
        {shown.map((c) => (
          <ChangeLine key={`${c.change}:${c.text}`} change={c} />
        ))}
      </Index>
      {more}
    </>
  );
}

function ChangeLine({ change: c }: { change: FactChange }) {
  const { Icon, words } = SIGN[c.change];
  const isCheck = c.area === 'check';
  const what = (
    <span className={`change-line ${c.change}`}>
      <Icon size={14} aria-label={words} />
      <span>
        {isCheck ? CHECK_WORDS[c.change] : ''}
        {c.text}
      </span>
    </span>
  );
  const note = c.change !== 'changed' || c.before === undefined ? null : isCheck ? `Before: ${c.before}` : `Before: ${c.before}. Now: ${c.after}.`;
  const noted = note ? <span className="change-note">{note}</span> : null;
  if (c.ref) return <Fact what={what} refs={[c.ref]} note={noted} />;
  // what is gone has no place in the newer version
  return (
    <li className="ui-fact fact-alone">
      {what}
      {noted}
    </li>
  );
}
