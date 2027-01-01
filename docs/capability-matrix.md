# Capability matrix

What CodeAtlas analyzes for each language or file type (BRD §15.1). Which files of a project are in the drawings, and why others aren't, is on its *Files* page; Help has the short version of this table. The source of truth in code is `PARSER_CAPABILITIES` in `server/src/analysis/parsers/index.ts`.

Tiers:
- **full**: symbols, cross-file call graph, connections, steps, facts.
- **symbols**: declarations or structured facts, but no call graph and no steps.
- **inventory**: listed and classified only.

| Language / file type | Tier | Inventory | Symbols | Relationships | Flows | Explanations | Notes |
|---|---|---|---|---|---|---|---|
| TypeScript / JavaScript (`.ts .tsx .js .jsx .mjs .cjs .mts .cts`) | full | ✅ | ✅ | ✅ imports, calls (cross-file), HTTP client→route, data access, messaging, AI calls | ✅ routes, UI events, CLI, jobs, consumers, startup | ✅ | TypeScript compiler API, syntax only (no type checker): calls through untyped values, callbacks or dynamic dispatch can remain unresolved; these are shown as gaps |
| Express / Fastify / Koa / Hono / Next.js / SvelteKit / `node:http` | full | | | routes with mount prefixes | ✅ | ✅ | |
| Python (`.py`) | full (with Python ≥ 3.8) | ✅ | ✅ | ✅ imports, calls (cross-file), routes, data access, messaging, AI calls | ✅ Flask, FastAPI, Django, aiohttp routes; argparse/click/typer CLIs; Airflow DAGs; Celery; Kafka/RabbitMQ/Redis consumers; LangGraph graphs | ✅ | CPython `ast`, parse-only. Falls back to a simple reader (symbols tier) when Python is missing or a file doesn't parse; *What was read* says so |
| Jupyter notebooks (`.ipynb`) | full | ✅ | ✅ | ✅ | ✅ notebook entry point | ✅ | Code cells parsed with lines mapped to the `.ipynb` file; IPython magics skipped |
| HTML / Vue / Svelte templates | full (scripts) | ✅ | inline scripts | `<script src>` imports, inline handlers, form submissions, the server code that fills in a page (`render_template`, `render`, `res.render`), Jinja `extends`/`include` | via scripts and forms | ✅ | Of template expressions only the addresses of forms are read (`url_for`, `{% url %}`) |
| SQL (`.sql`) | symbols | ✅ | tables, columns, keys, indexes, views | read/write classification | – | ✅ (tables and how they belong together, on *Data*) | Tolerant reader, not a full SQL grammar; dbt `ref()`/`source()` recognised |
| Manifests (package.json, requirements*.txt, pyproject.toml, Pipfile, setup.py/cfg, environment.yml, go.mod, Cargo.toml, Makefile) | symbols | ✅ | dependencies with scope, scripts, entry files, workspaces | declared vs used technologies | – | ✅ | Scripts are recorded as text and **never executed** |
| Dockerfile | symbols | ✅ | base images, stages, EXPOSE, CMD/ENTRYPOINT, ENV/ARG **keys** | deployment facts | – | ✅ | Values are never stored |
| docker-compose / compose.yml | symbols | ✅ | services, images, ports, depends_on, env **keys**, volumes | deployment topology (configuration, not observed deployment) | – | ✅ | |
| GitHub Actions workflows | symbols | ✅ | triggers, cron schedules, jobs, steps, actions | CI facts, scheduled jobs | – | ✅ | Expressions not evaluated; secret names only, never values |
| Go, Java, Kotlin, Scala, C#, Rust, Swift, PHP, Ruby, C/C++, shell, Lua, R | symbols (heuristic) | ✅ | ✅ (regex declarations) | C/C++ includes, Ruby `require_relative` only | – | partial (file/symbol level) | No call graph and no steps |
| Markdown / docs | inventory | ✅ | – | the README's description is quoted on the project card; commands and settings they mention | – | – | Always shown as the author's words, never as something found in the code |
| Config (JSON/YAML/TOML/INI) | inventory | ✅ | – | configuration nodes | – | – | |
| Binaries, images, PDF and Office documents, model weights, archives, large data | inventory (left closed) | ✅ | – | – | – | – | Listed with the reason; content never read |
| Secret-bearing files (`.env`, keys, credential JSON, …) | inventory (excluded) | ✅ | – | – | – | – | Excluded with reason `secret-file` / `secret-content`. Not stored in the database and never served; a raw upload containing them is deleted when the analysis succeeds. |

## What the full-tier parsers extract (TS/JS and Python)

- **Conditionals with arm line ranges:** if / else-if / else, switch / match, ternaries and short-circuits (the latter only when they run a call). Steps say under which condition they happen instead of standing in one unconditional sequence. Arms on the same line cannot be told apart and are marked conditional.
- **Try regions:** exact try / catch / finally ranges (Python includes the exception types). The happy path never continues into a catch block; catch steps hang off error transitions.
- **Manual `node:http` routing** (`if (req.method === 'GET' && req.url === '/x')`, nested method checks, switch dispatch): each route is limited to its own branch body.
- **UI handlers:** only DOM targets count (lowercase JSX tags, DOM nodes, `window`/`document`). Server-side `EventTarget`/`AbortSignal`, socket, worker and process listeners are internal. Handlers carry a visible label (button text, `aria-label`, `title`), their component, and whether they are significant (trivial local-state handlers are not entry points).
- **Database detection needs positive evidence.** For example, Mongoose models must come from `mongoose.model()`; array methods such as `find` on ordinary arrays are never data access.
- **Tables are followed by the name the code uses:** SQL, Prisma, Drizzle, Mongoose, the MongoDB driver, Sequelize, TypeORM, Supabase and Firestore in JavaScript and TypeScript; SQL, SQLAlchemy, Flask-SQLAlchemy and the Django ORM (with model forms) in Python. A table whose name is decided while the program runs is shown as "data chosen while it runs".
- **Handlers are followed through** React contexts (`const { login } = useAuth()`), custom hooks that return functions, form hooks (`useFormState`, `useActionState`) and server actions.
- **Supabase functions** (`supabase/functions/<name>/`, started with `Deno.serve()` or `serve()`) are addresses, and `supabase.functions.invoke('<name>')` or a request to `/functions/v1/<name>` leads to them.
- **Packages imported from a web address** count as the package: esm.sh, Skypack, unpkg, jsDelivr, `deno.land/x`, `npm:` and `jsr:` of Deno, and the Firebase files of gstatic.com.
- **Generated files** are set aside when their first lines say so and they have more than 60 lines. Shorter ones, such as the one that connects an app to its database, are read.
- **Buttons are one feature when they run the same code.** Different buttons with the same effect stay apart. Buttons for which no saving, request or AI was found are listed as *Other buttons*.
- **Gaps are said:** when the code behind a button, or a call on its way, was not found, the feature lists it under *What could not be followed*.
- **Calls on builtin or external receivers** (`this.entries = new Map()`, a redis client) are never bound to project functions by name.

## Framework and library recognition

Technologies are recognised from manifests and imports. A curated catalog of ~400 packages adds names, categories, concepts and official documentation links. Unknown packages still appear as libraries by name; the catalog is an enhancement, not a requirement. Each technology is labelled:
- **declared** vs **used**;
- **scope**: runtime / dev / test / build.

## Not supported (yet)

- Runtime observation or traces (BRD P2). Everything shown is read from files.
- Type-checked resolution for TypeScript (would improve calls through typed values).
- Full call graphs for languages other than TS/JS/Python.
- GitLab CI, Kubernetes manifests and Terraform beyond inventory.
