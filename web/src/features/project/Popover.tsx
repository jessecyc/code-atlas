/**
 * Lightweight disclosure popover: a trigger button that toggles a non-modal panel.
 * Escape and outside clicks close it; focus returns to the trigger. Used for the project
 * switcher, revision menu, depth control and live job status in the headers.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import './project.css';

export function Popover({
  trigger,
  triggerLabel,
  triggerClassName = 'btn ghost sm',
  title,
  children,
  align = 'start',
  width = 320,
  hasPopup = 'dialog',
}: {
  trigger: ReactNode;
  /** accessible name for the trigger button */
  triggerLabel: string;
  triggerClassName?: string;
  title?: string;
  children: ReactNode | ((close: () => void) => ReactNode);
  align?: 'start' | 'end';
  width?: number;
  hasPopup?: 'dialog' | 'menu' | 'listbox';
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();

  const close = useCallback((restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus) btn.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    // move focus into the panel for keyboard users
    const first = panel.current?.querySelector<HTMLElement>('a[href], button:not([disabled]), input, select, textarea, [tabindex="0"]');
    first?.focus();
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);

  return (
    <div className="ca-popover-wrap" ref={wrap}>
      <button
        ref={btn}
        type="button"
        className={triggerClassName}
        aria-expanded={open}
        aria-haspopup={hasPopup === 'dialog' ? 'dialog' : undefined}
        aria-controls={open ? id : undefined}
        aria-label={triggerLabel}
        title={triggerLabel}
        onClick={() => setOpen((o) => !o)}
      >
        {trigger}
      </button>
      {open ? (
        <div
          id={id}
          ref={panel}
          className={`ca-popover ${align}`}
          role={hasPopup === 'dialog' ? 'dialog' : undefined}
          aria-label={title ?? triggerLabel}
          style={{ width }}
        >
          {title ? <div className="ca-popover-title">{title}</div> : null}
          {typeof children === 'function' ? children(() => close()) : children}
        </div>
      ) : null}
    </div>
  );
}
