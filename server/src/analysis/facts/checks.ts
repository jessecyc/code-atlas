/**
 * The check-up: exact rules with a plain sentence each. A rule that cannot be sure says nothing. One cause gives
 * one item, however many places it has.
 */
import ignore from 'ignore';
import type { CheckItem, FactRef, LibraryFact, ServerFact, SettingFact, ShapeFacts, TwinServers } from '@codeatlas/shared';
import { count, licenseText, testsText } from '@codeatlas/shared';
import { nameOf, uniqueRefs, usersOf, type FactsContext } from './context.js';
import type { DocFinding, DocFindings } from './docs.js';
import { isLockFile, unlistedLibraries } from './libraries.js';
import type { Server } from './servers.js';

export interface CheckInput {
  settings: SettingFact[];
  servers: Server[];
  libraries: LibraryFact[];
  shape: ShapeFacts;
  twins: TwinServers[];
  docs: DocFindings;
}

const GROUP_ORDER: CheckItem['group'][] = ['fix', 'know', 'fine', 'developer'];

export function buildChecks(ctx: FactsContext, input: CheckInput): CheckItem[] {
  const items = [
    ...documentChecks(input.docs),
    ...serverChecks(ctx, input),
    ...requestChecks(ctx),
    ...libraryChecks(ctx, input.libraries),
    ...settingChecks(ctx, input.settings),
    ...projectChecks(ctx, input.shape),
    ...copyChecks(input.shape),
    ...developerChecks(ctx),
  ];
  return items.sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group));
}

/** "a, b and 3 more" */
function names(all: string[], shown = 5): string {
  const unique = [...new Set(all)];
  const rest = unique.length - shown;
  if (rest > 0) return `${unique.slice(0, shown).join(', ')} and ${rest} more`;
  return unique.length < 2 ? unique.join('') : `${unique.slice(0, -1).join(', ')} and ${unique.at(-1)}`;
}

/** "in server/app.js, line 12", "in server/app.js, line 12 and 3 more places": a sentence says where to look */
function where(refs: FactRef[]): string {
  const [first] = refs;
  const line = first.cell ? `, cell ${first.cell}, line ${first.cellLine}` : first.line === null ? '' : `, line ${first.line}`;
  return `in ${first.path}${line}${refs.length > 1 ? ` and ${count(refs.length - 1, 'more place')}` : ''}`;
}

// ---------------------------------------------------------------------------------------------------------------
// documents
// ---------------------------------------------------------------------------------------------------------------

