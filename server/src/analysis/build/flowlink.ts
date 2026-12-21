/**
 * Calls the flow builder (flows.ts, owned by the flow module) and links its output back
 * into the graph: node.flows, edge.flows, entry point flowId / unmappedReason.
 *
 * Failures of the flow builder never fail the analysis: they become an issue and every
 * significant entry point gets an explicit unmapped reason (no silent gaps).
 */
import type { EntryPoint, Flow } from '@codeatlas/shared';
import { buildFlows } from '../flows.js';
import type { BuildContext } from './context.js';
import { ensureSymbolNode } from './filenodes.js';
import { pushUnique } from './util.js';

const NOT_FOLLOWED = 'What happens after this could not be followed.';

export interface FlowLinkResult {
  flows: Flow[];
  entryPoints: EntryPoint[];
}

export function buildAndLinkFlows(ctx: BuildContext, entryPoints: EntryPoint[]): FlowLinkResult {
  let flows: Flow[] = [];
  let eps: EntryPoint[] = entryPoints;
  try {
    const res = buildFlows({
      revisionId: ctx.revisionId,
      parsed: ctx.parsedFiles(),
      symbols: ctx.symbolById,
      nodes: [...ctx.nodes.values()],
      edges: [...ctx.edges.values()],
      entryPoints: entryPoints.map((e) => ({ ...e, ref: { ...e.ref } })),
      componentOfFile: ctx.componentOfFile,
      unitOfFile: ctx.unitOfFile,
      texts: ctx.src.contents,
    });
    flows = Array.isArray(res?.flows) ? res.flows : [];
    if (Array.isArray(res?.entryPoints) && res.entryPoints.length > 0) eps = res.entryPoints;
    if (Array.isArray(res?.issues)) ctx.issues.push(...res.issues);
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    const msg = (err as Error).message;
    ctx.issue('warning', 'flow-builder-failed', `What happens step by step could not be worked out: ${msg}`, { recovery: 'Read the project again. If it happens again, please report it.' });
    eps = entryPoints.map((e) => (e.significant ? { ...e, flowId: null, unmappedReason: NOT_FOLLOWED } : e));
  }

  // keep only entry points we know, and make every significant one mapped or explained
  const known = new Set(entryPoints.map((e) => e.id));
  const flowIds = new Set(flows.map((f) => f.id));
  eps = eps.filter((e) => known.has(e.id));
  for (const missing of entryPoints) if (!eps.some((e) => e.id === missing.id)) eps.push(missing);
  for (const ep of eps) {
    if (ep.flowId && !flowIds.has(ep.flowId)) {
      ep.flowId = null;
      ep.unmappedReason = NOT_FOLLOWED;
    }
    if (ep.flowId) ep.unmappedReason = null;
    else if (ep.significant && !ep.unmappedReason) ep.unmappedReason = NOT_FOLLOWED;
  }

  // promote symbols that flows walk through to A4 nodes so steps can be highlighted
  for (const f of flows) {
    for (const id of [...(f.participants ?? []), ...(f.steps ?? []).flatMap((s) => [s.nodeId, s.fromNodeId ?? ''])]) {
      if (id && !ctx.nodes.has(id) && ctx.symbolById.has(id)) ensureSymbolNode(ctx, id);
    }
  }

  // node.flows: participants, step nodes, components and their units
  for (const f of flows) {
    const ids = new Set<string>([...(f.participants ?? []), ...(f.componentIds ?? []), ...(f.steps ?? []).map((s) => s.nodeId)]);
    for (const id of [...ids]) {
      const n = ctx.nodes.get(id);
      if (!n) continue;
      for (const a of ctx.ancestors(id)) if (a.level === 'A1' || a.level === 'A2') ids.add(a.id);
    }
    for (const id of ids) {
      const n = ctx.nodes.get(id);
      if (n) pushUnique(n.flows, f.id);
    }
  }

  // edge.flows: explicit step edges + edges between the (lifted) nodes of consecutive steps
  const byPair = new Map<string, string[]>();
  for (const e of ctx.edges.values()) {
    const k = `${e.source}|${e.target}`;
    const list = byPair.get(k) ?? [];
    list.push(e.id);
    byPair.set(k, list);
  }
  const lifts = (id: string): string[] => {
    const out = [id];
    for (const lvl of ['A3', 'A2', 'A1'] as const) {
      const l = ctx.liftTo(id, lvl);
      if (l && !out.includes(l)) out.push(l);
    }
    const top = ctx.topComponentOf(id);
    if (top && !out.includes(top)) out.push(top);
    return out;
  };
  const linkPair = (flowId: string, from: string | undefined, to: string | undefined) => {
    if (!from || !to || from === to || !ctx.nodes.has(from) || !ctx.nodes.has(to)) return;
    const fromLevels = lifts(from);
    const toLevels = lifts(to);
    for (const a of fromLevels) {
      for (const b of toLevels) {
        if (a === b) continue;
        for (const eid of byPair.get(`${a}|${b}`) ?? []) pushUnique(ctx.edges.get(eid)!.flows, flowId);
      }
    }
  };
  for (const f of flows) {
    const stepById = new Map((f.steps ?? []).map((s) => [s.id, s]));
    for (const s of f.steps ?? []) {
      if (s.edgeId) {
        const e = ctx.edges.get(s.edgeId);
        if (e) pushUnique(e.flows, f.id);
      }
      // explicit hand-over (fromNodeId) and every transition to a following step
      linkPair(f.id, s.fromNodeId, s.nodeId);
      for (const t of s.next ?? []) linkPair(f.id, s.nodeId, stepById.get(t.stepId)?.nodeId);
      for (const sub of s.substeps ?? []) linkPair(f.id, s.nodeId, stepById.get(sub)?.nodeId);
    }
  }
  return { flows, entryPoints: eps };
}
