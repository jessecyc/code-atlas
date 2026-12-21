/** How the project is started: start files, commands, what must be installed first, and the port it opens. */
import type { ManifestDependency, SettingFact, StartFact, StartFacts, TwinServers } from '@codeatlas/shared';
import { startsSameProgram } from '@codeatlas/shared';
import { isUpkeepName } from '../build/tooling.js';
import type { ComposeServiceFacts } from '../parsers/infra.js';
import { sentences } from '../readers/author-text.js';
import { plainInline, readBlocks } from '../readers/markdown.js';
import { documentedCommands, sameSpelling, startDocuments, startedByFile, startsWithCommand, type DocumentedCommand } from './commands.js';
import { depthOf, escapeRegExp, folderOf, nameOf, type FactsContext } from './context.js';
import { ownPackages } from './libraries.js';
import { cleanPath } from './places.js';
import { installsOfStart, programsStarted, programStarts, type Install, type Started } from './programs.js';

/** `main` is decided at the end, when every way to start is known */
type Start = Omit<StartFact, 'main'> & {
  /** it starts something that keeps running, such as a server: the usual meaning of "start the app" */
  serves: boolean;
  /** the lines of the code behind the command */
  body?: { path: string; from: number; to: number };
};

const RUNS_A_SERVER = /\b(uvicorn|gunicorn|hypercorn|streamlit|flask run|vite|next (dev|start)|nodemon|webpack serve|http\.server|runserver)\b/;
const SERVER_COMMAND = /^(uvicorn|gunicorn|hypercorn|flask|fastapi|streamlit)\b/;
/** programs that show a page for people; the others only answer other programs until somebody writes a page for them */
const SHOWS_A_PAGE = /\b(streamlit|gradio|chainlit|nicegui|voila|marimo)\b/;

/** `programs`: every start of another program, with its words; `files`: the files a person starts */
export function buildStart(ctx: FactsContext, settings: SettingFact[], twins: TwinServers[]): { start: StartFacts; programs: Started[]; files: string[] } {
  const documents = startDocuments(ctx).flatMap((path) => documentedCommands(ctx, path));
  const starts = [...startFiles(ctx), ...npmCommands(ctx), ...pythonCommands(ctx), ...documentedServers(ctx, documents), ...composeFiles(ctx), ...makeTargets(ctx), ...pythonFiles(ctx), ...notebooks(ctx)];
  const main = mainStart(ctx, starts, documents);
  const page = main && !main.page ? starts.find((s) => s.page && s.folder === main.folder) : undefined;
  const isDocumented = (s: Start) => documents.some((d) => isCommandOf(ctx, d.command, s));
  const listed = starts.map(({ serves: _serves, body: _body, page: _page, ...s }, i): StartFact => ({
    ...s,
    main: starts[i] === main,
    ...(isDocumented(starts[i]) ? { documented: true } : {}),
    ...(starts[i] === page ? { page: true } : {}),
  }));
  const first = main ? whatComesFirst(ctx, main, starts, documents) : { commands: [], from: [] };
  const usual = main ? documents.filter((d) => isCommandOf(ctx, d.command, main)).slice(0, 1) : [];
  const notes = notesBeside(ctx, starts, [...first.from, ...usual]);

  const files = listed.filter((s) => s.kind === 'double-click' || s.kind === 'script');
  const programs = programStarts(ctx, files.map((s) => s.ref.path));
  const mainFact = listed.find((s) => s.main) ?? null;
  const installs = installsOfStart(ctx, mainFact, mainFact ? files.filter((s) => startsSameProgram(s, mainFact)) : [], programs);
  const start = {
    starts: listed,
    ...(first.commands.length ? { first: first.commands.map((f) => withLibraries(ctx, f)) } : {}),
    ...(notes.length ? { notes } : {}),
    needs: neededPrograms(ctx, main, installs, twins),
    ports: openPorts(ctx, settings, starts),
    programsStarted: programsStarted(ctx, programs),
  };
  return { start, programs, files: files.map((s) => s.ref.path) };
}

// ---------------------------------------------------------------------------------------------------------------
// ways to start
// ---------------------------------------------------------------------------------------------------------------

const FILE_SYSTEMS: Record<string, NonNullable<StartFact['os']>> = { bat: ['windows'], cmd: ['windows'], ps1: ['windows'], command: ['mac'], sh: ['mac', 'linux'] };

function startFiles(ctx: FactsContext): Start[] {
  return ctx.paths
    .filter((p) => depthOf(p) === 1 && /\.(bat|cmd|command|ps1|sh)$/i.test(p) && ctx.contents.has(p))
    .map((path): Start => {
      const ending = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
      const typed = ending === 'sh' || ending === 'ps1';
      return { kind: typed ? 'script' : 'double-click', command: typed ? `./${path}` : path, folder: '', runs: startedByFile(ctx, path), os: FILE_SYSTEMS[ending], authorNote: firstComment(ctx, path), ref: { path, line: 1 }, serves: false };
    })
    .sort((a, b) => a.kind.localeCompare(b.kind) || OS_ORDER.indexOf(a.os![0]) - OS_ORDER.indexOf(b.os![0]));
}

