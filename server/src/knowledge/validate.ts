/**
 * Concept-library integrity checks and the canonical concept-id registry.
 *
 * The canonical list mirrors PLAN.md section 4. Every cross-file reference
 * (prerequisites / related / alternatives), every catalog `conceptIds` entry
 * and every detected ConceptInstance must use ids from this list.
 *
 * `validateConceptLibrary` reports problems instead of throwing so the test
 * suite (and the orchestrator) can print a readable list of what to fix.
 */
import type { Concept, Depth } from '@codeatlas/shared';

// ---------------------------------------------------------------------------
// Canonical concept ids (PLAN.md section 4)
// ---------------------------------------------------------------------------

export const CANONICAL_CONCEPT_GROUPS = {
  fundamentals: [
    'functions-and-call-stack',
    'modules-and-imports',
    'asynchronous-programming',
    'event-loop',
    'error-handling',
    'classes-and-objects',
    'type-systems',
    'data-structures',
    'algorithmic-complexity',
  ],
  architecture: [
    'layered-architecture',
    'separation-of-concerns',
    'repository-pattern',
    'dependency-injection',
    'event-driven-architecture',
    'monorepos',
    'client-server-model',
  ],
  web: ['http', 'rest-api', 'json', 'dom-and-events', 'fetch-and-ajax', 'single-page-applications', 'react-components', 'react-hooks', 'cors'],
  backend: [
    'nodejs-runtime',
    'express-framework',
    'middleware',
    'input-validation',
    'python-web-frameworks',
    'configuration-and-environment',
    'logging-and-observability',
    'caching',
    'cli-applications',
  ],
  database: ['relational-databases', 'sql', 'database-transactions', 'database-indexes', 'orm', 'sqlite', 'key-value-stores'],
  devops: ['containers', 'container-orchestration', 'ci-cd', 'package-management'],
  security: ['authentication', 'authorization', 'secrets-management', 'sql-injection', 'cross-site-scripting', 'prompt-injection'],
  testing: ['unit-testing', 'integration-testing', 'test-doubles'],
  'ai-ml': [
    'large-language-models',
    'prompt-engineering',
    'tool-calling',
    'structured-outputs',
    'ai-agents',
    'agent-orchestration-graphs',
    'embeddings',
    'vector-search',
    'approximate-nearest-neighbor',
    'retrieval-augmented-generation',
    'text-chunking',
    'lexical-search-bm25',
    'hybrid-search',
    'reciprocal-rank-fusion',
    'reranking',
    'llm-evaluation',
    'machine-learning-basics',
    'train-validation-test-split',
    'overfitting-and-regularization',
    'two-tower-retrieval',
    'ranking-metrics',
  ],
  data: [
    'etl-pipelines',
    'batch-vs-streaming',
    'message-brokers',
    'event-time-and-watermarks',
    'idempotency-and-deduplication',
    'data-lineage',
    'dataframes',
    'workflow-orchestration',
    'checkpointing-and-recovery',
  ],
  statistics: [
    'probability-basics',
    'descriptive-statistics',
    'hypothesis-testing',
    'p-values',
    'confidence-intervals',
    'ab-testing',
    'variance-reduction-cuped',
    'linear-regression',
    'causal-inference',
  ],
  math: ['vectors', 'dot-product', 'cosine-similarity', 'matrices', 'graphs-and-graph-theory'],
  distributed: ['retries-and-backoff', 'rate-limiting', 'queues-and-backpressure'],
} as const;

export type ConceptGroup = keyof typeof CANONICAL_CONCEPT_GROUPS;

/** A canonical concept slug, e.g. "event-loop" (compile-time checked). */
export type CanonicalConceptSlug = (typeof CANONICAL_CONCEPT_GROUPS)[ConceptGroup][number];

/** A canonical concept id, e.g. "concept:event-loop". */
export type CanonicalConceptId = `concept:${CanonicalConceptSlug}`;

/** Build a canonical id from a compile-time-checked slug. */
export function cid(slug: CanonicalConceptSlug): CanonicalConceptId {
  return `concept:${slug}`;
}

export const CANONICAL_CONCEPT_IDS: ReadonlySet<string> = new Set(
  Object.values(CANONICAL_CONCEPT_GROUPS).flatMap((slugs) => slugs.map((s) => `concept:${s}`)),
);

export function isCanonicalConceptId(id: string): id is CanonicalConceptId {
  return CANONICAL_CONCEPT_IDS.has(id);
}

