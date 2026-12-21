/**
 * Knowledge module: the curated library of ideas (general knowledge, the same for every project), the catalog of known
 * packages, and the ideas a project provably uses.
 *
 *  - concepts/*.ts   curated idea texts (one file per group)
 *  - catalog.ts      technology catalog (npm, PyPI, stdlib, languages, infra)
 *  - detect.ts       the ideas of one project, each with one sentence and the true number of places (rules in detect/)
 *  - source-text.ts  the text of a file without comments, and its texts in quotes
 *  - validate.ts     canonical idea ids + library integrity checks
 *
 * Lookup maps are built lazily from ALL_CONCEPTS on first use.
 */
import type { Concept, ConceptInstance } from '@codeatlas/shared';
import { lookupCatalogLanguage, lookupCatalogPackage, type CatalogEntry } from './catalog.js';
import { ALL_CONCEPTS } from './concepts/index.js';
import { detectProjectConcepts, type ConceptDetectionInput } from './detect.js';

export type { CatalogEntry } from './catalog.js';
export type { ConceptDetectionInput } from './detect.js';
export {
  getCatalogEntry,
  isNodeBuiltin,
  isPythonStdlib,
  listCatalog,
  normalizePypiName,
  npmPackageName,
  pythonImportToDistribution,
} from './catalog.js';
export {
  CANONICAL_CONCEPT_GROUPS,
  CANONICAL_CONCEPT_IDS,
  isCanonicalConceptId,
  validateConceptLibrary,
  type ConceptProblem,
} from './validate.js';

// ---------------------------------------------------------------------------
// Concept lookup (lazy indexes)
// ---------------------------------------------------------------------------

interface ConceptIndex {
  byId: Map<string, Concept>;
  /** normalized slug / name / alias -> concept */
  byKey: Map<string, Concept>;
}

let conceptIndex: ConceptIndex | null = null;

/** Words ignored when ranking multi-word queries. */
const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'how', 'what', 'why', 'does', 'are', 'was', 'not', 'such', 'that', 'this', 'from', 'into',
  'when', 'where', 'which', 'who', 'its', 'use', 'used', 'using', 'about', 'than', 'then', 'there', 'their', 'can', 'you',
]);

/** Normalize free text for lookup: lower case, spaces/underscores -> hyphens. */
function normKey(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/^concept:/, '')
    .replace(/[\s_/]+/g, '-')
    .replace(/[^a-z0-9+#.-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function getConceptIndex(): ConceptIndex {
  if (conceptIndex) return conceptIndex;
  const byId = new Map<string, Concept>();
  const byKey = new Map<string, Concept>();
  for (const c of ALL_CONCEPTS) {
    if (!byId.has(c.id)) byId.set(c.id, c);
  }
  // ids/slugs win over names, names win over aliases (first writer wins per key)
  for (const c of byId.values()) byKey.set(normKey(c.id), c);
  for (const c of byId.values()) if (!byKey.has(normKey(c.name))) byKey.set(normKey(c.name), c);
  for (const c of byId.values()) for (const a of c.aliases ?? []) if (!byKey.has(normKey(a))) byKey.set(normKey(a), c);
  conceptIndex = { byId, byKey };
  return conceptIndex;
}

/** Get a concept by id ("concept:event-loop"), bare slug ("event-loop"), name or alias. */
export function getConcept(id: string): Concept | undefined {
  if (typeof id !== 'string' || !id.trim()) return undefined;
  const idx = getConceptIndex();
  return idx.byId.get(id.trim()) ?? idx.byId.get(`concept:${id.trim()}`) ?? idx.byKey.get(normKey(id));
}

/** All curated concepts in library order (fundamentals first). */
export function listConcepts(): Concept[] {
  return [...getConceptIndex().byId.values()];
}

/**
 * Rank concepts for a free-text query. Exact name/alias/slug matches first,
 * then prefix and substring matches in names and aliases, then summary hits.
 * An empty query returns the full list.
 */
export function searchConcepts(q: string): Concept[] {
  const query = (q ?? '').trim().toLowerCase();
  if (!query) return listConcepts();
  const key = normKey(query);
  const tokens = query.split(/[^a-z0-9+#.]+/).filter((t) => t.length > 2 && !STOPWORDS.has(t));
  const scored: { c: Concept; score: number }[] = [];

  for (const c of listConcepts()) {
    const name = c.name.toLowerCase();
    const slug = c.id.replace(/^concept:/, '');
    const aliases = (c.aliases ?? []).map((a) => a.toLowerCase());
    const summary = (c.summary ?? '').toLowerCase();
    let score = 0;

    if (normKey(name) === key || slug === key) score += 100;
    else if (aliases.some((a) => normKey(a) === key)) score += 90;
    else if (name.startsWith(query) || slug.startsWith(key)) score += 60;
    else if (aliases.some((a) => a.startsWith(query))) score += 50;
    else if (name.includes(query) || slug.includes(key)) score += 40;
    else if (aliases.some((a) => a.includes(query))) score += 30;

    if (tokens.length) {
      const hay = `${name} ${slug} ${aliases.join(' ')}`;
      const matched = tokens.filter((t) => hay.includes(t) || summary.includes(t));
      // token hits only count when at least half of the meaningful query words match
      if (matched.length * 2 >= tokens.length) {
        const inNames = tokens.filter((t) => hay.includes(t)).length;
        const inSummary = tokens.filter((t) => summary.includes(t)).length;
        score += inNames * 8 + inSummary * 3;
        if (matched.length === tokens.length) score += 10;
      }
    }
    if (score > 0) scored.push({ c, score });
  }
  return scored.sort((a, b) => b.score - a.score || a.c.name.localeCompare(b.c.name)).map((s) => s.c);
}

// ---------------------------------------------------------------------------
// Technology catalog
// ---------------------------------------------------------------------------

/** Look up a package / import name. Returns null for unknown packages (callers degrade gracefully). */
export function lookupPackage(ecosystem: 'npm' | 'pypi' | 'other', name: string): CatalogEntry | null {
  return lookupCatalogPackage(ecosystem, name);
}

/** Languages / infra detected from file types (e.g. "python", "dockerfile") */
export function lookupLanguage(language: string): CatalogEntry | null {
  return lookupCatalogLanguage(language);
}

// ---------------------------------------------------------------------------
// Project concept detection
// ---------------------------------------------------------------------------

/** The ideas a project provably uses: from parser facts, imported packages and settings files, never from looks alone. */
export function detectConceptInstances(input: ConceptDetectionInput): ConceptInstance[] {
  return detectProjectConcepts(input);
}
