/**
 * Short confirmations at the bottom of the screen ("Saved", "The file was downloaded"), announced politely.
 * Errors are shown beside the action instead, where they stay until they are solved.
 */
import { create } from 'zustand';
import { Link } from 'react-router-dom';
import { CheckCircle2, Info, X } from 'lucide-react';
import { Button } from '../../components/Button';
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

const MAX_SHOWN = 4;
/** a message with a link stays longer: it has to be read and then reached */
const SHOWN_MS = 6000;
const SHOWN_WITH_LINK_MS = 12_000;

let seq = 0;

export const useToasts = create<ToastState>((set, get) => ({
  toasts: [],
  push: (t) => {
    const id = ++seq;
    set({ toasts: [...get().toasts.slice(1 - MAX_SHOWN), { ...t, id }] });
    setTimeout(() => get().dismiss(id), t.link ? SHOWN_WITH_LINK_MS : SHOWN_MS);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((x) => x.id !== id) }),
}));

export function toast(message: string, opts: { tone?: Toast['tone']; link?: Toast['link'] } = {}) {
  useToasts.getState().push({ message, tone: opts.tone ?? 'ok', link: opts.link });
}

export function ToastRegion() {
  const { toasts, dismiss } = useToasts();
  return (
    <div className="ca-toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="ca-toast">
          {t.tone === 'ok' ? <CheckCircle2 size={16} aria-hidden /> : <Info size={16} aria-hidden />}
          <span className="grow">{t.message}</span>
          {t.link ? (
            <Link to={t.link.to} onClick={() => dismiss(t.id)}>
              {t.link.label}
            </Link>
          ) : null}
          <Button variant="ghost" size="sm" icon aria-label="Close this message" onClick={() => dismiss(t.id)}>
            <X size={14} aria-hidden />
          </Button>
        </div>
      ))}
    </div>
  );
}
