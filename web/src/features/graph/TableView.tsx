/**
 * Accessible equivalent of the map (view=table): the same lens, level, expansions and filters as the
 * canvas, rendered as a keyboard-navigable hierarchy tree plus a relationships table
 * (source, relation, target, evidence, flows). Selection syncs with the inspector.
 */
import { useMemo, useState } from 'react';
import type { FlowSummary } from '@codeatlas/shared';
import { EvidenceBadge } from '../../components/Evidence';
import { TreeView, type TreeRow } from './TreeView';
import { AliasedName, aliasLabel, useAliasMap } from './aliases';
import { contentsLabel } from './model';
import { edgeMeta, kindMeta, layerColor } from './meta';
import type { Emphasis, GraphData, VisibleGraph } from './types';

export interface TableViewProps {
  vg: VisibleGraph;
  data: GraphData;
  selectedNode: string | null;
  selectedEdge: string | null;
  emphasis: Emphasis | null;
  flows: FlowSummary[] | undefined;
  childErrors: ReadonlySet<string>;
  onSelectNode: (id: string) => void;
  onSelectEdge: (id: string) => void;
  onExpand: (id: string) => void;
  onCollapse: (id: string) => void;
  onRetryChildren: (id: string) => void;
  onToggleFlow: (id: string) => void;
}

