/**
 * Error-path reasoning over mapped flows (FR-09/FR-16): which steps run when a step fails, which
 * handler catches an exception thrown deeper in the call chain, and what is skipped on that path.
 * Transitions are repository facts from the flow mapping; "an exception thrown here reaches this
 * handler" is an inference from the static structure and callers label it so.
 */
import type { Flow, FlowStep, FlowTransition } from '@codeatlas/shared';
import type { KnowledgeContext } from './types.js';
import { enclosingSymbol, fileLines, fileRef } from './graph.js';
import { TRANSACTION_RE } from './evidence.js';

export interface ChainLink {
  step: FlowStep;
  /** transition taken to leave this step (absent on the last link) */
  via?: FlowTransition;
  /** other transitions of this step that the chain did not take */
  alternatives: FlowTransition[];
}

function byId(flow: Flow): Map<string, FlowStep> {
  return new Map(flow.steps.map((s) => [s.id, s]));
}

/** 1-based position of a step among the flow's top-level (non-sub) steps, in display order. */
export function stepOrdinal(flow: Flow, step: FlowStep): number {
  const top = flow.steps.filter((s) => !s.isSubstep).sort((a, b) => a.index - b.index);
  const pos = top.findIndex((s) => s.id === step.id);
  if (pos >= 0) return pos + 1;
  // a sub-step: number of its parent (or the nearest preceding top-level step)
  const parent = flow.steps.find((s) => s.substeps.includes(step.id));
  if (parent) return stepOrdinal(flow, parent);
  return top.filter((s) => s.index < step.index).length || 1;
}

export function topLevelStepCount(flow: Flow): number {
  return flow.steps.filter((s) => !s.isSubstep).length;
}

const CATCH_RE = /\bcatch\b|\bexcept\b|handle the error|error handler|rescue/i;

function describeTarget(flow: Flow, t: FlowTransition): string {
  return `${t.condition ?? ''} ${byId(flow).get(t.stepId)?.title ?? ''}`;
}

function choose(flow: Flow, step: FlowStep, prefer?: RegExp, avoid?: RegExp): FlowTransition | undefined {
  const next = step.next;
  if (!next.length) return undefined;
  if (prefer) {
    const p = next.find((t) => prefer.test(describeTarget(flow, t)));
    if (p) return p;
  }
  const allowed = avoid ? next.filter((t) => !avoid.test(describeTarget(flow, t))) : next;
  const pool = allowed.length ? allowed : next;
  return pool.find((t) => t.kind === 'error') ?? pool.find((t) => t.kind === 'normal') ?? pool[0];
}

/** Follow transitions from `start` (inclusive) until a terminal step, a loop or `max` steps. */
export function followChain(flow: Flow, start: FlowStep, opts: { prefer?: RegExp; avoid?: RegExp; max?: number } = {}): ChainLink[] {
  const ids = byId(flow);
  const out: ChainLink[] = [];
  const seen = new Set<string>();
  let cur: FlowStep | undefined = start;
  while (cur && !seen.has(cur.id) && out.length < (opts.max ?? 12)) {
    seen.add(cur.id);
    const via = choose(flow, cur, opts.prefer, opts.avoid);
    out.push({ step: cur, via, alternatives: cur.next.filter((t) => t !== via) });
    cur = via ? ids.get(via.stepId) : undefined;
  }
  return out;
}

/**
 * The failure path of a step: the step itself (and up to `hops` following steps on the normal path,
 * e.g. validate -> decision) until one has an error transition, then the steps along the error path.
 * Null when no error transition is mapped near the step.
 */
export function failurePath(flow: Flow, step: FlowStep, opts: { prefer?: RegExp; avoid?: RegExp; hops?: number } = {}): ChainLink[] | null {
  const ids = byId(flow);
  const lead: ChainLink[] = [];
  let cur: FlowStep | undefined = step;
  for (let hop = 0; cur && hop <= (opts.hops ?? 2); hop++) {
    const err = cur.next.find((t) => t.kind === 'error' && (!opts.avoid || !opts.avoid.test(describeTarget(flow, t)))) ?? cur.next.find((t) => t.kind === 'error');
    if (err) {
      lead.push({ step: cur, via: err, alternatives: cur.next.filter((t) => t !== err) });
      const target = ids.get(err.stepId);
      if (!target) return lead;
      return [...lead, ...followChain(flow, target, { prefer: opts.prefer, avoid: opts.avoid })];
    }
    const normal: FlowTransition | undefined = cur.next.find((t) => t.kind === 'normal');
    lead.push({ step: cur, via: normal, alternatives: cur.next.filter((t) => t !== normal) });
    cur = normal ? ids.get(normal.stepId) : undefined;
  }
  return null;
}

