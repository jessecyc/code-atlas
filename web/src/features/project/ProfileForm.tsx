/**
 * Learner profile editor (FR-12), used by onboarding (compact) and Settings (full).
 * Self-reported familiarity is labelled as such; it never counts as demonstrated mastery.
 */
import type { ConceptCategory, Depth, ExplanationStyle, Familiarity, Goal, LearnerProfile, UiLanguage } from '@codeatlas/shared';
import { DEPTH_LABELS } from '@codeatlas/shared';
import { Bug, Compass, GitPullRequestArrow, Layers, Mic, Route, X } from 'lucide-react';
import { DepthControl } from '../../components/ui';
import { shortId } from '../../lib/nav';
import './project.css';

export type ProfileDraft = Omit<LearnerProfile, 'updatedAt'>;

export const GOALS: { id: Goal; label: string; hint: string; Icon: typeof Compass }[] = [
  { id: 'understand-app', label: 'Understand what the app does', hint: 'Purpose, parts and how they fit together', Icon: Compass },
  { id: 'learn-stack', label: 'Learn the technologies', hint: 'The frameworks and concepts it relies on', Icon: Layers },
  { id: 'trace-feature', label: 'Trace a feature', hint: 'Follow a request or job end to end', Icon: Route },
  { id: 'maintain-debug', label: 'Maintain or debug it', hint: 'Where things live and what can break', Icon: Bug },
  { id: 'explain-project', label: 'Explain it to others', hint: 'Prepare to present or interview on it', Icon: Mic },
  { id: 'prepare-change', label: 'Prepare a change', hint: 'Impact of modifying a part', Icon: GitPullRequestArrow },
];

export const FAMILIARITY: { id: Familiarity; label: string }[] = [
  { id: 'none', label: 'New to it' },
  { id: 'some', label: 'Some' },
  { id: 'comfortable', label: 'Comfortable' },
  { id: 'expert', label: 'Expert' },
];

export const DOMAINS: { id: ConceptCategory; label: string; hint: string }[] = [
  { id: 'web', label: 'Web', hint: 'HTTP, browsers, front-end' },
  { id: 'backend', label: 'Backend', hint: 'Servers, APIs, middleware' },
  { id: 'database', label: 'Databases', hint: 'SQL, schemas, ORMs' },
  { id: 'ai-ml', label: 'AI & ML', hint: 'LLMs, embeddings, models' },
  { id: 'data', label: 'Data engineering', hint: 'Pipelines, batch/stream' },
  { id: 'statistics', label: 'Statistics', hint: 'Probability, testing, inference' },
  { id: 'devops', label: 'DevOps', hint: 'Containers, CI/CD' },
  { id: 'security', label: 'Security', hint: 'Auth, secrets, injection' },
];

const ALL_CATEGORIES: { id: ConceptCategory; label: string }[] = [
  { id: 'programming-fundamentals', label: 'Programming fundamentals' },
  { id: 'language', label: 'Languages' },
  { id: 'architecture', label: 'Architecture' },
  { id: 'web', label: 'Web' },
  { id: 'frontend', label: 'Front-end' },
  { id: 'backend', label: 'Backend' },
  { id: 'database', label: 'Databases' },
  { id: 'data', label: 'Data engineering' },
  { id: 'ai-ml', label: 'AI & ML' },
  { id: 'statistics', label: 'Statistics' },
  { id: 'math', label: 'Math' },
  { id: 'distributed-systems', label: 'Distributed systems' },
  { id: 'devops', label: 'DevOps' },
  { id: 'security', label: 'Security' },
  { id: 'testing', label: 'Testing' },
];

const STYLES: { id: ExplanationStyle; label: string; hint: string }[] = [
  { id: 'analogy', label: 'Analogies first', hint: 'Everyday comparisons, then specifics' },
  { id: 'balanced', label: 'Balanced', hint: 'Plain language with precise terms' },
  { id: 'formal', label: 'Formal', hint: 'Precise definitions and notation' },
];

