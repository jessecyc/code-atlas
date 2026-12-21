/**
 * AI: whether it is on, then the few things that can be changed. Without a key there is only the one button that sets
 * everything up (features/ai/AiSetupDialog).
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { AiAccessInfo, AiSettings as Ai, AiTestResponse, AppSettings, UiLanguage } from '@codeatlas/shared';
import { Button, ErrorState, Notice, Section } from '../../components/ui';
import { api, errorMessage, postJson } from '../../lib/api';
import { useProfile } from '../../lib/hooks';
import { AiSlotView } from '../ai/AiSlot';
import { refreshAi } from '../ai/aiState';
import { useAiSetup } from '../ai/setupStore';
import { AiProjects } from './AiProjects';
import { AiUsage } from './AiUsage';
import { ConfirmButton } from './ConfirmButton';
import { ModelChoice } from './ModelChoice';
import { LIMIT_FIELD, MonthlyLimit } from './MonthlyLimit';
import { useSaveProfile, useSaveSettings } from './saveSettings';
import { Setting, SettingList, SwitchSetting } from './Setting';

/** 0 keeps CodeAtlas from writing anything by itself; any other number lets it write the overview of a project. */
const BY_ITSELF = 50;

export function AiSettings({ settings }: { settings: AppSettings }) {
  const { ai } = settings;
  const setUp = useAiSetup((s) => s.open);
  if (!ai.credentialConfigured) {
    return (
      <Section id="ai" title="AI">
        <AiSlotView
          gives="AI is not set up"
          note="With your own Anthropic key, Claude can write a plain summary of a project, explain a part, a step or a line of code, and answer your questions. Everything else works without it."
          action={
            <Button variant="primary" onClick={() => setUp({ projectId: null })}>
              Set up AI
            </Button>
          }
        />
      </Section>
    );
  }
  return (
    <Section id="ai" title="AI">
      <AiRows ai={ai} />
      <AiProjects on={ai.enabled} />
      <AiUsage capUsd={ai.monthlySpendCapUsd} />
    </Section>
  );
}

function AiRows({ ai }: { ai: Ai }) {
  const save = useSaveSettings();
  const setUp = useAiSetup((s) => s.open);
  const on = ai.enabled && ai.disclosureAccepted;
  const turn = (next: boolean) => {
    // what is sent has to be read and accepted once
    if (next && !ai.disclosureAccepted) setUp({ projectId: null });
    else save.mutate({ ai: { enabled: next, provider: 'anthropic' } });
  };
  // the switch says on or off; anything else is a problem to solve
  const problem = on && ai.access && ai.access.state !== 'ready' ? ai.access : null;
  return (
    <>
      {problem ? (
        <div className="settings-problem">
          <Notice tone="warn" title="AI is on, but cannot be used right now" actions={problem.action ? <ProblemAction action={problem.action} /> : undefined}>
            {problem.message}
          </Notice>
        </div>
      ) : null}
      <SettingList label="AI">
        <SwitchSetting
          title={on ? 'AI is on' : 'AI is off'}
          note={on ? 'It is used only for the projects you allow below.' : 'Nothing is sent to Anthropic. Texts that were written before stay readable.'}
          on={on}
          busy={save.isPending}
          onChange={turn}
        />
        <KeySetting ai={ai} />
        <ModelChoice model={ai.model} />
        <MonthlyLimit capUsd={ai.monthlySpendCapUsd} />
        <LanguageSetting />
        <SwitchSetting
          title="Write the summary of a project by itself"
          note="When you open a project you allowed AI for, or read it again, its summary is written once if it has none yet. This costs money: Anthropic charges it to your key. A summary you delete is not written again by itself. Everything else is written only when you ask for it."
          on={ai.maxCallsPerAnalysis > 0}
          busy={save.isPending}
          onChange={(next) => save.mutate({ ai: { maxCallsPerAnalysis: next ? BY_ITSELF : 0 } })}
        />
      </SettingList>
      {save.error ? <ErrorState title="It could not be saved" {...errorMessage(save.error)} /> : null}
    </>
  );
}

/** The one step that solves the problem, on this page. Allowing a project is done in the list below. */
function ProblemAction({ action }: { action: NonNullable<AiAccessInfo['action']> }) {
  const qc = useQueryClient();
  const setUp = useAiSetup((s) => s.open);
  const test = useMutation({ mutationFn: () => postJson<AiTestResponse>(api.aiTest()), onSettled: () => refreshAi(qc) });
  const run = () => {
    switch (action.kind) {
      case 'set-up':
      case 'replace-key':
        return setUp({ projectId: null, replaceKey: action.kind === 'replace-key' });
      case 'raise-limit': {
        const field = document.getElementById(LIMIT_FIELD);
        field?.scrollIntoView({ block: 'center' });
        return field?.focus({ preventScroll: true });
      }
      case 'retry':
        return test.mutate();
      case 'allow-project':
        return undefined;
    }
  };
  if (action.kind === 'allow-project') return null;
  return (
    <Button size="sm" loading={test.isPending} onClick={run}>
      {action.label}
    </Button>
  );
}

const KEY_FROM_OUTSIDE =
  'It comes from ANTHROPIC_API_KEY, a setting of this computer or of the .env file of CodeAtlas. A key that you save here is used instead of it.';

function KeySetting({ ai }: { ai: Ai }) {
  const qc = useQueryClient();
  const save = useSaveSettings();
  const setUp = useAiSetup((s) => s.open);
  const test = useMutation({ mutationFn: () => postJson<AiTestResponse>(api.aiTest()), onSettled: () => refreshAi(qc) });
  const own = ai.credentialSource === 'settings';
  return (
    <Setting
      title="Your key"
      note={own ? 'Saved on this computer only, not encrypted. It is never shown again.' : KEY_FROM_OUTSIDE}
      control={
        <>
          <Button size="sm" loading={test.isPending} onClick={() => test.mutate()}>
            Try it
          </Button>
          <Button size="sm" onClick={() => setUp({ projectId: null, replaceKey: true })}>
            {own ? 'Replace' : 'Save another one'}
          </Button>
          {own ? (
            <ConfirmButton question="Remove the key?" confirm="Remove" busy={save.isPending} onConfirm={() => save.mutate({ ai: { apiKey: null } })}>
              Remove
            </ConfirmButton>
          ) : null}
        </>
      }
    >
      {test.data?.ok ? <p className="setting-ok" role="status">It works: {test.data.model} has answered.</p> : null}
      {test.data && !test.data.ok ? <ErrorState title="It does not work" message={test.data.error?.message ?? 'Anthropic did not answer.'} recovery={test.data.error?.recovery} /> : null}
      {test.error ? <ErrorState title="It could not be tried" {...errorMessage(test.error)} /> : null}
      {save.error ? <ErrorState title="The key could not be removed" {...errorMessage(save.error)} /> : null}
    </Setting>
  );
}

const LANGUAGES: { value: UiLanguage; label: string }[] = [
  { value: 'en', label: 'English' },
  { value: 'zh-Hant', label: '繁體中文' },
];

function LanguageSetting() {
  const profile = useProfile();
  const save = useSaveProfile();
  return (
    <Setting
      title="AI writes in"
      note="Words quoted from your project stay in their own language."
      control={
        <select className="select" aria-label="Language of the texts AI writes" value={profile.data?.language ?? 'en'} disabled={!profile.data || save.isPending} onChange={(e) => save.mutate({ language: e.target.value as UiLanguage })}>
          {LANGUAGES.map((l) => (
            <option key={l.value} value={l.value}>
              {l.label}
            </option>
          ))}
        </select>
      }
    />
  );
}
