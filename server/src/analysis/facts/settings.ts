/** The settings (environment variables) the app reads, what it uses when one is missing, and where they are explained. */
import type { FactGap, FactList, FactRef, SettingFact } from '@codeatlas/shared';
import { count } from '@codeatlas/shared';
import { isAlias, isMap, isPair, isScalar, isSeq, LineCounter, parseDocument, type Document, type Pair } from 'yaml';
import { depthOf, escapeRegExp, folderOf, groupBy, uniqueRefs, type FactsContext } from './context.js';
import type { Expr, SettingRead } from './extract/ir.js';
import { placeText } from './places.js';

/** names every computer sets by itself */
const COMPUTER_NAMES = new Set([
  'PATH', 'HOME', 'LOCALAPPDATA', 'APPDATA', 'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT',
  'TEMP', 'TMP', 'TMPDIR', 'SHELL', 'USER', 'USERNAME', 'LOGNAME', 'HOSTNAME', 'COMPUTERNAME', 'LANG', 'LC_ALL', 'LANGUAGE', 'TZ', 'TERM', 'PWD', 'DISPLAY', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME',
  'NODE_ENV', 'CI', 'VITEST', 'JEST_WORKER_ID', 'PYTEST_CURRENT_TEST', 'DEV', 'PROD', 'MODE', 'SSR', 'BASE_URL', 'VIRTUAL_ENV', 'PYTHONPATH', 'CONDA_PREFIX',
]);
const SECRET_NAME = /(^|_)(KEY|KEYS|TOKEN|SECRET|SECRETS|PASSWORD|PASSWORDS|PASSWD|PASSPHRASE|CREDENTIAL|CREDENTIALS)$|SECRET|API_?KEY|PRIVATE_KEY/;
const MAX_VALUE_CHARS = 200;
const MAX_NOTE_CHARS = 300;
const TEMPLATE = /(^|\/)(\.env\.(example|sample|template|dist|defaults?)|(example|sample|template)\.env|env\.(example|sample|template)|\.?env\.[\w-]+\.(example|sample|template))$/i;

type Read = Omit<SettingRead, 'name' | 'line'> & { name: string; path: string; ref: FactRef };
interface Mention {
  name: string;
  ref: FactRef;
  note: string | null;
}

export function buildSettings(ctx: FactsContext): FactList<SettingFact> {
  const direct = ctx.found('settings');
  const worker = workerSettings(ctx);
  const reads: Read[] = [...direct.flatMap((s) => (s.name === null ? [] : [{ ...s, name: s.name, ref: ctx.ref(s.path, s.line) }])), ...helperReads(ctx), ...worker.reads];
  const templates = templateMentions(ctx);
  const setAt = groupBy([...settingWrites(ctx), ...worker.set], (w) => w.name);
  const stops = stopsWhenEmpty(ctx);
  const items = [...groupBy(reads.filter((r) => !COMPUTER_NAMES.has(r.name.toUpperCase())), (r) => r.name)].map(([first, all]): SettingFact => {
    const names = [...new Set([first, ...all.flatMap((r) => r.aliases)])];
    const documented = firstMention(ctx, names, templates, setAt);
    // a setting that answers to several names is called what the documents call it
    const name = names.find((n) => n === documented?.name) ?? first;
    const aliases = names.filter((n) => n !== name);
    const looksSecret = isSecretName(name);
    return {
      name,
      aliases,
      whenMissing: whenMissing(ctx, all, looksSecret, names, stops),
      looksSecret,
      readAt: uniqueRefs(all.map((r) => r.ref).sort((a, b) => Number(isToolConfig(a.path)) - Number(isToolConfig(b.path)))),
      documentedAt: documented?.ref ?? null,
      authorNote: documented?.note ?? null,
      setAt: uniqueRefs(names.flatMap((n) => (setAt.get(n) ?? []).map((w) => w.ref))),
    };
  });
  const unnamed = uniqueRefs(direct.filter((s) => s.name === null).map((s) => ctx.ref(s.path, s.line)));
  const gaps: FactGap[] = unnamed.length
    ? [{ kind: 'decided-while-running', text: `${count(unnamed.length, 'more place')} ${unnamed.length === 1 ? 'reads a setting whose name is' : 'read settings whose names are'} decided while running.`, refs: unnamed, count: unnamed.length }]
    : [];
  return { items, gaps: [...gaps, ...ctx.readingGaps()] };
}

