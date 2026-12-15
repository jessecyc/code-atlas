/**
 * Offline explanation of a selected code range (FR-15): overlapping symbols and their signatures,
 * calls, data access, error handling, environment variables, and which architecture nodes / flows
 * reference the lines. The 'line-by-line' variant groups the range into statement blocks and
 * describes each from parser facts (repo-fact) and recognisable patterns (inference).
 * Source is never rewritten or invented; excluded/unavailable files are reported, never shown.
 */
import type { AnswerBlock, ArchNode, CodeAnnotation, Depth, SourceRef, SymbolInfo } from '@codeatlas/shared';
import type { KnowledgeContext } from './types.js';
import { derived, fileLines, fileRef, symbolRef, symbolsInRange } from './graph.js';
import { lib, queries } from './safe.js';
import { conceptBlocks, conceptName, prerequisiteOrder } from './concepts.js';
import { commentText, describeGroup, findEnvVars, findTimeoutRetry, groupStatements, statementGroups, TRY_RE } from './patterns.js';
import { fitsLanguages, languagesOf, symbolDisplay } from './evidence.js';
import { type ComposeOptions, type Composed, titleFor } from './offline-node.js';
import { blk, bullets, code, dedupeJumps, esc, fact, general, illustrative, inference, joinList, loc, plural, unknown, type Jump } from './util.js';

const MAX_LINE_BY_LINE = 200;
const MAX_GROUPS = 30;

export interface CodeRange {
  path: string;
  startLine: number;
  endLine: number;
}

interface CodeFacts {
  path: string;
  start: number;
  end: number;
  lines: string[];
  rangeRef: SourceRef;
  syms: SymbolInfo[];
  primary: SymbolInfo | undefined;
  annotations: CodeAnnotation[];
  owner: ArchNode | undefined;
  envs: { name: string; line: number }[];
  errorLines: number[];
}

function overlaps(a: { startLine: number; endLine: number }, s: number, e: number): boolean {
  return a.startLine <= e && a.endLine >= s;
}

function ownerNode(ctx: KnowledgeContext, path: string): ArchNode | undefined {
  const d = derived(ctx);
  const fileNode = d.fileNodeByPath.get(path);
  const inv = d.inventory.get(path);
  if (inv?.mappedNodeId) {
    const n = d.nodeById.get(inv.mappedNodeId);
    if (n) return n;
  }
  if (fileNode?.parentId) return d.nodeById.get(fileNode.parentId) ?? fileNode;
  return fileNode ?? ctx.bundle.nodes.find((n) => n.level === 'A2' && n.files.includes(path));
}

function unavailable(ctx: KnowledgeContext, range: CodeRange, opts: ComposeOptions): Composed | null {
  const file = derived(ctx).inventory.get(range.path);
  const title = titleFor(range.path, opts.depth, opts.variant);
  if (!file) {
    return {
      title,
      blocks: [unknown(`The file ${code(range.path, 140)} is not part of this snapshot (revision ${esc(ctx.revisionId, 40)}). The reference may be stale.`)],
      jumps: [{ label: 'Open the coverage report', target: { type: 'coverage' } }],
      prerequisites: [],
    };
  }
  if (file.status === 'excluded') {
    return {
      title,
      blocks: [
        unknown(
          `${code(range.path, 140)} was excluded from analysis${file.reason ? ` (${esc(file.reason, 120)})` : ''}. Excluded and redacted content is never shown or explained.`,
        ),
      ],
      jumps: [{ label: 'See what was excluded', target: { type: 'coverage', section: 'excluded' } }],
      prerequisites: [],
    };
  }
  if (!fileLines(ctx, range.path)) {
    return {
      title,
      blocks: [unknown(`The content of ${code(range.path, 140)} is not available (${file.status}${file.reason ? `: ${esc(file.reason, 120)}` : ''}).`)],
      jumps: [{ label: 'Open the coverage report', target: { type: 'coverage' } }],
      prerequisites: [],
    };
  }
  return null;
}

