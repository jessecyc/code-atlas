/** Which layer a file belongs to, and what it is for. Every answer comes with the fact it rests on. */
import { plainText, type BlueprintFile, type BlueprintLayer, type Feature, type FileJob, type FileLink } from '@codeatlas/shared';
import { isFunction, lineOf, type CodeIndex } from './facts.js';

const SCREEN_FOLDER = /(^|\/)(pages|views|screens|routes)\//;
const NEXT_PAGE = /(^|\/)app\/(.*\/)?(page|layout)\.[jt]sx?$/;
const DATA_NAME = /(^|[/_.-])(db|database|store|stores|storage|repository|repositories|dao|persistence|prisma|migrations)([/_.-]|$)|repository\.\w+$/i;
const DATA_LANGUAGES = new Set(['prisma', 'sql']);
const SCRIPT_FILE = /\.[cm]?[jt]sx?$/;
/** Next.js: `"use server"` at the top of a file, and the file that looks at every request before a page is made */
const SERVER_ONLY_FILE = /^['"]use server['"]/;
const BEFORE_EVERY_PAGE = /^(.*\/)?(middleware|instrumentation)\.[jt]s$/;
const BROWSER_ONLY_FILE = /^['"]use client['"]/;
/** code that Supabase runs, also what its functions share */
const EDGE_FUNCTION = /(^|\/)supabase\/functions\//;
/** packages that do not run in a browser */
const SERVER_PACKAGE =
  /(?:from\s+|require\(\s*|import\s+)['"](?:node:[\w/]+|fs(?:\/promises)?|child_process|net|server-only|next\/(?:headers|server)|@prisma\/client|mongoose|mongodb|pg|mysql2?(?:\/promise)?|better-sqlite3|sqlite3?|postgres|ioredis|redis|express|fastify|koa|nodemailer|resend|stripe|bcrypt(?:js)?|jsonwebtoken|firebase-admin(?:\/[\w-]+)?|drizzle-orm\/(?!.*-core)[\w-]+)['"]/;
const AI_FOLDER = /(^|\/)(prompts?|llm)\//i;
const START_LANGUAGES = new Set(['shell', 'batch', 'powershell', 'bat']);
const START_FILE = /\.(bat|cmd|command|sh|ps1)$/i;
const PAGE_LANGUAGES = new Set(['html', 'css', 'scss', 'less', 'vue', 'svelte']);
/** this much of a file works with stored data: loading and saving is its job, not a side effect */
const MOSTLY_DATA = 0.3;

export interface Placed {
  layer: BlueprintLayer;
  because: string;
}

const list = (items: string[], max: number): string => {
  const shown = items.slice(0, max);
  const more = items.length - shown.length;
  if (more > 0) return `${shown.join(', ')} and ${more} more`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}` : (shown[0] ?? '');
};
const times = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

export function placeFiles(ix: CodeIndex, links: FileLink[], paths: string[]): Map<string, Placed> {
  const { bundle, insight } = ix;
  const boxes = insight.map.boxes;
  const seen = new Set(boxes.filter((b) => b.column === 'see').flatMap((b) => b.nodeIds));
  const hasServer = boxes.some((b) => b.column === 'work' && /server|service/i.test(b.title));
  const starters = new Set(boxes.filter((b) => b.title === 'Start program' && hasServer).flatMap((b) => b.nodeIds));
  const units = new Map(bundle.nodes.filter((n) => n.level === 'A1').map((n) => [n.id, n]));

  const answers = countBy(insight.doors.filter((d) => d.kind === 'address' && (d.hidden === null || d.hidden === 'tooling')).flatMap((d) => d.answeredBy.map((a) => a.ref.path)));
  const routes = new Map([...countBy(bundle.entryPoints.filter((e) => e.kind === 'http-route').map((e) => e.ref.path))].map(([p, n]) => [p, answers.get(p) ?? n]));
  const commands = countBy(bundle.entryPoints.filter((e) => e.kind === 'cli').map((e) => e.ref.path));
  const controls = countBy(bundle.entryPoints.filter((e) => e.kind === 'ui-event').map((e) => e.ref.path));
  const mains = new Set(bundle.entryPoints.filter((e) => e.kind === 'main').map((e) => e.ref.path));
  const aiAt = groupNames(insight.facts.ai.calls.map((c) => [c.ref.path, c.provider]));
  const outsideAt = groupNames(insight.facts.services.connects.flatMap((c) => c.proof.filter((p) => p.how === 'request' || p.how === 'library').map((p): [string, string] => [p.ref.path, c.name])));
  const stored = storedAt(ix);

  const usedBy = groupNames(links.map((l) => [l.to, l.from]));
  const uses = groupNames(links.filter((l) => l.kind === 'uses').map((l) => [l.from, l.to]));
  const onServer = serverFiles(ix, links, paths, routes);
  const inBrowser = (path: string): boolean => {
    const language = languageOf(ix, path);
    if (onServer.has(path) || !(SCRIPT_FILE.test(path) || PAGE_LANGUAGES.has(language) || path.endsWith('.ipynb'))) return false;
    const node = ix.fileNodes.get(path);
    const unit = ix.unitOf(path);
    return Boolean((node && seen.has(node.id)) || (unit && (seen.has(unit) || units.get(unit)?.kind === 'client'))) || PAGE_LANGUAGES.has(language) || /\.(tsx|jsx)$/.test(path);
  };
  const browser = new Set(paths.filter((p) => inBrowser(p) && !routes.has(p)));
  // a plain helper file that only browser files use runs in the browser too (lib/ of a Next.js or React app)
  for (let grew = true; grew; ) {
    grew = false;
    for (const p of paths) {
      const users = usedBy.get(p) ?? [];
      if (!browser.has(p) && !onServer.has(p) && !routes.has(p) && !commands.has(p) && !stored.has(p) && SCRIPT_FILE.test(p) && users.length && users.every((u) => browser.has(u))) {
        browser.add(p);
        grew = true;
      }
    }
  }
  const tablesIn = groupNames(insight.facts.data.tables.flatMap((t): [string, string][] => (t.ref && t.fields.length ? [[t.ref.path, t.name]] : [])));
  /** what the running app itself uses is not only there to start it */
  const inStartUnit = (path: string): boolean => {
    const unit = ix.unitOf(path);
    return Boolean(unit && starters.has(unit));
  };
  const atWork = new Set(paths.filter((p) => !inStartUnit(p)));
  const isStarter = (path: string): boolean => inStartUnit(path) && !atWork.has(path);
  for (const p of atWork) for (const used of uses.get(p) ?? []) if (!/(^|\/)__init__\.py$/.test(used)) atWork.add(used);
  const foldersHoldScreens = paths.some((p) => browser.has(p) && (SCREEN_FOLDER.test(p) || NEXT_PAGE.test(p)));

  const place = (path: string): Placed => {
    const users = (usedBy.get(path) ?? []).filter((u) => u !== path);
    if (browser.has(path)) {
      const n = controls.get(path) ?? 0;
      const language = languageOf(ix, path);
      const pressed = n ? `People press or fill in ${times(n, 'thing')} here.` : '';
      if (language === 'html') return { layer: 'screens', because: isTemplate(path) ? 'The server fills it in and sends it to the browser.' : 'It is the page the browser opens.' };
      if (SCREEN_FOLDER.test(path) || NEXT_PAGE.test(path)) return { layer: 'screens', because: pressed || 'It is in the folder for screens.' };
      if (ix.fileNodes.get(path)?.kind === 'notebook' || path.endsWith('.ipynb')) return { layer: 'screens', because: 'It is a notebook: people open it and run its cells.' };
      if (n && !foldersHoldScreens && users.filter((u) => browser.has(u)).length <= 1) return { layer: 'screens', because: pressed };
      return { layer: 'browser', because: users.length ? `Used by ${users.length === 1 ? 'a file that runs' : `${users.length} files that run`} in the browser.` : 'It runs in the browser.' };
    }
    const holds = tablesIn.get(path);
    if (holds || DATA_LANGUAGES.has(languageOf(ix, path))) return { layer: 'data', because: holds ? `It describes ${list(holds.map((t) => `the table ${t}`), 3)}.` : 'It describes how data is stored.' };
    if (isStarter(path) || START_FILE.test(path) || START_LANGUAGES.has(languageOf(ix, path))) return { layer: 'start', because: 'It runs before the app, or keeps it up to date.' };
    if (routes.has(path)) return { layer: 'entrance', because: `It answers ${times(routes.get(path)!, 'address', 'addresses')}.` };
    if (commands.has(path) || (mains.has(path) && !users.length)) return { layer: 'entrance', because: commands.has(path) ? `${times(commands.get(path)!, 'command')} can be typed for it.` : 'It can be started by itself.' };
    if (BEFORE_EVERY_PAGE.test(path) && onServer.has(path)) return { layer: 'entrance', because: 'It runs before a page or an address is answered.' };
    if (aiAt.has(path)) return { layer: 'services', because: `It asks ${list(aiAt.get(path)!, 2)}.` };
    if (AI_FOLDER.test(path)) return { layer: 'services', because: 'It is in the folder with the instructions for AI.' };
    const data = stored.get(path);
    const functions = (ix.byPath.get(path) ?? []).filter(isFunction).length;
    if (data && (DATA_NAME.test(path) || data.functions.size >= functions * MOSTLY_DATA)) return { layer: 'data', because: `It works with ${list([...data.names], 3)}.` };
    if (outsideAt.has(path)) return { layer: 'services', because: `It contacts ${list(outsideAt.get(path)!, 2)}.` };
    if (DATA_NAME.test(path)) return { layer: 'data', because: 'Its name says that it is about stored data.' };
    if (users.length >= 3 && (uses.get(path) ?? []).length <= 1) return { layer: 'helpers', because: `${times(users.length, 'file')} use it, and it uses ${(uses.get(path) ?? []).length ? 'only one itself' : 'none itself'}.` };
    return { layer: 'logic', because: users.length ? `Used by ${list(users.map(nameOf), 3)}.` : 'No other file loads it directly.' };
  };
  return new Map(paths.map((p) => [p, place(p)]));
}

/** The text from the first line of code on. One pattern for all comments would take forever on a row of slashes. */
function firstCode(text: string): string {
  let at = 0;
  for (;;) {
    while (at < text.length && /\s/.test(text[at])) at++;
    const end = text.startsWith('//', at) ? text.indexOf('\n', at) : text.startsWith('/*', at) ? text.indexOf('*/', at + 2) : null;
    if (end === null) return text.slice(at);
    if (end < 0) return '';
    at = end + (text[end] === '*' ? 2 : 1);
  }
}

/**
 * Script files that run on the server although the folder also holds screens: they say so, or they use something that
 * only exists there, directly or through another file. A screen may use them: a page can be made on the server.
 */
function serverFiles(ix: CodeIndex, links: FileLink[], paths: string[], routes: Map<string, number>): Set<string> {
  const plain = paths.filter((p) => /\.[cm]?[jt]s$/.test(p) && !BROWSER_ONLY_FILE.test(firstCode(ix.headOf(p))));
  const actions = new Set(plain.filter((p) => SERVER_ONLY_FILE.test(firstCode(ix.headOf(p)))));
  const found = new Set(plain.filter((p) => EDGE_FUNCTION.test(p) || SERVER_PACKAGE.test(ix.headOf(p)) || routes.has(p) || (BEFORE_EVERY_PAGE.test(p) && /['"]next\/server['"]|NextResponse/.test(ix.headOf(p)))));
  const couldBe = new Set(plain);
  // a set takes in what is added while it is walked through; a request to an address is no use of its file
  for (const p of found) for (const l of links) if (l.to === p && l.kind === 'uses' && couldBe.has(l.from)) found.add(l.from);
  return new Set([...found, ...actions]);
}

/** What the file is for: the author's first sentence, or what was found in it. */
export function jobOf(ix: CodeIndex, path: string, features: Feature[], asked: string[]): FileJob | null {
  const written = ix.fileNodes.get(path)?.documented;
  if (written && !/\.(html?|json|toml)$/i.test(path)) return { text: firstSentence(written.text), from: 'author', ref: { path, line: written.ref.startLine ?? null } };
  const at = { path, line: 1 };
  const startsHere = features.filter((f) => f.kind === 'screen' && f.triggers.some((t) => t.ref.path === path)).map((f) => f.title);
  if (startsHere.length) return { text: `People use it to: ${list(startsHere, 4)}.`, from: 'code', ref: at };
  if (asked.length) return { text: `Asks the server to: ${list(asked, 4)}.`, from: 'code', ref: at };
  const language = languageOf(ix, path);
  if (language === 'css' || language === 'scss' || language === 'less') return { text: 'The look of the pages: colours, sizes and layout.', from: 'code', ref: at };
  if (language === 'html') return { text: isTemplate(path) ? 'A page, or a piece of one, that the server fills in.' : `The page the browser opens.${loadsScripts(ix, path) ? ' It loads the scripts.' : ''}`, from: 'code', ref: at };
  const names = ownFunctions(ix, path);
  if (!names.length) return null;
  return { text: `${names.length === 1 ? 'Holds one function: ' : 'Holds the functions '}${list(names.map((n) => `${n}()`), 3)}.`, from: 'code', ref: at };
}

const isTemplate = (path: string): boolean => /(^|\/)templates\//.test(path);
const loadsScripts = (ix: CodeIndex, path: string): boolean => Array.from({ length: inventoryOf(ix).get(path)?.lines ?? 0 }, (_, i) => ix.lineAt(path, i + 1)).some((l) => /<script[^>]+src=/i.test(l));

/** functions of the file by how much other files use them, then as written */
export function ownFunctions(ix: CodeIndex, path: string): string[] {
  const all = (ix.byPath.get(path) ?? []).filter((s) => isFunction(s) && s.kind !== 'class' && !/handler|callback|anonymous|<|\s/i.test(s.name));
  return [...new Set([...all.filter((s) => s.exported && !s.parentId), ...all.filter((s) => !s.parentId)].map(ix.nameOf))];
}

export function firstSentence(text: string): string {
  const flat = plainText([text]).replace(/`+/g, '').replace(/\s+/g, ' ').trim();
  const end = /[.!?](?=\s+[A-Z“"(`])|[。！？]/.exec(flat);
  const sentence = end ? flat.slice(0, end.index + 1) : flat;
  return sentence.length > 180 ? `${sentence.slice(0, 177).replace(/\s+\S*$/, '')} …` : sentence;
}

/** The files that do the same job in two versions of a server: same folder inside it, same name. */
export function pairTwins(files: BlueprintFile[], entrances: string[]): void {
  if (entrances.length !== 2) return;
  const key = (f: BlueprintFile) => f.path.split('/').slice(-2).join('/').replace(/\.\w+$/, '');
  const stem = (f: BlueprintFile) => f.name.replace(/\.\w+$/, '');
  const [a, b] = [0, 1].map((v) => files.filter((f) => f.version === v));
  for (const f of a) {
    const twin = f.path === entrances[0] ? b.find((g) => g.path === entrances[1]) : (b.find((g) => key(g) === key(f)) ?? b.find((g) => stem(g) === stem(f)));
    if (twin && !twin.twin) {
      f.twin = twin.path;
      twin.twin = f.path;
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------

export interface Stored {
  functions: Set<string>;
  names: Set<string>;
}

/** Files that read or write data the app keeps, with the functions that do it. Setup files such as package.json do not count. */
export function storedAt(ix: CodeIndex): Map<string, Stored> {
  const out = new Map<string, Stored>();
  const add = (refs: { path: string; line?: number | null }[], name: string) => {
    for (const r of refs) {
      const entry = out.get(r.path) ?? out.set(r.path, { functions: new Set(), names: new Set() }).get(r.path)!;
      entry.functions.add(ix.functionAt(r.path, lineOf(r as never))?.id ?? 'file');
      entry.names.add(name);
    }
  };
  const { tables, files } = ix.insight.facts.data;
  for (const t of tables) add([...t.readAt, ...t.writtenAt], `the table ${t.name}`);
  for (const f of files.items) if (isAppData(f.place)) add([...f.readAt, ...f.writtenAt, ...f.deletedAt], f.place);
  return out;
}

const SETUP_FILE = /(^|\/)(package(-lock)?\.json|pyproject\.toml|uv\.lock|requirements[\w-]*\.txt|tsconfig[\w.]*\.json|\.env[\w.]*|node_modules\/.*|[\w./-]*\.md)$/;
export const isAppData = (place: string): boolean => !SETUP_FILE.test(place) && !/^\.\w/.test(place);

export const nameOf = (path: string): string => path.split('/').pop() ?? path;
export const languageOf = (ix: CodeIndex, path: string): string => inventoryOf(ix).get(path)?.language ?? '';

const inventories = new WeakMap<CodeIndex, Map<string, CodeIndex['bundle']['inventory'][number]>>();
export function inventoryOf(ix: CodeIndex): Map<string, CodeIndex['bundle']['inventory'][number]> {
  return inventories.get(ix) ?? inventories.set(ix, new Map(ix.bundle.inventory.map((f) => [f.path, f]))).get(ix)!;
}

function countBy(paths: string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of paths) out.set(p, (out.get(p) ?? 0) + 1);
  return out;
}
function groupNames(pairs: [string, string][]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [key, name] of pairs) {
    const names = out.get(key) ?? out.set(key, []).get(key)!;
    if (!names.includes(name)) names.push(name);
  }
  return out;
}
