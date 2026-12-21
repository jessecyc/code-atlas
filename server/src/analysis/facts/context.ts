/** What every fact builder works with: the files, what they say, and a way to follow values through them. */
import { CODE_LANGUAGES } from '../inventory/classify.js';
import { prepareNotebook } from '../parsers/notebook.js';
import { buildResolverContext, resolveJsSpecifier, resolvePythonModule } from '../parsers/resolve.js';
import { config } from '../../config.js';
import { isTooling } from '../build/tooling.js';
import type { FactGap, FactRef, InventoryFile, ManifestInfo, ParsedFile } from '@codeatlas/shared';
import { count } from '@codeatlas/shared';
import type { InsightInput } from '../insight/index.js';
import { Evaluator, type Followed } from './evaluate.js';
import { ANY_FOLDER, type Expr, type FactsIr, type ModuleIr } from './extract/ir.js';
import { inlineScripts, readJavaScript } from './extract/javascript.js';
import { readPython, type PythonSource } from './extract/python.js';

const JS_FILE = /\.[cm]?[jt]sx?$/;
const PAGE = /\.(html?|vue|svelte)$/;
const NOT_OWN_CODE = new Set(['generated', 'vendored', 'example', 'lockfile', 'asset']);

/** size limits keep the result the same on every computer; the time limit is only a safety net */
const MAX_FILE_CHARS = 2_000_000;
const MAX_TOTAL_CHARS = 80_000_000;
const FILES_BETWEEN_PAUSES = 40;

/** a fact together with the file it was read from */
export type Found<K extends keyof FactsIr> = FactsIr[K][number] & { path: string };

type Unread = 'no-python' | 'failed' | 'too-large' | 'unparsed';

interface Notebook {
  /** one text per code cell; empty when the notebook is not written in Python */
  code: string[];
  /** 0-based line of the joined code -> line of the .ipynb file */
  raw: number[];
  /** the same line as the reader sees it */
  cells: { cell: number; line: number }[];
}

export class FactsContext {
  readonly files: Map<string, InventoryFile>;
  readonly contents: Map<string, string>;
  readonly parsed: ParsedFile[];
  readonly manifests: ManifestInfo[];
  readonly modules = new Map<string, ModuleIr>();
  readonly paths: string[];
  private evaluator = new Evaluator([], () => null);
  private readonly unread = new Map<Unread, string[]>();
  private readonly notebooks = new Map<string, Notebook>();
  private readonly lineCache = new Map<string, string[]>();

  private constructor(readonly input: InsightInput) {
    this.files = new Map(input.bundle.inventory.map((f) => [f.path, f]));
    this.contents = input.contents;
    this.parsed = [...input.parsed].sort((a, b) => a.path.localeCompare(b.path));
    this.manifests = [...input.manifests].filter((m) => this.isOwn(m.path)).sort((a, b) => depthOf(a.path) - depthOf(b.path) || a.path.localeCompare(b.path));
    this.paths = [...this.files.keys()].sort((a, b) => a.localeCompare(b));
  }

  static async read(input: InsightInput): Promise<FactsContext> {
    const ctx = new FactsContext(input);
    await ctx.readCode();
    return ctx;
  }

  // ------------------------------------------------------------------------------------------------------------
  // files
  // ------------------------------------------------------------------------------------------------------------

  /** part of the project itself: not generated, not copied in, not an example */
  isOwn(path: string): boolean {
    return !NOT_OWN_CODE.has(this.files.get(path)?.fileClass ?? '');
  }

  isTest(path: string): boolean {
    return this.files.get(path)?.fileClass === 'test' || /(^|\/)(test_[^/]+|[^/]+_test|conftest)\.py$|\.(test|spec)\.[cm]?[jt]sx?$/.test(path);
  }

  /** something a person can start, also when the app itself never does */
  isRunnable(path: string): boolean {
    return this.isOwn(path) && !this.isTest(path);
  }

  /** code that runs when the app runs: no tests, and nothing that only checks or builds the project */
  isApp(path: string): boolean {
    return this.isRunnable(path) && !isTooling(this.input.ctx, path);
  }

