/**
 * Left navigator: containment hierarchy (A0 system -> A1 units/stores/externals -> A2 components -> A3 files)
 * with child counts and lazy children, the flows list (highlight overlay) and the lens list.
 * Selecting a node syncs the canvas (reveal + center) and the inspector.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ChevronRight, ExternalLink, GitBranch, Highlighter, Workflow } from 'lucide-react';
import type { FlowSummary, LensAvailability, LensId } from '@codeatlas/shared';
import { Badge } from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { projectBase, targetUrl } from '../../lib/nav';
import { TreeView, type TreeRow } from './TreeView';
import { useAliasMap } from './aliases';
import { ancestorsOf, childrenIncomplete, contentsLabel } from './model';
import { EXPLORER_LENSES, kindMeta, layerColor, LENS_META } from './meta';
import { useNavigatorExpansion } from './useExplorerState';
import type { GraphData } from './types';

function NavSection({ title, count, children, defaultOpen = true, id }: { title: string; count?: number; children: ReactNode; defaultOpen?: boolean; id: string }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="ax-nav__section" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="ax-nav__heading">
        <button type="button" className="ax-nav__toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
          <span className="grow">{title}</span>
          {count !== undefined ? <span className="ax-nav__count">{count}</span> : null}
        </button>
      </h2>
      {open ? <div className="ax-nav__body">{children}</div> : null}
    </section>
  );
}

export interface NavigatorProps {
  projectId: string;
  rev: string;
  pinnedRev: string | null;
  data: GraphData | null;
  loading: boolean;
  childLoading: ReadonlySet<string>;
  childErrors: ReadonlyMap<string, unknown>;
  requestChildren: (ids: string[]) => void;
  retryChildren: (id: string) => void;
  selectedId: string | null;
  /** is the node drawn on the canvas in the current lens/filters? */
  isDrawn: (id: string) => boolean;
  onSelect: (id: string) => void;
  flows: FlowSummary[] | undefined;
  flowsLoading: boolean;
  flowsError: unknown;
  activeFlow: string | null;
  onToggleFlow: (id: string) => void;
  lenses: LensAvailability[] | undefined;
  lens: LensId;
  onLens: (l: LensId) => void;
}

