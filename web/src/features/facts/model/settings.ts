/**
 * Settings, in the order that helps somebody who fills them in: first the ones the author lists in a template such as
 * .env.example, in the author's order, then document by document in the order of its lines, then those no document
 * mentions, in the order the code reads them.
 */
import { authorNoteText, documentedText, SECRET_SETTING_TEXT, settingText, type FactRef, type FactText, type SettingFact } from '@codeatlas/shared';
import { listText } from '../../../lib/words';
import type { FactGroup, FactItem } from './types';

export interface SettingGroup {
  id: string;
  title: string;
  /** the file the title names */
  file: string | null;
  settings: SettingFact[];
}

export function settingGroups(settings: SettingFact[], templates: string[]): SettingGroup[] {
  const isTemplate = (s: SettingFact) => s.documentedAt !== null && templates.includes(s.documentedAt.path);
  const inTemplate = templates
    .map((path) => ({
      id: `template:${path}`,
      title: `In ${path}, the author's list`,
      file: path,
      settings: settings.filter((s) => s.documentedAt?.path === path).sort((a, b) => (a.documentedAt?.line ?? 0) - (b.documentedAt?.line ?? 0)),
    }));
  const elsewhere = settings.filter((s) => s.documentedAt !== null && !isTemplate(s));
  const documents = [...new Set(elsewhere.map((s) => s.documentedAt!.path))].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  return [
    ...inTemplate,
    ...documents.map((path) => ({ id: `document:${path}`, title: `Mentioned in ${path}`, file: path, settings: byPlace(elsewhere.filter((s) => s.documentedAt!.path === path), (s) => s.documentedAt) })),
    { id: 'not-mentioned', title: 'Not mentioned in any document', file: null, settings: byPlace(settings.filter((s) => s.documentedAt === null), (s) => s.readAt[0]) },
  ].filter((g) => g.settings.length > 0);
}

function byPlace(settings: SettingFact[], place: (s: SettingFact) => FactRef | null | undefined): SettingFact[] {
  const at = (s: SettingFact) => place(s) ?? { path: '', line: 0 };
  return [...settings].sort((a, b) => at(a).path.localeCompare(at(b).path) || (at(a).line ?? 0) - (at(b).line ?? 0) || a.name.localeCompare(b.name));
}

/** what the app does without the setting, as short as a table cell needs it */
export function withoutSetting(s: SettingFact): FactText {
  const m = s.whenMissing;
  switch (m.kind) {
    case 'value':
      return s.looksSecret || m.hidden ? ['a value in the code, not shown here'] : [{ code: m.value }];
    case 'other-setting':
      return ['the app looks at ', { code: m.name }];
    case 'can-be-empty':
      return ['it is empty'];
    case 'stops':
      return ['the code can stop with an error'];
    case 'computed':
      return ['worked out in the code'];
    case 'none-found':
      return ['no default value found'];
  }
}

function settingItem(s: SettingFact): FactItem {
  return {
    id: s.name,
    text: settingText(s),
    note: [
      ...(s.aliases.length ? [`Also called ${listText(s.aliases)}. `] : []),
      documentedText(s),
      ...(s.authorNote ? [' ', ...authorNoteText(s.authorNote), '.'] : []),
      ...(s.looksSecret ? [` ${SECRET_SETTING_TEXT}`] : []),
    ],
    refs: s.readAt,
    ...(s.whenMissing.kind === 'stops' ? { uses: [{ label: 'Read here', refs: s.readAt }, { label: 'Stops with an error here', refs: [s.whenMissing.ref] }] } : {}),
  };
}

export const settingFactGroups = (groups: SettingGroup[]): FactGroup[] => groups.map((g) => ({ id: g.id, title: g.title, items: g.settings.map(settingItem) }));
