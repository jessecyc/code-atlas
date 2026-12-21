/**
 * Facts that stand in the text of a file and in no list of the parsers: pages a script sends the browser to, names
 * that come from a file loaded with a computed `import(...)`, functions that are only stored or returned where they
 * are written, and names that are local variables.
 */
import type { ParsedFile } from '@codeatlas/shared';
import type { OpenEvent } from './types.js';

const ADDRESS = /^\s*(["'`])((?:[#/?.]|https?:\/\/)[^"'`]*)\1/;
/** `location.hash = "#/settings"`, `window.location = url` (not a comparison, not a comment) */
const ASSIGNED = /(?<![\w$.])(?:window\.|document\.)?location(?:\.(?:href|hash))?\s*=(?![=>])\s*(.*)$/;
/** calls that open a page, whatever the file imports */
const OPENERS = /^(?:(?:window|document)\.)?(?:location\.(?:assign|replace)|open)$|^window\.open$|^history\.(?:pushState|replaceState)$/;
const ROUTER_HOOKS: [RegExp, string][] = [
  [/^navigate$/, 'useNavigate'],
  [/^router\.(push|replace)$/, 'useRouter'],
];

const literalAddress = (text: string): string | null => {
  const m = ADDRESS.exec(text);
  return m ? m[2].replace(/\$\{[^}]*\}/g, '…') : null;
};

/** Pages the code of a browser script opens by setting the address of the window. */
export function assignedPages(file: ParsedFile, text: string): OpenEvent[] {
  if (!/\.([mc]?[jt]sx?|vue|svelte|html?)$/i.test(file.path) || !text.includes('location')) return [];
  return text.split('\n').flatMap((line, i): OpenEvent[] => {
    const m = /^\s*(\/\/|\*)/.test(line) ? null : ASSIGNED.exec(line);
    // `const location = useLocation()` declares a variable
    return m && !/\b(const|let|var)\s+$/.test(line.slice(0, m.index)) ? [{ type: 'open', line: i + 1, target: literalAddress(m[1]) }] : [];
  });
}

/** The page a call opens: undefined when the call opens none, target null when the address is put together while running. */
export function openedPage(file: ParsedFile, callee: string, args: string | undefined): { target: string | null } | undefined {
  const plain = callee.replace(/\?\./g, '.');
  const hook = ROUTER_HOOKS.find(([re]) => re.test(plain))?.[1];
  const opens = OPENERS.test(plain) || (hook !== undefined && file.imports.some((i) => i.names.includes(hook)));
  if (!opens) return undefined;
  // `navigate({ search })` stays on the page
  if (/^\s*\{(?![^}]*\bpathname\b)/.test(args ?? '')) return undefined;
  const where = /^history\./.test(plain) ? (args ?? '').split(',').slice(2).join(',') : (args ?? '');
  return { target: literalAddress(where) };
}

/**
 * `const { applyUpdate } = await import(pathToFileURL(path.join(ROOT, "scripts", "updater.mjs")).href)`: the parts of
 * the path are written down, and exactly one file of the project ends with them.
 */
export function namesFromComputedImports(text: string, paths: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of text.matchAll(/\b(?:const|let|var)\s*\{([^}]*)\}\s*=\s*await\s+import\(([^\n]*)/g)) {
    const parts = [...m[2].matchAll(/["'`]([\w@./-]+)["'`]/g)].map((p) => p[1].replace(/^\.?\//, ''));
    const end = parts.join('/');
    const hits = /\.[mc]?[jt]s$/.test(end) ? paths.filter((p) => p === end || p.endsWith(`/${end}`)) : [];
    if (hits.length !== 1) continue;
    for (const name of m[1].split(',')) {
      const [, exported, local] = /^\s*([\w$]+)\s*(?::\s*([\w$]+))?/.exec(name) ?? [];
      if (exported) out.set(local ?? exported, `${hits[0]}#${exported}`);
    }
  }
  return out;
}

/**
 * A function that is written here but does not run here: a property or method of an object, a function handed back to
 * the caller, or an argument of a call (which runs it only when the called function does).
 */
export interface StoredFunction {
  /** name of the property or method; '' for a function that is returned or handed over */
  name: string;
  startLine: number;
  endLine: number;
  /** the function body as written */
  text: string;
  /** the call it is an argument of */
  argument?: { call: string; index: number; line: number };
}

/** options of a call that are run by it: `mutate(x, { onSuccess: () => ... })`, `fetchQuery({ queryFn: () => ... })` */
const RUN_BY_THE_CALL = /^(on(Success|Settled|Error|Done|Complete|Completed|Finish|Finished|Result|Progress|Data|Message|Text|Event|Chunk|Ready|Fail|Failure)|queryFn|mutationFn|fn|run|task|callback|cb|execute)$/;
/** `create(params) {` and `async create(params): Promise<X> {` inside an object or class */
const METHOD = /(?:^|[{,;}]|\n)\s*(?:async\s+)?\*?\s*([A-Za-z_$][\w$]*)\s*(?:<[\w$, ]+>\s*)?\((?:[^()]|\([^()]*\))*\)(?:\s*:\s*[\w$.<>[\]|&, ]+)?\s*\{/g;
const NOT_A_METHOD = /^(if|for|while|switch|catch|function|return|with|do|else|constructor|await|new|typeof)$/;

/** Functions of a script that only run when somebody calls them, in the order they are written. */
export function storedFunctions(file: ParsedFile, text: string): StoredFunction[] {
  if (!/\.([mc]?[jt]sx?|vue|svelte)$/i.test(file.path)) return [];
  const lineAt = lineCounter(text);
  const out: StoredFunction[] = [];
  const add = (from: number, body: number, what: Pick<StoredFunction, 'name' | 'argument'>) => {
    const part = text.slice(body, expressionEnd(text, body));
    out.push({ ...what, startLine: lineAt(from), endLine: lineAt(body + part.length), text: part });
  };
  for (const m of text.matchAll(/=>/g)) {
    const head = headOf(text, m.index);
    if (head === null) continue;
    const before = text.slice(Math.max(0, head - 80), head).replace(/(^|[^\w$])async\s*$/, '$1').trimEnd();
    const body = m.index + 2 + (/^\s*/.exec(text.slice(m.index + 2, m.index + 200))?.[0].length ?? 0);
    const key = /(?:^|[{,]\s*|\n\s*)(?:([A-Za-z_$][\w$]*)|["']([\w$-]+)["'])\s*:$/.exec(before);
    const name = key?.[1] ?? key?.[2];
    if (/(^|[^\w$.])return$|=>$/.test(before)) add(head, body, { name: '' });
    else if (name && !RUN_BY_THE_CALL.test(name)) add(head, body, { name });
    else if (!name && /[(,]$/.test(before)) {
      const call = callAround(text, head);
      if (call) add(head, body, { name: '', argument: { call: call.name, index: call.index, line: lineAt(call.at) } });
    }
  }
  for (const m of text.matchAll(METHOD)) {
    const body = m.index + m[0].length - 1;
    if (!NOT_A_METHOD.test(m[1])) add(m.index + m[0].indexOf(m[1]), body, { name: m[1] });
  }
  return out;
}

/** A function written inside an expression: `(x) => { ... }`, `function () { ... }`. */
export interface InnerFunction {
  startLine: number;
  endLine: number;
  /** the event it waits for: `server.on("close", () => ...)`; "error" for `.catch(() => ...)` too; null when it runs with the rest */
  event: string | null;
  text: string;
}

const WAITS = /\.(?:on|once|addListener|addEventListener)\(\s*(["'`])([\w:.-]+)\1\s*,\s*(?:async\s+)?(?:\([^()]*\)\s*)?$/;
const AFTER_FAILURE = /\.catch\(\s*(?:async\s+)?(?:\([^()]*\)\s*|[\w$]+\s*)?$/;

/** Functions with a body in braces that are written inside an expression, and all of those that wait for an event. */
export function innerFunctions(path: string, text: string): InnerFunction[] {
  if (!/\.([mc]?[jt]sx?|vue|svelte)$/i.test(path)) return [];
  const lineAt = lineCounter(text);
  return [...text.matchAll(/=>\s*|(?<=[(,=:]\s*)(?:async\s+)?function\b[^{]*(?=\{)/g)].flatMap((m): InnerFunction[] => {
    const body = m.index + m[0].length;
    const before = text.slice(Math.max(0, m.index - 200), m.index);
    const event = WAITS.exec(before)?.[2] ?? (AFTER_FAILURE.test(before) ? 'error' : null);
    const end = expressionEnd(text, body);
    return text[body] === '{' || event ? [{ startLine: lineAt(m.index), endLine: lineAt(Math.max(body, end - 1)), event, text: text.slice(body, end) }] : [];
  });
}

/** 1-based line of an offset */
function lineCounter(text: string): (offset: number) => number {
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  return (offset) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

/** the call whose arguments contain an offset, and which argument it is */
function callAround(text: string, offset: number): { name: string; index: number; at: number } | null {
  let depth = 0;
  let index = 0;
  for (let i = offset - 1; i >= Math.max(0, offset - MAX_PART); i--) {
    const ch = text[i];
    if (')]}'.includes(ch)) depth++;
    else if ('[{'.includes(ch)) {
      if (depth-- === 0) return null;
    } else if (ch === '(') {
      if (depth-- > 0) continue;
      const name = /([A-Za-z_$][\w$]*)\s*(?:<[^()]*>)?\s*(?:\?\.)?$/.exec(text.slice(Math.max(0, i - 120), i));
      return name ? { name: name[1], index, at: i } : null;
    } else if (ch === ',' && depth === 0) index++;
  }
  return null;
}

/** where the parameters of an arrow function start, or null when this is not one */
function headOf(text: string, arrow: number): number | null {
  let i = arrow - 1;
  while (i >= 0 && /\s/.test(text[i])) i--;
  const name = /[A-Za-z_$][\w$]*$/.exec(text.slice(Math.max(0, i - 60), i + 1));
  // `(x): Promise<Note> =>`: step over a written return type
  const typed = /\)\s*:\s*[\w$.<>[\]|&,\s"']+$/.exec(text.slice(Math.max(0, i - 200), i + 1));
  if (text[i] !== ')' && typed) i -= typed[0].length - 1;
  else if (text[i] !== ')') return name ? i + 1 - name[0].length : null;
  for (let depth = 0; i >= 0; i--) {
    if (text[i] === ')') depth++;
    else if (text[i] === '(' && --depth === 0) return i;
  }
  return null;
}

const MAX_PART = 20_000;

/** end of the expression that starts here: the bracket, comma or semicolon that closes it */
function expressionEnd(text: string, from: number): number {
  let depth = 0;
  let quote: string | null = null;
  const end = Math.min(text.length, from + MAX_PART);
  for (let i = from; i < end; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if (ch === '/' && text[i + 1] === '/') i = Math.max(i, text.indexOf('\n', i) - 1);
    else if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) {
      if (--depth < 0) return i;
      if (depth === 0 && ch === '}' && text[from] === '{') return i + 1;
    } else if (depth === 0 && (ch === ',' || ch === ';')) return i;
  }
  return end;
}

/** The name is declared somewhere in the file: a variable, a parameter or a loop name, not a function nobody defines. */
export function isDeclaredIn(text: string, name: string): boolean {
  if (!/^[A-Za-z_$][\w$]*$/.test(name)) return false;
  const n = name.replace(/\$/g, '\\$');
  return new RegExp(
    [
      `\\b(?:const|let|var|function|class|def|for|as)\\s+(?:\\[[^\\]=]*|\\{[^}=]*)?\\b${n}(?![\\w$])`, // const x, const [a, x], for x in, as x
      `(?:^|[(,{\\s*])${n}\\s*(?::[^,=()]+)?\\s*=(?!=)`, // x = ..., (x = default)
      `[(,{\\[]\\s*${n}\\s*(?:[?:][^,)]*)?[,)}\\]]`, // (a, x), { x }, [a, x]
      `(?:^|[^\\w$.])${n}\\s*=>`, // x => ...
      `\\bfor\\s[^=:\\n]*\\b${n}\\b[^=:\\n]*\\bin\\b`, // for a, x in ...
    ].join('|'),
    'm',
  ).test(text);
}
