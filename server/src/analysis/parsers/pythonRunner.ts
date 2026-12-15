/**
 * Runs the parse-only Python extractor (python_extract.py) in a subprocess.
 *
 *  - The interpreter is started in isolated mode (`-I`: no user site-packages, no
 *    PYTHON* env vars, script dir / cwd not on sys.path) from the OS temp dir, with a
 *    minimal environment (no API keys / tokens are passed through).
 *  - Input is a JSON batch on stdin, output is JSON on stdout.
 *  - Every batch is bounded by `config.limits.parseTimeoutMs` and is killed on abort.
 *  - The extractor only calls `ast.parse`; analyzed code is never imported or executed.
 */
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { config } from '../../config.js';

export interface PythonExe {
  command: string;
  args: string[];
  version: string;
  /** how it was found, e.g. "python3", "py -3", "CODEATLAS_PYTHON" */
  label: string;
}

export const PYTHON_SCRIPT = fileURLToPath(new URL('./python_extract.py', import.meta.url));

let cached: Promise<PythonExe | null> | null = null;

/** Minimal environment for child interpreters: enough to start Python, nothing secret. */
function childEnv(): NodeJS.ProcessEnv {
  const keep = ['PATH', 'Path', 'SYSTEMROOT', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'LANG', 'LC_ALL', 'LOCALAPPDATA', 'APPDATA', 'PATHEXT', 'COMSPEC'];
  const env: NodeJS.ProcessEnv = {};
  for (const k of keep) if (process.env[k] !== undefined) env[k] = process.env[k];
  return env;
}

function probe(command: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      execFile(
        command,
        [...args, '-I', '-c', 'import sys; print("%d.%d.%d" % tuple(sys.version_info[:3]))'],
        { timeout: 10_000, windowsHide: true, cwd: os.tmpdir(), env: childEnv() },
        (err, stdout) => {
          if (err) return resolve(null);
          const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(stdout).trim());
          resolve(m ? m[0] : null);
        },
      );
    } catch {
      resolve(null);
    }
  });
}

function versionOk(v: string): boolean {
  const [maj, min] = v.split('.').map(Number);
  return maj > 3 || (maj === 3 && min >= 8);
}

/**
 * Find a usable Python >= 3.8: CODEATLAS_PYTHON, then `python3`, `python`, `py -3`.
 * The result (including "not found") is cached for the process lifetime.
 */
export function detectPython(): Promise<PythonExe | null> {
  cached ??= (async () => {
    const candidates: { command: string; args: string[]; label: string }[] = [];
    const configured = config.pythonExecutable.trim();
    if (configured) {
      if (existsSync(configured)) candidates.push({ command: configured, args: [], label: 'CODEATLAS_PYTHON' });
      else {
        const [cmd, ...rest] = configured.split(/\s+/);
        candidates.push({ command: cmd, args: rest, label: 'CODEATLAS_PYTHON' });
      }
    }
    candidates.push({ command: 'python3', args: [], label: 'python3' }, { command: 'python', args: [], label: 'python' }, { command: 'py', args: ['-3'], label: 'py -3' });
    for (const c of candidates) {
      const v = await probe(c.command, c.args);
      if (v && versionOk(v)) return { ...c, version: v };
    }
    return null;
  })();
  return cached;
}

/** Test hook: forget the cached interpreter. */
export function resetPythonCache(): void {
  cached = null;
}

export interface PyBatchItem {
  path: string;
  content: string;
}

export class PythonBatchError extends Error {
  constructor(
    message: string,
    readonly reason: 'timeout' | 'aborted' | 'crash' | 'output',
  ) {
    super(message);
  }
}

/** Run one extractor batch; resolves with the parsed JSON array (one entry per input item). */
export function runPythonBatch(exe: PythonExe, items: PyBatchItem[], opts: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<unknown[]> {
  const timeoutMs = opts.timeoutMs ?? config.limits.parseTimeoutMs;
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new PythonBatchError('aborted', 'aborted'));
    const child = spawn(exe.command, [...exe.args, '-I', PYTHON_SCRIPT], {
      cwd: os.tmpdir(),
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: childEnv(),
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const kill = () => {
      try {
        child.kill('SIGKILL');
      } catch {
        /* already gone */
      }
    };
    const timer = setTimeout(() => {
      kill();
      finish(() => reject(new PythonBatchError(`Python extractor timed out after ${timeoutMs} ms`, 'timeout')));
    }, timeoutMs);
    const onAbort = () => {
      kill();
      finish(() => reject(new PythonBatchError('aborted', 'aborted')));
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', (b: Buffer) => out.push(b));
    child.stderr.on('data', (b: Buffer) => {
      if (err.length < 64) err.push(b);
    });
    child.on('error', (e) => finish(() => reject(new PythonBatchError(`could not start Python: ${e.message}`, 'crash'))));
    child.on('close', (code) => {
      finish(() => {
        if (code !== 0) {
          const msg = Buffer.concat(err).toString('utf8').trim().split('\n').slice(-3).join(' ').slice(0, 300);
          return reject(new PythonBatchError(`Python extractor exited with code ${code}${msg ? `: ${msg}` : ''}`, 'crash'));
        }
        try {
          const parsed = JSON.parse(Buffer.concat(out).toString('utf8')) as unknown;
          if (!Array.isArray(parsed)) throw new Error('not an array');
          resolve(parsed);
        } catch (e) {
          reject(new PythonBatchError(`unreadable extractor output: ${(e as Error).message}`, 'output'));
        }
      });
    });
    child.stdin.on('error', () => {
      /* EPIPE when the child exits early: reported through 'close' */
    });
    child.stdin.end(Buffer.from(JSON.stringify(items), 'utf8'));
  });
}
