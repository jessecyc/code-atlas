/** Icon + text for every flow step kind and transition kind (meaning never by color alone). */
import {
  AlertTriangle,
  CircleHelp,
  CornerDownLeft,
  CornerDownRight,
  Database,
  DatabaseZap,
  ExternalLink,
  Globe,
  LayoutTemplate,
  MousePointerClick,
  Repeat,
  ShieldCheck,
  Shuffle,
  Split,
  Timer,
} from 'lucide-react';
import type { FlowStepKind, FlowTransition } from '@codeatlas/shared';

export const STEP_KIND: Record<FlowStepKind, { label: string; Icon: typeof Globe }> = {
  trigger: { label: 'Trigger', Icon: MousePointerClick },
  call: { label: 'Call', Icon: CornerDownRight },
  request: { label: 'Request', Icon: Globe },
  validate: { label: 'Validate', Icon: ShieldCheck },
  decision: { label: 'Decision', Icon: Split },
  transform: { label: 'Transform', Icon: Shuffle },
  read: { label: 'Read data', Icon: Database },
  write: { label: 'Write data', Icon: DatabaseZap },
  return: { label: 'Return', Icon: CornerDownLeft },
  error: { label: 'Error', Icon: AlertTriangle },
  'async-handoff': { label: 'Async hand-off', Icon: Timer },
  render: { label: 'Render', Icon: LayoutTemplate },
  'external-call': { label: 'External call', Icon: ExternalLink },
  loop: { label: 'Loop', Icon: Repeat },
  unresolved: { label: 'Unresolved', Icon: CircleHelp },
};

export const TRANSITION_KIND: Record<FlowTransition['kind'], { label: string; Icon: typeof Globe | null }> = {
  normal: { label: 'Next', Icon: null },
  branch: { label: 'Branch', Icon: Split },
  error: { label: 'Error path', Icon: AlertTriangle },
  async: { label: 'Async', Icon: Timer },
  loop: { label: 'Loop', Icon: Repeat },
};
