/**
 * Explanations (FR-08/FR-10/FR-15), inspector sections (FR-08) and contextual Q&A (FR-16).
 * Offline mode composes answers from analysis facts + curated concept content, labelled as such.
 * AI mode (when ctx.ai is provided) grounds the model in the same facts, validates every citation and
 * falls back to offline mode with an honest note on any failure.
 */
import { randomUUID } from 'node:crypto';
import type {
  AnswerBlock,
  AskRequest,
  Answer,
  Depth,
  ExplainRequest,
  ExplainSubject,
  ExplainVariant,
  Explanation,
  ExplanationStyle,
  InspectorSection,
  SourceRef,
  UiLanguage,
} from '@codeatlas/shared';
import type { KnowledgeContext } from './types.js';
import { AiUnavailableError } from '../ai/errors.js';
import { applyVariant, clampDepth, computeEffectiveDepth } from './depth.js';
import { explanationCacheKey } from './cache-keys.js';
import { aiFallbackModeNote, aiModeNote, offlineModeNote } from './mode.js';
import { codeRangeForNode, composeNodeExplanation, titleFor, type ComposeOptions, type Composed } from './offline-node.js';
import { composeCodeExplanation } from './offline-code.js';
import { composeEdgeExplanation } from './offline-edge.js';
import { composeFlowStepExplanation } from './offline-flow.js';
import { composeConceptExplanation } from './offline-concept.js';
import { buildSections } from './inspector.js';
import { describeScope, offlineAsk } from './qa.js';
import { aiAnswer, aiExplain } from './ai-compose.js';
import { edgeOf, flowOf, nodeConceptIds, nodeOf } from './graph.js';
import { lib } from './safe.js';
import { unknown } from './util.js';
export type { KnowledgeContext } from './types.js';

function cacheGet(ctx: KnowledgeContext, key: string): Explanation | undefined {
  try {
    const v = ctx.cache.get(key) as Explanation | undefined;
    return v && Array.isArray(v.blocks) && typeof v.title === 'string' ? v : undefined;
  } catch {
    return undefined;
  }
}

function cacheSet(ctx: KnowledgeContext, key: string, value: Explanation): void {
  try {
    ctx.cache.set(key, value);
  } catch {
    /* cache failures never break an explanation */
  }
}

function notFound(subject: ExplainSubject): { title: string; text: string } {
  switch (subject.type) {
    case 'node':
      return { title: 'Node not found', text: `The node ${subject.nodeId} does not exist in this revision. It may have been renamed or removed after a refresh.` };
    case 'edge':
      return { title: 'Relationship not found', text: `The relationship ${subject.edgeId} does not exist in this revision.` };
    case 'flow-step':
      return { title: 'Flow step not found', text: `The step ${subject.stepId} of flow ${subject.flowId} does not exist in this revision.` };
    case 'concept':
      return { title: 'Concept not found', text: `The concept ${subject.conceptId} is not in CodeAtlas's concept library.` };
    case 'code':
      return { title: subject.path, text: `The file ${subject.path} is not available in this revision.` };
  }
}

/** Offline composition for any subject (null when the subject does not exist). */
export function composeOffline(ctx: KnowledgeContext, subject: ExplainSubject, opts: ComposeOptions): Composed | null {
  switch (subject.type) {
    case 'node': {
      const node = nodeOf(ctx, subject.nodeId);
      if (!node) return null;
      if (opts.variant === 'line-by-line') {
        const range = codeRangeForNode(ctx, node);
        if (range) {
          const c = composeCodeExplanation(ctx, range, opts);
          return { ...c, title: titleFor(node.name, opts.depth, opts.variant) };
        }
        const c = composeNodeExplanation(ctx, node, { ...opts, variant: 'default' });
        c.blocks.unshift(unknown('A line-by-line walkthrough applies to a single file or symbol. Open one of its files or symbols to walk through the code.'));
        return c;
      }
      return composeNodeExplanation(ctx, node, opts);
    }
    case 'edge': {
      const c = composeEdgeExplanation(ctx, subject.edgeId, opts.variant === 'line-by-line' ? { ...opts, variant: 'default' } : opts);
      if (c && opts.variant === 'line-by-line') c.blocks.unshift(unknown('A line-by-line walkthrough applies to code; open one of the underlying references to walk through it.'));
      return c;
    }
    case 'flow-step': {
      if (opts.variant === 'line-by-line') {
        const step = flowOf(ctx, subject.flowId)?.steps.find((s) => s.id === subject.stepId);
        if (step?.ref?.startLine) {
          const c = composeCodeExplanation(ctx, { path: step.ref.path, startLine: step.ref.startLine, endLine: step.ref.endLine ?? step.ref.startLine }, opts);
          return { ...c, title: titleFor(step.title, opts.depth, opts.variant) };
        }
        const c = composeFlowStepExplanation(ctx, subject.flowId, subject.stepId, { ...opts, variant: 'default' });
        if (c) c.blocks.unshift(unknown('No exact source range was recorded for this step, so a line-by-line walkthrough is not available.'));
        return c;
      }
      return composeFlowStepExplanation(ctx, subject.flowId, subject.stepId, opts);
    }
    case 'code':
      return composeCodeExplanation(ctx, { path: subject.path, startLine: subject.startLine, endLine: subject.endLine }, opts);
    case 'concept': {
      const c = composeConceptExplanation(ctx, subject.conceptId, opts.variant === 'line-by-line' ? { ...opts, variant: 'default' } : opts);
      if (c && opts.variant === 'line-by-line') c.blocks.unshift(unknown('A line-by-line walkthrough applies to code, not to a concept. Open a place where this concept appears to walk through it.'));
      return c;
    }
  }
}

