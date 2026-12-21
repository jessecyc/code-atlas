/** The project in plain words and one line per box of the map, written in one request. */
import { z } from 'zod';
import type { AiProjectText, MapBox } from '@codeatlas/shared';
import { languageRule } from '../text.js';
import { rawClaim } from './claims.js';
import { authorNotes, entryFiles, fileStarts, fileVersions, hasCode, pageHeadings } from './files.js';
import { boxLine, doorLine, factLine, factsBlock, readmeBlock, section } from './material.js';
import { WRITING_RULES } from './rules.js';
import { atMost, type SlotContext, type SlotDefinition } from './types.js';

const LENGTH = {
  oneLine: { en: 140, zh: 60 },
  whatItDoes: { en: 420, zh: 180 },
  whoItIsFor: { en: 120, zh: 50 },
  title: { en: 40, zh: 18 },
  detail: { en: 140, zh: 60 },
  step: { en: 160, zh: 70 },
  partName: { en: 30, zh: 14 },
  notClear: { en: 120, zh: 50 },
};
const MAX = { offers: 7, steps: 5, worthKnowing: 4, notClear: 3, boxes: 12, doors: 40 };

const schema = z.object({
  oneLine: rawClaim,
  whatItDoes: rawClaim,
  whoItIsFor: rawClaim.nullable(),
  whatYouCanDo: z.array(z.object({ title: z.string(), claim: rawClaim, doorIds: z.array(z.string()) })),
  howItWorks: z.array(rawClaim),
  parts: z.array(z.object({ boxId: z.string(), plainName: z.string(), job: rawClaim })),
  worthKnowing: z.array(rawClaim),
  notClear: z.array(z.string()),
});

function describedBoxes(ctx: SlotContext): MapBox[] {
  return ctx.insight.map.boxes.filter(hasCode).slice(0, MAX.boxes);
}

const shownDoors = (ctx: SlotContext) => ctx.insight.doors.filter((d) => d.hidden === null);

function instructions(ctx: SlotContext): string {
  const max = (length: keyof typeof LENGTH) => atMost(ctx, LENGTH[length]);
  return [
    'Task: tell somebody who has this project on their computer, and may never have written code, what it is, what they can do with it and how its parts work together.',
    WRITING_RULES,
    [
      'Fields of the answer:',
      `- oneLine: one sentence that says what the project is, starting with its name ("... is a ..."), ${max('oneLine')}.`,
      `- whatItDoes: two or three sentences about what it does from the point of view of the person using it, ${max('whatItDoes')}.`,
      `- whoItIsFor: one sentence, ${max('whoItIsFor')}; null when the material does not say it.`,
      `- whatYouCanDo: three to ${MAX.offers} things a person can do with it, the most important first. title: ${max('title')}. claim: one sentence, ${max('detail')}. doorIds: the ids from the list of ways in that belong to it, or an empty list.`,
      `- howItWorks: three to ${MAX.steps} sentences in the order in which things happen, ${max('step')} each.`,
      `- parts: one entry for every id in the list of parts. boxId: the id, exactly as given. plainName: what a person would call it, ${max('partName')}. job: one sentence about what it takes care of, ${max('detail')}.`,
      `- worthKnowing: up to ${MAX.worthKnowing} things to know before using it, such as costs, keys it needs and where data is sent or kept, ${max('step')} each.`,
      `- notClear: up to ${MAX.notClear} things the material leaves open or where the README and the code differ, ${max('notClear')} each; an empty list is fine.`,
    ].join('\n'),
    languageRule(ctx.language),
  ].join('\n\n');
}

