/**
 * Presentation metadata for node kinds, layers, edge kinds and lenses.
 * Every visual encoding here is paired with text (labels/tooltips) - color is never the only signal.
 */
import type { LucideIcon } from 'lucide-react';
import {
  AppWindow,
  Blocks,
  Bot,
  Boxes,
  CalendarClock,
  Cog,
  Component,
  Container,
  Database,
  FileCode2,
  FlaskConical,
  Globe,
  HardDrive,
  Layers,
  Library,
  ListOrdered,
  Network,
  Notebook,
  Route,
  Server,
  Settings2,
  Shield,
  SquareFunction,
  Terminal,
  User,
  Workflow,
  Braces,
} from 'lucide-react';
import type { ArchLevel, EdgeKind, EvidenceStatus, Layer, LensId, NodeKind } from '@codeatlas/shared';
import type { ViewLevel } from './types';

export const KIND_META: Record<NodeKind, { label: string; Icon: LucideIcon }> = {
  system: { label: 'System', Icon: Boxes },
  actor: { label: 'Actor', Icon: User },
  external: { label: 'External system', Icon: Globe },
  client: { label: 'Client app', Icon: AppWindow },
  service: { label: 'Service', Icon: Server },
  worker: { label: 'Worker', Icon: Cog },
  cli: { label: 'CLI', Icon: Terminal },
  library: { label: 'Library', Icon: Library },
  pipeline: { label: 'Pipeline', Icon: Workflow },
  notebook: { label: 'Notebook', Icon: Notebook },
  datastore: { label: 'Datastore', Icon: Database },
  cache: { label: 'Cache', Icon: HardDrive },
  queue: { label: 'Queue', Icon: ListOrdered },
  'ai-service': { label: 'AI service', Icon: Bot },
  component: { label: 'Component', Icon: Component },
  crosscutting: { label: 'Cross-cutting', Icon: Shield },
  'test-suite': { label: 'Test suite', Icon: FlaskConical },
  config: { label: 'Configuration', Icon: Settings2 },
  deployment: { label: 'Deployment', Icon: Container },
  file: { label: 'File', Icon: FileCode2 },
  class: { label: 'Class', Icon: Braces },
  function: { label: 'Function', Icon: SquareFunction },
  endpoint: { label: 'Endpoint', Icon: Route },
  job: { label: 'Scheduled job', Icon: CalendarClock },
};

export function kindMeta(kind: NodeKind): { label: string; Icon: LucideIcon } {
  return KIND_META[kind] ?? { label: kind, Icon: Blocks };
}

export const LAYER_LABEL: Record<Layer, string> = {
  actor: 'Actor',
  interface: 'Interface',
  application: 'Application',
  domain: 'Domain',
  data: 'Data',
  ai: 'AI',
  infrastructure: 'Infrastructure',
  external: 'External',
  crosscutting: 'Cross-cutting',
  test: 'Test',
  tooling: 'Tooling',
};

export function layerColor(layer: Layer): string {
  return `var(--layer-${layer in LAYER_LABEL ? layer : 'tooling'})`;
}

export const LEVEL_LABEL: Record<ArchLevel, string> = {
  A0: 'A0 Context',
  A1: 'A1 System unit',
  A2: 'A2 Component',
  A3: 'A3 Implementation unit',
  A4: 'A4 Detailed logic',
};

export const VIEW_LEVELS: { level: ViewLevel; label: string; help: string }[] = [
  { level: 'A1', label: 'Units', help: 'A1 - apps, services, workers, datastores and external systems' },
  { level: 'A2', label: 'Components', help: 'A2 - logical components inside each unit' },
  { level: 'A3', label: 'Files', help: 'A3 - files inside each component (bounded; large groups stay collapsed)' },
];

export type EdgePattern = 'solid' | 'dashed' | 'dotted';
export type EdgeTone = 'flow' | 'data' | 'async' | 'dep';

export const EDGE_META: Record<EdgeKind, { label: string; verb: string; tone: EdgeTone }> = {
  calls: { label: 'Calls', verb: 'calls', tone: 'flow' },
  http: { label: 'HTTP request', verb: 'sends HTTP requests to', tone: 'flow' },
  'invokes-ai': { label: 'Invokes AI', verb: 'invokes the AI model', tone: 'flow' },
  interacts: { label: 'Interacts', verb: 'interacts with', tone: 'flow' },
  renders: { label: 'Renders', verb: 'renders', tone: 'flow' },
  schedules: { label: 'Schedules', verb: 'schedules', tone: 'flow' },
  reads: { label: 'Reads data', verb: 'reads from', tone: 'data' },
  writes: { label: 'Writes data', verb: 'writes to', tone: 'data' },
  publishes: { label: 'Publishes', verb: 'publishes messages to', tone: 'async' },
  consumes: { label: 'Consumes', verb: 'consumes messages from', tone: 'async' },
  imports: { label: 'Imports', verb: 'imports', tone: 'dep' },
  'depends-on': { label: 'Depends on', verb: 'depends on', tone: 'dep' },
  uses: { label: 'Uses', verb: 'uses', tone: 'dep' },
  configures: { label: 'Configures', verb: 'configures', tone: 'dep' },
  tests: { label: 'Tests', verb: 'tests', tone: 'dep' },
  deploys: { label: 'Deploys', verb: 'deploys', tone: 'dep' },
};

export function edgeMeta(kind: EdgeKind): { label: string; verb: string; tone: EdgeTone } {
  return EDGE_META[kind] ?? { label: kind, verb: kind, tone: 'dep' };
}

/** Stroke pattern rules (also documented in the legend). */
export function edgePattern(e: { kind: EdgeKind; evidence: EvidenceStatus; async: boolean }): { pattern: EdgePattern; double: boolean } {
  const inferred = e.evidence === 'inferred' || e.evidence === 'unknown';
  const asyncLike = e.async || e.kind === 'publishes' || e.kind === 'consumes';
  const pattern: EdgePattern = asyncLike ? 'dotted' : inferred ? 'dashed' : 'solid';
  return { pattern, double: e.kind === 'writes' };
}

export const EVIDENCE_LABEL: Record<EvidenceStatus, string> = {
  'source-confirmed': 'Source-confirmed',
  'runtime-observed': 'Runtime-observed',
  inferred: 'Inferred',
  unknown: 'Unknown',
};

export const LENS_META: Record<LensId, { label: string; description: string; Icon: LucideIcon }> = {
  system: { label: 'System map', description: 'Ownership, responsibilities, services and boundaries', Icon: Boxes },
  flow: { label: 'Feature flows', description: 'Ordered calls across layers (opens the Flow lab)', Icon: Workflow },
  data: { label: 'Data flow', description: 'Data sources, transformations, storage and outputs', Icon: Database },
  dependency: { label: 'Dependencies', description: 'Imports, calls and package relationships', Icon: Network },
  deployment: { label: 'Deployment', description: 'Containers, services, ports and jobs as configured (not observed)', Icon: Container },
  schema: { label: 'Data model', description: 'Entities, tables, keys and relationships', Icon: Layers },
  state: { label: 'Control & state', description: 'Branches, transitions, events and error states', Icon: Route },
  knowledge: { label: 'Knowledge map', description: 'Which components use which concepts, and your learning status', Icon: Library },
  change: { label: 'Changes', description: 'Added, removed and changed architecture (opens Changes)', Icon: Layers },
};

/** Lenses offered by the explorer's lens switcher (flow/change open their own pages). */
export const EXPLORER_LENSES: LensId[] = ['system', 'data', 'dependency', 'deployment', 'schema', 'state', 'knowledge'];
