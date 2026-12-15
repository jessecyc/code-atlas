/**
 * Flow catalog: flows grouped by category (user actions, API, CLI, jobs/pipelines,
 * events, startup ...) with search, status badges and the entry points that have no
 * flow yet (with the reason), plus the "Trace a missing flow" form.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ChevronDown, ChevronRight, CircleDashed, Route, Search, Timer, Unplug } from 'lucide-react';
import type { EntryPoint } from '@codeatlas/shared';
import type { FlowSummary } from '@codeatlas/shared';
import { projectBase } from '../../lib/nav';
import { CATALOG_GROUPS, catalogGroup } from './flowModel';
import { TraceFlowForm, type PickedNode } from './TraceFlowForm';

export function FlowCatalog({
  projectId,
  rev,
  pinnedRev,
  flows,
  entryPoints,
  selectedId,
}: {
  projectId: string;
  rev: string;
  pinnedRev: string | null;
  flows: FlowSummary[];
  entryPoints: EntryPoint[];
  selectedId: string | null;
}) {
  const [q, setQ] = useState('');
  const [traceOpen, setTraceOpen] = useState(false);
  const [traceStart, setTraceStart] = useState<PickedNode | null>(null);
  const [unmappedOpen, setUnmappedOpen] = useState(false);

  const filtered = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return flows;
    return flows.filter((f) => {
      const hay = `${f.name} ${f.technicalName} ${f.category}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [flows, q]);

  const groups = useMemo(
    () => CATALOG_GROUPS.map((g) => ({ ...g, flows: filtered.filter((f) => catalogGroup(f.category) === g.key) })).filter((g) => g.flows.length > 0),
    [filtered],
  );
  const unmapped = entryPoints.filter((e) => !e.flowId && e.significant);
  const revQs = pinnedRev ? `?rev=${encodeURIComponent(pinnedRev)}` : '';

  return (
    <nav className="flow-catalog" aria-label="Flow catalog">
      <div className="ca-search">
        <Search size={14} aria-hidden />
        <input
          className="input"
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={`Search ${flows.length} flows`}
          aria-label="Search flows"
        />
      </div>

      {groups.length === 0 ? (
        <p className="small muted" style={{ padding: '12px 4px' }}>
          {flows.length === 0 ? 'No flows were detected in this revision.' : `No flows match “${q}”.`}
        </p>
      ) : (
        groups.map((g) => (
          <section key={g.key} className="flow-cat-group" aria-labelledby={`fcg-${g.key}`}>
            <h3 id={`fcg-${g.key}`} className="ca-block-title">
              {g.label} <span className="subtle">({g.flows.length})</span>
            </h3>
            <ul className="ca-list">
              {g.flows.map((f) => (
                <li key={f.id}>
                  <Link
                    className="flow-cat-item"
                    to={`${projectBase(projectId)}/flows/${encodeURIComponent(f.id)}${revQs}`}
                    aria-current={selectedId === f.id ? 'page' : undefined}
                  >
                    <span className="flow-cat-name">{f.name}</span>
                    {f.technicalName && f.technicalName !== f.name ? <span className="flow-cat-tech">{f.technicalName}</span> : null}
                    <span className="flow-cat-badges">
                      <span className="xs subtle" title="Top-level steps including alternative branches and error paths; the Flow lab numbers the main path first">
                        {f.stepCount} steps incl. branches
                      </span>
                      {f.status === 'partial' ? (
                        <span className="badge warn" title="Some steps could not be resolved; see the flow's gaps">
                          <CircleDashed size={11} aria-hidden /> Partial
                        </span>
                      ) : null}
                      {f.hasErrorPath ? (
                        <span className="badge danger" title="Includes at least one error path">
                          <AlertTriangle size={11} aria-hidden /> Error path
                        </span>
                      ) : null}
                      {f.hasAsync ? (
                        <span className="badge info" title="Includes an asynchronous hand-off">
                          <Timer size={11} aria-hidden /> Async
                        </span>
                      ) : null}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}

      {unmapped.length ? (
        <section className="flow-cat-group">
          <button type="button" className="flow-cat-toggle" aria-expanded={unmappedOpen} onClick={() => setUnmappedOpen(!unmappedOpen)}>
            {unmappedOpen ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
            <Unplug size={13} aria-hidden /> Entry points without a flow ({unmapped.length})
          </button>
          {unmappedOpen ? (
            <ul className="ca-list flow-unmapped">
              {unmapped.map((ep) => (
                <li key={ep.id}>
                  <div className="small" style={{ fontWeight: 600 }}>
                    {ep.method && ep.route ? `${ep.method} ${ep.route}` : ep.name}
                  </div>
                  <div className="xs subtle">{ep.unmappedReason ?? 'Not mapped to a flow yet.'}</div>
                  <button
                    type="button"
                    className="ca-linkbtn xs"
                    onClick={() => {
                      setTraceStart({ id: ep.nodeId, label: ep.name });
                      setTraceOpen(true);
                    }}
                  >
                    Trace from here
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      <section className="flow-cat-group trace-box">
        <button type="button" className="flow-cat-toggle" aria-expanded={traceOpen} onClick={() => setTraceOpen(!traceOpen)}>
          {traceOpen ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
          <Route size={13} aria-hidden /> Trace a missing flow
        </button>
        {traceOpen ? <TraceFlowForm projectId={projectId} rev={rev} pinnedRev={pinnedRev} initialStart={traceStart} /> : null}
      </section>
    </nav>
  );
}
