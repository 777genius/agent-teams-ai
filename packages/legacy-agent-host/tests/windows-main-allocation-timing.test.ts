import assert from 'node:assert/strict';
import test from 'node:test';
import { createWindowsAllocationTiming } from '../dist/owned-process/RetainedWindowsAllocation.js';

// Main allocation can stall while checking its original launcher source.
// Finite timing observations cannot change allocation or cleanup outcomes.
test('retains bounded Main admission phases without private state', () => {
  let now = 10;
  const rows: unknown[] = [];
  const observe = createWindowsAllocationTiming(
    (phase, elapsedMs) => rows.push({ phase, elapsedMs }),
    () => now
  );
  observe('entered');
  now = 25;
  observe('admission-returned');
  now = 23000;
  observe('launcher-returned');
  assert.deepEqual(rows, [
    { phase: 'entered', elapsedMs: 0 },
    { phase: 'admission-returned', elapsedMs: 15 },
    { phase: 'launcher-returned', elapsedMs: 22990 },
  ]);
  for (let i = 0; i < 20; i++) observe('retained');
  assert.equal(rows.length, 20);
  assert.doesNotThrow(() =>
    createWindowsAllocationTiming(() => {
      throw new Error('private');
    })('entered')
  );
});