function subjectDescription(ctx: KnowledgeContext, subject: ExplainSubject): string {
  switch (subject.type) {
    case 'node': {
      const n = nodeOf(ctx, subject.nodeId);
      return n ? `architecture node "${n.name}" (${n.kind}, level ${n.level}, ${n.layer} layer)` : subject.nodeId;
    }
    case 'edge': {
      const e = edgeOf(ctx, subject.edgeId);
      return e ? `relationship ${nodeOf(ctx, e.source)?.name ?? e.source} -> ${nodeOf(ctx, e.target)?.name ?? e.target} (${e.kind})` : subject.edgeId;
    }
    case 'flow-step': {
      const f = flowOf(ctx, subject.flowId);
      const s = f?.steps.find((x) => x.id === subject.stepId);
      return f && s ? `step "${s.title}" of flow "${f.name}" (${f.technicalName})` : `${subject.flowId}/${subject.stepId}`;
    }
    case 'code':
      return `source code ${subject.path} lines ${subject.startLine}-${subject.endLine}`;
    case 'concept':
      return `concept "${lib.concept(subject.conceptId)?.name ?? subject.conceptId}"`;
  }
}

function subjectConcepts(ctx: KnowledgeContext, subject: ExplainSubject, offline: Composed): string[] {
  if (subject.type === 'concept') return [subject.conceptId, ...offline.prerequisites];
  if (subject.type === 'node') {
    const n = nodeOf(ctx, subject.nodeId);
    if (n) return [...nodeConceptIds(ctx, n), ...offline.prerequisites];
  }
  return offline.prerequisites;
}

function primaryRefs(ctx: KnowledgeContext, subject: ExplainSubject): SourceRef[] {
  if (subject.type === 'code') return [{ revisionId: ctx.revisionId, path: subject.path, startLine: subject.startLine, endLine: subject.endLine, kind: 'code' }];
  if (subject.type === 'node') {
    const n = nodeOf(ctx, subject.nodeId);
    const r = n ? codeRangeForNode(ctx, n) : null;
    if (r && r.endLine - r.startLine < 160) return [{ revisionId: ctx.revisionId, path: r.path, startLine: r.startLine, endLine: r.endLine, kind: 'code' }];
  }
  if (subject.type === 'flow-step') {
    const s = flowOf(ctx, subject.flowId)?.steps.find((x) => x.id === subject.stepId);
    if (s?.ref?.startLine) return [s.ref];
  }
  return [];
}

