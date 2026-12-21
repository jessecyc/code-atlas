/**
 * AI-written text and the runs that write it. Text belongs to the code it was written from (source_hash), not to a
 * project version, so it outlives re-reading, a model switch and AI being turned off. Only the user deletes it.
 */
import type { AiContentBySlot, AiRun, AiSlotKind } from '@codeatlas/shared';
import type { Db, Row } from './database.js';
import { newId, nowIso, num, parseJson, str, strOrNull } from './util.js';

/** runs kept per project: enough to know which texts failed last */
const KEEP_RUNS = 20;
/** past answers that the estimated length of the next one is based on */
const AVERAGE_OVER = 20;

/** What is kept: the texts of the pages, and explanations somebody asked for (their form is known to explain/stored.ts). */
interface StoredContent extends AiContentBySlot {
  explain: unknown;
}
export type StoredKind = keyof StoredContent;

const INFO_COLUMNS = 'slot, subject_id, source_hash, prompt_version, analysis_version, fingerprint, revision_number, model, created_at';

/** Identifies one stored text. */
export interface AiContentKey<K extends StoredKind = AiSlotKind> {
  slot: K;
  /** '' for the project, else box id or door id, or what is explained */
  subjectId: string;
  /** language and hash of what the text was written from */
  sourceHash: string;
  promptVersion: number;
}
export interface AiContentInfo<K extends StoredKind = AiSlotKind> extends AiContentKey<K> {
  analysisVersion: string;
  /** fingerprint of the project version it was written from */
  fingerprint: string;
  revisionNumber: number;
  model: string;
  createdAt: string;
}

export interface AiRunItem {
  slot: AiSlotKind;
  subjectId: string;
  revisionId: string;
  sourceHash: string;
  status: 'waiting' | 'writing' | 'done' | 'failed';
  error?: { code: string; message: string; recovery: string };
}
export interface AiRunRow {
  id: string;
  projectId: string;
  revisionId: string;
  trigger: 'analysis' | 'allowed' | 'opened' | 'user';
  status: AiRun['status'];
  items: AiRunItem[];
  costUsd: number;
  stop: AiRun['stop'];
}

function toContentInfo<K extends StoredKind>(r: Row): AiContentInfo<K> {
  return {
    slot: str(r.slot) as K,
    subjectId: str(r.subject_id),
    sourceHash: str(r.source_hash),
    promptVersion: num(r.prompt_version),
    analysisVersion: str(r.analysis_version),
    fingerprint: str(r.fingerprint),
    revisionNumber: num(r.revision_number),
    model: str(r.model),
    createdAt: str(r.created_at),
  };
}

function toRun(r: Row): AiRunRow {
  const code = strOrNull(r.stop_code);
  return {
    id: str(r.id),
    projectId: str(r.project_id),
    revisionId: str(r.revision_id),
    trigger: str(r.trigger) as AiRunRow['trigger'],
    status: str(r.status) as AiRunRow['status'],
    items: parseJson<AiRunItem[]>(r.items_json, []),
    costUsd: num(r.cost_usd),
    stop: code === null ? null : { code, message: str(r.stop_message) },
  };
}

export function publicRun(run: AiRunRow): AiRun {
  const count = (status: AiRunItem['status']) => run.items.filter((i) => i.status === status).length;
  return { id: run.id, status: run.status, done: count('done'), failed: count('failed'), total: run.items.length, costUsd: run.costUsd, stop: run.stop };
}

export class AiRepo {
  constructor(private readonly db: Db) {}

  // ------------------------------------------------------------------ text

  /** every text of the pages without its content, newest first */
  listContent(projectId: string): AiContentInfo[] {
    return this.db.all(`SELECT ${INFO_COLUMNS} FROM ai_content WHERE project_id = ? AND slot <> 'explain' ORDER BY created_at DESC, rowid DESC`, projectId).map(toContentInfo<AiSlotKind>);
  }

  /** the explanations of one thing without their content, newest first */
  listExplanations(projectId: string, subjectId: string): AiContentInfo<'explain'>[] {
    return this.db
      .all(`SELECT ${INFO_COLUMNS} FROM ai_content WHERE project_id = ? AND slot = 'explain' AND subject_id = ? ORDER BY created_at DESC, rowid DESC`, projectId, subjectId)
      .map(toContentInfo<'explain'>);
  }

  getContent<K extends StoredKind>(projectId: string, key: AiContentKey<K>): StoredContent[K] | null {
    const r = this.db.get<{ json: string }>(
      'SELECT json FROM ai_content WHERE project_id = ? AND slot = ? AND subject_id = ? AND source_hash = ? AND prompt_version = ?',
      projectId,
      key.slot,
      key.subjectId,
      key.sourceHash,
      key.promptVersion,
    );
    return parseJson<StoredContent[K] | null>(r?.json, null);
  }

