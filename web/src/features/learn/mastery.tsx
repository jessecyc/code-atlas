/**
 * Mastery state display (BRD FR-14). Every state has a distinct icon AND text;
 * color is only a secondary cue. Opening content never yields practiced/demonstrated.
 */
import { Award, Circle, Dumbbell, Eye, History, UserCheck } from 'lucide-react';
import type { MasteryRecord, MasteryState } from '@codeatlas/shared';

export const MASTERY_STATES: MasteryState[] = ['not-explored', 'explored', 'self-reported', 'practiced', 'demonstrated', 'needs-review'];

export const MASTERY: Record<MasteryState, { label: string; short: string; Icon: typeof Circle; tone: string; help: string }> = {
  'not-explored': {
    label: 'Not explored',
    short: 'New',
    Icon: Circle,
    tone: 'var(--text-3)',
    help: 'You have not opened this yet.',
  },
  explored: {
    label: 'Explored',
    short: 'Explored',
    Icon: Eye,
    tone: 'var(--info)',
    help: 'You opened it. Opening content is not evidence of understanding.',
  },
  'self-reported': {
    label: 'Self-reported familiar',
    short: 'Familiar (self)',
    Icon: UserCheck,
    tone: 'var(--layer-actor)',
    help: 'You said you already know this. Not verified by a check.',
  },
  practiced: {
    label: 'Practiced',
    short: 'Practiced',
    Icon: Dumbbell,
    tone: 'var(--warn)',
    help: 'You answered a practice check correctly (or covered at least half of a self-explanation rubric).',
  },
  demonstrated: {
    label: 'Demonstrated',
    short: 'Demonstrated',
    Icon: Award,
    tone: 'var(--ok)',
    help: 'You answered at least two different checks correctly on the first try. Based on the checks described in the basis, not a credential.',
  },
  'needs-review': {
    label: 'Needs review',
    short: 'Review',
    Icon: History,
    tone: 'var(--danger)',
    help: 'Something this knowledge depends on changed in a newer revision, or you missed a check after demonstrating it.',
  },
};

/** "Known" for prerequisite skipping: the user said so or showed it. */
export function isKnown(state: MasteryState | undefined | null): boolean {
  return state === 'self-reported' || state === 'practiced' || state === 'demonstrated';
}

export function MasteryBadge({ state, basis, compact }: { state: MasteryState; basis?: string; compact?: boolean }) {
  const m = MASTERY[state];
  return (
    <span
      className="badge mastery-badge"
      style={{ color: m.tone, borderColor: 'currentColor', background: 'transparent' }}
      title={basis ? `${m.label} — ${basis}` : `${m.label}: ${m.help}`}
    >
      <m.Icon size={12} aria-hidden />
      <span>{compact ? m.short : m.label}</span>
    </span>
  );
}

export function MasteryFor({ record, compact }: { record: MasteryRecord | null | undefined; compact?: boolean }) {
  return <MasteryBadge state={record?.state ?? 'not-explored'} basis={record?.basis} compact={compact} />;
}

export function MasteryLegend() {
  return (
    <ul className="mastery-legend" aria-label="Mastery states">
      {MASTERY_STATES.map((s) => {
        const m = MASTERY[s];
        return (
          <li key={s} title={m.help}>
            <span className="row" style={{ gap: 4, color: m.tone }}>
              <m.Icon size={12} aria-hidden />
              <span style={{ color: 'var(--text-2)' }}>{m.label}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
