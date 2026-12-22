/** How texts are written for the reader, and what an earlier CodeAtlas kept about what they learned. */
import type { LearnerProfile } from '@codeatlas/shared';
import type { Db } from './database.js';
import { WORKSPACE_ID } from './schema.js';
import { nowIso, parseJson } from './util.js';

export function defaultProfile(): LearnerProfile {
  return {
    globalDepth: 1,
    projectDepth: {},
    style: 'balanced',
    language: 'en',
    updatedAt: nowIso(),
  };
}

/** A topic of an earlier CodeAtlas. No page shows it any more; the ones that belong to a project are deleted with it. */
export interface MasteryRow {
  subjectId: string;
  /** null for general topics */
  projectId: string | null;
  state: string;
  updatedAt: string;
}

export class LearningRepo {
  constructor(
    private readonly db: Db,
    private readonly ws: string = WORKSPACE_ID,
  ) {}

  getProfile(): LearnerProfile {
    const r = this.db.get<{ json: string }>('SELECT json FROM profile WHERE workspace_id = ?', this.ws);
    const base = defaultProfile();
    return r ? { ...base, ...parseJson<Partial<LearnerProfile>>(r.json, {}) } : base;
  }

  saveProfile(p: LearnerProfile): LearnerProfile {
    const saved = { ...p, updatedAt: nowIso() };
    this.db.run(
      `INSERT INTO profile (workspace_id, json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(workspace_id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`,
      this.ws,
      JSON.stringify(saved),
      saved.updatedAt,
    );
    return saved;
  }

  getMastery(subjectId: string): MasteryRow | null {
    const r = this.db.get<{ json: string }>('SELECT json FROM mastery WHERE workspace_id = ? AND subject_id = ?', this.ws, subjectId);
    return r ? parseJson<MasteryRow | null>(r.json, null) : null;
  }

  saveMastery(rec: MasteryRow): void {
    this.db.run(
      `INSERT INTO mastery (workspace_id, subject_id, project_id, state, json, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id, subject_id) DO UPDATE SET project_id = excluded.project_id, state = excluded.state, json = excluded.json, updated_at = excluded.updated_at`,
      this.ws,
      rec.subjectId,
      rec.projectId,
      rec.state,
      JSON.stringify(rec),
      rec.updatedAt || nowIso(),
    );
  }
}
