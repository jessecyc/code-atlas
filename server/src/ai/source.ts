/**
 * The stored text of one project version the way the model may see it: likely secrets scrubbed once more, notebooks as
 * the lines of their cells. Quotes are checked against exactly these lines.
 */
import type { AnalysisBundle, FactRef, InventoryFile } from '@codeatlas/shared';
import { scrubSecrets } from './prompts.js';

const SHORT_LINE = 16;

export interface SourceLine {
  text: string;
  /** line in the file */
  line: number;
  /** notebooks: place of the cell (from 1) and line inside it */
  cell?: number;
  cellLine?: number;
}

export class ProjectSource {
  private readonly files: Map<string, InventoryFile>;
  private readonly cache = new Map<string, SourceLine[] | null>();

  constructor(
    bundle: Pick<AnalysisBundle, 'inventory'>,
    private readonly load: (path: string) => string | null,
  ) {
    this.files = new Map(bundle.inventory.map((f) => [f.path, f]));
  }

  file(path: string): InventoryFile | undefined {
    return this.files.get(path);
  }

  /** null when the file is not part of the project or its text is not stored */
  lines(path: string): SourceLine[] | null {
    let lines = this.cache.get(path);
    if (lines === undefined) {
      lines = this.read(path);
      this.cache.set(path, lines);
    }
    return lines;
  }

  /**
   * The line a fact points at, trimmed; '' when there is none. A very short line ("db:") is followed by the next ones,
   * because it would be too little to quote.
   */
  lineAt(ref: FactRef, maxChars = 160): string {
    const lines = (ref.line !== null && this.lines(ref.path)) || [];
    const at = lines.findIndex((l) => l.line === ref.line);
    let text = lines[at]?.text.trim() ?? '';
    for (let next = at + 1; text && text.length < SHORT_LINE && next <= at + 2; next++) text = `${text} ${lines[next]?.text.trim() ?? ''}`.trim();
    return clip(text, maxChars);
  }

  private read(path: string): SourceLine[] | null {
    const file = this.files.get(path);
    if (!file || file.status === 'excluded') return null;
    const text = this.load(path);
    if (text === null) return null;
    return scrubLines(path.endsWith('.ipynb') ? notebookLines(text) : text.split(/\r?\n/).map((t, i) => ({ text: t, line: i + 1 })));
  }
}

/** Cut between words: half a word at the end could not be quoted. */
export function clip(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const space = text.lastIndexOf(' ', maxChars);
  return `${text.slice(0, space > maxChars / 2 ? space : maxChars)}…`;
}

function scrubLines(lines: SourceLine[]): SourceLine[] {
  const scrubbed = scrubSecrets(lines.map((l) => l.text).join('\n')).split('\n');
  // a secret over several lines (a private key) becomes one marker; line numbers then only survive line by line
  const texts = scrubbed.length === lines.length ? scrubbed : lines.map((l) => scrubSecrets(l.text));
  return lines.map((l, i) => ({ ...l, text: texts[i] }));
}

const CELL_STRING = /^\s*("(?:[^"\\]|\\.)*"),?\s*$/;

/** Jupyter writes every line of a cell as one JSON string on its own line, so the line in the file stays known. */
function notebookLines(text: string): SourceLine[] {
  const out: SourceLine[] = [];
  let cell = 0;
  let cellLine = 0;
  let inCell = false;
  const add = (json: string, line: number) => {
    for (const t of parseString(json).replace(/\n$/, '').split('\n')) out.push({ text: t, line, cell, cellLine: ++cellLine });
  };
  text.split(/\r?\n/).forEach((raw, i) => {
    const start = /^\s*"source":\s*(.*)$/.exec(raw);
    if (!inCell && start) {
      cell++;
      cellLine = 0;
      if (start[1].startsWith('[')) inCell = !start[1].includes(']');
      else if (CELL_STRING.test(start[1])) add(CELL_STRING.exec(start[1])![1], i + 1);
      return;
    }
    if (!inCell) return;
    const line = CELL_STRING.exec(raw);
    if (line) add(line[1], i + 1);
    else inCell = false;
  });
  return out;
}

function parseString(json: string): string {
  try {
    return String(JSON.parse(json));
  } catch {
    return '';
  }
}
