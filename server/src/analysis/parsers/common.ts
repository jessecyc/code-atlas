/**
 * Small helpers shared by every parser in this directory: ParsedFile
 * construction, id conventions, text trimming, POSIX path utilities and
 * issue creation. Nothing here touches analyzed code beyond reading text.
 */
import type { AnalysisIssue, ParsedFile, SymbolInfo } from '@codeatlas/shared';

/** Parser identifiers reported in ParsedFile.parser and ParseOutput.parsers. */
export const PARSER = {
  ts: 'typescript-compiler-api',
  python: 'python-ast',
  pythonHeuristic: 'python-heuristic',
  notebook: 'ipynb+python-ast',
  notebookHeuristic: 'ipynb+python-heuristic',
  sql: 'sql-ddl',
  manifest: 'manifest',
  dockerfile: 'dockerfile',
  compose: 'compose-yaml',
  ci: 'github-actions-yaml',
  heuristic: 'heuristic',
  html: 'html-script+typescript-compiler-api',
} as const;

export function emptyParsed(path: string, language: string, parser: string): ParsedFile {
  return {
    path,
    language,
    parser,
    parseError: null,
    imports: [],
    exports: [],
    symbols: [],
    calls: [],
    routes: [],
    httpCalls: [],
    dataAccess: [],
    uiHandlers: [],
    cliCommands: [],
    jobs: [],
    messaging: [],
    aiCalls: [],
    envVars: [],
    branches: [],
    errorHandling: [],
    dynamic: [],
    moduleDoc: null,
    isMainModule: false,
  };
}

/** Symbol id convention: sym:<path>#<qualifiedName> */
export function symId(path: string, qualifiedName: string): string {
  return `sym:${path}#${qualifiedName}`;
}

/** File node id convention (used as symbolId for module-level branches / error handling). */
export function fileId(path: string): string {
  return `file:${path}`;
}

export function newSymbol(
  path: string,
  name: string,
  qualifiedName: string,
  kind: SymbolInfo['kind'],
  startLine: number,
  endLine: number,
  exported: boolean,
): SymbolInfo {
  return {
    id: symId(path, qualifiedName),
    name,
    qualifiedName,
    kind,
    path,
    startLine,
    endLine: Math.max(endLine, startLine),
    exported,
    calls: [],
    unresolvedCalls: [],
  };
}

