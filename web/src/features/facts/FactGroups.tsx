/** Lists of facts: every line ends in the place it comes from, and what a list could not include stands right below it. */
import { useState, type ReactNode } from 'react';
import { plainText, type FactGap } from '@codeatlas/shared';
import { Button, Fact, Index, Place, Places, placeText } from '../../components/ui';
import { Popover } from '../project/Popover';
import { count } from '../../lib/words';
import { FactSentence } from './FactSentence';
import type { FactGroup, FactItem } from './model/types';

/** longer lists start with this many lines; a few more than that are simply shown */
const FIRST_LINES = 12;
const NOT_WORTH_HIDING = 4;
/** shorter lists are counted at a glance */
const COUNTED_FROM = 4;

/** `icon` puts a sign with a meaning in front of a title */
export function FactGroups({ groups, icon }: { groups: FactGroup[]; icon?: (group: FactGroup) => ReactNode }) {
  return groups.map((g) => (g.folded ? <FoldedGroup key={g.id} group={g} icon={icon?.(g)} /> : <OpenGroup key={g.id} group={g} icon={icon?.(g)} />));
}

interface GroupProps {
  group: FactGroup;
  icon: ReactNode;
}

function OpenGroup({ group, icon }: GroupProps) {
  return (
    <section className="fact-group" aria-label={group.title}>
      <h3>
        {icon}
        {group.title}
        {group.items.length >= COUNTED_FROM && !group.items[0].label ? <span className="fact-group-count">{group.items.length}</span> : null}
      </h3>
      <GroupContent group={group} />
    </section>
  );
}

function FoldedGroup({ group, icon }: GroupProps) {
  return (
    <details className="fact-group">
      <summary>
        {icon}
        {group.title} <span className="fact-group-count">{group.items.length}</span>
      </summary>
      <GroupContent group={group} />
    </details>
  );
}

function GroupContent({ group }: { group: FactGroup }) {
  return (
    <>
      {group.about ? <p className="fact-about">{group.about}</p> : null}
      <FactLines items={group.items} label={group.title} first={group.first} />
      <FactGaps gaps={group.gaps} />
    </>
  );
}

export function FactLines({ items, label, first }: { items: FactItem[]; label: string; first?: number }) {
  const { shown, more } = useFirst(items, first);
  const largest = Math.max(...items.map((i) => i.measure?.value ?? 0));
  if (!items.length) return null;
  return (
    <>
      <Index label={label}>{shown.map((item) => (item.measure ? <SizeLine key={item.id} item={item} largest={largest} /> : <FactLine key={item.id} item={item} />))}</Index>
      {more}
    </>
  );
}

/** the first lines of a long list, and the button that shows the rest */
export function useFirst<T>(items: T[], first = FIRST_LINES): { shown: T[]; more: ReactNode } {
  const [all, setAll] = useState(false);
  if (items.length <= first + NOT_WORTH_HIDING) return { shown: items, more: null };
  return {
    shown: all ? items : items.slice(0, first),
    more: (
      <Button size="sm" className="fact-more" aria-expanded={all} onClick={() => setAll(!all)}>
        {all ? 'Show fewer' : `Show all ${items.length.toLocaleString('en-US')}`}
      </Button>
    ),
  };
}

export function FactLine({ item }: { item: FactItem }) {
  const note =
    item.note || item.fields?.length ? (
      <>
        {item.note ? <FactSentence text={item.note} /> : null}
        {item.fields?.length ? <Fields fields={item.fields} /> : null}
      </>
    ) : null;
  const sentence = item.label ? <LabelledSentence item={item} /> : <FactSentence text={item.text} />;
  // nothing to lead to, or the fact is the file itself: a line of dots would lead nowhere, or to the same words again
  if (!item.refs.length || plainText(item.text) === item.refs[0].path) {
    return (
      <li className="ui-fact fact-alone">
        {item.refs.length ? <Places refs={item.refs} /> : sentence}
        {note ? <span className="ui-fact-note">{note}</span> : null}
      </li>
    );
  }
  return <Fact what={sentence} refs={item.refs} end={item.uses && item.uses.length > 1 ? <PlacesByUse item={item} /> : undefined} note={note} />;
}

function LabelledSentence({ item }: { item: FactItem }) {
  return (
    <span className="fact-labelled">
      <span className="fact-label">{item.label}</span>
      <FactSentence text={item.text} />
    </span>
  );
}

/** the first place, and behind "+3" where the thing is saved, read and deleted */
function PlacesByUse({ item }: { item: FactItem }) {
  const others = new Set(item.refs.map(placeText)).size - 1;
  if (others < 1) return <Places refs={item.refs} />;
  return (
    <span className="ui-places">
      <Place place={item.refs[0]} />
      <Popover trigger={`+${others}`} triggerLabel={`${count(others, 'more place')}, by what happens there`} triggerClassName="ui-link" align="end" title="Where it is used">
        {item.uses?.map((use) => (
          <div key={use.label} className="fact-use">
            <h4>{use.label}</h4>
            <ul className="ui-places-list">
              {use.refs.map((r) => (
                <li key={placeText(r)}>
                  <Place place={r} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Popover>
    </span>
  );
}

const KEY_WORDS = { primary: 'identifies the row', foreign: 'points to another table' } as const;

function Fields({ fields }: { fields: NonNullable<FactItem['fields']> }) {
  return (
    <details className="fact-fields">
      <summary>All {count(fields.length, 'field')}</summary>
      <dl>
        {fields.map((f) => (
          <div key={f.name}>
            <dt>{f.name}</dt>
            <dd>
              {f.type}
              {f.key ? <span className="muted">{f.type ? ', ' : ''}{KEY_WORDS[f.key]}</span> : null}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

/** A file and its size. The bar compares it with the largest one in the list. */
function SizeLine({ item, largest }: { item: FactItem; largest: number }) {
  const [file] = item.refs;
  return (
    <li className="fact-size">
      <span className="fact-size-what">{file ? <Place place={file} /> : <FactSentence text={item.text} />}</span>
      <span className="fact-size-bar" aria-hidden>
        <span style={{ width: `${largest ? Math.max(1, ((item.measure?.value ?? 0) / largest) * 100) : 0}%` }} />
      </span>
      <span className="fact-size-number">{item.measure?.text}</span>
    </li>
  );
}

/** What the list above could not include. */
export function FactGaps({ gaps }: { gaps?: FactGap[] }) {
  if (!gaps?.length) return null;
  return (
    <ul className="fact-gaps" aria-label="Not in this list">
      {gaps.map((g) => (
        <li key={g.text}>
          <span>
            <strong>Not in this list:</strong> {g.text}
          </span>
          <Places refs={g.refs} />
        </li>
      ))}
    </ul>
  );
}
