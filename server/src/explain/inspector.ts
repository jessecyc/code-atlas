/**
 * FR-08 inspector: ten progressively expandable sections for a node, built only from evidence.
 * Sections without evidence are 'unavailable' (or 'not-applicable') with a reason - never filler.
 */
import type { AnswerBlock, ArchNode, InspectorSection, SourceRef } from '@codeatlas/shared';
import type { KnowledgeContext } from './types.js';
import {
  derived,
  enclosingSymbol,
  fileLines,
  fileRef,
  incoming,
  linkedTests,
  nodeConceptIds,
  nodeEntryPoints,
  nodeFilePaths,
  nodeFlows,
  nodeSymbols,
  nodeTechs,
  outgoing,
  stepsInNode,
} from './graph.js';
import { lib, queries } from './safe.js';
import { conceptName, prerequisiteOrder } from './concepts.js';
import { findTimeoutRetry, hasErrorHandling } from './patterns.js';
import { transitionsText } from './offline-node.js';
import { fitsLanguages, languagesOf, rationaleFor } from './evidence.js';
import { blk, bullets, code, esc, fact, general, illustrative, inference, joinList, loc, plural, unknown } from './util.js';

type Key = InspectorSection['key'];

const TITLES: Record<Key, string> = {
  what: 'What is it?',
  why: 'Why does it exist?',
  where: 'Where does it live?',
  how: 'How does it work?',
  relationships: 'What uses it / what does it use?',
  technologies: 'Which technologies and concepts does it use?',
  risks: 'What could go wrong?',
  'change-impact': 'What if we change or remove it?',
  verify: 'How do I verify it?',
  'learn-next': 'What should I learn next?',
};

function section(key: Key, blocks: AnswerBlock[], unavailableReason: string): InspectorSection {
  return blocks.length
    ? { key, title: TITLES[key], status: 'available', blocks }
    : { key, title: TITLES[key], status: 'unavailable', reason: unavailableReason, blocks: [] };
}

function na(key: Key, reason: string, blocks: AnswerBlock[] = []): InspectorSection {
  return { key, title: TITLES[key], status: 'not-applicable', reason, blocks };
}

function firstRef(e: { evidence: { refs: SourceRef[] } }): SourceRef | undefined {
  return e.evidence.refs[0];
}

// ---------------------------------------------------------------------------

function what(ctx: KnowledgeContext, node: ArchNode): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  const text = `${esc(node.summary || node.name, 400)} (${node.kind}, ${node.level}, ${node.layer} layer)`;
  out.push(
    node.evidence.status === 'source-confirmed' || node.evidence.status === 'runtime-observed'
      ? fact(text, node.evidence.refs)
      : inference(`${text}. Evidence: ${node.evidence.status}${node.evidence.rationale ? ` — ${esc(node.evidence.rationale, 200)}` : ''}.`, node.evidence.refs),
  );
  if (node.aiSummary) {
    out.push(inference(`AI-written summary (${esc(node.aiSummary.model, 60)}, not verified): ${esc(node.aiSummary.text, 500)}`, node.aiSummary.refs));
  }
  return out;
}

function why(ctx: KnowledgeContext, node: ArchNode): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  if (node.documented) out.push(blk('documented', `Documented rationale: “${esc(node.documented.text, 500)}”`, [node.documented.ref]));
  // a component's purpose is often documented in its files' docstrings / header comments
  if (!node.documented && (node.level === 'A1' || node.level === 'A2')) {
    const fileDocs = (derived(ctx).children.get(node.id) ?? []).filter((c) => c.level === 'A3' && c.documented).slice(0, 4);
    if (fileDocs.length) {
      out.push(
        blk(
          'documented',
          `Documented purpose of its files:\n\n${bullets(fileDocs.map((c) => `${code(c.files[0] ?? c.name, 100)}: “${esc(c.documented!.text, 220)}”`), 4)}`,
          fileDocs.map((c) => c.documented!.ref),
        ),
      );
    }
  }
  const files = new Set(nodeFilePaths(ctx, node));
  for (const t of nodeTechs(ctx, node).slice(0, 8)) {
    const local = t.usageSites.filter((u) => files.has(u.path));
    if (!local.length && files.size) continue;
    const doc = t.documentedRationale ?? rationaleFor(ctx, [t.name, t.id.replace(/^tech:/, '')], new Set(local.map((u) => u.path)));
    if (doc) out.push(blk('documented', `Why ${esc(t.name)} is used (documented at ${loc(doc.ref)}): “${esc(doc.text, 300)}”`, [doc.ref]));
    if (out.filter((b) => b.type === 'documented').length >= 3) break;
  }
  const users = incoming(ctx, node.id).filter((x) => x.edge.kind !== 'tests' && x.node.kind !== 'actor');
  const flows = nodeFlows(ctx, node);
  if (users.length || flows.length) {
    const parts: string[] = [];
    if (flows.length) parts.push(`it takes part in ${joinList(flows.map((f) => `“${esc(f.name, 60)}”`), 3)}`);
    if (users.length) parts.push(`${joinList(users.map((x) => `**${esc(x.node.name)}**`), 3)} ${users.length === 1 ? 'depends' : 'depend'} on it`);
    out.push(
      inference(`Inferred from its relationships (not a documented reason): ${parts.join(', and ')}, so it exists to serve those needs.`, [
        ...flows.map((f) => f.trigger.ref),
        ...users.map((x) => firstRef(x.edge)),
      ]),
    );
    if (!out.some((b) => b.type === 'documented')) out.push(unknown('No documented rationale was found in the README, docs, or the docstrings and comments of its files.'));
  }
  return out;
}

