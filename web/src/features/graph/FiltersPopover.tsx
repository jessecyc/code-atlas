/**
 * Filters popover: node kinds, layers, relationship kinds, evidence status, and quick toggles
 * (cross-cutting relationships, externals, stores, tests, configuration). Only facets that exist in the
 * data are offered. Filtered items are counted ("hidden by filter") - never silently dropped.
 */
import { SlidersHorizontal, RotateCcw } from 'lucide-react';
import type { EdgeKind, EvidenceStatus, Layer, NodeKind } from '@codeatlas/shared';
import { Popover } from './Popover';
import { activeFilterCount, type PresentFacets } from './model';
import { edgeMeta, EVIDENCE_LABEL, kindMeta, LAYER_LABEL } from './meta';
import { DEFAULT_FILTERS, type GraphFilters } from './types';

function toggle<T>(list: T[], v: T, on: boolean): T[] {
  return on ? list.filter((x) => x !== v) : list.includes(v) ? list : [...list, v];
}

function Facet<T extends string>({
  legend,
  items,
  hidden,
  label,
  onChange,
}: {
  legend: string;
  items: Map<T, number>;
  hidden: T[];
  label: (v: T) => string;
  onChange: (next: T[]) => void;
}) {
  if (!items.size) return null;
  const entries = [...items.entries()].sort((a, b) => label(a[0]).localeCompare(label(b[0])));
  return (
    <fieldset className="ax-facet">
      <legend>{legend}</legend>
      <div className="ax-facet__grid">
        {entries.map(([v, count]) => {
          const shown = !hidden.includes(v);
          return (
            <label key={v} className="ax-check">
              <input type="checkbox" checked={shown} onChange={(e) => onChange(toggle(hidden, v, e.target.checked))} />
              <span className="grow">{label(v)}</span>
              <span className="xs subtle">{count}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

export function FiltersPopover({ filters, facets, onChange }: { filters: GraphFilters; facets: PresentFacets | null; onChange: (f: GraphFilters) => void }) {
  const active = activeFilterCount(filters);
  return (
    <Popover
      title="Filters"
      width={420}
      pressed={active > 0}
      triggerLabel={active ? `Filters, ${active} active` : 'Filters'}
      trigger={
        <>
          <SlidersHorizontal size={14} aria-hidden /> Filters{active ? <span className="ax-pill">{active}</span> : null}
        </>
      }
    >
      <div className="ax-filters">
        <fieldset className="ax-facet">
          <legend>Show</legend>
          <label className="ax-check">
            <input type="checkbox" checked={filters.showCrossCutting} onChange={(e) => onChange({ ...filters, showCrossCutting: e.target.checked })} />
            <span>Cross-cutting relationships (auth, logging, config, tests)</span>
          </label>
          <label className="ax-check">
            <input type="checkbox" checked={filters.showExternals} onChange={(e) => onChange({ ...filters, showExternals: e.target.checked })} />
            <span>External systems</span>
          </label>
          <label className="ax-check">
            <input type="checkbox" checked={filters.showStores} onChange={(e) => onChange({ ...filters, showStores: e.target.checked })} />
            <span>Datastores, caches and queues</span>
          </label>
          <label className="ax-check">
            <input type="checkbox" checked={filters.hideTests} onChange={(e) => onChange({ ...filters, hideTests: e.target.checked })} />
            <span>Hide tests</span>
          </label>
          <label className="ax-check">
            <input type="checkbox" checked={filters.hideConfig} onChange={(e) => onChange({ ...filters, hideConfig: e.target.checked })} />
            <span>Hide configuration</span>
          </label>
        </fieldset>
        {facets ? (
          <>
            <Facet<NodeKind>
              legend="Node kinds"
              items={facets.nodeKinds}
              hidden={filters.hiddenNodeKinds}
              label={(k) => kindMeta(k).label}
              onChange={(hiddenNodeKinds) => onChange({ ...filters, hiddenNodeKinds })}
            />
            <Facet<Layer>
              legend="Layers"
              items={facets.layers}
              hidden={filters.hiddenLayers}
              label={(l) => LAYER_LABEL[l] ?? l}
              onChange={(hiddenLayers) => onChange({ ...filters, hiddenLayers })}
            />
            <Facet<EdgeKind>
              legend="Relationship kinds"
              items={facets.edgeKinds}
              hidden={filters.hiddenEdgeKinds}
              label={(k) => edgeMeta(k).label}
              onChange={(hiddenEdgeKinds) => onChange({ ...filters, hiddenEdgeKinds })}
            />
            <Facet<EvidenceStatus>
              legend="Evidence status"
              items={facets.evidence}
              hidden={filters.hiddenEvidence}
              label={(s) => EVIDENCE_LABEL[s]}
              onChange={(hiddenEvidence) => onChange({ ...filters, hiddenEvidence })}
            />
          </>
        ) : null}
        <div className="row" style={{ justifyContent: 'space-between', marginTop: 4 }}>
          <span className="xs subtle">Hidden items are counted below the map.</span>
          <button type="button" className="btn sm" onClick={() => onChange(DEFAULT_FILTERS)} disabled={active === 0}>
            <RotateCcw size={13} aria-hidden /> Reset filters
          </button>
        </div>
      </div>
    </Popover>
  );
}
