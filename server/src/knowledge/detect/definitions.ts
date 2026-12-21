/**
 * Ideas the author wrote out and named. Each of these terms has one meaning, so a function or class with that name is
 * the idea itself: a function called reciprocal_rank_fusion cannot be about anything else.
 */
import type { SymbolInfo } from '@codeatlas/shared';
import type { CanonicalConceptSlug } from '../validate.js';
import type { CodeFile } from './code.js';
import type { Proof } from './proof.js';

const TERMS: [idea: CanonicalConceptSlug, name: RegExp][] = [
  ['lexical-search-bm25', /(^|_)(bm25|okapi)(_|$|\d)/],
  ['embeddings', /(^|_)(embedder|embed_(texts?|documents?|query|queries|passages?|many|batch))(_|$)/],
  ['text-chunking', /(^|_)(chunker|text_splitter|chunk_(texts?|documents?|pages?|sections?))(_|$)/],
  ['vector-search', /(^|_)vector_(index|store|search)(_|$)/],
  ['reciprocal-rank-fusion', /(^|_)(reciprocal_rank_fusion|rrf)(_|$)/],
  ['hybrid-search', /(^|_)hybrid_(search|retriev\w*|rank\w*)(_|$)/],
  ['reranking', /(^|_)(cross_encoder|rerank(er|ing)?)(_|$)/],
  ['ranking-metrics', /(^|_)(n?dcg|mrr|mean_reciprocal_rank|(recall|precision|hit_rate)_at_k?)(_|$)/],
  ['cosine-similarity', /(^|_)cosine_(similarity|distance)(_|$)/],
  ['variance-reduction-cuped', /(^|_)cuped(_|$)/],
  ['confidence-intervals', /(^|_)(confidence_intervals?|bootstrap_ci|conf_int)(_|$)/],
  ['rate-limiting', /(^|_)rate_limiter(_|$)/],
  ['caching', /(^|_)cache$/],
  ['graphs-and-graph-theory', /(^|_)(topological_(sort|order)|toposort|dijkstra|breadth_first(_search)?|depth_first(_search)?|shortest_path)(_|$)/],
];
/** "cache" is also a verb and a variable; as the name of a class it is the thing itself */
const CLASSES_ONLY = new Set<CanonicalConceptSlug>(['caching', 'rate-limiting']);
const NAMED_THINGS = new Set<SymbolInfo['kind']>(['function', 'method', 'class']);

export function definitionProofs(files: CodeFile[]): Proof[] {
  return TERMS.map(([idea, name]) => ({
    idea,
    what: ['function or class named after it', 'functions and classes named after it'],
    uses: files.flatMap((f) =>
      f.facts.symbols
        .filter((s) => (CLASSES_ONLY.has(idea) ? s.kind === 'class' : NAMED_THINGS.has(s.kind)) && name.test(words(s.name)))
        .map((s) => ({ path: f.path, line: s.startLine, name: s.qualifiedName || s.name })),
    ),
  }));
}

/** "BM25Index" and "bm25Index" read "bm25_index" */
function words(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase();
}
