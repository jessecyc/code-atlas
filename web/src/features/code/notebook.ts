/**
 * A notebook the way Jupyter shows it: numbered cells of text and code. Jupyter writes every line of a cell as one JSON
 * string on its own line, so each line keeps its place in the file. The server numbers cells the same way.
 */
export interface NotebookLine {
  text: string;
  /** line in the file */
  line: number;
}
export interface NotebookCell {
  /** from 1 */
  number: number;
  kind: 'code' | 'text';
  lines: NotebookLine[];
}

const ONE_STRING = /^\s*("(?:[^"\\]|\\.)*"),?\s*$/;

/** null when the file is not written the usual way; it is then shown as it is. */
export function notebookCells(content: string): NotebookCell[] | null {
  const cells: NotebookCell[] = [];
  let kind: NotebookCell['kind'] = 'code';
  let open: NotebookCell | null = null;
  const add = (cell: NotebookCell, json: string, line: number) => {
    for (const text of unquoted(json).replace(/\n$/, '').split('\n')) cell.lines.push({ text, line });
  };
  content.split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1;
    if (open) {
      const text = ONE_STRING.exec(raw);
      if (text) add(open, text[1], line);
      else open = null;
      return;
    }
    const type = /^\s*"cell_type":\s*"(\w+)"/.exec(raw);
    if (type) kind = type[1] === 'code' ? 'code' : 'text';
    const source = /^\s*"source":\s*(.*)$/.exec(raw);
    if (!source) return;
    const cell: NotebookCell = { number: cells.length + 1, kind, lines: [] };
    cells.push(cell);
    if (source[1].startsWith('[')) open = source[1].includes(']') ? null : cell;
    else if (ONE_STRING.test(source[1])) add(cell, ONE_STRING.exec(source[1])![1], line);
  });
  return cells.length ? cells : null;
}

function unquoted(json: string): string {
  try {
    return String(JSON.parse(json));
  } catch {
    return '';
  }
}

/** Lines of the file in the words of the notebook: "cell 3, line 26", "cell 3, lines 2 to 9", "cells 3 to 5". */
export function cellText(cells: NotebookCell[], start: number, end: number = start): string | null {
  const inside = cells.flatMap((c) => c.lines.flatMap((l, i) => (l.line >= start && l.line <= end ? [{ cell: c, at: i + 1 }] : [])));
  const [first] = inside;
  const last = inside[inside.length - 1];
  if (!first) return null;
  if (first.cell !== last.cell) return `cells ${first.cell.number} to ${last.cell.number}`;
  const name = `cell ${first.cell.number}`;
  if (inside.length === first.cell.lines.length) return name;
  return first.at === last.at ? `${name}, line ${first.at}` : `${name}, lines ${first.at} to ${last.at}`;
}