function gather(ctx: KnowledgeContext, range: CodeRange): CodeFacts {
  const lines = fileLines(ctx, range.path) ?? [];
  const start = Math.min(Math.max(1, Math.floor(range.startLine || 1)), Math.max(1, lines.length));
  const end = Math.min(Math.max(start, Math.floor(range.endLine || start)), Math.max(1, lines.length));
  const syms = symbolsInRange(ctx, range.path, start, end);
  const containing = syms.filter((s) => s.startLine <= start && s.endLine >= end).sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine));
  const primary = containing[0] ?? syms.filter((s) => !s.parentId)[0] ?? syms[0];
  const slice = lines.slice(start - 1, end);
  const errorLines: number[] = [];
  slice.forEach((l, i) => {
    const t = l.trim();
    if (!t.startsWith('//') && !t.startsWith('#') && TRY_RE.test(l)) errorLines.push(start + i);
  });
  return {
    path: range.path,
    start,
    end,
    lines,
    rangeRef: fileRef(ctx, range.path, start, end) ?? { revisionId: ctx.revisionId, path: range.path, startLine: start, endLine: end, kind: 'code' },
    syms,
    primary,
    annotations: queries.annotations(ctx, range.path).filter((a) => overlaps(a, start, end)),
    owner: ownerNode(ctx, range.path),
    envs: findEnvVars(slice, start),
    errorLines,
  };
}

function annRef(ctx: KnowledgeContext, path: string, a: CodeAnnotation): SourceRef | null {
  return fileRef(ctx, path, a.startLine, a.endLine);
}

function symLabel(s: SymbolInfo): string {
  return `${code(symbolDisplay(s), 140)} (${s.kind}${s.isAsync ? ', async' : ''}${s.exported ? ', exported' : ''})`;
}

const KIND_PLAIN: Record<string, string> = {
  function: 'a named set of instructions that does one job when called',
  method: 'an action that belongs to a class',
  class: 'a blueprint bundling data with the actions that work on it',
  component: 'a reusable piece of user interface',
  'route-handler': 'the code that answers one kind of web request',
  variable: 'a named value',
  constant: 'a named value that does not change',
  interface: 'a description of the shape some data must have',
  type: 'a description of the shape some data must have',
  module: 'the file-level code that runs when the file is loaded',
};

function codeConceptIds(ctx: KnowledgeContext, f: CodeFacts): string[] {
  const ids: string[] = [];
  for (const a of f.annotations) {
    if (a.target.type === 'concept') ids.push(a.target.conceptId);
    if (a.kind === 'route') ids.push('concept:rest-api', 'concept:http');
    if (a.kind === 'data-access') ids.push('concept:sql', 'concept:relational-databases');
    if (a.kind === 'http-call') ids.push('concept:fetch-and-ajax', 'concept:http');
    if (a.kind === 'ai-call') ids.push('concept:large-language-models');
  }
  if (f.syms.some((s) => s.isAsync)) ids.push('concept:asynchronous-programming');
  if (f.syms.some((s) => s.kind === 'class' || s.kind === 'method')) ids.push('concept:classes-and-objects');
  if (f.errorLines.length) ids.push('concept:error-handling');
  if (f.envs.length) ids.push('concept:configuration-and-environment');
  if (f.syms.some((s) => s.kind === 'function' || s.kind === 'route-handler')) ids.push('concept:functions-and-call-stack');
  if (f.owner) ids.push(...f.owner.concepts);
  return [...new Set(ids)].filter((id) => lib.concept(id));
}

// ---------------------------------------------------------------------------

