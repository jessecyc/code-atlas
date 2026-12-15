/**
 * Pattern-based reading of (redacted) source text. These are heuristics, NOT semantic analysis:
 * every description produced from them is labelled 'inference' by callers. Source is never executed,
 * rewritten or reproduced beyond short identifiers/conditions shown as inline code.
 */

export const TRY_RE = /\btry\s*[{:]|\bcatch\s*[({]|\bexcept\b|\.catch\s*\(|\bfinally\s*[{:]|\brescue\b/;
export const TIMEOUT_RETRY_RE =
  /\btimeout\b|\btimeout_?ms\b|\btimeoutMs\b|\bAbortController\b|\bAbortSignal\b|\bsignal\s*:|\bretr(?:y|ies|ying)\b|\bbackoff\b|\bmax_?retries\b|\bmaxRetries\b|\btenacity\b|\bp-retry\b|\baxios-retry\b|\bcircuit.?breaker\b/i;

const ENV_RES: RegExp[] = [
  /process\.env\.([A-Za-z_][A-Za-z0-9_]*)/g,
  /process\.env\[\s*['"]([^'"]+)['"]\s*\]/g,
  /import\.meta\.env\.([A-Za-z_][A-Za-z0-9_]*)/g,
  /os\.environ\[\s*['"]([^'"]+)['"]\s*\]/g,
  /os\.environ\.get\(\s*['"]([^'"]+)['"]/g,
  /os\.getenv\(\s*['"]([^'"]+)['"]/g,
  /\bgetenv\(\s*['"]([^'"]+)['"]/g,
];

/** Environment variable names read in the given lines (1-based line numbers). */
export function findEnvVars(lines: string[], firstLine = 1): { name: string; line: number }[] {
  const out: { name: string; line: number }[] = [];
  lines.forEach((text, i) => {
    for (const re of ENV_RES) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) {
        if (m[1] && !out.some((o) => o.name === m![1] && o.line === firstLine + i)) out.push({ name: m[1], line: firstLine + i });
      }
    }
  });
  return out;
}

export function hasErrorHandling(lines: string[]): boolean {
  return lines.some((l) => TRY_RE.test(stripLineComment(l)));
}

export function findTimeoutRetry(lines: string[], firstLine = 1): { line: number; keyword: string }[] {
  const out: { line: number; keyword: string }[] = [];
  lines.forEach((text, i) => {
    const m = TIMEOUT_RETRY_RE.exec(text);
    if (m) out.push({ line: firstLine + i, keyword: m[0] });
  });
  return out;
}

function stripLineComment(l: string): string {
  const t = l.trim();
  if (t.startsWith('//') || t.startsWith('#') || t.startsWith('*') || t.startsWith('/*')) return '';
  return l;
}

function indentOf(l: string): number {
  const m = /^[ \t]*/.exec(l);
  return m ? m[0].replace(/\t/g, '    ').length : 0;
}

/**
 * Split [from, to] (1-based, inclusive) into statement groups: blank lines separate groups,
 * `forcedStarts` (e.g. symbol definitions) always start a new group, and long groups split at
 * top-level lines.
 */
export function groupStatements(lines: string[], from: number, to: number, forcedStarts: Set<number>, maxGroup = 12): { start: number; end: number }[] {
  const groups: { start: number; end: number }[] = [];
  let start = -1;
  let base = 0;
  const close = (end: number) => {
    if (start !== -1 && end >= start) groups.push({ start, end });
    start = -1;
  };
  for (let ln = from; ln <= to; ln++) {
    const text = lines[ln - 1] ?? '';
    if (!text.trim()) {
      close(ln - 1);
      continue;
    }
    if (start === -1) {
      start = ln;
      base = indentOf(text);
      continue;
    }
    const size = ln - start;
    if (forcedStarts.has(ln) || (size >= maxGroup && indentOf(text) <= base) || size >= maxGroup * 2) {
      close(ln - 1);
      start = ln;
      base = indentOf(text);
    }
  }
  close(to);
  return groups;
}

function isCommentLine(t: string): boolean {
  return /^(\/\/|\/\*|\*|#(?!!)|"""|'''|<!--)/.test(t) || t === '*/';
}

/**
 * Per-line "is comment/docstring" mask for lines[from..to] (1-based), tracking block comments and
 * Python triple-quoted docstrings that start a line. Index i is line from+i.
 */
export function commentMask(lines: string[], from: number, to: number): boolean[] {
  const out: boolean[] = [];
  let block = false;
  let doc: string | null = null;
  // a block comment or docstring may have started above the range
  for (let ln = Math.max(1, from - 60); ln < from; ln++) ({ block, doc } = step(lines[ln - 1] ?? '', block, doc).state);
  for (let ln = from; ln <= to; ln++) {
    const r = step(lines[ln - 1] ?? '', block, doc);
    out.push(r.comment);
    ({ block, doc } = r.state);
  }
  return out;

  function step(raw: string, inBlock: boolean, inDoc: string | null): { comment: boolean; state: { block: boolean; doc: string | null } } {
    const t = raw.trim();
    if (inDoc) return { comment: true, state: { block: false, doc: t.includes(inDoc) ? null : inDoc } };
    if (inBlock) return { comment: true, state: { block: !t.includes('*/'), doc: null } };
    if (/^[rRbBuU]{0,2}("""|''')/.test(t)) {
      const q = /("""|''')/.exec(t)![1];
      const rest = t.slice(t.indexOf(q) + 3);
      return { comment: true, state: { block: false, doc: rest.includes(q) ? null : q } };
    }
    if (t.startsWith('/*')) return { comment: true, state: { block: !t.slice(2).includes('*/'), doc: null } };
    return { comment: Boolean(t) && isCommentLine(t), state: { block: false, doc: null } };
  }
}

/** Comment text of comment lines with markers stripped (for quoting short doc comments). */
export function commentText(groupLines: string[]): string {
  return groupLines
    .map((l) =>
      l
        .trim()
        .replace(/^(\/\*\*?|\*\/|\*|\/\/+|#+|<!--|-->)\s?/, '')
        .replace(/\*\/$/, '')
        .replace(/^[rRbBuU]{0,2}("""|''')|("""|''')$/g, '')
        .trim(),
    )
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const BLOCK_HEADER_RE =
  /(^|\s)(function\b|class\b|def\b|async\s+def\b|if\b|else\b|elif\b|for\b|while\b|try\b|catch\b|except\b|finally\b|with\b|switch\b|do\b)|=>\s*\{\s*$|^\s*(async\s+)?[\w$]+\s*\([^)]*\)\s*(:\s*[\w<>[\]|, .]+)?\s*\{\s*$/;
const CONTINUES_RE = /^([}\])]|else\b|elif\b|except\b|finally\b|catch\b|\.then\b|\.catch\b|\.finally\b|&&|\|\||\?|:(?!:)|\+|-(?!-))/;

function bracketDelta(t: string): number {
  const s = t.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""').replace(/\/\/.*$|#.*$/, '');
  let d = 0;
  for (const ch of s) {
    if (ch === '(' || ch === '[' || ch === '{') d++;
    else if (ch === ')' || ch === ']' || ch === '}') d--;
  }
  return d;
}

/**
 * Statement-level groups for a line-by-line walkthrough: comment runs are their own groups, each
 * top-level statement (with its continuation lines and nested block) is a group, and a block whose
 * header opens a body (function, if, for, try, arrow callback, `def ...:`) is split into the header
 * plus the body's statements, recursively - so a function is described statement by statement.
 */
export function statementGroups(lines: string[], from: number, to: number, forcedStarts: Set<number>, depth = 0): { start: number; end: number; comment: boolean }[] {
  const mask = commentMask(lines, from, to);
  const isC = (ln: number) => mask[ln - from] ?? false;
  let base = Infinity;
  for (let ln = from; ln <= to; ln++) {
    const t = lines[ln - 1] ?? '';
    if (t.trim() && !isC(ln)) base = Math.min(base, indentOf(t));
  }
  if (base === Infinity) base = 0;
  const groups: { start: number; end: number; comment: boolean }[] = [];
  let cur = null as { start: number; end: number; comment: boolean; open: number } | null;
  const close = () => {
    if (cur) groups.push({ start: cur.start, end: cur.end, comment: cur.comment });
    cur = null;
  };
  for (let ln = from; ln <= to; ln++) {
    const raw = lines[ln - 1] ?? '';
    const t = raw.trim();
    if (!t) {
      if (cur && !cur.comment && cur.open > 0) continue; // blank line inside an open statement
      close();
      continue;
    }
    const comment = isC(ln);
    let startNew: boolean;
    if (!cur || forcedStarts.has(ln)) startNew = true;
    else if (!cur.comment && cur.open > 0) startNew = false; // inside an open statement (comments included)
    else if (comment || cur.comment) startNew = comment !== cur.comment; // comment runs form their own group
    else startNew = !(indentOf(raw) > base || CONTINUES_RE.test(t));
    if (startNew) {
      close();
      cur = { start: ln, end: ln, comment, open: 0 };
    } else cur!.end = ln;
    if (!comment) cur!.open += bracketDelta(t);
  }
  close();
  if (depth >= 4) return groups;
  // split blocks with a body into header + statements of the body
  const out: { start: number; end: number; comment: boolean }[] = [];
  for (const g of groups) {
    const size = g.end - g.start + 1;
    const header = (lines[g.start - 1] ?? '').trim();
    if (g.comment || size < 3 || !BLOCK_HEADER_RE.test(header)) {
      out.push(g);
      continue;
    }
    // header ends at the first line that opens the body ("{" or a trailing ":")
    let headerEnd = g.start;
    for (let ln = g.start; ln <= Math.min(g.end, g.start + 6); ln++) {
      const t = (lines[ln - 1] ?? '').trim();
      if (/[{:]\s*$/.test(t) || /\{\s*(\/\/.*)?$/.test(t)) {
        headerEnd = ln;
        break;
      }
    }
    const last = (lines[g.end - 1] ?? '').trim();
    const closer = /^[}\])][\s;,)}\]]*$/.test(last) ? g.end : null;
    const innerEnd = closer ? g.end - 1 : g.end;
    if (headerEnd >= innerEnd) {
      out.push(g);
      continue;
    }
    out.push({ start: g.start, end: headerEnd, comment: false });
    const inner = statementGroups(lines, headerEnd + 1, innerEnd, forcedStarts, depth + 1);
    if (closer && inner.length) inner[inner.length - 1] = { ...inner[inner.length - 1], end: closer };
    else if (closer) out[out.length - 1] = { ...out[out.length - 1], end: closer };
    out.push(...inner);
  }
  return out;
}

function firstMatch(re: RegExp, text: string): RegExpExecArray | null {
  re.lastIndex = 0;
  return re.exec(text);
}

/**
 * Describe a statement group from recognisable patterns. Returns short clauses (escaped identifiers
 * are wrapped by the caller's formatter) - empty when nothing is recognised.
 */
export function describeGroup(groupLines: string[], fmt: (s: string) => string): string[] {
  const meaningful = groupLines.map((l) => l.trim()).filter(Boolean);
  if (!meaningful.length) return [];
  if (meaningful.every(isCommentLine)) return ['comment or documentation text (not executed)'];
  const code = groupLines.filter((l) => !isCommentLine(l.trim())).join('\n');
  const out: string[] = [];

  const imports: string[] = [];
  const importRe = /from\s+['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s+['"]([^'"]+)['"]|^\s*import\s+([\w.]+)\s*$|^\s*from\s+([\w.]+)\s+import/gm;
  let m: RegExpExecArray | null;
  while ((m = importRe.exec(code))) {
    const spec = m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5];
    if (spec && !imports.includes(spec)) imports.push(spec);
  }
  if (imports.length) out.push(`imports ${imports.slice(0, 4).map(fmt).join(', ')}${imports.length > 4 ? ` and ${imports.length - 4} more` : ''}`);

  const deco = firstMatch(/^\s*@([\w.]+)/m, code);
  if (deco) out.push(`applies the decorator ${fmt(`@${deco[1]}`)} to the definition that follows (often framework registration)`);

  const route = firstMatch(/\b(app|router|server|fastify|api|bp|blueprint|r)\.(get|post|put|patch|delete|all|use|route|register)\s*\(\s*(['"`][^'"`]*['"`])?/i, code);
  if (route) out.push(`registers ${route[2].toLowerCase() === 'use' || route[2].toLowerCase() === 'register' ? 'middleware/plugins' : 'a route'} with ${fmt(`${route[1]}.${route[2]}`)}${route[3] ? ` for ${fmt(route[3])}` : ''}`);

  if (/\bclass\s+[A-Za-z_]/.test(code)) out.push('defines a class');
  else if (/\bfunction\b|\bdef\s+\w+|=>\s*[{(]?|\basync\s+\w+\s*\(/.test(code) && !route) out.push('defines a function or callback');

  const ifc = firstMatch(/\b(?:if|elif|while)\s*\((.{1,100}?)\)\s*[{:]?|\b(?:if|elif)\s+(.{1,100}?):\s*$/m, code);
  if (ifc) out.push(`branches on the condition ${fmt((ifc[1] ?? ifc[2] ?? '').trim())}`);
  else if (/\belse\b|\bswitch\s*\(|\bcase\s+.+:|\bmatch\s+\w+:/.test(code)) out.push('takes an alternative branch');
  if (/\?\s*[^:?]+\s*:/.test(code) && !ifc && /[=(]\s*[\w.]+\s*\?/.test(code)) out.push('chooses a value with a conditional expression');

  if (/\bfor\s*\(|\bfor\s+\w+(?:\s*,\s*\w+)*\s+in\b|\bfor\s+(?:const|let|var)\b|\bwhile\b|\.forEach\(|\.map\(|\.filter\(|\.reduce\(/.test(code)) out.push('iterates over a collection');

  if (TRY_RE.test(code)) out.push('handles errors (try/catch/except)');
  if (/\bthrow\b|\braise\b/.test(code)) out.push('raises an error to its caller');

  const sql = firstMatch(/\b(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM|CREATE\s+TABLE|CREATE\s+INDEX|ALTER\s+TABLE)\b/, code);
  if (sql) out.push(`runs a SQL ${fmt(sql[1].replace(/\s+/g, ' '))} statement`);
  else {
    const dbc = firstMatch(/\b(db|conn|connection|cursor|session|pool|client|knex|prisma|repo|repository|store|cache|redis)\.(\w+)\s*\(/, code);
    if (dbc) out.push(`calls the data-access object ${fmt(`${dbc[1]}.${dbc[2]}`)}`);
  }

  if (/\bfetch\s*\(|\baxios\b|\brequests\.(get|post|put|delete|patch)\b|\bhttpx\.|\burllib\.|\baiohttp\./.test(code)) {
    const url = firstMatch(/\bfetch\s*\(\s*(['"`])([^'"`]{1,80})\1/, code);
    const method = firstMatch(/\bmethod\s*:\s*['"](\w+)['"]/, code) ?? firstMatch(/\b(?:axios|requests|httpx)\.(get|post|put|delete|patch)\b/i, code);
    out.push(`makes an HTTP ${method ? `${method[1].toUpperCase()} ` : ''}request${url ? ` to ${fmt(url[2])}` : ''}`);
    if (/\bbody\s*:\s*JSON\.stringify\(|\bjson\s*=/.test(code)) out.push('sends a JSON request body');
  }
  if (/\b(anthropic|openai)\b|\bmessages\.create\b|\bchat\.completions\b/i.test(code)) out.push('calls an AI model API');

  const resp = firstMatch(/\b(res\.(?:status|json|send|end|redirect|sendStatus)|reply\.(?:code|send|status)|jsonify|HTTPException|Response)\s*\(\s*(\d{3})?/, code);
  if (resp) out.push(`sends an HTTP response via ${fmt(resp[1])}${resp[2] ? ` with status ${resp[2]}` : ''}`);

  if (/\bawait\b/.test(code)) out.push('waits for an asynchronous operation (await)');
  if (/\bconsole\.(log|error|warn|info|debug)\b|\blogger\.\w+\(|\blogging\.\w+\(|\bprint\(/.test(code)) out.push('writes log output');

  const envs = findEnvVars(groupLines).map((e) => e.name);
  if (envs.length) out.push(`reads environment variable${envs.length > 1 ? 's' : ''} ${[...new Set(envs)].slice(0, 3).map(fmt).join(', ')}`);

  if (/<[A-Z][\w.]*[\s/>]|<(div|span|form|button|ul|li|input|section|main|header)\b/.test(code)) out.push('renders UI markup (JSX/HTML)');

  if (/\breturn\b/.test(code) && !resp) out.push('returns a result');

  // a plain function call that no pattern above described
  if (/\.transaction\s*\(|\$transaction\s*\(|\bBEGIN(\s+TRANSACTION)?\b|\bwith\s+[\w.]*(conn|connection|session)[\w.]*\s*:|\btransaction\.atomic\b/.test(code)) {
    out.push('opens a database transaction scope (the statements it wraps are committed or rolled back together)');
  }
  const described = out.some((o) => /request|SQL|data-access|AI model|response|log output|imports|route|middleware|transaction/.test(o));
  if (!described) {
    // definitions are not calls: drop function headers and parameter lists before looking for a call
    const body = code
      .replace(/(?:async\s+)?function\s*\*?\s*[\w$]*\s*\([^)]*\)/g, ' ')
      .replace(/\b(?:async\s+)?def\s+\w+\s*\([^)]*\)[^:\n]*:/g, ' ')
      .replace(/\([^()]*\)\s*=>/g, ' ')
      .replace(/^\s*(?:async\s+)?[\w$]+\s*\([^)]*\)\s*\{\s*$/gm, ' ')
      .replace(/^\s*(?:if|elif|while|for|switch|catch|return|except|with|class)\b/gm, ' ');
    const call = firstMatch(/(?:^|[=\s(,!])(?:await\s+|new\s+)?([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\(/m, body);
    const raising = out.includes('raises an error to its caller');
    if (call && !/^(if|for|while|switch|catch|function|return|typeof|super|print|console\.\w+)$/.test(call[1]) && !(raising && /(Error|Exception)$/.test(call[1]))) out.push(`calls ${fmt(call[1])}`);
  }
  const aug = firstMatch(/^\s*([A-Za-z_$][\w$.]*(?:\[[^\]]{1,40}\])?)\s*(\+|-|\*|\/|\/\/|%)=(?!=)/m, code) ?? firstMatch(/^\s*([A-Za-z_$][\w$.]*\[[^\]]{1,40}\])\s*=(?!=)/m, code);
  if (aug) out.push(`updates ${fmt(aug[1])}${aug[2] ? ` (\`${aug[2]}=\` accumulates into it)` : ''}`);
  else if (out.length && out.length < 5) {
    const decl = firstMatch(/^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*|\{[^}]{1,60}\})\s*=(?!=)|^\s*([A-Za-z_][\w]*)\s*(?::[^=]+)?=(?!=)/m, code);
    const name = decl?.[1] ?? decl?.[2];
    if (name && !/^(if|for|while)$/.test(name)) out.push(`stores the result in ${fmt(name)}`);
  }

  if (!out.length) {
    const assigned: string[] = [];
    const asg = /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)|^\s*(?:self\.)?([A-Za-z_][\w]*)\s*(?::[^=]+)?=(?!=)/gm;
    while ((m = asg.exec(code))) {
      const name = m[1] ?? m[2];
      if (name && !assigned.includes(name)) assigned.push(name);
    }
    if (assigned.length) out.push(`assigns ${assigned.slice(0, 4).map(fmt).join(', ')}`);
  }
  if (/^\s*export\s+/m.test(code) && !out.some((o) => o.startsWith('imports'))) out.push('exports it for use by other modules');
  return out.slice(0, 5);
}
