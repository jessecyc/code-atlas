/**
 * Counts behind the JSON export and older clients (BRD FR-03): files, parsers, limits and what could not be read.
 * Folders that were not opened are never counted as files. What people see is ./reading.ts.
 */
import type { CoverageLedger, EntryPoint, Flow, LanguageCoverage } from '@codeatlas/shared';
import { config } from '../../config.js';
import { isFolderEntry } from '../inventory.js';
import type { BuildContext } from './context.js';
import { listText, plural } from './util.js';

const FULL_LANGUAGES = new Set(['typescript', 'javascript', 'tsx', 'jsx', 'python']);
const HEURISTIC_PARSER = /heuristic|regex|fallback|approx/i;

export function buildCoverage(ctx: BuildContext, entryPoints: EntryPoint[], flows: Flow[]): CoverageLedger {
  const inv = [...ctx.files.values()].map((f) => f.inv).filter((f) => !isFolderEntry(f));
  const eligible = inv.filter((f) => f.status !== 'excluded');
  const count = (pred: (f: (typeof inv)[number]) => boolean) => inv.filter(pred).length;

  const significant = entryPoints.filter((e) => e.significant);

  // unresolved internal imports and dynamic constructs
  let unresolvedImports = 0;
  let dynamicImports = 0;
  let dynamicConstructs = 0;
  const unresolvedSamples: string[] = [];
  const dynamicSamples: string[] = [];
  for (const p of ctx.parsedFiles()) {
    const dynLines = new Set(p.dynamic.map((d) => d.line));
    dynamicConstructs += p.dynamic.length;
    for (const d of p.dynamic.slice(0, 2)) if (dynamicSamples.length < 3) dynamicSamples.push(`${p.path}:${d.line} (${d.description})`);
    for (const imp of p.imports) {
      if (imp.isDynamic) {
        dynamicImports++;
        if (!dynLines.has(imp.line)) dynamicConstructs++;
        continue;
      }
      if (!imp.isExternal && !imp.resolvedPath) {
        unresolvedImports++;
        if (unresolvedSamples.length < 3) unresolvedSamples.push(`'${imp.specifier}' in ${p.path}:${imp.line}`);
      }
    }
  }

  // languages
  const byLang = new Map<string, LanguageCoverage>();
  const fullParsed = new Set<string>();
  for (const f of eligible) {
    if (!f.language) continue;
    const lc = byLang.get(f.language) ?? { language: f.language, files: 0, analyzed: 0, capability: 'inventory' as const };
    lc.files++;
    if (f.status === 'analyzed') lc.analyzed++;
    byLang.set(f.language, lc);
    const parsed = ctx.parsedByPath.get(f.path);
    if (parsed && !parsed.parseError && FULL_LANGUAGES.has(f.language) && !HEURISTIC_PARSER.test(parsed.parser)) fullParsed.add(f.language);
  }
  for (const lc of byLang.values()) {
    lc.capability = fullParsed.has(lc.language) ? 'full' : lc.analyzed > 0 ? 'symbols' : 'inventory';
  }
  const byLanguage = [...byLang.values()].sort((a, b) => b.files - a.files || a.language.localeCompare(b.language));

  // what could not be read or followed
  const u: string[] = [];
  if (ctx.src.truncated) u.push('This project is larger than the import limit, so some of its files were not opened.');
  const errors = eligible.filter((f) => f.status === 'error');
  if (errors.length) u.push(`${plural(errors.length, 'file')} could not be read line by line: ${listText(errors.map((f) => f.path), 3)}.`);
  const skimmed = byLanguage.filter((l) => l.capability === 'symbols' && !FULL_LANGUAGES.has(l.language) && HEURISTIC_PARSER.test(ctx.src.parsers[l.language] ?? ''));
  if (skimmed.length) u.push(`Only the names of functions and classes were read in ${listText(skimmed.map((l) => `${l.language} (${plural(l.files, 'file')})`), 4)}.`);
  if (Object.entries(ctx.src.parsers).some(([language, parser]) => FULL_LANGUAGES.has(language) && HEURISTIC_PARSER.test(parser))) {
    u.push('Python is not installed on this computer, so the Python files were only skimmed.');
  }
  if (unresolvedImports) u.push(`${plural(unresolvedImports, 'import')} of a project file could not be followed, for example ${listText(unresolvedSamples, 3)}.`);
  if (dynamicConstructs) u.push(`${plural(dynamicConstructs, 'place')} in the code ${dynamicConstructs === 1 ? 'decides' : 'decide'} what to do while the app runs${dynamicSamples.length ? `, for example ${listText(dynamicSamples, 2)}` : ''}.`);
  u.push(...ctx.uncertainties);
  if (!inv.length) u.push('There are no files in this project.');

  return {
    revisionId: ctx.revisionId,
    totalFiles: inv.length,
    eligibleFiles: eligible.length,
    analyzedFiles: count((f) => f.status === 'analyzed'),
    inventoriedOnlyFiles: count((f) => f.status === 'inventoried'),
    excludedFiles: count((f) => f.status === 'excluded'),
    unsupportedFiles: count((f) => f.status === 'unsupported'),
    errorFiles: count((f) => f.status === 'error'),
    mappedFiles: eligible.filter((f) => f.mappedNodeId).length,
    auxiliaryFiles: eligible.filter((f) => !f.mappedNodeId && f.auxiliary).length,
    unresolvedFiles: eligible.filter((f) => !f.mappedNodeId && !f.auxiliary).length,
    entryPoints: significant.length,
    mappedEntryPoints: significant.filter((e) => e.flowId).length,
    components: [...ctx.nodes.values()].filter((n) => n.level === 'A2').length,
    flows: flows.length,
    mappedFlows: flows.filter((f) => f.status === 'mapped').length,
    partialFlows: flows.filter((f) => f.status === 'partial').length,
    unresolvedReferences: unresolvedImports + dynamicImports,
    dynamicConstructs,
    redactedValues: ctx.src.redactedValues,
    byLanguage,
    uncertainties: [...new Set(u)],
    parsers: { ...ctx.src.parsers },
    limits: {
      maxFileBytes: config.limits.maxFileBytes,
      maxTotalBytes: config.limits.maxTotalBytes,
      maxFiles: config.limits.maxFiles,
      truncated: ctx.src.truncated,
    },
  };
}
