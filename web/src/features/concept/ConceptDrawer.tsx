/**
 * Global concept drawer (BRD FR-10, FR-11, §5 step 7). Visible whenever the URL carries
 * ?concept=<id>; it overlays the current page so closing returns to the exact underlying
 * view (architecture node, flow step, code line ...). Prerequisites open INSIDE the drawer
 * on an internal trail with Back, guarded against loops and runaway recursion.
 *
 * General knowledge (curated, depth-specific) is kept visibly separate from what is true
 * "In this project" (evidence-backed instance). Opening a concept records it as explored
 * once - it never marks mastery.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useMatch, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  ChevronRight,
  CircleCheck,
  ExternalLink,
  FileCode2,
  GraduationCap,
  Library,
  Network,
  Scale,
  Signpost,
  UserCheck,
  X,
  Zap,
} from 'lucide-react';
import type {
  ConceptCategory,
  ConceptDetailResponse,
  ConceptSummary,
  Depth,
  MasteryRecord,
  ProgressResponse,
  ProgressUpdateRequest,
} from '@codeatlas/shared';
import { DEPTH_LABELS } from '@codeatlas/shared';
import { api, errorMessage, getJson, postJson } from '../../lib/api';
import { shortId, targetUrl, withConceptOverlay, withoutParam } from '../../lib/nav';
import { Badge, Button, DepthControl, ErrorState, Spinner } from '../../components/ui';
import { EvidenceBadge, SourceRefLink } from '../../components/Evidence';
import { Markdown } from '../../components/Markdown';
import { ExplainPanel } from '../ask/ExplainPanel';
import { CheckRunner } from '../learn/CheckRunner';
import { MasteryBadge, isKnown } from '../learn/mastery';
import { useConceptNames } from './links';
import './common.css';
import './concept.css';

/** Maximum depth of the prerequisite trail inside the drawer (prevents runaway recursion). */
const MAX_TRAIL = 8;
/** concepts already recorded as explored in this browser session (per project) */
const exploredThisSession = new Set<string>();

const CATEGORY_LABELS: Record<ConceptCategory, string> = {
  language: 'Language',
  web: 'Web',
  backend: 'Backend',
  frontend: 'Frontend',
  data: 'Data',
  database: 'Database',
  'ai-ml': 'AI / ML',
  statistics: 'Statistics',
  'distributed-systems': 'Distributed systems',
  devops: 'DevOps',
  security: 'Security',
  testing: 'Testing',
  'programming-fundamentals': 'Programming fundamentals',
  math: 'Math',
  architecture: 'Architecture',
};

export function categoryLabel(c: string): string {
  return CATEGORY_LABELS[c as ConceptCategory] ?? c;
}

const DECIDED_BY: Record<ConceptDetailResponse['effectiveDepth']['decidedBy'], string> = {
  'concept-override': 'your setting for this concept',
  'project-override': 'your setting for this project',
  'domain-override': 'your setting for this topic area',
  global: 'your global profile depth',
};