function d0(ctx: KnowledgeContext, f: CodeFacts): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  const where = f.primary
    ? `belong to ${code(f.primary.qualifiedName, 80)} — ${KIND_PLAIN[f.primary.kind] ?? 'a piece of code'}`
    : 'are file-level code (not inside a named function or class)';
  out.push(fact(`These lines (${loc(f.rangeRef)}) ${where}${f.owner ? `, part of **${esc(f.owner.name)}**` : ''}.`, [f.rangeRef]));
  if (f.primary?.doc) {
    out.push({ type: 'documented', text: `The code's own comment says: “${esc(f.primary.doc, 300)}”`, refs: [symbolRef(ctx, f.primary)!].filter(Boolean) });
  }
  const flows = f.annotations.filter((a) => a.kind === 'flow-step' || a.kind === 'route');
  if (flows.length) {
    out.push(fact(`It matters when: ${joinList(flows.map((a) => `“${esc(a.label, 80)}”`), 3)}.`, flows.map((a) => annRef(ctx, f.path, a))));
  }
  if (f.primary && (f.primary.kind === 'function' || f.primary.kind === 'method' || f.primary.kind === 'route-handler')) {
    out.push(illustrative('Analogy: a function is like a recipe step — it takes ingredients (inputs), follows its instructions and hands back a result.'));
  }
  return out;
}

function d1(ctx: KnowledgeContext, f: CodeFacts): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  if (f.owner) {
    out.push(fact(`This file belongs to **${esc(f.owner.name)}** (${f.owner.kind}, ${f.owner.level}): ${esc(f.owner.summary, 240)}`, [f.rangeRef, ...f.owner.evidence.refs.slice(0, 1)]));
  }
  if (f.annotations.length) {
    const byKind = new Map<string, CodeAnnotation[]>();
    for (const a of f.annotations) byKind.set(a.kind, [...(byKind.get(a.kind) ?? []), a]);
    const label: Record<string, string> = {
      node: 'Architecture nodes',
      'flow-step': 'Flow steps',
      'entry-point': 'Entry points',
      route: 'Routes',
      concept: 'Concepts',
      'data-access': 'Data access',
      'http-call': 'HTTP calls',
      'ai-call': 'AI calls',
    };
    const lines = [...byKind.entries()].map(([k, list]) => `${label[k] ?? k}: ${joinList([...new Set(list.map((a) => esc(a.label, 80)))], 4)}`);
    out.push(fact(`These lines are referenced by:\n\n${bullets(lines, 8)}`, f.annotations.map((a) => annRef(ctx, f.path, a))));
  } else {
    out.push(unknown('No architecture node, flow step or route references these exact lines in the analysis.'));
  }
  return out;
}

function d2(ctx: KnowledgeContext, f: CodeFacts): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  const d = derived(ctx);
  if (f.syms.length) {
    out.push(
      fact(
        `Symbols in this range:\n\n${bullets(f.syms.map((s) => `${symLabel(s)} — ${loc(s)}${s.doc ? `: ${esc(s.doc, 120)}` : ''}`), 8)}`,
        f.syms.map((s) => symbolRef(ctx, s)),
      ),
    );
  } else {
    out.push(unknown('The parser recorded no symbol definitions overlapping this range.'));
  }
  const callees = [...new Set(f.syms.flatMap((s) => s.calls))].map((id) => d.symbolById.get(id)).filter((s): s is SymbolInfo => Boolean(s));
  if (callees.length) {
    out.push(fact(`Calls made (resolved): ${joinList(callees.map((s) => `${code(s.qualifiedName, 70)} (${loc(s)})`), 6)}.`, callees.slice(0, 6).map((s) => symbolRef(ctx, s))));
  }
  const unresolved = [...new Set(f.syms.flatMap((s) => s.unresolvedCalls))];
  if (unresolved.length) {
    out.push(unknown(`Calls the analysis could not resolve: ${joinList(unresolved.map((u) => code(u, 60)), 6)}. What they do is not determined from this snapshot.`, [f.rangeRef]));
  }
  const io = f.annotations.filter((a) => a.kind === 'data-access' || a.kind === 'http-call' || a.kind === 'ai-call');
  if (io.length) {
    out.push(fact(`Side effects found by the analysis:\n\n${bullets(io.map((a) => `${a.kind}: ${esc(a.label, 120)} (lines ${a.startLine}–${a.endLine})`), 8)}`, io.map((a) => annRef(ctx, f.path, a))));
  }
  if (f.envs.length) {
    out.push(
      inference(
        `Reads environment variables (pattern match on the source text): ${joinList([...new Set(f.envs.map((e) => code(e.name, 60)))], 6)}.`,
        f.envs.slice(0, 4).map((e) => fileRef(ctx, f.path, e.line, e.line)),
      ),
    );
  }
  if (f.primary) {
    const detail = queries.symbolDetail(ctx, f.primary.id);
    if (detail?.callers.length) {
      out.push(fact(`Called by: ${joinList(detail.callers.map((s) => `${code(s.qualifiedName, 70)} (${loc(s)})`), 5)}.`, detail.callers.slice(0, 5).map((s) => symbolRef(ctx, s))));
    }
  }
  return out;
}

