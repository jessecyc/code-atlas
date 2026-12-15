/**
 * In-memory LRU of decoded + indexed analysis bundles (a few revisions), so repeated
 * graph/inspector requests do not re-read and re-index the gzip JSON from SQLite.
 */
import type { AnalysisBundle } from '@codeatlas/shared';
import { indexBundle, type BundleIndex } from '../analysis/query.js';
import type { Repos } from '../db/index.js';

export interface IndexedBundle {
  projectId: string;
  revisionId: string;
  bundle: AnalysisBundle;
  ix: BundleIndex;
}

/** Fallback index used only if the query module cannot index the bundle (keeps raw data reachable). */
function basicIndex(bundle: AnalysisBundle): BundleIndex {
  return {
    bundle,
    nodeById: new Map(bundle.nodes.map((n) => [n.id, n])),
    edgeById: new Map(bundle.edges.map((e) => [e.id, e])),
    flowById: new Map(bundle.flows.map((f) => [f.id, f])),
  };
}

export class BundleCache {
  private readonly entries = new Map<string, IndexedBundle>();

  constructor(
    private readonly repos: Repos,
    private readonly max = 4,
  ) {}

  private key(projectId: string, revisionId: string): string {
    return `${projectId}\u0000${revisionId}`;
  }

  /** null when the revision has no stored analysis */
  get(projectId: string, revisionId: string): IndexedBundle | null {
    const k = this.key(projectId, revisionId);
    const hit = this.entries.get(k);
    if (hit) {
      this.entries.delete(k);
      this.entries.set(k, hit);
      return hit;
    }
    const bundle = this.repos.projects.loadAnalysis(projectId, revisionId);
    if (!bundle) return null;
    return this.put(projectId, revisionId, bundle);
  }

  put(projectId: string, revisionId: string, bundle: AnalysisBundle): IndexedBundle {
    let ix: BundleIndex;
    try {
      ix = indexBundle(bundle);
    } catch {
      ix = basicIndex(bundle);
    }
    const entry: IndexedBundle = { projectId, revisionId, bundle, ix };
    const k = this.key(projectId, revisionId);
    this.entries.delete(k);
    this.entries.set(k, entry);
    while (this.entries.size > this.max) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    return entry;
  }

  invalidate(projectId: string, revisionId?: string): void {
    for (const [k, v] of this.entries) {
      if (v.projectId === projectId && (revisionId === undefined || v.revisionId === revisionId)) this.entries.delete(k);
    }
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}
