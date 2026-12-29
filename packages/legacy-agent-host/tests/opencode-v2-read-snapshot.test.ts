import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readOpenCodeV2Snapshot } from '../dist/adapters/providers/OpenCodeV2ReadOnlySnapshot.js';

import type { OpenCodeV2ReadOnlyClient } from '../dist/adapters/providers/OpenCodeV2ReadOnlySnapshot.js';
import type { OpenCodeV2TransportConfig } from '@agent-teams/provider-implementations/opencode';

const snapshotEvent = 'agent-teams:opencode-v2:read-snapshot-settled';
function observeSnapshot(listener: (value: Readonly<Record<string, unknown>>) => unknown): () => void {
  process.on(snapshotEvent, listener);
  return () => { process.off(snapshotEvent, listener); };
}

function fixture() {
  let current = true, fullReads = 0, requests = 0, unknownCleanup = 0;
  let onFullRead = (_count: number): void => undefined;
  const config: OpenCodeV2TransportConfig = {
    endpoint: 'http://127.0.0.1:43199', version: '2.1.4',
    directory: process.platform === 'win32' ? 'C:\\TEST\\readonly' : '/TEST/readonly',
    nativeSessionId: 'ses_TEST123', deadline: Date.now() + 10_000,
    readPassword: () => 'TEST-snapshot-password',
    fetchImpl: async (input, init) => {
      const request = new Request(input, init);
      assert.equal(request.method, 'GET');
      assert.equal(new URL(request.url).pathname, '/api/info');
      requests++;
      return Response.json({ pid: 1234, version: '2.1.4' });
    },
  };
  const authority = {
    assertCurrent: () => { if (!current) throw new Error('TEST-original-authority-revoked'); },
    assertLease: () => { if (!current) throw new Error('TEST-original-authority-revoked'); },
    assertCustody: async (_signal: AbortSignal) => { onFullRead(++fullReads); },
    cleanupUnknown: () => { unknownCleanup++; },
  };
  return { config, authority, revoke: () => { current = false; },
    onFullRead: (callback: (count: number) => void) => { onFullRead = callback; },
    counts: () => ({ fullReads, requests, unknownCleanup }) };
}

test('V2 read snapshot fences every GET and closes borrowed methods after settlement', async () => {
  const original = fixture();
  const borrowed: { client?: OpenCodeV2ReadOnlyClient } = {};
  const observed = await readOpenCodeV2Snapshot(original.config, original.authority, async client => {
    borrowed.client = client;
    assert.equal(Object.isFrozen(client), true);
    assert.deepEqual(Object.keys(client).sort(), [
      'builtinPluginsOnly', 'identity', 'instructions', 'readCatalog',
      'readMcp', 'readSession', 'savedPermissionsEmpty',
    ]);
    return client.identity();
  });
  assert.deepEqual(observed, { pid: 1234, version: '2.1.4' });
  assert.deepEqual(original.counts(), { fullReads: 2, requests: 1, unknownCleanup: 0 });
  assert.ok(borrowed.client);
  await assert.rejects(borrowed.client.identity());
  assert.equal(original.counts().requests, 1, 'a retained function cannot issue another request');

  const revoked = fixture();
  await assert.rejects(readOpenCodeV2Snapshot(revoked.config, revoked.authority, async client => {
    await client.identity();
    revoked.revoke();
    return client.identity();
  }));
  assert.deepEqual(revoked.counts(), { fullReads: 1, requests: 1, unknownCleanup: 0 },
    'authority loss prevents the second native GET and no result is accepted');
});

test('V2 read snapshot refuses final custody/authority/deadline loss and lazy results', async context => {
  let clock = Date.now();
  context.mock.method(Date, 'now', () => clock);
  for (const loss of ['image', 'authority', 'deadline'] as const) {
    const original = fixture();
    original.onFullRead(count => {
      if (count !== 2) return;
      if (loss === 'image') throw new Error('TEST-original-image-mismatch');
      if (loss === 'authority') original.revoke();
      if (loss === 'deadline') clock = original.config.deadline;
    });
    await assert.rejects(readOpenCodeV2Snapshot(original.config, original.authority,
      client => client.identity()), 'no positive result after the last awaited custody read');
    assert.deepEqual(original.counts(), { fullReads: 2, requests: 1, unknownCleanup: 0 });
  }
  const lazy = fixture();
  await assert.rejects(readOpenCodeV2Snapshot(lazy.config, lazy.authority, async client =>
    ({ later: client.identity })));
  assert.deepEqual(lazy.counts(), { fullReads: 1, requests: 0, unknownCleanup: 0 });

  const pending = fixture();
  await assert.rejects(readOpenCodeV2Snapshot(pending.config, pending.authority, async client => {
    void client.identity();
    return { premature: true };
  }), 'an unfinished native method cannot escape inside a positive snapshot');
  assert.equal(pending.counts().fullReads, 1);
});