export const DEFAULT_PROFILE: ProfileDraft = {
  goals: [],
  globalDepth: 1,
  domainDepth: {},
  conceptDepth: {},
  projectDepth: {},
  familiarity: {},
  comfortWithCode: 'some',
  comfortWithMath: 'some',
  style: 'balanced',
  language: 'en',
  studyMinutesPerWeek: null,
  onboardingSkipped: false,
  onboardingCompleted: false,
};

export function toDraft(p: LearnerProfile | undefined | null): ProfileDraft {
  if (!p) return { ...DEFAULT_PROFILE };
  const { updatedAt: _u, ...rest } = p;
  return { ...DEFAULT_PROFILE, ...rest };
}

export function ProfileForm({
  value,
  onChange,
  mode,
  projectNames,
}: {
  value: ProfileDraft;
  onChange: (patch: Partial<ProfileDraft>) => void;
  mode: 'onboarding' | 'full';
  projectNames?: Record<string, string>;
}) {
  const toggleGoal = (g: Goal) => onChange({ goals: value.goals.includes(g) ? value.goals.filter((x) => x !== g) : [...value.goals, g] });
  const setFam = (domain: string, f: Familiarity | null) => {
    const next = { ...value.familiarity };
    if (f) next[domain] = f;
    else delete next[domain];
    onChange({ familiarity: next });
  };

  return (
    <div className="profile-form">
      <fieldset className="fieldset">
        <legend>What do you want to do? (choose any)</legend>
        <div className="goal-grid">
          {GOALS.map((g) => {
            const on = value.goals.includes(g.id);
            return (
              <label key={g.id} className={`goal-card ${on ? 'on' : ''}`}>
                <input type="checkbox" className="sr-only" checked={on} onChange={() => toggleGoal(g.id)} />
                <g.Icon size={18} aria-hidden className="goal-icon" />
                <span className="choice-title">{g.label}</span>
                <span className="xs subtle">{g.hint}</span>
                {on ? <span className="goal-check xs">Selected</span> : null}
              </label>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="fieldset">
        <legend>How familiar are you with these topics? (self-reported, optional)</legend>
        <p className="xs subtle" style={{ margin: '0 0 6px' }}>
          Used only to suggest starting depths and to skip basics you already know. It is never treated as demonstrated understanding.
        </p>
        <div className="scroll">
          <table className="table fam-table">
            <thead>
              <tr>
                <th scope="col">Topic</th>
                {FAMILIARITY.map((f) => (
                  <th key={f.id} scope="col" className="center">
                    {f.label}
                  </th>
                ))}
                <th scope="col" className="center">
                  No answer
                </th>
              </tr>
            </thead>
            <tbody>
              {DOMAINS.map((d) => (
                <tr key={d.id}>
                  <th scope="row">
                    <span className="choice-title">{d.label}</span>
                    <span className="xs subtle block">{d.hint}</span>
                  </th>
                  {FAMILIARITY.map((f) => (
                    <td key={f.id} className="center">
                      <input
                        type="radio"
                        name={`fam-${d.id}`}
                        aria-label={`${d.label}: ${f.label}`}
                        checked={value.familiarity[d.id] === f.id}
                        onChange={() => setFam(d.id, f.id)}
                      />
                    </td>
                  ))}
                  <td className="center">
                    <input type="radio" name={`fam-${d.id}`} aria-label={`${d.label}: not answered`} checked={!value.familiarity[d.id]} onChange={() => setFam(d.id, null)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </fieldset>

      <div className="form-grid">
        <label className="field">
          Comfort reading code
          <select className="select" value={value.comfortWithCode} onChange={(e) => onChange({ comfortWithCode: e.target.value as Familiarity })}>
            {FAMILIARITY.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Comfort with math
          <select className="select" value={value.comfortWithMath} onChange={(e) => onChange({ comfortWithMath: e.target.value as Familiarity })}>
            {FAMILIARITY.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Study time per week (optional)
          <span className="row" style={{ gap: 6 }}>
            <input
              className="input"
              type="number"
              min={0}
              max={10000}
              step={15}
              style={{ width: 110 }}
              value={value.studyMinutesPerWeek ?? ''}
              onChange={(e) => onChange({ studyMinutesPerWeek: e.target.value === '' ? null : Math.min(10000, Math.max(0, Math.round(Number(e.target.value)) || 0)) })}
            />
            <span className="small muted">minutes</span>
          </span>
        </label>
        {mode === 'full' ? (
          <label className="field">
            Explanation language
            <select className="select" value={value.language} onChange={(e) => onChange({ language: e.target.value as UiLanguage })}>
              <option value="en">English</option>
              <option value="zh-Hant">Traditional Chinese (where available; otherwise English)</option>
            </select>
          </label>
        ) : null}
      </div>

      <fieldset className="fieldset">
        <legend>Explanation style</legend>
        <div className="seg" role="radiogroup" aria-label="Explanation style">
          {STYLES.map((s) => (
            <label key={s.id} className={`seg-item ${value.style === s.id ? 'on' : ''}`}>
              <input type="radio" name="profile-style" className="sr-only" checked={value.style === s.id} onChange={() => onChange({ style: s.id })} />
              <span className="choice-title">{s.label}</span>
              <span className="xs subtle">{s.hint}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="fieldset">
        <div className="legend-like">Starting explanation depth</div>
        <DepthControl value={value.globalDepth} onChange={(d) => onChange({ globalDepth: d })} compact label="Starting explanation depth" />
        <div className="small" style={{ marginTop: 6 }}>
          <strong>{DEPTH_LABELS[value.globalDepth]}</strong>
          <span className="subtle"> — you can change depth on any explanation at any time.</span>
        </div>
      </div>

      {mode === 'full' ? (
        <>
          <fieldset className="fieldset">
            <legend>Depth by domain (overrides the starting depth for that domain)</legend>
            <div className="domain-depth-grid">
              {ALL_CATEGORIES.map((c) => (
                <label key={c.id} className="field inline">
                  <span>{c.label}</span>
                  <select
                    className="select"
                    value={value.domainDepth[c.id] ?? ''}
                    onChange={(e) => {
                      const next = { ...value.domainDepth };
                      if (e.target.value === '') delete next[c.id];
                      else next[c.id] = Number(e.target.value) as Depth;
                      onChange({ domainDepth: next });
                    }}
                  >
                    <option value="">Use starting depth</option>
                    {([0, 1, 2, 3, 4, 5] as Depth[]).map((d) => (
                      <option key={d} value={d}>
                        {DEPTH_LABELS[d]}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </fieldset>

          <OverrideList
            title="Per-concept depth overrides"
            empty="None yet. Choosing “remember this depth” on a concept card adds one here."
            entries={Object.entries(value.conceptDepth)}
            label={(id) => shortId(id).replace(/-/g, ' ')}
            onRemove={(id) => {
              const next = { ...value.conceptDepth };
              delete next[id];
              onChange({ conceptDepth: next });
            }}
          />
          <OverrideList
            title="Per-project depth overrides"
            empty="None. Projects use your domain and starting depths."
            entries={Object.entries(value.projectDepth)}
            label={(id) => projectNames?.[id] ?? id}
            onRemove={(id) => {
              const next = { ...value.projectDepth };
              delete next[id];
              onChange({ projectDepth: next });
            }}
          />
          <p className="xs subtle" style={{ margin: 0 }}>
            Precedence: a depth you pick on an individual explanation → concept override → project override → domain override → starting depth.
          </p>
        </>
      ) : null}
    </div>
  );
}

function OverrideList({
  title,
  empty,
  entries,
  label,
  onRemove,
}: {
  title: string;
  empty: string;
  entries: [string, Depth][];
  label: (id: string) => string;
  onRemove: (id: string) => void;
}) {
  return (
    <div className="fieldset">
      <div className="legend-like">{title}</div>
      {entries.length ? (
        <ul className="override-list">
          {entries.map(([id, d]) => (
            <li key={id}>
              <span className="grow">{label(id)}</span>
              <span className="badge accent">{DEPTH_LABELS[d]}</span>
              <button type="button" className="btn ghost sm icon" aria-label={`Remove override for ${label(id)}`} onClick={() => onRemove(id)}>
                <X size={14} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="xs subtle" style={{ margin: 0 }}>
          {empty}
        </p>
      )}
    </div>
  );
}