function parseDepth(v: string | null): Depth | null {
  if (v === null || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 5 ? (n as Depth) : null;
}

export function ConceptDrawer() {
  const location = useLocation();
  const sp = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const conceptId = sp.get('concept');
  const match = useMatch('/p/:projectId/*');
  const projectId = match?.params.projectId ?? null;
  if (!conceptId) return null;
  return <ConceptDrawerPanel key={`${projectId}|${conceptId}`} rootId={conceptId} projectId={projectId} rev={sp.get('rev') ?? 'active'} />;
}

function ConceptDrawerPanel({ rootId, projectId, rev }: { rootId: string; projectId: string | null; rev: string }) {
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [trail, setTrail] = useState<string[]>([rootId]);
  const [notice, setNotice] = useState('');
  const [depthById, setDepthById] = useState<Record<string, Depth>>({});
  const headingRef = useRef<HTMLHeadingElement>(null);
  const humanizeId = useConceptNames();
  const currentId = trail[trail.length - 1];
  const isRoot = trail.length === 1;

  const q = useQuery({
    queryKey: ['concept', currentId, projectId ?? '', rev],
    queryFn: ({ signal }) => getJson<ConceptDetailResponse>(api.concept(currentId, projectId ?? undefined, rev), signal),
  });
  const progress = useQuery({
    queryKey: ['project', projectId ?? '', 'progress'],
    queryFn: ({ signal }) => getJson<ProgressResponse>(api.progress(projectId ?? ''), signal),
    enabled: Boolean(projectId),
  });
  const masteryById = useMemo(() => new Map((progress.data?.mastery ?? []).map((m) => [m.subjectId, m])), [progress.data]);

  const detail = q.data;
  const urlDepth = parseDepth(new URLSearchParams(location.search).get('cdepth'));
  const defaultDepth = detail?.effectiveDepth.depth ?? 1;
  const depth: Depth = (isRoot ? urlDepth : depthById[currentId]) ?? defaultDepth;
  const setDepth = (d: Depth) => {
    if (isRoot) navigate({ pathname: location.pathname, search: withConceptOverlay(location.search, rootId, d) }, { replace: true });
    else setDepthById((m) => ({ ...m, [currentId]: d }));
  };

  // focus management: remember the opener, focus the drawer heading, restore on close
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    headingRef.current?.focus();
    return () => {
      if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    if (trail.length > 1) headingRef.current?.focus();
  }, [trail.length, currentId]);

  // record "explored" once per concept per session (never mastery)
  useEffect(() => {
    if (!projectId || !detail) return;
    const key = `${projectId}|${currentId}`;
    if (exploredThisSession.has(key)) return;
    exploredThisSession.add(key);
    postJson(api.progressSubject(projectId, currentId), { action: 'explored' } satisfies ProgressUpdateRequest)
      .then(() => {
        qc.invalidateQueries({ queryKey: ['project', projectId, 'progress'] });
        qc.invalidateQueries({ queryKey: ['concept', currentId] });
      })
      .catch(() => exploredThisSession.delete(key));
  }, [projectId, currentId, detail, qc]);

  const familiar = useMutation({
    mutationFn: () =>
      postJson<MasteryRecord>(api.progressSubject(projectId ?? '', currentId), { action: 'self-reported' } satisfies ProgressUpdateRequest),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['project', projectId, 'progress'] });
      qc.invalidateQueries({ queryKey: ['concept', currentId] });
      qc.invalidateQueries({ predicate: (x) => x.queryKey[0] === 'rev' && x.queryKey[1] === projectId && x.queryKey[3] === 'concepts' });
    },
  });

  const close = () => navigate({ pathname: location.pathname, search: withoutParam(location.search, 'concept', 'cdepth') });

  const openInDrawer = (id: string) => {
    const at = trail.indexOf(id);
    if (at >= 0) {
      setTrail(trail.slice(0, at + 1));
      setNotice(`${humanizeId(id)} is already in your trail — went back to it instead of opening it again.`);
      return;
    }
    if (trail.length >= MAX_TRAIL) {
      setNotice(`Trail limit reached (${MAX_TRAIL} concepts deep). Go back a step before opening more prerequisites.`);
      return;
    }
    setNotice('');
    setTrail([...trail, id]);
  };
  const back = () => {
    setNotice('');
    setTrail(trail.slice(0, -1));
  };

  const concept = detail?.concept;
  const availableDepths = concept
    ? (Object.keys(concept.depths)
        .map(Number)
        .sort((a, b) => a - b) as Depth[])
    : [];
  const maxMeaningful = availableDepths.length ? availableDepths[availableDepths.length - 1] : undefined;
  const depthText = concept?.depths[depth];
  const mastery = detail?.mastery ?? masteryById.get(currentId) ?? null;
  const altIds = new Set(concept?.alternatives ?? []);
  const related = (detail?.related ?? []).filter((r) => !altIds.has(r.id));
  const altSummaries = (concept?.alternatives ?? []).map(
    (id) =>
      detail?.related.find((r) => r.id === id) ??
      ({ id, name: humanizeId(id), category: 'architecture', summary: '', prerequisites: [] } as ConceptSummary),
  );
  const headingText = concept?.name ?? humanizeId(currentId);

  return (
    <aside
      className="drawer concept-drawer"
      role="dialog"
      aria-modal="false"
      aria-labelledby="concept-drawer-title"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.preventDefault();
          close();
        }
      }}
    >
      <div className="drawer-header">
        {!isRoot ? (
          <Button size="sm" variant="ghost" onClick={back} aria-label={`Back to ${humanizeId(trail[trail.length - 2])}`}>
            <ArrowLeft size={14} aria-hidden /> Back
          </Button>
        ) : (
          <span className="concept-drawer-kicker">
            <GraduationCap size={14} aria-hidden /> Concept
          </span>
        )}
        <span className="grow" />
        <Button size="sm" variant="ghost" icon onClick={close} aria-label="Close concept panel (Escape)" title="Close (Esc)">
          <X size={16} aria-hidden />
        </Button>
      </div>

      <div className="drawer-body concept-body">
        {trail.length > 1 ? (
          <nav className="concept-trail" aria-label="Prerequisite trail">
            {trail.map((id, i) => (
              <span key={id} className="row" style={{ gap: 2 }}>
                {i > 0 ? <ChevronRight size={12} aria-hidden className="subtle" /> : null}
                {i < trail.length - 1 ? (
                  <button type="button" className="ca-linkbtn xs" onClick={() => setTrail(trail.slice(0, i + 1))}>
                    {humanizeId(id)}
                  </button>
                ) : (
                  <span className="xs" aria-current="location">
                    {headingText}
                  </span>
                )}
              </span>
            ))}
          </nav>
        ) : null}
        {notice ? (
          <p className="concept-notice xs" role="status">
            {notice}
          </p>
        ) : null}

        <h2 id="concept-drawer-title" ref={headingRef} tabIndex={-1} className="concept-title">
          {headingText}
        </h2>

        {q.isPending ? (
          <Spinner label="Loading concept" />
        ) : q.isError ? (
          <ErrorState
            title="This concept could not be loaded"
            message={errorMessage(q.error).message}
            recovery={
              errorMessage(q.error).recovery ?? 'Check that the server is running, then retry. You can close this panel to return to where you were.'
            }
            onRetry={() => q.refetch()}
          />
        ) : concept && detail ? (
          <>
            <div className="row wrap" style={{ gap: 6, marginBottom: 8 }}>
              <Badge>{categoryLabel(concept.category)}</Badge>
              <Badge title={concept.source === 'curated' ? 'Written and reviewed for the CodeAtlas concept library' : 'Generated by an AI model'}>
                {concept.source === 'curated' ? 'Curated library' : 'AI-generated'}
              </Badge>
              {concept.aliases.length ? <span className="xs subtle">also: {concept.aliases.join(', ')}</span> : null}
            </div>
            <p className="concept-summary">{concept.summary}</p>

            {projectId ? (
              <div className="concept-mastery">
                <MasteryBadge state={mastery?.state ?? 'not-explored'} basis={mastery?.basis} />
                <span className="xs subtle grow">{mastery?.basis ?? 'No progress recorded yet.'}</span>
                {!isKnown(mastery?.state) ? (
                  <Button
                    size="sm"
                    onClick={() => familiar.mutate()}
                    loading={familiar.isPending}
                    title="Records self-reported familiarity — not verified mastery"
                  >
                    <UserCheck size={13} aria-hidden /> I'm already familiar
                  </Button>
                ) : null}
              </div>
            ) : null}
            {familiar.isError ? (
              <p className="xs" style={{ color: 'var(--danger)' }}>
                Could not save: {errorMessage(familiar.error).message}
              </p>
            ) : null}
            {familiar.isSuccess ? (
              <p className="xs subtle" role="status">
                Saved as self-reported familiarity. Practice checks below can confirm it.
              </p>
            ) : null}

            <div className="concept-depth">
              <DepthControl value={depth} onChange={setDepth} maxMeaningful={maxMeaningful} label="Depth" />
              <div className="xs subtle">
                {DEPTH_LABELS[depth]} · Default {DEPTH_LABELS[defaultDepth].split(' ')[0]} from {DECIDED_BY[detail.effectiveDepth.decidedBy]}
                {depth !== defaultDepth ? (
                  <>
                    {' '}
                    ·{' '}
                    <button type="button" className="ca-linkbtn" onClick={() => setDepth(defaultDepth)}>
                      reset to default
                    </button>
                  </>
                ) : null}
              </div>
            </div>

            <section className="concept-section general" aria-labelledby="cd-general">
              <h3 id="cd-general" className="ca-block-title">
                <BookOpen size={13} aria-hidden /> General knowledge · {DEPTH_LABELS[depth]}
              </h3>
              {depthText ? (
                <Markdown>{depthText}</Markdown>
              ) : (
                <div className="callout info small">
                  <strong>{DEPTH_LABELS[depth]} is not meaningful for this concept.</strong>{' '}
                  {concept.depthNotes?.[depth] ?? 'A deeper or shallower level covers it fully.'}
                  {availableDepths.length ? (
                    <div className="ca-chips" style={{ marginTop: 6 }}>
                      <span className="xs subtle">Available:</span>
                      {availableDepths.map((d) => (
                        <button key={d} type="button" className="ca-chip" onClick={() => setDepth(d)}>
                          {DEPTH_LABELS[d]}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              )}
            </section>

            <section className="concept-section project" aria-labelledby="cd-project">
              <h3 id="cd-project" className="ca-block-title">
                <FileCode2 size={13} aria-hidden /> In this project
              </h3>
              {!projectId ? (
                <p className="small muted">Open a project to see whether and how this concept is used there.</p>
              ) : detail.instance ? (
                <>
                  <div className="row wrap" style={{ gap: 6, marginBottom: 6 }}>
                    <EvidenceBadge status={detail.instance.evidence.status} />
                    <span className="xs subtle">via {detail.instance.evidence.method}</span>
                  </div>
                  <Markdown>{detail.instance.role}</Markdown>
                  {detail.instance.evidence.rationale ? <p className="small muted">{detail.instance.evidence.rationale}</p> : null}
                  {detail.instance.refs.length ? (
                    <div className="ca-chips" style={{ marginTop: 6 }}>
                      {detail.instance.refs.slice(0, 8).map((r, i) => (
                        <SourceRefLink key={i} sref={r} projectId={projectId} />
                      ))}
                      {detail.instance.refs.length > 8 ? <span className="xs subtle">+{detail.instance.refs.length - 8} more</span> : null}
                    </div>
                  ) : null}
                  {detail.instance.nodeIds.length ? (
                    <div className="ca-chips" style={{ marginTop: 8 }}>
                      <span className="xs subtle">Where:</span>
                      {detail.instance.nodeIds.map((n) => (
                        <Link key={n} className="ca-chip" to={targetUrl(projectId, { type: 'node', nodeId: n }, rev === 'active' ? null : rev)}>
                          <Network size={12} aria-hidden /> {shortId(n)}
                        </Link>
                      ))}
                    </div>
                  ) : null}
                </>
              ) : (
                <p className="small muted">
                  Not used in this project's analyzed source. What you read above is general knowledge — it may still matter as a prerequisite.
                </p>
              )}
            </section>

            {projectId ? (
              <ExplainPanel
                projectId={projectId}
                rev={rev}
                subject={{ type: 'concept', conceptId: currentId }}
                variants={['simpler', 'deeper', 'formal', 'concrete', 'shorter']}
                title="Explain in context"
                depth={depth}
                onDepthChange={setDepth}
                hideDepth
                startLabel="Explain this concept for this project"
              />
            ) : null}

            <ConceptList
              title="Prerequisites"
              icon={<Signpost size={13} aria-hidden />}
              items={detail.prerequisites}
              onOpen={openInDrawer}
              masteryById={masteryById}
              empty="No prerequisites — this is a good starting point."
              hint="Already know one? You can skip it."
              showMastery={Boolean(projectId)}
            />
            <ConceptList
              title="Builds toward"
              icon={<Zap size={13} aria-hidden />}
              items={detail.dependents}
              onOpen={openInDrawer}
              masteryById={masteryById}
              showMastery={Boolean(projectId)}
            />
            <ConceptList title="Related" icon={<Network size={13} aria-hidden />} items={related} onOpen={openInDrawer} masteryById={masteryById} />
            <ConceptList
              title="Alternatives"
              icon={<Scale size={13} aria-hidden />}
              items={altSummaries}
              onOpen={openInDrawer}
              masteryById={masteryById}
            />

            <TextList title="Common misconceptions" icon={<AlertTriangle size={13} aria-hidden />} items={concept.misconceptions} />
            <TextList title="Trade-offs" icon={<Scale size={13} aria-hidden />} items={concept.tradeoffs} />
            <TextList title="Failure modes" icon={<AlertTriangle size={13} aria-hidden />} items={concept.failureModes} />

            <section className="concept-section" aria-labelledby="cd-practice">
              <h3 id="cd-practice" className="ca-block-title">
                <CircleCheck size={13} aria-hidden /> Practice
              </h3>
              {!projectId ? (
                <p className="small muted">Open a project to practise and record progress.</p>
              ) : detail.checks.length ? (
                <div className="col" style={{ gap: 12 }}>
                  {detail.checks.map((c, i) => (
                    <CheckRunner key={c.id} check={c} projectId={projectId} rev={rev} index={i} />
                  ))}
                </div>
              ) : (
                <p className="small muted">No practice checks for this concept yet.</p>
              )}
            </section>

            <section className="concept-section" aria-labelledby="cd-refs">
              <h3 id="cd-refs" className="ca-block-title">
                <Library size={13} aria-hidden /> References
              </h3>
              {concept.references.filter((r) => /^https?:\/\//i.test(r.url)).length ? (
                <ul className="ca-list">
                  {concept.references
                    .filter((r) => /^https?:\/\//i.test(r.url))
                    .map((r) => (
                      <li key={r.url} className="row" style={{ gap: 6, alignItems: 'baseline' }}>
                        <Badge tone={r.kind === 'official' ? 'ok' : undefined}>{r.kind === 'official' ? 'Official docs' : 'Reference'}</Badge>
                        <a href={r.url} target="_blank" rel="noopener noreferrer nofollow" className="small">
                          {r.title}
                          <ExternalLink size={11} aria-hidden style={{ marginLeft: 3 }} />
                          <span className="sr-only"> (opens in a new tab)</span>
                        </a>
                      </li>
                    ))}
                </ul>
              ) : (
                <p className="small muted">No external references are listed for this concept.</p>
              )}
              <p className="xs subtle" style={{ marginTop: 6 }}>
                External links open in a new tab; CodeAtlas does not verify their current content.
              </p>
            </section>
          </>
        ) : null}
      </div>
    </aside>
  );
}

function ConceptList({
  title,
  icon,
  items,
  onOpen,
  masteryById,
  empty,
  hint,
  showMastery,
}: {
  title: string;
  icon: ReactNode;
  items: ConceptSummary[];
  onOpen: (id: string) => void;
  masteryById: Map<string, MasteryRecord>;
  empty?: string;
  hint?: string;
  showMastery?: boolean;
}) {
  if (!items.length && !empty) return null;
  return (
    <section className="concept-section">
      <h3 className="ca-block-title">
        {icon} {title}
      </h3>
      {items.length ? (
        <>
          {hint ? (
            <p className="xs subtle" style={{ margin: '0 0 6px' }}>
              {hint}
            </p>
          ) : null}
          <ul className="ca-list concept-links">
            {items.map((c) => {
              const m = masteryById.get(c.id);
              const known = isKnown(m?.state);
              return (
                <li key={c.id}>
                  <button type="button" className="concept-link" onClick={() => onOpen(c.id)}>
                    <span className="grow">
                      <span className="concept-link-name">{c.name}</span>
                      {c.summary ? <span className="concept-link-summary">{c.summary}</span> : null}
                    </span>
                    {showMastery ? <MasteryBadge state={m?.state ?? 'not-explored'} basis={m?.basis} compact /> : null}
                    {showMastery && known ? (
                      <Badge tone="ok" title="You can skip this prerequisite">
                        <CircleCheck size={11} aria-hidden /> Known
                      </Badge>
                    ) : null}
                    <ChevronRight size={14} aria-hidden className="subtle" />
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p className="small muted">{empty}</p>
      )}
    </section>
  );
}

function TextList({ title, icon, items }: { title: string; icon: ReactNode; items: string[] }) {
  if (!items.length) return null;
  return (
    <section className="concept-section">
      <h3 className="ca-block-title">
        {icon} {title}
      </h3>
      <ul className="ca-bullets">
        {items.map((t, i) => (
          <li key={i}>{t}</li>
        ))}
      </ul>
    </section>
  );
}
