# Installation and configuration guide

## 1. System requirements

| Requirement | Version | Why |
|---|---|---|
| Node.js | **≥ 22.13** (tested with 26.13.1; `.nvmrc` pins 26) | Server, build and tests. Uses the built-in `node:sqlite` module, so no native database driver needs compiling. |
| npm | ≥ 10 (tested with 11.20) | Installs dependencies (npm workspaces) |
| Python | **≥ 3.8**, optional (tested with 3.15) | Full-fidelity Python analysis via the standard-library `ast` module. Without it, Python files fall back to a labelled heuristic parser with reduced fidelity. |
| Browser | Current Chrome, Edge, Firefox or Safari | Web UI |
| Disk | ~400 MB for `node_modules`; the data directory grows with imported projects (redacted source + analysis) | |
| Network | Only for installing the dependencies, GitHub imports, and the optional AI provider | Everything else runs offline |

No database server, Docker or cloud account is required. Supported operating systems: Windows 10/11, macOS, Linux. Development and testing were done on Windows 11.

## 2. Install and run

### The easy way: one-step starter

Install Node.js, then:
- **Windows:** double-click `start-codeatlas.bat` in the project folder.
- **macOS / Linux:** run `node scripts/launch.mjs` in the project folder.

The starter checks your Node.js version, then:
1. installs the dependencies, if they are missing, incomplete, outdated (`package-lock.json` changed) or belong to another folder (you moved CodeAtlas);
2. builds the web pages, if they are missing or their source changed;
3. starts the server, waits until it answers and opens your browser.

Good to know:
- **Started twice:** only one starter works per folder. A second one opens the browser, or says that CodeAtlas is still starting.
- **Port in use:** if another program has the port, the starter takes the next free one and shows the address. `npm start` does not do this.
- **Logs:** routine server logs are hidden. Run `npm start` to see them.
- **No browser:** set `CODEATLAS_NO_OPEN=1`.
- **Folder names:** the path must not contain `#` or `?` (the build tool cannot handle them).

The [README](../README.md) describes this path for people who have never used a terminal.

### The manual way

```bash
git clone <your copy> code-atlas   # or unpack the folder
cd code-atlas
npm ci               # exact versions from package-lock.json
npm run build        # builds the web UI into web/dist
npm start            # http://127.0.0.1:4317
```

Development (hot reload): `npm run dev`. This starts the API on `127.0.0.1:4317` and the Vite dev server on `127.0.0.1:5173` (which proxies `/api`). Open port 5173.

Verify the installation:

```bash
npm run typecheck
npm run build
```

`GET http://127.0.0.1:4317/api/health` reports:
- the parser availability (Python version, TypeScript compiler version);
- whether AI is configured.

## 3. Configuration (environment variables or `.env`)

All settings are optional.
- **.env file:** copy `.env.example` to `.env` in the repository root and uncomment what you need. CodeAtlas loads it at start-up. `CODEATLAS_ENV_FILE` points to another file; `none` disables loading.
- **Precedence:** a variable already set in your shell or service manager **wins** over `.env`.
- **Git:** `.env` is ignored by git and is never committed.

**Limit syntax:**
- **Sizes:** `5MB`, `1GB` or bytes.
- **Durations:** `90s`, `10m` or milliseconds.
- **No limit:** `unlimited` or `0`.

Invalid values fall back to the default with a warning at start-up.

| Variable | Default | Meaning |
|---|---|---|
| `CODEATLAS_HOST` | `127.0.0.1` | Bind address. **Keep it on loopback.** On any other address the server warns and disables local-folder import. It is a single-user tool without authentication. |
| `CODEATLAS_PORT` | `4317` | HTTP port (the dev proxy reads it from `.env` too) |
| `CODEATLAS_DATA_DIR` | `./data` | A relative path starts at the project folder. Where the SQLite database (`codeatlas.db`) and retained uploads live |
| `CODEATLAS_ALLOW_LOCAL_PATH` | `true` | Allow importing a folder by server-side path (loopback only) |
| `CODEATLAS_PYTHON` | auto (`python3`, `python`, `py -3`) | Python executable used for parse-only AST extraction |
| `CODEATLAS_MAX_FILE_BYTES` | `5MB` | Larger files are inventoried but not read |
| `CODEATLAS_MAX_TOTAL_BYTES` | `1GB` | Import stops (marked *truncated*) beyond this total |
| `CODEATLAS_MAX_FILES` | `100000` | Maximum files per import |
| `CODEATLAS_MAX_ARCHIVE_ENTRIES` | `200000` | Maximum ZIP entries |
| `CODEATLAS_MAX_UPLOAD_BYTES` | `2GB` | Maximum upload / GitHub archive download size |
| `CODEATLAS_DOWNLOAD_TIMEOUT_MS` | `10m` | GitHub download timeout |
| `CODEATLAS_PARSE_TIMEOUT_MS` | `15m` | Per-batch Python parse timeout |
| `CODEATLAS_MAX_COMPRESSION_RATIO` | `200` | Zip-bomb guard for entries > 1 MB. A security control: a number (2–100000), **not** `unlimited`. |
| `CODEATLAS_GITHUB_PARTIAL_MAX_FILES` | `3000` | A GitHub sub-folder with at most this many files is fetched file by file instead of downloading the whole archive (`0` = always use the archive) |
| `CODEATLAS_FLOW_MAX_STEPS` / `CODEATLAS_FLOW_MAX_DEPTH` | `80` / `8` | Bounds of one flow walkthrough (steps beyond are listed as a note) |
| `CODEATLAS_MAP_MAX_NODES` / `CODEATLAS_MAP_MAX_EDGES` | `1500` / `4000` | First map payload sent to the browser; deeper levels load on demand |
| `ANTHROPIC_API_KEY` | – | Optional AI credential, also accepted in `.env`. AI stays **off** until you accept the disclosure, turn AI on and allow it per project (see [ai-setup.md](ai-setup.md)). A key saved in Settings takes precedence. |
| `CODEATLAS_AI_MODEL` | `claude-opus-5-5` | Default AI model (changeable in Settings) |
| `CODEATLAS_AI_TIMEOUT_MS` | `90s` | Time allowed for the AI provider to start answering; a whole answer may take up to twice that (≥ 2 minutes) |
| `CODEATLAS_GITHUB_TOKEN` | – | Optional read-only GitHub token: imports **private** repositories and raises API rate limits. Sent only to `api.github.com`, never logged. A token saved in *Settings → GitHub access* takes precedence. |

