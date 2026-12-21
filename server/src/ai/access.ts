/**
 * The one answer to "can AI be used right now?": a state, one plain sentence and the next step. Settings, the project
 * pages and every run that writes text use this answer, so they can never disagree.
 */
import type { AiAccessInfo } from '@codeatlas/shared';

/** A problem with the key, the account or the model that stays until somebody changes something. */
export type ProviderProblem = 'key-rejected' | 'billing' | 'no-permission' | 'unknown-model';

const PROBLEM_BY_CODE: Record<string, ProviderProblem> = {
  invalid_key: 'key-rejected',
  billing: 'billing',
  permission_denied: 'no-permission',
  model_not_found: 'unknown-model',
};

/** null: the failure says nothing about the next request (a network problem, for example) */
export function lastingProblem(errorCode: string | null | undefined): ProviderProblem | null {
  return (errorCode && PROBLEM_BY_CODE[errorCode]) || null;
}

export interface AccessFacts {
  hasKey: boolean;
  /** switched on, and what is sent was accepted */
  enabled: boolean;
  /** this project may send code; true when no project is meant */
  allowed: boolean;
  problem: ProviderProblem | null;
  model: string;
  monthSpendUsd: number;
  capUsd: number | null;
  /** what the next request (and those under way) will probably cost */
  neededUsd: number;
}

type Answer = Pick<AiAccessInfo, 'state' | 'message' | 'action'>;

const usd = (n: number): string => `$${n.toFixed(2)}`;

function answer(f: AccessFacts): Answer {
  if (!f.hasKey) return { state: 'no-key', message: 'This needs your own Anthropic key.', action: { label: 'Set up AI', kind: 'set-up' } };
  if (!f.enabled) return { state: 'off', message: 'AI is turned off.', action: { label: 'Turn on AI', kind: 'set-up' } };
  if (f.problem === 'key-rejected') {
    return { state: 'key-rejected', message: 'Anthropic rejected your key.', action: { label: 'Replace key', kind: 'replace-key' } };
  }
  if (!f.allowed) {
    return { state: 'not-allowed', message: 'AI is on, but not for this project yet.', action: { label: 'Allow for this project', kind: 'allow-project' } };
  }
  return limitAnswer(f) ?? problemAnswer(f) ?? { state: 'ready', message: 'AI is on.', action: null };
}

function limitAnswer({ capUsd, monthSpendUsd, neededUsd }: AccessFacts): Answer | null {
  if (capUsd === null || (monthSpendUsd < capUsd && monthSpendUsd + neededUsd <= capUsd)) return null;
  const message =
    monthSpendUsd >= capUsd
      ? `This month's AI limit (${usd(capUsd)}) is used up.`
      : `This would cost about ${usd(neededUsd)}, and ${usd(capUsd - monthSpendUsd)} is left of this month's AI limit (${usd(capUsd)}).`;
  return { state: 'limit-reached', message, action: { label: 'Change limit', kind: 'raise-limit' } };
}

const PROBLEM_TEXT: Record<Exclude<ProviderProblem, 'key-rejected'>, (model: string) => string> = {
  billing: () => 'Anthropic did not accept the last request because the account needs credits or a payment method.',
  'no-permission': (model) => `Your key may not use the model ${model}; choose another one in Settings.`,
  'unknown-model': (model) => `Anthropic does not know the model ${model}; choose another one in Settings.`,
};

function problemAnswer({ problem, model }: AccessFacts): Answer | null {
  if (problem === null || problem === 'key-rejected') return null;
  return { state: 'provider-problem', message: PROBLEM_TEXT[problem](model), action: { label: 'Try again', kind: 'retry' } };
}

export function describeAccess(f: AccessFacts): AiAccessInfo {
  return { ...answer(f), model: f.model, monthSpendUsd: f.monthSpendUsd, capUsd: f.capUsd };
}

/** An explicit request may go ahead in spite of a remembered account or model problem: it is how the user tries again. */
export function mayAskFor(access: AiAccessInfo, trigger: 'user' | 'automatic'): boolean {
  return access.state === 'ready' || (trigger === 'user' && access.state === 'provider-problem');
}
