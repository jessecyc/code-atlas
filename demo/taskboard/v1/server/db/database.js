/**
 * Opens the SQLite database with better-sqlite3 and applies db/schema.sql.
 *
 * better-sqlite3 is synchronous: each query blocks until SQLite returns. That
 * keeps the code simple and is fast enough for a small single-process app.
 * The connection is opened once, when this module is first imported.
 */
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { config } from '../config.js';

function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const connection = new Database(dbPath);
  // Write-ahead logging lets readers continue while a write is in progress.
  connection.pragma('journal_mode = WAL');
  // SQLite only enforces FOREIGN KEY constraints when this is switched on per connection.
  connection.pragma('foreign_keys = ON');
  // Every statement in schema.sql is idempotent (IF NOT EXISTS), so this is safe on each start.
  connection.exec(fs.readFileSync(config.schemaPath, 'utf8'));
  return connection;
}

export const db = openDatabase(config.dbPath);
