/**
 * Writes AI text in the background. One run per project at a time (more wishes join it), two requests at a time.
 * Before every request the project, its permission, the settings and the monthly limit are looked up again, and every
 * finished text is saved at once, so stopping never loses something that was paid for.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import type { AiAccessInfo, Project } from '@codeatlas/shared';
import { ANALYSIS_VERSION } from '@codeatlas/shared';
import { activeScope, type RevisionScope } from '../routes/helpers.js';
import type { AiRunItem, AiRunRow } from '../db/ai.js';
import { errorCode } from '../services/telemetry.js';
import type { AppContext } from '../services/types.js';
import { mayAskFor } from './access.js';
import type { AiClient } from './index.js';
import { describeProblem } from './problems.js';
import { contentKey, estimateUsd, slotContext, subjectExists, writeText, type SlotContext } from './slots/index.js';
import { findText } from './stored.js';
import type { Subject } from './state.js';

const PARALLEL_REQUESTS = 2;
const MAX_FAILED_IN_A_ROW = 3;
/** answers that mean: the user said no, so what is under way is aborted too */
const WITHDRAWN = new Set<AiAccessInfo['state']>(['off', 'no-key', 'not-allowed']);
const INTERRUPTED = { code: 'interrupted', message: 'CodeAtlas was closed while AI was writing.' };

interface ActiveRun {
  row: AiRunRow;
  abort: AbortController;
  requests: number;
  failedInRow: number;
  over: boolean;
  /** the project or the database is going away: do not save what still arrives */
  discard: boolean;
}

/** everything one request needs, looked up right before it is sent */
interface Permit {
  client: AiClient;
  ctx: SlotContext;
  estimateUsd: number;
}

export class AiRunner {
  /** waiting times before a temporary problem (network, too many requests) is tried again */
  retryDelaysMs = [5_000, 30_000];
  private readonly active = new Map<string, ActiveRun>();
  /** requests that were sent and not answered yet, over all projects, with what they will probably cost */
  private readonly underWay = new Set<{ usd: number; ended: Promise<unknown> }>();

  constructor(private readonly app: AppContext) {}

  /** Returns the run that writes these texts (a new one or the one under way), or null when there is nothing to write. */
  request(scope: RevisionScope, subjects: Subject[], trigger: AiRunRow['trigger'], rewrite = false): AiRunRow | null {
    const ctx = slotContext(this.app, scope);
    if (!ctx) return null;
    const projectId = scope.project.id;
    const run = this.active.get(projectId);
    const wanted = subjects.map((s): AiRunItem => ({ ...s, revisionId: scope.revision.id, sourceHash: contentKey(ctx, s.slot, s.subjectId).sourceHash, status: 'waiting' }));
    const isOpen = (item: AiRunItem) => run?.row.items.some((i) => sameText(i, item) && (i.status === 'waiting' || i.status === 'writing')) ?? false;
    const missing = wanted
      .filter((item, i) => wanted.findIndex((other) => sameText(item, other)) === i && !isOpen(item))
      .filter((item) => rewrite || !findText(this.app, ctx, item.slot, item.subjectId)?.current);
    if (run) {
      if (missing.length) {
        run.row.items.push(...missing);
        this.app.repos.ai.saveRun(run.row);
        this.startLater(run);
      }
      return missing.length || wanted.some(isOpen) ? run.row : null;
    }
    if (!missing.length) return null;
    const row = this.app.repos.ai.createRun({ projectId, revisionId: scope.revision.id, trigger, items: missing });
    const created: ActiveRun = { row, abort: new AbortController(), requests: 0, failedInRow: 0, over: false, discard: false };
    this.active.set(projectId, created);
    this.startLater(created);
    return row;
  }

  /**
   * When a project is opened or was read: writes its summary once, if it has none and may be written without being asked,
   * and picks up what a closed server left behind. Never after the user deleted what AI wrote about the project, and not
   * again after it failed or was canceled for the same code: that would spend money on every visit.
   */
  async ensure(projectId: string, trigger: 'analysis' | 'opened'): Promise<void> {
    const { repos, bundles } = this.app;
    const revisionId = this.mayStart(projectId)?.activeRevisionId;
    if (!revisionId) return;
    await bundles.load(projectId, revisionId);
    // asked again: meanwhile somebody may have clicked a button or turned AI off
    const project = this.mayStart(projectId);
    const scope = project && activeScope(this.app, project);
    const ctx = scope && slotContext(this.app, scope);
    if (!ctx) return;
    const wanted = this.leftBehind(ctx);
    const summary: Subject = { slot: 'project', subjectId: '' };
    if (!repos.ai.hasContent(projectId, 'project', '') && !this.leaveAlone(ctx, summary)) wanted.push(summary);
    if (wanted.length && mayAskFor(this.accessFor(scope, wanted), 'automatic')) this.request(scope, wanted, trigger);
  }

