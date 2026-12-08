import type { PsfOptions, PsfResult, TelescopeConfig } from '../config/types';

export interface PsfRequest {
  type: 'compute';
  jobId: number;
  config: TelescopeConfig;
  options?: PsfOptions;
}

export type PsfResponse =
  | { type: 'result'; jobId: number; result: PsfResult; ms: number }
  | { type: 'error'; jobId: number; message: string };
