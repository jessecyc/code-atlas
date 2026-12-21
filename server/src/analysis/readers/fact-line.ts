/**
 * One line per file for "What was read": what is in it, taken from the file. The author's own first sentence comes
 * first, in quotation marks; then what was counted. Null when there is nothing exact to say.
 */
import type { FileKind, InventoryFile, ManifestInfo, ParsedFile } from '@codeatlas/shared';
import { count } from '@codeatlas/shared';
import { basename } from '../parsers/common.js';
import { readDataShape } from './data-shape.js';
import type { DataShape } from './data-shape.js';
import { countLockedLibraries } from './lockfile.js';
import { readLicense } from './license.js';
import { plainInline, readBlocks } from './markdown.js';
import { readNotebook } from './notebook.js';
import { readSettingsTemplate } from './settings-template.js';
import { readStarter } from './starter.js';
import { styleSheetUsers } from './styling.js';
import { publishedFile, toolOf } from './tool-config.js';

export interface FactSources {
  contents: ReadonlyMap<string, string>;
  parsed: ReadonlyMap<string, ParsedFile>;
  manifests: ReadonlyMap<string, ManifestInfo>;
  /** the author's opening words in a file */
  wordsOf: (path: string) => string | null;
  /** how many addresses "What it can do" lists for a file */
  addressesOf: (parsed: ParsedFile) => number;
}

type Reader = (path: string, text: string, parsed: ParsedFile | undefined, words: string | null, src: FactSources) => string | null;

const MAX_NAMES = 6;

/** "a, b, c and 4 more" */
function names(all: string[], max = MAX_NAMES): string {
  if (all.length <= max) return all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : (all[0] ?? '');
  return `${all.slice(0, max).join(', ')} and ${all.length - max} more`;
}

const countedList = (parts: [number, string, string?][]): string => names(parts.filter(([n]) => n > 0).map(([n, one, many]) => count(n, one, many)));
const joined = (...parts: (string | null | undefined)[]): string | null => parts.filter(Boolean).join(' ') || null;
/** "Evals", 7 sections. */
const titled = (title: string | null, rest: string | null): string | null => (title || rest ? `${[quoted(title), rest].filter(Boolean).join(', ')}.` : null);
const quoted = (text: string | null | undefined): string | null => (text ? `"${text}"` : null);

const FUNCTION_KINDS = new Set(['function', 'method', 'component', 'route-handler']);

function codeLine(path: string, text: string, parsed: ParsedFile | undefined, words: string | null, src: FactSources): string | null {
  if (!text.trim()) return 'Empty file.';
  if (!parsed) return null;
  if (/\.html?$/i.test(path)) return pageLine(text, parsed);
  const functions = parsed.symbols.filter((s) => FUNCTION_KINDS.has(s.kind)).length;
  const classes = parsed.symbols.filter((s) => s.kind === 'class').length;
  const counts = countedList([[src.addressesOf(parsed), 'address it answers', 'addresses it answers'], [functions, 'function'], [classes, 'class', 'classes']]);
  return joined(quoted(words), counts && `${counts}.`);
}

function pageLine(text: string, parsed: ParsedFile): string | null {
  const title = plainInline(/<title[^>]*>([^<]*)<\/title>/i.exec(text)?.[1] ?? '');
  const functions = parsed.symbols.filter((s) => FUNCTION_KINDS.has(s.kind)).length;
  return joined(title && `Page titled "${title}".`, functions ? `${count(functions, 'function')}.` : null);
}

function testLine(_path: string, text: string, parsed: ParsedFile | undefined, words: string | null): string | null {
  if (!text.trim()) return 'Empty file.';
  if (!parsed) return null;
  const inJs = parsed.calls.filter((c) => /^(?:it|test)(?:\.(?:each|only|skip|concurrent|fails|failing))*$/.test(c.callee)).length;
  const inPython = parsed.symbols.filter((s) => /^test_/.test(s.name) && FUNCTION_KINDS.has(s.kind)).length;
  const tests = inJs || inPython;
  return joined(quoted(words), tests ? `${count(tests, 'test')}.` : null);
}

function notebookLine(_path: string, text: string): string | null {
  const n = readNotebook(text);
  return n && titled(n.title, count(n.codeCells, 'code cell'));
}

function shapeLine(shape: DataShape | null): string | null {
  if (!shape) return null;
  const fields = names(shape.fields, 8);
  if (shape.kind === 'record') return shape.fields.length ? `Fields: ${fields}.` : null;
  if (shape.kind === 'table') return `Table with ${count(shape.count, 'row')}${fields ? `: ${fields}` : ''}.`;
  return shape.count ? `List of ${shape.count.toLocaleString('en')}${fields ? `: ${fields}` : ''}.` : 'Empty list.';
}

