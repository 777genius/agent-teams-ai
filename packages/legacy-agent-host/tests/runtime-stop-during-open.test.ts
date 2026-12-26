import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { FileRuntimeStore } from '../dist/adapters/runtime/FileRuntimeStore.js';
import { createRuntimeLifecyclePorts } from '../dist/composition/createRuntimeLifecyclePorts.js';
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
  const entry = {
    provider: {
      async cleanup() {
        cleanups++;
        onCleanup();
        return true;
      },
    },
  } as unknown as MemberEntry;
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
    stop: () => ports.runtime.stopCapturedSession(binding),
    state: () => {
      const { record } = runtime.readSession(binding);
      return { phase: record?.phase, custody: record?.custody };
    },
    cleanups: () => cleanups,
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

test(
  'Stop during an opening ended by its own confirmed cleanup releases custody',
  { todo: 'the confirmed cleanup never reaches the Runtime record, so custody stays unknown' },
  async (t) => {
    const f = await openingMember(t);
    // Actual providers: cleanup ends the process, and only that makes the pending open reject.
    f.onCleanup(() => f.native.reject(new Error('TEST native process ended')));
    await f.stop();
    await f.opening;
    await f.stop();
    assert.ok(f.cleanups() >= 1, 'the process exit was confirmed');
    assert.deepEqual(f.state(), { phase: 'closed', custody: 'released' });
  }
);
