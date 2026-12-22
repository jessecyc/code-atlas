/**
 * One file in the middle of its neighbours: on the left the files that use it, in the middle its functions, on the right
 * what it uses. A line starts at the function that makes the call.
 */
import { useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Database } from 'lucide-react';
import type { BlueprintFileResponse } from '@codeatlas/shared';
import { Breakable } from '../../components/Breakable';
import type { Shown, Urls } from './data';
import { LAYER_LOOK } from './layers';
import { across, Lines, useMeasured, type Line } from './lines';
import { callText } from './names';

const MAX_ROWS = 14;
const DOES = /^(saves|reads|asks|contacts) /;

export function Relations({ data, shown, names, urls }: { data: BlueprintFileResponse; shown: Shown; names: Map<string, string>; urls: Urls }) {
  const root = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const { file, functions } = data;
  const parts = useMemo(() => {
    // what other files call comes first: that is what the file is there for
    const connected = functions.filter((f) => f.calledFrom.length || f.calls.length || f.does.length).sort((a, b) => Number(b.calledFrom.length > 0) - Number(a.calledFrom.length > 0) || a.line - b.line);
    const rows = connected.slice(0, MAX_ROWS);
    return {
      rows,
      more: connected.length - rows.length,
      inside: functions.length - connected.length,
      users: [...new Set(data.usedBy.map((l) => l.from))].filter((p) => shown.byPath.has(p)),
      used: [...new Set(data.uses.map((l) => l.to))].filter((p) => shown.byPath.has(p)),
      things: [...new Set(rows.flatMap((f) => f.does.map((d) => d.replace(DOES, ''))))],
    };
  }, [functions, data, shown]);
  const { rows, users, used, things } = parts;
  const measured = useMeasured(root, `${file.path}|${rows.length}|${users.length}|${used.length}`);

  const lines = useMemo((): Line[] => {
    const out: Line[] = [];
    const add = (from: string, to: string, color: string, dashed = false) => {
      const [a, b] = [measured.at.get(from), measured.at.get(to)];
      if (!a || !b) return;
      const look = hovered ? (hovered === from || hovered === to ? 'strong' : 'faint') : 'quiet';
      out.push({ id: `${from}>${to}`, d: across(a, b), look, color, arrow: true, dashed });
    };
    const color = (p: string) => LAYER_LOOK[shown.byPath.get(p)?.layer ?? 'logic'].color;
    const asks = (p: string) => data.usedBy.some((l) => l.from === p && l.kind === 'asks') || data.uses.some((l) => l.to === p && l.kind === 'asks');
    for (const p of users) {
      const called = rows.filter((f) => f.calledFrom.some((c) => c.path === p));
      for (const f of called) add(`L:${p}`, `F:${f.name}`, color(p));
      if (!called.length) add(`L:${p}`, 'F:', color(p), asks(p));
    }
    for (const p of used) {
      const calling = rows.filter((f) => f.calls.some((c) => c.path === p));
      for (const f of calling) add(`F:${f.name}`, `R:${p}`, color(p));
      if (!calling.length) add('F:', `R:${p}`, color(p), asks(p));
    }
    for (const t of things) for (const f of rows) if (f.does.some((d) => d.replace(DOES, '') === t)) add(`F:${f.name}`, `T:${t}`, 'var(--layer-data)');
    return out;
  }, [measured, hovered, rows, users, used, things, shown, data]);

  const hover = (key: string) => ({
    'data-at': key,
    onMouseEnter: () => setHovered(key),
    onMouseLeave: () => setHovered(null),
    onFocus: () => setHovered(key),
    onBlur: () => setHovered(null),
  });
  const near = (p: string, side: 'L' | 'R') => {
    const other = shown.byPath.get(p)!;
    return (
      <Link key={p} to={urls.file(p)} className="bp-near" style={{ '--layer': LAYER_LOOK[other.layer].color } as CSSProperties} {...hover(`${side}:${p}`)}>
        <strong>
          <Breakable text={names.get(p) ?? p} />
        </strong>
        <span lang="und">{other.job?.text ?? other.because}</span>
      </Link>
    );
  };

  return (
    <div className="bp-relations" ref={root}>
      <Lines lines={lines} measured={measured} />
      <div className="bp-col">
        <h3>Used by</h3>
        {users.length ? users.map((p) => near(p, 'L')) : <p className="muted small">No other file of the app loads it.</p>}
      </div>
      <div className="bp-col" style={{ '--layer': LAYER_LOOK[file.layer].color } as CSSProperties}>
        <h3>This file</h3>
        <div className="bp-self">
          <strong {...hover('F:')}>{file.name}</strong>
          {rows.map((f) => (
            <Link key={`${f.name}${f.line}`} to={urls.code(file.path, f.line, f.endLine)} className="bp-fn" title={f.doc ?? undefined} {...hover(`F:${f.name}`)}>
              <strong>
                <Breakable text={callText(f.name)} />
              </strong>
              {f.doc ? <span lang="und">{f.doc}</span> : null}
            </Link>
          ))}
          {parts.more ? <span className="bp-self-more">and {parts.more} more, in the table below</span> : null}
          {parts.inside ? (
            <span className="bp-self-more">
              {parts.inside} {parts.inside === 1 ? 'function is' : 'functions are'} used only inside this file
            </span>
          ) : null}
        </div>
      </div>
      <div className="bp-col">
        <h3>Uses</h3>
        {used.map((p) => near(p, 'R'))}
        {things.map((t) => (
          <span key={t} className="bp-near thing" {...hover(`T:${t}`)}>
            <Database size={13} aria-hidden /> <Breakable text={t} />
          </span>
        ))}
        {!used.length && !things.length ? <p className="muted small">It uses no other file of the app.</p> : null}
      </div>
    </div>
  );
}
