/** What the reader has done with an idea: an icon and a word. Nothing for an idea that was never opened. */
import { CircleCheck, CircleDot, Eye, RotateCcw, UserCheck, type LucideIcon } from 'lucide-react';
import type { MasteryState } from '@codeatlas/shared';
import { Status } from '../../components/ui';
import { PROGRESS_WORDS } from './progressModel';

const ICONS: Record<Exclude<MasteryState, 'not-explored' | 'needs-review'>, LucideIcon> = {
  explored: Eye,
  'self-reported': UserCheck,
  practiced: CircleDot,
  demonstrated: CircleCheck,
};

export function ProgressMark({ state, due }: { state: MasteryState | undefined; due?: boolean }) {
  if (!state || state === 'not-explored') return null;
  if (due || state === 'needs-review') {
    return (
      <Status tone="warn" icon={<RotateCcw size={13} aria-hidden />}>
        {PROGRESS_WORDS['needs-review']}
      </Status>
    );
  }
  const Icon = ICONS[state];
  return (
    <span className="learn-mark">
      <Icon size={15} aria-hidden /> {PROGRESS_WORDS[state]}
    </span>
  );
}