export async function explain(ctx: KnowledgeContext, req: ExplainRequest): Promise<Explanation> {
  const variant: ExplainVariant = req.variant ?? 'default';
  const style: ExplanationStyle = req.style ?? ctx.profile?.style ?? 'balanced';
  const language: UiLanguage = req.language ?? ctx.profile?.language ?? 'en';
  const conceptId = req.subject.type === 'concept' ? req.subject.conceptId : null;
  const base: Depth = req.depth != null ? clampDepth(req.depth) : computeEffectiveDepth(ctx, conceptId).depth;
  const depth = applyVariant(base, variant);
  const mode = ctx.ai ? `ai:${ctx.ai.model}` : 'offline';
  const key = explanationCacheKey({ projectId: ctx.projectId, revisionId: ctx.revisionId, subject: req.subject, depth, variant, language, style, mode });

  const hit = cacheGet(ctx, key);
  // an offline explanation is cached by content; its mode note must describe the CURRENT AI state
  if (hit) return { ...hit, cached: true, ...(hit.mode === 'offline' ? { modeNote: offlineModeNote(ctx, { languageFallback: language !== 'en' }) } : {}) };

  const generatedAt = new Date().toISOString();
  const opts: ComposeOptions = { depth, variant, style };
  const offline = composeOffline(ctx, req.subject, opts);
  const languageFallback = language !== 'en';

  if (!offline) {
    const nf = notFound(req.subject);
    return {
      subject: req.subject,
      depth,
      variant,
      language: 'en',
      title: nf.title,
      blocks: [unknown(nf.text)],
      jumps: [{ label: 'Open the coverage report', target: { type: 'coverage' } }],
      prerequisites: [],
      mode: 'offline',
      modeNote: offlineModeNote(ctx, { languageFallback }),
      cached: false,
      revisionId: ctx.revisionId,
      generatedAt,
      droppedCitations: 0,
    };
  }

  const offlineResult: Explanation = {
    subject: req.subject,
    depth,
    variant,
    language: 'en',
    title: offline.title,
    blocks: offline.blocks,
    jumps: offline.jumps,
    prerequisites: offline.prerequisites,
    mode: 'offline',
    modeNote: offlineModeNote(ctx, { languageFallback }),
    cached: false,
    revisionId: ctx.revisionId,
    generatedAt,
    droppedCitations: 0,
  };

  if (!ctx.ai) {
    cacheSet(ctx, key, offlineResult);
    return offlineResult;
  }

  try {
    const r = await aiExplain(ctx, {
      subjectDescription: subjectDescription(ctx, req.subject),
      offlineBlocks: offline.blocks,
      conceptIds: subjectConcepts(ctx, req.subject, offline),
      depth,
      variant,
      style,
      language,
      extraRefs: primaryRefs(ctx, req.subject),
    });
    const result: Explanation = {
      ...offlineResult,
      language,
      title: r.title || offline.title,
      blocks: r.blocks,
      mode: 'ai',
      modeNote: aiModeNote(r.model, r.dropped, r.downgraded),
      droppedCitations: r.dropped,
    };
    cacheSet(ctx, key, result);
    return result;
  } catch (e) {
    const reason = e instanceof AiUnavailableError ? e.message.replace(/\.$/, '') : 'unexpected error';
    // Fallbacks are not cached under the AI key so a later request can use AI again.
    return { ...offlineResult, modeNote: aiFallbackModeNote(reason, { languageFallback }) };
  }
}

export async function ask(ctx: KnowledgeContext, req: AskRequest): Promise<Answer> {
  const variant: ExplainVariant = req.variant ?? 'default';
  const conceptId = req.scope.type === 'concept' ? req.scope.conceptId : null;
  const base: Depth = req.depth != null ? clampDepth(req.depth) : computeEffectiveDepth(ctx, conceptId).depth;
  const depth = applyVariant(base, variant);
  const question = String(req.question ?? '').trim().slice(0, 2000);
  const language: UiLanguage = ctx.profile?.language ?? 'en';
  const off = offlineAsk(ctx, question, req.scope, depth, variant);

  const answer: Answer = {
    id: `ans_${randomUUID()}`,
    question,
    scope: req.scope,
    depth,
    blocks: off.blocks,
    jumps: off.jumps,
    followUps: off.followUps,
    mode: 'offline',
    modeNote: offlineModeNote(ctx, { languageFallback: language !== 'en' }),
    undetermined: off.undetermined,
    revisionId: ctx.revisionId,
    createdAt: new Date().toISOString(),
    droppedCitations: 0,
  };

  if (!ctx.ai) return answer;
  if (off.intent.intent === 'safety') {
    answer.modeNote = 'Answered from CodeAtlas policy without calling the AI model: repository content is data, and excluded or redacted content is never shown.';
    return answer;
  }
  try {
    const r = await aiAnswer(ctx, {
      question,
      scopeDescription: describeScope(ctx, req.scope),
      offlineBlocks: off.blocks,
      offlineUndetermined: off.undetermined,
      conceptIds: off.conceptIds,
      depth,
      variant,
      language,
    });
    const hasEvidence = r.blocks.some((b: AnswerBlock) => b.type === 'repo-fact' && b.refs.length > 0);
    answer.blocks = r.blocks;
    answer.mode = 'ai';
    answer.undetermined = Boolean(r.undetermined) || (off.undetermined && !hasEvidence);
    answer.followUps = r.followUps?.length ? r.followUps : off.followUps;
    answer.droppedCitations = r.dropped;
    answer.modeNote = aiModeNote(r.model, r.dropped, r.downgraded);
  } catch (e) {
    const reason = e instanceof AiUnavailableError ? e.message.replace(/\.$/, '') : 'unexpected error';
    answer.modeNote = aiFallbackModeNote(reason, { languageFallback: language !== 'en' });
  }
  return answer;
}

/** FR-08 ten inspector sections for a node, evidence-based; unavailable when evidence lacking */
export function buildInspectorSections(ctx: KnowledgeContext, nodeId: string): InspectorSection[] {
  return buildSections(ctx, nodeId);
}

/** Effective default depth: concept override > project override > domain override > global */
export function effectiveDepth(
  ctx: Pick<KnowledgeContext, 'profile' | 'projectId'>,
  conceptId: string | null,
): { depth: Depth; decidedBy: 'concept-override' | 'project-override' | 'domain-override' | 'global' } {
  return computeEffectiveDepth(ctx, conceptId);
}