/** Which PLAN.md group a canonical id belongs to (null for non-canonical ids). */
export function conceptGroupOf(id: string): ConceptGroup | null {
  for (const [group, slugs] of Object.entries(CANONICAL_CONCEPT_GROUPS) as [ConceptGroup, readonly string[]][]) {
    if (slugs.some((s) => `concept:${s}` === id)) return group;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Library validation
// ---------------------------------------------------------------------------

export type ConceptProblemKind =
  | 'duplicate-id'
  | 'bad-id-format'
  | 'non-canonical-id'
  | 'missing-name'
  | 'missing-summary'
  | 'missing-depths'
  | 'missing-depth-note'
  | 'dangling-prerequisite'
  | 'dangling-related'
  | 'dangling-alternative'
  | 'pending-reference'
  | 'self-reference'
  | 'prerequisite-cycle'
  | 'bad-check'
  | 'duplicate-check-id'
  | 'bad-reference'
  | 'wrong-source';

export interface ConceptProblem {
  kind: ConceptProblemKind;
  /** errors must be fixed; warnings are quality notes */
  severity: 'error' | 'warning';
  conceptId: string;
  message: string;
}

export interface ValidateOptions {
  /**
   * Ids that are expected to exist but whose authoring file has not landed yet
   * (e.g. another agent's concept group). References to them are reported as
   * 'pending-reference' warnings instead of dangling errors.
   */
  pendingIds?: ReadonlySet<string>;
  /** Warn about ids outside the canonical PLAN.md list (default true). */
  requireCanonical?: boolean;
}

const ALL_DEPTHS: Depth[] = [0, 1, 2, 3, 4, 5];

/**
 * Validate a concept library. Checks duplicate ids, reference integrity,
 * prerequisite cycles, missing content and malformed checks/references.
 */
export function validateConceptLibrary(concepts: Concept[], opts: ValidateOptions = {}): ConceptProblem[] {
  const problems: ConceptProblem[] = [];
  const push = (kind: ConceptProblemKind, severity: ConceptProblem['severity'], conceptId: string, message: string) =>
    problems.push({ kind, severity, conceptId, message });
  const requireCanonical = opts.requireCanonical ?? true;
  const pending = opts.pendingIds ?? new Set<string>();

  // ids ---------------------------------------------------------------------
  const ids = new Set<string>();
  for (const c of concepts) {
    if (ids.has(c.id)) push('duplicate-id', 'error', c.id, `Concept id "${c.id}" is defined more than once.`);
    ids.add(c.id);
    if (!/^concept:[a-z0-9]+(-[a-z0-9]+)*$/.test(c.id)) {
      push('bad-id-format', 'error', c.id, `Concept id "${c.id}" must look like "concept:<kebab-slug>".`);
    }
    if (requireCanonical && !CANONICAL_CONCEPT_IDS.has(c.id)) {
      push('non-canonical-id', 'warning', c.id, `Concept id "${c.id}" is not in the canonical PLAN.md list.`);
    }
  }

  // content and references ----------------------------------------------------
  const checkIds = new Map<string, string>();
  for (const c of concepts) {
    if (!c.name?.trim()) push('missing-name', 'error', c.id, 'Concept has no name.');
    if (!c.summary?.trim()) push('missing-summary', 'error', c.id, 'Concept has no summary.');
    if (c.source !== 'curated' && c.source !== 'ai') push('wrong-source', 'error', c.id, `Unknown source "${String(c.source)}".`);

    const present = ALL_DEPTHS.filter((d) => typeof c.depths?.[d] === 'string' && c.depths[d]!.trim().length > 0);
    if (present.length === 0) push('missing-depths', 'error', c.id, 'Concept has no depth content at all.');
    for (const d of ALL_DEPTHS) {
      if (!present.includes(d) && !c.depthNotes?.[d]?.trim()) {
        push('missing-depth-note', 'warning', c.id, `Depth D${d} is missing and depthNotes does not explain why.`);
      }
    }

    const refLists: [string[], 'dangling-prerequisite' | 'dangling-related' | 'dangling-alternative', string][] = [
      [c.prerequisites ?? [], 'dangling-prerequisite', 'prerequisite'],
      [c.related ?? [], 'dangling-related', 'related'],
      [c.alternatives ?? [], 'dangling-alternative', 'alternative'],
    ];
    for (const [list, kind, label] of refLists) {
      for (const ref of list) {
        if (ref === c.id) {
          push('self-reference', 'error', c.id, `Concept lists itself as ${label}.`);
        } else if (!ids.has(ref)) {
          if (pending.has(ref)) {
            push('pending-reference', 'warning', c.id, `${label} "${ref}" belongs to a concept file that has not landed yet.`);
          } else {
            push(kind, 'error', c.id, `${label} "${ref}" does not exist in the library.`);
          }
        }
      }
    }

    for (const r of c.references ?? []) {
      if (!/^https:\/\/[^\s]+$/.test(r.url) || !r.title?.trim() || (r.kind !== 'official' && r.kind !== 'reference')) {
        push('bad-reference', 'error', c.id, `Reference "${r.title}" (${r.url}) must have a title, an https URL and kind official|reference.`);
      }
    }

    for (const chk of c.checks ?? []) {
      const where = `check "${chk.id}"`;
      if (checkIds.has(chk.id)) push('duplicate-check-id', 'error', c.id, `${where} id is also used by ${checkIds.get(chk.id)}.`);
      checkIds.set(chk.id, c.id);
      if (!Array.isArray(chk.options) || chk.options.length < 2) {
        push('bad-check', 'error', c.id, `${where} needs at least two options.`);
      } else if (!Number.isInteger(chk.answerIndex) || chk.answerIndex < 0 || chk.answerIndex >= chk.options.length) {
        push('bad-check', 'error', c.id, `${where} has answerIndex ${chk.answerIndex} outside 0..${chk.options.length - 1}.`);
      } else if (new Set(chk.options.map((o) => o.trim().toLowerCase())).size !== chk.options.length) {
        push('bad-check', 'error', c.id, `${where} has duplicate options.`);
      }
      if (!chk.prompt?.trim()) push('bad-check', 'error', c.id, `${where} has no prompt.`);
      if (!chk.explanation?.trim()) push('bad-check', 'error', c.id, `${where} has no explanation.`);
      if (!ALL_DEPTHS.includes(chk.depth)) push('bad-check', 'error', c.id, `${where} has invalid depth ${String(chk.depth)}.`);
    }
  }

  // prerequisite cycles -------------------------------------------------------
  for (const cycle of findPrerequisiteCycles(concepts)) {
    push('prerequisite-cycle', 'error', cycle[0], `Prerequisite cycle: ${cycle.join(' -> ')}`);
  }

  return problems;
}

/**
 * Find prerequisite cycles (each reported once, as a closed path a -> b -> a).
 * Only edges between concepts present in the list are considered.
 */
export function findPrerequisiteCycles(concepts: Concept[]): string[][] {
  // first definition wins for duplicated ids (duplicates are reported separately)
  const byId = new Map<string, Concept>();
  for (const c of concepts) if (!byId.has(c.id)) byId.set(c.id, c);
  const state = new Map<string, 'visiting' | 'done'>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  const seen = new Set<string>();

  const visit = (id: string): void => {
    state.set(id, 'visiting');
    stack.push(id);
    for (const next of byId.get(id)?.prerequisites ?? []) {
      if (!byId.has(next)) continue;
      const s = state.get(next);
      if (s === 'visiting') {
        const cycle = [...stack.slice(stack.indexOf(next)), next];
        // normalise rotation so the same cycle is not reported twice
        const key = [...cycle.slice(0, -1)].sort().join('|');
        if (!seen.has(key)) {
          seen.add(key);
          cycles.push(cycle);
        }
      } else if (s !== 'done') {
        visit(next);
      }
    }
    stack.pop();
    state.set(id, 'done');
  };

  for (const c of concepts) if (!state.has(c.id)) visit(c.id);
  return cycles;
}

/**
 * Canonical ids belonging to groups for which NO concept has been authored yet.
 * Useful while concept files are being written concurrently.
 */
export function pendingCanonicalIds(concepts: Concept[]): Set<string> {
  const present = new Set(concepts.map((c) => c.id));
  const pending = new Set<string>();
  for (const slugs of Object.values(CANONICAL_CONCEPT_GROUPS)) {
    const ids = slugs.map((s) => `concept:${s}`);
    if (!ids.some((id) => present.has(id))) ids.forEach((id) => pending.add(id));
  }
  return pending;
}

/** Canonical ids not present in the library, grouped by PLAN.md group. */
export function missingCanonicalConcepts(concepts: Concept[]): Partial<Record<ConceptGroup, string[]>> {
  const present = new Set(concepts.map((c) => c.id));
  const out: Partial<Record<ConceptGroup, string[]>> = {};
  for (const [group, slugs] of Object.entries(CANONICAL_CONCEPT_GROUPS) as [ConceptGroup, readonly string[]][]) {
    const missing = slugs.map((s) => `concept:${s}`).filter((id) => !present.has(id));
    if (missing.length) out[group] = missing;
  }
  return out;
}

/** Human-readable one-line-per-problem report (for test output and logs). */
export function formatProblems(problems: ConceptProblem[]): string {
  if (problems.length === 0) return 'No problems.';
  return problems.map((p) => `[${p.severity}] ${p.kind} ${p.conceptId}: ${p.message}`).join('\n');
}
