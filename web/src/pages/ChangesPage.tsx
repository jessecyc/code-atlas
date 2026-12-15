/**
 * Changes between revisions (FR-17 P1): what was added / removed / changed across files,
 * parts (components, and the files and symbols inside them), relationships, flows, technologies and
 * entry points; uncertain renames; project-specific understanding to review; and a file diff viewer.
 * Links into the newer revision use it; removed items link to the older revision.
 * Every item is shown by its human name (resolved from each revision's own analysis), never by its id.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, ArrowRight, FileCode2, GitCompare, Lightbulb, Minus, Pencil, Plus, RefreshCw, TriangleAlert } from 'lucide-react';
import type { RevisionDiff, Revision } from '@codeatlas/shared';
import { api, errorMessage, getJson } from '../lib/api';
import { projectBase, shortId, targetUrl, withConceptOverlay } from '../lib/nav';
import {
  conceptName,
  edgeEnds,
  entryPointLabel,
  flowName,
  granularityOf,
  groupParts,
  nodeLabel,
  technologyName,
  useNameIndex,
  type NameIndex,
} from '../features/project/names';
import { useProject, useProjectParams } from '../lib/hooks';
import { Button, Callout, EmptyState, ErrorState, LoadingState } from '../components/ui';
import { RefreshDialog } from '../features/project/RefreshDialog';
import { DiffViewer } from '../features/project/DiffViewer';
import { formatDate, shortSha } from '../features/project/format';
import '../features/project/pages.css';

const NODE_PREFIX = /^(sys|actor|ext|unit|comp|file|sym|store):/;

function revLabel(r: Revision) {
  return `Revision ${r.number}${r.label ? ` — ${r.label}` : ''}${r.commitSha ? ` (${shortSha(r.commitSha)})` : ''}${r.isActive ? ' · latest' : ''}`;
}

export function ChangesPage() {
  const { projectId } = useProjectParams();
  const project = useProject(projectId);
  const [sp, setSp] = useSearchParams();
  const loc = useLocation();
  const [refreshOpen, setRefreshOpen] = useState(false);
  const [selected, setSelectedState] = useState<{ before: string; after: string } | null>(null);
  const setSelected = (v: { before: string; after: string } | null) => {
    setSelectedState(v);
    if (v) requestAnimationFrame(() => document.getElementById('file-diff')?.scrollIntoView({ block: 'start' }));
  };

  const revisions = useMemo(() => [...(project.data?.revisions ?? [])].sort((a, b) => b.number - a.number), [project.data]);
  const active = project.data?.activeRevision ?? revisions[0] ?? null;
  const toId = sp.get('to') ?? active?.id ?? '';
  const toRev = revisions.find((r) => r.id === toId) ?? null;
  const defaultFrom = toRev ? revisions.find((r) => r.number < toRev.number) : undefined;
  const fromId = sp.get('from') ?? defaultFrom?.id ?? '';
  const fromRev = revisions.find((r) => r.id === fromId) ?? null;

  const diff = useQuery({
    queryKey: ['project', projectId, 'diff', fromId, toId],
    queryFn: ({ signal }) => getJson<RevisionDiff>(api.diff(projectId, fromId, toId), signal),
    enabled: Boolean(fromId && toId && fromId !== toId),
    staleTime: 5 * 60_000,
  });
  // names come from each side's own analysis: added/changed items from the newer, removed from the older
  const comparing = Boolean(fromId && toId && fromId !== toId);
  const toIx = useNameIndex(projectId, comparing ? toId : null, { technologies: true });
  const fromIx = useNameIndex(projectId, comparing ? fromId : null, { technologies: true });

  if (project.isLoading) return <LoadingState label="Loading revisions" />;
  if (project.error || !project.data) {
    return (
      <div className="page ca-page">
        <ErrorState title="Could not load revisions" {...errorMessage(project.error)} onRetry={() => void project.refetch()} />
      </div>
    );
  }

  if (revisions.length < 2) {
    return (
      <div className="page ca-page narrow">
        <EmptyState
          title="Only one revision so far"
          icon={<GitCompare size={24} aria-hidden />}
          action={
            <Button variant="primary" onClick={() => setRefreshOpen(true)}>
              <RefreshCw size={14} aria-hidden /> Refresh the project
            </Button>
          }
        >
          When the code changes, use <strong>Refresh</strong> to import it again. CodeAtlas keeps the previous analysis as an older revision and shows here
          what changed — new components, changed flows, newly relevant concepts — and which of your project-specific understanding may need a review.
        </EmptyState>
        <RefreshDialog open={refreshOpen} onClose={() => setRefreshOpen(false)} project={project.data.project} />
      </div>
    );
  }

  // pin links: the active revision needs no ?rev=
  const pinFor = (revId: string) => (revId === active?.id ? null : revId);
  const toPin = pinFor(toId);
  const fromPin = pinFor(fromId);
  const setPair = (from: string, to: string) => {
    const next = new URLSearchParams(sp);
    next.set('from', from);
    next.set('to', to);
    setSp(next);
    setSelected(null);
  };

  const nodeLink = (id: string, pin: string | null) => (NODE_PREFIX.test(id) ? targetUrl(projectId, { type: 'node', nodeId: id }, pin) : null);
  const codeLink = (path: string, pin: string | null) => targetUrl(projectId, { type: 'code', path }, pin);
  const flowLink = (id: string, pin: string | null) => targetUrl(projectId, { type: 'flow', flowId: id }, pin);
  const edgeLink = (id: string, pin: string | null) => targetUrl(projectId, { type: 'edge', edgeId: id }, pin);
  const conceptOverlay = (id: string) => `${loc.pathname}${withConceptOverlay(loc.search, id)}`;
  const epTarget = (id: string, ix: NameIndex | null, pin: string | null) => {
    const path = entryPointLabel(id, ix).path;
    return path ? codeLink(path, pin) : null;
  };

  const d = diff.data;

  return (
    <div className="page ca-page changes-page">
      <header className="page-head">
        <div className="grow">
          <h1>Changes</h1>
          <p className="muted page-lede">What changed between two analyzed snapshots, and what that means for your understanding.</p>
        </div>
        <Button onClick={() => setRefreshOpen(true)}>
          <RefreshCw size={14} aria-hidden /> Refresh
        </Button>
      </header>

      <div className="rev-picker card card-pad">
        <label className="field grow">
          From (older)
          <select className="select" value={fromId} onChange={(e) => setPair(e.target.value, toId)}>
            {revisions.map((r) => (
              <option key={r.id} value={r.id} disabled={r.id === toId}>
                {revLabel(r)}
              </option>
            ))}
          </select>
          {fromRev ? <span className="xs subtle">Imported {formatDate(fromRev.importedAt)} · {fromRev.fileCount} files</span> : null}
        </label>
        <Button icon aria-label="Swap from and to" title="Swap" onClick={() => setPair(toId, fromId)} className="swap-btn">
          <ArrowLeftRight size={15} aria-hidden />
        </Button>
        <label className="field grow">
          To (newer)
          <select className="select" value={toId} onChange={(e) => setPair(fromId, e.target.value)}>
            {revisions.map((r) => (
              <option key={r.id} value={r.id} disabled={r.id === fromId}>
                {revLabel(r)}
              </option>
            ))}
          </select>
          {toRev ? <span className="xs subtle">Imported {formatDate(toRev.importedAt)} · {toRev.fileCount} files</span> : null}
        </label>
      </div>

      {fromRev && toRev && fromRev.number > toRev.number ? (
        <Callout tone="info">“From” is newer than “To”, so additions and removals are reversed. Use the swap button to compare forward in time.</Callout>
      ) : null}
      {!fromId || !toId || fromId === toId ? <Callout tone="warn">Pick two different revisions to compare.</Callout> : null}
      {diff.isLoading ? <LoadingState label="Comparing revisions" /> : null}
      {diff.error ? <ErrorState title="Could not compare these revisions" {...errorMessage(diff.error)} onRetry={() => void diff.refetch()} /> : null}

      {d ? (
        <>
          <section className="card card-pad" aria-labelledby="chg-summary">
            <h2 id="chg-summary" className="section-title" style={{ marginTop: 0 }}>
              Summary
            </h2>
            {d.summary.length ? (
              <ul className="bullets">
                {d.summary.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            ) : (
              <p className="muted small">No structural changes were detected.</p>
            )}
            <div className="row wrap chg-counts">
              <CountChip label="files" a={d.files.added.length} r={d.files.removed.length} c={d.files.changed.length} />
              <CountChip
                label="components"
                a={countGranularity(d.nodes.added, toIx, 'component')}
                r={countGranularity(d.nodes.removed, fromIx, 'component')}
                c={countGranularity(d.nodes.changed, toIx, 'component')}
              />
              <CountChip
                label="files & symbols"
                a={countGranularity(d.nodes.added, toIx, 'code')}
                r={countGranularity(d.nodes.removed, fromIx, 'code')}
                c={countGranularity(d.nodes.changed, toIx, 'code')}
              />
              <CountChip label="relationships" a={d.edges.added.length} r={d.edges.removed.length} />
              <CountChip label="flows" a={d.flows.added.length} r={d.flows.removed.length} c={d.flows.changed.length} />
              <CountChip label="technologies" a={d.technologies.added.length} r={d.technologies.removed.length} />
              <CountChip label="entry points" a={d.entryPoints.added.length} r={d.entryPoints.removed.length} />
            </div>
          </section>

          {d.reviewFlags.length || d.newConcepts.length ? (
            <section className="card card-pad review-card" aria-labelledby="chg-learn">
              <h2 id="chg-learn" className="section-title" style={{ marginTop: 0 }}>
                <Lightbulb size={17} aria-hidden /> Your understanding
              </h2>
              {d.reviewFlags.length ? (
                <>
                  <h4>Flagged for review</h4>
                  <p className="xs subtle" style={{ marginTop: 0 }}>
                    These were linked to parts that changed. Your general concept progress is kept; only project-specific understanding is flagged.
                  </p>
                  <ul className="chg-list">
                    {d.reviewFlags.map((f) => (
                      <li key={f.subjectId}>
                        <TriangleAlert size={13} aria-hidden className="warn-icon" />
                        {f.subjectId.startsWith('concept:') ? (
                          <Link to={conceptOverlay(f.subjectId)}>{conceptName(f.subjectId)}</Link>
                        ) : (
                          <span className="small">{subjectName(f.subjectId, toIx, fromIx)}</span>
                        )}
                        <span className="small muted"> — {f.reason}</span>
                      </li>
                    ))}
                  </ul>
                  <Link to={`${projectBase(projectId)}/learn`} className="small">
                    Review in Learn <ArrowRight size={12} aria-hidden />
                  </Link>
                </>
              ) : null}
              {d.newConcepts.length ? (
                <>
                  <h4 style={{ marginTop: 'var(--s-3)' }}>Newly relevant concepts</h4>
                  <ul className="chip-list">
                    {d.newConcepts.map((c) => (
                      <li key={c}>
                        <Link to={conceptOverlay(c)} className="badge accent">
                          {conceptName(c)}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
            </section>
          ) : null}

          <div className="chg-grid">
            <ChangeBlock title="Files" icon={<FileCode2 size={16} aria-hidden />} empty={isEmpty(d.files.added, d.files.removed, d.files.changed)}>
              <ItemGroup kind="added" items={d.files.added} render={(p) => <Link className="mono small" to={codeLink(p, toPin)}>{p}</Link>} action={(p) => <Button size="sm" variant="ghost" onClick={() => setSelected({ before: p, after: p })}>View</Button>} />
              <ItemGroup kind="removed" items={d.files.removed} render={(p) => <Link className="mono small" to={codeLink(p, fromPin)} title={`Open in revision ${fromRev?.number}`}>{p}</Link>} action={(p) => <Button size="sm" variant="ghost" onClick={() => setSelected({ before: p, after: p })}>View</Button>} />
              <ItemGroup kind="changed" items={d.files.changed} render={(p) => <Link className="mono small" to={codeLink(p, toPin)}>{p}</Link>} action={(p) => <Button size="sm" variant={selected?.after === p ? 'primary' : 'default'} onClick={() => setSelected({ before: p, after: p })} aria-label={`Show diff of ${p}`}>Diff</Button>} />
            </ChangeBlock>

            <ChangeBlock title="Parts" icon={<GitCompare size={16} aria-hidden />} empty={isEmpty(d.nodes.added, d.nodes.removed, d.nodes.changed)}>
              <p className="xs subtle" style={{ margin: '0 0 var(--s-2)' }}>
                Components, with the files and symbols inside them grouped under the component that contains them.
              </p>
              <PartsGroup kind="added" ids={d.nodes.added} ix={toIx} link={(id) => nodeLink(id, toPin)} />
              <PartsGroup kind="removed" ids={d.nodes.removed} ix={fromIx} link={(id) => nodeLink(id, fromPin)} linkTitle={`Open in revision ${fromRev?.number}`} />
              <PartsGroup kind="changed" ids={d.nodes.changed} ix={toIx} link={(id) => nodeLink(id, toPin)} />
            </ChangeBlock>

            <ChangeBlock title="Flows" icon={<GitCompare size={16} aria-hidden />} empty={isEmpty(d.flows.added, d.flows.removed, d.flows.changed)}>
              <ItemGroup kind="added" items={d.flows.added} render={(id) => <Link to={flowLink(id, toPin)}>{flowText(id, toIx)}</Link>} />
              <ItemGroup kind="removed" items={d.flows.removed} render={(id) => <Link to={flowLink(id, fromPin)} title={`Open in revision ${fromRev?.number}`}>{flowText(id, fromIx)}</Link>} />
              <ItemGroup kind="changed" items={d.flows.changed} render={(id) => <Link to={flowLink(id, toPin)}>{flowText(id, toIx)}</Link>} />
            </ChangeBlock>

            <ChangeBlock title="Relationships" icon={<GitCompare size={16} aria-hidden />} empty={isEmpty(d.edges.added, d.edges.removed)}>
              <ItemGroup kind="added" items={d.edges.added} render={(id) => <EdgeText id={id} to={edgeLink(id, toPin)} ix={toIx} />} />
              <ItemGroup kind="removed" items={d.edges.removed} render={(id) => <EdgeText id={id} to={edgeLink(id, fromPin)} ix={fromIx} />} />
            </ChangeBlock>

            <ChangeBlock title="Technologies" icon={<GitCompare size={16} aria-hidden />} empty={isEmpty(d.technologies.added, d.technologies.removed)}>
              <ItemGroup kind="added" items={d.technologies.added} render={(id) => <span>{technologyName(id, toIx)}</span>} />
              <ItemGroup kind="removed" items={d.technologies.removed} render={(id) => <span>{technologyName(id, fromIx)}</span>} />
            </ChangeBlock>

            <ChangeBlock title="Entry points" icon={<GitCompare size={16} aria-hidden />} empty={isEmpty(d.entryPoints.added, d.entryPoints.removed)}>
              <ItemGroup kind="added" items={d.entryPoints.added} render={(id) => <EntryPointText id={id} ix={toIx} to={epTarget(id, toIx, toPin)} />} />
              <ItemGroup kind="removed" items={d.entryPoints.removed} render={(id) => <EntryPointText id={id} ix={fromIx} to={epTarget(id, fromIx, fromPin)} />} />
            </ChangeBlock>
          </div>

          {d.possibleRenames.length ? (
            <section className="card card-pad" aria-labelledby="chg-renames">
              <h2 id="chg-renames" className="section-title" style={{ marginTop: 0 }}>
                Possible renames <span className="badge warn">uncertain</span>
              </h2>
              <p className="xs subtle" style={{ marginTop: 0 }}>
                Matched by content similarity, not by version-control history. Treat these as hypotheses.
              </p>
              <ul className="chg-list">
                {d.possibleRenames.map((r) => {
                  const isNode = NODE_PREFIX.test(r.from) && !r.from.startsWith('file:');
                  const fromPath = r.from.replace(/^file:/, '');
                  const toPath = r.to.replace(/^file:/, '');
                  const a = nodeLabel(r.from, fromIx);
                  const b = nodeLabel(r.to, toIx);
                  return (
                    <li key={`${r.from}->${r.to}`}>
                      <span className={`small ${isNode ? '' : 'mono'}`} title={`${a.kind}${a.detail ? ` ${a.detail}` : ''}`}>
                        {a.name}
                      </span>{' '}
                      <ArrowRight size={12} aria-hidden />{' '}
                      <span className={`small ${isNode ? '' : 'mono'}`} title={`${b.kind}${b.detail ? ` ${b.detail}` : ''}`}>
                        {b.name}
                      </span>{' '}
                      <span className="badge">{Math.round(r.similarity * 100)}% similar</span>
                      {!isNode ? (
                        <Button size="sm" variant="ghost" onClick={() => setSelected({ before: fromPath, after: toPath })}>
                          Compare
                        </Button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          <section className="card card-pad" aria-labelledby="chg-diff" id="file-diff">
            <h2 id="chg-diff" className="section-title" style={{ marginTop: 0 }}>
              <FileCode2 size={17} aria-hidden /> File diff
              {selected ? (
                <span className="mono small muted" style={{ fontWeight: 400 }}>
                  {selected.before === selected.after ? selected.after : `${selected.before} → ${selected.after}`}
                </span>
              ) : null}
            </h2>
            {selected ? (
              <DiffViewer projectId={projectId} from={fromId} to={toId} beforePath={selected.before} afterPath={selected.after} />
            ) : (
              <p className="small muted" style={{ margin: 0 }}>
                Choose <strong>Diff</strong> next to a changed file to see line-by-line changes. Content shown is the stored, redacted copy of each revision.
              </p>
            )}
          </section>
        </>
      ) : null}

      <RefreshDialog open={refreshOpen} onClose={() => setRefreshOpen(false)} project={project.data.project} />
    </div>
  );
}

function CountChip({ label, a, r, c }: { label: string; a: number; r: number; c?: number }) {
  if (!a && !r && !c) return <span className="badge">{label}: no change</span>;
  return (
    <span className="badge" title={`${label}: ${a} added, ${r} removed${c !== undefined ? `, ${c} changed` : ''}`}>
      {label}: <span className="diff-stat add">+{a}</span> <span className="diff-stat del">−{r}</span>
      {c !== undefined ? <span className="diff-stat chg">~{c}</span> : null}
    </span>
  );
}

function ChangeBlock({ title, icon, children, empty }: { title: string; icon: ReactNode; children: ReactNode; empty?: boolean }) {
  return (
    <section className="card card-pad chg-block" aria-label={title}>
      <h3 className="section-title" style={{ marginTop: 0 }}>
        {icon} {title}
      </h3>
      {empty ? <p className="small muted" style={{ margin: 0 }}>No changes.</p> : children}
    </section>
  );
}

const isEmpty = (...lists: string[][]) => lists.every((l) => !l.length);

const KIND_META = {
  added: { label: 'Added', Icon: Plus, cls: 'add' },
  removed: { label: 'Removed', Icon: Minus, cls: 'del' },
  changed: { label: 'Changed', Icon: Pencil, cls: 'chg' },
} as const;

function ItemGroup({ kind, items, render, action }: { kind: keyof typeof KIND_META; items: string[]; render: (s: string) => ReactNode; action?: (s: string) => ReactNode }) {
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  const m = KIND_META[kind];
  const shown = all ? items : items.slice(0, 12);
  return (
    <div className="chg-group">
      <div className={`chg-group-head ${m.cls}`}>
        <m.Icon size={12} aria-hidden /> {m.label} <span className="subtle">({items.length})</span>
      </div>
      <ul className="chg-list">
        {shown.map((s) => (
          <li key={s}>
            <span className="grow truncate">{render(s)}</span>
            {action ? action(s) : null}
          </li>
        ))}
      </ul>
      {items.length > 12 ? (
        <button type="button" className="btn ghost sm" onClick={() => setAll((x) => !x)}>
          {all ? 'Show fewer' : `Show all ${items.length}`}
        </button>
      ) : null}
    </div>
  );
}

function MaybeLink({ to, children, title }: { to: string | null; children: ReactNode; title?: string }) {
  return to ? (
    <Link to={to} title={title}>
      {children}
    </Link>
  ) : (
    <span>{children}</span>
  );
}

function EdgeText({ id, to, ix }: { id: string; to: string; ix: NameIndex | null }) {
  const e = edgeEnds(id);
  if (!e) return <span className="small">Relationship</span>;
  const s = nodeLabel(e.source, ix);
  const t = nodeLabel(e.target, ix);
  const full = (l: ReturnType<typeof nodeLabel>) => `${l.kind} ${l.name}${l.detail ? ` ${l.detail}` : ''}`;
  return (
    <Link to={to} className="small" title={`${full(s)} → ${full(t)} (${e.kind})`}>
      {s.name} <ArrowRight size={11} aria-hidden /> {t.name} <span className="subtle">({e.kind})</span>
    </Link>
  );
}

function EntryPointText({ id, ix, to }: { id: string; ix: NameIndex | null; to: string | null }) {
  const l = entryPointLabel(id, ix);
  return (
    <>
      <MaybeLink to={to}>{l.name}</MaybeLink> <span className="xs subtle">{lowerKind(l.kind)}{l.detail ? ` ${l.detail}` : ''}</span>
    </>
  );
}

/** "Component" -> "component", but acronyms stay: "HTTP route" */
function lowerKind(kind: string): string {
  return /^[A-Z]{2}/.test(kind) ? kind : kind.charAt(0).toLowerCase() + kind.slice(1);
}

