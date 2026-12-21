/** Ideas (concepts) are explained from CodeAtlas's own library: the same text for every project, and no AI. */
import type { AnalysisBundle, AnswerBlock, Concept, ConceptInstance, ExplainRequest, Explanation, TextLevel } from '@codeatlas/shared';
import { LEVEL_DEPTH, TEXT_LEVELS } from '@codeatlas/shared';
import type { ProjectSource } from '../ai/source.js';
import { asMarkdown, codeSpan } from './markdown.js';

const PLACES_SHOWN = 5;

/** Where the code of this project provably uses the idea; null for anything that was only recognised by its looks. */
export function provenInstance(bundle: Pick<AnalysisBundle, 'conceptInstances'>, conceptId: string): ConceptInstance | null {
  const found = bundle.conceptInstances.find((c) => c.conceptId === conceptId);
  return found?.evidence.status === 'source-confirmed' && found.evidence.method === 'deterministic' ? found : null;
}

export function explainIdea(
  concept: Concept,
  level: TextLevel,
  project: { bundle: AnalysisBundle; revisionId: string; source: ProjectSource },
  req: ExplainRequest,
): Explanation {
  return {
    subject: req.subject,
    depth: LEVEL_DEPTH[level],
    variant: req.variant ?? 'default',
    language: 'en',
    title: concept.name,
    blocks: [...inThisProject(project, concept.id), ...general(concept, level)],
    jumps: [],
    prerequisites: [...concept.prerequisites],
    mode: 'offline',
    modeNote: "From CodeAtlas's own library. It is true for any project.",
    cached: false,
    revisionId: project.revisionId,
    generatedAt: new Date().toISOString(),
    droppedCitations: 0,
  };
}

/** The lines themselves: what they mean here is a judgement, and the library does not know this project. */
function inThisProject({ bundle, source }: { bundle: AnalysisBundle; source: ProjectSource }, conceptId: string): AnswerBlock[] {
  const places = (provenInstance(bundle, conceptId)?.refs ?? []).flatMap((ref) => {
    const code = ref.status === 'unavailable' ? '' : source.lineAt({ path: ref.path, line: ref.startLine ?? null });
    return code ? [{ ref, code }] : [];
  });
  const shown = places.slice(0, PLACES_SHOWN);
  if (!shown.length) return [];
  const lines = shown.map(({ ref, code }) => `- ${asMarkdown(ref.path)}, line ${ref.startLine}: ${codeSpan(code)}`);
  return [{ type: 'repo-fact', text: `In this project, for example:\n\n${lines.join('\n')}`, refs: shown.map((p) => p.ref) }];
}

function general(concept: Concept, level: TextLevel): AnswerBlock[] {
  const depths = TEXT_LEVELS.find((l) => l.level === level)!.depths;
  const list = (title: string, items: string[]) => (items.length ? `${title}:\n\n${items.map((i) => `- ${i}`).join('\n')}` : '');
  const texts = [
    ...(level === 'plain' ? [concept.summary] : []),
    ...depths.map((d) => concept.depths[d] ?? ''),
    ...(level === 'works' ? [list('Often misunderstood', concept.misconceptions)] : []),
    ...(level === 'deep' ? [list('What it gains and costs', concept.tradeoffs), list('What can go wrong', concept.failureModes)] : []),
    ...(level === 'plain' ? [] : [list('Read more', concept.references.map((r) => `[${r.title}](${r.url})`))]),
  ];
  return texts.filter(Boolean).map((text) => ({ type: 'general', text, refs: [] }));
}