/** names such as MAX_OUTPUT_TOKENS count tokens; they are not secrets */
export function isSecretName(name: string): boolean {
  const n = name.toUpperCase();
  return SECRET_NAME.test(n) && !/TOKENS$/.test(n) && !/(^|_)(MAX|MIN|NUM|COUNT|LENGTH|SIZE|TTL)(_|$)/.test(n) && !/PUBLIC_KEY$/.test(n);
}

// ---------------------------------------------------------------------------------------------------------------
// reading a setting through a helper: num('PORT', 3000)
// ---------------------------------------------------------------------------------------------------------------

interface Helper {
  nameParam: number;
  defaultParam: number | null;
}

function helperReads(ctx: FactsContext): Read[] {
  const helpers = new Map<string, Helper>();
  for (const [path, m] of ctx.modules) for (const h of m.facts.settingHelpers) helpers.set(`${path}#${h.fn}`, h);
  if (!helpers.size) return [];
  const calls = [...ctx.modules.values()].flatMap((m) =>
    m.calls.flatMap((call) => {
      const target = call.a.length || call.kw ? ctx.calledFunction(m, call) : null;
      return target ? [{ m, call, target: `${target.path}#${target.fn}`, targetFn: ctx.modules.get(target.path)!.functions[target.fn] }] : [];
    }),
  );
  passedOnHelpers(calls, helpers);
  return calls.flatMap(({ m, call, target, targetFn }): Read[] => {
    const helper = helpers.get(target);
    const name = helper && argument(call, targetFn, helper.nameParam);
    if (!helper || name?.k !== 'lit' || !/^\w+$/.test(name.v) || !ctx.isApp(m.path)) return [];
    const given = helper.defaultParam === null ? undefined : argument(call, targetFn, helper.defaultParam);
    const missing = given ?? (helper.defaultParam === null ? null : targetFn.params[helper.defaultParam].default);
    return [{ name: name.v, aliases: [], path: m.path, ref: ctx.ref(m.path, call.line), scope: call.scope, how: 'read', missing, missingText: null }];
  });
}

type Call = { m: { path: string; functions: { params: { name: string }[] }[] }; call: { a: Expr[]; kw?: Record<string, Expr>; scope: number | null }; target: string; targetFn: { params: { name: string }[] } };

const argument = (call: Call['call'], fn: Call['targetFn'], i: number): Expr | undefined => call.kw?.[fn.params[i]?.name] ?? call.a[i];

