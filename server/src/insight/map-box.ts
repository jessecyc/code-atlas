/**
 * GET .../map/:boxId: what is inside one box of the map. Null when the box or the folder does not exist.
 *
 * The contents are the folders and files of the part as they are on disk. Each row has the author's opening sentence,
 * if there is one, and badges for what the code of the file provably does. A folder named under the map (tests,
 * helper code, shared code) opens the same way.
 */
import type { AnalysisBundle, ArchEdge, ArchNode, FactRef, MapBox, MapBoxResponse, MapBoxRow, Quote, SourceRef } from '@codeatlas/shared';
import { isCodeOf } from '../analysis/build/startmap.js';
import { ext, type ExtIndex } from '../analysis/query/ext-index.js';
import type { BundleIndex } from '../analysis/query.js';
import type { RevisionScope } from '../routes/helpers.js';

const DOOR_SAMPLE = 6;

type Insight = NonNullable<AnalysisBundle['insight']>;

export function mapBoxResponse(scope: RevisionScope, boxId: string, folder: string | null): MapBoxResponse | null {
  const { ix, bundle } = scope.entry;
  const insight = bundle.insight;
  const box = insight ? findBox(bundle, insight, boxId) : null;
  if (!insight || !box) return null;
  const contents = new BoxContents(ix, box);
  const at = (folder ?? '').replace(/^\/+|\/+$/g, '');
  const files = contents.filesIn(at);
  if (at && files.length === 0) return null;
  return {
    box,
    breadcrumb: breadcrumb(bundle.projectName, box, at, contents.start),
    contents: contents.rows(at),
    connections: connectionsOf(insight, boxId),
    doors: doorsOf(insight, boxId, at),
    ifYouChange: usersOf(ext(ix), box, files),
    fileCount: files.length,
  };
}

/** a box of the map, or one of the folders listed under it */
function findBox(bundle: AnalysisBundle, insight: Insight, id: string): MapBox | null {
  const drawn = insight.map.boxes.find((b) => b.id === id);
  if (drawn) return drawn;
  const aside = insight.map.asides.find((a) => a.id === id);
  if (!aside) return null;
  const unit = bundle.nodes.find((n) => n.id === id);
  const nodeIds = unit ? [id] : asideFiles(bundle, insight, id).map((path) => `file:${path}`);
  const start = unit?.evidence.refs[0];
  return { id, column: 'work', title: aside.title, sub: aside.folder, nodeIds, versions: [], facts: [aside.why], quote: quoteOf(unit), proof: start ? [factRef(start)] : [] };
}

/** files of a group under the map that is no part of its own: tests, examples, the code that notebooks share */
function asideFiles({ inventory, nodes }: AnalysisBundle, { map }: Insight, id: string): string[] {
  if (id === 'tests' || id === 'examples') return inventory.filter((f) => isCodeOf(id === 'tests' ? 'test' : 'example', f)).map((f) => f.path);
  const unitId = id.split('#')[0];
  const drawn = new Set(map.boxes.filter((b) => b.id.startsWith(`${unitId}#`)).flatMap((b) => b.nodeIds));
  const files = new Set(nodes.find((n) => n.id === unitId)?.files);
  return inventory.filter((f) => files.has(f.path) && f.fileClass === 'source' && !drawn.has(`file:${f.path}`)).map((f) => f.path);
}

const factRef = (r: SourceRef): FactRef => ({ path: r.path, line: r.startLine ?? null, ...(r.endLine && r.endLine !== r.startLine ? { endLine: r.endLine } : {}) });

