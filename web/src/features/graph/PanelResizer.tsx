/**
 * Keyboard- and pointer-operable panel splitter (role="separator", arrow keys resize by 16px).
 */
import { useRef } from 'react';

export function PanelResizer({
  label,
  value,
  min,
  max,
  side,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  /** which panel this splitter resizes: the left panel grows when dragging right, the right panel shrinks */
  side: 'left' | 'right';
  onChange: (v: number) => void;
}) {
  const start = useRef<{ x: number; v: number } | null>(null);
  return (
    <div
      className="ax-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(value)}
      tabIndex={0}
      onPointerDown={(e) => {
        start.current = { x: e.clientX, v: value };
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!start.current) return;
        const dx = e.clientX - start.current.x;
        onChange(start.current.v + (side === 'left' ? dx : -dx));
      }}
      onPointerUp={(e) => {
        start.current = null;
        (e.target as HTMLElement).releasePointerCapture(e.pointerId);
      }}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 48 : 16;
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          onChange(value + (side === 'left' ? -step : step));
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          onChange(value + (side === 'left' ? step : -step));
        } else if (e.key === 'Home') {
          e.preventDefault();
          onChange(min);
        } else if (e.key === 'End') {
          e.preventDefault();
          onChange(max);
        }
      }}
    />
  );
}
