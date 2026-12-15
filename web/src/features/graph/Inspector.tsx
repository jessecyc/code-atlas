/**
 * Right-hand inspector (BRD FR-08): node card with the ten progressively expandable sections, edge
 * card (source -> target, semantics, evidence, underlying references, flows), aggregated-edge card,
 * and an idle panel (map summary + lens payload) when nothing is selected.
 * Sections with no evidence show the server's unavailable / not-applicable reason - never filler.
 */
import { useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useMutation, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import {
  ArrowRight,
  BookOpen,
  Bookmark as BookmarkIcon,
  BookmarkCheck,
  ChevronDown,
  ChevronRight,
  Code2,
  Crosshair,
  ExternalLink,
  Highlighter,
  Maximize2,
  MessageCircleQuestion,
  MousePointerClick,
  Shield,
  Workflow,
} from 'lucide-react';
import type {
  ArchEdge,
  ArchNode,
  AskScope,
  Bookmark,
  BookmarkCreate,
  EdgeDetailResponse,
  FlowSummary,
  InspectorSection,
  LensResponse,
  NavTarget,
  NodeDetailResponse,
} from '@codeatlas/shared';
import { api, errorMessage, postJson } from '../../lib/api';
import { shortId, targetUrl, withConceptOverlay, withoutParam } from '../../lib/nav';
import { useUi } from '../../state/ui';
import { Badge, Callout, ErrorState, Spinner } from '../../components/ui';
import { ClaimBlock, EvidenceBadge, EvidenceSummary, SourceRefLink } from '../../components/Evidence';
import { Markdown } from '../../components/Markdown';
import { defangLinks } from './safeText';
import { AliasActions, AliasEditor, AliasedName, AliasMarker, aliasLabel, displayName, useAliasMap } from './aliases';
import { ExplainBox } from './ExplainBox';
import { LensPanel } from './LensPanel';
import { edgeMeta, EVIDENCE_LABEL, kindMeta, LAYER_LABEL, LEVEL_LABEL } from './meta';
import { isExternalNode } from './model';
import type { GraphData, VisibleEdge, VisibleGraph } from './types';

// ---------------------------------------------------------------------------
// shared bits
// ---------------------------------------------------------------------------

export interface InspectorNav {
  projectId: string;
  rev: string;
  pinnedRev: string | null;
  onSelectNode: (id: string) => void;
  onSelectEdge: (id: string) => void;
  activeFlow: string | null;
  onToggleFlow: (id: string) => void;
}

function Disclosure({
  id,
  title,
  defaultOpen,
  status,
  count,
  children,
}: {
  id: string;
  title: string;
  defaultOpen?: boolean;
  status?: InspectorSection['status'];
  count?: number;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(Boolean(defaultOpen));
  return (
    <section className={`ax-disc ${open ? 'is-open' : ''}`}>
      <h3 className="ax-disc__h">
        <button type="button" className="ax-disc__btn" aria-expanded={open} aria-controls={`${id}-panel`} id={`${id}-btn`} onClick={() => setOpen(!open)}>
          {open ? <ChevronDown size={15} aria-hidden /> : <ChevronRight size={15} aria-hidden />}
          <span className="grow">{title}</span>
          {status === 'unavailable' ? <span className="ax-disc__status">unavailable</span> : null}
          {status === 'not-applicable' ? <span className="ax-disc__status">not applicable</span> : null}
          {count !== undefined && count > 0 ? <span className="ax-nav__count">{count}</span> : null}
        </button>
      </h3>
      {open ? (
        <div id={`${id}-panel`} role="region" aria-labelledby={`${id}-btn`} className="ax-disc__panel">
          {children}
        </div>
      ) : null}
    </section>
  );
}

function FlowRows({ flows, nav }: { flows: FlowSummary[]; nav: InspectorNav }) {
  return (
    <ul className="ax-list">
      {flows.map((f) => {
        const on = nav.activeFlow === f.id;
        return (
          <li key={f.id} className="ax-list__row">
            <Workflow size={13} aria-hidden />
            <span className="grow truncate small" title={f.technicalName}>
              {f.name} {f.status === 'partial' ? <Badge tone="warn">partial</Badge> : null}
            </span>
            <button type="button" className="btn sm ghost" aria-pressed={on} onClick={() => nav.onToggleFlow(f.id)} title={on ? 'Remove flow highlight' : 'Highlight on the map'}>
              <Highlighter size={12} aria-hidden />
              <span className="sr-only">{on ? `Remove highlight of ${f.name}` : `Highlight ${f.name} on the map`}</span>
            </button>
            <Link className="btn sm ghost" to={targetUrl(nav.projectId, { type: 'flow', flowId: f.id }, nav.pinnedRev)} title="Open in the Flow lab">
              <ExternalLink size={12} aria-hidden />
              <span className="sr-only">Open {f.name} in the Flow lab</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function RelationList({ title, items, nav, direction }: { title: string; items: { edge: ArchEdge; node: ArchNode }[]; nav: InspectorNav; direction: 'in' | 'out' }) {
  const aliases = useAliasMap();
  if (!items.length) return <p className="small muted">{title}: none known from the analysis.</p>;
  return (
    <div>
      <div className="ax-mini-title">
        {title} ({items.length})
      </div>
      <ul className="ax-list">
        {items.map(({ edge, node }) => {
          const { Icon } = kindMeta(node.kind);
          return (
            <li key={edge.id} className="ax-list__row">
              <button type="button" className="ax-linkbtn small" onClick={() => nav.onSelectEdge(edge.id)} title="Inspect this relationship">
                {direction === 'in' ? `${edgeMeta(edge.kind).label} ←` : `${edgeMeta(edge.kind).label} →`}
              </button>
              <Icon size={13} aria-hidden />
              <button type="button" className="ax-linkbtn small grow truncate" onClick={() => nav.onSelectNode(node.id)} title={`Select ${aliasLabel(node, aliases)}`}>
                <AliasedName node={node} aliases={aliases} />
              </button>
              {edge.evidence.status !== 'source-confirmed' ? <EvidenceBadge status={edge.evidence.status} compact /> : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ConceptChips({ ids, names }: { ids: string[]; names?: Map<string, string> }) {
  const location = useLocation();
  if (!ids.length) return null;
  return (
    <div className="row wrap" style={{ gap: 6 }}>
      {ids.map((c) => (
        <Link key={c} className="ax-chip" to={{ search: withConceptOverlay(location.search, c) }} title="Open the concept without leaving this view">
          <BookOpen size={12} aria-hidden /> {names?.get(c) ?? shortId(c).replace(/-/g, ' ')}
        </Link>
      ))}
    </div>
  );
}

function codeTarget(n: ArchNode, d?: NodeDetailResponse): NavTarget | null {
  const usable = n.evidence.refs.filter((r) => r.status !== 'unavailable' && r.status !== 'stale');
  const ref = usable.find((r) => r.kind === 'code' && r.startLine) ?? usable.find((r) => r.kind === 'code') ?? usable[0];
  if (ref) return { type: 'code', path: ref.path, startLine: ref.startLine, endLine: ref.endLine };
  const sym = d?.symbols[0];
  if (sym) return { type: 'code', path: sym.path, startLine: sym.startLine, endLine: sym.endLine };
  const ep = d?.entryPoints[0];
  if (ep) return { type: 'code', path: ep.ref.path, startLine: ep.ref.startLine, endLine: ep.ref.endLine };
  if (n.files[0]) return { type: 'code', path: n.files[0] };
  if (n.kind === 'file') return { type: 'code', path: n.id.replace(/^file:/, '') };
  return null;
}

function useBookmark(projectId: string) {
  const qc = useQueryClient();
  const location = useLocation();
  return useMutation({
    mutationFn: (b: { label: string; target: NavTarget }) =>
      postJson<Bookmark>(api.bookmarks(projectId), {
        label: b.label,
        target: b.target,
        url: `${location.pathname}${withoutParam(location.search, 'concept', 'cdepth', 'ask')}`,
      } satisfies BookmarkCreate),
    onSuccess: () => qc.invalidateQueries({ predicate: (q) => q.queryKey.includes('bookmarks') }),
  });
}

function AskButton({ scope, label }: { scope: AskScope; label: string }) {
  return (
    <button
      type="button"
      className="btn sm"
      onClick={() => {
        const ui = useUi.getState();
        ui.setAskScope(scope, label);
        ui.setAskOpen(true);
      }}
    >
      <MessageCircleQuestion size={13} aria-hidden /> Ask about this
    </button>
  );
}

function BookmarkButton({ projectId, label, target }: { projectId: string; label: string; target: NavTarget }) {
  const m = useBookmark(projectId);
  return (
    <>
      <button type="button" className="btn sm" onClick={() => m.mutate({ label, target })} disabled={m.isPending || m.isSuccess} aria-live="polite">
        {m.isSuccess ? <BookmarkCheck size={13} aria-hidden /> : <BookmarkIcon size={13} aria-hidden />}
        {m.isSuccess ? 'Bookmarked' : 'Bookmark'}
      </button>
      {m.isError ? (
        <span className="xs" role="alert" style={{ color: 'var(--danger)' }}>
          Bookmark failed: {errorMessage(m.error).message}
        </span>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// Node inspector
// ---------------------------------------------------------------------------

const SECTION_DEFS: { key: InspectorSection['key']; title: string; open?: boolean }[] = [
  { key: 'what', title: 'What is it?', open: true },
  { key: 'why', title: 'Why does it exist?' },
  { key: 'where', title: 'Where does it live?', open: true },
  { key: 'how', title: 'How does it work?' },
  { key: 'relationships', title: 'What uses it / what does it use?', open: true },
  { key: 'technologies', title: 'Which technologies and concepts does it use?' },
  { key: 'risks', title: 'What could go wrong?' },
  { key: 'change-impact', title: 'What if we change or remove it?' },
  { key: 'verify', title: 'How do I verify it?' },
  { key: 'learn-next', title: 'What should I learn next?' },
];

function SectionClaims({ section, projectId }: { section: InspectorSection | undefined; projectId: string }) {
  if (!section) return null;
  if (section.status !== 'available') {
    return (
      <p className="ax-unavailable small">
        <strong>{section.status === 'unavailable' ? 'Not available:' : 'Not applicable:'}</strong>{' '}
        {section.reason ?? (section.status === 'unavailable' ? 'There is not enough evidence in this snapshot.' : 'This does not apply to this part of the system.')}
      </p>
    );
  }
  return (
    <>
      {section.blocks.map((b, i) => (
        // section text can quote repository content (documented claims): links are shown, never clickable
        <ClaimBlock key={i} block={{ ...b, text: defangLinks(b.text) }} projectId={projectId} />
      ))}
    </>
  );
}

const MAX_LIST = 12;

function FileList({ files, projectId, pinnedRev }: { files: string[]; projectId: string; pinnedRev: string | null }) {
  const [all, setAll] = useState(false);
  if (!files.length) return null;
  const shown = all ? files : files.slice(0, MAX_LIST);
  return (
    <div>
      <div className="ax-mini-title">Files ({files.length})</div>
      <ul className="ax-list">
        {shown.map((f) => (
          <li key={f} className="ax-list__row">
            <Code2 size={12} aria-hidden />
            <Link className="mono xs truncate" to={targetUrl(projectId, { type: 'code', path: f }, pinnedRev)}>
              {f}
            </Link>
          </li>
        ))}
      </ul>
      {files.length > MAX_LIST ? (
        <button type="button" className="btn sm ghost" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${files.length} files`}
        </button>
      ) : null}
    </div>
  );
}

export function NodeInspector({
  nav,
  nodeId,
  detail,
  fallback,
  data,
  vg,
  onExpandOnMap,
  onFocusNeighbors,
}: {
  nav: InspectorNav;
  nodeId: string;
  detail: UseQueryResult<NodeDetailResponse>;
  fallback: ArchNode | undefined;
  data: GraphData | null;
  vg: VisibleGraph | null;
  onExpandOnMap: (id: string) => void;
  onFocusNeighbors: () => void;
}) {
  const d = detail.data;
  const n = d?.node ?? fallback;
  const { projectId, pinnedRev } = nav;
  const aliases = useAliasMap();
  const [editingAlias, setEditingAlias] = useState(false);
  const [aliasStatus, setAliasStatus] = useState('');
  if (!n) {
    if (detail.isError) {
      const e = errorMessage(detail.error);
      return (
        <div className="ax-insp__pad">
          <ErrorState title="Couldn’t load this item" message={e.message} recovery={e.recovery ?? 'It may not exist in this revision. Return to the whole system and pick another item.'} onRetry={() => void detail.refetch()} />
        </div>
      );
    }
    return (
      <div className="ax-insp__pad">
        <Spinner label="Loading details" />
      </div>
    );
  }
  const { label: kindLabel, Icon } = kindMeta(n.kind);
  const code = codeTarget(n, d);
  const flows = d?.flows ?? [];
  const sections = new Map((d?.sections ?? []).map((s) => [s.key, s] as const));
  const visible = vg?.byId.get(n.id);
  const drawnAs = vg?.nodeToVisible.get(n.id);
  const conceptNames = new Map((d?.concepts ?? []).map((c) => [c.id, c.name] as const));
  const conceptIds = d?.concepts.map((c) => c.id) ?? n.concepts;
  const alias = aliases.get(n.id);

  const extras: Partial<Record<InspectorSection['key'], ReactNode>> = {
    what: (
      <>
        {n.summary ? (
          <div className="ax-fact">
            <div className="ax-mini-title">Role (from static analysis)</div>
            <p className="small" style={{ margin: 0 }}>
              {n.summary}
            </p>
          </div>
        ) : null}
        {/* repository text (leading comment / README): untrusted, so links are shown but not clickable */}
        {n.documented ? <ClaimBlock block={{ type: 'documented', text: defangLinks(n.documented.text), refs: [n.documented.ref] }} projectId={projectId} /> : null}
        {n.aiSummary ? (
          <div className="ax-fact ax-fact--ai">
            <div className="ax-mini-title">AI summary ({n.aiSummary.model}) — does not change the evidence status</div>
            <Markdown>{defangLinks(n.aiSummary.text)}</Markdown>
            <div className="row wrap" style={{ gap: 6 }}>
              {n.aiSummary.refs.map((r, i) => (
                <SourceRefLink key={i} sref={r} projectId={projectId} />
              ))}
            </div>
          </div>
        ) : null}
      </>
    ),
    where: (
      <>
        {d?.parent ? (
          <p className="small" style={{ margin: 0 }}>
            Part of{' '}
            <button type="button" className="ax-linkbtn" onClick={() => nav.onSelectNode(d.parent!.id)}>
              <AliasedName node={d.parent} aliases={aliases} />
            </button>{' '}
            <span className="subtle">({kindMeta(d.parent.kind).label})</span>
          </p>
        ) : null}
        {d?.children.length ? (
          <div>
            <div className="ax-mini-title">Contains ({d.children.length})</div>
            <ul className="ax-list">
              {d.children.slice(0, 40).map((c) => {
                const K = kindMeta(c.kind);
                return (
                  <li key={c.id} className="ax-list__row">
                    <K.Icon size={12} aria-hidden />
                    <button type="button" className="ax-linkbtn small truncate" onClick={() => nav.onSelectNode(c.id)}>
                      <AliasedName node={c} aliases={aliases} />
                    </button>
                    <span className="xs subtle">{K.label}</span>
                  </li>
                );
              })}
            </ul>
            {d.children.length > 40 ? <p className="xs subtle">+{d.children.length - 40} more — use the navigator to browse all.</p> : null}
          </div>
        ) : null}
        {n.kind !== 'file' && !d?.children.some((c) => c.kind === 'file') ? <FileList files={n.files} projectId={projectId} pinnedRev={pinnedRev} /> : null}
        {d?.symbols.length ? (
          <div>
            <div className="ax-mini-title">Symbols ({d.symbols.length})</div>
            <ul className="ax-list">
              {d.symbols.slice(0, 60).map((s) => (
                <li key={s.id} className="ax-list__row">
                  <span className="ax-symkind">{s.kind}</span>
                  <Link className="mono xs truncate" to={targetUrl(projectId, { type: 'code', path: s.path, startLine: s.startLine, endLine: s.endLine }, pinnedRev)} title={s.signature ?? s.qualifiedName}>
                    {s.qualifiedName}
                  </Link>
                  <span className="xs subtle">
                    L{s.startLine}
                    {s.exported ? ' · exported' : ''}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {d?.entryPoints.length ? (
          <div>
            <div className="ax-mini-title">Entry points ({d.entryPoints.length})</div>
            <ul className="ax-list">
              {d.entryPoints.map((ep) => (
                <li key={ep.id} className="ax-list__row">
                  <Badge>{ep.kind}</Badge>
                  <span className="small grow truncate">{ep.method ? `${ep.method} ${ep.route ?? ''}` : ep.name}</span>
                  <SourceRefLink sref={ep.ref} projectId={projectId} label="code" />
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </>
    ),
    relationships: d ? (
      <>
        <RelationList title="Used by (incoming)" items={d.incoming} nav={nav} direction="in" />
        <RelationList title="Uses (outgoing)" items={d.outgoing} nav={nav} direction="out" />
        {flows.length ? (
          <div>
            <div className="ax-mini-title">Participates in flows ({flows.length})</div>
            <FlowRows flows={flows} nav={nav} />
          </div>
        ) : (
          <p className="small muted">Not part of any discovered flow.</p>
        )}
      </>
    ) : null,
    technologies: d ? (
      <>
        {d.technologies.length ? (
          <ul className="ax-list">
            {d.technologies.map((t) => (
              <li key={t.id} className="ax-list__row" style={{ flexWrap: 'wrap' }}>
                <strong className="small">{t.name}</strong>
                {t.version ? <span className="xs mono subtle">{t.version}</span> : null}
                <span className="xs subtle">{t.category}</span>
                {t.declared ? <Badge>declared</Badge> : null}
                {t.used ? <Badge tone="ok">used in source</Badge> : <Badge tone="warn">not referenced in analyzed source</Badge>}
                {t.notes.map((note, i) => (
                  <span key={i} className="xs subtle" style={{ flexBasis: '100%' }}>
                    {note}
                  </span>
                ))}
              </li>
            ))}
          </ul>
        ) : (
          <p className="small muted">No technologies were linked to this part.</p>
        )}
        {conceptIds.length ? (
          <div>
            <div className="ax-mini-title">Concepts</div>
            <ConceptChips ids={conceptIds} names={conceptNames} />
          </div>
        ) : null}
      </>
    ) : null,
    'change-impact': d ? (
      d.impact.length ? (
        <div>
          <div className="ax-mini-title">Known dependents (may be affected)</div>
          <ul className="ax-list">
            {d.impact.map((i) => (
              <li key={i.nodeId} className="ax-list__row">
                <span className="ax-distance" title={`${i.distance} step(s) away`}>
                  {i.distance}
                </span>
                <button type="button" className="ax-linkbtn small grow truncate" onClick={() => nav.onSelectNode(i.nodeId)}>
                  <AliasedName node={{ id: i.nodeId, name: i.name }} aliases={aliases} />
                </button>
                <span className="xs subtle truncate" title={i.via}>
                  via {i.via}
                </span>
              </li>
            ))}
          </ul>
          <p className="xs subtle">Based on statically known relationships; dynamic or runtime-only dependents may be missing.</p>
        </div>
      ) : (
        <p className="small muted">No dependents are known from the analysis (dynamic usage may still exist).</p>
      )
    ) : null,
    verify: (() => {
      const tests = [...new Set([...(d?.tests ?? []), ...n.tests])];
      return tests.length ? (
        <div>
          <div className="ax-mini-title">Related tests</div>
          <ul className="ax-list">
            {tests.map((t) => (
              <li key={t} className="ax-list__row">
                <Code2 size={12} aria-hidden />
                <Link className="mono xs truncate" to={targetUrl(projectId, { type: 'code', path: t.replace(/^file:/, '') }, pinnedRev)}>
                  {t.replace(/^file:/, '')}
                </Link>
              </li>
            ))}
          </ul>
          <p className="xs subtle">CodeAtlas never runs imported tests or commands.</p>
        </div>
      ) : null;
    })(),
    'learn-next': d?.concepts.length ? (
      <div className="col" style={{ gap: 6 }}>
        {d.concepts.slice(0, 6).map((c) => (
          <div key={c.id} className="small">
            <ConceptChips ids={[c.id]} names={conceptNames} /> <span className="xs subtle">{c.summary}</span>
            {c.prerequisites.length ? (
              <div className="xs subtle" style={{ marginTop: 2 }}>
                Prerequisites: <ConceptChips ids={c.prerequisites} />
              </div>
            ) : null}
          </div>
        ))}
        <Link className="btn sm" to={`/p/${encodeURIComponent(projectId)}/learn`}>
          Practice in Learn
        </Link>
      </div>
    ) : null,
  };

  return (
    <article className="ax-card" aria-labelledby="ax-insp-title">
      <header className="ax-card__head">
        <div className="row" style={{ alignItems: 'flex-start', gap: 10 }}>
          <span className="ax-card__icon" style={{ color: `var(--layer-${n.layer})` }}>
            <Icon size={20} aria-hidden />
          </span>
          <div className="grow" style={{ minWidth: 0 }}>
            <h2 id="ax-insp-title" className="ax-card__title">
              {alias ? alias.alias : n.name}
              {alias ? <span className="sr-only"> (your alias for {n.name})</span> : null}
            </h2>
            {alias ? (
              <div className="ax-card__alias">
                <AliasMarker />
                <span className="xs muted">
                  Generated name: <strong>{n.name}</strong>
                </span>
              </div>
            ) : null}
            {alias?.note ? (
              <p className="xs subtle ax-card__alias-note" style={{ margin: '2px 0 0' }}>
                Your note: {alias.note}
              </p>
            ) : null}
            <div className="xs muted">
              {kindLabel} · {LEVEL_LABEL[n.level]} · {LAYER_LABEL[n.layer] ?? n.layer} layer
            </div>
          </div>
        </div>
        <div className="row wrap" style={{ gap: 6 }}>
          <EvidenceBadge status={n.evidence.status} />
          <Badge title="How sure the analysis is about this item (0-100%)">Confidence {Math.round(n.confidence * 100)}%</Badge>
          {isExternalNode(n) ? <Badge tone="info">External (black box)</Badge> : null}
          {data?.crossCutting.has(n.id) ? (
            <Badge>
              <Shield size={11} aria-hidden /> cross-cutting
            </Badge>
          ) : null}
          {detail.isFetching && !d ? <Spinner label="Loading details" /> : null}
        </div>
        {drawnAs && drawnAs !== n.id ? (
          <p className="xs subtle" style={{ margin: 0 }}>
            Shown on the map inside “{vg?.byId.get(drawnAs) ? displayName(vg.byId.get(drawnAs)!.node, aliases) : drawnAs}” at the current level.
          </p>
        ) : !drawnAs && vg ? (
          <p className="xs subtle" style={{ margin: 0 }}>
            Not drawn on the map with the current lens or filters.
          </p>
        ) : null}
        <div className="ax-card__actions">
          {code ? (
            <Link className="btn sm primary" to={targetUrl(projectId, code, pinnedRev)}>
              <Code2 size={13} aria-hidden /> Jump to code
            </Link>
          ) : (
            <span className="xs subtle">No source location recorded</span>
          )}
          {flows.length ? (
            <Link className="btn sm" to={targetUrl(projectId, { type: 'flow', flowId: flows[0].id }, pinnedRev)}>
              <Workflow size={13} aria-hidden /> Open in Flow lab
            </Link>
          ) : null}
          <AskButton scope={{ type: 'node', nodeId: n.id }} label={displayName(n, aliases)} />
          <BookmarkButton projectId={projectId} label={n.name} target={{ type: 'node', nodeId: n.id }} />
          {visible?.expandable && !visible.open ? (
            <button type="button" className="btn sm" onClick={() => onExpandOnMap(n.id)}>
              <Maximize2 size={13} aria-hidden /> Show inside
            </button>
          ) : null}
          <button type="button" className="btn sm" onClick={onFocusNeighbors} disabled={!drawnAs}>
            <Crosshair size={13} aria-hidden /> Focus neighbors
          </button>
          {!editingAlias ? (
            <AliasActions
              projectId={projectId}
              rev={nav.rev}
              node={n}
              current={alias}
              onEdit={() => {
                setAliasStatus('');
                setEditingAlias(true);
              }}
            />
          ) : null}
        </div>
        {editingAlias ? (
          <AliasEditor
            projectId={projectId}
            rev={nav.rev}
            node={n}
            current={alias}
            onDone={(r) => {
              setEditingAlias(false);
              setAliasStatus(r === 'saved' ? 'Alias saved. The generated name stays visible next to it.' : '');
            }}
          />
        ) : null}
        <div className="sr-only" role="status" aria-live="polite">
          {aliasStatus}
        </div>
        <details className="ax-evidence">
          <summary className="small">Evidence and provenance</summary>
          <EvidenceSummary evidence={n.evidence} projectId={projectId} max={8} />
        </details>
      </header>

      {detail.isError ? (
        <ErrorState title="Some details couldn’t be loaded" message={errorMessage(detail.error).message} recovery={errorMessage(detail.error).recovery} onRetry={() => void detail.refetch()} />
      ) : null}

      {/* first, not last: for newcomers this is the one part of the panel written in plain language */}
      <ExplainBox projectId={projectId} rev={nav.rev} pinnedRev={pinnedRev} subject={{ type: 'node', nodeId: n.id }} onJumpNode={nav.onSelectNode} />

      <div className="ax-card__sections">
        {SECTION_DEFS.map(({ key, title, open }) => {
          const s = sections.get(key);
          const extra = extras[key];
          const hasContent = Boolean(s) || Boolean(extra);
          return (
            <Disclosure key={key} id={`ax-sec-${key}`} title={s?.title || title} defaultOpen={open} status={s?.status}>
              <SectionClaims section={s} projectId={projectId} />
              {extra}
              {!hasContent ? (
                <p className="ax-unavailable small">{d ? 'Not available: the analysis produced no information for this section.' : 'Loading…'}</p>
              ) : null}
            </Disclosure>
          );
        })}
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Edge inspectors
// ---------------------------------------------------------------------------

export function EdgeInspector({ nav, edgeId, detail, fallback }: { nav: InspectorNav; edgeId: string; detail: UseQueryResult<EdgeDetailResponse>; fallback?: ArchEdge }) {
  const aliases = useAliasMap();
  const d = detail.data;
  const e = d?.edge ?? fallback;
  const { projectId, pinnedRev } = nav;
  if (!e) {
    if (detail.isError) {
      const er = errorMessage(detail.error);
      return (
        <div className="ax-insp__pad">
          <ErrorState title="Couldn’t load this relationship" message={er.message} recovery={er.recovery} onRetry={() => void detail.refetch()} />
        </div>
      );
    }
    return (
      <div className="ax-insp__pad">
        <Spinner label="Loading relationship" />
      </div>
    );
  }
  const meta = edgeMeta(e.kind);
  const sName = d?.source ? displayName(d.source, aliases) : (aliases.get(e.source)?.alias ?? shortId(e.source));
  const tName = d?.target ? displayName(d.target, aliases) : (aliases.get(e.target)?.alias ?? shortId(e.target));
  return (
    <article className="ax-card" aria-labelledby="ax-insp-title">
      <header className="ax-card__head">
        <div className="ax-mini-title">Relationship · {meta.label}</div>
        <h2 id="ax-insp-title" className="ax-card__title ax-edge-title">
          <button type="button" className="ax-linkbtn" onClick={() => nav.onSelectNode(e.source)}>
            {sName}
          </button>
          <ArrowRight size={16} aria-label={meta.verb} />
          <button type="button" className="ax-linkbtn" onClick={() => nav.onSelectNode(e.target)}>
            {tName}
          </button>
        </h2>
        <p className="small" style={{ margin: 0 }}>
          {sName} <strong>{meta.verb}</strong> {tName}
          {e.label && e.label !== e.kind ? ` — ${e.label}` : ''}
        </p>
        <div className="row wrap" style={{ gap: 6 }}>
          <EvidenceBadge status={e.evidence.status} />
          <Badge>Confidence {Math.round(e.confidence * 100)}%</Badge>
          {e.async ? <Badge tone="info">asynchronous</Badge> : <Badge>synchronous / unspecified</Badge>}
          {e.crossCutting ? <Badge>cross-cutting</Badge> : null}
          {e.aggregatedFrom ? <Badge title="This relationship summarises lower-level references">aggregates {e.aggregatedFrom} references</Badge> : null}
        </div>
        <div className="ax-card__actions">
          <AskButton scope={{ type: 'edge', edgeId: e.id }} label={`${sName} → ${tName}`} />
          <BookmarkButton projectId={projectId} label={`${sName} → ${tName}`} target={{ type: 'edge', edgeId: e.id }} />
        </div>
      </header>
      <div className="ax-card__sections">
        <Disclosure id="ax-edge-what" title="What crosses this boundary?" defaultOpen>
          {e.description ? <p className="small">{e.description}</p> : <p className="ax-unavailable small">Not available: no description could be derived from the source.</p>}
          <dl className="ax-dl">
            <dt>Direction</dt>
            <dd>
              {sName} → {tName}
            </dd>
            <dt>Protocol / call</dt>
            <dd>{e.protocol ?? <span className="subtle">unknown</span>}</dd>
            <dt>Data</dt>
            <dd>{e.data ?? <span className="subtle">not determinable from the snapshot</span>}</dd>
            <dt>Weight</dt>
            <dd>
              {e.weight} source reference{e.weight === 1 ? '' : 's'}
            </dd>
          </dl>
        </Disclosure>
        <Disclosure id="ax-edge-evidence" title="Evidence" defaultOpen>
          <EvidenceSummary evidence={e.evidence} projectId={projectId} max={8} />
        </Disclosure>
        <Disclosure id="ax-edge-underlying" title="Underlying references" defaultOpen count={d?.underlying.length}>
          {detail.isPending ? <Spinner label="Loading references" /> : null}
          {d?.underlying.length ? (
            <ul className="ax-list">
              {d.underlying.map((u, i) => (
                <li key={i} className="ax-list__item">
                  <span className="small">{u.description}</span>
                  <SourceRefLink sref={u.ref} projectId={projectId} />
                </li>
              ))}
            </ul>
          ) : d ? (
            <p className="small muted">No lower-level references were recorded.</p>
          ) : null}
        </Disclosure>
        <Disclosure id="ax-edge-flows" title="Participating flows" defaultOpen count={d?.flows.length}>
          {d?.flows.length ? <FlowRows flows={d.flows} nav={nav} /> : d ? <p className="small muted">Not part of any discovered flow.</p> : null}
        </Disclosure>
      </div>
      <ExplainBox projectId={projectId} rev={nav.rev} pinnedRev={pinnedRev} subject={{ type: 'edge', edgeId: e.id }} onJumpNode={nav.onSelectNode} />
    </article>
  );
}

export function AggregateEdgeInspector({ nav, edge, data }: { nav: InspectorNav; edge: VisibleEdge; data: GraphData | null }) {
  const aliases = useAliasMap();
  const name = (id: string) => {
    const n = data?.nodes.get(id);
    return n ? displayName(n, aliases) : (aliases.get(id)?.alias ?? shortId(id));
  };
  const meta = edgeMeta(edge.kind);
  return (
    <article className="ax-card" aria-labelledby="ax-insp-title">
      <header className="ax-card__head">
        <div className="ax-mini-title">Summarised relationship · {meta.label}</div>
        <h2 id="ax-insp-title" className="ax-card__title ax-edge-title">
          <button type="button" className="ax-linkbtn" onClick={() => nav.onSelectNode(edge.source)}>
            {name(edge.source)}
          </button>
          <ArrowRight size={16} aria-label={meta.verb} />
          <button type="button" className="ax-linkbtn" onClick={() => nav.onSelectNode(edge.target)}>
            {name(edge.target)}
          </button>
        </h2>
        <p className="small" style={{ margin: 0 }}>
          At this architecture level, {edge.underlying.length} lower-level relationship{edge.underlying.length === 1 ? ' is' : 's are'} drawn as one line. Pick one to see its evidence.
        </p>
        <div className="row wrap" style={{ gap: 6 }}>
          <EvidenceBadge status={edge.evidence} />
          {edge.async ? <Badge tone="info">asynchronous</Badge> : null}
        </div>
      </header>
      <ul className="ax-list ax-insp__pad">
        {edge.underlying.map((u) => (
          <li key={u.id} className="ax-list__row">
            <button type="button" className="ax-linkbtn small grow truncate" onClick={() => nav.onSelectEdge(u.id)}>
              {name(u.source)} → {name(u.target)}
            </button>
            <span className="xs subtle">{edgeMeta(u.kind).label}</span>
            {u.evidence.status !== 'source-confirmed' ? <span className="xs subtle">{EVIDENCE_LABEL[u.evidence.status]}</span> : null}
          </li>
        ))}
      </ul>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Idle inspector
// ---------------------------------------------------------------------------

export function IdleInspector({
  vg,
  lens,
  projectId,
  highlightConcept,
  onHighlightConcept,
  lensLoading,
}: {
  vg: VisibleGraph | null;
  lens: LensResponse | null;
  projectId: string;
  highlightConcept: string | null;
  onHighlightConcept: (id: string | null) => void;
  lensLoading: boolean;
}) {
  return (
    <div className="ax-insp__pad col" style={{ gap: 14 }}>
      <div className="ax-idle">
        <MousePointerClick size={22} aria-hidden />
        <h2 className="ax-card__title" style={{ fontSize: 'var(--text-lg)' }}>
          Select something on the map
        </h2>
        <p className="small muted" style={{ margin: 0 }}>
          Click a component or a relationship (or use Tab and Enter) to see what it is, why it exists, where it lives in the code and what depends on it.
        </p>
        {vg ? (
          <p className="xs subtle" style={{ margin: 0 }}>
            This view shows {vg.nodes.length} part{vg.nodes.length === 1 ? '' : 's'} and {vg.edges.length} relationship{vg.edges.length === 1 ? '' : 's'}.
          </p>
        ) : null}
      </div>
      {lensLoading ? <Spinner label="Loading lens" /> : null}
      {lens ? <LensPanel lens={lens} projectId={projectId} highlightConcept={highlightConcept} onHighlightConcept={onHighlightConcept} /> : null}
      <Callout tone="info" title="Reading the map">
        Solid arrows are relationships confirmed in source; dashed ones are inferred; dotted ones are asynchronous. Dashed boxes are external systems whose code is not in the snapshot. Open the legend from the map controls.
      </Callout>
    </div>
  );
}
