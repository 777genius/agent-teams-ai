import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { FileRuntimeStore } from '../dist/adapters/runtime/FileRuntimeStore.js';
import {
  closeRuntimeEntries,
  createRuntimeLifecyclePorts,
} from '../dist/composition/createRuntimeLifecyclePorts.js';
import { releaseStopped } from '../dist/composition/releaseStopped.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { RuntimeOwner } from '../dist/runtime/RuntimeOwner.js';
import type { MemberEntry } from '../dist/composition/MemberEntry.js';
import type { RuntimeBinding } from '../dist/runtime/contracts.js';
import type { DriverFactory, OpenConfig, Session } from '@agent-teams/provider-session-contracts';

const binding: RuntimeBinding = {
  backendId: 'TEST-backend',
  teamId: 'TEST-team',
  runId: 'TEST-run',
  memberId: 'A',
  generation: 'generation-1',
};
const config: OpenConfig = {
  tenantId: 'TEST-backend',
  projectId: 'TEST-project',
  sessionId: 'session-A',
  generation: 1,
  configRevision: 'config-1',
  requiredCapabilities: ['tools'],
};

/** One member whose native open is still pending; its provider cleanup confirms the process exit. */
async function openingMember(t: { after(fn: () => Promise<void>): void }) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-stop-during-open-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const native = Promise.withResolvers<Awaited<ReturnType<DriverFactory['open']>>>();
  const started = Promise.withResolvers<void>();
  const runtime = new RuntimeOwner({
    store: new FileRuntimeStore(root),
    driverFactory: {
      open: () => {
        started.resolve();
        return native.promise;
      },
    },
    profileId: 'TEST-profile',
    hostIncarnation: 'host-1',
    authorize: () => true,
    canDispatch: () => true,
  });
  let cleanups = 0;
  let onCleanup = () => {};
  let confirmed = true;
  let confirmedFn: (() => boolean) | undefined;
  const entry = {
    profileIdentity: 'TEST-profile',
    binding,
    provider: {
      async cleanup() {
        cleanups++;
        onCleanup();
        return confirmedFn ? confirmedFn() : confirmed;
      },
    },
  } as unknown as MemberEntry & { provider?: unknown };
  const ports = createRuntimeLifecyclePorts({
    runtime,
    entries: new Map([[runtimeDigest(binding), entry]]),
    delivery: {} as Parameters<typeof createRuntimeLifecyclePorts>[0]['delivery'],
    assertWriter() {},
    async closeEndpoint() {},
  });
  const opening = runtime.openSession({ binding, config });
  await started.promise;
  return {
    native,
    opening,
    runtime,
    entry,
    settle: () => runtime.stoppedOpens.settle(),
    closeEntries: () =>
      closeRuntimeEntries({
        runtime,
        entries: new Map([[runtimeDigest(binding), entry]]),
        opening: new Set(),
        disposeWake: async () => {},
        closeEndpoint: async () => {},
        assertUnavailableReleased() {},
      }),
    observeStop: () => runtime.stopCapturedSession(binding),
    binding,
    stop: () => ports.runtime.stopCapturedSession(binding),
    state: () => {
      const { record } = runtime.readSession(binding);
      return { phase: record?.phase, custody: record?.custody };
    },
    cleanups: () => cleanups,
    confirm: (value: boolean) => {
      confirmed = value;
    },
    /** The next cleanups answer `answers` in order, then stay unconfirmed. */
    confirmOnly: (...answers: boolean[]) => {
      const queue = [...answers];
      confirmedFn = () => queue.shift() ?? false;
    },
    onCleanup: (action: () => void) => {
      onCleanup = action;
    },
  };
}

test('Stop during an opening that still returns its driver closes that driver and releases custody', async (t) => {
  const f = await openingMember(t);
  assert.equal((await f.stop()).phase, 'held');
  const driver = {
    sessionRef: 'TEST-session',
    async *observe() {},
    close: async () => ({ logicallyClosed: true, cleanup: 'confirmed' }),
  } as unknown as Session;
  f.native.resolve({ driver, capabilities: ['tools'] });
  await f.opening;
  assert.deepEqual(f.state(), { phase: 'closed', custody: 'released' });
});

