/**
 * The two list patterns.
 *   List + Row    things to open: one frame, a line between rows, the whole row is the link
 *   Index + Fact  facts: what was found, joined by a dotted line to the place it comes from
 */
import type { ReactNode } from 'react';
import { Link, type To } from 'react-router-dom';
import { X } from 'lucide-react';
import type { FactRef } from '@codeatlas/shared';
import { Button } from './Button';
import { Places } from './Place';

export function List({ columns = 1, label, children }: { columns?: 1 | 2; label?: string; children: ReactNode }) {
  return (
    <ul className={columns === 2 ? 'ui-list two' : 'ui-list'} aria-label={label}>
      {children}
    </ul>
  );
}

export interface RowProps {
  title: ReactNode;
  note?: ReactNode;
  /** opens a page; use `onOpen` when the row opens something on the same page */
  to?: To;
  onOpen?: () => void;
  /** in front of the text: an icon with a meaning, or a checkbox */
  lead?: ReactNode;
  /** right end: a count, a Status, a Place or one small button */
  end?: ReactNode;
  /** adds a cross that removes the row; `dismissLabel` names what is removed */
  onDismiss?: () => void;
  dismissLabel?: string;
  current?: boolean;
}

export function Row({ title, note, to, onOpen, lead, end, onDismiss, dismissLabel, current }: RowProps) {
  const cls = ['ui-row', lead ? 'lead' : '', current ? 'is-current' : ''].filter(Boolean).join(' ');
  return (
    <li className={cls}>
      {lead ? <span className="ui-row-lead">{lead}</span> : null}
      <div className="ui-row-main">
        <RowTitle to={to} onOpen={onOpen} current={current}>
          {title}
        </RowTitle>
        {note ? <span className="ui-row-note">{note}</span> : null}
      </div>
      {end || onDismiss ? (
        <div className="ui-row-end">
          {end}
          {onDismiss ? (
            <Button variant="ghost" size="sm" icon aria-label={dismissLabel ?? 'Remove from this list'} onClick={onDismiss}>
              <X size={16} aria-hidden />
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function RowTitle({ to, onOpen, current, children }: { to?: To; onOpen?: () => void; current?: boolean; children: ReactNode }) {
  if (to !== undefined) {
    return (
      <Link className="ui-row-title" to={to} aria-current={current ? 'true' : undefined}>
        {children}
      </Link>
    );
  }
  if (onOpen) {
    return (
      <button type="button" className="ui-row-title" onClick={onOpen} aria-current={current ? 'true' : undefined}>
        {children}
      </button>
    );
  }
  return <span className="ui-row-title">{children}</span>;
}

export function Index({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <ul className="ui-index" aria-label={label}>
      {children}
    </ul>
  );
}

/** One fact. `refs` are the places that prove it; the first is shown and the rest is one click away. */
export function Fact({ what, note, refs, end }: { what: ReactNode; note?: ReactNode; refs?: FactRef[]; end?: ReactNode }) {
  return (
    <li className="ui-fact">
      <span className="ui-fact-what">{what}</span>
      <span className="ui-fact-dots" aria-hidden />
      {end ?? <Places refs={refs ?? []} />}
      {note ? <span className="ui-fact-note">{note}</span> : null}
    </li>
  );
}
