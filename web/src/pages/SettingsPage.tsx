/**
 * Settings (BRD §11, §16, §17): learner profile, AI provider with explicit disclosure and
 * write-only credential, GitHub access (write-only read-only token), usage, privacy & data
 * inventory (incl. folders this browser remembers), appearance.
 */
import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Circle,
  Database,
  ExternalLink,
  FolderSync,
  Gauge,
  GitBranch,
  KeyRound,
  ListChecks,
  Monitor,
  Moon,
  Palette,
  PlugZap,
  RotateCcw,
  ShieldCheck,
  Sun,
  UserRound,
  Wallet,
} from 'lucide-react';
import type { AiSettings, AiTestResponse, AppSettings, LearnerProfile, PrivacyResponse, SettingsPatch, UsageResponse } from '@codeatlas/shared';
import { api, errorMessage, getJson, postJson, putJson } from '../lib/api';
import { useProfile, useSettings } from '../lib/hooks';
import { useUi } from '../state/ui';
import { Markdown } from '../components/Markdown';
import { Button, Callout, ErrorState, LoadingState } from '../components/ui';
import { ProfileForm, toDraft, type ProfileDraft } from '../features/project/ProfileForm';
import { Dialog } from '../features/project/Dialog';
import { useDocumentTitle, useProjects } from '../features/project/hooks';
import { formatDate } from '../features/project/format';
import { toast } from '../features/project/toast';
import { GITHUB_STATUS_KEY, tokenSourceLabel, useGitHubStatus } from '../features/project/GitHubRepoPicker';
import { checkGitHubToken } from '../features/project/githubUrl';
import { folderMemoryAvailable, forgetAllFolders, listRememberedFolders } from '../features/project/folderAccess';
import '../features/project/pages.css';

const TABS = [
  { id: 'profile', label: 'Profile', Icon: UserRound },
  { id: 'ai', label: 'AI provider', Icon: Bot },
  { id: 'github', label: 'GitHub access', Icon: GitBranch },
  { id: 'usage', label: 'Usage', Icon: Wallet },
  { id: 'privacy', label: 'Privacy & data', Icon: ShieldCheck },
  { id: 'appearance', label: 'Appearance', Icon: Palette },
] as const;
type TabId = (typeof TABS)[number]['id'];

