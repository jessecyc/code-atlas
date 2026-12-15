/**
 * Runtime configuration, read once from environment variables at startup.
 * See .env.example for the supported variables and their defaults.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Repository root (one level above server/), so paths work from any working directory.
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const config = {
  /** TCP port for the HTTP server. */
  port: Number(process.env.PORT ?? 3000),
  /** SQLite database file. ":memory:" gives a throwaway in-memory database (used by the tests). */
  dbPath: process.env.DB_PATH ?? path.join(projectRoot, 'data', 'taskboard.db'),
  /** SQL file that creates the tables; applied on every start. */
  schemaPath: path.join(projectRoot, 'db', 'schema.sql'),
  /** Static files for the browser UI. */
  publicDir: path.join(projectRoot, 'public'),
  /** How long a cached task list stays valid, in milliseconds. */
  cacheTtlMs: Number(process.env.CACHE_TTL_MS ?? 30_000),
};
