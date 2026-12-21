/**
 * Jupyter notebooks (.ipynb): the raw JSON is scanned with a small position-aware
 * JSON reader so every code-cell source line maps to the real line of the .ipynb
 * text (standard nbformat writes one source line per JSON line). Code cells are
 * joined into one virtual module (IPython magics / shell escapes are commented out,
 * keeping line counts), parsed by the Python extractor, and every line in the
 * result is remapped so SourceRefs point into the notebook file.
 */
import type { ParsedFile } from '@codeatlas/shared';
import { LineIndex, emptyParsed, firstParagraph, uniqueQName, symId } from './common.js';
import { remapIds } from './link.js';
import type { ParseUnit } from './linkTypes.js';

type JVal =
  | { t: 'obj'; v: Map<string, JVal>; pos: number }
  | { t: 'arr'; v: JVal[]; pos: number }
  | { t: 'str'; v: string; pos: number }
  | { t: 'lit'; v: unknown; pos: number };

/** Minimal JSON reader that records the start offset of every value. Throws on malformed input. */
function readJson(text: string): JVal {
  let i = 0;
  const ws = () => {
    while (i < text.length && /\s/.test(text[i])) i++;
  };
  const value = (): JVal => {
    ws();
    const pos = i;
    const c = text[i];
    if (c === '{') {
      i++;
      const v = new Map<string, JVal>();
      ws();
      if (text[i] === '}') {
        i++;
        return { t: 'obj', v, pos };
      }
      for (;;) {
        ws();
        const k = value();
        if (k.t !== 'str') throw new Error(`expected key at ${i}`);
        ws();
        if (text[i++] !== ':') throw new Error(`expected ':' at ${i}`);
        v.set(k.v, value());
        ws();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === '}') {
          i++;
          return { t: 'obj', v, pos };
        }
        throw new Error(`expected ',' or '}' at ${i}`);
      }
    }
    if (c === '[') {
      i++;
      const v: JVal[] = [];
      ws();
      if (text[i] === ']') {
        i++;
        return { t: 'arr', v, pos };
      }
      for (;;) {
        v.push(value());
        ws();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === ']') {
          i++;
          return { t: 'arr', v, pos };
        }
        throw new Error(`expected ',' or ']' at ${i}`);
      }
    }
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      const raw = text.slice(i, j + 1);
      i = j + 1;
      return { t: 'str', v: JSON.parse(raw) as string, pos };
    }
    const m = /^(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(text.slice(i, i + 40));
    if (!m) throw new Error(`unexpected token at ${i}`);
    i += m[0].length;
    return { t: 'lit', v: JSON.parse(m[0]) as unknown, pos };
  };
  const root = value();
  return root;
}

export interface NotebookPrep {
  path: string;
  /** joined code of all code cells (magics commented out) */
  code: string;
  /** 0-based line of `code` -> 1-based line in the .ipynb text */
  lineMap: number[];
  cells: { index: number; code: string; lineMap: number[] }[];
  codeCells: number;
  markdownCells: number;
  kernelLanguage: string | null;
  markdownDoc: string | null;
  error: string | null;
}

function sourceLines(src: JVal | undefined, idx: LineIndex): { lines: string[]; map: number[] } {
  const lines: string[] = [];
  const map: number[] = [];
  if (!src) return { lines, map };
  const pieces: { text: string; line: number }[] = [];
  if (src.t === 'arr') for (const el of src.v) if (el.t === 'str') pieces.push({ text: el.v, line: idx.line(el.pos) });
  if (src.t === 'str') pieces.push({ text: src.v, line: idx.line(src.pos) });
  let cur = '';
  let curLine = pieces[0]?.line ?? 1;
  for (const p of pieces) {
    const parts = p.text.split('\n');
    parts.forEach((part, k) => {
      if (k === 0 && cur === '') curLine = p.line;
      cur += part;
      if (k < parts.length - 1) {
        lines.push(cur);
        map.push(curLine);
        cur = '';
        curLine = p.line;
      }
    });
  }
  if (cur !== '' || (pieces.length && !lines.length)) {
    lines.push(cur);
    map.push(curLine);
  }
  return { lines, map };
}

/** Comment out IPython magics / shell escapes so the cell parses as Python, keeping line count. */
function neutraliseMagics(lines: string[]): string[] {
  if (lines.length && /^\s*%%/.test(lines[0])) return lines.map((l) => `# ${l}`);
  return lines.map((l) => (/^\s*[%!]/.test(l) || /^\s*\w+\s*=\s*!/.test(l) ? `${l.match(/^\s*/)?.[0] ?? ''}pass  # ${l.trim()}` : l));
}