/** Flow name from the revision's flow list; an unresolved id is shown as an identifier, clearly marked. */
function flowText(id: string, ix: NameIndex | null): ReactNode {
  const name = flowName(id, ix);
  return name ?? <span className="mono" title="Flow name not available for this revision">{shortId(id)}</span>;
}

function subjectName(id: string, toIx: NameIndex | null, fromIx: NameIndex | null): string {
  if (id.startsWith('flow:')) return `Flow “${flowName(id, toIx) ?? flowName(id, fromIx) ?? shortId(id)}”`;
  const ix = toIx?.nodes.has(id) ? toIx : fromIx?.nodes.has(id) ? fromIx : toIx;
  const l = nodeLabel(id, ix);
  return `${l.kind} ${l.name}${l.detail ? ` ${l.detail}` : ''}`;
}

/** count of component-level ids ('component') or file/symbol ids ('code') */
function countGranularity(ids: string[], ix: NameIndex | null, what: 'component' | 'code'): number {
  let n = 0;
  for (const id of ids) {
    const g = granularityOf(id, ix);
    if (what === 'component' ? g === 'component' || g === 'other' : g === 'file' || g === 'symbol') n++;
  }
  return n;
}

const PART_PREVIEW = 6;

/** Changed parts grouped under their component: the component (if itself changed) heads its files and symbols. */
function PartsGroup({
  kind,
  ids,
  ix,
  link,
  linkTitle,
}: {
  kind: keyof typeof KIND_META;
  ids: string[];
  ix: NameIndex | null;
  link: (id: string) => string | null;
  linkTitle?: string;
}) {
  const groups = useMemo(() => groupParts(ids, ix), [ids, ix]);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  if (!ids.length) return null;
  const m = KIND_META[kind];
  const status = kind === 'added' ? 'new' : kind === 'removed' ? 'removed' : 'changed';
  return (
    <div className="chg-group">
      <div className={`chg-group-head ${m.cls}`}>
        <m.Icon size={12} aria-hidden /> {m.label} <span className="subtle">({ids.length})</span>
      </div>
      <ul className="chg-list chg-parts">
        {groups.map((g) => {
          const key = g.componentId ?? '';
          const comp = g.componentId ? nodeLabel(g.componentId, ix) : null;
          const all = open.has(key);
          const shown = all ? g.parts : g.parts.slice(0, PART_PREVIEW);
          return (
            <li key={key || '__unmapped'} className="chg-part">
              <div className="chg-part-head">
                {comp ? (
                  <>
                    <MaybeLink to={link(g.componentId!)} title={linkTitle}>
                      {comp.name}
                    </MaybeLink>
                    <span className="xs subtle">{lowerKind(comp.kind)}</span>
                    {g.includesComponent ? <span className={`badge ${kind === 'added' ? 'ok' : kind === 'removed' ? 'danger' : 'warn'}`}>{status}</span> : null}
                  </>
                ) : (
                  <span className="subtle">Not in a mapped component</span>
                )}
                {g.parts.length ? (
                  <span className="xs subtle">
                    · {g.parts.length} {status} file{g.parts.length === 1 ? '' : 's'} or symbol{g.parts.length === 1 ? '' : 's'} inside
                  </span>
                ) : null}
              </div>
              {g.parts.length ? (
                <ul className="chg-list chg-sublist">
                  {shown.map((id) => {
                    const l = nodeLabel(id, ix);
                    return (
                      <li key={id}>
                        <span className="grow truncate">
                          <MaybeLink to={link(id)} title={linkTitle}>
                            <span className={l.kind === 'File' ? 'mono small' : 'small'}>{l.name}</span>
                          </MaybeLink>{' '}
                          <span className="xs subtle">
                            {lowerKind(l.kind)}
                            {l.detail ? ` ${l.detail}` : ''}
                          </span>
                        </span>
                      </li>
                    );
                  })}
                  {g.parts.length > PART_PREVIEW ? (
                    <li>
                      <button
                        type="button"
                        className="btn ghost sm"
                        aria-expanded={all}
                        onClick={() =>
                          setOpen((prev) => {
                            const next = new Set(prev);
                            if (next.has(key)) next.delete(key);
                            else next.add(key);
                            return next;
                          })
                        }
                      >
                        {all ? 'Show fewer' : `Show all ${g.parts.length}`}
                      </button>
                    </li>
                  ) : null}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