  lines(path: string): string[] {
    let lines = this.lineCache.get(path);
    if (!lines) this.lineCache.set(path, (lines = (this.contents.get(path) ?? '').split(/\r?\n/)));
    return lines;
  }

  /** first line that matches, or null */
  lineOf(path: string, wanted: RegExp): number | null {
    const i = this.lines(path).findIndex((l) => wanted.test(l));
    return i < 0 ? null : i + 1;
  }

  /** own files that were opened, with their text, in a fixed order */
  ownTexts(matching: RegExp): { path: string; text: string }[] {
    return this.paths.flatMap((path) => {
      const text = matching.test(path) && this.isOwn(path) ? this.contents.get(path) : undefined;
      return text === undefined ? [] : [{ path, text }];
    });
  }

  /** `line` as the language pass counted it: in a notebook that is the line of all code cells put together */
  ref(path: string, line: number): FactRef {
    const n = this.notebooks.get(path);
    return n ? notebookRef(path, n, Math.min(Math.max(line - 1, 0), n.raw.length - 1)) : { path, line };
  }

  /** `line` as it is in the file, which is how the parsers of the project (ParsedFile) count */
  fileRef(path: string, line: number): FactRef {
    const n = this.notebooks.get(path);
    const at = n ? n.raw.indexOf(line) : -1;
    return n && at >= 0 ? notebookRef(path, n, at) : { path, line };
  }

  /** the code cells of the notebooks of the app; `line` counts like the language pass, so `ref` takes it */
  notebookCells(): { path: string; line: number; code: string }[] {
    return [...this.notebooks].filter(([path]) => this.isApp(path)).flatMap(([path, n]) => {
      let line = 1;
      return n.code.map((code) => {
        const cell = { path, line, code };
        line += code.split('\n').length;
        return cell;
      });
    });
  }

  /** lines a person reads: code cells for a notebook, the whole file otherwise */
  codeLines(path: string): number {
    return this.notebooks.get(path)?.raw.length ?? this.files.get(path)?.lines ?? 0;
  }

  // ------------------------------------------------------------------------------------------------------------
  // facts of the language passes
  // ------------------------------------------------------------------------------------------------------------

  /** every fact of one kind in the code of the app, in file order */
  found<K extends keyof FactsIr>(kind: K, where: (path: string) => boolean = (p) => this.isApp(p)): Found<K>[] {
    return this.paths.flatMap((path) => {
      const m = this.modules.get(path);
      return m && where(path) ? (m.facts[kind] as FactsIr[K][number][]).map((f) => ({ ...f, path }) as Found<K>) : [];
    });
  }

  values(e: Expr | null, at: { path: string; scope: number | null }): string[] {
    return e ? this.evaluator.values(e, at.path, at.scope) : [];
  }

  /** the same, and whether the code can also lead to something that is not among them */
  follow(e: Expr, at: { path: string; scope: number | null }): Followed {
    return this.evaluator.follow(e, at.path, at.scope);
  }

  commandWords(e: Expr, at: { path: string; scope: number | null }): Followed<string[]> {
    return this.evaluator.commandWords(e, at.path, at.scope);
  }

  calledFunction(m: ModuleIr, call: ModuleIr['calls'][number]): { path: string; fn: number } | null {
    return this.evaluator.calledFunction(call, m.path);
  }

  // ------------------------------------------------------------------------------------------------------------
  // what could not be read
  // ------------------------------------------------------------------------------------------------------------

  /** Files a list could not take into account, one plain sentence per reason. */
  readingGaps(): FactGap[] {
    const gaps = [...this.unread].map(([reason, paths]): FactGap => {
      const files = count(paths.length, reason === 'no-python' ? 'Python file' : 'file');
      const one = paths.length === 1;
      const why = {
        'no-python': 'because Python was not found on this computer',
        failed: 'because reading took too long or failed',
        'too-large': one ? 'because it is too large' : 'because they are too large',
        unparsed: one ? 'because it contains a mistake that stops it from being read' : 'because they contain mistakes that stop them from being read',
      }[reason];
      return { kind: 'file-not-read', text: `${files} could not be looked at for this list, ${why}.`, refs: paths.slice(0, 20).map((path) => ({ path, line: null })), count: paths.length };
    });
    return [...gaps, ...this.languageGaps()];
  }

