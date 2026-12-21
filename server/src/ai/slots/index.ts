/** The three kinds of text AI writes, and the one way to write them. */
import { createHash } from 'node:crypto';
import type { AiContentBySlot, AiSlotKind, AnalysisBundle } from '@codeatlas/shared';
import type { AiContentKey } from '../../db/ai.js';
import type { RevisionScope } from '../../routes/helpers.js';
import type { AppContext } from '../../services/types.js';
import type { AiClient } from '../index.js';
import { estimateCostUsd, estimateTokens } from '../pricing.js';
import { SAFETY_PREAMBLE } from '../prompts.js';
import { ProjectSource } from '../source.js';
import { languageRule } from '../text.js';
import { ClaimChecker } from './claims.js';
import { doorSlot } from './door.js';
import { partSlot } from './part.js';
import { projectSlot } from './project.js';
import type { SlotContext, SlotDefinition } from './types.js';

export type { SlotContext } from './types.js';

interface Slot<K extends AiSlotKind> extends Pick<SlotDefinition<K, never>, 'promptVersion' | 'typicalOutputTokens' | 'exists' | 'writtenFrom'> {
  prompt(ctx: SlotContext, subjectId: string): { system: string; user: string };
  write(ctx: SlotContext, subjectId: string, client: AiClient, signal: AbortSignal): Promise<{ content: AiContentBySlot[K]; model: string }>;
}

function slot<K extends AiSlotKind, Raw>(kind: K, def: SlotDefinition<K, Raw>): Slot<K> {
  // the language is said twice: after pages of material in another language, one line at the top is forgotten
  const prompt = (ctx: SlotContext, subjectId: string) => ({ system: def.instructions(ctx), user: `${def.material(ctx, subjectId)}\n\n${languageRule(ctx.language)}` });
  return {
    ...def,
    prompt,
    async write(ctx, subjectId, client, signal) {
      const answer = await client.complete({ purpose: kind, projectId: ctx.scope.project.id, ...prompt(ctx, subjectId), schema: def.schema, signal });
      const checker = new ClaimChecker(ctx.source, ctx.language);
      return { content: def.check(ctx, subjectId, answer.data, checker), model: answer.usage.model };
    },
  };
}

const SLOTS: { [K in AiSlotKind]: Slot<K> } = {
  project: slot('project', projectSlot),
  part: slot('part', partSlot),
  door: slot('door', doorSlot),
};

/** null when the stored result comes from an older CodeAtlas: the project is read again before AI writes about it */
export function slotContext(app: AppContext, scope: RevisionScope): SlotContext | null {
  const insight = scope.entry.bundle.insight;
  if (!insight) return null;
  const { project, revision, entry } = scope;
  const source = new ProjectSource(entry.bundle, (path) => app.repos.projects.getFileContent(project.id, revision.id, path));
  return { scope, insight, source, language: app.repos.learning.getProfile().language };
}

export function subjectExists(ctx: SlotContext, slot: AiSlotKind, subjectId: string): boolean {
  return SLOTS[slot].exists(ctx, subjectId);
}

export function writeText<K extends AiSlotKind>(ctx: SlotContext, slot: K, subjectId: string, client: AiClient, signal: AbortSignal): ReturnType<Slot<K>['write']> {
  return SLOTS[slot].write(ctx, subjectId, client, signal) as ReturnType<Slot<K>['write']>;
}

const remembered = new WeakMap<AnalysisBundle, Map<string, unknown>>();

/** Pages ask for the state every second or two while a text is being written; what follows from one result never changes. */
export function rememberFor<T>(ctx: SlotContext, key: string, compute: () => T): T {
  const bundle = ctx.scope.entry.bundle;
  const values = remembered.get(bundle) ?? new Map<string, unknown>();
  remembered.set(bundle, values);
  if (!values.has(key)) values.set(key, compute());
  return values.get(key) as T;
}

/** Which stored text belongs to this subject as the code is now. */
export function contentKey(ctx: SlotContext, slot: AiSlotKind, subjectId: string): AiContentKey {
  const { promptVersion, writtenFrom } = SLOTS[slot];
  const hash = rememberFor(ctx, `hash|${slot}|${subjectId}`, () =>
    createHash('sha256').update(JSON.stringify([slot, subjectId, writtenFrom(ctx, subjectId)])).digest('hex'),
  );
  return { slot, subjectId, promptVersion, sourceHash: `${ctx.language}:${hash}` };
}

/** Cost of writing one text, from the size of what is sent and the length of past answers. */
export function estimateUsd(app: AppContext, ctx: SlotContext, slot: AiSlotKind, subjectId: string, model: string): number {
  const { typicalOutputTokens, prompt } = SLOTS[slot];
  const inputTokens = rememberFor(ctx, `size|${ctx.language}|${slot}|${subjectId}`, () => {
    const { system, user } = prompt(ctx, subjectId);
    return estimateTokens(SAFETY_PREAMBLE + system + user);
  });
  return estimateCostUsd(model, { inputTokens, outputTokens: app.repos.ai.averageOutputTokens(slot, model) ?? typicalOutputTokens });
}
