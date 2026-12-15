/**
 * One lesson: objective, approximate effort, prerequisites, explanation (safe Markdown),
 * links into the live graph / flows / code / concepts, evidence and practice checks.
 * Completing a lesson records reading progress - it is not verified mastery.
 */
import { Link } from 'react-router-dom';
import { useQueries } from '@tanstack/react-query';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock,
  Code2,
  FileCode2,
  GraduationCap,
  Map as MapIcon,
  MessageSquare,
  Network,
  Signpost,
  SkipForward,
  Workflow,
} from 'lucide-react';
import type { ChecksResponse, Lesson, LessonProgress, NavTarget, PracticeCheck } from '@codeatlas/shared';
import { api, getJson } from '../../lib/api';
import { useUi } from '../../state/ui';
import { Badge, Button } from '../../components/ui';
import { SourceRefLink } from '../../components/Evidence';
import { Markdown } from '../../components/Markdown';
import { useConceptHref, useConceptNames, useTargetHref } from '../concept/links';
import { CheckRunner } from './CheckRunner';
import { LessonStatusBadge } from './LessonList';
import { humanizeId, type LessonStatus } from './learnModel';

const KIND_LABEL: Record<Lesson['kind'], string> = {
  tour: 'Guided tour',
  component: 'Component',
  flow: 'Feature walkthrough',
  concept: 'Concept',
  practice: 'Practice',
  debug: 'Debugging',
  change: 'Preparing a change',
};

function targetButton(t: NavTarget, conceptName: (id: string) => string): { label: string; Icon: typeof MapIcon } {
  switch (t.type) {
    case 'node':
      return { label: `Open ${t.nodeId.replace(/^[a-z-]+:/, '')} on the map`, Icon: Network };
    case 'edge':
      return { label: 'Open the relationship on the map', Icon: MapIcon };
    case 'flow':
      return { label: 'Walk through the flow', Icon: Workflow };
    case 'code':
      return { label: `Read ${t.path}${t.startLine ? `:${t.startLine}` : ''}`, Icon: Code2 };
    case 'concept':
      return { label: `Learn ${conceptName(t.conceptId)}`, Icon: GraduationCap };
    case 'lesson':
      return { label: 'Open the related lesson', Icon: BookOpen };
    case 'coverage':
      return { label: 'See analysis coverage', Icon: Signpost };
    case 'home':
      return { label: 'Project home', Icon: MapIcon };
  }
}

