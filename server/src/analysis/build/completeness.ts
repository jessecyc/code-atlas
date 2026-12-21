/** When a project counts as incomplete: only when something of it is missing and the user can do something about it. */
import type { AnalysisBundle, IncompleteReason, InventoryFile } from '@codeatlas/shared';
import { count } from '@codeatlas/shared';
import { formatBytes } from '../../import/collector.js';
import { isFolderEntry } from '../inventory.js';
import { closedKey, folderWhy, UNREADABLE_FOLDER } from '../inventory/closed.js';
import { PARSER } from '../parsers/common.js';

/** Steps of CodeAtlas itself that failed. A mistake in the user's file is not one of them. */
const FAILED_STEP = /^(?:parse-failed|parser-error|link-failed|flow-builder-failed|python-batch-.+)$/;
const SKIMMED_PYTHON: readonly string[] = [PARSER.pythonHeuristic, PARSER.notebookHeuristic];

export function incompleteReasons(bundle: AnalysisBundle): IncompleteReason[] {
  const closed = bundle.inventory.filter((f) => f.status === 'excluded');
  const closedFiles = closed.filter((f) => !isFolderEntry(f));
  const closedFor = (key: ReturnType<typeof closedKey>) => closedFiles.filter((f) => closedKey(f) === key).map((f) => f.path);
  const out: IncompleteReason[] = [];

  const limit = closedFor('limit').length;
  if (limit > 0 || bundle.coverage.limits.truncated) out.push({ code: 'limit', files: limit });

  const unreadable = [...closedFor('unreadable'), ...closed.filter((f) => isFolderEntry(f) && folderWhy(f) === UNREADABLE_FOLDER).map((f) => f.path)];
  if (unreadable.length) out.push({ code: 'unreadable', paths: unreadable });

  const tooLarge = closedFor('code-too-large');
  if (tooLarge.length) out.push({ code: 'code-too-large', paths: tooLarge });

  if (SKIMMED_PYTHON.includes(bundle.coverage.parsers.python ?? '')) {
    out.push({ code: 'python-missing', files: bundle.inventory.filter((f) => f.language === 'python' && wasParsed(f)).length });
  }

  const failed = bundle.issues.filter((i) => FAILED_STEP.test(i.code));
  const withoutFacts = bundle.inventory.filter((f) => f.status === 'error' && f.symbolCount === 0 && f.fileClass !== 'test').map((f) => f.path);
  if (failed.length || withoutFacts.length) out.push({ code: 'reader-failed', paths: [...new Set([...failed.flatMap((i) => i.path ?? []), ...withoutFacts])] });

  const leftOut = closedFor('left-out').length;
  if (leftOut) out.push({ code: 'left-out-at-import', files: leftOut });
  return out;
}

const wasParsed = (f: InventoryFile): boolean => f.status === 'analyzed' || f.status === 'error';

/** One plain sentence per reason. */
export function incompleteText(reason: IncompleteReason, maxFileBytes: number): string {
  switch (reason.code) {
    case 'limit':
      return reason.files
        ? `This project is larger than the limit. ${count(reason.files, 'file')} ${were(reason.files)} not opened.`
        : 'This project is larger than the limit, so some of its files were not opened.';
    case 'unreadable': {
      const folders = reason.paths.filter((p) => p.endsWith('/')).length;
      const files = reason.paths.length - folders;
      const what = [files && count(files, 'file'), folders && count(folders, 'folder')].filter(Boolean).join(' and ');
      return `${what} could not be opened.`;
    }
    case 'code-too-large':
      return `${count(reason.paths.length, 'code file')} ${reason.paths.length === 1 ? 'is' : 'are'} larger than ${formatBytes(maxFileBytes)} and ${were(reason.paths.length)} left closed.`;
    case 'python-missing':
      return `Python is not installed on this computer, so ${count(reason.files, 'Python file')} ${were(reason.files)} only skimmed.`;
    case 'reader-failed':
      return `CodeAtlas had a problem reading ${reason.paths.length ? count(reason.paths.length, 'file') : 'this project'}.`;
    case 'left-out-at-import':
      return `${count(reason.files, 'file')} ${were(reason.files)} left out when the project was added.`;
  }
}

const were = (n: number): string => (n === 1 ? 'was' : 'were');
