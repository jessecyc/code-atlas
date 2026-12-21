/**
 * Writing AI text in the background: one run per project at a time, permission checked before every request,
 * finished texts saved at once (see shared/src/insight.ts, "AI-written text").
 */
import type { AppContext } from '../services/types.js';
import { errorCode } from '../services/telemetry.js';
import { AiRunner } from './runner.js';

const runners = new WeakMap<AppContext, AiRunner>();

export function aiRunner(app: AppContext): AiRunner {
  const runner = runners.get(app) ?? new AiRunner(app);
  runners.set(app, runner);
  return runner;
}

/** Once, when the server starts: close what a crash left open and follow the settings from now on. */
export function startAiRunner(app: AppContext): void {
  aiRunner(app).recover();
  app.settings.onAiChanged = () => onAiAccessChanged(app, null);
}

/**
 * Make sure the project summary exists when AI may write it without being asked: only when the project is opened or
 * was read. Cheap and safe to call often: it does nothing when the text is there, when AI is not allowed, or when a run
 * is active.
 */
export async function ensureEssentials(app: AppContext, projectId: string, trigger: 'analysis' | 'opened'): Promise<void> {
  try {
    await aiRunner(app).ensure(projectId, trigger);
  } catch (error) {
    // whoever asked for it (an analysis, opening a page) must not fail because of it
    app.log.warn({ projectId, code: errorCode(error) }, 'AI text could not be started');
  }
}

/** Settings or permission changed: stop what is no longer allowed. Nothing is started by it; that costs money. */
export function onAiAccessChanged(app: AppContext, projectId: string | null): void {
  aiRunner(app).stopWithdrawn(projectId);
}

/** Stop runs of a project that is being deleted, or of all projects when the server shuts down. */
export function stopAiRuns(app: AppContext, projectId: string | null): void {
  aiRunner(app).abandon(projectId);
}