test('V2 read snapshot checks the physical owner only at its brackets and leases each request', async () => {
  const original = fixture();
  let physical = 0, lease = 0, leaseCurrent = true;
  const current = original.authority.assertCurrent;
  original.authority.assertCurrent = () => { physical++; current(); };
  const authority = { ...original.authority,
    assertLease: () => { lease++; if (!leaseCurrent) throw new Error('TEST-lease-revoked'); } };
  await readOpenCodeV2Snapshot(original.config, authority, async client => {
    await client.identity(); await client.identity(); await client.identity();
  });
  assert.equal(physical, 5, 'custody brackets and the final result check stay physical');
  assert.ok(lease >= 9, 'every read, request and fetch is leased in process');
  const revoked = fixture();
  leaseCurrent = false;
  await assert.rejects(readOpenCodeV2Snapshot(revoked.config,
    { ...revoked.authority, assertLease: authority.assertLease }, client => client.identity()),
  /TEST-lease-revoked/);
  assert.equal(revoked.counts().requests, 0, 'a revoked lease issues no request');
});

test('snapshot observers cannot change native guards, cleanup, results or rejection settlement', async () => {
  const traces: string[][] = [];
  for (const observed of [false, true]) {
    const original = fixture(), trace: string[] = [];
    const current = original.authority.assertCurrent, custody = original.authority.assertCustody;
    const password = original.config.readPassword, fetcher = original.config.fetchImpl;
    assert.ok(fetcher);
    let capturedSignal: AbortSignal | undefined;
    original.authority.assertCurrent = () => { trace.push('current'); current(); };
    original.authority.assertCustody = (signal: AbortSignal) => {
      trace.push('custody'); capturedSignal = signal; return custody(signal);
    };
    original.config.readPassword = () => { trace.push('password'); return password(); };
    original.config.fetchImpl = (input, init) => { trace.push('fetch'); return fetcher(input, init); };
    const rows: Readonly<Record<string, unknown>>[] = [], stops: (() => void)[] = [];
    let frozen = false, changed = true, notifiedAfterAbort = false, thenReads = 0;
    if (observed) {
      stops.push(observeSnapshot(value => {
        frozen = Object.isFrozen(value); changed = Reflect.set(value, 'outcome', 'failed');
        notifiedAfterAbort = capturedSignal?.aborted === true;
        throw new Error('TEST-throwing-observer');
      }));
      stops.push(observeSnapshot(() => Promise.reject(new Error('TEST-rejected-observer'))));
      stops.push(observeSnapshot(() => Object.defineProperty({}, 'then', {
        get() { thenReads++; throw new Error('TEST-then-getter'); },
      })));
      stops.push(observeSnapshot(value => { rows.push(value); }));
    }
    try {
      const result = await readOpenCodeV2Snapshot(original.config, original.authority, client => client.identity());
      assert.deepEqual(result, { pid: 1234, version: '2.1.4' });
      assert.deepEqual(original.counts(), { fullReads: 2, requests: 1, unknownCleanup: 0 });
      await new Promise<void>(resolve => setImmediate(resolve));
      if (observed) {
        assert.equal(frozen, true); assert.equal(changed, false); assert.equal(notifiedAfterAbort, true);
        assert.equal(thenReads, 1); assert.equal(rows.length, 1);
        const row = rows[0]!; assert.equal(row.outcome, 'succeeded'); assert.equal(row.stage, 'complete');
        assert.equal(row.failedAtMs, null); assert.equal(row.localAborted, false); assert.equal(row.parentAborted, false);
        assert.equal(row.requests, 1); assert.equal(row.pendingReads, 0);
        assert.equal(row.parentDeadline, original.config.deadline);
        assert.ok(typeof row.deadline === 'number' && typeof row.parentDeadline === 'number' &&
          row.deadline <= row.parentDeadline);
        assert.ok(typeof row.startedAtMs === 'number' && typeof row.endedAtMs === 'number' &&
          row.startedAtMs <= row.endedAtMs);
        assert.ok(typeof row.finalCustodyStartedAtMs === 'number' &&
          row.startedAtMs <= row.finalCustodyStartedAtMs && row.finalCustodyStartedAtMs <= row.endedAtMs);
        assert.ok(typeof row.finalCustodyRemainingMs === 'number' &&
          row.finalCustodyRemainingMs >= 0 && row.finalCustodyRemainingMs <= 30_000);
      }
      traces.push(trace);
    } finally { for (const stop of stops) { stop(); stop(); } }
  }
  assert.deepEqual(traces[1], traces[0], 'diagnostics must not insert any currentness, custody, password or GET calls');
});