/** a function that only hands its own parameter to a helper is a helper too */
function passedOnHelpers(calls: Call[], helpers: Map<string, Helper>): void {
  for (let round = 0; round < 3; round++) {
    for (const { m, call, target, targetFn } of calls) {
      const helper = helpers.get(target);
      const own = call.scope === null ? null : `${m.path}#${call.scope}`;
      if (!helper || own === null || helpers.has(own)) continue;
      const params = m.functions[call.scope!].params.map((p) => p.name);
      const indexOf = (e: Expr | undefined) => (e?.k === 'name' ? params.indexOf(e.n) : -1);
      const nameParam = indexOf(argument(call, targetFn, helper.nameParam));
      if (nameParam < 0) continue;
      const passed = helper.defaultParam === null ? -1 : indexOf(argument(call, targetFn, helper.defaultParam));
      const defaultParam = passed >= 0 ? passed : params.findIndex((p) => /^(fallback|def|default\w*|dflt)$/i.test(p));
      helpers.set(own, { nameParam, defaultParam: defaultParam < 0 ? null : defaultParam });
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// what happens when it is missing
// ---------------------------------------------------------------------------------------------------------------

const KNOWN_FIRST: SettingFact['whenMissing']['kind'][] = ['value', 'other-setting', 'computed', 'can-be-empty', 'none-found'];

function whenMissing(ctx: FactsContext, reads: Read[], looksSecret: boolean, names: string[], stops: Stop[]): SettingFact['whenMissing'] {
  const answers = reads.map((r) => missingOf(ctx, r));
  const best = KNOWN_FIRST.map((k) => answers.find((a) => a.kind === k)).find(Boolean)!;
  if (best.kind === 'value' && looksSecret) return { kind: 'value', value: '' };
  // without a value of its own, a check that ends in an error when it is empty decides
  const stop = best.kind === 'can-be-empty' || best.kind === 'none-found' ? stops.find((s) => names.some((n) => s.names.has(n))) : undefined;
  return stop ? { kind: 'stops', ref: stop.ref } : best;
}

/** `if (!key) throw new Error('KEY is not set')`: the setting is named in the words of the error */
interface Stop {
  names: Set<string>;
  ref: FactRef;
}

const RAISES = /\braise\s+[\w.]+\s*\(|\bthrow\s+(?:new\s+)?[\w.]+\s*\(/;
const TESTS_EMPTY = /\bnot\s+[\w(]|\bis\s+None\b|==\s*(?:""|'')|!(?!=)\s*[\w(]|===?\s*(?:undefined|null|""|''|``)|\.length\s*(?:===?\s*0|<\s*1)|\bisEmpty\b|\bisBlank\b/;
/** what an error says about a setting that is empty, and not about a wrong value */
const SAYS_IT_IS_NEEDED = /\b(set|unset|missing|required?|requires|needs?|must|provide|empty|configure|define)\b/i;
/** how far above the error its question can stand, and how far below its words can go on */
const ABOVE = 6;
const BELOW = 8;

/** Places in the app where an error names a setting after the code found it empty. */
function stopsWhenEmpty(ctx: FactsContext): Stop[] {
  return ctx.paths
    .filter((path) => ctx.isApp(path) && /\.(py|[cm]?[jt]sx?)$/.test(path))
    .flatMap((path) => {
      const lines = ctx.lines(path);
      return lines.flatMap((line, i): Stop[] => {
        if (!RAISES.test(line)) return [];
        const above = lines.slice(Math.max(0, i - ABOVE), i + 1);
        const asked = above.findLast((l) => /^\s*(?:if|elif|else if|unless)\b|\bif\s*\(/.test(l));
        if (!asked || !TESTS_EMPTY.test(asked)) return [];
        const message = statementFrom(lines, i);
        const words = SAYS_IT_IS_NEEDED.test(message) ? (message.match(/[A-Z][A-Z0-9_]{2,}/g) ?? []) : [];
        return words.length ? [{ names: new Set(words), ref: ctx.ref(path, i + 1) }] : [];
      });
    });
}

/** the lines of a call, up to the one that closes its brackets */
function statementFrom(lines: string[], from: number): string {
  let open = 0;
  let to = from;
  for (; to < Math.min(lines.length, from + BELOW); to++) {
    open += (lines[to].match(/\(/g)?.length ?? 0) - (lines[to].match(/\)/g)?.length ?? 0);
    if (open <= 0) break;
  }
  return lines.slice(from, to + 1).join('\n');
}

/** a tool of the project reads its own setup file; people look for the app's code first */
const isToolConfig = (path: string): boolean => /\.config\.[cm]?[jt]s$/.test(path);

function missingOf(ctx: FactsContext, r: Read): SettingFact['whenMissing'] {
  if (!r.missing) return { kind: 'none-found' };
  if (r.missing.k === 'none' || (r.missing.k === 'lit' && r.missing.v === '')) return { kind: 'can-be-empty' };
  if (r.missingText) return { kind: 'value', value: r.missingText };
  const values = ctx.values(r.missing, { path: r.path, scope: r.scope });
  const other = /^<(\w+)>$/.exec(values[0] ?? '')?.[1];
  if (other && other !== r.name) return { kind: 'other-setting', name: other };
  const only = values.length === 1 ? placeText(values[0]) : null;
  if (only === '') return { kind: 'can-be-empty' };
  if (only?.includes('[REDACTED')) return { kind: 'value', value: '', hidden: true };
  if (only === null || /[*\0]|<\w+>/.test(only) || only.length > MAX_VALUE_CHARS) return { kind: 'computed' };
  return { kind: 'value', value: only };
}

// ---------------------------------------------------------------------------------------------------------------
// where it is explained
// ---------------------------------------------------------------------------------------------------------------

/** .env.example and similar */
export const templateFiles = (ctx: FactsContext): string[] => ctx.ownTexts(TEMPLATE).map(({ path }) => path);

/** every key of a settings template, also the ones that are commented out */
export function templateMentions(ctx: FactsContext): Map<string, Mention> {
  const out = new Map<string, Mention>();
  for (const path of templateFiles(ctx)) {
    ctx.lines(path).forEach((text, i) => {
      const name = /^\s*#?\s*(?:export\s+)?([A-Za-z][A-Za-z0-9_]{2,})\s*=/.exec(text)?.[1];
      if (name && !out.has(name)) out.set(name, { name, ref: { path, line: i + 1 }, note: noteBeside(ctx, path, i) });
    });
  }
  return out;
}

const IS_KEY = /^\s*#?\s*(?:export\s+)?[A-Za-z][A-Za-z0-9_]{2,}\s*=/;

/** the comment above a key (or behind its value), exactly as written */
function noteBeside(ctx: FactsContext, path: string, index: number): string | null {
  const lines = ctx.lines(path);
  const note: string[] = [];
  let i = index - 1;
  for (; i >= 0 && /^\s*#/.test(lines[i]) && !IS_KEY.test(lines[i]); i--) note.unshift(lines[i].replace(/^\s*#+\s?/, '').trim());
  // a comment that starts the file is about the file; only its last line can be about the first key
  if (i < 0) note.splice(0, note.length - 1);
  const above = note.filter((l) => /[\p{L}]/u.test(l) && !/^[-=#*_]{3}/.test(l)).join(' ');
  const behind = /\s#\s*(\S.*)$/.exec(lines[index].replace(/^\s*#\s*/, ''))?.[1];
  return shortened(above || behind || '');
}

function shortened(text: string): string | null {
  if (text.length <= MAX_NOTE_CHARS) return text || null;
  const end = text.slice(0, MAX_NOTE_CHARS).search(/[.!?。](?=[^.!?。]*$)/);
  return end > 0 ? text.slice(0, end + 1) : null;
}

function firstMention(ctx: FactsContext, names: string[], templates: Map<string, Mention>, setAt: Map<string, Written[]>): Mention | null {
  for (const n of names) if (templates.has(n)) return templates.get(n)!;
  const asName = new RegExp(`(?<![A-Za-z0-9_])(${names.map(escapeRegExp).join('|')})(?![A-Za-z0-9_])`);
  for (const path of documentsOf(ctx)) {
    const line = ctx.lineOf(path, asName);
    if (line) return { name: asName.exec(ctx.lines(path)[line - 1])![1], ref: { path, line }, note: null };
  }
  for (const n of names) {
    const written = setAt.get(n)?.find((w) => w.explains);
    if (written) return { name: n, ref: written.ref, note: written.note };
  }
  return null;
}

/** the author writes "optional" beside the setting, in its comment or in a sentence that names it */
export function isCalledOptional(ctx: FactsContext, s: SettingFact): boolean {
  const optional = /\boptional(ly)?\b/i;
  if (s.authorNote && optional.test(s.authorNote)) return true;
  const isNamed = new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(s.name)}(?![A-Za-z0-9_])`);
  return documentsOf(ctx).some((path) => ctx.contents.get(path)!.includes(s.name) && ctx.lines(path).some((text) => text.split(/[.!?]\s/).some((part) => isNamed.test(part) && optional.test(part))));
}

function documentsOf(ctx: FactsContext): string[] {
  const docs = ctx.paths.filter((p) => /\.(md|mdx|rst|txt|adoc)$/i.test(p) && !/requirements[^/]*\.txt$/.test(p) && ctx.contents.has(p) && ctx.files.get(p)?.fileClass !== 'example');
  return docs.sort((a, b) => depthOf(a) - depthOf(b) || a.localeCompare(b));
}

// ---------------------------------------------------------------------------------------------------------------
// where it is given a value: Docker, compose, automatic checks, the code itself
// ---------------------------------------------------------------------------------------------------------------

interface Written {
  name: string;
  ref: FactRef;
  /** a place people read to learn about the setting */
  explains: boolean;
  note: string | null;
}

function settingWrites(ctx: FactsContext): Written[] {
  const inCode = ctx.found('settingWrites').map((w) => ({ name: w.name, ref: ctx.ref(w.path, w.line), explains: false, note: null }));
  const inFiles = ctx.manifests.flatMap((m): Written[] => {
    if (m.ecosystem === 'compose') return composeEnvironment(ctx.contents.get(m.path) ?? '').map((e) => ({ name: e.name, ref: { path: m.path, line: e.line }, explains: true, note: null }));
    if (m.ecosystem !== 'docker' && m.ecosystem !== 'ci') return [];
    return (ctx.input.ctx.parsedByPath.get(m.path)?.envVars ?? []).map((e) => ({ name: e.name, ref: { path: m.path, line: lineOfName(ctx, m.path, e.name, e.line) }, explains: false, note: null }));
  });
  return [...inCode, ...inFiles];
}

/** `ENV A=1 \` can go on for several lines; the name may stand on a later one */
function lineOfName(ctx: FactsContext, path: string, name: string, from: number): number {
  const lines = ctx.lines(path);
  for (let i = from - 1; i < lines.length; i++) {
    if (lines[i].includes(name)) return i + 1;
    if (!/\\\s*$/.test(lines[i])) break;
  }
  return from;
}

export interface ComposePort {
  service: string;
  port: string;
  reach: 'this-computer' | 'network';
  profile?: string;
  line: number;
}

/** Ports of the computer that the containers open. Docker opens them to every address, unless one is written before the port. */
export function composePorts(text: string): ComposePort[] {
  const counter = new LineCounter();
  const doc = parseDocument(text, { lineCounter: counter, uniqueKeys: false });
  return entries(doc, doc.get('services', true)).flatMap(([service, node]) => {
    const fields = new Map(entries(doc, node).map(([key, value]) => [key, deref(doc, value)]));
    const [ports, profiles] = [fields.get('ports'), fields.get('profiles')];
    const profile = isSeq(profiles) && isScalar(profiles.items[0]) ? String(profiles.items[0].value) : undefined;
    return (isSeq(ports) ? ports.items : []).flatMap((item): ComposePort[] => {
      const long = isMap(deref(doc, item)) ? new Map(entries(doc, item).map(([key, v]) => [key, isScalar(v) ? String(v.value) : ''])) : null;
      const written = long ? [long.get('host_ip'), long.get('published'), long.get('target')].filter(Boolean).join(':') : isScalar(item) ? String(item.value) : '';
      const m = PUBLISHED_PORT.exec(written.replace(/\$\{\w+:?-([^}]*)\}/g, '$1'));
      const at = (item as { range?: [number, number, number] | null }).range?.[0];
      return m ? [{ service, port: m[2], reach: m[1] && /^(127\.|localhost)/.test(m[1]) ? 'this-computer' : 'network', ...(profile ? { profile } : {}), line: at === undefined ? 1 : counter.linePos(at).line }] : [];
    });
  });
}
/** "127.0.0.1:5432:5432", "8000-8010:8000"; a container's port alone gets a free port of the computer */
const PUBLISHED_PORT = /^(?:([\d.]+|localhost):)?(\d+(?:-\d+)?):\d+/;

/** environment of every service, with `*anchors` and `<<` written out */
export function composeEnvironment(text: string): { name: string; value: string | null; line: number }[] {
  const counter = new LineCounter();
  const doc = parseDocument(text, { lineCounter: counter, uniqueKeys: false });
  const services = entries(doc, doc.get('services', true));
  const found = services.flatMap(([, service]) =>
    entries(doc, service).flatMap(([key, value]) => {
      if (key !== 'environment') return [];
      const listed = deref(doc, value);
      if (isSeq(listed)) {
        return listed.items.flatMap((item) => {
          const m = isScalar(item) ? /^(\w+)(?:=(.*))?$/.exec(String(item.value)) : null;
          return m && isScalar(item) ? [{ name: m[1], value: m[2] ?? null, line: counter.linePos(item.range![0]).line }] : [];
        });
      }
      return entries(doc, value).map(([name, v, pair]) => {
        const at = isScalar(pair.key) ? pair.key.range?.[0] : undefined;
        return { name, value: isScalar(v) && v.value !== null ? String(v.value) : null, line: at === undefined ? 1 : counter.linePos(at).line };
      });
    }),
  );
  return [...new Map(found.map((f) => [`${f.name}:${f.line}`, f])).values()];
}

const deref = (doc: Document, node: unknown): unknown => (isAlias(node) ? node.resolve(doc) : node);

function entries(doc: Document, node: unknown): [string, unknown, Pair][] {
  const map = deref(doc, node);
  if (!isMap(map)) return [];
  return map.items.flatMap((pair): [string, unknown, Pair][] => {
    if (!isPair(pair)) return [];
    const key = isScalar(pair.key) ? String(pair.key.value) : '';
    if (key !== '<<') return [[key, pair.value, pair]];
    const merged = deref(doc, pair.value);
    return (isSeq(merged) ? merged.items : [merged]).flatMap((m) => entries(doc, m));
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Cloudflare workers: `env.NAME` in the program that wrangler.toml publishes
// ---------------------------------------------------------------------------------------------------------------

function workerSettings(ctx: FactsContext): { reads: Read[]; set: Written[] } {
  const reads: Read[] = [];
  const set: Written[] = [];
  for (const { path, text } of ctx.ownTexts(/(^|\/)wrangler\.toml$/)) {
    const main = /^\s*main\s*=\s*["']([^"']+)["']/m.exec(text)?.[1].replace(/^\.\//, '');
    const folder = folderOf(path);
    const program = main && (folder ? `${folder}/${main}` : main);
    if (!program || !ctx.modules.has(program)) continue;
    const { values, stores } = wranglerNames(ctx, path);
    set.push(...values);
    const files = new Set([program, ...(ctx.input.ctx.parsedByPath.get(program)?.imports ?? []).flatMap((i) => (i.resolvedPath ? [i.resolvedPath] : []))]);
    for (const s of ctx.found('workerSettings', (p) => files.has(p))) {
      if (!stores.has(s.name)) reads.push({ ...s, aliases: [], how: 'read', missingText: null, ref: ctx.ref(s.path, s.line) });
    }
  }
  return { reads, set };
}

/** [vars] are settings; names given with `binding = "X"` are stores and other services, not settings */
function wranglerNames(ctx: FactsContext, path: string): { values: Written[]; stores: Set<string> } {
  const values: Written[] = [];
  const stores = new Set<string>();
  let section = '';
  ctx.lines(path).forEach((text, i) => {
    section = /^\s*\[+([^\]]+)\]+/.exec(text)?.[1].trim() ?? section;
    const binding = /^\s*(?:binding|name)\s*=\s*["'](\w+)["']/.exec(text)?.[1];
    if (binding && section && !/vars$/.test(section)) stores.add(binding);
    const name = /vars$/.test(section) ? /^\s*(\w+)\s*=/.exec(text)?.[1] : undefined;
    if (name) values.push({ name, ref: { path, line: i + 1 }, explains: true, note: noteBeside(ctx, path, i) });
  });
  return { values, stores };
}
