/**
 * Learning: the learner profile, the guided tour, answers to the library's questions about ideas, and what the reader
 * has done with each idea. Right answers never leave the server; opening an idea never counts as more than "opened".
 * Progress is kept per idea of the library and is the same in every project.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AttemptResponse, LearnerProfile, MasteryRecord, Project, ProgressResponse, TourResponse } from '@codeatlas/shared';
import { defaultProfile } from '../db/index.js';
import { applyReviewAction, attemptEvent, dueForReview, findQuestion, gradeOption, nextMastery, ownWordsFeedback, summarizeMastery, tourStops, type MasteryEvent } from '../learning/index.js';
// read while the routes are set up, so taken from their own files
import { MAX_SNOOZE_DAYS } from '../learning/review.js';
import { TOUR_STOP_IDS } from '../learning/tour.js';
import type { AppContext } from '../services/types.js';
import { ApiHttpError, notFound, parse } from './errors.js';
import { projectFromParams, requireAnalysis, requireProject, safeConcept } from './helpers.js';
import { checkAnswerBody, entityId, idParam, profilePatch, progressUpdateBody } from './schemas.js';

/** the row of learning_paths that the ticks of the tour belong to */
const TOUR = 'tour';

/** POST /api/projects/:id/progress/:subjectId/review { action: 'snooze', days } | { action: 'off' } | { action: 'on' } -> MasteryRecord */
const reviewActionBody = z.discriminatedUnion('action', [
  z.object({ action: z.literal('snooze'), days: z.number().int().min(1).max(MAX_SNOOZE_DAYS) }).strict(),
  z.object({ action: z.literal('off') }).strict(),
  z.object({ action: z.literal('on') }).strict(),
]);

const tourStopParams = z.object({ id: idParam, stopId: z.enum(TOUR_STOP_IDS as [string, ...string[]]) });
const tourStopBody = z.object({ done: z.boolean() }).strict();

/** Progress is kept per idea; records about parts of one project, written by earlier versions, are not shown. */
const isIdea = (m: MasteryRecord): boolean => m.subjectId.startsWith('concept:');

function requireIdea(subjectId: string): string {
  const concept = safeConcept(subjectId);
  if (!concept) throw new ApiHttpError(404, 'concept_not_found', 'This idea is not in the library.', 'Open an idea from the Learn page.');
  return concept.id;
}

