/**
 * Explanations written by AI. A text belongs to the code it was written from (source_hash), not to a project version, so
 * it outlives re-reading, a model switch and AI being turned off. Only the user deletes it. An earlier CodeAtlas also kept
 * summaries here, in other slots: they are not shown, but counted and deleted with the rest.
 */
import type { Db, Row } from './database.js';
import { nowIso, num, parseJson, str } from './util.js';

const EXPLAIN = 'explain';
/** past answers that the estimated length of the next one is based on */
const AVERAGE_OVER = 20;

/** Identifies one stored text. */
export interface AiTextKey {
  /** what is explained */
  subjectId: string;
  /** language and hash of what the text was written from */
  sourceHash: string;
  promptVersion: number;
}
export interface AiTextInfo extends AiTextKey {
  analysisVersion: string;
  /** fingerprint of the project version it was written from */
  fingerprint: string;
  revisionNumber: number;
  model: string;
  createdAt: string;
}

function toInfo(r: Row): AiTextInfo {
  return {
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

export class AiRepo {
  constructor(private readonly db: Db) {}

  /** the explanations of one thing without their content, newest first */
  listExplanations(projectId: string, subjectId: string): AiTextInfo[] {
    return this.db
      .all(
        `SELECT subject_id, source_hash, prompt_version, analysis_version, fingerprint, revision_number, model, created_at
         FROM ai_content WHERE project_id = ? AND slot = ? AND subject_id = ? ORDER BY created_at DESC, rowid DESC`,
        projectId,
        EXPLAIN,
        subjectId,
      )
      .map(toInfo);
  }

  /** The form of an explanation is known to explain/stored.ts. */
  getExplanation(projectId: string, key: AiTextKey): unknown {
    const r = this.db.get<{ json: string }>(
      'SELECT json FROM ai_content WHERE project_id = ? AND slot = ? AND subject_id = ? AND source_hash = ? AND prompt_version = ?',
      projectId,
      EXPLAIN,
      key.subjectId,
      key.sourceHash,
      key.promptVersion,
    );
    return parseJson<unknown>(r?.json, null);
  }

  /**
   * Writing it again for the same code replaces the explanation; one written from other code stays. Returns when it was
   * written, as it is stored.
   */
  saveExplanation(projectId: string, info: Omit<AiTextInfo, 'createdAt'>, content: unknown): string {
    const createdAt = nowIso();
    this.db.run(
      `INSERT OR REPLACE INTO ai_content
         (project_id, slot, subject_id, source_hash, prompt_version, analysis_version, fingerprint, revision_number, model, json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      projectId,
      EXPLAIN,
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

  /** everything AI wrote about a project, except answers to questions */
  countTexts(projectId: string): number {
    return this.db.count('SELECT COUNT(*) AS n FROM ai_content WHERE project_id = ?', projectId);
  }

  /** Everything AI wrote about a project. It is noted that the user deleted it. */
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
