/** What a slot (project, part, door) has to say about itself so that the runner can write it. */
import type { AiContentBySlot, AiSlotKind, AnalysisBundle, UiLanguage } from '@codeatlas/shared';
import type { z } from 'zod';
import type { RevisionScope } from '../../routes/helpers.js';
import type { ProjectSource } from '../source.js';
import type { Length } from '../text.js';
import { wantedLength } from '../text.js';
import type { ClaimChecker } from './claims.js';

export type Insight = NonNullable<AnalysisBundle['insight']>;

export interface SlotContext {
  scope: RevisionScope;
  insight: Insight;
  source: ProjectSource;
  language: UiLanguage;
}

/** `Raw` is the answer of the model, the content is what is left after checking it. */
export interface SlotDefinition<K extends AiSlotKind, Raw> {
  /** raise when the instructions or the checks change so much that older texts should offer to be written again */
  promptVersion: number;
  /** expected length of an answer, thinking included, until there are real answers to learn from */
  typicalOutputTokens: number;
  schema: z.ZodType<Raw>;
  exists(ctx: SlotContext, subjectId: string): boolean;
  /** what the text depends on; when this changes, the text is marked as written from older code */
  writtenFrom(ctx: SlotContext, subjectId: string): unknown;
  instructions(ctx: SlotContext): string;
  material(ctx: SlotContext, subjectId: string): string;
  /** throws when what is left is not worth showing */
  check(ctx: SlotContext, subjectId: string, raw: Raw, checker: ClaimChecker): AiContentBySlot[K];
}

/** "at most 140 characters" in the instructions */
export function atMost(ctx: SlotContext, length: Length): string {
  return `at most ${wantedLength(length, ctx.language)} characters`;
}
