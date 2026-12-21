/**
 * What a function is certainly called with on one way through the code: after `build_runtime(s, use_configured_llm=False)`
 * the check `if use_configured_llm:` has a known outcome, after `ingest(s, fixture_root=folder / "x")` so has
 * `if fixture_root is not None:`. Nothing is said about a function that is called twice on the way, and nothing about a
 * parameter that gets another value before it is looked at.
 */
import { ClassFamily } from './class-family.js';
import { itemsOf, splitArguments, type TraceItem, type TraceNode } from './trace.js';
import type { FactProvider } from './types.js';

/** `object`: a new object of this class; `something`: a value that is there, whatever it is */
export type KnownValue = 'none' | 'true' | 'false' | 'something' | { text: string } | { object: string };

/** the outcome of a check on this way, null when it is open */
export type OutcomeAt = (node: TraceNode, condition: string, line: number) => boolean | null;

/** a transport that answers every request itself: httpx contacts nobody then */
const STAND_IN = 'MockTransport';
/** `httpx.Client(..., transport=self._transport)` */
const PASSES_TRANSPORT = /\b(?:Async)?Client\([\s\S]{0,800}?\btransport\s*=\s*(?:self\.)?_?transport\b/;

type CallItem = Extract<TraceItem, { kind: 'call' }>;

export class KnownArguments {
  private readonly calledAgain = new Set<TraceNode>();
  private readonly known = new Map<TraceNode, Map<string, KnownValue | undefined>>();
  private readonly family: ClassFamily;

  constructor(private readonly p: FactProvider, private readonly roots: TraceNode[]) {
    this.family = new ClassFamily(p);
    for (const { item } of this.calls()) if (!item.body && item.seen) this.calledAgain.add(item.seen);
  }

  /** a function that is called in two places can be handed something else the second time */
  isCalledAgain(node: TraceNode): boolean {
    return this.calledAgain.has(node);
  }

  /** the value of a parameter where a line of the function looks at it */
  valueOf(node: TraceNode, name: string, line: number): KnownValue | undefined {
    if (!node.parent || !node.call?.target || this.calledAgain.has(node) || !this.p.params(node.scope.id).includes(name)) return undefined;
    if (this.isChanged(node, name, line)) return undefined;
    const values = this.known.get(node) ?? new Map<string, KnownValue | undefined>();
    this.known.set(node, values);
    if (!values.has(name)) {
      const given = this.handedOver(node, name);
      values.set(name, given && this.read(given.node, given.text));
    }
    return values.get(name);
  }

  /**
   * Classes that get an object which answers their requests: `SECClient(s, transport=FixtureTransport(...))` with a
   * class of the project built on httpx.MockTransport.
   */
  answeredByStandIn(outcome: OutcomeAt): Set<string> {
    const found = new Set<string>();
    for (const { item } of this.calls()) {
      const cls = item.target.symbol;
      if (!item.body || cls?.kind !== 'class' || this.calledAgain.has(item.body) || !this.p.params(item.body.scope.id).includes('transport')) continue;
      const given = this.handedOver(item.body, 'transport');
      const object = given && this.objectIn(given.node, given.text, item.ev.line ?? given.node.scope.endLine, outcome);
      if (object && this.isStandIn(object) && PASSES_TRANSPORT.test(this.linesOf(cls.path, cls.startLine, cls.endLine).join('\n'))) found.add(cls.id);
    }
    return found;
  }

  private *calls(): Generator<{ item: CallItem }> {
    for (const root of this.roots) for (const { item } of itemsOf(root)) if (item.kind === 'call') yield { item };
  }

  /** what stands for a parameter at the call, or its default; `node`: where that text is written */
  private handedOver(node: TraceNode, name: string): { node: TraceNode; text: string } | undefined {
    const text = this.p.argumentsAt?.(node.parent!.scope.path, node.callLine ?? 0, node.call!.callee);
    const index = this.p.params(node.scope.id).indexOf(name);
    if (text === null || text === undefined || index < 0) return undefined;
    const args = splitArguments(text);
    if (args.some((a) => /^(\*|\.\.\.)/.test(a))) return undefined;
    const isNamed = (a: string) => /^[A-Za-z_]\w*\s*=(?!=)/.test(a);
    const named = args.find((a) => isNamed(a) && a.slice(0, a.indexOf('=')).trim() === name);
    if (named) return { node: node.parent!, text: named.slice(named.indexOf('=') + 1).trim() };
    if (index < args.length && !args.slice(0, index + 1).some(isNamed)) return { node: node.parent!, text: args[index] };
    const byDefault = defaultOf(node.scope.symbol?.signature, name);
    return byDefault === undefined ? undefined : { node, text: byDefault };
  }

  private read(node: TraceNode, text: string): KnownValue | undefined {
    if (/^(None|null|undefined)$/.test(text)) return 'none';
    if (/^(True|true)$/.test(text)) return 'true';
    if (/^(False|false)$/.test(text)) return 'false';
    const written = /^(["'])([^"'\\]*)\1$/.exec(text);
    if (written) return { text: written[2] };
    const made = /^(?:new\s+)?(?:\w+\.)*([A-Z]\w*)\(.*\)$/s.exec(text)?.[1];
    if (made) return { object: made };
    // a number, a list, a text with values in it, a path that is put together
    if (/^-?\d|^[[{]|^[fbr]?["'`]|\/\s*f?["'][^"']+["']$/.test(text)) return 'something';
    return /^[A-Za-z_$][\w$]*$/.test(text) ? this.valueOf(node, text, node.scope.endLine) : undefined;
  }

  /** the class of the object a text stands for, through one variable of the function */
  private objectIn(node: TraceNode, text: string, line: number, outcome: OutcomeAt): string | null {
    let value: KnownValue | undefined | null = this.read(node, text);
    if (value === undefined && /^[A-Za-z_]\w*$/.test(text)) {
      const checks = (this.p.conditionals?.(node.scope.id) ?? []).filter((c) => c.kind === 'if');
      for (const a of this.assignments(node, text, line)) {
        const around = checks.flatMap((c) => c.arms.flatMap((arm, i) => (a.line >= arm.startLine && a.line <= arm.endLine ? [{ c, i }] : [])));
        const outcomes = around.map(({ c, i }) => (i === 0 ? outcome(node, c.condition, c.line) : null));
        if (outcomes.includes(false)) continue;
        value = outcomes.every(Boolean) ? (this.read(node, a.value) ?? null) : null;
      }
    }
    return typeof value === 'object' && value && 'object' in value ? value.object : null;
  }

  private isStandIn(name: string): boolean {
    if (name === STAND_IN) return true;
    return this.p.symbolsNamed(name).some((s) => s.kind === 'class' && this.family.bases(s).includes(STAND_IN));
  }

  /** given another value before the line, or behind it in a function with a loop that can lead back to the line */
  private isChanged(node: TraceNode, name: string, line: number): boolean {
    const word = name.replace(/\$/g, '\\$');
    const changes = new RegExp(`(?<![\\w$.])${word}\\s*(?::[^=()]+)?(?:[-+*/%|&:]|\\?\\?|\\|\\||&&)?=(?![=>])|\\bfor\\b[^:]*(?<![\\w$.])${word}\\b[^:]*\\bin\\b|\\bas\\s+${word}\\b`);
    const from = this.bodyOf(node);
    const before = this.linesOf(node.scope.path, from, line - 1);
    const last = before.some((l) => /^\s*(?:async\s+)?(?:for|while|do)\b/.test(l)) ? node.scope.endLine : line - 1;
    return this.linesOf(node.scope.path, from, last).some((l) => changes.test(l));
  }

  private assignments(node: TraceNode, name: string, before: number): { line: number; value: string }[] {
    const { path } = node.scope;
    const from = this.bodyOf(node);
    const assigned = new RegExp(`^\\s*(?:(?:const|let|var)\\s+)?${name.replace(/\$/g, '\\$')}\\s*(?::[^=]+)?=(?![=>])\\s*(.*?)\\s*;?\\s*$`);
    return this.linesOf(path, from, before - 1).flatMap((text, i) => {
      const value = assigned.exec(text)?.[1];
      return value === undefined ? [] : [{ line: from + i, value: value.replace(/\s+#.*$/, '') }];
    });
  }

  /** the line behind the parameters, which can stand on lines of their own */
  private bodyOf({ scope }: TraceNode): number {
    let open = 0;
    for (let n = scope.startLine; n <= scope.endLine; n++) {
      for (const ch of this.p.lineText?.(scope.path, n) ?? '') open += '([{'.includes(ch) ? 1 : ')]}'.includes(ch) ? -1 : 0;
      if (open <= 0 || n === scope.startLine && /\{\s*$/.test(this.p.lineText?.(scope.path, n) ?? '')) return n + 1;
    }
    return scope.startLine + 1;
  }

  private linesOf(path: string, from: number, to: number): string[] {
    return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => this.p.lineText?.(path, from + i) ?? '');
  }
}

/** `(settings, *, force: bool=False)`: the text behind the equals sign; undefined when there is none, or the text is cut */
function defaultOf(signature: string | undefined, name: string): string | undefined {
  const inside = signature?.slice(signature.indexOf('(') + 1).replace(/\)\s*(->.*|:.*|=>.*)?$/s, '');
  const own = inside && splitArguments(inside).find((a) => new RegExp(`^${name.replace(/\$/g, '\\$')}\\??\\s*[:=]`).test(a));
  const value = own ? /=(?![=>])\s*([^=]+)$/.exec(own)?.[1].trim() : undefined;
  return value?.includes('…') ? undefined : value;
}
