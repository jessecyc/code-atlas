/**
 * The overview record of older screens, and which views of the detailed diagram have something to show.
 *
 * Only what the author wrote (the description in a package file) and what was counted is filled in. What the project
 * is for, what it can do and what kind of project it is are questions of meaning: the plain-facts overview
 * (about.ts) quotes the author, and AI writes the rest. Nothing is made up here to fill a field.
 */
import type { DataModelFacts, EntryPoint, Flow, LensAvailability, ProjectOverview, TechnologyInstance } from '@codeatlas/shared';
import { isWrittenDescription } from '../readers/author-text.js';
import type { BuildContext } from './context.js';
import { hasDeploymentConfig, type DeploymentScan } from './deployment.js';
import { findReadme } from './readme.js';

/** languages that set up, style or start things say little about what a project is written in */
const SIDE_LANGUAGES = new Set(['HTML', 'CSS', 'Sass/SCSS', 'JSON', 'YAML', 'Markdown', 'SQL', 'Shell', 'Shell (Bash)', 'Windows batch', 'PowerShell']);

/** what the project is built with, most used first */
function stackNames(techs: TechnologyInstance[]): string[] {
  const pick = (category: TechnologyInstance['category'], max: number) =>
    techs
      .filter((t) => t.category === category && t.used && t.scope !== 'test' && t.scope !== 'dev' && !SIDE_LANGUAGES.has(t.name))
      .sort((a, b) => b.usageSites.length - a.usageSites.length)
      .slice(0, max)
      .map((t) => t.name);
  return [...new Set([...pick('language', 3), ...pick('framework', 3), ...pick('database', 2), ...pick('ai', 2), ...pick('infrastructure', 1)])].slice(0, 8);
}

/** The one-line description in a package file, nearest to the top folder first; '' when nobody wrote one. */
function writtenDescription(ctx: BuildContext): string {
  const manifests = [...ctx.src.manifests].sort((a, b) => a.path.split('/').length - b.path.split('/').length);
  for (const m of manifests) {
    const text = m.description?.trim();
    if (isWrittenDescription(text, [ctx.projectName, m.name ?? ''].filter(Boolean))) return text;
  }
  return '';
}

export function buildOverview(ctx: BuildContext, techs: TechnologyInstance[]): ProjectOverview {
  return { revisionId: ctx.revisionId, purpose: writtenDescription(ctx), stack: stackNames(techs), readmePath: findReadme(ctx) };
}

export function buildLenses(
  ctx: BuildContext,
  flows: Flow[],
  entryPoints: EntryPoint[],
  techs: TechnologyInstance[],
  scan: DeploymentScan,
  dataModel: DataModelFacts,
): LensAvailability[] {
  const edges = [...ctx.edges.values()];
  const stores = [...ctx.nodes.values()].filter((n) => n.id.startsWith('store:'));
  const lens = (l: LensAvailability['lens'], applicable: boolean, priority: 'P0' | 'P1', reason?: string): LensAvailability =>
    reason ? { lens: l, applicable, priority, reason } : { lens: l, applicable, priority };
  const hasDecisions = flows.some((f) => f.steps.some((s) => s.kind === 'decision' || s.next.some((n) => n.kind === 'branch' || n.kind === 'loop')));
  const usesLangGraph = techs.some((t) => /langgraph/i.test(t.name) && t.used);
  const hasDataFlow = stores.length > 0 || edges.some((e) => e.kind === 'reads' || e.kind === 'writes' || e.kind === 'publishes' || e.kind === 'consumes') || dataModel.entities.length > 0;
  return [
    lens('system', ctx.units.length > 0, 'P0', ctx.units.length > 0 ? undefined : 'This project has no program files.'),
    lens('flow', flows.length > 0, 'P0', flows.length > 0 ? undefined : entryPoints.some((e) => e.significant) ? 'What happens after the ways in could not be followed.' : 'No ways in (addresses, buttons, commands, jobs) were found in the files that were read.'),
    lens('data', hasDataFlow, 'P0', hasDataFlow ? undefined : 'No code that stores or reads data was recognised.'),
    lens('dependency', edges.some((e) => e.kind === 'imports' || e.kind === 'calls'), 'P0', edges.some((e) => e.kind === 'imports' || e.kind === 'calls') ? undefined : 'The files do not use each other.'),
    lens('knowledge', techs.length > 0, 'P0', techs.length > 0 ? undefined : 'No technologies were recognised.'),
    hasDeploymentConfig(scan)
      ? lens('deployment', true, 'P1', 'Shows what the files set up, not what runs somewhere.')
      : lens('deployment', false, 'P1', 'No Docker file, Compose file or automatic check was found.'),
    lens('schema', dataModel.entities.length > 0, 'P1', dataModel.entities.length > 0 ? undefined : 'No tables or data models were recognised.'),
    lens('state', hasDecisions || usesLangGraph, 'P1', hasDecisions || usesLangGraph ? undefined : 'No decisions were recognised in the steps that could be followed.'),
    lens('change', false, 'P1', 'Needs two versions of the project (see What changed)'),
  ];
}
