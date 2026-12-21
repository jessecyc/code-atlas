/**
 * Language parsers: JS/TS via the TypeScript compiler API, Python via the
 * standard-library `ast` module in a subprocess (parse only - never imports or
 * executes analyzed code), plus manifest/config/SQL/notebook extractors and a
 * clearly labelled regex heuristic for other languages.
 *
 * parseAll(files) dispatches every file to its extractor, then runs the
 * cross-file post-pass (link.ts) that composes route prefixes and resolves calls.
 */
import ts from 'typescript';
import type { AnalysisIssue, ManifestInfo, ParsedFile } from '@codeatlas/shared';
import { config } from '../../config.js';
import { PARSER, emptyParsed, extname, makeIssue } from './common.js';
import { heuristicLanguageSupported, heuristicOther, heuristicPython } from './heuristic.js';
import { extractHtmlLike } from './html.js';
import { infraKind, parseInfra } from './infra.js';
import { Linker } from './link.js';
import type { ParseUnit } from './linkTypes.js';
import { newFileLink } from './linkTypes.js';
import { manifestKind, parseManifest } from './manifests.js';
import { finishNotebookUnit, mergeCellUnits, notebookShell, prepareNotebook, type NotebookPrep } from './notebook.js';
import { convertPython, type PyRaw } from './python.js';
import { PythonBatchError, detectPython, runPythonBatch, type PyBatchItem, type PythonExe } from './pythonRunner.js';
import { buildResolverContext, type ResolverContext } from './resolve.js';
import { parseSqlFile } from './sql.js';
import { extractJs } from './typescript.js';

export interface ParseInput {
  path: string;
  content: string;
  language: string;
}

export interface ParseOutput {
  parsed: ParsedFile[];
  manifests: ManifestInfo[];
  /** language -> parser used, e.g. { python: "python-ast", typescript: "typescript-compiler-api" } */
  parsers: Record<string, string>;
  issues: AnalysisIssue[];
}

