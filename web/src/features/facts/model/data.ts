import { browserText, databaseText, dataSetText, fileText, keptInBrowser, plainText, setInText, tableText, temporaryFilesText, type DataFacts, type FactGap, type FactRef, type FactText } from '@codeatlas/shared';
import { count, listText } from '../../../lib/words';
import { groupsWithContent, withGaps, type FactGroup, type FactItem } from './types';

const USES = [
  { key: 'writtenAt', label: 'Saved here' },
  { key: 'readAt', label: 'Read here' },
  { key: 'deletedAt', label: 'Deleted here' },
] as const;

/** all places, the saving ones first, and the same places by what happens there */
function usedAt(uses: Partial<Record<(typeof USES)[number]['key'], FactRef[]>>, first: FactRef[] = []): Pick<FactItem, 'refs' | 'uses'> {
  const byUse = USES.map(({ key, label }) => ({ label, refs: uses[key] ?? [] })).filter((u) => u.refs.length > 0);
  return { refs: [...first, ...byUse.flatMap((u) => u.refs)], uses: byUse };
}

type FileFact = DataFacts['files']['items'][number];
const isChanged = (f: FileFact) => f.writtenAt.length > 0 || f.deletedAt.length > 0;
const fileItem = (f: FileFact): FactItem => ({ id: f.place, text: fileText(f), ...usedAt(f) });

/** files whose folder the reader can choose, once per setting that chooses it, so that no line has to repeat it */
function chosenFolderGroups(files: FileFact[]): FactGroup[] {
  return [...new Set(files.flatMap((f) => f.orInside ?? []))].map((setting) => ({
    id: `folder:${setting}`,
    title: `Files in the folder you choose with ${setting}`,
    about: 'Without that setting they are in the project folder.',
    items: files.filter((f) => f.orInside === setting).map((f) => fileItem({ ...f, orInside: null })),
  }));
}

/** the first address in the sentence, the others below it: a project often names one for every way to run it */
function databaseItem(d: DataFacts['databases'][number]): FactItem {
  const others = [...new Set(d.places.slice(1).map((p) => p.place).filter((place) => place && place !== d.places[0].place))];
  const setIn = setInText(d.onlyWhen);
  const named: FactText = others.length ? ['Also named in the files: ', ...others.flatMap((place, i): FactText => [i ? ', ' : '', { code: place }]), '.'] : [];
  const note: FactText = [...named, ...(named.length && setIn ? [' '] : []), ...(setIn ?? [])];
  return {
    id: d.name,
    text: databaseText(d),
    ...(note.length ? { note } : {}),
    refs: d.places.map((p) => p.ref),
  };
}

/** files that come and go outside the project are told below the list of its places */
function filesGaps({ files }: DataFacts): FactGap[] {
  const { temporary } = files;
  if (!temporary) return files.gaps;
  const refs = [...temporary.writtenAt, ...temporary.deletedAt];
  return [...files.gaps, { kind: 'unknown-way', text: plainText(temporaryFilesText(temporary)), refs, count: refs.length }];
}

export function dataGroups(data: DataFacts): FactGroup[] {
  const fixed = data.files.items.filter((f) => !f.orInside);
  const files: FactGroup[] = [
    ...chosenFolderGroups(data.files.items),
    { id: 'saved', title: 'Files it saves or deletes', items: fixed.filter(isChanged).map(fileItem) },
    { id: 'read', title: 'Files it only reads', items: fixed.filter((f) => !isChanged(f)).map(fileItem) },
  ].filter((g) => g.items.length > 0);
  return groupsWithContent([
    {
      id: 'databases',
      title: 'Databases',
      items: data.databases.map(databaseItem),
    },
    { id: 'tables', title: 'Tables in the database', items: data.tables.map((t) => ({ id: t.name, text: tableText(t), fields: t.fields, ...usedAt(t, [t.ref]) })) },
    ...withGaps(files, filesGaps(data)),
    { id: 'browser', title: 'Kept in your browser', items: data.browser.map((b) => ({ id: `${b.area}:${b.key}`, text: browserText(b), ...usedAt(b) })) },
    {
      id: 'sets',
      title: 'Data that comes with the project',
      // one file alone is its own name: the line says what is in it and ends in the file
      items: data.dataSets.map((d) => ({ id: d.place, text: d.files === 1 ? [d.shape] : dataSetText(d), refs: [{ path: d.ref.path, line: null }] })),
    },
  ]);
}

export function dataCount(data: DataFacts): { count: number; countText: string } {
  const parts: [number, string, string][] = [
    [data.databases.length, 'database', 'databases'],
    [data.tables.length, 'table', 'tables'],
    [data.files.items.length, 'place for files', 'places for files'],
    [keptInBrowser(data.browser).length, 'value kept in the browser', 'values kept in the browser'],
    [data.dataSets.length, 'set of data in the project', 'sets of data in the project'],
  ];
  const found = parts.filter(([n]) => n > 0);
  return { count: found.reduce((sum, [n]) => sum + n, 0), countText: listText(found.map(([n, one, many]) => count(n, one, many))) };
}
