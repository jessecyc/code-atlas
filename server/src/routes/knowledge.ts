/**
 * Explanations (FR-15), questions in lasting conversations (FR-16) and the library of ideas (FR-11).
 * Without AI only ideas are explained; everything else answers 409 ai_locked with the reason and the next step.
 * This layer checks that what is asked about exists; src/explain treats the content of the project as data.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  Answer,
  AskRequest,
  AskResponse,
  ConceptDetailResponse,
  ConceptSummary,
  ConversationListResponse,
  ConversationSummary,
  ExplainRequest,
  ExplainResponse,
} from '@codeatlas/shared';
import { getEdgeDetail } from '../analysis/query.js';
import { ask, effectiveDepth, explain, provenInstance } from '../explain/index.js';
import { listConcepts, searchConcepts } from '../knowledge/index.js';
import { publicQuestions } from '../learning/questions.js';
import type { ConversationRow } from '../db/index.js';
import { timed, track } from '../services/telemetry.js';
import type { AppContext } from '../services/types.js';
import { ApiHttpError, notFound, parse } from './errors.js';
import {
  conceptSummary,
  projectFromParams,
  requireAnalysis,
  requireProject,
  revisionScope,
  safeConcept,
  type RevisionScope,
} from './helpers.js';
import { askBody, entityId, explainBody, idParam } from './schemas.js';

const missing = (code: string, what: string): ApiHttpError =>
  new ApiHttpError(404, code, `${what} is not in this version of the project.`, 'It may have been renamed or removed. Open the newest version.');

/** what is asked about must be in this version of this project */
function assertSubjectExists(scope: RevisionScope, subject: ExplainRequest['subject'] | AskRequest['scope']): void {
  const { ix, bundle } = scope.entry;
  switch (subject.type) {
    case 'node':
      if (!ix.nodeById.has(subject.nodeId)) throw missing('node_not_found', 'This part');
      return;
    case 'edge':
      if (!getEdgeDetail(ix, subject.edgeId)) throw missing('edge_not_found', 'This connection');
      return;
    case 'flow-step':
    case 'flow': {
      const f = ix.flowById.get(subject.flowId);
      if (!f) throw missing('flow_not_found', 'This');
      const stepId = 'stepId' in subject ? subject.stepId : undefined;
      if (stepId && !f.steps.some((s) => s.id === stepId)) throw missing('step_not_found', 'This step');
      return;
    }
    case 'code': {
      const file = bundle.inventory.find((f) => f.path === subject.path);
      if (!file) throw missing('file_not_found', 'This file');
      if (subject.startLine !== undefined && subject.endLine !== undefined && subject.endLine < subject.startLine) {
        throw new ApiHttpError(400, 'invalid_request', 'The last line must not be before the first one.');
      }
      return;
    }
    case 'concept':
      if (!safeConcept(subject.conceptId)) throw new ApiHttpError(404, 'concept_not_found', 'This idea is not in the library.');
      return;
    default:
      return;
  }
}

/** Answers put together without AI by earlier versions of CodeAtlas were often wrong: they are neither shown nor built upon. */
const byAi = (a: Answer): boolean => a.mode === 'ai';

function answersOf(ctx: AppContext, c: ConversationRow): Answer[] {
  return ctx.repos.workspace.listAnswers(c.projectId, c.id).filter(byAi);
}

function conversationSummary(c: ConversationRow, answers: Answer[], activeRevisionId: string | null): ConversationSummary {
  return {
    id: c.id,
    title: c.title,
    scope: c.scope,
    revisionId: c.revisionId,
    messageCount: answers.length,
    updatedAt: c.updatedAt,
    stale: c.revisionId !== activeRevisionId,
  };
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
    const res = await timed(ctx, 'explain', scope.project.id, () => explain(ctx, scope, body), (r) => (r.cached ? 'cache' : r.mode));
    if (res.cached) track(ctx, { name: 'explain.cache-hit', projectId: scope.project.id });
    return res;
  });

  // ---------------------------------------------------------------- ask (in lasting conversations)
  app.post(`${P}/ask`, async (req): Promise<AskResponse> => {
    const scope = revisionScope(ctx, req);
    const body = parse(askBody, req.body ?? {}) as AskRequest;
    assertSubjectExists(scope, body.scope);
    let conversation = body.conversationId ? ctx.repos.workspace.getConversation(scope.project.id, body.conversationId) : null;
    if (body.conversationId && !conversation) throw notFound('Conversation', 'Start a new conversation.');
    const earlier = conversation ? answersOf(ctx, conversation) : [];
    const answer = await timed(ctx, 'ask', scope.project.id, () => ask(ctx, scope, body, earlier));
    requireProject(ctx, scope.project.id); // it can have been deleted while the model was writing
    // one conversation is about one version: after the project was read again it goes on in a new one
    if (conversation?.revisionId !== scope.revision.id) {
      const title = answer.question.replace(/\s+/g, ' ').slice(0, 80) || 'Question';
      conversation = ctx.repos.workspace.createConversation({ projectId: scope.project.id, revisionId: scope.revision.id, title, scope: body.scope });
    }
    ctx.repos.workspace.addAnswer(scope.project.id, conversation!.id, answer);
    return { ...answer, conversationId: conversation!.id };
  });

  app.get('/api/projects/:id/conversations', async (req): Promise<ConversationListResponse> => {
    const project = projectFromParams(ctx, req);
    let earlierAnswers = 0;
    const conversations = ctx.repos.workspace.listConversations(project.id).flatMap((c) => {
      const all = ctx.repos.workspace.listAnswers(c.projectId, c.id);
      const answers = all.filter(byAi);
      earlierAnswers += all.length - answers.length;
      return answers.length ? [conversationSummary(c, answers, project.activeRevisionId)] : [];
    });
    return { conversations, earlierAnswers };
  });

  app.get('/api/projects/:id/conversations/:cid', async (req) => {
    const p = parse(z.object({ id: idParam, cid: idParam }), req.params, 'params');
    const project = requireProject(ctx, p.id);
    const c = ctx.repos.workspace.getConversation(project.id, p.cid);
    if (!c) throw notFound('Conversation');
    const answers = answersOf(ctx, c);
    return { conversation: conversationSummary(c, answers, project.activeRevisionId), answers };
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
    if (!concept) throw new ApiHttpError(404, 'concept_not_found', 'This idea is not in the library.', 'Search the library for a related one.');
    const profile = ctx.repos.learning.getProfile();
    let projectId = '';
    let instance: ConceptDetailResponse['instance'] = null;
    if (q.project) {
      const project = requireProject(ctx, q.project);
      projectId = project.id;
      if (project.activeRevisionId || (q.rev && q.rev !== 'active')) {
        const scope = requireAnalysis(ctx, project, q.rev ?? 'active');
        instance = provenInstance(scope.entry.bundle, concept.id);
      }
    }
    return {
      // curated answer keys stay on the server: the questions are listed separately without answers
      concept: { ...concept, checks: [] },
      instance,
      mastery: ctx.repos.learning.getMastery(concept.id),
      effectiveDepth: effectiveDepth({ profile, projectId }, concept.id),
      prerequisites: summaries(concept.prerequisites),
      dependents: listConcepts()
        .filter((c) => c.prerequisites.includes(concept.id))
        .map(conceptSummary),
      related: summaries(concept.related),
      checks: publicQuestions(concept),
    };
  });
}
