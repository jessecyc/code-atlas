/**
 * Projects, revisions, stored (redacted) file contents and analysis bundles.
 * Every read is scoped to the workspace; revision reads also require the owning project id.
 */
import zlib from 'node:zlib';
import type { AnalysisBundle, AnalysisStatus, Project, ProjectSource, Revision } from '@codeatlas/shared';
import { ANALYSIS_VERSION } from '@codeatlas/shared';
import type { Db, Row } from './database.js';
import { WORKSPACE_ID } from './schema.js';
import { bool, newId, nowIso, num, parseJson, str, strOrNull } from './util.js';

export interface NewProject {
  id?: string;
  name: string;
  source: ProjectSource;
  isDemo: boolean;
  ignorePatterns: string[];
  aiConsent: boolean;
  status: AnalysisStatus;
}

export interface ProjectPatch {
  name?: string;
  archived?: boolean;
  ignorePatterns?: string[];
  aiConsent?: boolean;
  lastView?: string | null;
  status?: AnalysisStatus;
  activeRevisionId?: string | null;
  latestJobId?: string | null;
  stackSummary?: string[];
  source?: ProjectSource;
  lastOpenedAt?: string | null;
}

export interface RevisionPatch {
  label?: string;
  commitSha?: string | null;
  ref?: string | null;
  fingerprint?: string;
  status?: AnalysisStatus;
  outcome?: 'ready' | 'partial' | null;
  isActive?: boolean;
  fileCount?: number;
  sourceLinkBase?: string | null;
  analysisVersion?: string;
  conceptIds?: string[];
}

export interface RevisionRow extends Revision {
  outcome: 'ready' | 'partial' | null;
  conceptIds: string[];
}

function toProject(r: Row, learningProgress: number): Project {
  return {
    id: str(r.id),
    workspaceId: str(r.workspace_id),
    name: str(r.name),
    source: parseJson<ProjectSource>(r.source_json, { kind: 'demo' }),
    status: str(r.status) as AnalysisStatus,
    activeRevisionId: strOrNull(r.active_revision_id),
    latestJobId: strOrNull(r.latest_job_id),
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
    lastOpenedAt: strOrNull(r.last_opened_at),
    archived: bool(r.archived),
    isDemo: bool(r.is_demo),
    ignorePatterns: parseJson<string[]>(r.ignore_patterns_json, []),
    aiConsent: bool(r.ai_consent),
    stackSummary: parseJson<string[]>(r.stack_summary_json, []),
    learningProgress,
    lastView: strOrNull(r.last_view),
  };
}

function toRevision(r: Row): RevisionRow {
  return {
    id: str(r.id),
    projectId: str(r.project_id),
    number: num(r.number),
    label: str(r.label),
    commitSha: strOrNull(r.commit_sha),
    ref: strOrNull(r.ref),
    fingerprint: str(r.fingerprint),
    importedAt: str(r.imported_at),
    analysisVersion: str(r.analysis_version),
    status: str(r.status) as AnalysisStatus,
    isActive: bool(r.is_active),
    fileCount: num(r.file_count),
    sourceLinkBase: strOrNull(r.source_link_base),
    outcome: (strOrNull(r.outcome) as RevisionRow['outcome']) ?? null,
    conceptIds: parseJson<string[]>(r.concept_ids_json, []),
  };
}

/** strip server-internal fields before sending a revision to the client */
export function publicRevision(r: RevisionRow | Revision): Revision {
  const { outcome: _o, conceptIds: _c, ...rest } = r as RevisionRow;
  return rest;
}

const PROJECT_COLUMNS: Record<keyof ProjectPatch, string> = {
  name: 'name',
  archived: 'archived',
  ignorePatterns: 'ignore_patterns_json',
  aiConsent: 'ai_consent',
  lastView: 'last_view',
  status: 'status',
  activeRevisionId: 'active_revision_id',
  latestJobId: 'latest_job_id',
  stackSummary: 'stack_summary_json',
  source: 'source_json',
  lastOpenedAt: 'last_opened_at',
};

const REVISION_COLUMNS: Record<keyof RevisionPatch, string> = {
  label: 'label',
  commitSha: 'commit_sha',
  ref: 'ref',
  fingerprint: 'fingerprint',
  status: 'status',
  outcome: 'outcome',
  isActive: 'is_active',
  fileCount: 'file_count',
  sourceLinkBase: 'source_link_base',
  analysisVersion: 'analysis_version',
  conceptIds: 'concept_ids_json',
};

function sqlValue(v: unknown): null | number | string {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number' || typeof v === 'string') return v;
  return JSON.stringify(v);
}

export class ProjectRepo {
  constructor(
    private readonly db: Db,
    private readonly ws: string = WORKSPACE_ID,
  ) {}

