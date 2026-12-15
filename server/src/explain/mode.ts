/** Honest mode notes for explanations and answers (offline vs AI, fallbacks, citations). */
import { describeAiReason } from '../ai/errors.js';
import type { KnowledgeContext } from './types.js';

const REASON_CODES = new Set(['disabled', 'no-credential', 'no-disclosure', 'no-consent', 'spend-cap', 'provider-error', 'timeout', 'invalid-output', 'refusal']);

/**
 * One short clause saying why AI was not used. The context may carry a reason code ("disabled") or
 * the settings service's full display text ("AI assistance is turned off (Settings > AI provider). Content is
 * composed offline ..."); only its first sentence is kept so the note never nests or repeats itself.
 */
export function aiReasonClause(reason: string | null | undefined): string {
  const r = String(reason ?? '').trim();
  if (!r || REASON_CODES.has(r)) return describeAiReason(r || null);
  const first = (r.split(/(?<=[.!?])\s+/)[0] ?? r).replace(/[.!?]+$/, '').trim();
  return /^[A-Z][a-z]/.test(first) ? first.charAt(0).toLowerCase() + first.slice(1) : first;
}

export function offlineModeNote(ctx: Pick<KnowledgeContext, 'aiBlockReason'>, opts: { languageFallback?: boolean } = {}): string {
  const parts = [`Composed from static-analysis facts and CodeAtlas's curated concept library. No AI model was used: ${aiReasonClause(ctx.aiBlockReason)}.`];
  if (opts.languageFallback) parts.push('Offline explanations are written in English; Traditional Chinese requires AI mode.');
  return parts.join(' ');
}

export function aiFallbackModeNote(reasonText: string, opts: { languageFallback?: boolean } = {}): string {
  const parts = [
    `The AI request failed (${reasonText}), so this was composed offline from static-analysis facts and CodeAtlas's curated concept library instead.`,
  ];
  if (opts.languageFallback) parts.push('Offline explanations are written in English.');
  return parts.join(' ');
}

export function aiModeNote(model: string, dropped: number, downgraded: number): string {
  const parts = [
    `Written by an AI model (${model}) from CodeAtlas's analysis facts, redacted source excerpts and the curated concept library. AI text can be wrong: check the cited source.`,
  ];
  if (dropped > 0) parts.push(`${dropped} citation${dropped === 1 ? '' : 's'} failed validation against the snapshot and ${dropped === 1 ? 'was' : 'were'} removed.`);
  if (downgraded > 0)
    parts.push(`${downgraded} repository claim${downgraded === 1 ? '' : 's'} without a valid citation ${downgraded === 1 ? 'is' : 'are'} shown as inference.`);
  return parts.join(' ');
}
