/**
 * Thin synchronous wrapper over node:sqlite (DatabaseSync): statement cache,
 * nested transactions via savepoints, and PRAGMA user_version migrations.
 */
import fs from 'node:fs';
import path from 'node:path';
import { setImmediate as otherRequests } from 'node:timers/promises';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { OWNER_ONLY_FILE, OWNER_ONLY_FOLDER, closeToOthers } from '../private-files.js';
import { MIGRATIONS } from './schema.js';

/** rows with large content that are deleted in one go */
const ROWS_PER_STEP = 10;

export type SqlParam = null | number | bigint | string | Uint8Array;
export type Row = Record<string, unknown>;

export class Db {
  readonly raw: DatabaseSync;
  readonly file: string;
  private readonly stmts = new Map<string, StatementSync>();
  private txDepth = 0;
  private closed = false;

  constructor(file: string, opts: { readOnly?: boolean } = {}) {
    this.file = file;
    this.raw = new DatabaseSync(file, { enableForeignKeyConstraints: true, timeout: 5000, readOnly: opts.readOnly ?? false });
    if (opts.readOnly) return;
    if (file !== ':memory:') this.raw.exec('PRAGMA journal_mode = WAL');
    this.raw.exec('PRAGMA foreign_keys = ON');
    // overwrite deleted content so project deletion does not leave readable source in free pages
    this.raw.exec('PRAGMA secure_delete = ON');
    this.raw.exec('PRAGMA synchronous = NORMAL');
  }

  private stmt(sql: string): StatementSync {
    let s = this.stmts.get(sql);
    if (!s) {
      s = this.raw.prepare(sql);
      this.stmts.set(sql, s);
    }
    return s;
  }

  get<T = Row>(sql: string, ...params: SqlParam[]): T | undefined {
    return this.stmt(sql).get(...params) as T | undefined;
  }

  all<T = Row>(sql: string, ...params: SqlParam[]): T[] {
    return this.stmt(sql).all(...params) as T[];
  }

  run(sql: string, ...params: SqlParam[]): { changes: number } {
    const r = this.stmt(sql).run(...params);
    return { changes: Number(r.changes) };
  }

  /** count helper: SELECT COUNT(*) AS n ... */
  count(sql: string, ...params: SqlParam[]): number {
    const r = this.get<{ n: number | bigint }>(sql, ...params);
    return r ? Number(r.n) : 0;
  }

  exec(sql: string): void {
    this.raw.exec(sql);
  }