const OS_ORDER = ['windows', 'mac', 'linux'];

function firstComment(ctx: FactsContext, path: string): string | null {
  for (const line of ctx.lines(path).slice(0, 12)) {
    if (/^\s*(#!|@?echo\b|@?setlocal|\s*$)/i.test(line)) continue;
    const note = /^\s*(?:#+|::|@?rem\b)\s*(\S.*)$/i.exec(line)?.[1].trim();
    return note && /[\p{L}]{3}/u.test(note) ? note : null;
  }
  return null;
}

function npmCommands(ctx: FactsContext): Start[] {
  return ctx.manifests
    .filter((m) => nameOf(m.path) === 'package.json' && !ctx.isTest(m.path))
    .flatMap((m) => {
      const folder = folderOf(m.path);
      const manager = packageManager(ctx, folder);
      return m.scripts.map((s): Start => {
        const command = s.name === 'start' || s.name === 'test' ? `${manager} ${s.name}` : `${manager} run ${s.name}`;
        return { kind: 'npm', command, folder, runs: s.command, os: null, authorNote: null, ref: { path: m.path, line: s.line }, serves: /^(start|dev|serve)$/.test(s.name) };
      });
    });
}

/** the tool whose lock file the author keeps; npm works for all of them */
function packageManager(ctx: FactsContext, folder: string): string {
  for (let f: string | null = folder; f !== null; f = f ? folderOf(f) : null) {
    const at = f ? `${f}/` : '';
    if (ctx.files.has(`${at}package-lock.json`)) return 'npm';
    if (ctx.files.has(`${at}pnpm-lock.yaml`)) return 'pnpm';
    if (ctx.files.has(`${at}yarn.lock`)) return 'yarn';
    if (ctx.files.has(`${at}bun.lockb`) || ctx.files.has(`${at}bun.lock`)) return 'bun';
  }
  return 'npm';
}

/** Commands that exist after installing the project, `python -m package`, and their subcommands that start a server. */
function pythonCommands(ctx: FactsContext): Start[] {
  const out: Start[] = [];
  for (const m of ctx.manifests.filter((x) => x.ecosystem === 'pypi' && x.scripts.length)) {
    for (const s of m.scripts) {
      const base = { kind: 'python-command', folder: folderOf(m.path), os: null, authorNote: null } as const;
      const line = ctx.lineOf(m.path, new RegExp(`^\\s*"?${escapeRegExp(s.name)}"?\\s*=`)) ?? s.line;
      out.push({ ...base, command: s.name, runs: s.command, ref: { path: m.path, line }, serves: false });
      out.push(...servingSubcommands(ctx, fileOfTarget(ctx, s.command)).map(({ name, ref, body, page }): Start => ({ ...base, command: `${s.name} ${name}`, runs: null, ref, serves: true, body, ...(page ? { page } : {}) })));
    }
  }
  return out;
}

/** "ledger.cli:app" -> src/ledger/cli.py */
function fileOfTarget(ctx: FactsContext, target: string): string | null {
  const file = `${target.split(':')[0].trim().replace(/\./g, '/')}.py`;
  return ctx.paths.find((p) => p === file || (p.endsWith(`/${file}`) && ctx.isApp(p))) ?? null;
}

/** the commands of a command-line file whose own code starts a server */
function servingSubcommands(ctx: FactsContext, path: string | null): (Required<Pick<Start, 'ref' | 'body'>> & { name: string; page: true | undefined })[] {
  const parsed = path ? ctx.input.ctx.parsedByPath.get(path) : undefined;
  if (!path || !parsed) return [];
  return parsed.cliCommands.filter((c) => /^[A-Za-z][\w-]*$/.test(c.name)).flatMap((c) => {
    const body = parsed.symbols.find((s) => s.id === c.handlerSymbolId);
    const text = body ? ctx.lines(path).slice(body.startLine - 1, body.endLine).join('\n') : '';
    if (!body || !(/\b(uvicorn|gunicorn|hypercorn|werkzeug)\b/.test(text) || SHOWS_A_PAGE.test(text))) return [];
    return [{ name: c.name, ref: ctx.fileRef(path, lineOfName(ctx, path, c.name, c.line)), body: { path, from: body.startLine, to: body.endLine }, page: SHOWS_A_PAGE.test(text) || undefined }];
  });
}

/** `@app.command()` stands above `def serve(...)`: the line that shows the name */
function lineOfName(ctx: FactsContext, path: string, name: string, from: number): number {
  const asWritten = new RegExp(`\\b${escapeRegExp(name).replace(/-/g, '[-_]')}\\b`);
  const at = ctx.lines(path).slice(from - 1, from + 9).findIndex((l) => asWritten.test(l));
  return at < 0 ? from : from + at;
}

/** Servers the author tells people to start by naming a file of this project: `uvicorn app.main:app --reload` */
function documentedServers(ctx: FactsContext, documents: DocumentedCommand[]): Start[] {
  const seen = new Set<string>();
  return documents.flatMap(({ command, path, line }): Start[] => {
    const target = SERVER_COMMAND.test(command) ? command.split(' ').slice(1).find((w) => !w.startsWith('-') && w !== 'run' && w !== 'dev') : undefined;
    const runsFlaskApp = command === 'flask run' && ctx.parsed.some((p) => ctx.isApp(p.path) && p.imports.some((i) => i.packageName === 'flask'));
    const runsFile = target && (ctx.files.has(target) || fileOfTarget(ctx, target));
    if ((!runsFlaskApp && !runsFile) || seen.has(command)) return [];
    seen.add(command);
    return [{ kind: 'python-command', command, folder: '', runs: null, os: null, authorNote: null, ref: { path, line }, serves: true, ...(SHOWS_A_PAGE.test(command) ? { page: true as const } : {}) }];
  });
}

function composeFiles(ctx: FactsContext): Start[] {
  const compose = ctx.manifests.filter((m) => m.ecosystem === 'compose');
  const usual = compose.filter((m) => /^(docker-)?compose\.ya?ml$/.test(nameOf(m.path)));
  return (usual.length ? usual : compose).map((m) => {
    const command = usual.length ? 'docker compose up' : `docker compose -f ${nameOf(m.path)} up`;
    return { kind: 'docker', command, folder: folderOf(m.path), runs: null, os: null, authorNote: null, ref: { path: m.path, line: ctx.lineOf(m.path, /^services:/) ?? 1 }, serves: true };
  });
}

function makeTargets(ctx: FactsContext): Start[] {
  return ctx.manifests
    .filter((m) => /^(GNU)?[Mm]akefile$/.test(nameOf(m.path)))
    .flatMap((m) =>
      m.scripts.map((s): Start => {
        const text = s.line ? (ctx.lines(m.path)[s.line - 1] ?? '') : '';
        return { kind: 'make', command: `make ${s.name}`, folder: folderOf(m.path), runs: s.command || null, os: null, authorNote: /##\s*(\S.*)$/.exec(text)?.[1].trim() ?? null, ref: { path: m.path, line: s.line }, serves: RUNS_A_SERVER.test(s.command) };
      }),
    );
}

/** Python files that say themselves that they can be started (`if __name__ == "__main__"`). */
function pythonFiles(ctx: FactsContext): Start[] {
  const installed = new Set(ctx.manifests.flatMap((m) => (m.ecosystem === 'pypi' ? m.scripts.map((s) => fileOfTarget(ctx, s.command)) : [])));
  const servers = new Set(ctx.found('listens').map((l) => l.path));
  return ctx.parsed
    .filter((p) => p.path.endsWith('.py') && ctx.isRunnable(p.path) && !installed.has(p.path))
    .flatMap((p): Start[] => {
      const line = ctx.lineOf(p.path, /^if\s+__name__\s*==/);
      const module = nameOf(p.path) === '__main__.py' ? folderOf(p.path) : null;
      if (line === null && module === null) return [];
      // Django's own file does nothing without a word behind it
      const django = nameOf(p.path) === 'manage.py' && (ctx.contents.get(p.path) ?? '').includes('django');
      const command = module !== null ? `python -m ${importName(ctx, module)}` : `${runByPath(ctx, p.path)}${django ? ' runserver' : ''}`;
      return [{ kind: module !== null ? 'python-command' : 'python-file', command, folder: '', runs: null, os: null, authorNote: null, ref: { path: p.path, line: line ?? 1 }, serves: django || servers.has(p.path) }];
    });
}

/** a file inside a package that imports its neighbours can only be started as part of the package */
function runByPath(ctx: FactsContext, path: string): string {
  const relative = ctx.modules.get(path) && Object.values(ctx.modules.get(path)!.imports).some((i) => (i.level ?? 0) > 0);
  return relative && ctx.files.has(`${folderOf(path)}/__init__.py`) ? `python -m ${importName(ctx, path.replace(/\.py$/, ''))}` : `python ${/\s/.test(path) ? `"${path}"` : path}`;
}

/** src/ledger/cli -> ledger.cli: the part of the path that lies inside packages */
function importName(ctx: FactsContext, path: string): string {
  const parts = path.split('/');
  let from = parts.length - 1;
  while (from > 0 && ctx.files.has(`${parts.slice(0, from).join('/')}/__init__.py`)) from--;
  return parts.slice(from).join('.');
}

function notebooks(ctx: FactsContext): Start[] {
  return ctx.paths
    .filter((p) => p.endsWith('.ipynb') && ctx.isRunnable(p) && ctx.contents.has(p))
    .map((path) => ({ kind: 'notebook', command: path, folder: folderOf(path), runs: null, os: null, authorNote: null, ref: { path, line: null }, serves: false }));
}

// ---------------------------------------------------------------------------------------------------------------
// the usual way
// ---------------------------------------------------------------------------------------------------------------

/**
 * The way most people would start it. In order: a start file made for double-clicking, the first server command the
 * author's own instructions give, the project's `start` command, the notebooks of a project that is made of them, then
 * the only thing there is to start.
 */
function mainStart(ctx: FactsContext, starts: Start[], documents: DocumentedCommand[]): Start | null {
  const npmStart = starts.filter((s) => s.kind === 'npm' && /^\w+ start$/.test(s.command)).sort((a, b) => a.folder.length - b.folder.length)[0];
  const rootStart = npmStart?.folder === '' ? npmStart : undefined;
  const clickable = starts.find((s) => s.kind === 'double-click' && s.runs !== null && (s.runs === rootStart?.runs || isNamedInDocuments(ctx, s)));
  if (clickable) return clickable;
  const ready = starts.filter((s) => s.kind !== 'notebook' && s.kind !== 'double-click');
  const firstDocumented = (from: Start[]) => documents.map((d) => from.find((s) => isCommandOf(ctx, d.command, s))).find(Boolean);
  const documented = firstDocumented(ready.filter((s) => s.serves));
  if (documented) return documented;
  if (rootStart) return rootStart;
  const serving = ready.filter((s) => s.serves && s.folder === '');
  if (serving.length) return serving.sort((a, b) => SERVING_ORDER.indexOf(a.kind) - SERVING_ORDER.indexOf(b.kind))[0];
  if (npmStart) return npmStart;
  const runnable = ready.filter((s) => !preparesOrChecks(s));
  const own = notebookToOpen(ctx, starts, runnable);
  if (own) return own;
  return firstDocumented(runnable) ?? (runnable.length === 1 ? runnable[0] : null) ?? (runnable.length === 0 && starts.length === 1 ? starts[0] : null);
}

/** In a project of notebooks, the scripts beside them prepare or share something; nobody "starts" the project with them. */
function notebookToOpen(ctx: FactsContext, starts: Start[], runnable: Start[]): Start | null {
  const own = starts.filter((s) => s.kind === 'notebook');
  const isMadeOfThem = own.length > runnable.length && runnable.every((s) => s.kind === 'python-file');
  if (!isMadeOfThem) return null;
  const text = startDocuments(ctx).map((p) => ctx.contents.get(p) ?? '').join('\n');
  const named = own.filter((s) => text.includes(nameOf(s.command))).sort((a, b) => text.indexOf(nameOf(a.command)) - text.indexOf(nameOf(b.command)));
  return named[0] ?? own[0];
}

/** commands of the usual tools that fetch the libraries a project lists (`npm install -g x` fetches something else) */
const INSTALLS_NODE = /^((npm|pnpm|bun) (ci|install|i)|yarn( install)?)$/;
const INSTALLS_PYTHON = /^((python -m )?pip3? install (-r \S+|-e \S+|\.\S*)|uv sync|uv pip install -\S+ \S+|poetry install|conda env create)( |$)/;

/** a list of libraries and the lists it takes in with `-r other.txt` */
function requirementFiles(ctx: FactsContext, path: string, seen: string[] = []): string[] {
  if (seen.includes(path) || !ctx.contents.has(path)) return seen;
  const taken = ctx.lines(path).flatMap((l) => /^\s*(?:-r|--requirement)[\s=]+(\S+)/.exec(l)?.[1] ?? []);
  return taken.reduce((all, name) => requirementFiles(ctx, cleanPath(`${folderOf(path)}/${name}`), all), [...seen, path]);
}

/** the libraries a package file lists, without the other packages of this project */
function listedIn(ctx: FactsContext, path: string): ManifestDependency[] {
  const own = ownPackages(ctx);
  return (ctx.manifests.find((m) => m.path === path)?.dependencies ?? []).filter((d) => !own.has(d.name));
}

/** The package files that one install in the main folder serves too: `"workspaces": ["packages/*"]`, or the list of pnpm. */
function workspacesOf(ctx: FactsContext, packageJson: string): string[] {
  const folder = folderOf(packageJson);
  const at = folder ? `${folder}/` : '';
  const forPnpm = ctx.lines(`${at}pnpm-workspace.yaml`).flatMap((l) => /^\s*-\s*["']?([^"'#\s!][^"'#\s]*)/.exec(l)?.[1] ?? []);
  const patterns = [...(ctx.manifests.find((m) => m.path === packageJson)?.workspaces ?? []), ...forPnpm].map((p) => {
    const parts = cleanPath(p).split('/').map((part) => (part === '**' ? '.+' : part.split('*').map(escapeRegExp).join('[^/]*')));
    return new RegExp(`^${escapeRegExp(at)}${parts.join('/')}/package\\.json$`);
  });
  return ctx.manifests.flatMap((m) => (m.path !== packageJson && patterns.some((p) => p.test(m.path)) ? [m.path] : []));
}

/** The install command with the number of listed libraries it brings, where the command alone tells it. */
function withLibraries(ctx: FactsContext, first: NonNullable<StartFacts['first']>[number]): NonNullable<StartFacts['first']>[number] {
  const command = sameSpelling(first.command);
  const inFolder = (file: string) => (first.folder ? `${first.folder}/${file}` : file);
  const brings = (libraries: ManifestDependency[]) => (libraries.length ? { ...first, libraries: new Set(libraries.map((d) => d.name)).size } : first);
  if (INSTALLS_NODE.test(command)) return brings([inFolder('package.json'), ...workspacesOf(ctx, inFolder('package.json'))].flatMap((path) => listedIn(ctx, path)));
  if (!INSTALLS_PYTHON.test(command)) return first;
  const file = /^(?:python -m )?pip3? install -r (\S+)$/.exec(command)?.[1];
  if (file) return brings(requirementFiles(ctx, inFolder(file)).flatMap((path) => listedIn(ctx, path)));
  // "." alone brings what the program runs with; ".[dev]" and other tools add groups that are chosen by name
  return /^(?:python -m )?pip3? install (?:-e )?\.$/.test(command) ? brings(listedIn(ctx, inFolder('pyproject.toml')).filter((d) => d.scope === 'runtime')) : { ...first, libraries: null };
}

/** lines of the instructions that are no step of their own, or that only check the project */
const NO_STEP = /^(cd|git|source|\.|\S*activate|export|set|echo|open|start|code|cat|ls)\b|\b(tests?|lint|check|typecheck|type-check|format|e2e|pytest|ruff|mypy|tsc|venv)\b/;

/**
 * What has to be typed once: the install command of the author's instructions, else the one its list of libraries
 * asks for, and what the same instructions put between it and the start (`npm run build`). For notebooks these are
 * the project's own scripts behind it. `from` are the lines of the instructions this was read from.
 */
function whatComesFirst(ctx: FactsContext, main: Start, starts: Start[], documents: DocumentedCommand[]): { commands: NonNullable<StartFacts['first']>; from: DocumentedCommand[] } {
  const installs = main.kind === 'npm' ? INSTALLS_NODE : /^(python-file|python-command|notebook)$/.test(main.kind) ? INSTALLS_PYTHON : null;
  // a start file does this by itself, and Docker brings its own libraries
  if (!installs) return { commands: [], from: [] };
  const behind = (d: DocumentedCommand) => (d.block === null ? [] : documents.slice(documents.indexOf(d) + 1).filter((x) => x.path === d.path && x.block === d.block));
  const startIn = (all: DocumentedCommand[]) => all.findIndex((d) => isCommandOf(ctx, d.command, main));
  const found = documents.filter((d) => installs.test(sameSpelling(d.command)));
  const install = found.find((d) => startIn(behind(d)) >= 0) ?? found[0];
  if (!install) return { commands: installOf(ctx, main), from: [] };
  const rest = behind(install);
  const isStep = (d: DocumentedCommand) => !NO_STEP.test(d.command) && !starts.some((s) => s.serves && isCommandOf(ctx, d.command, s));
  const steps = main.kind === 'notebook' ? rest.filter((d) => starts.some((s) => s.kind === 'python-file' && isCommandOf(ctx, d.command, s))) : rest.slice(0, Math.max(startIn(rest), 0)).filter(isStep);
  const folder = folderOfInstall(ctx, install, main);
  const from = [install, ...steps];
  return { commands: from.map(({ command, path, line, note }) => ({ command, folder, ref: { path, line }, ...(note ? { note } : {}) })), from };
}

/** what a reader has to know before starting: hardware, time, things to have ready */
const TELLS_NEEDS = /\b(GPU|CUDA|VRAM|RAM|\d+ ?GB|needs?|requires?|required|must|refuses?|recommended|optional|hours?)\b/;
/** how far from the commands a sentence of the same section still belongs to them */
const NEAR_LINES = 12;
const MAX_NOTES = 4;
const MAX_NOTE_CHARS = 320;

/** The author's sentences beside the start commands that say what it takes, or in which order several files are run. */
function notesBeside(ctx: FactsContext, starts: Start[], commands: DocumentedCommand[]): NonNullable<StartFacts['notes']> {
  const names = starts.filter((s) => s.kind === 'notebook' || s.kind === 'python-file').map((s) => nameOf(s.command.split(' ').at(-1)!).replace(/\.\w+$/, ''));
  // a file is meant when its name is written as code; "embeddings" can also be a word
  const tellsOrder = (raw: string) => {
    const codes = [...raw.matchAll(/`([^`]+)`/g)].map((m) => m[1].replace(/\.\w+$/, ''));
    return names.filter((n) => codes.includes(n)).length > 1;
  };
  const notes = commands.flatMap(({ path, line, block }) => {
    const blocks = readBlocks(ctx.contents.get(path) ?? '');
    const headings = blocks.filter((b) => b.kind === 'heading').map((b) => b.line);
    const top = Math.max(headings.findLast((l) => l < line) ?? 0, (block ?? line) - NEAR_LINES);
    const end = Math.min(headings.find((l) => l > line) ?? Infinity, line + NEAR_LINES);
    return blocks
      .filter((b) => b.kind === 'paragraph' && b.line > top && b.line < end)
      .flatMap((b) =>
        sentences(b.raw)
          .map((raw) => ({ text: plainInline(raw), raw }))
          .filter(({ text, raw }) => text.length <= MAX_NOTE_CHARS && (TELLS_NEEDS.test(text) || tellsOrder(raw)))
          .map(({ text, raw }) => ({ text, ref: { path, line: b.line + b.raw.slice(0, b.raw.indexOf(raw)).split('\n').length - 1 }, about: tellsOrder(raw) ? ('order' as const) : ('needs' as const) })),
      );
  });
  return [...new Map(notes.map((n) => [n.text, n])).values()].slice(0, MAX_NOTES);
}

/** Instructions in a folder of their own mean that folder when the file the command needs lies there. */
function folderOfInstall(ctx: FactsContext, { command, path }: DocumentedCommand, main: Start): string {
  const needed = / -r (\S+)/.exec(command)?.[1] ?? (INSTALLS_NODE.test(sameSpelling(command)) ? 'package.json' : 'pyproject.toml');
  return [main.folder, folderOf(path), ''].find((folder) => ctx.files.has(folder ? `${folder}/${needed}` : needed)) ?? main.folder;
}

/** `npm install` for a package.json that lists libraries, `pip install -r requirements.txt` for that file */
function installOf(ctx: FactsContext, main: Start): NonNullable<StartFacts['first']> {
  const list = main.folder ? `${main.folder}/` : '';
  const listed = (name: string) => ctx.manifests.find((m) => m.path === `${list}${name}` && m.dependencies.length > 0);
  const npm = main.kind === 'npm' ? listed('package.json') : undefined;
  if (npm) return [{ command: `${packageManager(ctx, main.folder)} install`, folder: main.folder, ref: { path: npm.path, line: ctx.lineOf(npm.path, /"(dev)?dependencies"\s*:/i) } }];
  const pip = main.kind === 'npm' ? undefined : listed('requirements.txt');
  return pip ? [{ command: 'pip install -r requirements.txt', folder: main.folder, ref: { path: pip.path, line: null } }] : [];
}

const SERVING_ORDER: StartFact['kind'][] = ['npm', 'docker', 'python-command', 'python-file', 'make', 'script', 'double-click', 'notebook'];
const PREPARING_FILE = /(^|\/)(setup|install|test)\w*\.(py|sh|ps1)$/i;

const preparesOrChecks = (s: Start): boolean => (s.kind === 'npm' || s.kind === 'make' ? isUpkeepName(s.command.split(' ').at(-1)!) : PREPARING_FILE.test(s.command.split(' ').at(-1)!));

function isNamedInDocuments(ctx: FactsContext, s: Start): boolean {
  const name = escapeRegExp(s.command.replace(/\.\w+$/, ''));
  const asName = new RegExp(`(?<![\\w-])${name}(?![\\w-])`);
  return startDocuments(ctx).some((p) => ctx.lineOf(p, asName) !== null);
}

/** does a command in a document mean this way to start? */
function isCommandOf(ctx: FactsContext, written: string, s: Start): boolean {
  const doc = sameSpelling(written);
  const own = sameSpelling(s.command);
  if (startsWithCommand(doc, own)) return true;
  // `python -m ledger serve` is `ledger serve` when the package and the command share a name
  return s.kind === 'python-command' && startsWithCommand(doc, `python -m ${own}`) && ctx.paths.some((p) => p.endsWith(`${own.split(' ')[0]}/__main__.py`));
}

// ---------------------------------------------------------------------------------------------------------------
// what it needs, ports, other programs
// ---------------------------------------------------------------------------------------------------------------

/** "Python 3.10 or newer", "Node.js 20+" in the author's instructions */
const VERSION_IN_WORDS = /\b(Python|Node(?:\.js)?)\s+(?:version\s+)?v?(\d+(?:\.\d+)*)\s*(?:\+|or (?:newer|later|higher|above)|and (?:up|newer|later|above))/i;

/** Programs with the version the project states; without a stated version only the one the main way to start cannot do without. */
function neededPrograms(ctx: FactsContext, main: Start | null, installs: Map<string, Install[]>, twins: TwinServers[]): StartFacts['needs'] {
  const needs: StartFacts['needs'] = [];
  const add = (program: string, written: string | null, path: string, line: number | null) => {
    // a version is a few numbers and signs; a file can hold any text in its place
    const version = written !== null && /^[\w.*+<>=|^~!, -]{1,60}$/.test(written) ? written : null;
    if (!needs.some((n) => n.program === program && (n.version === version || version === null))) needs.push({ program, version, ref: { path, line } });
  };
  for (const m of ctx.manifests) {
    const text = ctx.contents.get(m.path) ?? '';
    if (nameOf(m.path) === 'package.json') {
      const version = enginesOf(text);
      if (version) add('Node.js', version, m.path, ctx.lineOf(m.path, /"node"\s*:/));
    }
    if (nameOf(m.path) === 'pyproject.toml') {
      const version = /^requires-python\s*=\s*["']([^"']+)["']/m.exec(text)?.[1] ?? /^python\s*=\s*["']([^"']+)["']/m.exec(text)?.[1];
      if (version) add('Python', version, m.path, ctx.lineOf(m.path, /^(requires-python|python)\s*=/));
    }
    const go = nameOf(m.path) === 'go.mod' ? /^go\s+(\S+)/m.exec(text)?.[1] : undefined;
    if (go) add('Go', `>=${go}`, m.path, ctx.lineOf(m.path, /^go\s/));
  }
  for (const [file, program] of [['.nvmrc', 'Node.js'], ['.node-version', 'Node.js'], ['.python-version', 'Python']]) {
    const version = ctx.contents.get(file)?.trim().split(/\s/)[0];
    // what package.json or pyproject.toml asks for is what a user needs; this file is the author's own choice
    if (version && !needs.some((n) => n.program === program)) add(program, version.replace(/^v/, ''), file, 1);
  }
  for (const path of startDocuments(ctx)) {
    ctx.lines(path).forEach((text, i) => {
      const m = VERSION_IN_WORDS.exec(text);
      const program = m && (/^python$/i.test(m[1]) ? 'Python' : 'Node.js');
      const optional = m && /^[^.]*\boptional\b/i.test(text.slice(m.index + m[0].length));
      if (program && !optional && !needs.some((n) => n.program === program)) add(program, `>=${m[2]}`, path, i + 1);
    });
  }
  const without = main && PROGRAM_OF[main.kind];
  if (main && without && !needs.some((n) => n.program === without)) add(without, null, main.ref.path, main.ref.line);
  const mainProgram = without ?? (main?.runs ? /^(node|npm|npx|pnpm|yarn)\b/.test(main.runs) ? 'Node.js' : /^(python\d?|py)\b/.test(main.runs) ? 'Python' : undefined : undefined);
  return needs.map((n) => {
    const onlyFor = mainProgram && mainProgram !== n.program ? partIn(ctx, n.program, twins) : null;
    const canInstall = installs.get(n.program);
    return { ...n, ...(onlyFor ? { onlyFor } : {}), ...(canInstall ? { canInstall } : {}) };
  });
}

const LANGUAGE_OF: Record<string, { language: string; files: RegExp }> = {
  Python: { language: 'Python', files: /\.(py|ipynb)$/ },
  'Node.js': { language: 'JavaScript', files: /\.[cm]?[jt]sx?$/ },
};

/** The part of the project that needs a program the usual way to start does not run with. */
function partIn(ctx: FactsContext, program: string, twins: TwinServers[]): StartFacts['needs'][number]['onlyFor'] | null {
  const known = LANGUAGE_OF[program];
  if (!known) return null;
  const { language, files } = known;
  const version = twins.map((t) => [t.a, t.b].filter((server) => files.test(server.ref.path))).find((of) => of.length === 1);
  if (version) return { language, folders: [folderOf(version[0].ref.path)], version: true };
  const own = ctx.paths.filter((p) => files.test(p) && ctx.isApp(p) && ctx.contents.has(p));
  return own.length ? { language, folders: [...new Set(own.map((p) => (p.includes('/') ? p.split('/')[0] : '')))], version: false } : null;
}

const PROGRAM_OF: Partial<Record<StartFact['kind'], string>> = { npm: 'Node.js', 'python-command': 'Python', 'python-file': 'Python', notebook: 'Python', docker: 'Docker' };

function enginesOf(packageJson: string): string | null {
  try {
    const engines = (JSON.parse(packageJson) as { engines?: { node?: unknown } }).engines;
    return typeof engines?.node === 'string' ? engines.node : null;
  } catch {
    return null;
  }
}

/** the port of this app; SMTP_PORT or DB_PORT is where something else listens */
const OWN_PORT = /^((SERVER|APP|HTTP|HTTPS|API|WEB|UI|LISTEN|BACKEND|FRONTEND)_)?PORT$/;

const isPort = (v: string): boolean => /^\d{2,5}$/.test(v) && Number(v) <= 65_535;

/** the port these programs open when the command does not name one */
const USUAL_PORT: Record<string, string> = { uvicorn: '8000', hypercorn: '8000', gunicorn: '8000', fastapi: '8000', streamlit: '8501', flask: '5000', django: '8000' };

const PORT_PARAMETER = /\bport\s*:\s*int\s*=\s*(?:typer\.Option\(\s*)?(\d{2,5})\b/;

function openPorts(ctx: FactsContext, settings: SettingFact[], starts: Start[]): StartFacts['ports'] {
  const ports: StartFacts['ports'] = [];
  const add = (port: string, changeWith: string | null, ref: StartFacts['ports'][number]['ref'], command?: string) => {
    const known = ports.find((p) => p.port === Number(port));
    if (!isPort(port) || known?.changeWith || (known && !changeWith)) return;
    if (known) Object.assign(known, { changeWith, ref });
    else ports.push({ port: Number(port), changeWith, ref, ...(command ? { command } : {}) });
  };
  const commandAt = (path: string, line: number) => starts.find((s) => s.body && s.body.path === path && s.body.from <= line && line <= s.body.to)?.command;
  const fromSetting = (s: SettingFact | undefined) => {
    if (s?.whenMissing.kind === 'value') add(s.whenMissing.value.replace(/_/g, ''), s.name, s.readAt[0]);
  };
  for (const l of ctx.found('listens')) {
    const values = ctx.values(l.port, l);
    const name = /^<(\w+)>$/.exec(values.find((v) => v.startsWith('<')) ?? '')?.[1] ?? null;
    // the line that reads the setting shows the number; the line that opens the port often does not
    fromSetting(settings.find((s) => s.name === name || (name !== null && s.aliases.includes(name))));
    for (const v of values) add(v, name, ctx.ref(l.path, l.line), commandAt(l.path, l.line));
  }
  for (const s of starts) {
    // `def ui(port: int = 8501)`: the port the command opens when nobody gives one
    const at = s.body ? ctx.lines(s.body.path).slice(s.body.from - 1, s.body.to).findIndex((l) => PORT_PARAMETER.test(l)) : -1;
    if (at >= 0) add(PORT_PARAMETER.exec(ctx.lines(s.body!.path)[s.body!.from - 1 + at])![1], null, { path: s.body!.path, line: s.body!.from + at }, s.command);
  }
  for (const s of settings) if (OWN_PORT.test(s.name)) fromSetting(s);
  for (const s of starts) {
    const usual = USUAL_PORT[/ runserver$/.test(s.command) ? 'django' : s.command.split(' ')[0]];
    if (usual) add(/--port[= ](\d+)/.exec(s.command)?.[1] ?? usual, null, s.ref);
  }
  for (const m of ctx.manifests.filter((x) => x.ecosystem === 'compose')) {
    const own = linesOfOwnServices(ctx, m.path);
    ctx.lines(m.path).forEach((text, i) => {
      if (/^\s*#/.test(text) || !own(i + 1)) return;
      for (const p of text.matchAll(/["'\s-](?:[\d.]+:)?(?:\$\{(\w+):-(\d{2,5})\}|(\d{2,5})):\d{2,5}["'\s]/g)) add(p[2] ?? p[3], p[1] ?? null, { path: m.path, line: i + 1 });
    });
  }
  return ports;
}

/** The services of a Compose file that run this project; a database or a monitor beside it opens a port of its own. */
function linesOfOwnServices(ctx: FactsContext, path: string): (line: number) => boolean {
  const services = [...((ctx.input.ctx.parsedByPath.get(path)?.extra?.compose as { services?: ComposeServiceFacts[] } | undefined)?.services ?? [])].sort((a, b) => a.line - b.line);
  const runsProject = (s: ComposeServiceFacts) => s.build !== null || s.volumes.some((v) => /^\.{1,2}(\/|:|$)/.test(v) && !/:(\/etc|\/docker-entrypoint|\/var\/lib)/.test(v));
  return (line) => {
    const service = services.findLast((s) => s.line <= line);
    return service !== undefined && runsProject(service);
  };
}
