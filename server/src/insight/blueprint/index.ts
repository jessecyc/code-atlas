/** GET .../blueprint, .../blueprint/file and .../blueprint/feature: how the project is built (shared/src/blueprint.ts). */
import type { AnalysisBundle, BlueprintFile, BlueprintFileResponse, BlueprintLayer, BlueprintResponse, BlueprintStore, DoorEffect, FactRef, FeatureResponse, FileFunction, FileLink, StoreUse, SymbolInfo } from '@codeatlas/shared';
import { BLUEPRINT_LAYERS } from '@codeatlas/shared';
import { ownName } from '../../analysis/facts/tables.js';
import type { RevisionScope } from '../../routes/helpers.js';
import { indexCode, isFunction, type ReadFile, lineOf, linksOf, type CodeIndex } from './facts.js';
import { featuresOf, journeyOf, type FeatureSource } from './features.js';
import { firstSentence, inventoryOf, isAppData, jobOf, nameOf, ownFunctions, pairTwins, placeFiles } from './layers.js';

interface Built {
  ix: CodeIndex;
  response: BlueprintResponse;
  layers: Map<string, BlueprintLayer>;
  sources: FeatureSource[];
}

/** worked out once for each stored result, which never changes */
const built = new WeakMap<AnalysisBundle, Built>();

function build(scope: RevisionScope, read: ReadFile): Built | null {
  const { bundle } = scope.entry;
  const known = built.get(bundle);
  if (known) return known;
  if (!bundle.insight) return null;
  const ix = indexCode(bundle, bundle.insight, read);
  const allLinks = linksOf(ix, read);
  const asides = asidesOf(ix, allLinks);
  const beside = new Set(asides.flatMap((a) => a.files));
  const paths = [...ix.fileNodes.keys()].filter((p) => !beside.has(p) && isPartOfApp(ix, p));
  const inApp = new Set(paths);
  const links = allLinks.filter((l) => inApp.has(l.from) && inApp.has(l.to));
  const placed = placeFiles(ix, links, paths);
  const layers = new Map([...placed].map(([p, x]) => [p, x.layer]));
  const versions = versionsOf(ix);
  const calledFrom = new Map<string, Map<string, number>>();
  for (const l of links) {
    if (l.kind !== 'uses') continue;
    const names = calledFrom.get(l.to) ?? calledFrom.set(l.to, new Map()).get(l.to)!;
    for (const n of l.names) names.set(n, (names.get(n) ?? 0) + 1);
  }
  const order = BLUEPRINT_LAYERS.map((l) => l.id);
  const files = paths
    .map((path): BlueprintFile => {
      const version = versions.findIndex((v) => path.startsWith(v.folder));
      const used = [...(calledFrom.get(path) ?? [])].sort((a, b) => b[1] - a[1]).map(([n]) => n);
      return {
        path,
        name: nameOf(path),
        folder: path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '',
        layer: placed.get(path)!.layer,
        because: placed.get(path)!.because,
        job: null,
        lines: inventoryOf(ix).get(path)?.lines ?? 0,
        functions: (ix.byPath.get(path) ?? []).filter((s) => isFunction(s) && s.kind !== 'class').length,
        main: (used.length ? used : ownFunctions(ix, path)).slice(0, 4),
        ...(version >= 0 ? { version } : {}),
      };
    })
    .sort((a, b) => order.indexOf(a.layer) - order.indexOf(b.layer) || a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name));
  const [twins] = ix.insight.twins;
  pairTwins(files, versions.length ? [twins.a.ref.path, twins.b.ref.path] : []);
  const sources = featuresOf(ix, scope, layers, Math.max(1, versions.length));
  const titles = new Map(ix.insight.doors.filter((d) => d.kind === 'address').map((d) => [d.literal, d.label]));
  const asked = (path: string) => [...new Set(links.filter((l) => l.from === path && l.kind === 'asks').flatMap((l) => l.names.map((n) => titles.get(n) ?? n)))];
  for (const f of files) f.job = jobOf(ix, f.path, sources.map((s) => s.feature), asked(f.path));
  const response: BlueprintResponse = {
    revisionId: scope.revision.id,
    state: 'ready',
    files,
    links,
    features: sources.map((s) => s.feature),
    stores: storesOf(ix, inApp, sources),
    relations: relationsOf(ix),
    services: ix.insight.facts.services.connects
      .map((c) => ({
        name: c.name,
        // asked through its library, or by a request to its address
        ai: ix.insight.facts.ai.calls.some((x) => c.name.includes(x.provider)) || sources.some((s) => s.feature.effects.some((e) => e.kind === 'asks-ai' && c.name.includes(e.what))),
        usedBy: usesOf(ix, c.proof.filter((p) => p.how === 'request' || p.how === 'library').map((p) => p.ref), inApp),
      }))
      .filter((c) => c.usedBy.length),
    versions,
    others: [...asides, ...othersOf(ix, new Set([...inApp, ...beside]))],
  };
  const result = { ix, response, layers, sources };
  built.set(bundle, result);
  return result;
}

