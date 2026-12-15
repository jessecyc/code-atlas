/**
 * Explorer toolbar pieces: breadcrumb (with the always-visible "Whole system" action), lens switcher,
 * architecture level control (semantic zoom - distinct from explanation depth), focus modes,
 * view toggle, zoom/fit/reset/minimap/legend and keyboard shortcut help.
 */
import { Fragment } from 'react';
import { useReactFlow } from '@xyflow/react';
import {
  ArrowDownToLine,
  ArrowRightToLine,
  Check,
  ChevronRight,
  Crosshair,
  Keyboard,
  ListTree,
  Map as MapIcon,
  Maximize,
  Network,
  BookOpenText,
  RotateCcw,
  Scan,
  Table2,
  ZoomIn,
  ZoomOut,
  Boxes,
} from 'lucide-react';
import type { ArchLevel, LensAvailability, LensId } from '@codeatlas/shared';
import { HelpTip } from '../../components/ui';
import { Popover } from './Popover';
import { EXPLORER_LENSES, LENS_META, VIEW_LEVELS } from './meta';
import type { FocusMode, LayoutDirection, ViewLevel, ViewMode } from './types';

export function Breadcrumb({
  items,
  onWholeSystem,
  onSelect,
  wholeSystemActive,
}: {
  items: { id: string; name: string; level: ArchLevel }[];
  onWholeSystem: () => void;
  onSelect: (id: string) => void;
  wholeSystemActive: boolean;
}) {
  return (
    <nav aria-label="Breadcrumb" className="ax-crumbs">
      <ol>
        <li>
          <button type="button" className="ax-crumbs__root" onClick={onWholeSystem} aria-current={wholeSystemActive ? 'page' : undefined} title="Return to the whole-system map">
            <Boxes size={14} aria-hidden /> Whole system
          </button>
        </li>
        {items.map((b, i) => (
          <Fragment key={b.id}>
            <li aria-hidden className="ax-crumbs__sep">
              <ChevronRight size={13} />
            </li>
            <li>
              {i === items.length - 1 ? (
                <span className="ax-crumbs__current" aria-current="page" title={`${b.level} ${b.name}`}>
                  {b.name}
                </span>
              ) : (
                <button type="button" className="ax-crumbs__link" onClick={() => onSelect(b.id)} title={`${b.level} ${b.name}`}>
                  {b.name}
                </button>
              )}
            </li>
          </Fragment>
        ))}
      </ol>
    </nav>
  );
}

export function LensSwitcher({ lens, lenses, onChange }: { lens: LensId; lenses: LensAvailability[] | undefined; onChange: (l: LensId) => void }) {
  const M = LENS_META[lens];
  const byLens = new Map((lenses ?? []).map((l) => [l.lens, l] as const));
  return (
    <Popover
      title="Choose a lens"
      width={360}
      triggerLabel={`Lens: ${M.label}`}
      trigger={
        <>
          <M.Icon size={14} aria-hidden /> <span className="ax-hide-sm">Lens:</span> {M.label}
        </>
      }
    >
      {(close) => (
        <div className="col" style={{ gap: 2 }}>
          <p className="xs subtle" style={{ margin: '0 0 6px' }}>
            Lenses are different views of the same evidence-linked model.
          </p>
          {EXPLORER_LENSES.map((l) => {
            const a = byLens.get(l);
            const meta = LENS_META[l];
            const unavailable = l !== 'system' && a ? !a.applicable : false;
            return (
              <button
                key={l}
                type="button"
                className={`ax-menu-item ${lens === l ? 'is-active' : ''}`}
                aria-pressed={lens === l}
                aria-disabled={unavailable || undefined}
                disabled={unavailable}
                onClick={() => {
                  onChange(l);
                  close();
                }}
              >
                <meta.Icon size={15} aria-hidden />
                <span className="col grow" style={{ gap: 0, alignItems: 'flex-start' }}>
                  <span className="small" style={{ fontWeight: 600 }}>
                    {meta.label} {a?.priority === 'P1' ? <span className="xs subtle">(limited)</span> : null}
                  </span>
                  <span className="xs subtle" style={{ textAlign: 'left' }}>
                    {unavailable ? `Not applicable: ${a?.reason ?? 'no supporting evidence in this repository'}` : (a?.reason ?? meta.description)}
                  </span>
                </span>
                {lens === l ? <Check size={14} aria-hidden /> : null}
              </button>
            );
          })}
        </div>
      )}
    </Popover>
  );
}

