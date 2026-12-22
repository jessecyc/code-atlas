/** The parts of the project by containment: what is inside a part, and the way from the whole project down to it. */
import type { ArchNode } from '@codeatlas/shared';
import type { BundleIndex } from '../query.js';
import { ancestors, ext } from './ext-index.js';

const LISTED_NODE_REFS = 2;
const LISTED_COMPONENT_FILES = 50;

/** A node as it stands in a list: heavy per-node arrays removed (the node detail has them). */
function listedNode(n: ArchNode): ArchNode {
  const files = n.level === 'A3' ? n.files : n.level === 'A2' ? n.files.slice(0, LISTED_COMPONENT_FILES) : [];
  return {
    ...n,
    files,
    symbols: [],
    flows: [],
    entryPoints: [],
    tests: [],
    evidence: { ...n.evidence, refs: n.evidence.refs.slice(0, LISTED_NODE_REFS) },
  };
}

export function children(ix: BundleIndex, parentId: string): ArchNode[] {
  const parent = ix.nodeById.get(parentId);
  if (!parent) return [];
  const kids: ArchNode[] = [...(ext(ix).childrenOf.get(parentId) ?? [])];
  // symbols listed on a file node but parented elsewhere (e.g. under a class) are still children of the file view
  if (parent.level === 'A3') {
    for (const sid of parent.symbols) {
      const n = ix.nodeById.get(sid);
      if (n && !kids.includes(n)) kids.push(n);
    }
  }
  return kids.map(listedNode);
}

export function crumbs(ix: BundleIndex, nodeId: string): { id: string; name: string; level: ArchNode['level'] }[] {
  if (!ix.nodeById.has(nodeId)) return [];
  const chain = ancestors(ix, nodeId)
    .map((id) => ix.nodeById.get(id)!)
    .reverse();
  if (chain[0]?.kind !== 'system') {
    const sys = ix.bundle.nodes.find((n) => n.kind === 'system');
    if (sys && sys.id !== chain[0]?.id) chain.unshift(sys);
  }
  return chain.map((n) => ({ id: n.id, name: n.name, level: n.level }));
}
