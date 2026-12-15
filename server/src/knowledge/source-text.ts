/**
 * Source-text views used by heuristic concept detection.
 *
 * Every view keeps the original line structure (same number of lines, text
 * never moved), so evidence line numbers stay exact:
 *  - raw:   the file as stored (redacted), overly long lines blanked
 *  - code:  comments / docstrings blanked, string contents kept
 *  - short: additionally regex literals and prose-like string contents blanked
 *  - bare:  additionally every string content blanked except module specifiers
 *
 * The scanners are deliberately approximate (no full tokenizer): they exist so
 * that "// TODO: add retries", keyword tables and documentation embedded in code
 * are not mistaken for implementations.
 */
import type { LangFamily } from './detect-rules.js';

/** Lines longer than this are treated as minified/generated and ignored. */
export const MAX_LINE_LENGTH = 1000;

// ---------------------------------------------------------------------------
// Comment masking (so "// TODO: add retries" does not claim retries exist)
// ---------------------------------------------------------------------------

/** Index of an unquoted comment marker in a line, or -1 (approximate quote tracking). */
function unquotedIndexOf(line: string, marker: string, from = 0): number {
  let quote: string | null = null;
  for (let i = from; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (line.startsWith(marker, i)) {
      // "http://" is not a comment
      if (marker === '//' && i > 0 && line[i - 1] === ':') continue;
      return i;
    }
  }
  return -1;
}

function maskCStyle(lines: string[], lineMarker: string): string[] {
  let inBlock = false;
  return lines.map((raw) => {
    let out = '';
    let i = 0;
    while (i < raw.length) {
      if (inBlock) {
        const end = raw.indexOf('*/', i);
        if (end < 0) return out;
        inBlock = false;
        i = end + 2;
        continue;
      }
      const block = unquotedIndexOf(raw, '/*', i);
      const lineC = unquotedIndexOf(raw, lineMarker, i);
      if (lineC >= 0 && (block < 0 || lineC < block)) return out + raw.slice(i, lineC);
      if (block >= 0) {
        out += raw.slice(i, block);
        inBlock = true;
        i = block + 2;
        continue;
      }
      return out + raw.slice(i);
    }
    return out;
  });
}

