/** Settings, locally stored secrets, AI usage metering and privacy-preserving telemetry events. */
import type { Db } from './database.js';
import { WORKSPACE_ID } from './schema.js';
import { monthOf, nowIso, parseJson } from './util.js';

export interface UsageRow {
  projectId: string | null;
  purpose: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  cacheHit: boolean;
  at: string;
}

export interface TelemetryEvent {
  name: string;
  projectId?: string | null;
  durationMs?: number | null;
  /** short machine code (stage name, error code, mode) - never source text or prompts */
  code?: string | null;
}

export class SystemRepo {
  constructor(
    private readonly db: Db,
    private readonly ws: string = WORKSPACE_ID,
  ) {}

  // ------------------------------------------------------------------ settings

  getSetting<T>(key: string, fallback: T): T {
    const r = this.db.get<{ json: string }>('SELECT json FROM settings WHERE key = ?', key);
    return r ? parseJson<T>(r.json, fallback) : fallback;
  }

  setSetting(key: string, value: unknown): void {
    this.db.run(
      `INSERT INTO settings (key, json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`,
      key,
      JSON.stringify(value),
      nowIso(),
    );
  }

  // ------------------------------------------------------------------ secrets (never returned by any endpoint)

  getSecret(key: string): string | null {
    const r = this.db.get<{ value: string }>('SELECT value FROM secrets WHERE key = ?', key);
    return r?.value ?? null;
  }

  setSecret(key: string, value: string | null): void {
    if (value === null) this.db.run('DELETE FROM secrets WHERE key = ?', key);
    else {
      this.db.run(
        `INSERT INTO secrets (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        key,
        value,
        nowIso(),
      );
    }
    this.db.checkpoint(); // the earlier value must not stay in the -wal file
  }

  // ------------------------------------------------------------------ AI usage

  recordUsage(u: UsageRow): void {
    const at = u.at || nowIso();
    this.db.run(
      `INSERT INTO ai_usage (workspace_id, project_id, purpose, model, input_tokens, output_tokens, cost_usd, cache_hit, at, month)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      this.ws,
      u.projectId,
      u.purpose,
      u.model,
      Math.max(0, Math.round(u.inputTokens || 0)),
      Math.max(0, Math.round(u.outputTokens || 0)),
      Math.max(0, Number(u.estimatedCostUsd) || 0),
      u.cacheHit ? 1 : 0,
      at,
      monthOf(at),
    );
  }

  monthSpendUsd(month: string = monthOf(nowIso())): number {
    const r = this.db.get<{ s: number | null }>('SELECT SUM(cost_usd) AS s FROM ai_usage WHERE workspace_id = ? AND month = ?', this.ws, month);
    return Number(r?.s ?? 0);
  }

  usageTotals(month: string): { calls: number; inputTokens: number; outputTokens: number; cost: number; cacheHits: number } {
    const r = this.db.get<{ calls: number; it: number | null; ot: number | null; cost: number | null; hits: number | null }>(
      `SELECT COUNT(*) AS calls, SUM(input_tokens) AS it, SUM(output_tokens) AS ot, SUM(cost_usd) AS cost, SUM(cache_hit) AS hits
       FROM ai_usage WHERE workspace_id = ? AND month = ?`,
      this.ws,
      month,
    );
    return {
      calls: Number(r?.calls ?? 0),
      inputTokens: Number(r?.it ?? 0),
      outputTokens: Number(r?.ot ?? 0),
      cost: Number(r?.cost ?? 0),
      cacheHits: Number(r?.hits ?? 0),
    };
  }

  usageByProject(month: string): { projectId: string | null; name: string | null; calls: number; cost: number }[] {
    return this.db
      .all<{ project_id: string | null; name: string | null; calls: number; cost: number | null }>(
        `SELECT u.project_id AS project_id, p.name AS name, COUNT(*) AS calls, SUM(u.cost_usd) AS cost
         FROM ai_usage u LEFT JOIN projects p ON p.id = u.project_id AND p.workspace_id = u.workspace_id
         WHERE u.workspace_id = ? AND u.month = ?
         GROUP BY u.project_id ORDER BY cost DESC`,
        this.ws,
        month,
      )
      .map((r) => ({ projectId: r.project_id, name: r.name, calls: Number(r.calls), cost: Number(r.cost ?? 0) }));
  }

  /** keep usage totals for the spend cap but drop the link to a deleted project */
  detachUsage(projectId: string): number {
    return this.db.run('UPDATE ai_usage SET project_id = NULL WHERE workspace_id = ? AND project_id = ?', this.ws, projectId).changes;
  }

  countUsage(projectId: string): number {
    return this.db.count('SELECT COUNT(*) AS n FROM ai_usage WHERE workspace_id = ? AND project_id = ?', this.ws, projectId);
  }

  // ------------------------------------------------------------------ telemetry

  recordEvent(e: TelemetryEvent): void {
    this.db.run(
      'INSERT INTO events (name, project_id, duration_ms, code, at) VALUES (?, ?, ?, ?, ?)',
      e.name.slice(0, 80),
      e.projectId ?? null,
      e.durationMs === undefined || e.durationMs === null ? null : Math.round(e.durationMs),
      e.code ? String(e.code).slice(0, 80) : null,
      nowIso(),
    );
  }

  countEvents(name: string, month?: string): number {
    if (month) return this.db.count("SELECT COUNT(*) AS n FROM events WHERE name = ? AND substr(at, 1, 7) = ?", name, month);
    return this.db.count('SELECT COUNT(*) AS n FROM events WHERE name = ?', name);
  }

  deleteProjectEvents(projectId: string): number {
    return this.db.run('DELETE FROM events WHERE project_id = ?', projectId).changes;
  }

  /** drop telemetry older than the retention window */
  pruneEvents(olderThanDays = 90): void {
    const cutoff = new Date(Date.now() - olderThanDays * 86_400_000).toISOString();
    this.db.run('DELETE FROM events WHERE at < ?', cutoff);
  }
}