export function Navigator(props: NavigatorProps) {
  const { projectId, data, selectedId, childLoading, childErrors, requestChildren, flows, activeFlow, lenses, lens, isDrawn } = props;
  const [expanded, toggle, ensure] = useNavigatorExpansion(projectId);
  const aliases = useAliasMap();

  // reveal the selected node in the tree
  useEffect(() => {
    if (!data || !selectedId) return;
    const chain = ancestorsOf(data, selectedId);
    if (chain && chain.length) ensure(chain);
  }, [data, selectedId, ensure]);

  // root nodes are expanded by default the first time
  useEffect(() => {
    if (!data) return;
    const sys = data.roots.filter((id) => data.nodes.get(id)?.kind === 'system');
    if (sys.length && !sys.some((id) => expanded.has(id))) ensure(sys);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const { rows, needChildren } = useMemo(() => {
    const rows: TreeRow[] = [];
    const needChildren: string[] = [];
    if (!data) return { rows, needChildren };
    const walk = (ids: string[], level: number, parentId: string | null) => {
      ids.forEach((id, i) => {
        const n = data.nodes.get(id);
        if (!n) return;
        const kids = data.children.get(id) ?? [];
        const expandable = n.kind !== 'file' && (kids.length > 0 || (n.childCount > 0 && !data.loadedParents.has(id)));
        const isOpen = expandable && expanded.has(id);
        const { label, Icon } = kindMeta(n.kind);
        const drawn = isDrawn(id);
        const alias = aliases.get(id)?.alias;
        rows.push({
          id,
          level,
          label: alias ?? n.name,
          originalName: alias ? n.name : undefined,
          kindLabel: label,
          Icon,
          expandable,
          expanded: isOpen,
          parentId,
          setSize: ids.length,
          posInSet: i + 1,
          meta: n.kind === 'file' ? undefined : (contentsLabel(n, data) ?? undefined),
          muted: !drawn,
          mutedReason: drawn ? undefined : 'Not drawn on the canvas with the current lens, level or filters',
          accent: layerColor(n.layer),
        });
        if (isOpen) {
          const self = rows[rows.length - 1];
          // a bounded first map may hold only some children: show them and fetch the rest
          const incomplete = kids.length > 0 && childrenIncomplete(n, data);
          if (kids.length) walk(kids, level + 1, id);
          if (!kids.length || incomplete) {
            if (childErrors.has(id)) rows.push({ ...self, status: 'error', statusText: `Couldn’t load${incomplete ? ' the rest' : ''}: ${errorMessage(childErrors.get(id)).message}` });
            else {
              needChildren.push(id);
              rows.push({ ...self, status: 'loading', statusText: incomplete ? 'Loading the rest…' : 'Loading…' });
            }
          }
        }
      });
    };
    walk(data.roots, 1, null);
    return { rows, needChildren };
  }, [data, expanded, childErrors, childLoading, isDrawn, aliases]);

  useEffect(() => {
    if (needChildren.length) requestChildren(needChildren);
  }, [needChildren, requestChildren]);

  const lensMap = useMemo(() => new Map((lenses ?? []).map((l) => [l.lens, l] as const)), [lenses]);

  return (
    <nav className="ax-nav" aria-label="Architecture navigator">
      <NavSection id="ax-nav-tree" title="Hierarchy" count={data ? data.nodes.size : undefined}>
        {props.loading && !data ? (
          <p className="small muted ax-nav__pad">Loading hierarchy…</p>
        ) : rows.length ? (
          <TreeView
            rows={rows}
            label="System hierarchy"
            selectedId={selectedId}
            onSelect={props.onSelect}
            onToggle={(id, open) => toggle(id, open)}
            onRetry={props.retryChildren}
            dense
          />
        ) : (
          <p className="small muted ax-nav__pad">No architecture nodes were mapped for this revision.</p>
        )}
      </NavSection>

      <NavSection id="ax-nav-flows" title="Flows" count={flows?.length}>
        {props.flowsLoading ? (
          <p className="small muted ax-nav__pad">Loading flows…</p>
        ) : props.flowsError ? (
          <p className="small ax-nav__pad" role="alert">
            Couldn’t load flows: {errorMessage(props.flowsError).message}
          </p>
        ) : flows && flows.length ? (
          <ul className="ax-flowlist">
            {flows.map((f) => {
              const on = f.id === activeFlow;
              return (
                <li key={f.id} className={`ax-flowlist__item ${on ? 'is-active' : ''}`}>
                  <button
                    type="button"
                    className="ax-flowlist__main"
                    aria-pressed={on}
                    onClick={() => props.onToggleFlow(f.id)}
                    title={on ? 'Remove the flow highlight from the map' : 'Highlight this flow on the map'}
                  >
                    {on ? <Highlighter size={14} aria-hidden /> : <Workflow size={14} aria-hidden />}
                    <span className="col" style={{ gap: 0, minWidth: 0 }}>
                      <span className="truncate small" style={{ fontWeight: 600 }}>
                        {f.name}
                      </span>
                      <span className="truncate xs subtle mono">{f.technicalName}</span>
                    </span>
                  </button>
                  <span className="row xs subtle" style={{ gap: 4, flexWrap: 'wrap' }}>
                    <span>{f.stepCount} steps</span>
                    {f.status === 'partial' ? <Badge tone="warn">partial</Badge> : null}
                    {f.hasAsync ? <Badge>async</Badge> : null}
                    {f.hasErrorPath ? <Badge>error path</Badge> : null}
                    <Link className="ax-flowlist__open" to={targetUrl(projectId, { type: 'flow', flowId: f.id }, props.pinnedRev)} title="Open in the Flow lab">
                      <ExternalLink size={12} aria-hidden />
                      <span className="sr-only">Open {f.name} in the Flow lab</span>
                    </Link>
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="small muted ax-nav__pad">No flows were discovered from entry points in this snapshot.</p>
        )}
      </NavSection>

      <NavSection id="ax-nav-lenses" title="Lenses" defaultOpen={false}>
        <ul className="ax-lenslist">
          {EXPLORER_LENSES.map((l) => {
            const a = lensMap.get(l);
            const unavailable = l !== 'system' && a ? !a.applicable : false;
            const M = LENS_META[l];
            return (
              <li key={l}>
                <button
                  type="button"
                  className={`ax-lenslist__btn ${lens === l ? 'is-active' : ''}`}
                  aria-pressed={lens === l}
                  disabled={unavailable}
                  onClick={() => props.onLens(l)}
                >
                  <M.Icon size={14} aria-hidden />
                  <span className="col" style={{ gap: 0, alignItems: 'flex-start', minWidth: 0 }}>
                    <span className="small">{M.label}</span>
                    <span className="xs subtle" style={{ whiteSpace: 'normal', textAlign: 'left' }}>
                      {unavailable ? `Not applicable: ${a?.reason ?? 'no supporting evidence in this repository'}` : (a?.reason ?? M.description)}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
          <li>
            <Link className="ax-lenslist__btn" to={`${projectBase(projectId)}/flows${props.pinnedRev ? `?rev=${encodeURIComponent(props.pinnedRev)}` : ''}`}>
              <GitBranch size={14} aria-hidden />
              <span className="small">Feature flows → Flow lab</span>
            </Link>
          </li>
        </ul>
      </NavSection>
    </nav>
  );
}
