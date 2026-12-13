/**
 * One PSF worker shared by every figure in the article. Requests run one at a
 * time, in order, and results are cached by geometry and light, so a figure
 * that steps back to a frame it has shown doesn't compute it again. A newer
 * request from the same owner replaces that owner's request still waiting in
 * the queue (a drag only needs its latest position). Falls back to the main
 * thread when a worker can't be created.
 */
import type { PsfOptions, PsfResult, TelescopeConfig } from '../config/types';
import { computePsf } from '../physics/psf';
import type { PsfRequest, PsfResponse } from '../worker/protocol';
import PsfWorker from '../worker/psf.worker?worker&inline';

/** Sampling shared with the Telescopes and Camera tabs: 256 px pupil, ×2 padding, 256 px crop. */
export const ARTICLE_PSF_OPTIONS: PsfOptions = { pupilSize: 256, pad: 2, cropSize: 256, bandSamples: 15 };

/** Rejection reason for a request replaced by a newer one from the same owner. */
export class ReplacedError extends Error {
  constructor() {
    super('replaced by a newer request');
    this.name = 'ReplacedError';
  }
}

interface Job {
  id: number;
  key: string;
  owner: object;
  config: TelescopeConfig;
  options: PsfOptions;
  resolve: (r: PsfResult) => void;
  reject: (e: Error) => void;
  /** Other callers waiting on the same result: the job is never replaced while they wait. */
  shared: boolean;
}

/** Results kept: each is about 0.5 MB (a 256² PSF and a 256² pupil). */
const CACHE_SIZE = 40;

export class PsfQueue {
  private worker: Worker | null = null;
  private readonly waiting: Job[] = [];
  private running: Job | null = null;
  private nextId = 1;
  private readonly cache = new Map<string, PsfResult>();

  private ensureWorker(): void {
    if (this.worker) return;
    try {
      const w = new PsfWorker();
      w.onmessage = (ev: MessageEvent<PsfResponse>) => this.onResponse(ev.data);
      w.onerror = (ev: Event) => {
        ev.preventDefault?.();
        this.fallBack();
      };
      this.worker = w;
    } catch {
      this.worker = null;
      this.useMainThread = true;
    }
  }

  private useMainThread = false;

  /** The PSF of `config` in `options`' light; from the cache when it has been computed. */
  compute(owner: object, config: TelescopeConfig, options: PsfOptions): Promise<PsfResult> {
    const key = JSON.stringify([config, options]);
    const hit = this.cache.get(key);
    if (hit) {
      // Refresh its place in the cache.
      this.cache.delete(key);
      this.cache.set(key, hit);
      return Promise.resolve(hit);
    }
    // The same request already queued or running: share it.
    const same = this.running?.key === key ? this.running : this.waiting.find((j) => j.key === key);
    if (same) {
      same.shared = true;
      return new Promise((resolve, reject) => {
        const { resolve: r0, reject: e0 } = same;
        same.resolve = (r) => {
          r0(r);
          resolve(r);
        };
        same.reject = (e) => {
          e0(e);
          reject(e);
        };
      });
    }
    return new Promise((resolve, reject) => {
      // Replace this owner's request that hasn't started yet, unless another caller shares it.
      const i = this.waiting.findIndex((j) => j.owner === owner && !j.shared);
      if (i >= 0) this.waiting.splice(i, 1)[0].reject(new ReplacedError());
      this.waiting.push({ id: this.nextId++, key, owner, config, options, resolve, reject, shared: false });
      this.pump();
    });
  }

  /** Is this result cached already? */
  has(config: TelescopeConfig, options: PsfOptions): boolean {
    return this.cache.has(JSON.stringify([config, options]));
  }

  private pump(): void {
    if (this.running || this.waiting.length === 0) return;
    const job = this.waiting.shift()!;
    this.running = job;
    if (!this.useMainThread) this.ensureWorker();
    if (this.worker) {
      const req: PsfRequest = { type: 'compute', jobId: job.id, config: job.config, options: job.options };
      this.worker.postMessage(req);
      return;
    }
    // Main thread: defer, so the caller's frame can finish first.
    setTimeout(() => {
      if (this.running !== job) return;
      try {
        this.finish(job, computePsf(job.config, job.options));
      } catch (e) {
        this.fail(job, e instanceof Error ? e : new Error(String(e)));
      }
    }, 0);
  }

  private onResponse(res: PsfResponse): void {
    const job = this.running;
    if (!job || res.jobId !== job.id) return;
    if (res.type === 'result') this.finish(job, res.result);
    else this.fail(job, new Error(res.message));
  }

  private finish(job: Job, result: PsfResult): void {
    this.running = null;
    this.cache.set(job.key, result);
    while (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value!);
    job.resolve(result);
    this.pump();
  }

  private fail(job: Job, e: Error): void {
    this.running = null;
    job.reject(e);
    this.pump();
  }

  /** Abandon the worker and run the current job, and the rest, on the main thread. */
  private fallBack(): void {
    if (!this.worker) return;
    this.worker.terminate();
    this.worker = null;
    this.useMainThread = true;
    const job = this.running;
    if (job) {
      this.running = null;
      this.waiting.unshift(job);
    }
    this.pump();
  }
}

/** The article's one queue. */
export const psfQueue = new PsfQueue();
