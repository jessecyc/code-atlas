/**
 * Compact whole-system overview for Project home: A1 units, stores and externals (plus A0 actors)
 * grouped by layer, with the relationships the analysis found between them. Every item links to
 * the Architecture explorer. A list view is the accessible textual equivalent (and the default on
 * narrow screens). No decorative or invented edges: only edges present in the analysis are drawn.
 */
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { List, Map as MapIcon, ArrowRight } from 'lucide-react';
import type { ArchEdge, ArchNode, Layer } from '@codeatlas/shared';
import { projectBase, targetUrl } from '../../lib/nav';
import './pages.css';

const LAYER_ORDER: Layer[] = ['actor', 'interface', 'application', 'domain', 'ai', 'data', 'infrastructure', 'external', 'crosscutting', 'test', 'tooling'];
const LAYER_LABEL: Record<Layer, string> = {
  actor: 'Actors',
  interface: 'Interface',
  application: 'Application',
  domain: 'Domain',
  ai: 'AI',
  data: 'Data',
  infrastructure: 'Infrastructure',
  external: 'External',
  crosscutting: 'Cross-cutting',
  test: 'Tests',
  tooling: 'Tooling',
};
const KIND_LABEL: Partial<Record<ArchNode['kind'], string>> = {
  'ai-service': 'AI service',
  'test-suite': 'test suite',
  datastore: 'data store',
};

function kindLabel(k: ArchNode['kind']): string {
  return KIND_LABEL[k] ?? k;
}

const COL_W = 156;
const COL_GAP = 40;
const BOX_H = 46;
const ROW_GAP = 14;
const HEAD_H = 28;

interface Placed {
  node: ArchNode;
  col: number;
  row: number;
  x: number;
  y: number;
}

