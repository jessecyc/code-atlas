/**
 * Learning workspace (BRD FR-13, FR-14, §5 step 8, AC-09): /p/:pid/learn?path=&lesson=&tab=progress|review
 * Goal picker -> project-specific path; lessons with status, reorder, skip and resume; each
 * lesson links to live evidence and has checks. The Progress tab shows mastery with its basis;
 * the Review tab runs spaced review (due items, one check each, snooze / turn off).
 * /learn?path=review (the target of the "N items due for review" recommendation) opens the Review tab.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, BookOpen, Cpu, GraduationCap, History, Play, Sparkles, TrendingUp } from 'lucide-react';
import type { ChecksResponse, LearningPath, LearningPathsResponse, LessonProgress, LessonProgressUpdate, ProgressResponse } from '@codeatlas/shared';
import { api, errorMessage, getJson, putJson } from '../lib/api';
import { useProjectParams } from '../lib/hooks';
import { projectBase } from '../lib/nav';
import { useUi } from '../state/ui';
import { Badge, Button, EmptyState, ErrorState, LoadingState } from '../components/ui';
import { GoalPicker, goalTitle } from '../features/learn/GoalPicker';
import { LessonList } from '../features/learn/LessonList';
import { LessonView } from '../features/learn/LessonView';
import { ProgressPanel } from '../features/learn/ProgressPanel';
import { ReviewPanel } from '../features/learn/ReviewPanel';
import { lessonStatusMap, moveItem, pathCompletion, resumeLesson } from '../features/learn/learnModel';
import { isReviewLink } from '../features/learn/reviewModel';
import '../features/concept/common.css';
import '../features/learn/learn.css';

export function LearnPage() {
  const { projectId } = useProjectParams();
  const [sp, setSp] = useSearchParams();
  const tabParam = sp.get('tab');
  const tab = tabParam === 'progress' || tabParam === 'review' ? tabParam : 'plan';
  const pathId = sp.get('path');
  const lessonId = sp.get('lesson');
  const setAskScope = useUi((s) => s.setAskScope);
  useEffect(() => () => setAskScope({ type: 'project' }, 'Whole project'), [setAskScope]);

  const paths = useQuery({
    queryKey: ['project', projectId, 'learning-paths'],
    queryFn: ({ signal }) => getJson<LearningPathsResponse>(api.learningPaths(projectId), signal),
    enabled: Boolean(projectId),
  });

  // due count for the Review tab label (same query as the Progress and Review tabs)
  const progress = useQuery({
    queryKey: ['project', projectId, 'progress'],
    queryFn: ({ signal }) => getJson<ProgressResponse>(api.progress(projectId), signal),
    enabled: Boolean(projectId),
  });
  const dueCount = progress.data?.dueForReview?.length ?? 0;

  const go = (params: Record<string, string | null>, replace = false) =>
    setSp(
      (prev) => {
        const n = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(params)) {
          if (v === null) n.delete(k);
          else n.set(k, v);
        }
        return n;
      },
      { replace },
    );

  const path = paths.data?.paths.find((p) => p.id === pathId) ?? null;

  // the review recommendation links to /learn?path=review: show the Review tab under its own URL
  useEffect(() => {
    if (isReviewLink(pathId)) go({ path: null, lesson: null, tab: 'review' }, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathId]);

  return (
    <div className="learn">
      <header className="learn-head">
        <GraduationCap size={20} aria-hidden style={{ color: 'var(--accent)' }} />
        <div className="grow">
          <h1>Learning workspace</h1>
          <p className="small muted" style={{ margin: 0 }}>
            Plans built from this project's actual architecture, flows and concepts — skip, reorder and resume as you like.
          </p>
        </div>
        <div className="ca-seg" role="group" aria-label="Learning view">
          <button type="button" aria-pressed={tab === 'plan'} onClick={() => go({ tab: null })}>
            <BookOpen size={14} aria-hidden /> Plan
          </button>
          <button type="button" aria-pressed={tab === 'progress'} onClick={() => go({ tab: 'progress' })}>
            <TrendingUp size={14} aria-hidden /> Progress
          </button>
          <button
            type="button"
            aria-pressed={tab === 'review'}
            onClick={() => go({ tab: 'review' })}
            aria-label={dueCount ? `Review, ${dueCount} item${dueCount === 1 ? '' : 's'} due` : 'Review'}
          >
            <History size={14} aria-hidden /> Review
            {dueCount ? (
              <span className="learn-tab-count" aria-hidden>
                {dueCount}
              </span>
            ) : null}
          </button>
        </div>
      </header>

      <div className="learn-body">
        {tab === 'progress' ? (
          <div className="learn-scroll">
            <ProgressPanel projectId={projectId} />
          </div>
        ) : tab === 'review' || isReviewLink(pathId) ? (
          <div className="learn-scroll">
            <ReviewPanel projectId={projectId} />
          </div>
        ) : paths.isPending ? (
          <LoadingState label="Loading learning paths" />
        ) : paths.isError ? (
          <div className="learn-scroll">
            <ErrorState
              title="Learning paths could not be loaded"
              message={errorMessage(paths.error).message}
              recovery={errorMessage(paths.error).recovery}
              onRetry={() => paths.refetch()}
            />
          </div>
        ) : pathId && !path && paths.isFetching ? (
          // a just-created path may not be in the list yet: wait for the refetch instead of
          // claiming it no longer exists
          <LoadingState label="Loading the learning path" />
        ) : pathId && !path ? (
          <div className="learn-scroll">
            <EmptyState
              title="This learning path no longer exists"
              action={<Button onClick={() => go({ path: null, lesson: null })}>See all paths</Button>}
            >
              It may have been created for an earlier revision of the project.
            </EmptyState>
          </div>
        ) : path ? (
          <PathWorkspace
            projectId={projectId}
            path={path}
            progress={paths.data.progress}
            lessonId={lessonId}
            onOpenLesson={(id) => go({ lesson: id || null })}
            onBack={() => go({ path: null, lesson: null })}
          />
        ) : (
          <div className="learn-scroll">
            <PathsOverview projectId={projectId} data={paths.data} onOpen={(id, lesson) => go({ path: id, lesson: lesson ?? null })} />
          </div>
        )}
      </div>
    </div>
  );
}

function PathsOverview({
  projectId,
  data,
  onOpen,
}: {
  projectId: string;
  data: LearningPathsResponse;
  onOpen: (pathId: string, lessonId?: string) => void;
}) {
  const [showPicker, setShowPicker] = useState(data.paths.length === 0);
  return (
    <div className="paths-overview">
      {data.paths.length ? (
        <section aria-labelledby="lp-yours">
          <h2 id="lp-yours" className="learn-h2">
            Your learning paths
          </h2>
          <ul className="path-cards">
            {data.paths.map((p) => {
              const st = lessonStatusMap(data.progress, p.id);
              const c = pathCompletion(p, st);
              const next = resumeLesson(p, st);
              const pct = c.total ? Math.round(((c.done + c.skipped) / c.total) * 100) : 0;
              return (
                <li key={p.id} className="path-card">
                  <div className="row wrap" style={{ gap: 6 }}>
                    <Badge>{goalTitle(p.goal)}</Badge>
                    <GeneratedBy by={p.generatedBy} />
                  </div>
                  <h3 className="path-card-title">{p.title}</h3>
                  <p className="small muted" style={{ margin: 0 }}>
                    {p.description}
                  </p>
                  <div className="path-progress" aria-label={`${c.done} of ${c.total} lessons completed${c.skipped ? `, ${c.skipped} skipped` : ''}`}>
                    <span className="path-bar" aria-hidden>
                      <span style={{ width: `${pct}%` }} />
                    </span>
                    <span className="xs subtle">
                      {c.done} of {c.total} completed{c.skipped ? ` · ${c.skipped} skipped` : ''}
                    </span>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <Button size="sm" variant="primary" onClick={() => onOpen(p.id, next?.id)}>
                      <Play size={13} aria-hidden /> {c.done || c.skipped ? 'Resume' : 'Start'}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => onOpen(p.id)}>
                      Overview
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="lp-new" style={{ marginTop: 'var(--s-6)' }}>
        <div className="row" style={{ gap: 8 }}>
          <h2 id="lp-new" className="learn-h2 grow">
            {data.paths.length ? 'Start another path' : 'What do you want to get out of this project?'}
          </h2>
          {data.paths.length ? (
            <Button size="sm" variant="ghost" onClick={() => setShowPicker(!showPicker)} aria-expanded={showPicker}>
              {showPicker ? 'Hide goals' : 'Choose a goal'}
            </Button>
          ) : null}
        </div>
        {showPicker ? (
          <>
            {!data.paths.length ? (
              <p className="small muted">
                Pick a goal. CodeAtlas sequences this project's architecture, flows, components and concepts into short lessons with links to the real
                code and quick checks. You can skip, reorder or switch goals any time.
              </p>
            ) : null}
            <GoalPicker projectId={projectId} onCreated={(p) => onOpen(p.id, p.lessons[0]?.id)} />
          </>
        ) : null}
      </section>
    </div>
  );
}

function GeneratedBy({ by }: { by: LearningPath['generatedBy'] }) {
  return by === 'ai' ? (
    <Badge tone="accent" title="Sequenced with help from an AI model">
      <Sparkles size={11} aria-hidden /> AI-assisted plan
    </Badge>
  ) : (
    <Badge tone="info" title="Built deterministically from the analysis">
      <Cpu size={11} aria-hidden /> Built from analysis
    </Badge>
  );
}

function PathWorkspace({
  projectId,
  path,
  progress,
  lessonId,
  onOpenLesson,
  onBack,
}: {
  projectId: string;
  path: LearningPath;
  progress: LessonProgress[];
  lessonId: string | null;
  onOpenLesson: (id: string) => void;
  onBack: () => void;
}) {
  const qc = useQueryClient();
  const pathsKey = ['project', projectId, 'learning-paths'];
  const statuses = useMemo(() => lessonStatusMap(progress, path.id), [progress, path.id]);
  const [announce, setAnnounce] = useState('');
  const lessonIdx = lessonId ? path.lessons.findIndex((l) => l.id === lessonId) : -1;
  const lesson = lessonIdx >= 0 ? path.lessons[lessonIdx] : null;
  const markedRef = useRef(new Set<string>());

  const checks = useQuery({
    queryKey: ['project', projectId, 'checks', 'all'],
    // the endpoint returns 20 checks unless asked for more (max 100)
    queryFn: ({ signal }) => getJson<ChecksResponse>(`${api.checks(projectId)}?limit=100`, signal),
    enabled: Boolean(lesson && lesson.checkIds.length),
  });

  const setStatus = useMutation({
    mutationFn: (u: LessonProgressUpdate) => putJson<LessonProgress>(api.lessonProgress(projectId), u),
    onMutate: async (u) => {
      await qc.cancelQueries({ queryKey: pathsKey });
      const prev = qc.getQueryData<LearningPathsResponse>(pathsKey);
      if (prev) {
        const others = prev.progress.filter((p) => !(p.pathId === u.pathId && p.lessonId === u.lessonId));
        qc.setQueryData<LearningPathsResponse>(pathsKey, { ...prev, progress: [...others, { ...u, updatedAt: new Date().toISOString() }] });
      }
      return { prev };
    },
    onError: (_e, _u, ctx) => {
      if (ctx?.prev) qc.setQueryData(pathsKey, ctx.prev);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: pathsKey }),
  });

  const reorder = useMutation({
    mutationFn: (lessonIds: string[]) => putJson<LearningPath>(api.pathOrder(projectId, path.id), { lessonIds }),
    onMutate: async (lessonIds) => {
      await qc.cancelQueries({ queryKey: pathsKey });
      const prev = qc.getQueryData<LearningPathsResponse>(pathsKey);
      if (prev) {
        const byId = new Map(path.lessons.map((l) => [l.id, l]));
        const lessons = lessonIds.map((id) => byId.get(id)).filter((l): l is NonNullable<typeof l> => Boolean(l));
        qc.setQueryData<LearningPathsResponse>(pathsKey, { ...prev, paths: prev.paths.map((p) => (p.id === path.id ? { ...p, lessons } : p)) });
      }
      return { prev };
    },
    onError: (_e, _ids, ctx) => {
      if (ctx?.prev) qc.setQueryData(pathsKey, ctx.prev);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: pathsKey }),
  });

  // opening a lesson marks it "in progress" (reading progress only, never mastery)
  useEffect(() => {
    if (!lesson) return;
    if ((statuses.get(lesson.id) ?? 'not-started') !== 'not-started') return;
    if (markedRef.current.has(lesson.id)) return;
    markedRef.current.add(lesson.id);
    setStatus.mutate({ pathId: path.id, lessonId: lesson.id, status: 'in-progress' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lesson?.id]);

  const move = (from: number, to: number) => {
    const ids = moveItem(
      path.lessons.map((l) => l.id),
      from,
      to,
    );
    reorder.mutate(ids);
    setAnnounce(`Moved “${path.lessons[from].title}” to position ${to + 1} of ${path.lessons.length}.`);
  };
  const c = pathCompletion(path, statuses);
  const next = resumeLesson(path, statuses);

  return (
    <div className="path-ws">
      <aside className="path-ws-nav ca-panel" aria-label="Lessons">
        <div className="ca-panel-head">
          <button type="button" className="btn ghost sm" onClick={onBack}>
            <ArrowLeft size={14} aria-hidden /> All paths
          </button>
        </div>
        <div className="ca-panel-body">
          <button type="button" className="path-ws-title" onClick={() => onOpenLesson('')} aria-current={!lesson ? 'page' : undefined}>
            {path.title}
          </button>
          <p className="xs subtle" style={{ margin: '2px 0 10px' }}>
            {c.done} of {c.total} completed{c.skipped ? ` · ${c.skipped} skipped` : ''}
          </p>
          <LessonList
            lessons={path.lessons}
            statuses={statuses}
            currentId={lesson?.id ?? null}
            onOpen={onOpenLesson}
            onMove={move}
            onSetStatus={(id, status) => setStatus.mutate({ pathId: path.id, lessonId: id, status })}
            busy={reorder.isPending}
          />
          <span className="sr-only" aria-live="polite">
            {announce}
          </span>
          {reorder.isError ? (
            <p className="xs" style={{ color: 'var(--danger)' }}>
              Order not saved: {errorMessage(reorder.error).message}
            </p>
          ) : null}
          {setStatus.isError ? (
            <p className="xs" style={{ color: 'var(--danger)' }}>
              Status not saved: {errorMessage(setStatus.error).message}
            </p>
          ) : null}
        </div>
      </aside>
      <section className="path-ws-main" aria-label={lesson ? 'Lesson' : 'Path overview'}>
        <div className="learn-scroll">
          {lesson ? (
            <LessonView
              key={lesson.id}
              projectId={projectId}
              pathId={path.id}
              lesson={lesson}
              index={lessonIdx}
              total={path.lessons.length}
              status={statuses.get(lesson.id) ?? 'not-started'}
              allLessons={path.lessons}
              checks={checks.data?.checks ?? []}
              checksLoading={checks.isPending && lesson.checkIds.length > 0}
              onSetStatus={(s) => setStatus.mutate({ pathId: path.id, lessonId: lesson.id, status: s })}
              onOpenLesson={onOpenLesson}
            />
          ) : (
            <div className="path-intro">
              <div className="row wrap" style={{ gap: 6 }}>
                <Badge>{goalTitle(path.goal)}</Badge>
                <GeneratedBy by={path.generatedBy} />
              </div>
              <h2 className="lesson-h">{path.title}</h2>
              <p className="muted">{path.description}</p>
              {path.rationale.length ? (
                <section className="ca-block">
                  <h3 className="ca-block-title">Why this plan looks like this</h3>
                  <ul className="ca-bullets">
                    {path.rationale.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </section>
              ) : null}
              <div className="row wrap" style={{ gap: 8, marginTop: 12 }}>
                {next ? (
                  <Button variant="primary" onClick={() => onOpenLesson(next.id)}>
                    <Play size={14} aria-hidden /> {c.done || c.skipped ? `Resume: ${next.title}` : `Start: ${next.title}`}
                  </Button>
                ) : (
                  <span className="small muted">Every lesson is completed or skipped. Review any lesson from the list, or check your progress.</span>
                )}
                <Link className="btn" to={`${projectBase(projectId)}/learn?tab=progress`}>
                  <TrendingUp size={14} aria-hidden /> Progress
                </Link>
                <Link className="btn" to={`${projectBase(projectId)}/learn?tab=review`}>
                  <History size={14} aria-hidden /> Review
                </Link>
              </div>
              <p className="xs subtle" style={{ marginTop: 12 }}>
                Effort estimates are approximate. Built for revision {path.revisionId.slice(0, 8)}.
              </p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