export function prepareNotebook(path: string, text: string): NotebookPrep {
  const prep: NotebookPrep = { path, code: '', lineMap: [], cells: [], codeCells: 0, markdownCells: 0, kernelLanguage: null, markdownDoc: null, error: null };
  let root: JVal;
  try {
    root = readJson(text);
  } catch (e) {
    prep.error = `notebook JSON could not be read: ${(e as Error).message}`;
    return prep;
  }
  if (root.t !== 'obj') {
    prep.error = 'notebook JSON root is not an object';
    return prep;
  }
  const idx = new LineIndex(text);
  const meta = root.v.get('metadata');
  if (meta?.t === 'obj') {
    const ks = meta.v.get('kernelspec');
    const li = meta.v.get('language_info');
    const lang = (li?.t === 'obj' ? li.v.get('name') : undefined) ?? (ks?.t === 'obj' ? ks.v.get('language') : undefined);
    if (lang?.t === 'str') prep.kernelLanguage = lang.v.toLowerCase();
  }
  let cells = root.v.get('cells');
  if (!cells) {
    const ws = root.v.get('worksheets');
    if (ws?.t === 'arr' && ws.v[0]?.t === 'obj') cells = ws.v[0].v.get('cells');
  }
  if (cells?.t !== 'arr') return prep;
  const allLines: string[] = [];
  cells.v.forEach((cell, index) => {
    if (cell.t !== 'obj') return;
    const type = cell.v.get('cell_type');
    const src = cell.v.get('source') ?? cell.v.get('input');
    if (type?.t === 'str' && type.v === 'markdown') {
      prep.markdownCells++;
      if (!prep.markdownDoc) {
        const { lines } = sourceLines(src, idx);
        const md = lines.join('\n').replace(/^#+\s*/gm, '').trim();
        if (md) prep.markdownDoc = firstParagraph(md);
      }
      return;
    }
    if (type?.t !== 'str' || type.v !== 'code') return;
    prep.codeCells++;
    const { lines, map } = sourceLines(src, idx);
    const code = neutraliseMagics(lines);
    prep.cells.push({ index, code: code.join('\n'), lineMap: map });
    allLines.push(...code);
    prep.lineMap.push(...map);
  });
  prep.code = allLines.join('\n');
  return prep;
}

/** ParsedFile for a notebook that could not be (or need not be) parsed as Python. */
export function notebookShell(prep: NotebookPrep, language: string, parser: string): ParsedFile {
  const pf = emptyParsed(prep.path, language, parser);
  pf.parseError = prep.error;
  pf.moduleDoc = prep.markdownDoc;
  pf.isMainModule = prep.codeCells > 0;
  pf.extra = { cells: prep.codeCells, markdownCells: prep.markdownCells, kernel: prep.kernelLanguage };
  return pf;
}

/** Decorate a converted notebook unit with notebook facts. */
export function finishNotebookUnit(unit: ParseUnit, prep: NotebookPrep): ParseUnit {
  const pf = unit.parsed;
  pf.moduleDoc = pf.moduleDoc ?? prep.markdownDoc;
  // a notebook is executed top to bottom as a script entry
  pf.isMainModule = prep.codeCells > 0;
  pf.extra = { ...(pf.extra ?? {}), cells: prep.codeCells, markdownCells: prep.markdownCells, kernel: prep.kernelLanguage };
  return unit;
}

/** Merge per-cell units (used when the joined notebook does not parse as a whole). */
export function mergeCellUnits(path: string, units: ParseUnit[]): ParseUnit {
  const base = units[0];
  const taken = new Set<string>(base.parsed.symbols.map((s) => s.qualifiedName));
  for (const u of units.slice(1)) {
    const idMap = new Map<string, string>();
    for (const s of u.parsed.symbols) {
      if (!taken.has(s.qualifiedName)) {
        taken.add(s.qualifiedName);
        continue;
      }
      const q = uniqueQName(taken, s.qualifiedName, s.startLine);
      const nid = symId(path, q);
      idMap.set(s.id, nid);
      s.qualifiedName = q;
      s.id = nid;
      taken.add(q);
    }
    if (idMap.size) remapIds(u.parsed, idMap);
    const a = base.parsed;
    const b = u.parsed;
    a.imports.push(...b.imports);
    a.symbols.push(...b.symbols);
    a.calls.push(...b.calls);
    a.routes.push(...b.routes);
    a.httpCalls.push(...b.httpCalls);
    a.dataAccess.push(...b.dataAccess);
    a.uiHandlers.push(...b.uiHandlers);
    a.cliCommands.push(...b.cliCommands);
    a.jobs.push(...b.jobs);
    a.messaging.push(...b.messaging);
    a.aiCalls.push(...b.aiCalls);
    a.envVars.push(...b.envVars);
    a.branches.push(...b.branches);
    a.errorHandling.push(...b.errorHandling);
    if (b.conditionals) a.conditionals = [...(a.conditionals ?? []), ...b.conditionals];
    if (b.tryRegions) a.tryRegions = [...(a.tryRegions ?? []), ...b.tryRegions];
    a.dynamic.push(...b.dynamic);
    a.exports.push(...b.exports.filter((e) => !a.exports.includes(e)));
    a.moduleDoc = a.moduleDoc ?? b.moduleDoc;
    if (b.extra) a.extra = { ...b.extra, ...(a.extra ?? {}) };
    const la = base.link;
    const lb = u.link;
    for (const [k, v] of lb.bindings) la.bindings.set(k, v);
    la.starImports.push(...lb.starImports);
    for (const v of lb.moduleVars) la.moduleVars.add(v);
    for (const [k, v] of lb.constants) la.constants.set(k, v);
    for (const [k, v] of lb.instances) {
      const m = la.instances.get(k) ?? new Map<string, string>();
      for (const [x, y] of v) m.set(x, y);
      la.instances.set(k, m);
    }
    for (const [k, v] of lb.classFields) la.classFields.set(k, v);
    for (const [k, v] of lb.classBases) la.classBases.set(k, v);
    for (const [k, v] of lb.values) la.values.set(k, v);
    for (const [k, v] of lb.results) la.results.set(k, v);
    for (const [k, v] of lb.returned) la.returned.set(k, v);
    la.routes.push(...lb.routes);
    la.mounts.push(...lb.mounts);
    la.pendingRefs.push(...lb.pendingRefs);
    la.pendingConsts.push(...lb.pendingConsts);
    la.calls.push(...lb.calls);
    la.pendingVia.push(...lb.pendingVia);
    la.requests.push(...lb.requests);
    la.answers.push(...lb.answers);
    la.starts.push(...lb.starts);
    la.aiSites.push(...lb.aiSites);
    la.redisLists.push(...lb.redisLists);
    la.mainCalls.push(...lb.mainCalls);
    la.sqlDriver = la.sqlDriver ?? lb.sqlDriver;
  }
  return base;
}
