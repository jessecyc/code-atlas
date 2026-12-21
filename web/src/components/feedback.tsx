/** States and messages: status pill, notice, empty, error, waiting, help. */
import type { ReactNode } from 'react';
import { AlertTriangle, CircleHelp, Info, RefreshCw } from 'lucide-react';
import { Popover } from '../features/project/Popover';
import { Button } from './Button';

type Tone = 'ok' | 'warn' | 'danger' | 'info';

/** A state the reader may need to act on. Properties and counts are plain text, not pills. */
export function Status({ tone, icon, children }: { tone?: Tone; icon?: ReactNode; children: ReactNode }) {
  return (
    <span className={tone ? `ui-status ${tone}` : 'ui-status'}>
      {icon}
      {children}
    </span>
  );
}

/** One message about this page. `warn` and `danger` are only for things that need attention. */
export function Notice({ tone = 'info', title, children, actions }: { tone?: Tone; title?: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  const Icon = tone === 'warn' || tone === 'danger' ? AlertTriangle : Info;
  return (
    <div className={`ui-notice ${tone}`} role={tone === 'danger' ? 'alert' : undefined}>
      <Icon size={18} aria-hidden />
      <div className="ui-notice-text">
        {title ? <strong>{title}</strong> : null}
        {children}
      </div>
      {actions}
    </div>
  );
}

/** Nothing here: say what is true, why, and offer one way on. */
export function EmptyState({
  title,
  children,
  action,
}: {
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  /** not shown; pages that are not rebuilt yet still pass one */
  icon?: ReactNode;
}) {
  return (
    <div className="ui-empty">
      <h2>{title}</h2>
      {children ? <div className="ui-empty-text">{children}</div> : null}
      {action}
    </div>
  );
}

/** Something failed: what happened, what helps, and a way to try again. */
export function ErrorState({ title = 'Something went wrong', message, recovery, onRetry }: { title?: string; message: string; recovery?: string; onRetry?: () => void }) {
  return (
    <Notice
      tone="danger"
      title={title}
      actions={
        onRetry ? (
          <Button size="sm" onClick={onRetry}>
            <RefreshCw size={13} aria-hidden /> Try again
          </Button>
        ) : null
      }
    >
      {message}
      {recovery ? <div>{recovery}</div> : null}
    </Notice>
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

/** Text that is still loading: `lines` bars of the same height as the lines that will replace them. */
export function Skeleton({ lines = 1, label = 'Loading' }: { lines?: number; label?: string }) {
  return (
    <div role="status">
      <span className="sr-only">{label}…</span>
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className="ui-skeleton" style={{ width: lines > 1 && i === lines - 1 ? '62%' : '100%' }} aria-hidden />
      ))}
    </div>
  );
}

/** A list that is still loading; its rows are as high as the real ones, so the page does not jump. */
export function ListSkeleton({ rows = 4, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <div role="status">
      <span className="sr-only">{label}…</span>
      <div className="ui-list" aria-hidden>
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="ui-row">
            <div className="ui-row-main">
              <span className="ui-row-title">
                <span className="ui-skeleton" style={{ width: `${38 + ((i * 17) % 30)}%` }} />
              </span>
              <span className="ui-row-note">
                <span className="ui-skeleton" style={{ width: `${55 + ((i * 23) % 35)}%` }} />
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** A whole page that is still loading: the title line and one list. */
export function LoadingState({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="ui-page">
      <div className="ui-head" aria-hidden>
        <span className="ui-skeleton" style={{ width: 'min(320px, 70%)', height: 'var(--text-2xl)' }} />
      </div>
      <ListSkeleton label={label} />
    </div>
  );
}

/** A short explanation behind a small button. Works with touch, keyboard and screen readers, unlike a hover text. */
export function HelpTip({ text }: { text: string }) {
  return (
    <Popover trigger={<CircleHelp size={15} aria-hidden />} triggerLabel="What is this?" triggerClassName="ui-help" width={280}>
      {text}
    </Popover>
  );
}
