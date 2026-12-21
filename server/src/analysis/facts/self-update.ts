/**
 * Does the program put a newer version of itself in the place of its own files? Three ways are recognised, each from
 * the line that does it: a library made for this, a command of a start file, and code of its own that asks for the
 * newest release, downloads it and writes over the project folder. What only looks for a new version is no update.
 */
import type { FactRef, SelfUpdate, SymbolInfo } from '@codeatlas/shared';
import { resourceForHost } from '../resources.js';
import type { FactsContext } from './context.js';
import type { ModuleIr } from './extract/ir.js';
import { placeText } from './places.js';
import { programName, type Started } from './programs.js';
import { hostOf } from './services.js';

/** `startFiles`: the files a person starts; `program`: the files of the project that the usual way to start runs */
export function selfUpdates(ctx: FactsContext, starts: Started[], startFiles: string[], program: string[]): SelfUpdate[] {
  return [...byLibrary(ctx), ...byCommand(ctx, starts, startFiles), ...byOwnCode(ctx, program)];
}

// ---------------------------------------------------------------------------------------------------------------
// a library, a command
// ---------------------------------------------------------------------------------------------------------------

const UPDATE_LIBRARY = /^(electron-updater|update-electron-app|@tauri-apps\/plugin-updater|velopack|pyupdater|tufup)$/i;

function byLibrary(ctx: FactsContext): SelfUpdate[] {
  const imports = ctx.parsed.filter((p) => ctx.isApp(p.path)).flatMap((p) => p.imports.map((i) => ({ ...i, path: p.path })));
  const found = imports.find((i) => i.isExternal && !i.typeOnly && UPDATE_LIBRARY.test(i.packageName ?? ''));
  return found ? [{ how: 'library', with: found.packageName!, ref: ctx.fileRef(found.path, found.line) }] : [];
}

/** `git pull` in a start file, `npm install -g <this project>` and `pip install -U <this project>` anywhere in the app */
function byCommand(ctx: FactsContext, starts: Started[], startFiles: string[]): SelfUpdate[] {
  const names = new Set(ctx.manifests.filter((m) => (m.ecosystem === 'npm' || m.ecosystem === 'pypi') && !m.path.includes('/')).flatMap((m) => m.name ?? []));
  return starts.flatMap(({ words, ref }): SelfUpdate[] => {
    if (!words) return [];
    const name = programName(words) ?? '';
    const hasOption = (option: RegExp) => words.some((w) => option.test(w));
    const pulls = name === 'git' && words[1] === 'pull' && startFiles.includes(ref.path);
    const installsItself = words.some((w) => names.has(w.replace(/(?<=.)@[\w.^~-]+$/, ''))) && ((/^(npm|pnpm|yarn)$/.test(name) && hasOption(/^(-g|--global|global)$/)) || (/^pip3?$/.test(name) && hasOption(/^(-U|--upgrade)$/)));
    return pulls || installsItself ? [{ how: 'command', with: words.join(' '), ref }] : [];
  });
}

// ---------------------------------------------------------------------------------------------------------------
// code of its own
// ---------------------------------------------------------------------------------------------------------------

/** the names under which GitHub hands out the files of a release */
const RELEASE_FILES = /\b(tarball_url|zipball_url|browser_download_url)\b/;

interface Fn {
  path: string;
  /** index in ModuleIr.functions; null for code that runs as soon as the file does */
  fn: number | null;
}
const keyOf = ({ path, fn }: Fn): string => `${path}#${fn ?? ''}`;

/** the function a scope belongs to, without its blocks */
function functionAround(m: ModuleIr, scope: number | null): number | null {
  let s = scope;
  while (s !== null && m.functions[s].block) s = m.functions[s].parent;
  return s;
}

