/**
 * Project header building blocks: revision badge + menu, analysis status / live job chip,
 * coverage chip. Every view shows which project and revision is active (FR-01).
 */
import { Link, useLocation } from 'react-router-dom';
import { AlertTriangle, Check, ChevronDown, ExternalLink, GitCommitHorizontal, History, Loader2, ScanSearch } from 'lucide-react';
import type { AnalysisJob, CoverageLedger, Project, Revision } from '@codeatlas/shared';
import { projectBase, withoutParam } from '../../lib/nav';
import { Popover } from './Popover';
import { JobProgressPanel, StatusChip, statusMeta } from './status';
import { commitUrl, formatDate, formatRelative, isRunning, shortSha, stageLabel } from './format';

function searchWithRev(search: string, revId: string | null): string {
  const sp = new URLSearchParams(search);
  if (revId) sp.set('rev', revId);
  else sp.delete('rev');
  // a different revision means a different selection context for overlays
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export function RevisionBadge({
  project,
  revisions,
  viewed,
  pinned,
  isStale,
}: {
  project: Project;
  revisions: Revision[];
  viewed: Revision | null;
  pinned: boolean;
  isStale: boolean;
}) {
  const loc = useLocation();
  const older = pinned && viewed && !viewed.isActive;
  const sha = viewed?.commitSha ?? null;
  const href = commitUrl(project.source, viewed);
  const sorted = [...revisions].sort((a, b) => b.number - a.number);

  return (
    <div className="row wrap" style={{ gap: 6 }}>
      <Popover
        triggerClassName="chip-btn"
        triggerLabel={`Revision ${viewed?.number ?? '—'}${older ? ' (older revision)' : ''}. Choose a revision`}
        trigger={
          <>
            <GitCommitHorizontal size={13} aria-hidden />
            <span>Revision {viewed?.number ?? '—'}</span>
            <ChevronDown size={12} aria-hidden />
          </>
        }
        title="Revisions"
        hasPopup="menu"
        width={340}
      >
        {(close) => (
          <ul className="menu-list">
            {sorted.map((r) => {
              const current = viewed?.id === r.id;
              const to = `${loc.pathname}${searchWithRev(loc.search, r.isActive ? null : r.id)}`;
              return (
                <li key={r.id}>
                  <Link to={to} className={`menu-item ${current ? 'on' : ''}`} aria-current={current ? 'true' : undefined} onClick={close}>
                    <span className="menu-check" aria-hidden>
                      {current ? <Check size={14} /> : null}
                    </span>
                    <span className="grow">
                      <span className="row" style={{ gap: 6 }}>
                        <strong>Revision {r.number}</strong>
                        {r.isActive ? <span className="badge ok">Latest</span> : <span className="badge">Older</span>}
                        {r.status !== 'ready' && r.status !== 'stale' ? <StatusChip status={r.status} /> : null}
                      </span>
                      <span className="xs subtle block">
                        {r.label || r.ref || 'snapshot'}
                        {r.commitSha ? ` · ${shortSha(r.commitSha)}` : ''} · imported {formatDate(r.importedAt)} · {r.fileCount.toLocaleString()} files
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
            {sorted.length > 1 ? (
              <li>
                <Link className="menu-item" to={`${projectBase(project.id)}/changes`} onClick={close}>
                  <span className="menu-check" aria-hidden />
                  <span className="grow">Compare revisions…</span>
                </Link>
              </li>
            ) : null}
          </ul>
        )}
      </Popover>
      {sha ? (
        href ? (
          <a className="chip-link mono" href={href} target="_blank" rel="noopener noreferrer" title={`Commit ${sha} (opens GitHub in a new tab)`}>
            {shortSha(sha)} <ExternalLink size={11} aria-hidden />
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : (
          <span className="chip-link mono" title={`Commit ${sha}`}>
            {shortSha(sha)}
          </span>
        )
      ) : null}
      {older ? (
        <span className="badge warn" role="status">
          <History size={12} aria-hidden /> Viewing older revision
        </span>
      ) : isStale && !older ? (
        <span className="badge warn" title="A newer revision exists. Evidence on this page belongs to an older snapshot.">
          <History size={12} aria-hidden /> Stale
        </span>
      ) : null}
      {older ? (
        <Link className="chip-link" to={`${loc.pathname}${withoutParam(loc.search, 'rev')}${loc.hash}`}>
          Go to latest
        </Link>
      ) : null}
    </div>
  );
}

/** Status chip that becomes a live job indicator (with progress popover) while a job runs or after it failed. */
export function AnalysisStatusChip({ project, job, revisionStatus }: { project: Project; job: AnalysisJob | null; revisionStatus: Revision['status'] | null }) {
  const running = job && isRunning(job.status);
  const jobFailed = job && (job.status === 'failed' || job.status === 'canceled');
  if (!job || (!running && !jobFailed)) {
    const st = revisionStatus && revisionStatus !== 'stale' ? revisionStatus : project.status;
    return <StatusChip status={st} />;
  }
  const meta = statusMeta(job.status);
  const label = running
    ? `${stageLabel(job.stage)}${job.progress && job.progress.total > 0 ? ` ${job.progress.done}/${job.progress.total}` : ''}`
    : job.status === 'failed'
      ? 'Last refresh failed'
      : 'Last refresh canceled';
  return (
    <Popover
      triggerClassName={`chip-btn ${running ? 'accent' : job.status === 'failed' ? 'danger' : ''}`}
      triggerLabel={`Analysis: ${label}. Show details`}
      trigger={
        <>
          {running ? <Loader2 size={13} className="spin-icon" aria-hidden /> : job.status === 'failed' ? <AlertTriangle size={13} aria-hidden /> : <meta.Icon size={13} aria-hidden />}
          <span>{label}</span>
          <ChevronDown size={12} aria-hidden />
        </>
      }
      title={running ? 'Analysis in progress' : 'Last analysis run'}
      width={380}
    >
      <div className="small muted" style={{ marginBottom: 8 }}>
        {running
          ? 'You can keep exploring the current revision while the new one is analyzed. It becomes the latest revision when finished.'
          : `Started ${formatRelative(job.startedAt)}. The previously analyzed revision is still shown.`}
      </div>
      <JobProgressPanel projectId={project.id} job={job} compact />
    </Popover>
  );
}

export function CoverageChip({ projectId, coverage, partial, rev }: { projectId: string; coverage: CoverageLedger | null | undefined; partial: boolean; rev: string | null }) {
  if (!coverage) return null;
  const to = `${projectBase(projectId)}/coverage${rev ? `?rev=${encodeURIComponent(rev)}` : ''}`;
  const gaps = coverage.errorFiles + coverage.unresolvedFiles + coverage.partialFlows;
  return (
    <Link
      to={to}
      className={`chip-link ${partial ? 'warn' : ''}`}
      title={`${coverage.analyzedFiles} of ${coverage.eligibleFiles} eligible files analyzed; ${coverage.excludedFiles} excluded, ${coverage.unsupportedFiles} unsupported, ${coverage.errorFiles} with errors. Open the coverage ledger.`}
    >
      <ScanSearch size={13} aria-hidden />
      {coverage.analyzedFiles.toLocaleString()}/{coverage.eligibleFiles.toLocaleString()} files analyzed
      {partial ? <span className="badge warn" style={{ height: 18 }}>partial</span> : gaps ? <span className="xs subtle">· {gaps} gaps</span> : null}
    </Link>
  );
}
