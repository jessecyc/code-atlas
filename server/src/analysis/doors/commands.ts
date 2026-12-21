/**
 * What a person types or double-clicks. One program is one door, however many ways there are to start it:
 * `npm start`, `start.bat` and `node scripts/launch.mjs` all lead to the same file.
 */
import type { Door, EntryPoint, FactRef } from '@codeatlas/shared';
import { startCommands } from '../build/starts.js';
import { isUpkeepName } from '../build/tooling.js';
import { basename, dirname, extname } from '../build/util.js';
import { preview } from '../flows/text.js';
import { refOf, type DoorContext } from './context.js';
import type { UnrankedDoor } from './rank.js';

interface Way {
  /** what is typed, or the file that is opened */
  line: string;
  /** folder it has to be typed in; '' for the top folder */
  folder: string;
  ref: FactRef;
  /** lower comes first: what most people would use */
  order: number;
}

interface Program {
  ep: EntryPoint;
  /** file that runs; null when the command starts a tool that is not part of the project */
  path: string | null;
  /** started without naming one of its commands */
  whole: boolean;
  ways: Way[];
}

const SCRIPT_FILE = /^\.(bat|cmd|command|sh|ps1)$/;

export function commandDoors(cx: DoorContext): UnrankedDoor[] {
  const programs = [...ownPrograms(cx)];
  addManifestScripts(cx, programs);
  addStartFiles(cx, programs);
  return programs.map((p) => commandDoor(cx, p));
}

const isPage = (ep: EntryPoint): boolean => /\.html?$/i.test(ep.ref.path);
const isScriptFile = (path: string): boolean => SCRIPT_FILE.test(extname(path));

/** programs and commands written in the project's own files */
function ownPrograms(cx: DoorContext): Program[] {
  return cx.entryPoints
    .filter((ep) => (ep.kind === 'cli' || ep.kind === 'main') && ep.significant && !isPage(ep))
    .map((ep) => ({ ep, path: fileOf(ep), whole: !isOneOfSeveral(cx, ep), ways: [{ line: ep.name, folder: '', ref: refOf(ep.ref), order: /^(python|node|npx) /.test(ep.name) ? 3 : 1 }] }));
}

/** the file behind an entry point: the one it stands in, or the one its manifest entry leads to */
function fileOf(ep: EntryPoint): string {
  const target = ep.nodeId.startsWith('file:') ? ep.nodeId.slice('file:'.length) : ep.nodeId.startsWith('sym:') ? ep.nodeId.slice('sym:'.length).split('#')[0] : ep.ref.path;
  return ep.kind === 'cli' && !/\.(toml|cfg|json)$/.test(ep.ref.path) ? ep.ref.path : target;
}

/** `ledger ingest`, as opposed to `python setup.py` */
function isOneOfSeveral(cx: DoorContext, ep: EntryPoint): boolean {
  const fact = ep.kind === 'cli' ? cx.handlers.command(ep) : undefined;
  return fact !== undefined && ep.name !== fact.name && ep.name.endsWith(` ${fact.name}`);
}

const wholeProgram = (programs: Program[], path: string): Program | undefined => programs.find((p) => p.path === path && p.whole);

function addManifestScripts(cx: DoorContext, programs: Program[]): void {
  for (const ep of cx.entryPoints) {
    const m = ep.kind === 'script' ? cx.ctx.src.manifests.find((x) => x.path === ep.ref.path && x.ecosystem === 'npm') : undefined;
    const script = m?.scripts.find((s) => `scripts.${s.name}` === ep.ref.configKey);
    if (!m || !script) continue;
    const target = scriptFile(cx, ep, script.command);
    const way: Way = { line: ep.name, folder: dirname(m.path), ref: refOf(ep.ref), order: script.name === 'start' ? 0 : isUpkeepName(script.name) ? 4 : 2 };
    const known = target ? wholeProgram(programs, target) : undefined;
    if (known) known.ways.push(way);
    else programs.push({ ep: target ? { ...ep, nodeId: `file:${target}` } : ep, path: target, whole: true, ways: [way] });
  }
}

