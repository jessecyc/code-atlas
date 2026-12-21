/** Choosing one of a few ways to see the same thing. */
import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { TEXT_LEVELS, type TextLevel } from '@codeatlas/shared';
import { useTextLevel } from '../lib/hooks';

export interface SegmentOption<T extends string> {
  value: T;
  label: ReactNode;
  hint?: string;
}

/** One choice out of two to five. Arrow keys move the choice, Tab leaves the group (radio group pattern). */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  size = 'md',
}: {
  label: string;
  options: SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: 'md' | 'sm';
}) {
  const group = useRef<HTMLDivElement>(null);
  const move = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = (options.findIndex((o) => o.value === value) + step + options.length) % options.length;
    onChange(options[next].value);
    group.current?.querySelectorAll('button')[next]?.focus();
  };
  return (
    <div ref={group} role="radiogroup" aria-label={label} className={size === 'sm' ? 'ui-seg small' : 'ui-seg'} onKeyDown={move}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} tabIndex={o.value === value ? 0 : -1} title={o.hint} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

const LEVEL_OPTIONS: SegmentOption<TextLevel>[] = TEXT_LEVELS.map((l) => ({ value: l.level, label: l.label, hint: l.hint }));

/**
 * In plain words / How it works / In depth. Without `value` it is the reader's choice for the whole app, remembered for
 * the next visit. Show it only where the text really changes.
 */
export function LevelSwitch({ value, onChange, size = 'sm' }: { value?: TextLevel; onChange?: (level: TextLevel) => void; size?: 'md' | 'sm' }) {
  const [remembered, remember] = useTextLevel();
  return <Segmented label="How the text is written" options={LEVEL_OPTIONS} value={value ?? remembered} onChange={onChange ?? remember} size={size} />;
}
