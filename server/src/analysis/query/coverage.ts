/**
 * Flow summaries and the drillable coverage report (BRD FR-03 transparency).
 */
import type { CoverageResponse, FlowSummary } from '@codeatlas/shared';
import type { BundleIndex } from '../query.js';
import { flowSummary } from './ext-index.js';

export function summaries(ix: BundleIndex): FlowSummary[] {
  return ix.bundle.flows.map(flowSummary);
}

export function coverage(ix: BundleIndex): CoverageResponse {
  const inv = ix.bundle.inventory;
  return {
    coverage: ix.bundle.coverage,
    excluded: inv.filter((f) => f.status === 'excluded'),
    unsupported: inv.filter((f) => f.status === 'unsupported'),
    errors: inv.filter((f) => f.status === 'error'),
    unresolved: inv.filter((f) => f.status !== 'excluded' && (!!f.unresolvedReason || (f.mappedNodeId === null && f.auxiliary === null && f.status === 'analyzed'))),
    unmappedEntryPoints: ix.bundle.entryPoints.filter((e) => e.significant && !e.flowId),
    partialFlows: ix.bundle.flows.filter((f) => f.status === 'partial').map(flowSummary),
    issues: ix.bundle.issues,
  };
}
