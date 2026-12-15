import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createOpenCodeProbeDiagnostic } from '../dist/adapters/providers/createClaudeCloseDiagnostic.js';
import { captureNativeProbeDiagnostics } from './fixtures/opencode-probe-diagnostics.ts';

const prefix = 'legacy-agent-host: opencode-probe ';
const original = {
  profileHash: 'a'.repeat(64),
  commandHash: 'b'.repeat(64),
  probeDigest: 'c'.repeat(64),
  phase: 'driver-open',
  sequence: 3,
  elapsedMs: 20,
};
const line = (value: unknown) => Buffer.from(prefix + JSON.stringify(value) + '\n');

test('native receipt retains fragmented original producer timings without raw identities', () => {
  const capture = captureNativeProbeDiagnostics(3);
  let clock = 100;
  const observe = createOpenCodeProbeDiagnostic(
    { profileId: 'TEST-private-profile', configRevision: 'TEST-private-revision' },
    'TEST-private-command',
    'c'.repeat(64),
    (text) => {
      const bytes = Buffer.from(text);
      for (let index = 0; index < bytes.length; index += 7)
        capture.accept(bytes.subarray(index, index + 7));
    },
    () => clock
  );
  observe('run');
  clock += 20;
  observe('driver-open');
  clock += 30;
  observe('driver-readiness-currentness-summary', { currentCalls: 7, currentElapsedMs: 25 });
  assert.deepEqual(
    capture.entries.map((row) => [row.epoch, row.phase, row.sequence, row.elapsedMs]),
    [
      [3, 'run', 1, 0],
      [3, 'driver-open', 2, 20],
      [3, 'driver-readiness-currentness-summary', 2, 50],
    ]
  );
  assert.equal(capture.entries[2]?.currentCalls, 7);
  assert.equal(capture.entries[2]?.currentElapsedMs, 25);
  assert.ok(capture.entries.every(Object.isFrozen));
  assert.equal(JSON.stringify(capture.entries).includes('TEST-private'), false);
});

test('native probe retention rejects malformed records, bounds lines and excludes payloads', () => {
  const capture = captureNativeProbeDiagnostics(1);
  for (const invalid of [
    null,
    [],
    { ...original, profileHash: 'TEST-secret' },
    { ...original, phase: 'TEST-secret' },
    { ...original, sequence: 0 },
    { ...original, elapsedMs: -1 },
    { ...original, elapsedMs: Number.MAX_SAFE_INTEGER },
    {
      ...original,
      phase: 'driver-readiness-currentness-summary',
      currentCalls: 1.5,
      currentElapsedMs: 3,
    },
  ])
    capture.accept(line(invalid));
  capture.accept(Buffer.from(prefix + '{invalid}\n' + 'TEST-raw-secret\n'));
  capture.accept(line({ ...original, payload: 'x'.repeat(3000) }));
  assert.deepEqual(capture.entries, []);
  capture.accept(line({ ...original, payload: 'TEST-secret', currentCalls: 'TEST-secret' }));
  assert.deepEqual(capture.entries, [{ epoch: 1, ...original }]);
  assert.equal(JSON.stringify(capture.entries).includes('TEST-secret'), false);
});

test('each original Host retains at most 256 projected observations and an independent line buffer', () => {
  const first = captureNativeProbeDiagnostics(1),
    second = captureNativeProbeDiagnostics(2);
  const bytes = line(original);
  first.accept(bytes.subarray(0, 13));
  second.accept(bytes);
  for (let index = 0; index < 300; index++) first.accept(index === 0 ? bytes.subarray(13) : bytes);
  assert.equal(first.entries.length, 256);
  assert.equal(second.entries.length, 1);
  assert.ok(first.entries.every((row) => row.epoch === 1));
  assert.equal(second.entries[0]?.epoch, 2);
  Array.prototype.pop.call(first.entries);
  assert.equal(first.entries.length, 256);
});
