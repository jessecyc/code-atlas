# Security and privacy

CodeAtlas analyzes untrusted code and text that may contain secrets, personal data or prompt-injection attempts (BRD §17). This page covers:
- the trust model;
- the controls that are implemented and tested;
- how data is handled;
- the **known limitations**.

It is not a certification. Report security problems privately, as described in [SECURITY.md](../SECURITY.md).

## 1. Trust model

- **Single-user, local.** The server binds to `127.0.0.1` and serves one local workspace without authentication. It is **not** a secure multi-tenant hosted service and must not be exposed to a network. On a non-loopback bind address the server logs a warning and disables local-folder import.
- **Repository content is untrusted data.** This covers files, READMEs, comments and notebook outputs. Content is never executed, never treated as instructions, and never rendered as raw HTML.

## 2. Implemented controls

| Threat | Control | Where | Tested |
|---|---|---|---|
| Executing imported code | No install, build, test or script execution. Parsing is syntax-only: TypeScript compiler `createSourceFile`, and CPython `ast.parse` in `python -I` (isolated mode) on CodeAtlas's own extractor script with a minimal environment. | `analysis/parsers/*` | parsers tests |
| Path traversal / zip-slip | ZIP entries validated: no absolute paths, drive letters, `..`, backslash tricks, NUL or control characters. Archives are processed in memory and never extracted to disk. Folder uploads are stored as numbered blobs. | `import/paths.ts`, `zip.ts`, `jobs/uploads.ts` | ingest tests |
| Symlink escape | Symlinks in ZIPs and local folders are never followed (`lstat`, `O_NOFOLLOW` where available); Windows junctions are refused. | `import/zip.ts`, `local.ts` | ingest tests |
| Archive bombs / resource exhaustion | Limits on entries, files, per-file bytes, total bytes, compression ratio and streamed-vs-declared size. Upload and download byte caps; timeouts. | `config.ts`, `import/*` | ingest tests |
| SSRF via GitHub import | Strict URL parser (https, `github.com` only, no userinfo/ports; `?tab=` is the only query ignored; SSH clone form accepted and normalised). Private repositories download through `api.github.com/repos/o/r/zipball/<sha>`; its redirect to a signed `codeload.github.com` URL keeps the query string and **drops the Authorization header**. Public repositories download from codeload without the token. A GitHub **sub-folder** with ≤ 3,000 files is fetched file by file:
- **public repositories:** from `raw.githubusercontent.com`, **never** with the token;
- **private repositories:** via the API blobs endpoint (token to `api.github.com` only).

