/** One thing the project can do: what it is for and what happens, from the first step to the last. */
import { z } from 'zod';
import type { AiDoorText, Door, DoorStep, FactRef } from '@codeatlas/shared';
import { doorDetailResponse } from '../../insight/doors.js';
import { languageRule } from '../text.js';
import { rawClaim } from './claims.js';
import { fileVersions } from './files.js';
import { around, doorLine, effectWords, excerpts, factLine, factsBlock, readmeBlock, section, startOf } from './material.js';
import { WRITING_RULES } from './rules.js';
import { atMost, type SlotContext, type SlotDefinition } from './types.js';

const LENGTH = {
  title: { en: 50, zh: 22 },
  purpose: { en: 220, zh: 95 },
  step: { en: 180, zh: 80 },
  notClear: { en: 120, zh: 50 },
};
const MAX = { steps: 8, notClear: 3, listedSteps: 60 };
const README_CHARS = 4_000;

const schema = z.object({
  title: z.string(),
  purpose: rawClaim,
  story: z.array(rawClaim),
  notClear: z.array(z.string()),
});

const doorOf = (ctx: SlotContext, doorId: string): Door | undefined => ctx.insight.doors.find((d) => d.id === doorId);

/** the first version: twin servers do the same thing in two languages */
function stepsOf(ctx: SlotContext, doorId: string): DoorStep[] {
  return doorDetailResponse(ctx.scope, doorId, 0)?.steps ?? [];
}

function instructions(ctx: SlotContext): string {
  const max = (length: keyof typeof LENGTH) => atMost(ctx, LENGTH[length]);
  return [
    'Task: explain one thing a project can do to somebody who uses it and may never have written code: what it is for, and what happens between the first step and the result. It is named first in the material.',
    WRITING_RULES,
    [
      'Fields of the answer:',
      `- title: what a person would call it, ${max('title')}.`,
      `- purpose: one or two sentences about what it is good for, ${max('purpose')}.`,
      `- story: three to ${MAX.steps} sentences in the order in which things happen, ${max('step')} each. Include what can go wrong only where the code shows it.`,
      `- notClear: up to ${MAX.notClear} things the material leaves open, ${max('notClear')} each; an empty list is fine.`,
    ].join('\n'),
    languageRule(ctx.language),
  ].join('\n\n');
}

/** One step in words: under which condition, which of several ways, and what can follow in an agent graph. */
export function stepText(step: DoorStep): string {
  const notes = [
    step.when ? `only when ${step.when}` : '',
    step.ways ? `only one of ${step.ways} ways is taken` : '',
    step.graph ? whatFollows(step.graph) : '',
  ].filter(Boolean);
  return `${step.level ? 'inside the step above: ' : ''}${step.word}: ${step.text}${notes.length ? ` (${notes.join('; ')})` : ''}`;
}

/** a step of an agent graph: the steps the code names as next ones */
function whatFollows({ next, pickedBy, open }: NonNullable<DoorStep['graph']>): string {
  if (open || !next.length) return open ? 'the code does not say what follows' : '';
  const names = next.map((n) => (n.name === null ? 'the end' : n.back ? `back to ${n.name}` : n.name)).join(', ');
  return pickedBy ? `then one of: ${names}` : `then: ${names}`;
}

function material(ctx: SlotContext, doorId: string): string {
  const door = doorOf(ctx, doorId)!;
  const steps = stepsOf(ctx, doorId);
  const facts = factsBlock([
    section('The thing to explain', [doorLine(ctx, door)]),
    section('Reached from', door.usedBy.map((u) => factLine(ctx, u.label, [u.ref])), 10),
    section('Answered by', door.answeredBy.map((a) => factLine(ctx, a.title, [a.ref]))),
    section('Checked before it starts', door.guards.map((g) => factLine(ctx, g.text, [g.ref]))),
    section('Effects', door.effects.map((e) => factLine(ctx, effectWords(e), [e.ref]))),
    section('Answers', door.answers.map((a) => factLine(ctx, [a.status, a.message].filter((x) => x !== null).join(' '), [a.ref]))),
    section('Steps found in the code', steps.map((s) => factLine(ctx, stepText(s), [s.ref])), MAX.listedSteps),
    section('Could not be followed', door.notFollowed.map((n) => factLine(ctx, n.text, [n.ref]))),
  ]);
  const [main] = door.answeredBy;
  const spans = [
    // a notebook is its own story, told from the top; a program is read from the place that answers
    ...(door.kind === 'notebook' && door.labelRef ? startOf(ctx, door.labelRef.path, 160) : []),
    ...(main ? around(main.ref, 3, 45) : []),
    ...(door.labelRef ? around(door.labelRef, 4, 10) : []),
    ...door.effects.flatMap((e) => around(e.ref, 3, 8)),
    ...door.guards.flatMap((g) => around(g.ref, 2, 6)),
    ...steps.flatMap((s) => (s.ref ? around(s.ref, 1, 5) : [])),
  ];
  return [
    'Facts:',
    facts,
    'Code it runs through:',
    excerpts(ctx, spans, { lines: 380, chars: 26_000 }) || '(none)',
    'README of the project:',
    readmeBlock(ctx, README_CHARS) || '(there is none)',
  ].join('\n\n');
}

function writtenFrom(ctx: SlotContext, doorId: string): unknown {
  const door = doorOf(ctx, doorId)!;
  const refs: (FactRef | null)[] = [
    door.labelRef,
    ...door.answeredBy.map((a) => a.ref),
    ...door.usedBy.map((u) => u.ref),
    ...door.effects.map((e) => e.ref),
    ...door.guards.map((g) => g.ref),
    ...door.answers.map((a) => a.ref),
    ...stepsOf(ctx, doorId).map((s) => s.ref),
  ];
  return { literal: door.literal, files: fileVersions(ctx, refs.flatMap((r) => (r ? [r.path] : []))) };
}

export const doorSlot: SlotDefinition<'door', z.infer<typeof schema>> = {
  promptVersion: 1,
  typicalOutputTokens: 2_000,
  schema,
  exists: (ctx, doorId) => doorOf(ctx, doorId) !== undefined,
  writtenFrom,
  instructions,
  material,
  check(ctx, doorId, raw, checker): AiDoorText {
    const text: AiDoorText = {
      purpose: checker.required(raw.purpose, LENGTH.purpose),
      title: checker.text(raw.title, LENGTH.title) || doorOf(ctx, doorId)!.label,
      story: checker.claims(raw.story, MAX.steps, LENGTH.step).map((c) => ({ text: c.text, ref: c.cites[0].ref })),
      notClear: checker.texts(raw.notClear, MAX.notClear, LENGTH.notClear),
    };
    checker.checkLanguage();
    return text;
  },
};
