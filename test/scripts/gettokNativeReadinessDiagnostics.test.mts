import assert from 'node:assert/strict';
import test from 'node:test';

import { createNativeReadinessObserver } from '../../scripts/e2e/gettok-native/readinessDiagnostics.mts';

await test('readiness observation has exactly three closed rows and finite monotonic timings', () => {
  let clock = 100;
  const observer = createNativeReadinessObserver(() => clock);
  clock = 105;
  const finish = observer.begin('ui-progress-read');
  clock = 112;
  finish('returned');
  clock = 120;
  const snapshot = observer.stop();
  assert.deepEqual(snapshot, {
    diagnosticOnly: true,
    elapsedMs: 20,
    clockUnavailable: false,
    staleStatusReads: 0,
    phases: [
      {
        phase: 'ui-progress-read',
        calls: 1,
        returned: 1,
        rejected: 0,
        pending: 0,
        lastOrdinal: 1,
        lastStartedMs: 5,
        lastEndedMs: 12,
        lastDurationMs: 7,
        lastResult: 'returned',
      },
      ...(['fresh-host-status', 'closing-ui-progress'] as const).map((phase) => ({
        phase,
        calls: 0,
        returned: 0,
        rejected: 0,
        pending: 0,
        lastOrdinal: null,
        lastStartedMs: null,
        lastEndedMs: null,
        lastDurationMs: null,
        lastResult: null,
      })),
    ],
  });
});

await test('a pending fresh read stays pending after the original Promise resolves late', async () => {
  let clock = 0;
  const observer = createNativeReadinessObserver(() => clock);
  observer.begin('ui-progress-read')('returned');
  const finish = observer.begin('fresh-host-status');
  const original = Promise.withResolvers<object>();
  const privateValue = { secret: 'PRIVATE_RESPONSE_NOT_RETAINED' };
  clock = 240_000;
  const snapshot = observer.stop();
  const saved = JSON.stringify(snapshot);
  original.resolve(privateValue);
  const value = await original.promise;
  finish('returned');
  assert.equal(value, privateValue);
  assert.equal(snapshot.phases[1]?.pending, 1);
  assert.equal(snapshot.phases[1]?.lastResult, 'pending');
  assert.equal(snapshot.phases[1]?.lastEndedMs, null);
  assert.equal(snapshot.phases[2]?.calls, 0);
  assert.equal(JSON.stringify(snapshot), saved);
  assert(!saved.includes(privateValue.secret));
});

await test('a pending closing UI read remains distinguishable from a completed fresh status', () => {
  const observer = createNativeReadinessObserver(() => 10);
  observer.begin('ui-progress-read')('returned');
  observer.begin('fresh-host-status')('returned');
  observer.begin('closing-ui-progress');
  const snapshot = observer.stop();
  assert.deepEqual(
    snapshot.phases.map((row) => [row.phase, row.returned, row.pending]),
    [
      ['ui-progress-read', 1, 0],
      ['fresh-host-status', 1, 0],
      ['closing-ui-progress', 0, 1],
    ]
  );
  assert.equal(snapshot.phases[2]?.lastOrdinal, 3);
});

await test('stale status rejections are counted separately while the original successor stays fresh', () => {
  let clock = 0;
  const observer = createNativeReadinessObserver(() => clock);
  observer.begin('fresh-host-status')('rejected');
  observer.noteStaleStatus();
  clock = 1000;
  const finish = observer.begin('fresh-host-status');
  clock = 1200;
  finish('returned');
  finish('rejected');
  const snapshot = observer.stop();
  assert.equal(snapshot.staleStatusReads, 1);
  assert.deepEqual(snapshot.phases[1], {
    phase: 'fresh-host-status',
    calls: 2,
    returned: 1,
    rejected: 1,
    pending: 0,
    lastOrdinal: 2,
    lastStartedMs: 1000,
    lastEndedMs: 1200,
    lastDurationMs: 200,
    lastResult: 'returned',
  });
});

await test('throwing diagnostic clocks cannot replace an original read rejection', async () => {
  const originalError = new Error('PRIVATE_ORIGINAL_ERROR');
  const observer = createNativeReadinessObserver(() => {
    throw new Error('PRIVATE_CLOCK_ERROR');
  });
  const original = Promise.reject(originalError);
  const finish = observer.begin('fresh-host-status');
  let caught: unknown;
  try {
    await original;
    finish('returned');
  } catch (error) {
    finish('rejected');
    caught = error;
  }
  const snapshot = observer.stop();
  assert.equal(caught, originalError);
  assert.equal(snapshot.clockUnavailable, true);
  assert.equal(snapshot.elapsedMs, null);
  assert.equal(snapshot.phases[1]?.rejected, 1);
  assert.equal(snapshot.phases[1]?.lastDurationMs, null);
  assert(!JSON.stringify(snapshot).includes('PRIVATE_'));
});

await test('nonfinite and backwards clocks produce closed unavailable timing instead of invalid numbers', () => {
  const values = [100, 110, 105, Number.POSITIVE_INFINITY, Number.NaN];
  let index = 0;
  const observer = createNativeReadinessObserver(() => values[index++] ?? Number.NaN);
  observer.begin('ui-progress-read')('returned');
  observer.begin('fresh-host-status');
  const snapshot = observer.stop();
  assert.equal(snapshot.clockUnavailable, true);
  assert.equal(snapshot.elapsedMs, null);
  assert.equal(snapshot.phases[0]?.lastStartedMs, 10);
  assert.equal(snapshot.phases[0]?.lastEndedMs, null);
  assert.equal(snapshot.phases[0]?.lastDurationMs, null);
  assert.equal(snapshot.phases[1]?.lastStartedMs, null);
  assert(!JSON.stringify(snapshot).includes('NaN'));
});

await test('many UI reads retain only three summaries and cannot evict the pending fresh phase', () => {
  const observer = createNativeReadinessObserver(() => 0);
  for (let i = 0; i < 1000; i++) observer.begin('ui-progress-read')('returned');
  observer.begin('fresh-host-status');
  const snapshot = observer.stop();
  assert.equal(snapshot.phases.length, 3);
  assert.equal(snapshot.phases[0]?.calls, 1000);
  assert.equal(snapshot.phases[1]?.pending, 1);
  assert.equal(snapshot.phases[1]?.lastOrdinal, 1001);
  assert(JSON.stringify(snapshot).length < 1500);
});

await test('stop freezes before evidence, is idempotent, and ignores every late observer callback', () => {
  let clockReads = 0;
  const observer = createNativeReadinessObserver(() => ++clockReads);
  const finish = observer.begin('closing-ui-progress');
  const snapshot = observer.stop();
  const saved = JSON.stringify(snapshot);
  const readsAtStop = clockReads;
  finish('rejected');
  observer.begin('ui-progress-read')('returned');
  observer.noteStaleStatus();
  assert.equal(observer.stop(), snapshot);
  assert.equal(clockReads, readsAtStop);
  assert.equal(JSON.stringify(snapshot), saved);
  assert(Object.isFrozen(snapshot));
  assert(Object.isFrozen(snapshot.phases));
  assert(snapshot.phases.every((row) => Object.isFrozen(row)));
  assert.equal(Reflect.set(snapshot.phases[0] ?? {}, 'calls', 999), false);
});
