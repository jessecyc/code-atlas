/**
 * The first map: at most nine boxes and a person, and the arrows between them.
 *
 * It adds nothing to the architecture build, it only shows less of it: parts of the running app, what they store and
 * the services they contact. Every box and arrow carries the lines that show it (checkStartMap in validate.ts
 * removes what does not). Development folders, tests and shared code are listed under the map with the reason.
 */
import type { ArchEdge, ArchNode, DataModelFacts, FactRef, InventoryFile, MapArrow, MapBox, Quote, SourceRef, StartMap } from '@codeatlas/shared';
import { NotebookRefs } from '../flows/notebook-refs.js';
import type { InsightInput } from '../insight/index.js';
import { ADDRESS_AT_RUNTIME, isCatchAll } from './connections.js';
import type { BuildContext, FileEntry, Proof, StartCommand, UnitInfo } from './context.js';
import { enginesText } from './databases.js';
import { isUpkeep, readsData, storeFacts, type StoreFacts } from './externals.js';
import { commandsIn, isStartProgram, PERSON_ID, personActions } from './person.js';
import { SharedCode } from './shared-code.js';
import { commandNames } from './starts.js';
import { isTooling } from './tooling.js';
import { productCode, unitStats } from './units.js';
import { basename, dirname, listText, plural, segments } from './util.js';
import { checkStartMap } from './validate.js';

/** boxes beside the person; a map with more cannot be read at a glance */
const MAX_BOXES = 9;
const MAX_PROOF = 6;

/** a box while the map is put together */
interface Draft {
  box: MapBox;
  /** program files drawn in this box */
  files: string[];
  /** every file that belongs to it, settings included */
  owned: string[];
  unit: UnitInfo | null;
  language: string | null;
  technology: string | null;
}

const outsideBox = (box: MapBox): Draft => ({ box, files: [], owned: [], unit: null, language: null, technology: null });

export function buildStartMap({ ctx, bundle, contents }: InsightInput): StartMap {
  const { parts, shared } = draftParts(ctx);
  const drafts = [...joinTwins(ctx, parts), ...storeBoxes(ctx, bundle.dataModel), ...serviceBoxes(ctx)];
  const arrows = collectArrows(ctx, drafts, shared).filter((a) => !readsOnlySettings(ctx, a));
  const connected = new Set(arrows.flatMap((a) => [a.from, a.to]));
  const shown = drafts.filter((d) => d.unit || connected.has(d.box.id) || isSetUp(ctx, d.box));
  const { kept, left } = mostImportant(ctx, shown, arrows);
  const person = personBox(ctx, kept, arrows);

  const ids = new Set([...kept.map((d) => d.box.id), ...(person ? [person.id] : [])]);
  const map: StartMap = {
    boxes: [...(person ? [person] : []), ...distinctTitles(kept).map((d) => d.box)],
    arrows: foldSharedCode(arrows.filter((a) => ids.has(a.from) && ids.has(a.to))),
    asides: [...left.map(leftOutAside), ...developmentAsides(ctx), ...shared, ...testAndExampleAsides(ctx)],
  };
  const notebooks = new NotebookRefs(contents);
  for (const x of [...map.boxes, ...map.arrows]) x.proof = x.proof.map((r) => (r.cell ? r : notebooks.place(r)));
  return checkStartMap(map, { contents, filesOf: (id) => drafts.find((d) => d.box.id === id)?.owned ?? [], isSettings: (path) => isSettingsFile(ctx, path) });
}

// ---------------------------------------------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------------------------------------------

type Aside = StartMap['asides'][number];

const factRef = (p: Proof): FactRef => ({ path: p.path, line: p.line });
const pathsOf = (files: FileEntry[]): string[] => files.map((f) => f.inv.path);

function quoteOf(node: ArchNode | undefined): Quote | null {
  const d = node?.documented;
  if (!d) return null;
  const ref: FactRef = { path: d.ref.path, line: d.ref.startLine ?? 1 };
  return { text: d.text, ref: d.ref.endLine && d.ref.endLine > ref.line! ? { ...ref, endLine: d.ref.endLine } : ref };
}

const LANGUAGES: Record<string, string> = {
  javascript: 'JavaScript', typescript: 'TypeScript', python: 'Python', go: 'Go', java: 'Java', kotlin: 'Kotlin', rust: 'Rust', ruby: 'Ruby', php: 'PHP',
  csharp: 'C#', c: 'C', cpp: 'C++', swift: 'Swift', r: 'R', scala: 'Scala', dart: 'Dart', elixir: 'Elixir', vue: 'Vue', svelte: 'Svelte', astro: 'Astro',
};

