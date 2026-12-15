/**
 * Project home (BRD §5 step 4, §11): plain-language purpose with evidence, capabilities linking
 * to flows, compact whole-system overview, stack, honest coverage, recommended next steps,
 * learning progress, recent bookmarks and resume.
 */
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Bookmark as BookmarkIcon,
  BookOpen,
  CircleDashed,
  Compass,
  FileText,
  GraduationCap,
  History,
  Lightbulb,
  Play,
  ScanSearch,
  Workflow,
  X,
} from 'lucide-react';
import type { OverviewResponse, ProgressResponse, Recommendation } from '@codeatlas/shared';
import { api, errorMessage, postJson } from '../lib/api';
import { projectBase, targetUrl } from '../lib/nav';
import { useOverview, useProject, useProjectParams } from '../lib/hooks';
import { EvidenceBadge, EvidenceSummary, SourceRefLink } from '../components/Evidence';
import { Callout, ErrorState, LoadingState, Section } from '../components/ui';
import { useArchitecture, useBookmarks, useProgress } from '../features/project/hooks';
import { SystemOverview } from '../features/project/SystemOverview';
import { formatRelative } from '../features/project/format';
import { defaultViewLabel } from '../features/project/viewTarget';
import '../features/project/pages.css';

export function ProjectHomePage() {
  const { projectId, rev, pinned } = useProjectParams();
  const project = useProject(projectId);
  const overview = useOverview(projectId, rev);
  const arch = useArchitecture(projectId, rev, Boolean(overview.data));
  const progress = useProgress(projectId, Boolean(overview.data));
  const bookmarks = useBookmarks(projectId);
  const pinRev = pinned ? rev : null;

  if (overview.isLoading) return <LoadingState label="Loading the project overview" />;
  if (overview.error || !overview.data) {
    return (
      <div className="page ca-page">
        <ErrorState title="Could not load the overview" {...errorMessage(overview.error)} onRetry={() => void overview.refetch()} />
      </div>
    );
  }
  const o = overview.data;
  const ov = o.overview;
  const lastView = project.data?.project.lastView;

  return (
    <div className="page ca-page home-page">
      {o.isStale ? (
        <Callout tone="warn" title="You are looking at an older revision">
          Evidence on this page belongs to revision {o.revision.number}. A newer revision exists — use “Go to latest” in the header.
        </Callout>
      ) : null}

      <section className="home-hero card" aria-labelledby="home-purpose">
        <div className="home-hero-main">
          <div className="row wrap" style={{ gap: 6, marginBottom: 6 }}>
            <span className="eyebrow">What this project is</span>
            {ov.archetype.map((a) => (
              <span key={a} className="badge">
                {a}
              </span>
            ))}
          </div>
          <h2 id="home-purpose" className="home-purpose">
            {ov.purpose || 'The purpose could not be determined from this snapshot.'}
          </h2>
          <div className="home-evidence">
            <EvidenceSummary evidence={ov.purposeEvidence} projectId={projectId} max={3} />
            {ov.readmePath ? (
              <div className="xs subtle row" style={{ gap: 6, marginTop: 4 }}>
                <FileText size={12} aria-hidden /> Documentation:
                <SourceRefLink sref={{ revisionId: o.revision.id, path: ov.readmePath, kind: 'doc' }} projectId={projectId} />
              </div>
            ) : (
              <div className="xs subtle" style={{ marginTop: 4 }}>
                No README was found; the purpose is inferred from code and configuration.
              </div>
            )}
          </div>
        </div>
        <dl className="home-counts" aria-label="Analysis counts">
          <Count label="Components" value={o.coverage.components} />
          <Count label="Flows" value={o.counts.flows} />
          <Count label="Entry points" value={o.counts.entryPoints} />
          <Count label="Files" value={o.counts.files} />
          <Count label="Technologies" value={o.counts.technologies} />
          <Count label="Concepts" value={o.counts.concepts} />
        </dl>
      </section>

      {lastView && !/^\/p\/[^/]+\/?(\?|$)/.test(lastView) ? (
        <Link to={lastView} className="resume-bar">
          <History size={15} aria-hidden />
          <span className="grow">
            <strong>Resume where you left off</strong> <span className="small muted">{resumeLabel(lastView)}</span>
          </span>
          <ArrowRight size={15} aria-hidden />
        </Link>
      ) : null}

      <div className="home-grid">
        <div className="home-main">
          {ov.recommendedStart.length ? (
            <section aria-labelledby="start-here">
              <h3 id="start-here" className="section-title">
                <Compass size={17} aria-hidden /> Start here
              </h3>
              <ul className="start-grid">
                {ov.recommendedStart.slice(0, 4).map((s, i) => (
                  <li key={`${s.label}-${i}`}>
                    <Link to={targetUrl(projectId, s.target, pinRev)} className="start-card card">
                      <span className="start-num" aria-hidden>
                        {i + 1}
                      </span>
                      <span className="grow">
                        <span className="choice-title block">{s.label}</span>
                        <span className="small muted block">{s.reason}</span>
                      </span>
                      <ArrowRight size={15} aria-hidden className="subtle" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <Section
            id="system-overview"
            title={
              <span className="row" style={{ gap: 6 }}>
                <Compass size={17} aria-hidden /> Whole system at a glance
              </span>
            }
          >
            {arch.isLoading ? (
              <LoadingState label="Loading the system map" />
            ) : arch.error ? (
              <ErrorState title="Could not load the system map" {...errorMessage(arch.error)} onRetry={() => void arch.refetch()} />
            ) : arch.data ? (
              <SystemOverview projectId={projectId} rev={pinRev} nodes={arch.data.nodes} edges={arch.data.edges} />
            ) : null}
          </Section>

          <Section
            id="capabilities"
            title={
              <span className="row" style={{ gap: 6 }}>
                <Workflow size={17} aria-hidden /> What it can do
              </span>
            }
            actions={
              <Link to={`${projectBase(projectId)}/flows${pinRev ? `?rev=${encodeURIComponent(pinRev)}` : ''}`} className="small">
                All flows ({o.counts.flows})
              </Link>
            }
          >
            {ov.capabilities.length ? (
              <ul className="cap-list">
                {ov.capabilities.map((c, i) => {
                  const flow = c.flowId ? o.flows.find((f) => f.id === c.flowId) : undefined;
                  return (
                    <li key={`${c.name}-${i}`} className="cap-item">
                      <EvidenceBadge status={c.evidence.status} compact />
                      <span className="grow">
                        {c.flowId ? (
                          <Link to={targetUrl(projectId, { type: 'flow', flowId: c.flowId }, pinRev)} className="cap-name">
                            {c.name}
                          </Link>
                        ) : (
                          <span className="cap-name">{c.name}</span>
                        )}
                        {flow ? (
                          <span className="xs subtle">
                            {' '}
                            · <span className="mono">{flow.technicalName}</span> · {flow.stepCount} steps
                            {flow.status === 'partial' ? ' · partial' : ''}
                          </span>
                        ) : !c.flowId ? (
                          <span className="xs subtle"> · no traced flow yet</span>
                        ) : null}
                      </span>
                      {c.flowId ? (
                        <Link to={targetUrl(projectId, { type: 'flow', flowId: c.flowId }, pinRev)} className="btn sm ghost" aria-label={`Walk through ${c.name}`}>
                          <Play size={12} aria-hidden /> Walk through
                        </Link>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="muted small" style={{ margin: 0 }}>
                No user-facing capabilities were identified. Entry points and flows found by the analysis are listed in the Flow lab.
              </p>
            )}
          </Section>
        </div>

        <aside className="home-side" aria-label="Project status and next steps">
          <CoverageCard projectId={projectId} o={o} pinRev={pinRev} />
          <RecommendationsCard projectId={projectId} rev={rev} recs={o.recommendations} pinRev={pinRev} />
          <StackCard projectId={projectId} o={o} pinRev={pinRev} />
          <ProgressCard projectId={projectId} data={progress.data} loading={progress.isLoading} error={progress.error} />
          <section className="card card-pad" aria-labelledby="home-bm">
            <div className="row" style={{ marginBottom: 8 }}>
              <h3 id="home-bm" className="grow section-title" style={{ margin: 0 }}>
                <BookmarkIcon size={16} aria-hidden /> Bookmarks
              </h3>
              <Link to={`${projectBase(projectId)}/workspace`} className="small">
                Workspace
              </Link>
            </div>
            {bookmarks.isLoading ? (
              <LoadingState label="Loading bookmarks" />
            ) : bookmarks.data?.length ? (
              <ul className="plain-list">
                {bookmarks.data.slice(0, 5).map((b) => (
                  <li key={b.id}>
                    <Link to={b.url}>{b.label}</Link>
                    {b.stale ? <span className="badge warn" style={{ marginLeft: 6 }}>stale</span> : null}
                    <span className="xs subtle block">{formatRelative(b.createdAt)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="small muted" style={{ margin: 0 }}>
                Use <strong>Bookmark</strong> in the header to save any view and come back to it later.
              </p>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

function resumeLabel(view: string): string {
  try {
    const u = new URL(view, 'http://local');
    return defaultViewLabel(u.pathname, u.search, u.hash);
  } catch {
    return view;
  }
}

function Count({ label, value }: { label: string; value: number }) {
  return (
    <div className="count">
      <dt>{label}</dt>
      <dd>{value.toLocaleString()}</dd>
    </div>
  );
}

function CoverageCard({ projectId, o, pinRev }: { projectId: string; o: OverviewResponse; pinRev: string | null }) {
  const c = o.coverage;
  const partial = o.revision.status === 'partial';
  const pct = c.eligibleFiles ? Math.round((c.analyzedFiles / c.eligibleFiles) * 100) : 0;
  const covUrl = (section?: string) => targetUrl(projectId, { type: 'coverage', section }, pinRev);
  return (
    <section className="card card-pad" aria-labelledby="home-cov">
      <div className="row" style={{ marginBottom: 8 }}>
        <h3 id="home-cov" className="grow section-title" style={{ margin: 0 }}>
          <ScanSearch size={16} aria-hidden /> Coverage
        </h3>
        {partial ? (
          <span className="badge warn">
            <CircleDashed size={12} aria-hidden /> partial
          </span>
        ) : null}
        {o.isStale ? <span className="badge warn">older revision</span> : null}
      </div>
      <div className="small">
        <strong>{c.analyzedFiles.toLocaleString()}</strong> of {c.eligibleFiles.toLocaleString()} eligible files analyzed
      </div>
      <div className="meter wide" role="progressbar" aria-label={`${c.analyzedFiles} of ${c.eligibleFiles} eligible files analyzed`} aria-valuemin={0} aria-valuemax={c.eligibleFiles || 1} aria-valuenow={c.analyzedFiles} style={{ margin: '6px 0 10px' }}>
        <span style={{ width: `${pct}%` }} />
      </div>
      <dl className="kv small">
        <dt className="subtle">Entry points mapped</dt>
        <dd>
          {c.mappedEntryPoints} / {c.entryPoints}
        </dd>
        <dt className="subtle">Flows</dt>
        <dd>
          {c.mappedFlows} mapped{c.partialFlows ? `, ${c.partialFlows} partial` : ''}
        </dd>
        <dt className="subtle">Excluded</dt>
        <dd>
          <Link to={covUrl('excluded')}>{c.excludedFiles} files</Link>
        </dd>
        {c.unsupportedFiles ? (
          <>
            <dt className="subtle">Unsupported</dt>
            <dd>
              <Link to={covUrl('unsupported')}>{c.unsupportedFiles} files</Link>
            </dd>
          </>
        ) : null}
        {c.errorFiles ? (
          <>
            <dt className="subtle">Errors</dt>
            <dd>
              <Link to={covUrl('errors')}>{c.errorFiles} files</Link>
            </dd>
          </>
        ) : null}
        {c.unresolvedReferences ? (
          <>
            <dt className="subtle">Unresolved references</dt>
            <dd>{c.unresolvedReferences}</dd>
          </>
        ) : null}
        {c.redactedValues ? (
          <>
            <dt className="subtle">Secret-like values redacted</dt>
            <dd>{c.redactedValues}</dd>
          </>
        ) : null}
      </dl>
      {c.contradictions.length ? (
        <div className="col" style={{ gap: 6, marginTop: 10 }}>
          {c.contradictions.slice(0, 2).map((x) => (
            <div key={x.id} className="callout warn small">
              <div style={{ fontWeight: 600 }}>Documentation and code disagree</div>
              <div>
                <span className="subtle">Docs say:</span> {x.claim}
              </div>
              <div>
                <span className="subtle">Source shows:</span> {x.finding}
              </div>
              <div className="row wrap" style={{ gap: 6, marginTop: 4 }}>
                <SourceRefLink sref={x.claimRef} projectId={projectId} />
                {x.findingRefs.slice(0, 2).map((r, i) => (
                  <SourceRefLink key={`${r.path}-${i}`} sref={r} projectId={projectId} />
                ))}
              </div>
            </div>
          ))}
          {c.contradictions.length > 2 ? (
            <Link to={covUrl('contradictions')} className="xs">
              {c.contradictions.length - 2} more contradictions
            </Link>
          ) : null}
        </div>
      ) : null}
      <Link to={covUrl()} className="btn sm" style={{ marginTop: 12 }}>
        Open the coverage ledger <ArrowRight size={13} aria-hidden />
      </Link>
    </section>
  );
}

function RecommendationsCard({ projectId, rev, recs, pinRev }: { projectId: string; rev: string; recs: Recommendation[]; pinRev: string | null }) {
  const qc = useQueryClient();
  const dismiss = useMutation({
    mutationFn: (id: string) => postJson<{ ok: true }>(api.dismissRecommendation(id)),
    onSuccess: (_r, id) => {
      qc.setQueryData<OverviewResponse>(['rev', projectId, rev, 'overview'], (old) => (old ? { ...old, recommendations: old.recommendations.filter((r) => r.id !== id) } : old));
      qc.setQueryData<ProgressResponse>(['project', projectId, 'progress'], (old) => (old ? { ...old, recommendations: old.recommendations.filter((r) => r.id !== id) } : old));
    },
  });
  return (
    <section className="card card-pad" aria-labelledby="home-recs">
      <h3 id="home-recs" className="section-title" style={{ marginTop: 0 }}>
        <Lightbulb size={16} aria-hidden /> Recommended next
      </h3>
      {recs.length ? (
        <ul className="rec-list">
          {recs.slice(0, 5).map((r) => (
            <li key={r.id} className="rec-item">
              <div className="grow">
                <Link to={targetUrl(projectId, r.target, pinRev)} className="choice-title">
                  {r.label}
                </Link>
                <div className="xs muted">
                  <span className="subtle">Why: </span>
                  {r.reason}
                </div>
              </div>
              {r.dismissible ? (
                <button
                  type="button"
                  className="btn ghost sm icon"
                  aria-label={`Dismiss recommendation: ${r.label}`}
                  title="Dismiss"
                  disabled={dismiss.isPending && dismiss.variables === r.id}
                  onClick={() => dismiss.mutate(r.id)}
                >
                  <X size={14} aria-hidden />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted" style={{ margin: 0 }}>
          No recommendations right now. Explore a flow or open a concept and suggestions will adapt to what you have practised.
        </p>
      )}
      {dismiss.error ? <div className="xs" style={{ color: 'var(--danger)' }}>{errorMessage(dismiss.error).message}</div> : null}
    </section>
  );
}

function StackCard({ projectId, o, pinRev }: { projectId: string; o: OverviewResponse; pinRev: string | null }) {
  const techs = o.topTechnologies.slice(0, 10);
  return (
    <section className="card card-pad" aria-labelledby="home-stack">
      <div className="row" style={{ marginBottom: 8 }}>
        <h3 id="home-stack" className="grow section-title" style={{ margin: 0 }}>
          <BookOpen size={16} aria-hidden /> Stack
        </h3>
        <Link to={`${projectBase(projectId)}/knowledge${pinRev ? `?rev=${encodeURIComponent(pinRev)}` : ''}`} className="small">
          Knowledge atlas
        </Link>
      </div>
      {techs.length ? (
        <ul className="tech-list">
          {techs.map((t) => (
            <li key={t.id}>
              <span className="grow">
                <span className="choice-title">{t.name}</span>
                {t.version ? <span className="xs subtle mono"> {t.version}</span> : null}
                <span className="xs subtle"> · {t.category}</span>
              </span>
              <span className="row" style={{ gap: 4 }}>
                {t.declared ? (
                  <span className="badge" title={t.declaredIn.length ? `Declared in ${t.declaredIn.map((r) => r.path).join(', ')}` : 'Declared in a manifest'}>
                    declared
                  </span>
                ) : null}
                {t.used ? (
                  <span className="badge ok" title={`Referenced from ${t.usageSites.length} place(s) in analyzed source`}>
                    used
                  </span>
                ) : t.declared ? (
                  <span className="badge warn" title="Declared but no reference found in analyzed source">
                    not referenced
                  </span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted" style={{ margin: 0 }}>
          No technologies were detected.
        </p>
      )}
    </section>
  );
}

function ProgressCard({ projectId, data, loading, error }: { projectId: string; data: ProgressResponse | undefined; loading: boolean; error: unknown }) {
  const s = data?.summary;
  return (
    <section className="card card-pad" aria-labelledby="home-progress">
      <div className="row" style={{ marginBottom: 8 }}>
        <h3 id="home-progress" className="grow section-title" style={{ margin: 0 }}>
          <GraduationCap size={16} aria-hidden /> Your learning
        </h3>
        <Link to={`${projectBase(projectId)}/learn`} className="small">
          Learn
        </Link>
      </div>
      {loading ? (
        <LoadingState label="Loading progress" />
      ) : error ? (
        <p className="small muted" style={{ margin: 0 }}>
          Progress is unavailable right now ({errorMessage(error).message}).
        </p>
      ) : s && s.tracked ? (
        <>
          <dl className="progress-stats">
            <div>
              <dt>Explored</dt>
              <dd>{s.explored}</dd>
            </div>
            <div>
              <dt>Practiced</dt>
              <dd>{s.practiced}</dd>
            </div>
            <div>
              <dt>Demonstrated</dt>
              <dd>{s.demonstrated}</dd>
            </div>
            <div>
              <dt>Needs review</dt>
              <dd>{s.needsReview}</dd>
            </div>
          </dl>
          <p className="xs subtle" style={{ margin: '6px 0 0' }}>
            Out of {s.tracked} tracked topics. “Demonstrated” requires correct answers on checks; opening content only counts as explored.
          </p>
        </>
      ) : (
        <p className="small muted" style={{ margin: 0 }}>
          Nothing tracked yet. Start a learning path or try a practice check — progress is based on what you actually demonstrate.
        </p>
      )}
      <Link to={`${projectBase(projectId)}/learn`} className="btn sm" style={{ marginTop: 10 }}>
        {s?.tracked ? 'Continue learning' : 'Start a learning path'} <ArrowRight size={13} aria-hidden />
      </Link>
    </section>
  );
}