export function blueprintResponse(scope: RevisionScope, read: ReadFile): BlueprintResponse {
  return build(scope, read)?.response ?? { revisionId: scope.revision.id, state: 'needs-update', files: [], links: [], features: [], stores: [], relations: [], services: [], versions: [], others: [] };
}

function relationsOf(ix: CodeIndex): BlueprintResponse['relations'] {
  const { tables } = ix.insight.facts.data;
  const names = new Map(tables.flatMap((t) => [t.name, t.calledAs].flatMap((n) => (n ? [[ownName(n), t.name] as const] : []))));
  return tables.flatMap((t) =>
    t.fields.flatMap((f) => {
      const to = f.of && names.get(ownName(f.of));
      return to ? [{ from: t.name, to, label: `${f.name} → ${to}` }] : [];
    }),
  );
}

const CODE_CLASSES = new Set(['source', 'notebook', 'schema']);
const EMPTY_FILE = 4;

/** Code people would call part of the app: not setup files, not empty package markers. */
function isPartOfApp(ix: CodeIndex, path: string): boolean {
  const file = inventoryOf(ix).get(path);
  if (!file || !CODE_CLASSES.has(file.fileClass)) return false;
  const functions = ix.byPath.get(path)?.length ?? 0;
  return functions > 0 || (file.lines > EMPTY_FILE && !/(^|\/)__init__\.py$/.test(path)) || Boolean(ix.fileNodes.get(path)?.documented && !/__init__\.py$/.test(path));
}

const OTHERS: { title: string; why: string; classes: string[] }[] = [
  { title: 'Setup files', why: 'They tell tools how to install, build, check and start the app.', classes: ['config', 'manifest', 'lockfile', 'ci', 'infra'] },
  { title: 'Documents', why: 'Written for people. No code reads them.', classes: ['doc'] },
  { title: 'Data and pictures', why: 'Content the app works with or shows, not code.', classes: ['data', 'asset'] },
  { title: 'Code that is not yours', why: 'Libraries, generated files and examples that were copied in.', classes: ['vendored', 'generated', 'example'] },
];

/** Files that are neither in the drawing nor beside the app. Together with those, every file of the project is named once. */
function othersOf(ix: CodeIndex, placed: Set<string>): BlueprintResponse['others'] {
  const rest = ix.bundle.inventory.filter((f) => !placed.has(f.path) && !f.path.endsWith('/'));
  const closed = rest.filter((f) => f.status === 'excluded');
  const open = rest.filter((f) => f.status !== 'excluded');
  const named = new Set(OTHERS.flatMap((o) => o.classes));
  const groups = [
    ...OTHERS.map((o) => ({ title: o.title, why: o.why, files: open.filter((f) => o.classes.includes(f.fileClass)).map((f) => f.path) })),
    { title: 'Other files', why: 'No functions were found in them, or they are empty.', files: open.filter((f) => !named.has(f.fileClass)).map((f) => f.path) },
    { title: 'Not opened', why: 'Pictures, large data, or files that usually hold passwords. Only their names are known.', files: closed.map((f) => f.path) },
  ];
  return groups.filter((g) => g.files.length);
}

