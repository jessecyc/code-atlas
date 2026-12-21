/** The kinds of files on "What was read", in the order a reader cares about them. */
import type { FileKind, ReadingResponse } from '@codeatlas/shared';

export type ReadFile = ReadingResponse['files'][number];
export type KindGroup = NonNullable<ReadingResponse['reading']>['groups'][number];

const BLOCKS: { title: string; kinds: FileKind[] }[] = [
  { title: 'The program', kinds: ['code', 'notebook', 'database', 'test', 'starter'] },
  { title: 'How it is set up', kinds: ['setup', 'settings-template', 'lockfile', 'housekeeping'] },
  { title: 'What it contains', kinds: ['data', 'app-text', 'document', 'styling', 'picture', 'generated', 'copied-in', 'other'] },
];

export interface ReadingBlock {
  title: string;
  groups: { group: KindGroup; files: ReadFile[] }[];
}

/** files that were read, by kind; a kind without files is not shown */
export function readingBlocks({ reading, files }: ReadingResponse): ReadingBlock[] {
  return BLOCKS.map(({ title, kinds }) => ({
    title,
    groups: kinds.flatMap((kind) => {
      const group = reading?.groups.find((g) => g.kind === kind);
      return group ? [{ group, files: files.filter((f) => f.kind === kind && f.readState !== 'closed') }] : [];
    }),
  })).filter((b) => b.groups.length > 0);
}

/** the languages of a group, the most used first: "Python 39, JavaScript 36"; one language alone says nothing new */
export function languagesText(languages: Record<string, number>): string {
  const all = Object.entries(languages).sort(([, a], [, b]) => b - a);
  return all.length > 1 ? all.map(([name, n]) => `${name} ${n}`).join(', ') : '';
}
