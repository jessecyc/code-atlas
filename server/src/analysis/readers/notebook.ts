/** Notebooks: their first heading and how many code cells they have. */
import { plainInline, readBlocks } from './markdown.js';

export interface NotebookFacts {
  /** the first heading of the first text cell */
  title: string | null;
  /** 1-based, as counted in Jupyter from the top */
  titleCell: number | null;
  /** line in the .ipynb file */
  titleLine: number | null;
  codeCells: number;
}

interface Cell {
  cell_type?: string;
  source?: string | string[];
}

export function readNotebook(text: string): NotebookFacts | null {
  let cells: Cell[];
  try {
    const doc = JSON.parse(text) as { cells?: Cell[] };
    if (!Array.isArray(doc.cells)) return null;
    cells = doc.cells;
  } catch {
    return null;
  }
  const codeCells = cells.filter((c) => c.cell_type === 'code').length;
  const at = cells.findIndex((c) => c.cell_type === 'markdown');
  const heading = at < 0 ? undefined : readBlocks([cells[at].source ?? ''].flat().join('')).find((b) => b.kind === 'heading');
  if (!heading) return { title: null, titleCell: null, titleLine: null, codeCells };
  return { title: plainInline(heading.raw), titleCell: at + 1, titleLine: lineOfJsonText(text, heading.raw), codeCells };
}

/** The line of the .ipynb file that holds this text; notebooks store it as a JSON string, sometimes with \u escapes. */
function lineOfJsonText(file: string, text: string): number | null {
  const asWritten = JSON.stringify(text).slice(1, -1);
  const escaped = asWritten.replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const at = [asWritten, escaped].map((s) => file.indexOf(s)).find((i) => i >= 0);
  return at === undefined ? null : file.slice(0, at).split('\n').length;
}
