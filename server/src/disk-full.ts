/** A full disk is the one storage problem that the reader can solve, so it gets words of its own. */
const SQLITE_FULL = 13;

export const DISK_FULL = { code: 'disk_full', message: 'There is no room left on the disk where CodeAtlas keeps your projects.', recovery: 'Make some room, then try again. Nothing that was there before is lost.' };

export function isDiskFull(err: unknown): boolean {
  const { code, errcode, message } = (err ?? {}) as { code?: unknown; errcode?: unknown; message?: unknown };
  return code === 'ENOSPC' || errcode === SQLITE_FULL || (typeof message === 'string' && /database or disk is full|ENOSPC/.test(message)); // the message is all that comes back from the thread
}
