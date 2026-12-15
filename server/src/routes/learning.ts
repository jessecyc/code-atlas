/**
 * Learner profile (FR-12), learning paths (FR-13), practice checks + mastery (FR-14), recommendations.
 * Check answers never leave the server; opening content never upgrades mastery beyond 'explored'.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  AttemptResponse,
  ChecksResponse,
  Concept,
  ConceptCheck,
  LearnerProfile,
  LearningPath,
  LearningPathsResponse,
  LessonProgress,
  MasteryRecord,
  ProgressResponse,
} from '@codeatlas/shared';
import { AiUnavailableError } from '../ai/index.js';
import { listConcepts } from '../knowledge/index.js';
import {
  attemptEvent,
  generateChecks,
  generatePath,
  gradeAttempt,
  nextMastery,
  toPublicCheck,
  type InternalCheck,
  type MasteryEvent,
  type StoredMasteryRecord,
} from '../learning/index.js';
// pure schedule helpers (imported directly: no analysis or knowledge dependencies)
import { applyReviewAction, dueForReview, MAX_SNOOZE_DAYS } from '../learning/review.js';
import { defaultProfile, masteryProjectId } from '../db/index.js';
import type { AppContext } from '../services/types.js';
import { scopedRecommendations } from './analysis.js';
import { ApiHttpError, notFound, parse } from './errors.js';
import { activeScope, knowledgeContext, projectFromParams, requireAnalysis, requireProject, safeConcept } from './helpers.js';
import {
  checkAnswerBody,
  createPathBody,
  entityId,
  idParam,
  lessonProgressBody,
  pathOrderBody,
  profilePatch,
  progressUpdateBody,
} from './schemas.js';

function curatedToInternal(concept: Concept, k: ConceptCheck): InternalCheck {
  return {
    id: k.id,
    kind: 'multiple-choice',
    prompt: k.prompt,
    options: [...k.options],
    hints: [],
    conceptId: concept.id,
    evaluation: 'deterministic',
    depth: k.depth,
    answer: { optionIndex: k.answerIndex },
    explanation: k.explanation,
    evidence: [],
    subjectId: concept.id,
  };
}

function findCuratedCheck(checkId: string): InternalCheck | null {
  let concepts: Concept[] = [];
  try {
    concepts = listConcepts();
  } catch {
    return null;
  }
  for (const c of concepts) {
    const k = (c.checks ?? []).find((x) => x.id === checkId);
    if (k) return curatedToInternal(c, k);
  }
  return null;
}

/**
 * POST /api/projects/:id/progress/:subjectId/review - spaced review choices for one subject.
 * (Not in shared/src/api.ts yet; the web client mirrors this body type.)
 *   { action: 'snooze', days: 1..60 } | { action: 'off' } | { action: 'on' }  -> MasteryRecord
 */
const reviewActionBody = z.discriminatedUnion('action', [
  z.object({ action: z.literal('snooze'), days: z.number().int().min(1).max(MAX_SNOOZE_DAYS) }).strict(),
  z.object({ action: z.literal('off') }).strict(),
  z.object({ action: z.literal('on') }).strict(),
]);

/** A progress subject of this project: "project:<this project>:..." or a known concept id. */
function assertSubjectOf(projectId: string, subjectId: string): void {
  if (subjectId.startsWith('project:')) {
    if (!subjectId.startsWith(`project:${projectId}:`)) {
      throw new ApiHttpError(400, 'invalid_subject', 'The subject belongs to a different project.', 'Use a subject id of this project.');
    }
  } else if (!safeConcept(subjectId)) {
    throw new ApiHttpError(404, 'concept_not_found', 'Unknown concept id.', 'Use a concept id from the library or "project:<projectId>:<nodeId|flowId>".');
  }
}

function summarize(mastery: MasteryRecord[]): ProgressResponse['summary'] {
  const count = (s: MasteryRecord['state']) => mastery.filter((m) => m.state === s).length;
  return {
    tracked: mastery.length,
    explored: count('explored'),
    practiced: count('practiced'),
    demonstrated: count('demonstrated'),
    needsReview: count('needs-review'),
  };
}

