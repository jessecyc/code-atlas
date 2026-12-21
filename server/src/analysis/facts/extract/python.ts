/**
 * Runs python_facts.py over the project's Python files. The interpreter is started the way parsers/pythonRunner.ts
 * starts it: isolated mode, from the temp folder, with a minimal environment. The script only parses text.
 */
import { execFile } from 'node:child_process';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { detectPython, type PythonExe } from '../../parsers/pythonRunner.js';
import { emptyFactsIr, type ModuleIr } from './ir.js';

export const FACTS_SCRIPT = fileURLToPath(new URL('./python_facts.py', import.meta.url));

const BATCH_CHARS = 6_000_000;
const MAX_OUTPUT_BYTES = 1_000_000_000;
/** enough to start an interpreter, nothing secret */
const KEPT_ENV = ['PATH', 'Path', 'SYSTEMROOT', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'LANG', 'LC_ALL', 'LOCALAPPDATA', 'APPDATA', 'PATHEXT', 'COMSPEC'];

/** one file; a notebook has one chunk per code cell, a .py file has one chunk */
export interface PythonSource {
  path: string;
  chunks: string[];
}

export interface PythonResult {
  modules: ModuleIr[];
  /** files that were not read, with the reason */
  missing: { reason: 'no-python' | 'failed'; paths: string[] }[];
}

export async function readPython(sources: PythonSource[], opts: { signal: AbortSignal; timeoutMs: number }): Promise<PythonResult> {
  const result: PythonResult = { modules: [], missing: [] };
  if (!sources.length) return result;
  const exe = await detectPython();
  if (!exe) return { modules: [], missing: [{ reason: 'no-python', paths: sources.map((s) => s.path) }] };
  const failed: string[] = [];
  for (const batch of batches(sources)) {
    const modules = await runBatch(exe, batch, opts);
    if (modules) result.modules.push(...modules.map(normalise));
    else failed.push(...batch.map((s) => s.path));
  }
  if (failed.length) result.missing.push({ reason: 'failed', paths: failed });
  return result;
}

function batches(sources: PythonSource[]): PythonSource[][] {
  const out: PythonSource[][] = [];
  let size = Infinity;
  for (const s of sources) {
    const chars = s.chunks.reduce((a, c) => a + c.length, 0);
    if (size + chars > BATCH_CHARS) {
      out.push([]);
      size = 0;
    }
    out.at(-1)!.push(s);
    size += chars;
  }
  return out;
}

/** Null when the interpreter failed or took too long; cancelling throws. */
function runBatch(exe: PythonExe, batch: PythonSource[], opts: { signal: AbortSignal; timeoutMs: number }): Promise<Partial<ModuleIr>[] | null> {
  const env = Object.fromEntries(KEPT_ENV.flatMap((k) => (process.env[k] === undefined ? [] : [[k, process.env[k]]])));
  return new Promise((resolve, reject) => {
    const child = execFile(
      exe.command,
      [...exe.args, '-I', FACTS_SCRIPT],
      { cwd: os.tmpdir(), env, windowsHide: true, timeout: opts.timeoutMs, killSignal: 'SIGKILL', maxBuffer: MAX_OUTPUT_BYTES, signal: opts.signal, encoding: 'utf8' },
      (err, stdout) => {
        if (opts.signal.aborted) return reject(Object.assign(new Error('Analysis canceled'), { name: 'AbortError' }));
        if (err) return resolve(null);
        try {
          resolve(JSON.parse(stdout) as Partial<ModuleIr>[]);
        } catch {
          resolve(null);
        }
      },
    );
    child.stdin?.on('error', () => undefined); // the child ended early: reported through the callback
    child.stdin?.end(JSON.stringify(batch));
  });
}

/** a file Python could not parse comes back with only its path and the error */
function normalise(m: Partial<ModuleIr>): ModuleIr {
  return { language: 'python', error: null, imports: {}, exportsFrom: [], constants: {}, fields: {}, functions: [], calls: [], facts: emptyFactsIr(), ...m, path: m.path ?? '' };
}