/**
 * Describe [start, end] group by group. `fine` (line-by-line) splits function bodies into individual
 * statements and quotes short comments; otherwise blank-line separated blocks are described.
 */
function lineGroups(ctx: KnowledgeContext, f: CodeFacts, maxLines: number, maxGroups: number, fine = false): { blocks: AnswerBlock[]; truncatedAt: number | null } {
  const end = Math.min(f.end, f.start + maxLines - 1);
  const starts = new Set(f.syms.map((s) => s.startLine).filter((l) => l >= f.start && l <= end));
  const groups = (fine ? statementGroups(f.lines, f.start, end, starts) : groupStatements(f.lines, f.start, end, starts).map((g) => ({ ...g, comment: false }))).slice(0, maxGroups);
  const blocks: AnswerBlock[] = [];
  for (const g of groups) {
    const ref = fileRef(ctx, f.path, g.start, g.end);
    const range = g.end > g.start ? `Lines ${g.start}–${g.end}` : `Line ${g.start}`;
    if (g.comment) {
      // the repository's own comment says what the next lines do: quote it (it is documentation, not code)
      const text = commentText(f.lines.slice(g.start - 1, g.end));
      blocks.push(text ? blk('documented', `${range} — comment in the source (not executed): “${esc(text, 400)}”`, ref ? [ref] : []) : unknown(`${range}: empty comment.`, ref ? [ref] : []));
      continue;
    }
    const defs = f.syms.filter((s) => s.startLine >= g.start && s.startLine <= g.end);
    const feats = describeGroup(f.lines.slice(g.start - 1, g.end), (s) => code(s, 60));
    if (defs.length) {
      blocks.push(fact(`${range}: defines ${joinList(defs.map(symLabel), 3)}${defs[0].doc ? ` — documented as “${esc(defs[0].doc.replace(/\.\s*$/, ''), 120)}”` : ''}.`, [ref]));
      if (feats.length > 1) blocks.push(inference(`${range} (pattern-based reading): ${feats.slice(0, 3).join('; ')}.`, [ref]));
    } else if (feats.length) {
      blocks.push(inference(`${range} (pattern-based reading): ${feats.join('; ')}.`, [ref]));
    } else {
      blocks.push(unknown(`${range}: no recognisable pattern; read the source directly.`, ref ? [ref] : []));
    }
  }
  const lastGroupEnd = groups.length ? groups[groups.length - 1].end : end;
  const truncatedAt = end < f.end || lastGroupEnd < end ? Math.min(end, lastGroupEnd) : null;
  return { blocks, truncatedAt };
}

function d3(ctx: KnowledgeContext, f: CodeFacts): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  const steps = f.annotations.filter((a) => a.kind === 'flow-step');
  if (steps.length) {
    out.push(fact(`Flow steps executed in these lines:\n\n${bullets(steps.map((a) => `${esc(a.label, 120)} (lines ${a.startLine}–${a.endLine})`), 6)}`, steps.map((a) => annRef(ctx, f.path, a))));
  }
  const { blocks } = lineGroups(ctx, f, 80, 8);
  out.push(general('Control flow, block by block (definitions come from the parser; other descriptions are pattern-based inferences):'));
  out.push(...blocks);
  if (f.errorLines.length) {
    out.push(inference(`Error handling appears at ${joinList(f.errorLines.slice(0, 4).map((l) => `line ${l}`), 4)} (pattern check).`, f.errorLines.slice(0, 4).map((l) => fileRef(ctx, f.path, l, l))));
  } else {
    out.push(unknown('No error-handling construct (try/catch/except) appears in this range; errors would propagate to the caller unless handled elsewhere.'));
  }
  return out;
}

