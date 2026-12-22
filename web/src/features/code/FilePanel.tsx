/**
 * Beside the code: an explanation of the file or of the selected lines, and everything that was found in this file, each
 * fact with its line. All of it is proven; the only thing written by AI is the explanation.
 */
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Link2, MessageCircleQuestion, X } from 'lucide-react';
import type { FileContentResponse, SymbolDetailResponse, SymbolInfo } from '@codeatlas/shared';
import { Button, Fact, Index, Place, Skeleton } from '../../components/ui';
import { api, getJson } from '../../lib/api';
import { useProjectParams } from '../../lib/hooks';
import { placeUrl, targetUrl } from '../../lib/nav';
import { useUi } from '../../state/ui';
import { ExplainPanel } from '../ask/ExplainPanel';
import { Breakable } from '../../components/Breakable';
import { Popover } from '../project/Popover';
import { toast } from '../project/toast';
import { parseLines } from './codeModel';
import { namedSymbols, symbolAtLine, type FileFact, type FileFactGroup, type FileLinkGroup, type Lines, type OutlineEntry } from './fileFacts';

interface FilePanelProps {
  data: FileContentResponse;
  groups: FileFactGroup[];
  /** null while they are looked up */
  links: FileLinkGroup[] | null;
  outline: OutlineEntry[];
  selected: Lines | null;
  /** lines in the reader's words; a notebook counts its cells */
  nameOf: (lines: Lines) => string;
  onSelect: (lines: Lines | null) => void;
  /** a press on an entry of the outline */
  onOpen: (entry: OutlineEntry) => void;
}

export function FilePanel({ data, groups, links, outline, selected, nameOf, onSelect, onOpen }: FilePanelProps) {
  return (
    <div className="file-panel">
      {selected ? <SelectedLines data={data} lines={selected} nameOf={nameOf} onClear={() => onSelect(null)} /> : <WholeFile data={data} onSelect={onSelect} />}
      {groups.map((g) => (
        <PanelPart key={g.id} title={g.title} total={g.facts.length}>
          <Shortened items={g.facts}>{(facts) => <FactRows label={g.title} facts={facts} nameOf={nameOf} onSelect={onSelect} />}</Shortened>
          {g.aside?.map(({ text, facts }) => (
            <details key={text} className="file-panel-aside">
              <summary>{text}</summary>
              <FactRows label={text} facts={facts} nameOf={nameOf} onSelect={onSelect} />
            </details>
          ))}
        </PanelPart>
      ))}
      {links === null ? (
        <PanelPart title="Used by">
          <Skeleton lines={3} label="Looking for files that use this one" />
        </PanelPart>
      ) : (
        links.map((g) => (
          <PanelPart key={g.title} title={g.title} total={g.files.length}>
            <Shortened items={g.files}>
              {(shown) => (
                <ul className="file-links">
                  {shown.map((f) => (
                    <li key={f.path}>
                      <Place place={f} />
                    </li>
                  ))}
                </ul>
              )}
            </Shortened>
          </PanelPart>
        ))
      )}
      {outline.length ? (
        <PanelPart title={data.symbols.length ? 'Functions and classes' : 'Sections'} total={outline.length}>
          <Shortened items={outline}>{(shown) => <Outline entries={shown} selected={selected} onOpen={onOpen} />}</Shortened>
        </PanelPart>
      ) : null}
    </div>
  );
}

function PanelPart({ title, total, children }: { title: string; total?: number; children: ReactNode }) {
  return (
    <section className="file-panel-part">
      <h2>
        {title}
        {total && total > 1 ? <span className="file-panel-count">{total.toLocaleString('en-US')}</span> : null}
      </h2>
      {children}
    </section>
  );
}

const SHORT = 8;

