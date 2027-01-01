/**
 * What an address may be called. A friendly name needs a reason that can be shown: the name of the function that
 * handles it or does its work, a known action word at its end, or one of a few plain shapes (`GET /notes/:id`).
 * Without one, the address itself is the name; nothing is built from a guess.
 */
import type { DoorLabelSource, EntryPoint } from '@codeatlas/shared';
import type { ParsedFactProvider } from './facts-parsed.js';
import type { Handlers } from './handlers.js';
import { isCatchAll } from './route-table.js';
import { capitalize, splitWords } from './text.js';
import type { CallEvent } from './types.js';

export interface AddressName {
  label: string;
  from: DoorLabelSource;
  /** "named after endSession()" */
  hint: string | null;
}

/** first words of function names that say what is done */
const VERBS = new Set(
  ('add apply archive ask assign build calculate cancel check clear close compare compile complete compute confirm connect convert copy create delete deploy disable dismiss download ' +
    'duplicate edit enable end enqueue evaluate execute explain export fetch find finish generate get grade hide import ingest insert install invite join leave list load lock log login logout ' +
    'mark merge move notify open parse pause pin prepare process publish query read rebuild recompute record refresh regenerate register reject reload remove rename render reorder replace reply ' +
    'rescan reset resolve restart restore resume retry revoke run save schedule search select send set share show sign start stop submit subscribe summarize switch sync toggle train transfer ' +
    'translate trigger undo unlock unsubscribe update upgrade upload upsert validate verify view vote withdraw write activate analyze answer approve').split(' '),
);
/** functions that fetch or prepare something: never the reason why a changing address exists */
const READS = new Set('build calculate check compute fetch find get list load parse prepare query read render resolve search select show validate verify view'.split(' '));
/** how an answer is put together, which is not what somebody asks for */
const INNER_WORK = new Set(['build', 'parse', 'prepare', 'render', 'resolve', 'validate', 'verify']);
/** last part of a POST address that says what it does */
const ACTIONS = new Set(
  ('activate apply approve archive cancel confirm deactivate disable dismiss duplicate enable evaluate export finish generate import install login logout merge pause publish reanalyze rebuild ' +
    'refresh reject reload rename reset restart restore resume retry revoke send share start stop submit subscribe sync undo unsubscribe upload validate verify').split(' '),
);
/** words that end in s and name one thing */
const ONE_THING = new Set(['settings', 'stats', 'statistics', 'news', 'status', 'progress', 'analytics', 'metrics', 'health', 'preferences', 'series', 'lens', 'address', 'details', 'access', 'canvas', 'diagnostics']);
/** last words that describe a state or a choice: "read ready" says nothing */
const NOT_A_THING = /^(ready|readyz|live|livez|alive|ping|health|healthz|status|me|self|all|latest|current|new|next|previous|home|index|root)$/;
const SIGN_IN: Record<string, string> = { login: 'Log in', signin: 'Log in', logout: 'Log out', signout: 'Log out', register: 'Register', signup: 'Sign up' };
const MIN_SHARED = 3;
const MAX_SHARE = 0.1;

