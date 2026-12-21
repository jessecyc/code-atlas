/**
 * Project library, import (JSON + multipart), detail/patch/delete, refresh, jobs and revisions (FR-01, FR-02, FR-17).
 *
 * GitHub import accepts any github.com repository link; a /tree/<ref>/<folder> or /blob/<ref>/<file> link whose
 * ref cannot be told apart from its path offline is resolved here with the GitHub API (candidate refs, longest
 * first) so the project records a clean source: normalized repository URL, ref and sub-folder. GitHub and
 * local-path projects can be scoped to a sub-folder (ProjectSource.subdir); folder uploads may record that the
 * browser holds a granted directory handle (ProjectSource.grantedFolder).
 *
 * Refresh (RefreshRequest): GitHub projects can switch to another ref, follow the repository's current default
 * branch again (useDefaultBranch: the stored ref is cleared and the job resolves the default branch), and
 * change or clear the sub-folder (subdir: a folder, or null / "" for the whole repository); local-path projects
 * can change or clear the sub-folder (validated against the disk now). The new source is recorded with the
 * job and becomes the project's source when the analysis succeeds, so a failed refresh (e.g. a mistyped
 * folder) leaves the project as it was; Retry re-runs the same request.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  AnalysisJob,
  DeleteResponse,
  ImportResponse,
  Project,
  ProjectDetailResponse,
  ProjectListResponse,
  ProjectSource,
} from '@codeatlas/shared';
import { ANALYSIS_VERSION } from '@codeatlas/shared';
import { parseGitHubUrl } from '../import/index.js';
import { resolveGitHubTarget, validateRef, type GitHubTarget } from '../import/github.js';
import { normalizeSubdir } from '../import/subdir.js';
import { onAiAccessChanged } from '../ai/runs.js';
import { publicRevision, newId, ACTIVE_STATUSES, type JobRow, type RevisionRow } from '../db/index.js';
import { readDemoManifest, resolveDemoVersion } from '../jobs/demos.js';
import { cancelJob, createSourceJob, jobView, retryJob } from '../jobs/service.js';
import { removeDir, uploadDirFor } from '../jobs/uploads.js';
import { deleteProject, deleteRevision } from '../services/deletion.js';
import { track } from '../services/telemetry.js';
import type { AppContext } from '../services/types.js';
import { ApiHttpError, notFound, parse } from './errors.js';
import { toApiError } from './github.js';
import { projectFromParams, requireProject } from './helpers.js';
import { boolQuery, idParam, importJson, projectPatch, refreshJson } from './schemas.js';
import { receiveUpload, type UploadResult } from './upload.js';

/** deadline for resolving a /tree/ or /blob/ link while the import request waits */
const LINK_RESOLVE_TIMEOUT_MS = 20_000;
const MAX_NAME_LENGTH = 120;

/** "<base>/<subdir>" (bounded to the project-name limit) */
function scopedName(base: string, subdir: string | null): string {
  const name = subdir ? `${base}/${subdir}` : base;
  return name.length > MAX_NAME_LENGTH ? `${name.slice(0, MAX_NAME_LENGTH - 1)}…` : name;
}

/** ProjectSource of a multipart upload */
function uploadSource(up: UploadResult): ProjectSource {
  if (up.kind === 'zip') return { kind: 'zip', fileName: up.fileName ?? undefined };
  return up.grantedFolder ? { kind: 'folder', grantedFolder: true } : { kind: 'folder' };
}

/**
 * Validate a local-path sub-folder: every segment must exist as a real directory (no symlinks / junctions).
 * Returns the folder with the on-disk spelling of each segment (case-insensitive file systems).
 */
function checkLocalSubdir(root: string, subdir: string): string {
  const actual: string[] = [];
  let dir = root;
  for (const segment of subdir.split('/')) {
    let names: string[];
    try {
      names = fs.readdirSync(dir);
    } catch {
      names = [];
    }
    const folded = names.filter((n) => n.toLowerCase() === segment.toLowerCase());
    const match = names.includes(segment) ? segment : folded.length === 1 ? folded[0] : null;
    let st: fs.Stats | null = null;
    if (match) {
      try {
        st = fs.lstatSync(path.join(dir, match));
      } catch {
        st = null;
      }
    }
    if (!match || !st) {
      throw new ApiHttpError(400, 'subdir_not_found', `The sub-folder "${subdir}" does not exist in the selected folder.`, 'Check the sub-folder path (relative to the folder, with forward slashes), or leave it empty to read the whole folder.');
    }
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw new ApiHttpError(400, 'subdir_not_directory', `"${subdir}" is not a folder (or is a link, which CodeAtlas never follows).`, 'Enter a real folder inside the selected folder.');
    }
    actual.push(match);
    dir = path.join(dir, match);
  }
  return actual.join('/');
}