export function LevelControl({ level, onChange }: { level: ViewLevel; onChange: (l: ViewLevel) => void }) {
  return (
    <div className="ax-level">
      <span className="ax-level__label" id="ax-level-label">
        Architecture level — what is visible
      </span>
      <HelpTip text="Controls which parts are drawn: units, components or files. It is independent from explanation depth (D0–D5), which controls how things are explained." />
      <div role="radiogroup" aria-labelledby="ax-level-label" className="ax-seg">
        {VIEW_LEVELS.map((v) => (
          <button
            key={v.level}
            type="button"
            role="radio"
            aria-checked={level === v.level}
            className={`ax-seg__btn ${level === v.level ? 'is-active' : ''}`}
            title={v.help}
            onClick={() => onChange(v.level)}
          >
            <span className="mono xs">{v.level}</span> {v.label}
          </button>
        ))}
      </div>
    </div>
  );
}

const FOCUS: { mode: FocusMode; label: string; help: string }[] = [
  { mode: 'neighbors', label: 'Neighbors', help: 'Direct incoming and outgoing connections' },
  { mode: 'upstream', label: 'Upstream impact', help: 'Everything that depends on the selection (affected if it changes)' },
  { mode: 'downstream', label: 'Downstream', help: 'Everything the selection depends on' },
];

export function FocusControl({
  focus,
  isolate,
  enabled,
  onChange,
  onIsolate,
}: {
  focus: FocusMode | null;
  isolate: boolean;
  enabled: boolean;
  onChange: (f: FocusMode | null) => void;
  onIsolate: (v: boolean) => void;
}) {
  return (
    <Popover
      title="Focus mode"
      width={300}
      pressed={Boolean(focus)}
      triggerLabel={focus ? `Focus: ${FOCUS.find((f) => f.mode === focus)?.label}` : 'Focus'}
      trigger={
        <>
          <Crosshair size={14} aria-hidden /> {focus ? FOCUS.find((f) => f.mode === focus)?.label : 'Focus'}
        </>
      }
    >
      {(close) => (
        <div className="col" style={{ gap: 4 }}>
          {!enabled ? <p className="small muted" style={{ margin: 0 }}>Select a node on the map first, then choose what to focus on.</p> : null}
          {FOCUS.map((f) => (
            <button
              key={f.mode}
              type="button"
              className={`ax-menu-item ${focus === f.mode ? 'is-active' : ''}`}
              aria-pressed={focus === f.mode}
              disabled={!enabled}
              onClick={() => {
                onChange(focus === f.mode ? null : f.mode);
                close();
              }}
            >
              <span className="col grow" style={{ gap: 0, alignItems: 'flex-start' }}>
                <span className="small" style={{ fontWeight: 600 }}>
                  {f.label}
                </span>
                <span className="xs subtle" style={{ textAlign: 'left' }}>
                  {f.help}
                </span>
              </span>
              {focus === f.mode ? <Check size={14} aria-hidden /> : null}
            </button>
          ))}
          <label className="ax-check" style={{ marginTop: 4 }}>
            <input type="checkbox" checked={isolate} disabled={!focus} onChange={(e) => onIsolate(e.target.checked)} />
            <span>Show only the focused part of the map</span>
          </label>
          {focus ? (
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                onChange(null);
                close();
              }}
            >
              Clear focus
            </button>
          ) : null}
        </div>
      )}
    </Popover>
  );
}

export function ViewToggle({ view, onChange }: { view: ViewMode; onChange: (v: ViewMode) => void }) {
  return (
    <div role="radiogroup" aria-label="View" className="ax-seg">
      <button type="button" role="radio" aria-checked={view === 'graph'} className={`ax-seg__btn ${view === 'graph' ? 'is-active' : ''}`} onClick={() => onChange('graph')}>
        <Network size={14} aria-hidden /> Map
      </button>
      <button type="button" role="radio" aria-checked={view === 'table'} className={`ax-seg__btn ${view === 'table' ? 'is-active' : ''}`} onClick={() => onChange('table')}>
        <Table2 size={14} aria-hidden /> Table
      </button>
    </div>
  );
}

