/** Commands as people write them: in documents, start files and scripts. Read as text, never run. */
import { depthOf, nameOf, type FactsContext } from './context.js';

/** a command a document tells the reader to type */
export interface DocumentedCommand {
  command: string;
  path: string;
  line: number;
  /** the line the code block starts at; null for a command inside a sentence */
  block: number | null;
  /** what the author writes behind the command: `npm start  # opens the page` */
  note: string | null;
}

const FIRST_DOCUMENTS = /^(readme|install|installation|getting[-_ ]?started|quick[-_ ]?start|usage|user[-_ ]?guide|setup)\b[^/]*\.(md|mdx|rst|txt)$/i;

/** Documents that tell people how to start, the README first. */
export function startDocuments(ctx: FactsContext): string[] {
  const rank = (p: string) => (/^readme/i.test(nameOf(p)) ? 0 : 1) + depthOf(p) * 2;
  return ctx.paths.filter((p) => FIRST_DOCUMENTS.test(nameOf(p)) && depthOf(p) <= 2 && ctx.contents.has(p)).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** Every line of a code block and every inline code piece, in reading order; most callers look for known commands in it. */
export function documentedCommands(ctx: FactsContext, path: string): DocumentedCommand[] {
  const out: DocumentedCommand[] = [];
  let fence: number | null = null;
  let indented: number | null = null;
  ctx.lines(path).forEach((text, i) => {
    if (/^\s*(```|~~~)/.test(text)) {
      fence = fence === null ? i + 1 : null;
      return;
    }
    indented = /^( {4}|\t)\S/.test(text) ? (indented ?? i + 1) : null;
    const block = fence ?? indented;
    const written = block !== null ? [text] : [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
    for (const w of written) {
      const note = block === null ? null : (/\s#\s+(\S.*?)\s*$/.exec(w)?.[1] ?? null);
      splitCommands(w).forEach((command, n, all) => out.push({ command, path, line: i + 1, block, note: n === all.length - 1 ? note : null }));
    }
  });
  return out;
}

/** "$ cd app && npm start   # opens the app" -> ["cd app", "npm start"] */
export function splitCommands(line: string): string[] {
  return line
    .replace(/^\s*(?:[$>%]|PS [^>]*>)\s+/, '')
    .replace(/\s+#\s.*$/, '')
    .split(/\s*(?:&&|;|\|\|)\s*/)
    .map((c) => c.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/** One spelling for commands that do the same: `npm run start` is `npm start`, `python3 x.py` is `python x.py`. */
export function sameSpelling(command: string): string {
  return command
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^sudo /, '')
    .replace(/^(python3(\.\d+)?|py -3|py) /, 'python ')
    .replace(/^docker-compose /, 'docker compose ')
    .replace(/^npm run (start|test)\b/, 'npm $1')
    .replace(/^(npm|pnpm|yarn|bun)( run)? (start|test)\b/, 'npm $3')
    .replace(/^(pnpm|yarn|bun)( run)? (?!install|add|dlx|create)/, 'npm run ')
    .replace(/^python \.\//, 'python ')
    .replace(/^node \.\//, 'node ');
}

export const startsWithCommand = (written: string, command: string): boolean => written === command || written.startsWith(`${command} `);

/**
 * What a start file runs: the last line that starts a program together with a file of this project, or one of its
 * own commands (`npm start`). Null when no line does.
 */
export function startedByFile(ctx: FactsContext, path: string): string | null {
  const found = ctx.lines(path).flatMap((raw) => {
    const line = raw.trim();
    if (/^(#|::|rem\b|echo\b|@?echo\b)/i.test(line)) return [];
    return line
      .split(/\s*(?:&&|\|\||;|&)\s*/)
      .map((part) => cleanCommand(part))
      .filter((c) => startsProject(ctx, c));
  });
  return found.at(-1) ?? null;
}

function cleanCommand(part: string): string {
  return part
    .replace(/^@?(call|exec|start(?:\s+"[^"]*")?(?:\s+\/\w+)*)\s+/i, '')
    .replace(/%~dp0\\?/gi, '')
    .replace(/"\$(@|\*)"|\$(@|\*)|%\*/g, '')
    .replace(/["']/g, '')
    .replace(/\\/g, '/')
    .replace(/(^|\s)\.\//g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function startsProject(ctx: FactsContext, command: string): boolean {
  const [program, ...rest] = command.split(' ');
  if (!/^(node|npm|npx|pnpm|yarn|bun|deno|python3?|py|pythonw|uv|poetry|streamlit|uvicorn|gunicorn|flask|docker|docker-compose|java|dotnet|go|cargo|php|ruby|electron)(\.exe|\.cmd)?$/i.test(program)) return false;
  if (/^(npm|pnpm|yarn|bun)$/.test(program)) return /^(run|start|dev|serve)\b/.test(rest[0] ?? '');
  if (/^docker(-compose)?$/.test(program)) return rest.includes('up') || rest[0] === 'run';
  return rest.some((r) => ctx.files.has(r) || ctx.files.has(`${r.replace(/\./g, '/')}.py`) || ctx.files.has(`${r.replace(/\./g, '/')}/__main__.py`));
}
