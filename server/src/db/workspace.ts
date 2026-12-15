/** Personal workspace data: bookmarks, notes, feedback, node aliases, conversations/answers, explanation cache. */
import type { Answer, AskScope, Bookmark, Feedback, NavTarget, NodeAlias, Note } from '@codeatlas/shared';
import type { Db, Row } from './database.js';
import { WORKSPACE_ID } from './schema.js';
import { newId, nowIso, parseJson, str, strOrNull } from './util.js';

/** upper bound of aliases kept per project (keeps the table and every response bounded) */
export const ALIAS_LIMIT_PER_PROJECT = 2000;

export interface ConversationRow {
  id: string;
  projectId: string;
  revisionId: string;
  title: string;
  scope: AskScope;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

/** max cached explanations kept per project (oldest evicted) */
const CACHE_LIMIT_PER_PROJECT = 2000;

function toBookmark(r: Row): Bookmark {
  return {
    id: str(r.id),
    projectId: str(r.project_id),
    revisionId: str(r.revision_id),
    label: str(r.label),
    target: parseJson<NavTarget>(r.target_json, { type: 'home' }),
    url: str(r.url),
    createdAt: str(r.created_at),
  };
}

function toNote(r: Row): Note {
  return {
    id: str(r.id),
    projectId: str(r.project_id),
    revisionId: str(r.revision_id),
    target: parseJson<NavTarget | null>(r.target_json, null),
    body: str(r.body),
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
    author: 'user',
  };
}

function toFeedback(r: Row): Feedback {
  return {
    id: str(r.id),
    projectId: str(r.project_id),
    revisionId: str(r.revision_id),
    target: parseJson<NavTarget | null>(r.target_json, null),
    kind: str(r.kind) as Feedback['kind'],
    message: str(r.message),
    sourcePointer: parseJson<Feedback['sourcePointer']>(r.source_pointer_json, null),
    status: str(r.status) as Feedback['status'],
    createdAt: str(r.created_at),
  };
}

function toAlias(r: Row): NodeAlias {
  return {
    projectId: str(r.project_id),
    nodeId: str(r.node_id),
    alias: str(r.alias),
    note: strOrNull(r.note),
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
    author: 'user',
  };
}

function toConversation(r: Row): ConversationRow {
  return {
    id: str(r.id),
    projectId: str(r.project_id),
    revisionId: str(r.revision_id),
    title: str(r.title),
    scope: parseJson<AskScope>(r.scope_json, { type: 'project' }),
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
    messageCount: Number(r.message_count ?? 0),
  };
}

export class WorkspaceRepo {
  constructor(
    private readonly db: Db,
    private readonly ws: string = WORKSPACE_ID,
  ) {}

  // ------------------------------------------------------------------ bookmarks

  listBookmarks(projectId: string): Bookmark[] {
    return this.db
      .all('SELECT * FROM bookmarks WHERE workspace_id = ? AND project_id = ? ORDER BY created_at DESC', this.ws, projectId)
      .map(toBookmark);
  }

  createBookmark(input: Omit<Bookmark, 'id' | 'createdAt' | 'stale'>): Bookmark {
    const id = newId('bm');
    const createdAt = nowIso();
    this.db.run(
      'INSERT INTO bookmarks (id, workspace_id, project_id, revision_id, label, target_json, url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      id,
      this.ws,
      input.projectId,
      input.revisionId,
      input.label,
      JSON.stringify(input.target),
      input.url,
      createdAt,
    );
    return { ...input, id, createdAt };
  }

  deleteBookmark(projectId: string, id: string): boolean {
    return this.db.run('DELETE FROM bookmarks WHERE id = ? AND project_id = ? AND workspace_id = ?', id, projectId, this.ws).changes > 0;
  }

  // ------------------------------------------------------------------ notes

  listNotes(projectId: string): Note[] {
    return this.db
      .all('SELECT * FROM notes WHERE workspace_id = ? AND project_id = ? ORDER BY updated_at DESC', this.ws, projectId)
      .map(toNote);
  }

  getNote(projectId: string, id: string): Note | null {
    const r = this.db.get('SELECT * FROM notes WHERE id = ? AND project_id = ? AND workspace_id = ?', id, projectId, this.ws);
    return r ? toNote(r) : null;
  }