function documentChecks(docs: DocFindings): CheckItem[] {
  const out: CheckItem[] = [];
  const add = (id: string, found: DocFinding[], lookedAt: string, one: (f: DocFinding) => string, many: (what: string) => string) => {
    if (found.length) out.push({ id, group: 'fix', text: found.length === 1 ? one(found[0]) : many(names(found.map((f) => f.what))), lookedAt, refs: uniqueRefs(found.map((f) => f.ref)) });
  };
  const file = (f: DocFinding) => nameOf(f.ref.path);
  add('docs-command', docs.commands, 'Commands in the documents that start with npm run or make, compared with package.json and the Makefile.',
    (f) => `${file(f)} says to run ${f.what}, but that command does not exist.`,
    (what) => `The documents say to run commands that do not exist: ${what}.`);
  add('docs-link', docs.links, 'Links in the documents that lead to a file of this project.',
    (f) => `${file(f)} links to ${f.what}, which is not in the project.`,
    (what) => `${count(docs.links.length, 'link')} in the documents lead to files that are not in the project: ${what}.`);
  add('docs-endpoint', docs.addresses, 'Addresses in the documents, compared with every address the servers answer.',
    (f) => `${file(f)} mentions ${f.what}, which no server here offers.`,
    (what) => `The documents mention addresses that no server here offers: ${what}.`);
  add('docs-setting', docs.settings, 'Names of settings in the documents, searched for in every other file.',
    (f) => `${file(f)} explains the setting ${f.what}, which nothing reads.`,
    (what) => `The documents explain settings that nothing reads: ${what}.`);
  if (docs.compared.links > 0 && !docs.links.length) out.push({ id: 'docs-link', group: 'fine', text: `Every link in the documents leads to a file that exists (${docs.compared.links.toLocaleString('en')} checked).`, lookedAt: 'Links in the documents that lead to a file of this project.', refs: [] });
  if (docs.compared.commands > 0 && !docs.commands.length) out.push({ id: 'docs-command', group: 'fine', text: 'Every npm and make command in the documents exists.', lookedAt: 'Commands in the documents that start with npm run or make.', refs: [] });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// servers
// ---------------------------------------------------------------------------------------------------------------

function serverChecks(ctx: FactsContext, { servers, twins }: CheckInput): CheckItem[] {
  return [
    ...servers.flatMap((s) => reachCheck(s.fact)),
    ...servers.flatMap((s) => signInCheck(ctx, s)),
    ...twins.map((t): CheckItem => ({
      id: `twin-servers:${t.a.ref.path}:${t.b.ref.path}`,
      group: 'know',
      text: `This project contains the same server twice, in ${t.a.ref.path} and ${t.b.ref.path}: ${count(t.shared, 'address exists', 'addresses exist')} in both. A change in one does not reach the other.`,
      lookedAt: 'The addresses every server answers, compared with each other.',
      refs: [t.a.ref, t.b.ref],
    })),
  ];
}

function reachCheck(server: ServerFact): CheckItem[] {
  const { kind, ref } = server.reach;
  if (kind === 'unknown' || !ref) return [];
  const lookedAt = 'The address the server is started with when nothing is set.';
  if (kind === 'network') return [{ id: `open-network:${server.id}`, group: 'know', text: `Other devices on your network can reach the server in ${server.title}, unless you change its address.`, lookedAt, refs: [ref] }];
  return [{ id: `open-network:${server.id}`, group: 'fine', text: `Only this computer can reach the server in ${server.title}.`, lookedAt, refs: [ref] }];
}

/** words that show up wherever a server asks who is calling; one of them is enough to stay silent */
const GUARD =
  /\b(auth\w*|login|log_?in|sign_?in|jwt|bearer|api_?keys?|password|permission|unauthori[sz]ed|forbidden|csrf|cookie|session_?id|remoteAddress|origin|x-api-key|allowed_hosts|require_user|current_user|Depends|preHandler|onRequest|add_middleware|40[13])\b/i;

function signInCheck(ctx: FactsContext, server: Server): CheckItem[] {
  const changing = server.routes.filter((r) => /^(POST|PUT|PATCH|DELETE)$/.test(r.method));
  if (!changing.length || nearbyFiles(ctx, server).some((p) => ctx.lines(p).some((l) => !/^\s*(\/\/|#|\*|"""|import |from )/.test(l) && GUARD.test(l)))) return [];
  return [
    {
      id: `no-sign-in:${server.root}`,
      group: 'know',
      text: `${count(changing.length, 'address', 'addresses')} of the server in ${server.root} ${changing.length === 1 ? 'changes' : 'change'} data, and no sign-in or permission check was found there.`,
      lookedAt: 'The files of the server and the files they use, searched for sign-in, permission and key checks.',
      refs: uniqueRefs(changing.map((r) => ({ path: r.file, line: r.line }))),
    },
  ];
}

/** the files that answer, what they use up to two steps away, and what uses them */
function nearbyFiles(ctx: FactsContext, server: Server): string[] {
  const near = new Set([server.root, ...server.files, ...server.files.flatMap((f) => usersOf(ctx).get(f) ?? []).filter((p) => ctx.isApp(p))]);
  for (let step = 0; step < 2; step++) {
    for (const path of [...near]) for (const i of ctx.input.ctx.parsedByPath.get(path)?.imports ?? []) if (i.resolvedPath) near.add(i.resolvedPath);
  }
  return [...near];
}

function requestChecks(ctx: FactsContext): CheckItem[] {
  const inBrowser = browserFiles(ctx);
  const waiting = ctx.found('requests').filter((r) => {
    if (r.timeLimit || !r.sends || inBrowser.has(r.path) || r.path.endsWith('.ipynb')) return false;
    return !ctx.values(r.url, r).some((u) => u.startsWith('/'));
  });
  const lookedAt = 'Requests to other sites that the server or a script sends.';
  const refsOf = (requests: typeof waiting) => requests.map((r) => ctx.ref(r.path, r.line));
  const [forever, minutes] = [refsOf(waiting.filter((r) => !r.nodeFetch)), refsOf(waiting.filter((r) => r.nodeFetch))];
  return [
    ...(forever.length ? [{ id: 'no-time-limit', group: 'fix' as const, text: forever.length === 1 ? `The request ${where(forever)}, has no time limit, so it can wait forever.` : `${count(forever.length, 'request')} have no time limit, so they can wait forever: ${where(forever)}.`, lookedAt, refs: forever }] : []),
    // fetch of Node.js gives up by itself when nothing arrives for five minutes
    ...(minutes.length ? [{ id: 'no-own-time-limit', group: 'know' as const, text: `${minutes.length === 1 ? `The request ${where(minutes)}, sets` : `${count(minutes.length, 'request')} set`} no time limit of ${minutes.length === 1 ? 'its' : 'their'} own${minutes.length === 1 ? '' : `: ${where(minutes)}`}. When the other side does not answer, Node.js waits up to five minutes.`, lookedAt, refs: minutes }] : []),
  ];
}

/** files that draw a page or are loaded by one; a browser tab can simply be closed, so no limit is needed there */
function browserFiles(ctx: FactsContext): Set<string> {
  const files = new Set(ctx.parsed.filter((p) => /\.(html?|vue|svelte|[jt]sx)$/.test(p.path) || (/\.[cm]?[jt]s$/.test(p.path) && /\b(document|window)\.\w/.test(ctx.contents.get(p.path) ?? ''))).map((p) => p.path));
  for (const path of files) for (const i of ctx.input.ctx.parsedByPath.get(path)?.imports ?? []) if (i.resolvedPath) files.add(i.resolvedPath);
  return files;
}

// ---------------------------------------------------------------------------------------------------------------
// libraries
// ---------------------------------------------------------------------------------------------------------------

function libraryChecks(ctx: FactsContext, libraries: LibraryFact[]): CheckItem[] {
  const out: CheckItem[] = [];
  const unlisted = unlistedLibraries(ctx, libraries);
  if (unlisted.length) {
    const listed = names(unlisted.map((u) => u.name));
    const said = unlisted.length === 1 ? `The library ${listed} is used ${where(unlisted[0].refs)}, but it is not listed in any package file.` : `${count(unlisted.length, 'library', 'libraries')} are used but not listed in any package file: ${listed}.`;
    const together = unlisted.flatMap((u) => (u.comesWith ? [{ name: u.name, ...u.comesWith }] : []));
    const why = together.length ? ` ${unlisted.length === 1 ? 'It' : names(together.map((t) => t.name))} ${together.length === 1 ? 'is' : 'are'} installed together with ${names(together.map((t) => t.library))} (${names(together.map((t) => t.ref.path))}).` : '';
    out.push({ id: 'unlisted-library', group: 'know', text: `${said}${why}`, lookedAt: 'Every library the code imports, compared with the package files and the lock files.', refs: [...unlisted.map((u) => u.refs[0]), ...together.map((t) => t.ref)] });
  }
  const unmentioned = libraries.filter((l) => l.ecosystem === 'npm' && !l.onlyForDevelopment && l.usedInFiles === 0 && !l.name.startsWith('@types/') && !isMentioned(ctx, l));
  if (unmentioned.length) {
    const text = unmentioned.length === 1 ? `${unmentioned[0].listedAt?.path ?? 'The project'} installs ${unmentioned[0].name}, but no other file mentions it.` : `No file mentions these libraries, but the project installs them: ${names(unmentioned.map((l) => l.name))}.`;
    out.push({ id: 'unmentioned-library', group: 'fix', text, lookedAt: 'The name of every installed library, searched for in every file that was read.', refs: unmentioned.flatMap((l) => (l.listedAt ? [l.listedAt] : [])) });
  }
  return out;
}

/** does its name stand anywhere besides the line that lists it? */
function isMentioned(ctx: FactsContext, l: LibraryFact): boolean {
  return [...ctx.contents].some(([path, text]) => {
    if (isLockFile(path) || !text.includes(l.name)) return false;
    return path !== l.listedAt?.path || ctx.lines(path).some((line, i) => line.includes(l.name) && i + 1 !== l.listedAt?.line);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// settings
// ---------------------------------------------------------------------------------------------------------------

function settingChecks(ctx: FactsContext, settings: SettingFact[]): CheckItem[] {
  const out: CheckItem[] = [];
  const undocumented = settings.filter((s) => !s.documentedAt);
  const lookedAt = 'The names of all settings, searched for in every document and settings template.';
  if (undocumented.length) out.push({ id: 'undocumented-settings', group: 'know', text: settings.length === 1 ? `The one setting, ${settings[0].name}, is not mentioned in any document.` : `${undocumented.length} of ${settings.length} settings ${undocumented.length === 1 ? 'is' : 'are'} not mentioned in any document: ${names(undocumented.map((s) => s.name), 4)}.`, lookedAt, refs: undocumented.map((s) => s.readAt[0]) });
  else if (settings.length) out.push({ id: 'undocumented-settings', group: 'fine', text: `${settings.length === 1 ? 'The one setting is' : `All ${settings.length} settings are`} mentioned in a document.`, lookedAt, refs: [] });
  out.push(...envFileChecks(ctx));
  const hidden = [...ctx.files.values()].filter((f) => f.redactions > 0);
  const values = hidden.reduce((n, f) => n + f.redactions, 0);
  if (values) {
    out.push({ id: 'hidden-values', group: 'know', text: `${count(values, 'value')} in the form of ${values === 1 ? 'a password or key was' : 'passwords or keys were'} found and hidden (${names(hidden.map((f) => f.path), 3)}).`, lookedAt: 'Every file that was read. CodeAtlas does not store or show these values.', refs: hidden.map((f) => ({ path: f.path, line: null })) });
  }
  return out;
}

function envFileChecks(ctx: FactsContext): CheckItem[] {
  const lookedAt = 'The .env file and the rules in .gitignore.';
  const rules = ctx.contents.get('.gitignore');
  const kept = rules !== undefined && ignore().add(rules).ignores('.env');
  const present = ctx.files.has('.env');
  if (present && !kept) return [{ id: 'env-file-risk', group: 'fix', text: 'Your .env file is not kept out of git, so its keys could be shared by accident.', lookedAt, refs: [{ path: '.env', line: null }] }];
  if (!kept) return [];
  return [{ id: 'env-file-risk', group: 'fine', text: 'The .env file is kept out of git.', lookedAt, refs: [{ path: '.gitignore', line: ctx.lineOf('.gitignore', /^(?!\s*[#!]).*\.(env|\*)/) }] }];
}

// ---------------------------------------------------------------------------------------------------------------
// the project as a whole
// ---------------------------------------------------------------------------------------------------------------

function projectChecks(ctx: FactsContext, shape: ShapeFacts): CheckItem[] {
  const out: CheckItem[] = [];
  if (shape.codeFiles > 0) {
    const tests = shape.testFiles || ctx.paths.some((p) => ctx.isTest(p));
    const lookedAt = 'Files that are named or placed like tests.';
    out.push(tests ? { id: 'no-tests', group: 'fine', text: testsText(shape), lookedAt, refs: [] } : { id: 'no-tests', group: 'know', text: 'There are no automated tests.', lookedAt, refs: [] });
  }
  const lists = ctx.manifests.filter((m) => (m.ecosystem === 'npm' || m.ecosystem === 'pypi') && m.dependencies.length > 0);
  if (lists.length) {
    const lock = ctx.paths.filter(isLockFile);
    const lookedAt = 'Files that record exact library versions, such as package-lock.json or uv.lock.';
    const exact = lists.every((m) => m.dependencies.every((d) => /^={0,3}\s*\d+(\.\d+)+$/.test(d.versionSpec ?? '')));
    if (lock.length) out.push({ id: 'no-lock', group: 'fine', text: 'The exact library versions are recorded, so every install brings the same ones.', lookedAt, refs: lock.map((path) => ({ path, line: null })) });
    else if (!exact) out.push({ id: 'no-lock', group: 'know', text: 'A later install can bring different library versions, because no file records the exact ones.', lookedAt, refs: lists.map((m) => ({ path: m.path, line: null })) });
  }
  const lookedAt = 'A file named LICENSE or similar in the project folder.';
  out.push(shape.license ? { id: 'no-license', group: 'fine', text: 'There is a licence file.', lookedAt, refs: [shape.license.ref] } : { id: 'no-license', group: 'know', text: licenseText(shape), lookedAt, refs: shape.licenseField ? [shape.licenseField.ref] : [] });
  return out;
}

function copyChecks(shape: ShapeFacts): CheckItem[] {
  const { copies } = shape;
  if (!copies.length) return [];
  const [longest] = copies;
  const files = names(longest.refs.map((r) => r.path), 3);
  const text = copies.length === 1 ? `The same ${longest.lines} lines (${longest.name}) exist in ${files}.` : `${copies.length} pieces of code exist in more than one file. The longest has ${longest.lines} lines: ${longest.name} in ${files}.`;
  return [{ id: 'copied-code', group: 'know', text, lookedAt: 'Functions of at least seven lines whose text is the same in two files.', refs: copies.flatMap((c) => c.refs) }];
}

// ---------------------------------------------------------------------------------------------------------------
// for a developer
// ---------------------------------------------------------------------------------------------------------------

const RISKS: Record<string, { text: (places: string, n: number) => string; lookedAt: string }> = {
  shell: { text: (places, n) => `${count(n, 'command')} ${n === 1 ? 'is' : 'are'} started through the system shell, and part of the text is decided while running: ${places}.`, lookedAt: 'Calls that start other programs.' },
  'raw-html': { text: (places) => `Text is put into the page as HTML with no cleaning step in the same function: ${places}.`, lookedAt: 'innerHTML, outerHTML and dangerouslySetInnerHTML.' },
  'run-text': { text: (places) => `Text is run as code: ${places}.`, lookedAt: 'eval, exec and new Function.' },
  'no-certificate-check': { text: (places) => `The check of the other side's security certificate is switched off: ${places}.`, lookedAt: 'Options of requests.' },
};

const isWrittenOut = (values: string[]): boolean => values.length > 0 && values.every((v) => !/[*<\0]/.test(v));

function developerChecks(ctx: FactsContext): CheckItem[] {
  // a command that is written out in full, even through a constant, holds no surprise
  const shell = ctx.found('programs').filter((p) => p.shell && !isWrittenOut(ctx.values(p.program, p)));
  const found = [...ctx.found('risks'), ...shell.map((p) => ({ kind: 'shell', path: p.path, line: p.line }))];
  return Object.entries(RISKS).flatMap(([kind, rule]): CheckItem[] => {
    const refs: FactRef[] = uniqueRefs(found.filter((r) => r.kind === kind).map((r) => ctx.ref(r.path, r.line)));
    return refs.length ? [{ id: kind, group: 'developer', text: rule.text(where(refs), refs.length), lookedAt: rule.lookedAt, refs }] : [];
  });
}
