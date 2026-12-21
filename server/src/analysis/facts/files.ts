/** Files the app reads, writes and deletes, and what it keeps in the browser. */
import type { DataFacts, FactGap, FactRef } from '@codeatlas/shared';
import { filesGapText, otherPlacesText } from '@codeatlas/shared';
import { escapeRegExp, folderOf, groupBy, uniqueRefs, type FactsContext } from './context.js';
import { PROJECT } from './evaluate.js';
import type { FileOpKind } from './extract/ir.js';
import { placesOf, type KnownPlace } from './places.js';

type FilePlace = DataFacts['files']['items'][number];
interface Use {
  place: string;
  setting: string | null;
  op: FileOpKind;
  ref: FactRef;
  fetched: boolean;
}

/** One use of files in the code. */
interface Operation {
  op: FileOpKind;
  ref: FactRef;
  places: KnownPlace[];
  /** all: the place is decided while running; some: another place than the ones in `places` can be decided while running */
  open: 'all' | 'some' | null;
  /** in the folder the computer has for temporary files */
  temporary: boolean;
  fetched: boolean;
}

const known = new WeakMap<FactsContext, Operation[]>();

function fileOperations(ctx: FactsContext): Operation[] {
  if (!known.has(ctx)) known.set(ctx, readOperations(ctx));
  return known.get(ctx)!;
}

function readOperations(ctx: FactsContext): Operation[] {
  const operations = ctx.found('files');
  const renames = new Set(operations.filter((o) => o.moved).map((o) => o.path));
  return operations
    .filter((o) => !o.onlyIf || ctx.values(o.onlyIf, o).length > 0)
    .map((o) => {
      const { values: found, open } = ctx.follow(o.place, o);
      const values = found.map((v) => fromNotebook(o.path, v));
      // "write x.tmp, then rename it to x" is writing x
      const places = withManyFiles(withRunFolders(possiblePlaces(ctx, placesOf(values)).filter((p) => !(renames.has(o.path) && /\.(tmp|temp|part)$/.test(p.place)))), open);
      const temporary = values.some((v) => v.startsWith('<temp>'));
      const isKnown = temporary || values.some((v) => /^https?:/.test(v) || /\.(tmp|temp|part)$/.test(v));
      return { op: o.op, ref: ctx.ref(o.path, o.line), places, open: places.length ? (open ? 'some' : null) : isKnown ? null : 'all', temporary, fetched: o.fetched ?? false };
    });
}

/** lines that delete a file, or save one, whose name is decided while running */
export const undecidedDeletes = (ctx: FactsContext): FactRef[] => uniqueRefs(fileOperations(ctx).flatMap((o) => (o.open === 'all' && o.op === 'delete' ? [o.ref] : [])));
export const undecidedSaves = (ctx: FactsContext): FactRef[] => uniqueRefs(fileOperations(ctx).flatMap((o) => (o.open && o.op === 'write' ? [o.ref] : [])));

export function buildFiles(ctx: FactsContext): DataFacts['files'] {
  const operations = fileOperations(ctx);
  const uses = operations.flatMap(({ op, ref, places, fetched }): Use[] => places.filter((p) => !INSTALLED.test(p.place)).map((p) => ({ ...p, place: insideProject(ctx, p.place), op, ref, fetched })));
  const items = mergePlaces([...groupBy(uses, (u) => u.place)].map(([place, all]) => filePlace(ctx, place, all)));
  const at = (which: (o: Operation) => boolean) => uniqueRefs(operations.filter(which).map((o) => o.ref));
  const left = at((o) => o.open === 'all');
  const more = at((o) => o.open === 'some');
  const gap = (text: string, refs: FactRef[]): FactGap[] => (refs.length ? [{ kind: 'decided-while-running', text, refs, count: refs.length }] : []);
  const temporary = { writtenAt: at((o) => o.temporary && o.op === 'write'), deletedAt: at((o) => o.temporary && o.op === 'delete') };
  return {
    items: items.sort((a, b) => a.place.localeCompare(b.place)),
    gaps: [...gap(filesGapText(left.length, items.length > 0), left), ...gap(otherPlacesText(more.length), more), ...ctx.readingGaps()],
    ...(temporary.writtenAt.length + temporary.deletedAt.length ? { temporary } : {}),
  };
}

/** folders that installing fills: notes a program keeps there are not data of the app */
const INSTALLED = /(^|\/)(node_modules|\.?venv|__pycache__|site-packages)(\/|$)/;

/** `../data/x.csv` handed on by a notebook or script in a folder: the file of that name in the project, when there is one */
function insideProject(ctx: FactsContext, place: string): string {
  const inside = place.replace(/^(\.\.\/)+/, '');
  return inside !== place && ctx.files.has(inside) ? inside : place;
}

function filePlace(ctx: FactsContext, place: string, uses: Use[]): FilePlace {
  const at = (op: FileOpKind) => uniqueRefs(uses.filter((u) => u.op === op).map((u) => u.ref));
  const fetchedAt = uniqueRefs(uses.filter((u) => u.fetched).map((u) => u.ref));
  return { place, orInside: uses.find((u) => u.setting)?.setting ?? null, inProject: isInProject(ctx, place), readAt: at('read'), writtenAt: at('write'), deletedAt: at('delete'), ...(fetchedAt.length ? { fetchedAt } : {}) };
}

