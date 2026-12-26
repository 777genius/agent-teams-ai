import assert from 'node:assert/strict';

type Row = Record<string, unknown>;

/**
 * A pending open held by a guarded Quit keeps its uncertainty until the next Host starts. A Quit
 * that confirmed the process stop leaves a custody marker, so that Host may release the record
 * (one activity step, `open-refused`); a Quit that could not confirm leaves it held unchanged.
 * Nothing else about the record may differ.
 */
export function assertColdPendingOpenSession(actual: Row, original: Row, message: string): void {
  const retained =
    original.phase === 'held' &&
    original.custody === 'unknown' &&
    original.diagnostic === 'open-unknown';
  if (!retained) return assert.deepEqual(actual, original, message);
  const released = {
    ...original,
    phase: 'closed',
    custody: 'released',
    diagnostic: 'open-refused',
    activitySequence: Number(original.activitySequence) + 1,
  };
  const same = (expected: Row) => {
    try {
      assert.deepEqual(actual, expected);
      return true;
    } catch {
      return false;
    }
  };
  assert.ok(same(original) || same(released), message);
}
