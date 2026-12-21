/**
 * The thread that reads projects. The server starts one per job (analysis-thread.ts), so reading a big project never
 * keeps the pages waiting, can be stopped at any moment, and takes only itself down when the memory runs out.
 */
import { once } from 'node:events';
import { parentPort, workerData } from 'node:worker_threads';
import { ProjectRepo } from '../db/index.js';
import { openReadOnly } from '../db/database.js';
import { runAnalysisTask, type AnalysisHost } from './analysis-task.js';
import { toPlainError, type FromThread, type ThreadInput, type ToThread } from './messages.js';

async function main(): Promise<void> {
  const server = parentPort;
  if (!server) throw new Error('analysis-worker.ts is started by the server, not by hand');
  const { task, dbFile } = workerData as ThreadInput;
  const stop = new AbortController();
  server.on('message', (m: ToThread) => {
    if (m.type === 'stop') stop.abort();
  });
  const tell = (message: FromThread) => server.postMessage(message);
  const handOver = async (message: FromThread) => {
    const saved = once(server, 'message');
    tell(message);
    await saved;
  };

  const db = openReadOnly(dbFile);
  let last: FromThread;
  try {
    const host: AnalysisHost = {
      report: (stage, message, progress) => tell({ type: 'report', stage, message, progress }),
      onSource: (info) => tell({ type: 'source', info }),
      saveFiles: (files) => handOver({ type: 'files', files }),
      savePiece: (piece) => handOver({ type: 'piece', piece }),
    };
    last = { type: 'done', outcome: await runAnalysisTask(task, new ProjectRepo(db), host, stop.signal) };
  } catch (err) {
    last = { type: 'failed', error: toPlainError(err) };
  } finally {
    db.close();
  }
  tell(last);
}

await main();
