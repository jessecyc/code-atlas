/**
 * Learn: /p/:id/learn?tab=ideas|progress  (no tab: the guided tour; ?stop= names a stop, ?group= a kind of ideas)
 * Without AI everything here is facts of the project, quotes, and texts of CodeAtlas's own library.
 */
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PageHead, Segmented, type SegmentOption } from '../components/ui';
import { IdeasPanel } from '../features/learn/IdeasPanel';
import { useProgress } from '../features/learn/progressData';
import { groupProgress } from '../features/learn/progressModel';
import { ProgressPanel } from '../features/learn/ProgressPanel';
import { TourPanel } from '../features/learn/TourPanel';
import { useProjectParams } from '../lib/hooks';
import { withoutParam } from '../lib/nav';
import '../features/learn/learn.css';

type Part = 'tour' | 'ideas' | 'progress';
const PANELS: Record<Part, () => ReactNode> = { tour: TourPanel, ideas: IdeasPanel, progress: ProgressPanel };

/** "review" was a part of its own in earlier versions */
function partOf(tab: string | null): Part {
  return tab === 'ideas' ? 'ideas' : tab === 'progress' || tab === 'review' ? 'progress' : 'tour';
}

export function LearnPage() {
  const { projectId } = useProjectParams();
  const [sp, setSp] = useSearchParams();
  const progress = useProgress(projectId);
  const due = progress.data ? groupProgress(progress.data.mastery, progress.data.dueForReview).due.length : 0;
  const part = partOf(sp.get('tab'));
  const Panel = PANELS[part];
  const choose = (next: Part) => {
    const search = new URLSearchParams(withoutParam(`?${sp.toString()}`, 'tab', 'stop', 'group', 'path', 'lesson'));
    if (next !== 'tour') search.set('tab', next);
    setSp(search);
  };
  return (
    <div className="ui-page">
      <PageHead
        title="Learn"
        lede="Get to know this project step by step. Nothing here is graded."
        actions={
          <div className="learn-parts">
            <Segmented label="Parts of this page" options={parts(due)} value={part} onChange={choose} />
          </div>
        }
      />
      <Panel />
    </div>
  );
}

function parts(due: number): SegmentOption<Part>[] {
  return [
    { value: 'tour', label: 'Guided tour' },
    { value: 'ideas', label: 'Ideas in this project' },
    {
      value: 'progress',
      label: due ? (
        <>
          My progress
          <span className="learn-due">
            {due}
            <span className="sr-only"> to look at again</span>
          </span>
        </>
      ) : (
        'My progress'
      ),
    },
  ];
}
