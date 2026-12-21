/** What was read, what was left closed, and why. Every file is counted once: read or closed, and read files by kind. */
import type { AnalysisIssue, Door, FileKind, InventoryFile, ParsedFile, ReadingReport, ReadingResponse } from '@codeatlas/shared';
import { count } from '@codeatlas/shared';
import { isFolderEntry } from '../inventory.js';
import { CLOSED, closedKey, closedWhy, folderWhy } from '../inventory/closed.js';
import type { ClosedKey } from '../inventory/closed.js';
import { buildIgnoreMatcher, isIgnoreFilePath } from '../inventory/ignore.js';
import { KIND_ORDER, KIND_TEXT, fileKind, languageName } from '../inventory/kinds.js';
import type { InsightInput } from '../insight/index.js';
import { PARSER } from '../parsers/common.js';
import { factLines } from '../readers/fact-line.js';
import { incompleteReasons, incompleteText } from './completeness.js';
import { fileWords } from './readme.js';

type ReadFile = ReadingResponse['files'][number];

export function buildReading(input: InsightInput, doors: Door[]): { reading: ReadingReport; files: ReadFile[] } {
  const { bundle, contents } = input;
  const inventory = bundle.inventory.filter((f) => !isFolderEntry(f));
  const isRead = (f: InventoryFile) => f.status !== 'excluded';
  const read = inventory.filter(isRead);
  const closed = inventory.filter((f) => !isRead(f));
  const kinds = new Map(inventory.map((f) => [f.path, fileKind(f)]));
  const parsed = new Map(input.parsed.map((p) => [p.path, p]));
  // addresses that only hand out files, or answer whatever no other address answers
  const plumbing = new Set(doors.filter((d) => d.hidden === 'fallback' || d.hidden === 'static-file').flatMap((d) => d.answeredBy.map((a) => `${a.ref.path}:${a.ref.line}`)));
  const factLine = factLines({
    contents,
    parsed,
    manifests: new Map(input.manifests.map((m) => [m.path, m])),
    wordsOf: (path) => fileWords(input.ctx, path)?.text ?? null,
    addressesOf: (p) => p.routes.filter((r) => !plumbing.has(`${p.path}:${r.line}`)).length,
  });
  const ignoredBy = ignoreRuleFinder(contents);

  const files = inventory.map((f): ReadFile => {
    const kind = kinds.get(f.path)!;
    const line = isRead(f) ? factLine(f, kind) : null;
    const size = f.lines ? `${count(f.lines, 'line')}.` : 'Empty file.';
    return {
      path: f.path,
      kind,
      readState: readState(f, kind, parsed.get(f.path), line),
      factLine: isRead(f) ? (line ?? size) : null,
      reason: isRead(f) ? null : closedReason(f, ignoredBy),
      size: f.size,
      lines: f.lines,
    };
  });

  const reading: ReadingReport = {
    filesFound: inventory.length,
    filesRead: read.length,
    filesClosed: closed.length,
    sentence: readingSentence(read.length, closed),
    incomplete: incompleteReasons(bundle).map((r) => ({ ...r, text: incompleteText(r, bundle.coverage.limits.maxFileBytes) })),
    groups: groupsByKind(read, kinds, parsed),
    closed: closedGroups(closed).map(({ key, files: list }) => ({
      reason: sentenceCase(list.length === 1 ? CLOSED[key].one : CLOSED[key].many),
      files: list.length,
      bytes: list.reduce((sum, f) => sum + f.size, 0),
    })),
    foldersClosed: bundle.inventory.filter(isFolderEntry).map((f) => ({ path: f.path, reason: folderReason(f, ignoredBy) })),
    problems: bundle.issues.flatMap((i) => problemOf(i) ?? []),
    hidden: read.filter((f) => f.redactions > 0).map((f) => ({ path: f.path, count: f.redactions })),
  };
  return { reading, files };
}

// ---------------------------------------------------------------------------------------------------------------
// The sentence
// ---------------------------------------------------------------------------------------------------------------

/** groups named in the sentence before the rest is added up */
const MAX_NAMED = 4;