**Memory:** very large repositories need RAM. About 1 GB at 50,000 files was measured on the test machine. Use ignore patterns or a sub-folder for huge monorepos.

**In-app settings** (Settings page):
- **AI:** key, enablement, model, monthly spend cap (default **$20**, or *No monthly cap*), AI calls per analysis (default **50**, up to 500).
- **Other:** GitHub token, theme, reduced motion, learner profile.

## 4. Data location, backup and removal

- Everything lives in `CODEATLAS_DATA_DIR` (default `./data`): `codeatlas.db` (SQLite, WAL mode) and `uploads/`.
- **Delete a project** from the project library. This removes its revisions, redacted files, analysis, notes, bookmarks, conversations, cached explanations, project-specific progress and retained uploads. The dialog lists what was removed and any limitations.
- **Remove everything:** stop the server and delete the data directory.
- **Backup:** stop the server and copy the data directory.
- **Update to a newer copy:** stop the server, unpack the new version into its own folder, copy the old `data` folder (and your `.env`, if you made one) into it, then start the new one.

## 5. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `GitHub API rate limit` error on import | Unauthenticated GitHub API limits apply. Set `CODEATLAS_GITHUB_TOKEN` (read-only) or retry later. |
| "Repository not found" / "your token has no access to it" | Check the URL and branch. For a private repository, add a read-only token in *Settings → GitHub access*: fine-grained, *Only select repositories* including this one, *Contents: Read-only*. Organisation repositories may need owner approval of the token (or SSO authorisation for classic tokens). |
| No "Choose folder" button (only an upload field) | Granted folder access needs a Chromium browser (Chrome, Edge) and the app opened at `http://127.0.0.1:<port>` or `http://localhost:<port>` (a secure context). Firefox/Safari use a one-time folder upload; choose the folder again when refreshing. |
| Python files show *python-heuristic* in Coverage | Python ≥ 3.8 was not found. Install Python or set `CODEATLAS_PYTHON`. |
| Analysis status **Partial** | Some flows contain unresolved dynamic calls or some files could not be parsed. The Coverage page lists exactly what and why; you can still explore everything else. |
| Import marked *truncated* | Limits were reached. Ignore patterns (project options), `.gitignore`, `.codeatlasignore` and build-output folders are applied *during* import, so excluding large data or generated folders frees the budget. Alternatively, raise the `CODEATLAS_MAX_*` limits above. |
| `npm` fails in Windows PowerShell with *"running scripts is disabled on this system"* / 已停用指令碼執行 | PowerShell blocks `npm.ps1`. Type `npm.cmd` instead of `npm` (for example `npm.cmd start`), or use Command Prompt. No security setting has to change. |
| Port 4317 in use | The starter picks the next free port by itself. With `npm start`, close the other program or set `CODEATLAS_PORT` in `.env`. |
| The starter says *CodeAtlas could not start* or *Preparing the pages failed* | Start it once more: it reinstalls by itself. If that fails too, delete the `node_modules` folder (your projects are in `data`) and start again. |
| The starter window seems frozen | Clicking inside a classic Windows console pauses the program. Press `Esc`. |
| Blank page after `npm start` | Run `npm run build` first. The server serves `web/dist` only if it exists at start-up, so restart after building. |
| 403 "host not allowed" | The server only accepts loopback `Host` headers when bound to loopback (DNS-rebinding protection). Use `http://127.0.0.1:<port>` or `http://localhost:<port>`. |
| AI answers still say **Offline** | AI needs all of: a key, AI enabled, disclosure accepted, project consent, and remaining spend cap. The mode note on each answer states which condition is missing. |
