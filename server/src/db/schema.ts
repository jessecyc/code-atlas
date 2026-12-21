/**
 * SQLite schema migrations, applied in order and tracked with PRAGMA user_version.
 * Append new migrations; never edit a released one.
 *
 * Isolation rule: every project-scoped row carries project_id; queries for project data
 * always verify the project belongs to the caller's workspace first (single local workspace 'local').
 */

export const WORKSPACE_ID = 'local';

export const MIGRATIONS: string[] = [
  // ---------------------------------------------------------------- v1
  `
  CREATE TABLE workspaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  INSERT INTO workspaces (id, name, created_at) VALUES ('local', 'Local workspace', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    name TEXT NOT NULL,
    source_json TEXT NOT NULL,
    status TEXT NOT NULL,
    active_revision_id TEXT,
    latest_job_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_opened_at TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    is_demo INTEGER NOT NULL DEFAULT 0,
    ignore_patterns_json TEXT NOT NULL DEFAULT '[]',
    ai_consent INTEGER NOT NULL DEFAULT 0,
    stack_summary_json TEXT NOT NULL DEFAULT '[]',
    last_view TEXT
  );
  CREATE INDEX idx_projects_ws ON projects(workspace_id, updated_at);

  CREATE TABLE revisions (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    number INTEGER NOT NULL,
    label TEXT NOT NULL,
    commit_sha TEXT,
    ref TEXT,
    fingerprint TEXT NOT NULL DEFAULT '',
    imported_at TEXT NOT NULL,
    analysis_version TEXT NOT NULL,
    status TEXT NOT NULL,
    outcome TEXT,
    is_active INTEGER NOT NULL DEFAULT 0,
    file_count INTEGER NOT NULL DEFAULT 0,
    source_link_base TEXT,
    concept_ids_json TEXT NOT NULL DEFAULT '[]',
    UNIQUE (project_id, number)
  );
  CREATE INDEX idx_revisions_project ON revisions(project_id);

  CREATE TABLE files (
    revision_id TEXT NOT NULL REFERENCES revisions(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL,
    path TEXT NOT NULL,
    content TEXT,
    PRIMARY KEY (revision_id, path)
  );
  CREATE INDEX idx_files_project ON files(project_id);

  CREATE TABLE analyses (
    revision_id TEXT PRIMARY KEY REFERENCES revisions(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL,
    analysis_version TEXT NOT NULL,
    bundle BLOB NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_analyses_project ON analyses(project_id);

  CREATE TABLE jobs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    revision_id TEXT,
    kind TEXT NOT NULL,
    params_json TEXT NOT NULL,
    status TEXT NOT NULL,
    stage TEXT NOT NULL,
    stages_done_json TEXT NOT NULL DEFAULT '[]',
    progress_json TEXT,
    message TEXT NOT NULL DEFAULT '',
    started_at TEXT NOT NULL,
    finished_at TEXT,
    error TEXT,
    issues_json TEXT NOT NULL DEFAULT '[]',
    cancel_requested INTEGER NOT NULL DEFAULT 0,
    provenance_json TEXT NOT NULL DEFAULT '{}',
    retry_of TEXT
  );
  CREATE INDEX idx_jobs_project ON jobs(project_id, started_at);

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE secrets (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE profile (
    workspace_id TEXT PRIMARY KEY,
    json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE mastery (
    workspace_id TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    state TEXT NOT NULL,
    json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, subject_id)
  );
  CREATE INDEX idx_mastery_project ON mastery(project_id);

  CREATE TABLE attempts (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    revision_id TEXT,
    check_id TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    answer_json TEXT NOT NULL,
    result_json TEXT NOT NULL,
    correct INTEGER,
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_attempts_project ON attempts(project_id);

  CREATE TABLE learning_paths (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    revision_id TEXT,
    json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (project_id, id)
  );

  CREATE TABLE lesson_progress (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    path_id TEXT NOT NULL,
    lesson_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    status TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (project_id, path_id, lesson_id),
    FOREIGN KEY (project_id, path_id) REFERENCES learning_paths(project_id, id) ON DELETE CASCADE
  );

  CREATE TABLE bookmarks (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    revision_id TEXT NOT NULL,
    label TEXT NOT NULL,
    target_json TEXT NOT NULL,
    url TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_bookmarks_project ON bookmarks(project_id);

  CREATE TABLE notes (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    revision_id TEXT NOT NULL,
    target_json TEXT,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX idx_notes_project ON notes(project_id);

  CREATE TABLE feedback (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    revision_id TEXT NOT NULL,
    target_json TEXT,
    kind TEXT NOT NULL,
    message TEXT NOT NULL,
    source_pointer_json TEXT,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_feedback_project ON feedback(project_id);

  CREATE TABLE conversations (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    revision_id TEXT NOT NULL,
    title TEXT NOT NULL,
    scope_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX idx_conversations_project ON conversations(project_id, updated_at);

  CREATE TABLE answers (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    revision_id TEXT NOT NULL,
    json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_answers_conversation ON answers(conversation_id, created_at);

  CREATE TABLE explanation_cache (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    revision_id TEXT NOT NULL REFERENCES revisions(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (project_id, revision_id, key)
  );

  CREATE TABLE ai_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id TEXT NOT NULL,
    project_id TEXT,
    purpose TEXT NOT NULL,
    model TEXT NOT NULL,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0,
    cache_hit INTEGER NOT NULL DEFAULT 0,
    at TEXT NOT NULL,
    month TEXT NOT NULL
  );
  CREATE INDEX idx_ai_usage_month ON ai_usage(workspace_id, month);

  CREATE TABLE dismissed_recommendations (
    workspace_id TEXT NOT NULL,
    rec_id TEXT NOT NULL,
    project_id TEXT,
    dismissed_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, rec_id)
  );

  CREATE TABLE events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    project_id TEXT,
    duration_ms INTEGER,
    code TEXT,
    at TEXT NOT NULL
  );
  CREATE INDEX idx_events_name ON events(name, at);
  `,
  // ---------------------------------------------------------------- v2
  // User aliases for architecture nodes (BRD FR-06 P1): a display name chosen by the user. Keyed by the
  // stable node id, NOT by revision, so an alias survives refreshes. A user annotation, never a generated fact.
  `
  CREATE TABLE node_aliases (
    workspace_id TEXT NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    node_id TEXT NOT NULL,
    alias TEXT NOT NULL,
    note TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (project_id, node_id)
  );
  CREATE INDEX idx_node_aliases_ws ON node_aliases(workspace_id, project_id);
  `,
  // ---------------------------------------------------------------- v3
  // AI-written text lives apart from the analysis: it belongs to the code it was written from (source_hash), not to a
  // project version, so reading the project again never throws away text that was paid for. Large results are stored in
  // parts. "Partial" is no longer a status of its own for old results: they are read again by analysis version 2.
  `
  CREATE TABLE ai_content (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    slot TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    source_hash TEXT NOT NULL,
    prompt_version INTEGER NOT NULL,
    analysis_version TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    revision_number INTEGER NOT NULL,
    model TEXT NOT NULL,
    json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (project_id, slot, subject_id, source_hash, prompt_version)
  );
  CREATE INDEX idx_ai_content_subject ON ai_content(project_id, slot, subject_id, created_at);

  CREATE TABLE ai_runs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    revision_id TEXT NOT NULL,
    trigger TEXT NOT NULL,
    status TEXT NOT NULL,
    items_json TEXT NOT NULL,
    cost_usd REAL NOT NULL DEFAULT 0,
    stop_code TEXT,
    stop_message TEXT,
    created_at TEXT NOT NULL,
    finished_at TEXT
  );
  CREATE INDEX idx_ai_runs_project ON ai_runs(project_id, created_at);

  CREATE TABLE analysis_parts (
    revision_id TEXT NOT NULL REFERENCES revisions(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    part TEXT NOT NULL,
    seq INTEGER NOT NULL,
    data BLOB NOT NULL,
    PRIMARY KEY (revision_id, part, seq)
  );

  UPDATE projects SET status = 'ready' WHERE status = 'partial';
  UPDATE revisions SET status = 'ready' WHERE status = 'partial';
  UPDATE revisions SET outcome = 'ready' WHERE outcome = 'partial';
  UPDATE jobs SET status = 'ready' WHERE status = 'partial';
  `,
  // ---------------------------------------------------------------- v4
  // Text of a file that is skipped now (an ignore rule was added) stays, set aside: never shown, searched or sent, but
  // back as soon as the rule is gone. Reading a project again must not lose what cannot be fetched a second time.
  `
  ALTER TABLE files ADD COLUMN set_aside INTEGER NOT NULL DEFAULT 0;
  `,
  // ---------------------------------------------------------------- v5
  // Explanations that were put together without AI are gone; those written by AI are in ai_content. Suggestions and
  // learning paths are gone too: what pointed to a lesson now points to the whole project, and a saved place keeps its
  // address, which opens the Learn page.
  `
  DROP TABLE explanation_cache;
  DROP TABLE dismissed_recommendations;
  UPDATE bookmarks SET target_json = '{"type":"home"}' WHERE CASE WHEN json_valid(target_json) THEN json_extract(target_json, '$.type') END = 'lesson';
  UPDATE notes SET target_json = NULL WHERE CASE WHEN json_valid(target_json) THEN json_extract(target_json, '$.type') END = 'lesson';
  UPDATE feedback SET target_json = NULL WHERE CASE WHEN json_valid(target_json) THEN json_extract(target_json, '$.type') END = 'lesson';
  UPDATE conversations SET scope_json = '{"type":"project"}' WHERE CASE WHEN json_valid(scope_json) THEN json_extract(scope_json, '$.type') END = 'lesson';
  `,
  // ---------------------------------------------------------------- v6
  // When the user deleted what AI wrote about a project, the summary is never written again by itself. Before, this was
  // read from the last runs, which are not kept for ever; a summary that was written once and is gone now was deleted.
  `
  ALTER TABLE projects ADD COLUMN ai_texts_deleted_at TEXT;
  UPDATE projects SET ai_texts_deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE NOT EXISTS (SELECT 1 FROM ai_content c WHERE c.project_id = projects.id AND c.slot = 'project')
    AND EXISTS (
      SELECT 1 FROM ai_runs r, json_each(CASE WHEN json_valid(r.items_json) THEN r.items_json ELSE '[]' END) i
      WHERE r.project_id = projects.id AND i.type = 'object'
        AND CASE WHEN i.type = 'object' THEN json_extract(i.value, '$.slot') = 'project' AND json_extract(i.value, '$.status') = 'done' END
    );
  `,
];
