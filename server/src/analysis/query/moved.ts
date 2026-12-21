/**
 * Saved places, notes and own names point at parts by id, and a newer CodeAtlas may give the same part another id. This
 * finds the new one where there is no doubt; everything else keeps its old id and is shown as a place that is gone.
 */
import type { AnalysisBundle, ArchNode, Flow, FlowStep, NavTarget, SourceRef } from '@codeatlas/shared';
import { resourceForHost } from '../resources.js';

export interface MovedTarget {
  from: NavTarget;
  to: NavTarget;
}

/** tables that were read through a library had a box of their own; they are files on this computer like the others */
const RENAMED: Record<string, string> = { 'store:data-files': 'store:filesystem' };

export function movedTargets(before: AnalysisBundle, now: AnalysisBundle, saved: NavTarget[]): MovedTarget[] {
  const ids = new MovedIds(before, now);
  return saved.flatMap((from): MovedTarget[] => {
    const to = ids.follow(from);
    return to ? [{ from, to }] : [];
  });
}

class MovedIds {
  private readonly nodes: Map<string, ArchNode>;
  private readonly edges: Set<string>;
  private readonly flows: Map<string, Flow>;
  private readonly unchanged: (path: string) => boolean;

  constructor(
    private readonly before: AnalysisBundle,
    private readonly now: AnalysisBundle,
  ) {
    this.nodes = new Map(now.nodes.map((n) => [n.id, n]));
    this.edges = new Set(now.edges.map((e) => e.id));
    this.flows = new Map(now.flows.map((f) => [f.id, f]));
    const shas = new Map(now.inventory.map((f) => [f.path, f.sha]));
    const same = new Set(before.inventory.filter((f) => f.sha && shas.get(f.path) === f.sha).map((f) => f.path));
    this.unchanged = (path) => same.has(path);
  }

  /** null when the target needs no new id, or when no new id is certain */
  follow(target: NavTarget): NavTarget | null {
    switch (target.type) {
      case 'node': {
        const nodeId = this.node(target.nodeId);
        return nodeId && nodeId !== target.nodeId ? { ...target, nodeId } : null;
      }
      case 'edge': {
        const edgeId = this.edge(target.edgeId);
        return edgeId ? { ...target, edgeId } : null;
      }
      case 'flow':
        return this.flowStep(target);
      default:
        return null;
    }
  }

  /** the id of the part today; null when it is gone or not certain */
  private node(id: string): string | null {
    if (this.nodes.has(id)) return id;
    const old = this.before.nodes.find((n) => n.id === id);
    if (!old) return null;
    // a service used to be named after its address
    const renamed = RENAMED[id] ?? (old.kind === 'external' ? resourceForHost(old.name)?.id : undefined);
    return renamed && this.nodes.has(renamed) ? renamed : this.withSameFiles(old);
  }

  private withSameFiles(old: ArchNode): string | null {
    if (!old.files.length || (old.level !== 'A1' && old.level !== 'A2')) return null;
    const key = filesOf(old);
    const alike = (nodes: ArchNode[]) => nodes.filter((n) => n.level === old.level && n.files.length === old.files.length && filesOf(n) === key);
    const found = alike(this.now.nodes);
    return found.length === 1 && alike(this.before.nodes).length === 1 ? found[0].id : null;
  }

  private edge(id: string): string | null {
    const old = this.edges.has(id) ? undefined : this.before.edges.find((e) => e.id === id);
    const source = old && this.node(old.source);
    const target = old && this.node(old.target);
    const moved = source && target ? `${old.kind}|${source}|${target}` : null;
    return moved && this.edges.has(moved) ? moved : null;
  }

  /** Steps are numbered, so the same number can mean another step now. Without a certain one, the whole path is opened. */
  private flowStep(target: Extract<NavTarget, { type: 'flow' }>): NavTarget | null {
    const old = this.before.flows.find((f) => f.id === target.flowId);
    const flow = this.flows.get(target.flowId) ?? (old && this.only(this.now.flows, this.before.flows, (f) => this.placeKey(f.trigger.ref), old));
    if (!old || !flow) return null;
    const oldStep = old.steps.find((s) => s.id === target.stepId);
    const stepId = oldStep && this.stepLike(flow, old, oldStep)?.id;
    if (flow.id === target.flowId && stepId === target.stepId) return null;
    return { type: 'flow', flowId: flow.id, ...(stepId ? { stepId } : {}) };
  }

  private stepLike(flow: Flow, old: Flow, step: FlowStep): FlowStep | null {
    return (
      this.only(flow.steps, old.steps, (s) => this.placeKey(s.ref), step) ??
      this.only(flow.steps, old.steps, (s) => `${s.kind}|${s.title}|${s.ref?.path ?? ''}`, step)
    );
  }

  /** a line only says something as long as its file did not change */
  private placeKey(ref: SourceRef | undefined): string | null {
    return ref?.startLine && this.unchanged(ref.path) ? `${ref.path}:${ref.startLine}` : null;
  }

  /** the entry with the same key, when there is one today and there was one before */
  private only<T>(today: T[], earlier: T[], keyOf: (x: T) => string | null, entry: T): T | null {
    const key = keyOf(entry);
    if (key === null) return null;
    const alike = (list: T[]) => list.filter((x) => keyOf(x) === key);
    const found = alike(today);
    return found.length === 1 && alike(earlier).length === 1 ? found[0] : null;
  }
}

const filesOf = (n: ArchNode): string => [...n.files].sort().join('\n');
