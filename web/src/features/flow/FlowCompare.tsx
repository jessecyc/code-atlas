/**
 * Flow comparison (BRD FR-09 P1): this flow's main path side by side with another flow's main path,
 * or with this flow's error scenario (the path through a chosen error transition and its handling).
 * Steps are aligned by step / code unit / component; steps only on one side are labelled in text
 * ("Only in A"), not by color alone. Facts per side: data stores read and written, external systems
 * called, branch conditions taken, and a generated summary. Every step links to the flow walkthrough
 * at that step and to its code. Pure client-side: it reuses the flow detail endpoint.
 * Side by side on wide screens, stacked on narrow ones.
 */
import { useMemo, useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, Database, ExternalLink, FileCode2, GitCompareArrows, Info, Split } from 'lucide-react';
import type { ArchNode, Flow, FlowDetailResponse, FlowSummary } from '@codeatlas/shared';
import { api, ApiRequestError, errorMessage, getJson } from '../../lib/api';
import { shortId, targetUrl } from '../../lib/nav';
import { Button, Callout, EmptyState, ErrorState, LoadingState } from '../../components/ui';
import { EvidenceBadge } from '../../components/Evidence';
import { computeWalk, transitionLabel } from './flowModel';
import {
  MATCH_LABEL,
  compareSides,
  defaultErrorOption,
  errorOptions,
  errorScenarioWalk,
  rowStatus,
  type CompareRow,
  type CompareSide,
  type CompareStep,
  type Comparison,
  type ExternalUse,
  type FactRow,
  type RowStatus,
  type SideKey,
  type StoreUse,
} from './compareModel';
import { STEP_KIND, TRANSITION_KIND } from './stepKinds';

export type CompareKind = 'flow' | 'error';

/** URL state of compare mode (?cmp=flow&vs=<flowId> or ?cmp=error&efrom=<stepId>&eto=<stepId>). */
export interface CompareParams {
  cmp: CompareKind | null;
  vs: string | null;
  efrom: string | null;
  eto: string | null;
}

const STATUS_LABEL: Record<RowStatus, string> = {
  both: 'In both',
  'only-a': 'Only in A',
  'only-b': 'Only in B',
};

