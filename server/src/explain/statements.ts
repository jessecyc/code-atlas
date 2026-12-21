/**
 * The sentences of an explanation or an answer. A sentence about the project counts only with a quote that is really in
 * its files; general knowledge is marked as such and may not mention anything of the project.
 */
import { z } from 'zod';
import type { AiClaim, AnswerBlock, TextLevel } from '@codeatlas/shared';
import { AiUnavailableError } from '../ai/errors.js';
import { verifyQuote } from '../ai/quotes.js';
import { rawClaim, type ClaimChecker } from '../ai/slots/claims.js';
import { atMost, type SlotContext } from '../ai/slots/types.js';
import type { Length } from '../ai/text.js';
import { refKindForClass } from '../analysis/build/util.js';
import { asMarkdown } from './markdown.js';

export const rawStatement = rawClaim.extend({ about: z.enum(['project', 'general']) });
type RawStatement = z.infer<typeof rawStatement>;

export type Statement = ({ about: 'project' } & AiClaim) | { about: 'general'; text: string };

/** What is kept of an answer after checking it. */
export interface CheckedText {
  statements: Statement[];
  notClear: string[];
  /** quotes of the model that are not in the files */
  quotesNotFound: number;
}

/** how many statements of which length */
export interface Shape {
  statements: number;
  length: Length;
}

export const LEVEL: Record<TextLevel, Shape & { reader: string }> = {
  plain: {
    reader:
      'The reader has never written code. Use everyday words, say what it is good for and what a person notices of it, and compare it with something from daily life where that helps. Leave out names from the code unless a person sees them on screen.',
    statements: 4,
    length: { en: 260, zh: 110 },
  },
  works: {
    reader: 'The reader wants to know how it works. Say what happens in the code in the order in which it happens, name the files, functions and data involved, and use values that are in the code as examples.',
    statements: 7,
    length: { en: 320, zh: 140 },
  },
  deep: {
    reader:
      'The reader wants to understand it in depth. Say what happens in the code, then the ideas and the theory behind it, what is gained and given up by doing it this way, and what else could be done. What this code does is about the project; ideas, theory and alternatives are general.',
    statements: 9,
    length: { en: 420, zh: 180 },
  },
};
const NOT_CLEAR: Length = { en: 160, zh: 70 };
const MAX_NOT_CLEAR = 4;

export function statementRules(ctx: SlotContext, { statements, length }: Shape): string {
  return [
    `- notClear: up to ${MAX_NOT_CLEAR} things that the material does not show, ${atMost(ctx, NOT_CLEAR)} each; an empty list is fine.`,
    `- statements: up to ${statements} paragraphs of one to three sentences, ${atMost(ctx, length)} each. Each one has a kind in "about":`,
    '  "project": something about this project. It needs cites, as described above.',
    '  "general": knowledge that is true for any project, such as what a database is. cites is an empty list, and the text names nothing from this project. Only statements of this kind go without cites.',
    '  Never mix the two in one statement.',
  ].join('\n');
}

interface RawText {
  statements: RawStatement[];
  notClear: string[];
}

export function checkStatements(ctx: SlotContext, { statements: max, length }: Shape, raw: RawText, checker: ClaimChecker): CheckedText {
  const statements = raw.statements
    .flatMap((s): Statement[] => {
      if (s.about === 'general') {
        const text = namesProject(ctx, s.text) ? '' : checker.text(s.text, length);
        return text ? [{ about: 'general', text }] : [];
      }
      const claim = checker.claim(s, length);
      return claim ? [{ about: 'project', ...claim }] : [];
    })
    .slice(0, max);
  return {
    statements,
    notClear: checker.texts(raw.notClear, MAX_NOT_CLEAR, NOT_CLEAR),
    quotesNotFound: raw.statements.flatMap((s) => s.cites).filter((cite) => !verifyQuote(ctx.source, cite)).length,
  };
}

/** Throws when what is left does not say what the model wanted to say: general knowledge alone would look like an answer about the project. */
export function assertProven({ statements, notClear }: CheckedText, raw: RawText, { length }: Shape, checker: ClaimChecker): void {
  const claim = raw.statements.find((s) => s.about === 'project');
  if (claim && !statements.some((s) => s.about === 'project')) checker.required(claim, length);
  if (statements.length || notClear.length) return;
  const words = { summary: 'The AI answer was empty.', recovery: 'Try again.' };
  throw new AiUnavailableError('invalid-output', words.summary, { code: 'empty_answer', ...words });
}

/** "General knowledge" with a file, an address or a function of the project in it is a claim without proof. */
function namesProject(ctx: SlotContext, text: string): boolean {
  const { inventory, symbols } = ctx.scope.entry.bundle;
  const words = new Set((text.match(/[\w$./-]*[\w$]/g) ?? []).map((w) => w.replace(/^\.?\//, '')));
  const isCodeName = (name: string) => /[a-z][A-Z]|_/.test(name);
  // package.json and requirements.txt are the same thing in every project
  const files = inventory.filter((f) => f.fileClass !== 'manifest' && f.fileClass !== 'lockfile').map((f) => f.path);
  return (
    files.some((path) => words.has(path) || (/.\./.test(nameOf(path)) && words.has(nameOf(path)))) ||
    symbols.some((s) => isCodeName(s.name) && words.has(s.name)) ||
    ctx.insight.doors.some((d) => d.kind === 'address' && d.literal.length > 5 && text.includes(d.literal))
  );
}

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

export const aiNote = (model: string): string => `Written by AI (${model}). What it says about the project is backed by quotes from its files.`;

export function toBlocks(ctx: SlotContext, { statements, notClear }: Pick<CheckedText, 'statements' | 'notClear'>): AnswerBlock[] {
  return [
    ...statements.map((s): AnswerBlock => {
      const text = asMarkdown(s.text);
      if (s.about === 'general') return { type: 'general', text, refs: [] };
      return { type: s.from === 'readme' ? 'documented' : 'repo-fact', text, refs: s.cites.map((cite) => refOf(ctx, cite)) };
    }),
    ...notClear.map((text): AnswerBlock => ({ type: 'unknown', text: asMarkdown(text), refs: [] })),
  ];
}

/** The quoted words go into the note. Notebook places keep their cell, which is what the reader sees. */
function refOf(ctx: SlotContext, { ref, quote }: AiClaim['cites'][number]): AnswerBlock['refs'][number] {
  const { path, line, endLine, cell, cellLine } = ref;
  const place = { revisionId: ctx.scope.revision.id, path, kind: refKindForClass(ctx.source.file(path)?.fileClass), note: quote };
  if (line === null) return { ...place, status: 'stale' };
  return { ...place, startLine: line, endLine: endLine ?? line, status: 'valid', ...(cell === undefined ? {} : { cell, cellLine }) };
}
