import { useId, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import './reading.css';

/** A row of a list that opens in place. Its content is only made while it is open. */
export function DisclosureRow({ title, note, end, children }: { title: ReactNode; note?: ReactNode; end?: ReactNode; children: () => ReactNode }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  return (
    <li className="open-row">
      <button type="button" aria-expanded={open} aria-controls={open ? panel : undefined} onClick={() => setOpen(!open)}>
        <ChevronRight size={16} aria-hidden />
        <span className="open-row-text">
          <span className="ui-row-title">{title}</span>
          {note ? <span className="ui-row-note">{note}</span> : null}
        </span>
        {end ? <span className="open-row-end">{end}</span> : null}
      </button>
      {open ? (
        <div id={panel} className="open-row-content">
          {children()}
        </div>
      ) : null}
    </li>
  );
}