/**
 * Was the version in use read by another CodeAtlas, so that reading it again gives better facts? Pages that see this
 * ask for it by themselves, so it is not said again after such an attempt failed or was canceled: the user decides then.
 */
function isOutdated(active: RevisionRow | null, latest: JobRow | null): boolean {
  if (!active || active.analysisVersion === ANALYSIS_VERSION) return false;
  const tried = latest?.kind === 'reanalyze' && latest.revisionId === active.id && latest.provenance.analysisVersion === ANALYSIS_VERSION;
  const gaveUp = latest?.status === 'canceled' || (latest?.status === 'failed' && latest.issues.at(-1)?.code !== 'interrupted');
  return !(tried && gaveUp);
}

export function projectDetail(ctx: AppContext, project: Project): ProjectDetailResponse {
  const revisions = ctx.repos.projects.listRevisions(project.id);
  const active = revisions.find((r) => r.id === project.activeRevisionId) ?? null;
  const latest = (project.latestJobId ? ctx.repos.jobs.get(project.id, project.latestJobId) : null) ?? ctx.repos.jobs.latestForProject(project.id);
  return {
    project,
    revisions: revisions.map(publicRevision),
    activeRevision: active ? publicRevision(active) : null,
    latestJob: latest ? jobView(ctx, latest) : null,
    analysisOutdated: isOutdated(active, latest),
  };
}

function hasActiveJob(ctx: AppContext, projectId: string): boolean {
  return ctx.repos.jobs.listForProject(projectId).some((j) => ACTIVE_STATUSES.includes(j.status));
}

function ensureNoActiveJob(ctx: AppContext, projectId: string): void {
  if (hasActiveJob(ctx, projectId)) {
    throw new ApiHttpError(
      409,
      'job_in_progress',
      'This project is being read already.',
      'Wait until it has finished, or cancel it first.',
    );
  }
}

function localPathGuard(ctx: AppContext): void {
  if (!ctx.opts.allowLocalPathImport) {
    throw new ApiHttpError(
      403,
      'local_path_disabled',
      'Importing a folder by its path is switched off.',
      ctx.opts.localPathDisabledReason ?? 'Upload the folder or a ZIP archive instead.',
    );
  }
}

/** RefreshRequest.subdir -> normalized folder, null (whole source) or undefined (keep the stored one) */
function refreshSubdir(input: string | null | undefined): string | null | undefined {
  if (input === undefined) return undefined;
  try {
    return normalizeSubdir(input);
  } catch (err) {
    throw toApiError(err);
  }
}

function withSubdir(source: ProjectSource, subdir: string | null | undefined): ProjectSource {
  if (subdir === undefined) return source;
  const next: ProjectSource = { ...source };
  if (subdir) next.subdir = subdir;
  else delete next.subdir;
  return next;
}

function checkLocalDir(p: string): string {
  if (!path.isAbsolute(p)) {
    throw new ApiHttpError(400, 'invalid_path', 'The folder path must be absolute.', 'Enter the full path, e.g. C:\\Users\\me\\project or /home/me/project.');
  }
  const abs = path.resolve(p);
  let st: fs.Stats;
  try {
    st = fs.statSync(abs);
  } catch {
    throw new ApiHttpError(400, 'path_not_found', 'The folder does not exist or cannot be read.', 'Check the path and that CodeAtlas has permission to read it.');
  }
  if (!st.isDirectory()) throw new ApiHttpError(400, 'path_not_directory', 'The path is not a folder.', 'Choose the project folder, not a file.');
  return abs;
}

