/** Ideas in this project: what its code provably contains, grouped in plain words, in a good order to learn them. */
import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { ConceptInstance } from '@codeatlas/shared';
import { EmptyState, ErrorState, List, ListSkeleton, Place, Row, Section, TocLayout, type TocEntry } from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { useProjectParams } from '../../lib/hooks';
import { count } from '../../lib/words';
import { countedPart } from '../concept/ideaModel';
import { useConceptHref } from '../concept/links';
import { plainWords } from '../concept/ideaWords';
import { groupIdeas, type IdeaGroup, type ProjectIdea } from './ideaGroups';
import { useProgress, useProjectIdeas } from './progressData';
import { ProgressMark } from './ProgressMark';

const ALL = 'all';

export function IdeasPanel() {
  const { projectId, rev } = useProjectParams();
  const query = useProjectIdeas(projectId, rev);
  const ideas = useMemo(() => (query.data ? groupIdeas(query.data) : null), [query.data]);
  const [sp] = useSearchParams();

  if (query.isPending) return <ListSkeleton rows={6} label="Looking for the ideas in this project" />;
  if (!ideas) return <ErrorState title="The ideas could not be loaded" {...errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  if (!ideas.total) {
    return (
      <EmptyState title="No ideas were found in this project">
        CodeAtlas looks for the lines of code that contain the ideas of its library. It found none here, which is normal for a project with very little code.
      </EmptyState>
    );
  }
  const current = ideas.groups.find((g) => g.id === sp.get('group'))?.id ?? ALL;
  const shown = current === ALL ? ideas.groups : ideas.groups.filter((g) => g.id === current);
  return (
    <TocLayout label="Kinds of ideas" entries={contents(sp, ideas.groups, ideas.total)} current={current}>
      <div className="learn-ideas">
        {current === ALL ? <p className="learn-lede">These ideas come up in the code of this project. Each one is explained in plain words, with the places where you can see it. They start with what everything else rests on.</p> : null}
        {shown.map((g) => (
          <Section key={g.id} title={g.title}>
            <IdeaList ideas={g.ideas} label={g.title} />
          </Section>
        ))}
        {current === ALL && ideas.groundwork.length ? (
          <details className="learn-groundwork">
            <summary>{count(ideas.groundwork.length, 'more idea')} that these build on</summary>
            <p className="learn-lede">Good to know first. CodeAtlas does not claim that this project contains them.</p>
            <IdeaList ideas={ideas.groundwork} label="Ideas that the others build on" withPlace={false} />
          </details>
        ) : null}
      </div>
    </TocLayout>
  );
}

function contents(sp: URLSearchParams, groups: IdeaGroup[], total: number): TocEntry[] {
  const to = (group: string | null) => {
    const next = new URLSearchParams(sp);
    if (group) next.set('group', group);
    else next.delete('group');
    return { search: `?${next.toString()}` };
  };
  return [{ id: ALL, label: 'All ideas', to: to(null), count: total }, ...groups.map((g) => ({ id: g.id, label: g.title, to: to(g.id), count: g.ideas.length }))];
}

/** What was counted, joined by a dotted line to the best place to look, like every fact. */
function Found({ instance: { role, refs } }: { instance: ConceptInstance }) {
  const counted = countedPart(role);
  return (
    <div className="learn-found">
      {counted ? (
        <>
          <span className="learn-found-what">{counted}</span>
          <span className="learn-found-dots" aria-hidden />
        </>
      ) : null}
      {refs[0] ? <Place place={refs[0]} /> : null}
    </div>
  );
}

function IdeaList({ ideas, label, withPlace = true }: { ideas: ProjectIdea[]; label: string; withPlace?: boolean }) {
  const { projectId } = useProjectParams();
  const href = useConceptHref();
  const [sp] = useSearchParams();
  const progress = useProgress(projectId);
  const states = new Map((progress.data?.mastery ?? []).map((m) => [m.subjectId, m.state]));
  const due = new Set((progress.data?.dueForReview ?? []).map((m) => m.subjectId));
  return (
    <List label={label}>
      {ideas.map(({ concept, instance }) => (
        <Row
          key={concept.id}
          title={
            <span className="learn-idea">
              {concept.name} <ProgressMark state={states.get(concept.id)} due={due.has(concept.id)} />
            </span>
          }
          note={plainWords(concept)}
          to={href(concept.id)}
          current={sp.get('concept') === concept.id}
          end={withPlace && instance ? <Found instance={instance} /> : undefined}
        />
      ))}
    </List>
  );
}