  // ------------------------------------------------------------------ projects

  list(opts: { archived?: boolean } = {}): Project[] {
    const rows =
      opts.archived === undefined
        ? this.db.all('SELECT * FROM projects WHERE workspace_id = ? ORDER BY COALESCE(last_opened_at, updated_at) DESC', this.ws)
        : this.db.all(
            'SELECT * FROM projects WHERE workspace_id = ? AND archived = ? ORDER BY COALESCE(last_opened_at, updated_at) DESC',
            this.ws,
            opts.archived ? 1 : 0,
          );
    return rows.map((r) => toProject(r, this.learningProgress(str(r.id), str(r.active_revision_id))));
  }

  get(id: string): Project | null {
    const r = this.db.get('SELECT * FROM projects WHERE id = ? AND workspace_id = ?', id, this.ws);
    return r ? toProject(r, this.learningProgress(id, str(r.active_revision_id))) : null;
  }

  exists(id: string): boolean {
    return this.db.count('SELECT COUNT(*) AS n FROM projects WHERE id = ? AND workspace_id = ?', id, this.ws) > 0;
  }

  create(p: NewProject): Project {
    const id = p.id ?? newId('prj');
    const now = nowIso();
    this.db.run(
      `INSERT INTO projects (id, workspace_id, name, source_json, status, created_at, updated_at, archived, is_demo, ignore_patterns_json, ai_consent, stack_summary_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, '[]')`,
      id,
      this.ws,
      p.name,
      JSON.stringify(p.source),
      p.status,
      now,
      now,
      p.isDemo ? 1 : 0,
      JSON.stringify(p.ignorePatterns),
      p.aiConsent ? 1 : 0,
    );
    return this.get(id)!;
  }

  update(id: string, patch: ProjectPatch, opts: { touch?: boolean } = {}): Project | null {
    const sets: string[] = [];
    const vals: (string | number | null)[] = [];
    for (const [k, col] of Object.entries(PROJECT_COLUMNS) as [keyof ProjectPatch, string][]) {
      if (patch[k] === undefined) continue;
      sets.push(`${col} = ?`);
      vals.push(sqlValue(patch[k]));
    }
    if (opts.touch !== false) {
      sets.push('updated_at = ?');
      vals.push(nowIso());
    }
    if (sets.length) {
      this.db.run(`UPDATE projects SET ${sets.join(', ')} WHERE id = ? AND workspace_id = ?`, ...vals, id, this.ws);
    }
    return this.get(id);
  }

  /** demonstrated / tracked over project-specific mastery and general concepts relevant to the active revision */
  learningProgress(projectId: string, activeRevisionId: string | null | undefined): number {
    const rows = this.db.all<{ subject_id: string; project_id: string | null; state: string }>(
      'SELECT subject_id, project_id, state FROM mastery WHERE workspace_id = ? AND (project_id = ? OR project_id IS NULL)',
      this.ws,
      projectId,
    );
    if (!rows.length) return 0;
    let conceptIds = new Set<string>();
    if (activeRevisionId) {
      const r = this.db.get<{ concept_ids_json: string }>(
        'SELECT concept_ids_json FROM revisions WHERE id = ? AND project_id = ?',
        activeRevisionId,
        projectId,
      );
      conceptIds = new Set(parseJson<string[]>(r?.concept_ids_json, []));
    }
    const tracked = rows.filter((r) => r.project_id === projectId || conceptIds.has(r.subject_id));
    if (!tracked.length) return 0;
    const demonstrated = tracked.filter((r) => r.state === 'demonstrated').length;
    return Math.round((demonstrated / tracked.length) * 1000) / 1000;
  }

  /** Removes the project row; FK cascades remove dependent rows. Caller handles counting/limitations. */
  deleteRow(id: string): boolean {
    return this.db.run('DELETE FROM projects WHERE id = ? AND workspace_id = ?', id, this.ws).changes > 0;
  }

  // ------------------------------------------------------------------ revisions

  listRevisions(projectId: string): RevisionRow[] {
    return this.db
      .all(
        `SELECT r.* FROM revisions r JOIN projects p ON p.id = r.project_id
         WHERE r.project_id = ? AND p.workspace_id = ? ORDER BY r.number DESC`,
        projectId,
        this.ws,
      )
      .map(toRevision);
  }

  getRevision(projectId: string, revisionId: string): RevisionRow | null {
    const r = this.db.get(
      `SELECT r.* FROM revisions r JOIN projects p ON p.id = r.project_id
       WHERE r.id = ? AND r.project_id = ? AND p.workspace_id = ?`,
      revisionId,
      projectId,
      this.ws,
    );
    return r ? toRevision(r) : null;
  }

