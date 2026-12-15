/**
 * Accessible modal dialog built on the native <dialog> element (top layer, focus containment,
 * Escape to close, focus restoration). Content is only mounted while open so forms reset.
 */
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import './project.css';

export function Dialog({
  open,
  onClose,
  title,
  description,
  icon,
  children,
  footer,
  size = 'md',
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      try {
        d.showModal();
      } catch {
        d.setAttribute('open', '');
      }
    } else if (!open && d.open) {
      d.close();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={`ca-dialog ${size}`}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onClose={() => {
        if (open) onClose();
      }}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => {
        // click on the backdrop (the dialog element itself, outside the inner panel)
        if (e.target === ref.current) onClose();
      }}
    >
      {open ? (
        <div className="ca-dialog-inner">
          <div className="ca-dialog-header">
            {icon ? <span className="ca-dialog-icon" aria-hidden>{icon}</span> : null}
            <div className="grow">
              <h2 id={titleId} className="ca-dialog-title">
                {title}
              </h2>
              {description ? (
                <p id={descId} className="small muted" style={{ margin: 0 }}>
                  {description}
                </p>
              ) : null}
            </div>
            <button type="button" className="btn ghost sm icon" onClick={onClose} aria-label="Close dialog">
              <X size={16} aria-hidden />
            </button>
          </div>
          <div className="ca-dialog-body">{children}</div>
          {footer ? <div className="ca-dialog-footer">{footer}</div> : null}
        </div>
      ) : null}
    </dialog>
  );
}