function isInProject(ctx: FactsContext, place: string): boolean {
  if (/^[<~/]/.test(place)) return false;
  if (!place.includes('*')) return ctx.files.has(place) || ctx.files.has(`${place}/`);
  const asPattern = patternOf(place);
  return ctx.paths.some((p) => asPattern.test(p));
}

const patternOf = (place: string): RegExp => new RegExp(`^${place.split(/\*+/).map(escapeRegExp).join('[^/]*')}$`);

/** "web/<any>/<any>" from code that walks through folders is "web/<any>"; nothing lies inside a file */
function possiblePlaces(ctx: FactsContext, places: KnownPlace[]): KnownPlace[] {
  return places
    .map((p) => ({ ...p, place: p.place.replace(/(\/\*){2,}$/, '/*') }))
    .filter((p) => !p.place.split('/').some((_, i, parts) => i > 0 && ctx.files.has(parts.slice(0, i).join('/'))));
}

const MIN_RUN_FOLDERS = 3;

/** one line of code that writes the same file into three or more sister folders writes results/<any>/report.md */
function withRunFolders(places: KnownPlace[]): KnownPlace[] {
  const depth = Math.max(0, ...places.map((p) => p.place.split('/').length));
  let out = places;
  for (let level = 1; level < depth - 1; level++) {
    const asAny = (place: string) => place.split('/').map((part, i) => (i === level ? '*' : part)).join('/');
    const sisters = groupBy(out.filter((p) => p.place.split('/').length > level + 1), (p) => asAny(p.place));
    const runs = new Map([...sisters].filter(([, same]) => same.length >= MIN_RUN_FOLDERS));
    out = [...out.filter((p) => !runs.has(asAny(p.place))), ...[...runs].map(([place, same]) => ({ place, setting: same.find((p) => p.setting)?.setting ?? null }))];
  }
  return out;
}

/** a notebook runs in its own folder, so `data/x.csv` in notebooks/a.ipynb is notebooks/data/x.csv */
function fromNotebook(path: string, value: string): string {
  return path.endsWith('.ipynb') && /^[\w.]/.test(value) && !/^\w+:/.test(value) ? `${PROJECT}/${folderOf(path)}/${value}` : value;
}

const MANY_FILES = 5;
const TOO_MANY_FILES = 12;

/** One line of code that handles many files of a folder is about the folder. A few names are kept when they are surely all of them. */
function withManyFiles(places: KnownPlace[], open: boolean): KnownPlace[] {
  const asAny = (place: string) => place.replace(/[^/]*?(\.[^./*]+)?$/, '*$1');
  const most = open ? MANY_FILES : TOO_MANY_FILES;
  return [...groupBy(places, (p) => asAny(p.place))].flatMap(([place, same]) => (same.length < most ? same : [{ place, setting: same.find((p) => p.setting)?.setting ?? null }]));
}

/** one file that is saved among many that are only read must not make it look as if all of them were saved */
const isUsedLike = (wide: FilePlace, narrow: FilePlace): boolean => (!narrow.writtenAt.length || wide.writtenAt.length > 0) && (!narrow.deletedAt.length || wide.deletedAt.length > 0);

/** `data/cases/*` is `data/cases/*.json` when that is listed too; a folder written as `*` takes in its examples */
function mergePlaces(places: FilePlace[]): FilePlace[] {
  const kept = new Map(places.map((p) => [p.place, p]));
  for (const p of places) {
    const wider = places.find((q) => q !== p && kept.has(q.place) && q.place !== p.place && contains(q.place, p.place) && isUsedLike(kept.get(q.place)!, p));
    if (!wider) continue;
    const into = kept.get(wider.place)!;
    into.readAt = uniqueRefs([...into.readAt, ...p.readAt]);
    into.writtenAt = uniqueRefs([...into.writtenAt, ...p.writtenAt]);
    into.deletedAt = uniqueRefs([...into.deletedAt, ...p.deletedAt]);
    if (p.fetchedAt) into.fetchedAt = uniqueRefs([...(into.fetchedAt ?? []), ...p.fetchedAt]);
    into.orInside ??= p.orInside;
    kept.delete(p.place);
  }
  return [...kept.values()];
}

function contains(wide: string, narrow: string): boolean {
  if (narrow.endsWith('/*') && wide.startsWith(narrow) && !wide.slice(narrow.length).includes('/')) return true;
  const folders = wide.slice(0, wide.lastIndexOf('/') + 1);
  return folders.includes('/*/') && patternOf(wide).test(narrow) && !patternOf(narrow).test(wide);
}

export function buildBrowser(ctx: FactsContext): DataFacts['browser'] {
  const found = ctx.found('browser').flatMap((b) => ctx.values(b.key, b).filter((key) => /[^*]/.test(key)).map((key) => ({ ...b, key, ref: ctx.ref(b.path, b.line) })));
  // `view.system`, read by its name, is one of the values that `view.*` stands for
  const wider = (u: (typeof found)[number]) => found.find((w) => w.area === u.area && w.key !== u.key && w.key.includes('*') && patternOf(w.key).test(u.key));
  const uses = found.map((u) => ({ ...u, key: wider(u)?.key ?? u.key }));
  return [...groupBy(uses, (u) => `${u.area}|${u.key}`).values()].map((all) => ({
    area: all[0].area,
    key: all[0].key,
    readAt: uniqueRefs(all.filter((u) => u.op === 'read').map((u) => u.ref)),
    writtenAt: uniqueRefs(all.filter((u) => u.op === 'write').map((u) => u.ref)),
  }));
}
