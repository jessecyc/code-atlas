/**
 * Facts (/p/:id/facts?section=&q=): eleven sections of what was found in the files, one at a time beside a contents list
 * with true counts; ?q= shows the lines of all sections that hold the words.
 */
import { useMemo, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import type { FactsSection } from '@codeatlas/shared';
import { ErrorState, ListSkeleton, TocLayout } from '../components/ui';
import { BriefCard } from '../features/facts/brief/BriefCard';
import { FactsSectionView } from '../features/facts/FactsSectionView';
import { FindResults } from '../features/facts/FindResults';
import { factsSections, type FactsSource } from '../features/facts/model';
import { NotReadAgain } from '../layout/NotReadAgain';
import { errorMessage } from '../lib/api';
import { useDoors, useFacts, useProject, useProjectParams, useReading } from '../lib/hooks';
import { targetUrl } from '../lib/nav';
import { FACTS_SECTIONS } from '../lib/words';
import '../features/facts/facts.css';

export function FactsPage() {
  const { projectId, rev, pinned } = useProjectParams();
  const [sp, setSp] = useSearchParams();
  const project = useProject(projectId);
  const facts = useFacts(projectId, rev);
  const doors = useDoors(projectId, rev);
  const reading = useReading(projectId, rev);

  const found = facts.data?.facts;
  const source = useMemo<FactsSource | null>(() => (found && doors.data && reading.data ? { facts: found, doors: doors.data, reading: reading.data } : null), [found, doors.data, reading.data]);
  const sections = useMemo(() => (source ? factsSections(source) : []), [source]);

  const current: FactsSection = FACTS_SECTIONS.find((s) => s.id === sp.get('section'))?.id ?? 'start';
  const query = sp.get('q') ?? '';
  const addressOf = (section: FactsSection) => targetUrl(projectId, { type: 'facts', section }, pinned ? rev : null);
  const find = (text: string) =>
    setSp(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (text) next.set('q', text);
        else next.delete('q');
        return next;
      },
      { replace: true },
    );

  const failed = [facts, doors, reading].find((q) => q.isError);
  const section = sections.find((s) => s.id === current);
  let content: ReactNode;
  if (failed) content = <ErrorState title="The facts could not be loaded" {...errorMessage(failed.error)} onRetry={() => void Promise.all([facts.refetch(), doors.refetch(), reading.refetch()])} />;
  else if (source && query.trim()) content = <FindResults sections={sections} query={query} addressOf={addressOf} />;
  else if (source && section) content = <FactsSectionView key={current} section={section} source={source} projectName={project.data?.project.name ?? ''} doorsAddress={targetUrl(projectId, { type: 'doors' }, pinned ? rev : null)} />;
  else if (facts.data && !found) content = <NotReadAgain projectId={projectId} what="facts" />;
  else content = <ListSkeleton rows={8} label="Loading the facts" />;

  return (
    <div className="ui-page">
      <header className="ui-head">
        <div className="ui-head-text">
          <h1>Facts</h1>
          <p className="ui-head-lede">Everything here was found in the files of this project. Each line ends in the place it comes from: press it to see the code.</p>
          <div className="fact-find">
            <Search size={15} aria-hidden />
            <input className="input" type="search" value={query} onChange={(e) => find(e.target.value)} placeholder="Find a setting, a file, a library…" aria-label="Find in the facts" />
          </div>
        </div>
        <BriefCard projectId={projectId} rev={rev} reading={reading.data} />
      </header>
      {/* a new key once the counts are there: the list scrolls to the chosen entry when it is made */}
      <TocLayout
        key={source ? 'ready' : 'loading'}
        label="Facts"
        current={query.trim() ? '' : current}
        entries={FACTS_SECTIONS.map(({ id, label }) => ({ id, label, to: addressOf(id), count: sections.find((s) => s.id === id)?.count ?? undefined }))}
      >
        <div className="fact-sections">{content}</div>
      </TocLayout>
    </div>
  );
}
