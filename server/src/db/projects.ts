/**
 * Projects, revisions, stored (redacted) file contents and analysis bundles.
 * Every read is scoped to the workspace; revision reads also require the owning project id.
 */
import zlib from 'node:zlib';
import type { AnalysisBundle, AnalysisStatus, InventoryFile, Project, ProjectSource, Revision } from '@codeatlas/shared';
import { ANALYSIS_VERSION } from '@codeatlas/shared';
import { completeLists, decodeAnalysis, decodeAnalysisInSteps, encodeAnalysis, type AnalysisPiece, type StoredPiece } from './analysis-parts.js';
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

/**
 * What `analyses.bundle` holds: which set of pieces is the result (see analysis-parts.ts). Pieces of another set are
 * being written, or left over. Results stored before analysis version 2 are one compressed text instead.
 */
export interface StoredResult {
  set: string;
  /** length of the whole result as text: what it costs to keep it in memory */
  chars: number;
  /** identifies the files that were read; null when that is not known */
  sourceKey: string | null;
  /** name of the folder or repository the files came from (the project itself can be renamed) */
  rootName?: string;
  /** files whose text is set aside, with what their first reading found */
  aside?: AsideFile[];
}

export type AsideFile = Pick<InventoryFile, 'path' | 'sha' | 'redactions'>;

/** A stored result before it is decoded. */
type RawAnalysis = { text: Uint8Array } | { pieces: StoredPiece[] };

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
    analyzedAt: strOrNull(r.analyzed_at),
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

