/**
 * Path tool: choose two nodes (from the list, from the current selection, or by clicking on the map)
 * and ask the server for a known path. The result is highlighted on the canvas, or the honest
 * "no known path" message is shown.
 */
import { useState } from 'react';
import { ArrowDownUp, MousePointerClick, Route, X } from 'lucide-react';
import { Popover } from './Popover';

export interface PathOption {
  id: string;
  label: string;
}

export interface PathToolProps {
  options: PathOption[];
  from: string | null;
  to: string | null;
  selectedNode: string | null;
  onChange: (from: string | null, to: string | null) => void;
  onPickMode: (mode: 'from' | 'to') => void;
}

function NodeSelect({ id, label, value, options, onChange }: { id: string; label: string; value: string | null; options: PathOption[]; onChange: (v: string | null) => void }) {
  const known = !value || options.some((o) => o.id === value);
  return (
    <label className="field" htmlFor={id}>
      {label}
      <select id={id} className="select" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">— choose —</option>
        {!known && value ? <option value={value}>{value}</option> : null}
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function PathTool({ options, from, to, selectedNode, onChange, onPickMode }: PathToolProps) {
  const [open, setOpen] = useState(false);
  const active = Boolean(from || to);
  return (
    <Popover
      title="Trace a path between two parts"
      open={open}
      onOpenChange={setOpen}
      pressed={active}
      width={340}
      triggerLabel="Trace a path between two parts"
      trigger={
        <>
          <Route size={14} aria-hidden /> Path
        </>
      }
    >
      <div className="col" style={{ gap: 10 }}>
        <p className="small muted" style={{ margin: 0 }}>
          Shows the chain of known relationships from one part to another. If no path is known from the analysis, the map says so.
        </p>
        <NodeSelect id="ax-path-from" label="From" value={from} options={options} onChange={(v) => onChange(v, to)} />
        <div className="row wrap" style={{ gap: 6 }}>
          <button type="button" className="btn sm" disabled={!selectedNode} onClick={() => onChange(selectedNode, to)}>
            Use selection
          </button>
          <button
            type="button"
            className="btn sm"
            onClick={() => {
              setOpen(false);
              onPickMode('from');
            }}
          >
            <MousePointerClick size={13} aria-hidden /> Pick on map
          </button>
        </div>
        <NodeSelect id="ax-path-to" label="To" value={to} options={options} onChange={(v) => onChange(from, v)} />
        <div className="row wrap" style={{ gap: 6 }}>
          <button type="button" className="btn sm" disabled={!selectedNode} onClick={() => onChange(from, selectedNode)}>
            Use selection
          </button>
          <button
            type="button"
            className="btn sm"
            onClick={() => {
              setOpen(false);
              onPickMode('to');
            }}
          >
            <MousePointerClick size={13} aria-hidden /> Pick on map
          </button>
        </div>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <button type="button" className="btn sm ghost" disabled={!from && !to} onClick={() => onChange(to, from)}>
            <ArrowDownUp size={13} aria-hidden /> Swap
          </button>
          <button type="button" className="btn sm" disabled={!active} onClick={() => onChange(null, null)}>
            <X size={13} aria-hidden /> Clear path
          </button>
        </div>
      </div>
    </Popover>
  );
}
