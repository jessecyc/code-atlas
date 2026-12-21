/**
 * Start files (.bat, .cmd, .command, .sh, .ps1): the author's first comment, the project files they run and the
 * programs they look for. Read as text with a few exact patterns; nothing is executed or guessed. A path counts
 * only when that file is in the project.
 */
import { dirname, extname, joinPath } from '../parsers/common.js';
import { sentences } from './author-text.js';

export interface StarterFacts {
  /** the author's first sentence in the file */
  note: { text: string; line: number } | null;
  /** project files it runs */
  starts: string[];
  /** commands of the project it runs: "npm start", "docker compose up" */
  runs: string[];
  /** programs it looks for before it starts, in words ("Node.js") */
  checksFor: string[];
}

const BATCH_EXT = new Set(['.bat', '.cmd']);
const WINDOWS_EXT = new Set([...BATCH_EXT, '.ps1']);

const PROGRAM_NAME: Record<string, string> = {
  node: 'Node.js', npm: 'npm', python: 'Python', python3: 'Python', py: 'Python', uv: 'uv', docker: 'Docker', git: 'Git', brew: 'Homebrew',
  winget: 'winget', java: 'Java', go: 'Go', cargo: 'Rust', deno: 'Deno', bun: 'Bun', conda: 'Conda', ffmpeg: 'FFmpeg', pnpm: 'pnpm', yarn: 'Yarn',
  make: 'make', curl: 'curl', psql: 'PostgreSQL', redis: 'Redis',
};
const INTERPRETER = /^(?:node|nodemon|tsx|ts-node|deno|bun|python[\d.]*|py|bash|sh|zsh|pwsh|powershell|ruby|php|java|rscript|streamlit|uvicorn|gunicorn|hypercorn|source|\.)$/i;
/** words that may stand in front of the command that is really run */
const PREFIX = /^(?:exec|call|start|""|sudo|nohup|then|do|else|if|env|&|\(|\{|@|[A-Z_]+=\S*)$/i;
const PROJECT_COMMAND = /^(?:(?:npm|pnpm|yarn|bun) (?:run [\w:.-]+|start|dev|serve|preview|test)|docker[ -]compose(?: -f \S+)? up|make [\w-]+)/;
const CHECKS = /\b(?:command -v|which|type -P|hash)\s+["']?([\w.-]+)/gi;
const WINDOWS_CHECKS = /\b(?:where(?:\.exe)?|Get-Command)\s+["']?([\w.-]+)/gi;

export function readStarter(path: string, text: string, projectPaths: ReadonlySet<string>): StarterFacts {
  const lines = text.split(/\r?\n/);
  const comment = commentPattern(path);
  const onWindows = WINDOWS_EXT.has(extname(path));
  const starts = new Set<string>();
  const runs = new Set<string>();
  const checks = new Set<string>();
  let folder = dirname(path);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || comment.test(line) || /^@?(?:echo|printf|write-host|title|read)\b/i.test(line)) continue;
    for (const m of line.matchAll(onWindows ? WINDOWS_CHECKS : CHECKS)) checks.add(PROGRAM_NAME[m[1].toLowerCase().replace(/\.exe$/, '')] ?? m[1]);
    for (const words of commands(line)) {
      folder = folderAfter(words, path, folder);
      const target = startedFile(words, path, folder, projectPaths);
      if (target && target !== path) starts.add(target);
      const command = PROJECT_COMMAND.exec(words.join(' '))?.[0];
      if (command) runs.add(command);
    }
  }
  return { note: firstNote(lines, path), starts: [...starts], runs: [...runs], checksFor: [...checks] };
}

function commentPattern(path: string): RegExp {
  return BATCH_EXT.has(extname(path)) ? /^@?(?:rem\b|::)/i : /^#/;
}

/** the commands of one line, as words without quotes */
function commands(line: string): string[][] {
  return line
    .split(/&&|\|\||;|\||\s&\s/)
    .map((part) => (part.match(/"[^"]*"|'[^']*'|[^\s"']+(?:"[^"]*"[^\s"']*)*/g) ?? []).map((w) => w.replace(/["']/g, '')))
    .map((words) => words.slice(Math.max(0, words.findIndex((w) => !PREFIX.test(w)))))
    .filter((words) => words.length > 0);
}

/** "%~dp0x", "$PSScriptRoot\x", "$(dirname $0)/x" all mean "beside this file" */
const OWN_FOLDER = /^(?:%~dp0|\$PSScriptRoot|\$\{?(?:DIR|SCRIPT_DIR|HERE|ROOT|BASEDIR)\}?|\$\(dirname\s+\$0\)|\$\{0%\/\*\})[\\/]?/i;

function inProject(word: string, path: string, folder: string): string | null {
  const own = OWN_FOLDER.test(word);
  const rel = word.replace(OWN_FOLDER, '').replace(/\\/g, '/');
  if (/[$%*]/.test(rel) || /^(?:\/|~|[A-Za-z]:)/.test(rel)) return null;
  return joinPath(own ? dirname(path) : folder, rel);
}

/** `cd` to a folder of the project changes where the next commands look */
function folderAfter(words: string[], path: string, folder: string): string {
  if (!/^(?:cd|pushd|set-location)$/i.test(words[0])) return folder;
  const to = words.slice(1).filter((w) => !/^\/d$/i.test(w)).join(' ');
  return to ? (inProject(to, path, folder) ?? folder) : folder;
}

/** The project file a command runs: "node x.mjs", "./x.sh", "python -m package". */
function startedFile(words: string[], path: string, folder: string, files: ReadonlySet<string>): string | null {
  const command = words[0].replace(/\\/g, '/').split('/').pop()?.replace(/\.exe$/i, '') ?? '';
  if (!INTERPRETER.test(command)) {
    const direct = inProject(words[0], path, folder);
    return direct !== null && files.has(direct) ? direct : null;
  }
  for (let i = 1; i < words.length; i++) {
    if (words[i] === '-m' && words[i + 1]) return pythonModule(words[i + 1], folder, files);
    if (words[i].startsWith('-') || words[i] === 'run') continue;
    if (/^[\w.]+:\w+$/.test(words[i])) return pythonModule(words[i].split(':')[0], folder, files); // uvicorn package.app:app
    const target = inProject(words[i], path, folder);
    return target !== null && files.has(target) ? target : null;
  }
  return null;
}

function pythonModule(name: string, folder: string, files: ReadonlySet<string>): string | null {
  const rel = name.replace(/\./g, '/');
  const bases = [folder, '', 'src'].flatMap((f) => joinPath(f, rel) ?? []);
  return bases.flatMap((b) => [`${b}/__main__.py`, `${b}.py`]).find((p) => files.has(p)) ?? null;
}

/** The first sentence of the first comment; for PowerShell its .SYNOPSIS. */
function firstNote(lines: string[], path: string): StarterFacts['note'] {
  const synopsis = lines.findIndex((l) => /^\s*\.SYNOPSIS\s*$/i.test(l));
  const isComment = commentPattern(path);
  const from = synopsis >= 0 ? synopsis + 1 : lines.findIndex((l) => isComment.test(l.trim()) && !/^#!/.test(l) && commentText(l).length > 3);
  if (from < 0 || !lines[from]) return null;
  const words: string[] = [];
  for (let i = from; i < lines.length; i++) {
    const own = synopsis >= 0 ? lines[i].trim() : isComment.test(lines[i].trim()) ? commentText(lines[i]) : '';
    if (!own || own.startsWith('#>') || (synopsis >= 0 && /^\.\w+$/.test(own))) break;
    words.push(own);
  }
  const text = sentences(words.join(' '))[0];
  return text ? { text, line: from + 1 } : null;
}

function commentText(line: string): string {
  return line.trim().replace(/^@?(?:rem\b|::|#+)\s*/i, '').replace(/^[-=*#\s]+|[-=*#]+$/g, '').trim();
}