/** Tests, and folders beside the app. A file there that the app uses, directly or through others, is part of the app. */
function asidesOf(ix: CodeIndex, links: FileLink[]): BlueprintResponse['others'] {
  const files = [...ix.fileNodes.keys()];
  const tests = files.filter((p) => inventoryOf(ix).get(p)?.fileClass === 'test');
  const isTest = new Set(tests);
  const groups = ix.insight.map.asides.map((a) => ({ title: a.title, why: a.why, files: a.id === 'tests' ? tests : a.id.startsWith('unit:') && !a.id.includes('#') ? files.filter((p) => !isTest.has(p) && p.startsWith(a.folder)) : [] }));
  const beside = new Set(groups.flatMap((a) => a.files));
  const used = new Set(files.filter((p) => !beside.has(p) && isPartOfApp(ix, p)));
  for (const p of used) for (const l of links) if (l.from === p && l.kind === 'uses' && !isTest.has(l.to)) used.add(l.to);
  return groups.map((a) => ({ ...a, files: a.files.filter((p) => !used.has(p)) })).filter((a) => a.files.length);
}

/** The two folders that hold the same server, when a project has two versions of it. */
function versionsOf(ix: CodeIndex): BlueprintResponse['versions'] {
  const [twins] = ix.insight.twins;
  if (!twins) return [];
  const folder = (path: string) => `${path.split('/')[0]}/`;
  const title = (text: string) => /\(([^)]+)\)/.exec(text)?.[1].split(',')[0] ?? text;
  const both = [twins.a, twins.b].map((t) => ({ title: title(t.title), folder: folder(t.ref.path) }));
  return both[0].folder === both[1].folder ? [] : both;
}

function usesOf(ix: CodeIndex, refs: FactRef[], inApp: Set<string>): StoreUse[] {
  const seen = new Map<string, StoreUse>();
  for (const ref of refs) {
    if (!inApp.has(ref.path)) continue;
    const fn = ix.functionAt(ref.path, lineOf(ref));
    const use = { path: ref.path, fn: fn ? ix.nameOf(fn) : null, ref };
    seen.set(`${use.path}#${use.fn}`, seen.get(`${use.path}#${use.fn}`) ?? use);
  }
  return [...seen.values()];
}

/**
 * A statement that is prepared once at the top of a file has no function around it. The features that run through it
 * know where it is used: `statements.insertTask.run(…)` inside insertTask().
 */
function withFunctions(ix: CodeIndex, uses: StoreUse[], name: string, kinds: DoorEffect['kind'][], inApp: Set<string>): StoreUse[] {
  if (uses.every((u) => u.fn)) return uses;
  const found = usesOf(ix, ix.insight.doors.flatMap((d) => d.effects.filter((e) => e.target === name && kinds.includes(e.kind)).map((e) => e.ref)), inApp);
  return uses.flatMap((u) => {
    const better = u.fn ? [] : found.filter((f) => f.path === u.path && f.fn && !uses.some((x) => x.path === f.path && x.fn === f.fn));
    return better.length ? better : [u];
  });
}

function storesOf(ix: CodeIndex, inApp: Set<string>, sources: FeatureSource[]): BlueprintStore[] {
  const { tables, files, browser } = ix.insight.facts.data;
  const features = (name: string) => sources.filter((s) => s.feature.effects.some((e) => e.what === name || e.what.split(/,| or | and /).map((x) => x.trim()).includes(name))).map((s) => s.feature.id);
  const stores: BlueprintStore[] = [
    ...tables.map((t): BlueprintStore => ({ id: `table:${t.name}`, name: t.name, kind: 'table', fields: t.fields, ref: t.ref, writers: withFunctions(ix, usesOf(ix, t.writtenAt, inApp), t.name, ['saves', 'deletes'], inApp), readers: withFunctions(ix, usesOf(ix, t.readAt, inApp), t.name, ['reads'], inApp), features: features(t.name) })),
    ...files.items
      .filter((f) => isAppData(f.place))
      .map((f): BlueprintStore => ({ id: `files:${f.place}`, name: f.place, kind: 'files', fields: [], ref: null, writers: usesOf(ix, [...f.writtenAt, ...f.deletedAt], inApp), readers: usesOf(ix, f.readAt, inApp), features: features(f.place) })),
    ...browser.map((b): BlueprintStore => ({ id: `browser:${b.area}:${b.key}`, name: b.key, kind: 'browser', fields: [], ref: null, writers: usesOf(ix, b.writtenAt, inApp), readers: usesOf(ix, b.readAt, inApp), features: [] })),
  ];
  const weight = (s: BlueprintStore) => (s.kind === 'browser' ? 0 : 100) + (s.writers.length ? 50 : 0) + s.features.length;
  return stores.filter((s) => s.writers.length || s.readers.length || s.fields.length).sort((a, b) => weight(b) - weight(a));
}