export function SystemOverview({ projectId, rev, nodes, edges }: { projectId: string; rev: string | null; nodes: ArchNode[]; edges: ArchEdge[] }) {
  const navigate = useNavigate();
  const narrow = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 720px)').matches;
  const [view, setView] = useState<'map' | 'list'>(narrow ? 'list' : 'map');
  const [hover, setHover] = useState<string | null>(null);

  const shown = useMemo(
    () => nodes.filter((n) => (n.level === 'A1' && n.kind !== 'system') || (n.level === 'A0' && (n.kind === 'actor' || n.kind === 'external'))),
    [nodes],
  );
  const ids = useMemo(() => new Set(shown.map((n) => n.id)), [shown]);
  const rels = useMemo(() => systemRelationships(nodes, edges, ids), [nodes, edges, ids]);

  const groups = useMemo(() => {
    const g = new Map<Layer, ArchNode[]>();
    for (const n of shown) {
      const arr = g.get(n.layer) ?? [];
      arr.push(n);
      g.set(n.layer, arr);
    }
    return LAYER_ORDER.filter((l) => g.has(l)).map((l) => ({ layer: l, nodes: g.get(l)!.sort((a, b) => a.name.localeCompare(b.name)) }));
  }, [shown]);

  const tooBig = shown.length > 36 || groups.length > 7;
  const mode = tooBig ? 'list' : view;
  const byId = useMemo(() => new Map(shown.map((n) => [n.id, n])), [shown]);
  const open = (id: string) => navigate(targetUrl(projectId, { type: 'node', nodeId: id }, rev));

  if (!shown.length) {
    return <p className="muted small">The analysis did not identify separate system units for this snapshot. Open the Architecture explorer to browse components and files.</p>;
  }

  const placed: Placed[] = [];
  groups.forEach((g, col) =>
    g.nodes.forEach((node, row) => placed.push({ node, col, row, x: col * (COL_W + COL_GAP), y: HEAD_H + row * (BOX_H + ROW_GAP) })),
  );
  const pos = new Map(placed.map((p) => [p.node.id, p]));
  const width = groups.length * COL_W + (groups.length - 1) * COL_GAP;
  const height = HEAD_H + Math.max(...groups.map((g) => g.nodes.length)) * (BOX_H + ROW_GAP);

  return (
    <div className="sysmap">
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
        <p className="xs subtle" style={{ margin: 0 }}>
          {shown.length} parts · {rels.length} relationships found between them.{' '}
          <Link to={`${projectBase(projectId)}/explore${rev ? `?rev=${encodeURIComponent(rev)}` : ''}`}>Open the Architecture explorer</Link> for the interactive map.
        </p>
        {!tooBig ? (
          <div className="row" role="group" aria-label="Overview view" style={{ gap: 2 }}>
            <button type="button" className="btn sm" aria-pressed={mode === 'map'} onClick={() => setView('map')}>
              <MapIcon size={13} aria-hidden /> Map
            </button>
            <button type="button" className="btn sm" aria-pressed={mode === 'list'} onClick={() => setView('list')}>
              <List size={13} aria-hidden /> List
            </button>
          </div>
        ) : null}
      </div>

      {mode === 'map' ? (
        <div className="sysmap-canvas">
          <svg viewBox={`-8 -4 ${width + 16} ${height + 8}`} width={width + 16} height={height + 8} style={{ display: 'block', margin: '0 auto' }} role="group" aria-label="System overview map">
            <defs>
              <marker id="sysmap-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0,0 L10,5 L0,10 z" fill="var(--text-3)" />
              </marker>
              <marker id="sysmap-arrow-hi" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0,0 L10,5 L0,10 z" fill="var(--accent)" />
              </marker>
            </defs>
            {groups.map((g, col) => (
              <text key={g.layer} x={col * (COL_W + COL_GAP)} y={14} className="sysmap-head">
                {LAYER_LABEL[g.layer].toUpperCase()}
              </text>
            ))}
            {rels.map((r) => {
              const a = pos.get(r.source)!;
              const b = pos.get(r.target)!;
              const hi = hover === r.source || hover === r.target;
              let d: string;
              if (a.col === b.col) {
                const x = a.x + COL_W;
                const y1 = a.y + BOX_H / 2;
                const y2 = b.y + BOX_H / 2;
                d = `M${x},${y1} C${x + 34},${y1} ${x + 34},${y2} ${x + 2},${y2}`;
              } else if (a.col < b.col) {
                const x1 = a.x + COL_W;
                const x2 = b.x - 2;
                const y1 = a.y + BOX_H / 2;
                const y2 = b.y + BOX_H / 2;
                const mx = (x1 + x2) / 2;
                d = `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`;
              } else {
                const x1 = a.x;
                const x2 = b.x + COL_W + 2;
                const y1 = a.y + BOX_H / 2;
                const y2 = b.y + BOX_H / 2;
                const mx = (x1 + x2) / 2;
                d = `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`;
              }
              return (
                <path
                  key={`${r.source}->${r.target}`}
                  d={d}
                  className={`sysmap-edge ${hi ? 'hi' : ''} ${r.async ? 'async' : ''}`}
                  markerEnd={`url(#${hi ? 'sysmap-arrow-hi' : 'sysmap-arrow'})`}
                >
                  <title>
                    {byId.get(r.source)?.name} → {byId.get(r.target)?.name}: {[...r.kinds].join(', ')}
                    {r.async ? ' (asynchronous)' : ''}
                  </title>
                </path>
              );
            })}
            {placed.map((p) => {
              const n = p.node;
              const name = n.name.length > 20 ? `${n.name.slice(0, 19)}…` : n.name;
              const active = hover === n.id;
              return (
                <g
                  key={n.id}
                  transform={`translate(${p.x},${p.y})`}
                  className={`sysmap-node ${active ? 'hi' : ''}`}
                  role="link"
                  tabIndex={0}
                  aria-label={`${n.name}, ${kindLabel(n.kind)}, ${LAYER_LABEL[n.layer]} layer${n.external ? ', external' : ''}. Open in the Architecture explorer`}
                  onClick={() => open(n.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      open(n.id);
                    }
                  }}
                  onMouseEnter={() => setHover(n.id)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(n.id)}
                  onBlur={() => setHover(null)}
                >
                  <title>{`${n.name} — ${n.summary}`}</title>
                  <rect width={COL_W} height={BOX_H} rx={8} className="sysmap-box" strokeDasharray={n.external ? '4 3' : undefined} />
                  <rect width={4} height={BOX_H - 12} x={6} y={6} rx={2} style={{ fill: `var(--layer-${n.layer})` }} />
                  <text x={18} y={19} className="sysmap-name">
                    {name}
                  </text>
                  <text x={18} y={35} className="sysmap-kind">
                    {kindLabel(n.kind)}
                    {n.external ? ' · external' : ''}
                    {n.fileCount ? ` · ${n.fileCount} files` : ''}
                  </text>
                </g>
              );
            })}
          </svg>
          {!rels.length ? (
            <p className="xs subtle" style={{ margin: '6px 0 0' }}>
              No direct relationships between these top-level parts were found in the analysis; the explorer shows relationships at component and file level.
            </p>
          ) : null}
          <p className="xs subtle" style={{ margin: '6px 0 0' }}>
            Dashed boxes are external systems (their implementation is not in this repository). Dashed lines are asynchronous relationships.
          </p>
        </div>
      ) : (
        <div className="sysmap-list">
          {groups.map((g) => (
            <section key={g.layer} aria-label={LAYER_LABEL[g.layer]}>
              <h4 className="row" style={{ gap: 6 }}>
                <span className="layer-dot" style={{ background: `var(--layer-${g.layer})` }} aria-hidden />
                {LAYER_LABEL[g.layer]}
              </h4>
              <ul>
                {g.nodes.map((n) => {
                  const out = rels.filter((r) => r.source === n.id);
                  return (
                    <li key={n.id}>
                      <Link to={targetUrl(projectId, { type: 'node', nodeId: n.id }, rev)} className="sysmap-list-name">
                        {n.name}
                      </Link>{' '}
                      <span className="xs subtle">
                        {kindLabel(n.kind)}
                        {n.external ? ' · external' : ''}
                      </span>
                      {n.summary ? <div className="small muted">{n.summary}</div> : null}
                      {out.length ? (
                        <ul className="sysmap-rels">
                          {out.map((r) => (
                            <li key={r.target} className="xs">
                              <ArrowRight size={11} aria-hidden /> {[...r.kinds].join(', ')}{' '}
                              <Link to={targetUrl(projectId, { type: 'node', nodeId: r.target }, rev)}>{byId.get(r.target)?.name ?? r.target}</Link>
                              {r.async ? <span className="subtle"> (async)</span> : null}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

export interface SystemRelationship {
  source: string;
  target: string;
  kinds: Set<string>;
  labels: Set<string>;
  async: boolean;
}

/**
 * Relationships between the shown units. Edges between finer parts (components, files) are lifted to the
 * unit that contains them, the same way the architecture map does, so the overview stays correct when a
 * large repository's map is bounded and some unit-level summary edges are not part of the response.
 * Only edges present in the analysis are used; nothing is invented.
 */
export function systemRelationships(nodes: ArchNode[], edges: ArchEdge[], shownIds: ReadonlySet<string>): SystemRelationship[] {
  const parent = new Map<string, string | null>();
  for (const n of nodes) parent.set(n.id, n.parentId && n.parentId !== n.id ? n.parentId : null);
  const lift = (id: string): string | null => {
    let cur: string | null = id;
    for (let guard = 0; cur && guard < 64; guard++) {
      if (shownIds.has(cur)) return cur;
      cur = parent.get(cur) ?? null;
    }
    return null;
  };
  const m = new Map<string, SystemRelationship>();
  for (const e of edges) {
    const source = lift(e.source);
    const target = lift(e.target);
    if (!source || !target || source === target) continue;
    const k = `${source}->${target}`;
    const cur = m.get(k) ?? { source, target, kinds: new Set<string>(), labels: new Set<string>(), async: false };
    cur.kinds.add(e.kind);
    if (e.label) cur.labels.add(e.label);
    cur.async = cur.async || e.async;
    m.set(k, cur);
  }
  return [...m.values()];
}