export function LessonView({
  projectId,
  pathId,
  lesson,
  index,
  total,
  status,
  allLessons,
  checks,
  checksLoading,
  onSetStatus,
  onOpenLesson,
}: {
  projectId: string;
  pathId: string;
  lesson: Lesson;
  index: number;
  total: number;
  status: LessonStatus;
  allLessons: Lesson[];
  checks: PracticeCheck[];
  checksLoading: boolean;
  onSetStatus: (s: LessonProgress['status']) => void;
  onOpenLesson: (id: string) => void;
}) {
  const targetHref = useTargetHref(projectId);
  const conceptHref = useConceptHref();
  const conceptName = useConceptNames();
  const setAskScope = useUi((s) => s.setAskScope);
  const setAskOpen = useUi((s) => s.setAskOpen);
  const lessonsById = new Map(allLessons.map((l) => [l.id, l]));
  // checks not in the revision-wide list (e.g. curated concept checks) are looked up by the lesson's concepts
  const missingIds = lesson.checkIds.filter((id) => !checks.some((c) => c.id === id));
  const bySubject = useQueries({
    queries: lesson.conceptIds.map((cid) => ({
      queryKey: ['project', projectId, 'checks', cid],
      queryFn: ({ signal }: { signal: AbortSignal }) => getJson<ChecksResponse>(`${api.checks(projectId, cid)}&limit=100`, signal),
      enabled: !checksLoading && missingIds.length > 0,
    })),
  });
  const pool = [...checks, ...bySubject.flatMap((q) => q.data?.checks ?? [])];
  const lessonChecks = lesson.checkIds.map((id) => pool.find((c) => c.id === id)).filter((c): c is PracticeCheck => Boolean(c));
  const subjectLoading = bySubject.some((q) => q.isFetching);
  const missingChecks = lesson.checkIds.length - lessonChecks.length;
  const prev = allLessons[index - 1];
  const next = allLessons[index + 1];

  return (
    <article className="lesson" aria-labelledby="lesson-title">
      <header className="lesson-head">
        <div className="row wrap" style={{ gap: 8 }}>
          <span className="xs subtle">
            Lesson {index + 1} of {total}
          </span>
          <Badge>{KIND_LABEL[lesson.kind]}</Badge>
          <LessonStatusBadge status={status} />
        </div>
        <h2 id="lesson-title" className="lesson-h">
          {lesson.title}
        </h2>
        <p className="lesson-objective">
          <strong>Objective:</strong> {lesson.objective}
        </p>
        <p className="xs subtle row" style={{ gap: 4 }}>
          <Clock size={12} aria-hidden /> About {lesson.estimatedMinutes} min — approximate
        </p>
      </header>

      {lesson.prerequisites.length ? (
        <section className="ca-block">
          <h3 className="ca-block-title">
            <Signpost size={13} aria-hidden /> Before this lesson
          </h3>
          <div className="ca-chips">
            {lesson.prerequisites.map((p) =>
              p.startsWith('concept:') ? (
                <Link key={p} className="ca-chip" to={conceptHref(p)}>
                  <GraduationCap size={12} aria-hidden /> {conceptName(p)}
                </Link>
              ) : lessonsById.has(p) ? (
                <button key={p} type="button" className="ca-chip" onClick={() => onOpenLesson(p)}>
                  <BookOpen size={12} aria-hidden /> {lessonsById.get(p)!.title}
                </button>
              ) : (
                <span key={p} className="badge">
                  {humanizeId(p)}
                </span>
              ),
            )}
          </div>
        </section>
      ) : null}

      <section className="ca-block lesson-body">
        <Markdown>{lesson.body}</Markdown>
      </section>

      {lesson.targets.length ? (
        <section className="ca-block">
          <h3 className="ca-block-title">
            <MapIcon size={13} aria-hidden /> Explore it live
          </h3>
          <div className="ca-chips">
            {lesson.targets.map((t, i) => {
              const b = targetButton(t, conceptName);
              return (
                <Link key={i} className="btn sm" to={targetHref(t)} style={{ textDecoration: 'none' }}>
                  <b.Icon size={13} aria-hidden /> {b.label}
                </Link>
              );
            })}
          </div>
        </section>
      ) : null}

      {lesson.conceptIds.length ? (
        <section className="ca-block">
          <h3 className="ca-block-title">
            <GraduationCap size={13} aria-hidden /> Concepts
          </h3>
          <div className="ca-chips">
            {lesson.conceptIds.map((c) => (
              <Link key={c} className="ca-chip" to={conceptHref(c)}>
                {conceptName(c)}
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {lesson.evidence.length ? (
        <section className="ca-block">
          <h3 className="ca-block-title">
            <FileCode2 size={13} aria-hidden /> Evidence in the source
          </h3>
          <div className="ca-chips">
            {lesson.evidence.map((r, i) => (
              <SourceRefLink key={i} sref={r} projectId={projectId} />
            ))}
          </div>
        </section>
      ) : null}

      {lesson.checkIds.length ? (
        <section className="ca-block">
          <h3 className="ca-block-title">
            <CircleCheck size={13} aria-hidden /> Check your understanding
          </h3>
          {checksLoading || subjectLoading ? (
            <p className="small muted">Loading checks…</p>
          ) : (
            <div className="col" style={{ gap: 12 }}>
              {lessonChecks.map((c, i) => (
                <CheckRunner key={c.id} check={c} projectId={projectId} index={i} />
              ))}
              {missingChecks > 0 ? (
                <p className="xs subtle">
                  {missingChecks} check{missingChecks === 1 ? ' is' : 's are'} no longer available for the current revision.
                </p>
              ) : null}
            </div>
          )}
        </section>
      ) : null}

      <footer className="lesson-foot">
        <div className="row wrap" style={{ gap: 8 }}>
          {status !== 'completed' ? (
            <Button variant="primary" size="sm" onClick={() => onSetStatus('completed')}>
              <CircleCheck size={13} aria-hidden /> Mark lesson complete
            </Button>
          ) : (
            <Button size="sm" onClick={() => onSetStatus('in-progress')}>
              Mark as not finished
            </Button>
          )}
          {status !== 'skipped' && status !== 'completed' ? (
            <Button size="sm" onClick={() => onSetStatus('skipped')}>
              <SkipForward size={13} aria-hidden /> Skip
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setAskScope({ type: 'lesson', pathId, lessonId: lesson.id }, `Lesson: ${lesson.title}`);
              setAskOpen(true);
            }}
          >
            <MessageSquare size={13} aria-hidden /> Ask about this lesson
          </Button>
        </div>
        <p className="xs subtle" style={{ margin: '6px 0 0' }}>
          Completing a lesson records your reading progress. Only practice checks change what CodeAtlas records as practiced or demonstrated.
        </p>
        <nav className="lesson-nav" aria-label="Lesson navigation">
          {prev ? (
            <button type="button" className="btn sm ghost" onClick={() => onOpenLesson(prev.id)}>
              <ChevronLeft size={14} aria-hidden /> {prev.title}
            </button>
          ) : (
            <span />
          )}
          {next ? (
            <button type="button" className="btn sm" onClick={() => onOpenLesson(next.id)}>
              Next: {next.title} <ChevronRight size={14} aria-hidden />
            </button>
          ) : null}
        </nav>
      </footer>
    </article>
  );
}
