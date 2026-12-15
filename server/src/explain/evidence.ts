/**
 * Relevance and documentation evidence for offline answers (FR-16, AC-08).
 *
 * - Subject terms: the words of a question that name WHAT is asked about (generic words such as
 *   "state", "data" or "stored" are cues, not subjects), with a light stemmer and a small synonym table
 *   so "reranker" matches "reranking" and "login" also searches "session" / "authentication".
 * - Relevance: a retrieved target only answers a question when its own identity (name, id, path,
 *   summary) matches a subject term - one shared generic word is not enough.
 * - Documented statements: sentences from README/docs and from code comments/docstrings that mention
 *   a subject, flagged when they state an absence ("There is no reranking stage") or a caveat.
 *   They are quoted as 'documented' text (what the repository says), never as verified behaviour.
 *
 * Everything here is deterministic and reads only redacted, non-excluded content via fileLines().
 */
import type { AnalysisBundle, Contradiction, InventoryFile, SourceRef, SymbolInfo } from '@codeatlas/shared';
import type { KnowledgeContext } from './types.js';
import { derived, fileLines, fileRef } from './graph.js';

// ---------------------------------------------------------------------------
// Words and stems
// ---------------------------------------------------------------------------

/** Split identifiers and prose into lower-case words: "HashingEmbedder" -> hashing, embedder. */
export function words(text: string): string[] {
  const out: string[] = [];
  for (const raw of String(text ?? '').split(/[^A-Za-z0-9]+/)) {
    if (!raw) continue;
    const parts = raw
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .split(' ');
    for (const p of parts) if (p) out.push(p.toLowerCase());
    if (parts.length > 1) out.push(raw.toLowerCase());
  }
  return out;
}

const SUFFIXES: [string, string][] = [
  ['izations', 'ize'],
  ['ization', 'ize'],
  ['ications', 'ic'],
  ['ication', 'ic'],
  ['ations', 'ate'],
  ['ation', 'ate'],
  ['ments', ''],
  ['ment', ''],
  ['ings', ''],
  ['ing', ''],
  ['ers', ''],
  ['er', ''],
  ['ors', ''],
  ['or', ''],
  ['ied', 'y'],
  ['ies', 'y'],
  ['ed', ''],
  ['es', ''],
  ['s', ''],
];

/** Light, deterministic stemmer (consistency matters more than linguistic accuracy). */
export function stem(word: string): string {
  let w = word.toLowerCase().replace(/'s$/, '');
  if (w.length <= 3) return w;
  for (const [suf, rep] of SUFFIXES) {
    if (!w.endsWith(suf) || w.length - suf.length < 4) continue;
    if (suf === 's' && /(ss|us|is)$/.test(w)) continue;
    w = w.slice(0, -suf.length) + rep;
    break;
  }
  if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1);
  // collapse a doubled final consonant ("embedd" -> "embed", "logg" -> "log")
  if (w.length > 3 && w[w.length - 1] === w[w.length - 2] && !/[aeiouls]/.test(w[w.length - 1])) w = w.slice(0, -1);
  return w;
}

export function stemSet(text: string): Set<string> {
  return new Set(words(text).map(stem));
}

/** Stems of a (possibly multi-word) term, e.g. "sign in" -> [sign, in]; identifiers also keep their joined form. */
function termStems(term: string): string[] {
  return words(term).map(stem).filter(Boolean);
}

