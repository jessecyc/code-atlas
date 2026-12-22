/** Questions worth asking about how this project is built, made from its own features and files. */
import type { BlueprintResponse } from '@codeatlas/shared';
import { fileName } from '../blueprint/names';
import type { About } from './askStore';

const MAX = 4;

export function suggestedQuestions(blueprint: BlueprintResponse | undefined, about: About): string[] {
  switch (about.scope.type) {
    case 'project':
      return projectQuestions(blueprint);
    case 'code':
      return about.scope.startLine
        ? ['What do these lines do?', 'When do they run?', 'What happens if something goes wrong here?']
        : ['What is this file for, and why is it its own file?', 'How does it work, function by function?', 'What would break if I changed it?'];
    default:
      return ['What is this for?', 'What would stop working without it?'];
  }
}

function projectQuestions(blueprint: BlueprintResponse | undefined): string[] {
  if (!blueprint) return [];
  const [first, second] = blueprint.features.filter((f) => f.kind === 'screen' && (f.files[0]?.length ?? 0) > 2);
  const users = new Map<string, number>();
  for (const l of blueprint.links) users.set(l.to, (users.get(l.to) ?? 0) + 1);
  const [busiest] = [...users].sort((a, b) => b[1] - a[1]);
  return [
    first ? `How does “${first.title}” work, file by file?` : '',
    'Why is the code split up into these files?',
    busiest ? `What would break if I changed ${fileName(busiest[0])}?` : '',
    second ? `Where would I change something about “${second.title}”?` : '',
  ]
    .filter(Boolean)
    .slice(0, MAX);
}
