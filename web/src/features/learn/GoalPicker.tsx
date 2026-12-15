/** Goal picker -> POST learning/paths (BRD FR-13). Plans are project-specific, never generic syllabi. */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Compass, GitBranch, Layers, MessageSquare, Route, Wrench } from 'lucide-react';
import type { CreatePathRequest, Goal, LearningPath, LearningPathsResponse } from '@codeatlas/shared';
import { api, errorMessage, postJson } from '../../lib/api';
import { ErrorState, Spinner } from '../../components/ui';
import { upsertPath } from './learnModel';

export const GOALS: { goal: Goal; title: string; description: string; Icon: typeof Compass }[] = [
  {
    goal: 'understand-app',
    title: 'Understand the app',
    description: 'Mental model, key capabilities, architecture and the main flows.',
    Icon: Compass,
  },
  {
    goal: 'learn-stack',
    title: 'Learn the stack',
    description: 'Technologies grouped by purpose, with real usage here and the foundations below.',
    Icon: Layers,
  },
  { goal: 'trace-feature', title: 'Trace a feature', description: 'Follow one feature end to end through components and code.', Icon: Route },
  {
    goal: 'maintain-debug',
    title: 'Maintain or debug',
    description: 'Error paths, configuration, where to investigate, tests and impact.',
    Icon: Wrench,
  },
  {
    goal: 'explain-project',
    title: 'Explain my project',
    description: 'A progressively deeper walkthrough with self-explanation challenges.',
    Icon: MessageSquare,
  },
  {
    goal: 'prepare-change',
    title: 'Prepare a change',
    description: 'Relevant modules, dependents, risks and tests. Advice only — nothing is edited.',
    Icon: GitBranch,
  },
];

export function goalTitle(goal: Goal): string {
  return GOALS.find((g) => g.goal === goal)?.title ?? goal;
}

export function GoalPicker({ projectId, onCreated, compact }: { projectId: string; onCreated: (p: LearningPath) => void; compact?: boolean }) {
  const qc = useQueryClient();
  const create = useMutation({
    mutationFn: (goal: Goal) => postJson<LearningPath>(api.learningPaths(projectId), { goal } satisfies CreatePathRequest),
    onSuccess: (p) => {
      // put the new path into the cached list before navigating to it; otherwise the page briefly
      // shows "this learning path no longer exists" until the refetch lands
      qc.setQueryData<LearningPathsResponse>(['project', projectId, 'learning-paths'], (old) => upsertPath(old, p));
      void qc.invalidateQueries({ queryKey: ['project', projectId, 'learning-paths'] });
      onCreated(p);
    },
  });
  return (
    <div className="goal-picker">
      <ul className={`goal-grid${compact ? ' compact' : ''}`} aria-label="Learning goals">
        {GOALS.map((g) => {
          const busy = create.isPending && create.variables === g.goal;
          return (
            <li key={g.goal}>
              <button
                type="button"
                className="goal-card"
                onClick={() => create.mutate(g.goal)}
                disabled={create.isPending}
                aria-busy={busy || undefined}
              >
                <span className="goal-icon" aria-hidden>
                  <g.Icon size={18} />
                </span>
                <span className="goal-title">{g.title}</span>
                {!compact ? <span className="goal-desc">{g.description}</span> : null}
                {busy ? <Spinner label="Building your plan" /> : null}
              </button>
            </li>
          );
        })}
      </ul>
      {create.isError ? (
        <ErrorState
          title="The plan could not be created"
          message={errorMessage(create.error).message}
          recovery={errorMessage(create.error).recovery ?? 'Make sure the project has a finished analysis, then try again.'}
          onRetry={() => create.variables && create.mutate(create.variables)}
        />
      ) : null}
    </div>
  );
}
