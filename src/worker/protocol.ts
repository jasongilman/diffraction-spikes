import type { PsfOptions, PsfResult, TelescopeConfig } from '../config/types';

export interface PsfRequest {
  type: 'compute';
  jobId: number;
  config: TelescopeConfig;
  /** Sampling, and the light's band: options.bandwidth (Δλ/λ0, 0 = one wavelength) and bandSamples. */
  options?: PsfOptions;
}

export type PsfResponse =
  | { type: 'result'; jobId: number; result: PsfResult; ms: number }
  | { type: 'error'; jobId: number; message: string };
