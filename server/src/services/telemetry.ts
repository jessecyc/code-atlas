/**
 * Privacy-preserving local telemetry (BRD section 16/18): event name, project id, duration and a short
 * machine code (stage, error code, mode). Never raw source, prompts, questions or secrets.
 * Stored only in the local database; nothing is sent anywhere.
 */
import type { TelemetryEvent } from '../db/index.js';
import type { AppContext } from './types.js';

export function track(app: Pick<AppContext, 'repos'>, e: TelemetryEvent): void {
  try {
    app.repos.system.recordEvent(e);
  } catch {
    /* telemetry must never break a request */
  }
}

/** measure an async operation and record its duration */
export async function timed<T>(app: Pick<AppContext, 'repos'>, name: string, projectId: string | null, fn: () => Promise<T>, code?: (r: T) => string | null): Promise<T> {
  const t0 = Date.now();
  try {
    const r = await fn();
    track(app, { name, projectId, durationMs: Date.now() - t0, code: code ? code(r) : 'ok' });
    return r;
  } catch (err) {
    track(app, { name, projectId, durationMs: Date.now() - t0, code: errorCode(err) });
    throw err;
  }
}

export function errorCode(err: unknown): string {
  if (err && typeof err === 'object') {
    const c = (err as { code?: unknown }).code;
    if (typeof c === 'string' && c) return c.slice(0, 60);
    const r = (err as { reason?: unknown }).reason;
    if (typeof r === 'string' && r) return r.slice(0, 60);
    const n = (err as { name?: unknown }).name;
    if (typeof n === 'string' && n) return n.slice(0, 60);
  }
  return 'error';
}
