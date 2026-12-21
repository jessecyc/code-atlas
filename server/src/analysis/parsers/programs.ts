/** Other programs the project starts: their name when it is written in the code, and the project file they run. */
import type { ParsedProcessStart } from '@codeatlas/shared';
import { basename, collapse, dirname, joinPath } from './common.js';
import { followToCallers, type Project, type ProjectFile, type Reading } from './callers.js';
import type { StartSite } from './linkTypes.js';
import { resolvePythonModule } from './resolve.js';
import { openPlace, type Place, type Val, type ValueReader } from './values.js';

interface Start extends Reading {
  program: string | null;
  command: string | null;
  script: string | null;
}

const GAP = '…';
const SCRIPT = /\.(py|pyw|[cm]?[jt]s|sh|ps1|bat|cmd|rb)$/i;
const MAX_COMMAND = 200;

export function settleStarts(project: Project): void {
  const sites = project.files.flatMap((file) =>
    file.link.starts.map((origin) => ({ file, scope: origin.scope, origin, read: (at: Place) => readStart(project, origin, at) })),
  );
  const passedOn = new Set<string>();
  const add = (file: ProjectFile, fact: ParsedProcessStart): void => void (file.pf.processStarts ??= []).push(fact);
  followToCallers(project, sites, (call, site, value) => {
    if (value.open || !value.program) return;
    if (site.scope) passedOn.add(site.scope.id);
    const { line, fromSymbolId } = call.meta.call;
    add(call.file, { program: value.program, command: value.command, script: value.script, line, via: site.origin.via, fromSymbolId });
  });
  for (const site of sites) {
    const value = site.read(openPlace(site.file.link, site.scope));
    if (value.open && site.scope && passedOn.has(site.scope.id)) continue;
    const { line, via } = site.origin;
    add(site.file, { program: value.program, command: value.command, script: value.script, line, via, fromSymbolId: site.scope?.id ?? null });
  }
  for (const { pf } of project.files) pf.processStarts?.sort((a, b) => a.line - b.line);
}

function readStart(project: Project, s: StartSite, at: Place): Start {
  const words = commandWords(project.quotes, s, at);
  const first = words[0] ?? GAP;
  const program = first.includes(GAP) ? null : programName(first);
  const command = words.some((w) => w.replaceAll(GAP, '').trim()) ? collapse(words.join(' '), MAX_COMMAND) : null;
  return { open: project.quotes.resolve(s.program, at).val.k === 'param', program, command, script: scriptOf(project, at.file.path, words) };
}

/** The command and its arguments as separate words; a word that is filled in while running is "…". */
function commandWords(values: ValueReader, s: StartSite, at: Place): string[] {
  const word = (val: Val, place: Place): string => values.text(val, place) ?? values.render(val, place)?.text ?? GAP;
  const program = values.resolve(s.program, at);
  const args = values.resolve(s.args, at);
  const rest = args.val.k === 'list' ? args.val.items.map((i) => word(i, args.at)) : args.val.k === 'none' ? [] : [GAP];
  if (program.val.k === 'list') return [...program.val.items.map((i) => word(i, program.at)), ...rest];
  const text = word(program.val, program.at);
  return s.shell ? [...splitCommand(text), ...rest] : [text, ...rest];
}

function splitCommand(text: string): string[] {
  return (text.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((w) => w.replace(/^(["'])(.*)\1$/, '$2'));
}

function programName(word: string): string | null {
  const name = basename(word.replace(/\\/g, '/')).replace(/\.(exe|cmd|bat)$/i, '');
  return /^[\w.+-]+$/.test(name) ? name : null;
}

/** The project file among the arguments: a path, or the module after `python -m`. */
function scriptOf(project: Project, from: string, words: string[]): string | null {
  const m = words.indexOf('-m');
  if (m > 0 && words[m + 1] && /^[\w.]+$/.test(words[m + 1])) {
    const module = words[m + 1];
    const { context } = project;
    return resolvePythonModule(context, from, `${module}.__main__`, 0).resolvedPath ?? resolvePythonModule(context, from, module, 0).resolvedPath ?? scriptPath(project, from, words.slice(m + 2));
  }
  return scriptPath(project, from, words);
}

function scriptPath(project: Project, from: string, words: string[]): string | null {
  const { paths } = project.context;
  for (const w of words) {
    if (!SCRIPT.test(w)) continue;
    const known = w.slice(w.lastIndexOf(GAP) + 1).replace(/\\/g, '/');
    const exact = [joinPath(known), joinPath(dirname(from), known)].find((p) => p && paths.has(p));
    if (exact) return exact;
    const end = joinPath(known);
    const same = end && w.includes(GAP) ? [...paths].filter((p) => p.endsWith(`/${end}`)) : [];
    if (same.length === 1) return same[0];
  }
  return null;
}