function where(ctx: KnowledgeContext, node: ArchNode): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  const crumbs = queries.breadcrumb(ctx, node.id).map((c) => esc(c.name, 50));
  const files = nodeFilePaths(ctx, node);
  if (files.length) {
    out.push(
      fact(
        `${plural(files.length, 'file')}${crumbs.length > 1 ? ` · location: ${crumbs.join(' › ')}` : ''}:\n\n${bullets(files.map((p) => code(p, 140)), 8)}`,
        files.slice(0, 6).map((p) => fileRef(ctx, p)),
      ),
    );
  }
  const syms = nodeSymbols(ctx, node, 6);
  if (syms.length) out.push(fact(`Key symbols:\n\n${bullets(syms.map((s) => `${code(s.qualifiedName, 80)} (${s.kind}) — ${loc(s)}`), 6)}`, syms.map((s) => fileRef(ctx, s.path, s.startLine, s.endLine, s.qualifiedName))));
  const eps = nodeEntryPoints(ctx, node);
  if (eps.length) out.push(fact(`Entry points: ${joinList(eps.map((e) => `${code(e.name, 80)} (${loc(e.ref)})`), 6)}.`, eps.map((e) => e.ref)));
  const configs = ctx.bundle.deployment.units.filter((u) => u.dependsOn.includes(node.id) || u.name.toLowerCase() === node.name.toLowerCase() || files.some((f) => u.ref.path === f));
  if (configs.length) out.push(fact(`Deployment/run configuration: ${joinList(configs.map((u) => `${esc(u.name, 60)} (${u.kind})`), 4)} — configuration only, not observed deployment.`, configs.map((u) => u.ref)));
  return out;
}

function how(ctx: KnowledgeContext, node: ArchNode): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  for (const f of nodeFlows(ctx, node).slice(0, 2)) {
    const steps = stepsInNode(ctx, f, node)
      .filter((s) => !s.isSubstep)
      .slice(0, 6);
    if (!steps.length) continue;
    out.push(
      fact(
        `In **${esc(f.name)}**:\n\n${bullets(
          steps.map(
            (s) =>
              `${esc(s.title, 80)} (${s.kind})${s.inputs ? ` — in: ${esc(s.inputs, 80)}` : ''}${s.outputs ? ` — out: ${esc(s.outputs, 80)}` : ''}${s.stateChanges ? ` — state: ${esc(s.stateChanges, 80)}` : ''}${transitionsText(f, s)}`,
          ),
          6,
        )}`,
        steps.map((s) => s.ref ?? s.evidence.refs[0]),
      ),
    );
    const ex = steps.find((s) => s.example && (s.example.input || s.example.output));
    if (ex?.example) {
      out.push(
        illustrative(
          `Readable example for “${esc(ex.title, 60)}” (illustrative, not actual data):${ex.example.input ? ` in ${code(ex.example.input, 140)}` : ''}${ex.example.output ? ` → out ${code(ex.example.output, 140)}` : ''}`,
        ),
      );
    }
  }
  const outs = outgoing(ctx, node.id).filter((x) => x.edge.kind !== 'imports' && x.edge.kind !== 'tests');
  const effects = outs.filter((x) => ['writes', 'publishes', 'http', 'invokes-ai'].includes(x.edge.kind));
  if (effects.length) {
    out.push(fact(`Side effects: ${joinList(effects.map((x) => `${x.edge.kind} → **${esc(x.node.name)}**${x.edge.async ? ' (async)' : ''}`), 5)}.`, effects.map((x) => firstRef(x.edge))));
  }
  const deps = outs.filter((x) => !effects.includes(x));
  if (deps.length) out.push(fact(`Depends on: ${joinList(deps.map((x) => `**${esc(x.node.name)}** (${x.edge.kind})`), 6)}.`, deps.map((x) => firstRef(x.edge))));
  return out;
}

