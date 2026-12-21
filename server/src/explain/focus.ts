/**
 * What the reader is looking at (a part, a file, a function, some lines, a connection, a step), as facts with the line
 * that proves them and the code worth showing to the model. Descriptions written by CodeAtlas are never used.
 */
import { createHash } from 'node:crypto';
import type { ArchEdge, ArchNode, Door, FactRef, Flow, FlowStep, SourceRef, SymbolInfo } from '@codeatlas/shared';
import { authorNotes, entryFiles, filesByRefs, fileVersions, isCode, pageHeadings } from '../ai/slots/files.js';
import { around, boxLine, doorLine, factLine, section, startOf, type Span } from '../ai/slots/material.js';
import type { SlotContext } from '../ai/slots/types.js';
import { getEdgeDetail, type EdgeDetail } from '../analysis/query.js';
import { ext } from '../analysis/query/ext-index.js';
import { projectFacts } from './project-facts.js';

export type Target =
  | { type: 'node'; nodeId: string }
  | { type: 'edge'; edgeId: string }
  | { type: 'flow'; flowId: string; stepId?: string }
  | { type: 'code'; path: string; startLine?: number; endLine?: number };

export interface Focus {
  /** stays the same while the thing exists; selected lines have no other name than their text */
  id: string;
  /** as the reader sees it on the page */
  title: string;
  /** titled lists for factsBlock() */
  facts: string[];
  /** most telling first: the budget may not be enough for all */
  spans: Span[];
  files: string[];
  /** when this changes, a text about it was written from older code */
  writtenFrom: unknown;
}

const MAX = { connections: 24, doors: 20, notes: 40, fileNames: 40, functions: 40, files: 8, refsPerFile: 6, callees: 4, steps: 25 };
/** a longer file is shown by its beginning and the first lines of its functions */
const WHOLE_FILE_LINES = 350;

/** null when this version of the project does not have it, or none of its text */
export function focusOn(ctx: SlotContext, target: Target): Focus | null {
  const { ix } = ctx.scope.entry;
  switch (target.type) {
    case 'node': {
      const node = ix.nodeById.get(target.nodeId);
      return node ? nodeFocus(ctx, node) : null;
    }
    case 'edge': {
      const edge = getEdgeDetail(ix, target.edgeId);
      return edge && edgeFocus(ctx, edge);
    }
    case 'flow': {
      const flow = ix.flowById.get(target.flowId);
      return flow ? flowFocus(ctx, flow, target.stepId) : null;
    }
    case 'code':
      return codeFocus(ctx, target.path, target.startLine, target.endLine);
  }
}

// ------------------------------------------------------------------ an area: some files, or some lines of one file

interface Area {
  files: Set<string>;
  lines: { from: number; to: number } | null;
  /** the area as it is drawn on the map; connections start and end here */
  nodeIds: Set<string>;
}

const placeOf = (ref: SourceRef): FactRef => ({ path: ref.path, line: ref.startLine ?? null, ...(ref.endLine ? { endLine: ref.endLine } : {}) });

function inArea({ files, lines }: Area, ref: FactRef): boolean {
  return files.has(ref.path) && (!lines || (ref.line !== null && ref.line >= lines.from && ref.line <= lines.to));
}

interface Connection {
  edge: ArchEdge;
  /** somebody else uses the area */
  inward: boolean;
}

/**
 * Proven connections that leave the area. One call is drawn between two functions, between their files and between
 * their folders; only the most exact of these is kept.
 */
function connections(ctx: SlotContext, { nodeIds }: Area): Connection[] {
  const { ix } = ctx.scope.entry;
  const x = ext(ix);
  const levelOf = ({ edge, inward }: Connection): string => ix.nodeById.get(inward ? edge.source : edge.target)?.level ?? '';
  const seen = new Set<string>();
  return [...nodeIds]
    .flatMap((id) => [
      ...(x.inEdges.get(id) ?? []).filter((e) => !nodeIds.has(e.source)).map((edge) => ({ edge, inward: true })),
      ...(x.outEdges.get(id) ?? []).filter((e) => !nodeIds.has(e.target)).map((edge) => ({ edge, inward: false })),
    ])
    .filter(({ edge }) => edge.evidence.status === 'source-confirmed')
    .sort((a, b) => levelOf(b).localeCompare(levelOf(a)))
    .filter(({ edge }) => {
      const [first] = edge.evidence.refs;
      const key = `${edge.kind} ${first?.path}:${first?.startLine}`;
      return !seen.has(key) && seen.add(key);
    });
}