function maskPython(lines: string[]): string[] {
  let mode: 'code' | 'doc' | 'str' = 'code';
  let delim = '"""';
  return lines.map((raw) => {
    if (mode !== 'code') {
      const end = raw.indexOf(delim);
      const wasDoc = mode === 'doc';
      if (end >= 0) mode = 'code';
      return wasDoc ? '' : raw;
    }
    const trimmed = raw.trimStart();
    const tq = /^[rRuUbBfF]{0,2}("""|''')/.exec(trimmed);
    if (tq) {
      // standalone string / docstring: blank it
      const d = tq[1];
      const rest = trimmed.slice(tq[0].length);
      if (!rest.includes(d)) {
        mode = 'doc';
        delim = d;
      }
      return '';
    }
    const tripleAt = raw.search(/"""|'''/);
    if (tripleAt >= 0) {
      const d = raw.slice(tripleAt, tripleAt + 3);
      const rest = raw.slice(tripleAt + 3);
      if (!rest.includes(d)) {
        mode = 'str';
        delim = d;
      }
      return raw;
    }
    const hash = unquotedIndexOf(raw, '#');
    return hash >= 0 ? raw.slice(0, hash) : raw;
  });
}

function maskNotebook(lines: string[]): string[] {
  // Notebook JSON: code cell source lines look like `    "    # comment\n",`
  return lines.map((raw) => {
    const m = /^\s*"(\s*)(.*)$/.exec(raw);
    if (m && m[2].startsWith('#')) return '';
    return raw;
  });
}

// ---------------------------------------------------------------------------
// Literal masking (so keyword lists, regexes and prose inside strings do not count)
// ---------------------------------------------------------------------------

/** Short identifier-like literals ("express", "./db.js", "node:fs", "tool_result") */
const SHORT_LITERAL_RE = /^[\w@.:/$#+-]{0,60}$/;
/** text immediately before a module-specifier string literal */
const IMPORT_CONTEXT_RE = /(\brequire\s*\(\s*|\bimport\s*\(\s*|\bfrom\s+|^\s*import\s+|\bimport_module\s*\(\s*)$/;

function blank(s: string): string {
  return s.replace(/[^\n]/g, ' ');
}

const REGEX_PREFIX = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^']);

/**
 * Produce two literal-masked views of comment-masked JS/TS or Python code:
 *  - short: prose-like string contents and regex literals blanked;
 *  - bare:  every string content blanked except import/require specifiers.
 * Works on the whole file so multi-line template literals and triple-quoted
 * strings are handled. Approximate by design, but it never moves text, so
 * line numbers stay valid (falls back to the input if line counts differ).
 */
function maskLiterals(code: string[], family: LangFamily): { short: string[]; bare: string[] } {
  if (family !== 'js' && family !== 'py') return { short: code, bare: code };
  const text = code.join('\n');
  let short = '';
  let bare = '';
  let i = 0;
  let lastSignificant = '';
  const tplDepth: number[] = []; // brace depth at each `${` of an open template literal
  let braces = 0;

  const emitCode = (t: string) => {
    short += t;
    bare += t;
  };
  const emitBody = (body: string, specifierAllowed: boolean) => {
    short += SHORT_LITERAL_RE.test(body) ? body : blank(body);
    const lineStart = bare.lastIndexOf('\n') + 1;
    const before = bare.slice(lineStart, bare.length - 1); // text before the opening quote
    bare += specifierAllowed && SHORT_LITERAL_RE.test(body) && IMPORT_CONTEXT_RE.test(before) ? body : blank(body);
  };
  const readQuoted = (quote: string, start: number): number => {
    let j = start;
    while (j < text.length) {
      const ch = text[j];
      if (ch === '\\') {
        j += 2;
        continue;
      }
      if (ch === quote) return j + 1;
      if (ch === '\n') return j;
      j++;
    }
    return j;
  };
  /** scan a template-literal chunk starting at j; returns the index after it */
  const templateChunk = (start: number): number => {
    let j = start;
    while (j < text.length) {
      const c = text[j];
      if (c === '\\') {
        j += 2;
        continue;
      }
      if (c === '`') {
        emitBody(text.slice(start, j), false);
        emitCode('`');
        return j + 1;
      }
      if (c === '$' && text[j + 1] === '{') {
        emitBody(text.slice(start, j), false);
        emitCode('${');
        tplDepth.push(braces);
        braces++;
        return j + 2;
      }
      j++;
    }
    emitBody(text.slice(start), false);
    return text.length;
  };

  while (i < text.length) {
    const ch = text[i];
    const triple = text.slice(i, i + 3);
    if (family === 'py' && (triple === '"""' || triple === "'''")) {
      const end = text.indexOf(triple, i + 3);
      emitCode(triple);
      emitBody(text.slice(i + 3, end < 0 ? text.length : end), false);
      if (end >= 0) emitCode(triple);
      i = end < 0 ? text.length : end + 3;
      lastSignificant = 'a';
      continue;
    }
    if (ch === '"' || ch === "'") {
      const end = readQuoted(ch, i + 1);
      const closed = end - 1 > i && text[end - 1] === ch;
      emitCode(ch);
      emitBody(text.slice(i + 1, closed ? end - 1 : end), true);
      if (closed) emitCode(ch);
      i = end;
      lastSignificant = 'a';
      continue;
    }
    if (family === 'js' && ch === '`') {
      emitCode('`');
      i = templateChunk(i + 1);
      lastSignificant = 'a';
      continue;
    }
    if (family === 'js' && ch === '}' && tplDepth.length && tplDepth[tplDepth.length - 1] === braces - 1) {
      tplDepth.pop();
      braces--;
      emitCode('}');
      i = templateChunk(i + 1);
      lastSignificant = 'a';
      continue;
    }
    if (
      family === 'js' &&
      ch === '/' &&
      text[i + 1] !== '/' &&
      text[i + 1] !== '*' &&
      (lastSignificant === '' || REGEX_PREFIX.has(lastSignificant) || /\breturn\s*$/.test(bare.slice(-12)))
    ) {
      let j = i + 1;
      let inClass = false;
      let ok = false;
      while (j < text.length && text[j] !== '\n') {
        const c = text[j];
        if (c === '\\') {
          j += 2;
          continue;
        }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) {
          ok = true;
          break;
        }
        j++;
      }
      if (ok) {
        emitCode('/' + blank(text.slice(i + 1, j)) + '/');
        i = j + 1;
        lastSignificant = 'a';
        continue;
      }
    }
    if (ch === '{') braces++;
    else if (ch === '}') braces = Math.max(0, braces - 1);
    if (!/\s/.test(ch)) lastSignificant = /[\w$)\]]/.test(ch) ? 'a' : ch;
    emitCode(ch);
    i++;
  }
  const shortLines = short.split('\n');
  const bareLines = bare.split('\n');
  return {
    short: shortLines.length === code.length ? shortLines : code,
    bare: bareLines.length === code.length ? bareLines : code,
  };
}

export interface FileLines {
  raw: string[];
  /** comments blanked (string contents kept) */
  code: string[];
  /** comments, regex literals and prose-like string contents blanked */
  short: string[];
  /** comments, regex literals and all string contents except module specifiers blanked */
  bare: string[];
}

export function codeLinesFor(text: string, family: LangFamily, path: string): FileLines {
  const raw = text.split(/\r?\n/).map((l) => (l.length > MAX_LINE_LENGTH ? '' : l));
  let code: string[];
  if (path.toLowerCase().endsWith('.ipynb')) code = maskNotebook(raw);
  else if (family === 'py') code = maskPython(raw);
  else if (family === 'sql') code = maskCStyle(raw, '--');
  else code = maskCStyle(raw, '//');
  const masked = path.toLowerCase().endsWith('.ipynb') ? { short: code, bare: code } : maskLiterals(code, family);
  return { raw, code, short: masked.short, bare: masked.bare };
}