function relationships(ctx: KnowledgeContext, node: ArchNode): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  const inc = incoming(ctx, node.id);
  const outg = outgoing(ctx, node.id);
  if (inc.length) out.push(fact(`Used by:\n\n${bullets(inc.map((x) => `**${esc(x.node.name)}** — ${esc(x.edge.label || x.edge.kind, 80)}`), 8)}`, inc.map((x) => firstRef(x.edge))));
  if (outg.length) out.push(fact(`Uses:\n\n${bullets(outg.map((x) => `**${esc(x.node.name)}** — ${esc(x.edge.label || x.edge.kind, 80)}`), 8)}`, outg.map((x) => firstRef(x.edge))));
  const flows = nodeFlows(ctx, node);
  if (flows.length) out.push(fact(`Participates in: ${joinList(flows.map((f) => `**${esc(f.name, 60)}**`), 6)}.`, flows.map((f) => f.trigger.ref ?? f.evidence.refs[0])));
  return out;
}

function technologies(ctx: KnowledgeContext, node: ArchNode): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  const techs = nodeTechs(ctx, node);
  if (techs.length) {
    out.push(
      fact(
        `Technologies:\n\n${bullets(
          techs.map((t) => `**${esc(t.name)}**${t.version ? ` ${code(t.version, 30)}` : ''} (${t.category}) — ${t.used ? 'used in source' : 'declared only'}${t.notes.length ? `; ${esc(t.notes[0], 100)}` : ''}`),
          8,
        )}`,
        techs.flatMap((t) => {
          // cite a usage inside this part; another component's file would be misleading
          const files = new Set(nodeFilePaths(ctx, node));
          const local = t.usageSites.filter((u) => files.has(u.path));
          return (local.length ? local : t.declaredIn).slice(0, 1);
        }),
      ),
    );
  }
  const concepts = nodeConceptIds(ctx, node, false)
    .map((id) => lib.concept(id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));
  if (concepts.length) {
    out.push(general(`Concept cards (open at any depth):\n\n${bullets(concepts.map((c) => `**${esc(c.name)}** — ${esc(c.summary, 160)}`), 6)}`));
  }
  return out;
}

