/**
 * The ideas of the library that a project provably uses, each with one sentence that says where and the true number of
 * places. An idea is listed only when the parsers found it, when a file imports or calls the package it belongs to, or
 * when the code or a settings file spells it out. What is only recognised by its looks is not listed at all.
 */
import type { ArchNode, ConceptInstance, ParsedFile, TechnologyInstance } from '@codeatlas/shared';
import { NotebookRefs } from '../analysis/flows/notebook-refs.js';
import { CodeFile, isTestPath } from './detect/code.js';
import { definitionProofs } from './detect/definitions.js';
import { aiProofs, dataProofs, languageProofs, webProofs } from './detect/facts.js';
import { nameProofs } from './detect/names.js';
import { tell, type Proof, type Told } from './detect/proof.js';
import { settingsFileProofs } from './detect/settings-files.js';
import { requestOptionProofs, sqlProofs, textProofs } from './detect/text.js';
import { CANONICAL_CONCEPT_GROUPS, type CanonicalConceptSlug, type ConceptGroup } from './validate.js';

export interface ConceptDetectionInput {
  revisionId: string;
  nodes: ArchNode[];
  technologies: TechnologyInstance[];
  parsed: ParsedFile[];
  contents: Map<string, string>;
}

/** what is special about a project comes before what every program has */
const ORDER: ConceptGroup[] = ['ai-ml', 'data', 'statistics', 'math', 'database', 'distributed', 'architecture', 'web', 'backend', 'security', 'devops', 'testing', 'fundamentals'];
const IDEAS: CanonicalConceptSlug[] = ORDER.flatMap((group) => [...CANONICAL_CONCEPT_GROUPS[group]]);

export function detectProjectConcepts({ revisionId, nodes, technologies, parsed, contents }: ConceptDetectionInput): ConceptInstance[] {
  const files = parsed.map((facts) => new CodeFile(facts, contents.get(facts.path) ?? ''));
  const notebooks = new NotebookRefs(contents);
  // the proofs that say most come first; the first one that holds is told
  const proofs = together([
    ...languageProofs(files),
    ...webProofs(files),
    ...dataProofs(files),
    ...sqlProofs(files),
    ...aiProofs(files),
    ...requestOptionProofs(files),
    ...settingsFileProofs(contents),
    ...nameProofs(files),
    ...textProofs(files),
    ...definitionProofs(files),
  ]);
  const nodesOf = nodesByFile(nodes);
  // parts that only help to develop the project (units.ts)
  const helpers = new Set(nodes.filter((n) => n.tags.includes('development')).flatMap((n) => n.files));
  return IDEAS.flatMap((idea) => {
    for (const proof of proofs) {
      const told = proof.idea === idea ? tell(proof, isTestPath, (path) => helpers.has(path), notebooks, revisionId) : null;
      if (told) return [instanceOf(idea, told, revisionId, nodesOf, technologies)];
    }
    return [];
  });
}

/** Rules that count the same thing in different ways of writing it give one number. */
function together(proofs: Proof[]): Proof[] {
  const out = new Map<string, Proof>();
  for (const p of proofs) {
    const key = `${p.idea} ${p.what}`;
    const known = out.get(key);
    const isNew = (u: Proof['uses'][number]) => !known?.uses.some((k) => k.path === u.path && k.line === u.line);
    out.set(key, known ? { ...known, uses: [...known.uses, ...p.uses.filter(isNew)] } : p);
  }
  return [...out.values()];
}

function instanceOf(idea: CanonicalConceptSlug, { sentence, refs }: Told, revisionId: string, nodesOf: ReadonlyMap<string, string>, technologies: TechnologyInstance[]): ConceptInstance {
  const conceptId = `concept:${idea}`;
  const files = new Set(refs.map((r) => r.path));
  return {
    conceptId,
    revisionId,
    role: sentence,
    nodeIds: [...new Set([...files].flatMap((path) => nodesOf.get(path) ?? []))],
    technologyIds: technologies.filter((t) => t.used && t.conceptIds.includes(conceptId) && t.usageSites.some((s) => files.has(s.path))).map((t) => t.id),
    refs,
    evidence: { status: 'source-confirmed', method: 'deterministic', refs },
  };
}

/** the node of a file, else the smallest part that holds it */
function nodesByFile(nodes: ArchNode[]): Map<string, string> {
  const out = new Map<string, string>();
  const size = new Map<string, number>();
  for (const n of nodes) {
    if (n.external || n.level === 'A4') continue;
    for (const path of n.files) {
      const files = n.kind === 'file' ? 0 : n.files.length;
      if (files >= (size.get(path) ?? Infinity)) continue;
      size.set(path, files);
      out.set(path, n.id);
    }
  }
  return out;
}
