/**
 * Commands that start the program, read from the places people and servers start it from: npm scripts, make
 * targets, container commands, a Procfile, and script files in the top folder that are meant to be double-clicked.
 * They decide which parts belong to the running app (units.ts) and what the person on the map starts (startmap.ts).
 */
import type { BuildContext, StartCommand, UnitInfo } from './context.js';
import { basename, dirname, extname, isUnder, relativeTo, stem } from './util.js';

const NPM_START = /^(start|serve|dev|prod|production)(:|$)/;
const MAKE_START = /^(run|start|serve|up|dev)$/;
const SCRIPT_FILE = /\.(bat|cmd|command|sh|ps1)$/i;
const SCRIPT_COMMENT = /^\s*(#|::|rem\b)/i;
/** a program file directly in the top folder, as opposed to settings of a tool */
const PROGRAM_EXT = new Set(['.js', '.mjs', '.cjs', '.ts', '.mts', '.tsx', '.jsx', '.py', '.rb', '.php', '.go']);

export function startCommands(ctx: BuildContext): StartCommand[] {
  return [...manifestCommands(ctx), ...scriptFileCommands(ctx), ...procfileCommands(ctx)];
}

function manifestCommands(ctx: BuildContext): StartCommand[] {
  const out: StartCommand[] = [];
  for (const m of ctx.src.manifests) {
    const make = /makefile$/i.test(basename(m.path));
    for (const s of m.scripts) {
      let label: string | null = null;
      if (m.ecosystem === 'npm' && NPM_START.test(s.name)) label = s.name === 'start' ? 'npm start' : `npm run ${s.name}`;
      else if (make && MAKE_START.test(s.name)) label = `make ${s.name}`;
      else if (m.ecosystem === 'docker' || m.ecosystem === 'compose') label = basename(m.path);
      if (label) out.push({ label, text: s.command, path: m.path, line: s.line ?? 1 });
    }
  }
  return out;
}

/** every command line of a script in the top folder, so that the proof is the line itself */
function scriptFileCommands(ctx: BuildContext): StartCommand[] {
  return ctx.eligibleFiles()
    .filter((f) => dirname(f.inv.path) === '' && SCRIPT_FILE.test(f.inv.path) && f.content !== null)
    .flatMap((f) => commandLines(f.inv.path, f.content!));
}

function procfileCommands(ctx: BuildContext): StartCommand[] {
  return ctx.eligibleFiles()
    .filter((f) => basename(f.inv.path) === 'Procfile' && f.content !== null)
    .flatMap((f) => commandLines(f.inv.path, f.content!));
}

function commandLines(path: string, content: string): StartCommand[] {
  return content.split(/\r?\n/).flatMap((text, i) => (text.trim() && !SCRIPT_COMMENT.test(text) ? [{ label: basename(path), text, path, line: i + 1 }] : []));
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const BEFORE = String.raw`(^|[\s"'=([,]|\./)`;

/** Does the command name this part: a path in it, one of its modules, its workspace, or is it the part's own package file? */
export function commandNames(ctx: BuildContext, cmd: StartCommand, unit: Pick<UnitInfo, 'root' | 'folders' | 'manifest'>): boolean {
  if (unit.root && isUnder(cmd.path, unit.root)) return true;
  const text = cmd.text.replace(/\\/g, '/').replace(/%~dp0|\$PSScriptRoot\/?|\$\(dirname "?\$0"?\)\/?/gi, './');
  const workspace = /(?:-w|--workspace|--prefix|--cwd|--filter)[\s=]+["']?([@\w./-]+)/g;
  for (const m of text.matchAll(workspace)) if (m[1] === unit.manifest?.name || unit.folders.some((f) => f && (m[1] === f || m[1] === basename(f)))) return true;
  if (installedCommands(ctx, text).some((path) => unit.folders.some((f) => (f ? isUnder(path, f) : !path.includes('/'))))) return true;
  return unit.folders.some((folder) => (folder ? namesFolder(text, dirname(cmd.path), folder) : namesLooseFile(ctx, text)));
}

/** `CMD ["myapp", "serve"]`: files behind commands the project itself installs (pyproject scripts) */
function installedCommands(ctx: BuildContext, text: string): string[] {
  const words = new Set(text.split(/[\s"'[\],]+/));
  return ctx.src.manifests.flatMap((m) => (m.ecosystem === 'pypi' ? m.scripts.flatMap((s) => (s.targetPath && words.has(s.name) ? [s.targetPath] : [])) : []));
}

function namesFolder(text: string, from: string, folder: string): boolean {
  const written = [folder, ...(from && isUnder(folder, from) ? [relativeTo(folder, from)] : [])].filter(Boolean);
  return written.some((p) => {
    const path = new RegExp(`${BEFORE}${escapeRe(p)}/`);
    const module = new RegExp(`${BEFORE}${escapeRe(p.replace(/\//g, '.'))}[.:]\\w`);
    return path.test(text) || module.test(text);
  });
}

function namesLooseFile(ctx: BuildContext, text: string): boolean {
  return [...ctx.files.keys()]
    .filter((p) => !p.includes('/') && PROGRAM_EXT.has(extname(p)))
    .some((p) => new RegExp(`${BEFORE}${escapeRe(p)}($|[\\s"';&|),\\]])`).test(text) || new RegExp(`(uvicorn|gunicorn|hypercorn|flask|-m)\\s.*\\b${escapeRe(stem(p))}(:|\\s|$)`).test(text));
}
