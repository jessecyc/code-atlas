/**
 * Accessible modal dialog built on the native <dialog> element (top layer, focus containment, Escape to close, focus
 * restoration). Content is only mounted while open, so forms reset. With `dirty`, nothing typed is lost by accident:
 * a press outside does nothing, and Escape or the cross asks first.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from '../../components/Button';
import './project.css';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  /** something was typed or chosen that closing would lose */
  dirty?: boolean;
  icon?: ReactNode;
}

export function Dialog({ open, onClose, title, description, icon, children, footer, size = 'md', dirty = false }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();
  const [asking, setAsking] = useState(false);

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
    if (!open) setAsking(false);
  }, [open]);

  const requestClose = () => {
    if (dirty) setAsking(true);
    else onClose();
  };
  const onEscape = () => {
    if (asking) setAsking(false);
    else requestClose();
  };

  return (
    <dialog
      ref={ref}
      className={`ca-dialog ${size}`}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onClose={() => {
        if (open) onClose();
      }}
      onKeyDown={(e) => {
        // handled here as well as in onCancel: without a click before it, the browser closes a dialog without asking
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        onEscape();
      }}
      onCancel={(e) => {
        e.preventDefault();
        onEscape();
      }}
      onMouseDown={(e) => {
        // a press on the backdrop: the dialog element itself, outside the inner panel
        if (e.target === ref.current && !dirty) onClose();
      }}
    >
      {open ? (
        <div className="ca-dialog-inner">
          <div className="ca-dialog-header">
            {icon ? (
              <span className="ca-dialog-icon" aria-hidden>
                {icon}
              </span>
            ) : null}
            <div className="grow">
              <h2 id={titleId} className="ca-dialog-title">
                {title}
              </h2>
              {description ? (
                <p id={descId} className="ca-dialog-text">
                  {description}
                </p>
              ) : null}
            </div>
            <Button variant="ghost" size="sm" icon onClick={requestClose} aria-label="Close">
              <X size={16} aria-hidden />
            </Button>
          </div>
          <div className="ca-dialog-body">{children}</div>
          {asking ? <DiscardQuestion onKeep={() => setAsking(false)} onDiscard={onClose} /> : footer ? <div className="ca-dialog-footer">{footer}</div> : null}
        </div>
      ) : null}
    </dialog>
  );
}

function DiscardQuestion({ onKeep, onDiscard }: { onKeep: () => void; onDiscard: () => void }) {
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => keep.current?.focus(), []);
  return (
    <div className="ca-dialog-footer" role="alertdialog" aria-label="Discard what you entered?">
      <strong className="grow">Discard what you entered?</strong>
      <Button variant="danger" onClick={onDiscard}>
        Discard
      </Button>
      <Button ref={keep} variant="primary" onClick={onKeep}>
        Keep editing
      </Button>
    </div>
  );
}