  hasContent(projectId: string, slot: AiSlotKind, subjectId: string): boolean {
    return this.db.count('SELECT COUNT(*) AS n FROM ai_content WHERE project_id = ? AND slot = ? AND subject_id = ?', projectId, slot, subjectId) > 0;
  }

  /** "Write again" for the same code replaces the text; text written from other code stays. */
  /** returns when it was written, as it is stored */
  saveContent<K extends StoredKind>(projectId: string, info: Omit<AiContentInfo<K>, 'createdAt'>, content: StoredContent[K]): string {
    const createdAt = nowIso();
    this.db.run(
      `INSERT OR REPLACE INTO ai_content
         (project_id, slot, subject_id, source_hash, prompt_version, analysis_version, fingerprint, revision_number, model, json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      projectId,
      info.slot,
      info.subjectId,
      info.sourceHash,
      info.promptVersion,
      info.analysisVersion,
      info.fingerprint,
      info.revisionNumber,
      info.model,
      JSON.stringify(content),
      createdAt,
    );
    return createdAt;
  }

  /** Everything AI wrote about a project. It is noted that the user deleted it, so that nothing comes back by itself. */
  deleteContent(projectId: string): number {
    return this.db.tx(() => {
      this.db.run('UPDATE projects SET ai_texts_deleted_at = ? WHERE id = ?', nowIso(), projectId);
      return this.db.run('DELETE FROM ai_content WHERE project_id = ?', projectId).changes;
    });
  }

  /** the user deleted what AI wrote about this project at some time */
  textsWereDeleted(projectId: string): boolean {
    return this.db.get<{ at: string | null }>('SELECT ai_texts_deleted_at AS at FROM projects WHERE id = ?', projectId)?.at != null;
  }

  // ------------------------------------------------------------------ runs

  createRun(input: Pick<AiRunRow, 'projectId' | 'revisionId' | 'trigger' | 'items'>): AiRunRow {
    const id = newId('run');
    this.db.run(
      "INSERT INTO ai_runs (id, project_id, revision_id, trigger, status, items_json, created_at) VALUES (?, ?, ?, ?, 'queued', ?, ?)",
      id,
      input.projectId,
      input.revisionId,
      input.trigger,
      JSON.stringify(input.items),
      nowIso(),
    );
    this.db.run(
      `DELETE FROM ai_runs WHERE project_id = ? AND id NOT IN
         (SELECT id FROM ai_runs WHERE project_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ${KEEP_RUNS})`,
      input.projectId,
      input.projectId,
    );
    return { ...input, id, status: 'queued', costUsd: 0, stop: null };
  }

  saveRun(run: AiRunRow): void {
    const over = run.status !== 'queued' && run.status !== 'running';
    this.db.run(
      'UPDATE ai_runs SET status = ?, items_json = ?, cost_usd = ?, stop_code = ?, stop_message = ?, finished_at = ? WHERE id = ?',
      run.status,
      JSON.stringify(run.items),
      run.costUsd,
      run.stop?.code ?? null,
      run.stop?.message ?? null,
      over ? nowIso() : null,
      run.id,
    );
  }

  getRun(projectId: string, runId: string): AiRunRow | null {
    const r = this.db.get('SELECT * FROM ai_runs WHERE id = ? AND project_id = ?', runId, projectId);
    return r ? toRun(r) : null;
  }

  /** newest first */
  listRuns(projectId: string): AiRunRow[] {
    return this.db.all('SELECT * FROM ai_runs WHERE project_id = ? ORDER BY created_at DESC, rowid DESC', projectId).map(toRun);
  }

  /** runs that were cut off when the server went away without stopping them */
  unfinishedRuns(): AiRunRow[] {
    return this.db.all("SELECT * FROM ai_runs WHERE status IN ('queued', 'running')").map(toRun);
  }

  // ------------------------------------------------------------------ what past answers cost

  /** average length of the latest answers of one kind from one model; null without any */
  averageOutputTokens(purpose: string, model: string): number | null {
    const r = this.db.get<{ avg: number | null }>(
      'SELECT AVG(output_tokens) AS avg FROM (SELECT output_tokens FROM ai_usage WHERE purpose = ? AND model = ? ORDER BY id DESC LIMIT ?)',
      purpose,
      model,
      AVERAGE_OVER,
    );
    return r?.avg == null ? null : Number(r.avg);
  }
}
