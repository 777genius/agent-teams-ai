import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

/** `false` = the child exited between reads; a still-present child must keep the same birth. */
export function sameChildAfterAncestryRead(started: string, after: string | undefined): boolean {
  if (after === undefined) return false;
  assert.equal(after, started, 'same original child before and after ancestry read');
  return true;
}

const psBirth = (pid: number): string => execFileSync('/bin/ps', ['-p', String(pid), '-o', 'lstart='], {
  encoding: 'utf8', timeout: 3000,
}).trim();
/** Process start time; `undefined` only when the pid is absent from the process table (never for a live pid). */
export function readProcessBirth(pid: number, exists: () => boolean, read: (pid: number) => string = psBirth): string | undefined {
  let failure: unknown;
  try {
    const value = read(pid);
    if (value) return value;
    failure = new Error('empty process start time for a live pid');
  } catch (error) { failure = error; }
  if (!exists()) return undefined;
  throw failure;
}