const REVISION_SELECT = `SELECT r.*, a.created_at AS analyzed_at FROM revisions r
  JOIN projects p ON p.id = r.project_id LEFT JOIN analyses a ON a.revision_id = r.id`;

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
        `${REVISION_SELECT} WHERE r.project_id = ? AND p.workspace_id = ? ORDER BY r.number DESC`,
        projectId,
        this.ws,
      )
      .map(toRevision);
  }

  getRevision(projectId: string, revisionId: string): RevisionRow | null {
    const r = this.db.get(
      `${REVISION_SELECT} WHERE r.id = ? AND r.project_id = ? AND p.workspace_id = ?`,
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

  /** Removes a version with its files and its result; rows elsewhere that belong to it go by foreign key. */
  async deleteRevision(projectId: string, revisionId: string): Promise<void> {
    await this.deleteContent(revisionId);
    this.db.run('DELETE FROM revisions WHERE id = ? AND project_id = ?', revisionId, projectId);
  }

  /** The stored text and result of a version. The result goes first: a version is never left with half of it. */
  async deleteContent(revisionId: string): Promise<void> {
    this.db.run('DELETE FROM analyses WHERE revision_id = ?', revisionId);
    await this.db.deleteInSteps('analysis_parts', 'revision_id = ?', revisionId);
    await this.db.deleteInSteps('files', 'revision_id = ?', revisionId);
  }

  // ------------------------------------------------------------------ files

  /** Adds the text of files to a version, or replaces it. */
  saveFiles(projectId: string, revisionId: string, files: Iterable<readonly [path: string, text: string]>): void {
    for (const [path, text] of files) {
      this.db.run(
        `INSERT INTO files (revision_id, project_id, path, content) VALUES (?, ?, ?, ?)
         ON CONFLICT(revision_id, path) DO UPDATE SET content = excluded.content`,
        revisionId,
        projectId,
        path,
        text,
      );
    }
  }

  /**
   * A file that is skipped now is set aside: its text stays stored, so that it comes back when it is no longer
   * skipped, but nothing shows, searches or sends it meanwhile.
   */
  setAside(projectId: string, revisionId: string, paths: Iterable<string>, aside: boolean): void {
    for (const path of paths) {
      this.db.run('UPDATE files SET set_aside = ? WHERE revision_id = ? AND project_id = ? AND path = ?', aside ? 1 : 0, revisionId, projectId, path);
    }
  }

  deleteFiles(projectId: string, revisionId: string, paths: Iterable<string>): void {
    for (const path of paths) this.db.run('DELETE FROM files WHERE revision_id = ? AND project_id = ? AND path = ?', revisionId, projectId, path);
  }

  /** null when no content is stored for the path (excluded, binary, skipped) */
  getFileContent(projectId: string, revisionId: string, filePath: string): string | null {
    const r = this.db.get<{ content: string | null }>(
      'SELECT content FROM files WHERE revision_id = ? AND project_id = ? AND path = ? AND set_aside = 0',
      revisionId,
      projectId,
      filePath,
    );
    return r?.content ?? null;
  }

  allFileContents(projectId: string, revisionId: string): Map<string, string> {
    return new Map(this.storedFiles(projectId, revisionId).flatMap((f) => (f.setAside ? [] : [[f.path, f.text]])));
  }

  /** Everything stored, files that were set aside included. Only for reading the project again. */
  storedFiles(projectId: string, revisionId: string): { path: string; text: string; setAside: boolean }[] {
    return this.db
      .all<{ path: string; content: string; set_aside: number }>(
        'SELECT path, content, set_aside FROM files WHERE revision_id = ? AND project_id = ? AND content IS NOT NULL',
        revisionId,
        projectId,
      )
      .map((r) => ({ path: r.path, text: r.content, setAside: bool(r.set_aside) }));
  }

  // ------------------------------------------------------------------ analyses

  /** One piece of a result that is being written. It counts only once useResult() names its set. */
  addPiece(projectId: string, revisionId: string, set: string, piece: AnalysisPiece): void {
    this.db.run(
      'INSERT INTO analysis_parts (revision_id, project_id, part, seq, data) VALUES (?, ?, ?, ?, ?)',
      revisionId,
      projectId,
      `${set}/${piece.part}`,
      piece.seq,
      piece.data,
    );
  }

  /** From now on this set of pieces is the result of the version. The one before it stays readable until this moment. */
  useResult(projectId: string, revisionId: string, result: StoredResult): void {
    this.db.run(
      `INSERT INTO analyses (revision_id, project_id, analysis_version, bundle, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(revision_id) DO UPDATE SET analysis_version = excluded.analysis_version, bundle = excluded.bundle, created_at = excluded.created_at`,
      revisionId,
      projectId,
      ANALYSIS_VERSION,
      Buffer.from(JSON.stringify(result), 'utf8'),
      nowIso(),
    );
  }

  /** Removes pieces that belong to no result: what a newer one replaced, or what an interrupted job left behind. */
  async dropUnusedPieces(): Promise<void> {
    const sets = this.db.all<{ project_id: string; revision_id: string; name: string }>(
      `SELECT DISTINCT a.revision_id, r.project_id, substr(a.part, 1, instr(a.part, '/') - 1) AS name
       FROM analysis_parts a JOIN revisions r ON r.id = a.revision_id`,
    );
    for (const s of sets) {
      if (this.storedResult(s.project_id, s.revision_id)?.set === s.name) continue;
      await this.db.deleteInSteps('analysis_parts', 'revision_id = ? AND part GLOB ?', s.revision_id, `${s.name}/*`);
    }
  }

  saveAnalysis(projectId: string, revisionId: string, bundle: AnalysisBundle): void {
    const set = newId('set');
    let chars = 0;
    for (const piece of encodeAnalysis(bundle)) {
      this.addPiece(projectId, revisionId, set, piece);
      chars += piece.chars;
    }
    this.useResult(projectId, revisionId, { set, chars, sourceKey: null });
  }

  /** null when nothing is stored, or when it was stored before analysis version 2 */
  storedResult(projectId: string, revisionId: string): StoredResult | null {
    const row = this.analysisRow(projectId, revisionId);
    return row && !isCompressed(row) ? parseJson<StoredResult | null>(Buffer.from(row).toString('utf8'), null) : null;
  }

  /** `without` leaves long lists empty that the caller does not need (a result stored as one text has them anyway) */
  loadAnalysis(projectId: string, revisionId: string, without?: ReadonlySet<string>): AnalysisBundle | null {
    const raw = this.rawAnalysis(projectId, revisionId);
    if (!raw) return null;
    return 'pieces' in raw ? decodeAnalysis(raw.pieces.filter((p) => !without?.has(p.part))) : decodeText(raw.text);
  }

  /** The same without keeping other requests waiting, however big the result is. */
  async loadAnalysisInSteps(projectId: string, revisionId: string): Promise<AnalysisBundle | null> {
    const raw = this.rawAnalysis(projectId, revisionId);
    if (!raw) return null;
    return 'pieces' in raw ? decodeAnalysisInSteps(raw.pieces) : decodeText(raw.text);
  }

  hasAnalysis(projectId: string, revisionId: string): boolean {
    return this.db.count('SELECT COUNT(*) AS n FROM analyses WHERE revision_id = ? AND project_id = ?', revisionId, projectId) > 0;
  }

  private analysisRow(projectId: string, revisionId: string): Uint8Array | null {
    const r = this.db.get<{ bundle: Uint8Array }>('SELECT bundle FROM analyses WHERE revision_id = ? AND project_id = ?', revisionId, projectId);
    return r?.bundle ?? null;
  }

  private rawAnalysis(projectId: string, revisionId: string): RawAnalysis | null {
    const row = this.analysisRow(projectId, revisionId);
    if (!row) return null;
    if (isCompressed(row)) return { text: row };
    const { set } = JSON.parse(Buffer.from(row).toString('utf8')) as StoredResult;
    const pieces = this.db.all<{ part: string; data: Uint8Array }>(
      'SELECT part, data FROM analysis_parts WHERE revision_id = ? AND project_id = ? AND part GLOB ? ORDER BY part, seq',
      revisionId,
      projectId,
      `${set}/*`,
    );
    return { pieces: pieces.map((p) => ({ part: p.part.slice(set.length + 1), data: p.data })) };
  }
}

/** gzip starts with these two bytes; the description of a set of pieces is plain JSON */
function isCompressed(row: Uint8Array): boolean {
  return row[0] === 0x1f && row[1] === 0x8b;
}

function decodeText(row: Uint8Array): AnalysisBundle {
  return completeLists(JSON.parse(zlib.gunzipSync(row).toString('utf8')) as AnalysisBundle);
}