  private leaveOut(reason: Unread, paths: string[]): void {
    if (paths.length) this.unread.set(reason, [...(this.unread.get(reason) ?? []), ...paths]);
  }

  private languageGaps(): FactGap[] {
    const byLanguage = new Map<string, string[]>();
    for (const f of this.files.values()) {
      if (!f.language || !UNREAD_LANGUAGES[f.language] || f.fileClass !== 'source' || f.status === 'excluded') continue;
      byLanguage.set(f.language, [...(byLanguage.get(f.language) ?? []), f.path]);
    }
    return [...byLanguage].map(([language, paths]) => ({
      kind: 'language-not-supported',
      text: `CodeAtlas cannot read this from ${UNREAD_LANGUAGES[language]} yet, so ${count(paths.length, 'file')} ${paths.length === 1 ? 'is' : 'are'} not part of this list.`,
      refs: paths.slice(0, 20).map((path) => ({ path, line: null })),
      count: paths.length,
    }));
  }

  // ------------------------------------------------------------------------------------------------------------
  // reading
  // ------------------------------------------------------------------------------------------------------------

  private async readCode(): Promise<void> {
    const { signal } = this.input;
    const deadline = Date.now() + config.limits.parseTimeoutMs;
    const { chosen, tooLarge } = this.chooseFiles();
    this.leaveOut('too-large', tooLarge);
    const late: string[] = [];
    const python: PythonSource[] = [];
    let sincePause = 0;
    for (const path of chosen) {
      if (/\.(py|ipynb)$/.test(path)) {
        const source = this.pythonSource(path);
        if (source) python.push(source);
        continue;
      }
      if (Date.now() > deadline) {
        late.push(path);
        continue;
      }
      this.readScript(path);
      if (++sincePause % FILES_BETWEEN_PAUSES === 0) {
        await new Promise((r) => setImmediate(r));
        signal.throwIfAborted();
      }
    }
    const result = await readPython(python, { signal, timeoutMs: config.limits.parseTimeoutMs });
    for (const m of result.modules) this.modules.set(m.path, m);
    for (const { reason, paths } of result.missing) this.leaveOut(reason, paths);
    this.leaveOut('failed', late);
    this.leaveOut('unparsed', [...this.modules.values()].filter((m) => m.error).map((m) => m.path));
    this.startEvaluator();
  }

  private chooseFiles(): { chosen: string[]; tooLarge: string[] } {
    const chosen: string[] = [];
    const tooLarge: string[] = [];
    let total = 0;
    const readable = this.paths.filter((p) => (JS_FILE.test(p) && !p.endsWith('.d.ts')) || PAGE.test(p) || /\.(py|ipynb)$/.test(p));
    // the app first, so tests are what gives way when a project is larger than the limit
    for (const path of [...readable.filter((p) => !this.isTest(p)), ...readable.filter((p) => this.isTest(p))]) {
      const text = this.isOwn(path) ? this.contents.get(path) : undefined;
      if (text === undefined) continue;
      const chars = path.endsWith('.ipynb') ? this.openNotebook(path, text) : text.length;
      total += chars;
      (chars > MAX_FILE_CHARS || total > MAX_TOTAL_CHARS ? tooLarge : chosen).push(path);
    }
    return { chosen, tooLarge };
  }

  private readScript(path: string): void {
    const text = this.contents.get(path) ?? '';
    const script = PAGE.test(path) ? inlineScripts(text) : text;
    if (!script) return;
    try {
      this.modules.set(path, readJavaScript(path, script));
    } catch {
      // nested too deeply for the parser: one unusual file must not cost the facts of all the others
      this.leaveOut('unparsed', [path]);
    }
  }

  /** Finds the code cells; returns how much code there is (pictures and results in the file do not count). */
  private openNotebook(path: string, text: string): number {
    const nb = prepareNotebook(path, text);
    const python = !nb.error && (!nb.kernelLanguage || nb.kernelLanguage === 'python');
    const cells = nb.cells.map((c, i) => ({ ...c, number: i + 1 })).filter((c) => c.lineMap.length);
    this.notebooks.set(path, {
      code: python ? cells.map((c) => c.code) : [],
      raw: cells.flatMap((c) => c.lineMap),
      cells: cells.flatMap((c) => c.lineMap.map((_, l) => ({ cell: c.number, line: l + 1 }))),
    });
    return cells.reduce((chars, c) => chars + c.code.length, 0);
  }

