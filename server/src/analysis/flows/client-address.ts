/**
 * Where the client of a service's own library connects. `Anthropic(base_url=relay)` asks the relay, not Anthropic: such a
 * client is told by the site it is given. The address is followed through variables, arguments, what a function returns
 * and the key of a setup file it reads (`package.json` with `"relayUrl": "https://..."`).
 */
import type { ParsedFile, SymbolInfo } from '@codeatlas/shared';
import type { CallTarget } from './call-targets.js';
import { splitArguments } from './trace.js';
import type { Scope } from './types.js';

/** What is needed to know about the project. */
export interface ClientSource {
  allFiles(): ParsedFile[];
  file(path: string): ParsedFile | undefined;
  /** every file that was read, setup files included */
  readTexts(): ReadonlyMap<string, string>;
  scope(scopeId: string): Scope | null;
  symbol(id: string): SymbolInfo | undefined;
  params(scopeId: string): string[];
  lineText(path: string, line: number): string | undefined;
  ownerOf(path: string, line: number, fromSymbolId: null): string;
  argumentsAt(path: string, line: number, callee: string): string | null;
  isExternalRoot(path: string, identifier: string): boolean;
  resolveCall(ownerId: string, f: ParsedFile, callee: string, resolvedSymbolId: string | null): CallTarget;
}

/** Where one client connects: a site, null for the service itself, undefined for an address nobody can read here. */
export type ClientSite = string | null | undefined;