function d4(ctx: KnowledgeContext, f: CodeFacts): { blocks: AnswerBlock[]; prerequisites: string[] } {
  const ids = codeConceptIds(ctx, f).slice(0, 4);
  if (!ids.length) return { blocks: [unknown('No concept from the library is linked to these lines.')], prerequisites: [] };
  const blocks = ids.flatMap((id) => conceptBlocks(lib.concept(id)!, 4, 550));
  const { ordered, known } = prerequisiteOrder(ids, ctx.mastery);
  const prereqs = ordered.filter((id) => !ids.includes(id));
  if (prereqs.length) {
    blocks.push(
      general(
        `Foundations behind this code (study in order): ${joinList(prereqs.map((id) => `**${esc(conceptName(id))}**`), 6)}.${known.length ? ` Already practiced: ${joinList(known.map((id) => esc(conceptName(id))), 4)}.` : ''}`,
      ),
    );
  }
  return { blocks, prerequisites: prereqs.slice(0, 8) };
}

function d5(ctx: KnowledgeContext, f: CodeFacts): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  const unresolved = [...new Set(f.syms.flatMap((s) => s.unresolvedCalls))];
  if (unresolved.length) {
    out.push(unknown(`${plural(unresolved.length, 'unresolved call')} (${joinList(unresolved.slice(0, 4).map((u) => code(u, 50)), 4)}) limit how much of this code's behaviour can be verified statically.`, [f.rangeRef]));
  }
  const io = f.annotations.filter((a) => a.kind === 'data-access' || a.kind === 'http-call' || a.kind === 'ai-call');
  if (io.length && !f.errorLines.length) {
    out.push(inference(`This range performs ${joinList([...new Set(io.map((a) => a.kind))], 3)} but contains no try/catch/except (pattern check): a failure there propagates to the caller.`, io.map((a) => annRef(ctx, f.path, a))));
  }
  const remote = f.annotations.filter((a) => a.kind === 'http-call' || a.kind === 'ai-call');
  if (remote.length) {
    const hits = findTimeoutRetry(f.lines.slice(f.start - 1, f.end), f.start);
    out.push(
      hits.length
        ? inference(`Possible timeout/retry handling: ${joinList(hits.slice(0, 3).map((h) => `${code(h.keyword, 30)} at line ${h.line}`), 3)} (pattern match).`, hits.slice(0, 3).map((h) => fileRef(ctx, f.path, h.line, h.line)))
        : inference('No timeout or retry handling appears around the remote call(s) in this range (pattern check).', remote.map((a) => annRef(ctx, f.path, a))),
    );
  }
  if (f.primary) {
    const detail = queries.symbolDetail(ctx, f.primary.id);
    const callers = detail?.callers ?? [];
    out.push(
      callers.length
        ? fact(`Changing ${code(f.primary.qualifiedName, 70)} affects ${plural(callers.length, 'direct caller')}: ${joinList(callers.map((s) => code(s.qualifiedName, 60)), 5)}.`, callers.slice(0, 5).map((s) => symbolRef(ctx, s)))
        : inference(`No static callers of ${code(f.primary.qualifiedName, 70)} were found; it may be an entry point, exported for others, or called dynamically.`, [f.rangeRef]),
    );
  }
  const tests = f.owner?.tests ?? [];
  out.push(
    tests.length
      ? fact(`Tests linked to the surrounding component: ${joinList(tests.map((t) => code(t, 80)), 4)}.`, tests.slice(0, 4).map((t) => fileRef(ctx, t)))
      : unknown('No test was linked to this code by the analysis.'),
  );
  const langs = languagesOf(ctx, [f.path]);
  for (const id of codeConceptIds(ctx, f).slice(0, 2)) {
    const c = lib.concept(id)!;
    const items = [...c.failureModes.slice(0, 3), ...c.tradeoffs.slice(0, 3)].filter((t) => fitsLanguages(t, langs)).slice(0, 4);
    if (items.length) {
      out.push(general(`**${c.name}** — general pitfalls (not observed in this repository):\n\n${bullets(items, 4)}`));
    }
  }
  return out;
}

