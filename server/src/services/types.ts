/** Shared server-side context types (resolved options + services handed to routes and jobs). */
import type { ImportLimits } from '../config.js';
import type { Repos } from '../db/index.js';
import type { JobRunner } from '../jobs/runner.js';
import type { BundleCache } from './bundles.js';
import type { SettingsService } from './settings.js';

export interface ServerOptions {
  dataDir: string;
  host: string;
  port: number;
  demoDir: string;
  /** built SPA directory; null when not served */
  webDist: string | null;
  /** effective: configured AND bound to loopback */
  allowLocalPathImport: boolean;
  /** why local path import is disabled (shown to the user) */
  localPathDisabledReason: string | null;
  /** true when bound to a loopback interface */
  loopback: boolean;
  limits: ImportLimits;
  envApiKey: string | null;
  githubToken: string;
  aiDefaultModel: string;
  aiRequestTimeoutMs: number;
}

/** minimal logger interface (pino-compatible) - never log source contents, prompts or secrets */
export interface Logger {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
  error(obj: unknown, msg?: string): void;
}

export interface AppContext {
  opts: ServerOptions;
  repos: Repos;
  bundles: BundleCache;
  settings: SettingsService;
  runner: JobRunner;
  log: Logger;
}