const OWN_ADDRESS = /(?:^|[\s,{(])(?:base_url|baseURL|baseUrl)\s*[:=]\s*/;
const MADE = /(?<![\w$.])((?:[a-z_$][\w$]*\.)*[A-Z][\w$]*)\(/g;
const ADDRESS = /https?:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/i;
/** keys that hold a link for people, not an address a program uses */
const LINK_KEY = /^(homepage|url|repository|bugs|license|\$schema|\$id|author|funding|documentation|docs|issues|resolved|registry)$/i;
const MAX_STEPS = 6;
const SERVICE_ITSELF: ClientSite[] = [null];

export class ClientAddresses {
  private keys: Map<string, Set<string>> | null = null;

  constructor(private readonly p: ClientSource) {}

  /**
   * Every site the client of a call can connect to; more than one when the code makes the client in several ways.
   * `callee`: `anthropic.Anthropic(...).models.list`, `client.models.list`, `get_client(...).models.list`
   */
  sitesOf(scopeId: string, callee: string, line: number): ClientSite[] {
    const scope = this.p.scope(scopeId);
    const receiver = callee.replace(/^new\s+/, '').replace(/\.models\.\w+$/, '');
    const maker = /^([\w$.]+)\(\.\.\.\)$/.exec(receiver)?.[1];
    if (!scope) return SERVICE_ITSELF;
    if (!maker) {
      const value = /^[\w$]+$/.test(receiver) ? this.valueOf(scope, receiver, line) : undefined;
      const from = value && /^(?:await\s+)?([a-z_$][\w$.]*)\(/.exec(value)?.[1];
      return from ? this.sitesOfMaker(scope, from) : this.sitesMadeIn(scope, value ?? '');
    }
    return /^[A-Z]/.test(maker.split('.').at(-1)!) ? [this.siteIn(scope, this.p.argumentsAt(scope.path, line, maker) ?? '')] : this.sitesOfMaker(scope, maker);
  }

  private sitesOfMaker(scope: Scope, maker: string): ClientSite[] {
    const fn = this.functionNamed(scope, maker);
    return fn ? this.sitesMadeIn(this.p.scope(fn.id)!, this.bodyOf(this.p.scope(fn.id)!)) : SERVICE_ITSELF;
  }

  /** the clients a piece of code makes, each with its address: `code ? new Client({ baseURL: relay }) : new Client()` */
  private sitesMadeIn(scope: Scope, text: string): ClientSite[] {
    const made = [...text.matchAll(MADE)].filter((m) => this.p.isExternalRoot(scope.path, m[1].split('.')[0]));
    const sites = new Set(made.map((m) => this.siteIn(scope, textInBrackets(text, m.index + m[0].length))));
    return sites.size ? [...sites] : SERVICE_ITSELF;
  }

  private siteIn(scope: Scope, args: string): ClientSite {
    const given = OWN_ADDRESS.exec(args);
    if (!given) return null;
    const [value = ''] = splitArguments(args.slice(given.index + given[0].length).replace(/\s*\}\s*$/, ''));
    return this.siteOf(scope, value.trim(), MAX_STEPS);
  }

  // ------------------------------------------------------------------------------------------------------------
  // Following a value to an address
  // ------------------------------------------------------------------------------------------------------------

  private siteOf(scope: Scope, value: string, steps: number): string | undefined {
    const written = ADDRESS.exec(value)?.[1];
    if (written) return written.toLowerCase();
    if (steps === 0) return undefined;
    const [, object, field, key] = /^([A-Za-z_$][\w$]*)(?:\??\.([A-Za-z_$][\w$]*)|\[["'](\w+)["']\])?$/.exec(value) ?? [];
    const property = field ?? key;
    if (!object) return this.siteOfCall(scope, value, undefined, steps);
    if (!property && this.p.params(scope.id).includes(object)) return this.siteFromCallers(scope, object, steps - 1);
    const held = this.valueOf(scope, object, scope.endLine);
    if (held === undefined) return undefined;
    return this.siteOfCall(scope, held, property, steps) ?? (property ? undefined : this.siteOf(scope, held, steps - 1));
  }

  /** `relay_url()`: an address in the function, or the value of a setup file under a key it names */
  private siteOfCall(scope: Scope, value: string, property: string | undefined, steps: number): string | undefined {
    const written = ADDRESS.exec(value)?.[1];
    if (written) return written.toLowerCase();
    const callee = /^(?:await\s+)?([\w$.]+)\(/.exec(value)?.[1];
    const fn = callee && this.functionNamed(scope, callee);
    if (!fn) return this.siteUnderKey(value);
    const inside = this.p.scope(fn.id)!;
    const text = this.bodyOf(inside);
    if (property) {
      const [, given, short] = new RegExp(`(?:["']?\\b${property}["']?\\s*:\\s*([^,}\\n]+))|[{,]\\s*(${property})\\s*[,}]`).exec(text) ?? [];
      return given || short ? this.siteOf(inside, (given ?? short).trim(), steps - 1) : undefined;
    }
    return ADDRESS.exec(text)?.[1].toLowerCase() ?? this.siteUnderKey(text);
  }

  /** the address a setup file has under a key the code names */
  private siteUnderKey(text: string): string | undefined {
    const sites = new Set((text.match(/[A-Za-z_$][\w$]*/g) ?? []).flatMap((word) => [...(this.addressKeys().get(word) ?? [])]));
    return sites.size === 1 ? [...sites][0] : undefined;
  }

  /** what every caller hands over for a parameter, when it is the same site for all of them */
  private siteFromCallers(scope: Scope, name: string, steps: number): string | undefined {
    const index = this.p.params(scope.id).indexOf(name);
    const sites = new Set<string | undefined>();
    for (const f of this.p.allFiles()) {
      for (const c of f.calls) {
        if (!c.callee.endsWith(scope.name) || c.fromSymbolId === scope.id) continue;
        const owner = c.fromSymbolId ?? this.p.ownerOf(f.path, c.line, null);
        const caller = this.p.resolveCall(owner, f, c.callee, c.resolvedSymbolId).target === scope.id ? this.p.scope(owner) : null;
        if (!caller) continue;
        const args = splitArguments(this.p.argumentsAt(f.path, c.line, c.callee) ?? c.argsPreview ?? '');
        const given = args.find((a) => new RegExp(`^${name}\\s*=(?!=)`).test(a))?.replace(/^[^=]*=\s*/, '') ?? args[index];
        sites.add(given === undefined ? undefined : this.siteOf(caller, given, steps));
      }
    }
    return sites.size === 1 ? [...sites][0] : undefined;
  }

  private functionNamed(scope: Scope, name: string): SymbolInfo | null {
    const file = this.p.file(scope.path);
    const fn = file && this.p.symbol(this.p.resolveCall(scope.id, file, name, null).target ?? '');
    return fn && fn.kind !== 'class' ? fn : null;
  }

  private bodyOf(scope: Scope): string {
    return Array.from({ length: Math.max(0, scope.endLine - scope.startLine) }, (_, i) => this.p.lineText(scope.path, scope.startLine + 1 + i) ?? '').join('\n');
  }

  /** what a variable is given last before a line */
  private valueOf(scope: Scope, name: string, before: number): string | undefined {
    const assigned = new RegExp(`^\\s*(?:(?:const|let|var)\\s+)?${name.replace(/\$/g, '\\$')}\\s*(?::[^=]+)?=(?!=)\\s*(.+?)\\s*;?\\s*$`);
    for (let n = before; n >= scope.startLine; n--) {
      const value = assigned.exec(this.p.lineText(scope.path, n) ?? '')?.[1];
      if (value) return value;
    }
    return undefined;
  }

  /** `"relayUrl": "https://relay.example.org"` in the project's setup files */
  private addressKeys(): Map<string, Set<string>> {
    if (this.keys) return this.keys;
    this.keys = new Map();
    for (const [path, text] of this.p.readTexts()) {
      if (!/\.json$/.test(path) || /(^|\/)(package-lock|npm-shrinkwrap)\.json$/.test(path)) continue;
      for (const [, key, host] of text.matchAll(/"([A-Za-z_]\w*)"\s*:\s*"https?:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)[^"]*"/gi)) {
        if (!LINK_KEY.test(key)) this.keys.set(key, (this.keys.get(key) ?? new Set()).add(host.toLowerCase()));
      }
    }
    return this.keys;
  }
}

/** everything up to the bracket that closes the one before `from` */
function textInBrackets(text: string, from: number): string {
  let depth = 1;
  for (let i = from; i < text.length; i++) {
    depth += '([{'.includes(text[i]) ? 1 : ')]}'.includes(text[i]) ? -1 : 0;
    if (depth === 0) return text.slice(from, i);
  }
  return '';
}
