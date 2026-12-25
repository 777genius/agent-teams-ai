import assert from 'node:assert/strict';

/** `false` = the child exited between reads; a still-present child must keep the same birth. */
export function sameChildAfterAncestryRead(started: string, after: string | undefined): boolean {
  if (after === undefined) return false;
  assert.equal(after, started, 'same original child before and after ancestry read');
  return true;
}
