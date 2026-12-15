-- TaskBoard database schema (SQLite).
-- Applied on every server start by server/db/database.js, so every statement
-- must be idempotent (IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS tasks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT    NOT NULL,
  notes       TEXT    NOT NULL DEFAULT '',
  priority    TEXT    NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high')),
  completed   INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Append-only history of what happened to each task.
CREATE TABLE IF NOT EXISTS activity (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id     INTEGER NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
  action      TEXT    NOT NULL CHECK (action IN ('created', 'updated', 'completed', 'reopened')),
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Speeds up "activity for task X" lookups and the cascade on delete.
CREATE INDEX IF NOT EXISTS idx_activity_task_id ON activity (task_id);
