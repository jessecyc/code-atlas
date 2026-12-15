/**
 * Offline concept explanations (FR-10/FR-11): curated library text at the chosen depth (general
 * knowledge) kept separate from the project instance (repo-fact with evidence). When a depth is not
 * meaningful for a concept, the curated depth note explains why.
 */
import type { AnswerBlock, Concept } from '@codeatlas/shared';
import { DEPTH_LABELS } from '@codeatlas/shared';
import type { KnowledgeContext } from './types.js';
import { derived, fileRef, nodeOf } from './graph.js';
import { docStatements, hasTerm, negates, stem, words, type DocStatement } from './evidence.js';
import { lib } from './safe.js';
import { conceptBlocks, conceptName, mathConcepts, prerequisiteOrder } from './concepts.js';
import { type ComposeOptions, type Composed, titleFor } from './offline-node.js';
import { blk, bullets, dedupeJumps, esc, fact, general, illustrative, inference, joinList, loc, unknown, type Jump } from './util.js';

/** Documented limitations of the concept's use in this project (README / docstrings of the files where it was detected). */
function qualificationBlocks(ctx: KnowledgeContext, c: Concept, refPaths: Set<string>, lead?: string): AnswerBlock[] {
  const names = [...new Set([c.name, ...c.aliases].map((x) => x.toLowerCase()))].slice(0, 8);
  // content words of the concept (name, aliases, summary): a statement in a file where the concept was
  // detected only counts when it talks about something the concept is about
  const vocab = new Set(words(`${c.name} ${c.aliases.join(' ')} ${c.summary}`).filter((w) => w.length >= 4).map(stem));
  const statements = docStatements(ctx);
  const picked: DocStatement[] = [];
  for (const st of statements) {
    if (picked.length >= 3) break;
    const mentions = names.some((n) => hasTerm(st.stems, n));
    // in the files where the concept was detected, a stated absence/limitation qualifies it even
    // without repeating the concept's name ("there is NO semantic understanding")
    const inRefFile = refPaths.has(st.path) && st.source === 'comment';
    const caveat = /\b(stand-?in|placeholder|approximat\w*|fake|toy|simplified)\b/i.test(st.text);
    const statesAbsence = /\b(no|not|never|without|cannot)\b/i.test(st.text);
    const onTopic = [...st.stems].some((x) => x.length >= 4 && vocab.has(x));
    if ((mentions && (names.some((n) => negates(st, n)) || caveat)) || (inRefFile && statesAbsence && onTopic && st.startLine <= 40)) picked.push(st);
  }
  if (!picked.length) return [];
  return [
    blk(
      'documented',
      `${lead ?? `The repository documents a limitation of how ${esc(c.name)} is used here:`}\n\n${bullets(picked.map((st) => `“${esc(st.text, 260)}” (${loc({ path: st.path, startLine: st.startLine, endLine: st.endLine })})`), 3)}`,
      picked.map((st) => fileRef(ctx, st.path, st.startLine, st.endLine)).filter((r): r is NonNullable<typeof r> => Boolean(r)),
    ),
  ];
}

function projectBlocks(ctx: KnowledgeContext, c: Concept, lim: number): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  const inst = derived(ctx).instanceByConcept.get(c.id);
  if (inst) {
    const nodes = inst.nodeIds.map((id) => nodeOf(ctx, id)).filter((n): n is NonNullable<typeof n> => Boolean(n));
    const text = `In this project: ${esc(inst.role, 400)}${nodes.length ? `\n\nWhere: ${joinList(nodes.map((n) => `**${esc(n.name)}**`), lim)}.` : ''}`;
    const confirmed = inst.evidence.status === 'source-confirmed' || inst.evidence.status === 'runtime-observed';
    // Only source-confirmed detections are repository facts; heuristic readings are labelled inference.
    out.push(
      confirmed
        ? fact(text, [...inst.refs, ...inst.evidence.refs])
        : inference(
            `${text}\n\nThis is a heuristic detection (${inst.evidence.status}): reading this code as ${esc(c.name)} is an inference${inst.evidence.rationale ? ` — ${esc(inst.evidence.rationale.replace(/[.\s]+$/, ''), 200)}` : ''}.`,
            [...inst.refs, ...inst.evidence.refs],
          ),
    );
    out.push(...qualificationBlocks(ctx, c, new Set(inst.refs.map((r) => r.path))));
  }
  const techs = ctx.bundle.technologies.filter((t) => t.conceptIds.includes(c.id));
  if (techs.length) {
    out.push(
      fact(
        `Technologies in this project related to ${esc(c.name)}:\n\n${bullets(
          techs.map((t) => `**${esc(t.name)}** — ${t.used ? `used${t.usageSites[0] ? `, e.g. ${loc(t.usageSites[0])}` : ''}` : 'declared but not referenced from analyzed source'}`),
          lim,
        )}`,
        techs.flatMap((t) => (t.usageSites.length ? t.usageSites : t.declaredIn).slice(0, 1)),
      ),
    );
  }
  if (!inst && !techs.length) {
    out.push(unknown(`${esc(c.name)} was not detected in this project's analyzed source, so there is no project-specific example. Everything below is general knowledge about ${esc(c.name)}, not a description of this project.`));
    out.push(...qualificationBlocks(ctx, c, new Set(), `What the repository's own documentation says about ${esc(c.name)}:`));
  }
  return out;
}

