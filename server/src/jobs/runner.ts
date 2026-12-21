/**
 * In-process job queue (concurrency 1). Each running job gets an AbortController;
 * cancellation aborts the signal and the executor records the 'canceled' state.
 * Job state itself is persisted by the executor (see analyze.ts), not here.
 */

export type JobExecutor = (jobId: string, signal: AbortSignal) => Promise<void>;

/** abort reason used when the server is shutting down (job is marked failed + retryable, not canceled) */
export const SHUTDOWN_REASON = 'server-shutdown';

interface Running {
  jobId: string;
  projectId: string;
  controller: AbortController;
  done: Promise<void>;
}

export class JobRunner {
  private readonly queue: { jobId: string; projectId: string }[] = [];
  private current: Running | null = null;
  private executor: JobExecutor | null = null;
  private stopped = false;
  private idleWaiters: (() => void)[] = [];

  constructor(private readonly onError: (err: unknown, jobId: string) => void = () => {}) {}

  setExecutor(fn: JobExecutor): void {
    this.executor = fn;
    this.pump();
  }

  enqueue(jobId: string, projectId: string): void {
    if (this.stopped) return;
    if (this.queue.some((q) => q.jobId === jobId) || this.current?.jobId === jobId) return;
    this.queue.push({ jobId, projectId });
    // start on the next tick so the HTTP response (with the queued job) is sent first
    setImmediate(() => this.pump());
  }

  isQueued(jobId: string): boolean {
    return this.queue.some((q) => q.jobId === jobId);
  }

  isRunning(jobId: string): boolean {
    return this.current?.jobId === jobId;
  }

  runningJobId(): string | null {
    return this.current?.jobId ?? null;
  }

  runningProjectId(): string | null {
    return this.current?.projectId ?? null;
  }

  queuedCount(): number {
    return this.queue.length;
  }

  /**
   * 'dequeued' - job removed before it started (caller records the canceled state);
   * 'signalled' - running job aborted (executor records the canceled state when it unwinds);
   * 'inactive' - job is neither queued nor running.
   */
  cancel(jobId: string): 'dequeued' | 'signalled' | 'inactive' {
    const i = this.queue.findIndex((q) => q.jobId === jobId);
    if (i >= 0) {
      this.queue.splice(i, 1);
      this.notifyIdle();
      return 'dequeued';
    }
    if (this.current?.jobId === jobId) {
      this.current.controller.abort();
      return 'signalled';
    }
    return 'inactive';
  }

  /** Remove queued jobs of a project and abort its running job; resolves when it has unwound (or timeout). */
  async cancelProject(projectId: string, timeoutMs = 15_000): Promise<string[]> {
    const removed: string[] = [];
    for (let i = this.queue.length - 1; i >= 0; i--) {
      if (this.queue[i].projectId === projectId) {
        removed.push(this.queue[i].jobId);
        this.queue.splice(i, 1);
      }
    }
    const cur = this.current;
    if (cur && cur.projectId === projectId) {
      cur.controller.abort();
      await Promise.race([cur.done, new Promise((r) => setTimeout(r, timeoutMs).unref?.())]);
    }
    this.notifyIdle();
    return removed;
  }

  /** resolves when nothing is queued or running */
  idle(): Promise<void> {
    if (!this.current && this.queue.length === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  /** Stop accepting work, abort the running job (as a shutdown) and wait for it to unwind. Returns ids of jobs that were still queued. */
  async stop(timeoutMs = 10_000): Promise<string[]> {
    this.stopped = true;
    const pending = this.queue.splice(0).map((q) => q.jobId);
    const cur = this.current;
    if (cur) {
      cur.controller.abort(SHUTDOWN_REASON);
      await Promise.race([cur.done, new Promise((r) => setTimeout(r, timeoutMs).unref?.())]);
    }
    this.notifyIdle();
    return pending;
  }

  private notifyIdle(): void {
    if (this.current || this.queue.length) return;
    const waiters = this.idleWaiters.splice(0);
    for (const w of waiters) w();
  }

  private pump(): void {
    if (this.current || this.stopped || !this.executor) return;
    const next = this.queue.shift();
    if (!next) {
      this.notifyIdle();
      return;
    }
    const controller = new AbortController();
    const exec = this.executor;
    const running: Running = {
      jobId: next.jobId,
      projectId: next.projectId,
      controller,
      done: Promise.resolve(),
    };
    this.current = running;
    running.done = (async () => {
      try {
        await exec(next.jobId, controller.signal);
      } catch (err) {
        this.onError(err, next.jobId);
      } finally {
        this.current = null;
        if (this.stopped) this.notifyIdle();
        else setImmediate(() => this.pump());
      }
    })();
  }
}
