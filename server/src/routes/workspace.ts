/**
 * Personal workspace (FR-18): bookmarks, notes (user-authored, never mixed with generated facts),
 * node aliases (FR-06 P1: user display names for architecture nodes, never changing generated facts),
 * feedback with source pointers, exports, and revision diffs (FR-17).
 * Stale flags are computed against the ACTIVE revision: a target that no longer exists, or a line-anchored
 * code target whose file changed since the note/bookmark was made, is stale.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  AliasesResponse,
  Bookmark,
  DiffResponse,
  ExportRequest,
  ExportResponse,
  Feedback,
  FileDiffResponse,
  NavTarget,
  NodeAlias,
  Note,
  Project,
} from '@codeatlas/shared';
import { diffBundles } from '../analysis/query.js';
import { ALIAS_LIMIT_PER_PROJECT } from '../db/workspace.js';
import { buildExport } from '../export/index.js';
import { reviewFlagsForDiff } from '../learning/index.js';
import { track } from '../services/telemetry.js';
import type { AppContext } from '../services/types.js';
import { ApiHttpError, notFound, parse } from './errors.js';
import { activeScope, knowledgeContext, projectFromParams, requireAnalysis, requireProject, resolveRevision, targetExists } from './helpers.js';
import { bookmarkBody, entityId, exportBody, feedbackBody, filePath, idParam, noteBody, noteUpdateBody } from './schemas.js';

// ---------------------------------------------------------------- alias validation

/** C0/C1 controls, zero-width characters and bidirectional overrides (they could disguise a label) */
const UNSAFE_LABEL_CHARS = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;
/** the note may keep line breaks and tabs; everything else in UNSAFE_LABEL_CHARS is refused */
const UNSAFE_NOTE_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;

export const ALIAS_MAX = 80;
export const ALIAS_NOTE_MAX = 500;

export const aliasUpsertBody = z.object({
  alias: z
    .string()
    .max(1000)
    .transform((s) => s.normalize('NFC').trim())
    .refine((s) => s.length >= 1, 'must not be empty')
    .refine((s) => s.length <= ALIAS_MAX, `must be at most ${ALIAS_MAX} characters`)
    .refine((s) => !UNSAFE_LABEL_CHARS.test(s), 'must not contain control, zero-width or text-direction characters'),
  note: z
    .string()
    .max(5000)
    .transform((s) => s.normalize('NFC').trim())
    .refine((s) => s.length <= ALIAS_NOTE_MAX, `must be at most ${ALIAS_NOTE_MAX} characters`)
    .refine((s) => !UNSAFE_NOTE_CHARS.test(s), 'must not contain control, zero-width or text-direction characters')
    .nullable()
    .optional(),
});

const aliasParams = z.object({ id: idParam, nodeId: entityId });
const aliasQuery = z.object({ rev: idParam.optional() });

type StaleCheck = (revisionId: string, target: NavTarget | null) => boolean;

function staleChecker(ctx: AppContext, project: Project): StaleCheck {
  const active = activeScope(ctx, project);
  const lessonExists = (pathId: string, lessonId: string) => {
    const p = ctx.repos.learning.getPath(project.id, pathId);
    return Boolean(p && p.lessons.some((l) => l.id === lessonId));
  };
  const shaCache = new Map<string, Map<string, string> | null>();
  const shaOf = (revisionId: string, p: string): string | null => {
    if (!shaCache.has(revisionId)) {
      const entry = ctx.bundles.get(project.id, revisionId);
      shaCache.set(revisionId, entry ? new Map(entry.bundle.inventory.map((f) => [f.path, f.sha])) : null);
    }
    return shaCache.get(revisionId)?.get(p) ?? null;
  };
  return (revisionId, target) => {
    if (!target) return false;
    if (!active) return false;
    if (!targetExists(active.entry, target, lessonExists)) return true;
    if (target.type === 'code' && target.startLine !== undefined && revisionId && revisionId !== active.revision.id) {
      const before = shaOf(revisionId, target.path);
      const now = shaOf(active.revision.id, target.path);
      return !before || !now || before !== now;
    }
    return false;
  };
}

function requireActiveRevisionId(project: Project): string {
  if (!project.activeRevisionId) {
    throw new ApiHttpError(409, 'no_active_revision', 'This project has no analyzed revision yet.', 'Wait for the analysis to finish.');
  }
  return project.activeRevisionId;
}

