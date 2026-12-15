/**
 * Deterministic architecture synthesis: components, system units, externals,
 * edges, entry points, flows, technologies, coverage ledger, overview, lenses,
 * validation of every reference against the snapshot.
 *
 * The build is a fixed sequence of focused steps (see ./build/*). It never invents
 * components: every node, edge and claim is derived from parsed facts, manifests,
 * configuration or documentation in the snapshot, and is labelled source-confirmed,
 * inferred (with rationale) or unknown. Gaps are reported in the coverage ledger.
 *
 * Note: buildAnalysis completes ParsedRoute.path with detected mount prefixes and fills
 * ParsedCall.resolvedSymbolId / SymbolInfo.calls for calls it can resolve through imports,
 * so downstream consumers (flow builder) see the same facts as the graph.
 */
import { ANALYSIS_VERSION } from '@codeatlas/shared';
import type { AnalysisBundle, AnalysisIssue, InventoryFile, ManifestInfo, ParsedFile } from '@codeatlas/shared';
import { buildComponents } from './build/components.js';
import { BuildContext } from './build/context.js';
import { detectContradictions } from './build/contradictions.js';
import { buildCoverage } from './build/coverage.js';
import { buildDataModel } from './build/datamodel.js';
import { buildDeploymentEdges, buildDeploymentFacts, scanDeployment } from './build/deployment.js';
import { applyCrossCutting, buildCodeEdges, buildHttpEdges, finalizeEdges } from './build/edges.js';
import { buildEntryPoints } from './build/entrypoints.js';
import { buildActors, buildResources } from './build/externals.js';
import { buildFileAndSymbolNodes } from './build/filenodes.js';
import { buildAndLinkFlows } from './build/flowlink.js';
import { addCoverageRecommendation, buildLenses, buildOverview } from './build/overview.js';
import { attachDocumentation } from './build/readme.js';
import { resolveCalls } from './build/resolve.js';
import { applyMountPrefixes } from './build/routes.js';
import { writeSummaries } from './build/summaries.js';
import { buildTechnologies } from './build/technologies.js';
import { detectUnits } from './build/units.js';
import { validateBundle as validate } from './build/validate.js';

export interface BuildInput {
  revisionId: string;
  projectName: string;
  inventory: InventoryFile[];
  /** redacted contents of eligible text files */
  contents: Map<string, string>;
  parsed: ParsedFile[];
  manifests: ManifestInfo[];
  parsers: Record<string, string>;
  issues: AnalysisIssue[];
  redactedValues: number;
  truncated: boolean;
  /** optional cancellation, checked between build steps */
  signal?: AbortSignal;
}

const LEVEL_ORDER = { A0: 0, A1: 1, A2: 2, A3: 3, A4: 4 } as const;

export function buildAnalysis(input: BuildInput): AnalysisBundle {
  const ctx = new BuildContext(input);

  // 1. normalize parsed facts shared with the flow builder
  const mounted = applyMountPrefixes(ctx);
  if (mounted > 0) ctx.uncertain(`${mounted} route path(s) were completed with router mount prefixes found in code (e.g. app.use('/api', router)).`);
  resolveCalls(ctx);
  ctx.checkAbort();

  // 2. hierarchy: system, units, components, files, symbols
  detectUnits(ctx);
  attachDocumentation(ctx);
  buildComponents(ctx);
  buildFileAndSymbolNodes(ctx);
  ctx.checkAbort();

  // 3. resources, actors, relationships
  const scan = scanDeployment(ctx);
  buildResources(ctx, scan);
  buildCodeEdges(ctx);
  buildHttpEdges(ctx);
  buildDeploymentEdges(ctx, scan);
  buildActors(ctx, scan);
  applyCrossCutting(ctx);
  ctx.checkAbort();

  // 4. entry points, technologies (node.technologies), labels and summaries before flows
  const entryPoints = buildEntryPoints(ctx);
  const technologies = buildTechnologies(ctx, scan);
  finalizeEdges(ctx);
  writeSummaries(ctx);
  ctx.checkAbort();

  // 5. flows (flow builder module) linked back into nodes / edges / entry points
  const { flows, entryPoints: mappedEps } = buildAndLinkFlows(ctx, entryPoints);
  // symbols promoted by flows need summaries/counts too
  writeSummaries(ctx);
  ctx.checkAbort();

  // 6. every eligible file must be mapped, auxiliary or explicitly unresolved
  for (const f of ctx.files.values()) {
    if (f.inv.status === 'excluded') continue;
    if (!f.inv.mappedNodeId && !f.inv.auxiliary && !f.inv.unresolvedReason) {
      f.inv.unresolvedReason = 'Not assigned to any component (no system unit contains it).';
    }
  }

  // 7. facts, coverage, overview, lenses
  const deployment = buildDeploymentFacts(ctx, scan);
  const dataModel = buildDataModel(ctx);
  const contradictions = detectContradictions(ctx, technologies, scan);
  const overview = buildOverview(ctx, technologies, flows, mappedEps, scan);
  flagContradictedPurpose(overview, contradictions);
  const coverage = buildCoverage(ctx, mappedEps, flows, contradictions);
  const lenses = buildLenses(ctx, flows, mappedEps, technologies, scan, dataModel);

  const nodes = [...ctx.nodes.values()].sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || a.id.localeCompare(b.id));
  const edges = [...ctx.edges.values()].sort((a, b) => a.id.localeCompare(b.id));
  const bundle: AnalysisBundle = {
    analysisVersion: ANALYSIS_VERSION,
    revisionId: input.revisionId,
    projectName: input.projectName,
    inventory: [...ctx.files.values()].map((f) => f.inv),
    symbols: [...ctx.symbolById.values()],
    nodes,
    edges,
    entryPoints: mappedEps,
    flows,
    technologies,
    conceptInstances: [],
    coverage,
    overview,
    lenses,
    issues: [...input.issues, ...ctx.issues],
    deployment,
    dataModel,
  };
  addCoverageRecommendation(bundle);
  return bundle;
}

/** A documented purpose that names technologies the source contradicts gets a visible caveat (never repeated silently). */
function flagContradictedPurpose(overview: AnalysisBundle['overview'], contradictions: AnalysisBundle['coverage']['contradictions']): void {
  const ref = overview.purposeEvidence.refs[0];
  // only documented purposes (README paragraph) are checked; inferred one-liners carry no claims
  if (!/^Documented purpose/.test(overview.purposeEvidence.rationale ?? '') || !ref?.startLine) return;
  const inPurpose = contradictions.filter(
    (c) => c.claimRef.path === ref.path && (c.claimRef.startLine ?? 0) >= ref.startLine! && (c.claimRef.startLine ?? 0) <= (ref.endLine ?? ref.startLine!),
  );
  if (inPurpose.length === 0) return;
  const names = inPurpose.map((c) => /mentions ([^:(]+?)(?: \(\d+ mentions\))?:/.exec(c.claim)?.[1] ?? c.id.replace(/^contradiction:/, ''));
  overview.purpose = `${overview.purpose} (Documentation claim: ${names.join(', ')} could not be found in the analyzed source - see Coverage.)`;
  overview.purposeEvidence.rationale = `${overview.purposeEvidence.rationale ?? ''} Parts of this paragraph are contradicted by the source (${names.join(', ')}).`.trim();
}

/** Validate all SourceRefs and graph endpoints; marks refs valid/unavailable and drops dangling edges. Returns problems found. */
export function validateBundle(bundle: AnalysisBundle, contents: Map<string, string>): AnalysisIssue[] {
  return validate(bundle, contents);
}
