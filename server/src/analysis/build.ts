/**
 * Deterministic architecture synthesis: the parts of the project, what they store and contact, the relationships
 * between them, entry points, flows, technologies, lenses, and validation of every reference against the snapshot.
 *
 * The build is a fixed sequence of focused steps (see ./build/*). Every node and edge comes from parsed facts,
 * package files, settings or documentation, and carries the lines that show it. What cannot be shown is left out.
 *
 * Note: buildAnalysis completes ParsedRoute.path with detected mount prefixes and fills
 * ParsedCall.resolvedSymbolId / SymbolInfo.calls for calls it can resolve through imports,
 * so downstream consumers (flow builder) see the same facts as the graph.
 */
import { ANALYSIS_VERSION } from '@codeatlas/shared';
import type { AnalysisBundle, AnalysisIssue, InventoryFile, ManifestInfo, ParsedFile } from '@codeatlas/shared';
import { buildComponents } from './build/components.js';
import { buildHostedEdges, buildHttpEdges, buildStartEdges } from './build/connections.js';
import { BuildContext } from './build/context.js';
import { buildCoverage } from './build/coverage.js';
import { buildDataModel } from './build/datamodel.js';
import { buildDeploymentEdges, buildDeploymentFacts, scanDeployment } from './build/deployment.js';
import { applyCrossCutting, buildCodeEdges, finalizeEdges } from './build/edges.js';
import { buildEntryPoints } from './build/entrypoints.js';
import { buildResources } from './build/externals.js';
import { buildFileAndSymbolNodes } from './build/filenodes.js';
import { buildAndLinkFlows } from './build/flowlink.js';
import { buildLenses, buildOverview } from './build/overview.js';
import { buildPerson } from './build/person.js';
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
  return buildAnalysisWithContext(input).bundle;
}

/** The bundle plus the build context, which the plain-facts builders (./insight/index.ts) read afterwards. */
export function buildAnalysisWithContext(input: BuildInput): { bundle: AnalysisBundle; ctx: BuildContext } {
  const ctx = new BuildContext(input);

  // 1. normalize parsed facts shared with the flow builder
  applyMountPrefixes(ctx);
  resolveCalls(ctx);
  ctx.checkAbort();

  // 2. hierarchy: system, units, components, files, symbols, and what the author wrote about them
  detectUnits(ctx);
  buildComponents(ctx);
  buildFileAndSymbolNodes(ctx);
  attachDocumentation(ctx);
  ctx.checkAbort();

  // 3. stores, services, relationships, the person
  const scan = scanDeployment(ctx);
  buildResources(ctx, scan);
  buildCodeEdges(ctx);
  buildHttpEdges(ctx);
  buildStartEdges(ctx);
  buildHostedEdges(ctx);
  buildDeploymentEdges(ctx, scan);
  buildPerson(ctx);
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
      f.inv.unresolvedReason = 'It belongs to no part of the project.';
    }
  }

  // 7. facts, coverage, overview, lenses
  const deployment = buildDeploymentFacts(ctx, scan);
  const dataModel = buildDataModel(ctx);
  const overview = buildOverview(ctx, technologies);
  const coverage = buildCoverage(ctx, mappedEps, flows);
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
  return { bundle, ctx };
}

/** Validate all SourceRefs and graph endpoints; marks refs valid/unavailable and drops dangling edges. Returns problems found. */
export function validateBundle(bundle: AnalysisBundle, contents: Map<string, string>): AnalysisIssue[] {
  return validate(bundle, contents);
}