export function SettingsPage() {
  useDocumentTitle('Settings');
  const [sp, setSp] = useSearchParams();
  const tab = (TABS.find((t) => t.id === sp.get('tab'))?.id ?? 'profile') as TabId;
  const select = (id: TabId) => {
    const next = new URLSearchParams(sp);
    next.set('tab', id);
    setSp(next, { replace: true });
  };
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const i = TABS.findIndex((t) => t.id === tab);
    let n = -1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') n = (i + 1) % TABS.length;
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') n = (i + TABS.length - 1) % TABS.length;
    else if (e.key === 'Home') n = 0;
    else if (e.key === 'End') n = TABS.length - 1;
    if (n >= 0) {
      e.preventDefault();
      select(TABS[n].id);
      document.getElementById(`settings-tab-${TABS[n].id}`)?.focus();
    }
  };

  return (
    <div className="page ca-page settings-page">
      <header className="page-head">
        <div className="grow">
          <h1>Settings</h1>
          <p className="muted page-lede">Your learning profile, optional AI provider, optional GitHub access, usage, privacy and appearance. All stored on this computer.</p>
        </div>
      </header>
      <div className="settings-layout">
        <div className="settings-tabs" role="tablist" aria-label="Settings sections" aria-orientation="vertical">
          {TABS.map((t) => (
            <button
              key={t.id}
              id={`settings-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              aria-controls={`settings-panel-${t.id}`}
              tabIndex={tab === t.id ? 0 : -1}
              className={`settings-tab ${tab === t.id ? 'on' : ''}`}
              onClick={() => select(t.id)}
              onKeyDown={onKey}
            >
              <t.Icon size={16} aria-hidden /> {t.label}
            </button>
          ))}
        </div>
        <div id={`settings-panel-${tab}`} role="tabpanel" aria-labelledby={`settings-tab-${tab}`} className="settings-panel" tabIndex={0}>
          {tab === 'profile' ? <ProfileTab /> : null}
          {tab === 'ai' ? <AiTab /> : null}
          {tab === 'github' ? <GitHubTab /> : null}
          {tab === 'usage' ? <UsageTab /> : null}
          {tab === 'privacy' ? <PrivacyTab /> : null}
          {tab === 'appearance' ? <AppearanceTab /> : null}
        </div>
      </div>
    </div>
  );
}

function PanelHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div style={{ marginBottom: 'var(--s-4)' }}>
      <h2 style={{ marginBottom: 4 }}>{title}</h2>
      {children ? <p className="muted small" style={{ margin: 0 }}>{children}</p> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------- profile

function ProfileTab() {
  const qc = useQueryClient();
  const profile = useProfile();
  const projects = useProjects(true);
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  useEffect(() => {
    if (profile.data) setDraft(toDraft(profile.data));
  }, [profile.data]);
  const projectNames = useMemo(() => Object.fromEntries((projects.data ?? []).map((p) => [p.id, p.name])), [projects.data]);
  const dirty = Boolean(draft && profile.data && JSON.stringify(draft) !== JSON.stringify(toDraft(profile.data)));

  const save = useMutation({
    mutationFn: (d: ProfileDraft) => putJson<LearnerProfile>(api.profile(), { ...d, onboardingCompleted: true, onboardingSkipped: false }),
    onSuccess: (p) => {
      qc.setQueryData(['profile'], p);
      toast('Profile saved.');
    },
  });
  const reset = useMutation({
    mutationFn: () => postJson<LearnerProfile>(api.resetProfile()),
    onSuccess: (p) => {
      qc.setQueryData(['profile'], p);
      setConfirmReset(false);
      toast('Profile reset to defaults.');
    },
  });

  if (profile.isLoading || (!draft && !profile.error)) return <LoadingState label="Loading your profile" />;
  if (profile.error || !draft) return <ErrorState title="Could not load your profile" {...errorMessage(profile.error)} onRetry={() => void profile.refetch()} />;

  return (
    <div className="col" style={{ gap: 'var(--s-4)' }}>
      <PanelHead title="Learning profile">
        Shapes starting points and default explanation depth. Self-reported familiarity is kept separate from what you demonstrate in checks.
        {profile.data?.updatedAt ? ` Last updated ${formatDate(profile.data.updatedAt)}.` : ''}
      </PanelHead>
      <ProfileForm value={draft} onChange={(p) => setDraft((d) => ({ ...(d ?? toDraft(null)), ...p }))} mode="full" projectNames={projectNames} />
      {save.error ? <ErrorState title="Could not save" {...errorMessage(save.error)} /> : null}
      <div className="sticky-actions">
        <Button variant="primary" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate(draft)}>
          Save profile
        </Button>
        <Button disabled={!dirty} onClick={() => profile.data && setDraft(toDraft(profile.data))}>
          Discard changes
        </Button>
        <span className="grow" />
        <Button variant="danger" onClick={() => setConfirmReset(true)}>
          <RotateCcw size={14} aria-hidden /> Reset profile
        </Button>
      </div>
      <Callout title="Resetting learning progress">
        Progress is tracked per concept and per project. To reset it, open a concept (or a project’s Learn page) and choose <em>Reset progress</em> — you can
        also correct a state there if a recommendation was wrong. Resetting the profile does not delete progress.
      </Callout>
      <Dialog
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        title="Reset your learning profile?"
        icon={<RotateCcw size={18} />}
        size="sm"
        footer={
          <>
            <Button onClick={() => setConfirmReset(false)}>Cancel</Button>
            <Button variant="danger" loading={reset.isPending} onClick={() => reset.mutate()}>
              Reset profile
            </Button>
          </>
        }
      >
        <p style={{ marginTop: 0 }}>Goals, familiarity, depth defaults and overrides return to their defaults. Your notes, bookmarks and learning progress are not affected.</p>
        {reset.error ? <ErrorState title="Reset failed" {...errorMessage(reset.error)} /> : null}
      </Dialog>
    </div>
  );
}

// ---------------------------------------------------------------------------- AI provider

/** models offered in the picker (any other model id can be typed as a custom model) */
const MODEL_CHOICES = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (default)', note: 'Most capable for explanations and answers. About $4 / $20 per million input / output tokens.' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', note: 'Faster and about half the price of Opus: $2 / $10 per million tokens.' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', note: 'Fastest and cheapest: $0.10 / $0.50 per million tokens. Simpler answers.' },
] as const;
const CUSTOM_MODEL = '__custom__';
const MODEL_ID_RE = /^[A-Za-z0-9._:[\]-]+$/;
const CONSOLE_URL = 'https://platform.claude.com/';
const MAX_CALLS_LIMIT = 500;
const MAX_CAP_USD = 100_000;

type StepState = 'done' | 'todo' | 'problem';

interface AiDraft {
  modelChoice: string;
  customModel: string;
  capMode: 'cap' | 'none';
  cap: string;
  maxCalls: string;
}

function draftFrom(ai: AiSettings): AiDraft {
  const known = MODEL_CHOICES.some((m) => m.id === ai.model);
  return {
    modelChoice: known ? ai.model : CUSTOM_MODEL,
    customModel: known ? '' : ai.model,
    capMode: ai.monthlySpendCapUsd === null ? 'none' : 'cap',
    cap: ai.monthlySpendCapUsd === null ? '20' : String(ai.monthlySpendCapUsd),
    maxCalls: String(ai.maxCallsPerAnalysis),
  };
}

/** Client-side sanity check of a pasted key (the server validates again; the key is never echoed). */
function checkApiKey(raw: string): { error?: string; warning?: string } {
  const k = raw.trim();
  if (!k) return {};
  if (/\s/.test(k)) return { error: 'The key must not contain spaces or line breaks. Copy it again from the Claude Console.' };
  if (/[^\x21-\x7e]/.test(k)) return { error: 'The key contains characters an API key never has. Copy it again from the Claude Console.' };
  if (k.length > 500) return { error: 'That is too long to be an API key.' };
  if (k.startsWith('sk-ant-admin')) return { warning: 'This looks like an Admin API key. CodeAtlas needs a regular API key (Claude Console → API keys).' };
  if (!k.startsWith('sk-ant-')) return { warning: 'Anthropic API keys normally start with “sk-ant-”. You can still save it; Test connection will tell you whether it works.' };
  return {};
}

function usd(n: number): string {
  return n > 0 && n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
}

function duration(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function keySourceText(source: AiSettings['credentialSource']): string {
  if (source === 'settings') return 'saved in CodeAtlas on this computer';
  if (source === 'env') return 'from ANTHROPIC_API_KEY (environment variable or the .env file)';
  return 'not set';
}

function StepIcon({ state }: { state: StepState }) {
  const color = state === 'done' ? 'var(--ok)' : state === 'problem' ? 'var(--warn)' : 'var(--text-3)';
  const Icon = state === 'done' ? CheckCircle2 : state === 'problem' ? AlertTriangle : Circle;
  return (
    <span aria-hidden style={{ color, flex: 'none', display: 'inline-flex', marginTop: 1 }}>
      <Icon size={18} />
    </span>
  );
}

const STEP_STATE_LABEL: Record<StepState, string> = { done: 'done', todo: 'still to do', problem: 'needs attention' };

function StepHeading({ id, n, title, state }: { id: string; n: number; title: string; state: StepState }) {
  return (
    <h3 id={id} className="row" style={{ gap: 8, marginTop: 0 }}>
      <StepIcon state={state} /> Step {n}: {title}
      <span className="sr-only"> ({STEP_STATE_LABEL[state]})</span>
    </h3>
  );
}

/** scroll a step section into view and move keyboard focus to it */
function jumpTo(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  el.focus({ preventScroll: true });
}

function AiTab() {
  const qc = useQueryClient();
  const settings = useSettings();
  const projects = useProjects(false);
  const usage = useQuery({ queryKey: ['usage'], queryFn: ({ signal }) => getJson<UsageResponse>(api.usage(), signal) });
  const ai = settings.data?.ai;
  const [draft, setDraft] = useState<AiDraft | null>(null);
  const [key, setKey] = useState('');
  useEffect(() => {
    if (ai) setDraft(draftFrom(ai));
  }, [ai]);

  const test = useMutation({
    mutationFn: () => postJson<AiTestResponse>(api.aiTest()),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['usage'] });
    },
  });
  const put = useMutation({
    mutationFn: (patch: SettingsPatch) => putJson<AppSettings>(api.settings(), patch),
    onSuccess: (s, patch) => {
      qc.setQueryData(['settings'], s);
      void qc.invalidateQueries({ queryKey: ['usage'] });
      const p = patch.ai ?? {};
      if ('apiKey' in p) {
        setKey('');
        test.reset();
        toast(p.apiKey ? 'API key saved on this computer. It will not be shown again. Use “Test connection” to check it.' : 'The saved API key was removed.');
      } else if (p.disclosureAccepted !== undefined && Object.keys(p).length <= 2) {
        toast(p.disclosureAccepted ? 'Disclosure accepted.' : 'Disclosure withdrawn; AI is turned off.');
      } else if (p.enabled !== undefined && Object.keys(p).length <= 2) {
        toast(p.enabled ? 'AI explanations turned on.' : 'AI explanations turned off. Everything keeps working offline.');
      } else toast('AI settings saved.');
    },
  });

  if (settings.isLoading || (!draft && !settings.error)) return <LoadingState label="Loading settings" />;
  if (settings.error || !ai || !draft) return <ErrorState title="Could not load settings" {...errorMessage(settings.error)} onRetry={() => void settings.refetch()} />;

  // ---- derived state
  const keyCheck = checkApiKey(key);
  const testResult = test.data ?? null;
  const keyRejected = testResult?.ok === false && testResult.error?.code === 'invalid_key';
  const activeProjects = (projects.data ?? []).filter((p) => !p.archived);
  const consenting = activeProjects.filter((p) => p.aiConsent);
  const month = usage.data;
  const capReached = Boolean(month && month.capUsd !== null && month.estimatedCostUsd >= month.capUsd);

  const steps: { n: number; id: string; title: string; state: StepState; detail: string }[] = [
    {
      n: 1,
      id: 'ai-step-key',
      title: 'Add your Anthropic API key',
      state: !ai.credentialConfigured ? 'todo' : keyRejected ? 'problem' : 'done',
      detail: !ai.credentialConfigured
        ? 'No key yet. Paste one below, or set ANTHROPIC_API_KEY in the .env file.'
        : keyRejected
          ? 'Anthropic rejected the key in the last connection test. Replace it.'
          : `Key ${keySourceText(ai.credentialSource)}${testResult?.ok ? ' · connection test passed' : ''}.`,
    },
    {
      n: 2,
      id: 'ai-step-disclosure',
      title: 'Accept the data-handling disclosure',
      state: ai.disclosureAccepted ? 'done' : 'todo',
      detail: ai.disclosureAccepted ? 'Accepted.' : 'Read what is sent to Anthropic and accept it.',
    },
    {
      n: 3,
      id: 'ai-step-enable',
      title: 'Turn on AI explanations',
      state: ai.enabled && ai.provider !== 'none' ? 'done' : 'todo',
      detail: ai.enabled && ai.provider !== 'none' ? 'On.' : 'AI is off. Turn it on after steps 1 and 2.',
    },
    {
      n: 4,
      id: 'ai-step-projects',
      title: 'Allow AI for a project',
      state: consenting.length ? 'done' : 'todo',
      detail: projects.isLoading
        ? 'Checking your projects…'
        : consenting.length
          ? `${consenting.length} of ${activeProjects.length} project${activeProjects.length === 1 ? '' : 's'} ${consenting.length === 1 ? 'allows' : 'allow'} AI.`
          : activeProjects.length
            ? 'No project allows AI yet. Each project asks separately (Workspace → Project settings).'
            : 'No projects yet. Import one and allow AI on the import page or in its Workspace.',
    },
  ];
  const nextStep = steps.find((s) => s.state !== 'done');
  const ready = !nextStep;

  // ---- model / limits form
  const modelId = draft.modelChoice === CUSTOM_MODEL ? draft.customModel.trim() : draft.modelChoice;
  const modelInvalid = !modelId || modelId.length > 100 || !MODEL_ID_RE.test(modelId);
  const capNum = draft.capMode === 'none' ? null : Number(draft.cap);
  const capInvalid = capNum !== null && (draft.cap.trim() === '' || !Number.isFinite(capNum) || capNum < 0 || capNum > MAX_CAP_USD);
  const maxCallsNum = Number(draft.maxCalls);
  const maxInvalid = draft.maxCalls.trim() === '' || !Number.isInteger(maxCallsNum) || maxCallsNum < 0 || maxCallsNum > MAX_CALLS_LIMIT;
  const dirty = modelId !== ai.model || capNum !== ai.monthlySpendCapUsd || maxCallsNum !== ai.maxCallsPerAnalysis;
  const chosenModelNote = MODEL_CHOICES.find((m) => m.id === draft.modelChoice)?.note;
  const savingKey = put.isPending && Boolean(put.variables?.ai && 'apiKey' in put.variables.ai);

  return (
    <div className="col" style={{ gap: 'var(--s-4)' }}>
      <PanelHead title="AI provider">
        Optional. With your own Anthropic API key, explanations and answers are written by Claude from your code, at any depth, and you can ask follow-up
        questions freely. Without AI, CodeAtlas still works fully offline: explanations are composed from analysis facts and a curated concept library,
        always labelled as such.
      </PanelHead>

      {/* ---------------------------------------------------------------- checklist */}
      <section className="card card-pad" aria-labelledby="ai-checklist">
        <h3 id="ai-checklist" className="row" style={{ gap: 6, marginTop: 0 }}>
          <ListChecks size={16} aria-hidden /> What AI needs
        </h3>
        <ol style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {steps.map((s) => (
            <li key={s.n} className="row" style={{ gap: 10, alignItems: 'flex-start', padding: '8px 0', borderTop: s.n > 1 ? '1px solid var(--border)' : undefined }}>
              <StepIcon state={s.state} />
              <div className="grow">
                <div>
                  <strong>
                    {s.n}. {s.title}
                  </strong>
                  <span className="sr-only"> ({STEP_STATE_LABEL[s.state]})</span>
                </div>
                <div className="small muted">{s.detail}</div>
              </div>
              <Button size="sm" onClick={() => jumpTo(`${s.id}-section`)} aria-label={`${s.state === 'done' ? 'Review' : 'Go to'} step ${s.n}: ${s.title}`}>
                {s.state === 'done' ? 'Review' : 'Go to step'}
              </Button>
            </li>
          ))}
        </ol>
        <div role="status" aria-live="polite" style={{ marginTop: 'var(--s-3)' }}>
          {capReached ? (
            <Callout tone="warn" title="Monthly spend cap reached">
              AI calls are paused until next month: {usd(month!.estimatedCostUsd)} of your {usd(month!.capUsd ?? 0)} cap is used. Raise or remove the cap
              below to continue; explanations keep working offline meanwhile.
            </Callout>
          ) : ready ? (
            <Callout tone="ok" title="AI is on">
              Explanations and answers in {consenting.length === 1 ? 'the project that allows AI' : `the ${consenting.length} projects that allow AI`} are
              written by <span className="mono">{ai.model}</span>. Each answer says whether AI was used and, if not, exactly why.
            </Callout>
          ) : (
            <Callout tone="info" title="AI is not running yet">
              Next: <strong>step {nextStep!.n}</strong> ({nextStep!.title}). Until all four steps are done, CodeAtlas answers offline and each answer names
              the missing step.
            </Callout>
          )}
        </div>
      </section>

      {/* ---------------------------------------------------------------- step 1: key */}
      <section className="card card-pad" aria-labelledby="ai-step-key" id="ai-step-key-section" tabIndex={-1}>
        <StepHeading id="ai-step-key" n={1} title="Add your Anthropic API key" state={steps[0].state} />
        <p className="small" style={{ marginTop: 0 }}>
          <KeyRound size={14} aria-hidden /> Current key: <strong>{keySourceText(ai.credentialSource)}</strong>.{' '}
          {ai.credentialSource === 'env' ? 'To change it, edit the variable or the .env file and restart CodeAtlas — or save a key here, which takes precedence.' : null}
        </p>
        <details className="small" style={{ marginBottom: 'var(--s-3)' }} open={!ai.credentialConfigured}>
          <summary>How to get a key (about 2 minutes)</summary>
          <ol className="bullets small" style={{ marginTop: 8 }}>
            <li>
              Sign in to the{' '}
              <a href={CONSOLE_URL} target="_blank" rel="noopener noreferrer">
                Claude Console <ExternalLink size={12} aria-hidden />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>{' '}
              (platform.claude.com). API usage is billed there, separately from a Claude.ai subscription.
            </li>
            <li>Under Billing, add credits (a few dollars is plenty to start).</li>
            <li>
              Open <strong>API keys</strong> → <strong>Create key</strong> and name it “CodeAtlas”. Under <strong>Scope</strong> choose a workspace, not Organization. Then copy the
              key (it starts with <span className="mono">sk-ant-</span>).
            </li>
            <li>Paste it below and press Save key, then Test connection.</li>
          </ol>
          <p className="xs subtle" style={{ margin: '4px 0 0' }}>
            Prefer not to store it in CodeAtlas? Put <span className="mono">ANTHROPIC_API_KEY=sk-ant-…</span> in the <span className="mono">.env</span> file in the
            CodeAtlas folder (it is git-ignored) and restart. Never commit a key to a repository.
          </p>
        </details>
        <form
          className="col"
          style={{ gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            const k = key.trim();
            if (k && !keyCheck.error) put.mutate({ ai: { apiKey: k } });
          }}
        >
          <label className="field" htmlFor="ai-key-input">
            {ai.credentialSource === 'settings' ? 'Replace the saved key' : 'Paste your API key'}
          </label>
          <div className="row wrap" style={{ gap: 8 }}>
            <input
              id="ai-key-input"
              className="input mono grow"
              type="password"
              name="codeatlas-anthropic-key"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              data-1p-ignore
              data-lpignore="true"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="sk-ant-…"
              maxLength={600}
              aria-invalid={Boolean(keyCheck.error) || undefined}
              aria-describedby="ai-key-hint"
              style={{ maxWidth: 460 }}
            />
            <Button type="submit" variant="primary" disabled={!key.trim() || Boolean(keyCheck.error)} loading={savingKey && Boolean(put.variables?.ai?.apiKey)}>
              Save key
            </Button>
            {ai.credentialSource === 'settings' ? (
              <Button variant="danger" onClick={() => put.mutate({ ai: { apiKey: null } })} loading={savingKey && put.variables?.ai?.apiKey === null}>
                Remove saved key
              </Button>
            ) : null}
          </div>
          <span id="ai-key-hint" className={`xs ${keyCheck.error ? 'error-text' : keyCheck.warning ? 'warn-text' : 'subtle'}`}>
            {keyCheck.error ??
              keyCheck.warning ??
              'Write-only: sent once to the CodeAtlas server on this computer (127.0.0.1), stored in its local database (not encrypted), used only for requests to api.anthropic.com, and never shown again or written to logs.'}
          </span>
        </form>

        <div className="row wrap" style={{ gap: 8, marginTop: 'var(--s-4)', alignItems: 'center' }}>
          <Button onClick={() => test.mutate()} loading={test.isPending} disabled={!ai.credentialConfigured}>
            <PlugZap size={14} aria-hidden /> Test connection
          </Button>
          <span className="xs subtle">
            {ai.credentialConfigured
              ? `Sends one tiny request to ${ai.model} (a fixed “reply OK” text, no code). It costs a fraction of a cent and counts toward your usage.`
              : 'Save a key first.'}
          </span>
        </div>
        <div role="status" aria-live="polite" style={{ marginTop: 8 }}>
          {test.isPending ? <p className="small muted" style={{ margin: 0 }}>Contacting Anthropic…</p> : null}
          {test.error ? <ErrorState title="Could not run the test" {...errorMessage(test.error)} /> : null}
          {testResult && !test.isPending ? (
            testResult.ok ? (
              <p className="small" style={{ margin: 0 }}>
                <span className="badge ok">Working</span> <span className="mono">{testResult.model}</span> answered
                {testResult.latencyMs !== null ? ` in ${duration(testResult.latencyMs)}` : ''}
                {testResult.usage
                  ? ` · ${testResult.usage.inputTokens.toLocaleString()} input / ${testResult.usage.outputTokens.toLocaleString()} output tokens · about ${usd(testResult.usage.estimatedCostUsd)}`
                  : ''}
                .
              </p>
            ) : (
              <ErrorState
                title="Connection test failed"
                message={testResult.error?.message ?? 'The test request failed.'}
                recovery={testResult.error?.recovery}
              />
            )
          ) : null}
        </div>
      </section>

      {/* ---------------------------------------------------------------- step 2: disclosure */}
      <section className="disclosure card card-pad" aria-labelledby="ai-step-disclosure" id="ai-step-disclosure-section" tabIndex={-1}>
        <StepHeading id="ai-step-disclosure" n={2} title="Accept the data-handling disclosure" state={steps[1].state} />
        <dl className="kv small">
          <dt className="subtle">What is sent</dt>
          <dd>
            For the explanation or question you request: selected, <strong>redacted</strong> code snippets (about 200 lines at most) and analysis facts (component
            summaries, relationships, flow steps). While a project is imported or refreshed: short redacted excerpts, to write summaries (set “Max AI calls per
            analysis” below to 0 to turn this off). Answers you write in Learn exercises, for feedback. Excluded files (such as
            .env files and keys) are never sent.
          </dd>
          <dt className="subtle">To whom</dt>
          <dd>
            Anthropic (api.anthropic.com), model <span className="mono">{ai.model}</span>.
          </dd>
          <dt className="subtle">Why</dt>
          <dd>To write explanations and answers grounded in your code. Every AI answer is labelled, and its citations are checked against the snapshot.</dd>
          <dt className="subtle">Retention</dt>
          <dd>Governed by Anthropic’s API data policy. CodeAtlas cannot recall data once it has been sent.</dd>
          <dt className="subtle">Cost</dt>
          <dd>Billed to your Anthropic account per token. CodeAtlas estimates and shows every call under Usage and can stop at a monthly cap.</dd>
        </dl>
        <label className="choice" style={{ marginTop: 'var(--s-3)' }}>
          <input
            type="checkbox"
            checked={ai.disclosureAccepted}
            disabled={put.isPending}
            onChange={(e) => put.mutate({ ai: e.target.checked ? { disclosureAccepted: true } : { disclosureAccepted: false, enabled: false } })}
          />
          <span className="choice-title">I understand what is sent, to whom and why.</span>
        </label>
        <p className="xs subtle" style={{ margin: '4px 0 0' }}>
          Saved immediately. Withdrawing it also turns AI off.
        </p>
      </section>

      {/* ---------------------------------------------------------------- step 3: enable */}
      <section className="card card-pad" aria-labelledby="ai-step-enable" id="ai-step-enable-section" tabIndex={-1}>
        <StepHeading id="ai-step-enable" n={3} title="Turn on AI explanations" state={steps[2].state} />
        <label className="switch">
          <input
            type="checkbox"
            checked={ai.enabled && ai.provider !== 'none'}
            disabled={put.isPending || (!ai.disclosureAccepted && !ai.enabled)}
            onChange={(e) => put.mutate({ ai: { enabled: e.target.checked, provider: 'anthropic' } })}
          />
          Use AI for explanations and answers
        </label>
        <p className="xs subtle" style={{ margin: '4px 0 0' }}>
          {!ai.disclosureAccepted ? 'Accept the disclosure (step 2) first. ' : ''}
          Saved immediately. Turning it off stops all AI calls; everything keeps working offline.
        </p>
        {ai.enabled && !ai.credentialConfigured ? (
          <Callout tone="warn">AI is on but no API key is configured, so no AI calls can be made. Add a key in step 1.</Callout>
        ) : null}
      </section>

      {/* ---------------------------------------------------------------- step 4: projects */}
      <section className="card card-pad" aria-labelledby="ai-step-projects" id="ai-step-projects-section" tabIndex={-1}>
        <StepHeading id="ai-step-projects" n={4} title="Allow AI for a project" state={steps[3].state} />
        <p className="small" style={{ marginTop: 0 }}>
          Each project asks for its own consent, so code you never meant to send stays offline. Allow it on the import page, or later in the project’s{' '}
          <strong>Workspace → Project settings → Allow AI explanations</strong>.
        </p>
        {projects.isLoading ? (
          <p className="small muted" style={{ margin: 0 }}>
            Loading projects…
          </p>
        ) : projects.error ? (
          <ErrorState title="Could not load projects" {...errorMessage(projects.error)} onRetry={() => void projects.refetch()} />
        ) : activeProjects.length ? (
          <ul className="bullets small" style={{ margin: 0 }}>
            {activeProjects.slice(0, 12).map((p) => (
              <li key={p.id}>
                {p.name} — {p.aiConsent ? <span className="badge ok">AI allowed</span> : <span className="badge">Offline only</span>}{' '}
                <Link to={`/p/${encodeURIComponent(p.id)}/workspace#project-settings`}>{p.aiConsent ? 'Change' : 'Allow AI'}</Link>
              </li>
            ))}
            {activeProjects.length > 12 ? <li className="muted">and {activeProjects.length - 12} more (see the project library)</li> : null}
          </ul>
        ) : (
          <p className="small" style={{ margin: 0 }}>
            No projects yet. <Link to="/import">Import a project</Link> and tick “Allow AI explanations” there.
          </p>
        )}
      </section>

      {/* ---------------------------------------------------------------- model + limits */}
      <section className="card card-pad" aria-labelledby="ai-model-limits">
        <h3 id="ai-model-limits" className="row" style={{ gap: 6, marginTop: 0 }}>
          <Gauge size={16} aria-hidden /> Model and limits
        </h3>
        <div className="form-grid">
          <label className="field">
            Model
            <select
              className="select"
              value={draft.modelChoice}
              onChange={(e) =>
                setDraft({ ...draft, modelChoice: e.target.value, customModel: e.target.value === CUSTOM_MODEL && !draft.customModel.trim() ? ai.model : draft.customModel })
              }
            >
              {MODEL_CHOICES.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
              <option value={CUSTOM_MODEL}>Other model id…</option>
            </select>
            <span className="xs subtle">{chosenModelNote ?? 'Any current Claude model id. Older models may not support the structured output CodeAtlas needs; use Test connection.'}</span>
          </label>
          {draft.modelChoice === CUSTOM_MODEL ? (
            <label className="field">
              Model id
              <input
                className="input mono"
                value={draft.customModel}
                onChange={(e) => setDraft({ ...draft, customModel: e.target.value })}
                spellCheck={false}
                placeholder="claude-…"
                maxLength={100}
                aria-invalid={modelInvalid || undefined}
              />
              <span className={`xs ${modelInvalid ? 'error-text' : 'subtle'}`}>
                {modelInvalid ? 'Enter a model id: letters, digits, dots, dashes, colons or brackets.' : 'Prices for unknown models are estimated at the Opus 5 rate.'}
              </span>
            </label>
          ) : null}
          <label className="field">
            Max AI calls per analysis
            <input
              className="input"
              type="number"
              min={0}
              max={MAX_CALLS_LIMIT}
              step={1}
              value={draft.maxCalls}
              onChange={(e) => setDraft({ ...draft, maxCalls: e.target.value })}
              aria-invalid={maxInvalid || undefined}
            />
            <span className={`xs ${maxInvalid ? 'error-text' : 'subtle'}`}>
              {maxInvalid
                ? `Enter a whole number from 0 to ${MAX_CALLS_LIMIT}.`
                : 'Optional AI summaries while a project is analyzed (each call covers up to 5 components). 0 turns them off. Questions and explanations you ask are not limited by this.'}
            </span>
          </label>
        </div>

        <fieldset className="fieldset" style={{ marginTop: 'var(--s-4)' }}>
          <legend>Monthly spend cap (estimated)</legend>
          <div className="col" style={{ gap: 8 }}>
            <label className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
              <input type="radio" name="ai-cap-mode" checked={draft.capMode === 'cap'} onChange={() => setDraft({ ...draft, capMode: 'cap' })} />
              <span>Stop AI calls when this month’s estimate reaches</span>
              <input
                className="input"
                type="number"
                min={0}
                max={MAX_CAP_USD}
                step={1}
                value={draft.cap}
                disabled={draft.capMode !== 'cap'}
                onChange={(e) => setDraft({ ...draft, cap: e.target.value })}
                aria-label="Monthly spend cap in US dollars"
                aria-invalid={capInvalid || undefined}
                style={{ width: 110 }}
              />
              <span>USD</span>
            </label>
            <label className="row" style={{ gap: 8, alignItems: 'center' }}>
              <input type="radio" name="ai-cap-mode" checked={draft.capMode === 'none'} onChange={() => setDraft({ ...draft, capMode: 'none' })} />
              <span>No monthly cap</span>
            </label>
          </div>
          {capInvalid ? <p className="xs error-text" style={{ margin: '6px 0 0' }}>Enter an amount from 0 to {MAX_CAP_USD.toLocaleString()}.</p> : null}
          {draft.capMode === 'none' ? (
            <div style={{ marginTop: 8 }}>
              <Callout tone="warn" title="No cap: CodeAtlas will not stop AI calls on its own">
                Every call is still metered and shown below and under <Link to="/settings?tab=usage">Usage</Link>. Your Anthropic account’s own spend limits and
                prepaid balance still apply — set a limit in the Claude Console if you want a hard stop.
              </Callout>
            </div>
          ) : null}
        </fieldset>

        <p className="small" style={{ margin: 'var(--s-3) 0 0' }}>
          This month so far:{' '}
          {month ? (
            <>
              <strong>{usd(month.estimatedCostUsd)}</strong> estimated over {month.aiCalls.toLocaleString()} AI call{month.aiCalls === 1 ? '' : 's'}
              {month.capUsd !== null ? ` (cap ${usd(month.capUsd)})` : ' (no cap)'}.
            </>
          ) : usage.isLoading ? (
            'loading…'
          ) : (
            'not available.'
          )}{' '}
          <Link to="/settings?tab=usage">Open usage</Link>
        </p>

        <div className="row" style={{ gap: 8, marginTop: 'var(--s-3)' }}>
          <Button
            variant="primary"
            disabled={!dirty || capInvalid || maxInvalid || modelInvalid}
            loading={put.isPending && put.variables?.ai?.maxCallsPerAnalysis !== undefined}
            onClick={() => put.mutate({ ai: { model: modelId, monthlySpendCapUsd: capNum, maxCallsPerAnalysis: maxCallsNum } })}
          >
            Save model and limits
          </Button>
          <Button disabled={!dirty} onClick={() => setDraft(draftFrom(ai))}>
            Discard changes
          </Button>
          {dirty ? <span className="xs warn-text">Unsaved changes</span> : null}
        </div>
      </section>
      {put.error ? <ErrorState title="Could not save" {...errorMessage(put.error)} /> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------- GitHub access

const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';

function GitHubTab() {
  const qc = useQueryClient();
  const settings = useSettings();
  const status = useGitHubStatus();
  const [token, setToken] = useState('');
  const gh = settings.data?.github;
  const source = status.data?.source ?? gh?.tokenSource ?? 'none';
  const check = checkGitHubToken(token);

  const put = useMutation({
    // write-only: the token goes once to the local server; the response never contains it
    mutationFn: (t: string | null) => putJson<AppSettings>(api.settings(), { github: { token: t } } satisfies SettingsPatch),
    onSuccess: (s, t) => {
      qc.setQueryData(['settings'], s);
      setToken('');
      void qc.invalidateQueries({ queryKey: GITHUB_STATUS_KEY });
      void qc.invalidateQueries({ queryKey: ['github-repos'] });
      toast(t ? 'Token saved on this computer. It will not be shown again. Checking it with GitHub…' : 'The stored GitHub token was removed.');
    },
  });

  let statusBody: ReactNode;
  if (status.isLoading) statusBody = <p className="small muted" style={{ margin: 0 }}>Checking with GitHub…</p>;
  else if (status.error) {
    statusBody = (
      <>
        <ErrorState title="Could not check GitHub access" {...errorMessage(status.error)} />
        {gh ? (
          <p className="small" style={{ margin: '8px 0 0' }}>
            Saved settings report: {gh.tokenConfigured ? `a token from ${tokenSourceLabel(gh.tokenSource)}` : 'no token'}
            {gh.login ? `, last verified as ${gh.login}` : ''}.
          </p>
        ) : null}
      </>
    );
  } else if (!status.data?.configured) {
    statusBody = (
      <p className="small" style={{ margin: 0 }}>
        <span className="badge">Not set up</span> No token is configured. Public repositories still work.
      </p>
    );
  } else if (status.data.error) {
    statusBody = (
      <>
        <p className="small" style={{ margin: '0 0 8px' }}>
          <span className="badge danger">Not working</span> A token from {tokenSourceLabel(status.data.source)} is configured, but GitHub did not accept it.
        </p>
        <ErrorState title="GitHub says" message={status.data.error.message} recovery={status.data.error.recovery} />
      </>
    );
  } else {
    statusBody = (
      <p className="small" style={{ margin: 0 }}>
        <span className="badge ok">Working</span>{' '}
        {status.data.login ? (
          <>
            Signed in as <strong>{status.data.login}</strong>
          </>
        ) : (
          'Token accepted'
        )}{' '}
        using {tokenSourceLabel(status.data.source)}.
      </p>
    );
  }

  return (
    <div className="col" style={{ gap: 'var(--s-4)' }}>
      <PanelHead title="GitHub access">
        Optional. Public repositories work without it. A read-only token lets CodeAtlas import your private repositories and raises GitHub’s rate limits. CodeAtlas
        only reads: it lists the repositories the token can see (when you browse them), resolves branches to commits and downloads the code. It never changes
        anything on GitHub.
      </PanelHead>

      <section className="card card-pad" aria-labelledby="gh-status">
        <h3 id="gh-status" className="row" style={{ gap: 6, marginTop: 0 }}>
          <ShieldCheck size={16} aria-hidden /> Status
        </h3>
        <div role="status" aria-live="polite">
          {statusBody}
        </div>
        {source === 'env' ? (
          <p className="xs subtle" style={{ margin: '8px 0 0' }}>
            This token comes from the <span className="mono">CODEATLAS_GITHUB_TOKEN</span> environment variable. To change or remove it, change the variable and
            restart CodeAtlas.
          </p>
        ) : null}
        <div className="row" style={{ gap: 8, marginTop: 'var(--s-3)' }}>
          <Button size="sm" onClick={() => void status.refetch()} loading={status.isFetching} disabled={status.isLoading}>
            Verify now
          </Button>
        </div>
      </section>

      <section className="card card-pad" aria-labelledby="gh-howto">
        <h3 id="gh-howto" style={{ marginTop: 0 }}>
          How to create a read-only token
        </h3>
        <ol className="bullets small gh-steps">
          <li>
            Open{' '}
            <a href={TOKEN_URL} target="_blank" rel="noopener noreferrer">
              github.com/settings/personal-access-tokens/new <ExternalLink size={12} aria-hidden />
              <span className="sr-only"> (opens in a new tab)</span>
            </a>{' '}
            (GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token).
          </li>
          <li>Give it a name such as “CodeAtlas (read-only)” and an expiration date.</li>
          <li>
            Under <strong>Repository access</strong> choose <strong>Only select repositories</strong> and pick the repositories you want to analyze.
          </li>
          <li>
            Under <strong>Permissions → Repository permissions</strong> set <strong>Contents: Read-only</strong>. <strong>Metadata: Read-only</strong> is required and
            selected automatically. Leave everything else at “No access”.
          </li>
          <li>
            Click <strong>Generate token</strong>, copy it (it starts with <span className="mono">github_pat_</span>) and paste it below.
          </li>
        </ol>
        <p className="xs subtle" style={{ margin: '8px 0 0' }}>
          Repositories owned by an organization may need an owner to approve the token. Classic tokens (<span className="mono">ghp_…</span>) also work, but they need
          the <span className="mono">repo</span> scope, which grants read <em>and write</em> access to all your private repositories — more than CodeAtlas needs.
        </p>
      </section>

      <section className="card card-pad" aria-labelledby="gh-token">
        <h3 id="gh-token" className="row" style={{ gap: 6, marginTop: 0 }}>
          <KeyRound size={16} aria-hidden /> Token
        </h3>
        <p className="small" style={{ marginTop: 0 }}>
          {source === 'settings'
            ? 'A token is saved in CodeAtlas’s local database. It is write-only and never shown again.'
            : source === 'env'
              ? 'A token from the environment is in use. You can still save one here.'
              : 'No token is saved.'}
        </p>
        <form
          className="col"
          style={{ gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            const t = token.trim();
            if (t && !check.error) put.mutate(t);
          }}
        >
          <label className="field" htmlFor="gh-token-input">
            {source === 'settings' ? 'Replace the saved token' : 'Paste a token'}
          </label>
          <div className="row wrap" style={{ gap: 8 }}>
            <input
              id="gh-token-input"
              className="input mono grow"
              type="password"
              autoComplete="off"
              spellCheck={false}
              data-1p-ignore
              data-lpignore="true"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="github_pat_…"
              maxLength={300}
              aria-invalid={Boolean(check.error) || undefined}
              aria-describedby="gh-token-hint"
              style={{ maxWidth: 460 }}
            />
            <Button type="submit" variant="primary" disabled={!token.trim() || Boolean(check.error)} loading={put.isPending && put.variables !== null}>
              Save token
            </Button>
            {source === 'settings' ? (
              <Button variant="danger" onClick={() => put.mutate(null)} loading={put.isPending && put.variables === null}>
                Remove saved token
              </Button>
            ) : null}
          </div>
          <span id="gh-token-hint" className={`xs ${check.error ? 'error-text' : check.warning ? 'warn-text' : 'subtle'}`}>
            {check.error ?? check.warning ?? 'Sent once to the CodeAtlas server on this computer (127.0.0.1) and checked with GitHub. It is never shown again.'}
          </span>
        </form>
        {put.error ? <ErrorState title="Could not save" {...errorMessage(put.error)} /> : null}
      </section>

      <Callout tone="warn" title="Where the token is kept">
        A token saved here is stored only in the local CodeAtlas database on this computer (the data folder), <strong>not encrypted</strong> — anyone who can read that
        folder can read it. If you prefer, set the <span className="mono">CODEATLAS_GITHUB_TOKEN</span> environment variable before starting CodeAtlas instead. Either
        way the token is sent only to <span className="mono">api.github.com</span>: never to any other site, never to an AI provider, never into logs and never back to
        this browser.
      </Callout>
    </div>
  );
}

// ---------------------------------------------------------------------------- usage

function UsageTab() {
  const usage = useQuery({ queryKey: ['usage'], queryFn: ({ signal }) => getJson<UsageResponse>(api.usage(), signal) });
  if (usage.isLoading) return <LoadingState label="Loading usage" />;
  if (usage.error || !usage.data) return <ErrorState title="Could not load usage" {...errorMessage(usage.error)} onRetry={() => void usage.refetch()} />;
  const u = usage.data;
  // a $0 cap is a real cap (no AI spending allowed), not "no cap"
  const capPct = u.capUsd === null ? null : u.capUsd > 0 ? Math.min(100, Math.round((u.estimatedCostUsd / u.capUsd) * 100)) : 100;
  return (
    <div className="col" style={{ gap: 'var(--s-4)' }}>
      <PanelHead title={`AI usage — ${u.month}`}>Estimated from token counts and published prices. Your provider’s dashboard is the source of truth for billing.</PanelHead>
      <ul className="ledger-grid compact">
        <li className="ledger-tile">
          <div className="ledger-value">{u.aiCalls.toLocaleString()}</div>
          <div className="ledger-label">AI calls</div>
        </li>
        <li className="ledger-tile">
          <div className="ledger-value">{u.inputTokens.toLocaleString()}</div>
          <div className="ledger-label">Input tokens</div>
        </li>
        <li className="ledger-tile">
          <div className="ledger-value">{u.outputTokens.toLocaleString()}</div>
          <div className="ledger-label">Output tokens</div>
        </li>
        <li className="ledger-tile">
          <div className="ledger-value">${u.estimatedCostUsd.toFixed(2)}</div>
          <div className="ledger-label">Estimated cost</div>
        </li>
        <li className="ledger-tile">
          <div className="ledger-value">{u.cacheHits.toLocaleString()}</div>
          <div className="ledger-label">Cached answers reused</div>
          <div className="xs subtle">No provider call needed</div>
        </li>
      </ul>
      {u.capUsd !== null && capPct !== null ? (
        <div>
          <div className="small">
            ${u.estimatedCostUsd.toFixed(2)} of ${u.capUsd.toFixed(2)} monthly cap
            {u.estimatedCostUsd >= u.capUsd ? (
              <>
                {' '}
                — <strong>reached</strong>: AI calls are paused until next month. <Link to="/settings?tab=ai">Raise or remove the cap</Link>.
              </>
            ) : null}
          </div>
          <div className="meter wide" role="progressbar" aria-label="Spend against monthly cap" aria-valuemin={0} aria-valuemax={100} aria-valuenow={capPct} style={{ marginTop: 6 }}>
            <span style={{ width: `${capPct}%` }} />
          </div>
        </div>
      ) : (
        <p className="small muted" style={{ margin: 0 }}>
          No monthly cap is set, so CodeAtlas never stops AI calls on its own; every call is still metered here. <Link to="/settings?tab=ai#ai-model-limits">Set a cap</Link>{' '}
          to stop AI calls automatically at a budget.
        </p>
      )}
      <div className="scroll">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Project</th>
              <th scope="col">AI calls</th>
              <th scope="col">Estimated cost</th>
            </tr>
          </thead>
          <tbody>
            {u.byProject.map((p) => (
              <tr key={p.projectId}>
                <td>{p.name}</td>
                <td>{p.calls.toLocaleString()}</td>
                <td>${p.estimatedCostUsd.toFixed(2)}</td>
              </tr>
            ))}
            {!u.byProject.length ? (
              <tr>
                <td colSpan={3} className="muted">
                  No AI calls this month.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------- privacy

function PrivacyTab() {
  const privacy = useQuery({ queryKey: ['privacy'], queryFn: ({ signal }) => getJson<PrivacyResponse>(api.privacy(), signal) });
  if (privacy.isLoading) return <LoadingState label="Loading privacy details" />;
  if (privacy.error || !privacy.data) return <ErrorState title="Could not load privacy details" {...errorMessage(privacy.error)} onRetry={() => void privacy.refetch()} />;
  const p = privacy.data;
  const s = p.stored;
  return (
    <div className="col" style={{ gap: 'var(--s-4)' }}>
      <PanelHead title="Privacy and data">What CodeAtlas stores, where, what (if anything) leaves this computer, and how to delete it.</PanelHead>
      <section className="card card-pad" aria-labelledby="pv-stored">
        <h3 id="pv-stored" className="row" style={{ gap: 6, marginTop: 0 }}>
          <Database size={16} aria-hidden /> Stored on this computer
        </h3>
        <ul className="ledger-grid compact">
          {(
            [
              ['Projects', s.projects],
              ['Revisions', s.revisions],
              ['Stored files (redacted)', s.files],
              ['Notes', s.notes],
              ['Conversations', s.conversations],
              ['Cached explanations', s.cachedExplanations],
            ] as [string, number][]
          ).map(([k, v]) => (
            <li key={k} className="ledger-tile">
              <div className="ledger-value">{v.toLocaleString()}</div>
              <div className="ledger-label">{k}</div>
            </li>
          ))}
        </ul>
        <div className="small" style={{ marginTop: 'var(--s-3)' }}>
          Data folder: <span className="mono">{p.dataDir}</span>
        </div>
      </section>
      <section className="card card-pad" aria-labelledby="pv-ext">
        <h3 id="pv-ext" className="row" style={{ gap: 6, marginTop: 0 }}>
          <Bot size={16} aria-hidden /> External calls
        </h3>
        {p.externalCalls.enabled ? (
          <p className="small" style={{ margin: 0 }}>
            <span className="badge warn">AI enabled</span> Provider: {p.externalCalls.provider}, model <span className="mono">{p.externalCalls.model}</span>.{' '}
            {p.externalCalls.sentDataDescription}
          </p>
        ) : (
          <p className="small" style={{ margin: 0 }}>
            <span className="badge ok">Offline</span> No AI provider is enabled, so no AI calls are made. GitHub imports contact GitHub only to download the
            repository you asked for.
          </p>
        )}
        <p className="xs subtle" style={{ margin: '8px 0 0' }}>
          An optional GitHub token (<Link to="/settings?tab=github">GitHub access</Link>) is sent only to api.github.com, to read the repositories you choose.
        </p>
      </section>
      <RememberedFoldersCard />
      <section className="card card-pad" aria-labelledby="pv-delete">
        <h3 id="pv-delete" style={{ marginTop: 0 }}>
          How to delete your data
        </h3>
        <ul className="bullets small">
          <li>
            Delete a single project (its snapshots, analysis, notes, bookmarks, conversations and project progress) from the menu on its card in the{' '}
            <Link to="/">project library</Link>. The confirmation lists what is removed.
          </li>
          <li>
            To remove everything, stop CodeAtlas and delete the data folder shown above. This browser additionally keeps your appearance and panel
            preferences in its local storage (clear site data to remove them).
          </li>
          <li>Data already sent to an AI provider (only if you enabled AI) is governed by that provider’s retention policy and cannot be recalled by CodeAtlas.</li>
        </ul>
      </section>
      {p.markdown ? (
        <section className="card card-pad" aria-label="Data handling details">
          <Markdown>{p.markdown}</Markdown>
        </section>
      ) : null}
    </div>
  );
}

/** Folder handles this browser remembers for Refresh (IndexedDB, not on the server). */
function RememberedFoldersCard() {
  const projects = useProjects(true);
  const [items, setItems] = useState<{ projectId: string; name: string; savedAt: string }[] | null>(null);
  const [message, setMessage] = useState('');
  const available = folderMemoryAvailable();
  useEffect(() => {
    let live = true;
    void listRememberedFolders().then((r) => live && setItems(r));
    return () => {
      live = false;
    };
  }, []);
  const names = useMemo(() => Object.fromEntries((projects.data ?? []).map((p) => [p.id, p.name])), [projects.data]);
  const forgetAll = async () => {
    const ok = await forgetAllFolders();
    setItems(ok ? [] : items);
    setMessage(ok ? 'This browser no longer remembers any project folders.' : 'The browser storage could not be cleared.');
  };
  return (
    <section className="card card-pad" aria-labelledby="pv-folders">
      <h3 id="pv-folders" className="row" style={{ gap: 6, marginTop: 0 }}>
        <FolderSync size={16} aria-hidden /> Folders this browser can re-read
      </h3>
      <p className="small" style={{ marginTop: 0 }}>
        When you import a folder with granted access (Chrome, Edge), this browser keeps a reference to that folder for the project, so Refresh can re-read it. The
        reference lives in this browser’s storage, not on the server, and the browser asks again before reading when needed. No file contents are kept there.
      </p>
      {!available ? (
        <p className="small muted" style={{ margin: 0 }}>
          This browser does not offer that storage here, so no folders are remembered.
        </p>
      ) : items === null ? (
        <p className="small muted" style={{ margin: 0 }}>
          Loading…
        </p>
      ) : items.length ? (
        <ul className="bullets small">
          {items.map((i) => (
            <li key={i.projectId}>
              <span className="mono">{i.name}</span> — {names[i.projectId] ?? <span className="muted">a deleted project</span>} · remembered {formatDate(i.savedAt)}
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted" style={{ margin: 0 }}>
          No folders are remembered.
        </p>
      )}
      {items?.length ? (
        <div style={{ marginTop: 'var(--s-3)' }}>
          <Button size="sm" variant="danger" onClick={() => void forgetAll()}>
            Forget all folders
          </Button>
        </div>
      ) : null}
      <div role="status" aria-live="polite" className="xs muted" style={{ marginTop: 6 }}>
        {message}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------- appearance

function AppearanceTab() {
  const qc = useQueryClient();
  const theme = useUi((s) => s.theme);
  const setTheme = useUi((s) => s.setTheme);
  const reduced = useUi((s) => s.reducedMotion);
  const setReduced = useUi((s) => s.setReducedMotion);
  const persist = (patch: SettingsPatch) =>
    putJson<AppSettings>(api.settings(), patch)
      .then((s) => qc.setQueryData(['settings'], s))
      .catch(() => {
        /* stored locally regardless */
      });
  const options: { id: typeof theme; label: string; Icon: typeof Sun }[] = [
    { id: 'system', label: 'Match system', Icon: Monitor },
    { id: 'light', label: 'Light', Icon: Sun },
    { id: 'dark', label: 'Dark', Icon: Moon },
  ];
  return (
    <div className="col" style={{ gap: 'var(--s-4)' }}>
      <PanelHead title="Appearance" />
      <fieldset className="fieldset">
        <legend>Theme</legend>
        <div className="seg" role="radiogroup" aria-label="Theme">
          {options.map((o) => (
            <label key={o.id} className={`seg-item row ${theme === o.id ? 'on' : ''}`} style={{ flexDirection: 'row' }}>
              <input
                type="radio"
                name="theme"
                className="sr-only"
                checked={theme === o.id}
                onChange={() => {
                  setTheme(o.id);
                  void persist({ theme: o.id });
                }}
              />
              <o.Icon size={16} aria-hidden /> <span className="choice-title">{o.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="switch">
        <input
          type="checkbox"
          checked={reduced}
          onChange={(e) => {
            setReduced(e.target.checked);
            void persist({ reducedMotion: e.target.checked });
          }}
        />
        Reduce motion
      </label>
      <p className="xs subtle" style={{ margin: '-8px 0 0' }}>
        Turns off animated transitions and graph animations. Your operating system’s reduced-motion preference is always respected as well.
      </p>
      <p className="xs subtle" style={{ margin: 0 }}>
        Keyboard shortcuts are listed in <Link to="/help#shortcuts">Help</Link> (press <kbd>?</kbd> anywhere).
      </p>
    </div>
  );
}
