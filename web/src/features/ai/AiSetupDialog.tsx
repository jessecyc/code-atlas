/**
 * "Set up AI" on the page where it was asked for: what is sent, what it costs, a key, two decisions, one button. Then
 * the text that was waiting is requested, so the reader continues where they were.
 * Only what is missing is asked: with a key already there, no key field; outside a project, no project question.
 */
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import type { AiGenerateRequest, AiTestResponse, AppSettings, ProjectPatchRequest, SettingsPatch } from '@codeatlas/shared';
import { Button } from '../../components/Button';
import { ErrorState, Skeleton } from '../../components/feedback';
import { api, ApiRequestError, errorMessage, insightApi, patchJson, postJson, putJson } from '../../lib/api';
import { useProject, useSettings } from '../../lib/hooks';
import { dollars } from '../../lib/words';
import { Dialog } from '../project/Dialog';
import { toast } from '../project/toast';
import { refreshAi } from './aiState';
import { checkApiKey, CONSOLE_URL } from './apiKey';
import { useAiSetup, type AiSetupRequest } from './setupStore';
import './ai.css';

export function AiSetupDialog() {
  const { request, close } = useAiSetup();
  const [dirty, setDirty] = useState(false);
  const done = () => {
    setDirty(false);
    close();
  };
  return (
    <Dialog open={request !== null} onClose={done} dirty={dirty} title="Set up AI" description="Claude, an AI by Anthropic, writes explanations from your code. You pay Anthropic for what you use.">
      {request ? <SetupForm request={request} onDirty={setDirty} onDone={done} /> : null}
    </Dialog>
  );
}

interface Answers {
  key: string;
  understood: boolean;
  allowProject: boolean;
}

function SetupForm({ request, onDirty, onDone }: { request: AiSetupRequest; onDirty: (dirty: boolean) => void; onDone: () => void }) {
  const settings = useSettings();
  const project = useProject(request.projectId ?? '');
  const [answers, setAnswers] = useState<Answers>({ key: '', understood: false, allowProject: false });
  const turnOn = useTurnOn(request, onDone);
  const change = (patch: Partial<Answers>) => {
    const next = { ...answers, ...patch };
    setAnswers(next);
    onDirty(Boolean(next.key));
  };

  if (settings.error) return <ErrorState title="The settings could not be loaded" {...errorMessage(settings.error)} onRetry={() => void settings.refetch()} />;
  if (!settings.data || (request.projectId && project.isPending)) return <Skeleton lines={6} label="Loading the settings" />;

  const { ai } = settings.data;
  const needsKey = !ai.credentialConfigured || Boolean(request.replaceKey) || ai.access?.state === 'key-rejected';
  const needsAgreement = !ai.disclosureAccepted;
  const needsProject = Boolean(project.data && !project.data.project.aiConsent);
  const keyCheck = checkApiKey(answers.key);
  const missing = [
    needsKey && (!answers.key.trim() || keyCheck.error) ? 'a key' : '',
    needsAgreement && !answers.understood ? 'your agreement' : '',
    needsProject && !answers.allowProject ? 'permission for this project' : '',
  ].filter(Boolean);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (missing.length || turnOn.isPending) return;
    turnOn.mutate({ key: needsKey ? answers.key.trim() : null, projectId: needsProject ? request.projectId : null });
  };

  return (
    <form className="ai-setup" onSubmit={submit}>
      <dl className="ai-setup-facts">
        <dt>What is sent</dt>
        <dd>Short parts of the code and the README that a text is about, and your own questions. Passwords and keys that CodeAtlas finds are taken out first. Files that usually hold secrets, such as .env, are never sent.</dd>
        <dt>To whom</dt>
        <dd>Only to Anthropic. Its rules for API data apply, and what was sent cannot be called back.</dd>
        <dt>What it costs</dt>
        <dd>
          You pay Anthropic for every text and answer, and Settings shows the sum.{' '}
          {ai.monthlySpendCapUsd === null ? 'No monthly limit is set.' : `CodeAtlas stops at ${dollars(ai.monthlySpendCapUsd)} a month.`} You can change the limit there.
        </dd>
      </dl>
      {needsKey ? <KeyField value={answers.key} check={keyCheck} onChange={(key) => change({ key })} /> : <p>Your key is already saved on this computer.</p>}
      {needsAgreement ? (
        <Tick checked={answers.understood} onChange={(understood) => change({ understood })}>
          I understand what is sent, to whom, and that it costs money.
        </Tick>
      ) : null}
      {needsProject ? (
        <Tick checked={answers.allowProject} onChange={(allowProject) => change({ allowProject })}>
          Use AI for {project.data?.project.name}. Other projects stay as they are.
        </Tick>
      ) : null}
      {turnOn.error ? <ErrorState title="AI is not on yet" {...errorMessage(turnOn.error)} /> : null}
      <div className="ai-setup-end">
        <span className="small muted" role="status">
          {turnOn.isPending ? 'Saving, then trying the connection…' : missing.length ? `Still needed: ${missing.join(', ')}.` : 'The connection is tried once. That costs less than a cent.'}
        </span>
        <Button type="submit" variant="primary" disabled={missing.length > 0} loading={turnOn.isPending}>
          Turn on AI
        </Button>
      </div>
    </form>
  );
}

