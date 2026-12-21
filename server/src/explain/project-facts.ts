/** What is proven about the whole project, for questions that can be about anything in it. */
import type { Door, ProjectFacts, SettingFact } from '@codeatlas/shared';
import { authorNotes, hasCode } from '../ai/slots/files.js';
import { boxLine, doorLine, factLine, section } from '../ai/slots/material.js';
import type { SlotContext } from '../ai/slots/types.js';

const MAX = { arrows: 30, doors: 40, starts: 12, tables: 30, files: 20, browser: 15, settings: 50, libraries: 40, notes: 100 };

/** `first` decides which ways in are listed when there are too many for all of them */
export function projectFacts(ctx: SlotContext, first: (door: Door) => number = () => 0): string[] {
  const { about, map, doors, facts: f } = ctx.insight;
  const title = new Map(map.boxes.map((b) => [b.id, b.title]));
  const shown = doors.filter((d) => d.hidden === null).sort((a, b) => first(b) - first(a));
  return [
    section('Name', [factLine(ctx, about.title, [about.titleRef])]),
    section('The author describes it as', about.authorWords ? [factLine(ctx, `"${about.authorWords.text}"`, [about.authorWords.ref])] : []),
    section('Parts', map.boxes.filter(hasCode).map((b) => boxLine(ctx, b))),
    section('Connections between parts', map.arrows.map((a) => factLine(ctx, `${title.get(a.from)} ${a.verb} ${title.get(a.to)}${a.detail ? ` (${a.detail})` : ''}`, a.proof)), MAX.arrows),
    section('In the project, but not part of the running app', map.asides.map((a) => `- ${a.folder || a.title} (${a.files} files)`)),
    section('What it can do', shown.map((d) => doorLine(ctx, d)), MAX.doors),
    section('Started with', f.start.starts.map((s) => factLine(ctx, `\`${s.command}\`${s.folder ? ` in ${s.folder}` : ''}${s.main ? ', the usual way' : ''}`, [s.ref])), MAX.starts),
    section('Needs', f.start.needs.map((n) => factLine(ctx, `${n.program}${n.version ? ` ${n.version}` : ''}`, [n.ref]))),
    section('Servers', f.servers.items.map((s) => factLine(ctx, `${s.title}, ${s.framework}, ${s.addresses} addresses`, [s.ref]))),
    section('Ports', f.start.ports.map((p) => factLine(ctx, `${p.port}${p.changeWith ? `, changed with ${p.changeWith}` : ''}`, [p.ref]))),
    section('Runs by itself', f.schedules.map((s) => factLine(ctx, `${s.name}${s.when ? ` at ${s.when}` : ''}`, [s.ref])), MAX.starts),
    ...outsideFacts(ctx, f),
    ...dataFacts(ctx, f),
    section('Settings it reads', f.settings.items.map((s) => settingLine(ctx, s)), MAX.settings),
    section('Libraries', f.libraries.filter((l) => l.usedInFiles > 0).map((l) => factLine(ctx, `${l.name}${l.version ? ` ${l.version}` : ''}`, [l.listedAt, l.firstUse])), MAX.libraries),
    section('License', f.shape.license ? [`- ${f.shape.license.name} (${f.shape.license.ref.path})`] : []),
    section('What files say about themselves', authorNotes(ctx), MAX.notes),
  ];
}

function outsideFacts(ctx: SlotContext, { services, ai }: ProjectFacts): string[] {
  return [
    section('Outside services it contacts', services.connects.map((s) => factLine(ctx, `${s.name}${s.keySetting ? `, key in ${s.keySetting}` : ''}`, s.proof.map((p) => p.ref)))),
    section('AI models', ai.models.map((m) => factLine(ctx, `${m.name}${m.changeWith ? `, changed with ${m.changeWith}` : ''}`, [m.ref]))),
  ];
}

function dataFacts(ctx: SlotContext, { data }: ProjectFacts): string[] {
  return [
    section('Databases', data.databases.flatMap((d) => d.places.map((p) => factLine(ctx, `${d.name}: ${p.place}`, [p.ref])))),
    section('Tables', data.tables.map((t) => factLine(ctx, `${t.name} (${t.fields.slice(0, 8).map((x) => x.name).join(', ')})`, [t.ref])), MAX.tables),
    section('Files it saves', data.files.items.filter((x) => x.writtenAt.length).map((x) => factLine(ctx, x.place, x.writtenAt)), MAX.files),
    section('Kept in the browser', data.browser.map((b) => factLine(ctx, b.key, [...b.writtenAt, ...b.readAt])), MAX.browser),
  ];
}

function settingLine(ctx: SlotContext, s: SettingFact): string {
  const standard = s.whenMissing.kind === 'value' && !s.looksSecret ? `, ${s.whenMissing.value} when it is not set` : '';
  return factLine(ctx, `${s.name}${standard}`, [s.documentedAt, ...s.readAt]);
}