  createNote(input: { projectId: string; revisionId: string; target: NavTarget | null; body: string }): Note {
    const id = newId('note');
    const now = nowIso();
    this.db.run(
      'INSERT INTO notes (id, workspace_id, project_id, revision_id, target_json, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      id,
      this.ws,
      input.projectId,
      input.revisionId,
      input.target ? JSON.stringify(input.target) : null,
      input.body,
      now,
      now,
    );
    return this.getNote(input.projectId, id)!;
  }

  updateNote(projectId: string, id: string, patch: { body?: string; target?: NavTarget | null }): Note | null {
    const existing = this.getNote(projectId, id);
    if (!existing) return null;
    const body = patch.body ?? existing.body;
    const target = patch.target === undefined ? existing.target : patch.target;
    this.db.run(
      'UPDATE notes SET body = ?, target_json = ?, updated_at = ? WHERE id = ? AND project_id = ? AND workspace_id = ?',
      body,
      target ? JSON.stringify(target) : null,
      nowIso(),
      id,
      projectId,
      this.ws,
    );
    return this.getNote(projectId, id);
  }

  deleteNote(projectId: string, id: string): boolean {
    return this.db.run('DELETE FROM notes WHERE id = ? AND project_id = ? AND workspace_id = ?', id, projectId, this.ws).changes > 0;
  }

  // ------------------------------------------------------------------ feedback

  listFeedback(projectId: string): Feedback[] {
    return this.db
      .all('SELECT * FROM feedback WHERE workspace_id = ? AND project_id = ? ORDER BY created_at DESC', this.ws, projectId)
      .map(toFeedback);
  }