export function TableView(props: TableViewProps) {
  const { vg, data, selectedNode, selectedEdge, emphasis, flows, childErrors } = props;
  const [text, setText] = useState('');
  const [onlySelected, setOnlySelected] = useState(false);
  const aliases = useAliasMap();

  const rows = useMemo<TreeRow[]>(() => {
    const siblings = new Map<string | null, string[]>();
    for (const v of vg.nodes) {
      const arr = siblings.get(v.parentId) ?? [];
      arr.push(v.id);
      siblings.set(v.parentId, arr);
    }
    const out: TreeRow[] = [];
    for (const v of vg.nodes) {
      const sib = siblings.get(v.parentId) ?? [v.id];
      const { label, Icon } = kindMeta(v.node.kind);
      const degree = vg.degree.get(v.id) ?? 0;
      const alias = aliases.get(v.id)?.alias;
      const row: TreeRow = {
        id: v.id,
        level: v.depth + 1,
        label: alias ?? v.node.name,
        originalName: alias ? v.node.name : undefined,
        kindLabel: `${label}, ${degree} connection${degree === 1 ? '' : 's'}`,
        Icon,
        expandable: v.expandable,
        expanded: v.open,
        parentId: v.parentId,
        setSize: sib.length,
        posInSet: sib.indexOf(v.id) + 1,
        meta: [label, contentsLabel(v.node, data)].filter(Boolean).join(' · '),
        muted: emphasis ? !emphasis.nodes.has(v.id) && v.id !== selectedNode : false,
        accent: layerColor(v.node.layer),
        badge: v.node.evidence.status !== 'source-confirmed' ? <EvidenceBadge status={v.node.evidence.status} compact /> : undefined,
      };
      out.push(row);
      if (v.pending) out.push({ ...row, status: childErrors.has(v.id) ? 'error' : 'loading', statusText: childErrors.has(v.id) ? 'Couldn’t load what is inside.' : 'Loading what is inside…' });
      else if (v.allChildrenHidden) out.push({ ...row, status: 'empty', statusText: `All ${v.allChildrenHidden} items inside are hidden by filters.` });
    }
    return out;
  }, [vg, data, emphasis, selectedNode, childErrors, aliases]);

  const flowName = useMemo(() => new Map((flows ?? []).map((f) => [f.id, f.name] as const)), [flows]);
  /** accessible / searchable name: alias + generated name when aliased */
  const name = (id: string) => {
    const n = vg.byId.get(id)?.node;
    return n ? aliasLabel(n, aliases) : id;
  };
  const nameCell = (id: string) => {
    const n = vg.byId.get(id)?.node;
    return n ? <AliasedName node={n} aliases={aliases} /> : id;
  };

  const edges = useMemo(() => {
    const q = text.trim().toLowerCase();
    return vg.edges.filter((e) => {
      if (onlySelected && selectedNode && e.source !== selectedNode && e.target !== selectedNode) return false;
      if (!q) return true;
      return [name(e.source), name(e.target), edgeMeta(e.kind).label, e.label].some((s) => s.toLowerCase().includes(q));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vg, text, onlySelected, selectedNode, aliases]);

  return (
    <div className="ax-table-view">
      <p className="small muted ax-table-view__intro">
        Text equivalent of the map — same lens, architecture level, expanded groups and filters. Use the arrow keys in the tree; Right expands a group, Left collapses it.
      </p>
      <div className="ax-table-view__grid">
        <section aria-labelledby="ax-tv-tree" className="ax-table-view__tree card">
          <h2 id="ax-tv-tree" className="ax-table-view__h">
            Hierarchy ({vg.nodes.length})
          </h2>
          <TreeView
            rows={rows}
            label="Architecture hierarchy as shown on the map"
            selectedId={selectedNode}
            onSelect={props.onSelectNode}
            onToggle={(id, open) => (open ? props.onExpand(id) : props.onCollapse(id))}
            onRetry={props.onRetryChildren}
          />
        </section>
        <section aria-labelledby="ax-tv-rel" className="ax-table-view__rel card">
          <div className="row wrap ax-table-view__h" style={{ gap: 8 }}>
            <h2 id="ax-tv-rel" style={{ margin: 0, fontSize: 'inherit' }} className="grow">
              Relationships ({edges.length}
              {edges.length !== vg.edges.length ? ` of ${vg.edges.length}` : ''})
            </h2>
            <label className="row xs" style={{ gap: 4 }}>
              <input type="checkbox" checked={onlySelected} disabled={!selectedNode} onChange={(e) => setOnlySelected(e.target.checked)} />
              Only the selected node
            </label>
            <input className="input" style={{ height: 28, width: 200 }} type="search" placeholder="Filter relationships…" aria-label="Filter relationships" value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          <div className="ax-table-view__scroll">
            <table className="table">
              <caption className="sr-only">Relationships drawn on the map, with evidence status and participating flows</caption>
              <thead>
                <tr>
                  <th scope="col">Source</th>
                  <th scope="col">Relationship</th>
                  <th scope="col">Target</th>
                  <th scope="col">Evidence</th>
                  <th scope="col">Flows</th>
                </tr>
              </thead>
              <tbody>
                {edges.map((e) => {
                  const sel = e.id === selectedEdge;
                  const dim = emphasis ? !emphasis.edges.has(e.id) : false;
                  return (
                    <tr key={e.id} className={`${sel ? 'is-selected' : ''} ${dim ? 'is-muted' : ''}`}>
                      <td>
                        {sel ? <span className="sr-only">Selected relationship: </span> : null}
                        <button type="button" className="ax-linkbtn small" onClick={() => props.onSelectNode(e.source)}>
                          {nameCell(e.source)}
                        </button>
                      </td>
                      <td>
                        <button type="button" className="ax-linkbtn small" onClick={() => props.onSelectEdge(e.id)} aria-label={`Inspect relationship: ${name(e.source)} ${edgeMeta(e.kind).verb} ${name(e.target)}`}>
                          {edgeMeta(e.kind).label}
                          {e.underlying.length > 1 ? ` (${e.underlying.length})` : ''}
                        </button>
                        {e.async ? <span className="xs subtle"> · async</span> : null}
                      </td>
                      <td>
                        <button type="button" className="ax-linkbtn small" onClick={() => props.onSelectNode(e.target)}>
                          {nameCell(e.target)}
                        </button>
                      </td>
                      <td>
                        <EvidenceBadge status={e.evidence} />
                      </td>
                      <td className="xs">
                        {e.flows.length
                          ? e.flows.slice(0, 3).map((f, i) => (
                              <span key={f}>
                                {i > 0 ? ', ' : ''}
                                <button type="button" className="ax-linkbtn xs" onClick={() => props.onToggleFlow(f)}>
                                  {flowName.get(f) ?? f.replace(/^flow:/, '')}
                                </button>
                              </span>
                            ))
                          : '—'}
                        {e.flows.length > 3 ? ` +${e.flows.length - 3}` : ''}
                      </td>
                    </tr>
                  );
                })}
                {!edges.length ? (
                  <tr>
                    <td colSpan={5} className="small muted">
                      No relationships match.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
