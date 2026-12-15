/**
 * Minimal toast notifications (polite live region). Used for confirmations such as
 * "Bookmark saved" or "Export downloaded". Errors are shown inline next to the action instead.
 */
import { create } from 'zustand';
import { Link } from 'react-router-dom';
import { CheckCircle2, Info, X } from 'lucide-react';
import './project.css';

export interface Toast {
  id: number;
  message: string;
  tone: 'ok' | 'info';
  link?: { to: string; label: string };
}

interface ToastState {
  toasts: Toast[];
  push: (t: Omit<Toast, 'id'>) => void;
  dismiss: (id: number) => void;
}

let seq = 0;

export const useToasts = create<ToastState>((set, get) => ({
  toasts: [],
  push: (t) => {
    const id = ++seq;
    set({ toasts: [...get().toasts.slice(-3), { ...t, id }] });
    setTimeout(() => get().dismiss(id), 6000);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((x) => x.id !== id) }),
}));

export function toast(message: string, opts: { tone?: Toast['tone']; link?: Toast['link'] } = {}) {
  useToasts.getState().push({ message, tone: opts.tone ?? 'ok', link: opts.link });
}

export function ToastRegion() {
  const toasts = useToasts((s) => s.toasts);
  const dismiss = useToasts((s) => s.dismiss);
  return (
    <div className="ca-toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`ca-toast ${t.tone}`}>
          {t.tone === 'ok' ? <CheckCircle2 size={16} aria-hidden /> : <Info size={16} aria-hidden />}
          <span className="grow">{t.message}</span>
          {t.link ? (
            <Link to={t.link.to} onClick={() => dismiss(t.id)}>
              {t.link.label}
            </Link>
          ) : null}
          <button type="button" className="btn ghost sm icon" aria-label="Dismiss notification" onClick={() => dismiss(t.id)}>
            <X size={14} aria-hidden />
          </button>
        </div>
      ))}
    </div>
  );
}
