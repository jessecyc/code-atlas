/** Lines of a notebook file as the reader sees them in Jupyter: the cell, and the line inside it. */
import type { FactRef } from '@codeatlas/shared';
import { prepareNotebook } from '../parsers/notebook.js';

export class NotebookRefs {
  private readonly cells = new Map<string, Map<number, { cell: number; cellLine: number }>>();

  constructor(private readonly texts: ReadonlyMap<string, string>) {}

  /** the same place, with its cell when it lies in a notebook */
  place(ref: FactRef): FactRef {
    if (!ref.path.endsWith('.ipynb') || ref.line === null) return ref;
    const at = this.cellsOf(ref.path).get(ref.line);
    // the file itself, not a line of its JSON text
    return at ? { path: ref.path, line: ref.line, ...at } : { path: ref.path, line: null };
  }

  /** where the notebook begins for a reader */
  firstCell(path: string): FactRef {
    const [first] = this.cellsOf(path);
    return first ? { path, line: first[0], ...first[1] } : { path, line: null };
  }

  private cellsOf(path: string): Map<number, { cell: number; cellLine: number }> {
    const known = this.cells.get(path);
    if (known) return known;
    const lines = new Map<number, { cell: number; cellLine: number }>();
    const text = this.texts.get(path);
    if (text) prepareNotebook(path, text).cells.forEach((c, i) => c.lineMap.forEach((line, l) => lines.set(line, { cell: i + 1, cellLine: l + 1 })));
    this.cells.set(path, lines);
    return lines;
  }
}