Requests go only to `api.github.com`, `codeload.github.com`, `raw.githubusercontent.com` and `github.com`, with at most 3 redirects, each re-checked. DNS is resolved and pinned at connect time; private, loopback, link-local (incl. 169.254.169.254), CGNAT, ULA, multicast and IPv4-mapped/NAT64/6to4 addresses are refused. | `import/github.ts`, `net.ts` | ingest tests |
| Secret disclosure | **Excluded files:** `.env*` except templates, keys, keystores, credential JSON, `.netrc`, …; any file containing a private-key block is excluded too. Excluded files are never stored in the database or served, and store no content hash. **Redacted before storage, indexing, Q&A or AI transmission** (to `[REDACTED:<type>]`, keeping line numbers): AWS, GitHub, Slack, Stripe, Anthropic/OpenAI-style and Google API keys; JWTs; connection-string passwords (`scheme://user:password@`, `Password=`/`Pwd=`/`AccountKey=`/`SharedAccessKey=`/SAS `sig=`); generic `password/secret/token = …` assignments; default values given to a secret-like setting (`os.getenv("DB_PASSWORD", "…")`, `process.env.DB_PASS || "…"`, `??`, `or`); `value="…"` of a password field in HTML; `auth=("user", "…")`. Placeholder detection is shape-based, so values such as Django `SECRET_KEY`s with `(`, `!` or `%` are still redacted. **Second redaction layer:** exports and AI requests are checked once more, with the same forms (`inventory/defense-patterns.ts`, `ai/prompts.ts`). Coded PowerShell commands are shown decoded, with secrets hidden. **Raw uploads:** a ZIP or folder upload is deleted as soon as an analysis built from it succeeds, and kept only after a failure or cancel so *Retry* works. Folder uploads never write secret-named files to disk. | `analysis/inventory/*`, `export/safety.ts`, `ai/prompts.ts`, `jobs/uploads.ts` | inventory, export, ai and security review tests; adversarial fixture evaluation (0 leaks) |
| Prompt injection (indirect) | Repository text is data. Without AI there is no model at all. AI requests wrap repository content in `<untrusted_repository_content>` with closing tags neutralised, scrub it once more, and the model has **no tools**. Outputs are schema-validated, and every quote and place is checked against the stored copy (what does not match is dropped). AI text is always marked as such and never changes a fact. **The brief** that people paste into other AI tools keeps every value from the project on one line and in backticks, so text in a project cannot pose as an instruction or a heading. | `ai/prompts.ts`, `explain/*` | ai/explain/qa tests |
| XSS / unsafe rendering | Markdown is rendered with raw HTML disabled and images are never auto-loaded. Link targets are resolved against the app origin: only http(s), absolute paths, `#` and `?` are allowed. Any other origin — including protocol-relative `//host` and `/\host` — opens in a new tab with `noopener noreferrer nofollow` and shows the real URL. Links inside repository-derived *documented* text are shown but not clickable. Code is shown in a read-only CodeMirror. Links in AI output are defanged. CSP: `default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'`. | `web/src/components/Markdown.tsx`, `routes/security.ts` | web + security review tests |
| DNS rebinding / cross-site requests | When bound to loopback, requests must carry a loopback `Host` header. A state-changing (non-GET) request must come from the **exact same origin** (scheme + host + port) with `Sec-Fetch-Site` `same-origin` or absent. Other local ports and `*.localhost` pages are refused with 403. The Vite dev origin is allowed only in dev mode. | `routes/security.ts` | api + security review tests |
| Cross-project access | Every project-scoped query checks project id **and** workspace; a revision id from another project returns 404. | `routes/helpers.ts`, `db/*` | api tests |
| Logging leaks | Logs contain method, route pattern, status, duration and error codes only — no bodies, query values, source, prompts or keys. Telemetry stores event names, durations and codes only. | `index.ts`, `services/telemetry.ts` | review |
| Unbounded AI cost | **Gates:** AI is off by default and needs an agreement and a permission for each project; both are checked before every request. **Monthly limit:** default **$20**, estimated from token usage including fallback iterations; no limit is an explicit choice, with usage still metered and shown. **Who starts a request:** only the summary of an allowed project is written by itself, once, when the project is opened or was just read (a switch turns this off; a deleted summary is not written again). Everything else needs a press, and texts are kept, so opening them again costs nothing. There are no agent loops. **Rejected keys:** a key that gets a 401 is remembered (SHA-256 fingerprint, in memory only), so failing calls are not repeated. **Connection test:** *Try it* sends one fixed prompt (no repository content), is metered, and is same-origin protected. | `ai/*`, `services/settings.ts` | ai, ai-connection tests |
| AI transport hardening | The base URL is pinned to `https://api.anthropic.com` (a stray `ANTHROPIC_BASE_URL` cannot redirect the key). SDK logging is forced to `warn`, so prompts are never logged. Provider error messages are scrubbed before display. Refused requests may be re-run on Anthropic's server-side fallback model. | `ai/anthropic.ts` | ai tests |
| Secrets in the repository itself | `npm run scan:secrets` (also in CI) scans every committable file with the same redaction engine and prints file:line and type only. Test data with fake secrets is not published. | `scripts/scan-secrets.ts` | scripts tests |

## 3. Data handling