export function registerProjectRoutes(app: FastifyInstance, ctx: AppContext): void {
  // ---------------------------------------------------------------- library
  app.get('/api/projects', async (req): Promise<ProjectListResponse> => {
    const q = parse(z.object({ archived: boolQuery }), req.query ?? {}, 'query');
    const projects = ctx.repos.projects.list({ archived: q.archived });
    return {
      projects: projects.map((p) => {
        const active = p.activeRevisionId ? ctx.repos.projects.getRevision(p.id, p.activeRevisionId) : null;
        const latest = (p.latestJobId ? ctx.repos.jobs.get(p.id, p.latestJobId) : null) ?? null;
        return {
          ...p,
          activeRevision: active ? publicRevision(active) : null,
          latestJob: latest ? jobView(ctx, latest) : null,
          analysisOutdated: isOutdated(active, latest),
        };
      }),
    };
  });

  // ---------------------------------------------------------------- import
  app.post('/api/projects/import', async (req, reply): Promise<ImportResponse> => {
    const projectId = newId('prj');
    const jobId = newId('job');

    if (req.isMultipart()) {
      const dir = uploadDirFor(ctx.opts.dataDir, projectId, jobId);
      const up = await receiveUpload(ctx, req, dir.abs);
      const source = uploadSource(up);
      const defaultName =
        up.kind === 'zip' ? (up.fileName ?? 'Uploaded archive').replace(/\.zip$/i, '') || 'Uploaded archive' : up.rootName ?? 'Uploaded folder';
      const project = ctx.repos.projects.create({
        id: projectId,
        name: up.name ?? defaultName,
        source,
        isDemo: false,
        ignorePatterns: up.ignorePatterns ?? [],
        aiConsent: up.aiConsent ?? false,
        status: 'queued',
      });
      const job = createSourceJob(ctx, project, source, { refresh: false, uploadDir: dir.rel, jobId });
      track(ctx, { name: 'import.created', projectId, code: up.kind });
      reply.status(202);
      return { project: ctx.repos.projects.get(projectId)!, revision: null, job: jobView(ctx, job) };
    }

    const body = parse(importJson, req.body ?? {});
    let source: ProjectSource;
    let name: string;
    let isDemo = false;
    switch (body.kind) {
      case 'github': {
        if (!body.url) throw new ApiHttpError(400, 'invalid_request', 'A GitHub repository URL is required.', 'Paste a URL like https://github.com/owner/repo.');
        const loc = parseGitHubUrl(body.url);
        let target: GitHubTarget;
        try {
          // network only for a /tree/ or /blob/ link whose ref and folder cannot be told apart offline
          target = await resolveGitHubTarget(loc, { ref: body.ref, subdir: body.subdir }, {
            token: ctx.settings.githubCredential().token ?? undefined,
            timeoutMs: Math.min(LINK_RESOLVE_TIMEOUT_MS, ctx.opts.limits.downloadTimeoutMs),
          });
        } catch (err) {
          throw toApiError(err);
        }
        source = { kind: 'github', url: target.url };
        if (target.ref) source.ref = target.ref;
        if (target.subdir) source.subdir = target.subdir;
        name = body.name ?? scopedName(loc.repo, target.subdir);
        break;
      }
      case 'local-path': {
        localPathGuard(ctx);
        if (!body.path) throw new ApiHttpError(400, 'invalid_request', 'A folder path is required.', 'Enter the absolute path of the project folder.');
        const abs = checkLocalDir(body.path);
        let subdir: string | null;
        try {
          subdir = normalizeSubdir(body.subdir);
        } catch (err) {
          throw toApiError(err);
        }
        if (subdir) subdir = checkLocalSubdir(abs, subdir);
        source = subdir ? { kind: 'local-path', localPath: abs, subdir } : { kind: 'local-path', localPath: abs };
        name = body.name ?? scopedName(path.basename(abs) || 'Local project', subdir);
        break;
      }
      case 'demo': {
        if (!body.demoId) throw new ApiHttpError(400, 'invalid_request', 'A demo id is required.', 'Pick a demo from the library.');
        const manifest = readDemoManifest(ctx.opts.demoDir, body.demoId);
        if (!manifest) throw new ApiHttpError(404, 'demo_not_found', `Demo "${body.demoId}" was not found.`, 'Pick a demo from the library.');
        const version = resolveDemoVersion(ctx.opts.demoDir, manifest, body.ref);
        if (!version) {
          throw new ApiHttpError(
            404,
            'demo_version_not_found',
            `Demo "${manifest.id}" has no version "${body.ref ?? ''}".`,
            `Available versions: ${manifest.versions.map((v) => v.ref).join(', ')}.`,
          );
        }
        source = { kind: 'demo', demoId: manifest.id, ref: version.ref };
        name = body.name ?? manifest.name;
        isDemo = true;
        break;
      }
    }
    const project = ctx.repos.projects.create({
      id: projectId,
      name,
      source,
      isDemo,
      ignorePatterns: body.ignorePatterns ?? [],
      aiConsent: body.aiConsent ?? false,
      status: 'queued',
    });
    const job = createSourceJob(ctx, project, source, { refresh: false, jobId });
    track(ctx, { name: 'import.created', projectId, code: body.kind });
    reply.status(202);
    return { project: ctx.repos.projects.get(projectId)!, revision: null, job: jobView(ctx, job) };
  });

  // ---------------------------------------------------------------- project
  app.get('/api/projects/:id', async (req): Promise<ProjectDetailResponse> => {
    const project = projectFromParams(ctx, req);
    const opened = ctx.repos.projects.update(project.id, { lastOpenedAt: new Date().toISOString() }, { touch: false }) ?? project;
    return projectDetail(ctx, opened);
  });

  app.patch('/api/projects/:id', async (req): Promise<Project> => {
    const project = projectFromParams(ctx, req);
    const patch = parse(projectPatch, req.body ?? {});
    const updated = ctx.repos.projects.update(project.id, {
      name: patch.name,
      archived: patch.archived,
      ignorePatterns: patch.ignorePatterns,
      aiConsent: patch.aiConsent,
      lastView: patch.lastView,
    }, { touch: patch.lastView === undefined || Object.keys(patch).length > 1 });
    if (patch.aiConsent !== undefined && patch.aiConsent !== project.aiConsent) onAiAccessChanged(ctx, project.id);
    return updated!;
  });

  app.delete('/api/projects/:id', async (req): Promise<DeleteResponse> => {
    const project = projectFromParams(ctx, req);
    const res = await deleteProject(ctx, project);
    track(ctx, { name: 'project.deleted', projectId: null, code: project.source.kind });
    return res;
  });

  // ---------------------------------------------------------------- refresh
  app.post('/api/projects/:id/refresh', async (req, reply): Promise<ImportResponse> => {
    const project = projectFromParams(ctx, req);
    ensureNoActiveJob(ctx, project.id);
    const jobId = newId('job');
    let source: ProjectSource;
    let uploadDir: string | null = null;

    if (req.isMultipart()) {
      if (project.source.kind !== 'zip' && project.source.kind !== 'folder') {
        throw new ApiHttpError(400, 'source_mismatch', 'This project was not imported from an upload.', 'Update without uploading files.');
      }
      const dir = uploadDirFor(ctx.opts.dataDir, project.id, jobId);
      const up = await receiveUpload(ctx, req, dir.abs);
      try {
        // an upload takes a while: another refresh may have started, or the project may be gone
        requireProject(ctx, project.id);
        ensureNoActiveJob(ctx, project.id);
      } catch (err) {
        removeDir(dir.abs);
        throw err;
      }
      uploadDir = dir.rel;
      source = uploadSource(up);
      ctx.repos.projects.update(project.id, { ignorePatterns: up.ignorePatterns ?? undefined, aiConsent: up.aiConsent ?? undefined });
      if (up.aiConsent !== null && up.aiConsent !== project.aiConsent) onAiAccessChanged(ctx, project.id);
    } else {
      const body = parse(refreshJson, req.body ?? {});
      const src = project.source;
      if (body.useDefaultBranch && body.ref) {
        throw new ApiHttpError(
          400,
          'invalid_request',
          'Choose either a branch, tag or commit, or the default branch, not both.',
          'Empty the version field to follow the default branch, or untick "use the default branch".',
        );
      }
      if ((body.useDefaultBranch || body.subdir !== undefined) && src.kind !== 'github' && src.kind !== 'local-path') {
        throw new ApiHttpError(
          400,
          'invalid_request',
          body.subdir !== undefined ? 'A sub-folder can only be changed for GitHub and local-folder projects.' : 'Only GitHub projects have a default branch.',
          'Update without these options, or import the project again.',
        );
      }
      switch (src.kind) {
        case 'zip':
        case 'folder':
          throw new ApiHttpError(
            400,
            'upload_required',
            'This project came from an upload, so updating it needs the new files.',
            'Choose "Update" and upload the new ZIP file or folder.',
          );
        case 'local-path': {
          localPathGuard(ctx);
          if (body.ref || body.useDefaultBranch) {
            throw new ApiHttpError(400, 'invalid_request', 'A local folder has no branches or tags to choose from.', 'Update without a version. CodeAtlas reads the folder as it is now.');
          }
          let subdir = refreshSubdir(body.subdir);
          // validated against the disk now (like an import), with the on-disk spelling
          if (subdir) subdir = checkLocalSubdir(checkLocalDir(src.localPath ?? ''), subdir);
          source = withSubdir({ ...src }, subdir);
          break;
        }
        case 'github': {
          source = withSubdir({ ...src }, refreshSubdir(body.subdir));
          if (body.useDefaultBranch) delete source.ref; // the job resolves the current default branch
          else if (body.ref) {
            try {
              source.ref = validateRef(body.ref);
            } catch (err) {
              throw toApiError(err);
            }
          }
          break;
        }
        case 'demo': {
          const manifest = src.demoId ? readDemoManifest(ctx.opts.demoDir, src.demoId) : null;
          if (!manifest) throw new ApiHttpError(404, 'demo_not_found', 'This demo is no longer available.', 'Import another demo.');
          const ref = body.ref ?? src.ref;
          const version = resolveDemoVersion(ctx.opts.demoDir, manifest, ref);
          if (!version) {
            throw new ApiHttpError(
              404,
              'demo_version_not_found',
              `Demo "${manifest.id}" has no version "${ref ?? ''}".`,
              `Available versions: ${manifest.versions.map((v) => v.ref).join(', ')}.`,
            );
          }
          source = { ...src, ref: version.ref };
          break;
        }
      }
    }
    const fresh = requireProject(ctx, project.id);
    const job = createSourceJob(ctx, fresh, source, { refresh: true, uploadDir, jobId });
    track(ctx, { name: 'refresh.created', projectId: project.id, code: source.kind });
    reply.status(202);
    return { project: ctx.repos.projects.get(project.id)!, revision: null, job: jobView(ctx, job) };
  });

  // ---------------------------------------------------------------- jobs
  const jobParams = z.object({ id: idParam, jobId: idParam });

  function jobFrom(req: { params: unknown }) {
    const p = parse(jobParams, req.params, 'params');
    const project = requireProject(ctx, p.id);
    const job = ctx.repos.jobs.get(project.id, p.jobId);
    if (!job) throw notFound('This step', 'Open the project to see what it is doing now.');
    return { project, job };
  }

  app.get('/api/projects/:id/jobs/:jobId', async (req): Promise<AnalysisJob> => jobView(ctx, jobFrom(req).job));

  app.post('/api/projects/:id/jobs/:jobId/cancel', async (req): Promise<AnalysisJob> => {
    const { project, job } = jobFrom(req);
    return jobView(ctx, cancelJob(ctx, project, job));
  });

  app.post('/api/projects/:id/jobs/:jobId/retry', async (req, reply): Promise<ImportResponse> => {
    const { project, job } = jobFrom(req);
    ensureNoActiveJob(ctx, project.id);
    const next = retryJob(ctx, project, job);
    reply.status(202);
    return { project: ctx.repos.projects.get(project.id)!, revision: null, job: jobView(ctx, next) };
  });

  // ---------------------------------------------------------------- revisions
  const revParams = z.object({ id: idParam, rev: idParam });

  app.post('/api/projects/:id/revisions/:rev/activate', async (req): Promise<ProjectDetailResponse> => {
    const p = parse(revParams, req.params, 'params');
    const project = requireProject(ctx, p.id);
    const revision = ctx.repos.projects.getRevision(project.id, p.rev);
    if (!revision) throw new ApiHttpError(404, 'revision_not_found', 'This version no longer exists.');
    if (!revision.outcome) {
      throw new ApiHttpError(409, 'revision_not_ready', 'This version is still being read.', 'Wait until it has finished.');
    }
    const entry = ctx.bundles.get(project.id, revision.id);
    ctx.repos.db.tx(() => {
      ctx.repos.projects.setActiveRevision(project.id, revision.id);
      ctx.repos.projects.update(project.id, {
        activeRevisionId: revision.id,
        status: hasActiveJob(ctx, project.id) ? undefined : revision.outcome!,
        stackSummary: entry ? (entry.bundle.overview?.stack ?? []).slice(0, 10) : undefined,
      });
    });
    return projectDetail(ctx, requireProject(ctx, project.id));
  });

  app.delete('/api/projects/:id/revisions/:rev', async (req): Promise<DeleteResponse> => {
    const p = parse(revParams, req.params, 'params');
    const project = requireProject(ctx, p.id);
    const revision = ctx.repos.projects.getRevision(project.id, p.rev);
    if (!revision) throw new ApiHttpError(404, 'revision_not_found', 'This version no longer exists.');
    if (revision.isActive || project.activeRevisionId === revision.id) {
      throw new ApiHttpError(409, 'revision_active', 'The version in use cannot be deleted.', 'Switch to another version first, or delete the whole project.');
    }
    const all = ctx.repos.projects.listRevisions(project.id);
    if (all.length <= 1) {
      throw new ApiHttpError(409, 'revision_only', 'The only version of a project cannot be deleted.', 'Delete the whole project instead.');
    }
    const running = ctx.repos.jobs.listForProject(project.id).some((j) => ACTIVE_STATUSES.includes(j.status) && j.revisionId === revision.id);
    if (running || !revision.outcome) {
      throw new ApiHttpError(409, 'revision_busy', 'This version is still being read.', 'Wait until it has finished, or cancel it.');
    }
    return deleteRevision(ctx, project, revision);
  });
}
