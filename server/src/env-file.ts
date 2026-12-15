/**
 * Optional `.env` file support (no dependency: Node's own dotenv parser, `util.parseEnv`, the same parser
 * `process.loadEnvFile` / `node --env-file` use).
 *
 * - Which file: CODEATLAS_ENV_FILE when set (relative paths are resolved against the working directory;
 *   "none" / "off" disables loading), otherwise `<repository root>/.env`. A missing default file is not an error.
 * - Precedence: variables that are ALREADY set in the environment win; the file only fills in the rest
 *   (the same rule as `process.loadEnvFile` and `node --env-file`).
 * - Why not `process.loadEnvFile` itself: a file saved by Windows Notepad starts with a UTF-8 byte-order mark,
 *   which `process.loadEnvFile` keeps as part of the first variable name ("﻿CODEATLAS_HOST"), silently
 *   ignoring that line. The BOM is stripped here before parsing.
 * - Secrets: values are never logged or returned; the result carries counts only. The file is read once,
 *   at start-up, before `config.ts` reads any variable (config.ts calls `loadDotEnv` first).
 * - The file must be a regular file of at most MAX_ENV_FILE_BYTES.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';

/** a .env file is a few KB; refuse anything bigger than this (a wrong path, not a settings file) */
export const MAX_ENV_FILE_BYTES = 1_000_000;

export interface DotEnvResult {
  /** absolute path of the file that was loaded (or that failed to load), or null when none was used */
  path: string | null;
  /** true when the file was read and applied */
  loaded: boolean;
  /** number of variables defined in the file (names and values are never kept) */
  variables: number;
  /** variables of the file that were not applied because the environment already defines them */
  alreadySet: number;
  /** a problem with the file (never contains file content), or null */
  error: string | null;
}

export interface LoadDotEnvOptions {
  /** file to load; default: CODEATLAS_ENV_FILE, else <defaultDir>/.env */
  file?: string | null;
  /** directory of the default `.env` (the repository root) */
  defaultDir?: string;
  /** target environment (default process.env) */
  env?: NodeJS.ProcessEnv;
}

const DISABLED = new Set(['none', 'off', 'false', '0']);

function result(p: string | null, extra: Partial<DotEnvResult> = {}): DotEnvResult {
  return { path: p, loaded: false, variables: 0, alreadySet: 0, error: null, ...extra };
}

/**
 * Load a .env file into `env` without overriding variables that are already set. Never throws; problems are
 * reported in `error` (without any file content).
 */
export function loadDotEnv(opts: LoadDotEnvOptions = {}): DotEnvResult {
  const env = opts.env ?? process.env;
  const configured = opts.file !== undefined ? opts.file : env.CODEATLAS_ENV_FILE;
  const explicit = typeof configured === 'string' && configured.trim() !== '';
  if (explicit && DISABLED.has(configured!.trim().toLowerCase())) return result(null);
  if (!explicit && !opts.defaultDir) return result(null);
  const file = explicit ? path.resolve(configured!.trim()) : path.join(opts.defaultDir!, '.env');

  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    // the default file is optional; an explicitly configured one should exist
    return explicit ? result(file, { error: 'CODEATLAS_ENV_FILE points to a file that does not exist; no settings were loaded from it.' }) : result(null);
  }
  if (!stat.isFile()) return result(file, { error: 'The .env path is not a regular file; no settings were loaded from it.' });
  if (stat.size > MAX_ENV_FILE_BYTES) return result(file, { error: `The .env file is larger than ${MAX_ENV_FILE_BYTES} bytes; it was not loaded.` });

  let parsed: Record<string, string>;
  try {
    let text = fs.readFileSync(file, 'utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // UTF-8 byte-order mark (Windows Notepad)
    parsed = parseEnv(text) as Record<string, string>;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    return result(file, { error: `The .env file could not be read${code ? ` (${code})` : ''}; no settings were loaded from it.` });
  }

  let variables = 0;
  let alreadySet = 0;
  for (const [key, value] of Object.entries(parsed)) {
    if (!key) continue;
    variables++;
    if (Object.prototype.hasOwnProperty.call(env, key) && env[key] !== undefined) {
      alreadySet++;
      continue;
    }
    env[key] = value;
  }
  return result(file, { loaded: true, variables, alreadySet });
}