  /** Run fn in a transaction (savepoint when nested). fn must be synchronous. */
  tx<T>(fn: () => T): T {
    const depth = this.txDepth;
    const sp = `sp_${depth}`;
    this.raw.exec(depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`);
    this.txDepth = depth + 1;
    try {
      const out = fn();
      this.raw.exec(depth === 0 ? 'COMMIT' : `RELEASE ${sp}`);
      this.txDepth = depth;
      return out;
    } catch (err) {
      this.txDepth = depth; // COMMIT itself can fail, for example when the disk is full
      try {
        this.raw.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
      } catch {
        /* ignore rollback failure; original error is more useful */
      }
      throw err;
    }
  }

  /**
   * Deletes rows with large content a few at a time, so that other requests are answered in between: deleted content is
   * overwritten (see secure_delete), which takes a second or more for a big project.
   */
  async deleteInSteps(table: 'files' | 'analysis_parts', where: string, ...params: SqlParam[]): Promise<void> {
    const sql = `DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE ${where} LIMIT ${ROWS_PER_STEP})`;
    while (this.run(sql, ...params).changes === ROWS_PER_STEP) await otherRequests();
  }

  get userVersion(): number {
    const r = this.get<{ user_version: number }>('PRAGMA user_version');
    return r ? Number(r.user_version) : 0;
  }

  /** Flush the WAL into the main file (used after deletions so removed data does not linger in the WAL). */
  checkpoint(): void {
    if (this.file === ':memory:') return;
    try {
      this.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } catch {
      /* best effort */
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.stmts.clear();
    try {
      this.raw.close();
    } catch {
      /* already closed */
    }
  }

  get isOpen(): boolean {
    return !this.closed;
  }

  /** A complete copy of the database as it is now, in a new or empty file. */
  copyTo(file: string): void {
    this.raw.prepare('VACUUM INTO ?').run(file);
  }
}

/** "codeatlas.before-format-6.db", or "codeatlas.before-format-6-2.db" when that name is taken */
const UPGRADE_COPY = /^codeatlas\.before-format-(\d+)(?:-(\d+))?\.db$/;

/** Copies of the database that were made before an upgrade, in the order they were made. */
export function upgradeCopies(dataDir: string): string[] {
  if (dataDir === ':memory:') return [];
  let names: string[];
  try {
    names = fs.readdirSync(dataDir);
  } catch {
    return [];
  }
  return names
    .flatMap((name) => {
      const m = UPGRADE_COPY.exec(name);
      return m ? [{ name, format: Number(m[1]), n: Number(m[2] ?? 1) }] : [];
    })
    .sort((a, b) => a.format - b.format || a.n - b.n)
    .map(({ name }) => path.join(dataDir, name));
}

/** A name next to the database that is not taken; an earlier copy is never overwritten. */
function freeCopyName(dataDir: string, format: number): string {
  for (let n = 1; ; n++) {
    const file = path.join(dataDir, `codeatlas.before-format-${format}${n === 1 ? '' : `-${n}`}.db`);
    if (!fs.existsSync(file)) return file;
  }
}

/**
 * Takes the API key and the GitHub token out of a copy: a key that is removed or replaced in Settings must not live on
 * there. The time of the file stays as it was, because it tells which projects the copy can hold (services/deletion.ts).
 */
function removeSecrets(copy: string): void {
  const { atime, mtime } = fs.statSync(copy);
  const db = new DatabaseSync(copy);
  try {
    if (!db.prepare('SELECT 1 FROM secrets LIMIT 1').get()) return;
    db.exec('PRAGMA secure_delete = ON'); // overwritten, not only marked as free
    db.exec('DELETE FROM secrets');
  } finally {
    db.close();
  }
  fs.utimesSync(copy, atime, mtime);
}

/**
 * Before the first change to a database of an earlier format: a copy next to it, so that going back is possible. It holds
 * everything but the saved keys.
 * When the copy cannot be written, nothing is changed and CodeAtlas does not start.
 */
function copyBeforeUpgrade(db: Db, dataDir: string, to: number): string {
  const file = freeCopyName(dataDir, to);
  try {
    fs.closeSync(fs.openSync(file, 'wx', OWNER_ONLY_FILE)); // the copy is written into this file and keeps its permissions
    db.copyTo(file);
    removeSecrets(file);
  } catch (err) {
    fs.rmSync(file, { force: true });
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(
      `CodeAtlas has to upgrade its database (${db.file}) to format ${to}, and first makes a copy of it. The copy could not be written to ${file}: ${reason}. ` +
        'Nothing was changed. Make room on the disk or let CodeAtlas write to that folder, then start CodeAtlas again.',
    );
  }
  return file;
}

/** Apply pending migrations. Returns the resulting schema version. */
export function migrate(db: Db, migrations: string[] = MIGRATIONS): number {
  const current = db.userVersion;
  if (current > migrations.length) {
    throw new Error(
      `Database schema version ${current} is newer than this CodeAtlas build supports (${migrations.length}). Upgrade CodeAtlas or use a different data directory.`,
    );
  }
  for (let v = current; v < migrations.length; v++) {
    db.tx(() => {
      db.exec(migrations[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
  return db.userVersion;
}

export interface OpenOptions {
  /** told once, where the copy is that was made before the database was upgraded */
  onUpgradeCopy?: (copy: { file: string; from: number; to: number }) => void;
  /** told for each earlier copy that may still hold a saved key, because it could not be changed */
  onCopyKeepsKeys?: (file: string) => void;
}

/** Files of earlier versions: other accounts on the computer could read them, and copies held the saved keys. */
function secureEarlierFiles(dataDir: string, file: string, onCopyKeepsKeys: OpenOptions['onCopyKeepsKeys']): void {
  for (const f of [file, `${file}-wal`, `${file}-shm`]) closeToOthers(f);
  for (const copy of upgradeCopies(dataDir)) {
    closeToOthers(copy);
    try {
      removeSecrets(copy);
    } catch {
      onCopyKeepsKeys?.(copy);
    }
  }
}

/** A new database file that only its owner can read. SQLite gives the files it adds (-wal, -shm) the same permissions. */
function createForOwner(file: string): void {
  try {
    fs.closeSync(fs.openSync(file, 'wx', OWNER_ONLY_FILE));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err; // it is there already
  }
}

/**
 * Open (creating if needed) <dataDir>/codeatlas.db, or an in-memory DB for ':memory:'. A database of an earlier format is
 * copied before it is upgraded (see copyBeforeUpgrade).
 */
export function openDatabase(dataDir: string, opts: OpenOptions = {}): Db {
  let file = ':memory:';
  if (dataDir !== ':memory:') {
    fs.mkdirSync(dataDir, { recursive: true, mode: OWNER_ONLY_FOLDER });
    file = path.join(dataDir, 'codeatlas.db');
    createForOwner(file);
    secureEarlierFiles(dataDir, file, opts.onCopyKeepsKeys);
  }
  const db = new Db(file);
  try {
    const from = db.userVersion;
    const to = MIGRATIONS.length;
    if (file !== ':memory:' && from >= 1 && from < to) {
      const copy = copyBeforeUpgrade(db, dataDir, to);
      opts.onUpgradeCopy?.({ file: copy, from, to });
    }
    migrate(db);
  } catch (err) {
    db.close();
    throw err;
  }
  return db;
}

/** A second connection that only reads, for the thread that reads projects. It cannot hold up the server's own writes. */
export function openReadOnly(file: string): Db {
  return new Db(file, { readOnly: true });
}