/** "CodeAtlas read 115 of 127 files. 12 were left closed on purpose: 10 pictures and 2 large data files." */
function readingSentence(read: number, closed: InventoryFile[]): string {
  const found = read + closed.length;
  if (found === 0) return 'There are no files in this project.';
  if (closed.length === 0) return found === 1 ? 'CodeAtlas read the one file in this project.' : `CodeAtlas read all ${found.toLocaleString('en')} files.`;
  const groups = closedGroups(closed);
  const onPurpose = groups.filter((g) => !CLOSED[g.key].missing);
  const missing = closed.length - onPurpose.reduce((sum, g) => sum + g.files.length, 0);
  return [
    `CodeAtlas read ${read.toLocaleString('en')} of ${count(found, 'file')}.`,
    onPurpose.length ? onPurposeSentence(onPurpose) : '',
    missing ? `${missing.toLocaleString('en')} ${onPurpose.length ? 'more ' : ''}could not be read.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

interface ClosedFiles {
  key: ClosedKey;
  files: InventoryFile[];
}

const groupText = (g: ClosedFiles) => count(g.files.length, CLOSED[g.key].one, CLOSED[g.key].many);

function onPurposeSentence(groups: ClosedFiles[]): string {
  const total = groups.reduce((sum, g) => sum + g.files.length, 0);
  if (groups.length === 1) return `${groupText(groups[0])} ${total === 1 ? 'was' : 'were'} left closed on purpose.`;
  const named = groups.slice(0, groups.length > MAX_NAMED ? MAX_NAMED - 1 : MAX_NAMED);
  const rest = total - named.reduce((sum, g) => sum + g.files.length, 0);
  const parts = [...named.map(groupText), ...(rest ? [count(rest, 'other file')] : [])];
  return `${total.toLocaleString('en')} were left closed on purpose: ${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}.`;
}

/** largest group first */
function closedGroups(closed: InventoryFile[]): ClosedFiles[] {
  const byKey = new Map<ClosedKey, InventoryFile[]>();
  for (const f of closed) {
    const key = closedKey(f);
    byKey.set(key, [...(byKey.get(key) ?? []), f]);
  }
  return [...byKey].map(([key, files]) => ({ key, files })).sort((a, b) => b.files.length - a.files.length);
}

const sentenceCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------------------------------------------------------------------------------------------------------------
// Why something was left closed
// ---------------------------------------------------------------------------------------------------------------

type RuleFinder = (path: string) => string | null;

/** Which .gitignore names a path. Patterns from the project settings are not stored with the files, so they give null. */
function ignoreRuleFinder(contents: ReadonlyMap<string, string>): RuleFinder {
  const matcher = buildIgnoreMatcher(new Map([...contents].filter(([path]) => isIgnoreFilePath(path))), []);
  return (path) => (path.endsWith('/') ? matcher.matchDir(path) : matcher.match(path));
}

function closedReason(f: InventoryFile, ignoredBy: RuleFinder): string {
  const key = closedKey(f);
  const rule = key === 'ignored' ? ignoredBy(f.path) : null;
  return rule ? `Left closed: ${rule} lists it.` : closedWhy(key, f.path);
}

function folderReason(f: InventoryFile, ignoredBy: RuleFinder): string {
  const rule = f.reason === 'ignore-rule' ? ignoredBy(f.path) : null;
  return rule ? `${rule} lists it.` : folderWhy(f);
}

// ---------------------------------------------------------------------------------------------------------------
// How a file was read
// ---------------------------------------------------------------------------------------------------------------

const NAMES_ONLY: ReadonlySet<string> = new Set([PARSER.heuristic, PARSER.pythonHeuristic, PARSER.notebookHeuristic]);
/** kinds whose own reader takes everything out that there is to take */
const READ_AS_A_WHOLE: ReadonlySet<FileKind> = new Set(['starter', 'settings-template', 'lockfile', 'data']);

function isSkimmed(kind: FileKind, parsed: ParsedFile | undefined): boolean {
  return kind !== 'starter' && parsed !== undefined && NAMES_ONLY.has(parsed.parser);
}

function readState(f: InventoryFile, kind: FileKind, parsed: ParsedFile | undefined, factLine: string | null): ReadFile['readState'] {
  if (f.status === 'excluded') return 'closed';
  if (isSkimmed(kind, parsed)) return 'skimmed';
  if (parsed && kind !== 'starter') return 'in-full';
  return READ_AS_A_WHOLE.has(kind) && factLine ? 'in-full' : 'text-only';
}

function groupsByKind(read: InventoryFile[], kinds: Map<string, FileKind>, parsed: Map<string, ParsedFile>): ReadingReport['groups'] {
  return KIND_ORDER.flatMap((kind) => {
    const list = read.filter((f) => kinds.get(f.path) === kind);
    if (!list.length) return [];
    const languages: Record<string, number> = {};
    for (const f of list) {
      const name = languageName(f.language);
      if (name) languages[name] = (languages[name] ?? 0) + 1;
    }
    return [{ kind, title: KIND_TEXT[kind].title, what: whatText(kind, list, parsed), files: list.length, languages: byCount(languages) }];
  });
}

const READ_BY_LINE: ReadonlySet<FileKind> = new Set(['code', 'test', 'notebook']);

/**
 * Not every code file is read line by line: some languages have no full reader, and examples do not belong to the
 * program. Those files are counted in the sentence, so that nobody expects to see what calls what in them.
 */
function whatText(kind: FileKind, files: InventoryFile[], parsed: Map<string, ParsedFile>): string {
  const skimmed = files.filter((f) => isSkimmed(kind, parsed.get(f.path)));
  const stored = READ_BY_LINE.has(kind) ? files.filter((f) => !parsed.has(f.path)).length : 0;
  const languages = [...new Set(skimmed.map((f) => languageName(f.language) ?? 'other languages'))].join(', ');
  return [
    skimmed.length + stored < files.length ? KIND_TEXT[kind].what : '',
    skimmed.length ? `Only the names of functions and classes were read in ${count(skimmed.length, 'file')} (${languages}).` : '',
    stored ? `${count(stored, 'file')} ${stored === 1 ? 'was' : 'were'} not read line by line, for example code in an examples folder. You can search and open ${stored === 1 ? 'it' : 'them'}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

const byCount = (languages: Record<string, number>): Record<string, number> => Object.fromEntries(Object.entries(languages).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));

// ---------------------------------------------------------------------------------------------------------------
// Files with problems
// ---------------------------------------------------------------------------------------------------------------

const FIX_AND_READ = 'Correct the file, then read the project again.';
const PROBLEM: Record<string, { message: string; action: string | null }> = {
  'js-syntax-error': { message: 'There is a mistake in how this file is written, so only a part of it was understood.', action: FIX_AND_READ },
  'python-syntax-error': { message: 'There is a mistake in how this file is written. Only names of functions and classes could be taken from it.', action: FIX_AND_READ },
  'manifest-unreadable': { message: 'This setup file is not written correctly, so its libraries and commands are missing.', action: FIX_AND_READ },
  'config-unreadable': { message: 'This setup file is not written correctly, so some of it is missing.', action: FIX_AND_READ },
  'notebook-unreadable': { message: 'This notebook could not be read: its contents are not in the form notebooks have.', action: 'Open it in Jupyter and save it again.' },
  'notebook-cells-skipped': { message: 'Some code cells of this notebook are not valid Python and were skipped.', action: null },
  'calls-truncated': { message: 'This file is very long. Only its first 20,000 steps were followed.', action: null },
  'parser-error': { message: 'CodeAtlas could not read this file line by line. You can still search and open it.', action: 'Read the project again. If it happens again, please report it.' },
};

function problemOf(issue: AnalysisIssue): ReadingReport['problems'][number] | null {
  const known = PROBLEM[issue.code];
  if (!known || !issue.path) return null;
  const line = /\bline (\d+)/.exec(issue.message)?.[1];
  return { path: issue.path, line: line ? Number(line) : null, ...known };
}
