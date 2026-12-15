/**
 * Help & user guide: getting started, the journey, architecture levels vs explanation depth,
 * evidence legend, flows, learning & mastery, offline vs AI, shortcuts, capability matrix,
 * privacy, troubleshooting and feedback.
 */
import { Link } from 'react-router-dom';
import { Check, CircleDashed, Minus, X } from 'lucide-react';
import type { Depth, EvidenceStatus } from '@codeatlas/shared';
import { DEPTH_LABELS } from '@codeatlas/shared';
import { ClaimLegend, EvidenceBadge } from '../components/Evidence';
import { ShortcutsTable } from '../features/project/ShortcutsTable';
import { useDocumentTitle, useHashScroll } from '../features/project/hooks';
import '../features/project/pages.css';

const TOC = [
  { id: 'getting-started', label: 'Getting started' },
  { id: 'journey', label: 'The journey' },
  { id: 'levels-depth', label: 'Levels vs depth' },
  { id: 'evidence', label: 'Evidence & claims' },
  { id: 'flows', label: 'Flows' },
  { id: 'learning', label: 'Learning & mastery' },
  { id: 'offline', label: 'Offline vs AI' },
  { id: 'shortcuts', label: 'Keyboard shortcuts' },
  { id: 'capabilities', label: 'Capability matrix' },
  { id: 'privacy', label: 'Privacy' },
  { id: 'troubleshooting', label: 'Troubleshooting' },
  { id: 'feedback', label: 'Feedback' },
];

const LEVELS: { id: string; name: string; shows: string }[] = [
  { id: 'A0', name: 'System context', shows: 'The system as one box, the people and schedulers that use it, and external systems it talks to.' },
  { id: 'A1', name: 'Units', shows: 'Runnable parts and stores: web app, API service, worker, CLI, database, cache, queue, AI service.' },
  { id: 'A2', name: 'Components', shows: 'Logical module groups inside a unit, such as routes, services, data access, UI views.' },
  { id: 'A3', name: 'Files', shows: 'Individual source files and how they import and call each other.' },
  { id: 'A4', name: 'Symbols', shows: 'Functions, classes, methods and route handlers, with callers and callees.' },
];

const DEPTH_TEXT: Record<Depth, string> = {
  0: 'An everyday picture of the idea — no jargon.',
  1: 'What it does in this project and why it is here.',
  2: 'How it is implemented here: the files, calls and data involved.',
  3: 'How it works underneath: the mechanism, step by step.',
  4: 'The underlying theory and formal definitions.',
  5: 'Design trade-offs, alternatives and failure modes an expert weighs.',
};

type Cell = 'yes' | 'partial' | 'heuristic' | 'no';
const MATRIX: { lang: string; note: string; cells: [Cell, Cell, Cell, Cell, Cell] }[] = [
  { lang: 'TypeScript / JavaScript (incl. JSX, TSX)', note: 'TypeScript compiler API, syntax only — never type-checked or executed', cells: ['yes', 'yes', 'yes', 'yes', 'yes'] },
  { lang: 'Python', note: 'CPython ast in a parse-only subprocess; a regex fallback is used (and flagged in Coverage) if Python is unavailable', cells: ['yes', 'yes', 'yes', 'yes', 'yes'] },
  { lang: 'SQL (DDL)', note: 'Tables, columns and foreign keys feed the data-model lens', cells: ['yes', 'partial', 'partial', 'no', 'yes'] },
  { lang: 'Jupyter notebooks', note: 'Code cells are parsed as Python', cells: ['yes', 'yes', 'partial', 'partial', 'yes'] },
  { lang: 'Manifests & config (package.json, pyproject, requirements, Dockerfile, compose, CI YAML)', note: 'Declared dependencies, scripts, services and deployment facts', cells: ['yes', 'partial', 'partial', 'no', 'yes'] },
  { lang: 'Go, Java, C#, Rust, Ruby, PHP and similar', note: 'Heuristic symbol extraction; relationships and flows are not inferred', cells: ['yes', 'heuristic', 'no', 'no', 'partial'] },
  { lang: 'Other text files', note: 'Listed and classified so nothing is silently missing', cells: ['yes', 'no', 'no', 'no', 'no'] },
];
const CELL: Record<Cell, { label: string; Icon: typeof Check; cls: string }> = {
  yes: { label: 'Yes', Icon: Check, cls: 'ok' },
  partial: { label: 'Partial', Icon: CircleDashed, cls: 'warn' },
  heuristic: { label: 'Heuristic', Icon: CircleDashed, cls: 'warn' },
  no: { label: 'No', Icon: Minus, cls: 'none' },
};