  nextRevisionNumber(projectId: string): number {
    const r = this.db.get<{ n: number | null }>('SELECT MAX(number) AS n FROM revisions WHERE project_id = ?', projectId);
    return (r?.n ? Number(r.n) : 0) + 1;
  }

  createRevision(input: { projectId: string; label: string; ref: string | null; status: AnalysisStatus }): RevisionRow {
    const id = newId('rev');
    const number = this.nextRevisionNumber(input.projectId);
    this.db.run(
      `INSERT INTO revisions (id, project_id, number, label, ref, imported_at, analysis_version, status, is_active, file_count)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`,
      id,
      input.projectId,
      number,
      input.label,
      input.ref,
      nowIso(),
      ANALYSIS_VERSION,
      input.status,
    );
    return this.getRevision(input.projectId, id)!;
  }

  updateRevision(projectId: string, revisionId: string, patch: RevisionPatch): RevisionRow | null {
    const sets: string[] = [];
    const vals: (string | number | null)[] = [];
    for (const [k, col] of Object.entries(REVISION_COLUMNS) as [keyof RevisionPatch, string][]) {
      if (patch[k] === undefined) continue;
      sets.push(`${col} = ?`);
      vals.push(sqlValue(patch[k]));
    }
    if (sets.length) {
      this.db.run(`UPDATE revisions SET ${sets.join(', ')} WHERE id = ? AND project_id = ?`, ...vals, revisionId, projectId);
    }
    return this.getRevision(projectId, revisionId);
  }

  /** Make one revision active: others become inactive and 'stale'. */
  setActiveRevision(projectId: string, revisionId: string): void {
    this.db.run(
      `UPDATE revisions SET is_active = 0, status = CASE WHEN outcome IS NOT NULL THEN 'stale' ELSE status END
       WHERE project_id = ? AND id <> ?`,
      projectId,
      revisionId,
    );
    this.db.run(
      `UPDATE revisions SET is_active = 1, status = COALESCE(outcome, status) WHERE project_id = ? AND id = ?`,
      projectId,
      revisionId,
    );
  }

  deleteRevisionRow(projectId: string, revisionId: string): boolean {
    return this.db.run('DELETE FROM revisions WHERE id = ? AND project_id = ?', revisionId, projectId).changes > 0;
  }

  // ------------------------------------------------------------------ files

  saveFiles(projectId: string, revisionId: string, contents: Map<string, string>): number {
    this.db.run('DELETE FROM files WHERE revision_id = ? AND project_id = ?', revisionId, projectId);
    let n = 0;
    for (const [p, text] of contents) {
      this.db.run('INSERT INTO files (revision_id, project_id, path, content) VALUES (?, ?, ?, ?)', revisionId, projectId, p, text);
      n++;
    }
    return n;
  }

  /** null when no content is stored for the path (excluded, binary, skipped) */
  getFileContent(projectId: string, revisionId: string, filePath: string): string | null {
    const r = this.db.get<{ content: string | null }>(
      'SELECT content FROM files WHERE revision_id = ? AND project_id = ? AND path = ?',
      revisionId,
      projectId,
      filePath,
    );
    return r?.content ?? null;
  }

  allFileContents(projectId: string, revisionId: string): Map<string, string> {
    const rows = this.db.all<{ path: string; content: string | null }>(
      'SELECT path, content FROM files WHERE revision_id = ? AND project_id = ?',
      revisionId,
      projectId,
    );
    const m = new Map<string, string>();
    for (const r of rows) if (r.content !== null) m.set(r.path, r.content);
    return m;
  }

  // ------------------------------------------------------------------ analyses

  saveAnalysis(projectId: string, revisionId: string, bundle: AnalysisBundle): void {
    const blob = zlib.gzipSync(Buffer.from(JSON.stringify(bundle), 'utf8'));
    this.db.run(
      `INSERT INTO analyses (revision_id, project_id, analysis_version, bundle, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(revision_id) DO UPDATE SET analysis_version = excluded.analysis_version, bundle = excluded.bundle, created_at = excluded.created_at`,
      revisionId,
      projectId,
      bundle.analysisVersion ?? ANALYSIS_VERSION,
      blob,
      nowIso(),
    );
  }

  loadAnalysis(projectId: string, revisionId: string): AnalysisBundle | null {
    const r = this.db.get<{ bundle: Uint8Array }>(
      'SELECT bundle FROM analyses WHERE revision_id = ? AND project_id = ?',
      revisionId,
      projectId,
    );
    if (!r) return null;
    const json = zlib.gunzipSync(Buffer.from(r.bundle)).toString('utf8');
    return JSON.parse(json) as AnalysisBundle;
  }

  hasAnalysis(projectId: string, revisionId: string): boolean {
    return this.db.count('SELECT COUNT(*) AS n FROM analyses WHERE revision_id = ? AND project_id = ?', revisionId, projectId) > 0;
  }
}
