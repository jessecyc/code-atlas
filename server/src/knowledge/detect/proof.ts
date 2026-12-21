/** What proves that a project uses an idea, and the one sentence that says where. */
import type { SourceRef, SourceRefKind } from '@codeatlas/shared';
import { count } from '@codeatlas/shared';
import type { NotebookRefs } from '../../analysis/flows/notebook-refs.js';
import type { CanonicalConceptSlug } from '../validate.js';

/** One place in the code. */
export interface Use {
  path: string;
  line: number;
  /** what stands there, as written in the code: a function, an address, a call */
  name?: string;
}

export type Words = readonly [one: string, many: string];

/** Uses of one kind, counted together. */
export interface Proof {
  idea: CanonicalConceptSlug;
  /** what is counted: ["async function", "async functions"]; 'imports': every use is the import of the package it names */
  what: Words | 'imports';
  uses: Use[];
  kind?: SourceRefKind;
}

/** more files than this are counted, but not listed one by one */
const MAX_FILES_LISTED = 300;
const MAX_PACKAGES = 3;
/** looked for in the tests only; every other idea has to be used outside them */
const ABOUT_TESTS = new Set<CanonicalConceptSlug>(['unit-testing', 'integration-testing', 'test-doubles']);

export interface Told {
  sentence: string;
  /** the first use in every file; the file of the example comes first */
  refs: SourceRef[];
}

/** "146 async functions in 23 files, for example lifespan in backend/app.py, line 47." Null when only tests use the idea. */
export function tell({ idea, what, uses: all, kind = 'code' }: Proof, isTest: (path: string) => boolean, isHelper: (path: string) => boolean, notebooks: NotebookRefs, revisionId: string): Told | null {
  const aboutTests = ABOUT_TESTS.has(idea);
  const wanted = all.filter((u) => isTest(u.path) === aboutTests);
  // a program that only helps to develop the project counts when the app itself has no such place
  const inApp = aboutTests ? wanted : wanted.filter((u) => !isHelper(u.path));
  const uses = inApp.length ? inApp : wanted;
  if (!uses.length) return null;
  const byFile = new Map<string, Use[]>();
  for (const u of [...uses].sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line)) byFile.set(u.path, [...(byFile.get(u.path) ?? []), u]);
  // the file that uses it most is the best place to look
  const files = [...byFile].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  const example = files[0][1][0];
  const counted = what === 'imports' ? files.length : uses.length;
  const spread = files.length > 1 && files.length < counted ? ` in ${files.length.toLocaleString('en')} files` : '';
  const start = what === 'imports' ? `${importedIn(uses)} ${count(counted, 'file')}` : `${count(counted, ...what)}${spread}`;
  const others = [!aboutTests && all.length > wanted.length && 'tests', uses.length < wanted.length && 'programs for development'].filter(Boolean);
  const left = others.length ? ` (${others.join(' and ')} not counted)` : '';
  const name = what !== 'imports' && example.name ? `${example.name} in ` : '';
  return {
    sentence: `${start}${left}${counted === 1 ? ': ' : ', for example '}${name}${placeWords(example, notebooks)}.`,
    refs: files.slice(0, MAX_FILES_LISTED).map(([path, [first]]) => ({ revisionId, path, startLine: first.line, kind: isTest(path) ? 'test' : kind, ...cellOf(notebooks, path, first.line) })),
  };
}

/** a place in a notebook keeps its cell, which is what the reader sees */
function cellOf(notebooks: NotebookRefs, path: string, line: number): Pick<SourceRef, 'cell' | 'cellLine'> {
  const { cell, cellLine } = notebooks.place({ path, line });
  return cell === undefined ? {} : { cell, cellLine };
}

function placeWords(use: Use, notebooks: NotebookRefs): string {
  const { path, line, cell, cellLine } = notebooks.place({ path: use.path, line: use.line });
  return `${path}${cell ? `, cell ${cell}, line ${cellLine}` : line ? `, line ${line}` : ''}`;
}

/** "pydantic and zod are imported in" */
function importedIn(uses: Use[]): string {
  const names = [...new Set(uses.flatMap((u) => u.name ?? []))];
  const more = names.length - MAX_PACKAGES;
  const list = more > 0 ? `${names.slice(0, MAX_PACKAGES).join(', ')} and ${more} more` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  return `${list} ${names.length === 1 ? 'is' : 'are'} imported in`;
}
