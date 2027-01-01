/**
 * What CodeAtlas stores is for the person who runs it: the database holds the API key and the GitHub token, and uploads
 * are stored as they are. On macOS and Linux new files can be read by every account on the computer unless it is said
 * otherwise. Windows has no such modes: there, access follows the folder that CodeAtlas is in.
 */
import fs from 'node:fs';

export const OWNER_ONLY_FILE = 0o600;
export const OWNER_ONLY_FOLDER = 0o700;

/** Takes a file or folder of an earlier version away from other accounts. Best effort: some disks have no permissions. */
export function closeToOthers(target: string): void {
  if (process.platform === 'win32') return;
  try {
    const { mode } = fs.statSync(target);
    if (mode & 0o077) fs.chmodSync(target, mode & 0o700);
  } catch {
    /* not there, or not possible on this disk */
  }
}
