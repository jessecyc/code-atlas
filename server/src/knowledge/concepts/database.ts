/**
 * Curated concept cards: databases and data access (BRD FR-10 depth hierarchy, FR-11 concept cards).
 *
 * General knowledge only (source: 'curated'); project-specific roles come from ConceptInstances.
 * Authoring conventions are documented at the top of web.ts: escaped backticks inside template
 * literals, no `${` inside content, canonical ids only, prerequisites point to more basic concepts.
 */
import type { Concept } from '@codeatlas/shared';

export const databaseConcepts: Concept[] = [
  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:relational-databases',
    name: 'Relational databases',
    aliases: ['RDBMS', 'SQL database', 'PostgreSQL', 'MySQL', 'tables', 'schema', 'primary key', 'foreign key', 'normalization'],
    category: 'database',
    summary: 'Databases that store data as tables of rows with typed columns, linked by keys and queried declaratively with SQL.',
    depths: {
      0: `A relational database stores information in tables, like a set of well-organised spreadsheets that know how they relate: a "customers" sheet and an "orders" sheet linked by customer number. It keeps the data consistent, lets many people use it at once, and answers questions such as "which customers ordered last week?"`,
      1: `Relational databases are the system of record for most business applications. Recognise them by:

- Connection strings (\`postgres://\`, \`mysql://\`, \`sqlite:\`) and drivers (\`pg\`, \`mysql2\`, \`better-sqlite3\`, \`node:sqlite\`, \`psycopg\`, \`sqlite3\`).
- ORM models (Prisma \`schema.prisma\`, SQLAlchemy models, Django \`models.py\`, TypeORM entities) and \`migrations/\` folders.
- \`.sql\` files containing \`CREATE TABLE\`, and database services in \`docker-compose.yml\`.
- Repository or DAO modules that wrap queries.`,
      2: `Core building blocks: tables with typed columns, a **primary key** per table, **foreign keys** referencing other tables, constraints (\`NOT NULL\`, \`UNIQUE\`, \`CHECK\`), joins and schema migrations.

Illustrative example:

\`\`\`sql
CREATE TABLE users (
  id         INTEGER PRIMARY KEY,
  email      TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE tasks (
  id       INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title    TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  done     INTEGER NOT NULL DEFAULT 0
);

-- Which users have open tasks, and how many?
SELECT u.email, COUNT(*) AS open_tasks
FROM users u
JOIN tasks t ON t.owner_id = u.id
WHERE t.done = 0
GROUP BY u.email;
\`\`\``,
      3: `Rows live in fixed-size **pages** on disk, organised as B-trees (or as heap files with separate B-tree indexes). A query flows through:

1. **Parser** (text to syntax tree) and **analyzer** (resolve tables, columns and types).
2. **Planner/optimizer**: chooses access paths (index or scan), join order and join algorithms (nested loop, hash join, merge join) using statistics about table sizes and value distributions.
3. **Executor**: runs the plan, typically as a pipeline of iterators pulling rows.

Changes are first recorded in a **write-ahead log** (or journal) so committed transactions survive crashes; a buffer pool keeps hot pages in memory. **Concurrency control** (locking, or MVCC, which keeps multiple row versions so readers do not block writers) provides isolation. Constraints are checked on every write; enforcing a foreign key requires a lookup in the referenced table.`,
      4: `- **The relational model** (E. F. Codd, 1970): a relation is a set of tuples over named attributes; keys identify tuples.
- **Relational algebra**: selection, projection, join, union and difference, the theory behind SQL.
- **Normalisation**: functional dependencies and normal forms (1NF to 3NF, BCNF) remove redundancy and the update anomalies it causes.
- **ACID transactions**, **B-trees** (logarithmic search on disk) and **three-valued logic** for NULL.`,
      5: `- **Normalisation vs denormalisation**: normalised schemas avoid anomalies but need joins; selective denormalisation (cached counts, materialised views) speeds reads at the cost of keeping copies in sync.
- **Scaling**: vertical scaling is simple; scaling writes horizontally needs sharding (cross-shard joins and transactions become hard) or a distributed SQL system. Read replicas scale reads but introduce replication lag (a user may not see their own write).
- **Migrations** on large tables can lock or rewrite them; use expand-contract migrations (add, backfill, switch, remove).
- **Connections** are expensive server resources; many application instances need pooling.
- **Isolation levels** trade correctness guarantees for throughput.
- **When not to use**: rapidly changing unstructured data with little relational querying, extreme write rates on simple keys (key-value or wide-column stores), full-text or semantic search (specialised indexes), or large analytical scans (columnar warehouses).`,
    },
    prerequisites: ['concept:data-structures'],
    related: ['concept:sql', 'concept:database-transactions', 'concept:database-indexes', 'concept:orm', 'concept:sqlite', 'concept:repository-pattern'],
    alternatives: ['concept:key-value-stores'],
    misconceptions: [
      '"Relational" refers to foreign-key relationships between tables: a relation is the table itself (a set of tuples); foreign keys are optional.',
      'Rows come back in insertion order without ORDER BY: the order is unspecified and can change with plans, indexes or updates.',
      'NULL = NULL is true: comparisons with NULL yield UNKNOWN; use IS NULL.',
      'NoSQL databases are always faster or more scalable: performance depends on access patterns, consistency needs and data shape.',
    ],
    tradeoffs: [
      'Strong consistency and integrity constraints versus more coordination and harder horizontal write scaling.',
      'Normalised schemas protect integrity; denormalised schemas speed reads but duplicate data.',
      'Declarative SQL enables powerful ad-hoc queries, but performance depends on an optimizer you must learn to read.',
    ],
    failureModes: [
      'Missing unique or foreign-key constraints leading to duplicate or orphaned rows.',
      'Long-running migrations locking busy tables.',
      'Connection pool exhaustion under load.',
      'Read-after-write anomalies when reading from lagging replicas.',
      'Full table scans as tables grow without suitable indexes.',
    ],
    references: [
      { title: 'PostgreSQL Tutorial', url: 'https://www.postgresql.org/docs/current/tutorial.html', kind: 'official' },
      { title: 'SQLite Documentation', url: 'https://www.sqlite.org/docs.html', kind: 'official' },
      { title: 'Codd, A Relational Model of Data for Large Shared Data Banks (CACM, 1970)', url: 'https://dl.acm.org/doi/10.1145/362384.362685', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:relational-databases:1',
        prompt: 'Without an ORDER BY clause, in what order does `SELECT * FROM tasks` return rows?',
        options: [
          'Insertion order, guaranteed',
          'Primary key order, guaranteed',
          'Unspecified: the database may return rows in any order',
          'Alphabetical order of the first text column',
        ],
        answerIndex: 2,
        explanation: 'Relations are sets, so SQL promises no order without ORDER BY. Results often look ordered by accident (physical layout, index use), and that can change after updates, vacuuming or a different plan.',
        depth: 2,
      },
      {
        id: 'check:relational-databases:2',
        prompt: 'In the relational model, what is a "relation"?',
        options: [
          'A foreign key linking two tables',
          'A table: a set of tuples over named attributes',
          'A join between two queries',
          'An index on a column',
        ],
        answerIndex: 1,
        explanation: 'Codd\'s model uses "relation" in the mathematical sense: a set of tuples. Foreign keys and joins are things you do with relations, not the definition of one.',
        depth: 4,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:sql',
    name: 'SQL',
    aliases: ['Structured Query Language', 'SELECT', 'JOIN', 'GROUP BY', 'DDL', 'DML', 'prepared statements', 'query'],
    category: 'database',
    summary: 'The declarative language for defining, querying and changing data in relational databases.',
    depths: {
      0: `SQL is the language you use to ask a relational database questions and give it instructions, like writing a precise request to a librarian: "find all books by this author, sorted by title". You describe what you want, and the database works out how to get it.`,
      1: `SQL is how applications read and write relational data, either directly through drivers, through query builders (Knex, Kysely, Drizzle, SQLAlchemy Core), or generated by ORMs. Recognise it by:

- Strings starting with \`SELECT\`, \`INSERT\`, \`UPDATE\`, \`DELETE\`, \`CREATE TABLE\`; \`.sql\` files and migration scripts.
- Driver calls such as \`db.prepare(...)\`, \`db.query(...)\`, \`cursor.execute(...)\`.
- Placeholders like \`?\`, \`$1\`, \`:name\` or \`%s\` with values passed separately.`,
      2: `Statement families: queries (\`SELECT\` with \`WHERE\`, \`JOIN\`, \`GROUP BY\`, \`HAVING\`, \`ORDER BY\`, \`LIMIT\`), data changes (\`INSERT\`, \`UPDATE\`, \`DELETE\`), schema definition (\`CREATE\`, \`ALTER\`, \`DROP\`) and transaction control (\`BEGIN\`, \`COMMIT\`, \`ROLLBACK\`).

Illustrative example: Node's built-in SQLite module, parameterised.

\`\`\`ts
import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync(':memory:');
db.exec('CREATE TABLE tasks (id INTEGER PRIMARY KEY, title TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0)');

const insert = db.prepare('INSERT INTO tasks (title) VALUES (?)');
insert.run('Write docs');
insert.run('Fix bug');

const open = db.prepare('SELECT id, title FROM tasks WHERE done = ? ORDER BY id LIMIT ?').all(0, 10);
// open contains two rows: (1, 'Write docs') and (2, 'Fix bug')
\`\`\``,
      3: `SQL is **declarative**: the logical evaluation order of a SELECT differs from the order it is written in:

1. \`FROM\` / \`JOIN\` 2. \`WHERE\` 3. \`GROUP BY\` 4. \`HAVING\` 5. \`SELECT\` (expressions and aliases) 6. \`DISTINCT\` 7. \`ORDER BY\` 8. \`LIMIT\`/\`OFFSET\`.

This is why standard SQL (and most databases) will not let \`WHERE\` refer to an alias defined in \`SELECT\`, while \`ORDER BY\` can.

The database parses the text into a tree, binds names to schema objects, rewrites it (expanding views, flattening subqueries), and the optimizer chooses a physical plan, which \`EXPLAIN\` reveals. **Prepared statements** separate compilation from execution: the statement with placeholders is parsed and planned, and values are bound later as pure data that is never parsed as SQL.`,
      4: `- **Relational algebra and calculus**: SQL is based on them but deviates: it uses bags (duplicates allowed) rather than sets, has NULLs and supports ordering.
- **Three-valued logic**: comparisons involving NULL yield UNKNOWN, and \`WHERE\` keeps only rows where the condition is TRUE.
- **Joins** are filtered Cartesian products; **aggregation** collapses groups of rows into one row per group.
- **Set operations**: \`UNION\`, \`INTERSECT\`, \`EXCEPT\`.`,
      5: `- **Dialects** differ (upsert syntax, date functions, \`LIMIT\` vs \`FETCH FIRST\`, JSON operators), so "portable SQL" is narrower than it looks.
- **NULL pitfalls**: \`NOT IN (subquery)\` returns no rows if the subquery yields a NULL; \`COUNT(col)\` skips NULLs while \`COUNT(*)\` counts rows; \`col <> 'x'\` silently excludes NULLs.
- **Plan sensitivity**: applying a function to an indexed column, implicit type casts, \`OR\` across columns, or a leading-wildcard \`LIKE '%x'\` can prevent index use.
- **SELECT *** couples code to the table's column set and fetches unneeded data.
- **Pagination**: \`OFFSET\` work grows with the offset; keyset pagination stays fast.
- **Raw SQL vs builders/ORMs**: raw SQL gives control and performance; builders add composability and type safety. String concatenation of values is the root cause of SQL injection.`,
    },
    prerequisites: ['concept:relational-databases'],
    related: ['concept:orm', 'concept:sql-injection', 'concept:database-indexes', 'concept:database-transactions', 'concept:sqlite'],
    alternatives: ['concept:orm'],
    misconceptions: [
      'WHERE col = NULL finds rows with missing values: it never matches; use IS NULL.',
      'SQL executes clauses in the order they are written: FROM and WHERE are evaluated before SELECT, and ORDER BY near the end.',
      'Placeholders are just string formatting: with real prepared statements, values are sent separately and never parsed as SQL.',
      'HAVING and WHERE are interchangeable: WHERE filters rows before grouping; HAVING filters groups after aggregation.',
    ],
    tradeoffs: [
      'Declarative queries let the optimizer improve plans without code changes, but make performance less predictable.',
      'Hand-written SQL is precise and fast; ORMs and builders are safer by default and more composable but can hide inefficiencies.',
      'Standard SQL improves portability; dialect features (JSON, upserts, window variants) are often worth the lock-in.',
    ],
    failureModes: [
      'SQL injection through string-concatenated values.',
      'NOT IN combined with NULLs silently returning no rows.',
      'An accidental cross join from a missing join condition, multiplying rows.',
      'UPDATE or DELETE without a WHERE clause changing every row.',
      'Implicit conversions or functions on indexed columns causing full scans.',
    ],
    references: [
      { title: 'PostgreSQL: The SQL Language', url: 'https://www.postgresql.org/docs/current/sql.html', kind: 'official' },
      { title: 'SQLite: SQL As Understood By SQLite', url: 'https://www.sqlite.org/lang.html', kind: 'official' },
      { title: 'Node.js: SQLite (node:sqlite)', url: 'https://nodejs.org/api/sqlite.html', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:sql:1',
        prompt: 'Which condition finds tasks that have no due date (due is NULL)?',
        options: ['`WHERE due = NULL`', '`WHERE due == \'\'`', '`WHERE due IS NULL`', '`WHERE NOT due`'],
        answerIndex: 2,
        explanation: 'Any comparison with NULL using = yields UNKNOWN, which WHERE treats as not true, so `due = NULL` matches nothing. IS NULL tests for missing values. An empty string is a value, not NULL.',
        depth: 2,
      },
      {
        id: 'check:sql:2',
        prompt: 'Why does `SELECT price * qty AS total FROM items WHERE total > 100` fail in standard SQL and most databases?',
        options: [
          'WHERE is evaluated before SELECT, so the alias total does not exist yet',
          'Aliases may not contain lowercase letters',
          'Multiplication is not allowed inside SELECT',
          'Filtering always requires HAVING',
        ],
        answerIndex: 0,
        explanation: 'Logically, FROM and WHERE run before the SELECT list is computed, so its aliases are not visible yet. Repeat the expression, use a subquery or CTE, or (after GROUP BY) filter in HAVING. Some engines, such as SQLite, are lenient here, which is not portable.',
        depth: 3,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:database-transactions',
    name: 'Database transactions',
    aliases: ['transactions', 'ACID', 'BEGIN/COMMIT/ROLLBACK', 'isolation levels', 'MVCC', 'atomicity', 'deadlock'],
    category: 'database',
    summary: 'Groups of database operations that succeed or fail as a unit, with defined guarantees about concurrency and durability.',
    depths: {
      0: `A transaction bundles several database changes into one all-or-nothing package, like a bank transfer: money must leave one account and arrive in the other, or neither should happen. If anything fails halfway, the database rewinds as if nothing had happened.`,
      1: `Transactions keep data consistent across multi-step writes (create an order, decrement stock, record a payment) and give consistent reads. Recognise them by:

- \`BEGIN\` / \`COMMIT\` / \`ROLLBACK\`, \`SAVEPOINT\`.
- Library helpers: \`db.transaction(() => ...)\` (better-sqlite3), \`prisma.$transaction(...)\`, \`sequelize.transaction(...)\`, \`with conn:\` or \`session.begin()\` (Python), Django \`transaction.atomic()\`.
- \`SELECT ... FOR UPDATE\`, isolation-level settings, and retry loops around serialization failures, deadlocks or \`SQLITE_BUSY\`.`,
      2: `Illustrative example: node:sqlite.

\`\`\`ts
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('bank.db');

function transfer(from: number, to: number, amount: number) {
  db.exec('BEGIN IMMEDIATE');                  // SQLite: take the write lock up front
  try {
    // Conditional, atomic update avoids a read-then-write race
    const debit = db.prepare('UPDATE accounts SET balance = balance - ? WHERE id = ? AND balance >= ?')
      .run(amount, from, amount);
    if (debit.changes !== 1) throw new Error('insufficient funds or unknown account');
    const credit = db.prepare('UPDATE accounts SET balance = balance + ? WHERE id = ?').run(amount, to);
    if (credit.changes !== 1) throw new Error('unknown target account');
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');                       // undo the partial transfer
    throw err;
  }
}
\`\`\`

In Python's \`sqlite3\`, \`with conn:\` commits on success and rolls back on an exception.`,
      3: `**Atomicity and durability** come from logging. With write-ahead logging, changes are appended to a log that is flushed to stable storage (fsync) at commit; after a crash, recovery replays committed work and discards uncommitted work. SQLite's rollback-journal mode does the inverse: it saves original pages so an interrupted transaction can be undone.

**Isolation** comes from concurrency control:

- **Two-phase locking**: acquire locks as data is touched, release them at the end.
- **MVCC**: each transaction reads a snapshot; writers create new row versions; conflicting writes are detected and one transaction waits or fails with a serialization error.

The SQL standard defines **isolation levels** by which anomalies they forbid: READ UNCOMMITTED, READ COMMITTED (PostgreSQL's default), REPEATABLE READ and SERIALIZABLE. SQLite transactions are serializable because only one writer runs at a time. **Deadlocks** (cycles of transactions waiting on each other) are detected and resolved by aborting one participant.`,
      4: `**ACID**:

- **Atomicity**: all of a transaction's effects happen, or none do.
- **Consistency**: declared constraints and application invariants hold before and after.
- **Isolation**: concurrent transactions do not observe each other's intermediate states, to the degree the isolation level promises (fully serializable at the top level).
- **Durability**: once committed, data survives crashes.

Further foundations: serializability theory (conflict graphs), concurrency anomalies (dirty reads, non-repeatable reads, phantoms, lost updates, write skew), crash recovery with write-ahead logs, and the storage stack's fsync guarantees.`,
      5: `- **Isolation vs throughput**: stronger isolation means more blocking or aborts; weaker isolation admits anomalies. Snapshot isolation still allows **write skew** (two transactions each check "someone else is on call" and both go off call).
- **Long transactions** hold locks or old row versions, block maintenance and raise deadlock risk; never wait on user input or slow network calls inside one.
- **Retries are normal**: serialization failures and deadlocks must be handled by retrying the whole transaction, which therefore must be safe to repeat.
- **Transactions stop at the database boundary**: a commit and an email or message publish cannot be atomic together. Use a transactional outbox plus idempotent consumers; distributed two-phase commit is slow and fragile.
- **Hidden boundaries**: ORMs may autocommit each statement; nested "transactions" are often savepoints.
- **Durability knobs** (asynchronous commit, relaxed sync modes) trade the last few commits for speed.
- **SQLite specifics**: one writer at a time; a deferred transaction that later tries to write can fail with \`SQLITE_BUSY\`. Use \`BEGIN IMMEDIATE\` for write transactions and set a busy timeout.`,
    },
    prerequisites: ['concept:sql', 'concept:relational-databases'],
    related: ['concept:idempotency-and-deduplication', 'concept:error-handling', 'concept:sqlite', 'concept:orm', 'concept:retries-and-backoff'],
    alternatives: [],
    misconceptions: [
      'Wrapping code in a transaction makes read-modify-write safe under concurrency: at READ COMMITTED two transactions can both read then write (a lost update) unless you use atomic updates, row locks or SERIALIZABLE.',
      'The C in ACID means the same as the C in CAP: ACID consistency is about invariants and constraints; CAP consistency is about linearizable reads across replicas.',
      'Rolling back a transaction also undoes emails or HTTP calls made inside it: only database changes are rolled back.',
      'COMMIT always means the data is safely on disk: that depends on durability settings and on storage honouring flush requests.',
    ],
    tradeoffs: [
      'Stronger isolation simplifies reasoning but reduces concurrency and increases retries.',
      'Short transactions improve throughput but may split logic that conceptually belongs together.',
      'Relaxed durability settings increase write speed but risk losing the most recent commits on a crash.',
    ],
    failureModes: [
      'Lost updates from unprotected read-modify-write sequences.',
      'Deadlocks or serialization failures not retried, surfacing as user errors.',
      'Long-running transactions blocking other writers or maintenance.',
      'Partial writes when related statements run outside a transaction.',
      'Dual-write inconsistencies between the database and a message broker or external API.',
    ],
    references: [
      { title: 'PostgreSQL: Transactions (tutorial)', url: 'https://www.postgresql.org/docs/current/tutorial-transactions.html', kind: 'official' },
      { title: 'PostgreSQL: Transaction Isolation', url: 'https://www.postgresql.org/docs/current/transaction-iso.html', kind: 'official' },
      { title: 'SQLite: Transactions', url: 'https://www.sqlite.org/lang_transaction.html', kind: 'official' },
      { title: 'SQLite: Isolation In SQLite', url: 'https://www.sqlite.org/isolation.html', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:database-transactions:1',
        prompt: 'Two requests concurrently run `SELECT stock` and then `UPDATE items SET stock = <value read - 1>` inside READ COMMITTED transactions. Stock was 1. What can happen?',
        options: [
          'The database guarantees that one request fails',
          'A deadlock always occurs',
          'Stock always becomes -1',
          'Both succeed and stock ends at 0 even though two items were sold (a lost update)',
        ],
        answerIndex: 3,
        explanation: 'Both transactions can read 1 before either writes, and both write 0. Use an atomic statement such as `UPDATE items SET stock = stock - 1 WHERE id = ? AND stock > 0` and check the affected row count, lock the row (SELECT ... FOR UPDATE) or run at SERIALIZABLE and retry.',
        depth: 2,
      },
      {
        id: 'check:database-transactions:2',
        prompt: 'In ACID, what does Isolation promise?',
        options: [
          'Data is encrypted at rest',
          'Concurrent transactions do not see each other\'s intermediate effects, to the degree of the chosen isolation level',
          'Committed data survives a power loss',
          'Every column value is validated against its type',
        ],
        answerIndex: 1,
        explanation: 'Surviving power loss is Durability, and constraint checks relate to Consistency. Isolation is about concurrency: at SERIALIZABLE, the outcome equals some one-at-a-time execution; weaker levels permit specific anomalies.',
        depth: 4,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:database-indexes',
    name: 'Database indexes',
    aliases: ['index', 'B-tree index', 'composite index', 'covering index', 'CREATE INDEX', 'query plan', 'EXPLAIN'],
    category: 'database',
    summary: 'Auxiliary data structures, usually B-trees, that let a database find and order rows without scanning whole tables.',
    depths: {
      0: `An index works like the index at the back of a book: instead of reading every page to find "photosynthesis", you look it up and jump straight to the right pages. Databases build lookup structures like this so they can find rows quickly. The catch: whenever the book changes, the index has to be updated too.`,
      1: `Indexes make frequent lookups, filters, joins and sorts fast, and enforce uniqueness. Recognise them by:

- \`CREATE INDEX\` / \`CREATE UNIQUE INDEX\` in migrations or \`.sql\` files.
- ORM declarations: \`@@index([...])\` and \`@unique\` (Prisma), \`index=True\` or \`Index(...)\` (SQLAlchemy), \`db_index=True\` or \`Meta.indexes\` (Django).
- \`EXPLAIN\` / \`EXPLAIN QUERY PLAN\` output in debugging notes, and slow-query logs.`,
      2: `For a composite index, put equality-filtered columns first and the range or sort column last. The **leftmost-prefix rule** applies: an index on \`(project_id, status, created_at)\` helps queries on \`project_id\`, or \`project_id\` and \`status\`, but not on \`status\` alone.

Illustrative example: SQLite.

\`\`\`sql
CREATE TABLE tasks (id INTEGER PRIMARY KEY, project_id INTEGER, status TEXT, created_at TEXT);

-- Serves: WHERE project_id = ? AND status = ? ORDER BY created_at
CREATE INDEX idx_tasks_project_status_created ON tasks (project_id, status, created_at);

EXPLAIN QUERY PLAN
SELECT id FROM tasks WHERE project_id = 7 AND status = 'open' ORDER BY created_at;
-- The plan should show a SEARCH using the index (not a full SCAN) and no separate sort step.
\`\`\``,
      3: `Most indexes are **B+-trees**: balanced trees of fixed-size pages. Internal pages hold separator keys and child pointers; leaf pages hold keys in sorted order with a reference to the row (a rowid, primary key or heap location), and leaves are linked for range scans.

- **Lookup** descends from root to leaf, reading one page per level. Because each page holds many keys (high fan-out), even very large tables need only a few levels.
- **Range queries and ORDER BY** on the index's leading columns walk leaves in order, avoiding a sort.
- **Writes** locate the leaf and may split pages; deletes may merge them.
- A **covering index** contains every column a query needs, so the table itself is never visited.
- The optimizer estimates **selectivity** from statistics (e.g. gathered by \`ANALYZE\`) and may choose a full scan when most rows match.

Other index types: hash (equality only), inverted/GIN (full-text, arrays, JSON), GiST/R-tree (spatial), BRIN (block ranges), and approximate nearest-neighbour indexes for vectors.`,
      4: `- **Search trees and B-trees**: balanced multiway trees designed for block storage.
- **Logarithmic complexity**: the height grows with the logarithm of the row count, in a base equal to the fan-out.
- **I/O cost model**: page reads dominate; random access is costlier than sequential access.
- **Sorting, hashing, selectivity and cardinality estimation**: the inputs to the optimizer's choices.`,
      5: `- **Write cost**: every insert, update and delete must maintain each index, and indexes consume storage and cache; unused indexes are pure cost.
- **Selectivity**: low-cardinality columns (booleans) rarely help alone; partial indexes (\`WHERE status = 'open'\`) target hot subsets.
- **Why an index is ignored**: a function on the column (use an expression index such as \`lower(email)\`), implicit casts, leading-wildcard \`LIKE\`, \`OR\` across different columns, or the wrong column order.
- **Key choice**: random UUIDv4 keys scatter inserts across the tree (more page splits and cache misses); time-ordered ids insert at the right edge.
- **Online builds**: creating an index on a large live table can block writes; use concurrent or online builds where supported (PostgreSQL's \`CREATE INDEX CONCURRENTLY\`).
- **Statistics**: stale statistics produce bad plans.
- **Foreign keys**: in PostgreSQL and SQLite the referencing column is not indexed automatically, which makes parent deletes and joins slow.`,
    },
    prerequisites: ['concept:relational-databases', 'concept:data-structures', 'concept:algorithmic-complexity'],
    related: ['concept:sql', 'concept:caching', 'concept:sqlite', 'concept:approximate-nearest-neighbor'],
    alternatives: ['concept:caching'],
    misconceptions: [
      'More indexes always make the database faster: each index slows writes and uses memory; only indexes that serve real queries pay off.',
      'An index on (a, b) helps queries that filter only on b: composite indexes follow the leftmost-prefix rule.',
      'Foreign-key columns are always indexed automatically: PostgreSQL and SQLite do not create those indexes for you.',
      'If a suitable index exists the database will always use it: the optimizer may prefer a scan when the filter is not selective or statistics suggest so.',
    ],
    tradeoffs: [
      'Faster reads versus slower writes and more storage.',
      'Broad composite indexes serve many queries but are large; narrow indexes are cheap but serve fewer queries.',
      'Covering indexes avoid table lookups but duplicate column data.',
    ],
    failureModes: [
      'Write throughput collapsing under too many indexes.',
      'Full table scans after a query starts wrapping an indexed column in a function.',
      'Tables locked while an index is built on a busy production table.',
      'Slow cascading deletes because the foreign-key column has no index.',
      'Bad plans from stale statistics.',
    ],
    references: [
      { title: 'SQLite: Query Planning', url: 'https://www.sqlite.org/queryplanner.html', kind: 'official' },
      { title: 'SQLite: EXPLAIN QUERY PLAN', url: 'https://www.sqlite.org/eqp.html', kind: 'official' },
      { title: 'PostgreSQL: Indexes', url: 'https://www.postgresql.org/docs/current/indexes.html', kind: 'official' },
      { title: 'PostgreSQL: Using EXPLAIN', url: 'https://www.postgresql.org/docs/current/using-explain.html', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:database-indexes:1',
        prompt: 'Given an index on (project_id, status), which query can use it efficiently?',
        options: [
          '`WHERE project_id = 7`',
          '`WHERE status = \'open\'`',
          '`WHERE lower(status) = \'open\'`',
          '`WHERE created_at > \'2024-01-01\'`',
        ],
        answerIndex: 0,
        explanation: 'The index is sorted by project_id first, so filtering on the leading column narrows the search. Filtering only on status (the second column), on a function of a column, or on an unindexed column cannot use it for a direct lookup.',
        depth: 2,
      },
      {
        id: 'check:database-indexes:2',
        prompt: 'Why can a B-tree index locate one row among a billion with only a handful of page reads?',
        options: [
          'It keeps the entire table in RAM',
          'It hashes the key straight to the row\'s disk address',
          'Each page holds many keys, so the tree is very shallow: height grows with the logarithm of the row count in a large base',
          'It stores rows in insertion order',
        ],
        answerIndex: 2,
        explanation: 'With hundreds of keys per page, each level multiplies reach by hundreds, so a few levels cover billions of keys. Hash indexes exist, but B-trees achieve this through fan-out and also support ranges and ordering.',
        depth: 3,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:orm',
    name: 'Object-relational mapping (ORM)',
    aliases: ['ORM', 'Prisma', 'SQLAlchemy', 'Django ORM', 'TypeORM', 'Sequelize', 'Active Record', 'Data Mapper', 'N+1 queries'],
    category: 'database',
    summary: 'A library that maps database tables and rows to classes and objects, generating SQL for queries and changes.',
    depths: {
      0: `An ORM (object-relational mapper) is a translator between your program's objects and database tables, so you can write "save this task" instead of hand-writing database commands. It is like a phrasebook: convenient for common sentences, but sometimes you still need to speak the language directly.`,
      1: `ORMs form the data-access layer: models, relationships, queries and migrations. Recognise them by:

- **Prisma**: \`schema.prisma\`, \`prisma.task.findMany(...)\`, \`prisma/migrations/\`.
- **TypeORM / Sequelize / Drizzle**: \`@Entity()\` and \`@Column()\` decorators, \`Model.init(...)\`, table builders such as \`pgTable(...)\`.
- **SQLAlchemy**: \`DeclarativeBase\`, \`mapped_column\`, \`session.execute(select(...))\`, \`alembic/\`.
- **Django**: \`class Task(models.Model)\`, \`Task.objects.filter(...)\`, \`migrations/\`.
- Repository classes that wrap ORM calls.`,
      2: `Illustrative example: SQLAlchemy 2.x style.

\`\`\`python
from sqlalchemy import ForeignKey, String, create_engine, select
from sqlalchemy.orm import (DeclarativeBase, Mapped, Session, mapped_column,
                            relationship, selectinload)

class Base(DeclarativeBase):
    pass

class Project(Base):
    __tablename__ = "projects"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
    tasks: Mapped[list["Task"]] = relationship(back_populates="project")

class Task(Base):
    __tablename__ = "tasks"
    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str]
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id"))
    project: Mapped[Project] = relationship(back_populates="tasks")

engine = create_engine("sqlite:///app.db")
Base.metadata.create_all(engine)
with Session(engine) as session:
    # Eager-load tasks with one extra query instead of one query per project (avoids N+1)
    projects = session.scalars(select(Project).options(selectinload(Project.tasks))).all()
\`\`\``,
      3: `- **Metadata** maps classes to tables, attributes to columns and relationships to foreign keys.
- **Query APIs** build an expression tree that is compiled into dialect-specific, parameterised SQL.
- **Hydration** turns result rows into objects. An **identity map** guarantees one object per row per session, so two lookups of the same row return the same object.
- A **unit of work** tracks new, changed and deleted objects and flushes them in dependency order (parents before children) at commit.
- **Lazy loading** makes relationship attributes proxies that run a query on first access, which is the origin of N+1 query problems.
- Two styles: **Active Record** (Django, Rails, Sequelize: an object saves itself) and **Data Mapper** (SQLAlchemy, Hibernate: a separate session or mapper persists plain objects).
- **Migration tools** compare model definitions with the live schema to generate DDL.`,
      4: `- **Object-relational impedance mismatch**: object graphs have identity, inheritance and navigation by reference; relations have keys, sets and joins.
- **SQL and the relational model**: what the ORM ultimately generates.
- **Enterprise patterns** (catalogued by Martin Fowler): Active Record, Data Mapper, Unit of Work, Identity Map, Lazy Load.
- **Transactions**: the unit of work maps onto a database transaction.`,
      5: `- **Productivity vs control**: ORMs give type safety, portability and less boilerplate; complex reporting queries are often clearer and faster in SQL.
- **N+1 queries** from lazy loading in loops; fix with eager loading (joins or "select in" loading) and watch query counts in tests.
- **Over-fetching** entire entities when two columns would do.
- **Session lifetime**: long-lived sessions serve stale objects and grow memory; accessing lazy attributes on detached objects fails.
- **Bulk work** through individual objects is slow; use bulk APIs or SQL.
- **Injection**: raw-query escape hatches (\`$queryRawUnsafe\`, \`.raw()\` with string formatting, \`text()\` built from f-strings) reintroduce SQL injection.
- **Mass assignment**: passing request bodies straight into \`create(data)\` lets clients set fields they should not.
- **Auto-generated migrations** can be destructive (a rename detected as drop-and-add); review them.
- **Alternatives**: query builders, plain SQL with typed result mapping, or the repository pattern over either.`,
    },
    prerequisites: ['concept:sql', 'concept:classes-and-objects'],
    related: ['concept:repository-pattern', 'concept:relational-databases', 'concept:sql-injection', 'concept:database-transactions', 'concept:python-web-frameworks'],
    alternatives: ['concept:sql'],
    misconceptions: [
      'ORMs make SQL injection impossible: raw-query APIs with string formatting are just as injectable as hand-built SQL.',
      'With an ORM you do not need to understand SQL: diagnosing performance, locking and N+1 problems requires reading the generated SQL.',
      'ORM calls are cheap in-memory operations: most of them are database round trips.',
      'Accessing project.tasks is free: with lazy loading it runs a query each time it is first touched.',
    ],
    tradeoffs: [
      'Faster development and type-safe models versus less visibility and control over the SQL actually executed.',
      'Database portability versus underusing powerful dialect-specific features.',
      'Automatic change tracking simplifies code but hides when writes happen.',
    ],
    failureModes: [
      'N+1 query storms when rendering lists.',
      'Stale data from long-lived sessions and identity maps.',
      'SQL injection through raw-query escape hatches.',
      'Destructive auto-generated migrations applied without review.',
      'Mass assignment of privileged fields from request bodies.',
    ],
    references: [
      { title: 'SQLAlchemy documentation', url: 'https://docs.sqlalchemy.org/', kind: 'official' },
      { title: 'Django: Models and databases', url: 'https://docs.djangoproject.com/en/stable/topics/db/', kind: 'official' },
      { title: 'Prisma documentation', url: 'https://www.prisma.io/docs', kind: 'official' },
      { title: 'Catalog of Patterns of Enterprise Application Architecture', url: 'https://martinfowler.com/eaaCatalog/', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:orm:1',
        prompt: 'A page lists 50 projects and, for each, prints the number of tasks via a lazily loaded `project.tasks` relationship. Roughly how many queries run?',
        options: ['1', '2', '50', 'About 51: one for the projects plus one per project'],
        answerIndex: 3,
        explanation: 'This is the N+1 pattern: one query for the list, then one lazy query per item. Eager loading (a join, or "select in" loading) reduces it to one or two queries.',
        depth: 2,
      },
      {
        id: 'check:orm:2',
        prompt: 'Which description matches the Data Mapper pattern?',
        options: [
          'Each object knows how to save itself, as in task.save()',
          'A separate mapper or session moves data between plain objects and tables, so the objects are unaware of persistence',
          'The database stores serialised objects as blobs',
          'The ORM caches every query result forever',
        ],
        answerIndex: 1,
        explanation: 'Data Mapper (SQLAlchemy, Hibernate) keeps persistence outside the domain objects. The first option describes Active Record (Django, Rails), a different trade-off that couples objects to their table.',
        depth: 3,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:sqlite',
    name: 'SQLite',
    aliases: ['sqlite3', 'node:sqlite', 'better-sqlite3', 'embedded database', 'WAL mode', '.db file'],
    category: 'database',
    summary: 'A self-contained, serverless relational database engine that runs inside the application process and stores a database in a single file.',
    depths: {
      0: `SQLite is a complete database packed into a single file and a small library inside your program; there is no separate database server to install or run. It is like keeping a well-organised filing cabinet in your own office instead of phoning a records department. Phones, browsers and many desktop apps use it to store their data.`,
      1: `SQLite is embedded storage for local-first apps, CLIs, tests, prototypes, mobile and desktop apps, edge devices and many small-to-medium websites. Recognise it by:

- \`*.db\`, \`*.sqlite\` or \`*.sqlite3\` files, and \`:memory:\` databases in tests.
- Libraries: \`node:sqlite\` (\`DatabaseSync\`), \`better-sqlite3\`, the \`sqlite3\` npm package, Python's \`import sqlite3\`.
- URLs such as \`sqlite:///app.db\` (SQLAlchemy) or Django's \`django.db.backends.sqlite3\` engine.
- \`PRAGMA\` statements such as \`journal_mode=WAL\`, \`foreign_keys=ON\`, \`busy_timeout\`.`,
      2: `Illustrative example: Python.

\`\`\`python
import sqlite3

conn = sqlite3.connect("app.db")
conn.execute("PRAGMA foreign_keys = ON")    # off by default, and set per connection
conn.execute("PRAGMA journal_mode = WAL")   # readers no longer block the writer
conn.execute("""CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY,
    body TEXT NOT NULL,
    created TEXT DEFAULT CURRENT_TIMESTAMP
) STRICT""")                               # STRICT enforces column types (needs a recent SQLite)

with conn:                                  # transaction: commit on success, roll back on error
    conn.execute("INSERT INTO notes (body) VALUES (?)", ("hello",))

for row in conn.execute("SELECT id, body FROM notes ORDER BY id"):
    print(row)
conn.close()
\`\`\``,
      3: `SQLite compiles each SQL statement into bytecode for its virtual machine, which operates on B-trees through a **pager** that reads and writes fixed-size pages of the database file.

- Each table is a B-tree keyed by rowid (tables declared \`WITHOUT ROWID\` use their primary key); each index is a separate B-tree.
- **Atomic commit** uses either a **rollback journal** (copy original pages aside, write changes, delete the journal at commit) or **WAL mode** (append changed pages to a \`-wal\` file; readers see a consistent snapshot; checkpoints copy WAL pages back into the main file).
- **Concurrency** relies on file locks: many readers, but only one writer for the whole database at a time. A blocked writer gets \`SQLITE_BUSY\` or waits up to the busy timeout.
- **Typing** is dynamic: a column's declared type is only an affinity (a preference), and each value carries its own storage class (NULL, INTEGER, REAL, TEXT, BLOB) unless the table is \`STRICT\`.`,
      4: `- **Relational databases and SQL**: SQLite implements most of standard SQL.
- **B-trees and paging**: the on-disk data structures.
- **Journaling and atomic commit**: correctness depends on the order of writes and flushes to storage.
- **File locking**: how processes coordinate access to one file.
- **Embedded vs client-server databases**: a function call instead of a network protocol.`,
      5: `- **Strengths**: zero administration, a single portable file (easy backup and distribution), very low read latency (no network hop), and a long track record of reliability.
- **Single writer**: heavy concurrent writes from many processes contend. Keep write transactions short, use WAL plus a busy timeout, and use \`BEGIN IMMEDIATE\` for transactions that will write; otherwise consider a client-server database.
- **Network filesystems**: SQLite's documentation warns that file locking on network filesystems can be unreliable, risking corruption.
- **Typing surprises**: without \`STRICT\`, a column declared INTEGER can store text, and comparisons can behave unexpectedly.
- **Defaults to remember**: foreign keys are not enforced unless enabled on each connection; \`ALTER TABLE\` is limited, so some changes require rebuilding a table.
- **Operations**: copy a live database with the backup API or \`VACUUM INTO\`, not a plain file copy during writes; long-lived readers can prevent WAL checkpoints and let the WAL file grow.
- **Replication** is not built in (third-party tools exist).
- **When not to use**: many writers across machines, multi-node high availability, or a database that many clients must reach over a network.`,
    },
    prerequisites: ['concept:relational-databases', 'concept:sql'],
    related: ['concept:database-transactions', 'concept:database-indexes', 'concept:orm', 'concept:integration-testing'],
    alternatives: ['concept:key-value-stores'],
    misconceptions: [
      'SQLite is a toy only suitable for tests: it is a mature, widely deployed production database for embedded and many server-side workloads.',
      'Declaring a column INTEGER guarantees only integers are stored: type affinity allows other values unless the table is STRICT.',
      'Foreign keys are enforced automatically: enforcement is off until PRAGMA foreign_keys = ON is set on the connection.',
      'WAL mode allows multiple simultaneous writers: it lets readers and one writer proceed concurrently; writes are still serialised.',
    ],
    tradeoffs: [
      'No server to operate and very low-latency local reads versus a single-writer concurrency model.',
      'A single portable file is easy to back up and ship, but is tied to one machine\'s filesystem.',
      'Flexible typing is forgiving but lets inconsistent data in unless STRICT tables or validation are used.',
    ],
    failureModes: [
      '"database is locked" (SQLITE_BUSY) errors under concurrent writes without a busy timeout or IMMEDIATE transactions.',
      'Corruption when used over network filesystems or copied mid-write.',
      'Orphaned rows because foreign-key enforcement was never enabled.',
      'Unbounded WAL file growth when checkpoints are blocked by long-lived readers.',
    ],
    references: [
      { title: 'SQLite: Appropriate Uses For SQLite', url: 'https://www.sqlite.org/whentouse.html', kind: 'official' },
      { title: 'SQLite: Write-Ahead Logging', url: 'https://www.sqlite.org/wal.html', kind: 'official' },
      { title: 'SQLite: Datatypes In SQLite', url: 'https://www.sqlite.org/datatype3.html', kind: 'official' },
      { title: 'SQLite: Foreign Key Support', url: 'https://www.sqlite.org/foreignkeys.html', kind: 'official' },
      { title: 'Python sqlite3 module', url: 'https://docs.python.org/3/library/sqlite3.html', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:sqlite:1',
        prompt: 'Which statement about SQLite is correct?',
        options: [
          'It requires a separate database server process',
          'It cannot use SQL',
          'It is a library that reads and writes a database file inside the application\'s own process',
          'It can only keep data in memory',
        ],
        answerIndex: 2,
        explanation: 'SQLite is embedded: the engine is linked into the application and works directly on a file (or in memory if asked). It speaks SQL and needs no server.',
        depth: 1,
      },
      {
        id: 'check:sqlite:2',
        prompt: 'In WAL mode, what concurrency does SQLite allow?',
        options: [
          'Multiple concurrent writers',
          'Readers and one writer can proceed concurrently, but only one writer at a time',
          'No concurrent readers at all',
          'Only one connection at a time in total',
        ],
        answerIndex: 1,
        explanation: 'WAL lets readers use a snapshot while a writer appends to the log, so reads and a write no longer block each other. Writers are still serialised by a single write lock.',
        depth: 3,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:key-value-stores',
    name: 'Key-value stores',
    aliases: ['KV store', 'Redis', 'Memcached', 'DynamoDB', 'RocksDB', 'LevelDB', 'etcd', 'LSM-tree'],
    category: 'database',
    summary: 'Databases that store opaque values under unique keys, optimised for fast get/put by key rather than ad-hoc queries.',
    depths: {
      0: `A key-value store is like a giant coat check: you hand over a coat (the value) and receive a ticket (the key); later you show the ticket and get exactly that coat back, very quickly. It does not care what is in the pockets, and it cannot easily answer "find all the red coats".`,
      1: `Key-value stores serve caching, sessions, rate-limit counters, feature flags, locks, user preferences and high-scale lookups by id. Recognise them by:

- Redis clients (\`redis\`, \`ioredis\`, \`redis-py\`) with commands such as \`GET\`, \`SET key value EX 60\`, \`INCR\`, \`HSET\`; Memcached clients.
- Cloud KV APIs: DynamoDB \`GetItem\`/\`PutItem\` with a partition key, or platform KV services.
- Embedded engines: LevelDB, RocksDB, LMDB; coordination stores such as etcd or Consul.
- Key naming schemes like \`session:<id>\` or \`user:42:prefs\`; browser \`localStorage\` is a tiny client-side KV store.`,
      2: `Illustrative example: Redis with ioredis.

\`\`\`ts
import Redis from 'ioredis';
const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379');

// Session with a one-hour expiry
await redis.set('session:abc123', JSON.stringify({ userId: 42 }), 'EX', 3600);
const raw = await redis.get('session:abc123');      // string | null

// Fixed-window rate-limit counter: INCR is atomic on the server
const key = 'ratelimit:user:42:' + Math.floor(Date.now() / 60_000);
const count = await redis.incr(key);
if (count === 1) await redis.expire(key, 60);       // note: not atomic with INCR (see D5)
\`\`\``,
      3: `The core abstraction is a map from key to value.

- **In-memory stores** (Redis, Memcached) use hash tables with incremental rehashing. Redis executes commands on a single main thread, so each command is atomic; persistence is optional (point-in-time snapshots and/or an append-only command log).
- **Disk-based engines** often use **LSM-trees**: writes go to a write-ahead log and an in-memory sorted table (memtable), which is flushed to immutable sorted files (SSTables); background **compaction** merges files and drops overwritten values. Reads check the memtable, then files, using **Bloom filters** to skip files that cannot contain the key. Others (LMDB, BoltDB) use B-trees.
- **Distributed stores** partition keys by hashing (consistent hashing or fixed hash slots) and replicate each partition; consistency ranges from eventual to linearizable (etcd uses the Raft consensus protocol).`,
      4: `- **Hash tables**: average O(1) lookup, collision handling and resizing.
- **Ordered structures**: skip lists, B-trees and LSM-trees, which trade read cost, write cost and space differently (read/write/space amplification).
- **Bloom filters**: probabilistic set membership with false positives but no false negatives.
- **Partitioning, replication and consistency models**, including the CAP trade-off under network partitions.`,
      5: `- **Access-pattern design**: lookups by key are fast and scale horizontally, but there are no joins or ad-hoc queries (unless the store adds secondary indexes); key design is effectively your schema, and it must be planned around queries up front.
- **Memory limits and eviction**: in-memory stores are bounded by RAM, and an eviction policy may silently drop data; do not treat a cache-configured instance as a primary store.
- **Durability**: asynchronous persistence can lose the most recent writes on a crash.
- **Hot keys and partitions** concentrate load on one shard.
- **Atomicity**: multi-key operations are limited (e.g. Redis transactions or scripts within one node or slot). Sequences like INCR then EXPIRE can leave a key without a TTL if the client crashes between them; use atomic forms (SET with EX and NX, server-side scripts).
- **Blocking commands**: O(N) operations such as \`KEYS *\` stall a single-threaded server; iterate with \`SCAN\`.
- **LSM vs B-tree**: LSM-trees favour write throughput; B-trees favour read latency and predictability; compaction can cause latency spikes.
- **When not to use**: relational data needing integrity constraints, reporting and ad-hoc queries, or transactions spanning many entities.`,
    },
    prerequisites: ['concept:data-structures'],
    related: ['concept:caching', 'concept:relational-databases', 'concept:rate-limiting', 'concept:message-brokers'],
    alternatives: ['concept:relational-databases'],
    misconceptions: [
      'Redis is just a cache: it also offers data structures, streams, pub/sub and optional persistence, though durability depends on configuration.',
      'Key-value stores are schema-less, so no design is needed: the key layout is the schema and must match your access patterns.',
      'Data written to an in-memory store is always durable: persistence is optional and often asynchronous.',
    ],
    tradeoffs: [
      'Very fast key lookups and easy horizontal scaling versus no ad-hoc querying or joins.',
      'In-memory speed versus RAM cost and weaker durability.',
      'Write-optimised LSM engines versus read-optimised B-tree engines.',
    ],
    failureModes: [
      'Data silently evicted from a store configured as a cache but used as a database.',
      'A KEYS * or other O(N) command freezing a single-threaded server.',
      'A hot key overloading one shard.',
      'Keys created without a TTL accumulating until memory runs out.',
      'Recent writes lost on crash because persistence was asynchronous.',
    ],
    references: [
      { title: 'Redis documentation', url: 'https://redis.io/docs/latest/', kind: 'official' },
      { title: 'RocksDB Wiki (LSM-tree storage engine)', url: 'https://github.com/facebook/rocksdb/wiki', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:key-value-stores:1',
        prompt: 'Which task suits a key-value store best?',
        options: [
          'A monthly sales report grouped by region and product',
          'Enforcing foreign-key relationships between orders and customers',
          'Ad-hoc analytical queries over many attributes',
          'Storing user sessions that are always looked up by session id',
        ],
        answerIndex: 3,
        explanation: 'Sessions are read and written by a single known key, often with an expiry, which is exactly what KV stores optimise. Grouping, ad-hoc filtering and referential integrity are strengths of relational or analytical databases.',
        depth: 1,
      },
      {
        id: 'check:key-value-stores:2',
        prompt: 'How does an LSM-tree storage engine handle writes?',
        options: [
          'It appends to a log and an in-memory sorted table, later flushing immutable sorted files that background compaction merges',
          'It updates pages of a B-tree in place on every write',
          'It writes each key directly into a hash table on disk',
          'It keeps all data only in RAM and never writes files',
        ],
        answerIndex: 0,
        explanation: 'LSM-trees turn random writes into sequential ones (log plus memtable flushes), then pay the cost later during compaction and on reads, which is why they rely on Bloom filters. In-place B-tree updates are the alternative design.',
        depth: 3,
      },
    ],
    source: 'curated',
  },
];
