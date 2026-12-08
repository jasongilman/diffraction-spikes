import type { PsfOptions, PsfResult, TelescopeConfig } from '../config/types';
import { computePsf } from '../physics/psf';
import type { PsfRequest, PsfResponse } from './protocol';
import PsfWorker from './psf.worker?worker&inline';

/** Rejection reason for a compute() call replaced by a newer one. */
export class SupersededError extends Error {
  constructor() {
    super('PSF computation superseded by a newer request');
    this.name = 'SupersededError';
  }
}

interface PendingJob {
  jobId: number;
  config: TelescopeConfig;
  options?: PsfOptions;
  resolve: (r: PsfResult) => void;
  reject: (e: Error) => void;
}

/**
 * Computes PSFs off the main thread. Latest-wins: only the most recent
 * request resolves. Falls back to (deferred) main-thread computation when a
 * worker cannot be created or fails (e.g. a CSP that forbids blob workers).
 */
export class PsfClient {
  private worker: Worker | null = null;
  private pending: PendingJob | null = null;
  private nextId = 1;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor() {
    try {
      const w = new PsfWorker();
      w.onmessage = (ev: MessageEvent<PsfResponse>) => this.onResponse(ev.data);
      w.onerror = (ev: Event) => {
        ev.preventDefault?.();
        this.fallBack();
      };
      w.onmessageerror = () => this.fallBack();
      this.worker = w;
    } catch {
      this.worker = null;
    }
  }

  get usingWorker(): boolean {
    return this.worker !== null;
  }

  compute(config: TelescopeConfig, options?: PsfOptions): Promise<PsfResult> {
    if (this.disposed) return Promise.reject(new Error('PsfClient has been disposed'));
    this.supersede();
    return new Promise<PsfResult>((resolve, reject) => {
      this.pending = { jobId: this.nextId++, config, options, resolve, reject };
      this.dispatch(this.pending);
    });
  }

  dispose(): void {
    this.disposed = true;
    this.supersede();
    this.worker?.terminate();
    this.worker = null;
  }

  private supersede(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const old = this.pending;
    this.pending = null;
    old?.reject(new SupersededError());
  }

  private dispatch(job: PendingJob): void {
    if (this.worker) {
      const req: PsfRequest = { type: 'compute', jobId: job.jobId, config: job.config, options: job.options };
      this.worker.postMessage(req);
      return;
    }
    // Main-thread fallback: defer so the caller's frame can finish first.
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.pending !== job) return;
      this.pending = null;
      try {
        job.resolve(computePsf(job.config, job.options));
      } catch (e) {
        job.reject(e instanceof Error ? e : new Error(String(e)));
      }
    }, 0);
  }

  private onResponse(res: PsfResponse): void {
    const job = this.pending;
    if (!job || res.jobId !== job.jobId) return; // stale
    this.pending = null;
    if (res.type === 'result') job.resolve(res.result);
    else job.reject(new Error(res.message));
  }

  /** Abandon the worker and re-run any outstanding job on the main thread. */
  private fallBack(): void {
    if (!this.worker) return;
    this.worker.terminate();
    this.worker = null;
    if (this.pending && !this.disposed) this.dispatch(this.pending);
  }
}