function risks(ctx: KnowledgeContext, node: ArchNode): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  const syms = nodeSymbols(ctx, node, 40);
  const unresolved = [...new Set(syms.flatMap((s) => s.unresolvedCalls))];
  if (unresolved.length) {
    out.push(
      unknown(
        `${plural(unresolved.length, 'call')} could not be resolved statically (${joinList(unresolved.slice(0, 4).map((u) => code(u, 50)), 4)}); behaviour behind them is not verified.`,
        syms.filter((s) => s.unresolvedCalls.length).slice(0, 3).map((s) => fileRef(ctx, s.path, s.startLine, s.endLine, s.qualifiedName)).filter((r): r is SourceRef => Boolean(r)),
      ),
    );
  }
  // one finding per write site (the same site appears in every flow that passes through it)
  const sites = new Map<string, { sym: { qualifiedName: string }; ref: SourceRef; flows: string[] }>();
  for (const f of nodeFlows(ctx, node)) {
    const writes = stepsInNode(ctx, f, node).filter((s) => s.kind === 'write');
    for (const w of writes) {
      if (!w.ref?.startLine) continue;
      const key = `${w.ref.path}:${w.ref.startLine}`;
      const known = sites.get(key);
      if (known) {
        if (!known.flows.includes(f.name)) known.flows.push(f.name);
        continue;
      }
      const sym = enclosingSymbol(ctx, w.ref.path, w.ref.startLine);
      const lines = fileLines(ctx, w.ref.path);
      if (sym && lines && !hasErrorHandling(lines.slice(sym.startLine - 1, sym.endLine))) sites.set(key, { sym, ref: w.ref, flows: [f.name] });
    }
    if (writes.length && !f.hasErrorPath) out.push(inference(`Flow “${esc(f.name, 60)}” writes data but has no mapped error path.`, writes.map((w) => w.ref)));
  }
  for (const site of [...sites.values()].slice(0, 6)) {
    out.push(
      inference(
        `Write without local error handling: ${code(site.sym.qualifiedName, 70)} writes at ${loc(site.ref)} with no try/catch (pattern check), in ${site.flows.length === 1 ? `flow “${esc(site.flows[0], 60)}”` : `${plural(site.flows.length, 'flow')} (${joinList(site.flows.map((n) => `“${esc(n, 40)}”`), 3)})`}.`,
        [site.ref],
      ),
    );
  }
  if (sites.size > 6) out.push(inference(`${plural(sites.size - 6, 'more write site')} without local error handling (pattern check).`));
  const external = outgoing(ctx, node.id).filter((x) => x.node.external || x.edge.kind === 'http' || x.edge.kind === 'invokes-ai');
  for (const x of external.slice(0, 3)) {
    const r = x.edge.evidence.refs.find((ref) => ref.startLine);
    if (!r?.startLine) continue;
    const lines = fileLines(ctx, r.path);
    if (!lines) continue;
    const sym = enclosingSymbol(ctx, r.path, r.startLine);
    const from = sym ? sym.startLine : Math.max(1, r.startLine - 15);
    const to = sym ? sym.endLine : Math.min(lines.length, r.startLine + 15);
    if (!findTimeoutRetry(lines.slice(from - 1, to), from).length) {
      out.push(inference(`External call to **${esc(x.node.name)}** at ${loc(r)} has no timeout or retry handling nearby (pattern check).`, [r]));
    }
  }
  const declaredOnly = nodeTechs(ctx, node).filter((t) => t.declared && !t.used);
  if (declaredOnly.length) {
    out.push(fact(`Declared but not used in analyzed source: ${joinList(declaredOnly.map((t) => `**${esc(t.name)}**`), 5)}.`, declaredOnly.flatMap((t) => t.declaredIn.slice(0, 1))));
  }
  const gaps = nodeFlows(ctx, node).filter((f) => f.status === 'partial');
  if (gaps.length) out.push(unknown(`Partially mapped flows: ${joinList(gaps.map((f) => `“${esc(f.name, 60)}”${f.gaps[0] ? ` (${esc(f.gaps[0], 100)})` : ''}`), 3)}.`));
  const tests = linkedTests(ctx, node);
  if (!tests.direct.length && !node.external && node.kind !== 'test-suite' && node.layer !== 'test' && (node.level === 'A1' || node.level === 'A2' || node.level === 'A3')) {
    out.push(
      tests.viaParent
        ? inference(`No test references this part directly; tests of the enclosing **${esc(tests.viaParent.parent.name)}** (${joinList(tests.viaParent.tests.map((t) => code(t, 80)), 3)}) may exercise it indirectly.`, tests.viaParent.tests.slice(0, 3).map((t) => fileRef(ctx, t)))
        : unknown('No test was linked to this part (directly or through its enclosing component), so its behaviour is not covered by detected tests.'),
    );
  }
  const evidenceBased = out.length;
  const concept = nodeConceptIds(ctx, node)
    .map((id) => lib.concept(id))
    .find((c) => c && c.failureModes.length);
  const fitting = concept ? concept.failureModes.filter((t) => fitsLanguages(t, languagesOf(ctx, nodeFilePaths(ctx, node).slice(0, 200)))) : [];
  if (concept && evidenceBased && fitting.length) {
    out.push(general(`Hypothetical risks (general failure modes of ${esc(concept.name)}, not observed in this project):\n\n${bullets(fitting, 3)}`));
  }
  return out;
}