  /** the project, if AI may write about it without being asked and is not doing so already */
  private mayStart(projectId: string): Project | null {
    const { settings, repos } = this.app;
    const project = repos.projects.get(projectId);
    const allowed = project && mayAskFor(settings.access(project), 'automatic') && settings.stored().ai.maxCallsPerAnalysis > 0;
    return allowed && !this.active.has(projectId) ? project : null;
  }

  /** May the first of these texts be written, with what it will cost? */
  accessFor(scope: RevisionScope, subjects: Subject[]): AiAccessInfo {
    const { settings } = this.app;
    const ctx = slotContext(this.app, scope);
    const first = ctx && subjects.find((s) => subjectExists(ctx, s.slot, s.subjectId));
    const cost = first ? estimateUsd(this.app, ctx, first.slot, first.subjectId, settings.access().model) : 0;
    return settings.access(scope.project, cost);
  }

  /** Stops the runs (of one project, or all) the user does not want any more. A reached limit only prevents the next request. */
  stopWithdrawn(projectId: string | null): void {
    for (const run of this.runsOf(projectId)) {
      const access = this.app.settings.access(this.app.repos.projects.get(run.row.projectId));
      if (WITHDRAWN.has(access.state)) this.finish(run, 'stopped', { code: access.state, message: access.message });
    }
  }

  activeRun(projectId: string): AiRunRow | null {
    return this.active.get(projectId)?.row ?? null;
  }

  /** The run as it is after canceling; null when there is no such run. Finished texts stay. */
  cancel(projectId: string, runId: string): AiRunRow | null {
    const run = this.active.get(projectId);
    if (run?.row.id === runId) this.finish(run, 'canceled', null);
    return this.app.repos.ai.getRun(projectId, runId);
  }

  /** For a project that is being deleted, or everything when the server closes. */
  abandon(projectId: string | null): void {
    for (const run of this.runsOf(projectId)) {
      run.discard = true;
      this.finish(run, 'stopped', INTERRUPTED);
    }
  }

  /** Deletes everything AI wrote about a project because the user asked for it. Returns the number of texts. */
  deleteTexts(projectId: string): number {
    const run = this.active.get(projectId);
    if (run) {
      run.discard = true;
      this.finish(run, 'canceled', null);
    }
    return this.app.repos.ai.deleteContent(projectId);
  }

  /** At start-up: runs that were cut off by a crash did not end; say so, and let `ensure` continue them. */
  recover(): void {
    for (const row of this.app.repos.ai.unfinishedRuns()) this.app.repos.ai.saveRun(ended(row, 'stopped', INTERRUPTED));
  }

  // ------------------------------------------------------------------ one run

  /** after the answer to the click has been sent: preparing a request reads files */
  private startLater(run: ActiveRun): void {
    setImmediate(() => this.start(run));
  }

  private start(run: ActiveRun): void {
    while (!run.over && run.requests < PARALLEL_REQUESTS) {
      const item = run.row.items.find((i) => i.status === 'waiting');
      if (!item) break;
      run.requests++;
      run.row.status = 'running';
      item.status = 'writing';
      this.app.repos.ai.saveRun(run.row);
      void this.write(run, item)
        .catch((error: unknown) => this.app.log.error({ code: errorCode(error) }, 'AI text could not be saved'))
        .finally(() => {
          run.requests--;
          this.start(run);
        });
    }
    if (!run.over && run.requests === 0) this.finish(run, 'done', null);
  }

  private async write(run: ActiveRun, item: AiRunItem): Promise<void> {
    for (let attempt = 0; !run.over; attempt++) {
      try {
        const permit = await this.permitWhenPaidFor(run, item);
        if (permit) await this.send(run, item, permit);
        return;
      } catch (error) {
        if (run.over) return;
        const delayMs = this.handleProblem(run, item, error, attempt);
        if (delayMs === null) return;
        await sleep(delayMs, undefined, { signal: run.abort.signal }).catch(() => {});
      }
    }
  }

  /** Near the monthly limit, requests under way have to show first what they really cost. */
  private async permitWhenPaidFor(run: ActiveRun, item: AiRunItem): Promise<Permit | null> {
    while (!run.over) {
      const permit = this.permit(run, item);
      if (permit !== 'wait') return permit;
      await Promise.race([...this.underWay].map((r) => r.ended));
    }
    return null;
  }

  /** null when the run had to stop instead */
  private permit(run: ActiveRun, item: AiRunItem): Permit | 'wait' | null {
    const { settings, repos, bundles } = this.app;
    const { projectId } = run.row;
    const project = repos.projects.get(projectId);
    const revision = repos.projects.getRevision(projectId, item.revisionId);
    const entry = project && revision && bundles.get(projectId, revision.id);
    const ctx = entry ? slotContext(this.app, { project, revision, entry }) : null;
    if (!ctx || !subjectExists(ctx, item.slot, item.subjectId)) {
      this.fail(run, item, { code: 'version_gone', message: 'This is no longer part of the project.', recovery: 'Open the newest version.' });
      return null;
    }
    const estimate = estimateUsd(this.app, ctx, item.slot, item.subjectId, settings.access().model);
    const access = settings.access(project, estimate);
    const { client } = settings.aiForProject(project!, (u) => (run.row.costUsd += u.estimatedCostUsd));
    if (!client || !mayAskFor(access, whoAsks(run))) {
      this.finish(run, 'stopped', { code: access.state, message: access.message });
      return null;
    }
    const committedUsd = [...this.underWay].reduce((sum, r) => sum + r.usd, estimate);
    if (this.underWay.size && settings.access(project, committedUsd).state === 'limit-reached') return 'wait';
    return { client, ctx, estimateUsd: estimate };
  }