/**
 * For a step without its own error branch: the catch-style handler that the flow maps for the code
 * running after it (a later step on the normal path whose error transition leads to a catch block).
 * The returned chain starts at that handler. Callers present it as inference.
 */
export function coveringHandler(flow: Flow, step: FlowStep, opts: { avoid?: RegExp } = {}): { from: FlowStep; chain: ChainLink[] } | null {
  const ids = byId(flow);
  const seen = new Set<string>();
  let cur: FlowStep | undefined = step;
  for (let i = 0; cur && i < 40 && !seen.has(cur.id); i++) {
    seen.add(cur.id);
    const err = cur.next.find((t) => t.kind === 'error' && CATCH_RE.test(ids.get(t.stepId)?.title ?? ''));
    if (err) {
      const handler = ids.get(err.stepId);
      if (handler) return { from: cur, chain: followChain(flow, handler, { avoid: opts.avoid }) };
    }
    const normal: FlowTransition | undefined = cur.next.find((t) => t.kind === 'normal') ?? cur.next.find((t) => t.kind !== 'error');
    cur = normal ? ids.get(normal.stepId) : undefined;
  }
  // no catch reachable on the normal path: any catch-style handler mapped in the flow
  const any = flow.steps.find((s) => s.kind === 'error' && CATCH_RE.test(s.title));
  return any ? { from: step, chain: followChain(flow, any, { avoid: opts.avoid }) } : null;
}

/** Ids of the steps reachable from `start` (inclusive) along any transition. */
export function reachable(flow: Flow, start: FlowStep): Set<string> {
  const ids = byId(flow);
  const out = new Set<string>();
  const queue = [start];
  while (queue.length) {
    const s = queue.shift()!;
    if (out.has(s.id)) continue;
    out.add(s.id);
    for (const t of s.next) {
      const n = ids.get(t.stepId);
      if (n && !out.has(n.id)) queue.push(n);
    }
  }
  return out;
}

const STATUS_RE = /\b(?:status|sendStatus|code)\s*\(\s*(\d{3})\s*\)|status_code\s*=\s*(\d{3})|HTTPException\(\s*(?:status_code\s*=\s*)?(\d{3})|\babort\(\s*(\d{3})|HttpResponse\w*\([^)]*status\s*=\s*(\d{3})/g;

/** HTTP status codes set in the function enclosing a line (pattern match over the source text). */
export function statusCodesNear(ctx: KnowledgeContext, path: string, line: number): { code: string; line: number }[] {
  const lines = fileLines(ctx, path);
  if (!lines) return [];
  const sym = enclosingSymbol(ctx, path, line);
  const from = sym ? sym.startLine : line;
  const to = sym ? sym.endLine : Math.min(lines.length, line + 3);
  const out: { code: string; line: number }[] = [];
  for (let ln = from; ln <= to && out.length < 6; ln++) {
    const text = lines[ln - 1] ?? '';
    if (/^\s*(\/\/|#|\*)/.test(text)) continue;
    STATUS_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = STATUS_RE.exec(text))) {
      const code = m.slice(1).find(Boolean);
      if (code && !out.some((o) => o.code === code && o.line === ln)) out.push({ code, line: ln });
    }
  }
  return out;
}

const RESPONSE_LINE_RE = /\bres\.(?:status|json|send|sendStatus|end)\s*\(|\breply\.(?:code|send|status)\s*\(|\bjsonify\s*\(|\bHTTPException\s*\(|\braise\s+\w+|\breturn\s+(?:Response|JSONResponse|HttpResponse)\w*\s*\(|\bctx\.(?:status|body)\b/;

/** The source line (at or just after a step's ref) that produces a response or raises; short, single line. */
export function responseLine(ctx: KnowledgeContext, step: FlowStep): { text: string; line: number } | null {
  const r = step.ref;
  if (!r?.startLine) return null;
  const lines = fileLines(ctx, r.path);
  if (!lines) return null;
  for (let ln = r.startLine; ln <= Math.min(lines.length, (r.endLine ?? r.startLine) + 2); ln++) {
    const t = (lines[ln - 1] ?? '').trim();
    if (t && RESPONSE_LINE_RE.test(t) && t.length <= 160) return { text: t, line: ln };
  }
  return null;
}

/** Does the step's source line open a database transaction scope (db.transaction(...), BEGIN, with conn:)? */
export function isTransactionStep(ctx: KnowledgeContext, step: FlowStep): boolean {
  const r = step.ref;
  if (!r?.startLine) return false;
  const lines = fileLines(ctx, r.path);
  const text = lines?.[r.startLine - 1] ?? '';
  return TRANSACTION_RE.test(text) || (/\btransaction\b/i.test(step.inputs ?? '') && /\btransaction\b/i.test(text));
}

export function refOfLine(ctx: KnowledgeContext, path: string, line: number) {
  return fileRef(ctx, path, line, line);
}
