/** The programs the project starts on the computer: from its code, and from the files people start it with. */
import type { BeforeRunFacts, FactGap, FactRef, StartFact, StartFacts } from '@codeatlas/shared';
import { knownProgram, placesOpenText } from '@codeatlas/shared';
import { folderOf, groupBy, nameOf, uniqueRefs, type FactsContext } from './context.js';

/** one start of another program; no words when the program is chosen while running */
export interface Started {
  words: string[] | null;
  ref: FactRef;
}

/** Every program the app's code starts, and every program its start files start, as they are written. */
export function programStarts(ctx: FactsContext, startFiles: string[]): Started[] {
  return [...codeStarts(ctx), ...inNotebooks(ctx), ...startFiles.flatMap((path) => scriptStarts(ctx, path))];
}

/** the programs that code starts: the code of the app, or the files that `where` picks */
export function codeStarts(ctx: FactsContext, where?: (path: string) => boolean): Started[] {
  return ctx.found('programs', where).flatMap((p): Started[] => {
    const ref = ctx.ref(p.path, p.line);
    const args = p.args ? (ctx.commandWords(p.args, p).values[0] ?? []) : [];
    const { values, open } = ctx.commandWords(p.program, p);
    const known = values.filter((words) => programName(words) !== null);
    // the same line can start a known program or one that is only decided while running: both are said
    const others: Started[] = open || known.length < values.length || !known.length ? [{ words: null, ref }] : [];
    return [...known.map((words) => ({ words: [...words, ...args], ref })), ...others];
  });
}

export function programsStarted(ctx: FactsContext, starts: Started[]): StartFacts['programsStarted'] {
  const named = starts.flatMap((s) => (s.words ? [{ name: programName(s.words)!, ref: s.ref }] : []));
  const items = [...groupBy(named, (x) => x.name)].map(([name, uses]) => ({ name, refs: uniqueRefs(uses.map((u) => u.ref)) }));
  const open = uniqueRefs(starts.filter((s) => !s.words).map((s) => s.ref));
  const gap: FactGap[] = open.length
    ? [{ kind: 'decided-while-running', text: placesOpenText(open.length, items.length > 0), refs: open, count: open.length }]
    : [];
  return { items: items.sort((a, b) => a.name.localeCompare(b.name)), gaps: [...gap, ...ctx.readingGaps()] };
}

/** ["python", "-m", "streamlit"] -> "streamlit", ["C:/x/git.exe", "pull"] -> "git"; null when its name is not known */
export function programName(words: string[]): string | null {
  const [first = '', second, third] = words;
  if (/^python/.test(first) && second === '-m' && third && !third.includes('*')) return third;
  if (!first || /[*<]/.test(first)) return null;
  const name = first.split(/[\\/]/).at(-1)!.replace(/\.(exe|cmd|bat)$/i, '');
  return /^[\w.+-]+$/.test(name) ? name : null;
}

// ---------------------------------------------------------------------------------------------------------------
// files with commands for the computer, read as text and never run
// ---------------------------------------------------------------------------------------------------------------

