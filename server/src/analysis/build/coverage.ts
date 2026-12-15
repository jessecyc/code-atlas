/**
 * Coverage ledger (BRD FR-03): truthful counts, per-language capability tiers, parsers,
 * limits, explicit uncertainty statements and documentation contradictions.
 * Nothing here claims more than was actually analyzed.
 */
import type { Contradiction, CoverageLedger, EntryPoint, Flow, LanguageCoverage } from '@codeatlas/shared';
import { config } from '../../config.js';
import type { BuildContext } from './context.js';
import { listText, plural } from './util.js';

const FULL_LANGUAGES = new Set(['typescript', 'javascript', 'tsx', 'jsx', 'python']);
const HEURISTIC_PARSER = /heuristic|regex|fallback|approx/i;

export function buildCoverage(ctx: BuildContext, entryPoints: EntryPoint[], flows: Flow[], contradictions: Contradiction[]): CoverageLedger {
  const inv = [...ctx.files.values()].map((f) => f.inv);
  const eligible = inv.filter((f) => f.status !== 'excluded');
  const count = (pred: (f: (typeof inv)[number]) => boolean) => inv.filter(pred).length;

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

  // uncertainty statements
  const u: string[] = [];
  if (ctx.src.truncated) u.push('The import stopped at a configured limit: some files of the repository are missing from this snapshot, so the map may be incomplete.');
  const errors = eligible.filter((f) => f.status === 'error');
  if (errors.length) u.push(`${plural(errors.length, 'file')} could not be parsed (${listText(errors.map((f) => f.path), 3)}); they are inventoried and mapped by location only.`);
  const heuristicLangs = byLanguage.filter((l) => FULL_LANGUAGES.has(l.language) && l.capability !== 'full' && l.analyzed > 0).map((l) => l.language);
  if (heuristicLangs.length) u.push(`${listText(heuristicLangs)} ${heuristicLangs.length === 1 ? 'was' : 'were'} parsed with a heuristic fallback parser; calls and imports may be incomplete.`);
  const heuristicParsers = Object.entries(ctx.src.parsers).filter(([, v]) => HEURISTIC_PARSER.test(v)).map(([k]) => k);
  if (heuristicParsers.length && !heuristicLangs.length) u.push(`Heuristic parsers were used for ${listText(heuristicParsers)}; results for those files are approximate.`);
  const inventoryOnly = byLanguage.filter((l) => l.capability === 'inventory' && !['markdown', 'json', 'yaml', 'toml', 'text', 'plaintext'].includes(l.language));
  if (inventoryOnly.length) u.push(`No parser is available for ${listText(inventoryOnly.map((l) => `${l.language} (${l.files})`), 4)}: these files are inventoried and placed by directory only.`);
  if (unresolvedImports) u.push(`${plural(unresolvedImports, 'internal import')} could not be resolved to a file in the snapshot (e.g. ${listText(unresolvedSamples, 3)}).`);
  if (dynamicConstructs) u.push(`${plural(dynamicConstructs, 'dynamic construct')} (computed imports, reflection, dynamic dispatch) cannot be followed statically${dynamicSamples.length ? `, e.g. ${listText(dynamicSamples, 2)}` : ''}.`);
  if (ctx.heuristicCalls.size) u.push(`${plural(ctx.heuristicCalls.size, 'call relation')} ${ctx.heuristicCalls.size === 1 ? 'was' : 'were'} resolved by name matching through imports (labelled inferred, not type-checked).`);
  const significant = entryPoints.filter((e) => e.significant);
  const unmapped = significant.filter((e) => !e.flowId);
  if (unmapped.length) u.push(`${plural(unmapped.length, 'significant entry point')} ${unmapped.length === 1 ? 'has' : 'have'} no traced flow: ${listText(unmapped.map((e) => e.name), 4)} (reasons are listed per entry point).`);
  const partial = flows.filter((f) => f.status === 'partial');
  if (partial.length) u.push(`${plural(partial.length, 'flow')} ${partial.length === 1 ? 'is' : 'are'} partial (unresolved calls, dynamic dispatch or external black boxes).`);
  u.push(...ctx.uncertainties);
  if (!ctx.files.size) u.push('The snapshot is empty: there is nothing to analyze.');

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
    partialFlows: partial.length,
    unresolvedReferences: unresolvedImports + dynamicImports,
    dynamicConstructs,
    redactedValues: ctx.src.redactedValues,
    byLanguage,
    uncertainties: [...new Set(u)],
    contradictions,
    parsers: { ...ctx.src.parsers },
    limits: {
      maxFileBytes: config.limits.maxFileBytes,
      maxTotalBytes: config.limits.maxTotalBytes,
      maxFiles: config.limits.maxFiles,
      truncated: ctx.src.truncated,
    },
  };
}
