/**
 * Analysis results in memory, decoded and indexed, so that repeated requests do not read them from the database again.
 * The most recently used ones stay, as many as the memory allows.
 */
import v8 from 'node:v8';
import type { AnalysisBundle } from '@codeatlas/shared';
import { indexBundle, type BundleIndex } from '../analysis/query.js';
import type { Repos } from '../db/index.js';

export interface IndexedBundle {
  projectId: string;
  revisionId: string;
  bundle: AnalysisBundle;
  ix: BundleIndex;
}

/** memory one character of a stored result takes once it is decoded (measured with 2,000 and 10,000 files) */
const BYTES_PER_CHAR = 1.5;
/** share of the server's memory for all results together */
const MEMORY_SHARE = 0.4;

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
  /** characters of stored results that fit into memory; a longer result cannot be shown */
  readonly capacity = Math.floor((v8.getHeapStatistics().heap_size_limit * MEMORY_SHARE) / BYTES_PER_CHAR);
  /** least recently used first */
  private readonly entries = new Map<string, { chars: number; value: IndexedBundle }>();
  private readonly loading = new Map<string, Loading>();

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
      return hit.value;
    }
    const bundle = this.repos.projects.loadAnalysis(projectId, revisionId);
    return bundle && this.put(projectId, revisionId, bundle);
  }

  /**
   * Makes the next get() fast without keeping other requests waiting meanwhile. Several requests for the same result
   * (a page sends a few at once) share the work.
   */
  async load(projectId: string, revisionId: string): Promise<void> {
    const k = this.key(projectId, revisionId);
    if (this.entries.has(k)) return;
    const running = this.loading.get(k);
    if (running) return running.done;
    const mine: Loading = { outdated: false, done: Promise.resolve() };
    mine.done = this.repos.projects
      .loadAnalysisInSteps(projectId, revisionId)
      .then((bundle) => {
        if (bundle && !mine.outdated) this.put(projectId, revisionId, bundle);
      })
      .finally(() => {
        if (this.loading.get(k) === mine) this.loading.delete(k);
      });
    this.loading.set(k, mine);
    return mine.done;
  }

  private put(projectId: string, revisionId: string, bundle: AnalysisBundle): IndexedBundle {
    let ix: BundleIndex;
    try {
      ix = indexBundle(bundle);
    } catch {
      ix = basicIndex(bundle);
    }
    const value: IndexedBundle = { projectId, revisionId, bundle, ix };
    const k = this.key(projectId, revisionId);
    // the size of results stored before analysis version 2 is not known; `max` of them fit
    const chars = this.repos.projects.storedResult(projectId, revisionId)?.chars ?? this.capacity / this.max;
    this.entries.delete(k);
    this.entries.set(k, { chars, value });
    this.makeRoom();
    return value;
  }

  private makeRoom(): void {
    let chars = 0;
    for (const e of this.entries.values()) chars += e.chars;
    for (const [k, e] of this.entries) {
      if (this.entries.size === 1 || (this.entries.size <= this.max && chars <= this.capacity)) return;
      this.entries.delete(k);
      chars -= e.chars;
    }
  }

  invalidate(projectId: string, revisionId?: string): void {
    const matches = (k: string) => (revisionId === undefined ? k.startsWith(this.key(projectId, '')) : k === this.key(projectId, revisionId));
    for (const k of this.entries.keys()) if (matches(k)) this.entries.delete(k);
    for (const [k, l] of this.loading) {
      if (!matches(k)) continue;
      l.outdated = true;
      this.loading.delete(k);
    }
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}

interface Loading {
  /** the result was replaced or deleted while it was being read */
  outdated: boolean;
  done: Promise<void>;
}
