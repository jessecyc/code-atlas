/**
 * Mermaid flowchart of the A1 units / A2 components (plus actors and external systems),
 * with static relationships aggregated to that level. Labels are sanitized: repository
 * names are data, never Mermaid syntax. User aliases (when given) are shown as
 * "<alias> · alias of <generated name>" so they are never mistaken for generated names.
 */
import type { AnalysisBundle, ArchNode, NodeAlias } from '@codeatlas/shared';
import { ancestorAt, lookups, rankComponents } from '../learning/util.js';

const MAX_NODES = 60;
const MAX_EDGES = 120;

export function mermaidLabel(text: string): string {
  const t = text
    .replace(/["\\`<>{}[\]|#;&()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return t || 'unnamed';
}

/** label of a node: the generated name, or the user alias followed by the generated name */
export function nodeMermaidLabel(n: ArchNode, aliases?: ReadonlyMap<string, NodeAlias>): string {
  const a = aliases?.get(n.id);
  return a ? `${mermaidLabel(a.alias)} · alias of ${mermaidLabel(n.name)}` : mermaidLabel(n.name);
}

function shape(id: string, n: ArchNode, aliases?: ReadonlyMap<string, NodeAlias>): string {
  const label = nodeMermaidLabel(n, aliases);
  if (n.kind === 'datastore' || n.kind === 'cache') return `${id}[("${label}")]`;
  if (n.kind === 'queue') return `${id}[["${label}"]]`;
  if (n.kind === 'actor') return `${id}(["${label}"])`;
  if (n.external || n.kind === 'external') return `${id}{{"${label}"}}`;
  return `${id}["${label}"]`;
}

export function architectureMermaid(bundle: AnalysisBundle, aliases?: ReadonlyMap<string, NodeAlias>): string {
  const lk = lookups(bundle);
  const actors = bundle.nodes.filter((n) => n.level === 'A0' && n.kind !== 'system').sort((a, b) => a.id.localeCompare(b.id));
  const units = bundle.nodes.filter((n) => n.level === 'A1').sort((a, b) => a.id.localeCompare(b.id));
  const rankedComps = rankComponents(bundle).filter((c) => c.kind !== 'test-suite');
  const tests = bundle.nodes.filter((n) => n.level === 'A2' && n.kind === 'test-suite');
  const budget = Math.max(0, MAX_NODES - actors.length - units.length);
  const comps = [...rankedComps, ...tests].slice(0, budget);
  const omitted = rankedComps.length + tests.length - comps.length;
  const compIds = new Set(comps.map((c) => c.id));

  const ids = new Map<string, string>();
  const all = [...actors, ...units, ...comps].sort((a, b) => a.id.localeCompare(b.id));
  all.forEach((n, i) => ids.set(n.id, `n${i + 1}`));

  const rep = (nodeId: string): string | null => {
    const c = ancestorAt(lk, nodeId, 'A2');
    if (c && compIds.has(c.id)) return c.id;
    const u = ancestorAt(lk, nodeId, 'A1');
    if (u) return u.id;
    const n = lk.nodeById.get(nodeId);
    return n && n.level === 'A0' && n.kind !== 'system' ? n.id : null;
  };

  const lines: string[] = ['flowchart LR'];
  lines.push(`  %% CodeAtlas architecture: units (A1) and components (A2) of revision ${mermaidLabel(bundle.revisionId)}.`);
  lines.push('  %% Static analysis only: arrows are relationships found in the source, not observed runtime traffic.');
  if (omitted > 0) lines.push(`  %% ${omitted} smaller components omitted to keep the diagram readable.`);
  if (aliases && all.some((n) => aliases.has(n.id))) lines.push('  %% Labels containing "alias of" are your own aliases (user annotations), followed by the generated name.');
  for (const a of actors) lines.push(`  ${shape(ids.get(a.id)!, a, aliases)}`);
  for (const u of units) {
    const children = comps.filter((c) => ancestorAt(lk, c.id, 'A1')?.id === u.id);
    if (!children.length) {
      lines.push(`  ${shape(ids.get(u.id)!, u, aliases)}`);
      continue;
    }
    lines.push(`  subgraph ${ids.get(u.id)}["${nodeMermaidLabel(u, aliases)}"]`);
    for (const c of children) lines.push(`    ${shape(ids.get(c.id)!, c, aliases)}`);
    lines.push('  end');
  }
  for (const c of comps) if (!ancestorAt(lk, c.id, 'A1')) lines.push(`  ${shape(ids.get(c.id)!, c, aliases)}`);

  const agg = new Map<string, { s: string; t: string; kinds: Set<string>; async: boolean }>();
  for (const e of bundle.edges) {
    const s = rep(e.source);
    const t = rep(e.target);
    if (!s || !t || s === t || !ids.has(s) || !ids.has(t)) continue;
    const key = `${s}|${t}`;
    const cur = agg.get(key) ?? { s, t, kinds: new Set<string>(), async: false };
    cur.kinds.add(e.kind);
    cur.async = cur.async || e.async;
    agg.set(key, cur);
  }
  const edges = [...agg.values()].sort((a, b) => a.s.localeCompare(b.s) || a.t.localeCompare(b.t)).slice(0, MAX_EDGES);
  for (const e of edges) {
    const kinds = [...e.kinds].sort();
    const label = mermaidLabel(kinds.slice(0, 2).join(', ') + (kinds.length > 2 ? ' …' : ''));
    lines.push(`  ${ids.get(e.s)} ${e.async ? '-.->' : '-->'}|${label}| ${ids.get(e.t)}`);
  }
  if (agg.size > edges.length) lines.push(`  %% ${agg.size - edges.length} more relationships omitted.`);
  return lines.join('\n');
}