export function registerLearningRoutes(app: FastifyInstance, ctx: AppContext): void {
  // ---------------------------------------------------------------- profile
  app.get('/api/profile', async (): Promise<LearnerProfile> => ctx.repos.learning.getProfile());

  app.put('/api/profile', async (req): Promise<LearnerProfile> => {
    const patch = parse(profilePatch, req.body ?? {});
    const current = ctx.repos.learning.getProfile();
    const next: LearnerProfile = { ...current };
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined) (next as unknown as Record<string, unknown>)[k] = v;
    }
    return ctx.repos.learning.saveProfile(next);
  });

  app.post('/api/profile/reset', async (): Promise<LearnerProfile> => ctx.repos.learning.saveProfile(defaultProfile()));

  // ---------------------------------------------------------------- learning paths
  app.get('/api/projects/:id/learning/paths', async (req): Promise<LearningPathsResponse> => {
    const project = projectFromParams(ctx, req);
    return { paths: ctx.repos.learning.listPaths(project.id), progress: ctx.repos.learning.listLessonProgress(project.id) };
  });

  app.post('/api/projects/:id/learning/paths', async (req): Promise<LearningPath> => {
    const project = projectFromParams(ctx, req);
    const body = parse(createPathBody, req.body ?? {});
    const scope = requireAnalysis(ctx, project, 'active');
    const path = generatePath(knowledgeContext(ctx, scope, { withAi: false }), body.goal);
    const saved: LearningPath = { ...path, projectId: project.id, revisionId: path.revisionId || scope.revision.id };
    return ctx.repos.learning.savePath(saved);
  });

  app.put('/api/projects/:id/learning/paths/:pathId/order', async (req): Promise<LearningPath> => {
    const p = parse(z.object({ id: idParam, pathId: entityId }), req.params, 'params');
    const project = requireProject(ctx, p.id);
    const body = parse(pathOrderBody, req.body ?? {});
    const path = ctx.repos.learning.getPath(project.id, p.pathId);
    if (!path) throw notFound('Learning path');
    const byId = new Map(path.lessons.map((l) => [l.id, l]));
    const unknown = body.lessonIds.filter((id) => !byId.has(id));
    if (unknown.length) throw new ApiHttpError(400, 'invalid_request', `Unknown lesson id(s): ${unknown.slice(0, 5).join(', ')}.`);
    if (new Set(body.lessonIds).size !== body.lessonIds.length) throw new ApiHttpError(400, 'invalid_request', 'Lesson ids must not repeat.');
    const ordered = body.lessonIds.map((id) => byId.get(id)!);
    const omitted = path.lessons.filter((l) => !body.lessonIds.includes(l.id));
    const updated: LearningPath = { ...path, lessons: [...ordered, ...omitted] };
    ctx.repos.db.tx(() => {
      ctx.repos.learning.savePath(updated);
      // lessons left out of the new order are recorded as skipped (user choice, reversible)
      for (const l of omitted) ctx.repos.learning.setLessonProgress(project.id, { pathId: path.id, lessonId: l.id, status: 'skipped' });
    });
    return updated;
  });

  app.put('/api/projects/:id/learning/progress', async (req): Promise<LessonProgress> => {
    const project = projectFromParams(ctx, req);
    const body = parse(lessonProgressBody, req.body ?? {});
    const path = ctx.repos.learning.getPath(project.id, body.pathId);
    if (!path) throw notFound('Learning path');
    if (!path.lessons.some((l) => l.id === body.lessonId)) throw notFound('Lesson');
    return ctx.repos.learning.setLessonProgress(project.id, body);
  });

  // ---------------------------------------------------------------- checks
  app.get('/api/projects/:id/checks', async (req): Promise<ChecksResponse> => {
    const project = projectFromParams(ctx, req);
    const q = parse(
      z.object({ subject: entityId.optional(), limit: z.coerce.number().int().min(1).max(100).optional() }),
      req.query ?? {},
      'query',
    );
    const scope = requireAnalysis(ctx, project, 'active');
    const checks = generateChecks(knowledgeContext(ctx, scope, { withAi: false }), q.subject);
    return { checks: checks.slice(0, q.limit ?? 20).map(toPublicCheck) };
  });

  app.post('/api/projects/:id/checks/:checkId/attempt', async (req): Promise<AttemptResponse> => {
    const p = parse(z.object({ id: idParam, checkId: entityId }), req.params, 'params');
    const project = requireProject(ctx, p.id);
    const answer = parse(checkAnswerBody, req.body ?? {});
    const scope = requireAnalysis(ctx, project, 'active');
    const kctx = knowledgeContext(ctx, scope);
    let check: InternalCheck | null = null;
    try {
      check = generateChecks(kctx).find((c) => c.id === p.checkId) ?? null;
    } catch (err) {
      ctx.log.warn({ code: (err as Error).name }, 'check generation failed');
    }
    check = check ?? findCuratedCheck(p.checkId);
    if (!check) throw new ApiHttpError(404, 'check_not_found', 'Check not found for the active revision.', 'Load the checks again; they may have changed after a refresh.');

    let graded: Awaited<ReturnType<typeof gradeAttempt>>;
    try {
      graded = await gradeAttempt(kctx, check, answer);
    } catch (err) {
      if (err instanceof AiUnavailableError) {
        throw new ApiHttpError(503, `ai_${err.reason}`, err.message, 'Try again later, or use self-assessment with the rubric.');
      }
      throw err;
    }
    const subjectId = check.subjectId;
    let mastery: StoredMasteryRecord | null = null;
    const foreignProjectSubject = subjectId.startsWith('project:') && !subjectId.startsWith(`project:${project.id}:`);
    if (subjectId && !foreignProjectSubject) {
      const pid = masteryProjectId(subjectId, project.id);
      // the stored record carries per-check evidence: only distinct checks count toward "demonstrated"
      const prev = ctx.repos.learning.getMasteryRecord(subjectId);
      // attemptEvent passes the score (rubric / AI-graded attempts are judged by it) and the check id
      mastery = nextMastery(prev, subjectId, pid, attemptEvent({ ...graded, checkId: check.id }), pid ? scope.revision.id : null);
    }
    const result: AttemptResponse = { ...graded, checkId: check.id, mastery: null };
    ctx.repos.db.tx(() => {
      // saveMastery returns the client-visible record (internal evidence stays on the server)
      if (mastery) result.mastery = ctx.repos.learning.saveMastery(mastery);
      ctx.repos.learning.recordAttempt({ projectId: project.id, revisionId: scope.revision.id, checkId: check.id, subjectId, answer, result });
    });
    return result;
  });

  // ---------------------------------------------------------------- progress / mastery
  app.get('/api/projects/:id/progress', async (req): Promise<ProgressResponse> => {
    const project = projectFromParams(ctx, req);
    const mastery = ctx.repos.learning.masteryForProject(project.id);
    const scope = activeScope(ctx, project);
    return {
      mastery,
      recommendations: scope ? scopedRecommendations(ctx, scope) : [],
      summary: summarize(mastery),
      // spaced review: subjects whose review date has passed, oldest first
      dueForReview: dueForReview(mastery),
    };
  });

  app.post('/api/projects/:id/progress/:subjectId', async (req): Promise<MasteryRecord> => {
    const p = parse(z.object({ id: idParam, subjectId: entityId }), req.params, 'params');
    const project = requireProject(ctx, p.id);
    const body = parse(progressUpdateBody, req.body ?? {});
    const subjectId = p.subjectId;
    assertSubjectOf(project.id, subjectId);
    const event: MasteryEvent =
      body.action === 'correct'
        ? { type: 'correct', state: body.state!, note: body.note }
        : body.action === 'explored'
          ? { type: 'explored' }
          : body.action === 'self-reported'
            ? { type: 'self-reported' }
            : { type: 'reset' };
    const pid = masteryProjectId(subjectId, project.id);
    // a "correct" action may lower a state or set self-reported, but never grants practiced or
    // demonstrated beyond what the stored check results support (nextMastery enforces it)
    const prev = ctx.repos.learning.getMasteryRecord(subjectId);
    const next = nextMastery(prev, subjectId, pid, event, pid ? project.activeRevisionId : null);
    return ctx.repos.learning.saveMastery(next);
  });

  // spaced review: snooze, turn off or turn on review for one subject (state, basis and evidence untouched)
  app.post('/api/projects/:id/progress/:subjectId/review', async (req): Promise<MasteryRecord> => {
    const p = parse(z.object({ id: idParam, subjectId: entityId }), req.params, 'params');
    const project = requireProject(ctx, p.id);
    const body = parse(reviewActionBody, req.body ?? {});
    assertSubjectOf(project.id, p.subjectId);
    const rec = ctx.repos.learning.getMasteryRecord(p.subjectId);
    if (!rec) throw new ApiHttpError(404, 'progress_not_found', 'No progress is recorded for this subject yet.', 'Answer a practice check on it first.');
    const out = applyReviewAction(rec, body);
    if (!out.ok) throw new ApiHttpError(out.code === 'invalid_days' ? 400 : 409, out.code, out.message, out.recovery);
    return ctx.repos.learning.saveMastery(out.record);
  });

  app.post('/api/recommendations/:id/dismiss', async (req): Promise<{ ok: true }> => {
    const { id } = parse(z.object({ id: entityId }), req.params, 'params');
    ctx.repos.learning.dismissRecommendation(id, null);
    return { ok: true };
  });
}
