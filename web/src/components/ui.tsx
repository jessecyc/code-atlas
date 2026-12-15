/**
 * Shared UI primitives. Keep these small and accessible; feature components compose them.
 */
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { AlertTriangle, CircleHelp, Info, Loader2, RefreshCw } from 'lucide-react';
import type { Depth } from '@codeatlas/shared';
import { DEPTH_LABELS } from '@codeatlas/shared';

type BtnVariant = 'default' | 'primary' | 'ghost' | 'danger';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: BtnVariant;
  size?: 'md' | 'sm';
  icon?: boolean;
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'default', size = 'md', icon, loading, className, children, disabled, type, ...rest },
  ref,
) {
  const cls = ['btn', variant !== 'default' ? variant : '', size === 'sm' ? 'sm' : '', icon ? 'icon' : '', className ?? '']
    .filter(Boolean)
    .join(' ');
  return (
    <button ref={ref} type={type ?? 'button'} className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <Loader2 size={14} className="spin-icon" aria-hidden /> : null}
      {children}
    </button>
  );
});

export function Badge({ tone, children, title }: { tone?: 'ok' | 'warn' | 'danger' | 'info' | 'accent'; children: ReactNode; title?: string }) {
  return (
    <span className={`badge ${tone ?? ''}`} title={title}>
      {children}
    </span>
  );
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <span role="status" className="row small muted">
      <span className="spinner" aria-hidden />
      <span>{label}…</span>
    </span>
  );
}

export function LoadingState({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="state-box" style={{ padding: 'var(--s-8)', display: 'grid', placeItems: 'center' }}>
      <Spinner label={label} />
    </div>
  );
}

export function EmptyState({ title, children, action, icon }: { title: string; children?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="empty-state" style={{ padding: 'var(--s-8)', textAlign: 'center', color: 'var(--text-2)' }}>
      <div style={{ marginBottom: 8, color: 'var(--text-3)' }}>{icon ?? <Info size={22} aria-hidden />}</div>
      <h3>{title}</h3>
      {children ? <div className="small muted" style={{ maxWidth: 520, margin: '0 auto 12px' }}>{children}</div> : null}
      {action}
    </div>
  );
}

export function ErrorState({ title = 'Something went wrong', message, recovery, onRetry }: { title?: string; message: string; recovery?: string; onRetry?: () => void }) {
  return (
    <div className="callout danger" role="alert">
      <div className="row" style={{ fontWeight: 600 }}>
        <AlertTriangle size={16} aria-hidden /> {title}
      </div>
      <div style={{ marginTop: 4 }}>{message}</div>
      {recovery ? <div className="small" style={{ marginTop: 4 }}><strong>What you can do:</strong> {recovery}</div> : null}
      {onRetry ? (
        <Button size="sm" style={{ marginTop: 8 }} onClick={onRetry}>
          <RefreshCw size={13} aria-hidden /> Retry
        </Button>
      ) : null}
    </div>
  );
}

export function Callout({ tone = 'info', children, title }: { tone?: 'info' | 'warn' | 'danger' | 'ok'; children: ReactNode; title?: string }) {
  return (
    <div className={`callout ${tone}`}>
      {title ? <div style={{ fontWeight: 600, marginBottom: 2 }}>{title}</div> : null}
      {children}
    </div>
  );
}

/** Independent explanation-depth selector (D0..D5). Depth != architecture level. */
export function DepthControl({
  value,
  onChange,
  compact,
  label = 'Explanation depth',
  maxMeaningful,
}: {
  value: Depth;
  onChange: (d: Depth) => void;
  compact?: boolean;
  label?: string;
  /** depths above this are rendered as "not meaningful" */
  maxMeaningful?: Depth;
}) {
  const depths: Depth[] = [0, 1, 2, 3, 4, 5];
  return (
    <div role="radiogroup" aria-label={label} className="depth-control row" style={{ gap: 2 }}>
      {!compact ? <span className="xs subtle" style={{ marginRight: 4 }}>{label}</span> : null}
      {depths.map((d) => {
        const disabled = maxMeaningful !== undefined && d > maxMeaningful;
        return (
          <button
            key={d}
            type="button"
            role="radio"
            aria-checked={value === d}
            className="btn sm"
            aria-pressed={value === d}
            title={DEPTH_LABELS[d] + (disabled ? ' (not meaningful for this topic)' : '')}
            onClick={() => onChange(d)}
            style={{ minWidth: 30, opacity: disabled ? 0.5 : 1 }}
          >
            D{d}
          </button>
        );
      })}
    </div>
  );
}

export function HelpTip({ text }: { text: string }) {
  return (
    <span title={text} aria-label={text} role="img" style={{ display: 'inline-flex', color: 'var(--text-3)', cursor: 'help' }}>
      <CircleHelp size={13} aria-hidden />
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd>{children}</kbd>;
}

export function Section({ title, actions, children, id }: { title: ReactNode; actions?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="card card-pad" aria-labelledby={id ? `${id}-title` : undefined}>
      <div className="row" style={{ marginBottom: 'var(--s-3)' }}>
        <h3 id={id ? `${id}-title` : undefined} className="grow" style={{ margin: 0 }}>
          {title}
        </h3>
        {actions}
      </div>
      {children}
    </section>
  );
}
