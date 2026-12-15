/**
 * Map legend: what each line pattern, border and marker means. Patterns and icons carry the meaning;
 * color is supplementary.
 */
import { CircleDashed, CircleHelp, Maximize2, Shield, X } from 'lucide-react';
import { KIND_META } from './meta';
import type { NodeKind } from '@codeatlas/shared';

function LineSample({ variant }: { variant: 'solid' | 'dashed' | 'dotted' | 'double' | 'dep' }) {
  const common = { x1: 2, y1: 8, x2: 40, y2: 8 };
  return (
    <svg width="54" height="16" aria-hidden className={`ax-legend__line ax-legend__line--${variant}`}>
      {variant === 'double' ? (
        <>
          <line {...common} className="ax-legend__stroke is-double-outer" />
          <line {...common} className="ax-legend__stroke is-double-inner" />
        </>
      ) : (
        <line {...common} className="ax-legend__stroke" />
      )}
      <path d="M 40 3 L 50 8 L 40 13 z" className="ax-legend__arrow" />
    </svg>
  );
}

const SHOWN_KINDS: NodeKind[] = ['actor', 'client', 'service', 'worker', 'component', 'datastore', 'queue', 'ai-service', 'external', 'file', 'test-suite'];

export function Legend({ onClose }: { onClose?: () => void }) {
  return (
    <div className="ax-legend" role="region" aria-label="Map legend">
      <div className="row" style={{ marginBottom: 6 }}>
        <strong className="small grow">Legend</strong>
        {onClose ? (
          <button type="button" className="btn sm ghost icon" onClick={onClose} aria-label="Close legend">
            <X size={14} aria-hidden />
          </button>
        ) : null}
      </div>
      <div className="ax-legend__grid">
        <div>
          <div className="ax-legend__title">Relationships (arrow = direction)</div>
          <ul className="ax-legend__list">
            <li>
              <LineSample variant="solid" /> Call / request, confirmed in source
            </li>
            <li>
              <LineSample variant="dashed" /> Inferred or unknown evidence
            </li>
            <li>
              <LineSample variant="dotted" /> Asynchronous / messaging
            </li>
            <li>
              <LineSample variant="double" /> Writes data
            </li>
            <li>
              <LineSample variant="dep" /> Static dependency (imports, config, tests)
            </li>
          </ul>
          <div className="ax-legend__title">Markers</div>
          <ul className="ax-legend__list">
            <li>
              <span className="ax-legend__box is-external">ext</span> Dashed border + “external”: black box, source not in the snapshot
            </li>
            <li>
              <span className="ax-legend__box is-group">group</span> Open group: its parts are drawn inside
            </li>
            <li>
              <CircleDashed size={14} aria-hidden className="ax-ev--inferred" /> Inferred node &nbsp;
              <CircleHelp size={14} aria-hidden className="ax-ev--unknown" /> Unknown evidence
            </li>
            <li>
              <Shield size={13} aria-hidden /> Cross-cutting (used across the system)
            </li>
            <li>
              <Maximize2 size={13} aria-hidden /> “Show inside”: expand a collapsed group (counts show what it contains)
            </li>
            <li>
              <span className="ax-steps ax-steps--legend">2</span> Step order of the highlighted flow
            </li>
            <li>
              <span className="ax-legend__stripe" aria-hidden /> Left stripe color = layer (also written on the card)
            </li>
          </ul>
        </div>
        <div>
          <div className="ax-legend__title">Kinds (icon + label on every card)</div>
          <ul className="ax-legend__list ax-legend__kinds">
            {SHOWN_KINDS.map((k) => {
              const M = KIND_META[k];
              return (
                <li key={k}>
                  <M.Icon size={14} aria-hidden /> {M.label}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}