  createFeedback(input: Omit<Feedback, 'id' | 'createdAt' | 'status'>): Feedback {
    const id = newId('fb');
    const createdAt = nowIso();
    this.db.run(
      `INSERT INTO feedback (id, workspace_id, project_id, revision_id, target_json, kind, message, source_pointer_json, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
      id,
      this.ws,
      input.projectId,
      input.revisionId,
      input.target ? JSON.stringify(input.target) : null,
      input.kind,
      input.message,
      input.sourcePointer ? JSON.stringify(input.sourcePointer) : null,
      createdAt,
    );
    return { ...input, id, createdAt, status: 'open' };
  }

  // ------------------------------------------------------------------ node aliases (user annotations)

  listAliases(projectId: string): NodeAlias[] {
    return this.db
      .all('SELECT * FROM node_aliases WHERE workspace_id = ? AND project_id = ? ORDER BY alias COLLATE NOCASE ASC, node_id ASC', this.ws, projectId)
      .map(toAlias);
  }

  getAlias(projectId: string, nodeId: string): NodeAlias | null {
    const r = this.db.get('SELECT * FROM node_aliases WHERE workspace_id = ? AND project_id = ? AND node_id = ?', this.ws, projectId, nodeId);
    return r ? toAlias(r) : null;
  }

  countAliases(projectId: string): number {
    return this.db.count('SELECT COUNT(*) AS n FROM node_aliases WHERE workspace_id = ? AND project_id = ?', this.ws, projectId);
  }

  /** create or replace the alias of one node; `created` tells whether it is new */
  upsertAlias(projectId: string, nodeId: string, alias: string, note: string | null): { alias: NodeAlias; created: boolean } {
    const now = nowIso();
    return this.db.tx(() => {
      const existing = this.getAlias(projectId, nodeId);
      if (existing) {
        this.db.run(
          'UPDATE node_aliases SET alias = ?, note = ?, updated_at = ? WHERE workspace_id = ? AND project_id = ? AND node_id = ?',
          alias,
          note,
          now,
          this.ws,
          projectId,
          nodeId,
        );
      } else {
        this.db.run(
          'INSERT INTO node_aliases (workspace_id, project_id, node_id, alias, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          this.ws,
          projectId,
          nodeId,
          alias,
          note,
          now,
          now,
        );
      }
      return { alias: this.getAlias(projectId, nodeId)!, created: !existing };
    });
  }

  deleteAlias(projectId: string, nodeId: string): boolean {
    return this.db.run('DELETE FROM node_aliases WHERE workspace_id = ? AND project_id = ? AND node_id = ?', this.ws, projectId, nodeId).changes > 0;
  }

  // ------------------------------------------------------------------ conversations

  listConversations(projectId: string): ConversationRow[] {
    return this.db
      .all(
        `SELECT c.*, (SELECT COUNT(*) FROM answers a WHERE a.conversation_id = c.id) AS message_count
         FROM conversations c WHERE c.workspace_id = ? AND c.project_id = ? ORDER BY c.updated_at DESC`,
        this.ws,
        projectId,
      )
      .map(toConversation);
  }

  getConversation(projectId: string, id: string): ConversationRow | null {
    const r = this.db.get(
      `SELECT c.*, (SELECT COUNT(*) FROM answers a WHERE a.conversation_id = c.id) AS message_count
       FROM conversations c WHERE c.id = ? AND c.project_id = ? AND c.workspace_id = ?`,
      id,
      projectId,
      this.ws,
    );
    return r ? toConversation(r) : null;
  }

  createConversation(input: { projectId: string; revisionId: string; title: string; scope: AskScope }): ConversationRow {
    const id = newId('conv');
    const now = nowIso();
    this.db.run(
      'INSERT INTO conversations (id, workspace_id, project_id, revision_id, title, scope_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      id,
      this.ws,
      input.projectId,
      input.revisionId,
      input.title,
      JSON.stringify(input.scope),
      now,
      now,
    );
    return this.getConversation(input.projectId, id)!;
  }

  addAnswer(projectId: string, conversationId: string, answer: Answer): void {
    const now = nowIso();
    this.db.tx(() => {
      this.db.run(
        'INSERT INTO answers (id, conversation_id, project_id, revision_id, json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        answer.id || newId('ans'),
        conversationId,
        projectId,
        answer.revisionId,
        JSON.stringify(answer),
        now,
      );
      this.db.run('UPDATE conversations SET updated_at = ? WHERE id = ? AND project_id = ?', now, conversationId, projectId);
    });
  }

  listAnswers(projectId: string, conversationId: string): Answer[] {
    return this.db
      .all<{ json: string }>(
        'SELECT json FROM answers WHERE conversation_id = ? AND project_id = ? ORDER BY created_at ASC, rowid ASC',
        conversationId,
        projectId,
      )
      .map((r) => parseJson<Answer | null>(r.json, null))
      .filter((a): a is Answer => a !== null);
  }

  // ------------------------------------------------------------------ explanation cache

  cacheGet(projectId: string, revisionId: string, key: string): unknown | undefined {
    const r = this.db.get<{ json: string }>(
      'SELECT json FROM explanation_cache WHERE project_id = ? AND revision_id = ? AND key = ?',
      projectId,
      revisionId,
      key,
    );
    if (!r) return undefined;
    return parseJson<unknown>(r.json, undefined);
  }

  cacheSet(projectId: string, revisionId: string, key: string, value: unknown): void {
    let json: string;
    try {
      json = JSON.stringify(value);
    } catch {
      return;
    }
    if (json === undefined) return;
    this.db.run(
      `INSERT INTO explanation_cache (project_id, revision_id, key, json, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(project_id, revision_id, key) DO UPDATE SET json = excluded.json, created_at = excluded.created_at`,
      projectId,
      revisionId,
      key,
      json,
      nowIso(),
    );
    const n = this.db.count('SELECT COUNT(*) AS n FROM explanation_cache WHERE project_id = ?', projectId);
    if (n > CACHE_LIMIT_PER_PROJECT) {
      this.db.run(
        `DELETE FROM explanation_cache WHERE rowid IN (
           SELECT rowid FROM explanation_cache WHERE project_id = ? ORDER BY created_at ASC LIMIT ?)`,
        projectId,
        n - CACHE_LIMIT_PER_PROJECT,
      );
    }
  }

  clearCacheForRevision(projectId: string, revisionId: string): number {
    return this.db.run('DELETE FROM explanation_cache WHERE project_id = ? AND revision_id = ?', projectId, revisionId).changes;
  }
}
