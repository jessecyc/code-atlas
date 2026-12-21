/** What the project says about itself, in the author's own words: title, one-line description, what it offers. */
import type { Door, FactRef, InventoryFile, ManifestInfo, ParsedFile, ProjectAbout, Quote } from '@codeatlas/shared';
import { isFolderEntry } from '../inventory.js';
import { fileKind } from '../inventory/kinds.js';
import type { InsightInput } from '../insight/index.js';
import { englishPart, isMostlyOtherScript, isWrittenDescription, readmeDescription, readmeTitle, sentences, shortened } from '../readers/author-text.js';
import type { ReadmeTitle } from '../readers/author-text.js';
import { plainInline, readBlocks } from '../readers/markdown.js';
import type { Block } from '../readers/markdown.js';
import { readNotebook } from '../readers/notebook.js';
import { pageDescription, pageMenu } from '../readers/page.js';
import { readmeOffers } from '../readers/readme-offers.js';
import { basename, dirname, segments } from './util.js';

type Offers = NonNullable<ProjectAbout['offers']>;
type OfferItem = Offers['items'][number];

interface Readme {
  path: string;
  blocks: Block[];
}

export function buildAbout(input: InsightInput, doors: Door[]): ProjectAbout {
  const readme = findReadme(input);
  const names = projectNames(input);
  const title = readme && readmeTitle(readme.blocks, names);
  const words = authorWords(input, readme, title, names);
  return {
    ...titleOf(input.bundle.projectName, readme, title, words),
    authorWords: words,
    ...englishWords(input, readme, names),
    offers: withDoors(findOffers(input, readme), doors),
    readmePath: readme?.path ?? null,
    readmeSections: readme ? sectionsOf(readme) : [],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Title and description
// ---------------------------------------------------------------------------------------------------------------

const README_NAME = /^readme(?:\.(?:md|markdown|rst|txt|adoc))?$/i;

/** The README of the project itself: the one in its top folder, or in docs/ or .github/ when the top folder has none. */
function findReadme(input: InsightInput): Readme | null {
  const paths = [...input.contents.keys()].filter((p) => README_NAME.test(basename(p)) && /^(?:(?:docs|\.github)\/)?[^/]+$/i.test(p));
  const path = paths.sort((a, b) => segments(a).length - segments(b).length || a.localeCompare(b))[0];
  return path === undefined ? null : { path, blocks: readBlocks(input.contents.get(path)!) };
}

const rootManifests = (input: InsightInput): ManifestInfo[] => input.manifests.filter((m) => dirname(m.path) === '' && /^(?:package\.json|pyproject\.toml|cargo\.toml|setup\.(?:py|cfg))$/i.test(m.path));

function projectNames(input: InsightInput): string[] {
  return [input.bundle.projectName, input.snapshot.rootName, ...rootManifests(input).flatMap((m) => m.name ?? [])].filter(Boolean);
}

/** When the description was taken from the title, the title keeps only the name, so the same words are not shown twice. */
function titleOf(projectName: string, readme: Readme | null, title: ReadmeTitle | null, words: Quote | null): Pick<ProjectAbout, 'title' | 'titleRef'> {
  if (!readme || !title) return { title: projectName, titleRef: null };
  const ref: FactRef = { path: readme.path, line: title.line };
  const usedAsWords = words !== null && words.ref.path === readme.path && words.ref.line === title.line;
  if (!usedAsWords) return { title: title.full, titleRef: ref };
  return title.name ? { title: title.name, titleRef: ref } : { title: projectName, titleRef: null };
}

/**
 * The one-line description, from the place where authors write one: a package file, the page's own description, a
 * README title that says more than a name, a README sentence that says what the project is.
 */
function authorWords(input: InsightInput, readme: Readme | null, title: ReadmeTitle | null, names: string[]): Quote | null {
  const written = manifestDescription(input, names) ?? describedPage(input, names);
  if (written || !readme) return written;
  if (title?.says) return { text: title.says, ref: { path: readme.path, line: title.line } };
  const found = readmeDescription(readme.blocks, [...names, ...(title ? [title.name ?? title.full] : [])]);
  return found && { text: found.text, ref: { path: readme.path, line: found.line } };
}

/** The app is in English: a reader who cannot read the README can read the paragraph its author wrote for them. */
function englishWords(input: InsightInput, readme: Readme | null, names: string[]): Pick<ProjectAbout, 'inEnglish'> {
  if (!readme || !isMostlyOtherScript(readme.blocks)) return {};
  const own = englishPart(readme.blocks);
  if (own) return { inEnglish: { text: own.text, ref: { path: readme.path, line: own.line } } };
  // README.en.md: the label is the name of the file
  const path = [...input.contents.keys()].find((p) => dirname(p) === dirname(readme.path) && ENGLISH_README.test(basename(p)));
  const said = path ? readmeDescription(readBlocks(input.contents.get(path)!), names) : null;
  return said ? { inEnglish: { text: said.text, ref: { path: path!, line: said.line } } } : {};
}
const ENGLISH_README = /^readme[._-]en(?:[._-]us|glish)?\.(?:md|markdown|rst|txt)$/i;

function manifestDescription(input: InsightInput, names: string[]): Quote | null {
  for (const m of rootManifests(input)) {
    const text = m.description?.replace(/\s+/g, ' ').trim();
    if (!isWrittenDescription(text, names)) continue;
    const lines = (input.contents.get(m.path) ?? '').split(/\r?\n/);
    const at = lines.findIndex((l) => /^\s*["']?description["']?\s*[:=]/i.test(l));
    return { text: shortened(text), ref: { path: m.path, line: at < 0 ? null : at + 1 } };
  }
  return null;
}

/** <meta name="description"> of the page nearest to the top folder. */
function describedPage(input: InsightInput, names: string[]): Quote | null {
  for (const path of programFiles(input, /\.html?$/i)) {
    const found = pageDescription(input.contents.get(path)!);
    if (found && isWrittenDescription(found.text, names)) return { text: shortened(found.text.replace(/\s+/g, ' ')), ref: { path, line: found.line } };
  }
  return null;
}

/** Files of the program itself (no tests, examples or copied code) with this kind of name, nearest to the top folder first. */
function programFiles(input: InsightInput, name: RegExp): string[] {
  const isProgram = (f: InventoryFile) => !isFolderEntry(f) && f.status !== 'excluded' && name.test(f.path) && f.fileClass !== 'example' && ['code', 'notebook'].includes(fileKind(f));
  return input.bundle.inventory
    .filter((f) => isProgram(f) && input.contents.has(f.path))
    .map((f) => f.path)
    .sort((a, b) => segments(a).length - segments(b).length || a.localeCompare(b));
}

function sectionsOf(readme: Readme): ProjectAbout['readmeSections'] {
  return readme.blocks
    .filter((b) => b.kind === 'heading' && b.level === 2)
    .map((b) => ({ title: plainInline(b.raw), ref: { path: readme.path, line: b.line } }))
    .filter((s) => s.title !== '');
}

// ---------------------------------------------------------------------------------------------------------------
// What it offers
// ---------------------------------------------------------------------------------------------------------------

const MIN_COMMANDS = 2;

function findOffers(input: InsightInput, readme: Readme | null): Offers | null {
  return (readme && offersInReadme(readme)) ?? offersInMenu(input) ?? offersInCommands(input) ?? offersInNotebooks(input);
}

function offersFrom(from: Offers['from'], items: Omit<OfferItem, 'doorId'>[]): Offers | null {
  return items.length ? { from, ref: items[0].ref, items: items.map((i) => ({ ...i, doorId: null })) } : null;
}

function offersInReadme(readme: Readme): Offers | null {
  return offersFrom('readme', readmeOffers(readme.blocks).map((o) => ({ title: o.title, note: o.note, ref: { path: readme.path, line: o.line } })));
}

/** The menu with the most entries, so that the menu of a small side page does not stand for the whole app. */
function offersInMenu(input: InsightInput): Offers | null {
  const menus = programFiles(input, /\.(?:html?|[jt]sx?|vue|svelte|astro)$/i).map((path) => ({ path, entries: pageMenu(path, input.contents.get(path)!) }));
  const best = menus.reduce<(typeof menus)[number] | null>((a, b) => (b.entries.length > (a?.entries.length ?? 1) ? b : a), null);
  return best && offersFrom('menu', best.entries.map((e) => ({ title: e.text, note: null, ref: { path: best.path, line: e.line } })));
}

/** Commands the author explained: in the program itself, else in a Makefile. */
function offersInCommands(input: InsightInput): Offers | null {
  const inCode = input.parsed.filter((p) => isProgramCode(input, p.path)).flatMap(explainedCommands);
  if (inCode.length >= MIN_COMMANDS) return offersFrom('commands', inCode);
  const inMakefile = explainedTargets(input.contents.get('Makefile') ?? '');
  return inMakefile.length >= MIN_COMMANDS ? offersFrom('commands', inMakefile) : null;
}

function isProgramCode(input: InsightInput, path: string): boolean {
  const f = input.ctx.files.get(path)?.inv;
  return f !== undefined && f.fileClass !== 'example' && fileKind(f) === 'code';
}

/** A program whose commands are listed is represented by those. */
function explainedCommands(p: ParsedFile): Omit<OfferItem, 'doorId'>[] {
  const groups = new Set(p.cliCommands.flatMap((c) => c.parent ?? []));
  const seen = new Set<string>();
  return p.cliCommands.flatMap((c) => {
    if (!c.help || groups.has(c.name) || seen.has(c.name)) return [];
    seen.add(c.name);
    return [{ title: c.name, note: sentences(c.help)[0], ref: { path: p.path, line: c.line } }];
  });
}

/** "test: ## Run the tests" */
function explainedTargets(makefile: string): Omit<OfferItem, 'doorId'>[] {
  return makefile.split(/\r?\n/).flatMap((l, i) => {
    const m = /^([A-Za-z0-9][\w.-]*)\s*:[^#=]*##\s*(.+?)\s*$/.exec(l);
    return m ? [{ title: `make ${m[1]}`, note: m[2], ref: { path: 'Makefile', line: i + 1 } }] : [];
  });
}

function offersInNotebooks(input: InsightInput): Offers | null {
  const items = programFiles(input, /\.ipynb$/i).flatMap((path) => {
    const n = readNotebook(input.contents.get(path)!);
    if (!n?.title) return [];
    return [{ title: n.title, note: path, ref: { path, line: n.titleLine, ...(n.titleCell ? { cell: n.titleCell } : {}) } }];
  });
  return offersFrom('notebooks', items);
}

/** An offer links to a door only when both come from the same place in the code. README items never do: nothing proves the link. */
function withDoors(offers: Offers | null, doors: Door[]): Offers | null {
  if (!offers || offers.from === 'readme') return offers;
  const placesOf = (d: Door) => [d.labelRef, ...d.answeredBy.map((a) => a.ref), ...d.usedBy.map((u) => u.ref)];
  const samePlace = (a: FactRef, b: FactRef | null) => b !== null && a.path === b.path && (offers.from === 'notebooks' || a.line === b.line);
  return { ...offers, items: offers.items.map((i) => ({ ...i, doorId: doors.find((d) => placesOf(d).some((r) => samePlace(i.ref, r)))?.id ?? null })) };
}
