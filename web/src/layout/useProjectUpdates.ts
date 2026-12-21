/**
 * Keeps an open project up to date without the reader doing anything:
 *  - when a reading finishes (here or in another tab), everything that belongs to the project is fetched again;
 *  - the version in use, read by an older CodeAtlas, is read again once, from the stored files, while the reader keeps
 *    browsing. After that was stopped or did not work, it is read again only when the reader asks for it;
 *  - the AI summary is asked for when the project is opened; the server writes it only when that is allowed.
 */
import { useEffect, useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ANALYSIS_VERSION, type AnalysisJob, type ProjectDetailResponse, type ReanalyzeRequest, type Revision } from '@codeatlas/shared';
import { isRunning } from '../features/project/format';
import { toast } from '../features/project/toast';
import { api, insightApi, postJson } from '../lib/api';
import { useProject, useProjectParams } from '../lib/hooks';

/** "1.10.0" is newer than "1.9.0". Exported for its test. */
export function isOlderVersion(version: string, than: string): boolean {
  const parts = (v: string) => v.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const [a, b] = [parts(version), parts(than)];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0);
  }
  return false;
}

/** this version was read by an older CodeAtlas */
export function needsReading(revision: Revision | null | undefined): boolean {
  return Boolean(revision && isOlderVersion(revision.analysisVersion, ANALYSIS_VERSION));
}

/**
 * What happens with the version on screen when an older CodeAtlas read it:
 *  - 'current': it was read by this CodeAtlas;
 *  - 'reading' / 'waiting': it is being read again, or waits for another project to finish;
 *  - 'starting': it is read again by itself in a moment;
 *  - 'stopped' / 'failed': reading it again was stopped or did not work, so only the reader starts it again;
 *  - 'by-hand': an earlier version, which is read again only when the reader asks for it.
 */
export type ReadingAgain = 'current' | 'reading' | 'waiting' | 'starting' | 'stopped' | 'failed' | 'by-hand';

export function readingAgain(data: Pick<ProjectDetailResponse, 'latestJob' | 'analysisOutdated'> | undefined, viewed: Revision | null | undefined): ReadingAgain {
  if (!needsReading(viewed)) return 'current';
  const job = data?.latestJob;
  if (isRunning(job?.status)) return job?.status === 'queued' ? 'waiting' : 'reading';
  if (!viewed?.isActive) return 'by-hand';
  // the server stops saying "outdated" once reading it again was stopped or did not work
  if (data?.analysisOutdated !== false) return 'starting';
  return job?.status === 'failed' ? 'failed' : 'stopped';
}

/** asked for once per page load: a version that cannot be read again must not be tried in a loop */
const requestedVersions = new Set<string>();
const requestedTexts = new Set<string>();

/** Reads a version again from its stored files and shows the reading at once. */
export function useReadAgain(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (versionId: string) => postJson<AnalysisJob>(api.reanalyze(projectId, versionId), { scope: { type: 'all' } } satisfies ReanalyzeRequest),
    onSuccess: (job) => qc.setQueryData<ProjectDetailResponse>(['project', projectId], (old) => (old ? { ...old, latestJob: job } : old)),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['project', projectId] }),
  });
}

/** The version on screen, what happens with it, and the way to read it again. */
export function useReadingAgain(projectId: string) {
  const { rev, pinned } = useProjectParams();
  const { data } = useProject(projectId);
  const viewed = pinned ? data?.revisions.find((r) => r.id === rev) : data?.activeRevision;
  const readAgain = useReadAgain(projectId);
  return { state: readingAgain(data, viewed), job: data?.latestJob ?? null, readAgain: () => viewed && readAgain.mutate(viewed.id), busy: readAgain.isPending, error: readAgain.error };
}

function useReadAgainWhenOutdated(projectId: string, data: ProjectDetailResponse | undefined, viewed: Revision | null | undefined) {
  const { mutate } = useReadAgain(projectId);
  const versionId = readingAgain(data, viewed) === 'starting' ? viewed?.id : undefined;
  useEffect(() => {
    if (!versionId || requestedVersions.has(versionId)) return;
    requestedVersions.add(versionId);
    // when another tab was first or the server is busy, the next look at the project shows what is going on
    mutate(versionId);
  }, [versionId, mutate]);
}

function finishedMessage(job: AnalysisJob, newVersion: boolean): string {
  if (job.status === 'canceled') return 'Reading was stopped. Nothing has changed.';
  return newVersion ? 'The project was read again. This is the new version.' : 'Reading is finished. The pages are up to date.';
}

function useRefetchWhenRead(projectId: string, data: ProjectDetailResponse | undefined) {
  const qc = useQueryClient();
  const job = data?.latestJob ?? null;
  const activeId = data?.project.activeRevisionId ?? null;
  // a small project is read faster than the page asks: the finished job itself is the sign, not having seen it run
  const finished = job && !isRunning(job.status) ? job.id : null;
  const last = useRef({ projectId, finished, activeId, known: Boolean(data) });
  useEffect(() => {
    const before = last.current;
    last.current = { projectId, finished, activeId, known: Boolean(data) };
    if (!before.known || before.projectId !== projectId) return;
    const newVersion = before.activeId !== activeId;
    const newlyFinished = finished !== null && finished !== before.finished;
    if (!newVersion && !newlyFinished) return;
    for (const key of [['rev', projectId], ['ai', projectId], ['projects']]) void qc.invalidateQueries({ queryKey: key });
    if (job && newlyFinished && before.activeId && job.status !== 'failed') toast(finishedMessage(job, newVersion), { tone: 'info' });
  }, [projectId, data, finished, activeId, job, qc]);
}

function useEnsureTexts(projectId: string, data: ProjectDetailResponse | undefined) {
  const qc = useQueryClient();
  const versionId = data?.project.aiConsent && !isRunning(data.latestJob?.status) ? data.activeRevision?.id : undefined;
  useEffect(() => {
    if (!versionId || requestedTexts.has(versionId)) return;
    requestedTexts.add(versionId);
    postJson<unknown>(insightApi.aiEnsure(projectId)).then(
      () => void qc.invalidateQueries({ queryKey: ['ai', projectId] }),
      () => undefined,
    );
  }, [projectId, versionId, qc]);
}

export function useProjectUpdates(projectId: string, data: ProjectDetailResponse | undefined, viewed: Revision | null | undefined): void {
  useRefetchWhenRead(projectId, data);
  useReadAgainWhenOutdated(projectId, data, viewed);
  useEnsureTexts(projectId, data);
}
