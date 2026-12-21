/**
 * Small panel opened by a button: menus of the bar, the list of further places, short help. Escape and a press outside
 * close it, focus moves in on opening and back to the button on closing. It stays inside the window on small screens.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { nextInMenu } from './listOrder';
import './project.css';

/** smallest distance to the window's edge */
const EDGE = 8;
const FOCUSABLE = 'a[href], button:not([disabled]), input, select, textarea, [tabindex="0"]';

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
  /** accessible name of the button */
  triggerLabel: string;
  triggerClassName?: string;
  title?: string;
  children: ReactNode | ((close: () => void) => ReactNode);
  align?: 'start' | 'end';
  width?: number;
  /** "menu" for a list of links and commands */
  hasPopup?: 'dialog' | 'menu';
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();

  const close = useCallback(() => {
    setOpen(false);
    btn.current?.focus();
  }, []);

  useLayoutEffect(() => {
    const p = panel.current;
    if (!open || !p) return;
    const box = p.getBoundingClientRect();
    const right = document.documentElement.clientWidth - EDGE;
    const shift = box.right > right ? right - box.right : box.left < EDGE ? EDGE - box.left : 0;
    if (shift) p.style.transform = `translateX(${shift}px)`;
    // below the window's lower edge: open upwards when there is more room above
    const trigger = btn.current?.getBoundingClientRect();
    if (trigger && box.bottom > window.innerHeight - EDGE && trigger.top > window.innerHeight - trigger.bottom) p.classList.add('up');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPress = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        // an open dialog or panel behind this one stays open
        e.preventDefault();
        close();
        return;
      }
      // in a menu ↑ and ↓ go from one item to the next (Help > Keyboard says so), also out of a row of choices such as
      // Light / Dark, which keeps ← and → for itself; a field keeps all its keys
      const p = panel.current;
      const at = document.activeElement;
      if (hasPopup !== 'menu' || !p || !p.contains(at) || at?.matches('input, select, textarea')) return;
      const next = nextInMenu([...p.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.tabIndex >= 0), at, e.key);
      if (!next) return;
      e.preventDefault();
      e.stopPropagation();
      next.focus();
    };
    document.addEventListener('mousedown', onPress);
    document.addEventListener('keydown', onKey, true);
    panel.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    return () => {
      document.removeEventListener('mousedown', onPress);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, close, hasPopup]);

  return (
    <span className="ca-popover-wrap" ref={wrap}>
      <button
        ref={btn}
        type="button"
        className={triggerClassName}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? id : undefined}
        aria-label={triggerLabel}
        title={triggerLabel}
        onClick={() => setOpen((o) => !o)}
      >
        {trigger}
      </button>
      {open ? (
        <div id={id} ref={panel} tabIndex={-1} className={`ca-popover ${align} ${hasPopup}`} role="dialog" aria-label={title ?? triggerLabel} style={{ width }}>
          {title ? <div className="ca-popover-title">{title}</div> : null}
          {typeof children === 'function' ? children(close) : children}
        </div>
      ) : null}
    </span>
  );
}
