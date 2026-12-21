/** Explanations on request: ideas from CodeAtlas's own library, everything in a project by AI, written once and kept. */
import { z } from 'zod';
import type { AnalysisBundle, ExplainRequest, ExplainSubject, ExplainVariant, Explanation, ExplanationStyle, TextLevel } from '@codeatlas/shared';
import { LEVEL_DEPTH } from '@codeatlas/shared';
import { ClaimChecker } from '../ai/slots/claims.js';
import { excerpts, factsBlock, readmeBlock } from '../ai/slots/material.js';
import { WRITING_RULES } from '../ai/slots/rules.js';
import type { SlotContext } from '../ai/slots/types.js';
import { ProjectSource } from '../ai/source.js';
import { languageRule } from '../ai/text.js';
import { getConcept } from '../knowledge/index.js';
import { ApiHttpError, notFound } from '../routes/errors.js';
import type { RevisionScope } from '../routes/helpers.js';
import type { AppContext } from '../services/types.js';
import { requestedLevel } from './depth.js';
import { focusOn, type Focus, type Target } from './focus.js';
import { explainIdea } from './library.js';
import { AiLockedError, askModel, requireMaterial, type Prompt, type Written } from './request.js';
import { aiNote, assertProven, checkStatements, LEVEL, rawStatement, statementRules, toBlocks, type CheckedText, type Shape } from './statements.js';
import { explanationKey, findExplanation, saveExplanation, type ExplanationKey, type StoredExplanation } from './stored.js';

const CODE_BUDGET = { lines: 420, chars: 28_000 };
const README_CHARS = 4_000;
const MAX_IDEAS = 5;

const schema = z.object({ statements: z.array(rawStatement), notClear: z.array(z.string()) });

/** "Simpler" and "deeper" are other levels; these are other ways of saying it. */
const MANNER: Partial<Record<ExplainVariant, { rule: string; statements?: number }>> = {
  concrete: { rule: 'Go through one concrete example from beginning to end, with values and names that are in the material.' },
  formal: { rule: 'Use the exact technical terms and define each one; no comparisons with daily life.' },
  shorter: { rule: 'Say only what matters most.', statements: 2 },
  math: { rule: 'Explain the mathematics or statistics in it. When there is none, say so in "notClear" and leave "statements" empty.' },
  'line-by-line': { rule: 'Go through the code to explain from top to bottom; each statement covers a few lines that belong together, and its first quote is from the first of them.', statements: 12 },
};

const STYLE: Partial<Record<ExplanationStyle, string>> = {
  analogy: 'The reader likes comparisons with daily life.',
  formal: 'The reader prefers definitions to comparisons.',
};

interface Wanted {
  level: TextLevel;
  /** absent for the usual explanation and for the ones that are only another level */
  manner: ExplainVariant | null;
  style: ExplanationStyle;
  /** a new one is wanted although there is one */
  rewrite: boolean;
}

export async function explain(app: AppContext, scope: RevisionScope, req: ExplainRequest): Promise<Explanation> {
  const { subject } = req;
  const profile = app.repos.learning.getProfile();
  const reader = { profile, projectId: scope.project.id };
  if (subject.type === 'concept') {
    const concept = getConcept(subject.conceptId);
    if (!concept) throw notFound('Idea');
    const { bundle } = scope.entry;
    const source = new ProjectSource(bundle, (path) => app.repos.projects.getFileContent(scope.project.id, scope.revision.id, path));
    return explainIdea(concept, requestedLevel(reader, req, concept.id), { bundle, revisionId: scope.revision.id, source }, req);
  }
  const material = requireMaterial(app, scope);
  const ctx: SlotContext = { ...material, language: req.language ?? material.language };
  const focus = focusOn(ctx, targetOf(subject));
  if (!focus) throw new ApiHttpError(404, 'nothing_to_explain', 'CodeAtlas has not read any code of this.', 'Files that were left closed are listed under "What was read".');
  const manner = req.variant && MANNER[req.variant] ? req.variant : null;
  const wanted: Wanted = { level: requestedLevel(reader, req, null), manner, style: req.style ?? profile.style, rewrite: req.rewrite ?? false };
  const { explanation, cached } = await findOrWrite(app, ctx, focus, wanted);
  return toExplanation(ctx, req, focus, wanted.level, explanation, cached);
}

function targetOf(subject: Exclude<ExplainSubject, { type: 'concept' }>): Target {
  return subject.type === 'flow-step' ? { type: 'flow', flowId: subject.flowId, stepId: subject.stepId } : subject;
}

