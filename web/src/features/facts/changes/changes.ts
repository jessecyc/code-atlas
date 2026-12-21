/** What changed between two versions, put in the order a reader wants it. Pure functions. */
import { FACTS_SECTIONS, type Door, type FactChange, type FactsSection, type Revision, type RevisionDiff } from '@codeatlas/shared';
import { whenText } from '../../../lib/words';

/** the version to look at and the one before it; a link that names them the wrong way round is turned */
export function versionsToCompare(revisions: Revision[], from: string | null, to: string | null): { older: Revision; newer: Revision } | null {
  const byAge = [...revisions].sort((a, b) => a.number - b.number);
  if (byAge.length < 2) return null;
  const named = [from, to].map((id) => byAge.find((r) => r.id === id));
  const newest = byAge.find((r) => r.isActive && r !== byAge[0]) ?? byAge[byAge.length - 1];
  const second = named[1] ?? (named[0] === newest ? undefined : newest);
  const [a, b] = [named[0], second];
  if (a && b && a !== b) return a.number < b.number ? { older: a, newer: b } : { older: b, newer: a };
  const newer = b && b !== byAge[0] ? b : newest;
  return { older: byAge[byAge.indexOf(newer) - 1], newer };
}

/** "version 2, read today at 14:47" */
export function versionText(r: Revision): string {
  return `version ${r.number}, read ${whenText(r.importedAt)}${r.isActive ? ' (the newest)' : ''}`;
}

export interface AreaChanges {
  area: FactsSection;
  label: string;
  changes: FactChange[];
}

/** facts by section, in the order of the Facts page */
export function changesByArea(facts: FactChange[]): AreaChanges[] {
  return FACTS_SECTIONS.map(({ key, label }) => ({ area: key, label, changes: facts.filter((f) => f.area === key) })).filter((a) => a.changes.length > 0);
}

export type FileChangeKind = 'changed' | 'new' | 'gone' | 'moved';
export interface FileChange {
  kind: FileChangeKind;
  /** where the file was and where it is now; the same for a file that stayed where it was */
  before: string;
  after: string;
}

/**
 * Files with other content first. A file counts as moved only when its content is exactly the same under the new name:
 * a similar name alone would be a guess.
 */
export function fileChanges({ files, possibleRenames }: Pick<RevisionDiff, 'files' | 'possibleRenames'>): FileChange[] {
  const moved = possibleRenames.filter((r) => r.similarity === 1 && files.removed.includes(r.from) && files.added.includes(r.to));
  const stay = (kind: FileChangeKind, paths: string[], moves: string[] = []) => paths.filter((p) => !moves.includes(p)).map((path): FileChange => ({ kind, before: path, after: path }));
  return [
    ...stay('changed', files.changed),
    ...stay('new', files.added, moved.map((m) => m.to)),
    ...stay('gone', files.removed, moved.map((m) => m.from)),
    ...moved.map((m): FileChange => ({ kind: 'moved', before: m.from, after: m.to })),
  ];
}

/** things the project could do before and still can, where at least one step is different now */
export function doorsWithOtherSteps(doors: Door[], changedFlows: string[]): Door[] {
  const changed = new Set(changedFlows);
  return doors.filter((d) => d.hidden === null && d.answeredBy.some((a) => a.flowId !== null && changed.has(a.flowId)));
}
