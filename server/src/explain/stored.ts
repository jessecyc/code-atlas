/**
 * Explanations are kept in the AI store: they belong to the code they were written from, so they are there at no cost
 * after the project is read again, the model is switched, the limit is reached or AI is turned off.
 */
import { createHash } from 'node:crypto';
import { ANALYSIS_VERSION } from '@codeatlas/shared';
import type { SlotContext } from '../ai/slots/types.js';
import { followQuotes } from '../ai/stored.js';
import type { AppContext } from '../services/types.js';
import type { Written } from './request.js';
import type { CheckedText } from './statements.js';

/** raise when the instructions or the checks change so much that older explanations should be written again */
const PROMPT_VERSION = 1;

export interface ExplanationKey {
  subjectId: string;
  sourceHash: string;
}

export interface StoredExplanation {
  text: CheckedText;
  model: string;
  at: string;
  versionNumber: number;
  /** written from the code as it is now, in the language and style that were asked for */
  current: boolean;
  codeChanged: boolean;
}

/** `what` names the subject, the level and the kind of explanation; `how` the language and the style */
export function explanationKey(what: string[], how: string[], writtenFrom: unknown): ExplanationKey {
  const hash = createHash('sha256').update(JSON.stringify(writtenFrom)).digest('hex');
  return { subjectId: what.join('|'), sourceHash: [...how, hash].join(':') };
}

/** The explanation that fits the code, else the newest older one. */
export function findExplanation(app: AppContext, ctx: SlotContext, key: ExplanationKey): StoredExplanation | null {
  const { project, revision } = ctx.scope;
  const rows = app.repos.ai.listExplanations(project.id, key.subjectId);
  const same = rows.find((r) => r.sourceHash === key.sourceHash && r.promptVersion === PROMPT_VERSION);
  const info = same ?? rows.at(0);
  const text = info && (app.repos.ai.getContent(project.id, info) as CheckedText | null);
  if (!text) return null;
  const sameVersion = info.fingerprint === revision.fingerprint;
  const { content, allFound } = sameVersion ? { content: text, allFound: true } : followQuotes(text, ctx.source);
  return {
    text: content,
    model: info.model,
    at: info.createdAt,
    versionNumber: info.revisionNumber,
    current: same !== undefined && allFound,
    codeChanged: !allFound || codeHash(info) !== codeHash(key),
  };
}

const codeHash = ({ sourceHash }: { sourceHash: string }): string => sourceHash.slice(sourceHash.lastIndexOf(':') + 1);

/** Returns when it was written, as it is stored; null when the project was deleted while the model was writing. */
export function saveExplanation(app: AppContext, ctx: SlotContext, key: ExplanationKey, { content, model }: Written<CheckedText>): string | null {
  const { project, revision } = ctx.scope;
  if (!app.repos.projects.get(project.id)) return null;
  const info = { ...key, slot: 'explain' as const, promptVersion: PROMPT_VERSION, analysisVersion: ANALYSIS_VERSION, fingerprint: revision.fingerprint, revisionNumber: revision.number, model };
  return app.repos.ai.saveContent(project.id, info, content);
}