/** Title and number of sections of a document. */
function documentLine(path: string, text: string): string | null {
  if (/^(?:licen[sc]e|copying)/i.test(basename(path))) {
    const license = readLicense(text);
    if (license) return `${license}.`;
  }
  const headings = readBlocks(text).filter((b) => b.kind === 'heading');
  const title = headings.find((h) => h.level === 1);
  const sections = headings.filter((h) => h.level === 2).length;
  return titled(title ? plainInline(title.raw) : null, sections ? count(sections, 'section') : null);
}

interface SetupExtra {
  docker?: { stages?: { image: string; tag: string | null; alias: string | null }[] };
  compose?: { services?: { name: string }[] };
  ci?: { jobs?: unknown[] };
}

function setupLine(path: string, text: string, parsed: ParsedFile | undefined, manifest: ManifestInfo | undefined): string | null {
  const { docker, compose, ci } = (parsed?.extra ?? {}) as SetupExtra;
  if (docker?.stages?.length) {
    const own = new Set(docker.stages.flatMap((s) => s.alias ?? []));
    const images = [...new Set(docker.stages.filter((s) => !own.has(s.image)).map((s) => (s.tag ? `${s.image}:${s.tag}` : s.image)))];
    return images.length ? `Built on ${names(images)}.` : null;
  }
  if (compose?.services?.length) return `Runs ${count(compose.services.length, 'program')}${compose.services.length > 1 ? ' together' : ''}: ${names(compose.services.map((s) => s.name))}.`;
  if (ci?.jobs) return `${count(ci.jobs.length, 'automatic job')}.`;
  const lists = manifest && countedList([[manifest.dependencies.length, 'library', 'libraries'], [manifest.scripts.length, 'command']]);
  if (lists) return `${lists}.`;
  const tool = toolOf(path);
  const published = publishedFile(path, text);
  return tool ? joined(`Setup for ${tool}.`, published && `Publishes ${published}.`) : shapeLine(readDataShape(path, text));
}

function databaseLine(_path: string, _text: string, parsed: ParsedFile | undefined): string | null {
  const tables = (parsed?.extra?.tables ?? []) as { name?: string }[];
  const list = tables.flatMap((t) => t.name ?? []);
  return list.length ? `${count(list.length, 'table')}: ${names(list)}.` : null;
}

function settingsLine(_path: string, text: string): string | null {
  const settings = readSettingsTemplate(text).map((s) => s.name);
  return settings.length ? `${count(settings.length, 'setting')}: ${names(settings, 4)}.` : null;
}

function lockfileLine(path: string, text: string): string | null {
  const n = countLockedLibraries(path, text);
  return n ? `Exact versions of ${count(n, 'library', 'libraries')}.` : null;
}

function housekeepingLine(_path: string, text: string): string | null {
  const rules = text.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#')).length;
  return rules ? `${count(rules, 'rule')}.` : null;
}

/** The fact line of any file that was read, or null when its reader found nothing to say. */
export function factLines(src: FactSources): (file: InventoryFile, kind: FileKind) => string | null {
  const paths = new Set(src.contents.keys());
  const sheets = styleSheetUsers(src.contents);
  const starterLine: Reader = (path, text) => {
    const s = readStarter(path, text, paths);
    const does = [s.starts.length && `Starts ${names(s.starts)}.`, s.runs.length && `Runs ${names(s.runs)}.`, s.checksFor.length && `Checks for ${names(s.checksFor)}.`];
    return joined(quoted(s.note?.text), ...does.map((d) => d || null));
  };
  const stylingLine: Reader = (path) => {
    const users = sheets.get(path);
    return users ? `Loaded by ${names(users, 3)}.` : null;
  };
  const readers: Partial<Record<FileKind, Reader>> = {
    code: codeLine,
    test: testLine,
    notebook: notebookLine,
    starter: starterLine,
    setup: (path, text, parsed) => setupLine(path, text, parsed, src.manifests.get(path)),
    'settings-template': settingsLine,
    lockfile: lockfileLine,
    housekeeping: housekeepingLine,
    database: databaseLine,
    data: (path, text) => shapeLine(readDataShape(path, text)),
    'app-text': (path, text) => shapeLine(readDataShape(path, text)) ?? documentLine(path, text),
    document: documentLine,
    styling: stylingLine,
  };
  return (file, kind) => {
    const text = src.contents.get(file.path);
    return text === undefined ? null : (readers[kind]?.(file.path, text, src.parsed.get(file.path), src.wordsOf(file.path), src) ?? null);
  };
}
