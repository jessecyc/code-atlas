/**
 * Flow lab (BRD FR-09, §5 step 6, AC-05): /p/:pid/flows[/:flowId]?step=&mode=graph|sequence|text|compare
 *
 * Left: flow catalog + "Trace a missing flow". Centre: graph / sequence / text views with a
 * step player. Right: step inspector. The current step lives in the URL (?step=), so jumping
 * to code or opening a concept and coming back returns to the same step.
 * Compare mode (FR-09 P1): ?mode=compare&cmp=flow&vs=<flowId> (another flow) or
 * ?mode=compare&cmp=error&efrom=<stepId>&eto=<stepId> (this flow's error scenario).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  CircleDashed,
  GitCompareArrows,
  Info,
  List,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Route,
  Rows3,
  Timer,
  Workflow,
} from 'lucide-react';
import type { FlowDetailResponse, FlowListResponse, FlowSummary, FlowTransition } from '@codeatlas/shared';
import { api, ApiRequestError, errorMessage, getJson } from '../lib/api';
import { useProjectParams } from '../lib/hooks';
import { projectBase } from '../lib/nav';
import { useUi } from '../state/ui';
import { Badge, EmptyState, ErrorState, LoadingState } from '../components/ui';
import { EvidenceBadge } from '../components/Evidence';
import { FlowCatalog } from '../features/flow/FlowCatalog';
import { FlowCompare, type CompareParams } from '../features/flow/FlowCompare';
import { FlowGraph } from '../features/flow/FlowGraph';
import { FlowSequence } from '../features/flow/FlowSequence';
import { FlowTextView } from '../features/flow/FlowTextView';
import { FlowStepper } from '../features/flow/FlowStepper';
import { StepInspector } from '../features/flow/StepInspector';
import { focusKey, useFocusFlows } from '../features/flow/focusStore';
import { choicesToReach, computeWalk, parentOfSubstep, stepCountText, stepIndex, stepNumbering, type Choices } from '../features/flow/flowModel';
import { useReducedMotion } from '../features/flow/motion';
import '../features/concept/common.css';
import '../features/flow/flow.css';

type Mode = 'graph' | 'sequence' | 'text' | 'compare';
const COMPARE_PARAMS = ['cmp', 'vs', 'efrom', 'eto'] as const;
const PLAY_MS = 2600;

const CATEGORY_LABEL: Record<FlowSummary['category'], string> = {
  'user-action': 'User action',
  api: 'API',
  cli: 'Command line',
  job: 'Job',
  pipeline: 'Pipeline',
  event: 'Event',
  startup: 'Startup',
  test: 'Test',
  other: 'Other',
};

export function FlowLabPage() {
  const { projectId, rev, pinned } = useProjectParams();
  const pinnedRev = pinned ? rev : null;
  const { flowId } = useParams();
  const navCollapsed = useUi((s) => s.navigatorCollapsed);
  const toggleNavigator = useUi((s) => s.toggleNavigator);
  const setAskScope = useUi((s) => s.setAskScope);

  const list = useQuery({
    queryKey: ['rev', projectId, rev, 'flows'],
    queryFn: ({ signal }) => getJson<FlowListResponse>(api.flows(projectId, rev), signal),
    enabled: Boolean(projectId),
  });
  const focused = useFocusFlows((s) => (flowId ? s.flows[focusKey(projectId, rev, flowId)] : undefined));
  const detailQ = useQuery({
    queryKey: ['rev', projectId, rev, 'flow', flowId],
    queryFn: ({ signal }) => getJson<FlowDetailResponse>(api.flow(projectId, rev, flowId ?? ''), signal),
    enabled: Boolean(projectId && flowId) && !focused,
  });
  const detail = focused ?? detailQ.data;

  // leaving the flow lab: the Ask drawer should not keep a stale step scope
  useEffect(() => () => setAskScope({ type: 'project' }, 'Whole project'), [setAskScope]);

  return (
    <div className={`flowlab${navCollapsed ? ' nav-collapsed' : ''}`}>
      {!navCollapsed ? (
        <aside className="flowlab-nav ca-panel" aria-label="Flows">
          <div className="ca-panel-head">
            <Workflow size={15} aria-hidden />
            <h2 className="grow">Flows</h2>
            <button type="button" className="btn ghost sm icon" onClick={toggleNavigator} aria-label="Collapse flow catalog" title="Collapse">
              <PanelLeftClose size={15} aria-hidden />
            </button>
          </div>
          <div className="ca-panel-body">
            {list.isPending ? (
              <LoadingState label="Loading flows" />
            ) : list.isError ? (
              <ErrorState
                title="Flows could not be loaded"
                message={errorMessage(list.error).message}
                recovery={errorMessage(list.error).recovery}
                onRetry={() => list.refetch()}
              />
            ) : (
              <FlowCatalog
                projectId={projectId}
                rev={rev}
                pinnedRev={pinnedRev}
                flows={list.data.flows}
                entryPoints={list.data.entryPoints}
                selectedId={flowId ?? null}
              />
            )}
          </div>
        </aside>
      ) : (
        <div className="flowlab-nav-rail">
          <button type="button" className="btn ghost sm icon" onClick={toggleNavigator} aria-label="Show flow catalog" title="Show flows">
            <PanelLeftOpen size={15} aria-hidden />
          </button>
        </div>
      )}

      <section className="flowlab-main" aria-label="Flow walkthrough">
        {!flowId ? (
          <FlowLanding projectId={projectId} pinnedRev={pinnedRev} list={list.data} loading={list.isPending} />
        ) : !detail && detailQ.isPending ? (
          <LoadingState label="Loading flow" />
        ) : !detail ? (
          <div className="page">
            <ErrorState
              title={
                detailQ.error instanceof ApiRequestError && detailQ.error.status === 404
                  ? 'This flow is not in this revision'
                  : 'The flow could not be loaded'
              }
              message={errorMessage(detailQ.error).message}
              recovery={
                errorMessage(detailQ.error).recovery ??
                (detailQ.error instanceof ApiRequestError && detailQ.error.status === 404
                  ? 'It may have been renamed or removed after a refresh. Pick another flow from the catalog.'
                  : 'Retry, or pick another flow from the catalog.')
              }
              onRetry={() => detailQ.refetch()}
            />
          </div>
        ) : (
          <FlowWorkspace
            key={detail.flow.id}
            projectId={projectId}
            rev={rev}
            pinnedRev={pinnedRev}
            detail={detail}
            traced={Boolean(focused)}
            flows={list.data?.flows ?? []}
          />
        )}
      </section>
    </div>
  );
}

function FlowLanding({
  projectId,
  pinnedRev,
  list,
  loading,
}: {
  projectId: string;
  pinnedRev: string | null;
  list: FlowListResponse | undefined;
  loading: boolean;
}) {
  if (loading) return <LoadingState label="Loading flows" />;
  const flows = list?.flows ?? [];
  if (!flows.length) {
    return (
      <div className="page">
        <EmptyState title="No flows detected yet" icon={<Route size={22} aria-hidden />}>
          CodeAtlas builds flows from entry points it can resolve (routes, UI handlers, CLI commands, jobs). None were mapped for this revision. Use{' '}
          <strong>Trace a missing flow</strong> in the catalog to start from a function or file you know.
        </EmptyState>
      </div>
    );
  }
  const rank: Record<string, number> = { 'user-action': 0, api: 1, cli: 2, job: 3, pipeline: 3, event: 4, startup: 5 };
  const featured = [...flows].sort((a, b) => (rank[a.category] ?? 9) - (rank[b.category] ?? 9)).slice(0, 6);
  const revQs = pinnedRev ? `?rev=${encodeURIComponent(pinnedRev)}` : '';
  return (
    <div className="page flow-landing">
      <h1>Walk through a feature</h1>
      <p className="muted" style={{ maxWidth: 640 }}>
        Pick a flow to follow a request or action step by step across the system — with the code, the data that moves, the branch conditions and the
        failure cases. Paths are reconstructed from source by static analysis; they are not recordings of real runs.
      </p>
      <ul className="flow-landing-grid">
        {featured.map((f) => (
          <li key={f.id}>
            <Link className="flow-landing-card" to={`${projectBase(projectId)}/flows/${encodeURIComponent(f.id)}${revQs}`}>
              <span className="xs subtle">{CATEGORY_LABEL[f.category]}</span>
              <span className="flow-landing-name">{f.name}</span>
              {f.technicalName && f.technicalName !== f.name ? <span className="mono xs muted">{f.technicalName}</span> : null}
              <span className="row wrap" style={{ gap: 4, marginTop: 4 }}>
                <span className="xs subtle">{f.stepCount} steps incl. branches</span>
                {f.status === 'partial' ? <Badge tone="warn">Partial</Badge> : null}
                {f.hasErrorPath ? <Badge tone="danger">Error path</Badge> : null}
                {f.hasAsync ? <Badge tone="info">Async</Badge> : null}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function parseMode(v: string | null): Mode {
  return v === 'sequence' || v === 'text' || v === 'compare' ? v : 'graph';
}

function FlowWorkspace({
  projectId,
  rev,
  pinnedRev,
  detail,
  traced,
  flows,
}: {
  projectId: string;
  rev: string;
  pinnedRev: string | null;
  detail: FlowDetailResponse;
  traced: boolean;
  flows: FlowSummary[];
}) {
  const flow = detail.flow;
  const [sp, setSp] = useSearchParams();
  const reducedMotion = useReducedMotion();
  const inspectorCollapsed = useUi((s) => s.inspectorCollapsed);
  const toggleInspector = useUi((s) => s.toggleInspector);
  const setAskScope = useUi((s) => s.setAskScope);
  const mode = parseMode(sp.get('mode'));
  const stepParam = sp.get('step');
  const steps = useMemo(() => stepIndex(flow), [flow]);
  const nodesById = useMemo(() => new Map(detail.nodes.map((n) => [n.id, n])), [detail.nodes]);
  const [choices, setChoices] = useState<Choices>({});
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [playing, setPlaying] = useState(false);
  const walk = useMemo(() => computeWalk(flow, choices), [flow, choices]);
  // one step number everywhere (UX-7): position on the main path, or "branch of step N"
  const numbers = useMemo(() => stepNumbering(flow), [flow]);
  const mainLength = useMemo(() => [...numbers.values()].filter((n) => n.main).length, [numbers]);
  const topLevel = flow.steps.filter((s) => !s.isSubstep).length;

  // the URL step may be a substep (anchor to its parent) or on another branch (adjust choices)
  const requested = stepParam && steps.has(stepParam) ? stepParam : null;
  const anchored = requested && steps.get(requested)?.isSubstep ? (parentOfSubstep(flow, requested)?.id ?? requested) : requested;
  const currentId = anchored ?? walk.entries[0]?.stepId ?? flow.startStepId;
  const pos = walk.entries.findIndex((e) => e.stepId === currentId);
  useEffect(() => {
    if (pos >= 0) return;
    const c = choicesToReach(flow, currentId, choices);
    if (c) setChoices(c);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId, pos, flow]);
  useEffect(() => {
    if (requested && requested !== currentId) setExpanded((s) => new Set(s).add(currentId));
  }, [requested, currentId]);

  const current = steps.get(currentId) ?? null;
  const total = walk.entries.length;

  const goTo = useCallback(
    (id: string) =>
      setSp(
        (prev) => {
          const n = new URLSearchParams(prev);
          n.set('step', id);
          return n;
        },
        { replace: true },
      ),
    [setSp],
  );
  const setMode = (m: Mode) =>
    setSp(
      (prev) => {
        const n = new URLSearchParams(prev);
        if (m === 'graph') n.delete('mode');
        else n.set('mode', m);
        if (m !== 'compare') for (const k of COMPARE_PARAMS) n.delete(k);
        return n;
      },
      { replace: true },
    );
  const cmpRaw = sp.get('cmp');
  const compareParams: CompareParams = {
    cmp: cmpRaw === 'flow' || cmpRaw === 'error' ? cmpRaw : null,
    vs: sp.get('vs'),
    efrom: sp.get('efrom'),
    eto: sp.get('eto'),
  };
  const setCompareParams = (patch: Partial<CompareParams>) =>
    setSp(
      (prev) => {
        const n = new URLSearchParams(prev);
        n.set('mode', 'compare');
        for (const [k, v] of Object.entries(patch)) {
          if (v === null || v === undefined || v === '') n.delete(k);
          else n.set(k, v);
        }
        return n;
      },
      { replace: true },
    );
  const next = useCallback(() => {
    if (pos >= 0 && pos < total - 1) goTo(walk.entries[pos + 1].stepId);
  }, [pos, total, walk, goTo]);
  const prev = useCallback(() => {
    if (pos > 0) goTo(walk.entries[pos - 1].stepId);
  }, [pos, walk, goTo]);
  const choose = useCallback(
    (from: string, t: FlowTransition) => {
      setChoices((c) => ({ ...c, [from]: t.stepId }));
      goTo(t.stepId);
    },
    [goTo],
  );
  const toggleExpand = useCallback(
    (id: string) =>
      setExpanded((s) => {
        const n = new Set(s);
        if (n.has(id)) n.delete(id);
        else n.add(id);
        return n;
      }),
    [],
  );
  const togglePlay = useCallback(() => setPlaying((p) => !p), []);
  const reset = () => {
    setPlaying(false);
    goTo(walk.entries[0]?.stepId ?? flow.startStepId);
  };

  // auto-advance while playing; stop at the end of the path
  useEffect(() => {
    if (!playing) return;
    if (pos >= total - 1) {
      setPlaying(false);
      return;
    }
    const t = window.setTimeout(next, PLAY_MS);
    return () => window.clearTimeout(t);
  }, [playing, pos, total, next]);

  // keyboard: ←/→ step, Space play/pause (ignored while typing or inside drawers/editors, and in compare mode)
  useEffect(() => {
    if (mode === 'compare') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, select, [contenteditable="true"], .drawer, .cm-editor, [role="dialog"]')) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        next();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        prev();
      } else if (e.key === ' ' || e.code === 'Space') {
        if (t?.closest('button, a, [role="button"], summary')) return;
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, prev, togglePlay, mode]);

  // the Ask drawer follows the selected step
  const currentNumber = current ? numbers.get(current.id) : undefined;
  const currentLabel = currentNumber ? (currentNumber.main ? `step ${currentNumber.n}` : currentNumber.label.toLowerCase()) : 'step';
  useEffect(() => {
    if (current) setAskScope({ type: 'flow', flowId: flow.id, stepId: current.id }, `${flow.name} · ${currentLabel}: ${current.title}`);
  }, [current, flow.id, flow.name, currentLabel, setAskScope]);

  const entry = pos >= 0 ? walk.entries[pos] : null;

  return (
    <div className={`flow-ws${inspectorCollapsed ? ' insp-collapsed' : ''}`}>
      <header className="flow-ws-head">
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="flow-ws-kicker">
            {CATEGORY_LABEL[flow.category]}
            {flow.technicalName && flow.technicalName !== flow.name ? <span className="mono"> · {flow.technicalName}</span> : null}
            <span> · {stepCountText(mainLength, topLevel)}</span>
          </div>
          <div className="flow-ws-titlerow">
            <h1 className="flow-ws-title">{flow.name}</h1>
            <EvidenceBadge status={flow.evidence.status} />
            {flow.status === 'partial' ? (
              <Badge tone="warn" title="Some steps could not be resolved">
                <CircleDashed size={11} aria-hidden /> Partially mapped
              </Badge>
            ) : null}
            {flow.hasErrorPath ? (
              <Badge tone="danger">
                <AlertTriangle size={11} aria-hidden /> Has error path
              </Badge>
            ) : null}
            {flow.hasAsync ? (
              <Badge tone="info">
                <Timer size={11} aria-hidden /> Async
              </Badge>
            ) : null}
            {traced ? <Badge tone="accent">Traced on request</Badge> : null}
            {pinnedRev ? <Badge title="You are viewing a pinned, non-active revision">Revision pinned</Badge> : null}
          </div>
          {flow.purpose ? <p className="flow-ws-purpose">{flow.purpose}</p> : null}
          <p className="flow-ws-honesty">
            <Info size={13} aria-hidden /> Reconstructed from source by static analysis — not an execution trace. Conditional steps may not run on
            every request.
          </p>
          {flow.trigger.description || flow.preconditions.length || flow.actors.length ? (
            <details className="flow-ws-about">
              <summary className="small">Trigger, actors and preconditions</summary>
              <dl className="ca-kv" style={{ marginTop: 6 }}>
                <dt>Trigger</dt>
                <dd>{flow.trigger.description || flow.technicalName}</dd>
                {flow.actors.length ? (
                  <>
                    <dt>Actors</dt>
                    <dd>{flow.actors.map((a) => nodesById.get(a)?.name ?? a).join(', ')}</dd>
                  </>
                ) : null}
                {flow.preconditions.length ? (
                  <>
                    <dt>Preconditions</dt>
                    <dd>
                      <ul className="ca-bullets">
                        {flow.preconditions.map((p, i) => (
                          <li key={i}>{p}</li>
                        ))}
                      </ul>
                    </dd>
                  </>
                ) : null}
              </dl>
            </details>
          ) : null}
        </div>
        <div className="ca-seg" role="group" aria-label="View mode">
          <button type="button" aria-pressed={mode === 'graph'} onClick={() => setMode('graph')}>
            <Network size={14} aria-hidden /> Graph
          </button>
          <button type="button" aria-pressed={mode === 'sequence'} onClick={() => setMode('sequence')}>
            <Rows3 size={14} aria-hidden /> Sequence
          </button>
          <button type="button" aria-pressed={mode === 'text'} onClick={() => setMode('text')}>
            <List size={14} aria-hidden /> Text
          </button>
          <button type="button" aria-pressed={mode === 'compare'} onClick={() => setMode('compare')}>
            <GitCompareArrows size={14} aria-hidden /> Compare
          </button>
        </div>
      </header>

      {mode === 'compare' ? (
        <div className="flow-ws-compare">
          <FlowCompare
            projectId={projectId}
            rev={rev}
            pinnedRev={pinnedRev}
            detail={detail}
            flows={flows}
            params={compareParams}
            onParams={setCompareParams}
          />
        </div>
      ) : (
        <>
          <FlowStepper
            flow={flow}
            walk={walk}
            numbers={numbers}
            mainLength={mainLength}
            currentId={currentId}
            playing={playing}
            reducedMotion={reducedMotion}
            onGo={goTo}
            onPrev={prev}
            onNext={next}
            onTogglePlay={togglePlay}
            onReset={reset}
            onChoose={choose}
          />
          <div className="sr-only" aria-live="polite" aria-atomic="true">
            {current ? `${currentNumber?.main ? `Step ${currentNumber.n} of ${mainLength}` : (currentNumber?.label ?? 'Branch step')}: ${current.title}` : ''}
          </div>

          <div className="flow-ws-body">
            <div className="flow-ws-view">
              {mode === 'graph' ? (
                <FlowGraph
                  flow={flow}
                  walk={walk}
                  currentId={currentId}
                  nodesById={nodesById}
                  onSelect={goTo}
                  expanded={expanded}
                  onToggleExpand={toggleExpand}
                  reducedMotion={reducedMotion}
                />
              ) : mode === 'sequence' ? (
                <FlowSequence flow={flow} walk={walk} currentId={currentId} nodesById={nodesById} onSelect={goTo} />
              ) : (
                <FlowTextView flow={flow} walk={walk} currentId={currentId} nodesById={nodesById} onSelect={goTo} onChoose={choose} />
              )}
            </div>
            {inspectorCollapsed ? (
              <div className="flow-insp-rail">
                <button type="button" className="btn ghost sm icon" onClick={toggleInspector} aria-label="Show step inspector" title="Show inspector">
                  <PanelRightOpen size={15} aria-hidden />
                </button>
              </div>
            ) : (
              <aside className="flow-ws-inspector ca-panel" aria-label="Step inspector">
                <div className="ca-panel-head">
                  <h2 className="grow">Step inspector</h2>
                  <button type="button" className="btn ghost sm icon" onClick={toggleInspector} aria-label="Collapse step inspector" title="Collapse">
                    <PanelRightClose size={15} aria-hidden />
                  </button>
                </div>
                <div className="ca-panel-body">
                  {current ? (
                    <StepInspector
                      projectId={projectId}
                      rev={rev}
                      pinnedRev={pinnedRev}
                      flow={flow}
                      step={current}
                      numbers={numbers}
                      mainLength={mainLength}
                      entry={entry}
                      nodesById={nodesById}
                      onSelect={goTo}
                      onChoose={choose}
                      expanded={expanded.has(current.id)}
                      onToggleExpand={toggleExpand}
                    />
                  ) : (
                    <p className="small muted">This flow has no steps to show.</p>
                  )}
                </div>
              </aside>
            )}
          </div>
        </>
      )}
    </div>
  );
}