function quoteOf(n: ArchNode | undefined): Quote | null {
  return n?.documented && n.documented.ref.status !== 'unavailable' ? { text: n.documented.text, ref: factRef(n.documented.ref) } : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Contents
// ---------------------------------------------------------------------------------------------------------------

const isIn = (path: string, folder: string): boolean => !folder || path.startsWith(`${folder}/`);
const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

class BoxContents {
  readonly files: string[];
  /** folder the contents start in: the first one that holds more than a single folder */
  readonly start: string;
  private readonly x: ExtIndex;

  constructor(private readonly ix: BundleIndex, box: MapBox) {
    this.x = ext(ix);
    const isTest = (path: string) => box.id !== 'tests' && isCodeOf('test', this.x.fileByPath.get(path)!);
    // tests are listed as "Tests" under the map and are not counted a second time
    this.files = [...new Set(box.nodeIds.filter((id) => !/^(store|ext|actor):/.test(id)).flatMap((id) => ix.nodeById.get(id)?.files ?? []))].filter((p) => !this.x.fileByPath.has(p) || !isTest(p)).sort();
    this.start = this.skipWrappers('');
  }

  filesIn(folder: string): string[] {
    return this.files.filter((p) => isIn(p, folder));
  }

  rows(folder: string): MapBoxRow[] {
    const at = this.skipWrappers(folder || this.start);
    const folders = new Map<string, string[]>();
    const own: string[] = [];
    for (const p of this.filesIn(at)) {
      const rest = p.slice(at ? at.length + 1 : 0);
      const first = rest.includes('/') ? rest.slice(0, rest.indexOf('/')) : null;
      if (first === null) own.push(p);
      else folders.set(first, [...(folders.get(first) ?? []), p]);
    }
    return [...[...folders].map(([name, files]) => this.folderRow(at ? `${at}/${name}` : name, files)), ...own.map((p) => this.fileRow(p))];
  }

  /** "server" with nothing but "server/src" in it: start in "server/src" */
  private skipWrappers(folder: string): string {
    let at = folder;
    for (;;) {
      const files = this.filesIn(at);
      const next = new Set(files.map((p) => p.slice(at ? at.length + 1 : 0)).map((rest) => (rest.includes('/') ? rest.slice(0, rest.indexOf('/')) : '')));
      if (next.size !== 1 || next.has('')) return at;
      at = at ? `${at}/${[...next][0]}` : [...next][0];
    }
  }

  private folderRow(path: string, files: string[]): MapBoxRow {
    const node = this.ix.nodeById.get(`unit:${path}`) ?? this.ix.nodeById.get(`comp:${path}`);
    const index = files.find((p) => p.slice(0, p.lastIndexOf('/')) === path && /^(__init__\.py|index\.[mc]?[jt]sx?)$/.test(nameOf(p)));
    const badges = [...new Set(files.flatMap((p) => this.badges(p)))];
    const tested = badges.length > 1 ? badges.filter((b) => b !== 'Test' || files.every((p) => this.x.fileByPath.get(p)?.fileClass === 'test')) : badges;
    return { id: `folder:${path}`, kind: 'folder', name: `${nameOf(path)}/`, path, files: files.length, lines: files.reduce((n, p) => n + this.lines(p), 0), quote: quoteOf(node) ?? this.fileQuote(index) ?? this.fileQuote(this.mainFile(path, files)), badges: tested };
  }

  private fileQuote(path: string | undefined): Quote | null {
    return path ? quoteOf(this.ix.nodeById.get(`file:${path}`)) : null;
  }

  /**
   * The file that speaks for a folder without a README: the only program file in it, or the one no other file of the
   * folder uses and that leads to all the others that anything uses there.
   */
  private mainFile(folder: string, files: string[]): string | undefined {
    const own = files.filter((p) => p.slice(0, p.lastIndexOf('/')) === folder && this.x.fileByPath.get(p)?.fileClass === 'source' && this.lines(p) > 0);
    if (own.length < 2) return own[0];
    const uses = new Map(own.map((p) => [p, (this.x.outEdges.get(`file:${p}`) ?? []).flatMap((e) => (e.kind === 'imports' && own.includes(e.target.slice('file:'.length)) ? [e.target.slice('file:'.length)] : []))]));
    const used = new Set([...uses.values()].flat());
    const tops = own.filter((p) => !used.has(p) && uses.get(p)!.length > 0);
    if (tops.length !== 1) return undefined;
    const reached = new Set(tops);
    for (const p of reached) for (const next of uses.get(p)!) reached.add(next);
    return own.every((p) => reached.has(p)) ? tops[0] : undefined;
  }

  private fileRow(path: string): MapBoxRow {
    return { id: `file:${path}`, kind: 'file', name: nameOf(path), path, files: 1, lines: this.lines(path), quote: quoteOf(this.ix.nodeById.get(`file:${path}`)), badges: this.badges(path) };
  }

  private lines(path: string): number {
    return this.x.fileByPath.get(path)?.lines ?? 0;
  }

  /** what the file does, each shown by a line of it */
  private badges(path: string): string[] {
    const file = this.x.fileByPath.get(path);
    if (file?.fileClass === 'test') return ['Test'];
    const node = this.ix.nodeById.get(`file:${path}`);
    const ways = (node?.entryPoints ?? []).map((id) => this.x.epById.get(id)?.kind);
    return [
      ...(ways.includes('http-route') ? ['Answers requests'] : []),
      ...(!isPage(path) && (file?.fileClass === 'notebook' || node?.tags.includes('main') || ways.includes('cli')) ? ['Can be started'] : []),
      ...(ways.includes('ui-event') || isPage(path) ? ['On screen'] : []),
      ...new Set((this.x.outEdges.get(`file:${path}`) ?? []).flatMap((e) => this.useBadge(e))),
    ];
  }

  private useBadge(e: ArchEdge): string[] {
    const target = this.ix.nodeById.get(e.target);
    if (target?.external) return [`Calls ${target.name.replace(/ \(.*\)$/, '')}`];
    if (!target || !e.target.startsWith('store:') || e.kind === 'configures') return [];
    if (e.target === 'store:filesystem' || target.parentId === 'store:filesystem') return e.kind === 'writes' ? ['Saves files'] : [];
    if (e.target === 'store:browser-storage') return ['Uses browser storage'];
    return target.kind === 'queue' ? ['Sends or gets messages'] : [target.kind === 'datastore' ? 'Uses the database' : `Uses ${target.name}`];
  }
}

const isPage = (path: string): boolean => /\.html?$/i.test(path);

function breadcrumb(project: string, box: MapBox, folder: string, start: string): MapBoxResponse['breadcrumb'] {
  const crumbs: MapBoxResponse['breadcrumb'] = [{ title: project, boxId: null, folder: null }, { title: box.title, boxId: box.id, folder: null }];
  if (!folder || start.startsWith(folder)) return crumbs;
  const base = start && isIn(`${folder}/`, start) ? start : '';
  const names = folder.slice(base ? base.length + 1 : 0).split('/');
  names.forEach((name, i) => crumbs.push({ title: `${name}/`, boxId: box.id, folder: [...(base ? [base] : []), ...names.slice(0, i + 1)].join('/') }));
  return crumbs;
}

// ---------------------------------------------------------------------------------------------------------------
// Around the box
// ---------------------------------------------------------------------------------------------------------------

function connectionsOf({ map }: Insight, boxId: string): MapBoxResponse['connections'] {
  const title = (id: string) => map.boxes.find((b) => b.id === id)?.title ?? id;
  return map.arrows
    .filter((a) => a.from === boxId || a.to === boxId)
    .map((a) => {
      const other = a.from === boxId ? a.to : a.from;
      return { direction: a.from === boxId ? ('uses' as const) : ('used-by' as const), boxId: other, title: title(other), verb: a.verb, detail: a.detail, proof: a.proof };
    });
}

/** the doors are ranked already; hidden ones are not part of the list */
function doorsOf({ doors }: Insight, boxId: string, folder: string): MapBoxResponse['doors'] {
  const here = doors.filter((d) => d.hidden === null && d.answeredBy.some((a) => a.boxId === boxId && isIn(a.ref.path, folder)));
  return { total: here.length, sample: here.slice(0, DOOR_SAMPLE) };
}

const USES: ReadonlySet<ArchEdge['kind']> = new Set(['imports', 'http', 'uses', 'reads', 'writes', 'publishes', 'consumes', 'invokes-ai']);

/**
 * Files outside that use something in here, and how many more use those. A file that only holds the address of a
 * service passes nothing on: whoever reads another setting from it does not use the service.
 */
function usersOf(x: ExtIndex, box: MapBox, files: string[]): MapBoxResponse['ifYouChange'] {
  const start = files.length ? files.map((p) => `file:${p}`) : box.nodeIds.filter((id) => /^(store|ext):/.test(id)).flatMap((id) => [id, ...(x.childrenOf.get(id) ?? []).map((n) => n.id)]);
  const inside = new Set(start);
  const usersOfNode = (id: string) => (x.inEdges.get(id) ?? []).filter((e) => USES.has(e.kind) && e.source.startsWith('file:') && !inside.has(e.source));
  const direct = new Map<string, FactRef>();
  const passing = new Set<string>();
  for (const id of start) {
    for (const e of usersOfNode(id)) {
      if (!direct.has(e.source)) direct.set(e.source, lineIn(e));
      if (e.label !== 'has the address of') passing.add(e.source);
    }
  }
  for (const id of passing) for (const e of usersOfNode(id)) passing.add(e.source);
  const seen = new Set([...direct.keys(), ...passing]);
  const isTest = (r: FactRef) => Number(x.fileByPath.get(r.path)?.fileClass === 'test');
  const users = [...direct.values()].sort((a, b) => isTest(a) - isTest(b) || a.path.localeCompare(b.path));
  return { direct: users, indirectFiles: seen.size - direct.size };
}

function lineIn(e: ArchEdge): FactRef {
  const path = e.source.slice('file:'.length);
  return { path, line: e.evidence.refs.find((r) => r.path === path)?.startLine ?? null };
}
