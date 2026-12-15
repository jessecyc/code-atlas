/**
 * Explanations (FR-15), contextual Q&A with persisted conversations (FR-16) and the concept library (FR-11).
 * Repository content is untrusted: explain/ask modules wrap it as data; this layer validates scope and ids.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  AskRequest,
  AskResponse,
  Concept,
  ConceptDetailResponse,
  ConceptSummary,
  ConversationSummary,
  ExplainRequest,
  ExplainResponse,
  PracticeCheck,
} from '@codeatlas/shared';
import { AiUnavailableError } from '../ai/index.js';
import { ask, effectiveDepth, explain } from '../explain/index.js';
import { listConcepts, searchConcepts } from '../knowledge/index.js';
import type { ConversationRow } from '../db/index.js';
import { track } from '../services/telemetry.js';
import type { AppContext } from '../services/types.js';
import { ApiHttpError, notFound, parse } from './errors.js';
import {
  conceptSummary,
  knowledgeContext,
  projectFromParams,
  requireAnalysis,
  requireProject,
  revisionScope,
  safeConcept,
  type RevisionScope,
} from './helpers.js';
import { askBody, entityId, explainBody, idParam } from './schemas.js';

function aiError(err: unknown): never {
  if (err instanceof AiUnavailableError) {
    throw new ApiHttpError(
      503,
      `ai_${err.reason}`,
      err.message || 'The AI provider is unavailable.',
      'Try again, or switch AI off in Settings to use offline explanations.',
    );
  }
  throw err;
}

/** subject / scope ids must exist in this revision (no cross-revision or invented references) */
function assertSubjectExists(scope: RevisionScope, subject: ExplainRequest['subject'] | AskRequest['scope']): void {
  const { ix, bundle } = scope.entry;
  switch (subject.type) {
    case 'node':
      if (!ix.nodeById.has(subject.nodeId)) throw new ApiHttpError(404, 'node_not_found', 'Node not found in this revision.');
      return;
    case 'edge':
      if (!ix.edgeById.has(subject.edgeId)) throw new ApiHttpError(404, 'edge_not_found', 'Relationship not found in this revision.');
      return;
    case 'flow-step':
    case 'flow': {
      const f = ix.flowById.get(subject.flowId);
      if (!f) throw new ApiHttpError(404, 'flow_not_found', 'Flow not found in this revision.');
      const stepId = 'stepId' in subject ? subject.stepId : undefined;
      if (stepId && !f.steps.some((s) => s.id === stepId)) throw new ApiHttpError(404, 'step_not_found', 'Flow step not found in this revision.');
      return;
    }
    case 'code': {
      const file = bundle.inventory.find((f) => f.path === subject.path);
      if (!file) throw new ApiHttpError(404, 'file_not_found', 'File not found in this revision.');
      if (subject.startLine !== undefined && subject.endLine !== undefined && subject.endLine < subject.startLine) {
        throw new ApiHttpError(400, 'invalid_request', 'endLine must be greater than or equal to startLine.');
      }
      return;
    }
    case 'concept':
      if (!safeConcept(subject.conceptId)) throw new ApiHttpError(404, 'concept_not_found', 'Concept not found in the library.');
      return;
    default:
      return;
  }
}

function conversationSummary(c: ConversationRow, activeRevisionId: string | null): ConversationSummary {
  return {
    id: c.id,
    title: c.title,
    scope: c.scope,
    revisionId: c.revisionId,
    messageCount: c.messageCount,
    updatedAt: c.updatedAt,
    stale: c.revisionId !== activeRevisionId,
  };
}

/** curated concept checks without answers */
function publicConceptChecks(c: Concept): PracticeCheck[] {
  return (c.checks ?? []).map((k) => ({
    id: k.id,
    kind: 'multiple-choice',
    prompt: k.prompt,
    options: [...k.options],
    hints: [],
    conceptId: c.id,
    evaluation: 'deterministic',
    depth: k.depth,
  }));
}

function summaries(ids: string[] | undefined): ConceptSummary[] {
  const out: ConceptSummary[] = [];
  for (const id of ids ?? []) {
    const c = safeConcept(id);
    if (c) out.push(conceptSummary(c));
  }
  return out;
}