export interface ParseOptions {
  /** every path in the snapshot (for import resolution) */
  allPaths: string[];
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

/**
 * Capability of each parser id (BRD §15.1 capability matrix). `tier` matches
 * LanguageCoverage.capability: full = symbols + relationships + calls/flows,
 * symbols = declarations only, inventory = file is listed but not parsed.
 */
export const PARSER_CAPABILITIES: Record<string, { tier: 'full' | 'symbols' | 'inventory'; extracts: string[]; limits: string }> = {
  [PARSER.ts]: { tier: 'full', extracts: ['imports', 'exports', 'symbols', 'calls (resolved across files)', 'routes', 'http calls', 'data access', 'messaging', 'AI calls', 'jobs', 'CLI', 'controls on the page with their exact text (JSX, element helpers, DOM listeners, components followed to the element they draw)', 'answers (status and literal message)', 'programs started', 'env vars', 'branches', 'conditionals (if/else-if/else, switch, ternary, short-circuit) with arm line ranges', 'try/catch/finally regions', 'error handling', 'dynamic constructs', 'receivers known to be builtins or external clients'], limits: 'Syntax only: no type checker, so calls through untyped values, callbacks and dynamic dispatch can stay unresolved. Conditional containment is by line range, so arms written on one line (one-line ternaries) cannot be told apart.' },
  [PARSER.html]: { tier: 'full', extracts: ['inline <script> code (as JS)', '<script src> imports', 'inline/Vue/Svelte event handlers', '<form> submissions'], limits: 'Templates are scanned with patterns; template expressions are not evaluated.' },
  [PARSER.python]: { tier: 'full', extracts: ['imports', 'symbols', 'calls (resolved across files)', 'routes (Flask, FastAPI, Django, aiohttp)', 'CLI (argparse, click, typer) with the author\'s help text', 'answers (status and literal message)', 'programs started', 'buttons (Streamlit, Gradio, Tkinter, Qt)', 'jobs (Airflow, Celery, APScheduler, schedule)', 'messaging (Kafka, RabbitMQ, Redis, Celery)', 'data access', 'HTTP calls', 'AI calls', 'LangGraph graphs', 'env vars', 'branches', 'conditionals (if/elif/else, match/case, conditional expressions, and/or) with arm line ranges', 'try/except/finally regions with exception types', 'error handling', 'dynamic constructs'], limits: 'Parse-only (ast): no type inference; dynamic attribute access and monkey patching are not followed.' },
  [PARSER.pythonHeuristic]: { tier: 'symbols', extracts: ['imports', 'functions/classes', 'route decorators', '__main__ guard'], limits: 'Regex fallback used when Python 3.8+ is unavailable or a file does not parse: no call graph.' },
  [PARSER.notebook]: { tier: 'full', extracts: ['code cells via the Python extractor, lines mapped to the .ipynb file', 'cell counts'], limits: 'IPython magics and shell escapes are skipped.' },
  [PARSER.notebookHeuristic]: { tier: 'symbols', extracts: ['functions/classes/imports of code cells'], limits: 'Regex fallback (no Python available).' },
  [PARSER.sql]: { tier: 'symbols', extracts: ['CREATE TABLE columns/keys', 'indexes', 'views', 'statement read/write classification'], limits: 'Tolerant reader, not a full SQL grammar; procedural SQL is not analysed.' },
  [PARSER.manifest]: { tier: 'symbols', extracts: ['dependencies with scope', 'scripts', 'entry files', 'workspaces'], limits: 'Scripts are recorded as text and never executed.' },
  [PARSER.dockerfile]: { tier: 'symbols', extracts: ['base images', 'stages', 'EXPOSE', 'CMD/ENTRYPOINT', 'ENV/ARG keys (never values)'], limits: 'Build arguments and variable substitution are not evaluated.' },
  [PARSER.compose]: { tier: 'symbols', extracts: ['services', 'images/builds', 'ports', 'depends_on', 'environment keys (never values)', 'volumes'], limits: 'Extends/anchors are read as written; profiles are not evaluated.' },
  [PARSER.ci]: { tier: 'symbols', extracts: ['triggers', 'cron schedules', 'jobs/steps', 'actions used', 'env keys and referenced secret names (never values)'], limits: 'Expressions (${{ }}) are not evaluated.' },
  [PARSER.heuristic]: { tier: 'symbols', extracts: ['function/class/type declarations', 'relative C/C++ includes and Ruby require_relative'], limits: 'Regex based; no call graph or flows for these languages.' },
};

type Kind = 'js' | 'python' | 'notebook' | 'sql' | 'html' | 'manifest' | 'infra' | 'heuristic' | 'skip';

const JS_EXT = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);
const HEURISTIC_EXT: Record<string, string> = {
  '.go': 'go',
  '.java': 'java',
  '.kt': 'kotlin',
  '.kts': 'kotlin',
  '.scala': 'scala',
  '.cs': 'csharp',
  '.rs': 'rust',
  '.swift': 'swift',
  '.php': 'php',
  '.rb': 'ruby',
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.cc': 'cpp',
  '.cxx': 'cpp',
  '.hpp': 'cpp',
  '.hh': 'cpp',
  '.sh': 'shell',
  '.bash': 'shell',
  '.zsh': 'shell',
  '.lua': 'lua',
  '.r': 'r',
  '.dart': 'dart',
};

function kindOf(f: ParseInput): Kind {
  if (infraKind(f.path)) return 'infra';
  if (manifestKind(f.path)) return 'manifest';
  const ext = extname(f.path);
  if (ext === '.ipynb') return 'notebook';
  if (ext === '.py' || ext === '.pyw' || ext === '.pyi') return 'python';
  if (JS_EXT.has(ext)) return 'js';
  if (ext === '.html' || ext === '.htm' || ext === '.vue' || ext === '.svelte') return 'html';
  if (ext === '.sql') return 'sql';
  if (HEURISTIC_EXT[ext] || heuristicLanguageSupported(f.language)) return 'heuristic';
  return 'skip';
}