  private pythonSource(path: string): PythonSource | null {
    const chunks = this.notebooks.get(path)?.code ?? [this.contents.get(path) ?? ''];
    return chunks.length ? { path, chunks } : null;
  }

  private startEvaluator(): void {
    const resolver = buildResolverContext(
      this.paths,
      this.ownTexts(/(^|\/)([jt]sconfig[^/]*|package)\.json$/).map(({ path, text }) => ({ path, content: text })),
    );
    const modules = [...this.modules.values()].sort((a, b) => a.path.localeCompare(b.path));
    // what tests hand to a function says nothing about where the app keeps its data
    const followed = modules.map((m) => (this.isTest(m.path) ? { ...m, calls: [] } : m));
    this.evaluator = new Evaluator(followed, (from, specifier, level) => {
      if (specifier.startsWith(ANY_FOLDER)) return this.onlyFileEnding(specifier.slice(ANY_FOLDER.length));
      return from.language === 'js' ? resolveJsSpecifier(resolver, from.path, specifier).resolvedPath : resolvePythonModule(resolver, from.path, specifier, level).resolvedPath;
    });
  }

  /** "scripts/updater.mjs" is that file when no other path of the project ends like this */
  private onlyFileEnding(end: string): string | null {
    const found = this.paths.filter((p) => p === end || p.endsWith(`/${end}`));
    return found.length === 1 ? found[0] : null;
  }
}

/** the line of the .ipynb file, plus cell and line as the reader sees them */
function notebookRef(path: string, n: Notebook, at: number): FactRef {
  const cell = n.cells[at];
  return cell ? { path, line: n.raw[at], cell: cell.cell, cellLine: cell.line } : { path, line: null };
}

/** code languages whose settings, files and calls are not read yet */
const UNREAD_LANGUAGES: Record<string, string> = {
  go: 'Go', java: 'Java', kotlin: 'Kotlin', rust: 'Rust', ruby: 'Ruby', php: 'PHP', csharp: 'C#', fsharp: 'F#', vbnet: 'Visual Basic', c: 'C', cpp: 'C++',
  'objective-c': 'Objective-C', swift: 'Swift', r: 'R', scala: 'Scala', lua: 'Lua', dart: 'Dart', elixir: 'Elixir', erlang: 'Erlang', haskell: 'Haskell',
  clojure: 'Clojure', groovy: 'Groovy', perl: 'Perl', julia: 'Julia', zig: 'Zig', nim: 'Nim', ocaml: 'OCaml', elm: 'Elm', solidity: 'Solidity',
};

export const isCodeLanguage = (language: string | null): boolean => language !== null && CODE_LANGUAGES.has(language) && !/^(css|scss|less|html|batch|shell|powershell)$/.test(language);

export const depthOf = (path: string): number => path.split('/').length;

export const folderOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

export const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

const userCache = new WeakMap<FactsContext, Map<string, string[]>>();

/** file -> files that import it */
export function usersOf(ctx: FactsContext): Map<string, string[]> {
  let users = userCache.get(ctx);
  if (!users) {
    users = new Map();
    for (const p of ctx.parsed) {
      for (const target of new Set(p.imports.flatMap((i) => (i.resolvedPath && i.resolvedPath !== p.path ? [i.resolvedPath] : [])))) users.set(target, [...(users.get(target) ?? []), p.path]);
    }
    userCache.set(ctx, users);
  }
  return users;
}

/** the same place only once, in order */
export function uniqueRefs(refs: FactRef[]): FactRef[] {
  const seen = new Set<string>();
  return refs.filter((r) => {
    const key = `${r.path}:${r.cell ?? ''}:${r.cellLine ?? ''}:${r.line ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = out.get(k);
    if (list) list.push(item);
    else out.set(k, [item]);
  }
  return out;
}

export const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
