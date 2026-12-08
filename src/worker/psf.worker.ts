/// <reference lib="webworker" />
import { computePsf } from '../physics/psf';
import type { PsfRequest, PsfResponse } from './protocol';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (ev: MessageEvent<PsfRequest>) => {
  const req = ev.data;
  if (!req || req.type !== 'compute') return;
  let msg: PsfResponse;
  try {
    const t0 = performance.now();
    const result = computePsf(req.config, req.options);
    msg = { type: 'result', jobId: req.jobId, result, ms: performance.now() - t0 };
    // Transfer the large buffers instead of copying them.
    ctx.postMessage(msg, { transfer: [result.data.buffer, result.pupil.buffer] });
    return;
  } catch (e) {
    msg = { type: 'error', jobId: req.jobId, message: e instanceof Error ? e.message : String(e) };
  }
  ctx.postMessage(msg);
};