export function FlowCompare({
  projectId,
  rev,
  pinnedRev,
  detail,
  flows,
  params,
  onParams,
}: {
  projectId: string;
  rev: string;
  pinnedRev: string | null;
  detail: FlowDetailResponse;
  flows: FlowSummary[];
  params: CompareParams;
  onParams: (patch: Partial<CompareParams>) => void;
}) {
  const flow = detail.flow;
  const options = useMemo(() => errorOptions(flow), [flow]);
  const others = useMemo(() => flows.filter((f) => f.id !== flow.id), [flows, flow.id]);
  const kind: CompareKind = params.cmp ?? (options.length ? 'error' : 'flow');
  const chosenError = options.find((o) => o.fromId === params.efrom && o.toId === params.eto) ?? defaultErrorOption(flow, options);
  const vsId = kind === 'flow' && params.vs && params.vs !== flow.id ? params.vs : null;

  const other = useQuery({
    queryKey: ['rev', projectId, rev, 'flow', vsId],
    queryFn: ({ signal }) => getJson<FlowDetailResponse>(api.flow(projectId, rev, vsId ?? ''), signal),
    enabled: Boolean(projectId && vsId),
  });

  const nodesA = useMemo(() => new Map(detail.nodes.map((n) => [n.id, n])), [detail.nodes]);
  const sides = useMemo((): { a: CompareSide; b: CompareSide } | null => {
    const a: CompareSide = { flow, walk: computeWalk(flow), nodesById: nodesA, pathLabel: 'Main path', short: 'A' };
    if (kind === 'error') {
      if (!chosenError) return null;
      const walk = errorScenarioWalk(flow, chosenError.fromId, chosenError.toId);
      if (!walk) return null;
      return {
        a: { ...a, short: 'the main path' },
        b: { flow, walk, nodesById: nodesA, pathLabel: `Error scenario: ${chosenError.label}`, short: 'the error scenario' },
      };
    }
    const d = other.data;
    if (!d) return null;
    const b: CompareSide = { flow: d.flow, walk: computeWalk(d.flow), nodesById: new Map(d.nodes.map((n) => [n.id, n])), pathLabel: 'Main path', short: `“${d.flow.name}”` };
    return { a: { ...a, short: `“${flow.name}”` }, b };
  }, [kind, chosenError, flow, nodesA, other.data]);
  const comparison = useMemo(() => (sides ? compareSides(sides.a, sides.b) : null), [sides]);

  const flowHref = (f: Flow, stepId?: string) => targetUrl(projectId, { type: 'flow', flowId: f.id, stepId }, pinnedRev);

  return (
    <div className="flow-cmp">
      <div className="flow-cmp-bar">
        <fieldset className="flow-cmp-kind">
          <legend className="small">Compare this flow with</legend>
          <label className="row small" style={{ gap: 6 }}>
            <input type="radio" name="flow-cmp-kind" checked={kind === 'flow'} onChange={() => onParams({ cmp: 'flow' })} />
            Another flow
          </label>
          <label className="row small" style={{ gap: 6 }}>
            <input
              type="radio"
              name="flow-cmp-kind"
              checked={kind === 'error'}
              disabled={!options.length}
              onChange={() => onParams({ cmp: 'error' })}
              aria-describedby={!options.length ? 'flow-cmp-noerr' : undefined}
            />
            This flow’s error scenario
          </label>
          {!options.length ? (
            <span id="flow-cmp-noerr" className="xs subtle">
              No error path was found in this flow.
            </span>
          ) : null}
        </fieldset>
        {kind === 'flow' ? (
          <div className="flow-cmp-pick">
            <label className="field" htmlFor="flow-cmp-vs">
              Flow B
            </label>
            <div className="row wrap" style={{ gap: 6 }}>
              <select id="flow-cmp-vs" className="select" value={vsId ?? ''} onChange={(e) => onParams({ cmp: 'flow', vs: e.target.value || null })}>
                <option value="">Choose a flow…</option>
                {others.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                    {f.technicalName && f.technicalName !== f.name ? ` (${f.technicalName})` : ''}
                  </option>
                ))}
              </select>
              {vsId ? (
                <Link
                  className="btn ghost sm"
                  to={`${targetUrl(projectId, { type: 'flow', flowId: vsId }, pinnedRev)}${pinnedRev ? '&' : '?'}mode=compare&cmp=flow&vs=${encodeURIComponent(flow.id)}`}
                  title="Swap A and B"
                >
                  <ArrowLeftRight size={13} aria-hidden /> Swap A and B
                </Link>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="flow-cmp-pick">
            <label className="field" htmlFor="flow-cmp-err">
              Error to follow (B)
            </label>
            <select
              id="flow-cmp-err"
              className="select"
              value={chosenError ? `${chosenError.fromId}\u0000${chosenError.toId}` : ''}
              onChange={(e) => {
                const [efrom, eto] = e.target.value.split('\u0000');
                onParams({ cmp: 'error', efrom: efrom || null, eto: eto || null });
              }}
            >
              {options.map((o) => (
                <option key={`${o.fromId}>${o.toId}`} value={`${o.fromId}\u0000${o.toId}`}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {kind === 'flow' && !vsId ? (
        <EmptyState title="Choose a flow to compare with" icon={<GitCompareArrows size={22} aria-hidden />}>
          {others.length
            ? 'Pick flow B above. Steps are aligned by the code they run, and differences are listed with links to the code.'
            : 'This revision has no other flow to compare with. Compare the normal path with an error scenario instead, if the flow has one.'}
        </EmptyState>
      ) : kind === 'flow' && other.isPending ? (
        <LoadingState label="Loading flow B" />
      ) : kind === 'flow' && other.isError ? (
        <ErrorState
          title={other.error instanceof ApiRequestError && other.error.status === 404 ? 'Flow B is not in this revision' : 'Flow B could not be loaded'}
          message={errorMessage(other.error).message}
          recovery={errorMessage(other.error).recovery ?? 'Pick another flow, or retry.'}
          onRetry={() => other.refetch()}
        />
      ) : !sides || !comparison ? (
        <Callout tone="warn" title="Nothing to compare">
          The chosen error transition cannot be reached from the start of this flow. Pick another one.
        </Callout>
      ) : (
        <CompareResult projectId={projectId} pinnedRev={pinnedRev} sides={sides} comparison={comparison} flowHref={flowHref} />
      )}
    </div>
  );
}

function CompareResult({
  projectId,
  pinnedRev,
  sides,
  comparison,
  flowHref,
}: {
  projectId: string;
  pinnedRev: string | null;
  sides: { a: CompareSide; b: CompareSide };
  comparison: Comparison;
  flowHref: (f: Flow, stepId?: string) => string;
}) {
  const listRef = useRef<HTMLOListElement>(null);
  const { counts } = comparison;
  const firstDiff = comparison.rows.findIndex((r) => rowStatus(r) !== 'both' || r.split);
  const jumpToFirstDifference = () => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-row="${firstDiff}"]`);
    el?.focus();
    el?.scrollIntoView({ block: 'center' });
  };
  const sideName = (k: SideKey) => (k === 'a' ? sides.a : sides.b);

  return (
    <>
      <section className="flow-cmp-summary" aria-labelledby="flow-cmp-sum-h">
        <h2 id="flow-cmp-sum-h" className="flow-cmp-h">
          <GitCompareArrows size={16} aria-hidden /> Comparison
        </h2>
        <ul className="flow-cmp-legend">
          {(['a', 'b'] as const).map((k) => {
            const s = sideName(k);
            const main = s.walk.entries.length;
            return (
              <li key={k} className={`flow-cmp-legend-item ${k}`}>
                <span className="flow-cmp-side" aria-hidden>
                  {k.toUpperCase()}
                </span>
                <span className="grow">
                  <span className="sr-only">Side {k.toUpperCase()}: </span>
                  <Link to={flowHref(s.flow)} className="flow-cmp-flowname">
                    {s.flow.name}
                  </Link>
                  <span className="xs subtle"> · {s.pathLabel} · {main} step{main === 1 ? '' : 's'}</span>
                  {s.flow.status === 'partial' ? <span className="xs subtle"> · partially mapped</span> : null}
                </span>
              </li>
            );
          })}
        </ul>
        <p className="flow-cmp-sentence">{comparison.summary}</p>
        <div className="row wrap" style={{ gap: 8 }}>
          <span className="flow-cmp-count both">{counts.shared} in both</span>
          <span className="flow-cmp-count only-a">{counts.onlyA} only in A</span>
          <span className="flow-cmp-count only-b">{counts.onlyB} only in B</span>
          {counts.splits ? (
            <span className="flow-cmp-count split">
              {counts.splits} split{counts.splits === 1 ? '' : 's'}
            </span>
          ) : null}
          {firstDiff >= 0 ? (
            <Button size="sm" variant="ghost" onClick={jumpToFirstDifference}>
              Jump to the first difference
            </Button>
          ) : (
            <span className="xs subtle">The two paths run the same steps.</span>
          )}
        </div>
        <p className="flow-ws-honesty" style={{ marginTop: 6 }}>
          <Info size={13} aria-hidden /> Both paths are reconstructed from source by static analysis, and the summary is generated from them — not
          from real runs.
        </p>
      </section>

      <section className="flow-cmp-facts" aria-label="Data stores, external systems and conditions">
        <FactTable
          title="Data stores"
          icon={<Database size={14} aria-hidden />}
          rows={comparison.stores}
          empty="Neither path reads or writes a data store."
          cell={(u: StoreUse | null, f: Flow) =>
            u ? (
              <Link to={flowHref(f, u.stepId)}>
                {[u.writes ? `writes ${u.writes}×` : '', u.reads ? `reads ${u.reads}×` : ''].filter(Boolean).join(', ')}
              </Link>
            ) : (
              <span className="subtle">not touched</span>
            )
          }
          sides={sides}
        />
        <FactTable
          title="External systems"
          icon={<ExternalLink size={14} aria-hidden />}
          rows={comparison.externals}
          empty="Neither path calls an external system."
          cell={(u: ExternalUse | null, f: Flow) =>
            u ? (
              <Link to={flowHref(f, u.stepId)}>
                {u.ai ? 'calls' : 'sends a request'} {u.calls}×
              </Link>
            ) : (
              <span className="subtle">not called</span>
            )
          }
          sides={sides}
        />
        <div className="flow-cmp-fact">
          <h3 className="ca-block-title">
            <Split size={14} aria-hidden /> Conditions taken
          </h3>
          {comparison.conditions.length ? (
            <ul className="ca-list flow-cmp-conds">
              {comparison.conditions.map((c, i) => {
                const TK = TRANSITION_KIND[c.kind];
                const at = c.a ?? c.b!;
                const f = c.a ? sides.a.flow : sides.b.flow;
                return (
                  <li key={i}>
                    <span className={`flow-cmp-tag ${c.in === 'both' ? 'both' : `only-${c.in}`}`}>
                      {c.in === 'both' ? 'Both' : `Only ${c.in.toUpperCase()}`}
                    </span>{' '}
                    {TK.Icon ? <TK.Icon size={12} aria-hidden /> : null} {TK.label}
                    {c.condition ? (
                      <>
                        : <code>{c.condition}</code>
                      </>
                    ) : null}{' '}
                    <span className="xs subtle">
                      at <Link to={flowHref(f, at.stepId)}>{at.stepTitle}</Link>
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="small muted" style={{ margin: 0 }}>
              Neither path goes through a branch or error condition.
            </p>
          )}
        </div>
      </section>

      <section className="flow-cmp-align" aria-labelledby="flow-cmp-align-h">
        <h2 id="flow-cmp-align-h" className="flow-cmp-h">
          Step by step
        </h2>
        <p className="xs subtle" style={{ marginTop: 0 }}>
          Steps are matched when they are the same step, run the same code, or run in the same component doing the same kind of work. Order follows
          each path.
        </p>
        <div className="flow-cmp-colheads" aria-hidden>
          <span>A · {sides.a.flow.name}</span>
          <span />
          <span>B · {sides.b.flow.name}</span>
        </div>
        <ol className="flow-cmp-rows" ref={listRef}>
          {comparison.rows.map((r, i) => (
            <Row key={i} index={i} row={r} sides={sides} projectId={projectId} pinnedRev={pinnedRev} flowHref={flowHref} />
          ))}
        </ol>
      </section>
    </>
  );
}

function FactTable<T extends { name: string }>({
  title,
  icon,
  rows,
  empty,
  cell,
  sides,
}: {
  title: string;
  icon: ReactNode;
  rows: FactRow<T>[];
  empty: string;
  cell: (u: T | null, f: Flow) => ReactNode;
  sides: { a: CompareSide; b: CompareSide };
}) {
  return (
    <div className="flow-cmp-fact">
      <h3 className="ca-block-title">
        {icon} {title}
      </h3>
      {rows.length ? (
        <table className="table flow-cmp-table">
          <caption className="sr-only">{title} touched by each path</caption>
          <thead>
            <tr>
              <th scope="col">{title.replace(/s$/, '')}</th>
              <th scope="col">A</th>
              <th scope="col">B</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <th scope="row">
                  {r.name}
                  {r.a && r.b ? null : <span className="xs subtle"> ({r.a ? 'only A' : 'only B'})</span>}
                </th>
                <td>{cell(r.a, sides.a.flow)}</td>
                <td>{cell(r.b, sides.b.flow)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="small muted" style={{ margin: 0 }}>
          {empty}
        </p>
      )}
    </div>
  );
}

function Row({
  index,
  row,
  sides,
  projectId,
  pinnedRev,
  flowHref,
}: {
  index: number;
  row: CompareRow;
  sides: { a: CompareSide; b: CompareSide };
  projectId: string;
  pinnedRev: string | null;
  flowHref: (f: Flow, stepId?: string) => string;
}) {
  const status = rowStatus(row);
  return (
    <li className={`flow-cmp-row ${status}${row.split ? ' split' : ''}`} data-row={index} tabIndex={-1}>
      <div className="flow-cmp-status">
        <span className={`flow-cmp-tag ${status}`}>{STATUS_LABEL[status]}</span>
        {row.match && row.match !== 'same-step' ? <span className="xs subtle">{MATCH_LABEL[row.match].toLowerCase()}</span> : null}
      </div>
      <div className="flow-cmp-cell a">
        <span className="flow-cmp-side-label">A</span>
        {row.a ? (
          <StepCell s={row.a} side={sides.a} projectId={projectId} pinnedRev={pinnedRev} flowHref={flowHref} />
        ) : (
          <span className="flow-cmp-none">Not on path A</span>
        )}
      </div>
      <div className="flow-cmp-cell b">
        <span className="flow-cmp-side-label">B</span>
        {row.b ? (
          <StepCell s={row.b} side={sides.b} projectId={projectId} pinnedRev={pinnedRev} flowHref={flowHref} />
        ) : (
          <span className="flow-cmp-none">Not on path B</span>
        )}
      </div>
      {row.split ? (
        <p className="flow-cmp-splitnote">
          <Split size={13} aria-hidden /> <strong>Paths split here.</strong> A: {row.split.a}. B: {row.split.b}.
        </p>
      ) : null}
    </li>
  );
}

function StepCell({
  s,
  side,
  projectId,
  pinnedRev,
  flowHref,
}: {
  s: CompareStep;
  side: CompareSide;
  projectId: string;
  pinnedRev: string | null;
  flowHref: (f: Flow, stepId?: string) => string;
}) {
  const K = STEP_KIND[s.step.kind];
  const where = side.nodesById.get(s.step.componentId ?? s.step.nodeId) ?? side.nodesById.get(s.step.nodeId);
  const via = s.via && s.via.kind !== 'normal' ? transitionLabel(s.via) || TRANSITION_KIND[s.via.kind].label : null;
  const ref = s.step.ref;
  return (
    <div className="flow-cmp-step">
      <div className="xs subtle flow-cmp-meta">
        {s.number} · <K.Icon size={12} aria-hidden /> {K.label}
        {where ? <> · {nodeName(where)}</> : null}
      </div>
      <Link className="flow-cmp-title" to={flowHref(side.flow, s.step.id)}>
        {s.step.title}
      </Link>
      {via ? <div className="xs flow-cmp-via">Reached via: {via}</div> : null}
      <div className="row wrap" style={{ gap: 6, marginTop: 2 }}>
        {ref ? (
          <Link
            className="source-ref mono xs"
            to={targetUrl(projectId, { type: 'code', path: ref.path, startLine: ref.startLine, endLine: ref.endLine }, pinnedRev)}
            title={`Open ${ref.path}${ref.startLine ? `:${ref.startLine}` : ''} in the code explorer`}
          >
            <FileCode2 size={12} aria-hidden /> {ref.path.split('/').pop()}
            {ref.startLine ? `:${ref.startLine}` : ''}
          </Link>
        ) : (
          <span className="xs subtle">no code location</span>
        )}
        {s.step.evidence.status !== 'source-confirmed' ? <EvidenceBadge status={s.step.evidence.status} /> : null}
      </div>
    </div>
  );
}

function nodeName(n: ArchNode): string {
  return n.name || shortId(n.id);
}
