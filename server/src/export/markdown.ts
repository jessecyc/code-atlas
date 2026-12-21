/**
 * The full report as Markdown: what was read and counted in the files, the author's own words in quotation marks,
 * and the ways into the program. Text from the project is shown inert (no markup, links or images of its own),
 * every fact names the place it comes from, and short pieces of code appear only when the user asked for them.
 */
import type { AiClaim, Door, DoorKind, ExportRequest, MapBox, MasteryRecord, MasteryState, NavTarget, NodeAlias, Note, StartMap } from '@codeatlas/shared';
import { count, DOOR_KIND_LABEL, MAP_COLUMNS } from '@codeatlas/shared';
import type { StoredText } from '../ai/stored.js';
import type { KnowledgeContext } from '../explain/types.js';
import { conceptName, lookups, mdCell, mdCode, mdFence, mdSafe, parseSubjectId, rangeLabel, resolveSubject, safeConcept, sourceExcerpt } from '../learning/util.js';
import { factsSections } from './facts-section.js';
import { mapMermaid } from './mermaid.js';
import { EFFECT_WORDS, mdAuthorQuote, mdBlock, mdPlaces, placeLabel } from './render.js';

export type ExportSection = ExportRequest['sections'][number];
export const ALL_SECTIONS: ExportSection[] = ['overview', 'architecture', 'flows', 'concepts', 'notes', 'progress', 'coverage'];

export const SECTION_TITLES: Record<ExportSection, string> = {
  overview: 'About this project',
  architecture: 'The parts',
  flows: 'What it can do',
  concepts: 'Ideas it uses',
  notes: 'Your notes',
  progress: 'What you learned',
  coverage: 'What was read',
};

export interface RevisionInfo {
  number?: number | null;
  commitSha?: string | null;
  label?: string | null;
  ref?: string | null;
  importedAt?: string | null;
}

/** names the user gave to parts of the project, by part id */
export type AliasIndex = ReadonlyMap<string, NodeAlias>;

export interface MarkdownInput {
  ctx: KnowledgeContext;
  sections: ExportSection[];
  includeSnippets: boolean;
  notes: Note[];
  mastery: MasteryRecord[];
  revision: RevisionInfo | null;
  generatedAt: string;
  aliases: AliasIndex;
  ai: StoredText<'project'> | null;
}

const MAX_SNIPPETS = 40;
export const SNIPPET_LINES = 15;

/** shown instead of a section that needs facts this version does not have yet */
export const NEEDS_UPDATE = 'This version was read by an older CodeAtlas. Open the project and read it again to fill in this part.';

export function aliasIndex(aliases: NodeAlias[] | undefined, projectId: string): Map<string, NodeAlias> {
  return new Map((aliases ?? []).filter((a) => a.projectId === projectId || !a.projectId).map((a) => [a.nodeId, a] as const));
}

/** 'Persistence (your name for "db")', or the name itself */
export function aliasedName(name: string, nodeId: string, aliases: AliasIndex): string {
  const a = aliases.get(nodeId);
  return a ? `${a.alias} (your name for "${name}")` : name;
}

export function versionLabel(ctx: KnowledgeContext, rev: RevisionInfo | null): string {
  return rev?.number ? `version ${rev.number}` : `version ${ctx.revisionId.slice(0, 12)}`;
}

/** What a reader of any report has to know about it. */
export function limitsText(ctx: KnowledgeContext): string[] {
  const reading = ctx.bundle.insight?.reading;
  return [
    'CodeAtlas read the files of this project. It did not run them, so nothing here says whether the project works.',
    ...(reading ? [reading.sentence, ...reading.incomplete.map((r) => r.text)] : []),
    'Values in the form of passwords or keys were hidden before anything was stored, and files that may contain them were left closed. No automatic search finds every secret, so read this report before you share it.',
  ];
}

