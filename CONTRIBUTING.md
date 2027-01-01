# Contributing to CodeAtlas

Thanks for helping. This guide covers setup, the commands you need, the conventions the code follows, and the rules for keeping secrets out of the repository.

Please read [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Report security problems privately as described in
[SECURITY.md](SECURITY.md), never in a public issue.

## 1. Prerequisites

| Tool | Version | Notes |
|---|---|---|
| Node.js | 26 (see `.nvmrc`); at least 22.13 | `nvm use` / `fnm use` picks the version from `.nvmrc` |
| npm | 10 or newer | comes with Node.js |
| Python | 3.8 or newer (optional) | full-fidelity Python analysis uses only its `ast` module |
| git | any recent version | |

No database server, Docker or cloud account is needed. An Anthropic API key is optional (AI mode).

## 2. Set up

```bash
git clone <your fork or this repository>
cd code-atlas
npm run setup        # = npm ci (exact lockfile install) + npm run build
npm start            # http://127.0.0.1:4317
```

People who only want to use the app start it with `start-codeatlas.bat` (Windows) or `node scripts/launch.mjs`,
which installs, builds and starts in one step. That file must run on plain Node.js before anything is installed,
so it may not import any package.

For development with hot reload: `npm run dev` (API on :4317, Vite on http://127.0.0.1:5173).

Configuration is by environment variables; copy `.env.example` to `.env` (git-ignored) or export them in your
shell. See [docs/installation.md](docs/installation.md).

## 3. Commands

| Command | What it does |
|---|---|
| `npm run setup` | Clean install from `package-lock.json`, then build the web UI |
| `npm run dev` | API + Vite dev server with hot reload |
| `npm start` | Run the server (serves the built UI from `web/dist`) |
| `npm run build` | Build the web UI |
| `npm run typecheck` | Type-check `shared`, `server`, `web` and `scripts` |
| `npm run scan:secrets` | Secret scan of every committable file (see section 6) |
| `npm run smoke` | Starts CodeAtlas with an empty data folder, reads the practice projects and stops it |
| `npm run check` | typecheck + build + secret scan + smoke: **run this before every push** |

## 4. Trying out a change

The automated tests are kept by the maintainer and are not part of this repository, so please try your change in
the app:

- Use scratch values, never your own data: set `CODEATLAS_PORT` and `CODEATLAS_DATA_DIR` before `npm start`.
- Open both demos (TaskBoard and FilingQA) and look at the screens your change touches.
- Say in the pull request what you tried. The maintainer runs the full test suite before merging.

## 5. Coding conventions

- TypeScript everywhere (strict mode, ES modules, Node built-ins via `node:` imports). Keep `npm run typecheck`
  clean.
- The shared contract lives in `shared/src/*` (domain model, parser facts, HTTP API). Server and web depend on
  it; change it deliberately and update both sides. Module ownership and layout: [PLAN.md](PLAN.md).
- Imported repositories are **untrusted data**: never execute, import, install or build analyzed code; never
  render repository text as HTML; keep path, symlink, archive-size, SSRF and origin protections intact.
- Never log or return secrets, request bodies, source text or prompts. Logs carry method, route, status,
  duration and error codes only.
- Never guess. Every sentence about a project is a fact with its place in the code, a marked quote, general knowledge
  from the library, or marked AI text. What cannot be told from the files is said, not filled in (D-020 in
  [docs/decisions.md](docs/decisions.md)). Pages use plain words: `node`, `inferred` or `D1` never reach the screen.
- Formatting: UTF-8, LF line endings, 2-space indentation (4 for Python), final newline. `.editorconfig` and
  `.gitattributes` enforce this; git converts line endings for you.
- Update the documentation that your change affects: README, `docs/*`, `.env.example`, the Help page and
  `PROGRESS.md`.

## 6. Secrets: never commit them

- Keep keys in environment variables or in the app's Settings (stored in the git-ignored `data/` folder).
  Never commit `.env`, `data/`, keys, credential files or `.claude/settings.local.json`; `.gitignore` covers
  them.
- Run `npm run scan:secrets` before pushing (part of `npm run check`; CI runs it too). It uses CodeAtlas's own
  redaction engine on every file `git add -A` would commit and prints only `file:line` and the secret type.
  Options: `--json`, `--allow <pattern>`, `--root <dir>`, `--no-git`.
- A documented fake example may carry the marker `scan-secrets:allow` on
  the same line. Extra allow-list patterns go into `.scan-secrets-allow` (gitignore syntax); keep both rare
  and explain them in the pull request.
- If a real secret was committed: rotate it immediately, then remove it. A later commit does not remove it
  from history.

Note: the demo folders carry their own `.gitignore` (part of the practice projects). Git applies them, so a new
file in there may need `git add -f`.

## 7. Pull requests

1. Create a branch, keep the change focused, and write a clear description (what, why, how verified).
2. `npm run check` must pass.
3. Fill in the pull request checklist (what you tried, security and privacy, documentation).
4. CI (typecheck, build, secret scan, dependency audit) and CodeQL must be green.

## 8. License of contributions

CodeAtlas is [MIT-licensed](LICENSE). By submitting a contribution you agree that it is provided under the same license.