export function registerKnowledgeRoutes(app: FastifyInstance, ctx: AppContext): void {
  const P = '/api/projects/:id/revisions/:rev';

  // ---------------------------------------------------------------- explain
  app.post(`${P}/explain`, async (req): Promise<ExplainResponse> => {
    const scope = revisionScope(ctx, req);
    const body = parse(explainBody, req.body ?? {}) as ExplainRequest;
    assertSubjectExists(scope, body.subject);
    const t0 = Date.now();
    let res: ExplainResponse;
    try {
      res = await explain(knowledgeContext(ctx, scope), body);
    } catch (err) {
      track(ctx, { name: 'explain', projectId: scope.project.id, durationMs: Date.now() - t0, code: 'error' });
      aiError(err);
    }
    track(ctx, { name: 'explain', projectId: scope.project.id, durationMs: Date.now() - t0, code: res.cached ? 'cache' : res.mode });
    if (res.cached) track(ctx, { name: 'explain.cache-hit', projectId: scope.project.id });
    return res;
  });

  // ---------------------------------------------------------------- ask (+ persisted conversations)
  app.post(`${P}/ask`, async (req): Promise<AskResponse> => {
    const scope = revisionScope(ctx, req);
    const body = parse(askBody, req.body ?? {}) as AskRequest;
    assertSubjectExists(scope, body.scope);
    let conversation: ConversationRow | null = null;
    if (body.conversationId) {
      conversation = ctx.repos.workspace.getConversation(scope.project.id, body.conversationId);
      if (!conversation) throw notFound('Conversation', 'Start a new conversation.');
      // never mix evidence from different revisions in one conversation: continue in a new one
      if (conversation.revisionId !== scope.revision.id) conversation = null;
    }
    const t0 = Date.now();
    let answer: Awaited<ReturnType<typeof ask>>;
    try {
      answer = await ask(knowledgeContext(ctx, scope), body);
    } catch (err) {
      track(ctx, { name: 'ask', projectId: scope.project.id, durationMs: Date.now() - t0, code: 'error' });
      aiError(err);
    }
    if (!conversation) {
      const title = body.question.replace(/\s+/g, ' ').trim().slice(0, 80);
      conversation = ctx.repos.workspace.createConversation({
        projectId: scope.project.id,
        revisionId: scope.revision.id,
        title: title || 'Question',
        scope: body.scope,
      });
    }
    ctx.repos.workspace.addAnswer(scope.project.id, conversation.id, answer);
    track(ctx, { name: 'ask', projectId: scope.project.id, durationMs: Date.now() - t0, code: answer.mode });
    return { ...answer, conversationId: conversation.id };
  });

  app.get('/api/projects/:id/conversations', async (req): Promise<{ conversations: ConversationSummary[] }> => {
    const project = projectFromParams(ctx, req);
    return {
      conversations: ctx.repos.workspace.listConversations(project.id).map((c) => conversationSummary(c, project.activeRevisionId)),
    };
  });

  app.get('/api/projects/:id/conversations/:cid', async (req) => {
    const p = parse(z.object({ id: idParam, cid: idParam }), req.params, 'params');
    const project = requireProject(ctx, p.id);
    const c = ctx.repos.workspace.getConversation(project.id, p.cid);
    if (!c) throw notFound('Conversation');
    return { conversation: conversationSummary(c, project.activeRevisionId), answers: ctx.repos.workspace.listAnswers(project.id, c.id) };
  });

  // ---------------------------------------------------------------- concept library
  app.get('/api/concepts', async (req): Promise<{ concepts: ConceptSummary[] }> => {
    const q = parse(z.object({ q: z.string().max(200).optional() }), req.query ?? {}, 'query');
    const term = q.q?.trim() ?? '';
    const list = term ? searchConcepts(term) : listConcepts();
    return { concepts: list.map(conceptSummary) };
  });

  app.get('/api/concepts/:conceptId', async (req): Promise<ConceptDetailResponse> => {
    const { conceptId } = parse(z.object({ conceptId: entityId }), req.params, 'params');
    const q = parse(z.object({ project: idParam.optional(), rev: idParam.optional() }), req.query ?? {}, 'query');
    const concept = safeConcept(conceptId);
    if (!concept) throw new ApiHttpError(404, 'concept_not_found', 'Concept not found in the library.', 'Search the concept library for related topics.');
    const profile = ctx.repos.learning.getProfile();
    let projectId = '';
    let instance: ConceptDetailResponse['instance'] = null;
    if (q.project) {
      const project = requireProject(ctx, q.project);
      projectId = project.id;
      if (project.activeRevisionId || (q.rev && q.rev !== 'active')) {
        const scope = requireAnalysis(ctx, project, q.rev ?? 'active');
        instance = scope.entry.bundle.conceptInstances.find((c) => c.conceptId === concept.id) ?? null;
      }
    }
    let eff: ConceptDetailResponse['effectiveDepth'];
    try {
      eff = effectiveDepth({ profile, projectId }, concept.id);
    } catch {
      eff = { depth: profile.globalDepth, decidedBy: 'global' };
    }
    let dependents: ConceptSummary[] = [];
    try {
      dependents = listConcepts()
        .filter((c) => (c.prerequisites ?? []).includes(concept.id))
        .map(conceptSummary);
    } catch {
      dependents = [];
    }
    return {
      // curated answer keys stay on the server: the public checks are listed separately without answers
      concept: { ...concept, checks: [] },
      instance,
      mastery: ctx.repos.learning.getMastery(concept.id),
      effectiveDepth: eff,
      prerequisites: summaries(concept.prerequisites),
      dependents,
      related: summaries(concept.related),
      checks: publicConceptChecks(concept),
    };
  });
}