function changeImpact(ctx: KnowledgeContext, node: ArchNode): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  const impact = queries.impact(ctx, node.id, 3);
  const direct = incoming(ctx, node.id).filter((x) => x.edge.kind !== 'tests');
  if (impact.length) {
    out.push(
      fact(
        `Known dependents (${plural(impact.length, 'part')}):\n\n${bullets(impact.map((i) => `**${esc(i.name)}** — distance ${i.distance}, via ${esc(i.via, 30)}`), 8)}`,
        direct.map((x) => firstRef(x.edge)),
      ),
    );
    const flows = nodeFlows(ctx, node);
    if (flows.length) out.push(fact(`Flows that would change: ${joinList(flows.map((f) => `“${esc(f.name, 60)}”`), 5)}.`, flows.map((f) => f.trigger.ref)));
  } else {
    out.push(inference(`No dependents were found in the analyzed source. Removing ${esc(node.name)} looks low-impact statically, but dynamic or external usage is not visible.`));
  }
  const unresolvedTotal = ctx.bundle.coverage?.unresolvedReferences ?? 0;
  if (unresolvedTotal > 0) {
    out.push(unknown(`Uncertainty: ${plural(unresolvedTotal, 'reference')} in this snapshot could not be resolved, so some dependents may be missing from this list.`));
  }
  const c = nodeConceptIds(ctx, node)
    .map((id) => lib.concept(id))
    .find((x) => x && (x.alternatives.length || x.tradeoffs.length));
  if (c) {
    out.push(
      general(
        `Alternatives and trade-offs for ${esc(c.name)} (general knowledge):${c.alternatives.length ? ` alternatives include ${joinList(c.alternatives.map((a) => esc(conceptName(a))), 4)}.` : ''}${
          c.tradeoffs.length ? `\n\n${bullets(c.tradeoffs, 3)}` : ''
        }`,
      ),
    );
  }
  return out;
}

interface ScriptHit {
  manifest: string;
  name: string;
  command: string;
  line: number | null;
}

function testScripts(ctx: KnowledgeContext, node: ArchNode): ScriptHit[] {
  const files = nodeFilePaths(ctx, node);
  if (!files.length) return [];
  const dirs = files.map((f) => (f.includes('/') ? f.slice(0, f.lastIndexOf('/') + 1) : ''));
  const manifests = ctx.bundle.inventory.filter(
    (f) => f.status !== 'excluded' && (f.path === 'package.json' || f.path.endsWith('/package.json') || /(^|\/)(pyproject\.toml|pytest\.ini|tox\.ini|setup\.cfg|Makefile)$/.test(f.path)),
  );
  const rel = manifests
    .map((m) => ({ m, dir: m.path.includes('/') ? m.path.slice(0, m.path.lastIndexOf('/') + 1) : '' }))
    .filter(({ dir }) => dir === '' || dirs.some((d) => d.startsWith(dir)))
    .sort((a, b) => b.dir.length - a.dir.length)
    .slice(0, 4);
  const hits: ScriptHit[] = [];
  for (const { m } of rel) {
    const lines = fileLines(ctx, m.path);
    if (!lines) continue;
    if (m.path.endsWith('package.json')) {
      let scripts: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(lines.join('\n')) as { scripts?: Record<string, unknown> };
        scripts = parsed.scripts && typeof parsed.scripts === 'object' ? parsed.scripts : {};
      } catch {
        continue;
      }
      for (const [name, cmd] of Object.entries(scripts)) {
        if (typeof cmd !== 'string' || !/test|spec|e2e|check|lint|typecheck|verify|vitest|jest|mocha|playwright|cypress/i.test(`${name} ${cmd}`)) continue;
        const idx = lines.findIndex((l) => l.includes(`"${name}"`));
        hits.push({ manifest: m.path, name, command: cmd, line: idx >= 0 ? idx + 1 : null });
      }
    } else {
      const idx = lines.findIndex((l) => /\[tool\.pytest|\[pytest\]|\[tool:pytest\]|^test\s*:/.test(l));
      if (idx >= 0) hits.push({ manifest: m.path, name: m.path.endsWith('Makefile') ? 'make test' : 'pytest configuration', command: lines[idx].trim(), line: idx + 1 });
    }
  }
  return hits.slice(0, 6);
}

