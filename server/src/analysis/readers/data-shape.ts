/** The layout of a data file: how many records and which fields. Values are never kept. */
import { parse as parseYaml } from 'yaml';
import { extname } from '../parsers/common.js';

export type DataShape =
  /** a list of records, or of plain values (then `fields` is empty) */
  | { kind: 'list'; count: number; fields: string[] }
  | { kind: 'record'; fields: string[] }
  | { kind: 'table'; count: number; fields: string[] };

/** larger YAML files take long to parse and are not worth it for one line of text */
const MAX_YAML_CHARS = 500_000;

/** Null when the file is empty, damaged or of another type. */
export function readDataShape(path: string, text: string): DataShape | null {
  const ext = extname(path);
  try {
    if (ext === '.csv' || ext === '.tsv') return tableShape(text, ext === '.tsv' ? '\t' : ',');
    if (ext === '.jsonl' || ext === '.ndjson') return linesShape(text);
    if (['.json', '.geojson', '.jsonc', '.json5'].includes(ext)) return valueShape(JSON.parse(text.replace(/^\uFEFF/, '')));
    if ((ext === '.yaml' || ext === '.yml') && text.length <= MAX_YAML_CHARS) return valueShape(parseYaml(text));
  } catch {
    return null;
  }
  return null;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function valueShape(value: unknown): DataShape | null {
  if (Array.isArray(value)) return { kind: 'list', count: value.length, fields: commonFields(value) };
  return isRecord(value) ? { kind: 'record', fields: Object.keys(value) } : null;
}

/** Fields of the first record that every other record has too; empty for a list of plain values. */
function commonFields(records: unknown[]): string[] {
  if (!records.length || !records.every(isRecord)) return [];
  return Object.keys(records[0]).filter((key) => records.every((r) => key in r));
}

function linesShape(text: string): DataShape | null {
  const records = text.split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l) as unknown);
  return records.length ? { kind: 'list', count: records.length, fields: commonFields(records) } : null;
}

function tableShape(text: string, separator: string): DataShape | null {
  const rows = tableRows(text.replace(/^\uFEFF?(?:#[^\n]*\n)+/, ''), separator); // some tables start with a note after "#"
  if (!rows.length) return null;
  const fields = rows[0].map((c) => c.trim());
  // without a header the first row holds values, not names
  const hasHeader = fields.some(Boolean) && fields.every((f) => !/^[-+]?\d/.test(f));
  return { kind: 'table', count: rows.length - (hasHeader ? 1 : 0), fields: hasHeader ? fields.filter(Boolean) : [] };
}

/** Rows of a CSV text; a quoted cell may contain the separator and line breaks. */
function tableRows(text: string, separator: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    if (row.length > 1 || row[0].trim()) rows.push(row);
    row = [];
    cell = '';
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === separator) {
      row.push(cell);
      cell = '';
    } else if (c === '\n') endRow();
    else if (c !== '\r' && c !== '\uFEFF') cell += c;
  }
  if (cell || row.length) endRow();
  return rows;
}
