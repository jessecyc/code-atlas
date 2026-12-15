# TaskBoard

A small full-stack task tracker. You can add tasks, mark them done, and delete
them in the browser; the data is stored in a SQLite database on the server.

This is the demo project that ships with CodeAtlas. It is intentionally small
but real: every feature described here is implemented in the source.

## What it is made of

| Part | Where | Technology |
|---|---|---|
| Browser UI | `public/` | Plain HTML, CSS and JavaScript modules (no framework, no build step) |
| REST API | `server/routes/` | Express 5 router mounted at `/api/tasks` |
| Business rules | `server/services/` | Plain functions; no HTTP knowledge |
| Validation | `server/validation/` | zod schemas |
| Data access | `server/db/` | better-sqlite3 (synchronous SQLite driver), prepared statements |
| Cache | `server/cache/` | In-memory TTL cache for the task list (per process, not shared) |
| Schema | `db/schema.sql` | `tasks` and `activity` tables (foreign key with `ON DELETE CASCADE`) |
| Cross-cutting | `server/middleware/` | Request logging, JSON 404 and error handler |

Creating or updating a task also writes a row to the `activity` table. Both
writes happen inside one database transaction, so a task is never saved
without its activity entry.

### Task list cache (added in v1.1)

`GET /api/tasks` is served through a small in-memory cache
(`server/cache/taskCache.js`):

1. `taskService.listTasks()` first asks the cache for the task list.
2. On a miss (or after the TTL, default 30 s) it reads from SQLite and stores the result.
3. Every create, update and delete invalidates the cached list, so this process
   never serves a list that is older than its own last write.

The cache lives in the server process only. It is lost on restart and is not
shared between processes, so running several instances would need an external
cache instead.

## API

| Method | Path | Body | Success | Errors |
|---|---|---|---|---|
| GET | `/api/tasks` | - | `200 { tasks: [...] }` (cached) | - |
| GET | `/api/tasks/stats` | - | `200 { total, open, completed, cache: { size, hits, misses, ttlMs } }` | - |
| POST | `/api/tasks` | `{ title, notes?, priority? }` | `201 { task }` | `400` validation error |
| PATCH | `/api/tasks/:id` | any of `{ title, notes, priority, completed }` | `200 { task }` | `400` validation error, `404` unknown id |
| DELETE | `/api/tasks/:id` | - | `204` | `400` invalid id, `404` unknown id |

Validation errors look like
`{ "error": "Invalid task data", "details": [{ "field": "title", "message": "Title is required" }] }`.

## Running it

Requires Node.js 20 or newer.

```bash
npm install
npm start            # http://localhost:3000
npm run dev          # restarts on file changes (nodemon)
npm test             # node:test, uses an in-memory database
```

Configuration comes from environment variables (see `.env.example`):

- `PORT` - HTTP port (default `3000`)
- `DB_PATH` - SQLite file (default `data/taskboard.db`, created on first start)
- `CACHE_TTL_MS` - lifetime of the cached task list in milliseconds (default `30000`)

Node does not load `.env` files by itself; use `node --env-file=.env server/index.js`
or export the variables in your shell.

### Docker

```bash
docker compose up --build
```

The compose file runs a single `app` container and keeps the database on the
`taskboard-data` volume.

## Project layout

```
server/index.js            Express app + listen (entry point)
server/config.js           PORT / DB_PATH from the environment
server/routes/tasks.js     /api/tasks handlers (HTTP <-> service)
server/services/           business rules
server/validation/         zod schemas
server/db/database.js      opens SQLite, applies db/schema.sql
server/db/taskRepository.js  all SQL (prepared statements, transactions)
server/cache/taskCache.js  in-memory TTL cache used by the service
server/middleware/         request logger, error handler
public/                    browser UI (index.html, app.js, api.js, styles.css)
test/                      node:test suites
```

## Limitations

- Single user, no authentication.
- One server process; SQLite is a local file and the cache is in-process memory.
- No package-lock.json is committed in this snapshot.
