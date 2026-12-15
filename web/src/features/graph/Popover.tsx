/**
 * Small accessible popover (non-modal dialog): trigger with aria-expanded, Escape / outside click
 * closes and returns focus to the trigger, first focusable element receives focus on open.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

export interface PopoverProps {
  /** visible trigger content */
  trigger: ReactNode;
  /** accessible name of the trigger (when the trigger is icon-only) */
  triggerLabel?: string;
  title: string;
  children: ReactNode | ((close: () => void) => ReactNode);
  align?: 'start' | 'end';
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  triggerClassName?: string;
  disabled?: boolean;
  width?: number;
  pressed?: boolean;
}

export function Popover({ trigger, triggerLabel, title, children, align = 'start', open: controlled, onOpenChange, triggerClassName, disabled, width = 320, pressed }: PopoverProps) {
  const [uncontrolled, setUncontrolled] = useState(false);
  const open = controlled ?? uncontrolled;
  const setOpen = (v: boolean) => {
    if (controlled === undefined) setUncontrolled(v);
    onOpenChange?.(v);
  };
  const id = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const setOpenRef = useRef(setOpen);
  setOpenRef.current = setOpen;

  useEffect(() => {
    if (!open) return;
    const first = panelRef.current?.querySelector<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
    first?.focus();
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpenRef.current(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <div className="ax-popover-wrap" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName ?? 'btn sm'}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? id : undefined}
        aria-label={triggerLabel}
        aria-pressed={pressed}
        title={triggerLabel}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        {trigger}
      </button>
      {open ? (
        <div
          id={id}
          ref={panelRef}
          role="dialog"
          aria-label={title}
          className={`ax-popover ax-popover--${align}`}
          style={{ width }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              close();
            }
          }}
        >
          {typeof children === 'function' ? children(close) : children}
        </div>
      ) : null}
    </div>
  );
}