function connectionLine(ctx: SlotContext, edge: ArchEdge): string {
  const name = (id: string) => ctx.scope.entry.ix.nodeById.get(id)?.name ?? id;
  return factLine(ctx, `${name(edge.source)} -> ${name(edge.target)} (${edge.kind})`, edge.evidence.refs.map(placeOf));
}

const doorPlaces = (door: Door): FactRef[] =>
  [door.labelRef, ...door.answeredBy.map((a) => a.ref), ...door.effects.map((e) => e.ref)].filter((r): r is FactRef => r !== null);

function doorsIn(ctx: SlotContext, area: Area): Door[] {
  return ctx.insight.doors.filter((d) => d.hidden === null && doorPlaces(d).some((r) => inArea(area, r)));
}

function factsIn(ctx: SlotContext, area: Area): string[] {
  const { services, data, settings } = ctx.insight.facts;
  const at = (text: string, refs: FactRef[]): string[] => {
    const here = refs.filter((r) => inArea(area, r));
    return here.length ? [factLine(ctx, text, here)] : [];
  };
  return [
    section('Connected to', connections(ctx, area).map((c) => connectionLine(ctx, c.edge)), MAX.connections),
    section('What the project can do with it', doorsIn(ctx, area).map((d) => doorLine(ctx, d)), MAX.doors),
    section('Outside services it contacts', services.connects.flatMap((s) => at(s.name, s.proof.map((p) => p.ref)))),
    section('Tables it reads or writes', data.tables.flatMap((t) => at(t.name, [...t.writtenAt, ...t.readAt]))),
    section('Files it saves', data.files.items.flatMap((f) => at(f.place, f.writtenAt)), 15),
    section('Settings it reads', settings.items.flatMap((s) => at(s.name, s.readAt)), 20),
    section('What its files say about themselves', authorNotes(ctx, area.files), MAX.notes),
  ];
}

/** Every place in the area that a fact points at. */
function provenPlaces(ctx: SlotContext, area: Area): FactRef[] {
  const inside = connections(ctx, area).flatMap((c) => c.edge.evidence.refs.map(placeOf));
  return [...doorsIn(ctx, area).flatMap(doorPlaces), ...inside].filter((r) => inArea(area, r));
}

// ------------------------------------------------------------------ parts, files, functions

function nodeFocus(ctx: SlotContext, node: ArchNode): Focus | null {
  const id = `node:${node.id}`;
  if (node.kind === 'system') return wholeProject(ctx, id, node.name);
  const symbol = ext(ctx.scope.entry.ix).symbolById.get(node.id);
  if (symbol) return linesFocus(ctx, { id, title: node.name, path: symbol.path, from: symbol.startLine, to: symbol.endLine });
  if (node.level === 'A3' && node.files.length === 1) return fileFocus(ctx, id, node.files[0]);
  return node.files.length ? partFocus(ctx, id, node) : outsideFocus(ctx, id, node);
}

function wholeProject(ctx: SlotContext, id: string, title: string): Focus {
  const starts = entryFiles(ctx, 6);
  const { readmePath } = ctx.insight.about;
  const files = [...(readmePath ? [readmePath] : []), ...starts];
  return {
    id,
    title,
    facts: projectFacts(ctx),
    spans: starts.flatMap((path) => startOf(ctx, path, 60)),
    files,
    writtenFrom: { files: fileVersions(ctx, files), parts: ctx.insight.map.boxes.map((b) => `${b.id} ${b.title}`).sort() },
  };
}

function partFocus(ctx: SlotContext, id: string, node: ArchNode): Focus {
  const { boxes, arrows } = ctx.insight.map;
  const area: Area = { files: new Set(node.files), lines: null, nodeIds: new Set([node.id]) };
  const box = boxes.find((b) => b.nodeIds.includes(node.id));
  const boxTitle = new Map(boxes.map((b) => [b.id, b.title]));
  const onMap = box ? arrows.filter((a) => a.from === box.id || a.to === box.id) : [];
  const places = provenPlaces(ctx, area);
  const byImportance = [...new Set([...filesByRefs(places), ...largestFirst(ctx, node.files)])].filter((p) => isCode(ctx, p));
  return {
    id,
    title: node.name,
    facts: [
      section('The part to explain', [box ? boxLine(ctx, box) : `- ${node.name}`, `- its files: ${listed(node.files)}`]),
      section('On the map', onMap.map((a) => factLine(ctx, `${boxTitle.get(a.from)} ${a.verb} ${boxTitle.get(a.to)}${a.detail ? ` (${a.detail})` : ''}`, a.proof))),
      section('Headings on its pages', pageHeadings(ctx, area.files)),
      ...factsIn(ctx, area),
    ],
    spans: byImportance.slice(0, MAX.files).flatMap((path) => [
      ...(node.files.length === 1 ? fileSpans(ctx, path) : startOf(ctx, path, 30)),
      ...places.filter((r) => r.path === path).slice(0, MAX.refsPerFile).flatMap((r) => around(r, 2, 14)),
    ]),
    files: node.files,
    writtenFrom: fileVersions(ctx, node.files),
  };
}