const words = (text: string): Set<string> => new Set(text.split(' '));
/** words of the shell itself, and the small helpers of every Mac and Linux computer */
const SHELL_OWN = words(
  'cd for do done if then fi else elif while until case esac in echo printf read exit export set unset local return shift test true false trap wait pushd popd source . : [ [[ { } function command type hash which alias eval ulimit umask getopts let declare typeset readonly shopt break continue ' +
    'dirname basename cat grep sed awk ls rm cp mv mkdir rmdir touch chmod chown sleep sort uniq head tail tr cut wc xargs tee date uname id whoami env printenv readlink realpath find ps kill clear tput seq stat ln du df mktemp',
);
/** words of the Windows command window, and the helpers that come with it */
const WINDOWS_OWN = words(
  'cd chdir echo echo. if else for goto exit set setx setlocal endlocal title pause cls color rem call start popd pushd type where shift del erase copy move xcopy robocopy md mkdir rd rmdir ren rename timeout ver vol verify break choice more find findstr path prompt attrib chcp mode',
);
/** a word that stands before the program in the same command */
const BEFORE_PROGRAM = /^(?:@|\(|!\s|if\s+(?:not\s+)?(?:errorlevel\s+\d+|exist\s+(?:"[^"]*"|\S+)|defined\s+\w+)\s+|(?:if|elif|while|until|then|else|do|exec|sudo|time|nohup|call)\s+|\w+=(?:"[^"]*"|'[^']*'|\S*)\s+)/i;

/** `!pip install x` and `%pip install x` in a notebook, and cells that begin with `%%bash`: commands for the computer */
function inNotebooks(ctx: FactsContext): Started[] {
  return ctx.notebookCells().flatMap(({ path, line, code }) => {
    const lines = code.split('\n');
    const isShell = /^# *%%(bash|sh|cmd|powershell|script|!)/.test(lines[0] ?? '');
    return lines.flatMap((text, i): Started[] => {
      const command = isShell ? (i ? text.replace(/^# ?/, '') : '') : (/^\s*pass\s+# (?:\w+\s*=\s*)?(?:!+|%(?=pip|conda|sx))\s*(\S.*)$/.exec(text)?.[1] ?? '');
      return shellCommands(command.replace(/^\{sys\.executable\}/, 'python'), SHELL_OWN).map((words) => ({ words, ref: ctx.ref(path, line + i) }));
    });
  });
}

/** the programs one line of a shell starts, each with its words; nothing for the words of the shell itself */
function shellCommands(text: string, shellOwn: ReadonlySet<string>): string[][] {
  return commandsOf(text).flatMap((command) => {
    const parts = command.match(/"[^"]*"|'[^']*'|\S+/g)?.map((w) => w.replace(/^["']|["']$/g, '')) ?? [];
    const name = programName(parts);
    return !name || /[$%]/.test(parts[0]) || shellOwn.has(name.toLowerCase()) ? [] : [parts];
  });
}

export const SCRIPT_FILE = /\.(bat|cmd|command|ps1|sh)$/i;

const endingOf = (path: string): string => path.slice(path.lastIndexOf('.') + 1).toLowerCase();
const isWindowsFile = (path: string): boolean => /^(bat|cmd)$/.test(endingOf(path));

/** the lines the computer runs: no comments, and no text that is only handed to another program */
function commandLines(ctx: FactsContext, path: string): { text: string; line: number }[] {
  const windows = isWindowsFile(path);
  const powershell = endingOf(path) === 'ps1';
  let until: string | null = null;
  return ctx.lines(path).flatMap((text, i) => {
    if (until !== null) {
      if (text.trim() === until) until = null;
      return [];
    }
    until = windows ? null : powershell ? (/^\s*<#(?!.*#>)/.test(text) ? '#>' : null) : (/<<-?\s*["']?(\w+)["']?/.exec(text)?.[1] ?? null);
    const isComment = windows ? /^\s*(@?rem\b|::|:\w)/i.test(text) : /^\s*(#|<#)/.test(text);
    return isComment ? [] : [{ text, line: i + 1 }];
  });
}

/** what a start file or another file with commands starts */
export function scriptStarts(ctx: FactsContext, path: string): Started[] {
  const own = new Set([...(ctx.contents.get(path) ?? '').matchAll(/^\s*(?:function\s+)?([\w-]+)\s*\(\)\s*\{?/gm)].map((m) => m[1]));
  return commandLines(ctx, path).flatMap(({ text, line }) =>
    shellCommands(text, isWindowsFile(path) ? WINDOWS_OWN : SHELL_OWN).flatMap((words): Started[] => {
      const name = programName(words)!;
      // PowerShell's own commands look like programs; only names that everybody knows are taken from there
      return own.has(name) || (endingOf(path) === 'ps1' && !knownProgram(name)) ? [] : [{ words, ref: { path, line } }];
    }),
  );
}

/** the words of the shells for saving and deleting; `> file` saves too, but not `> /dev/null`, `>nul` and `2>&1` */
const SAVES_FILES = /(?:^|[\s;&|(])(?:Set-Content|Add-Content|Out-File|Copy-Item|Move-Item|New-Item|tee|cp|mv|touch|xcopy|robocopy|copy|move)\s|>{1,2}\s*(?!&|\/dev\/|nul\b|\$null|\s)/i;
const DELETES_FILES = /(?:^|[\s;&|(@])(?:Remove-Item|rm|rmdir|del|erase|rd)\s/i;

/** the lines with which a start file or another file with commands saves or deletes files by itself */
export function scriptChanges(ctx: FactsContext, path: string): { saves: FactRef[]; deletes: FactRef[] } {
  // what stands in quotes can be a sentence for the reader: echo "1) copy the file > done"
  const lines = commandLines(ctx, path).filter(({ text }) => !/^\s*(@?echo|printf|say|Write-Host)\b[^>]*$/i.test(text)).map(({ text, line }) => ({ text: text.replace(/"[^"]*"|'[^']*'/g, '""'), ref: { path, line } }));
  return { saves: lines.filter((l) => SAVES_FILES.test(l.text)).map((l) => l.ref), deletes: lines.filter((l) => DELETES_FILES.test(l.text)).map((l) => l.ref) };
}

/** the commands of one line, without what stands before the program */
function commandsOf(text: string): string[] {
  const out: string[] = [];
  let from = 0;
  let quote = '';
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? '\n';
    if (quote && c !== '\n') {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    // "2>&1" is no end of a command
    else if (/[&|;\n]/.test(c) && text[i - 1] !== '>') {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  return out.map((c) => {
    let command = c.trim();
    for (let next = ''; next !== command; ) {
      next = command;
      command = command.replace(BEFORE_PROGRAM, '').trim();
    }
    return command;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// what the start itself can install
// ---------------------------------------------------------------------------------------------------------------

const PACKAGE_TOOLS = /^(winget|choco|scoop|brew|apt|apt-get|dnf|yum|pacman|apk|volta|fnm|nvm|pyenv)$/;
const LIBRARY_TOOLS = /^(npm|pnpm|yarn|bun|pip3?)$/;
const INSTALL_WORD = /^(install|i|ci|add|-S\w*)$/;
const PACKAGES: [RegExp, string][] = [
  [/^(OpenJS\.NodeJS\b.*|nodejs(-lts)?|node(@[\d.]+)?)$/i, 'Node.js'],
  [/^(Python\.Python\b.*|python\d?(@?[\d.]+)?)$/i, 'Python'],
  [/^(Docker\.DockerDesktop|docker(-desktop|\.io)?)$/i, 'Docker'],
  [/^(astral-sh\.uv|uv)$/i, 'uv'],
];
/** the name of something to install as a command writes it, not an option or a value filled in while running */
const PACKAGE_NAME = /^@?[A-Za-z][\w.@/+-]*$/;

type Installed = Pick<BeforeRunFacts['installs'][number], 'what' | 'name'>;
const program = (name: string): Installed => ({ what: 'program', name: PACKAGES.find(([asked]) => asked.test(name))?.[1] ?? name });

/** What a command puts on the computer: `brew install node`, `npm install`; uv brings Python along when it is missing. */
function installedBy(words: string[]): Installed[] {
  const name = programName(words) ?? '';
  const from = words.findIndex((w, i) => i > 0 && INSTALL_WORD.test(w));
  const rest = words.slice(1);
  if (name === 'uv' && !/^(pip|tool)$/.test(rest[0] ?? '')) {
    if (rest[0] === 'sync') return [program('Python'), { what: 'libraries', name: 'uv.lock' }];
    return /^(run|venv)$/.test(rest[0] ?? '') || (rest[0] === 'python' && rest[1] === 'install') ? [program('Python')] : [];
  }
  if (from < 0 || !(PACKAGE_TOOLS.test(name) || LIBRARY_TOOLS.test(name) || name === 'uv')) return [];
  if (name === 'nvm' || name === 'fnm') return [program('Node.js')];
  if (name === 'pyenv') return [program('Python')];
  const after = words.slice(from + 1);
  const list = after[after.findIndex((w) => w === '-r' || w === '--requirement') + 1];
  if (list && after.some((w) => w === '-r' || w === '--requirement')) return PACKAGE_NAME.test(list) ? [{ what: 'libraries', name: list }] : [];
  const id = after[after.indexOf('--id') + 1];
  if (after.includes('--id')) return id && PACKAGE_NAME.test(id) ? [program(id)] : [];
  const named = after.filter((w) => PACKAGE_NAME.test(w));
  if (named.length) return named.map(program);
  const byList = /^(npm|pnpm|yarn|bun)$/.test(name) ? 'package.json' : /^pip3?$|^uv$/.test(name) && after.some((w) => /^\.($|\[)/.test(w)) ? 'pyproject.toml' : null;
  return byList ? [{ what: 'libraries', name: byList }] : [];
}

/** `["winget", ["install", "--id", "astral-sh.uv"]]`: a command kept as a pair, which another line then starts */
const COMMAND_PAIR = /\[\s*(["'])([\w-]+)\1\s*,\s*\[([^\]\n]*)\]/g;

/** Everything the start files and the code can put on the computer. */
export function installsIn(ctx: FactsContext, starts: Started[]): BeforeRunFacts['installs'] {
  const pairs = [...new Set(ctx.found('programs').map((p) => p.path))].flatMap((path) =>
    ctx.lines(path).flatMap((text, i): Started[] => [...text.matchAll(COMMAND_PAIR)].map((m) => ({ words: [m[2], ...[...m[3].matchAll(/(["'])([^"']*)\1/g)].map((w) => w[2])], ref: ctx.ref(path, i + 1) }))),
  );
  const found = [...starts, ...pairs].flatMap(({ words, ref }) => (words ? installedBy(words).map((x) => ({ ...x, with: programName(words)!, ref })) : []));
  return [...new Map(found.map((x) => [`${x.ref.path}|${x.with}|${x.name}`, x])).values()];
}

export type Install = NonNullable<StartFacts['needs'][number]['canInstall']>[number];

/** Programs that the usual way to start can install, when it is started from a file: by that file or the program it runs. */
export function installsOfStart(ctx: FactsContext, main: StartFact | null, startFiles: StartFact[], starts: Started[]): Map<string, Install[]> {
  const out = new Map<string, Install[]>();
  if (!main) return out;
  const files = new Set([...startFiles.map((s) => s.ref.path), ...programFiles(ctx, main.runs)]);
  for (const s of starts) {
    for (const { what, name } of s.words && files.has(s.ref.path) ? installedBy(s.words) : []) {
      const known = out.get(name) ?? [];
      if (what === 'program' && !known.some((k) => k.ref.path === s.ref.path)) out.set(name, [...known, { file: s.ref.path, with: programName(s.words!)!, ref: s.ref }]);
    }
  }
  return out;
}

/** The file a start command runs, what it imports, and the program files it names in its text (`import(join("scripts", "x.mjs"))`). */
export function programFiles(ctx: FactsContext, runs: string | null): Set<string> {
  const found = new Set((runs ?? '').split(' ').filter((w) => ctx.contents.has(w)));
  for (const path of found) {
    for (const i of ctx.input.ctx.parsedByPath.get(path)?.imports ?? []) if (i.resolvedPath) found.add(i.resolvedPath);
    for (const [, name] of (ctx.contents.get(path) ?? '').matchAll(/["'`]([\w./-]+\.(?:[cm]?[jt]s|py))["'`]/g)) {
      const beside = [name, `${folderOf(path)}/${nameOf(name)}`].find((p) => ctx.contents.has(p) && ctx.isRunnable(p));
      if (beside) found.add(beside);
    }
  }
  return found;
}
