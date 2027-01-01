/**
 * Conversations and their answers, and what the user kept with an earlier CodeAtlas: saved places, notes, reports of
 * mistakes and own names for parts. No page shows those any more, but they stay and still follow the parts they are about.
 */
import type { Answer, AskScope, NavTarget } from '@codeatlas/shared';
import type { Db, Row } from './database.js';
import { WORKSPACE_ID } from './schema.js';
import { newId, nowIso, parseJson, str } from './util.js';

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

  // ------------------------------------------------------------------ what was kept with an earlier CodeAtlas

  createNote(input: { projectId: string; revisionId: string; target: NavTarget | null; body: string }): string {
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
    return id;
  }

  /** every part, connection and path that the user's saved places, notes, reports and own names point at */
  savedTargets(projectId: string): NavTarget[] {
    const rows = this.db.all<{ target: string | null }>(
      `SELECT target_json AS target FROM bookmarks WHERE workspace_id = ? AND project_id = ?
       UNION SELECT target_json FROM notes WHERE workspace_id = ? AND project_id = ?
       UNION SELECT target_json FROM feedback WHERE workspace_id = ? AND project_id = ?`,
      ...[this.ws, projectId, this.ws, projectId, this.ws, projectId],
    );
    const targets = rows.flatMap((r) => parseJson<NavTarget | null>(r.target, null) ?? []);
    const named = this.db
      .all<{ node_id: string }>('SELECT node_id FROM node_aliases WHERE workspace_id = ? AND project_id = ?', this.ws, projectId)
      .map((r): NavTarget => ({ type: 'node', nodeId: r.node_id }));
    return [...targets, ...named].filter((t) => t.type === 'node' || t.type === 'edge' || t.type === 'flow');
  }

  /** Points them at the new id. Addresses of saved places follow, so that they open what was saved. */
  followMoved(projectId: string, moved: { from: NavTarget; to: NavTarget }[]): void {
    this.db.tx(() => {
      for (const { from, to } of moved) {
        const [was, now] = [JSON.stringify(from), JSON.stringify(to)];
        for (const b of this.db.all<{ id: string; url: string }>('SELECT id, url FROM bookmarks WHERE workspace_id = ? AND project_id = ? AND target_json = ?', this.ws, projectId, was)) {
          this.db.run('UPDATE bookmarks SET target_json = ?, url = ? WHERE id = ?', now, movedAddress(b.url, from, to), b.id);
        }
        for (const table of ['notes', 'feedback']) {
          this.db.run(`UPDATE ${table} SET target_json = ? WHERE workspace_id = ? AND project_id = ? AND target_json = ?`, now, this.ws, projectId, was);
        }
        // a name that was given to the new part already wins
        if (from.type === 'node' && to.type === 'node' && from.lens === undefined) {
          this.db.run('UPDATE OR IGNORE node_aliases SET node_id = ? WHERE workspace_id = ? AND project_id = ? AND node_id = ?', to.nodeId, this.ws, projectId, from.nodeId);
        }
      }
    });
  }
}

/** The address of a saved place with the ids of the part it shows now. */
function movedAddress(address: string, from: NavTarget, to: NavTarget): string {
  const url = new URL(address, 'http://local');
  const rename = (was: string, now: string | undefined) => {
    url.pathname = url.pathname.split('/').map((part) => (decodeURIComponent(part) === was ? encodeURIComponent(now ?? was) : part)).join('/');
    for (const [key, value] of [...url.searchParams]) {
      if (value !== was) continue;
      if (now === undefined) url.searchParams.delete(key);
      else url.searchParams.set(key, now);
    }
  };
  if (from.type === 'node' && to.type === 'node') rename(from.nodeId, to.nodeId);
  if (from.type === 'edge' && to.type === 'edge') rename(from.edgeId, to.edgeId);
  if (from.type === 'flow' && to.type === 'flow') {
    if (from.stepId) rename(from.stepId, to.stepId);
    rename(from.flowId, to.flowId);
  }
  return `${url.pathname}${url.search}${url.hash}`;
}