test('snapshot reports original failure and pre-cleanup abort flags without replacing the thrown object', async context => {
  let clock = 1_700_000_000_000;
  context.mock.method(Date, 'now', () => clock);
  for (const reason of ['callback', 'custody', 'deadline', 'parent-abort'] as const) {
    const original = fixture(), parent = new AbortController(), marker = Object.freeze({ kind: 'TEST-original' });
    original.config.signal = parent.signal;
    const rows: Readonly<Record<string, unknown>>[] = [];
    const stop = observeSnapshot(value => { rows.push(value); });
    const throwing = observeSnapshot(() => { throw new Error('TEST-observer'); });
    original.onFullRead(count => {
      if (count !== 2) return;
      if (reason === 'custody') throw marker;
      if (reason === 'deadline') clock = original.config.deadline;
    });
    try {
      const work = readOpenCodeV2Snapshot(original.config, original.authority, async client => {
        const result = await client.identity();
        if (reason === 'callback') throw marker;
        if (reason === 'parent-abort') parent.abort(marker);
        return result;
      });
      if (reason === 'callback' || reason === 'custody') await assert.rejects(work, error => error === marker);
      else await assert.rejects(work);
      assert.deepEqual(original.counts(), { fullReads: reason === 'callback' || reason === 'parent-abort' ? 1 : 2,
        requests: 1, unknownCleanup: 0 });
      assert.equal(rows.length, 1); const row = rows[0]!;
      assert.equal(row.outcome, 'failed');
      assert.equal(row.stage, reason === 'callback' || reason === 'parent-abort' ? 'callback' : 'final-custody');
      assert.equal(row.deadlineExpired, reason === 'deadline');
      assert.equal(row.localAborted, false, 'the unconditional cleanup abort is not the failure cause');
      assert.equal(row.parentAborted, reason === 'parent-abort');
      if (reason === 'callback' || reason === 'parent-abort') {
        assert.equal(row.finalCustodyStartedAtMs, null); assert.equal(row.finalCustodyRemainingMs, null);
      } else {
        assert.equal(row.finalCustodyRemainingMs, 10_000,
          'the entry budget is retained even when the original deadline expires during custody');
        assert.ok(typeof row.finalCustodyStartedAtMs === 'number' && typeof row.failedAtMs === 'number' &&
          row.finalCustodyStartedAtMs <= row.failedAtMs);
      }
      assert.ok(typeof row.failedAtMs === 'number' && typeof row.startedAtMs === 'number' &&
        typeof row.endedAtMs === 'number' && row.startedAtMs <= row.failedAtMs && row.failedAtMs <= row.endedAtMs);
    } finally { stop(); throwing(); }
  }
});

test('final custody observation retains its entry budget and never renews an expired original deadline', async context => {
  let clock = 1_700_000_000_000;
  context.mock.method(Date, 'now', () => clock);
  for (const remainingMs of [2500, 0]) {
    const original = fixture(), marker = Object.freeze({ kind: 'TEST-original-custody' });
    const rows: Readonly<Record<string, unknown>>[] = [];
    const stop = observeSnapshot(value => { rows.push(value); });
    original.onFullRead(count => { if (count === 2) throw marker; });
    try {
      const work = readOpenCodeV2Snapshot(original.config, original.authority, async client => {
        const result = await client.identity();
        clock = original.config.deadline - remainingMs;
        return result;
      });
      if (remainingMs) await assert.rejects(work, error => error === marker);
      else await assert.rejects(work, /OpenCode V2 read snapshot unavailable/);
      assert.deepEqual(original.counts(), { fullReads: remainingMs ? 2 : 1, requests: 1, unknownCleanup: 0 });
      assert.equal(rows.length, 1); const row = rows[0]!;
      assert.equal(row.stage, 'final-custody'); assert.equal(row.outcome, 'failed');
      assert.equal(row.finalCustodyRemainingMs, remainingMs);
      assert.equal(row.deadline, original.config.deadline); assert.equal(row.parentDeadline, original.config.deadline);
      assert.equal(row.deadlineExpired, remainingMs === 0);
      assert.equal(row.localAborted, false); assert.equal(row.parentAborted, false);
      assert.equal(row.requests, 1); assert.equal(row.pendingReads, 0);
      assert.ok(typeof row.startedAtMs === 'number' && typeof row.finalCustodyStartedAtMs === 'number' &&
        typeof row.failedAtMs === 'number' && row.startedAtMs <= row.finalCustodyStartedAtMs &&
        row.finalCustodyStartedAtMs <= row.failedAtMs);
    } finally { stop(); }
  }
});

