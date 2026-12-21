/** The facts of the project as report sections, in the same order and with the same sentences as the Facts page. */
import type { CheckItem, FactGap, OnlyWhen, ProjectFacts } from '@codeatlas/shared';
import {
  aiCallsText,
  aiModelText,
  authorNoteText,
  BEFORE_RUN_LEAD,
  beforeRun,
  browserText,
  builtAddressText,
  connectText,
  copyText,
  databaseText,
  dataSetText,
  documentedText,
  FACTS_SECTIONS,
  fetchedAndRunText,
  fileText,
  howToStartText,
  identicalFilesText,
  libraryText,
  licenseText,
  mostUsedText,
  needText,
  NOTHING_FOUND,
  opensText,
  otherAddressesText,
  pageLoadText,
  portText,
  PROGRAMS_STARTED_TITLE,
  programStartedText,
  promptPlacesText,
  reachText,
  scheduleText,
  SECRET_SETTING_TEXT,
  serverText,
  setInText,
  settingsFileAddressText,
  settingText,
  shapeText,
  startText,
  tableText,
  temporaryFilesText,
  testsText,
} from '@codeatlas/shared';
import { mdSafe } from '../learning/util.js';
import { mdAuthorQuote, mdBlock, mdFact, mdFactLine, mdPlaces } from './render.js';

type Section = Exclude<(typeof FACTS_SECTIONS)[number]['key'], 'read'>;

/** " `.env.example` sets it that way." */
function setIn(when: OnlyWhen[] | undefined): string {
  const text = setInText(when);
  return text ? ` ${mdFact(text)}` : '';
}

const gapLine = (g: FactGap): string => `- ${mdSafe(g.text)}${mdPlaces(g.refs)}`;

const LINES: Record<Exclude<Section, 'check' | 'before'>, (f: ProjectFacts) => string[]> = {
  start: ({ start }) => {
    const usual = howToStartText(start);
    return [
      usual ? `- **How to start it:** ${mdFact(usual)}` : '',
      ...start.starts.map((s) => `${mdFactLine(startText(s), [s.ref])}${s.authorNote ? ` ${mdFact(authorNoteText(s.authorNote))}` : ''}`),
      ...start.needs.map((n) => mdFactLine(needText(n), [n.ref, ...(n.canInstall ?? []).map((c) => c.ref)])),
      ...(start.first ?? []).map((f) => `${mdFactLine(['Before the first start, type ', { code: f.command }, ...(f.folder ? [' in the folder ', { code: f.folder }] : []), '.'], [f.ref])}${f.note ? ` ${mdFact(authorNoteText(f.note))}` : ''}`),
      ...(start.notes ?? []).map((q) => `- ${mdAuthorQuote(q)}`),
      ...start.ports.map((p) => mdFactLine(portText(p), [p.ref])),
      start.programsStarted.items.length ? `- ${PROGRAMS_STARTED_TITLE}:` : '',
      ...start.programsStarted.items.map((p) => `  ${mdFactLine(programStartedText(p.name), p.refs)}`),
      ...start.programsStarted.gaps.map(gapLine),
    ];
  },
  settings: ({ settings }) => [
    ...settings.items.map((s) => `${mdFactLine(settingText(s), s.readAt)} ${mdSafe(documentedText(s))}${s.looksSecret ? ` ${SECRET_SETTING_TEXT}` : ''}${s.authorNote ? ` ${mdFact(authorNoteText(s.authorNote))}` : ''}`),
    ...settings.gaps.map(gapLine),
  ],
  doors: ({ servers, schedules }) => [
    ...servers.items.map((s) => {
      const reach = reachText(s);
      return `${mdFactLine(serverText(s), [s.ref])}${reach ? ` ${mdFact(reach)}` : ''}`;
    }),
    ...servers.gaps.map(gapLine),
    ...schedules.map((s) => mdFactLine(scheduleText(s), [s.ref])),
  ],
  data: ({ data }) => [
    ...data.databases.flatMap((d) => (d.places.length ? d.places.map((p) => mdFactLine(databaseText(d, p), [p.ref])) : [mdFactLine(databaseText(d))])),
    ...data.tables.map((t) => mdFactLine(tableText(t), [t.ref])),
    ...data.files.items.map((f) => mdFactLine(fileText(f), [...f.writtenAt, ...f.readAt, ...f.deletedAt])),
    ...data.files.gaps.map(gapLine),
    ...(data.files.temporary ? [mdFactLine(temporaryFilesText(data.files.temporary), [...data.files.temporary.writtenAt, ...data.files.temporary.deletedAt])] : []),
    ...data.browser.map((b) => mdFactLine(browserText(b), [...b.readAt, ...b.writtenAt])),
    ...data.dataSets.map((d) => mdFactLine(dataSetText(d), [d.ref])),
  ],
  services: ({ services, before }) => [
    ...services.connects.map((c) => `${mdFactLine(connectText(c), c.proof.map((p) => p.ref))}${setIn(c.onlyWhen)}`),
    ...services.builtAddresses.map((b) => mdFactLine(builtAddressText(b), b.refs)),
    ...(before?.pageLoads ?? []).map((l) => mdFactLine(pageLoadText(l), l.refs)),
    ...(before?.fetchedAndRun ?? []).map((f) => mdFactLine(fetchedAndRunText(f.host), [f.ref])),
    ...(before?.opens ?? []).map((o) => mdFactLine(opensText(o), o.refs)),
    ...services.inSettingsFiles.map((a) => mdFactLine(settingsFileAddressText(a), [a.ref])),
    services.otherAddresses.length ? `- ${otherAddressesText(services.otherAddresses.length)} ${services.otherAddresses.map((a) => mdSafe(a.host)).join(', ')}` : '',
  ],
  ai: ({ ai }) => {
    const calls = aiCallsText(ai);
    const prompts = promptPlacesText(ai);
    return [
      calls ? `- ${calls}${mdPlaces(ai.calls.map((c) => c.ref))}` : '',
      ...ai.models.map((m) => `${mdFactLine(aiModelText(m), [m.ref])}${setIn(m.onlyWhen)}`),
      ai.otherModelNames.length ? `- Other model names in the code: ${ai.otherModelNames.map((m) => mdSafe(m.name)).join(', ')}.` : '',
      prompts ? `- ${prompts}${mdPlaces(ai.promptPlaces)}` : '',
    ];
  },
  libraries: ({ libraries }) =>
    libraries.map((l) => `${mdFactLine(libraryText(l), [l.listedAt])}${l.installed ? ` Installed version: ${mdSafe(l.installed)}.` : ''}${l.onlyForDevelopment ? ' Only for development.' : ''}`),
  shape: ({ shape }) =>
    shape.codeFiles + shape.testFiles === 0
      ? []
      : [
          mdFactLine(shapeText(shape)),
          `- ${testsText(shape)}`,
          ...shape.mostUsed.slice(0, 5).map((m) => mdFactLine(mostUsedText(m))),
          ...shape.copies.map((c) => mdFactLine(copyText(c), c.refs)),
          ...shape.identicalFiles.map((paths) => mdFactLine(identicalFilesText(paths))),
          `- ${licenseText(shape)}${mdPlaces(shape.license ? [shape.license.ref] : [])}`,
        ],
};