function jsLanguage(f: ParseInput): string {
  if (f.language && f.language !== 'unknown') return f.language;
  return /\.(m|c)?tsx?$/.test(f.path) ? 'typescript' : 'javascript';
}

const yieldNow = () => new Promise<void>((r) => setImmediate(r));

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('parse aborted');
}

/** Wrap an unexpected extractor exception as a ParsedFile with parseError (never fail the whole run). */
function crashed(f: ParseInput, language: string, parser: string, e: unknown, issues: AnalysisIssue[]): ParseUnit {
  const pf = emptyParsed(f.path, language, parser);
  pf.parseError = `parser failed: ${(e as Error)?.message ?? String(e)}`.slice(0, 300);
  issues.push(makeIssue('parser-error', `The ${parser} parser failed on this file; it is listed without extracted facts.`, { path: f.path, severity: 'warning', recovery: 'Check the file for unusual syntax; other files are unaffected.' }));
  return { parsed: pf, link: newFileLink(f.path, 'other') };
}

const PY_BATCH_FILES = 200;
const PY_BATCH_BYTES = 6_000_000;

function batchesOf(items: PyBatchItem[]): PyBatchItem[][] {
  const out: PyBatchItem[][] = [];
  let cur: PyBatchItem[] = [];
  let bytes = 0;
  for (const it of items) {
    if (cur.length && (cur.length >= PY_BATCH_FILES || bytes + it.content.length > PY_BATCH_BYTES)) {
      out.push(cur);
      cur = [];
      bytes = 0;
    }
    cur.push(it);
    bytes += it.content.length;
  }
  if (cur.length) out.push(cur);
  return out;
}

/** Shift every line field of a ParsedFile (notebook heuristic fallback). */
function remapLines(pf: ParsedFile, map: (n: number) => number): void {
  for (const s of pf.symbols) {
    s.startLine = map(s.startLine);
    s.endLine = Math.max(s.startLine, map(s.endLine));
  }
  for (const arr of [pf.imports, pf.calls, pf.routes, pf.httpCalls, pf.dataAccess, pf.uiHandlers, pf.cliCommands, pf.jobs, pf.messaging, pf.aiCalls, pf.envVars, pf.branches, pf.errorHandling, pf.dynamic] as { line: number }[][]) {
    for (const x of arr) x.line = map(x.line);
  }
}

interface PyJob {
  item: PyBatchItem;
  /** what to do with the extractor result */
  onResult: (raw: PyRaw | null, error: string | null) => void;
}

async function runPythonJobs(exe: PythonExe, jobs: PyJob[], opts: ParseOptions, issues: AnalysisIssue[], onBatchDone: (n: number) => void): Promise<void> {
  const byPath = new Map<string, PyJob>();
  for (const j of jobs) byPath.set(j.item.path, j);
  for (const batch of batchesOf(jobs.map((j) => j.item))) {
    throwIfAborted(opts.signal);
    try {
      const results = (await runPythonBatch(exe, batch, { signal: opts.signal, timeoutMs: config.limits.parseTimeoutMs })) as PyRaw[];
      batch.forEach((item, i) => {
        const raw = results[i];
        const job = byPath.get(item.path);
        if (!job) return;
        if (!raw || raw.path !== item.path) job.onResult(null, 'extractor output did not match the input batch');
        else if (!raw.ok) job.onResult(null, raw.error ?? 'extractor reported an error');
        else job.onResult(raw, null);
      });
    } catch (e) {
      if (e instanceof PythonBatchError && e.reason === 'aborted') throwIfAborted(opts.signal);
      if (opts.signal?.aborted) throwIfAborted(opts.signal);
      const msg = (e as Error).message;
      issues.push(
        makeIssue(
          `python-batch-${e instanceof PythonBatchError ? e.reason : 'failed'}`,
          `A batch of ${batch.length} Python file(s) could not be parsed by the AST extractor (${msg}); they were read with the reduced-fidelity regex heuristic instead.`,
          { severity: 'warning', path: batch[0]?.path, recovery: 'Re-run the analysis; if it persists, raise CODEATLAS_PARSE_TIMEOUT_MS or check the Python installation.' },
        ),
      );
      for (const item of batch) byPath.get(item.path)?.onResult(null, msg);
    }
    onBatchDone(batch.length);
  }
}