  private async send(run: ActiveRun, item: AiRunItem, permit: Permit): Promise<void> {
    const writing = this.writeOnce(run, item, permit);
    const request = { usd: permit.estimateUsd, ended: writing.catch(() => {}) };
    this.underWay.add(request);
    try {
      await writing;
    } finally {
      this.underWay.delete(request);
    }
  }

  private async writeOnce(run: ActiveRun, item: AiRunItem, { client, ctx }: Permit): Promise<void> {
    const key = contentKey(ctx, item.slot, item.subjectId);
    const { content, model } = await writeText(ctx, item.slot, item.subjectId, client, run.abort.signal);
    if (run.discard) return;
    const { fingerprint, number } = ctx.scope.revision;
    const info = { ...key, analysisVersion: ANALYSIS_VERSION, fingerprint, revisionNumber: number, model };
    this.app.repos.ai.saveContent(run.row.projectId, info, content);
    item.status = 'done';
    run.failedInRow = 0;
    this.app.repos.ai.saveRun(run.row);
  }

  /** the waiting time before the next attempt; null when there is none */
  private handleProblem(run: ActiveRun, item: AiRunItem, error: unknown, attempt: number): number | null {
    const problem = describeProblem(error);
    if (problem.kind === 'temporary' && attempt < this.retryDelaysMs.length) return this.retryDelaysMs[attempt];
    if (problem.error.code === 'wrong_language' && attempt === 0) return 0;
    if (problem.kind === 'lasting') {
      // the reason was remembered when Anthropic gave it, so every page now says the same
      const { state, message } = this.app.settings.access(this.app.repos.projects.get(run.row.projectId));
      this.finish(run, 'stopped', state === 'ready' ? { code: problem.error.code, message: problem.error.message } : { code: state, message });
      return null;
    }
    this.fail(run, item, problem.error);
    return null;
  }

  private fail(run: ActiveRun, item: AiRunItem, error: NonNullable<AiRunItem['error']>): void {
    item.status = 'failed';
    item.error = error;
    if (++run.failedInRow >= MAX_FAILED_IN_A_ROW) {
      this.finish(run, 'stopped', { code: 'repeated_failures', message: `Several texts in a row could not be written. The last reason: ${error.message}` });
    } else {
      this.app.repos.ai.saveRun(run.row);
    }
  }

  private finish(run: ActiveRun, status: 'done' | 'stopped' | 'canceled', stop: AiRunRow['stop']): void {
    run.over = true;
    this.active.delete(run.row.projectId);
    this.app.repos.ai.saveRun(ended(run.row, status, stop));
    run.abort.abort();
  }

  // ------------------------------------------------------------------ what to start by itself

  private runsOf(projectId: string | null): ActiveRun[] {
    return [...this.active.values()].filter((r) => projectId === null || r.row.projectId === projectId);
  }

  private leftBehind(ctx: SlotContext): Subject[] {
    const [last] = this.app.repos.ai.listRuns(ctx.scope.project.id);
    if (last?.stop?.code !== INTERRUPTED.code) return [];
    return last.items
      .filter((i) => i.status === 'waiting' && subjectExists(ctx, i.slot, i.subjectId))
      .map(({ slot, subjectId }) => ({ slot, subjectId }));
  }

  private leaveAlone(ctx: SlotContext, subject: Subject): boolean {
    const { ai } = this.app.repos;
    const projectId = ctx.scope.project.id;
    if (ai.textsWereDeleted(projectId)) return true;
    const wanted = { ...subject, sourceHash: contentKey(ctx, subject.slot, subject.subjectId).sourceHash };
    const gaveUp = (run: AiRunRow, item: AiRunItem): boolean => sameText(item, wanted) && (item.status === 'failed' || run.status === 'canceled');
    return ai.listRuns(projectId).some((run) => run.items.some((item) => gaveUp(run, item)));
  }
}

const sameText = (a: Subject & { sourceHash: string }, b: Subject & { sourceHash: string }): boolean =>
  a.slot === b.slot && a.subjectId === b.subjectId && a.sourceHash === b.sourceHash;

const whoAsks = (run: ActiveRun): 'user' | 'automatic' => (run.row.trigger === 'user' ? 'user' : 'automatic');

/** What was being written goes back to waiting: it was not finished and it did not fail. */
function ended(row: AiRunRow, status: 'done' | 'stopped' | 'canceled', stop: AiRunRow['stop']): AiRunRow {
  for (const item of row.items) if (item.status === 'writing') item.status = 'waiting';
  return Object.assign(row, { status, stop });
}