/** What was written before is looked up first, because it can be shown whether or not AI may be used now. */
async function findOrWrite(app: AppContext, ctx: SlotContext, focus: Focus, wanted: Wanted): Promise<{ explanation: StoredExplanation; cached: boolean }> {
  const key = explanationKey([wanted.level, wanted.manner ?? 'usual', focus.id], [ctx.language, wanted.style], focus.writtenFrom);
  const stored = wanted.rewrite ? null : findExplanation(app, ctx, key);
  if (stored?.current) return { explanation: stored, cached: true };
  try {
    // the time it was stored, so that it is the same when it is shown again
    const { content, model, at } = await writeOnce(app, ctx, focus, wanted, key);
    return { explanation: { text: content, model, at, versionNumber: ctx.scope.revision.number, current: true, codeChanged: false }, cached: false };
  } catch (error) {
    if (stored && error instanceof AiLockedError) return { explanation: stored, cached: true };
    throw error;
  }
}

type Saved = Written<CheckedText> & { at: string };

const beingWritten = new Map<string, Promise<Saved>>();

/** Two tabs that ask for the same explanation wait for the same request. */
function writeOnce(app: AppContext, ctx: SlotContext, focus: Focus, wanted: Wanted, key: ExplanationKey): Promise<Saved> {
  const id = JSON.stringify([ctx.scope.project.id, key]);
  const running = beingWritten.get(id) ?? write(app, ctx, focus, wanted, key).finally(() => beingWritten.delete(id));
  beingWritten.set(id, running);
  return running;
}

async function write(app: AppContext, ctx: SlotContext, focus: Focus, wanted: Wanted, key: ExplanationKey): Promise<Saved> {
  const shape: Shape = { ...LEVEL[wanted.level], ...(wanted.manner && MANNER[wanted.manner]) };
  const written = await askModel(app, ctx.scope.project.id, explainPrompt(ctx, focus, wanted, shape), (raw) => {
    const checker = new ClaimChecker(ctx.source, ctx.language);
    const text = checkStatements(ctx, shape, raw, checker);
    assertProven(text, raw, shape, checker);
    checker.checkLanguage();
    return text;
  });
  // "cannot tell" may have been bad luck: the next request tries again
  const at = written.content.statements.length ? saveExplanation(app, ctx, key, written) : null;
  return { ...written, at: at ?? new Date().toISOString() };
}

function explainPrompt(ctx: SlotContext, focus: Focus, { level, manner, style }: Wanted, shape: Shape): Prompt<z.infer<typeof schema>> {
  const system = [
    'Task: explain a piece of a project to somebody who has the project on their computer. The piece is named first in the facts; everything else is only there to show what it belongs to and what it works with.',
    WRITING_RULES,
    ['The reader:', LEVEL[level].reader, STYLE[style], manner && MANNER[manner]?.rule].filter(Boolean).join('\n'),
    `Fields of the answer:\n${statementRules(ctx, shape)}`,
    languageRule(ctx.language),
  ];
  const user = [
    'Facts:',
    factsBlock(focus.facts),
    'Code:',
    excerpts(ctx, focus.spans, CODE_BUDGET) || '(none)',
    'README of the project:',
    readmeBlock(ctx, README_CHARS) || '(there is none)',
    languageRule(ctx.language),
  ];
  return { purpose: 'explain', system: system.join('\n\n'), user: user.join('\n\n'), schema, typicalOutputTokens: 1_800 };
}

function toExplanation(ctx: SlotContext, req: ExplainRequest, focus: Focus, level: TextLevel, e: StoredExplanation, cached: boolean): Explanation {
  const older = e.codeChanged ? ` It was written from version ${e.versionNumber}; the code has changed since then.` : '';
  return {
    subject: req.subject,
    depth: LEVEL_DEPTH[level],
    variant: req.variant ?? 'default',
    language: ctx.language,
    title: focus.title,
    blocks: toBlocks(ctx, e.text),
    jumps: [],
    prerequisites: ideasIn(ctx.scope.entry.bundle, focus.files),
    mode: 'ai',
    modeNote: `${aiNote(e.model)}${older}`,
    cached,
    revisionId: ctx.scope.revision.id,
    generatedAt: e.at,
    droppedCitations: e.text.quotesNotFound,
  };
}

/** Ideas of the library that the code in these files provably uses, the most used first. */
function ideasIn(bundle: AnalysisBundle, files: string[]): string[] {
  const here = new Set(files);
  return bundle.conceptInstances
    .filter((c) => c.evidence.status === 'source-confirmed' && c.evidence.method === 'deterministic')
    .map((c) => ({ id: c.conceptId, uses: c.refs.filter((r) => here.has(r.path)).length }))
    .filter((c) => c.uses > 0)
    .sort((a, b) => b.uses - a.uses)
    .slice(0, MAX_IDEAS)
    .map((c) => c.id);
}
