/**
 * Facts for somebody who asks "Is it safe to run?" and that no other section holds. CodeAtlas never answers that
 * question: it lists what the program can put on the computer, what hides in a form nobody can read, where passwords
 * stand, and what the author writes about security and privacy. shared/src/before-run.ts puts the sentences together.
 */
import type { BeforeRunFacts, FactGap, FactRef, StartFacts } from '@codeatlas/shared';
import { startsSameProgram } from '@codeatlas/shared';
import { incompleteReasons, incompleteText } from '../build/completeness.js';
import { isFolderEntry, redactSecrets } from '../inventory.js';
import { closedKey } from '../inventory/closed.js';
import { sentences } from '../readers/author-text.js';
import { plainInline, readBlocks, type Block } from '../readers/markdown.js';
import { groupBy, nameOf, uniqueRefs, type FactsContext } from './context.js';
import { undecidedDeletes, undecidedSaves } from './files.js';
import { installsIn, programFiles, programName, SCRIPT_FILE, scriptChanges, type Started } from './programs.js';
import { selfUpdates } from './self-update.js';
import { hostOf, isRealSite } from './services.js';
import { dockerPorts, scriptsInDocker, toolsBeside } from './tools.js';

/** `programs`: every program that the code and the start files start; `startFiles`: the files a person starts */
export function buildBefore(ctx: FactsContext, start: StartFacts, programs: Started[], startFiles: string[]): BeforeRunFacts {
  const scripts = otherScripts(ctx, startFiles);
  const main = start.starts.find((s) => s.main);
  // the file that the usual way to start runs, without what that file uses
  const program = main ? start.starts.filter((s) => startsSameProgram(s, main)).flatMap((s) => [...programFiles(ctx, s.runs)].slice(0, 1)) : [];
  return {
    // what a person starts comes before what the code does later
    installs: installsIn(ctx, [...programs].sort((a, b) => Number(startFiles.includes(b.ref.path)) - Number(startFiles.includes(a.ref.path)))),
    fetchedAndRun: fetchedAndRun(ctx, startFiles),
    installScripts: installScripts(ctx),
    codedCommands: codedCommands(programs),
    scripts,
    scriptsInDocker: scriptsInDocker(ctx, scripts, start.starts),
    updatesItself: selfUpdates(ctx, programs, startFiles, [...new Set(program)]),
    devices: [...groupBy(ctx.found('devices'), (d) => d.what).values()].map((all) => ({ what: all[0].what, refs: uniqueRefs(all.map((d) => ctx.ref(d.path, d.line))) })),
    dockerPorts: dockerPorts(ctx, start.starts),
    tools: toolsBeside(ctx, scripts),
    closedPrograms: closedPrograms(ctx),
    startFileChanges: startFiles.map((path) => ({ path, ...scriptChanges(ctx, path) })).filter((c) => c.saves.length + c.deletes.length > 0),
    savesUndecided: undecidedSaves(ctx),
    deletesUndecided: undecidedDeletes(ctx),
    requestsUndecided: undecidedRequests(ctx),
    pageLoads: pageLoads(ctx),
    opens: openedSites(ctx, programs, startFiles),
    ...secrets(ctx),
    documents: documents(ctx),
    foldersClosed: foldersClosed(ctx),
    gaps: gaps(ctx),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// programs
// ---------------------------------------------------------------------------------------------------------------

/** `curl -LsSf https://astral.sh/uv/install.sh | sh`, `irm https://get.example.com | iex` */
const FETCH_AND_RUN = /\b(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^|\n]{0,200}?https?:\/\/([\w.-]+)[^|\n]{0,300}\|\s*(?:sudo\s+)?(?:sh|bash|zsh|python3?|iex|Invoke-Expression)\b/gi;
const COMMENT = /^\s*(?:#|\/\/|\*|::|@?rem\b|echo\b|say\b|print\b)/i;

function fetchedAndRun(ctx: FactsContext, startFiles: string[]): BeforeRunFacts['fetchedAndRun'] {
  const files = [...new Set([...startFiles, ...ctx.found('programs').map((p) => p.path)])];
  return files.flatMap((path) => {
    const text = ctx.contents.get(path) ?? '';
    return [...text.matchAll(FETCH_AND_RUN)].flatMap((m) => {
      const line = text.slice(0, m.index).split('\n').length;
      return COMMENT.test(ctx.lines(path)[line - 1] ?? '') ? [] : [{ host: m[1].toLowerCase(), ref: ctx.fileRef(path, line) }];
    });
  });
}

const RUN_ON_INSTALL = /^(preinstall|install|postinstall|prepare)$/;

function installScripts(ctx: FactsContext): BeforeRunFacts['installScripts'] {
  return ctx.manifests
    .filter((m) => nameOf(m.path) === 'package.json' && !ctx.isTest(m.path))
    .flatMap((m) => m.scripts.filter((s) => RUN_ON_INSTALL.test(s.name)).map((s) => ({ name: s.name, command: s.command, ref: { path: m.path, line: s.line } })));
}

const CODED_OPTION = /^[-/]e(c|nc|ncodedcommand)?$/i;
/** far more than anybody types; what is cut says how long the whole text is */
const DECODED_CHARS = 4_000;

/** `powershell -EncodedCommand UwB0AGEAcg...`: the text behind it is not secret, only hard to read */
function codedCommands(starts: Started[]): BeforeRunFacts['codedCommands'] {
  return starts.flatMap(({ words, ref }) => {
    const name = words && programName(words);
    const at = words && /^(powershell|pwsh)$/i.test(name ?? '') ? words.findIndex((w) => CODED_OPTION.test(w)) : -1;
    const coded = at < 0 ? undefined : words![at + 1];
    if (!coded || !/^[A-Za-z0-9+/=]{16,}$/.test(coded)) return [];
    const text = decodedText(coded);
    return [{ with: 'PowerShell', decoded: text.slice(0, DECODED_CHARS), ref, ...(text.length > DECODED_CHARS ? { chars: text.length } : {}) }];
  });
}

const decodedText = (coded: string): string => redactSecrets(Buffer.from(coded, 'base64').toString('utf16le'), 'command.ps1').text.replace(/[\s\p{C}]+/gu, ' ').trim();

/** also the ones of checks and helper scripts: somebody can start them all the same */
function otherScripts(ctx: FactsContext, startFiles: string[]): FactRef[] {
  return ctx.paths.filter((p) => SCRIPT_FILE.test(p) && ctx.contents.has(p) && ctx.isRunnable(p) && !startFiles.includes(p) && ctx.files.get(p)?.fileClass !== 'ci').map((path) => ({ path, line: null }));
}

const PROGRAM_FILE = /\.(exe|msi|msix|dll|so|dylib|scr|com|jar|class|apk|appimage|deb|rpm|dmg|pkg|pyd|node|wasm)$/i;

function closedPrograms(ctx: FactsContext): FactRef[] {
  return [...ctx.files.values()].filter((f) => f.status === 'excluded' && !isFolderEntry(f) && PROGRAM_FILE.test(f.path)).map((f) => ({ path: f.path, line: null }));
}

// ---------------------------------------------------------------------------------------------------------------
// what is only known while it runs
// ---------------------------------------------------------------------------------------------------------------

/** An address that begins with a path belongs to the app itself, and one with a host is on the list of services or sites. */
function undecidedRequests(ctx: FactsContext): FactRef[] {
  const open = ctx.found('requests').filter((r) => r.sends && !ctx.values(r.url, r).some((v) => /^(?:[./?#]|(?:https?|wss?):\/\/[^*<]|(?:blob|data|file):)/i.test(v)));
  return uniqueRefs(open.map((r) => ctx.ref(r.path, r.line)));
}

/** `start "" "https://..."`, `open https://...` in a file with commands */
const SHOWS_SITE = /(?:^|[\s&(;])(?:start(?:\s+"[^"]*")?|open|xdg-open|explorer)\s+["']?(https?:\/\/[^\s"']+)/gi;

/** Sites the program or its start files show in the browser: from there on, the browser contacts them. */
function openedSites(ctx: FactsContext, programs: Started[], startFiles: string[]): NonNullable<BeforeRunFacts['opens']> {
  const inScripts = startFiles.flatMap((path) => ctx.lines(path).flatMap((text, i) => (COMMENT.test(text) ? [] : [...text.matchAll(SHOWS_SITE)].map((m) => ({ url: m[1], ref: { path, line: i + 1 } })))));
  const byProgram = programs.flatMap(({ words, ref }) => (words && /^(open|xdg-open|explorer)$/.test(programName(words) ?? '') ? words.slice(1).map((url) => ({ url, ref })) : []));
  const inCode = ctx.found('opens').flatMap((o) => ctx.values(o.url, o).map((url) => ({ url, ref: ctx.ref(o.path, o.line) })));
  const found = [...inScripts, ...byProgram, ...inCode].flatMap(({ url, ref }) => {
    const host = hostOf(url);
    return host && isRealSite(host) && !/[*<%$]/.test(host) ? [{ host, ref }] : [];
  });
  return [...groupBy(found, (f) => f.host)].map(([host, all]) => ({ host, refs: uniqueRefs(all.map((f) => f.ref)) }));
}

/** pictures, styles, scripts and fonts that a page fetches from another site as soon as it is opened */
const PAGE_FILE = /\.(html?|vue|svelte|astro|[cm]?[jt]sx?|css|scss|less|ejs|hbs|jinja2?|j2|php)$/i;
const LOADED = [
  /<(?:script|img|iframe|video|audio|source|embed|track)\b[^>]*?\bsrc\s*=\s*["']((?:https?:)?\/\/[^"'\s>]+)/gi,
  /<link\b(?=[^>]*\brel\s*=\s*["'][^"']*(?:stylesheet|preload|icon|preconnect))[^>]*?\bhref\s*=\s*["']((?:https?:)?\/\/[^"'\s>]+)/gi,
  /(?:@import\s+(?:url\(\s*)?|\burl\(\s*)["']?((?:https?:)?\/\/[^"')\s]+)/gi,
  /\b(?:from|import|import\()\s*["'](https?:\/\/[^"'\s]+)["']/g,
];

function pageLoads(ctx: FactsContext): BeforeRunFacts['pageLoads'] {
  const found = ctx.ownTexts(PAGE_FILE).filter(({ path, text }) => text.includes('//') && ctx.isApp(path)).flatMap(({ path, text }) => {
    const shown = text.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));
    return LOADED.flatMap((re) => [...shown.matchAll(re)]).flatMap((m) => {
      const host = /^(?:https?:)?\/\/([^/:?#]+)/i.exec(m[1])?.[1].toLowerCase() ?? '';
      const line = shown.slice(0, m.index + m[0].indexOf(m[1])).split('\n').length;
      return isRealSite(host) && !/[{$<*]/.test(host) && !COMMENT.test(ctx.lines(path)[line - 1] ?? '') ? [{ host, ref: { path, line } }] : [];
    });
  });
  return [...groupBy(found, (f) => f.host)].map(([host, all]) => ({ host, refs: uniqueRefs(all.map((f) => f.ref)) })).sort((a, b) => a.host.localeCompare(b.host));
}

// ---------------------------------------------------------------------------------------------------------------
// passwords and keys
// ---------------------------------------------------------------------------------------------------------------

/** the mark that redact.ts leaves in the place of a value */
const HIDDEN_VALUE = /\[REDACTED:[a-z][a-z-]*\]/;

function secrets(ctx: FactsContext): Pick<BeforeRunFacts, 'secretPlaces' | 'secretValues' | 'secretFiles'> {
  const files = [...ctx.files.values()];
  const hidden = files.filter((f) => f.redactions > 0);
  return {
    secretValues: hidden.reduce((n, f) => n + f.redactions, 0),
    // the text was stored with a mark in the place of every value, on the same line
    secretPlaces: hidden.flatMap(({ path }): FactRef[] => {
      const lines = ctx.lines(path).flatMap((text, i): FactRef[] => (HIDDEN_VALUE.test(text) ? [ctx.fileRef(path, i + 1)] : []));
      return lines.length ? lines : [{ path, line: null }];
    }),
    secretFiles: files.filter((f) => f.status === 'excluded' && !isFolderEntry(f) && closedKey(f) === 'secret').map((f) => ({ path: f.path, line: null })),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// what the author writes
// ---------------------------------------------------------------------------------------------------------------

const OWN_DOCUMENT = /^(?:(?:docs?|\.github)\/)?([^/]+)$/i;
const TEXT_ENDING = /\.(md|markdown|mdx|txt|rst|adoc)$/i;

/** SECURITY.md, docs/privacy-policy.md, .github/SECURITY.txt */
export function isSafetyDocument(path: string): boolean {
  const name = OWN_DOCUMENT.exec(path)?.[1];
  if (!name || (name.includes('.') && !TEXT_ENDING.test(name))) return false;
  const words = name.replace(TEXT_ENDING, '').toLowerCase().split(/[-_ .]+/);
  return words.some((w) => w === 'security' || w === 'privacy') && words.every((w) => /^(security|privacy|policy|notice|statement|and|data)$/.test(w));
}

/** a longer sentence is left out: the heading still leads there */
const MAX_SENTENCE = 400;
/** not "When AI is on:" above a list, and not one part of a longer sentence */
const IS_WHOLE = /[^\s:;,\uff1a\uff1b\uff0c]$/;

function documents(ctx: FactsContext): BeforeRunFacts['documents'] {
  return ctx.paths
    .filter((p) => isSafetyDocument(p) && ctx.contents.has(p))
    .map((path) => ({ path, sections: sectionsOf(path, readBlocks(ctx.contents.get(path)!), ctx.lines(path)) }))
    .filter((d) => d.sections.length > 0);
}

/**
 * The sections of a document with their first sentence. Sections inside sections are part of the one above. Only what
 * stands right below the heading is quoted: a sentence from further down would read as if it spoke for the section.
 */
function sectionsOf(path: string, blocks: Block[], lines: string[]): BeforeRunFacts['documents'][number]['sections'] {
  const levels = blocks.filter((b) => b.kind === 'heading').map((b) => b.level);
  const level = levels.filter((l) => l > 1).sort((a, b) => a - b)[0] ?? levels[0];
  const starts = blocks.flatMap((b, i) => (b.kind === 'heading' && b.level === level ? [i] : []));
  // text above the first section belongs to the title of the document
  const intro = blocks.slice(0, starts[0] ?? blocks.length);
  const title = intro.find((b) => b.kind === 'heading');
  const parts = starts.map((from, n) => ({ heading: blocks[from], text: blocks.slice(from + 1, starts[n + 1]) }));
  const all = intro.some((b) => b.kind === 'paragraph') ? [{ heading: title, text: intro.filter((b) => b !== title) }, ...parts] : parts;
  return all.flatMap(({ heading, text }) => {
    const [next] = text;
    const isRightBelow = next && next.kind !== 'heading' && (!heading || lines.slice(heading.endLine, next.line - 1).every((l) => !l.trim()));
    const says = isRightBelow ? (sentences(plainInline(next.raw))[0] ?? '') : '';
    const isQuoted = says.length <= MAX_SENTENCE && IS_WHOLE.test(says);
    const name = heading ? plainInline(heading.raw) : '';
    const line = isQuoted ? next.line : heading?.line;
    if (line === undefined || (!name && !isQuoted)) return [];
    // the first point of a list does not speak for the others
    const points = isQuoted && next.kind === 'item' ? text.filter((b) => b.kind === 'item' && b.list === next.list && b.level === next.level).length : 1;
    return [{ title: name, says: isQuoted ? says : null, ref: { path, line }, ...(points > 1 ? { points } : {}) }];
  });
}

// ---------------------------------------------------------------------------------------------------------------
// what nothing here can speak about
// ---------------------------------------------------------------------------------------------------------------

/** folders that hold programs of others or of the project itself, and that were not opened */
const LEFT_CLOSED = new Set(['dependency-folder', 'build-output', 'ignore-rule', 'too-deep']);

const foldersClosed = (ctx: FactsContext): string[] => ctx.input.bundle.inventory.filter((f) => isFolderEntry(f) && LEFT_CLOSED.has(f.reason ?? '')).map((f) => f.path.replace(/\/$/, ''));

function gaps(ctx: FactsContext): FactGap[] {
  const { bundle } = ctx.input;
  return incompleteReasons(bundle).map((r) => {
    const paths = 'paths' in r ? r.paths : [];
    return { kind: 'file-not-read', text: incompleteText(r, bundle.coverage.limits.maxFileBytes), refs: paths.filter((p) => !p.endsWith('/')).slice(0, 20).map((path) => ({ path, line: null })), count: 'files' in r ? r.files : paths.length };
  });
}
