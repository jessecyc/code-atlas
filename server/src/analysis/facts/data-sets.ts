/** Data files that come with the project, grouped when they have the same fields. */
import type { DataFacts } from '@codeatlas/shared';
import { count } from '@codeatlas/shared';
import { readDataShape, type DataShape } from '../readers/data-shape.js';
import { depthOf, groupBy, nameOf, type FactsContext } from './context.js';

const DATA_FILE = /\.(json|jsonl|ndjson|csv|tsv)$/i;
const SETUP_FILE = /^(package|composer|tsconfig|jsconfig|manifest|vercel|launch|settings|extensions|tasks|renovate|biome|deno|lerna|nx|turbo)[^/]*\.json$|\.config\.json$|^\.|rc\.json$/i;
const MAX_FILE_CHARS = 2_000_000;
const FIELDS_SHOWN = 6;

/** a table whose header cells are this long is text with commas, not a table */
const LONGEST_COLUMN_NAME = 80;

export function buildDataSets(ctx: FactsContext): DataFacts['dataSets'] {
  const shaped = ctx.ownTexts(DATA_FILE).flatMap(({ path, text }) => {
    if (SETUP_FILE.test(nameOf(path)) || ctx.isTest(path) || text.length > MAX_FILE_CHARS) return [];
    const shape = readDataShape(path, text);
    return shape && isDataSet(shape) ? [{ path, shape }] : [];
  });
  const groups = groupBy(shaped, ({ path, shape }) => [path.split('/')[0], depthOf(path), path.slice(path.lastIndexOf('.')), shape.kind, ...shape.fields].join('\u0000'));
  return [...groups.values()]
    .filter((files) => files.length > 1 || files[0].shape.kind !== 'record')
    .map((files) => ({ place: commonPlace(files.map((f) => f.path)), files: files.length, shape: shapeText(files.map((f) => f.shape)), ref: { path: files[0].path, line: 1 } }))
    .sort((a, b) => a.place.localeCompare(b.place));
}

function isDataSet(shape: DataShape): boolean {
  if (shape.kind !== 'table') return shape.fields.length > 0;
  return shape.fields.length > 1 && shape.fields.every((f) => f.length < LONGEST_COLUMN_NAME);
}

/** results/a/summary.csv and results/b/summary.csv -> results/<any>/summary.csv (all paths have the same depth) */
function commonPlace(paths: string[]): string {
  const [first, ...others] = paths.map((p) => p.split('/'));
  return first
    .map((part, i) => {
      if (others.every((o) => o[i] === part)) return part;
      return i === first.length - 1 ? `*${part.slice(part.lastIndexOf('.'))}` : '*';
    })
    .join('/');
}

function shapeText(shapes: DataShape[]): string {
  const [first] = shapes;
  const { fields } = first;
  const shown = fields.slice(0, FIELDS_SHOWN).join(', ') + (fields.length > FIELDS_SHOWN ? ` and ${fields.length - FIELDS_SHOWN} more` : '');
  const several = shapes.length > 1;
  if (first.kind === 'record') return `Each file is one record with the fields ${shown}.`;
  if (first.kind === 'table') return several ? `Each file is a table with the columns ${shown}.` : `A table with ${count(first.count, 'row')} and the columns ${shown}.`;
  return several ? `Each file is a list of records with the fields ${shown}.` : `A list of ${count(first.count, 'record')} with the fields ${shown}.`;
}