function termParts(term: string): { parts: string[]; whole: string } {
  const raw = String(term ?? '');
  const parts = raw
    .split(/[^A-Za-z0-9]+/)
    .flatMap((p) => p.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').split(' '))
    .filter(Boolean)
    .map((p) => stem(p));
  return { parts, whole: stem(raw.toLowerCase().replace(/[^a-z0-9]/g, '')) };
}

function stemHit(hay: Set<string>, s: string): boolean {
  if (hay.has(s)) return true;
  if (s.length < 5) return false;
  for (const h of hay) if (h.length >= s.length && h.startsWith(s)) return true;
  return false;
}

/** Does the (stemmed) haystack contain the term? Multi-word terms need every word ("createTask" also matches "create a task"). */
export function hasTerm(hay: Set<string>, term: string): boolean {
  const { parts, whole } = termParts(term);
  if (!parts.length) return false;
  if (whole && stemHit(hay, whole)) return true;
  return parts.every((s) => stemHit(hay, s));
}

// ---------------------------------------------------------------------------
// Subject terms
// ---------------------------------------------------------------------------

/** Words that describe the KIND of question (where it lives, whether it is stored), not its subject. */
const GENERIC = new Set(
  `state states data info information value values logic stuff detail details content contents item items entry entries
  store stored storing storage save saved saving persist persisted persistence kept keep keeps live lives held hold holds
  step steps stage after before during first last next then until while process processing behaviour behavior
  happen happens work works handle handled handling done exist exists existing present available used actually really
  kind type sort part piece one ones way something anything everything somewhere anywhere place places lot lots
  read reads reading write writes writing written set sets configured loaded called created updated sent send sends returned`.split(/\s+/),
);

/** Broad words that only count as a subject when nothing more specific was asked. */
const WEAK = new Set(
  `model models search system service services server api apis app application client request requests call calls function functions
  method methods module modules component components file files code layer layers flow flows feature features class classes
  object objects result results response responses error errors user users page pages`.split(/\s+/),
);

/** Synonyms searched together with a subject term (keys and values are matched by stem). */
const SYNONYMS: Record<string, string[]> = {
  login: ['login', 'logon', 'signin', 'sign in', 'authentication', 'auth', 'session', 'jwt', 'passport', 'oauth', 'credential', 'bearer', 'cookie'],
  signin: ['signin', 'sign in', 'login', 'authentication', 'auth', 'session'],
  logout: ['logout', 'signout', 'sign out', 'session'],
  auth: ['auth', 'authentication', 'login', 'signin', 'session', 'jwt', 'passport', 'oauth', 'bearer', 'credential'],
  authentication: ['authentication', 'auth', 'login', 'signin', 'session', 'jwt', 'passport', 'oauth', 'bearer', 'credential'],
  authenticate: ['authentication', 'auth', 'login', 'signin', 'session', 'jwt', 'passport', 'oauth'],
  authorization: ['authorization', 'permission', 'rbac', 'acl', 'role'],
  permission: ['permission', 'authorization', 'rbac', 'acl', 'role'],
  session: ['session', 'cookie', 'login', 'auth'],
  password: ['password', 'credential', 'bcrypt', 'argon2', 'hash password'],
  database: ['database', 'db', 'sqlite', 'sql', 'postgres', 'postgresql', 'mysql', 'mariadb', 'mongodb', 'mongo', 'datastore', 'orm', 'sqlalchemy', 'prisma', 'knex', 'sequelize', 'typeorm'],
  db: ['db', 'database', 'sqlite', 'sql', 'postgres', 'postgresql', 'mysql', 'mongodb', 'datastore'],
  sql: ['sql', 'sqlite', 'postgres', 'postgresql', 'mysql', 'mariadb', 'sqlalchemy', 'knex', 'prisma'],
  postgresql: ['postgresql', 'postgres', 'psycopg', 'psycopg2', 'pg'],
  postgres: ['postgres', 'postgresql', 'psycopg', 'psycopg2', 'pg'],
  mongodb: ['mongodb', 'mongo', 'mongoose'],
  rerank: ['rerank', 'reranker', 'reranking', 'cross encoder', 'crossencoder'],
  embedding: ['embedding', 'embedder', 'embed', 'sentence transformers', 'sentencetransformer'],
  cache: ['cache', 'caching', 'memoize', 'lru cache', 'redis', 'memcached'],
  redis: ['redis', 'ioredis'],
  queue: ['queue', 'broker', 'kafka', 'rabbitmq', 'celery', 'sqs', 'bullmq'],
  test: ['test', 'spec', 'pytest', 'jest', 'vitest', 'mocha'],
  validation: ['validation', 'validate', 'validator', 'schema', 'zod', 'pydantic', 'joi', 'yup'],
  log: ['log', 'logger', 'logging', 'winston', 'pino'],
  retry: ['retry', 'backoff', 'tenacity'],
  timeout: ['timeout', 'abortcontroller', 'deadline'],
  add: ['add', 'create', 'insert', 'submit'],
  save: ['save', 'create', 'insert', 'submit'],
  delete: ['delete', 'remove'],
  remove: ['remove', 'delete'],
  transaction: ['transaction', 'commit', 'rollback', 'atomic'],
  docker: ['docker', 'dockerfile', 'container'],
  kubernetes: ['kubernetes', 'k8s', 'helm'],
  graphql: ['graphql', 'apollo'],
  websocket: ['websocket', 'socket io', 'ws'],
};

const SYN_BY_STEM = new Map<string, string[]>();
for (const [k, v] of Object.entries(SYNONYMS)) SYN_BY_STEM.set(stem(k), v);

/** The term plus its synonyms (deduplicated, original term first). */
export function expandTerm(term: string): string[] {
  const { parts, whole } = termParts(term);
  const syn = SYN_BY_STEM.get(whole) ?? SYN_BY_STEM.get(parts.join(' ')) ?? [];
  return [...new Set([term.toLowerCase(), ...syn])];
}

export interface Subject {
  /** specific subject terms (strong ones; weak ones only when no strong term exists) */
  terms: string[];
  /** strong terms only */
  strong: string[];
  weak: string[];
  /** words that described the question kind (stored, state, ...) */
  generic: string[];
  /** the term whose existence/location is primarily asked about */
  primary: string | null;
}

/** Project-name tokens are not subjects ("Does FilingQA use X?" asks about X). */
function projectStems(ctx: Pick<KnowledgeContext, 'projectName' | 'bundle'>): Set<string> {
  const names = [ctx.projectName, ctx.bundle.projectName, ...ctx.bundle.nodes.filter((n) => n.level === 'A0' && n.kind === 'system').map((n) => n.name)];
  const out = new Set(names.flatMap((n) => words(n ?? '').map(stem)));
  // the whole name, normalised ("FilingQA" == "filingqa" == "filing-qa")
  for (const n of names) if (n) out.add(n.toLowerCase().replace(/[^a-z0-9]/g, ''));
  return out;
}

const GENERIC_STEMS = new Set([...GENERIC].map(stem));
const WEAK_STEMS = new Set([...WEAK].map(stem));

export function subjectOf(ctx: Pick<KnowledgeContext, 'projectName' | 'bundle'>, terms: string[]): Subject {
  const proj = projectStems(ctx);
  const strong: string[] = [];
  const weak: string[] = [];
  const generic: string[] = [];
  const projectTerms: string[] = [];
  for (const t of terms) {
    const stems = termStems(t);
    if (!stems.length) continue;
    const lower = t.toLowerCase();
    if (proj.has(lower.replace(/[^a-z0-9]/g, '')) || stems.every((s) => proj.has(s))) projectTerms.push(t);
    else if (GENERIC.has(lower) || stems.every((s) => GENERIC_STEMS.has(s))) generic.push(t);
    else if (WEAK.has(lower) || stems.every((s) => WEAK_STEMS.has(s))) weak.push(t);
    else strong.push(t);
  }
  // "Does FilingQA use X?" asks about X; a project name only counts when nothing else was asked
  if (!strong.length && !weak.length) strong.push(...projectTerms);
  const chosen = strong.length ? strong : weak;
  return { terms: chosen, strong, weak, generic, primary: chosen[0] ?? null };
}

/** How many of the subject terms (with synonyms) the haystack mentions. */
export function coverage(hay: Set<string>, terms: string[]): number {
  return terms.filter((t) => expandTerm(t).some((x) => hasTerm(hay, x))).length;
}

export function mentionsAny(hay: Set<string>, terms: string[]): boolean {
  return coverage(hay, terms) > 0;
}

/** "`login`, `signin`, `session` and 5 more" style list of what was searched for a subject. */
export function searchedTerms(terms: string[], max = 10): string[] {
  return [...new Set(terms.flatMap((t) => expandTerm(t)))].slice(0, max);
}

// ---------------------------------------------------------------------------
// Documented statements (README/docs + code comments and docstrings)
// ---------------------------------------------------------------------------

export interface DocStatement {
  text: string;
  path: string;
  startLine: number;
  endLine: number;
  source: 'doc' | 'comment';
  stems: Set<string>;
}

const NEGATION_WORDS = new Set(['no', 'not', 'never', 'without', 'none', 'nothing', 'cannot', 'neither', 'nor', 'lacks', 'isn', 'doesn', 'aren', 'don', 'won']);
const CAVEAT_RE = /\b(stand-?in|approximat\w*|instead of|only|placeholder|fake|stub|mock|demo|toy|simplified|naive|brute[- ]force|exact)\b/i;
const REASON_RE = /\b(because|so that|so the|keeps?|keeping|simple|simpler|fast enough|faster|cheaper|easier|avoids?|instead of|chosen|chose|choose|prefer|why|reason|trade-?off|enough for|suits?|lets?|allows?|in order to)\b/i;

const statementCache = new WeakMap<object, DocStatement[]>();

function isDocFile(f: InventoryFile): boolean {
  return f.fileClass === 'doc' || /(^|\/)readme(\.[a-z]+)?$/i.test(f.path);
}

/** Comment / docstring lines of a source file: [line number, cleaned text] (null text = paragraph break). */
function commentLines(lines: string[], path: string): { line: number; text: string | null }[] {
  const out: { line: number; text: string | null }[] = [];
  const py = /\.(py|pyi)$/i.test(path);
  const hashComments = py || /\.(sh|bash|rb|ya?ml|toml|r|pl)$/i.test(path) || /(^|\/)(Dockerfile|Makefile)$/.test(path);
  let inBlock = false;
  let inDoc: string | null = null;
  let prev = 0;
  const push = (line: number, text: string) => {
    if (prev && line !== prev + 1) out.push({ line, text: null });
    out.push({ line, text });
    prev = line;
  };
  lines.forEach((raw, i) => {
    const ln = i + 1;
    const t = raw.trim();
    if (inDoc) {
      const end = t.indexOf(inDoc);
      if (end >= 0) {
        const body = t.slice(0, end).trim();
        if (body) push(ln, body);
        inDoc = null;
      } else if (t) push(ln, t);
      else out.push({ line: ln, text: null });
      return;
    }
    if (inBlock) {
      const end = t.indexOf('*/');
      const body = (end >= 0 ? t.slice(0, end) : t).replace(/^\*+\s?/, '').trim();
      if (body) push(ln, body);
      else out.push({ line: ln, text: null });
      if (end >= 0) inBlock = false;
      return;
    }
    if (py && /^(?:[rRbBuU]{0,2})("""|''')/.test(t)) {
      const q = /("""|''')/.exec(t)![1];
      const rest = t.slice(t.indexOf(q) + 3);
      const end = rest.indexOf(q);
      if (end >= 0) {
        const body = rest.slice(0, end).trim();
        if (body) push(ln, body);
      } else {
        if (rest.trim()) push(ln, rest.trim());
        inDoc = q;
      }
      return;
    }
    if (!py && t.startsWith('/*')) {
      const end = t.indexOf('*/', 2);
      const body = (end >= 0 ? t.slice(2, end) : t.slice(2)).replace(/^\*+\s?/, '').trim();
      if (body) push(ln, body);
      if (end < 0) inBlock = true;
      return;
    }
    if (!py && t.startsWith('//')) {
      push(ln, t.replace(/^\/\/+\s?/, ''));
      return;
    }
    if (hashComments && t.startsWith('#') && !t.startsWith('#!')) {
      push(ln, t.replace(/^#+\s?/, ''));
      return;
    }
    if (prev && prev === ln - 1) out.push({ line: ln, text: null });
  });
  return out;
}

/** Markdown/text lines: list items and headings start new paragraphs; code fences are skipped. */
function docLines(lines: string[]): { line: number; text: string | null }[] {
  const out: { line: number; text: string | null }[] = [];
  let fence = false;
  lines.forEach((raw, i) => {
    const t = raw.trim();
    if (/^(```|~~~)/.test(t)) {
      fence = !fence;
      out.push({ line: i + 1, text: null });
      return;
    }
    if (fence || !t || /^\|?\s*:?-{3,}/.test(t)) {
      out.push({ line: i + 1, text: null });
      return;
    }
    if (/^#{1,6}\s/.test(t)) {
      out.push({ line: i + 1, text: null });
      out.push({ line: i + 1, text: t.replace(/^#+\s*/, '') });
      out.push({ line: i + 1, text: null });
      return;
    }
    if (/^([-*+]|\d+[.)])\s+/.test(t)) {
      out.push({ line: i + 1, text: null });
      out.push({ line: i + 1, text: plainMarkdown(t.replace(/^([-*+]|\d+[.)])\s+/, '')) });
      return;
    }
    out.push({ line: i + 1, text: plainMarkdown(t.replace(/^>\s?/, '')) });
  });
  return out;
}

/** Drop inline Markdown formatting (emphasis, code ticks, link targets) from documentation text. */
function plainMarkdown(t: string): string {
  return t
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(^|\s)[*_]([^*_\s][^*_]*?)[*_](?=\s|[.,;:!?]|$)/g, '$1$2');
}

/** Split paragraph lines into sentences, keeping their line span. */
function sentences(parts: { line: number; text: string | null }[], path: string, source: DocStatement['source']): DocStatement[] {
  const out: DocStatement[] = [];
  let para: { line: number; text: string }[] = [];
  const flush = () => {
    if (!para.length) return;
    let joined = '';
    const starts: { at: number; line: number }[] = [];
    for (const p of para) {
      starts.push({ at: joined.length, line: p.line });
      joined += (joined ? ' ' : '') + p.text;
    }
    const lineAt = (offset: number) => {
      let ln = starts[0].line;
      for (const s of starts) if (s.at <= offset) ln = s.line;
      return ln;
    };
    // sentence boundaries: ". ", "! ", "? ", "; " (a dot inside "embeddings.py" or "v1.2" is not one)
    const boundary = /[.!?;]+(?=\s|$)/g;
    let from = 0;
    let m: RegExpExecArray | null;
    const emit = (start: number, end: number) => {
      const text = joined.slice(start, end).replace(/\s+/g, ' ').trim();
      if (text.length >= 4) out.push({ text, path, startLine: lineAt(start), endLine: lineAt(Math.max(start, end - 1)), source, stems: stemSet(text) });
    };
    while ((m = boundary.exec(joined))) {
      const end = m.index + m[0].length;
      // do not split inside very short fragments such as "e.g." or "i.e."
      if (joined.slice(from, end).trim().length < 12 && end < joined.length) continue;
      emit(from, end);
      from = end;
    }
    if (from < joined.length) emit(from, joined.length);
    para = [];
  };
  for (const p of parts) {
    if (p.text == null) flush();
    else para.push({ line: p.line, text: p.text });
  }
  flush();
  return out;
}

/** All documented statements of the snapshot (docs + non-test source comments), cached per context. */
export function docStatements(ctx: KnowledgeContext): DocStatement[] {
  // keyed by the analysis bundle: a revision's (redacted) content does not change between requests
  const hit = statementCache.get(ctx.bundle);
  if (hit) return hit;
  const out: DocStatement[] = [];
  const files = ctx.bundle.inventory.filter((f) => f.status !== 'excluded' && f.fileClass !== 'test' && (isDocFile(f) || f.fileClass === 'source'));
  for (const f of files.slice(0, 400)) {
    const lines = fileLines(ctx, f.path);
    if (!lines || lines.length > 6000) continue;
    const parts = isDocFile(f) ? docLines(lines) : commentLines(lines, f.path);
    out.push(...sentences(parts, f.path, isDocFile(f) ? 'doc' : 'comment'));
  }
  statementCache.set(ctx.bundle, out);
  return out;
}

/** A negation word directly governs one of the term's words ("no reranking step", "NO semantic understanding"). */
export function negates(st: DocStatement, term: string): boolean {
  const ws = words(st.text.replace(/\bif not exists\b/gi, ' ')); // an SQL phrase, not a negation
  const targets = expandTerm(term).map(termStems).filter((x) => x.length);
  for (let i = 0; i < ws.length; i++) {
    if (!NEGATION_WORDS.has(ws[i])) continue;
    const window = ws.slice(i + 1, i + 6).map(stem);
    if (targets.some((tg) => tg.every((s) => window.some((w) => w === s || (s.length >= 5 && w.startsWith(s)))))) return true;
  }
  return false;
}

export interface FoundStatement extends DocStatement {
  negation: boolean;
  caveat: boolean;
  reason: boolean;
  hits: number;
}

/**
 * Documented statements mentioning the subject terms, most useful first: statements that negate a
 * term, then caveats, then plain mentions; within each, more matching terms first.
 */
export function findStatements(ctx: KnowledgeContext, terms: string[], opts: { paths?: Set<string>; max?: number; source?: DocStatement['source'] } = {}): FoundStatement[] {
  if (!terms.length) return [];
  const out: FoundStatement[] = [];
  for (const st of docStatements(ctx)) {
    if (opts.paths && !opts.paths.has(st.path)) continue;
    if (opts.source && st.source !== opts.source) continue;
    const hits = coverage(st.stems, terms);
    if (!hits) continue;
    out.push({ ...st, hits, negation: terms.some((t) => negates(st, t)), caveat: CAVEAT_RE.test(st.text), reason: REASON_RE.test(st.text) });
  }
  const rank = (s: FoundStatement) => (s.negation ? 0 : s.caveat ? 1 : 2);
  out.sort((a, b) => rank(a) - rank(b) || b.hits - a.hits || (a.source === b.source ? 0 : a.source === 'doc' ? -1 : 1) || a.path.localeCompare(b.path) || a.startLine - b.startLine);
  return out.slice(0, opts.max ?? 6);
}

export function statementRef(ctx: KnowledgeContext, st: { path: string; startLine: number; endLine: number }): SourceRef | null {
  return fileRef(ctx, st.path, st.startLine, st.endLine);
}

/**
 * Documented reason for a technology: a comment/doc paragraph that names the technology and gives a
 * reason ("better-sqlite3 is synchronous ... That keeps the code simple"). Returns the paragraph text.
 */
export function rationaleFor(ctx: KnowledgeContext, names: string[], paths?: Set<string>): { text: string; ref: SourceRef } | null {
  const all = docStatements(ctx);
  // files that use the technology first, then documentation, then other code comments
  const rank = (st: DocStatement) => (paths?.has(st.path) ? 0 : st.source === 'doc' ? 1 : 2);
  const order = all.map((_, i) => i).sort((a, b) => rank(all[a]) - rank(all[b]) || a - b);
  for (const i of order) {
    const st = all[i];
    if (!names.some((n) => hasTerm(st.stems, n))) continue;
    // the reason can be in the same sentence or the next one of the same paragraph ("That keeps ...")
    const nx = all[i + 1];
    const next = nx && nx.path === st.path && nx.startLine - st.endLine <= 1 ? nx : null;
    const withReason = REASON_RE.test(st.text) ? [st] : next && REASON_RE.test(next.text) ? [st, next] : null;
    if (!withReason) continue;
    const ref = fileRef(ctx, st.path, st.startLine, withReason[withReason.length - 1].endLine);
    if (!ref) continue;
    return { text: withReason.map((x) => x.text).join(' '), ref };
  }
  return null;
}

/** Comment block directly above a line (JSDoc, // or # lines), cleaned; null when there is none. */
export function leadingComment(ctx: KnowledgeContext, path: string, line: number, maxLines = 8): { text: string; startLine: number; endLine: number } | null {
  const lines = fileLines(ctx, path);
  if (!lines || line < 2) return null;
  const parts = commentLines(lines, path);
  const byLine = new Map<number, string>();
  for (const p of parts) if (p.text != null) byLine.set(p.line, p.text);
  let end = line - 1;
  while (end >= 1 && !lines[end - 1].trim()) end--;
  if (end < 1 || end < line - 2) return null;
  // a closing "*/" line carries no text but still belongs to the block
  const closesBlock = (ln: number) => /^\*?\/\s*$|^\*\/$/.test(lines[ln - 1].trim());
  if (!byLine.has(end) && !closesBlock(end)) return null;
  let start = end;
  while (start > 1 && line - start < maxLines && (byLine.has(start - 1) || /^\/\*\*?\s*$/.test(lines[start - 2].trim()) || /^\*\s*$/.test(lines[start - 2].trim()))) start--;
  const text = [];
  for (let ln = start; ln <= end; ln++) if (byLine.has(ln)) text.push(byLine.get(ln)!);
  const joined = text.join(' ').replace(/\s+/g, ' ').trim();
  return joined ? { text: joined, startLine: start, endLine: end } : null;
}

// ---------------------------------------------------------------------------
// Contradictions, languages, misc
// ---------------------------------------------------------------------------

export function relevantContradictions(bundle: AnalysisBundle, terms: string[], extra?: RegExp): Contradiction[] {
  return (bundle.coverage?.contradictions ?? []).filter((c) => {
    const hay = stemSet(`${c.id} ${c.claim} ${c.finding}`);
    return (terms.length && mentionsAny(hay, terms)) || (extra ? extra.test(`${c.claim} ${c.finding}`) : false);
  });
}

/** Languages of the given files (from the inventory). */
export function languagesOf(ctx: KnowledgeContext, paths: string[]): Set<string> {
  const inv = derived(ctx).inventory;
  const out = new Set<string>();
  for (const p of paths) {
    const l = inv.get(p)?.language;
    if (l) out.add(l === 'typescript' || l === 'tsx' || l === 'jsx' ? 'javascript' : l);
  }
  return out;
}

const JS_ONLY = /`this`|\barray\.\w+\(|\bPromise\b|\bpromise rejection|\bnode_modules\b|\bnpm\b|\bJSX\b|\bReact\b|\buse(Effect|Memo|State|Callback)\b|\bsetTimeout\b|\bsetInterval\b|\bprocess\.env\b|\bExpress\b|\bJSON\.parse\b|\bprototype|\bJavaScript\b|\bTypeScript\b|\bNode\.js\b|\bdangerouslySetInnerHTML\b/;
const PY_ONLY = /\bPython\b|__init__|\basyncio\b|\btime\.sleep\b|\bpip\b|\bGIL\b|\blist\.pop\b|\bdf\.apply\b|\basync def\b|\bPEP \d+|\bImportError\b|\bpydantic\b/i;

/**
 * Curated general text that names one language's specifics ("Losing `this` ...") only fits code in
 * that language. Text naming both (or neither) fits everything. Unknown languages keep everything.
 */
export function fitsLanguages(text: string, langs: Set<string>): boolean {
  if (!langs.size) return true;
  const js = JS_ONLY.test(text);
  const py = PY_ONLY.test(text);
  if (js && !py) return langs.has('javascript');
  if (py && !js) return langs.has('python');
  return true;
}

/** Symbol label with its name: "createTask({ title, notes, priority })" (signatures are often only the parameter list). */
export function symbolDisplay(s: Pick<SymbolInfo, 'qualifiedName' | 'name' | 'signature'>): string {
  const sig = (s.signature ?? '').trim();
  if (!sig) return s.qualifiedName;
  if (sig.startsWith('(') || sig.startsWith('<')) return `${s.qualifiedName}${sig}`;
  if (sig.includes(s.name)) return sig;
  return `${s.qualifiedName} ${sig}`;
}

/** A source line that opens a database transaction scope (db.transaction(...), BEGIN, with conn:, atomic). */
export const TRANSACTION_RE = /\.transaction\s*\(|\$transaction\s*\(|\bBEGIN(\s+TRANSACTION)?\b|\bwith\s+[\w.]*(conn|connection|session|engine)[\w.]*(\.begin\(\))?\s*:|\btransaction\.atomic\b|\bsession\.begin\s*\(|\.begin_nested\s*\(/;
