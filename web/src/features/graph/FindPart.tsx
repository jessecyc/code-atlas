/** "Find a part": type a few letters of a folder or file name and go there in the diagram. */
import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import { Search } from 'lucide-react';
import { errorMessage } from '../../lib/api';
import { useFindPart } from './data';

const TYPING_PAUSE_MS = 200;

export function FindPart({ projectId, rev, onPick }: { projectId: string; rev: string; onPick: (nodeId: string) => void }) {
  const [typed, setTyped] = useState('');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  useEffect(() => {
    const timer = setTimeout(() => setQuery(typed), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  const found = useFindPart(projectId, rev, query);
  const results = (found.data?.results ?? []).flatMap((r) => {
    const id = r.target.type === 'node' ? r.target.nodeId : r.target.type === 'code' ? `file:${r.target.path}` : null;
    return id ? [{ id, label: r.label, detail: r.detail }] : [];
  });
  const shown = open && query.trim().length >= 2;
  const pick = (id: string) => {
    setOpen(false);
    setTyped('');
    onPick(id);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && results.length) {
      e.preventDefault();
      setActive((active + step + results.length) % results.length);
    } else if (e.key === 'Enter' && results[active]) {
      e.preventDefault();
      pick(results[active].id);
    } else if (e.key === 'Escape' && shown) {
      e.stopPropagation();
      setOpen(false);
    }
  };

  return (
    <div className="dg-find">
      <Search size={15} aria-hidden />
      <input
        type="search"
        role="combobox"
        className="input"
        placeholder="Find a folder or file"
        aria-label="Find a folder or file"
        aria-expanded={shown}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={shown && results[active] ? `${listId}-${active}` : undefined}
        value={typed}
        onChange={(e) => {
          setTyped(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      {shown ? (
        <div className="dg-find-panel">
          <ul id={listId} role="listbox" aria-label="Found">
            {results.map((r, i) => (
              // pressed, not clicked: the field must not lose the list before the choice arrives
              <li key={r.id} id={`${listId}-${i}`} role="option" aria-selected={i === active} onMouseDown={(e) => { e.preventDefault(); pick(r.id); }} onMouseEnter={() => setActive(i)}>
                {r.label}
                {r.detail ? <span>{r.detail}</span> : null}
              </li>
            ))}
          </ul>
          {results.length ? null : <p role="status">{found.isError ? errorMessage(found.error).message : found.isFetching ? 'Looking…' : `Nothing is called “${query.trim()}”. Try a part of the name.`}</p>}
        </div>
      ) : null}
    </div>
  );
}
