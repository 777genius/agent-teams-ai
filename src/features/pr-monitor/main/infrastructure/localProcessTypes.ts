/** Main-only native process facts. Raw command lines never cross the host boundary. */
export interface LocalProcessRecord {
  readonly pid: number;
  readonly parentPid: number;
  readonly cwd: string;
  readonly command: string;
  readonly startedAt: number;
  readonly startIdentity: string;
}

export interface LocalProcessRead {
  readonly processes: readonly LocalProcessRecord[];
  readonly coverage: 'complete' | 'partial' | 'unavailable';
}

export interface LocalProcessSource {
  read(roots: readonly string[], signal: AbortSignal): Promise<LocalProcessRead>;
}

export const MAX_LOCAL_PROCESSES = 128;
export const MAX_PROCESS_COMMAND_BYTES = 16_384;
