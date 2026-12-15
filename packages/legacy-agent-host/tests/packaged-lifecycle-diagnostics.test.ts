import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { createPackagedLifecycleDiagnostics } from './fixtures/native-opencode-team/packaged-lifecycle-diagnostics.ts';

class MemoryHost extends EventEmitter {
  stdin = new EventEmitter();
}

await test('original cancellation, input finish and exit retain their observed order and epoch', () => {
  let now = 10;
  const capture = createPackagedLifecycleDiagnostics(() => now);
  const host = new MemoryHost();
  let originalExit: unknown;
  host.once('exit', (code, signal) => { originalExit = { code, signal }; });
  capture.observe(host, 2);
  now = 20; capture.mark('cold-restore-started', 2);
  now = 25; capture.mark('cancellation-observed', 2);
  now = 26; host.stdin.emit('finish');
  now = 30; host.emit('exit', 1, null);
  now = 31; host.emit('close', 1, null);
  now = 32; capture.mark('cleanup-settled', 2);
  const observed = capture.stop();
  assert.deepEqual(originalExit, { code: 1, signal: null });
  assert.deepEqual(observed.events.map(({ event, elapsedMs, epoch }) => ({ event, elapsedMs, epoch })), [
    { event: 'host-started', elapsedMs: 0, epoch: 2 },
    { event: 'cold-restore-started', elapsedMs: 10, epoch: 2 },
    { event: 'cancellation-observed', elapsedMs: 15, epoch: 2 },
    { event: 'host-input-ended', elapsedMs: 16, epoch: 2 },
    { event: 'host-exit', elapsedMs: 20, epoch: 2 },
    { event: 'host-close', elapsedMs: 21, epoch: 2 },
    { event: 'cleanup-settled', elapsedMs: 22, epoch: 2 },
  ]);
  assert.deepEqual(observed.events.map(entry => entry.ordinal), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(observed.events[4], { ordinal: 5, event: 'host-exit', epoch: 2,
    elapsedMs: 20, exitCode: 1, signalCode: null });
});

await test('an original Host error preceding cancellation keeps its order and original error identity', () => {
  const capture = createPackagedLifecycleDiagnostics(() => 10);
  const host = new MemoryHost(), original = new Error('TEST-private-error');
  let actual: unknown;
  host.once('error', error => { actual = error; });
  capture.observe(host, 2);
  host.emit('error', original);
  host.emit('exit', 1, null);
  capture.mark('cancellation-observed', 2);
  assert.equal(actual, original);
  const observed = capture.stop();
  assert.deepEqual(observed.events.map(entry => entry.event), [
    'host-started', 'host-error', 'host-exit', 'cancellation-observed',
  ]);
  assert.equal(JSON.stringify(observed).includes('TEST-private-error'), false);
});

await test('existing runtime-open stderr decoder retains its closed refusal and drops private bytes', () => {
  const capture = createPackagedLifecycleDiagnostics(() => 10);
  const line = Buffer.from('legacy-agent-host: runtime-open ' + JSON.stringify({
    source: 'runtime', phase: 'driver-open', category: 'held', observedAtMs: 1234,
    profileHash: 'a'.repeat(64), configurationHash: 'b'.repeat(64),
    rawError: 'TEST-private-secret', path: '/TEST-private-path',
  }) + '\n');
  capture.accept(Buffer.from('Error: TEST-private-stack\n'), 2);
  capture.accept(line.subarray(0, 17), 2);
  capture.accept(line.subarray(17), 2);
  capture.accept(line, 2);
  const observed = capture.stop();
  assert.deepEqual(observed.stderr.entries, [{ epoch: 2, event: 'runtime-open-failed',
    source: 'runtime', phase: 'driver-open', category: 'held', observedAtMs: 1234 }]);
  assert.deepEqual(observed.events.map(entry => entry.event), ['runtime-open-refused']);
  const text = JSON.stringify(observed);
  for (const privateValue of ['TEST-private', 'a'.repeat(64), 'b'.repeat(64)])
    assert.equal(text.includes(privateValue), false);
});

await test('the existing stderr byte bound rejects oversized input without replacing a later valid refusal', () => {
  const capture = createPackagedLifecycleDiagnostics(() => 10);
  capture.accept(Buffer.alloc(64 * 1024 + 1, 0x61), 2);
  capture.accept(Buffer.from('legacy-agent-host: runtime-open ' + JSON.stringify({
    source: 'factory', phase: 'driver-open', category: 'aborted', observedAtMs: 1234,
  }) + '\n'), 2);
  const observed = capture.stop();
  assert.equal(observed.stderr.limited, true);
  assert.equal(observed.stderr.entries.length, 1);
  assert.equal(observed.stderr.entries[0]?.category, 'aborted');
});

await test('lifecycle retention is bounded and reports every omitted event', () => {
  const capture = createPackagedLifecycleDiagnostics(() => 10);
  for (let i = 0; i < 140; i++) capture.mark('cold-recover-started', 2);
  const observed = capture.stop();
  assert.equal(observed.events.length, 128);
  assert.equal(observed.events.at(-1)?.ordinal, 128);
  assert.equal(observed.overflow, 12);
});

await test('throwing or backwards diagnostic clocks cannot affect original process listeners', () => {
  let reads = 0;
  const capture = createPackagedLifecycleDiagnostics(() => {
    reads++;
    if (reads === 2) throw new Error('TEST clock');
    return reads === 1 ? 10 : 9;
  });
  const host = new MemoryHost();
  let exited = false;
  host.once('exit', () => { exited = true; });
  capture.observe(host, 2);
  assert.doesNotThrow(() => host.emit('exit', 1, null));
  assert.equal(exited, true);
  const observed = capture.stop();
  assert.equal(observed.clockFailures, 2);
  assert.ok(observed.events.every(entry => entry.elapsedMs === null));
});

await test('stop removes only owned listeners, is idempotent and returns isolated records', () => {
  const capture = createPackagedLifecycleDiagnostics(() => 10), host = new MemoryHost();
  let originalCalls = 0;
  host.on('exit', () => { originalCalls++; });
  capture.observe(host, 1);
  const first = capture.stop();
  assert.equal(host.listenerCount('exit'), 1);
  assert.equal(host.listenerCount('close'), 0);
  assert.equal(host.listenerCount('error'), 0);
  assert.equal(host.stdin.listenerCount('finish'), 0);
  host.emit('exit', 0, null);
  assert.equal(originalCalls, 1);
  capture.mark('cancellation-observed', 1);
  capture.observe(new MemoryHost(), 2);
  assert.deepEqual(capture.stop(), first);
  first.events[0]!.ordinal = 999;
  assert.equal(capture.stop().events[0]?.ordinal, 1);
});