/** The first few, and the rest after a press. */
function Shortened<T>({ items, children }: { items: T[]; children: (shown: T[]) => ReactNode }) {
  const [all, setAll] = useState(false);
  const shown = all || items.length <= SHORT + 2 ? items : items.slice(0, SHORT);
  return (
    <>
      {children(shown)}
      {items.length > shown.length ? (
        <button type="button" className="ui-link" onClick={() => setAll(true)}>
          Show all {items.length.toLocaleString('en-US')}
        </button>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// What can be explained
// ---------------------------------------------------------------------------------------------------------------

function WholeFile({ data, onSelect }: { data: FileContentResponse; onSelect: (lines: Lines) => void }) {
  const { projectId, rev } = useProjectParams();
  const last = data.content?.split('\n').length ?? 1;
  return (
    <section className="file-panel-part">
      <ExplainPanel projectId={projectId} rev={rev} subject={{ type: 'code', path: data.path, startLine: 1, endLine: last }} title="Explain this file" />
      <ChooseLines last={last} onSelect={onSelect} />
    </section>
  );
}

function ChooseLines({ last, onSelect }: { last: number; onSelect: (lines: Lines) => void }) {
  const [typed, setTyped] = useState('');
  return (
    <form
      className="choose-lines"
      onSubmit={(e) => {
        e.preventDefault();
        const lines = parseLines(typed, last);
        if (lines) onSelect(lines);
      }}
    >
      <label>
        Or only some lines: press them in the code, or type them here.
        <input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="10-24" inputMode="numeric" />
      </label>
      <Button size="sm" type="submit" disabled={!parseLines(typed, last)}>
        Select
      </Button>
    </form>
  );
}

function SelectedLines({ data, lines, nameOf, onClear }: { data: FileContentResponse; lines: Lines; nameOf: (lines: Lines) => string; onClear: () => void }) {
  const { projectId, rev, pinned } = useProjectParams();
  const around = symbolAtLine(namedSymbols(data.symbols), lines.start);
  const name = nameOf(lines);
  const copy = () => {
    const url = new URL(placeUrl(projectId, { path: data.path, line: lines.start, endLine: lines.end }, pinned ? rev : null), window.location.origin);
    navigator.clipboard.writeText(url.href).then(
      () => toast('The link to these lines was copied.'),
      () => toast('The browser did not allow copying.', { tone: 'info' }),
    );
  };
  return (
    <section className="file-panel-part is-selection">
      <h2>
        {name[0].toUpperCase()}
        {name.slice(1)}
        <Button variant="ghost" size="sm" icon onClick={onClear} aria-label="Select nothing">
          <X size={15} aria-hidden />
        </Button>
      </h2>
      {around ? <PartOf symbol={around} /> : null}
      <ExplainPanel
        projectId={projectId}
        rev={rev}
        subject={{ type: 'code', path: data.path, startLine: lines.start, endLine: lines.end }}
        title={lines.end > lines.start ? 'Explain these lines' : 'Explain this line'}
        variants={lines.end > lines.start ? ['line-by-line', 'concrete'] : []}
      />
      <div className="ui-actions">
        <Button size="sm" onClick={() => useUi.getState().setAskOpen(true)}>
          <MessageCircleQuestion size={14} aria-hidden /> Ask about it
        </Button>
        <Button size="sm" onClick={copy}>
          <Link2 size={14} aria-hidden /> Copy link
        </Button>
      </div>
    </section>
  );
}

/** The function or class the lines belong to, and where it is used. */
function PartOf({ symbol }: { symbol: SymbolInfo }) {
  const { projectId, rev } = useProjectParams();
  const detail = useQuery({
    queryKey: ['rev', projectId, rev, 'symbol', symbol.id],
    queryFn: ({ signal }) => getJson<SymbolDetailResponse>(api.symbol(projectId, rev, symbol.id), signal),
    staleTime: 60_000,
  });
  const callers = detail.data?.callers ?? [];
  return (
    <div className="part-of">
      <p>
        Part of{' '}
        <code>
          <Breakable text={symbol.name} />
        </code>
        {callers.length ? `, which is used in ${callers.length === 1 ? 'one place' : `${callers.length} places`}:` : '.'}
      </p>
      {callers.length ? (
        <Shortened items={callers}>
          {(shown) => (
            <ul>
              {shown.map((c) => (
                <li key={c.id}>
                  <Place place={{ path: c.path, line: c.startLine, endLine: c.endLine }} />
                </li>
              ))}
            </ul>
          )}
        </Shortened>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// What was found
// ---------------------------------------------------------------------------------------------------------------

function FactRows({ label, facts, ...row }: { label: string; facts: FileFact[]; nameOf: (lines: Lines) => string; onSelect: (lines: Lines) => void }) {
  if (!facts.length) return null;
  return <Index label={label}>{facts.map((f, i) => <FactRow key={i} fact={f} {...row} />)}</Index>;
}

function FactRow({ fact, nameOf, onSelect }: { fact: FileFact; nameOf: (lines: Lines) => string; onSelect: (lines: Lines) => void }) {
  const { projectId, rev, pinned } = useProjectParams();
  // long names break after "/", "." or "_", not in the middle of a word
  const text = fact.literal ? (
    <span className="mono">
      <Breakable text={fact.text} />
    </span>
  ) : (
    <Breakable text={fact.text} />
  );
  const what = fact.doorId ? <Link to={targetUrl(projectId, { type: 'door', doorId: fact.doorId }, pinned ? rev : null)}>{text}</Link> : text;
  return <Fact what={what} note={fact.note} end={<LineButtons lines={fact.lines} nameOf={nameOf} onSelect={onSelect} />} />;
}

/** The first place in this file, and a button that lists the others. */
function LineButtons({ lines, nameOf, onSelect }: { lines: Lines[]; nameOf: (lines: Lines) => string; onSelect: (lines: Lines) => void }) {
  const [first, ...more] = lines;
  // the file itself is the place
  if (!first) return <span className="line-whole">the whole file</span>;
  const button = (l: Lines, close?: () => void) => (
    <button
      type="button"
      className="ui-link line-button"
      onClick={() => {
        onSelect(l);
        close?.();
      }}
    >
      {nameOf({ start: l.start, end: l.start })}
    </button>
  );
  return (
    <span className="ui-places">
      {button(first)}
      {more.length ? (
        <Popover trigger={`+${more.length}`} triggerLabel={`${more.length} more ${more.length === 1 ? 'place' : 'places'} in this file`} triggerClassName="ui-link" align="end" width={200} title="Also here">
          {(close) => (
            <ul className="ui-places-list">
              {more.map((l) => (
                <li key={l.start}>{button(l, close)}</li>
              ))}
            </ul>
          )}
        </Popover>
      ) : null}
    </span>
  );
}

function Outline({ entries, selected, onOpen }: { entries: OutlineEntry[]; selected: Lines | null; onOpen: (entry: OutlineEntry) => void }) {
  return (
    <ul className="outline">
      {entries.map((e) => (
        <li key={`${e.start}:${e.name}`}>
          <button type="button" aria-current={e.start === selected?.start && e.end === selected.end ? 'true' : undefined} className={e.inner ? 'is-inner' : undefined} onClick={() => onOpen(e)}>
            <span className="outline-name">
              <Breakable text={e.name} />
            </span>
            {e.note ? <span className="outline-note">{e.note}</span> : null}
          </button>
        </li>
      ))}
    </ul>
  );
}