export function registerLearningRoutes(app: FastifyInstance, ctx: AppContext): void {
  // ---------------------------------------------------------------- profile
  app.get('/api/profile', async (): Promise<LearnerProfile> => ctx.repos.learning.getProfile());

  app.put('/api/profile', async (req): Promise<LearnerProfile> => {
    const patch = parse(profilePatch, req.body ?? {});
    const next: LearnerProfile = { ...ctx.repos.learning.getProfile() };
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined) (next as unknown as Record<string, unknown>)[k] = v;
    }
    return ctx.repos.learning.saveProfile(next);
  });

  app.post('/api/profile/reset', async (): Promise<LearnerProfile> => ctx.repos.learning.saveProfile(defaultProfile()));

  // ---------------------------------------------------------------- guided tour
  const tour = (project: Project): TourResponse => {
    const scope = requireAnalysis(ctx, project, 'active');
    const done = new Set(
      ctx.repos.learning
        .listLessonProgress(project.id)
        .filter((p) => p.pathId === TOUR && p.status === 'completed')
        .map((p) => p.lessonId),
    );
    const { bundle } = scope.entry;
    return { revisionId: scope.revision.id, state: bundle.insight ? 'ready' : 'needs-update', stops: tourStops(bundle, done) };
  };

  app.get('/api/projects/:id/learning/tour', async (req): Promise<TourResponse> => tour(projectFromParams(ctx, req)));

  app.put('/api/projects/:id/learning/tour/:stopId', async (req): Promise<TourResponse> => {
    const p = parse(tourStopParams, req.params, 'params');
    const project = requireProject(ctx, p.id);
    const { done } = parse(tourStopBody, req.body ?? {});
    ctx.repos.db.tx(() => {
      keepTourRow(ctx, project);
      ctx.repos.learning.setLessonProgress(project.id, { pathId: TOUR, lessonId: p.stopId, status: done ? 'completed' : 'not-started' });
    });
    return tour(project);
  });

  // ---------------------------------------------------------------- answers to the library's questions
  app.post('/api/projects/:id/checks/:checkId/attempt', async (req): Promise<AttemptResponse> => {
    const p = parse(z.object({ id: idParam, checkId: entityId }), req.params, 'params');
    const project = requireProject(ctx, p.id);
    const answer = parse(checkAnswerBody, req.body ?? {});
    const check = findQuestion(p.checkId);
    const concept = check ? safeConcept(check.conceptId) : undefined;
    if (!check || !concept) throw new ApiHttpError(404, 'check_not_found', 'This question is not in the library.', 'Open the idea again; its questions may have changed.');
    const graded = check.kind === 'self-explain' ? await ownWordsFeedback(ctx, project, concept, check, answer) : gradeOption(check, answer);
    const result: AttemptResponse = { ...graded, mastery: null };
    ctx.repos.db.tx(() => {
      const prev = ctx.repos.learning.getMasteryRecord(check.subjectId);
      result.mastery = ctx.repos.learning.saveMastery(nextMastery(prev, check.subjectId, null, attemptEvent(graded), null));
      ctx.repos.learning.recordAttempt({ projectId: project.id, revisionId: project.activeRevisionId, checkId: check.id, subjectId: check.subjectId, answer, result });
    });
    return result;
  });

  // ---------------------------------------------------------------- progress
  app.get('/api/projects/:id/progress', async (req): Promise<ProgressResponse> => {
    const project = projectFromParams(ctx, req);
    const all = ctx.repos.learning.masteryForProject(project.id);
    const mastery = all.filter(isIdea);
    const lessons = ctx.repos.learning.listLessonProgress(project.id).filter((p) => p.pathId !== TOUR).length;
    const parts = all.filter((m) => !isIdea(m) && m.projectId === project.id).length;
    return { mastery, summary: summarizeMastery(mastery), dueForReview: dueForReview(mastery), ...(lessons || parts ? { earlier: { lessons, parts } } : {}) };
  });

  app.post('/api/projects/:id/progress/:subjectId', async (req): Promise<MasteryRecord> => {
    const p = parse(z.object({ id: idParam, subjectId: entityId }), req.params, 'params');
    requireProject(ctx, p.id);
    const subjectId = requireIdea(p.subjectId);
    const body = parse(progressUpdateBody, req.body ?? {});
    const event: MasteryEvent = body.action === 'correct' ? { type: 'correct', state: body.state!, note: body.note } : { type: body.action };
    // a correction may lower a state or say "I know this", but never grants more than the recorded answers support
    return ctx.repos.learning.saveMastery(nextMastery(ctx.repos.learning.getMasteryRecord(subjectId), subjectId, null, event, null));
  });

  // when an idea comes back: later, not at all, or now (state and answers are untouched)
  app.post('/api/projects/:id/progress/:subjectId/review', async (req): Promise<MasteryRecord> => {
    const p = parse(z.object({ id: idParam, subjectId: entityId }), req.params, 'params');
    requireProject(ctx, p.id);
    const subjectId = requireIdea(p.subjectId);
    const body = parse(reviewActionBody, req.body ?? {});
    const rec = ctx.repos.learning.getMasteryRecord(subjectId);
    if (!rec) throw notFound('Progress on this idea', 'Answer one of its questions first.');
    const out = applyReviewAction(rec, body);
    if (!out.ok) throw new ApiHttpError(out.code === 'invalid_days' ? 400 : 409, out.code, out.message, out.recovery);
    return ctx.repos.learning.saveMastery(out.record);
  });
}

/**
 * Lesson progress belongs to a learning path in the database. Generated paths are gone; the tour keeps one row of its
 * own so that its ticks can be stored there.
 */
function keepTourRow(ctx: AppContext, project: Project): void {
  if (ctx.repos.learning.hasPath(project.id, TOUR)) return;
  ctx.repos.learning.savePath({ id: TOUR, projectId: project.id, revisionId: project.activeRevisionId ?? '', title: 'Guided tour', createdAt: new Date().toISOString() });
}