/** Collapse whitespace and truncate (with an ellipsis) to at most `max` characters. */
export function collapse(text: string, max = 120): string {
  const s = text.replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, Math.max(1, max - 1))}…` : s;
}

/** First paragraph of a doc comment / docstring, whitespace-collapsed, max 400 chars. */
export function firstParagraph(doc: string | null | undefined): string | null {
  if (!doc) return null;
  const paras = doc
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (!paras.length) return null;
  return collapse(paras[0], 400) || null;
}

export function isStatusCode(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 100 && n <= 599;
}

/** HTML / SVG element names (DOM intrinsic elements), for telling DOM controls from framework components. */
export const HTML_TAGS = new Set([
  'a', 'abbr', 'address', 'area', 'article', 'aside', 'audio', 'b', 'bdi', 'bdo', 'blockquote', 'body', 'br', 'button', 'canvas', 'caption',
  'cite', 'code', 'col', 'colgroup', 'data', 'datalist', 'dd', 'del', 'details', 'dfn', 'dialog', 'div', 'dl', 'dt', 'em', 'embed', 'fieldset',
  'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'html', 'i', 'iframe', 'img', 'input',
  'ins', 'kbd', 'label', 'legend', 'li', 'main', 'map', 'mark', 'menu', 'meter', 'nav', 'noscript', 'object', 'ol', 'optgroup', 'option',
  'output', 'p', 'picture', 'pre', 'progress', 'q', 's', 'samp', 'search', 'section', 'select', 'slot', 'small', 'source', 'span', 'strong',
  'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'template', 'textarea', 'tfoot', 'th', 'thead', 'time', 'tr', 'track', 'u', 'ul', 'var',
  'video', 'wbr', 'svg', 'g', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse', 'text', 'tspan', 'use', 'image',
]);

// ---------------------------------------------------------------------------
// POSIX path helpers (snapshot paths are always POSIX, relative, no leading ./)
// ---------------------------------------------------------------------------

export function dirname(p: string): string {
  const i = p.lastIndexOf('/');
  return i < 0 ? '' : p.slice(0, i);
}

export function basename(p: string): string {
  const i = p.lastIndexOf('/');
  return i < 0 ? p : p.slice(i + 1);
}

export function extname(p: string): string {
  const b = basename(p);
  const i = b.lastIndexOf('.');
  return i <= 0 ? '' : b.slice(i).toLowerCase();
}

/** Join and normalize POSIX segments; returns null when the path escapes the root. */
export function joinPath(...parts: string[]): string | null {
  const out: string[] = [];
  for (const part of parts) {
    if (!part) continue;
    for (const seg of part.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') {
        if (!out.length) return null;
        out.pop();
      } else out.push(seg);
    }
  }
  return out.join('/');
}

/** Ancestor directories of a file path, nearest first, excluding the root ''. */
export function ancestorDirs(path: string): string[] {
  const res: string[] = [];
  let d = dirname(path);
  while (d) {
    res.push(d);
    d = dirname(d);
  }
  return res;
}

/** Join route path segments: ('/api/tasks', '/') -> '/api/tasks'; ('/api', ':id') -> '/api/:id'. */
export function joinRoutePath(...parts: string[]): string {
  const segs: string[] = [];
  for (const p of parts) {
    if (!p) continue;
    const t = p.replace(/^\/+|\/+$/g, '');
    if (t) segs.push(t);
  }
  const last = parts.filter(Boolean).pop() ?? '';
  // keep a meaningful trailing slash (Django/Flask style "tasks/") only for the final segment
  const trailing = segs.length > 0 && /\/$/.test(last) && last !== '/' && !/^\/+$/.test(last);
  return `/${segs.join('/')}${trailing ? '/' : ''}`;
}

// ---------------------------------------------------------------------------
// Issues
// ---------------------------------------------------------------------------

export function makeIssue(
  code: string,
  message: string,
  opts: { severity?: AnalysisIssue['severity']; path?: string; recovery?: string } = {},
): AnalysisIssue {
  return {
    id: `parse:${code}:${opts.path ?? 'project'}`,
    severity: opts.severity ?? 'warning',
    stage: 'mapping',
    code,
    message,
    ...(opts.recovery ? { recovery: opts.recovery } : {}),
    ...(opts.path ? { path: opts.path } : {}),
  };
}

/** Line number (1-based) of a character offset in text. */
export function lineAt(text: string, offset: number): number {
  let line = 1;
  const end = Math.min(offset, text.length);
  for (let i = 0; i < end; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

/** Precomputed line-start index for fast offset -> line lookups. */
export class LineIndex {
  private starts: number[] = [0];
  constructor(text: string) {
    for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) this.starts.push(i + 1);
  }
  line(offset: number): number {
    let lo = 0;
    let hi = this.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  }
  get lineCount(): number {
    return this.starts.length;
  }
}

/** Returns `base` or `base (line N)` / `base (line N #k)` so qualified names stay unique per file. */
export function uniqueQName(taken: Set<string> | Map<string, unknown>, base: string, line: number): string {
  if (!taken.has(base)) return base;
  const withLine = `${base} (line ${line})`;
  if (!taken.has(withLine)) return withLine;
  let k = 2;
  while (taken.has(`${withLine} #${k}`)) k++;
  return `${withLine} #${k}`;
}

/** Dedupe-push helper for string arrays. */
export function pushUnique(arr: string[], value: string, cap = Infinity): void {
  if (arr.length >= cap) return;
  if (!arr.includes(value)) arr.push(value);
}

/** Return type from a recorded signature: `(...) -> "X"`, `-> Optional[X]`, `(...): Promise<X>`. */
export function returnTypeOf(sig: string): string | null {
  const py = /->\s*(?:Optional\[)?['"]?([A-Za-z_][\w.]*)['"]?\]?\s*$/.exec(sig);
  if (py) return py[1];
  const tsm = /\)\s*:\s*(?:Promise<)?([A-Za-z_$][\w$.]*)>?\s*$/.exec(sig);
  return tsm ? tsm[1] : null;
}