// ---------------------------------------------------------------------------------------------------------------
// One file
// ---------------------------------------------------------------------------------------------------------------

export function blueprintFileResponse(scope: RevisionScope, read: ReadFile, path: string): BlueprintFileResponse | null {
  const all = build(scope, read);
  const file = all?.response.files.find((f) => f.path === path);
  if (!all || !file) return null;
  const { ix, response } = all;
  const usedBy = response.links.filter((l) => l.to === path);
  const direct = new Set(usedBy.map((l) => l.from));
  return {
    file,
    functions: functionsOf(ix, path, new Set(response.files.map((f) => f.path)), response),
    usedBy,
    uses: response.links.filter((l) => l.from === path),
    indirect: dependents(response, path).filter((p) => !direct.has(p)),
    features: response.features.filter((f) => f.files.some((v) => v.includes(path))).map((f) => f.id),
  };
}

/** every file that reaches this one through others */
function dependents({ links }: BlueprintResponse, path: string): string[] {
  const seen = new Set<string>([path]);
  const queue = [path];
  while (queue.length) {
    const at = queue.shift()!;
    for (const l of links) if (l.to === at && !seen.has(l.from)) queue.push(l.from), seen.add(l.from);
  }
  seen.delete(path);
  return [...seen];
}

function functionsOf(ix: CodeIndex, path: string, inApp: Set<string>, response: BlueprintResponse): FileFunction[] {
  const own = (ix.byPath.get(path) ?? []).filter((s) => isFunction(s) && s.kind !== 'class');
  const ids = new Set(own.map((s) => s.id));
  const callers = new Map<string, SymbolInfo[]>();
  for (const s of ix.bundle.symbols) for (const id of s.calls) if (ids.has(id)) (callers.get(id) ?? callers.set(id, []).get(id)!).push(s);
  const does = new Map<string, Set<string>>();
  const say = (use: StoreUse, text: string) => {
    if (use.path === path && use.fn) (does.get(use.fn) ?? does.set(use.fn, new Set()).get(use.fn)!).add(text);
  };
  for (const st of response.stores) {
    for (const u of st.writers) say(u, `saves ${st.name}`);
    for (const u of st.readers) say(u, `reads ${st.name}`);
  }
  for (const sv of response.services) for (const u of sv.usedBy) say(u, `${sv.ai ? 'asks' : 'contacts'} ${sv.name}`);
  const use = (s: SymbolInfo) => ({ path: s.path, name: ix.nameOf(s), line: s.startLine });
  const unique = <T extends { path: string; name: string | null }>(items: T[]) => [...new Map(items.map((i) => [`${i.path}#${i.name}`, i])).values()];
  const forFile = response.files.find((f) => f.path === path)?.job;
  // a comment at the top of a file is about the file, not about the function that happens to come first
  const docOf = (s: SymbolInfo) => {
    const doc = s.doc ? firstSentence(s.doc) : '';
    return doc && !(forFile?.from === 'author' && forFile.text === doc) ? doc : null;
  };
  return own.map((s): FileFunction => {
    const from = (callers.get(s.id) ?? []).filter((c) => c.id !== s.id);
    const to = s.calls.flatMap((id) => ix.symbols.get(id) ?? []).filter((c) => c.id !== s.id);
    return {
      name: ix.nameOf(s),
      line: s.startLine,
      endLine: s.endLine,
      doc: docOf(s),
      calledFrom: unique(from.filter((c) => c.path !== path && inApp.has(c.path)).map(use)),
      calledHere: [...new Set(from.filter((c) => c.path === path).map(ix.nameOf))],
      calls: unique(to.filter((c) => c.path !== path && inApp.has(c.path)).map(use)),
      callsHere: [...new Set(to.filter((c) => c.path === path).map(ix.nameOf))],
      does: [...(does.get(ix.nameOf(s)) ?? [])],
    };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// One feature
// ---------------------------------------------------------------------------------------------------------------

export function featureResponse(scope: RevisionScope, read: ReadFile, id: string, version: number): FeatureResponse | null {
  const all = build(scope, read);
  const source = all?.sources.find((s) => s.feature.id === id);
  if (!all || !source) return null;
  const shown = Math.min(version, source.feature.files.length - 1);
  return { feature: source.feature, version: shown, ...journeyOf(all.ix, scope, source.door, shown, all.layers) };
}
