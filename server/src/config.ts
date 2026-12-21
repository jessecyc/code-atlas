/**
 * Runtime configuration. All values have safe local defaults and can be
 * overridden with environment variables (documented in .env.example).
 *
 * A `.env` file at the repository root (or the file named by CODEATLAS_ENV_FILE) is loaded FIRST, before any
 * variable below is read; variables already set in the real environment win (see env-file.ts). Values are
 * never logged.
 *
 * Limits (BRD section 16) are budgets, not security guards. Each one accepts:
 *   - a number ("5000000"), optionally with "_" separators ("5_000_000");
 *   - byte sizes with a unit: 500KB, 5MB, 2GB (decimal) or 5MiB, 2GiB (binary);
 *   - durations with a unit: 500ms, 90s, 10m / 10min, 2h (a plain number is milliseconds);
 *   - "0" or "unlimited" (also "none", "off", "infinity"): no limit. Sizes and counts then use UNLIMITED
 *     (Number.MAX_SAFE_INTEGER, which stays a plain number in JSON), timeouts NO_TIMEOUT_MS (~24.8 days, the
 *     largest delay timers accept).
 * Invalid values fall back to the default and are reported once at start-up (name only, never the value).
 *
 * Security guards that are NOT budgets stay on whatever the limits are: path validation (traversal, drive
 * letters, NUL), symlinks never followed, the compression-ratio check (CODEATLAS_MAX_COMPRESSION_RATIO,
 * a number; it cannot be switched off), the streamed-vs-declared size check and the GitHub host allowlist.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDotEnv, type DotEnvResult } from './env-file.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = path.resolve(here, '..');
export const REPO_ROOT = path.resolve(SERVER_ROOT, '..');

/**
 * Identifies this copy of CodeAtlas on this computer (a hash of its folder, never the path itself). The starter
 * (scripts/launch.mjs, folderId) computes the same value to tell "already running" from "another copy is running".
 */
export function folderId(root: string): string {
  let real = path.resolve(root);
  try {
    real = fs.realpathSync.native(real);
  } catch {
    /* keep the plain path */
  }
  return createHash('sha256').update(process.platform === 'win32' ? real.toLowerCase() : real).digest('hex').slice(0, 16);
}

/**
 * The .env file, loaded before any setting is read. Test runs (Vitest) never load the developer's .env
 * implicitly, so tests stay deterministic; they call loadDotEnv explicitly.
 */
export const dotEnv: DotEnvResult = process.env.VITEST
  ? { path: null, loaded: false, variables: 0, alreadySet: 0, error: null }
  : loadDotEnv({ defaultDir: REPO_ROOT });

/** "no limit" for sizes and counts: a finite number, so comparisons, arithmetic and JSON keep working */
export const UNLIMITED = Number.MAX_SAFE_INTEGER;
/** "no timeout": the largest delay setTimeout / AbortSignal.timeout accept (2^31 - 1 ms, about 24.8 days) */
export const NO_TIMEOUT_MS = 2_147_483_647;

/** true for a size / count limit that means "no limit" */
export function isUnlimited(value: number): boolean {
  return !Number.isFinite(value) || value >= UNLIMITED;
}

export type LimitKind = 'count' | 'bytes' | 'ms';

const UNLIMITED_WORDS = new Set(['0', 'unlimited', 'none', 'off', 'infinity', 'inf', 'no-limit', 'nolimit', 'no limit']);

const BYTE_UNITS: Record<string, number> = {
  '': 1,
  b: 1,
  k: 1e3,
  kb: 1e3,
  m: 1e6,
  mb: 1e6,
  g: 1e9,
  gb: 1e9,
  t: 1e12,
  tb: 1e12,
  kib: 1024,
  mib: 1024 ** 2,
  gib: 1024 ** 3,
  tib: 1024 ** 4,
};
const COUNT_UNITS: Record<string, number> = { '': 1, k: 1e3, m: 1e6 };
const MS_UNITS: Record<string, number> = { '': 1, ms: 1, s: 1000, sec: 1000, m: 60_000, min: 60_000, h: 3_600_000, hr: 3_600_000 };

/**
 * Parse a limit value. Returns `fallback` for empty input, the unlimited sentinel for "0" / "unlimited", and
 * null for invalid input (negative, not a number, unknown unit).
 */