/** null for a file that was left closed */
function fileFocus(ctx: SlotContext, id: string, path: string): Focus | null {
  if (!ctx.source.lines(path)) return null;
  const symbols = ext(ctx.scope.entry.ix).symbolsByPath.get(path) ?? [];
  const area: Area = { files: new Set([path]), lines: null, nodeIds: new Set([`file:${path}`, ...symbols.map((s) => s.id)]) };
  return {
    id,
    title: path,
    facts: [
      section('What to explain', [`- the file ${path}`]),
      section('Functions and classes in it', symbols.map((s) => symbolLine(ctx, s)), MAX.functions),
      ...factsIn(ctx, area),
    ],
    spans: [...fileSpans(ctx, path), ...usesOf(ctx, area)],
    files: [path],
    writtenFrom: fileVersions(ctx, [path]),
  };
}

function codeFocus(ctx: SlotContext, path: string, startLine?: number, endLine = startLine): Focus | null {
  if (startLine === undefined || endLine === undefined) return fileFocus(ctx, `code:${path}`, path);
  const focus = linesFocus(ctx, { id: '', title: lineTitle(path, startLine, endLine), path, from: startLine, to: endLine });
  if (!focus.writtenFrom.length) return null;
  const hash = createHash('sha256').update(JSON.stringify(focus.writtenFrom)).digest('hex').slice(0, 16);
  return { ...focus, id: `code:${path}:${hash}` };
}

const lineTitle = (path: string, from: number, to: number): string => `${path}, ${from === to ? `line ${from}` : `lines ${from} to ${to}`}`;

/** One function or some selected lines: they come first, then who uses them and the beginning of what they call. */
function linesFocus(ctx: SlotContext, at: { id: string; title: string; path: string; from: number; to: number }): Focus & { writtenFrom: string[] } {
  const { path, from, to } = at;
  const symbols = ext(ctx.scope.entry.ix).symbolsByPath.get(path) ?? [];
  const inside = symbols.filter((s) => s.startLine >= from && s.endLine <= to);
  const [enclosing] = symbols.filter((s) => s.startLine <= from && s.endLine >= to).sort((a, b) => b.startLine - a.startLine);
  const named = inside.length || !enclosing ? inside : [enclosing];
  const area: Area = { files: new Set([path]), lines: { from, to }, nodeIds: new Set(named.map((s) => s.id)) };
  return {
    id: at.id,
    title: at.title,
    facts: [
      section('What to explain', [factLine(ctx, lineTitle(path, from, to), [{ path, line: from }]), ...named.map((s) => symbolLine(ctx, s))], MAX.functions),
      ...factsIn(ctx, area),
    ],
    spans: [{ path, from, to }, ...usesOf(ctx, area), ...calledBy(ctx, named), ...startOf(ctx, path, 15)],
    files: [path],
    writtenFrom: textOf(ctx, { path, line: from, endLine: to }),
  };
}

function symbolLine(ctx: SlotContext, s: SymbolInfo): string {
  return factLine(ctx, `${s.qualifiedName} in ${s.path}`, [{ path: s.path, line: s.startLine }]);
}

/** The places outside that use the area. */
function usesOf(ctx: SlotContext, area: Area): Span[] {
  return connections(ctx, area)
    .filter((c) => c.inward)
    .flatMap((c) => c.edge.evidence.refs.slice(0, 1).map(placeOf))
    .filter((r) => !inArea(area, r))
    .slice(0, MAX.refsPerFile)
    .flatMap((r) => around(r, 3, 6));
}

/** The beginning of the project's own functions that these call. */
function calledBy(ctx: SlotContext, symbols: SymbolInfo[]): Span[] {
  const x = ext(ctx.scope.entry.ix);
  return [...new Set(symbols.flatMap((s) => s.calls))]
    .flatMap((id) => x.symbolById.get(id) ?? [])
    .slice(0, MAX.callees)
    .map((s) => ({ path: s.path, from: s.startLine, to: Math.min(s.endLine, s.startLine + 24) }));
}

