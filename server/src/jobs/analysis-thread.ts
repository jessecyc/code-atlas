/**
 * Runs an analysis task away from the server's own thread. Only this side writes to the database.
 * The thread is started for one job and always ended by this side, whatever happened.
 */
import { createRequire } from 'node:module';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { config } from '../config.js';
import { runAnalysisTask, type AnalysisHost, type AnalysisOutcome, type AnalysisTask, type StoredProjects } from './analysis-task.js';
import { fromPlainError, tooLarge, type FromThread, type ThreadInput, type ToThread } from './messages.js';

/** Runs one task. Rejects when `signal` aborts; the host is not called any more after that. */
export type RunTask = (task: AnalysisTask, host: AnalysisHost, signal: AbortSignal) => Promise<AnalysisOutcome>;

const WORKER = new URL('./analysis-worker.ts', import.meta.url);
/** the server runs its TypeScript through tsx, and so does the thread */
const TSX = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
/** time to end a Python helper that is running; a thread that is busy calculating is ended without an answer */
const STOP_GRACE_MS = 100;

export function inThread(dbFile: string, memoryMb: number = config.analysisMemoryMb): RunTask {
  return (task, host, signal) =>
    new Promise((resolve, reject) => {
      const input: ThreadInput = { task, dbFile };
      const worker = new Worker(WORKER, { workerData: input, execArgv: ['--import', TSX], resourceLimits: { maxOldGenerationSizeMb: memoryMb } });
      const send = (message: ToThread) => worker.postMessage(message);
      /** decided by the first thing that ends the job, carried out once the thread is gone */
      let end: (() => void) | null = null;
      const endWith = (what: () => void) => {
        end ??= what;
        void worker.terminate();
      };
      const onAbort = () => {
        end ??= () => reject(stopped());
        send({ type: 'stop' });
        setTimeout(() => void worker.terminate(), STOP_GRACE_MS);
      };

      worker.on('message', (m: FromThread) => {
        if (end) return;
        receive(m).catch((err: unknown) => endWith(() => reject(err)));
      });
      const receive = async (m: FromThread): Promise<void> => {
        switch (m.type) {
          case 'report':
            return host.report(m.stage, m.message, m.progress);
          case 'source':
            return host.onSource(m.info);
          case 'files':
            await host.saveFiles(m.files);
            return send({ type: 'saved' });
          case 'piece':
            await host.savePiece(m.piece);
            return send({ type: 'saved' });
          case 'done':
            return endWith(() => resolve(m.outcome));
          case 'failed':
            return endWith(() => reject(fromPlainError(m.error)));
        }
      };
      worker.on('error', (err: NodeJS.ErrnoException) => endWith(() => reject(err.code === 'ERR_WORKER_OUT_OF_MEMORY' ? tooLarge({ mb: memoryMb, totalMb: os.totalmem() / 1024 ** 2 }) : err)));
      worker.on('exit', () => {
        signal.removeEventListener('abort', onAbort);
        (end ?? (() => reject(new Error('reading stopped without a result'))))();
      });
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    });
}

/** In the server's own thread: for tests that replace parts of the analysis. */
export function inProcess(store: StoredProjects): RunTask {
  return (task, host, signal) =>
    new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(stopped()), { once: true });
      const ifRunning = <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A): R => {
        if (signal.aborted) throw stopped();
        return fn(...args);
      };
      const guarded: AnalysisHost = {
        report: ifRunning((...args) => host.report(...args)),
        onSource: ifRunning((info) => host.onSource(info)),
        saveFiles: ifRunning((files) => host.saveFiles(files)),
        savePiece: ifRunning((piece) => host.savePiece(piece)),
      };
      runAnalysisTask(task, store, guarded, signal).then(resolve, reject);
    });
}

function stopped(): Error {
  return new Error('stopped');
}
