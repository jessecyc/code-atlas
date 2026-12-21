/**
 * Finds the stored text for a subject and decides whether it still fits the code. A text is current when the code it was
 * written from is the same and every claim in it can still be found; its links then point at today's lines.
 */
import type { AiClaim, AiContentBySlot, AiSection, AiSlotKind } from '@codeatlas/shared';
import type { AiContentInfo } from '../db/ai.js';
import type { RevisionScope } from '../routes/helpers.js';
import type { AppContext } from '../services/types.js';
import { verifyQuote } from './quotes.js';
import { contentKey, rememberFor, slotContext, type SlotContext } from './slots/index.js';
import type { ProjectSource } from './source.js';

export interface StoredText<K extends AiSlotKind = AiSlotKind> {
  info: AiContentInfo;
  content: AiContentBySlot[K];
  current: boolean;
  /** absent for a current text, and when the only difference is the language it was written in */
  outdatedReason?: AiSection['outdatedReason'];
}

/** The best text there is: the one written from this code, else the newest. Pass `rows` to look up many at once. */
export function findText<K extends AiSlotKind>(
  app: AppContext,
  ctx: SlotContext,
  slot: K,
  subjectId: string,
  rows: AiContentInfo[] = app.repos.ai.listContent(ctx.scope.project.id),
): StoredText<K> | null {
  const key = contentKey(ctx, slot, subjectId);
  const candidates = rows.filter((r) => r.slot === slot && r.subjectId === subjectId);
  const same = candidates.find((r) => r.sourceHash === key.sourceHash && r.promptVersion === key.promptVersion);
  const info = same ?? candidates.find((r) => languageOf(r) === ctx.language) ?? candidates[0];
  const content = info && app.repos.ai.getContent(ctx.scope.project.id, { ...info, slot });
  if (!content) return null;
  const { fingerprint, number } = ctx.scope.revision;
  if (same && same.fingerprint === fingerprint) return { info, content, current: true };

  const moved = rememberFor(ctx, `quotes|${slot}|${subjectId}|${info.sourceHash}|${info.createdAt}`, () => followQuotes(content, ctx.source));
  if (same && moved.allFound) return { info, content: moved.content, current: true };
  const otherLanguage = languageOf(info) !== ctx.language && hashOf(info) === hashOf(key);
  // one version is one state of the code, however often it is read
  const sameCode = info.fingerprint === fingerprint || info.revisionNumber === number;
  return {
    info,
    content: moved.content,
    current: false,
    ...(otherLanguage ? {} : { outdatedReason: sameCode ? 'analysis-improved' : 'code-changed' }),
  };
}

/** The overview AI wrote about a project, for use outside the pages; null when there is none. */
export function writtenAboutProject(app: AppContext, scope: RevisionScope): StoredText<'project'> | null {
  const ctx = slotContext(app, scope);
  return ctx && findText(app, ctx, 'project', '');
}

const languageOf = (row: { sourceHash: string }): string => row.sourceHash.split(':')[0];
const hashOf = (row: { sourceHash: string }): string => row.sourceHash.split(':')[1];

/** Points every quote at the line where it is now. A quote that is gone keeps its file, without a line. */
export function followQuotes<T>(content: T, source: ProjectSource): { content: T; allFound: boolean } {
  let allFound = true;
  const follow = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(follow);
    if (value === null || typeof value !== 'object') return value;
    if ('cites' in value) {
      const claim = followClaim(value as AiClaim, source);
      allFound &&= claim.proven;
      return claim.claim;
    }
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, follow(v)]));
  };
  return { content: follow(content) as T, allFound };
}

function followClaim(claim: AiClaim, source: ProjectSource): { claim: AiClaim; proven: boolean } {
  let proven = false;
  const cites = claim.cites.flatMap((cite) => {
    const found = verifyQuote(source, { path: cite.ref.path, line: cite.ref.line ?? 1, quote: cite.quote });
    if (found) {
      proven = true;
      return [found];
    }
    return source.file(cite.ref.path) ? [{ ref: { path: cite.ref.path, line: null }, quote: cite.quote }] : [];
  });
  return { claim: { ...claim, cites }, proven };
}