test('diagnostic signal getters cannot mask a callback failure or skip the original cleanup abort', async () => {
  const original = fixture(), parent = new AbortController(), marker = Object.freeze({ kind: 'TEST-original' });
  original.config.signal = parent.signal;
  const custody = original.authority.assertCustody;
  let capturedSignal: AbortSignal | undefined, getterCalls = 0;
  original.authority.assertCustody = (signal: AbortSignal) => { capturedSignal = signal; return custody(signal); };
  const stop = observeSnapshot(() => undefined);
  try {
    await assert.rejects(readOpenCodeV2Snapshot(original.config, original.authority, async client => {
      await client.identity();
      Object.defineProperty(parent.signal, 'aborted', { configurable: true,
        get() { getterCalls++; throw new Error('TEST-diagnostic-getter'); } });
      throw marker;
    }), error => error === marker);
    assert.ok(getterCalls > 0);
    assert.equal(capturedSignal?.aborted, true, 'original cleanup abort must run even when passive flag sampling fails');
    assert.deepEqual(original.counts(), { fullReads: 1, requests: 1, unknownCleanup: 0 });
  } finally { stop(); Reflect.deleteProperty(parent.signal, 'aborted'); }
});

test('snapshot observer removal is idempotent and removes an in-flight subscription', async () => {
  const rows: Readonly<Record<string, unknown>>[] = [];
  const listener = (value: Readonly<Record<string, unknown>>) => { rows.push(value); };
  const first = observeSnapshot(value => listener(value)), second = observeSnapshot(value => listener(value));
  try {
    first(); first();
    const original = fixture();
    await readOpenCodeV2Snapshot(original.config, original.authority, client => client.identity());
    assert.equal(rows.length, 1, 'removing one registration must not remove another of the same callback');
    const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(), later = fixture();
    const work = readOpenCodeV2Snapshot(later.config, later.authority, async client => {
      entered.resolve(); await release.promise; return client.identity();
    });
    await entered.promise; second(); second(); release.resolve();
    assert.deepEqual(await work, { pid: 1234, version: '2.1.4' });
    assert.equal(rows.length, 1, 'a removed subscriber cannot observe a later settlement');
    const absent = fixture();
    await readOpenCodeV2Snapshot(absent.config, absent.authority, client => client.identity());
    assert.equal(rows.length, 1);
  } finally { first(); second(); }
});

test('snapshot delivery retains process once wrappers and their original receiver', async () => {
  const rows: Readonly<Record<string, unknown>>[] = [], receivers: unknown[] = [];
  function listener(this: typeof process, value: Readonly<Record<string, unknown>>) {
    receivers.push(this); rows.push(value);
  }
  process.once(snapshotEvent, listener);
  try {
    assert.equal(process.rawListeners(snapshotEvent).length, 1);
    const original = fixture();
    await readOpenCodeV2Snapshot(original.config, original.authority, client => client.identity());
    assert.equal(rows.length, 1); assert.equal(receivers[0], process);
    assert.equal(process.listenerCount(snapshotEvent), 0, 'the actual once wrapper removes itself');
    const later = fixture();
    await readOpenCodeV2Snapshot(later.config, later.authority, client => client.identity());
    assert.equal(rows.length, 1);
  } finally { process.off(snapshotEvent, listener); }
});

test('observer failure cannot replace the original callback rejection when transport cleanup is uncertain', async () => {
  const original = fixture(), started = Promise.withResolvers<void>(), response = Promise.withResolvers<Response>();
  const marker = Object.freeze({ kind: 'TEST-original-callback' });
  const pending: { read?: Promise<unknown> } = {};
  const rows: Readonly<Record<string, unknown>>[] = [];
  let fetches = 0;
  original.config.fetchImpl = () => { fetches++; started.resolve(); return response.promise; };
  const stop = observeSnapshot(value => { rows.push(value); return Promise.reject(marker); });
  try {
    await assert.rejects(readOpenCodeV2Snapshot(original.config, original.authority, async client => {
      pending.read = client.identity();
      await started.promise;
      throw marker;
    }), error => error === marker);
    assert.equal(fetches, 1);
    assert.deepEqual(original.counts(), { fullReads: 1, requests: 0, unknownCleanup: 1 });
    assert.equal(rows.length, 1); assert.equal(rows[0]?.stage, 'callback');
    assert.equal(rows[0]?.outcome, 'failed');
    assert.equal(rows[0]?.localAborted, false);
  } finally {
    stop(); response.resolve(Response.json({ pid: 1234, version: '2.1.4' }));
    await pending.read?.catch(() => undefined);
  }
});