export function composeConceptExplanation(ctx: KnowledgeContext, conceptId: string, opts: ComposeOptions): Composed | null {
  const c = lib.concept(conceptId);
  if (!c) return null;
  const lim = opts.variant === 'shorter' ? 3 : 6;
  const blocks: AnswerBlock[] = [];
  const depth = opts.depth;

  if (opts.variant === 'math') {
    const math = mathConcepts([c.id, ...c.related]);
    if (math.length) for (const m of math.slice(0, 3)) blocks.push(...conceptBlocks(m, depth >= 4 ? depth : 4, 900));
    else blocks.push(unknown(`CodeAtlas's library has no mathematical treatment linked to ${esc(c.name)}.`));
  } else {
    if (depth <= 1 || opts.variant === 'formal') blocks.push(general(`**${c.name}** — ${c.summary}`));
    blocks.push(...conceptBlocks(c, depth, opts.variant === 'shorter' ? 500 : 1400, `**${c.name}** (general knowledge)`));
  }

  // The project-specific part (or the "not detected" notice) comes first, so generic library text is
  // never read as a description of this project.
  if (opts.variant !== 'math') blocks.unshift(...projectBlocks(ctx, c, lim));
  else blocks.push(...projectBlocks(ctx, c, lim));

  if (depth >= 2 && c.misconceptions.length && opts.variant !== 'shorter') {
    blocks.push(general(`Common misconceptions:\n\n${bullets(c.misconceptions, 3)}`));
  }
  if (depth === 3 && c.related.length) {
    blocks.push(general(`Related concepts: ${joinList(c.related.map((id) => `**${esc(conceptName(id))}**`), 6)}.`));
  }
  if (depth >= 5) {
    if (c.tradeoffs.length) blocks.push(general(`Trade-offs:\n\n${bullets(c.tradeoffs, 5)}`));
    if (c.failureModes.length) blocks.push(general(`Failure modes:\n\n${bullets(c.failureModes, 4)}`));
    if (c.alternatives.length) blocks.push(general(`Alternatives: ${joinList(c.alternatives.map((id) => `**${esc(conceptName(id))}**`), 5)}.`));
  }
  if (depth >= 2 && c.references.length && opts.variant !== 'shorter') {
    blocks.push(general(`References:\n\n${bullets(c.references.map((r) => `[${esc(r.title, 100)}](${r.url})${r.kind === 'official' ? ' (official)' : ''}`), 4)}`));
  }
  if (opts.style === 'analogy' && depth <= 1 && opts.variant !== 'formal' && c.depths[0] && depth !== 0) {
    blocks.push(illustrative(`Intuition (from the D0 level): ${c.depths[0].split('\n\n')[0].slice(0, 400)}`));
  }
  if (opts.variant === 'shorter') blocks.splice(3);

  const { ordered, known } = prerequisiteOrder(c.prerequisites, ctx.mastery);
  const prerequisites = ordered.filter((id) => id !== c.id).slice(0, 8);
  if (prerequisites.length && opts.variant !== 'shorter' && depth >= 3) {
    blocks.push(
      general(
        `Prerequisites (in study order): ${joinList(prerequisites.map((id) => `**${esc(conceptName(id))}**`), 6)}.${known.length ? ` Already practiced: ${joinList(known.map((id) => esc(conceptName(id))), 4)}.` : ''}`,
      ),
    );
  }

  const inst = derived(ctx).instanceByConcept.get(c.id);
  const jumps: Jump[] = [
    ...(inst?.nodeIds ?? []).slice(0, 3).map((id) => ({ label: `Where it appears: ${nodeOf(ctx, id)?.name ?? id}`, target: { type: 'node' as const, nodeId: id } })),
    ...(inst?.refs ?? []).slice(0, 1).map((r) => ({ label: `Open ${r.path}`, target: { type: 'code' as const, path: r.path, startLine: r.startLine, endLine: r.endLine } })),
    ...prerequisites.slice(0, 3).map((id) => ({ label: `Prerequisite: ${conceptName(id)}`, target: { type: 'concept' as const, conceptId: id } })),
    ...(depth < 5 ? [{ label: `Go deeper: ${DEPTH_LABELS[(depth + 1) as 1 | 2 | 3 | 4 | 5]}`, target: { type: 'concept' as const, conceptId: c.id, depth: (depth + 1) as 1 | 2 | 3 | 4 | 5 } }] : []),
  ];
  return {
    title: titleFor(c.name, depth, opts.variant),
    blocks,
    jumps: dedupeJumps(jumps),
    prerequisites,
  };
}
