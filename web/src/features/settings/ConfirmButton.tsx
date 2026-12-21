/** A button for something that cannot be undone: the first press asks, the second does it. Nothing else on the page moves. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '../../components/ui';

interface ConfirmButtonProps {
  /** what is on the button: a text, or an icon with `label` */
  children: ReactNode;
  label?: string;
  icon?: boolean;
  /** "Delete this note?" */
  question: string;
  /** "Delete" */
  confirm: string;
  keep?: string;
  busy?: boolean;
  onConfirm: () => void;
}

export function ConfirmButton({ children, label, icon, question, confirm, keep = 'Keep it', busy, onConfirm }: ConfirmButtonProps) {
  const [asking, setAsking] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  const safe = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef(false);
  // the pressed button goes away: the keyboard continues on the harmless choice, and returns afterwards
  useEffect(() => {
    if (asking) safe.current?.focus();
    else if (wasAsking.current) first.current?.focus();
    wasAsking.current = asking;
  }, [asking]);
  if (!asking) {
    return (
      <Button ref={first} size="sm" variant={icon ? 'ghost' : 'danger'} icon={icon} aria-label={label} onClick={() => setAsking(true)}>
        {children}
      </Button>
    );
  }
  return (
    <span className="confirm" role="group" aria-label={question}>
      <span>{question}</span>
      <Button size="sm" variant="danger" loading={busy} onClick={onConfirm}>
        {confirm}
      </Button>
      <Button ref={safe} size="sm" onClick={() => setAsking(false)}>
        {keep}
      </Button>
    </span>
  );
}
