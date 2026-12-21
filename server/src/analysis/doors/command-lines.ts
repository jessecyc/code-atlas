/**
 * What a person types to run a command of the project: `ledger ingest`, `python -m notes_evals run`,
 * `node scripts/validate.mjs`. Built from the names the project installs, its package files and its folders.
 */
import type { ParsedCliCommand, ParsedFile } from '@codeatlas/shared';
import type { BuildContext } from '../build/context.js';
import { basename, dirname, stem } from '../build/util.js';

/** commands whose name is the file itself, not a word the author chose */
const NAMED_BY_FILE = new Set(['__main__', 'process.argv', 'bin', 'sys.argv']);

/** One way into a program file, with the position of its fact. */
export interface FileCommand {
  fact: ParsedCliCommand;
  index: number;
  /** what is typed */
  line: string;
}

/** The commands of a file as they are typed. Two facts about the same program (argparse and `__main__`) are one. */
export function commandsOf(ctx: BuildContext, p: ParsedFile): FileCommand[] {
  const program = programLine(ctx, p);
  const groups = new Set(p.cliCommands.map((c) => c.parent).filter(Boolean));
  const found = new Map<string, FileCommand>();
  p.cliCommands.forEach((fact, index) => {
    const isProgram = !fact.parent && (NAMED_BY_FILE.has(fact.framework) || fact.framework === 'argparse' || fact.name === '__main__');
    // `notes_evals` without a command only prints its help; a program that lists its commands is not one more command
    if (isProgram && (groups.size > 0 || p.cliCommands.some((c) => !NAMED_BY_FILE.has(c.framework) && c.framework !== 'argparse'))) return;
    const line = isProgram ? program : [program ?? fact.parent, ...(program ? subgroups(p, fact) : []), fact.name].filter(Boolean).join(' ');
    if (!line) return;
    const known = found.get(line);
    const better = !known || (!known.fact.help && Boolean(fact.help)) || (!known.fact.handlerSymbolId && Boolean(fact.handlerSymbolId));
    if (better) found.set(line, { fact, index, line });
  });
  return [...found.values()];
}

/** groups between the program and a command: `tool db init` */
function subgroups(p: ParsedFile, fact: ParsedCliCommand): string[] {
  const out: string[] = [];
  for (let parent = p.cliCommands.find((c) => c.name === fact.parent); parent?.parent && !out.includes(parent.name); parent = p.cliCommands.find((c) => c.name === parent!.parent)) out.unshift(parent.name);
  return out;
}

/** How the program in this file is started, or null when nothing in the project starts it. */
export function programLine(ctx: BuildContext, p: ParsedFile): string | null {
  const installed = ctx.src.manifests.flatMap((m) => m.scripts).find((s) => s.targetPath === p.path);
  if (installed) return installed.name;
  // a file that reads the words behind its own name is started as a program
  const isProgram = p.isMainModule || p.cliCommands.some((c) => NAMED_BY_FILE.has(c.framework));
  if (!p.path.endsWith('.py')) return isProgram ? programFile(p.path) : null;
  const folder = dirname(p.path);
  const main = folder ? `${folder}/__main__.py` : '__main__.py';
  const asPackage = basename(p.path) === '__main__.py' || ctx.parsedByPath.get(main)?.imports.some((i) => i.resolvedPath === p.path);
  if (asPackage && folder) return `python -m ${moduleName(ctx, folder)}`;
  if (!isProgram) return null;
  // a file inside a package that imports its neighbours can only be started as part of the package
  const needsPackage = ctx.files.has(`${folder}/__init__.py`) && p.imports.some((i) => i.specifier.startsWith('.'));
  return needsPackage ? `python -m ${moduleName(ctx, `${folder}/${stem(p.path)}`)}` : `python ${quoted(p.path)}`;
}

/** what is typed to start one program file of the project */
export function programFile(path: string): string {
  if (/\.[mc]?tsx?$/.test(path)) return `npx tsx ${quoted(path)}`;
  if (/\.[mc]?jsx?$/.test(path)) return `node ${quoted(path)}`;
  if (path.endsWith('.py')) return `python ${quoted(path)}`;
  return /\.(sh|bash|command)$/.test(path) ? `./${path}` : path;
}

/** src/ledger/cli -> ledger.cli: the part of the path that lies inside packages */
function moduleName(ctx: BuildContext, path: string): string {
  const parts = path.split('/');
  let from = parts.length - 1;
  while (from > 0 && ctx.files.has(`${parts.slice(0, from).join('/')}/__init__.py`)) from--;
  return parts.slice(from).join('.');
}

const quoted = (path: string): string => (/\s/.test(path) ? `"${path}"` : path);
