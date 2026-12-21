/** One box of the map in detail. */
import { z } from 'zod';
import type { AiPartText, FactRef, MapBox } from '@codeatlas/shared';
import { languageRule } from '../text.js';
import { rawClaim } from './claims.js';
import { authorNotes, boxFiles, boxProofs, filesByRefs, fileVersions, hasCode, hasOwnFiles, isCode, pageHeadings } from './files.js';
import { around, boxLine, doorLine, excerpts, factLine, factsBlock, readmeBlock, section, startOf, type Span } from './material.js';
import { WRITING_RULES } from './rules.js';
import { atMost, type SlotContext, type SlotDefinition } from './types.js';

const LENGTH = {
  whatItIs: { en: 280, zh: 120 },
  why: { en: 200, zh: 90 },
  step: { en: 180, zh: 80 },
  notClear: { en: 120, zh: 50 },
};
const MAX = { steps: 5, breaks: 4, notClear: 3, files: 8, refsPerFile: 6, doors: 25 };
const README_CHARS = 4_000;

const schema = z.object({
  whatItIs: rawClaim,
  whyItExists: rawClaim.nullable(),
  howItWorks: z.array(rawClaim),
  ifItBreaks: z.array(rawClaim),
  notClear: z.array(z.string()),
});

function boxOf(ctx: SlotContext, boxId: string): MapBox | undefined {
  return ctx.insight.map.boxes.find((b) => b.id === boxId);
}

function instructions(ctx: SlotContext): string {
  const max = (length: keyof typeof LENGTH) => atMost(ctx, LENGTH[length]);
  return [
    'Task: explain one part of a project to somebody who has the project on their computer and may never have written code. The part is named in the material; the rest of the project is only there to show what the part is connected to.',
    WRITING_RULES,
    [
      'Fields of the answer:',
      `- whatItIs: one or two sentences about what this part is and what it takes care of, ${max('whatItIs')}.`,
      `- whyItExists: why the project needs it, ${max('why')}; null when the material does not say it.`,
      `- howItWorks: two to ${MAX.steps} sentences in the order in which things happen, ${max('step')} each.`,
      `- ifItBreaks: up to ${MAX.breaks} things a person would notice if this part stopped working, each one shown by what uses it, ${max('step')} each; an empty list when the material does not show it.`,
      `- notClear: up to ${MAX.notClear} things the material leaves open, ${max('notClear')} each; an empty list is fine.`,
    ].join('\n'),
    languageRule(ctx.language),
  ].join('\n\n');
}

function material(ctx: SlotContext, boxId: string): string {
  const { map, doors, facts: f } = ctx.insight;
  const box = boxOf(ctx, boxId)!;
  const files = new Set(boxFiles(ctx, box));
  const own = hasOwnFiles(box);
  const here = (refs: FactRef[]) => refs.filter((r) => files.has(r.path));
  const title = new Map(map.boxes.map((b) => [b.id, b.title]));
  const arrows = map.arrows.filter((a) => a.from === boxId || a.to === boxId);
  const answered = doors.filter((d) => d.hidden === null && d.answeredBy.some((a) => a.boxId === boxId));

  const facts = factsBlock([
    section('The part to explain', [boxLine(ctx, box), ...box.versions.map((v) => `- version: ${v.title} in ${v.folder}`)]),
    section('Connected to', arrows.map((a) => factLine(ctx, `${title.get(a.from) ?? a.from} ${a.verb} ${title.get(a.to) ?? a.to}${a.detail ? ` (${a.detail})` : ''}`, a.proof))),
    section('What can be asked of it', answered.map((d) => doorLine(ctx, d)), MAX.doors),
    section('Outside services it uses', (own ? f.services.connects : []).flatMap((s) => here(s.proof.map((p) => p.ref)).slice(0, 1).map((r) => factLine(ctx, s.name, [r])))),
    section('Files it saves', (own ? f.data.files.items : []).flatMap((x) => here(x.writtenAt).slice(0, 1).map((r) => factLine(ctx, x.place, [r]))), 15),
    section('Headings on its pages', own ? pageHeadings(ctx, files) : []),
    section(own ? 'What its files say about themselves' : 'What the files that use it say about themselves', authorNotes(ctx, files), 60),
  ]);
  const proofs = boxProofs(ctx, box);
  const inside = [...answered.flatMap((d) => [...d.answeredBy.map((a) => a.ref), ...d.effects.map((e) => e.ref)]), ...proofs];
  const code = excerpts(ctx, codeSpans(ctx, files, here(inside), proofs), { lines: 420, chars: 28_000 });
  return ['Facts:', facts, own ? 'Code of the part:' : 'Code that uses it:', code || '(none)', 'README of the project:', readmeBlock(ctx, README_CHARS) || '(there is none)'].join('\n\n');
}

/** The files with the most proven places first: how each begins, and the code around those places. */
function codeSpans(ctx: SlotContext, files: Set<string>, refs: FactRef[], proofs: FactRef[]): Span[] {
  const own = [...filesByRefs(refs), ...largestFirst(ctx, files)].filter((p) => isCode(ctx, p));
  const spans = [...new Set(own)].slice(0, MAX.files).flatMap((path) => [
    ...startOf(ctx, path, 30),
    ...refs
      .filter((r) => r.path === path)
      .slice(0, MAX.refsPerFile)
      .flatMap((r) => around(r, 2, 14)),
  ]);
  // how the rest of the project uses it: all there is to see of a database or an outside service
  return [...spans, ...proofs.flatMap((r) => around(r, 4, 12))];
}

function largestFirst(ctx: SlotContext, files: Set<string>): string[] {
  const size = (p: string) => ctx.source.file(p)?.symbolCount ?? 0;
  return [...files].sort((a, b) => size(b) - size(a) || a.localeCompare(b));
}

export const partSlot: SlotDefinition<'part', z.infer<typeof schema>> = {
  promptVersion: 1,
  typicalOutputTokens: 2_500,
  schema,
  exists: (ctx, boxId) => {
    const box = boxOf(ctx, boxId);
    return box !== undefined && hasCode(box);
  },
  writtenFrom: (ctx, boxId) => {
    const box = boxOf(ctx, boxId)!;
    // the files that use a database change often; only the lines that use it matter here
    const code = hasOwnFiles(box) ? fileVersions(ctx, boxFiles(ctx, box)) : boxProofs(ctx, box).map((r) => [r.path, ctx.source.lineAt(r)]);
    return { title: box.title, code };
  },
  instructions,
  material,
  check(_ctx, _boxId, raw, checker): AiPartText {
    const text: AiPartText = {
      whatItIs: checker.required(raw.whatItIs, LENGTH.whatItIs),
      whyItExists: checker.claim(raw.whyItExists, LENGTH.why),
      howItWorks: checker.claims(raw.howItWorks, MAX.steps, LENGTH.step),
      ifItBreaks: checker.claims(raw.ifItBreaks, MAX.breaks, LENGTH.step),
      notClear: checker.texts(raw.notClear, MAX.notClear, LENGTH.notClear),
    };
    checker.checkLanguage();
    return text;
  },
};