export function buildMarkdown(input: MarkdownInput): string {
  const { ctx, revision: rev } = input;
  const label = versionLabel(ctx, rev);
  const snippets = new Snippets(input, label);
  const render: Record<ExportSection, () => string> = {
    overview: () => aboutSection(ctx, input.ai),
    architecture: () => partsSection(ctx, input.aliases),
    flows: () => doorsSection(ctx, snippets),
    concepts: () => ideasSection(input, snippets),
    notes: () => notesSection(input),
    progress: () => progressSection(input),
    coverage: () => readingSection(ctx),
  };
  const details = [
    `| Project | ${mdCell(ctx.projectName)} |`,
    `| Version | ${rev?.number ? `${rev.number}` : mdCode(ctx.revisionId)}${rev?.commitSha ? ` · commit ${mdCode(rev.commitSha)}` : ''}${rev?.ref ? ` · branch or tag ${mdCode(rev.ref)}` : ''} |`,
    rev?.label ? `| Name of this version | ${mdCell(rev.label)} |` : '',
    `| Created | ${dateText(input.generatedAt, true)} |`,
    `| Contents | ${input.sections.map((s) => SECTION_TITLES[s]).join(', ')} |`,
    `| Pieces of code | ${input.includeSnippets ? `Included, at most ${SNIPPET_LINES} lines each` : 'Not included, only the places in the code'} |`,
  ];
  return [
    `# Report about ${mdSafe(ctx.projectName)}`,
    ['| | |', '|---|---|', ...details.filter(Boolean)].join('\n'),
    'Everything here was read or counted in the files, with the place it comes from. Words in quotation marks were written by the author of the project.',
    limitsText(ctx).map((l) => `- ${mdSafe(l)}`).join('\n'),
    ...input.sections.map((s) => [`## ${SECTION_TITLES[s]}`, render[s]()].join('\n\n')),
    `---\n_Made with CodeAtlas from ${label}. Places in the code are counted from the folder of the project._`,
  ].join('\n\n') + '\n';
}

// ---------------------------------------------------------------------------------------------------------------
// pieces of code
// ---------------------------------------------------------------------------------------------------------------

/** short, with secrets hidden, never from a file that was left closed, and not more than MAX_SNIPPETS in one report */
class Snippets {
  private used = 0;
  constructor(
    private readonly input: MarkdownInput,
    private readonly label: string,
  ) {}