export function registerWorkspaceRoutes(app: FastifyInstance, ctx: AppContext): void {
  // ---------------------------------------------------------------- bookmarks
  app.get('/api/projects/:id/bookmarks', async (req): Promise<{ bookmarks: Bookmark[] }> => {
    const project = projectFromParams(ctx, req);
    const stale = staleChecker(ctx, project);
    return { bookmarks: ctx.repos.workspace.listBookmarks(project.id).map((b) => ({ ...b, stale: stale(b.revisionId, b.target) })) };
  });

  app.post('/api/projects/:id/bookmarks', async (req, reply): Promise<Bookmark> => {
    const project = projectFromParams(ctx, req);
    const body = parse(bookmarkBody, req.body ?? {});
    const revisionId = requireActiveRevisionId(project);
    const b = ctx.repos.workspace.createBookmark({ projectId: project.id, revisionId, label: body.label, target: body.target as NavTarget, url: body.url });
    reply.status(201);
    return { ...b, stale: staleChecker(ctx, project)(b.revisionId, b.target) };
  });

  app.delete('/api/projects/:id/bookmarks/:bid', async (req): Promise<{ ok: true }> => {
    const p = parse(z.object({ id: idParam, bid: idParam }), req.params, 'params');
    const project = requireProject(ctx, p.id);
    if (!ctx.repos.workspace.deleteBookmark(project.id, p.bid)) throw notFound('Bookmark');
    return { ok: true };
  });

  // ---------------------------------------------------------------- notes
  app.get('/api/projects/:id/notes', async (req): Promise<{ notes: Note[] }> => {
    const project = projectFromParams(ctx, req);
    const stale = staleChecker(ctx, project);
    return { notes: ctx.repos.workspace.listNotes(project.id).map((n) => ({ ...n, stale: stale(n.revisionId, n.target) })) };
  });

  app.post('/api/projects/:id/notes', async (req, reply): Promise<Note> => {
    const project = projectFromParams(ctx, req);
    const body = parse(noteBody, req.body ?? {});
    const revisionId = requireActiveRevisionId(project);
    const n = ctx.repos.workspace.createNote({ projectId: project.id, revisionId, target: (body.target as NavTarget | null) ?? null, body: body.body });
    reply.status(201);
    return { ...n, stale: staleChecker(ctx, project)(n.revisionId, n.target) };
  });

  app.put('/api/projects/:id/notes/:nid', async (req): Promise<Note> => {
    const p = parse(z.object({ id: idParam, nid: idParam }), req.params, 'params');
    const project = requireProject(ctx, p.id);
    const body = parse(noteUpdateBody, req.body ?? {});
    const n = ctx.repos.workspace.updateNote(project.id, p.nid, { body: body.body, target: body.target as NavTarget | null | undefined });
    if (!n) throw notFound('Note');
    return { ...n, stale: staleChecker(ctx, project)(n.revisionId, n.target) };
  });

  app.delete('/api/projects/:id/notes/:nid', async (req): Promise<{ ok: true }> => {
    const p = parse(z.object({ id: idParam, nid: idParam }), req.params, 'params');
    const project = requireProject(ctx, p.id);
    if (!ctx.repos.workspace.deleteNote(project.id, p.nid)) throw notFound('Note');
    return { ok: true };
  });

  // ---------------------------------------------------------------- feedback
  app.get('/api/projects/:id/feedback', async (req): Promise<{ feedback: Feedback[] }> => {
    const project = projectFromParams(ctx, req);
    return { feedback: ctx.repos.workspace.listFeedback(project.id) };
  });

  app.post('/api/projects/:id/feedback', async (req, reply): Promise<Feedback> => {
    const project = projectFromParams(ctx, req);
    const body = parse(feedbackBody, req.body ?? {});
    const f = ctx.repos.workspace.createFeedback({
      projectId: project.id,
      revisionId: project.activeRevisionId ?? '',
      target: (body.target as NavTarget | null) ?? null,
      kind: body.kind,
      message: body.message,
      sourcePointer: body.sourcePointer ?? null,
    });
    track(ctx, { name: 'feedback', projectId: project.id, code: body.kind });
    reply.status(201);
    return f;
  });

  // ---------------------------------------------------------------- node aliases (user annotations)
  app.get('/api/projects/:id/aliases', async (req): Promise<AliasesResponse> => {
    const project = projectFromParams(ctx, req);
    return { aliases: ctx.repos.workspace.listAliases(project.id) };
  });

  app.put('/api/projects/:id/aliases/:nodeId', async (req, reply): Promise<NodeAlias> => {
    const p = parse(aliasParams, req.params, 'params');
    const project = requireProject(ctx, p.id);
    const q = parse(aliasQuery, req.query ?? {}, 'query');
    const body = parse(aliasUpsertBody, req.body ?? {});
    // the node must exist in the revision being viewed (default: active); ids are stable across revisions
    const scope = requireAnalysis(ctx, project, q.rev ?? 'active');
    if (!scope.entry.ix.nodeById.has(p.nodeId)) {
      throw new ApiHttpError(404, 'node_not_found', 'Node not found in this revision.', 'Select a part that is shown on the map of this revision and try again.');
    }
    if (!ctx.repos.workspace.getAlias(project.id, p.nodeId) && ctx.repos.workspace.countAliases(project.id) >= ALIAS_LIMIT_PER_PROJECT) {
      throw new ApiHttpError(409, 'alias_limit', `A project can have at most ${ALIAS_LIMIT_PER_PROJECT} aliases.`, 'Remove aliases you no longer need, then try again.');
    }
    const note = body.note ? body.note : null;
    const { alias, created } = ctx.repos.workspace.upsertAlias(project.id, p.nodeId, body.alias, note);
    // telemetry: event name and action only, never the alias text
    track(ctx, { name: 'alias', projectId: project.id, code: created ? 'created' : 'updated' });
    reply.status(created ? 201 : 200);
    return alias;
  });

  app.delete('/api/projects/:id/aliases/:nodeId', async (req): Promise<{ ok: true }> => {
    const p = parse(aliasParams, req.params, 'params');
    const project = requireProject(ctx, p.id);
    if (!ctx.repos.workspace.deleteAlias(project.id, p.nodeId)) throw notFound('Alias', 'It may already have been removed.');
    track(ctx, { name: 'alias', projectId: project.id, code: 'removed' });
    return { ok: true };
  });

  // ---------------------------------------------------------------- export
  app.post('/api/projects/:id/export', async (req): Promise<ExportResponse> => {
    const project = projectFromParams(ctx, req);
    const body = parse(exportBody, req.body ?? {}) as ExportRequest;
    const scope = requireAnalysis(ctx, project, body.revision ?? 'active');
    const stale = staleChecker(ctx, project);
    const notes = ctx.repos.workspace.listNotes(project.id).map((n) => ({ ...n, stale: stale(n.revisionId, n.target) }));
    const mastery = ctx.repos.learning.masteryForProject(project.id);
    const aliases = ctx.repos.workspace.listAliases(project.id);
    const res = buildExport(knowledgeContext(ctx, scope, { withAi: false }), body, { notes, mastery, aliases });
    track(ctx, { name: 'export', projectId: project.id, code: `${body.format}${body.includeSnippets ? '+snippets' : ''}` });
    return res;
  });

  // ---------------------------------------------------------------- diff
  app.get('/api/projects/:id/diff', async (req): Promise<DiffResponse> => {
    const project = projectFromParams(ctx, req);
    const q = parse(z.object({ from: idParam, to: idParam }), req.query ?? {}, 'query');
    const from = requireAnalysis(ctx, project, q.from);
    const to = requireAnalysis(ctx, project, q.to);
    const diff = diffBundles(from.entry.bundle, to.entry.bundle, project.id);
    try {
      diff.reviewFlags = reviewFlagsForDiff(diff, ctx.repos.learning.masteryForProject(project.id), { from: from.entry.bundle, to: to.entry.bundle });
    } catch {
      /* keep the module's own flags (if any) */
    }
    return diff;
  });

  app.get('/api/projects/:id/diff/file', async (req): Promise<FileDiffResponse> => {
    const project = projectFromParams(ctx, req);
    const q = parse(z.object({ from: idParam, to: idParam, path: filePath }), req.query ?? {}, 'query');
    const from = resolveRevision(ctx, project, q.from);
    const to = resolveRevision(ctx, project, q.to);
    const inFrom = ctx.bundles.get(project.id, from.id)?.bundle.inventory.some((f) => f.path === q.path) ?? false;
    const inTo = ctx.bundles.get(project.id, to.id)?.bundle.inventory.some((f) => f.path === q.path) ?? false;
    if (!inFrom && !inTo) throw new ApiHttpError(404, 'file_not_found', 'The file is not part of either revision.');
    return {
      path: q.path,
      before: ctx.repos.projects.getFileContent(project.id, from.id, q.path),
      after: ctx.repos.projects.getFileContent(project.id, to.id, q.path),
    };
  });
}
