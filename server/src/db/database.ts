/**
 * Thin synchronous wrapper over node:sqlite (DatabaseSync): statement cache,
 * nested transactions via savepoints, and PRAGMA user_version migrations.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { MIGRATIONS } from './schema.js';

export type SqlParam = null | number | bigint | string | Uint8Array;
export type Row = Record<string, unknown>;

export class Db {
  readonly raw: DatabaseSync;
  readonly file: string;
  private readonly stmts = new Map<string, StatementSync>();
  private txDepth = 0;
  private closed = false;

  constructor(file: string) {
    this.file = file;
    this.raw = new DatabaseSync(file, { enableForeignKeyConstraints: true, timeout: 5000 });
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
    this.txDepth++;
    try {
      const out = fn();
      this.txDepth--;
      this.raw.exec(depth === 0 ? 'COMMIT' : `RELEASE ${sp}`);
      return out;
    } catch (err) {
      this.txDepth--;
      try {
        this.raw.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
      } catch {
        /* ignore rollback failure; original error is more useful */
      }
      throw err;
    }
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

/** Open (creating if needed) <dataDir>/codeatlas.db, or an in-memory DB for ':memory:'. */
export function openDatabase(dataDir: string): Db {
  let file = ':memory:';
  if (dataDir !== ':memory:') {
    fs.mkdirSync(dataDir, { recursive: true });
    file = path.join(dataDir, 'codeatlas.db');
  }
  const db = new Db(file);
  migrate(db);
  return db;
}