export async function parseAll(files: ParseInput[], opts: ParseOptions): Promise<ParseOutput> {
  const ctx: ResolverContext = buildResolverContext(opts.allPaths, files);
  const issues: AnalysisIssue[] = [];
  const parsers: Record<string, string> = {};
  const units: ParseUnit[] = [];
  const manifests: ManifestInfo[] = [];
  const total = files.length;
  let done = 0;
  const tick = (n = 1) => {
    done += n;
    opts.onProgress?.(Math.min(done, total), total);
  };
  const setParser = (language: string, parser: string) => {
    if (!parsers[language]) parsers[language] = parser;
  };

  const byKind = new Map<Kind, ParseInput[]>();
  for (const f of files) {
    const k = kindOf(f);
    const list = byKind.get(k) ?? [];
    list.push(f);
    byKind.set(k, list);
  }
  const pyFiles = [...(byKind.get('python') ?? [])];
  const notebooks = byKind.get('notebook') ?? [];
  // setup.py is both a manifest (dependencies) and a Python module
  for (const f of byKind.get('manifest') ?? []) if (manifestKind(f.path) === 'setup.py') pyFiles.push(f);

  // ---- Python + notebooks (subprocess), started first so it overlaps with JS parsing
  const pythonWork = (async () => {
    if (!pyFiles.length && !notebooks.length) return;
    const exe = await detectPython();
    const preps: NotebookPrep[] = notebooks.map((n) => prepareNotebook(n.path, n.content));
    const nbLang = new Map(notebooks.map((n) => [n.path, n.language || 'notebook']));
    if (pyFiles.length) setParser('python', exe ? PARSER.python : PARSER.pythonHeuristic);
    if (notebooks.length) setParser(notebooks[0].language || 'notebook', exe ? PARSER.notebook : PARSER.notebookHeuristic);
    const pyLangOf = (f: ParseInput) => (f.language && f.language !== 'unknown' ? f.language : 'python');
    const heuristicNotebook = (prep: NotebookPrep, reason: string | null) => {
      const u = heuristicPython(prep.path, prep.code, ctx, nbLang.get(prep.path) ?? 'notebook', reason ?? undefined);
      u.parsed.parser = PARSER.notebookHeuristic;
      remapLines(u.parsed, (n) => prep.lineMap[n - 1] ?? n);
      units.push(finishNotebookUnit(u, prep));
    };
    if (!exe) {
      issues.push(
        makeIssue('python-unavailable', `No Python 3.8+ interpreter was found, so ${pyFiles.length + notebooks.length} Python/notebook file(s) were read with a regex heuristic (imports, functions, classes, route decorators only; no call graph or flows).`, {
          severity: 'warning',
          recovery: 'Install Python 3.8+ (or set CODEATLAS_PYTHON to its path) and re-run the analysis for full Python fidelity.',
        }),
      );
      for (const f of pyFiles) {
        throwIfAborted(opts.signal);
        units.push(heuristicPython(f.path, f.content, ctx, pyLangOf(f)));
        tick();
      }
      for (const p of preps) {
        if (p.error) units.push({ parsed: notebookShell(p, nbLang.get(p.path) ?? 'notebook', PARSER.notebookHeuristic), link: newFileLink(p.path, 'py') });
        else heuristicNotebook(p, null);
        tick();
      }
      return;
    }
    const jobs: PyJob[] = [];
    for (const f of pyFiles) {
      jobs.push({
        // a UTF-8 BOM is not valid inside a Python str source; stripping it keeps line numbers
        item: { path: f.path, content: f.content.replace(/^\uFEFF/, '') },
        onResult: (raw, error) => {
          const conv = raw ? convertPython(raw, f.path, ctx, { language: pyLangOf(f) }) : null;
          if (conv) units.push(conv);
          else {
            units.push(heuristicPython(f.path, f.content, ctx, pyLangOf(f), error ? `Python AST parse failed (${error}); regex heuristic used` : undefined));
            if (error && /SyntaxError/.test(error)) {
              issues.push(makeIssue('python-syntax-error', `This file does not parse as Python (${error}); only regex-level facts (imports, defs, classes, route decorators) were extracted.`, { path: f.path, severity: 'warning', recovery: 'Fix the syntax error (or check the file targets a newer Python than the analyzer runs) and refresh.' }));
            }
          }
        },
      });
    }
    const retryCells: NotebookPrep[] = [];
    for (const p of preps) {
      const lang = nbLang.get(p.path) ?? 'notebook';
      if (p.error || !p.cells.length || (p.kernelLanguage && p.kernelLanguage !== 'python')) {
        units.push({ parsed: notebookShell(p, lang, p.kernelLanguage && p.kernelLanguage !== 'python' ? 'ipynb' : PARSER.notebook), link: newFileLink(p.path, 'py') });
        if (p.error) issues.push(makeIssue('notebook-unreadable', p.error, { path: p.path, severity: 'warning' }));
        tick();
        continue;
      }
      jobs.push({
        item: { path: p.path, content: p.code },
        onResult: (raw) => {
          const conv = raw ? convertPython(raw, p.path, ctx, { language: lang, parser: PARSER.notebook, lineMap: (n) => p.lineMap[n - 1] ?? n }) : null;
          if (conv) units.push(finishNotebookUnit(conv, p));
          else retryCells.push(p);
        },
      });
    }
    await runPythonJobs(exe, jobs, opts, issues, tick);
    // notebooks whose joined code did not parse: parse cell by cell and merge
    if (retryCells.length) {
      const cellJobs: PyJob[] = [];
      const cellUnits = new Map<string, ParseUnit[]>();
      const failedCells = new Map<string, number[]>();
      for (const p of retryCells) {
        const lang = nbLang.get(p.path) ?? 'notebook';
        for (const c of p.cells) {
          cellJobs.push({
            item: { path: `${p.path}#cell${c.index}`, content: c.code },
            onResult: (raw) => {
              const conv = raw ? convertPython(raw, p.path, ctx, { language: lang, parser: PARSER.notebook, lineMap: (n) => c.lineMap[n - 1] ?? n }) : null;
              if (conv) cellUnits.set(p.path, [...(cellUnits.get(p.path) ?? []), conv]);
              else failedCells.set(p.path, [...(failedCells.get(p.path) ?? []), c.index]);
            },
          });
        }
      }
      await runPythonJobs(exe, cellJobs, opts, issues, () => undefined);
      for (const p of retryCells) {
        const list = cellUnits.get(p.path) ?? [];
        const failed = failedCells.get(p.path) ?? [];
        if (list.length) {
          const merged = finishNotebookUnit(mergeCellUnits(p.path, list), p);
          if (failed.length) merged.parsed.parseError = `${failed.length} code cell(s) did not parse as Python and were skipped (cell index ${failed.slice(0, 5).join(', ')}${failed.length > 5 ? ', ...' : ''})`;
          units.push(merged);
        } else heuristicNotebook(p, 'no code cell parsed as Python; regex heuristic used');
        if (failed.length) issues.push(makeIssue('notebook-cells-skipped', `${failed.length} notebook code cell(s) could not be parsed as Python and were skipped.`, { path: p.path, severity: 'info' }));
      }
    }
  })();
  // keep the promise from being reported as unhandled while JS parsing runs
  pythonWork.catch(() => undefined);

  // ---- JS / TS
  const jsFiles = byKind.get('js') ?? [];
  for (let i = 0; i < jsFiles.length; i++) {
    throwIfAborted(opts.signal);
    const f = jsFiles[i];
    const lang = jsLanguage(f);
    setParser(lang, PARSER.ts);
    try {
      const u = extractJs(f.path, f.content, ctx, { language: lang });
      units.push(u);
      if (u.parsed.parseError) issues.push(makeIssue('js-syntax-error', `Syntax problems were found (${u.parsed.parseError}); facts were extracted best-effort and may be incomplete.`, { path: f.path, severity: 'warning' }));
      if (u.truncated) issues.push(makeIssue('calls-truncated', 'This file is very large. Only its first 20,000 calls were recorded.', { path: f.path, severity: 'info' }));
    } catch (e) {
      units.push(crashed(f, lang, PARSER.ts, e, issues));
    }
    tick();
    if (i % 20 === 19) await yieldNow();
  }

  // ---- HTML / Vue / Svelte
  for (const f of byKind.get('html') ?? []) {
    throwIfAborted(opts.signal);
    const lang = f.language || (f.path.endsWith('.vue') ? 'vue' : f.path.endsWith('.svelte') ? 'svelte' : 'html');
    setParser(lang, PARSER.html);
    try {
      units.push(extractHtmlLike(f.path, f.content, lang, ctx));
    } catch (e) {
      units.push(crashed(f, lang, PARSER.html, e, issues));
    }
    tick();
  }

  // ---- SQL
  for (const f of byKind.get('sql') ?? []) {
    throwIfAborted(opts.signal);
    setParser(f.language || 'sql', PARSER.sql);
    try {
      units.push({ parsed: parseSqlFile(f.path, f.content), link: newFileLink(f.path, 'other') });
    } catch (e) {
      units.push(crashed(f, f.language || 'sql', PARSER.sql, e, issues));
    }
    tick();
  }

  // ---- manifests and deployment / CI configuration
  for (const f of byKind.get('manifest') ?? []) {
    throwIfAborted(opts.signal);
    const kind = manifestKind(f.path);
    if (!kind) continue;
    try {
      const r = parseManifest(kind, f.path, f.content, ctx);
      manifests.push(r.manifest);
      if (r.parsed) {
        r.parsed.language = f.language || r.parsed.language;
        setParser(r.parsed.language, PARSER.manifest);
        units.push({ parsed: r.parsed, link: newFileLink(f.path, 'other') });
        if (r.parsed.parseError) issues.push(makeIssue('manifest-unreadable', r.parsed.parseError, { path: f.path, severity: 'warning', recovery: 'Fix the manifest syntax; dependencies from it are missing until then.' }));
      }
    } catch (e) {
      units.push(crashed(f, f.language || 'text', PARSER.manifest, e, issues));
    }
    if (kind !== 'setup.py') tick();
  }
  for (const f of byKind.get('infra') ?? []) {
    throwIfAborted(opts.signal);
    const kind = infraKind(f.path);
    if (!kind) continue;
    try {
      const r = parseInfra(kind, f.path, f.content, ctx);
      manifests.push(r.manifest);
      r.parsed.language = f.language || r.parsed.language;
      setParser(r.parsed.language, r.parsed.parser);
      units.push({ parsed: r.parsed, link: newFileLink(f.path, 'other') });
      if (r.parsed.parseError) issues.push(makeIssue('config-unreadable', r.parsed.parseError, { path: f.path, severity: 'warning' }));
    } catch (e) {
      units.push(crashed(f, f.language || 'yaml', kind, e, issues));
    }
    tick();
  }

  // ---- other languages: declarations only
  for (const f of byKind.get('heuristic') ?? []) {
    throwIfAborted(opts.signal);
    const lang = f.language || HEURISTIC_EXT[extname(f.path)] || 'unknown';
    setParser(lang, PARSER.heuristic);
    try {
      units.push(heuristicOther(f.path, f.content, HEURISTIC_EXT[extname(f.path)] ?? lang, ctx));
      units[units.length - 1].parsed.language = lang;
    } catch (e) {
      units.push(crashed(f, lang, PARSER.heuristic, e, issues));
    }
    tick();
  }
  tick((byKind.get('skip') ?? []).length);

  await pythonWork;
  throwIfAborted(opts.signal);

  // ---- classic browser scripts loaded by the same page share globals
  const unitByPath = new Map(units.map((u) => [u.parsed.path, u]));
  for (const u of units) {
    if (!/^html-script/.test(u.parsed.parser)) continue;
    const srcs = u.link.starImports.filter((p): p is string => !!p);
    for (const s of srcs) {
      const su = unitByPath.get(s);
      if (!su || su.link.lang !== 'js') continue;
      const classic = !su.parsed.imports.some((i) => i.kind === 'static') && !su.link.exports.size && !su.link.defaultLocal;
      if (classic) for (const o of srcs) if (o !== s && !su.link.starImports.includes(o)) su.link.starImports.push(o);
    }
  }

  // ---- cross-file post-pass
  try {
    const linker = new Linker(units, ctx);
    linker.run();
    for (const m of manifests) linker.resolveScripts(m);
  } catch (e) {
    issues.push(makeIssue('link-failed', `Cross-file resolution failed (${(e as Error).message}); per-file facts are still available but calls and route prefixes may be unresolved.`, { severity: 'warning' }));
  }

  units.sort((a, b) => (a.parsed.path < b.parsed.path ? -1 : a.parsed.path > b.parsed.path ? 1 : 0));
  return { parsed: units.map((u) => u.parsed), manifests, parsers, issues: dedupeIssues(issues) };
}