/** the same lines as the section on the Facts page; a group without lines still says that nothing was found */
function beforeSection(facts: ProjectFacts): string {
  const groups = beforeRun(facts).map(({ title, short, lines, gaps }) =>
    mdBlock(`**${title}**`, [...(lines.length ? lines : short ? [short] : []).map((l) => `${mdFactLine(l.text, l.refs)}${l.note ? ` ${mdFact(l.note)}` : ''}`), ...gaps.map(gapLine)]),
  );
  return groups.length ? [`### ${label('before')}`, BEFORE_RUN_LEAD, ...groups].join('\n\n') : '';
}

const CHECK_GROUPS: { group: CheckItem['group']; title: string }[] = [
  { group: 'fix', title: 'Worth fixing' },
  { group: 'know', title: 'Good to know' },
  { group: 'fine', title: 'Looks fine' },
  { group: 'developer', title: 'For a developer to look at' },
];

const label = (key: Section): string => FACTS_SECTIONS.find((s) => s.key === key)!.label;

export function factsSections(facts: ProjectFacts): string {
  const sections = (Object.keys(LINES) as (keyof typeof LINES)[]).map((key) => {
    const lines = LINES[key](facts).filter(Boolean);
    return mdBlock(`### ${label(key)}`, lines.length ? lines : [NOTHING_FOUND[key]]);
  });
  const checks = CHECK_GROUPS.map(({ group, title }) =>
    mdBlock(`**${title}**`, facts.checks.filter((c) => c.group === group).map((c) => `- ${mdSafe(c.text)}${mdPlaces(c.refs)}`)),
  ).filter(Boolean);
  return [sections[0], beforeSection(facts), ...sections.slice(1), `### ${label('check')}`, ...(checks.length ? checks : [NOTHING_FOUND.check])].filter(Boolean).join('\n\n');
}