/** the language most of the files are written in */
function mainLanguage(ctx: BuildContext, files: string[]): string | null {
  const count = new Map<string, number>();
  for (const p of files) {
    const name = LANGUAGES[ctx.files.get(p)?.inv.language ?? ''];
    if (name) count.set(name, (count.get(name) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

const folderText = (ctx: BuildContext, u: UnitInfo): string => listText(u.folders.map((f) => (f === '' ? 'top folder' : ctx.files.has(f) ? f : `${f}/`)), 3);
/** "server/ · JavaScript, Express" */
const subText = (folder: string, language: string | null, technology: string | null | undefined): string => [folder, [language, technology].filter(Boolean).join(', ')].filter(Boolean).join(' · ');

/** what a part is called; the folder stands below it, exactly as written */
function titleOf(ctx: BuildContext, u: UnitInfo, files: FileEntry[]): string {
  switch (u.kind) {
    case 'client':
      return 'Web page';
    case 'service':
      if (u.tags.includes('web-ui')) return 'Web app';
      // set up for a hosting service, and nothing in it starts a server: the service runs it
      return u.tags.includes('hosted') && unitStats(files).servers === 0 ? 'Online service' : 'Server';
    case 'worker':
      return 'Background job';
    case 'pipeline':
      return 'Scheduled data job';
    case 'notebook':
      return 'Notebooks';
    case 'cli':
      return isStartProgram(ctx, u) ? 'Start program' : 'Command-line program';
    default:
      return 'Code library';
  }
}

/** every file that was read in the folders of a part, the same number its contents show */
/** without the tests, which are listed under the map as "Tests": a file is counted in one place */
const allFiles = (ctx: BuildContext, u: UnitInfo): string[] => (ctx.nodes.get(u.id)?.files ?? []).filter((p) => !isCodeOf('test', ctx.files.get(p)!.inv));
/** "37 files besides tests": the folder itself holds more than the number says */
function sizeText(ctx: BuildContext, units: UnitInfo[]): string {
  const own = units.reduce((n, u) => n + allFiles(ctx, u).length, 0);
  const all = units.reduce((n, u) => n + (ctx.nodes.get(u.id)?.files.length ?? 0), 0);
  return `${plural(own, 'file')}${all > own ? ' besides tests' : ''}`;
}

function partFacts(ctx: BuildContext, u: UnitInfo, files: FileEntry[]): string[] {
  const st = unitStats(files);
  const jobs = st.pipelineJobs + st.jobs;
  const addresses = addressesOf(ctx, pathsOf(files)).size;
  const commands = u.kind === 'notebook' ? 0 : commandsIn(ctx, u).length;
  const notebooks = u.kind === 'notebook' && files.every((f) => f.inv.fileClass === 'notebook');
  // a server that picks its answers with if and else has no list of addresses that could be counted for sure
  const listed = !st.frameworks.has('http') && addresses > 0;
  return [
    ...(listed ? [plural(addresses, 'address', 'addresses')] : []),
    ...(st.uiComponents ? [plural(st.uiComponents, 'piece of the screen', 'pieces of the screen')] : []),
    ...(jobs ? [plural(jobs, 'job')] : []),
    ...(commands ? [plural(commands, 'command')] : []),
    notebooks ? plural(files.length, 'notebook') : sizeText(ctx, [u]),
  ];
}

function partDraft(ctx: BuildContext, u: UnitInfo): Draft {
  const code = productCode(ctx, u);
  const files = pathsOf(code);
  const draws = u.kind === 'client' || u.kind === 'notebook' || (u.kind === 'service' && u.tags.includes('web-ui'));
  const language = u.kind === 'notebook' ? 'Jupyter' : mainLanguage(ctx, files);
  return {
    unit: u,
    files,
    owned: allFiles(ctx, u).filter((p) => ctx.files.get(p)?.inv.fileClass !== 'test'),
    language,
    technology: u.frameworks[0] ?? null,
    box: {
      id: u.id,
      column: draws ? 'see' : 'work',
      title: titleOf(ctx, u, code),
      sub: subText(folderText(ctx, u), language, u.frameworks[0]),
      nodeIds: [u.id],
      versions: [],
      facts: partFacts(ctx, u, code),
      quote: quoteOf(ctx.nodes.get(u.id)),
      proof: dedupe(u.proof.map(factRef)).slice(0, 3),
    },
  };
}

/** Boxes of the running app, and the shared code they use (listed under the map). */
function draftParts(ctx: BuildContext): { parts: Draft[]; shared: Aside[] } {
  const product = ctx.units.filter((u) => u.scope === 'product');
  const running = product.filter((u) => u.kind !== 'library');
  const libraries = product.filter((u) => u.kind === 'library');
  const drafts = (running.length ? running : libraries).map((u) => partDraft(ctx, u));
  const split = drafts.map((d) => splitNotebooks(ctx, d));
  return {
    parts: split.flatMap((s) => s.drafts),
    shared: [...(running.length ? libraries.map((u) => sharedAside(ctx, u)) : []), ...split.flatMap((s) => s.shared)],
  };
}

function sharedAside(ctx: BuildContext, u: UnitInfo): Aside {
  const files = productCode(ctx, u);
  const used = files.some((f) => [...ctx.parsedByPath.values()].some((p) => ctx.unitOfFile.get(p.path) !== u.id && p.imports.some((i) => i.resolvedPath === f.inv.path)));
  return { id: u.id, title: 'Shared code', folder: folderText(ctx, u), files: allFiles(ctx, u).length, why: used ? 'Used by the parts on the map. It does not start by itself.' : 'CodeAtlas found no other part that uses it, and nothing in it that starts by itself.' };
}

/** A folder of notebooks, programs and the code they share: each of them is something different to the reader. */
function splitNotebooks(ctx: BuildContext, d: Draft): { drafts: Draft[]; shared: Aside[] } {
  const isNotebook = (p: string) => ctx.files.get(p)?.inv.fileClass === 'notebook';
  const isProgram = (p: string) => !isNotebook(p) && Boolean(ctx.parsedByPath.get(p)?.isMainModule);
  const notebooks = d.files.filter(isNotebook);
  if (!d.unit || notebooks.length === 0 || notebooks.length === d.files.length || !['notebook', 'cli', 'library'].includes(d.unit.kind)) return { drafts: [d], shared: [] };
  const programs = d.files.filter(isProgram);
  const rest = d.files.filter((p) => !isNotebook(p) && !isProgram(p));
  const where = folderText(ctx, d.unit);
  const piece = (name: string, column: MapBox['column'], title: string, files: string[], language: string | null, facts: string[]): Draft => ({
    unit: d.unit,
    files,
    owned: files,
    language,
    technology: null,
    box: {
      id: `${d.unit!.id}#${name}`,
      column,
      title,
      sub: subText(where, language, null),
      nodeIds: files.map((p) => `file:${p}`).filter((id) => ctx.nodes.has(id)),
      versions: [],
      facts,
      quote: files.length === 1 ? quoteOf(ctx.nodes.get(`file:${files[0]}`)) : null,
      proof: files.slice(0, 3).map((path) => firstProof(ctx, path)),
    },
  });
  return {
    drafts: [
      piece('notebooks', 'see', 'Notebooks', notebooks, 'Jupyter', [plural(notebooks.length, 'notebook')]),
      ...(programs.length ? [piece('programs', 'work', 'Scripts you run', programs, mainLanguage(ctx, programs), [listText(programs.map(basename), 3)])] : []),
    ],
    shared: rest.length ? [{ id: `${d.unit.id}#shared`, title: 'Shared code', folder: listText(rest.map(basename), 4), files: rest.length, why: 'Used by the notebooks and scripts. It does not start by itself.' }] : [],
  };
}

/** the line that starts a program; the first cell of a notebook */
function firstProof(ctx: BuildContext, path: string): FactRef {
  const line = ctx.parsedByPath.get(path)?.cliCommands[0]?.line;
  if (line !== undefined || !path.endsWith('.ipynb')) return { path, line: line ?? 1 };
  return new NotebookRefs(ctx.src.contents).firstCell(path);
}

// ---------------------------------------------------------------------------------------------------------------
// Twin servers
// ---------------------------------------------------------------------------------------------------------------

const TWIN_ADDRESSES = 3;
const TWIN_SHARE = 0.6;

/** "GET /api/items/{}": every filled-in piece is written the same way */
const addressKey = (address: string): string => address.replace(/:\w+\??|\{[^}]*\}|<[^>]*>|\[[^\]]*\]/g, '{}').replace(/(.)\/+$/, '$1');

/** addresses a part answers */
function addressesOf(ctx: BuildContext, files: string[]): Map<string, Proof> {
  const out = new Map<string, Proof>();
  for (const path of files) {
    for (const r of ctx.parsedByPath.get(path)?.routes ?? []) {
      if (r.method.toUpperCase() === 'USE' || isCatchAll(r.path)) continue;
      const key = addressKey(`${r.method.toUpperCase()} ${r.path}`);
      if (!out.has(key)) out.set(key, { path, line: r.line });
    }
  }
  return out;
}

/** two servers that answer mostly the same addresses are one box: versions of one server */
function joinTwins(ctx: BuildContext, drafts: Draft[]): Draft[] {
  const out = [...drafts];
  for (const a of drafts) {
    for (const b of drafts) {
      if (a === b || !out.includes(a) || !out.includes(b) || a.unit?.kind !== 'service' || b.unit?.kind !== 'service') continue;
      const [x, y] = [addressesOf(ctx, a.files), addressesOf(ctx, b.files)];
      const both = [...x.keys()].filter((k) => y.has(k)).length;
      if (both < TWIN_ADDRESSES || both < TWIN_SHARE * Math.min(x.size, y.size)) continue;
      out[out.indexOf(a)] = twinDraft(ctx, a, b, both);
      out.splice(out.indexOf(b), 1);
    }
  }
  return out;
}

function twinDraft(ctx: BuildContext, a: Draft, b: Draft, both: number): Draft {
  const version = (d: Draft): MapBox['versions'][number] => ({
    id: d.box.id,
    title: [d.language, d.technology].filter(Boolean).join(', ') || d.unit!.name,
    folder: folderText(ctx, d.unit!),
    nodeId: d.unit!.id,
  });
  const versions = [version(a), version(b)];
  return {
    ...a,
    files: [...a.files, ...b.files],
    owned: [...a.owned, ...b.owned],
    box: {
      ...a.box,
      id: `${a.box.id}+${b.box.id}`,
      title: `${a.box.title} (2 versions)`,
      sub: versions.map((v) => v.folder).join(' and '),
      nodeIds: [a.unit!.id, b.unit!.id],
      versions,
      facts: [`${plural(both, 'address is', 'addresses are')} answered by both`, sizeText(ctx, [a.unit!, b.unit!])],
      // each version has its own words; they stand beside the versions inside the box
      quote: null,
      proof: [a.box.proof[0], b.box.proof[0]],
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// What it stores and whom it contacts
// ---------------------------------------------------------------------------------------------------------------

const toFactRefs = (refs: SourceRef[]): FactRef[] => dedupe(refs.filter((r) => r.startLine !== undefined).map((r) => ({ path: r.path, line: r.startLine! })));

const STORE_WORDS: Record<string, { title?: string; sub: string }> = {
  'store:browser-storage': { sub: 'kept in the browser of whoever opens the page' },
  'store:redis': { sub: 'fast storage beside the app' },
  'store:memcached': { sub: 'fast storage beside the app' },
  'store:vector-index': { title: 'Search index', sub: 'finds texts with a similar meaning' },
  'store:object-storage': { sub: 'keeps files for the app' },
};

function storeBoxes(ctx: BuildContext, dataModel: DataModelFacts): Draft[] {
  const facts = storeFacts.get(ctx);
  const stores = [...ctx.nodes.values()].filter((n) => n.id.startsWith('store:') && n.level === 'A1' && n.id !== 'store:in-process-events');
  // table definitions do not say which database they are for, so they are only counted when there is one
  const tables = stores.filter(isDatabase).length === 1 ? dataModel.entities.filter((e) => e.kind === 'table').length : 0;
  return stores.map((n) => outsideBox(storeBox(ctx, n, facts?.get(n.id), isDatabase(n) ? tables : 0)));
}

const isDatabase = (n: ArchNode): boolean => n.kind === 'datastore' && !STORE_WORDS[n.id] && n.id !== 'store:filesystem';

function storeBox(ctx: BuildContext, n: ArchNode, f: StoreFacts | undefined, tables: number): MapBox {
  const words = STORE_WORDS[n.id];
  const compose = [...(f?.vias ?? [])].some((v) => v.startsWith('compose:'));
  return {
    id: n.id,
    column: 'store',
    title: n.kind === 'queue' ? `Waiting list (${n.name})` : (words?.title ?? n.name),
    sub: f && f.engines.length > 1 ? enginesText(f.engines) : n.kind === 'queue' ? listText([...(f?.tables ?? [])], 3) : (words?.sub ?? ''),
    nodeIds: [n.id],
    versions: [],
    facts: [...(tables ? [plural(tables, 'table')] : []), ...(f?.files.size ? [`used in ${plural(f.files.size, 'file')}`] : compose ? ['set up with Docker Compose'] : [])],
    quote: null,
    // with several databases, the places that name them; else the code that uses it before the files that define it
    proof: f && f.engines.length > 1 ? f.engines.map((e) => factRef(e.proof)) : tellingFirst(ctx, toFactRefs([...n.evidence.refs].sort((a, b) => Number(b.kind === 'code') - Number(a.kind === 'code')))).slice(0, 3),
  };
}

function serviceBoxes(ctx: BuildContext): Draft[] {
  const facts = storeFacts.get(ctx);
  return [...ctx.nodes.values()]
    .filter((n) => n.id.startsWith('ext:'))
    .map((n) => {
      const f = facts?.get(n.id);
      const hosts = [...(f?.tables ?? [])];
      return outsideBox({ id: n.id, column: 'outside', title: n.name, sub: listText(hosts, 3), nodeIds: [n.id], versions: [], facts: f?.files.size ? [`used in ${plural(f.files.size, 'file')}`] : [], quote: null, proof: toFactRefs(n.evidence.refs).slice(0, 3) });
    });
}

/** a database of the project's Compose file or table definitions belongs to the app even when no code line shows its use */
function isSetUp(ctx: BuildContext, box: MapBox): boolean {
  const vias = [...(storeFacts.get(ctx)?.get(box.id)?.vias ?? [])];
  return box.column === 'store' && vias.some((v) => v === 'schema' || v.startsWith('compose:'));
}

// ---------------------------------------------------------------------------------------------------------------
// Arrows
// ---------------------------------------------------------------------------------------------------------------

/** strongest first: one arrow per pair shows the word that says most */
const VERBS = ['starts', 'asks for data', 'saves', 'reads', 'uses', 'downloads from', 'calls', 'sends messages to', 'gets messages from', 'has the address of', 'uses code from'];

class ArrowList {
  /** "from>to" -> word -> what was found for it */
  private readonly found = new Map<string, Map<string, { details: Set<string>; proof: FactRef[] }>>();

  constructor(private readonly ctx: BuildContext) {}

  add(from: string, to: string, verb: string, detail: string | null, proof: FactRef[]): void {
    if (from === to || proof.length === 0) return;
    const words = this.found.get(`${from}>${to}`) ?? new Map<string, { details: Set<string>; proof: FactRef[] }>();
    this.found.set(`${from}>${to}`, words);
    const known = words.get(verb) ?? { details: new Set<string>(), proof: [] };
    words.set(verb, known);
    if (detail) known.details.add(detail);
    known.proof.push(...proof);
  }

  /** one arrow per pair, with the details and the lines of the word it shows */
  list(): MapArrow[] {
    return [...this.found].map(([id, words]) => {
      const [from, to] = id.split('>');
      const both = words.has('reads') && words.has('saves') ? ['saves', 'reads'] : null;
      const shown = both ?? [[...words.keys()].sort((a, b) => VERBS.indexOf(a) - VERBS.indexOf(b))[0]];
      const details = shown.flatMap((w) => [...words.get(w)!.details]);
      return { id, from, to, verb: both ? 'reads and saves' : shown[0], detail: describeDetails(shown[0], details), proof: dedupe(alternate(shown.map((w) => tellingFirst(this.ctx, words.get(w)!.proof)))).slice(0, MAX_PROOF) };
    });
  }
}

/** lines that read or save something before lines that only set the database up */
function tellingFirst(ctx: BuildContext, refs: FactRef[]): FactRef[] {
  const isSetUp = (r: FactRef): boolean => {
    const here = ctx.parsedByPath.get(r.path)?.dataAccess.filter((d) => d.line === r.line) ?? [];
    return here.length > 0 && here.every(isUpkeep);
  };
  return [...refs.filter((r) => !isSetUp(r)), ...refs.filter(isSetUp)];
}

/** [a, b], [x] -> a, x, b: the first lines show every word */
function alternate(lists: FactRef[][]): FactRef[] {
  return Array.from({ length: Math.max(...lists.map((l) => l.length)) }, (_, i) => lists.flatMap((l) => (l[i] ? [l[i]] : []))).flat();
}

function describeDetails(verb: string, details: string[]): string {
  if (verb !== 'asks for data') return listText(details, 4);
  return details.includes(ADDRESS_AT_RUNTIME) ? ADDRESS_AT_RUNTIME : plural(new Set(details.map(addressKey)).size, 'address', 'addresses');
}

/** word and detail for one relationship of the architecture build; null when it does not belong on the map */
function arrowText(e: ArchEdge, target: ArchNode): { verb: string; detail: string | null } | null {
  switch (e.kind) {
    case 'http':
      if (!target.external) return { verb: 'asks for data', detail: null };
      return e.label.includes('downloads') ? { verb: 'downloads from', detail: null } : { verb: 'calls', detail: null };
    case 'invokes-ai':
      return { verb: 'calls', detail: null };
    case 'reads':
      return { verb: 'reads', detail: null };
    case 'writes':
      return { verb: 'saves', detail: null };
    case 'publishes':
      return { verb: 'sends messages to', detail: null };
    case 'consumes':
      return { verb: 'gets messages from', detail: null };
    case 'uses':
      if (e.label === 'starts') return { verb: 'starts', detail: e.data ?? null };
      if (e.label === 'has the address of') return { verb: e.label, detail: null };
      return { verb: target.external ? 'calls' : 'uses', detail: null };
    case 'imports':
      return { verb: 'uses code from', detail: null };
    default:
      return null;
  }
}

function collectArrows(ctx: BuildContext, drafts: Draft[], shared: Aside[]): MapArrow[] {
  const list = new ArrowList(ctx);
  const boxOfFile = new Map(drafts.flatMap((d) => d.owned.map((p) => [p, d.box.id] as const)));
  const boxOf = (id: string): string | null => {
    if (id.startsWith('file:')) return boxOfFile.get(id.slice('file:'.length)) ?? null;
    const top = ctx.nodes.get(id)?.level === 'A2' ? ctx.nodes.get(id)!.parentId : id;
    return drafts.some((d) => d.box.id === top && !d.unit) ? top : null;
  };
  // a program that only checks or builds the project may lie in the same folder; what it does is not what the part does
  const ofFile = [...ctx.edges.values()].filter((e) => e.source.startsWith('file:') && !e.target.startsWith('sym:') && !isTooling(ctx, e.source.slice('file:'.length)));
  for (const e of ofFile) {
    const from = boxOf(e.source);
    const to = boxOf(e.target);
    const target = ctx.nodes.get(e.target)!;
    const text = from && to && !isTypesOnly(ctx, e) ? arrowText(e, target) : null;
    if (!text) continue;
    const details = e.kind === 'http' && !target.external ? [...(ctx.edgeAux.get(e.id)?.labels ?? [])] : [text.detail];
    for (const d of details) list.add(from!, to!, text.verb, d, toFactRefs(e.evidence.refs));
  }
  if (shared.length > 0) addThroughSharedCode(ctx, list, drafts, boxOfFile, boxOf);
  return list.list();
}

/** Nearly every program opens a settings file. That is not worth an arrow; data it reads, or anything it saves, is. */
function readsOnlySettings(ctx: BuildContext, a: MapArrow): boolean {
  if (a.to !== 'store:filesystem' || a.verb !== 'reads') return false;
  return !a.proof.some((r) => ctx.parsedByPath.get(r.path)?.dataAccess.some((d) => d.line === r.line && readsData(d)));
}

/** an import that only brings in type names disappears when the program runs */
function isTypesOnly(ctx: BuildContext, e: ArchEdge): boolean {
  const imports = e.kind === 'imports' ? (ctx.parsedByPath.get(e.source.slice('file:'.length))?.imports ?? []).filter((i) => `file:${i.resolvedPath}` === e.target) : [];
  return imports.length > 0 && imports.every((i) => i.typeOnly);
}

/** Shared code has no box, so what it stores and contacts belongs to the parts that call it. */
function addThroughSharedCode(ctx: BuildContext, list: ArrowList, drafts: Draft[], boxOfFile: Map<string, string>, boxOf: (id: string) => string | null): void {
  const code = new SharedCode(ctx, (path) => !boxOfFile.has(path) && ctx.units.some((u) => u.id === ctx.unitOfFile.get(path) && u.scope === 'product'));
  for (const d of drafts.filter((x) => x.unit)) {
    for (const use of code.effectsOf(d.files)) {
      const to = boxOf(use.edge.target);
      const text = to ? arrowText(use.edge, ctx.nodes.get(use.edge.target)!) : null;
      if (text) list.add(d.box.id, to!, text.verb, null, [factRef(use.from), ...toFactRefs(use.edge.evidence.refs).slice(0, 1)]);
    }
  }
  const reached = new Set(list.list().map((a) => a.to));
  for (const target of [...code.targets()].filter((id) => boxOf(id) && !reached.has(boxOf(id)!))) {
    for (const d of drafts.filter((x) => x.unit)) {
      for (const use of code.importedEffectsOf(d.files, target)) {
        const text = arrowText(use.edge, ctx.nodes.get(target)!);
        if (text) list.add(d.box.id, boxOf(target)!, text.verb, null, [factRef(use.from), ...toFactRefs(use.edge.evidence.refs).slice(0, 1)]);
      }
    }
  }
}

/** when two parts are connected anyway, sharing some code is a detail of that arrow, not another arrow */
function foldSharedCode(arrows: MapArrow[]): MapArrow[] {
  const out = [...arrows];
  for (const a of arrows) {
    const back = out.find((b) => b.from === a.to && b.to === a.from);
    if (a.verb !== 'uses code from' || !back || !out.includes(a)) continue;
    out.splice(out.indexOf(a), 1);
    if (back.verb !== 'uses code from') back.detail = [back.detail, 'they also share code'].filter(Boolean).join('; ');
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The person, the limit, the titles
// ---------------------------------------------------------------------------------------------------------------

/** Adds the person's arrows; null when there is nothing to open, start or run. */
function personBox(ctx: BuildContext, drafts: Draft[], arrows: MapArrow[]): MapBox | null {
  const add = (to: string, verb: string, detail: string, proof: FactRef[]) => arrows.push({ id: `${PERSON_ID}>${to}`, from: PERSON_ID, to, verb, detail, proof: dedupe(proof).slice(0, MAX_PROOF) });
  for (const a of personActions(ctx)) {
    for (const d of drafts.filter((x) => x.unit === a.unit || x.box.nodeIds.includes(a.unit.id))) {
      if (arrows.some((x) => x.from === PERSON_ID && x.to === d.box.id)) continue;
      const isPiece = d.box.id.includes('#');
      add(d.box.id, isPiece ? 'runs' : a.verb, isPiece ? '' : a.detail, isPiece ? d.box.proof : a.proof.map(factRef));
    }
  }
  const own = arrows.filter((a) => a.from === PERSON_ID);
  if (own.length === 0) return null;
  return { id: PERSON_ID, column: 'people', title: 'Person', sub: '', nodeIds: [PERSON_ID], versions: [], facts: [], quote: null, proof: dedupe(own.flatMap((a) => a.proof)).slice(0, 3) };
}

/** Too many boxes: those with a screen stay first, then what answers requests, what starts the app, and by arrows. */
function mostImportant(ctx: BuildContext, drafts: Draft[], arrows: MapArrow[]): { kept: Draft[]; left: Draft[] } {
  const links = (d: Draft) => arrows.filter((a) => a.from === d.box.id || a.to === d.box.id).length;
  const rank = (d: Draft): number => {
    if (d.box.column === 'see') return 5;
    if (d.unit?.kind === 'service') return 4;
    if (d.unit && isStartProgram(ctx, d.unit)) return 3;
    return d.unit ? 2 : 1;
  };
  const order = [...drafts].sort((a, b) => rank(b) - rank(a) || links(b) - links(a));
  const keep = new Set(order.slice(0, MAX_BOXES));
  return { kept: drafts.filter((d) => keep.has(d)), left: drafts.filter((d) => !keep.has(d)) };
}

/** two parts with the same title get the first thing that tells them apart: language, technology, folder */
function distinctTitles(drafts: Draft[]): Draft[] {
  return drafts.map((d) => {
    const same = drafts.filter((o) => o.box.title === d.box.title);
    if (same.length < 2) return d;
    const tells = (pick: (o: Draft) => string | null) => same.every(pick) && new Set(same.map(pick)).size === same.length;
    const by = [(o: Draft) => o.language, (o: Draft) => o.technology].find(tells) ?? ((o: Draft) => o.box.sub.split(' · ')[0]);
    return { ...d, box: { ...d.box, title: `${d.box.title} (${by(d)})` } };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Beside the map
// ---------------------------------------------------------------------------------------------------------------

function leftOutAside(d: Draft): Aside {
  return { id: d.box.id, title: d.box.title, folder: d.box.sub.split(' · ')[0], files: d.files.length, why: 'Left out so that the map stays readable.' };
}

function developmentAsides(ctx: BuildContext): Aside[] {
  const beside = ctx.units.filter((u) => u.scope === 'development');
  if (!beside.length) return [];
  const starting = ctx.units
    .filter((u) => u.scope === 'product')
    .flatMap((u) => productCode(ctx, u))
    .flatMap((f) => (STARTS_A_PROGRAM.test(f.content ?? '') ? f.content!.split(/\r?\n/).flatMap((text, i) => (STARTS_A_PROGRAM.test(text) ? [{ path: f.inv.path, line: i + 1, text }] : [])) : []));
  return beside.map((u) => ({ id: u.id, title: basename(u.root), folder: folderText(ctx, u), files: allFiles(ctx, u).length, why: whyBeside(ctx, u, starting) }));
}

const STARTS_A_PROGRAM = /\b(subprocess|Popen|spawn|spawnSync|exec|execSync|execFile|execFileSync|fork|system)\b/;

/** Who starts the code of a folder that no code of the app imports: the app itself, a command of the project, or nobody. */
function whyBeside(ctx: BuildContext, u: UnitInfo, starting: { path: string; line: number; text: string }[]): string {
  const programs = pathsOf(productCode(ctx, u));
  const start = starting.find((s) => programs.some((p) => s.text.includes(p)));
  if (start) return `The app can start it: ${start.path}, line ${start.line}.`;
  const command = projectCommands(ctx).find((c) => commandNames(ctx, c, { root: '', folders: u.folders, manifest: null }) || programs.includes(c.text));
  return command ? `Started with ${command.label}. No code of the app imports it.` : 'No code of the app imports it, and no command of the project names it.';
}

/** every command somebody can type, also those that only check or build */
function projectCommands(ctx: BuildContext): StartCommand[] {
  return ctx.src.manifests.flatMap((m) => {
    const make = /makefile$/i.test(basename(m.path));
    if (!make && m.ecosystem !== 'npm' && m.ecosystem !== 'pypi') return [];
    return m.scripts.map((s) => ({ label: make ? `make ${s.name}` : m.ecosystem === 'npm' ? `npm run ${s.name}` : s.name, text: s.targetPath ?? s.command, path: m.path, line: s.line ?? 1 }));
  });
}

/** folders by their name as written, the outer ones first: "tests/, backend/tests/ and files beside the code" */
function foldersOf(paths: string[], named: RegExp): string {
  const found = new Set(paths.map((p) => {
    const dirs = segments(dirname(p));
    const i = dirs.findIndex((s) => named.test(s));
    return i >= 0 ? `${dirs.slice(0, i + 1).join('/')}/` : '';
  }));
  const folders = [...found].filter(Boolean).sort((a, b) => segments(a).length - segments(b).length || a.localeCompare(b));
  return listText([...folders, ...(found.has('') ? ['files beside the code'] : [])], 4);
}

/** code of the tests or the examples, as opposed to the data and notes that lie beside it */
const isCodeOf = (fileClass: 'test' | 'example', f: InventoryFile): boolean => f.fileClass === fileClass && f.language !== null && !['markdown', 'json', 'yaml', 'text'].includes(f.language);

function testAndExampleAsides(ctx: BuildContext): Aside[] {
  const of = (fileClass: 'test' | 'example') => pathsOf(ctx.eligibleFiles().filter((f) => isCodeOf(fileClass, f.inv)));
  const tests = of('test');
  const examples = of('example');
  return [
    ...(tests.length ? [{ id: 'tests', title: 'Tests', folder: foldersOf(tests, /^(tests?|__tests__|specs?|e2e|cypress)$/i), files: tests.length, why: 'They check the app. They are not part of it.' }] : []),
    ...(examples.length ? [{ id: 'examples', title: 'Examples', folder: foldersOf(examples, /^(examples?|samples?|demos?|fixtures?|__fixtures__)$/i), files: examples.length, why: 'Sample code and test data. The app does not use it.' }] : []),
  ];
}

function isSettingsFile(ctx: BuildContext, path: string): boolean {
  const f = ctx.files.get(path);
  return f !== undefined && (['manifest', 'config', 'ci', 'infra', 'schema'].includes(f.inv.fileClass) || ['shell', 'batch', 'powershell'].includes(f.inv.language ?? ''));
}

function dedupe(refs: FactRef[]): FactRef[] {
  const seen = new Set<string>();
  return refs.filter((r) => {
    const key = `${r.path}:${r.line}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