/** file an npm script runs, also through a script of another package: `npm run start -w server` */
function scriptFile(cx: DoorContext, ep: EntryPoint, command: string, hops = 0): string | null {
  const own = ep.nodeId.startsWith('file:') ? ep.nodeId.slice('file:'.length) : null;
  if (own && own !== ep.ref.path) return own;
  const script = /\bnpm\s+(?:run\s+)?([\w:-]+)/.exec(command)?.[1];
  const workspace = /(?:-w|--workspace|--prefix)[\s=]+["']?([@\w./-]+)/.exec(command)?.[1];
  if (!script || !workspace || hops > 3 || /&&|concurrently/.test(command)) return null;
  const other = cx.ctx.src.manifests.find((m) => m.ecosystem === 'npm' && (m.name === workspace || dirname(m.path) === workspace.replace(/^\.\//, '')));
  const next = other?.scripts.find((s) => s.name === script);
  const nextEp = cx.entryPoints.find((e) => e.kind === 'script' && e.ref.path === other?.path && e.ref.configKey === `scripts.${script}`);
  return next && nextEp ? scriptFile(cx, nextEp, next.command, hops + 1) : null;
}

/** `start.bat` runs `node scripts/launch.mjs`: it is a way to start that program, not a program of its own */
function addStartFiles(cx: DoorContext, programs: Program[]): void {
  const files = new Map<string, { label: string; path: string; line: number; text: string }[]>();
  for (const s of startCommands(cx.ctx)) if (isScriptFile(s.path)) files.set(s.path, [...(files.get(s.path) ?? []), s]);
  for (const [path, lines] of files) {
    const started = [...lines].reverse().flatMap((l) => {
      const text = l.text.replace(/\\/g, '/').replace(/%~dp0/g, '');
      const program = programs.find((p) => p.whole && p.path && p.path !== path && !isScriptFile(p.path) && text.includes(p.path));
      return program ? [{ program, line: l.line }] : [];
    })[0];
    if (!started) continue;
    started.program.ways.push({ line: basename(path), folder: '', ref: { path, line: started.line }, order: 1 });
    const own = programs.findIndex((p) => p.path === path);
    if (own >= 0) programs.splice(own, 1);
  }
}

/** the command with the folder it belongs to: `npm run dev (in web/)` */
const whole = (w: Way): string => (w.folder ? `${w.line} (in ${w.folder}/)` : w.line);

function commandDoor(cx: DoorContext, { ep, path, ways }: Program): UnrankedDoor {
  const [main, ...others] = [...ways].sort((a, b) => a.order - b.order);
  const fact = ep.kind === 'cli' ? cx.handlers.command(ep) : undefined;
  const behind = cx.behindOf(ep);
  return {
    id: `command:${whole(main)}`,
    kind: 'command',
    label: fact?.help ?? whole(main),
    labelFrom: fact?.help ? 'author-text' : 'command',
    labelHint: fact?.help ? `the author's description in ${basename(ep.ref.path)}` : null,
    labelRef: fact?.help ? { path: ep.ref.path, line: fact.helpLine ?? fact.line } : main.ref,
    writtenAt: main.ref,
    literal: main.line,
    area: programName(main, path),
    answeredBy: path ? [{ ...cx.answeredBy(ep), flowId: ep.flowId }] : [{ boxId: null, title: ep.ref.path, ref: refOf(ep.ref), flowId: null }],
    usedBy: others.map((w) => ({ label: whole(w), ref: w.ref })),
    asks: askedOf(behind),
    guards: [],
    effects: path ? behind.reach.effects : toolEffect(cx, ep),
    answers: [],
    notFollowed: behind.reach.notFollowed,
    startsServer: behind.startsServer,
    hidden: isTool(cx, path, ways) ? 'tooling' : null,
  };
}

/** addresses a program asks, such as a test client or a small command-line front end */
function askedOf(behind: ReturnType<DoorContext['behindOf']>): Door['asks'] {
  const literals = behind.reach.asks.map((a) => `${(a.matches[0].ep.method ?? 'ANY').toUpperCase()} ${a.matches[0].ep.route}`);
  return [...new Set(literals)].map((literal) => ({ doorId: null, literal }));
}

/** `npm run dev` with the command `vite`: the one thing that is certain is which command it starts */
function toolEffect(cx: DoorContext, ep: EntryPoint): Door['effects'] {
  const script = cx.ctx.src.manifests.find((m) => m.path === ep.ref.path)?.scripts.find((s) => `scripts.${s.name}` === ep.ref.configKey);
  const program = script && preview(script.command.replace(/^\s*(?:(?:cross-)?env\s+)?(?:\w+=\S+\s+)*/, ''), 80);
  return program ? [{ kind: 'starts-program', target: program, ref: refOf(ep.ref), via: [] }] : [];
}

function isTool(cx: DoorContext, path: string | null, ways: Way[]): boolean {
  if (path && cx.isTooling(path)) return true;
  if (ways.every((w) => w.order === 4)) return true;
  // a helper the app starts by itself, or a script of a container: nobody types it
  return path !== null && ways.every((w) => w.order === 3 || isScriptFile(path)) && (cx.isStartedByCode(path) || (isScriptFile(path) && dirname(path) !== ''));
}

function programName({ line, folder }: Way, path: string | null): string {
  const words = line.split(' ');
  if (/^(npm|node|npx|python)$/.test(words[0])) return words[1] === '-m' ? words[2] : (folder || (path && dirname(path)) || 'top folder');
  return words[0].replace(/^\.\//, '');
}