const isParameter = (part: string): boolean => /^[:{<[*]/.test(part);
const looksPlural = (word: string): boolean => word.length > 3 && /s$/.test(word) && !/(ss|us|is)$/.test(word) && !ONE_THING.has(word);
const named = (fn: string): string => `named after ${fn}()`;

export class AddressNames {
  /** functions each address calls directly, by entry point */
  private readonly calls = new Map<string, string[]>();
  /** "<server> <function>" -> number of addresses that call it */
  private readonly uses = new Map<string, number>();
  private readonly addresses = new Map<string, number>();
  private words: Set<string> | null = null;

  constructor(
    private readonly p: ParsedFactProvider,
    private readonly handlers: Handlers,
    entryPoints: EntryPoint[],
    private readonly serverOf: (path: string) => string,
  ) {
    for (const ep of entryPoints.filter((e) => e.kind === 'http-route')) {
      const server = serverOf(ep.ref.path);
      const called = this.calledBy(ep);
      this.calls.set(ep.id, called);
      this.addresses.set(server, (this.addresses.get(server) ?? 0) + 1);
      for (const fn of called) this.uses.set(`${server} ${fn}`, (this.uses.get(`${server} ${fn}`) ?? 0) + 1);
    }
  }

  /** null: show the address as it is */
  nameOf(ep: EntryPoint): AddressName | null {
    const method = (ep.method ?? '').toUpperCase();
    const path = ep.route ?? '';
    const parts = path.split('/').filter(Boolean);
    if (!parts.length || path.startsWith('/^') || isCatchAll(path) || /\.\w{2,5}$/.test(path)) return null;
    const written = parts.filter((s) => !isParameter(s) && !/^(api|v\d+)$/i.test(s));
    if (!written.length) return null;
    // Supabase: the address is the name that somebody gave to the function
    if (path.startsWith('/functions/v1/') && parts.length === 3) return { label: sentence(splitWords(parts[2])), from: 'path-action', hint: 'named after the folder of the function' };
    const signIn = method === 'GET' ? undefined : SIGN_IN[parts[parts.length - 1].toLowerCase().replace(/[-_]/g, '')];
    if (signIn) return { label: signIn, from: 'path-action', hint: 'named after the last word of the address' };
    const address = { method, parts, written };
    return this.fromHandler(ep, address) ?? this.fromAction(address) ?? this.fromWork(ep, address) ?? this.fromShape(address);
  }

  // ------------------------------------------------------------------------------------------------------------
  // The four reasons, strongest first
  // ------------------------------------------------------------------------------------------------------------

  /** `def create_note()`: at least two words, a verb first, and more than the words of the address again */
  private fromHandler(ep: EntryPoint, { written }: Address): AddressName | null {
    const fn = this.handlers.route(ep)?.handlerSymbolId;
    const name = fn ? this.p.symbol(fn)?.name : undefined;
    if (!name || !/^[A-Za-z_$][\w$]*$/.test(name)) return null;
    const words = splitWords(name);
    const ofPath = written.flatMap(splitWords);
    const repeats = words.every((w) => ofPath.includes(w) || ofPath.includes(`${w}s`));
    // `update_check` behind /update is the thing and what is done to it, not "update the check"
    const turned = ofPath.includes(words[0]) && words.slice(1).every((w) => VERBS.has(w));
    return words.length > 1 && VERBS.has(words[0]) && !repeats && !turned ? { label: sentence(words), from: 'function-name', hint: named(name) } : null;
  }

  private fromAction({ method, parts, written }: Address): AddressName | null {
    const last = parts[parts.length - 1];
    if (method !== 'POST' || isParameter(last) || written.length < 2 || !ACTIONS.has(last.toLowerCase())) return null;
    const what = splitWords(written[written.length - 2]);
    const one = isParameter(parts[parts.length - 2]) ? this.oneOf(what) : null;
    return { label: sentence([last.toLowerCase(), ...(one ? ['one', ...one] : what)]), from: 'path-action', hint: 'named after the last word of the address' };
  }

  /** The one function that does the work: helpers many addresses share do not count. */
  private fromWork(ep: EntryPoint, { method, parts, written }: Address): AddressName | null {
    const server = this.serverOf(ep.ref.path);
    const limit = Math.max(MIN_SHARED, (this.addresses.get(server) ?? 0) * MAX_SHARE);
    const own = (this.calls.get(ep.id) ?? []).filter((fn) => (this.uses.get(`${server} ${fn}`) ?? 0) <= limit).map((fn) => ({ fn, words: splitWords(fn) }));
    const ofOne = isParameter(parts[parts.length - 1]);
    const acting = own.filter((c) => c.words.length > 1 && VERBS.has(c.words[0]) && !(method === 'GET' && (INNER_WORK.has(c.words[0]) || (ofOne && c.words[0] === 'list'))));
    const lastWords = splitWords(written[written.length - 1]);
    const allWords = written.flatMap(splitWords);
    const sharing = (list: typeof acting, words: string[]) => list.filter((c) => c.words.some((w) => words.some((x) => sameWord(w, x))));
    const changes = acting.filter((c) => !READS.has(c.words[0]));
    // `POST /sessions/{id}/hint` that only calls `get_hint()`: a function named after what is asked of one thing
    const ofOneThing = parts.length > 1 && isParameter(parts[parts.length - 2]) && !ofOne && !looksPlural(lastWords[lastWords.length - 1] ?? '');
    const choices = method === 'GET' ? [sharing(acting, lastWords)] : [sharing(changes, lastWords), sharing(changes, allWords), changes, ofOneThing ? sharing(acting, lastWords) : []];
    const work = choices.find((list) => list.length > 0);
    return work?.length === 1 ? { label: sentence(work[0].words), from: 'function-name', hint: named(work[0].fn) } : null;
  }

  private fromShape({ method, parts, written }: Address): AddressName | null {
    const last = parts[parts.length - 1];
    const what = splitWords(written[written.length - 1]);
    const noun = what[what.length - 1];
    // `/search` and `/export` say what is done, not what is read
    if (!noun || NOT_A_THING.test(noun) || (!isParameter(last) && VERBS.has(noun))) return null;
    const shape = (words: string[]): AddressName => ({ label: sentence(words), from: 'rest-shape', hint: null });
    if (isParameter(last)) {
      const verb = { GET: 'get', DELETE: 'delete', PUT: 'update', PATCH: 'update' }[method];
      if (!verb) return null;
      // `/delete/<int:id>` and `/reset_password/<token>` say what is done themselves
      if (method === 'GET' && VERBS.has(what[0])) return shape(what);
      const by = splitWords(last.replace(/^<\w+:/, '<'));
      const one = this.oneOf(what);
      const isId = by.join('') === (one ?? what).join('') || /^(id|[a-z]{1,3}id|uuid|slug|key|name)$/.test(by.join('')) || by[by.length - 1] === 'id';
      return isId && one ? shape([verb, 'one', ...one]) : method === 'GET' ? shape([verb, ...what, 'by', ...by]) : null;
    }
    if (method === 'GET') {
      if (looksPlural(noun)) return shape(['list', ...what]);
      const before = written.length > 1 ? this.oneOf(splitWords(written[written.length - 2])) : null;
      return shape(['read', ...(before ?? []), ...what]);
    }
    return (method === 'PUT' || method === 'PATCH') && !looksPlural(noun) ? shape(['update', ...what]) : null;
  }

  // ------------------------------------------------------------------------------------------------------------
  // Words
  // ------------------------------------------------------------------------------------------------------------

  /** "aliases" -> "alias", only when the project itself uses that word */
  private oneOf(words: string[]): string[] | null {
    const last = words[words.length - 1] ?? '';
    const forms = [last.replace(/ies$/, 'y'), last.replace(/(s|x|z|ch|sh)es$/, '$1'), looksPlural(last) ? last.slice(0, -1) : last];
    const one = looksPlural(last) ? forms.find((f) => f !== last && this.isOwnWord(f)) : undefined;
    return one ? [...words.slice(0, -1), one] : null;
  }

  private isOwnWord(word: string): boolean {
    if (!this.words) {
      this.words = new Set();
      for (const f of this.p.allFiles()) {
        for (const w of splitWords(f.path.replace(/\.\w+$/, ''))) this.words.add(w);
        for (const s of f.symbols) for (const w of splitWords(s.name)) this.words.add(w);
        for (const r of f.routes) for (const w of splitWords(r.path)) this.words.add(w);
      }
    }
    return this.words.has(word);
  }

  private calledBy(ep: EntryPoint): string[] {
    const start = this.handlers.startOf(ep);
    if (typeof start === 'string') return [];
    const { scope, window } = start;
    const inside = (line: number | null) => !window || (line !== null && line >= window.startLine && line <= window.endLine);
    const calls = (scopeId: string) => this.p.events(scopeId).filter((e): e is CallEvent => e.type === 'call' && (scopeId !== scope.id || inside(e.line)));
    const direct = calls(scope.id);
    // functions written inside the handler, such as `async def work(emit)`, carry its work: look inside
    const given = direct.flatMap((e) => [e.target, ...(e.passes ?? []).map((x) => x.symbolId)]).filter((id): id is string => !!id && (id.startsWith('stored:') || this.p.symbol(id)?.parentId === scope.id));
    const targets = [...direct, ...given.flatMap(calls)].flatMap((e) => (e.target ? [this.p.symbol(e.target)] : []));
    return [...new Set(targets.flatMap((s) => (s && ['function', 'method'].includes(s.kind) && /^[\w$]+$/.test(s.name) ? [s.name] : [])))];
  }
}

interface Address {
  method: string;
  parts: string[];
  /** the fixed parts, without "api" and the version */
  written: string[];
}

/** names of products that are written as one word */
const ONE_WORD: [RegExp, string][] = [
  [/\bgit (hub|lab)\b/g, 'git$1'],
  [/\byou tube\b/g, 'youtube'],
  [/\bopen ai\b/g, 'openai'],
  [/\bpay pal\b/g, 'paypal'],
];
const sentence = (words: string[]): string => capitalize(ONE_WORD.reduce((text, [apart, one]) => text.replace(apart, one), words.join(' ')));
const sameWord = (a: string, b: string): boolean => a === b || `${a}s` === b || a === `${b}s`;
