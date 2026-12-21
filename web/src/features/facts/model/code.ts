/** Libraries, and the size and shape of the code. */
import { copyText, identicalFilesText, libraryText, licenseText, shapeText, testsText, type FactRef, type LibraryFact, type ShapeFacts } from '@codeatlas/shared';
import { count } from '../../../lib/words';
import { groupsWithContent, type FactGroup, type FactItem } from './types';

const places = (...refs: (FactRef | null)[]): FactRef[] => refs.filter((r): r is FactRef => r !== null);
const byName = (a: LibraryFact, b: LibraryFact) => a.name.replace(/^@/, '').localeCompare(b.name.replace(/^@/, ''));

export interface LibraryGroup {
  id: string;
  title: string;
  libraries: LibraryFact[];
}

export function libraryGroups(libraries: LibraryFact[]): LibraryGroup[] {
  return [
    { id: 'app', title: 'The project needs these to run', libraries: libraries.filter((l) => !l.onlyForDevelopment).sort(byName) },
    { id: 'development', title: 'Only for people who change the code', libraries: libraries.filter((l) => l.onlyForDevelopment).sort(byName) },
  ].filter((g) => g.libraries.length > 0);
}

const libraryItem = (l: LibraryFact): FactItem => ({
  id: `${l.ecosystem}:${l.name}:${l.listedAt?.path ?? ''}`,
  text: libraryText(l),
  ...(l.installed ? { note: [`Exact version in the lock file: ${l.installed}.`] } : {}),
  refs: places(l.listedAt, l.firstUse),
});

export const libraryFactGroups = (groups: LibraryGroup[]): FactGroup[] => groups.map((g) => ({ id: g.id, title: g.title, items: g.libraries.map(libraryItem) }));

export function libraryCount(libraries: LibraryFact[]): { count: number; countText: string } {
  const dev = libraries.filter((l) => l.onlyForDevelopment).length;
  return { count: libraries.length, countText: `${count(libraries.length, 'library', 'libraries')}${dev ? `, ${dev} of them only for development` : ''}` };
}

const wholeFile = (path: string): FactRef => ({ path, line: null });
const sized = (path: string, value: number, text: string): FactItem => ({ id: path, text: [{ code: path }], refs: [wholeFile(path)], measure: { value, text } });

export function shapeGroups(s: ShapeFacts): FactGroup[] {
  return groupsWithContent([
    {
      id: 'basics',
      title: 'In short',
      items: [
        { id: 'size', text: shapeText(s), refs: s.biggest.slice(0, 1).map((b) => wholeFile(b.path)) },
        { id: 'tests', text: [testsText(s)], refs: [] },
        { id: 'licence', text: [licenseText(s)], refs: places(s.license?.ref ?? null) },
      ],
    },
    { id: 'languages', title: 'Languages', items: s.languages.map((l) => ({ id: l.name, text: [l.name], refs: [], measure: { value: l.lines, text: `${count(l.lines, 'line')} in ${count(l.files, 'file')}` } })) },
    { id: 'biggest', title: 'The biggest files', items: s.biggest.map((b) => sized(b.path, b.lines, count(b.lines, 'line'))) },
    {
      id: 'most-used',
      title: 'Files that many others use',
      about: 'A change in one of these can be felt in all the files that use it.',
      items: s.mostUsed.map((m) => sized(m.path, m.usedBy, `used by ${count(m.usedBy, 'file')}`)),
    },
    { id: 'copies', title: 'The same code in more than one place', items: s.copies.map((c, i) => ({ id: `${c.name}:${i}`, text: copyText(c), refs: c.refs })) },
    { id: 'identical', title: 'Files with the same content', items: s.identicalFiles.map((paths) => ({ id: paths[0], text: identicalFilesText(paths), refs: paths.map(wholeFile) })) },
  ]);
}
