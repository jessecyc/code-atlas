/**
 * "Trace a missing flow" (BRD FR-09): the user picks a start node (and optionally an end
 * node) via search; the server builds a focused flow from the call graph.
 */
import { useEffect, useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Route, Search, X } from 'lucide-react';
import type { FocusFlowRequest, SearchResponse, SearchResult } from '@codeatlas/shared';
import { api, errorMessage, getJson, postJson } from '../../lib/api';
import { projectBase } from '../../lib/nav';
import { Button, ErrorState } from '../../components/ui';
import { normalizeFocusResponse, useFocusFlows } from './focusStore';

export interface PickedNode {
  id: string;
  label: string;
}

function resultNodeId(r: SearchResult): string {
  if (r.target.type === 'node') return r.target.nodeId;
  if (r.type === 'file' && r.target.type === 'code' && !r.id.startsWith('file:')) return `file:${r.target.path}`;
  return r.id;
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

function NodePicker({
  projectId,
  rev,
  label,
  value,
  onChange,
  optional,
}: {
  projectId: string;
  rev: string;
  label: string;
  value: PickedNode | null;
  onChange: (v: PickedNode | null) => void;
  optional?: boolean;
}) {
  const uid = useId();
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim(), 250);
  const results = useQuery({
    queryKey: ['rev', projectId, rev, 'search', dq, 'node,symbol,file,entry-point'],
    queryFn: ({ signal }) => getJson<SearchResponse>(api.search(projectId, rev, dq, 'node,symbol,file,entry-point'), signal),
    enabled: dq.length >= 2 && !value,
  });

  if (value) {
    return (
      <div className="field">
        <span className="small" style={{ fontWeight: 550, color: 'var(--text-2)' }}>
          {label}
        </span>
        <span className="trace-picked">
          <span className="truncate" title={value.id}>
            {value.label}
          </span>
          <button type="button" className="btn ghost sm icon" aria-label={`Clear ${label.toLowerCase()}`} onClick={() => onChange(null)}>
            <X size={13} aria-hidden />
          </button>
        </span>
      </div>
    );
  }
  const list = results.data?.results ?? [];
  return (
    <div className="field">
      <label htmlFor={`${uid}-q`} className="small" style={{ fontWeight: 550, color: 'var(--text-2)' }}>
        {label}
        {optional ? <span className="subtle"> (optional)</span> : null}
      </label>
      <div className="ca-search">
        <Search size={14} aria-hidden />
        <input
          id={`${uid}-q`}
          className="input"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search a function, file or component"
          aria-describedby={`${uid}-hint`}
          autoComplete="off"
        />
      </div>
      <span id={`${uid}-hint`} className="sr-only">
        Type at least two characters, then choose a result from the list below.
      </span>
      {dq.length >= 2 ? (
        <ul className="trace-results" aria-label={`Results for ${dq}`}>
          {results.isPending ? <li className="xs subtle">Searching…</li> : null}
          {results.isError ? (
            <li className="xs" style={{ color: 'var(--danger)' }}>
              {errorMessage(results.error).message}
            </li>
          ) : null}
          {!results.isPending && !results.isError && !list.length ? <li className="xs subtle">No matches.</li> : null}
          {list.slice(0, 8).map((r) => (
            <li key={`${r.type}:${r.id}`}>
              <button
                type="button"
                className="trace-result"
                onClick={() => {
                  onChange({ id: resultNodeId(r), label: r.label });
                  setQ('');
                }}
              >
                <span className="truncate">{r.label}</span>
                <span className="xs subtle truncate">
                  {r.type} · {r.detail}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function TraceFlowForm({
  projectId,
  rev,
  pinnedRev,
  initialStart,
}: {
  projectId: string;
  rev: string;
  pinnedRev: string | null;
  initialStart: PickedNode | null;
}) {
  const navigate = useNavigate();
  const put = useFocusFlows((s) => s.put);
  const [start, setStart] = useState<PickedNode | null>(initialStart);
  const [end, setEnd] = useState<PickedNode | null>(null);
  const [name, setName] = useState('');
  const [notFound, setNotFound] = useState(false);
  useEffect(() => {
    if (initialStart) setStart(initialStart);
  }, [initialStart]);

  const m = useMutation({
    mutationFn: (req: FocusFlowRequest) => postJson<unknown>(api.focusFlow(projectId, rev), req),
    onSuccess: (res) => {
      const detail = normalizeFocusResponse(res);
      if (!detail) {
        setNotFound(true);
        return;
      }
      put(projectId, rev, detail);
      navigate(`${projectBase(projectId)}/flows/${encodeURIComponent(detail.flow.id)}${pinnedRev ? `?rev=${encodeURIComponent(pinnedRev)}` : ''}`);
    },
  });

  return (
    <form
      className="trace-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!start) return;
        setNotFound(false);
        m.mutate({ startNodeId: start.id, endNodeId: end?.id, name: name.trim() || undefined });
      }}
    >
      <p className="xs subtle" style={{ margin: 0 }}>
        Missing a feature? Pick where it starts (and optionally where it ends). CodeAtlas follows the resolved call graph from there.
      </p>
      <NodePicker projectId={projectId} rev={rev} label="Start at" value={start} onChange={setStart} />
      <NodePicker projectId={projectId} rev={rev} label="End at" value={end} onChange={setEnd} optional />
      <label className="field">
        <span>
          Name <span className="subtle">(optional)</span>
        </span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Export a report" maxLength={120} />
      </label>
      <Button type="submit" variant="primary" size="sm" disabled={!start} loading={m.isPending}>
        <Route size={13} aria-hidden /> Trace flow
      </Button>
      {notFound ? (
        <div className="callout warn small" role="status">
          No flow could be traced from that start point{end ? ' to that end point' : ''}. The code may be unreachable through resolved calls, or use
          dynamic dispatch the analysis cannot follow.
        </div>
      ) : null}
      {m.isError ? (
        <ErrorState
          title="Tracing failed"
          message={errorMessage(m.error).message}
          recovery={errorMessage(m.error).recovery ?? 'Try a different start node, or a function instead of a whole component.'}
        />
      ) : null}
    </form>
  );
}
