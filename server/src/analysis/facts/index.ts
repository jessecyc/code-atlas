/**
 * Everything the project needs, uses and stores, read from its files. The language passes (extract/) collect
 * literal facts and small expressions, evaluate.ts follows the expressions, and one module per section turns them
 * into ProjectFacts. Every list says what it could not include; nothing is run and nothing is guessed.
 */
import type { Door, ProjectFacts, StartMap, TwinServers } from '@codeatlas/shared';
import type { InsightInput } from '../insight/index.js';
import { buildAiUse } from './ai-use.js';
import { buildBefore } from './before.js';
import { buildChecks } from './checks.js';
import { FactsContext } from './context.js';
import { buildDataSets } from './data-sets.js';
import { buildDatabases } from './databases.js';
import { compareDocuments } from './docs.js';
import { buildBrowser, buildFiles } from './files.js';
import { buildLibraries } from './libraries.js';
import { buildSchedules, buildServers } from './servers.js';
import { buildServices } from './services.js';
import { buildSettings } from './settings.js';
import { buildShape } from './shape.js';
import { buildStart } from './start.js';
import { Switches } from './switches.js';
import { buildTables } from './tables.js';

export async function buildFacts(input: InsightInput, known: { map: StartMap; doors: Door[]; twins: TwinServers[] }): Promise<ProjectFacts> {
  const ctx = await FactsContext.read(input);
  const settings = buildSettings(ctx);
  const { start, programs, files: startFiles } = buildStart(ctx, settings.items, known.twins);
  const { facts: servers, servers: running } = buildServers(ctx, known.doors);
  const switches = new Switches(ctx, settings.items);
  const data = { databases: buildDatabases(ctx, settings.items, switches), tables: buildTables(ctx), files: buildFiles(ctx), browser: buildBrowser(ctx), dataSets: buildDataSets(ctx) };
  input.signal.throwIfAborted();
  const before = buildBefore(ctx, start, programs, startFiles);
  const services = buildServices(ctx, settings.items, switches, before);
  const ai = buildAiUse(ctx, settings.items, switches);
  const libraries = buildLibraries(ctx);
  const shape = buildShape(ctx);
  input.signal.throwIfAborted();
  const docs = compareDocuments(ctx, settings.items, running, servers.gaps.length === 0);
  const checks = buildChecks(ctx, { settings: settings.items, servers: running, libraries, shape, twins: known.twins, docs });
  return { version: 1, start, settings, servers, schedules: buildSchedules(ctx), data, services, ai, libraries, shape, checks, before };
}
