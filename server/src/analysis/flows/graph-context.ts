/**
 * Read-only lookups over the architecture graph used while building flow steps:
 * which node performs a step, which component it belongs to, and which edge (if any)
 * corresponds to an interaction.
 */
import type { ArchEdge, ArchNode, EdgeKind } from '@codeatlas/shared';

export class GraphContext {
  readonly nodeById = new Map<string, ArchNode>();
  private readonly edgesByPair = new Map<string, ArchEdge[]>();

  /**
   * @param symbolPath  optional lookup of symbols that the architecture builder will promote to
   *                    A4 nodes when a flow references them (analysis time). Such symbol ids are
   *                    used as step nodes even before the node exists; their file is their parent.
   */
  constructor(
    nodes: ArchNode[],
    edges: ArchEdge[],
    private readonly componentOfFile: Map<string, string>,
    private readonly symbolPath?: (id: string) => string | undefined,
  ) {
    for (const n of nodes) this.nodeById.set(n.id, n);
    for (const e of edges) {
      const k = `${e.source}\u0001${e.target}`;
      if (!this.edgesByPair.has(k)) this.edgesByPair.set(k, []);
      this.edgesByPair.get(k)!.push(e);
    }
  }

  has(id: string | null | undefined): boolean {
    return !!id && this.nodeById.has(id);
  }

  /** existing node, or a symbol that will be promoted to a node */
  known(id: string | null | undefined): boolean {
    return !!id && (this.nodeById.has(id) || this.promotable(id));
  }

  private promotable(id: string): boolean {
    return !!this.symbolPath && id.startsWith('sym:') && !!this.symbolPath(id);
  }

  node(id: string): ArchNode | undefined {
    return this.nodeById.get(id);
  }

  /** self + parent chain (nearest first) */
  ancestors(id: string): string[] {
    if (!this.nodeById.has(id) && this.promotable(id)) {
      const path = this.symbolPath!(id)!;
      return [id, ...this.ancestors(`file:${path}`).filter((a) => a !== id)];
    }
    const out = [id];
    const seen = new Set(out);
    let cur = this.nodeById.get(id);
    while (cur?.parentId && !seen.has(cur.parentId)) {
      out.push(cur.parentId);
      seen.add(cur.parentId);
      cur = this.nodeById.get(cur.parentId);
    }
    return out;
  }

  /** component (A2) id of a file path, when known */
  componentOf(path: string | null | undefined): string | null {
    if (!path) return null;
    const c = this.componentOfFile.get(path);
    if (c) return c;
    const f = this.nodeById.get(`file:${path}`);
    if (f) {
      for (const a of this.ancestors(f.id)) {
        const n = this.nodeById.get(a);
        if (n && n.level === 'A2') return n.id;
      }
    }
    return null;
  }

  /**
   * Node that performs work for a symbol / file: the symbol node when it exists, else the
   * file node, else the component; falls back to the file id convention.
   */
  nodeFor(symbolId: string | null | undefined, path: string): string {
    if (symbolId && (this.nodeById.has(symbolId) || this.promotable(symbolId))) return symbolId;
    const fileId = `file:${path}`;
    if (this.nodeById.has(fileId)) return fileId;
    const comp = this.componentOf(path);
    if (comp && this.nodeById.has(comp)) return comp;
    return fileId;
  }

  /**
   * Find an edge between any of the source candidates and any of the target candidates
   * (candidates are tried nearest-first, so symbol-level edges win over aggregated ones).
   */
  findEdge(sources: string[], targets: string[], kinds?: EdgeKind[]): ArchEdge | undefined {
    for (const s of sources) {
      for (const t of targets) {
        const list = this.edgesByPair.get(`${s}\u0001${t}`);
        if (!list) continue;
        const hit = kinds ? list.find((e) => kinds.includes(e.kind)) : list[0];
        if (hit) return hit;
      }
    }
    return undefined;
  }

  /** Edge from a performing node (or its ancestors) to a target node (or its ancestors). */
  edgeBetween(fromNodeId: string, toNodeId: string, kinds?: EdgeKind[]): ArchEdge | undefined {
    return this.findEdge(this.ancestors(fromNodeId), this.ancestors(toNodeId), kinds);
  }
}