export function parseLimitValue(raw: string | undefined | null, kind: LimitKind, fallback: number): number | null {
  if (raw === undefined || raw === null) return fallback;
  const text = String(raw).trim().toLowerCase();
  if (!text) return fallback;
  const unlimited = kind === 'ms' ? NO_TIMEOUT_MS : UNLIMITED;
  if (UNLIMITED_WORDS.has(text)) return unlimited;
  const m = /^(\d[\d_]*(?:\.\d+)?)\s*([a-z]*)$/.exec(text);
  if (!m) return null;
  const units = kind === 'bytes' ? BYTE_UNITS : kind === 'ms' ? MS_UNITS : COUNT_UNITS;
  const factor = units[m[2]];
  if (factor === undefined) return null;
  const n = Number(m[1].replace(/_/g, '')) * factor;
  if (!Number.isFinite(n) || n < 0) return null;
  if (n === 0) return unlimited;
  return Math.min(unlimited, Math.max(1, Math.floor(n)));
}

/** names of variables whose values were invalid (reported once at start-up; values are never logged) */
export const configWarnings: string[] = [];

function limitEnv(name: string, kind: LimitKind, fallback: number): number {
  const v = parseLimitValue(process.env[name], kind, fallback);
  if (v === null) {
    configWarnings.push(`${name} has an invalid value; using the default. Use a number, a size like 5MB, a duration like 10m, or "unlimited".`);
    return fallback;
  }
  return v;
}

/**
 * A bounded setting: a positive number clamped to [min, max]. "unlimited" / "0" means `max` when
 * `allowUnlimited`, otherwise it is refused (security guards cannot be switched off).
 */
export function boundedSetting(raw: string | undefined, fallback: number, min: number, max: number, allowUnlimited: boolean): number | null {
  const v = parseLimitValue(raw, 'count', fallback);
  if (v === null) return null;
  if (v === UNLIMITED && !allowUnlimited) return null;
  return Math.min(max, Math.max(min, v));
}

function boundedEnv(name: string, fallback: number, min: number, max: number, allowUnlimited = true): number {
  const v = boundedSetting(process.env[name], fallback, min, max, allowUnlimited);
  if (v === null) {
    configWarnings.push(`${name} has an invalid value; using the default (${fallback}).`);
    return fallback;
  }
  return v;
}

