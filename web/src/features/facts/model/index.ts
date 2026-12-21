import { BEFORE_RUN_LEAD, FACTS_SECTIONS, howToStartText, type DoorsResponse, type FactsSection, type ProjectFacts, type ReadingResponse } from '@codeatlas/shared';
import { count } from '../../../lib/words';
import { beforeGroups } from './before';
import { checkCount, checkGroups } from './check';
import { libraryCount, libraryFactGroups, libraryGroups, shapeGroups } from './code';
import { dataCount, dataGroups } from './data';
import { doorCount, doorGroups } from './doors';
import { aiCount, aiGroups, serviceCount, serviceGroups } from './outside';
import { settingFactGroups, settingGroups } from './settings';
import { startCount, startGroups } from './start';
import { withGaps, type FactGroup, type SectionModel } from './types';

export interface FactsSource {
  facts: ProjectFacts;
  doors: DoorsResponse;
  reading: ReadingResponse;
}

/** the files in which the author lists the settings to fill in */
export function settingTemplates(reading: ReadingResponse): string[] {
  return reading.files.filter((f) => f.kind === 'settings-template').map((f) => f.path);
}

type Content = Pick<SectionModel, 'count' | 'countText' | 'lead' | 'groups'>;

const BUILD: Record<FactsSection, (source: FactsSource) => Content> = {
  start: ({ facts }) => ({ ...startCount(facts.start), lead: howToStartText(facts.start) ?? undefined, groups: startGroups(facts.start) }),
  before: ({ facts }) => ({ count: null, countText: '', lead: [BEFORE_RUN_LEAD], groups: beforeGroups(facts) }),
  settings: ({ facts, reading }) => ({
    count: facts.settings.items.length,
    countText: count(facts.settings.items.length, 'setting'),
    groups: withGaps(settingFactGroups(settingGroups(facts.settings.items, settingTemplates(reading))), facts.settings.gaps),
  }),
  doors: ({ facts, doors }) => ({ ...doorCount(facts, doors), groups: doorGroups(facts, doors) }),
  data: ({ facts }) => ({ ...dataCount(facts.data), groups: dataGroups(facts.data) }),
  services: ({ facts }) => ({ ...serviceCount(facts), groups: serviceGroups(facts) }),
  ai: ({ facts }) => ({ ...aiCount(facts.ai), groups: aiGroups(facts.ai) }),
  libraries: ({ facts }) => ({ ...libraryCount(facts.libraries), groups: libraryFactGroups(libraryGroups(facts.libraries)) }),
  shape: ({ facts }) => ({ count: facts.shape.codeFiles, countText: count(facts.shape.codeFiles, 'code file'), groups: facts.shape.codeFiles ? shapeGroups(facts.shape) : [] }),
  check: ({ facts }) => ({ ...checkCount(facts.checks), groups: checkGroups(facts.checks) }),
  read: ({ reading }) => ({ count: reading.reading?.filesRead ?? 0, countText: '', ...(reading.reading ? { lead: [reading.reading.sentence] } : {}), groups: fileGroups(reading) }),
};

/** every file with its own line, so that "find in the facts" reaches it too */
function fileGroups({ reading, files }: ReadingResponse): FactGroup[] {
  return [
    ...(reading?.groups ?? []).map((g) => ({
      id: g.kind,
      title: g.title,
      about: g.what,
      items: files.filter((f) => f.kind === g.kind && f.readState !== 'closed').map((f) => ({ id: f.path, text: [{ strong: f.path }], ...(f.factLine ? { note: [f.factLine] } : {}), refs: [] })),
    })),
    {
      id: 'closed',
      title: 'Left closed',
      items: files.filter((f) => f.readState === 'closed').map((f) => ({ id: f.path, text: [{ strong: f.path }], ...(f.reason ? { note: [f.reason] } : {}), refs: [] })),
    },
  ].filter((g) => g.items.length > 0);
}

export function factsSections(source: FactsSource): SectionModel[] {
  return FACTS_SECTIONS.map(({ key, label, about }) => ({ id: key, label, about, ...BUILD[key](source) }));
}
