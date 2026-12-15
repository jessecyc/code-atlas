# Capability matrix

What CodeAtlas analyzes for each language or file type (BRD §15.1). The capability actually applied to each project is shown on its **Coverage** page (`byLanguage`, parsers used). The source of truth in code is `PARSER_CAPABILITIES` in `server/src/analysis/parsers/index.ts`.

Tiers:
- **full**: symbols, cross-file call graph, relationship extraction, flow inference, code explanations.
- **symbols**: declarations or structured facts, but no call graph or flows.
- **inventory**: listed and classified only.

| Language / file type | Tier | Inventory | Symbols | Relationships | Flows | Explanations | Notes |
|---|---|---|---|---|---|---|---|
| TypeScript / JavaScript (`.ts .tsx .js .jsx .mjs .cjs .mts .cts`) | full | ✅ | ✅ | ✅ imports, calls (cross-file), HTTP client→route, data access, messaging, AI calls | ✅ routes, UI events, CLI, jobs, consumers, startup | ✅ | TypeScript compiler API, syntax only (no type checker): calls through untyped values, callbacks or dynamic dispatch can remain unresolved; these are shown as gaps |
| Express / Fastify / Koa / Hono / Next.js / SvelteKit / `node:http` | full | | | routes with mount prefixes | ✅ | ✅ | |
| Python (`.py`) | full (with Python ≥ 3.8) | ✅ | ✅ | ✅ imports, calls (cross-file), routes, data access, messaging, AI calls | ✅ Flask, FastAPI, Django, aiohttp routes; argparse/click/typer CLIs; Airflow DAGs; Celery; Kafka/RabbitMQ/Redis consumers; LangGraph graphs | ✅ | CPython `ast`, parse-only. Falls back to `python-heuristic` (symbols tier) when Python is missing or a file doesn't parse; this is shown in Coverage |
| Jupyter notebooks (`.ipynb`) | full | ✅ | ✅ | ✅ | ✅ notebook entry point | ✅ | Code cells parsed with lines mapped to the `.ipynb` file; IPython magics skipped |
| HTML / Vue / Svelte templates | full (scripts) | ✅ | inline scripts | `<script src>` imports, inline handlers, form submissions | via scripts | ✅ | Template expressions are not evaluated |
| SQL (`.sql`) | symbols | ✅ | tables, columns, keys, indexes, views | read/write classification | – | ✅ (data model lens) | Tolerant reader, not a full SQL grammar; dbt `ref()`/`source()` recognised |
| Manifests (package.json, requirements*.txt, pyproject.toml, Pipfile, setup.py/cfg, environment.yml, go.mod, Cargo.toml, Makefile) | symbols | ✅ | dependencies with scope, scripts, entry files, workspaces | declared vs used technologies | – | ✅ | Scripts are recorded as text and **never executed** |
| Dockerfile | symbols | ✅ | base images, stages, EXPOSE, CMD/ENTRYPOINT, ENV/ARG **keys** | deployment facts | – | ✅ (deployment lens) | Values are never stored |
| docker-compose / compose.yml | symbols | ✅ | services, images, ports, depends_on, env **keys**, volumes | deployment topology (configuration, not observed deployment) | – | ✅ | |
| GitHub Actions workflows | symbols | ✅ | triggers, cron schedules, jobs, steps, actions | CI facts, scheduled jobs | – | ✅ | Expressions not evaluated; secret names only, never values |
| Go, Java, Kotlin, Scala, C#, Rust, Swift, PHP, Ruby, C/C++, shell, Lua, R | symbols (heuristic) | ✅ | ✅ (regex declarations) | C/C++ includes, Ruby `require_relative` only | – | partial (file/symbol level) | No call graph or flows; shown as `heuristic` in Coverage |
| Markdown / docs | inventory | ✅ | – | README purpose and contradiction checks | – | – | Documentation claims are labelled as documented, never source-confirmed |
| Config (JSON/YAML/TOML/INI) | inventory | ✅ | – | configuration nodes | – | – | |
| Binaries, images, model weights, archives, large data | inventory (excluded) | ✅ | – | – | – | – | Listed with an exclusion reason; content never read |
| Secret-bearing files (`.env`, keys, credential JSON, …) | inventory (excluded) | ✅ | – | – | – | – | Excluded with reason `secret-file` / `secret-content`. Not stored in the database and never served; a raw upload containing them is deleted when the analysis succeeds. |

## What the full-tier parsers extract (TS/JS and Python)

- **Conditionals with arm line ranges:** if / else-if / else, switch / match, ternaries and short-circuits (the latter only when they run a call). Flows put arm-local steps behind labelled branch transitions instead of one unconditional sequence. Arms on the same line cannot be told apart and are marked conditional.
- **Try regions:** exact try / catch / finally ranges (Python includes the exception types). The happy path never continues into a catch block; catch steps hang off error transitions.
- **Manual `node:http` routing** (`if (req.method === 'GET' && req.url === '/x')`, nested method checks, switch dispatch): each route is limited to its own branch body.
- **UI handlers:** only DOM targets count (lowercase JSX tags, DOM nodes, `window`/`document`). Server-side `EventTarget`/`AbortSignal`, socket, worker and process listeners are internal. Handlers carry a visible label (button text, `aria-label`, `title`), their component, and whether they are significant (trivial local-state handlers are not entry points).
- **Database detection needs positive evidence.** For example, Mongoose models must come from `mongoose.model()`; array methods such as `find` on ordinary arrays are never data access.
- **Calls on builtin or external receivers** (`this.entries = new Map()`, a redis client) are never bound to project functions by name.

## Framework and library recognition

Technologies are recognised from manifests and imports. A curated catalog of ~400 packages adds names, categories, concepts and official documentation links. Unknown packages still appear as libraries by name; the catalog is an enhancement, not a requirement. Each technology is labelled:
- **declared** vs **used**;
- **scope**: runtime / dev / test / build.

## Not supported (yet)

- Runtime observation or traces (BRD P2). Nothing is ever labelled *runtime-observed* in this version.
- Type-checked resolution for TypeScript (would improve calls through typed values).
- Full call graphs for languages other than TS/JS/Python.
- GitLab CI, Kubernetes manifests and Terraform beyond inventory.