function dedupeIssues(issues: AnalysisIssue[]): AnalysisIssue[] {
  const seen = new Map<string, number>();
  return issues.map((i) => {
    const n = seen.get(i.id) ?? 0;
    seen.set(i.id, n + 1);
    return n ? { ...i, id: `${i.id}#${n + 1}` } : i;
  });
}

export async function parserAvailability(): Promise<Record<string, { available: boolean; detail: string }>> {
  const py = await detectPython();
  const pyDetail = py
    ? `Python ${py.version} (${py.label}); standard-library ast, parse only, isolated mode (-I); analyzed code is never imported or executed.`
    : 'No Python 3.8+ interpreter found (tried CODEATLAS_PYTHON, python3, python, py -3). Python files fall back to the regex heuristic (python-heuristic: imports, functions, classes, route decorators; no call graph).';
  return {
    typescript: { available: true, detail: `TypeScript ${ts.version} compiler API, syntax only (no type checking, no execution).` },
    javascript: { available: true, detail: `TypeScript ${ts.version} compiler API, syntax only (JSX supported).` },
    python: { available: !!py, detail: pyDetail },
    notebook: { available: true, detail: py ? `Code cells parsed with Python ${py.version} ast; lines mapped to the .ipynb file.` : 'Notebook code cells read with the regex heuristic (no Python available).' },
    sql: { available: true, detail: 'CREATE TABLE/INDEX/VIEW reader and statement read/write classification (not a full SQL grammar).' },
    manifests: { available: true, detail: 'package.json, requirements*.txt, pyproject.toml, Pipfile, setup.py/setup.cfg (read, never executed), environment.yml, go.mod, Cargo.toml, Makefile.' },
    config: { available: true, detail: 'Dockerfile, docker compose, GitHub Actions workflows (environment keys only, never values).' },
    heuristic: { available: true, detail: 'Go, Java, Kotlin, Scala, C#, Rust, Swift, PHP, Ruby, C/C++, shell, Lua, R, Dart: declarations only (regex), no call graph.' },
  };
}
