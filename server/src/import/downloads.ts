/** The folders that repositories are downloaded to. They live for one import; its content has not been checked for secrets yet. */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/** the number of the process is part of the name, so that a later start can tell which ones nobody uses any more */
const NAME = /^codeatlas-gh-(\d+)-/;

export const newDownloadFolder = (): Promise<string> => fs.mkdtemp(path.join(os.tmpdir(), `codeatlas-gh-${process.pid}-`));

/** Downloads that were left behind because the computer or CodeAtlas was switched off in the middle of an import. */
export async function removeOldDownloads(): Promise<void> {
  const names = await fs.readdir(os.tmpdir()).catch(() => []);
  for (const name of names) {
    const pid = Number(NAME.exec(name)?.[1]);
    if (pid && pid !== process.pid && !isRunning(pid)) await fs.rm(path.join(os.tmpdir(), name), { recursive: true, force: true }).catch(() => undefined);
  }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0); // sends nothing, only asks
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}