export function CanvasControls({
  reducedMotion,
  minimap,
  legend,
  direction,
  onMinimap,
  onLegend,
  onDirection,
}: {
  reducedMotion: boolean;
  minimap: boolean;
  legend: boolean;
  direction: LayoutDirection;
  onMinimap: (v: boolean) => void;
  onLegend: (v: boolean) => void;
  onDirection: (d: LayoutDirection) => void;
}) {
  const rf = useReactFlow();
  const duration = reducedMotion ? 0 : 200;
  return (
    <div className="ax-ctrls" role="group" aria-label="Map view controls">
      <button type="button" className="btn sm icon" aria-label="Zoom out" title="Zoom out (−)" onClick={() => void rf.zoomOut({ duration })}>
        <ZoomOut size={15} aria-hidden />
      </button>
      <button type="button" className="btn sm icon" aria-label="Zoom in" title="Zoom in (+)" onClick={() => void rf.zoomIn({ duration })}>
        <ZoomIn size={15} aria-hidden />
      </button>
      <button type="button" className="btn sm icon" aria-label="Fit map to view" title="Fit to view (F)" onClick={() => void rf.fitView({ padding: 0.12, duration, maxZoom: 1.25 })}>
        <Maximize size={15} aria-hidden />
      </button>
      <button type="button" className="btn sm icon" aria-label="Reset zoom to 100%" title="Reset zoom (0)" onClick={() => void rf.zoomTo(1, { duration })}>
        <RotateCcw size={15} aria-hidden />
      </button>
      <span className="ax-ctrls__sep" aria-hidden />
      <button
        type="button"
        className="btn sm icon"
        aria-label={direction === 'RIGHT' ? 'Lay out top to bottom' : 'Lay out left to right'}
        title={direction === 'RIGHT' ? 'Layout: left → right (switch to top → bottom)' : 'Layout: top → bottom (switch to left → right)'}
        onClick={() => onDirection(direction === 'RIGHT' ? 'DOWN' : 'RIGHT')}
      >
        {direction === 'RIGHT' ? <ArrowRightToLine size={15} aria-hidden /> : <ArrowDownToLine size={15} aria-hidden />}
      </button>
      <button type="button" className="btn sm icon" aria-pressed={minimap} aria-label="Minimap" title="Show or hide the minimap" onClick={() => onMinimap(!minimap)}>
        <MapIcon size={15} aria-hidden />
      </button>
      <button type="button" className="btn sm icon" aria-pressed={legend} aria-label="Legend" title="Show or hide the legend" onClick={() => onLegend(!legend)}>
        <BookOpenText size={15} aria-hidden />
      </button>
    </div>
  );
}

export const SHORTCUTS: [string, string][] = [
  ['Tab / Shift+Tab', 'Move between components and relationships'],
  ['Enter or Space', 'Select the focused item (opens the inspector)'],
  ['E', 'Show inside / collapse the focused or selected group'],
  ['Escape', 'Clear the selection (and path picking)'],
  ['+ / −', 'Zoom in / out'],
  ['F', 'Fit the whole map to the view'],
  ['0', 'Reset zoom to 100%'],
  ['Shift + arrows', 'Pan the map'],
  ['Double-click', 'Show inside / collapse a group'],
  ['?', 'Show these shortcuts'],
];

export function ShortcutsHelp({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  return (
    <Popover
      title="Keyboard shortcuts"
      align="end"
      width={360}
      open={open}
      onOpenChange={onOpenChange}
      triggerClassName="btn sm icon"
      triggerLabel="Keyboard shortcuts"
      trigger={<Keyboard size={15} aria-hidden />}
    >
      <div>
        <strong className="small">Keyboard shortcuts (map)</strong>
        <table className="table ax-keys">
          <tbody>
            {SHORTCUTS.map(([k, v]) => (
              <tr key={k}>
                <th scope="row">
                  <kbd>{k}</kbd>
                </th>
                <td className="small">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="xs subtle" style={{ margin: '6px 0 0' }}>
          <ListTree size={12} aria-hidden /> The Table view offers the same content as a navigable tree and relationship table. <Scan size={12} aria-hidden /> The minimap can be dragged to pan.
        </p>
      </div>
    </Popover>
  );
}
