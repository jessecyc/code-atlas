/**
 * What changed (/p/:id/changes?from=&to=): two versions of the project compared. The facts that are different come first,
 * then the files with their lines, then what works differently and the ideas that came with it. Versions read by
 * different versions of CodeAtlas are compared by their files only.
 */
import { Navigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import type { ProjectDetailResponse, Revision, RevisionDiff } from '@codeatlas/shared';
import { Button, EmptyState, ErrorState, ListSkeleton, LoadingState, Notice, PageHead, Section } from '../components/ui';
import { changesByArea, doorsWithOtherSteps, fileChanges, versionsToCompare, versionText } from '../features/facts/changes/changes';
import { ChangedFiles } from '../features/facts/changes/ChangedFiles';
import { CompareBar } from '../features/facts/changes/CompareBar';
import { FactChanges } from '../features/facts/changes/FactChanges';
import { Ideas, OtherSteps } from '../features/facts/changes/OtherChanges';
import { api, errorMessage, getJson } from '../lib/api';
import { useDoors, useProject, useProjectParams, useReading } from '../lib/hooks';
import { count, listText } from '../lib/words';
import { useUi } from '../state/ui';
import '../features/facts/facts.css';

export function ChangesPage() {
  const { projectId } = useProjectParams();
  const project = useProject(projectId);
  if (project.error) {
    return (
      <div className="ui-page">
        <ErrorState title="The versions could not be loaded" {...errorMessage(project.error)} onRetry={() => void project.refetch()} />
      </div>
    );
  }
  if (!project.data) return <LoadingState label="Loading the versions" />;
  return (
    <div className="ui-page">
      <Changes project={project.data} />
    </div>
  );
}

function Changes({ project }: { project: ProjectDetailResponse }) {
  const [sp, setSp] = useSearchParams();
  const readAgain = <ReadAgain />;
  const versions = versionsToCompare(project.revisions, sp.get('from'), sp.get('to') ?? sp.get('rev'));
  if (!versions) {
    return (
      <>
        <PageHead title="What changed" />
        <EmptyState title="This project was read once" action={readAgain}>
          When its code has changed, read it again. Then this page shows what is different: settings, addresses, libraries and every changed line.
        </EmptyState>
      </>
    );
  }
  const { older, newer } = versions;
  // every link on the page leads into the newer one of the two, so that is the version on screen
  const rev = newer.isActive ? null : newer.id;
  if (sp.get('rev') !== rev) return <Navigate replace to={{ search: withVersions(sp, older.id, newer.id, rev) }} />;
  const choose = (from: string, to: string) => setSp(withVersions(sp, from, to, project.activeRevision?.id === to ? null : to));
  return (
    <>
      <PageHead title="What changed" lede={project.revisions.length === 2 ? `Between ${versionText(older)} and ${versionText(newer)}.` : undefined} actions={readAgain} />
      <CompareBar revisions={project.revisions} older={older} newer={newer} onChange={choose} />
      <Differences key={`${older.id}:${newer.id}`} projectId={project.project.id} older={older} newer={newer} />
    </>
  );
}

function withVersions(search: URLSearchParams, from: string, to: string, rev: string | null): string {
  const next = new URLSearchParams(search);
  next.set('from', from);
  next.set('to', to);
  if (rev) next.set('rev', rev);
  else next.delete('rev');
  return next.toString();
}

function ReadAgain() {
  const openDialog = useUi((s) => s.setProjectDialog);
  return (
    <Button onClick={() => openDialog('read-again')}>
      <RefreshCw size={14} aria-hidden /> Read again
    </Button>
  );
}

function Differences({ projectId, older, newer }: { projectId: string; older: Revision; newer: Revision }) {
  const diff = useQuery({
    queryKey: ['project', projectId, 'diff', older.id, newer.id, older.analyzedAt, newer.analyzedAt],
    queryFn: ({ signal }) => getJson<RevisionDiff>(api.diff(projectId, older.id, newer.id), signal),
    staleTime: 5 * 60_000,
  });
  const doors = useDoors(projectId, newer.id);
  const [now, then] = [useReading(projectId, newer.id), useReading(projectId, older.id)];
  if (diff.error) return <ErrorState title="The versions could not be compared" {...errorMessage(diff.error)} onRetry={() => void diff.refetch()} />;
  if (!diff.data) return <ListSkeleton rows={6} label="Comparing the versions" />;

  const { facts, flows, newConcepts, reviewFlags, readByOtherCodeAtlas } = diff.data;
  const files = fileChanges(diff.data);
  const lineOf = (path: string) => (now.data?.files.find((f) => f.path === path) ?? then.data?.files.find((f) => f.path === path))?.factLine ?? null;
  // the newest version needs no name in an address
  const rev = newer.isActive ? null : newer.id;
  // what was found in two versions read by different versions of CodeAtlas can differ only in how it was read
  const onlyFiles = readByOtherCodeAtlas
    ? 'Only the files are compared: the two versions were read by different versions of CodeAtlas, so a difference in what it found could come from the reading alone.'
    : '';
  const fileSection = (
    <Section title="Files that are different" note={[onlyFiles, files.length ? 'Press a file to see its lines.' : ''].filter(Boolean).join(' ') || undefined}>
      {files.length ? <ChangedFiles files={files} lineOf={lineOf} versions={{ projectId, older: older.id, newer: newer.id }} /> : <p className="fact-nothing">All files are the same.</p>}
    </Section>
  );
  if (readByOtherCodeAtlas) return fileSection;
  return (
    <>
      {facts ? (
        <Section title="Facts that are different" note={facts.length ? `${count(facts.length, 'difference')}: ${listText(changesByArea(facts).map((a) => `${a.changes.length} in ${a.label}`))}.` : undefined}>
          {facts.length ? <FactChanges facts={facts} /> : <p className="fact-nothing">All facts are the same: settings, addresses, data, services and libraries.</p>}
        </Section>
      ) : (
        <Notice title="The facts cannot be compared">Both versions were read by an older CodeAtlas, which did not collect facts yet.</Notice>
      )}
      {fileSection}
      <OtherSteps doors={doorsWithOtherSteps(doors.data?.doors ?? [], flows.changed)} projectId={projectId} rev={rev} />
      <Ideas title="New ideas in the code" note="The newer version uses these for the first time." ideas={newConcepts} />
      <Ideas title="Worth another look" note="You learned about these, and the code that uses them has changed." ideas={reviewFlags.map((f) => f.subjectId).filter((id) => id.startsWith('concept:'))} />
    </>
  );
}