function Tick({ checked, onChange, children }: { checked: boolean; onChange: (checked: boolean) => void; children: ReactNode }) {
  return (
    <label className="choice">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

function KeyField({ value, check, onChange }: { value: string; check: ReturnType<typeof checkApiKey>; onChange: (key: string) => void }) {
  const id = useId();
  return (
    <div className="ai-setup-key">
      <label htmlFor={id}>Your key</label>
      <input
        id={id}
        className="input mono"
        type="password"
        name="codeatlas-anthropic-key"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        data-1p-ignore
        data-lpignore="true"
        placeholder="sk-ant-…"
        maxLength={600}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={Boolean(check.error) || undefined}
        aria-describedby={`${id}-hint`}
      />
      <span id={`${id}-hint`} className={check.error ? 'ai-setup-hint error' : 'ai-setup-hint'}>
        {check.error ?? check.warning ?? 'Saved on this computer only, not encrypted, and never shown again.'}
      </span>
      <HowToGetAKey />
    </div>
  );
}

function HowToGetAKey() {
  return (
    <details className="small">
      <summary>How to get a key (about 3 minutes)</summary>
      <ol>
        <li>
          Open the{' '}
          <a href={CONSOLE_URL} target="_blank" rel="noopener noreferrer">
            Claude Console <ExternalLink size={12} aria-hidden />
            <span className="sr-only"> (opens in a new tab)</span>
          </a>{' '}
          and sign up or sign in. A Claude subscription does not cover this.
        </li>
        <li>
          Open <strong>Billing</strong> and add some credit. A few dollars is enough to try it.
        </li>
        <li>
          Open <strong>API keys</strong> and press <strong>Create key</strong>. Give it any name.
        </li>
        <li>
          Under <strong>Scope</strong> choose a workspace. A key for the whole <strong>Organization</strong> does not work here.
        </li>
        <li>Copy the key and paste it above. It is shown only once.</li>
      </ol>
    </details>
  );
}

/** Save key and agreement, try the connection, allow the project, then ask for the text that was waiting. */
function useTurnOn(request: AiSetupRequest, onDone: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, projectId }: { key: string | null; projectId: string | null }) => {
      const patch: SettingsPatch = { ai: { provider: 'anthropic', disclosureAccepted: true, enabled: true, ...(key ? { apiKey: key } : {}) } };
      qc.setQueryData(['settings'], await putJson<AppSettings>(api.settings(), patch));
      const test = await postJson<AiTestResponse>(api.aiTest());
      if (!test.ok) throw new ApiRequestError(0, test.error?.code ?? 'ai_test', test.error?.message ?? 'Anthropic did not answer.', test.error?.recovery);
      if (projectId) await patchJson<unknown>(api.project(projectId), { aiConsent: true } satisfies ProjectPatchRequest);
      if (request.projectId && request.items?.length) {
        // AI is on either way; if this one request fails, the waiting place offers its button again
        const body: AiGenerateRequest = { items: request.items };
        await postJson<unknown>(insightApi.aiGenerate(request.projectId, request.rev), body).catch(() => undefined);
      }
    },
    onSuccess: () => {
      toast(request.items?.length ? 'AI is on. Your text is being written.' : 'AI is on.');
      onDone();
    },
    onSettled: () => {
      refreshAi(qc);
      if (request.projectId) void qc.invalidateQueries({ queryKey: ['project', request.projectId] });
    },
  });
}
