/** Learner profile, mastery, check attempts, learning paths, lesson progress, dismissed recommendations. */
import type { CheckAnswer, CheckResult, LearnerProfile, LearningPath, LessonProgress, MasteryRecord } from '@codeatlas/shared';
import type { Db } from './database.js';
import { WORKSPACE_ID } from './schema.js';
import { newId, nowIso, parseJson } from './util.js';

export function defaultProfile(): LearnerProfile {
  return {
    goals: [],
    globalDepth: 1,
    domainDepth: {},
    conceptDepth: {},
    projectDepth: {},
    familiarity: {},
    comfortWithCode: 'some',
    comfortWithMath: 'some',
    style: 'balanced',
    language: 'en',
    studyMinutesPerWeek: null,
    onboardingSkipped: false,
    onboardingCompleted: false,
    updatedAt: nowIso(),
  };
}

/**
 * Mastery record as stored: the contract record plus internal per-check evidence (structurally the
 * same as StoredMasteryRecord in learning/types.ts; kept here so the repository has no module dependency).
 */
export type StoredMasteryRecord = MasteryRecord & {
  evidence?: { firstTry: string[]; correct: string[]; missed: string[]; explainScore?: number };
  /** the user turned spaced review off for this subject (internal; the record shows nextReviewAt null) */
  reviewOff?: boolean;
};

/** Removes the internal evidence and flags so only contract fields leave the server. */
function publicRecord(rec: StoredMasteryRecord | null): MasteryRecord | null {
  if (!rec) return null;
  const { evidence: _evidence, reviewOff: _reviewOff, ...pub } = rec;
  return pub;
}

/** Project-specific subjects ("project:<pid>:...") belong to a project; concept subjects are general. */
export function masteryProjectId(subjectId: string, projectId: string): string | null {
  return subjectId.startsWith('project:') ? projectId : null;
}

export class LearningRepo {
  constructor(
    private readonly db: Db,
    private readonly ws: string = WORKSPACE_ID,
  ) {}

  // ------------------------------------------------------------------ profile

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

  // ------------------------------------------------------------------ mastery

  /** The record as clients see it (internal per-check evidence removed). */
  getMastery(subjectId: string): MasteryRecord | null {
    return publicRecord(this.getMasteryRecord(subjectId));
  }

  /** The stored record including its internal per-check evidence (for the mastery state machine only). */
  getMasteryRecord(subjectId: string): StoredMasteryRecord | null {
    const r = this.db.get<{ json: string }>('SELECT json FROM mastery WHERE workspace_id = ? AND subject_id = ?', this.ws, subjectId);
    return r ? parseJson<StoredMasteryRecord | null>(r.json, null) : null;
  }

  /** project-specific records for the project + all general (concept) records (internal evidence removed) */
  masteryForProject(projectId: string): MasteryRecord[] {
    return this.db
      .all<{ json: string }>(
        'SELECT json FROM mastery WHERE workspace_id = ? AND (project_id = ? OR project_id IS NULL) ORDER BY updated_at DESC',
        this.ws,
        projectId,
      )
      .map((r) => publicRecord(parseJson<StoredMasteryRecord | null>(r.json, null)))
      .filter((m): m is MasteryRecord => m !== null);
  }

  /** Stores the record with its evidence; returns the client-visible record. */
  saveMastery(rec: StoredMasteryRecord): MasteryRecord {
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
    return publicRecord(rec)!;
  }

  // ------------------------------------------------------------------ attempts

  recordAttempt(input: {
    projectId: string;
    revisionId: string | null;
    checkId: string;
    subjectId: string;
    answer: CheckAnswer;
    result: CheckResult;
  }): string {
    const id = newId('att');
    this.db.run(
      `INSERT INTO attempts (id, workspace_id, project_id, revision_id, check_id, subject_id, answer_json, result_json, correct, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      this.ws,
      input.projectId,
      input.revisionId,
      input.checkId,
      input.subjectId,
      JSON.stringify(input.answer),
      JSON.stringify(input.result),
      input.result.correct === null ? null : input.result.correct ? 1 : 0,
      nowIso(),
    );
    return id;
  }

  countAttempts(projectId: string): number {
    return this.db.count('SELECT COUNT(*) AS n FROM attempts WHERE workspace_id = ? AND project_id = ?', this.ws, projectId);
  }

  // ------------------------------------------------------------------ learning paths

  listPaths(projectId: string): LearningPath[] {
    return this.db
      .all<{ json: string }>(
        'SELECT json FROM learning_paths WHERE workspace_id = ? AND project_id = ? ORDER BY created_at DESC',
        this.ws,
        projectId,
      )
      .map((r) => parseJson<LearningPath | null>(r.json, null))
      .filter((p): p is LearningPath => p !== null);
  }

  getPath(projectId: string, pathId: string): LearningPath | null {
    const r = this.db.get<{ json: string }>(
      'SELECT json FROM learning_paths WHERE workspace_id = ? AND project_id = ? AND id = ?',
      this.ws,
      projectId,
      pathId,
    );
    return r ? parseJson<LearningPath | null>(r.json, null) : null;
  }

  savePath(path: LearningPath): LearningPath {
    const now = nowIso();
    this.db.run(
      `INSERT INTO learning_paths (project_id, id, workspace_id, revision_id, json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(project_id, id) DO UPDATE SET revision_id = excluded.revision_id, json = excluded.json, updated_at = excluded.updated_at`,
      path.projectId,
      path.id,
      this.ws,
      path.revisionId,
      JSON.stringify(path),
      path.createdAt || now,
      now,
    );
    return path;
  }

  listLessonProgress(projectId: string): LessonProgress[] {
    return this.db
      .all<{ path_id: string; lesson_id: string; status: string; updated_at: string }>(
        'SELECT path_id, lesson_id, status, updated_at FROM lesson_progress WHERE workspace_id = ? AND project_id = ? ORDER BY updated_at DESC',
        this.ws,
        projectId,
      )
      .map((r) => ({ pathId: r.path_id, lessonId: r.lesson_id, status: r.status as LessonProgress['status'], updatedAt: r.updated_at }));
  }

  setLessonProgress(projectId: string, p: Omit<LessonProgress, 'updatedAt'>): LessonProgress {
    const updatedAt = nowIso();
    this.db.run(
      `INSERT INTO lesson_progress (project_id, path_id, lesson_id, workspace_id, status, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(project_id, path_id, lesson_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`,
      projectId,
      p.pathId,
      p.lessonId,
      this.ws,
      p.status,
      updatedAt,
    );
    return { ...p, updatedAt };
  }

  // ------------------------------------------------------------------ recommendations

  dismissRecommendation(recId: string, projectId: string | null): void {
    this.db.run(
      `INSERT INTO dismissed_recommendations (workspace_id, rec_id, project_id, dismissed_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(workspace_id, rec_id) DO NOTHING`,
      this.ws,
      recId,
      projectId,
      nowIso(),
    );
  }

  dismissedIds(): Set<string> {
    return new Set(
      this.db.all<{ rec_id: string }>('SELECT rec_id FROM dismissed_recommendations WHERE workspace_id = ?', this.ws).map((r) => r.rec_id),
    );
  }
}