function facts(ctx: SlotContext): string {
  const { about, map, facts: f } = ctx.insight;
  const title = new Map(map.boxes.map((b) => [b.id, b.title]));
  return factsBlock([
    section('Name', [factLine(ctx, about.title, [about.titleRef])]),
    section('The author describes it as', about.authorWords ? [factLine(ctx, `"${about.authorWords.text}"`, [about.authorWords.ref])] : []),
    section('Parts (describe each one in "parts")', describedBoxes(ctx).map((b) => boxLine(ctx, b))),
    section(
      'Connections between parts',
      map.arrows.map((a) => factLine(ctx, `${title.get(a.from) ?? a.from} ${a.verb} ${title.get(a.to) ?? a.to}${a.detail ? ` (${a.detail})` : ''}`, a.proof)),
      30,
    ),
    section('In the project, but not part of the running app', map.asides.map((a) => `- ${a.folder || a.title} (${a.files} files)`)),
    section('Ways in (use these ids in "doorIds")', shownDoors(ctx).map((d) => doorLine(ctx, d)), MAX.doors),
    section('Started with', f.start.starts.map((s) => factLine(ctx, `\`${s.command}\`${s.folder ? ` in ${s.folder}` : ''}`, [s.ref])), 12),
    section('Needs', f.start.needs.map((n) => factLine(ctx, `${n.program}${n.version ? ` ${n.version}` : ''}`, [n.ref]))),
    section('Servers', f.servers.items.map((s) => factLine(ctx, `${s.title}, ${s.framework}, ${s.addresses} addresses`, [s.ref]))),
    section('Runs by itself', f.schedules.map((s) => factLine(ctx, `${s.name}${s.when ? ` at ${s.when}` : ''}`, [s.ref])), 12),
    section('Outside services', f.services.connects.map((s) => factLine(ctx, `${s.name}${s.keySetting ? `, key in ${s.keySetting}` : ''}`, s.proof.map((p) => p.ref)))),
    section('AI models', f.ai.models.map((m) => factLine(ctx, m.name, [m.ref]))),
    section('Databases', f.data.databases.flatMap((d) => d.places.map((p) => factLine(ctx, `${d.name}: ${p.place}`, [p.ref])))),
    section('Tables', f.data.tables.map((t) => factLine(ctx, `${t.name} (${t.fields.slice(0, 8).map((x) => x.name).join(', ')})`, [t.ref])), 25),
    section('Files it saves', f.data.files.items.filter((x) => x.writtenAt.length).map((x) => factLine(ctx, x.place, x.writtenAt)), 20),
    section('Settings it reads', f.settings.items.map((s) => factLine(ctx, s.name, [s.documentedAt, ...s.readAt])), 40),
    section('Libraries', f.libraries.filter((l) => !l.onlyForDevelopment && l.usedInFiles > 0).map((l) => `- ${l.name}`), 30),
    section('Headings on its pages', pageHeadings(ctx)),
    section('What files say about themselves', authorNotes(ctx)),
  ]);
}

function material(ctx: SlotContext): string {
  return ['README:', readmeBlock(ctx) || '(there is none)', 'Facts:', facts(ctx), 'Beginning of the files it starts from:', fileStarts(ctx, entryFiles(ctx, 6), 60, { lines: 360, chars: 24_000 }) || '(none)'].join('\n\n');
}

/** Only what could change the text: the README, what is installed, and which parts, ways in and services there are. */
function writtenFrom(ctx: SlotContext): unknown {
  const { about, facts: f } = ctx.insight;
  const manifests = ctx.scope.entry.bundle.inventory.filter((x) => x.fileClass === 'manifest').map((x) => x.path);
  return {
    files: fileVersions(ctx, [...(about.readmePath ? [about.readmePath] : []), ...manifests]),
    parts: describedBoxes(ctx).map((b) => `${b.id} ${b.title}`).sort(),
    doors: [...new Set(shownDoors(ctx).map((d) => d.literal))].sort(),
    services: f.services.connects.map((s) => s.name).sort(),
    tables: f.data.tables.map((t) => t.name).sort(),
  };
}

export const projectSlot: SlotDefinition<'project', z.infer<typeof schema>> = {
  promptVersion: 1,
  typicalOutputTokens: 5_000,
  schema,
  exists: (_ctx, subjectId) => subjectId === '',
  writtenFrom,
  instructions,
  material,
  check(ctx, _subjectId, raw, checker): AiProjectText {
    const boxes = new Set(describedBoxes(ctx).map((b) => b.id));
    const doors = new Set(shownDoors(ctx).map((d) => d.id));
    const text: AiProjectText = {
      oneLine: checker.required(raw.oneLine, LENGTH.oneLine),
      whatItDoes: checker.required(raw.whatItDoes, LENGTH.whatItDoes),
      whoItIsFor: checker.claim(raw.whoItIsFor, LENGTH.whoItIsFor),
      whatYouCanDo: raw.whatYouCanDo
        .flatMap((offer) => {
          const claim = checker.claim(offer.claim, LENGTH.detail);
          const title = claim ? checker.text(offer.title, LENGTH.title) : '';
          return claim && title ? [{ title, claim, doorIds: [...new Set(offer.doorIds)].filter((id) => doors.has(id)) }] : [];
        })
        .slice(0, MAX.offers),
      howItWorks: checker.claims(raw.howItWorks, MAX.steps, LENGTH.step),
      parts: raw.parts.flatMap((part) => {
        // each box once, and only boxes that were asked for
        const job = boxes.delete(part.boxId) ? checker.claim(part.job, LENGTH.detail) : null;
        const plainName = job ? checker.text(part.plainName, LENGTH.partName) : '';
        return job && plainName ? [{ boxId: part.boxId, plainName, job }] : [];
      }),
      worthKnowing: checker.claims(raw.worthKnowing, MAX.worthKnowing, LENGTH.step),
      notClear: checker.texts(raw.notClear, MAX.notClear, LENGTH.notClear),
    };
    checker.checkLanguage();
    return text;
  },
};