function num(name: string, fallback: number): number {
  const v = process.env[name];
  if (!v) return fallback;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** CODEATLAS_GITHUB_PARTIAL_MAX_FILES: "0" / "off" disables partial sub-folder downloads, "unlimited" = no cap */
function partialMaxFilesEnv(): number {
  const raw = process.env.CODEATLAS_GITHUB_PARTIAL_MAX_FILES;
  const text = (raw ?? '').trim().toLowerCase();
  if (text === '0' || text === 'off' || text === 'false' || text === 'disabled') return 0;
  return limitEnv('CODEATLAS_GITHUB_PARTIAL_MAX_FILES', 'count', DEFAULT_LIMITS.githubPartialMaxFiles);
}

/** Default import limits (documented in .env.example and docs/installation.md). */
export const DEFAULT_LIMITS = {
  maxFileBytes: 5_000_000,
  maxTotalBytes: 1_000_000_000,
  maxFiles: 100_000,
  maxArchiveEntries: 200_000,
  maxCompressionRatio: 200,
  maxUploadBytes: 2_000_000_000,
  downloadTimeoutMs: 600_000,
  parseTimeoutMs: 900_000,
  githubPartialMaxFiles: 3_000,
} as const;

export const config = {
  host: process.env.CODEATLAS_HOST ?? '127.0.0.1',
  port: num('CODEATLAS_PORT', 4317),
  /** a relative path is relative to the project folder, as .env.example documents (npm runs the server in server/) */
  dataDir: path.resolve(REPO_ROOT, process.env.CODEATLAS_DATA_DIR || 'data'),
  demoDir: path.join(REPO_ROOT, 'demo'),
  fixturesDir: path.join(REPO_ROOT, 'fixtures'),
  webDist: path.join(REPO_ROOT, 'web', 'dist'),
  /** Local path import is only allowed when the server is bound to loopback (single-user local trust boundary). */
  allowLocalPathImport: (process.env.CODEATLAS_ALLOW_LOCAL_PATH ?? 'true') === 'true',
  pythonExecutable: process.env.CODEATLAS_PYTHON ?? '',
  limits: {
    /** per-file content budget (larger files are listed as "too-large", never read) */
    maxFileBytes: limitEnv('CODEATLAS_MAX_FILE_BYTES', 'bytes', DEFAULT_LIMITS.maxFileBytes),
    /** total content kept in memory for one snapshot */
    maxTotalBytes: limitEnv('CODEATLAS_MAX_TOTAL_BYTES', 'bytes', DEFAULT_LIMITS.maxTotalBytes),
    maxFiles: limitEnv('CODEATLAS_MAX_FILES', 'count', DEFAULT_LIMITS.maxFiles),
    maxArchiveEntries: limitEnv('CODEATLAS_MAX_ARCHIVE_ENTRIES', 'count', DEFAULT_LIMITS.maxArchiveEntries),
    /** zip-bomb guard (security, not a budget): a number; "0" / "unlimited" are not accepted */
    maxCompressionRatio: boundedEnv('CODEATLAS_MAX_COMPRESSION_RATIO', DEFAULT_LIMITS.maxCompressionRatio, 2, 100_000, false),
    /** upload size and GitHub archive download size; multipart limits follow it */
    maxUploadBytes: limitEnv('CODEATLAS_MAX_UPLOAD_BYTES', 'bytes', DEFAULT_LIMITS.maxUploadBytes),
    downloadTimeoutMs: limitEnv('CODEATLAS_DOWNLOAD_TIMEOUT_MS', 'ms', DEFAULT_LIMITS.downloadTimeoutMs),
    parseTimeoutMs: limitEnv('CODEATLAS_PARSE_TIMEOUT_MS', 'ms', DEFAULT_LIMITS.parseTimeoutMs),
    /**
     * GitHub sub-folder imports fetch only the folder's files (instead of the whole repository archive) when it
     * has at most this many files after exclusions; 0 = always download the archive.
     */
    githubPartialMaxFiles: partialMaxFilesEnv(),
  },
  /**
   * Memory for reading one project, in MB (half of the computer's memory unless CODEATLAS_ANALYSIS_MEMORY says
   * otherwise). A project that needs more ends with a message; the server keeps running.
   */
  analysisMemoryMb: Math.ceil(Math.min(limitEnv('CODEATLAS_ANALYSIS_MEMORY', 'bytes', Math.max(os.totalmem() / 2, 2 * 1024 ** 3)), os.totalmem()) / 1024 ** 2),
  /** bounds of one call-graph walk when building a flow (BRD: bounded, no infinite recursion) */
  flow: {
    maxSteps: boundedEnv('CODEATLAS_FLOW_MAX_STEPS', 80, 10, 5_000),
    maxDepth: boundedEnv('CODEATLAS_FLOW_MAX_DEPTH', 8, 2, 64),
  },
  /** node / edge budget of one architecture-map or lens payload (left-out parts load on demand) */
  map: {
    maxNodes: limitEnv('CODEATLAS_MAP_MAX_NODES', 'count', 1_500),
    maxEdges: limitEnv('CODEATLAS_MAP_MAX_EDGES', 'count', 4_000),
  },
  ai: {
    /** env credential is detected but AI stays disabled until the user enables it in Settings */
    envApiKeyPresent: Boolean(process.env.ANTHROPIC_API_KEY),
    defaultModel: process.env.CODEATLAS_AI_MODEL ?? 'claude-opus-5-5',
    requestTimeoutMs: limitEnv('CODEATLAS_AI_TIMEOUT_MS', 'ms', 90_000),
  },
  githubToken: process.env.CODEATLAS_GITHUB_TOKEN ?? '',
};

export type ImportLimits = typeof config.limits;

/**
 * The limits a client may apply before uploading (AppSettings.limits). Unlimited values are sent as
 * UNLIMITED (a plain number); clients should treat values >= Number.MAX_SAFE_INTEGER, 0 or null as "no limit".
 */
export function clientLimits(limits: ImportLimits): {
  maxFiles: number;
  maxTotalBytes: number;
  maxFileBytes: number;
  maxUploadBytes: number;
  maxArchiveEntries: number;
} {
  const v = (n: number) => (isUnlimited(n) ? UNLIMITED : n);
  return {
    maxFiles: v(limits.maxFiles),
    maxTotalBytes: v(limits.maxTotalBytes),
    maxFileBytes: v(limits.maxFileBytes),
    maxUploadBytes: v(limits.maxUploadBytes),
    maxArchiveEntries: v(limits.maxArchiveEntries),
  };
}
