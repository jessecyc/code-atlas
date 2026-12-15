/**
 * Knowledge atlas (BRD FR-11, §11.1): /p/:pid/knowledge?c=<conceptId>&view=map|list|tech
 * Concept map of this project's concepts and their prerequisites (mastery shown with icon +
 * text), an equivalent list view, and the technologies table. Selecting a concept opens the
 * global concept overlay on top of this page; ?c= deep links are converted to that overlay.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { GraduationCap, List, Network, Package } from 'lucide-react';
import type { ConceptSummary, MasteryState, ProgressResponse, ProjectConceptsResponse, TechnologiesResponse } from '@codeatlas/shared';
import { api, errorMessage, getJson } from '../lib/api';
import { useProjectParams } from '../lib/hooks';
import { withConceptOverlay, withoutParam } from '../lib/nav';
import { EmptyState, ErrorState, LoadingState } from '../components/ui';
import { ConceptMap, type MapConcept, type MapEdge } from '../features/concept/ConceptMap';
import { TechnologiesPanel } from '../features/concept/TechnologiesPanel';
import { categoryLabel } from '../features/concept/ConceptDrawer';
import { MASTERY, MASTERY_STATES, MasteryBadge } from '../features/learn/mastery';
import { useConceptNames } from '../features/concept/links';
import '../features/concept/common.css';
import '../features/concept/concept.css';

type View = 'map' | 'list' | 'tech';

export function KnowledgePage() {
  const { projectId, rev, pinned } = useProjectParams();
  const pinnedRev = pinned ? rev : null;
  const [sp, setSp] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const view: View = sp.get('view') === 'list' ? 'list' : sp.get('view') === 'tech' ? 'tech' : 'map';
  const [category, setCategory] = useState('all');
  const [mastery, setMastery] = useState<'all' | MasteryState>('all');
  const [showPrereq, setShowPrereq] = useState(true);
  const [showRelated, setShowRelated] = useState(false);
  const [showAlt, setShowAlt] = useState(true);

  // ?c=<id>[&depth=] deep link (targetUrl for concepts) -> the concept overlay
  useEffect(() => {
    const c = sp.get('c');
    if (!c) return;
    const depth = sp.get('depth');
    const rest = withoutParam(location.search, 'c', 'depth');
    navigate(
      { pathname: location.pathname, search: withConceptOverlay(rest, c, depth !== null && depth !== '' ? Number(depth) : undefined) },
      { replace: true },
    );
  }, [sp, location.pathname, location.search, navigate]);

  const concepts = useQuery({
    queryKey: ['rev', projectId, rev, 'concepts'],
    queryFn: ({ signal }) => getJson<ProjectConceptsResponse>(api.projectConcepts(projectId, rev), signal),
    enabled: Boolean(projectId),
  });
  const progress = useQuery({
    queryKey: ['project', projectId, 'progress'],
    queryFn: ({ signal }) => getJson<ProgressResponse>(api.progress(projectId), signal),
    enabled: Boolean(projectId),
  });
  const technologies = useQuery({
    queryKey: ['rev', projectId, rev, 'technologies'],
    queryFn: ({ signal }) => getJson<TechnologiesResponse>(api.technologies(projectId, rev), signal),
    enabled: Boolean(projectId) && view === 'tech',
  });

  const conceptName = useConceptNames();
  const masteryById = useMemo(() => new Map((progress.data?.mastery ?? []).map((m) => [m.subjectId, m])), [progress.data]);

  const all: MapConcept[] = useMemo(() => {
    if (!concepts.data) return [];
    const out = new Map<string, MapConcept>();
    for (const row of concepts.data.concepts) {
      const m = row.mastery ?? masteryById.get(row.concept.id) ?? null;
      out.set(row.concept.id, {
        id: row.concept.id,
        name: row.concept.name,
        category: row.concept.category,
        inProject: Boolean(row.instance),
        mastery: m?.state ?? 'not-explored',
        basis: m?.basis,
      });
    }
    for (const e of concepts.data.graph) {
      for (const id of [e.from, e.to]) {
        if (out.has(id)) continue;
        const m = masteryById.get(id);
        out.set(id, { id, name: conceptName(id), category: 'prerequisite', inProject: false, mastery: m?.state ?? 'not-explored', basis: m?.basis });
      }
    }
    return [...out.values()];
  }, [concepts.data, masteryById, conceptName]);

  const summaries = useMemo(() => new Map((concepts.data?.concepts ?? []).map((r) => [r.concept.id, r])), [concepts.data]);
  const categories = useMemo(() => [...new Set(all.filter((c) => c.category !== 'prerequisite').map((c) => c.category))].sort(), [all]);

  const visible = useMemo(
    () =>
      all.filter(
        (c) =>
          (showPrereq || c.inProject || summaries.has(c.id)) &&
          (category === 'all' || c.category === category) &&
          (mastery === 'all' || c.mastery === mastery),
      ),
    [all, showPrereq, summaries, category, mastery],
  );
  const edges: MapEdge[] = useMemo(
    () =>
      (concepts.data?.graph ?? []).filter(
        (e) => e.kind === 'prerequisite' || (e.kind === 'related' && showRelated) || (e.kind === 'alternative' && showAlt),
      ),
    [concepts.data, showRelated, showAlt],
  );

  const selectedId = sp.get('concept');
  const open = useCallback(
    (id: string) => navigate({ pathname: location.pathname, search: withConceptOverlay(location.search, id) }),
    [navigate, location.pathname, location.search],
  );
  const setView = (v: View) =>
    setSp(
      (prev) => {
        const n = new URLSearchParams(prev);
        if (v === 'map') n.delete('view');
        else n.set('view', v);
        return n;
      },
      { replace: true },
    );

  return (
    <div className="knowledge">
      <header className="knowledge-head">
        <GraduationCap size={20} aria-hidden style={{ color: 'var(--accent)' }} />
        <div className="grow">
          <h1>Knowledge atlas</h1>
          <p className="small muted" style={{ margin: 0 }}>
            The concepts and technologies this project actually uses, what they build on, and where you stand with each.
          </p>
        </div>
        <div className="ca-seg" role="group" aria-label="Knowledge view">
          <button type="button" aria-pressed={view === 'map'} onClick={() => setView('map')}>
            <Network size={14} aria-hidden /> Concept map
          </button>
          <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>
            <List size={14} aria-hidden /> List
          </button>
          <button type="button" aria-pressed={view === 'tech'} onClick={() => setView('tech')}>
            <Package size={14} aria-hidden /> Technologies
          </button>
        </div>
      </header>

      {view !== 'tech' ? (
        <div className="knowledge-filters" role="group" aria-label="Filters">
          <label className="field">
            Category
            <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="all">All categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {categoryLabel(c)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Progress
            <select className="select" value={mastery} onChange={(e) => setMastery(e.target.value as 'all' | MasteryState)}>
              <option value="all">Any state</option>
              {MASTERY_STATES.map((s) => (
                <option key={s} value={s}>
                  {MASTERY[s].label}
                </option>
              ))}
            </select>
          </label>
          <label className="check-inline">
            <input type="checkbox" checked={showPrereq} onChange={(e) => setShowPrereq(e.target.checked)} /> Show prerequisite concepts
          </label>
          {view === 'map' ? (
            <>
              <label className="check-inline">
                <input type="checkbox" checked={showRelated} onChange={(e) => setShowRelated(e.target.checked)} /> Related links
              </label>
              <label className="check-inline">
                <input type="checkbox" checked={showAlt} onChange={(e) => setShowAlt(e.target.checked)} /> Alternatives
              </label>
            </>
          ) : null}
          <span className="xs subtle" style={{ marginLeft: 'auto', alignSelf: 'center' }}>
            {visible.length} of {all.length} concepts
          </span>
        </div>
      ) : null}

      <div className="knowledge-body">
        {view === 'tech' ? (
          <div className="knowledge-scroll">
            {technologies.isPending ? (
              <LoadingState label="Loading technologies" />
            ) : technologies.isError ? (
              <ErrorState
                title="Technologies could not be loaded"
                message={errorMessage(technologies.error).message}
                recovery={errorMessage(technologies.error).recovery}
                onRetry={() => technologies.refetch()}
              />
            ) : (
              <TechnologiesPanel projectId={projectId} pinnedRev={pinnedRev} technologies={technologies.data.technologies} />
            )}
          </div>
        ) : concepts.isPending ? (
          <LoadingState label="Loading concepts" />
        ) : concepts.isError ? (
          <div className="knowledge-scroll">
            <ErrorState
              title="Concepts could not be loaded"
              message={errorMessage(concepts.error).message}
              recovery={errorMessage(concepts.error).recovery}
              onRetry={() => concepts.refetch()}
            />
          </div>
        ) : all.length === 0 ? (
          <div className="knowledge-scroll">
            <EmptyState title="No concepts detected" icon={<GraduationCap size={22} aria-hidden />}>
              The analysis did not link any library concepts to this project's source. You can still browse technologies.
            </EmptyState>
          </div>
        ) : visible.length === 0 ? (
          <div className="knowledge-scroll">
            <EmptyState title="Nothing matches these filters">Clear a filter to see more concepts.</EmptyState>
          </div>
        ) : view === 'map' ? (
          <ConceptMap concepts={visible} edges={edges} selectedId={selectedId} onOpen={open} />
        ) : (
          <div className="knowledge-scroll">
            <ConceptTable concepts={visible} summaries={summaries} graph={concepts.data.graph} onOpen={open} />
          </div>
        )}
      </div>
    </div>
  );
}

function ConceptTable({
  concepts,
  summaries,
  graph,
  onOpen,
}: {
  concepts: MapConcept[];
  summaries: Map<string, ProjectConceptsResponse['concepts'][number]>;
  graph: ProjectConceptsResponse['graph'];
  onOpen: (id: string) => void;
}) {
  const prereqCount = (id: string) => graph.filter((e) => e.kind === 'prerequisite' && e.to === id).length;
  const sorted = [...concepts].sort((a, b) => Number(b.inProject) - Number(a.inProject) || a.name.localeCompare(b.name));
  return (
    <table className="table">
      <caption className="sr-only">Concepts in this project with progress</caption>
      <thead>
        <tr>
          <th scope="col">Concept</th>
          <th scope="col">In this project</th>
          <th scope="col">Your progress</th>
          <th scope="col">Prerequisites</th>
        </tr>
      </thead>
      <tbody>
        {sorted.map((c) => {
          const row = summaries.get(c.id);
          const summary: ConceptSummary | undefined = row?.concept;
          return (
            <tr key={c.id}>
              <td style={{ minWidth: 200 }}>
                <button type="button" className="ca-linkbtn" style={{ fontWeight: 650 }} onClick={() => onOpen(c.id)}>
                  {c.name}
                </button>
                <div className="xs subtle">{c.category === 'prerequisite' ? 'Prerequisite' : categoryLabel(c.category)}</div>
                {summary?.summary ? <div className="small muted">{summary.summary}</div> : null}
              </td>
              <td className="small" style={{ maxWidth: 360 }}>
                {row?.instance ? row.instance.role : <span className="subtle">Not detected in analyzed source</span>}
              </td>
              <td>
                <MasteryBadge state={c.mastery} basis={c.basis} />
                {c.basis ? <div className="xs subtle">{c.basis}</div> : null}
              </td>
              <td className="small">{prereqCount(c.id) || '—'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
