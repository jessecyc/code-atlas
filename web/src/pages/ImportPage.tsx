/**
 * Import + onboarding wizard (BRD §5 steps 1-3, FR-02, FR-12, §17):
 * 1 Source  2 Options & privacy  3 Goal & profile (skippable)  4 Analyze (live progress).
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  FileArchive,
  FolderOpen,
  GitBranch,
  HardDrive,
  Lock,
  Play,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { ImportJsonRequest, ImportResponse, LearnerProfile } from '@codeatlas/shared';
import { api, deleteJson, errorMessage, postJson, putJson, upload } from '../lib/api';
import { projectBase } from '../lib/nav';
import { useProfile, useSettings } from '../lib/hooks';
import { Button, Callout, ErrorState, LoadingState } from '../components/ui';
import {
  FolderSourceInput,
  ZipPicker,
  buildSourceForm,
  folderSelectionProblem,
  SKIPPED_DIRS_SHORT,
  type FolderSelection,
} from '../features/project/sourceInputs';
import { applyServerLimits, rememberFolder, uploadLimitFor } from '../features/project/folderAccess';
import { GitHubAccessPanel, useDebounced } from '../features/project/GitHubRepoPicker';
import { checkRef, normalizeSubdir, parseGitHubInput, planGitHubImport, type GitHubImportPlan } from '../features/project/githubUrl';
import { ProfileForm, GOALS, toDraft, type ProfileDraft } from '../features/project/ProfileForm';
import { JobProgressPanel, useJob } from '../features/project/status';
import { useDemos, useDocumentTitle } from '../features/project/hooks';
import { deriveName, formatBytes, isRunning } from '../features/project/format';
import { toast } from '../features/project/toast';
import '../features/project/pages.css';

type SourceTab = 'github' | 'zip' | 'folder' | 'local-path' | 'demo';

const STEP_NAMES = ['Source', 'Options & privacy', 'Goal & profile', 'Analyze'];

const DEFAULT_EXCLUSIONS: { label: string; examples: string }[] = [
  { label: 'Dependency folders', examples: 'node_modules, .venv, venv, vendor' },
  { label: 'Build output and caches', examples: 'dist, build, .next, target, __pycache__, .cache' },
  { label: 'Version-control internals', examples: '.git' },
  { label: 'Secret-bearing files', examples: '.env, *.pem, *.key, id_rsa, credentials files' },
  { label: 'Binaries, large data and model weights', examples: 'images, archives, *.bin, *.pt, *.onnx, large CSV' },
];

export function ImportPage() {
  useDocumentTitle('Import a project');
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const settings = useSettings();
  const profile = useProfile();
  const demos = useDemos();

  const [step, setStep] = useState(0);
  const [maxStep, setMaxStep] = useState(0);
  const [tab, setTab] = useState<SourceTab>(sp.get('source') === 'demo' ? 'demo' : 'github');
  const [url, setUrl] = useState('');
  const [ref, setRef] = useState('');
  const [subdir, setSubdir] = useState('');
  const [pickedRepo, setPickedRepo] = useState('');
  const [archive, setArchive] = useState<File | null>(null);
  const [folder, setFolder] = useState<FolderSelection | null>(null);
  const [localPath, setLocalPath] = useState('');
  const [demoId, setDemoId] = useState<string>(sp.get('demo') ?? '');
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [ignoreText, setIgnoreText] = useState('');
  const [aiConsent, setAiConsent] = useState(false);
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [editProfile, setEditProfile] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [result, setResult] = useState<ImportResponse | null>(null);

  const allowLocal = settings.data?.allowLocalPathImport ?? false;
  /** this server's upload cap (Infinity = no cap); folder walks and uploads use the server's limits */
  const uploadLimit = uploadLimitFor(settings.data?.limits);
  useEffect(() => {
    applyServerLimits(settings.data?.limits);
  }, [settings.data?.limits]);
  const aiAvailable = Boolean(settings.data?.ai.enabled && settings.data.ai.credentialConfigured && settings.data.ai.disclosureAccepted);

  useEffect(() => {
    if (profile.data && !draft) setDraft(toDraft(profile.data));
  }, [profile.data, draft]);
  useEffect(() => {
    if (!demoId && demos.data?.length) setDemoId(demos.data[0].id);
  }, [demos.data, demoId]);

  const gh = useMemo(() => parseGitHubInput(url), [url]);
  const refError = checkRef(ref);
  const subdirCheck = normalizeSubdir(subdir);
  const ghPlan = useMemo<GitHubImportPlan | null>(() => (gh.ok ? planGitHubImport(gh.value, refError ? '' : ref, subdir) : null), [gh, ref, refError, subdir]);
  const urlError = url.trim() && !gh.ok ? gh.error : null;
  const selectedDemo = demos.data?.find((d) => d.id === demoId);

  // derive a project name from the source unless the user typed one
  const derivedName = useMemo(() => {
    switch (tab) {
      case 'github': {
        if (!ghPlan || !gh.ok) return '';
        const folder = ghPlan.folderNote === 'whole' ? '' : (ghPlan.folder.split('/').pop() ?? '');
        return folder && folder !== gh.value.repo ? `${gh.value.repo} · ${folder}`.slice(0, 120) : gh.value.repo;
      }
      case 'zip':
        return archive ? deriveName(archive.name) : '';
      case 'folder':
        return folder?.rootName ?? '';
      case 'local-path':
        return deriveName(localPath);
      case 'demo':
        return selectedDemo?.name ?? '';
    }
  }, [tab, gh, ghPlan, archive, folder, localPath, selectedDemo]);
  const effectiveName = nameTouched ? name : derivedName;

  const sourceError: string | null = (() => {
    switch (tab) {
      case 'github':
        return !url.trim() ? 'Enter a GitHub repository URL.' : !gh.ok ? gh.error : (refError ?? subdirCheck.error);
      case 'zip':
        return !archive ? 'Choose a .zip file.' : !/\.zip$/i.test(archive.name) ? 'The selected file is not a .zip archive.' : null;
      case 'folder':
        return folderSelectionProblem(folder);
      case 'local-path':
        return !allowLocal ? 'Local path import is disabled on this server.' : !localPath.trim() ? 'Enter the absolute path of a folder on this computer.' : null;
      case 'demo':
        return !demoId ? 'Choose a demo.' : null;
    }
  })();

  const ignorePatterns = ignoreText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

  const goTo = (s: number) => {
    setStep(s);
    setMaxStep((m) => Math.max(m, s));
    window.requestAnimationFrame(() => document.getElementById('wizard-step-title')?.focus());
  };

  const saveProfile = useMutation({
    mutationFn: (patch: Partial<LearnerProfile>) => putJson<LearnerProfile>(api.profile(), patch),
    onSuccess: (p) => qc.setQueryData(['profile'], p),
  });

  const submit = useMutation({
    mutationFn: async (): Promise<ImportResponse> => {
      const common = { name: effectiveName.trim() || undefined, ignorePatterns: ignorePatterns.length ? ignorePatterns : undefined, aiConsent: aiAvailable && aiConsent };
      if (tab === 'zip' || tab === 'folder') {
        setUploadProgress({ loaded: 0, total: tab === 'zip' ? (archive?.size ?? 0) : (folder?.bytes ?? 0) });
        const form = buildSourceForm(tab, { archive, folder, ...common, aiConsent: common.aiConsent });
        return upload<ImportResponse>(api.importProject(), form, (loaded, total) => setUploadProgress({ loaded, total }));
      }
      if (tab === 'github' && !ghPlan) throw new Error('Enter a valid GitHub repository URL.');
      const body: ImportJsonRequest =
        tab === 'github' && ghPlan
          ? { kind: 'github', ...ghPlan.request, ...common }
          : tab === 'local-path'
            ? { kind: 'local-path', path: localPath.trim(), ...common }
            : { kind: 'demo', demoId, ...common };
      return postJson<ImportResponse>(api.importProject(), body);
    },
    onSuccess: (r) => {
      setResult(r);
      void qc.invalidateQueries({ queryKey: ['projects'] });
      // remember the granted folder for this project so Refresh can re-read it (this browser only)
      if (tab === 'folder' && folder?.via === 'granted' && folder.handle && r?.project?.id) {
        void rememberFolder(r.project.id, folder.handle).then((ok) => {
          if (!ok) toast('This browser could not remember the folder, so Refresh will ask you to choose it again.', { tone: 'info' });
        });
      }
    },
  });

  const discard = useMutation({
    mutationFn: (pid: string) => deleteJson(api.project(pid)),
    onSettled: () => {
      setResult(null);
      submit.reset();
      void qc.invalidateQueries({ queryKey: ['projects'] });
      goTo(0);
    },
  });

  const projectId = result?.project.id ?? '';
  const job = useJob(projectId, result?.job.id, result?.job);
  const jobStatus = job.data?.status;
  useEffect(() => {
    if (projectId && (jobStatus === 'ready' || jobStatus === 'partial')) {
      void qc.invalidateQueries({ queryKey: ['project', projectId] });
      const t = setTimeout(() => navigate(projectBase(projectId), { replace: true }), 600);
      return () => clearTimeout(t);
    }
  }, [jobStatus, projectId, navigate, qc]);

  const submitted = Boolean(result) || submit.isPending;

  return (
    <div className="page ca-page import-page">
      <header className="page-head">
        <div className="grow">
          <Link to="/" className="back-link small">
            <ArrowLeft size={14} aria-hidden /> Projects
          </Link>
          <h1>Import a project</h1>
          <p className="muted page-lede">CodeAtlas reads your code without running it and builds a map you can explore, with every claim linked to source.</p>
        </div>
      </header>

      <ol className="wizard-steps" aria-label="Import steps">
        {STEP_NAMES.map((n, i) => {
          const state = i === step ? 'current' : i < step || i <= maxStep ? 'done' : 'todo';
          const canJump = !submitted && i <= maxStep && i !== step;
          return (
            <li key={n} className={`wizard-step ${state}`} aria-current={i === step ? 'step' : undefined}>
              <button type="button" className="wizard-step-btn" disabled={!canJump} onClick={() => goTo(i)}>
                <span className="wizard-step-num" aria-hidden>
                  {i < step ? <Check size={13} /> : i + 1}
                </span>
                <span>{n}</span>
                <span className="sr-only">{i < step ? ' (completed)' : i === step ? ' (current step)' : ''}</span>
              </button>
            </li>
          );
        })}
      </ol>

      <section className="card card-pad-lg wizard-card" aria-labelledby="wizard-step-title">
        <h2 id="wizard-step-title" tabIndex={-1} className="wizard-title">
          {step === 0 ? 'Where is the code?' : step === 1 ? 'Options and privacy' : step === 2 ? 'What do you want to get out of it?' : submitted ? 'Analyzing' : 'Review and start'}
        </h2>

        {/* ---------------- step 1: source ---------------- */}
        {step === 0 ? (
          <div className="col" style={{ gap: 'var(--s-4)' }}>
            <div className="source-tabs" role="tablist" aria-label="Source type">
              {(
                [
                  { id: 'github', label: 'GitHub URL', Icon: GitBranch },
                  { id: 'zip', label: 'ZIP file', Icon: FileArchive },
                  { id: 'folder', label: 'Folder', Icon: FolderOpen },
                  ...(allowLocal ? [{ id: 'local-path', label: 'Local path', Icon: HardDrive }] : []),
                  { id: 'demo', label: 'Demo', Icon: Sparkles },
                ] as { id: SourceTab; label: string; Icon: typeof GitBranch }[]
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  id={`src-tab-${t.id}`}
                  aria-selected={tab === t.id}
                  aria-controls="src-panel"
                  tabIndex={tab === t.id ? 0 : -1}
                  className={`source-tab ${tab === t.id ? 'on' : ''}`}
                  onClick={() => setTab(t.id)}
                  onKeyDown={(e) => {
                    const order: SourceTab[] = ['github', 'zip', 'folder', ...(allowLocal ? (['local-path'] as SourceTab[]) : []), 'demo'];
                    const i = order.indexOf(tab);
                    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                      e.preventDefault();
                      const next = order[(i + (e.key === 'ArrowRight' ? 1 : order.length - 1)) % order.length];
                      setTab(next);
                      document.getElementById(`src-tab-${next}`)?.focus();
                    }
                  }}
                >
                  <t.Icon size={16} aria-hidden /> {t.label}
                </button>
              ))}
            </div>
            <div id="src-panel" role="tabpanel" aria-labelledby={`src-tab-${tab}`} className="col" style={{ gap: 'var(--s-3)' }}>
              {tab === 'github' ? (
                <>
                  <label className="field">
                    Repository address
                    <input
                      className="input"
                      value={url}
                      onChange={(e) => {
                        setUrl(e.target.value);
                        setPickedRepo('');
                      }}
                      placeholder="https://github.com/owner/repository"
                      spellCheck={false}
                      autoComplete="off"
                      inputMode="url"
                      maxLength={2048}
                      aria-invalid={Boolean(urlError) || undefined}
                      aria-describedby="gh-url-hint"
                    />
                    <span id="gh-url-hint" className={`xs ${urlError ? 'error-text' : 'subtle'}`}>
                      {urlError ??
                        'Paste any GitHub link to the repository: its main page, a branch or folder (…/tree/<branch>/<folder>), a file, a commit or a release. “owner/repo” also works.'}
                    </span>
                  </label>
                  {ghPlan ? <GitHubPlanPreview plan={ghPlan} /> : null}
                  <div className="form-grid">
                    <label className="field">
                      Branch, tag or commit (optional)
                      <input
                        className="input mono"
                        value={ref}
                        onChange={(e) => setRef(e.target.value)}
                        placeholder={gh.ok && gh.value.ref ? gh.value.ref : 'default branch'}
                        spellCheck={false}
                        autoComplete="off"
                        maxLength={255}
                        aria-invalid={Boolean(refError) || undefined}
                        aria-describedby="gh-ref-hint"
                      />
                      <span id="gh-ref-hint" className={`xs ${refError ? 'error-text' : 'subtle'}`}>
                        {refError ?? 'Overrides the version in the link. The analysis is pinned to the exact commit this resolves to, so evidence links never drift.'}
                      </span>
                    </label>
                    <label className="field">
                      Only analyze this sub-folder (optional)
                      <input
                        className="input mono"
                        value={subdir}
                        onChange={(e) => setSubdir(e.target.value)}
                        placeholder={gh.ok && gh.value.subdir ? gh.value.subdir : 'whole repository'}
                        spellCheck={false}
                        autoComplete="off"
                        maxLength={400}
                        aria-invalid={Boolean(subdirCheck.error) || undefined}
                        aria-describedby="gh-subdir-hint"
                      />
                      <span id="gh-subdir-hint" className={`xs ${subdirCheck.error ? 'error-text' : 'subtle'}`}>
                        {subdirCheck.error ?? 'A folder inside the repository, for example packages/api — useful for monorepos. Overrides the folder in the link.'}
                      </span>
                    </label>
                  </div>
                  <GitHubAccessPanel
                    onSelect={(r) => {
                      setUrl(r.url);
                      setRef('');
                      setSubdir('');
                      setPickedRepo(`Selected ${r.fullName}${r.private ? ' (private)' : ''}. It will be analyzed at its default branch${r.defaultBranch ? ` (${r.defaultBranch})` : ''}.`);
                    }}
                  />
                  <div className="sr-only" role="status" aria-live="polite">
                    {pickedRepo}
                  </div>
                </>
              ) : null}
              {tab === 'zip' ? (
                <>
                  <ZipPicker file={archive} onChange={setArchive} />
                  {archive && archive.size > uploadLimit ? (
                    <Callout tone="warn">
                      This archive is {formatBytes(archive.size)}, above this server’s {formatBytes(uploadLimit)} upload limit, so it will be rejected. Trim build output or
                      data files, or raise CODEATLAS_MAX_UPLOAD_BYTES (for example 5GB, or “unlimited”) in .env and restart CodeAtlas.
                    </Callout>
                  ) : null}
                </>
              ) : null}
              {tab === 'folder' ? <FolderSourceInput selection={folder} onChange={setFolder} purpose="import" /> : null}
              {tab === 'local-path' ? (
                <label className="field">
                  Folder path on this computer
                  <input
                    className="input mono"
                    value={localPath}
                    onChange={(e) => setLocalPath(e.target.value)}
                    placeholder={'C:\\code\\my-project  or  /home/me/my-project'}
                    spellCheck={false}
                    autoComplete="off"
                  />
                  <span className="xs subtle">
                    Available because CodeAtlas runs locally. The folder is read (never modified), and Refresh can re-read it later.
                  </span>
                </label>
              ) : null}
              {tab === 'demo' ? (
                demos.isLoading ? (
                  <LoadingState label="Loading demos" />
                ) : demos.error ? (
                  <ErrorState title="Could not load demos" {...errorMessage(demos.error)} onRetry={() => void demos.refetch()} />
                ) : demos.data?.length ? (
                  <fieldset className="fieldset">
                    <legend>Choose a demo</legend>
                    <div className="col" style={{ gap: 8 }}>
                      {demos.data.map((d) => (
                        <label key={d.id} className={`demo-choice ${demoId === d.id ? 'on' : ''}`}>
                          <input type="radio" name="demo" checked={demoId === d.id} onChange={() => setDemoId(d.id)} />
                          <span className="grow">
                            <span className="choice-title">{d.name}</span> <span className="badge">{d.archetype}</span>
                            <span className="small muted block">{d.description}</span>
                            <span className="xs subtle block">
                              {d.fileCount.toLocaleString()} files{d.versions?.length ? ` · versions: ${d.versions.map((v) => v.label).join(', ')}` : ''}
                            </span>
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ) : (
                  <p className="muted">No demos are bundled with this installation.</p>
                )
              ) : null}
            </div>
          </div>
        ) : null}

        {/* ---------------- step 2: options & privacy ---------------- */}
        {step === 1 ? (
          <div className="import-options">
            <div className="col" style={{ gap: 'var(--s-4)' }}>
              <label className="field">
                Project name
                <input
                  className="input"
                  value={effectiveName}
                  onChange={(e) => {
                    setNameTouched(true);
                    setName(e.target.value);
                  }}
                  maxLength={120}
                  placeholder="My project"
                />
              </label>
              <label className="field">
                Extra ignore patterns (optional, .gitignore syntax)
                <textarea
                  className="textarea mono"
                  rows={6}
                  value={ignoreText}
                  onChange={(e) => setIgnoreText(e.target.value)}
                  placeholder={'# one pattern per line\ndocs/generated/\n*.snap\ndata/**/*.csv'}
                  spellCheck={false}
                  aria-describedby="ignore-hint"
                />
                <span id="ignore-hint" className="xs subtle">
                  {ignorePatterns.length ? `${ignorePatterns.length} pattern${ignorePatterns.length === 1 ? '' : 's'} will be applied` : 'The repository’s own .gitignore is respected too.'} Excluded
                  files are listed (with reasons) on the Coverage page.
                </span>
              </label>
              <div>
                <div className="legend-like">Always excluded (safe defaults)</div>
                <ul className="default-exclusions">
                  {DEFAULT_EXCLUSIONS.map((d) => (
                    <li key={d.label}>
                      <span className="choice-title">{d.label}</span> <span className="xs subtle mono">{d.examples}</span>
                    </li>
                  ))}
                </ul>
                {tab === 'folder' ? (
                  <p className="xs subtle" style={{ margin: 0 }}>
                    Your browser already skipped {SKIPPED_DIRS_SHORT} before {folder?.via === 'granted' ? 'reading' : 'uploading'} the folder.
                  </p>
                ) : null}
              </div>
            </div>

            <aside className="privacy-panel" aria-labelledby="privacy-title">
              <h3 id="privacy-title" className="row" style={{ gap: 6 }}>
                <ShieldCheck size={17} aria-hidden /> Privacy and safety
              </h3>
              <ul className="privacy-list">
                <li>
                  <strong>Read-only.</strong> CodeAtlas never runs, builds, installs or tests imported code. Text in the repository is treated as data, never as
                  instructions.
                </li>
                <li>
                  <strong>Stored on this computer.</strong> A copy of the eligible files (with secret-like values redacted), the analysis, and your notes and progress
                  are kept in the local data folder. Delete the project at any time.
                </li>
                <li>
                  <strong>Secrets.</strong> Obvious secret files are excluded and secret-looking values are redacted before storage. Detection is never perfect — add
                  ignore patterns for anything sensitive.
                </li>
                <li>
                  <strong>No AI by default.</strong> The analysis itself is deterministic and offline. AI explanations only happen if you enable them in Settings
                  and allow them for this project.
                </li>
              </ul>
              <div className={`consent ${aiAvailable ? '' : 'disabled'}`}>
                <label className="choice">
                  <input type="checkbox" checked={aiAvailable && aiConsent} disabled={!aiAvailable} onChange={(e) => setAiConsent(e.target.checked)} />
                  <span>
                    <span className="choice-title">Allow AI explanations for this project</span>
                    <span className="xs muted block">
                      When you ask a question or request an explanation, CodeAtlas sends the relevant <em>redacted</em> code snippets and analysis facts for that
                      request to Anthropic ({settings.data?.ai.model ?? 'the configured model'}). It also sends short excerpts while the project is analyzed, to write
                      summaries; to turn that off, set “Max AI calls per analysis” to 0 in Settings → AI provider. Excluded files are never sent. Retention is
                      governed by the provider’s policy. Off by default.
                    </span>
                  </span>
                </label>
                {!aiAvailable ? (
                  <p className="xs subtle" style={{ margin: '6px 0 0 24px' }}>
                    <Lock size={11} aria-hidden /> AI is not enabled. Turn it on in <Link to="/settings?tab=ai">Settings → AI provider</Link> first; everything else
                    works offline.
                  </p>
                ) : null}
              </div>
            </aside>
          </div>
        ) : null}

        {/* ---------------- step 3: goal & profile ---------------- */}
        {step === 2 ? (
          profile.isLoading || !draft ? (
            profile.error ? (
              <Callout tone="warn">Your learning profile could not be loaded ({errorMessage(profile.error).message}). You can skip this step and set it up later in Settings.</Callout>
            ) : (
              <LoadingState label="Loading your profile" />
            )
          ) : profile.data?.onboardingCompleted && !editProfile ? (
            <div className="col" style={{ gap: 'var(--s-3)' }}>
              <Callout tone="ok" title="Your learning profile is already set up">
                {profile.data.goals.length
                  ? `Goals: ${profile.data.goals.map((g) => GOALS.find((x) => x.id === g)?.label ?? g).join(', ')}.`
                  : 'No goals selected.'}{' '}
                Explanations start at D{profile.data.globalDepth}.
              </Callout>
              <div>
                <Button onClick={() => setEditProfile(true)}>Adjust it for this project</Button>
              </div>
            </div>
          ) : (
            <div className="col" style={{ gap: 'var(--s-3)' }}>
              <p className="muted" style={{ margin: 0 }}>
                Optional. This tailors starting points and explanation depth. Skip it now and change it any time in Settings.
              </p>
              <ProfileForm value={draft} onChange={(p) => setDraft((d) => ({ ...(d ?? toDraft(null)), ...p }))} mode="onboarding" />
              {saveProfile.error ? <ErrorState title="Could not save your profile" {...errorMessage(saveProfile.error)} /> : null}
            </div>
          )
        ) : null}

        {/* ---------------- step 4: review & analyze ---------------- */}
        {step === 3 ? (
          !submitted ? (
            <div className="col" style={{ gap: 'var(--s-4)' }}>
              <dl className="review-list">
                <dt>Source</dt>
                <dd>
                  {tab === 'github'
                    ? ghPlan
                      ? `GitHub ${ghPlan.repository} · ${ghPlan.versionNote === 'default' ? 'default branch' : ghPlan.version} · ${ghPlan.folderNote === 'whole' ? 'whole repository' : `folder ${ghPlan.folder}`}`
                      : url
                    : tab === 'zip'
                      ? `${archive?.name} · ${formatBytes(archive?.size)}`
                      : tab === 'folder'
                        ? `${folder?.rootName || 'Folder'} · ${folder?.files.length.toLocaleString()} files · ${formatBytes(folder?.bytes)} · ${
                            folder?.via === 'granted' ? 'read with granted access (Refresh can re-read it)' : 'one-time upload'
                          }${folder?.truncated ? ' · partial (upload limit)' : ''}`
                        : tab === 'local-path'
                          ? localPath
                          : (selectedDemo?.name ?? demoId)}
                </dd>
                <dt>Project name</dt>
                <dd>{effectiveName || <span className="subtle">derived from the source</span>}</dd>
                <dt>Ignore patterns</dt>
                <dd>{ignorePatterns.length ? `${ignorePatterns.length} custom + safe defaults` : 'Safe defaults + repository .gitignore'}</dd>
                <dt>AI</dt>
                <dd>{aiAvailable && aiConsent ? 'Allowed for this project (questions, explanations and short summaries written during analysis)' : 'Off — fully offline analysis and explanations'}</dd>
              </dl>
              {submit.error ? <ErrorState title="The import could not start" {...errorMessage(submit.error)} /> : null}
            </div>
          ) : (
            <div className="col" style={{ gap: 'var(--s-4)' }}>
              {submit.isPending && uploadProgress ? (
                <div className="col" style={{ gap: 6 }} role="status">
                  <div className="small">
                    Uploading {formatBytes(uploadProgress.loaded)} of {formatBytes(uploadProgress.total)}
                  </div>
                  <div
                    className="meter wide"
                    role="progressbar"
                    aria-label="Upload progress"
                    aria-valuemin={0}
                    aria-valuemax={uploadProgress.total || 1}
                    aria-valuenow={uploadProgress.loaded}
                  >
                    <span style={{ width: `${uploadProgress.total ? Math.min(100, (uploadProgress.loaded / uploadProgress.total) * 100) : 0}%` }} />
                  </div>
                </div>
              ) : submit.isPending ? (
                <LoadingState label="Starting the import" />
              ) : null}
              {result && job.data ? (
                <>
                  <JobProgressPanel
                    projectId={projectId}
                    job={job.data}
                    onRetried={(r) => setResult(r)}
                    extraActions={
                      <>
                        {isRunning(job.data.status) ? (
                          <Link className="btn sm" to={projectBase(projectId)}>
                            Open the project while it analyzes
                          </Link>
                        ) : null}
                        {job.data.status === 'failed' || job.data.status === 'canceled' ? (
                          <Button size="sm" variant="ghost" loading={discard.isPending} onClick={() => discard.mutate(projectId)}>
                            <Trash2 size={13} aria-hidden /> Discard this attempt and edit settings
                          </Button>
                        ) : null}
                      </>
                    }
                  />
                  {job.data.status === 'ready' || job.data.status === 'partial' ? (
                    <Callout tone={job.data.status === 'ready' ? 'ok' : 'warn'}>
                      {job.data.status === 'ready' ? 'Done. Opening the project home…' : 'Finished with gaps. Opening the partial result — the Coverage page lists what is missing…'}
                    </Callout>
                  ) : null}
                </>
              ) : result && job.error ? (
                <ErrorState title="Lost track of the analysis job" {...errorMessage(job.error)} onRetry={() => void job.refetch()} />
              ) : null}
            </div>
          )
        ) : null}

        {/* ---------------- navigation ---------------- */}
        {!submitted ? (
          <div className="wizard-nav">
            {step > 0 ? (
              <Button onClick={() => goTo(step - 1)}>
                <ArrowLeft size={14} aria-hidden /> Back
              </Button>
            ) : (
              <span />
            )}
            <div className="row" style={{ gap: 8 }}>
              {step === 0 && sourceError ? (
                <span className="xs subtle" aria-live="polite">
                  {sourceError}
                </span>
              ) : null}
              {step === 2 ? (
                <Button
                  variant="ghost"
                  loading={saveProfile.isPending && saveProfile.variables?.onboardingSkipped === true}
                  onClick={() => {
                    if (profile.data && !profile.data.onboardingCompleted && !profile.data.onboardingSkipped) saveProfile.mutate({ onboardingSkipped: true });
                    goTo(3);
                  }}
                >
                  Skip
                </Button>
              ) : null}
              {step < 2 ? (
                <Button variant="primary" disabled={step === 0 && Boolean(sourceError)} onClick={() => goTo(step + 1)}>
                  Next <ArrowRight size={14} aria-hidden />
                </Button>
              ) : step === 2 ? (
                <Button
                  variant="primary"
                  loading={saveProfile.isPending && saveProfile.variables?.onboardingCompleted === true}
                  onClick={() => {
                    if (draft && (!profile.data?.onboardingCompleted || editProfile)) {
                      const { onboardingSkipped: _s, ...rest } = draft;
                      saveProfile.mutate({ ...rest, onboardingCompleted: true, onboardingSkipped: false }, { onSuccess: () => goTo(3) });
                    } else goTo(3);
                  }}
                >
                  {profile.data?.onboardingCompleted && !editProfile ? 'Continue' : 'Save and continue'} <ArrowRight size={14} aria-hidden />
                </Button>
              ) : (
                <Button variant="primary" disabled={Boolean(sourceError)} loading={submit.isPending} onClick={() => submit.mutate()}>
                  <Play size={14} aria-hidden /> Start analysis
                </Button>
              )}
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}

const NOTE_TEXT: Record<GitHubImportPlan['versionNote'] | GitHubImportPlan['folderNote'], string> = {
  entered: 'you entered',
  'from-link': 'from the link',
  assumed: 'assumed — see the note below',
  default: '',
  whole: '',
};

/** Live preview of what the GitHub import will analyze (visual), with a debounced screen-reader announcement. */
function GitHubPlanPreview({ plan }: { plan: GitHubImportPlan }) {
  const spoken = useDebounced(
    `Will analyze ${plan.repository}, ${plan.versionNote === 'default' ? 'default branch' : plan.version}, ${plan.folderNote === 'whole' ? 'whole repository' : `folder ${plan.folder}`}.`,
    900,
  );
  return (
    <div className="gh-preview">
      <div className="legend-like">What will be analyzed</div>
      <dl className="gh-preview-list">
        <dt>Repository</dt>
        <dd className="mono">{plan.repository}</dd>
        <dt>Version</dt>
        <dd>
          {plan.versionNote === 'default' ? 'Default branch' : <span className="mono">{plan.version}</span>}
          {NOTE_TEXT[plan.versionNote] ? <span className="xs subtle"> ({NOTE_TEXT[plan.versionNote]})</span> : null}
        </dd>
        <dt>Folder</dt>
        <dd>
          {plan.folderNote === 'whole' ? 'Whole repository' : <span className="mono">{plan.folder}</span>}
          {NOTE_TEXT[plan.folderNote] ? <span className="xs subtle"> ({NOTE_TEXT[plan.folderNote]})</span> : null}
        </dd>
      </dl>
      {plan.notes.map((n) => (
        <p key={n} className="xs muted gh-preview-note">
          {n}
        </p>
      ))}
      <p className="xs subtle gh-preview-note">The server confirms the exact branch, commit and folder when the import starts.</p>
      <div className="sr-only" role="status" aria-live="polite">
        {spoken}
      </div>
    </div>
  );
}
