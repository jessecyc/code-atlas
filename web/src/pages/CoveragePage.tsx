/**
 * Coverage ledger (FR-03, BRD §13.1): exact counts and drillable lists of what was and was not
 * analyzed, why, and what to do about it. Complete does not mean omniscient.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ChevronDown, FileWarning, Info, RefreshCw, Search, ShieldAlert } from 'lucide-react';
import type { AnalysisJob, EntryPoint, FlowDetailResponse, FlowSummary, InventoryFile, ReanalyzeRequest } from '@codeatlas/shared';
import { api, errorMessage, getJson, postJson } from '../lib/api';
import { targetUrl } from '../lib/nav';
import { useProject, useProjectParams } from '../lib/hooks';
import { SourceRefLink } from '../components/Evidence';
import { Button, Callout, ErrorState, LoadingState } from '../components/ui';
import { useCoverage, useHashScroll } from '../features/project/hooks';
import { formatBytes, isRunning } from '../features/project/format';
import { toast } from '../features/project/toast';
import '../features/project/pages.css';

const CAPABILITY: Record<'full' | 'symbols' | 'inventory', { label: string; tone: string; hint: string }> = {
  full: { label: 'Full', tone: 'ok', hint: 'Symbols, imports/calls, routes and flows are extracted from a real parser.' },
  symbols: { label: 'Symbols', tone: 'info', hint: 'Heuristic symbol extraction only; relationships and flows may be missing.' },
  inventory: { label: 'Inventory only', tone: '', hint: 'Listed and classified, but not parsed.' },
};

const PAGE = 50;

export function CoveragePage() {
  const { projectId, rev, pinned } = useProjectParams();
  const project = useProject(projectId);
  const cov = useCoverage(projectId, rev);
  const qc = useQueryClient();
  const [filter, setFilter] = useState('');
  const pinRev = pinned ? rev : null;
  const viewedIsActive = !pinned || project.data?.activeRevision?.id === rev;
  const jobRunning = isRunning(project.data?.latestJob?.status);

  const reanalyze = useMutation({
    mutationFn: (scope: ReanalyzeRequest['scope']) => postJson<AnalysisJob>(api.reanalyze(projectId, rev), { scope } satisfies ReanalyzeRequest),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['project', projectId] });
      toast('Reanalysis started. Progress is shown in the project header; this page updates when it finishes.', { tone: 'info' });
    },
  });
  const canReanalyze = viewedIsActive && !jobRunning;
  const reanalyzeTitle = !viewedIsActive ? 'Reanalysis runs on the latest revision only' : jobRunning ? 'An analysis is already running' : undefined;

  // scroll to #section once data is there
  useHashScroll(Boolean(cov.data));

  if (cov.isLoading) return <LoadingState label="Loading the coverage ledger" />;
  if (cov.error || !cov.data) {
    return (
      <div className="page ca-page">
        <ErrorState title="Could not load coverage" {...errorMessage(cov.error)} onRetry={() => void cov.refetch()} />
      </div>
    );
  }
  const d = cov.data;
  const c = d.coverage;
  const f = filter.trim().toLowerCase();
  const match = (...s: (string | null | undefined)[]) => !f || s.some((x) => x?.toLowerCase().includes(f));
  const reanalyzeBtn = (scope: ReanalyzeRequest['scope'], label: string) => (
    <Button
      size="sm"
      variant="ghost"
      disabled={!canReanalyze}
      title={reanalyzeTitle ?? `Reanalyze ${label}`}
      aria-label={`Reanalyze ${label}`}
      loading={reanalyze.isPending && JSON.stringify(reanalyze.variables) === JSON.stringify(scope)}
      onClick={() => reanalyze.mutate(scope)}
    >
      <RefreshCw size={12} aria-hidden /> Reanalyze
    </Button>
  );

  const tiles: { label: string; value: ReactNode; hint: string; href?: string; tone?: 'warn' | 'danger' }[] = [
    { label: 'Files in snapshot', value: c.totalFiles, hint: 'Everything imported, before exclusions' },
    { label: 'Eligible files', value: c.eligibleFiles, hint: 'Not excluded by defaults or your ignore rules' },
    { label: 'Analyzed', value: c.analyzedFiles, hint: 'Parsed for structure (symbols, imports, routes…)' },
    { label: 'Inventoried only', value: c.inventoriedOnlyFiles, hint: 'Listed and classified, not parsed' },
    { label: 'Excluded', value: c.excludedFiles, hint: 'Skipped on purpose — see reasons', href: '#excluded' },
    { label: 'Unsupported', value: c.unsupportedFiles, hint: 'No parser for this file type', href: '#unsupported' },
    { label: 'Errors', value: c.errorFiles, hint: 'Parsing failed', href: '#errors', tone: c.errorFiles ? 'danger' : undefined },
    { label: 'Mapped to components', value: c.mappedFiles, hint: 'Each eligible file is mapped, auxiliary or unresolved' },
    { label: 'Auxiliary', value: c.auxiliaryFiles, hint: 'Docs, lockfiles, assets… classified explicitly' },
    { label: 'Unresolved files', value: c.unresolvedFiles, hint: 'Could not be placed — reason recorded', href: '#unresolved', tone: c.unresolvedFiles ? 'warn' : undefined },
    { label: 'Entry points mapped', value: `${c.mappedEntryPoints} / ${c.entryPoints}`, hint: 'Significant entry points with a flow or a reason', href: '#entry-points' },
    { label: 'Components', value: c.components, hint: 'Logical modules found' },
    { label: 'Flows', value: `${c.mappedFlows} / ${c.flows}`, hint: `${c.partialFlows} partial (with explicit gaps)`, href: '#partial-flows', tone: c.partialFlows ? 'warn' : undefined },
    { label: 'Unresolved references', value: c.unresolvedReferences, hint: 'Imports/calls that could not be resolved statically' },
    { label: 'Dynamic constructs', value: c.dynamicConstructs, hint: 'Dynamic imports/dispatch that static analysis cannot follow' },
    { label: 'Secret-like values redacted', value: c.redactedValues, hint: 'Removed before storage (detection is not perfect)' },
  ];

  const excluded = d.excluded.filter((x) => match(x.path, x.reason));
  const excludedGroups = groupBy(excluded, (x) => x.reason || 'Excluded');
  const unsupported = d.unsupported.filter((x) => match(x.path, x.reason, x.language));
  const errors = d.errors.filter((x) => match(x.path, x.reason));
  const unresolved = d.unresolved.filter((x) => match(x.path, x.unresolvedReason, x.reason));
  const eps = d.unmappedEntryPoints.filter((x) => match(x.name, x.route, x.ref.path, x.unmappedReason));
  const flows = d.partialFlows.filter((x) => match(x.name, x.technicalName));
  const uncertainties = c.uncertainties.filter((x) => match(x));
  const contradictions = c.contradictions.filter((x) => match(x.claim, x.finding, x.claimRef.path));
  const issues = d.issues.filter((x) => match(x.message, x.path, x.code));

  return (
    <div className="page ca-page coverage-page">
      <header className="page-head">
        <div className="grow">
          <h1>Coverage</h1>
          <p className="muted page-lede">Exactly what this revision’s analysis covers, what it skipped and why, and where it is uncertain.</p>
        </div>
        <Button onClick={() => reanalyze.mutate({ type: 'all' })} disabled={!canReanalyze} title={reanalyzeTitle} loading={reanalyze.isPending && reanalyze.variables?.type === 'all'}>
          <RefreshCw size={14} aria-hidden /> Reanalyze everything
        </Button>
      </header>

      {reanalyze.error ? <ErrorState title="Reanalysis could not start" {...errorMessage(reanalyze.error)} /> : null}

      <Callout tone="info" title="Complete does not mean omniscient">
        Every eligible file is listed here and is either mapped to a component, classified as auxiliary, or marked unresolved with a reason. Static analysis
        cannot prove every runtime path, see production topology, or know developer intent — dynamic behaviour, configuration supplied at runtime and external
        systems remain gaps, and they are listed rather than hidden.
      </Callout>

      {c.limits.truncated ? (
        <Callout tone="warn" title="The import hit a size limit">
          Some files were not imported because limits were reached (max {limitCount(c.limits.maxFiles)} files, {limitBytes(c.limits.maxTotalBytes)} total,{' '}
          {limitBytes(c.limits.maxFileBytes)} per file). Add ignore patterns for large generated or data folders and refresh.
        </Callout>
      ) : null}

      <section aria-labelledby="ledger-title">
        <h2 id="ledger-title" className="sr-only">
          Ledger
        </h2>
        <ul className="ledger-grid">
          {tiles.map((t) => (
            <li key={t.label} className={`ledger-tile ${t.tone ?? ''}`}>
              <div className="ledger-value">{typeof t.value === 'number' ? t.value.toLocaleString() : t.value}</div>
              <div className="ledger-label">{t.href ? <a href={t.href}>{t.label}</a> : t.label}</div>
              <div className="xs subtle">{t.hint}</div>
            </li>
          ))}
        </ul>
      </section>

      <section className="card card-pad" aria-labelledby="lang-title">
        <h3 id="lang-title" style={{ marginTop: 0 }}>
          Languages and analysis depth
        </h3>
        <div className="scroll">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Language</th>
                <th scope="col">Files</th>
                <th scope="col">Analyzed</th>
                <th scope="col">Capability applied</th>
                <th scope="col">Parser</th>
              </tr>
            </thead>
            <tbody>
              {c.byLanguage.map((l) => {
                const cap = CAPABILITY[l.capability];
                return (
                  <tr key={l.language}>
                    <td>{l.language}</td>
                    <td>{l.files.toLocaleString()}</td>
                    <td>{l.analyzed.toLocaleString()}</td>
                    <td>
                      <span className={`badge ${cap.tone}`} title={cap.hint}>
                        {cap.label}
                      </span>
                    </td>
                    <td className="mono xs">{c.parsers[l.language] ?? '—'}</td>
                  </tr>
                );
              })}
              {!c.byLanguage.length ? (
                <tr>
                  <td colSpan={5} className="muted">
                    No languages recorded.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <p className="xs subtle" style={{ margin: '8px 0 0' }}>
          Full: {CAPABILITY.full.hint} Symbols: {CAPABILITY.symbols.hint} Inventory only: {CAPABILITY.inventory.hint}
        </p>
      </section>

      <div className="filter-bar">
        <Search size={15} aria-hidden className="subtle" />
        <label className="sr-only" htmlFor="cov-filter">
          Filter the lists below
        </label>
        <input id="cov-filter" className="input grow" placeholder="Filter the lists below by path, reason or name…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        {!viewedIsActive ? <span className="xs subtle">Older revision — reanalysis runs on the latest revision only</span> : null}
      </div>

      <Drill id="excluded" title="Excluded files" count={excluded.length} total={d.excluded.length} icon={<ShieldAlert size={16} aria-hidden />} defaultOpen={false}>
        {excludedGroups.length ? (
          excludedGroups.map(([reason, files]) => (
            <details key={reason} className="drill-group">
              <summary>
                <ChevronDown size={14} aria-hidden className="chev" /> {reason} <span className="badge">{files.length}</span>
              </summary>
              <FileList projectId={projectId} pinRev={pinRev} files={files} />
            </details>
          ))
        ) : (
          <Empty />
        )}
      </Drill>

      <Drill id="unsupported" title="Unsupported files" count={unsupported.length} total={d.unsupported.length} icon={<FileWarning size={16} aria-hidden />}>
        <FileList projectId={projectId} pinRev={pinRev} files={unsupported} showReason />
      </Drill>

      <Drill id="errors" title="Files with errors" count={errors.length} total={d.errors.length} icon={<AlertTriangle size={16} aria-hidden />} tone="danger">
        <FileList projectId={projectId} pinRev={pinRev} files={errors} showReason action={(x) => reanalyzeBtn({ type: 'file', path: x.path }, x.path)} />
      </Drill>

      <Drill id="unresolved" title="Unresolved files" count={unresolved.length} total={d.unresolved.length} icon={<Info size={16} aria-hidden />}>
        <FileList projectId={projectId} pinRev={pinRev} files={unresolved} showReason reasonOf={(x) => x.unresolvedReason ?? x.reason} action={(x) => reanalyzeBtn({ type: 'file', path: x.path }, x.path)} />
      </Drill>

      <Drill id="entry-points" title="Unmapped entry points" count={eps.length} total={d.unmappedEntryPoints.length} icon={<Info size={16} aria-hidden />}>
        <EntryPointList projectId={projectId} eps={eps} action={(ep) => reanalyzeBtn({ type: 'node', nodeId: ep.nodeId }, ep.name)} />
      </Drill>

      <Drill id="partial-flows" title="Partial flows" count={flows.length} total={d.partialFlows.length} icon={<Info size={16} aria-hidden />}>
        {flows.length ? (
          <ul className="drill-list">
            {flows.map((fl) => (
              <PartialFlowRow key={fl.id} projectId={projectId} rev={rev} pinRev={pinRev} flow={fl} action={reanalyzeBtn({ type: 'flow', flowId: fl.id }, fl.name)} />
            ))}
          </ul>
        ) : (
          <Empty />
        )}
      </Drill>

      <Drill id="uncertainties" title="Important uncertainty" count={uncertainties.length} total={c.uncertainties.length} icon={<Info size={16} aria-hidden />}>
        {uncertainties.length ? (
          <ul className="drill-list bullets">
            {uncertainties.map((u, i) => (
              <li key={i}>{u}</li>
            ))}
          </ul>
        ) : (
          <Empty />
        )}
      </Drill>

      <Drill id="contradictions" title="Documentation vs. source contradictions" count={contradictions.length} total={c.contradictions.length} icon={<AlertTriangle size={16} aria-hidden />} tone="warn">
        {contradictions.length ? (
          <ul className="drill-list">
            {contradictions.map((x) => (
              <li key={x.id} className="contradiction">
                <div className="contra-grid">
                  <div>
                    <div className="eyebrow">Documentation claims</div>
                    <div>{x.claim}</div>
                    <SourceRefLink sref={x.claimRef} projectId={projectId} />
                  </div>
                  <div>
                    <div className="eyebrow">Source shows</div>
                    <div>{x.finding}</div>
                    <div className="row wrap" style={{ gap: 6 }}>
                      {x.findingRefs.map((r, i) => (
                        <SourceRefLink key={`${r.path}-${i}`} sref={r} projectId={projectId} />
                      ))}
                    </div>
                  </div>
                </div>
                <span className={`badge ${x.severity === 'warning' ? 'warn' : 'info'}`}>{x.severity}</span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty />
        )}
      </Drill>

      <Drill id="issues" title="Analysis issues" count={issues.length} total={d.issues.length} icon={<AlertTriangle size={16} aria-hidden />}>
        {issues.length ? (
          <ul className="drill-list">
            {issues.map((x) => (
              <li key={x.id} className="drill-row">
                <span className={`badge ${x.severity === 'error' ? 'danger' : x.severity === 'warning' ? 'warn' : 'info'}`}>{x.severity}</span>
                <div className="grow">
                  <div>{x.message}</div>
                  <div className="xs subtle">
                    {x.stage} · <span className="mono">{x.code}</span>
                    {x.path ? (
                      <>
                        {' · '}
                        <Link className="mono" to={targetUrl(projectId, { type: 'code', path: x.path }, pinRev)}>
                          {x.path}
                        </Link>
                      </>
                    ) : null}
                  </div>
                  {x.recovery ? <div className="xs muted">What you can do: {x.recovery}</div> : null}
                </div>
                {x.path ? reanalyzeBtn({ type: 'file', path: x.path }, x.path) : null}
              </li>
            ))}
          </ul>
        ) : (
          <Empty />
        )}
      </Drill>

      <section className="card card-pad" aria-labelledby="limits-title" id="limits">
        <h3 id="limits-title" style={{ marginTop: 0 }}>
          Parsers and limits
        </h3>
        <div className="limits-grid">
          <dl className="kv small">
            {Object.entries(c.parsers).map(([lang, parser]) => (
              <FragmentKV key={lang} k={lang} v={<span className="mono">{parser}</span>} />
            ))}
            {!Object.keys(c.parsers).length ? <FragmentKV k="Parsers" v="none recorded" /> : null}
          </dl>
          <dl className="kv small">
            <FragmentKV k="Max file size" v={limitBytes(c.limits.maxFileBytes)} />
            <FragmentKV k="Max snapshot size" v={limitBytes(c.limits.maxTotalBytes)} />
            <FragmentKV k="Max files" v={limitCount(c.limits.maxFiles)} />
            <FragmentKV k="Limits reached" v={c.limits.truncated ? <span className="badge warn">yes — some files skipped</span> : 'no'} />
          </dl>
        </div>
      </section>
    </div>
  );
}

function FragmentKV({ k, v }: { k: string; v: ReactNode }) {
  return (
    <>
      <dt className="subtle">{k}</dt>
      <dd style={{ margin: 0 }}>{v}</dd>
    </>
  );
}

function groupBy<T>(items: T[], key: (t: T) => string): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const i of items) {
    const k = key(i);
    const arr = m.get(k) ?? [];
    arr.push(i);
    m.set(k, arr);
  }
  return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
}

function Empty() {
  return (
    <p className="small muted" style={{ margin: 0 }}>
      Nothing here.
    </p>
  );
}

function Drill({
  id,
  title,
  count,
  total,
  icon,
  children,
  tone,
  defaultOpen,
}: {
  id: string;
  title: string;
  count: number;
  total: number;
  icon: ReactNode;
  children: ReactNode;
  tone?: 'warn' | 'danger';
  defaultOpen?: boolean;
}) {
  const loc = useLocation();
  const open = defaultOpen ?? (total > 0 && total <= 25);
  return (
    <details id={id} className={`drill card ${tone ?? ''}`} open={open || loc.hash === `#${id}`}>
      <summary className="drill-summary">
        <span className="drill-icon">{icon}</span>
        <h3 className="grow" style={{ margin: 0 }}>
          {title}
        </h3>
        <span className={`badge ${total ? (tone ?? '') : 'ok'}`}>
          {count !== total ? `${count} of ${total}` : total}
        </span>
        <ChevronDown size={16} aria-hidden className="chev" />
      </summary>
      <div className="drill-body">{children}</div>
    </details>
  );
}

function useShowMore<T>(items: T[]) {
  const [n, setN] = useState(PAGE);
  return { visible: items.slice(0, n), more: items.length - n, showMore: () => setN((x) => x + PAGE * 4) };
}

function FileList({
  projectId,
  pinRev,
  files,
  showReason,
  reasonOf,
  action,
}: {
  projectId: string;
  pinRev: string | null;
  files: InventoryFile[];
  showReason?: boolean;
  reasonOf?: (f: InventoryFile) => string | null | undefined;
  action?: (f: InventoryFile) => ReactNode;
}) {
  const { visible, more, showMore } = useShowMore(files);
  if (!files.length) return <Empty />;
  return (
    <>
      <ul className="drill-list">
        {visible.map((x) => (
          <li key={x.path} className="drill-row">
            <div className="grow" style={{ minWidth: 0 }}>
              <Link className="mono small truncate block" to={targetUrl(projectId, { type: 'code', path: x.path }, pinRev)} title={x.path}>
                {x.path}
              </Link>
              <div className="xs subtle">
                {x.language ?? 'unknown type'} · {x.fileClass} · {formatBytes(x.size)}
                {x.redactions ? ` · ${x.redactions} redacted` : ''}
                {showReason && (reasonOf ? reasonOf(x) : x.reason) ? <> · {reasonOf ? reasonOf(x) : x.reason}</> : null}
              </div>
            </div>
            {action ? action(x) : null}
          </li>
        ))}
      </ul>
      {more > 0 ? (
        <Button size="sm" variant="ghost" onClick={showMore}>
          Show {Math.min(more, PAGE * 4)} more of {more}
        </Button>
      ) : null}
    </>
  );
}

function EntryPointList({ projectId, eps, action }: { projectId: string; eps: EntryPoint[]; action: (e: EntryPoint) => ReactNode }) {
  const { visible, more, showMore } = useShowMore(eps);
  if (!eps.length) return <Empty />;
  return (
    <>
      <ul className="drill-list">
        {visible.map((e) => (
          <li key={e.id} className="drill-row">
            <div className="grow" style={{ minWidth: 0 }}>
              <div>
                <span className="choice-title">{e.method || e.route ? `${e.method ?? ''} ${e.route ?? ''}`.trim() : e.name}</span>{' '}
                <span className="badge">{e.kind}</span> {e.significant ? <span className="badge warn">significant</span> : null}
              </div>
              <div className="xs muted">Why unmapped: {e.unmappedReason ?? 'not recorded'}</div>
              <SourceRefLink sref={e.ref} projectId={projectId} />
            </div>
            {action(e)}
          </li>
        ))}
      </ul>
      {more > 0 ? (
        <Button size="sm" variant="ghost" onClick={showMore}>
          Show more ({more})
        </Button>
      ) : null}
    </>
  );
}

function PartialFlowRow({ projectId, rev, pinRev, flow, action }: { projectId: string; rev: string; pinRev: string | null; flow: FlowSummary; action: ReactNode }) {
  const [open, setOpen] = useState(false);
  const detail = useQuery({
    queryKey: ['rev', projectId, rev, 'flow', flow.id],
    queryFn: ({ signal }) => getJson<FlowDetailResponse>(api.flow(projectId, rev, flow.id), signal),
    enabled: open,
  });
  const gaps = useMemo(() => detail.data?.flow.gaps ?? [], [detail.data]);
  return (
    <li className="drill-row col" style={{ alignItems: 'stretch' }}>
      <div className="row">
        <div className="grow">
          <Link to={targetUrl(projectId, { type: 'flow', flowId: flow.id }, pinRev)} className="choice-title">
            {flow.name}
          </Link>{' '}
          <span className="xs subtle mono">{flow.technicalName}</span>
          <div className="xs subtle">
            {flow.stepCount} steps · {flow.category}
          </div>
        </div>
        <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? 'Hide gaps' : 'Show gaps'}
        </Button>
        {action}
      </div>
      {open ? (
        detail.isLoading ? (
          <span className="xs subtle">Loading gaps…</span>
        ) : detail.error ? (
          <span className="xs" style={{ color: 'var(--danger)' }}>
            {errorMessage(detail.error).message}
          </span>
        ) : gaps.length ? (
          <ul className="bullets small">
            {gaps.map((g, i) => (
              <li key={i}>{g}</li>
            ))}
          </ul>
        ) : (
          <span className="xs subtle">No explicit gaps were recorded for this flow.</span>
        )
      ) : null}
    </li>
  );
}


/** Limits configured as "unlimited" arrive as Number.MAX_SAFE_INTEGER (or null/Infinity): show them as 'no limit'. */
function isUnlimitedValue(v: number | null | undefined): boolean {
  return v == null || !Number.isFinite(v) || v >= Number.MAX_SAFE_INTEGER;
}
function limitBytes(v: number | null | undefined): string {
  return isUnlimitedValue(v) ? 'no limit' : formatBytes(v as number);
}
function limitCount(v: number | null | undefined): string {
  return isUnlimitedValue(v) ? 'no limit' : (v as number).toLocaleString();
}
