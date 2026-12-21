/** Frame of a page: one title, sections (a heading and space, no box), and the contents list beside long pages. */
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Link, type To } from 'react-router-dom';

/** The one title of a page, what the page is for, and its few actions. */
export function PageHead({ title, lede, actions }: { title: ReactNode; lede?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="ui-head">
      <div className="ui-head-text">
        <h1>{title}</h1>
        {lede ? <p className="ui-head-lede">{lede}</p> : null}
      </div>
      {actions ? <div className="ui-actions">{actions}</div> : null}
    </header>
  );
}

/** A heading and its content. `actions` is the right end of the heading line: a count, one link or one button. */
export function Section({ title, note, actions, id, children }: { title: ReactNode; note?: ReactNode; actions?: ReactNode; id?: string; children: ReactNode }) {
  const generated = useId();
  const titleId = `${id ?? generated}-title`;
  return (
    <section id={id} className="ui-section" aria-labelledby={titleId}>
      <div className="ui-section-head">
        <div>
          <h2 id={titleId}>{title}</h2>
          {note ? <p className="ui-section-note">{note}</p> : null}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export interface TocEntry {
  id: string;
  label: string;
  to: To;
  count?: number;
}

/** Contents list on the left, the chosen part on the right; a scrolling row above the content on small screens. */
export function TocLayout({ label, entries, current, children }: { label: string; entries: TocEntry[]; current: string; children: ReactNode }) {
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [current]);
  return (
    <div className="ui-toc-layout">
      <nav className="ui-toc" aria-label={label} ref={nav}>
        {entries.map((e) => (
          <Link key={e.id} to={e.to} aria-current={e.id === current ? 'true' : undefined}>
            {e.label}
            {e.count === undefined ? null : <span>{e.count.toLocaleString('en-US')}</span>}
          </Link>
        ))}
      </nav>
      <div>{children}</div>
    </div>
  );
}