function verify(ctx: KnowledgeContext, node: ArchNode): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  const tests = linkedTests(ctx, node);
  if (tests.direct.length) {
    out.push(fact(`Tests that exercise it:\n\n${bullets(tests.direct.map((t) => code(t, 120)), 8)}`, tests.direct.slice(0, 6).map((t) => fileRef(ctx, t))));
  } else if (tests.viaParent) {
    out.push(
      fact(
        `No test references it directly. Tests of the enclosing **${esc(tests.viaParent.parent.name)}** may exercise it indirectly:\n\n${bullets(tests.viaParent.tests.map((t) => code(t, 120)), 8)}`,
        tests.viaParent.tests.slice(0, 6).map((t) => fileRef(ctx, t)),
      ),
    );
  }
  const scripts = testScripts(ctx, node);
  if (scripts.length) {
    out.push(
      fact(
        `Commands defined in the repository (shown as text — CodeAtlas never runs imported commands):\n\n${bullets(
          scripts.map((s) => `${code(s.name, 40)}: ${code(s.command, 120)} (${code(s.manifest, 80)})`),
          6,
        )}`,
        scripts.map((s) => (s.line ? fileRef(ctx, s.manifest, s.line, s.line) : fileRef(ctx, s.manifest))),
      ),
    );
  }
  if (scripts.length && !tests.direct.length && !tests.viaParent) out.unshift(unknown('No test file was linked to this part; the commands below run the project’s tests in general.'));
  if (out.length) {
    const eps = nodeEntryPoints(ctx, node).filter((e) => e.kind === 'http-route');
    if (eps.length) out.push(fact(`Manual check: exercise ${code(`${eps[0].method ?? ''} ${eps[0].route ?? eps[0].name}`.trim())} and compare the result with the flow description.`, [eps[0].ref]));
  }
  return out;
}

function learnNext(ctx: KnowledgeContext, node: ArchNode): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  const ids = nodeConceptIds(ctx, node).filter((id) => lib.concept(id));
  if (ids.length) {
    const { ordered, known } = prerequisiteOrder(ids, ctx.mastery);
    const next = ordered.slice(0, 5);
    if (next.length) {
      out.push(
        general(
          `Suggested order (prerequisites first):\n\n${next
            .map((id, i) => `${i + 1}. **${esc(conceptName(id))}**${ids.includes(id) ? ' — used here' : ' — prerequisite'}`)
            .join('\n')}${known.length ? `\n\nAlready practiced or demonstrated: ${joinList(known.map((id) => esc(conceptName(id))), 4)}.` : ''}`,
        ),
      );
    } else if (known.length) {
      out.push(general(`You have already practiced the related concepts (${joinList(known.map((id) => esc(conceptName(id))), 4)}). Try explaining this part at D5 next.`));
    }
  }
  const sym = nodeSymbols(ctx, node, 1)[0];
  const flow = nodeFlows(ctx, node)[0];
  if (flow) {
    out.push(
      illustrative(`Suggested check: without looking, predict which part **${esc(node.name)}** hands work to next in “${esc(flow.name, 60)}”, then verify in the Flow Lab.`),
    );
  } else if (sym) {
    out.push(illustrative(`Suggested check: locate where ${code(sym.qualifiedName, 70)} is defined and explain in one sentence what it returns.`));
  }
  return out;
}

export function buildSections(ctx: KnowledgeContext, nodeId: string): InspectorSection[] {
  const node = derived(ctx).nodeById.get(nodeId) ?? ctx.ix?.nodeById?.get(nodeId);
  const keys = Object.keys(TITLES) as Key[];
  if (!node) return keys.map((k) => ({ key: k, title: TITLES[k], status: 'unavailable' as const, reason: 'This node does not exist in this revision.', blocks: [] }));

  const external = node.external;
  const sections: InspectorSection[] = [
    section('what', what(ctx, node), 'No summary was produced for this node.'),
    section('why', why(ctx, node), 'No documented rationale found, and no relationships or flows to infer one from.'),
    external
      ? na('where', 'External system: its implementation is outside this snapshot. See relationships for the call sites.')
      : section('where', where(ctx, node), 'No source files, symbols or entry points are mapped to this node.'),
    external
      ? na('how', 'External system: its internals are not in this snapshot.', how(ctx, node))
      : section('how', how(ctx, node), 'No flow steps, calls or side effects were mapped for this node.'),
    section('relationships', relationships(ctx, node), 'No incoming or outgoing relationships were detected.'),
    section('technologies', technologies(ctx, node), 'No technologies or concepts were linked to this node.'),
    section('risks', risks(ctx, node), 'No evidence-based risks were found (no unresolved calls, unhandled writes, unguarded external calls or declared-only dependencies).'),
    section('change-impact', changeImpact(ctx, node), 'Impact could not be computed.'),
    external
      ? na('verify', 'External system: verify it through its own documentation; tests here can only exercise the integration.', verify(ctx, node))
      : section('verify', verify(ctx, node), 'No tests or test commands related to this node were detected.'),
    section('learn-next', learnNext(ctx, node), 'No concepts are linked to this node yet.'),
  ];
  return sections;
}
