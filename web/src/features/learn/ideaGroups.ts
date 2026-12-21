/** The ideas of a project, grouped in plain words and put in an order in which they can be learned (tested). */
import type { ConceptCategory, ConceptSummary, ProjectConceptsResponse } from '@codeatlas/shared';
import { isProven } from '../concept/ideaModel';

export type ProjectIdea = ProjectConceptsResponse['concepts'][number];

/** From what everything rests on to what only some projects need. */
const GROUPS: { id: string; title: string; categories: ConceptCategory[] }[] = [
  { id: 'basics', title: 'Program basics', categories: ['programming-fundamentals', 'language'] },
  { id: 'web', title: 'Pages and servers', categories: ['web'] },
  { id: 'screen', title: 'On the screen', categories: ['frontend'] },
  { id: 'server', title: 'Behind the screen', categories: ['backend'] },
  { id: 'data', title: 'Data', categories: ['database', 'data'] },
  { id: 'numbers', title: 'Numbers', categories: ['math', 'statistics'] },
  { id: 'ai', title: 'Working with AI', categories: ['ai-ml'] },
  { id: 'structure', title: 'Code structure', categories: ['architecture'] },
  { id: 'safety', title: 'Keeping it safe', categories: ['security'] },
  { id: 'trouble', title: 'When it gets busy', categories: ['distributed-systems'] },
  { id: 'tests', title: 'Checking that it works', categories: ['testing'] },
  { id: 'delivery', title: 'Getting it ready to run', categories: ['devops'] },
];
/** the one idea that readers look for elsewhere than in its category */
const CLIENT_SERVER = 'concept:client-server-model';

function groupOf(idea: ConceptSummary): string {
  if (idea.id === CLIENT_SERVER) return 'web';
  return GROUPS.find((g) => g.categories.includes(idea.category))?.id ?? 'basics';
}

/** How many ideas have to be understood one after the other before this one. */
function stepsBefore(ideas: ConceptSummary[]): (id: string) => number {
  const firsts = new Map(ideas.map((i) => [i.id, i.prerequisites]));
  const known = new Map<string, number>();
  const steps = (id: string, path: string[]): number => {
    const cached = known.get(id);
    if (cached !== undefined) return cached;
    const before = (firsts.get(id) ?? []).filter((p) => firsts.has(p) && !path.includes(p));
    const n = before.length ? 1 + Math.max(...before.map((p) => steps(p, [...path, id]))) : 0;
    known.set(id, n);
    return n;
  };
  return (id) => steps(id, []);
}

export interface IdeaGroup {
  id: string;
  title: string;
  ideas: ProjectIdea[];
}
export interface ProjectIdeas {
  /** proven to come up in this project */
  groups: IdeaGroup[];
  total: number;
  /** not claimed for this project, but the ideas above build on them */
  groundwork: ProjectIdea[];
}

export function groupIdeas(data: ProjectConceptsResponse): ProjectIdeas {
  const steps = stepsBefore(data.concepts.map((c) => c.concept));
  const inOrder = [...data.concepts].sort((a, b) => steps(a.concept.id) - steps(b.concept.id) || a.concept.name.localeCompare(b.concept.name));
  const proven = inOrder.filter((c) => isProven(c.instance));
  const provenIds = new Set(proven.map((c) => c.concept.id));
  const needed = new Set(proven.flatMap((c) => c.concept.prerequisites).filter((id) => !provenIds.has(id)));
  return {
    groups: GROUPS.map((g) => ({ id: g.id, title: g.title, ideas: proven.filter((c) => groupOf(c.concept) === g.id) })).filter((g) => g.ideas.length),
    total: proven.length,
    groundwork: inOrder.filter((c) => needed.has(c.concept.id)),
  };
}
