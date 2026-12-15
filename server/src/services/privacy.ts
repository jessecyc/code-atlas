/** Data-handling explanation (BRD section 17) with the current local data inventory. */
import type { PrivacyResponse } from '@codeatlas/shared';
import type { AppContext } from './types.js';

export function buildPrivacy(app: AppContext): PrivacyResponse {
  const { db } = app.repos;
  const ws = app.repos.workspaceId;
  const settings = app.settings.get();
  const aiOn = app.settings.aiGloballyAvailable();
  const github = app.settings.githubSettings();
  const githubState =
    github.tokenSource === 'settings'
      ? '**A GitHub token is currently configured** (saved in Settings).'
      : github.tokenSource === 'env'
        ? '**A GitHub token is currently configured** (from the `CODEATLAS_GITHUB_TOKEN` environment variable).'
        : 'No GitHub token is configured: only public repositories can be imported.';
  const stored = {
    projects: db.count('SELECT COUNT(*) AS n FROM projects WHERE workspace_id = ?', ws),
    revisions: db.count('SELECT COUNT(*) AS n FROM revisions r JOIN projects p ON p.id = r.project_id WHERE p.workspace_id = ?', ws),
    files: db.count('SELECT COUNT(*) AS n FROM files f JOIN projects p ON p.id = f.project_id WHERE p.workspace_id = ?', ws),
    notes: db.count('SELECT COUNT(*) AS n FROM notes WHERE workspace_id = ?', ws),
    conversations: db.count('SELECT COUNT(*) AS n FROM conversations WHERE workspace_id = ?', ws),
    cachedExplanations: db.count(
      'SELECT COUNT(*) AS n FROM explanation_cache c JOIN projects p ON p.id = c.project_id WHERE p.workspace_id = ?',
      ws,
    ),
  };
  const sentDataDescription =
    'Only when AI is enabled, a key is configured, the disclosure is accepted AND the project has AI consent: ' +
    'the question or explanation request, relevant analysis facts (component names, relationships, flow steps) and ' +
    'bounded excerpts of already-redacted source files from that project are sent to Anthropic to generate explanations, ' +
    'answers, optional component summaries and optional open-ended grading. Repository text is wrapped as untrusted data. ' +
    'Excluded files, detected secret values and your API key are never included in prompts.';

  const markdown = `# How CodeAtlas handles your data

CodeAtlas runs **locally** on this computer. The server listens on \`${app.opts.host}\` ${
    app.opts.loopback ? '(loopback only — not reachable from other machines)' : '(**not** loopback — other machines on your network may reach it; local folder import is disabled)'
  } and serves a single local workspace. It is a single-user local tool, not a multi-tenant hosted service.

## What is stored, and where

Everything is stored in \`${app.opts.dataDir}\`:

- **Database (\`codeatlas.db\`, SQLite):** projects and revisions; a **redacted** copy of each analyzed text file (likely secrets are replaced before storage — detection is best-effort, never guaranteed); the analysis results (architecture graph, flows, technologies, coverage); your learner profile, mastery and check attempts; learning paths; bookmarks, notes, feedback; Q&A conversations; cached explanations; settings; AI usage totals; and privacy-preserving telemetry (event name, duration and a short code — never source code, questions or prompts).
- **Uploads (\`uploads/\`):** the ZIP archive or folder you upload is written here **unredacted** while it is analyzed. It is **deleted as soon as an analysis of it succeeds** (the redacted copy in the database is used from then on, including for reanalysis). After a failed or canceled analysis it is kept so Retry works, until a later revision of the project succeeds or the project is deleted. Folder uploads never write files that are secret-bearing by name (\`.env\`, private keys, credential files) — only their path and size are recorded; a ZIP archive is stored as uploaded, including such files, until it is deleted.
- **AI API key:** if you enter one in Settings it is stored in the local database and is **never returned** by any API response or written to logs. A key provided through the \`ANTHROPIC_API_KEY\` environment variable is only read from the environment.
- **GitHub token (optional, for private repositories):** if you enter one in Settings → GitHub access it is stored in the local database (secrets table, **not encrypted** — protect the data folder with your operating-system permissions) and is **never returned** by any API response, written to logs or included in error messages; a saved token takes precedence over the \`CODEATLAS_GITHUB_TOKEN\` environment variable, which is only read from the environment (use it if you prefer not to store the token on disk). Clearing the token in Settings deletes it. Only the GitHub login it belongs to is shown. Use a **read-only** token limited to the repositories you want to analyze (fine-grained token with "Contents: Read-only").
- **Private repositories:** source imported from a private repository is stored exactly like any other import — a **redacted** copy of each analyzed text file in the database (likely secrets replaced before storage); the downloaded archive is processed in memory from a temporary file that is deleted right after the import. The project is marked as private.

Imported repositories are **read-only**: CodeAtlas never executes imported code, scripts, tests or package installs. Files that commonly hold secrets (\`.env\`, private keys, credentials) and dependency/build folders are excluded by default; you can add your own ignore patterns per project. Ignore rules (your patterns, the repository's \`.gitignore\` files and \`.codeatlasignore\`) are applied while importing, so ignored folders are never read.

## External calls

- **GitHub import:** downloads the archive of the repository (or the folder of it) you asked for from GitHub (\`api.github.com\`, \`codeload.github.com\`). ${githubState}
  A GitHub token is sent **only to \`api.github.com\`** — to resolve branches, read whether a repository is private, check whom the token belongs to (Settings → GitHub access), list the repositories it can read when you open the repository picker, and request a private repository's archive. GitHub answers that last request with a short-lived download link on \`codeload.github.com\`, which is fetched **without** the token. Public repositories are downloaded from \`codeload.github.com\` without the token. CodeAtlas never writes to GitHub.
- **AI provider (Anthropic):** ${aiOn ? '**AI is currently enabled** globally; it is used only for projects where you granted AI consent.' : '**AI is currently off** (or not fully configured). No source leaves this computer for AI purposes.'}
  ${sentDataDescription} Anthropic's own data-retention policy applies to anything sent; CodeAtlas cannot recall data after it was sent.
- No other telemetry, analytics or third-party services are contacted. Usage counts stay in the local database.

## Retention and deletion

- Older revisions are kept until you delete them (you cannot delete the active revision).
- **Deleting a project** removes its revisions, stored file copies, analysis results, jobs, uploads, cached explanations, conversations, notes, bookmarks, feedback, learning paths, project-specific mastery and check attempts, and its telemetry events. Deleted database pages are overwritten (SQLite \`secure_delete\`) and the write-ahead log is checkpointed.
- **Kept after deletion:** general concept progress (not tied to one project) stays in your learner profile; AI usage totals stay (without the project link) so the monthly spend cap remains accurate.
- **Limitations:** data already sent to the AI provider, exports you downloaded, and any backups or copies you made of the data directory are outside CodeAtlas's control.
`;
  return {
    markdown,
    dataDir: app.opts.dataDir,
    stored,
    externalCalls: {
      enabled: aiOn,
      provider: settings.ai.provider === 'none' ? 'none' : 'Anthropic',
      model: settings.ai.model,
      sentDataDescription,
    },
  };
}
