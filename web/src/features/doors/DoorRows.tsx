/** Entries of one section: the area on the left, its entries on the right, each with what it does in up to three words. */
import { Fragment } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { Door } from '@codeatlas/shared';
import { Row } from '../../components/ui';
import { Breakable } from '../flow/Breakable';
import { doorSearch } from './address';
import { effectTags, entryName, entryNote, type AreaGroup } from './entries';
import { EFFECT_ICONS } from './effectIcons';

/** Screen texts each in their own quotation marks, and in their own language; what is copied from the code as code. */
export function EntryName({ door }: { door: Door }) {
  const { text, screenTexts, more, literal } = entryName(door);
  if (!screenTexts.length) {
    return literal ? (
      <span className="door-literal">
        <Breakable text={text} />
      </span>
    ) : (
      <span lang="und" dir="auto">
        {text}
      </span>
    );
  }
  return (
    <>
      {screenTexts.map((t, i) => (
        <Fragment key={t}>
          {i ? <span className="door-name-join"> · </span> : null}
          <span lang="und" dir="auto">
            “{t}”
          </span>
        </Fragment>
      ))}
      {more ? <span className="door-name-join"> and {more} more</span> : null}
    </>
  );
}

export function DoorRows({ groups }: { groups: AreaGroup[] }) {
  return (
    <div className="ui-card doors-areas">
      {groups.map(({ area, doors }) => (
        <div key={area} className="doors-area">
          <h3>{area}</h3>
          <ul>
            {doors.map((d) => (
              <DoorRow key={d.id} door={d} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function DoorRow({ door }: { door: Door }) {
  const [sp] = useSearchParams();
  return <Row title={<EntryName door={door} />} note={<Note door={door} />} to={{ search: doorSearch(sp, door.id) }} end={<Effects door={door} />} />;
}

function Note({ door }: { door: Door }) {
  const { literal, quote, text } = entryNote(door);
  if (!literal && !quote && !text) return null;
  return (
    <span className="door-note">
      {literal ? (
        <span className="door-literal">
          <Breakable text={literal} />
        </span>
      ) : null}
      {quote ? (
        <span lang="und" dir="auto">
          “{quote}”
        </span>
      ) : null}
      {text ? <span>{text}</span> : null}
    </span>
  );
}

function Effects({ door }: { door: Door }) {
  const tags = effectTags(door);
  if (!tags.length) return null;
  return (
    <ul className="door-effects" aria-label="What it does">
      {tags.map(({ kind, text }) => {
        const Icon = EFFECT_ICONS[kind];
        return (
          <li key={text}>
            <Icon size={14} aria-hidden />
            {text}
          </li>
        );
      })}
    </ul>
  );
}