| Data | Stored where | Retention |
|---|---|---|
| Redacted copies of analyzed text files | `data/codeatlas.db` (`files`) | Until the revision or project is deleted |
| Analysis results (map, steps, facts, …) | `data/codeatlas.db` (`analyses`, `analysis_parts`, gzipped) | Until the revision or project is deleted |
| Uploaded ZIP/folder payloads (raw, unredacted) | `data/uploads/<project>/<job>/` | Deleted as soon as an analysis built from them succeeds. Kept only after a failed or canceled job (so *Retry* works), until the next success or project deletion. Folder uploads never store secret-named files. |
| How explanations are written, ideas opened and known, tour stops | `data/codeatlas.db` | Until reset or deleted. Progress with general ideas survives project deletion. |
| Texts written by AI and the record of requests | `data/codeatlas.db` (`ai_content`, `ai_runs`) | Until deleted by you or with the project |
| Copy of the database made before an upgrade | `data/codeatlas.before-format-<n>.db` | Until you delete the file. It still holds projects that you delete later; the app says so when you delete one. |
| Notes, bookmarks, conversations, feedback | `data/codeatlas.db` | Until deleted with the project |
| GitHub token (if entered in Settings → GitHub access) | `data/codeatlas.db` (`secrets`, key `github.token`, **not encrypted**) | Until removed in Settings. Write-only: never returned by the API, never logged, sent only to `api.github.com`. `CODEATLAS_GITHUB_TOKEN` is the alternative and is not stored. |
| Granted folder handles (Chrome/Edge folder picker) | The **browser's** IndexedDB (`codeatlas-browser` → `folderHandles`), per project | A directory handle, not file contents. Removed with *Forget this folder*, *Settings → Privacy & data → Forget all folders*, or project deletion. The browser re-asks for read permission when needed. |
| AI API key (if entered in Settings) | `data/codeatlas.db` (`secrets` table, **not encrypted**) | Until cleared in Settings. Never returned by the API or logged. Alternative: `ANTHROPIC_API_KEY` in the environment or the git-ignored `.env` file; the environment wins over `.env`, and a key saved in Settings wins over both. |
| AI usage totals | `data/codeatlas.db` (`ai_usage`) | Kept (unlinked from deleted projects) for spend-cap accounting |

**When AI is enabled:**
- **When:** only when AI is on, a key is set, you agreed to what is sent **and** you allowed the project.
- **What is sent:** your question or the request for a text, what you write about an idea in Learn (for feedback), relevant facts, and bounded excerpts of already-redacted source. For the summary of an allowed project this happens when you open it or when it was just read, unless you switched that off.
- **To whom:** Anthropic, with the model shown in Settings.
- **Retention there:** governed by Anthropic's policies. CodeAtlas cannot recall or delete data already sent; deleting a project lists this limitation.
- **Training:** CodeAtlas never uses your source for training.

## 4. Known limitations (honest list)

- **Secret detection** is pattern-based and best-effort; it can miss secrets (for example, lowercase passphrases without digits). Use ignore patterns (`.codeatlasignore`, import options) for sensitive paths.
- **The AI API key and the GitHub token are stored unencrypted at rest** in the local SQLite database. Protect the data directory with OS permissions, or use the environment variables (`ANTHROPIC_API_KEY`, `CODEATLAS_GITHUB_TOKEN`). Use a fine-grained, read-only token limited to the repositories you want to analyze.
- **There is no authentication.** Do not bind to a non-loopback address on an untrusted network.
- **Prompt injection cannot be fully prevented.** The mitigations are layered (no tools, data wrapping, output validation, citation checks), but AI text may still be influenced by repository content. Everything without AI is not affected.
- **DNS-rebinding protection** relies on the `Host` header check. Browsers that send a loopback `Host` for a rebinding attack are not known, but this is not formally verified.
- **"Before you run it"** (Facts) lists what a project does on your computer, as far as its files show it. It is not a virus scan and never says that a program is safe: what is decided while the program runs, or happens inside a library, cannot be seen.
- **No hosted/multi-user deployment** has been built or security-tested.
- **Security review status:** an internal adversarial review (5 reviewers + independent verifiers) found 4 security issues. All 4 are fixed with regression tests (see PROGRESS.md):
  - raw uploads retained;
  - Django-style keys not redacted;
  - any loopback origin accepted;
  - protocol-relative links.

  No external penetration test has been done.
- **Behind a reverse proxy** (non-loopback, TLS-terminating), the exact-origin check needs the original scheme; Fastify `trustProxy` is not configured. Hosted deployment is out of scope.
