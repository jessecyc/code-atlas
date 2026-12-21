/** A notebook as a page of numbered cells. A press on a cell selects it; lines that a link points to are marked. */
import { memo, useEffect, useMemo, useRef } from 'react';
import { Markdown } from '../../components/Markdown';
import type { Jump } from './CodeViewer';
import type { Lines } from './fileFacts';
import { colouredLines } from './highlight';
import type { NotebookCell } from './notebook';

interface NotebookViewProps {
  cells: NotebookCell[];
  language: string | null;
  selected: Lines | null;
  jump: Jump | null;
  onSelect: (lines: Lines) => void;
}

export function NotebookView({ cells, language, selected, jump, onSelect }: NotebookViewProps) {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (!jump) return;
    const cell = cells.find((c) => c.lines.some((l) => l.line >= jump.start)) ?? cells[cells.length - 1];
    const line = list.current?.querySelector(`[data-line="${jump.start}"]`);
    (line ?? list.current?.children[cell.number - 1])?.scrollIntoView({ block: line ? 'center' : 'start' });
  }, [jump, cells]);
  return (
    <ol className="notebook" ref={list}>
      {cells.map((c) => (
        <Cell key={c.number} cell={c} language={language} {...within(c, selected)} onSelect={onSelect} />
      ))}
    </ol>
  );
}

/** The part of the selection that is in this cell; the same numbers as long as nothing changes, so other cells are left alone. */
function within(cell: NotebookCell, selected: Lines | null): { from: number; to: number } {
  const hit = selected ? cell.lines.filter((l) => l.line >= selected.start && l.line <= selected.end) : [];
  return hit.length ? { from: hit[0].line, to: hit[hit.length - 1].line } : { from: 0, to: 0 };
}

const Cell = memo(function Cell({ cell, language, from, to, onSelect }: { cell: NotebookCell; language: string | null; from: number; to: number; onSelect: (lines: Lines) => void }) {
  const { kind, lines, number } = cell;
  const text = lines.map((l) => l.text).join('\n');
  const coloured = useMemo(() => (kind === 'code' ? colouredLines(text, language) : []), [kind, text, language]);
  const whole = { start: lines[0]?.line ?? 0, end: lines[lines.length - 1]?.line ?? 0 };
  return (
    <li className={`notebook-cell ${kind}${from ? ' is-selected' : ''}`}>
      <button type="button" className="notebook-number" aria-pressed={from === whole.start && to === whole.end && from > 0} disabled={!whole.start} onClick={() => onSelect(whole)}>
        Cell {number}
      </button>
      {kind === 'text' ? (
        <Markdown links="inert">{text}</Markdown>
      ) : (
        <pre>
          {coloured.map((pieces, i) => {
            const { line } = lines[i] ?? { line: 0 };
            return (
              <span key={i} data-line={line} className={line >= from && line <= to && from ? 'notebook-line is-selected' : 'notebook-line'}>
                {pieces.map((p, j) => (
                  <span key={j} className={p.className}>
                    {p.text}
                  </span>
                ))}
                {'\n'}
              </span>
            );
          })}
        </pre>
      )}
    </li>
  );
});