function lineByLine(ctx: KnowledgeContext, f: CodeFacts): AnswerBlock[] {
  const out: AnswerBlock[] = [
    general(
      'Line-by-line reading, statement by statement. Definitions come from parser facts (shown as repository facts), comments are quoted as the repository\'s own documentation, and other statements are described from recognisable code patterns (shown as inference — a pattern match, not a full semantic analysis). The source itself is not rewritten.',
    ),
  ];
  const { blocks, truncatedAt } = lineGroups(ctx, f, MAX_LINE_BY_LINE, MAX_GROUPS, true);
  out.push(...blocks);
  if (truncatedAt != null && truncatedAt < f.end) {
    out.push(unknown(`Only lines ${f.start}–${truncatedAt} are described. Select a smaller range (up to ${MAX_LINE_BY_LINE} lines) to walk through the rest.`));
  }
  return out;
}

export function composeCodeExplanation(ctx: KnowledgeContext, range: CodeRange, opts: ComposeOptions): Composed {
  const blocked = unavailable(ctx, range, opts);
  if (blocked) return blocked;
  const f = gather(ctx, range);
  let blocks: AnswerBlock[];
  let prerequisites: string[] = [];
  if (opts.variant === 'line-by-line') {
    blocks = lineByLine(ctx, f);
  } else {
    switch (opts.depth) {
      case 0:
        blocks = d0(ctx, f);
        break;
      case 1:
        blocks = [...d0(ctx, f).slice(0, 1), ...d1(ctx, f)];
        break;
      case 2:
        blocks = d2(ctx, f);
        break;
      case 3:
        blocks = d3(ctx, f);
        break;
      case 4: {
        const r = d4(ctx, f);
        blocks = r.blocks;
        prerequisites = r.prerequisites;
        break;
      }
      default:
        blocks = d5(ctx, f);
    }
    if (opts.variant === 'concrete' && f.primary) {
      blocks.unshift(fact(`Concretely: ${symLabel(f.primary)} spans ${loc(symbolRef(ctx, f.primary) ?? f.rangeRef)}.`, [symbolRef(ctx, f.primary)]));
    }
    if (opts.variant === 'math') {
      const math = codeConceptIds(ctx, f)
        .map((id) => lib.concept(id)!)
        .filter((c) => c.category === 'math' || c.category === 'statistics');
      blocks = math.length
        ? math.flatMap((c) => conceptBlocks(c, opts.depth >= 4 ? opts.depth : 4, 800))
        : [unknown('No mathematical or statistical concept is linked to these lines.')];
    }
    if (opts.variant === 'shorter') blocks = blocks.slice(0, 3);
  }
  if (!blocks.length) blocks = [unknown('Nothing could be determined about these lines from this snapshot.')];
  if (f.start !== range.startLine || f.end !== range.endLine) {
    blocks.unshift(
      unknown(
        `The requested lines ${range.startLine}–${range.endLine} do not all exist in this revision (${code(f.path, 120)} has ${plural(f.lines.length, 'line')}); the reference may be stale. Explaining lines ${f.start}–${f.end} instead.`,
      ),
    );
  }
  if (!prerequisites.length) prerequisites = prerequisiteOrder(codeConceptIds(ctx, f), ctx.mastery).ordered.slice(0, 6);

  const jumps: Jump[] = [{ label: `Open ${f.path} ${f.start}–${f.end}`, target: { type: 'code', path: f.path, startLine: f.start, endLine: f.end } }];
  if (f.owner) jumps.push({ label: `Show ${f.owner.name} on the map`, target: { type: 'node', nodeId: f.owner.id } });
  for (const a of f.annotations.slice(0, 6)) jumps.push({ label: a.label, target: a.target });
  const where = f.end > f.start ? `${f.path}:${f.start}-${f.end}` : `${f.path}:${f.start}`;
  return {
    title: titleFor(f.primary ? `${f.primary.qualifiedName} (${where})` : where, opts.depth, opts.variant),
    blocks,
    jumps: dedupeJumps(jumps, 10),
    prerequisites,
  };
}