/** One function that downloads and then writes files of any name into the project folder, in a file that knows about releases. */
function byOwnCode(ctx: FactsContext, program: string[]): SelfUpdate[] {
  const requests = ctx.found('requests').filter((r) => r.sends);
  const isIn = (at: Fn) => (x: { path: string; scope: number | null }) => x.path === at.path && functionAround(ctx.modules.get(x.path)!, x.scope) === at.fn;
  const writes = ctx.found('files').filter((f) => f.op === 'write' && ctx.values(f.place, f).some((v) => v.startsWith('\0') && placeText(v).startsWith('*')));
  const functions = [...new Map(writes.map((w): [string, Fn] => { const at = { path: w.path, fn: functionAround(ctx.modules.get(w.path)!, w.scope) }; return [keyOf(at), at]; })).values()];
  return functions.flatMap((at): SelfUpdate[] => {
    const download = requests.find(isIn(at));
    const write = download && writes.filter(isIn(at)).find((w) => w.line > download.line);
    if (at.fn === null || !write || !RELEASE_FILES.test(ctx.contents.get(at.path) ?? '')) return [];
    const host = requests.filter((r) => r.path === at.path).flatMap((r) => ctx.values(r.url, r)).flatMap((url) => hostOf(url) ?? []).find((h) => /^[\w.-]+$/.test(h));
    const way = wayFrom(ctx, program, at);
    const guards = [...(way ?? []).flatMap((step) => askedBefore(ctx, step.caller, step.line)), ...askedBefore(ctx, at, download.line)];
    const offWith = guards.flatMap((g) => switchesIn(g.text, g.ref));
    const git = guards.find((g) => /["']\.?git["']/.test(g.text));
    const last = way?.at(-1);
    return [
      {
        how: 'own-code',
        with: host ? (resourceForHost(host)?.name ?? host) : '',
        ref: ctx.ref(at.path, download.line),
        replacesAt: ctx.ref(at.path, write.line),
        ...(last ? { atStart: ctx.ref(last.caller.path, last.line) } : {}),
        ...(offWith.length ? { offWith } : {}),
        ...(git ? { notWithGit: git.ref } : {}),
      },
    ];
  });
}

interface Step {
  caller: Fn;
  /** the call that leads one step further */
  line: number;
}

/** The calls from the code that runs as soon as the program starts to a function; null when they do not lead there. */
function wayFrom(ctx: FactsContext, program: string[], target: Fn): Step[] | null {
  const waiting: Fn[] = program.filter((path) => ctx.modules.has(path)).map((path) => ({ path, fn: null }));
  const ways = new Map<string, Step[]>(waiting.map((at) => [keyOf(at), []]));
  for (const at of waiting) {
    const m = ctx.modules.get(at.path)!;
    const way = ways.get(keyOf(at))!;
    if (keyOf(at) === keyOf(target)) return way;
    for (const c of m.calls) {
      const next = functionAround(m, c.scope) === at.fn ? ctx.calledFunction(m, c) : null;
      if (!next || ways.has(keyOf(next))) continue;
      ways.set(keyOf(next), [...way, { caller: at, line: c.line }]);
      waiting.push(next);
    }
  }
  return null;
}

const LEAVES = /\b(return|throw|raise)\b/;

/** Questions a function asks above a line, and leaves when the answer is yes: `if (args.has("--no-update")) return;` */
function askedBefore(ctx: FactsContext, at: Fn, line: number): { text: string; ref: FactRef }[] {
  const lines = ctx.lines(at.path);
  const functions = (ctx.input.ctx.parsedByPath.get(at.path)?.symbols ?? []).filter((s) => s.kind === 'function' || s.kind === 'method');
  const from = at.fn === null ? 1 : firstLineOf(ctx, at, functions, line);
  // the questions of another function that is written between the two lines are not asked here
  const isInside = (l: number) => functions.some((s) => s.startLine > (at.fn === null ? 0 : from) && s.startLine <= l && l <= s.endLine && !(s.startLine <= line && line <= s.endLine));
  return lines.slice(from - 1, line - 1).flatMap((text, i) => {
    const asked = /^\s*(?:\}\s*)?(?:else\s+|el)?if\b\s*(.*)$/.exec(text)?.[1];
    if (!asked || isInside(from + i)) return [];
    // it leaves on the same line, or in the block below that is written further to the right
    const depth = text.search(/\S/);
    const below = lines.slice(from + i, line - 1);
    const end = below.findIndex((l) => l.trim() !== '' && l.search(/\S/) <= depth);
    const block = [asked, ...below.slice(0, end < 0 ? below.length : end)].join('\n');
    return LEAVES.test(block) ? [{ text: asked.split(LEAVES)[0], ref: ctx.fileRef(at.path, from + i) }] : [];
  });
}

/** where the function that holds the line begins */
function firstLineOf(ctx: FactsContext, { path, fn }: Fn, functions: SymbolInfo[], line: number): number {
  const { name } = ctx.modules.get(path)!.functions[fn!];
  const around = functions.filter((s) => s.startLine <= line && line <= s.endLine);
  return (around.find((s) => s.name === name) ?? around.at(-1))?.startLine ?? line;
}

/** `process.env.NO_UPDATE === "1"`, `os.environ.get("NO_UPDATE") == "1"`; a leading `!` asks for the opposite */
const SETTING_IN_QUESTION = /(!|\bnot\s)?\s*(?:process\.env\.(\w+)|os\.(?:environ\.get|getenv)\(\s*["'](\w+)["'][^)]*\)|os\.environ\[\s*["'](\w+)["']\s*\])(?:\s*(={2,3}|!==?)\s*["']([^"']*)["'])?/g;
/** `settings.autoUpdate === false`, `settings["auto_update"] is False` */
const SAVED_AS_OFF = /(?:\.(\w+)|\[["'](\w+)["']\]|\.get\(\s*["'](\w+)["'][^)]*\))\s*(?:={2,3}\s*false\b|is\s+False\b|==\s*False\b)/g;

/** The options, settings and saved choices a question looks at. */
function switchesIn(question: string, ref: FactRef): NonNullable<SelfUpdate['offWith']> {
  const options = [...question.matchAll(/["'](--[a-z][\w-]*)["']/g)].map((m) => ({ kind: 'option' as const, name: m[1], value: null, ref }));
  const settings = [...question.matchAll(SETTING_IN_QUESTION)]
    .filter(([, isNot, , , , compared]) => !isNot && !compared?.startsWith('!'))
    .map((m) => ({ kind: 'setting' as const, name: m[2] ?? m[3] ?? m[4], value: m[6] ?? null, ref }));
  const saved = [...question.matchAll(SAVED_AS_OFF)].map((m) => ({ kind: 'saved' as const, name: m[1] ?? m[2] ?? m[3], value: 'false', ref }));
  return [...options, ...settings, ...saved];
}