export function fileSpans(ctx: SlotContext, path: string): Span[] {
  const lines = ctx.source.lines(path) ?? [];
  if (!lines.length) return [];
  if (lines.length <= WHOLE_FILE_LINES) return [{ path, from: 1, to: lines[lines.length - 1].line }];
  const symbols = ext(ctx.scope.entry.ix).symbolsByPath.get(path) ?? [];
  return [...startOf(ctx, path, 60), ...symbols.map((s) => ({ path, from: s.startLine, to: Math.min(s.endLine, s.startLine + 11) }))];
}

function largestFirst(ctx: SlotContext, files: string[]): string[] {
  const size = (path: string) => ctx.source.file(path)?.symbolCount ?? 0;
  return [...files].sort((a, b) => size(b) - size(a) || a.localeCompare(b));
}

function listed(files: string[]): string {
  const rest = files.length - MAX.fileNames;
  return `${files.slice(0, MAX.fileNames).join(', ')}${rest > 0 ? ` and ${rest} more` : ''}`;
}

// ------------------------------------------------------------------ what has no files: databases, services, people, connections, steps

/** A database or an outside service is known from the places that use it. */
function outsideFocus(ctx: SlotContext, id: string, node: ArchNode): Focus {
  const area: Area = { files: new Set(), lines: null, nodeIds: new Set([node.id]) };
  const edges = connections(ctx, area).map((c) => c.edge);
  const refs = [...node.evidence.refs, ...edges.flatMap((e) => e.evidence.refs)].map(placeOf);
  return {
    id,
    title: node.name,
    facts: [section('What to explain', [factLine(ctx, node.name, refs)]), section('Connected to', edges.map((e) => connectionLine(ctx, e)), MAX.connections)],
    spans: refs.flatMap((r) => around(r, 4, 12)),
    ...fromLines(ctx, refs),
  };
}

function edgeFocus(ctx: SlotContext, { edge, source, target, underlying }: EdgeDetail): Focus {
  const refs = underlying.map((u) => placeOf(u.ref));
  const about = [source, target].filter((n) => n.files.length).map((n) => `- ${n.name}: ${listed(n.files)}`);
  return {
    id: `edge:${edge.id}`,
    title: `${source.name} → ${target.name}`,
    facts: [
      section('The connection to explain', [factLine(ctx, `${source.name} -> ${target.name} (${edge.kind})`, refs)]),
      section('The two ends', about),
      section('Places where it happens', refs.map((r) => factLine(ctx, r.path, [r])), MAX.connections),
    ],
    spans: refs.flatMap((r) => around(r, 5, 12)),
    ...fromLines(ctx, refs),
  };
}

function flowFocus(ctx: SlotContext, flow: Flow, stepId: string | undefined): Focus | null {
  const step = flow.steps.find((s) => s.id === stepId);
  if (stepId && !step) return null;
  const door = ctx.insight.doors.find((d) => d.answeredBy.some((a) => a.flowId === flow.id));
  const before = step ? flow.steps.filter((s) => s.next.some((n) => n.stepId === step.id)) : [];
  const after = step ? flow.steps.filter((s) => step.next.some((n) => n.stepId === s.id)) : [];
  const steps = step ? [step, ...before, ...after] : flow.steps.filter((s) => !s.isSubstep).slice(0, MAX.steps);
  const places = steps.flatMap((s) => (s.ref ? [placeOf(s.ref)] : []));
  const lines = (list: FlowStep[]) => list.flatMap((s) => (s.ref ? [factLine(ctx, s.ref.symbol ?? s.ref.path, [placeOf(s.ref)])] : []));
  return {
    id: step ? `step:${flow.id}:${step.id}` : `flow:${flow.id}`,
    title: step?.title ?? flow.name,
    facts: [
      section(step ? 'The step to explain' : 'The steps, in order', lines(step ? [step] : steps)),
      section('It is part of', [door ? doorLine(ctx, door) : `- ${flow.technicalName}`]),
      section('Just before it', lines(before)),
      section('Just after it', lines(after)),
    ],
    spans: places.flatMap((r) => around(r, 2, 6)),
    ...fromLines(ctx, places),
  };
}

/** Code near a place changes often; only the lines that show the thing itself matter here. */
function fromLines(ctx: SlotContext, refs: FactRef[]): Pick<Focus, 'files' | 'writtenFrom'> {
  return { files: filesByRefs(refs), writtenFrom: refs.map((r) => [r.path, textOf(ctx, r)]) };
}

function textOf(ctx: SlotContext, { path, line, endLine = line ?? 0 }: FactRef): string[] {
  const lines = (line !== null && ctx.source.lines(path)) || [];
  return lines.filter((l) => l.line >= line! && l.line <= endLine).map((l) => l.text);
}