export function HelpPage() {
  useDocumentTitle('Help');
  useHashScroll(true);
  return (
    <div className="page ca-page help-page">
      <header className="page-head">
        <div className="grow">
          <h1>Help & user guide</h1>
          <p className="muted page-lede">How CodeAtlas works, what its labels mean, and what to do when something goes wrong.</p>
        </div>
      </header>
      <div className="help-layout">
        <nav className="help-toc" aria-label="Guide contents">
          <ol>
            {TOC.map((t) => (
              <li key={t.id}>
                <a href={`#${t.id}`}>{t.label}</a>
              </li>
            ))}
          </ol>
        </nav>
        <article className="help-body">
          <section id="getting-started" aria-labelledby="h-start">
            <h2 id="h-start">Getting started</h2>
            <ol className="steps">
              <li>
                <strong>Import a project</strong> from any GitHub link (a repository, a <code>/tree/&lt;branch&gt;/&lt;folder&gt;</code> link to analyze just that folder, or — with a read-only token in Settings → GitHub access — your private repositories), a folder you select (Chrome and Edge remember it so Refresh can re-read it), a ZIP file, or (when running locally) a folder path — or open a bundled{' '}
                <Link to="/">demo</Link>. Nothing in the repository is executed.
              </li>
              <li>
                <strong>Optionally tell CodeAtlas your goal</strong> and how familiar you are with a few topics. You can skip this and change it later in{' '}
                <Link to="/settings?tab=profile">Settings</Link>.
              </li>
              <li>
                <strong>Watch the analysis</strong>: import → inventory → mapping → (optional) enrichment. Counts shown are real; you can cancel at any time.
              </li>
              <li>
                <strong>Start from Project home</strong>: the purpose, what the app can do, a whole-system overview, coverage and suggested starting points.
              </li>
            </ol>
          </section>

          <section id="journey" aria-labelledby="h-journey">
            <h2 id="h-journey">The journey</h2>
            <dl className="help-dl">
              <dt>Architecture</dt>
              <dd>An interactive map. Select a part to highlight its relationships; the inspector explains what it is, why it is there and where its code lives.</dd>
              <dt>Flows</dt>
              <dd>Step through how a request, command or job moves across the system, with the code, inputs, outputs, branches and failure paths of each step.</dd>
              <dt>Code</dt>
              <dd>Read the source with explanations, callers and callees, and links back to the map and flows.</dd>
              <dt>Knowledge</dt>
              <dd>The technologies and concepts this project uses, with how each appears here. Concepts open as an overlay so you never lose your place.</dd>
              <dt>Learn</dt>
              <dd>Goal-based paths, short lessons and practice checks. Progress reflects what you actually demonstrate.</dd>
              <dt>Coverage, Changes, Workspace</dt>
              <dd>Exactly what was analyzed; what changed after a refresh; and your bookmarks, notes and exports.</dd>
            </dl>
            <p className="small muted">
              Everything links both ways: from a flow step to its code, from code to the component, from a component to its concepts — and the browser’s back
              button always returns you to where you were.
            </p>
          </section>

          <section id="levels-depth" aria-labelledby="h-levels">
            <h2 id="h-levels">Two independent dials: architecture level and explanation depth</h2>
            <p>
              <strong>Architecture level (A0–A4)</strong> controls <em>what is visible</em> on the map. <strong>Explanation depth (D0–D5)</strong> controls{' '}
              <em>how things are explained</em>. You can look at a single function (A4) with an intuitive explanation (D0), or at the whole system (A0) with expert
              trade-offs (D5).
            </p>
            <div className="help-two">
              <table className="table">
                <caption className="sr-only">Architecture levels</caption>
                <thead>
                  <tr>
                    <th scope="col">Level</th>
                    <th scope="col">Shows</th>
                  </tr>
                </thead>
                <tbody>
                  {LEVELS.map((l) => (
                    <tr key={l.id}>
                      <th scope="row" className="nowrap">
                        {l.id} {l.name}
                      </th>
                      <td>{l.shows}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <table className="table">
                <caption className="sr-only">Explanation depths</caption>
                <thead>
                  <tr>
                    <th scope="col">Depth</th>
                    <th scope="col">Explains</th>
                  </tr>
                </thead>
                <tbody>
                  {([0, 1, 2, 3, 4, 5] as Depth[]).map((d) => (
                    <tr key={d}>
                      <th scope="row" className="nowrap">
                        {DEPTH_LABELS[d]}
                      </th>
                      <td>{DEPTH_TEXT[d]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="small muted">
              The depth control in the top bar sets a default until you reload the page; “Always use D…” in the same menu keeps it. Your profile can set defaults per domain and per concept; a depth you pick on an
              individual explanation always wins. Some concepts have no meaningful content at every depth — the control says so instead of padding.
            </p>
          </section>

          <section id="evidence" aria-labelledby="h-evidence">
            <h2 id="h-evidence">Evidence and claims</h2>
            <p>Every component, relationship, flow step and explanation carries an evidence status and links to the exact source lines behind it.</p>
            <ul className="evidence-legend">
              {(
                [
                  ['source-confirmed', 'Directly supported by inspected source or configuration. It does not mean the behaviour was observed in production.'],
                  ['runtime-observed', 'Backed by a trace or log you supplied.'],
                  ['inferred', 'A plausible interpretation or statically inferred path, shown with its rationale.'],
                  ['unknown', 'Not enough evidence, an unsupported construct, or missing source. Shown, not hidden.'],
                ] as [EvidenceStatus, string][]
              ).map(([s, t]) => (
                <li key={s}>
                  <EvidenceBadge status={s} /> <span className="small">{t}</span>
                </li>
              ))}
            </ul>
            <p>Explanations and answers label each block by where its content comes from:</p>
            <ClaimLegend />
            <p className="small muted" style={{ marginTop: 8 }}>
              If documentation and code disagree, CodeAtlas prefers the code and lists the contradiction on the Coverage page. Examples marked “illustrative” are made
              up to explain an idea; they are never presented as real data from your project.
            </p>
          </section>

          <section id="flows" aria-labelledby="h-flows">
            <h2 id="h-flows">How flows are traced</h2>
            <p>
              Flows start from detected entry points — HTTP routes, UI events, CLI commands, scheduled jobs, pipeline steps — and follow resolved calls, requests and
              data access through the code. Branches show the condition as written in source. Where static analysis cannot follow (dynamic dispatch, runtime
              configuration, external services), the flow is marked <strong>partial</strong> and the gap is listed explicitly.
            </p>
          </section>

          <section id="learning" aria-labelledby="h-learning">
            <h2 id="h-learning">Learning and mastery</h2>
            <ul className="bullets">
              <li>
                <strong>Explored</strong> — you opened the content. Opening never counts as understanding.
              </li>
              <li>
                <strong>Self-reported</strong> — you said you know it. Kept separate from demonstrated understanding.
              </li>
              <li>
                <strong>Practiced</strong> — you attempted checks.
              </li>
              <li>
                <strong>Demonstrated</strong> — at least two different checks answered correctly on the first try (retrying the same check does not count twice). The basis is always shown.
              </li>
              <li>
                <strong>Needs review</strong> — the code it relates to changed in a newer revision.
              </li>
            </ul>
            <p className="small muted">You can reset or correct any state, dismiss recommendations, and reorder or skip lessons. Nothing is locked.</p>
          </section>

          <section id="offline" aria-labelledby="h-offline">
            <h2 id="h-offline">Offline mode and AI</h2>
            <p>
              AI is <strong>off by default</strong>. In offline mode, the analysis is fully deterministic and explanations are composed from analysis facts plus a
              curated concept library; they are labelled “offline” and are still evidence-linked. If you enable an AI provider in{' '}
              <Link to="/settings?tab=ai">Settings</Link> and allow it for a project, explanations and answers may be written by the model — always labelled, with
              citations validated against the snapshot and invalid ones removed (the count is disclosed).
            </p>
          </section>

          <section id="shortcuts" aria-labelledby="h-shortcuts">
            <h2 id="h-shortcuts">Keyboard shortcuts</h2>
            <ShortcutsTable />
          </section>

          <section id="capabilities" aria-labelledby="h-cap">
            <h2 id="h-cap">Capability matrix</h2>
            <p className="small muted">
              What CodeAtlas can extract per language or file type. Each project’s Coverage page shows the capability actually applied to its files.
            </p>
            <div className="scroll">
              <table className="table cap-matrix">
                <thead>
                  <tr>
                    <th scope="col">Language / file type</th>
                    <th scope="col">Inventory</th>
                    <th scope="col">Symbols</th>
                    <th scope="col">Relationships</th>
                    <th scope="col">Flow inference</th>
                    <th scope="col">Code explanations</th>
                  </tr>
                </thead>
                <tbody>
                  {MATRIX.map((m) => (
                    <tr key={m.lang}>
                      <th scope="row">
                        {m.lang}
                        <span className="xs subtle block" style={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0 }}>
                          {m.note}
                        </span>
                      </th>
                      {m.cells.map((c, i) => {
                        const meta = CELL[c];
                        return (
                          <td key={i}>
                            <span className={`cap-cell ${meta.cls}`}>
                              {c === 'no' ? <X size={13} aria-hidden /> : <meta.Icon size={13} aria-hidden />} {meta.label}
                            </span>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section id="privacy" aria-labelledby="h-privacy">
            <h2 id="h-privacy">Privacy</h2>
            <ul className="bullets">
              <li>CodeAtlas runs on this computer and listens only on 127.0.0.1. It is a single-user local tool, not a multi-user hosted service.</li>
              <li>Imported code is read, never executed: no installs, builds, scripts or tests are run.</li>
              <li>Obvious secret files are excluded and secret-looking values are redacted before storage. Detection is never perfect; add ignore patterns for anything sensitive.</li>
              <li>Repository text is treated as data. Instructions written inside a repository (for example in a README) are not followed.</li>
              <li>Nothing leaves this computer unless you import from GitHub (to download the repository) or enable AI and allow it for a project.</li>
              <li>
                Deleting a project removes its local data; the confirmation lists what is removed and any limitations. See <Link to="/settings?tab=privacy">Settings → Privacy & data</Link>.
              </li>
            </ul>
          </section>

          <section id="troubleshooting" aria-labelledby="h-trouble">
            <h2 id="h-trouble">Troubleshooting</h2>
            <dl className="help-dl">
              <dt>GitHub import fails with a rate-limit error</dt>
              <dd>GitHub limits anonymous requests per hour. Add a read-only token in Settings → GitHub access (it also raises the limit), wait and retry, or upload the repository as a ZIP.</dd>
              <dt>“Repository not found” or permission errors</dt>
              <dd>Check the link and branch. For a private repository, add a fine-grained read-only token in Settings → GitHub access that includes this repository (Contents: Read-only); organisation repositories may need an owner to approve it. You can also select the folder on this computer or upload a ZIP.</dd>
              <dt>The repository is large or the import hit a limit</dt>
              <dd>
                Add ignore patterns for generated code, data files and vendored folders (in the import options, or Workspace → Project settings for the next refresh).
                The Coverage page states which limits were reached.
              </dd>
              <dt>Python analysis says the parser is unavailable</dt>
              <dd>
                CodeAtlas uses a local Python 3 installation to parse (never run) Python files. Install Python 3 or set <code>CODEATLAS_PYTHON</code> to its path and
                restart. Until then a less precise fallback is used and labelled in Coverage.
              </dd>
              <dt>The analysis is “partial”</dt>
              <dd>
                Some files failed to parse or some flows could not be followed. Ready sections are fully usable. Open Coverage to see exactly what is missing and use
                Reanalyze on a file, component or flow.
              </dd>
              <dt>An upload is rejected</dt>
              <dd>Archives are checked for size, number of entries, compression ratio and unsafe paths. Remove large data or build output and try again.</dd>
              <dt>AI answers are not appearing</dt>
              <dd>Check that AI is enabled with an API key in Settings, that the project allows AI, and that the monthly cap has not been reached. Offline answers still work.</dd>
            </dl>
          </section>

          <section id="feedback" aria-labelledby="h-feedback">
            <h2 id="h-feedback">Reporting inaccuracies</h2>
            <p>
              Use <strong>Report</strong> in any project’s header. Describe what is wrong and, if you can, add a source pointer such as{' '}
              <code>src/routes/tasks.ts:12-30</code> showing the correct behaviour. Reports are stored locally with the project and listed in its Workspace; use{' '}
              <strong>Reanalyze</strong> on the Coverage page to rerun analysis for a specific file, component or flow.
            </p>
          </section>
        </article>
      </div>
    </div>
  );
}