  at(path: string, startLine: number | null | undefined, endLine?: number): string {
    const { ctx, includeSnippets } = this.input;
    if (!includeSnippets || this.used >= MAX_SNIPPETS || !startLine) return '';
    const ex = sourceExcerpt(ctx.bundle, ctx.getFileContent, { revisionId: ctx.revisionId, path, startLine, endLine: endLine ?? startLine + SNIPPET_LINES - 1, kind: 'code' }, SNIPPET_LINES);
    if (!ex) return '';
    this.used++;
    return `_From ${mdCode(rangeLabel(path, ex.startLine, ex.endLine))}, ${this.label}:_\n\n${mdFence(ex.text, ex.language ?? '')}`;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// About this project
// ---------------------------------------------------------------------------------------------------------------

function aboutSection(ctx: KnowledgeContext, ai: MarkdownInput['ai']): string {
  const insight = ctx.bundle.insight;
  if (!insight) return NEEDS_UPDATE;
  const { about, facts } = insight;
  const offers = about.offers;
  return [
    about.title !== ctx.projectName ? `**${mdSafe(about.title)}**` : '',
    about.authorWords ? mdAuthorQuote(about.authorWords) : 'The author wrote no one-line description.',
    about.inEnglish ? mdAuthorQuote(about.inEnglish) : '',
    offers ? mdBlock('### What it offers, in the author\'s words', offers.items.map((i) => `- ${mdSafe(i.title)}${i.note ? `: ${mdSafe(i.note)}` : ''}${mdPlaces([i.ref])}`)) : '',
    ai ? aiSection(ai) : '',
    factsSections(facts),
  ]
    .filter(Boolean)
    .join('\n\n');
}

function aiSection({ content: ai, info, outdatedReason }: StoredText<'project'>): string {
  const older = outdatedReason === 'code-changed' ? ` It was written from version ${info.revisionNumber}, and the code has changed since then.` : '';
  const claim = (c: AiClaim): string => `${mdSafe(c.text)}${mdPlaces(c.cites.map((x) => x.ref))}`;
  return [
    '### Written by AI',
    `_An AI wrote this part from the files named behind each sentence. It can be wrong.${older}_`,
    claim(ai.oneLine),
    claim(ai.whatItDoes),
    ai.whoItIsFor ? claim(ai.whoItIsFor) : '',
    [...ai.howItWorks, ...ai.worthKnowing].map((c) => `- ${claim(c)}`).join('\n'),
  ]
    .filter(Boolean)
    .join('\n\n');
}

// ---------------------------------------------------------------------------------------------------------------
// The parts
// ---------------------------------------------------------------------------------------------------------------

function partsSection(ctx: KnowledgeContext, aliases: AliasIndex): string {
  const map = ctx.bundle.insight?.map;
  if (!map) return NEEDS_UPDATE;
  if (!map.boxes.length) return 'No parts were found.';
  const columns = MAP_COLUMNS.map(({ id, label }) => mdBlock(`### ${label}`, map.boxes.filter((b) => b.column === id).map((b) => boxLine(b, aliases))));
  return [
    ...columns,
    mdBlock('### How they work together', arrowLines(map, aliases)),
    mdBlock('### Also in the project, but not part of the running app', map.asides.map((a) => `- **${mdSafe(a.title)}** ${mdCode(a.folder)}, ${count(a.files, 'file')}: ${mdSafe(a.why)}`)),
    `### As a picture\n\n${mdFence(mapMermaid(map, aliases), 'mermaid')}`,
    ownNames(ctx, aliases),
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** the name of a box, with the user's own name in front when there is one */
export function boxTitle(box: MapBox, aliases: AliasIndex): string {
  const own = box.nodeIds.find((id) => aliases.has(id));
  return own ? aliasedName(box.title, own, aliases) : box.title;
}

function boxLine(b: MapBox, aliases: AliasIndex): string {
  const details = [b.sub, ...b.facts].filter(Boolean).map(mdSafe).join(' · ');
  const versions = b.versions.length > 1 ? `\n  - Exists in ${b.versions.length} versions: ${b.versions.map((v) => `${mdSafe(v.title)} (${mdCode(v.folder)})`).join(', ')}` : '';
  return `- **${mdSafe(boxTitle(b, aliases))}**${details ? ` · ${details}` : ''}${mdPlaces(b.proof)}${b.quote ? `\n  - ${mdAuthorQuote(b.quote)}` : ''}${versions}`;
}

function arrowLines(map: StartMap, aliases: AliasIndex): string[] {
  const title = new Map(map.boxes.map((b) => [b.id, mdSafe(boxTitle(b, aliases))]));
  return map.arrows.flatMap((a) => (title.has(a.from) && title.has(a.to) ? [`- ${title.get(a.from)} **${mdSafe(a.verb)}** ${title.get(a.to)}${a.detail ? `: ${mdSafe(a.detail)}` : ''}${mdPlaces(a.proof)}`] : []));
}

function ownNames(ctx: KnowledgeContext, aliases: AliasIndex): string {
  if (!aliases.size) return '';
  const nodes = lookups(ctx.bundle).nodeById;
  const rows = [...aliases.values()]
    .sort((a, b) => a.alias.localeCompare(b.alias) || a.nodeId.localeCompare(b.nodeId))
    .map((a) => `| ${mdCell(a.alias)} | ${nodes.has(a.nodeId) ? mdCell(nodes.get(a.nodeId)!.name) : 'not in this version'} | ${a.note ? mdCell(a.note) : ''} |`);
  return `### Your own names\n\n| Your name | Name in the project | Your note |\n|---|---|---|\n${rows.join('\n')}`;
}

// ---------------------------------------------------------------------------------------------------------------
// What it can do
// ---------------------------------------------------------------------------------------------------------------

const DOOR_ORDER: DoorKind[] = ['action', 'address', 'command', 'schedule', 'message', 'notebook'];

function effectLine({ kind, target, ref, sometimes }: Door['effects'][number]): string {
  const [named, unnamed] = EFFECT_WORDS[kind];
  return `${target ? `${named} ${mdSafe(target)}` : unnamed}${sometimes ? ', only under a condition' : ''}${mdPlaces([ref])}`;
}

/** "Delete" for five buttons in different places is said once */
function controlsText(usedBy: Door['usedBy']): string {
  const times = new Map<string, number>();
  for (const { label } of usedBy) times.set(label, (times.get(label) ?? 0) + 1);
  return [...times].map(([label, n]) => `"${mdSafe(label)}"${n > 1 ? ` (${n} times)` : ''}`).join(', ');
}

function doorsSection(ctx: KnowledgeContext, snippets: Snippets): string {
  const insight = ctx.bundle.insight;
  if (!insight) return NEEDS_UPDATE;
  const shown = insight.doors.filter((d) => d.hidden === null);
  if (!shown.length) return 'No addresses, buttons or commands were found in the code.';
  const left = insight.doors.length - shown.length;
  return [
    ...insight.twins.map((t) => `This project contains the same server twice, in ${mdCode(t.a.title)} and ${mdCode(t.b.title)}. ${count(t.shared, 'address exists', 'addresses exist')} in both.`),
    ...DOOR_ORDER.map((kind) => mdBlock(`### ${DOOR_KIND_LABEL[kind]}`, shown.filter((d) => d.kind === kind).map((d) => doorEntry(d, snippets)))),
    left > 0 ? `${count(left, 'more entry', 'more entries')} not listed here, such as files that are only sent to the browser and controls that only change the screen.` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

function doorEntry(d: Door, snippets: Snippets): string {
  const label = d.label !== d.literal ? `**${mdSafe(d.label)}** · ${mdCode(d.literal)}` : `**${mdSafe(d.literal)}**`;
  const details = [
    d.usedBy.length > 0 && `Used by ${controlsText(d.usedBy)}`,
    ...d.guards.map((g) => `Checks first: ${mdSafe(g.text)}${mdPlaces([g.ref])}`),
    ...d.effects.map(effectLine),
    ...d.answers.filter((a) => a.message).map((a) => `Can answer${a.status ? ` ${a.status}` : ''}: "${mdSafe(a.message)}"${mdPlaces([a.ref])}`),
    ...d.notFollowed.map((n) => `Could not be followed: ${mdSafe(n.text)}${mdPlaces([n.ref])}`),
  ];
  const first = d.answeredBy[0];
  const code = first ? snippets.at(first.ref.path, first.ref.line) : '';
  return [`- ${label}${mdPlaces(d.answeredBy.map((a) => a.ref))}`, ...details.filter(Boolean).map((l) => `  - ${l}`), code ? `\n${code.replace(/^(?=.)/gm, '  ')}\n` : ''].filter(Boolean).join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// Ideas it uses: only ideas the code proves
// ---------------------------------------------------------------------------------------------------------------

function ideasSection(input: MarkdownInput, snippets: Snippets): string {
  const { ctx } = input;
  const proven = new Map(ctx.bundle.conceptInstances.filter((i) => i.evidence.status === 'source-confirmed').map((i) => [i.conceptId, i]));
  const ideas = [...proven.values()].sort((a, b) => conceptName(a.conceptId).localeCompare(conceptName(b.conceptId)));
  if (!ideas.length) return 'No ideas from the library were found in the code.';
  return ideas
    .map((i) => {
      const concept = safeConcept(i.conceptId);
      const places = i.refs.filter((r) => r.startLine).slice(0, 6);
      const progress = input.mastery.find((m) => m.subjectId === i.conceptId);
      return [
        `### ${mdSafe(concept?.name ?? conceptName(i.conceptId))}`,
        [
          concept ? `- In general: ${mdSafe(concept.summary)}` : '',
          places.length ? `- In this project, for example:${mdPlaces(places.map((r) => ({ path: r.path, line: r.startLine! })))}` : '',
          progress ? `- You: ${PROGRESS_WORDS[progress.state]}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
        places[0] ? snippets.at(places[0].path, places[0].startLine, places[0].endLine) : '',
      ]
        .filter(Boolean)
        .join('\n\n');
    })
    .join('\n\n');
}

// ---------------------------------------------------------------------------------------------------------------
// Your notes, what you learned
// ---------------------------------------------------------------------------------------------------------------

function targetLabel(ctx: KnowledgeContext, t: NavTarget | null, aliases: AliasIndex): string {
  const lk = lookups(ctx.bundle);
  const part = (id: string): string => {
    const n = lk.nodeById.get(id);
    return n ? aliasedName(n.name, n.id, aliases) : `${id} (not in this version)`;
  };
  switch (t?.type) {
    case 'node':
      return part(t.nodeId);
    case 'edge': {
      const e = lk.edgeById.get(t.edgeId);
      return e ? `${part(e.source)} and ${part(e.target)}` : `${t.edgeId} (not in this version)`;
    }
    case 'flow': {
      const ref = lk.flowById.get(t.flowId)?.trigger.ref;
      return ref ? `the steps that start at ${ref.path}${ref.startLine ? `:${ref.startLine}` : ''}` : `${t.flowId} (not in this version)`;
    }
    case 'code':
      return placeLabel({ path: t.path, line: t.startLine ?? null, endLine: t.endLine });
    case 'concept':
      return conceptName(t.conceptId);
    default:
      return 'the project';
  }
}

/** "1 February 2026", with the time of day "1 February 2026 at 14:05" (the time of this computer) */
export function dateText(iso: string, withTime = false): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}) }).format(d);
}

/**
 * The reader's own note as a quote, with its words as they were written. Only what could start a piece of HTML is
 * escaped ("\<b>"), so that the note reads the same in a text editor and on a page.
 */
export function noteQuote(text: string): string {
  return text
    .split(/\r?\n/)
    .map((l) => `> ${l.replace(/<(?=[A-Za-z/!?])/g, '\\<')}`)
    .join('\n');
}

function notesSection(input: MarkdownInput): string {
  const notes = [...input.notes].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  if (!notes.length) return 'You have no notes yet.';
  return [
    'You wrote these notes yourself. CodeAtlas did not check them.',
    ...notes.map((n) => {
      const older = n.stale ? ' · the place it belongs to no longer exists' : n.revisionId !== input.ctx.revisionId ? ' · written on another version' : '';
      return `### About ${mdSafe(targetLabel(input.ctx, n.target, input.aliases))}\n\n_${n.updatedAt !== n.createdAt ? `Changed on ${dateText(n.updatedAt)}` : `Written on ${dateText(n.createdAt)}`}${older}_\n\n${noteQuote(n.body)}`;
    }),
  ].join('\n\n');
}

const PROGRESS_WORDS: Record<MasteryState, string> = {
  'not-explored': 'not opened yet',
  explored: 'opened',
  'self-reported': 'you said you know it',
  practiced: 'practised',
  demonstrated: 'shown that you know it',
  'needs-review': 'time to look at it again',
};
const PROGRESS_ORDER: MasteryState[] = ['needs-review', 'demonstrated', 'practiced', 'self-reported', 'explored'];

/** progress with ideas of the library, and with parts of this project only */
export function ownProgress(records: MasteryRecord[], projectId: string): MasteryRecord[] {
  return records.filter((m) => {
    const subject = parseSubjectId(m.subjectId, projectId);
    return m.state !== 'not-explored' && (subject.scope === 'concept' || subject.projectId === projectId);
  });
}

function progressSection({ ctx, mastery, aliases }: MarkdownInput): string {
  const rows = ownProgress(mastery, ctx.projectId)
    .map((m) => {
      const subject = resolveSubject(ctx.bundle, ctx.projectId, m.subjectId);
      return { m, name: subject.target?.type === 'node' ? aliasedName(subject.name, subject.target.nodeId, aliases) : subject.name };
    })
    .sort((a, b) => PROGRESS_ORDER.indexOf(a.m.state) - PROGRESS_ORDER.indexOf(b.m.state) || a.name.localeCompare(b.name))
    .map(({ m, name }) => `| ${mdCell(name)} | ${PROGRESS_WORDS[m.state]} | ${m.attempts ? `${m.correct} of ${m.attempts}` : ''} | ${dateText(m.updatedAt)} |`);
  return rows.length ? `| What | Where you are | Right answers | Last time |\n|---|---|---|---|\n${rows.join('\n')}` : 'Nothing yet. Opening an idea or answering a question adds a line here.';
}

// ---------------------------------------------------------------------------------------------------------------
// What was read
// ---------------------------------------------------------------------------------------------------------------

function readingSection(ctx: KnowledgeContext): string {
  const reading = ctx.bundle.insight?.reading;
  if (!reading) return NEEDS_UPDATE;
  return [
    mdSafe(reading.sentence),
    mdBlock('### Could not be read', reading.incomplete.map((r) => `- ${mdSafe(r.text)}`)),
    mdBlock('### Kinds of files', reading.groups.map((g) => `- **${mdSafe(g.title)}** (${g.files.toLocaleString('en')}): ${mdSafe(g.what)}`)),
    mdBlock('### Left closed on purpose', [...reading.closed.map((c) => `- ${mdSafe(c.reason)}: ${count(c.files, 'file')}`), ...reading.foldersClosed.map((f) => `- Folder ${mdCode(f.path)}: ${mdSafe(f.reason)}`)]),
    mdBlock('### Problems', reading.problems.map((p) => `- ${mdSafe(p.message)}${mdPlaces([{ path: p.path, line: p.line }])}${p.action ? ` ${mdSafe(p.action)}` : ''}`)),
    mdBlock('### Hidden passwords and keys', reading.hidden.map((h) => `- ${count(h.count, 'value')} in ${mdCode(h.path)}`)),
  ]
    .filter(Boolean)
    .join('\n\n');
}