test('Stop during an opening ended by its own confirmed cleanup releases custody', async (t) => {
  const f = await openingMember(t);
  // Actual providers: cleanup ends the process, and only that makes the pending open reject.
  f.onCleanup(() => f.native.reject(new Error('TEST native process ended')));
  await f.stop();
  await f.opening;
  await f.stop();
  assert.ok(f.cleanups() >= 1, 'the process exit was confirmed');
  assert.deepEqual(f.state(), { phase: 'closed', custody: 'released' });
});

test('an unconfirmed cleanup never releases the custody of a stopped opening', async (t) => {
  const f = await openingMember(t);
  f.confirm(false);
  f.onCleanup(() => f.native.reject(new Error('TEST native process ended')));
  await assert.rejects(f.stop(), { code: 'hold' });
  await f.opening;
  await assert.rejects(f.stop(), { code: 'hold' });
  assert.deepEqual(f.state(), { phase: 'held', custody: 'unknown' });
});

test('a Stop is not held for an opening that never ends, and the release follows once it does', async (t) => {
  const f = await openingMember(t);
  assert.equal((await f.stop()).phase, 'held'); // Returns although the native open is still pending.
  assert.deepEqual(f.state(), { phase: 'held', custody: 'unknown' });
  f.native.reject(new Error('TEST native process ended'));
  await f.opening;
  await f.settle();
  assert.deepEqual(f.state(), { phase: 'closed', custody: 'released' });
});

test('a Host close during an opening releases it after the open attempt ended', async (t) => {
  const f = await openingMember(t);
  f.onCleanup(() => f.native.reject(new Error('TEST native process ended')));
  await f.observeStop();
  await f.closeEntries();
  assert.deepEqual(f.state(), { phase: 'closed', custody: 'released' });
});

test('a second cleanup that no longer confirms keeps the custody held', async (t) => {
  const f = await openingMember(t);
  f.confirmOnly(true, false); // The first confirmation does not suffice; the one after the open must.
  f.onCleanup(() => f.native.reject(new Error('TEST native process ended')));
  await f.stop();
  await f.opening;
  await f.settle();
  assert.deepEqual(f.state(), { phase: 'held', custody: 'unknown' });
});

test('a member whose open ended before its provider existed releases, a cold observation never does', async (t) => {
  const f = await openingMember(t);
  delete f.entry.provider;
  const stopped = await f.observeStop();
  assert.equal(stopped.phase, 'held');
  const cold = await releaseStopped(f.runtime, { profile: {} } as never, stopped);
  assert.equal(cold.phase, 'held', 'no provider can confirm anything for a cold observation');
  await releaseStopped(f.runtime, f.entry, stopped); // The Stop reached the open while it ran.
  f.native.reject(new Error('TEST open failed before any process'));
  await f.opening;
  await f.settle();
  assert.deepEqual(f.state(), { phase: 'closed', custody: 'released' });
});

test('a write after the writer was lost is refused and leaves the custody held', async (t) => {
  const f = await openingMember(t);
  const stopped = await f.observeStop();
  await releaseStopped(f.runtime, f.entry, stopped, () => {
    throw new Error('TEST writer lost');
  });
  f.native.reject(new Error('TEST native process ended'));
  await f.opening;
  await f.settle();
  assert.deepEqual(f.state(), { phase: 'held', custody: 'unknown' });
});

test('an open that failed on its own keeps its unknown custody even when a later Stop and cleanup confirm', async (t) => {
  const f = await openingMember(t);
  f.native.reject(new Error('TEST native open failed with no Stop in flight'));
  await f.opening;
  assert.equal((await f.stop()).phase, 'held');
  await f.settle();
  await f.stop();
  assert.deepEqual(f.state(), { phase: 'held', custody: 'unknown' });
});
