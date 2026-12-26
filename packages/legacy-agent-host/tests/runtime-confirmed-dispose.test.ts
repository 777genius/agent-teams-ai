import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { FileRuntimeStore } from '../dist/adapters/runtime/FileRuntimeStore.js';
import { closeRuntimeEntries } from '../dist/composition/createRuntimeLifecyclePorts.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { RuntimeOwner } from '../dist/runtime/RuntimeOwner.js';
import type { MemberEntry } from '../dist/composition/MemberEntry.js';
import type { RuntimeBinding } from '../dist/runtime/contracts.js';
import type { DriverFactory, OpenConfig } from '@agent-teams/provider-session-contracts';

const binding: RuntimeBinding = {
  backendId: 'TEST-backend',
  teamId: 'TEST-team',
  runId: 'TEST-run',
  memberId: 'A',
  generation: 'generation-1',
};
const next: RuntimeBinding = { ...binding, generation: 'generation-2' };
const config = (generation: number): OpenConfig => ({
  tenantId: 'TEST-backend',
  projectId: 'TEST-project',
  sessionId: 'session-A',
  generation,
  configRevision: `config-${generation}`,
  requiredCapabilities: ['tools'],
});

function owner(root: string, hostIncarnation: string, open: DriverFactory['open']) {
  return new RuntimeOwner({
    store: new FileRuntimeStore(root),
    driverFactory: { open },
    profileId: 'TEST-profile',
    hostIncarnation,
    authorize: () => true,
    canDispatch: () => true,
  });
}

/** Host 1 disposes while the native open is pending and its native open then fails on its own. */
async function disposedDuringOpen(
  t: { after(fn: () => Promise<void>): void },
  confirmed: boolean,
  withProvider = true
) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-confirmed-dispose-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const native = Promise.withResolvers<never>();
  const started = Promise.withResolvers<void>();
  const first = owner(root, 'host-1', () => {
    started.resolve();
    return native.promise;
  });
  let cleanups = 0;
  const entry = {
    profileIdentity: 'TEST-profile',
    binding,
    provider: {
      async cleanup() {
        cleanups++;
        native.reject(new Error('TEST native transport closed during open'));
        return confirmed;
      },
    },
  } as unknown as MemberEntry;
  const opening = first.openSession({ binding, config: config(1) });
  opening.catch(() => {});
  await started.promise;
  if (!withProvider) delete (entry as { provider?: unknown }).provider;
  const closing = closeRuntimeEntries({
    runtime: first,
    entries: new Map([[runtimeDigest(binding), entry]]),
    opening: new Set([opening]),
    disposeWake: async () => {},
    closeEndpoint: async () => {},
    assertUnavailableReleased() {},
  });
  // Without a provider nothing can end the open; it fails on its own while dispose waits.
  if (!withProvider) native.reject(new Error('TEST open failed before its provider existed'));
  await assert.rejects(closing);
  assert.equal(cleanups, withProvider ? 1 : 0);
  const store = new FileRuntimeStore(root);
  return { root, store, read: () => store.fenced(binding, (tx) => tx.get()) };
}

function recordFile(root: string): string {
  const files: string[] = [];
  const walk = (path: string) => {
    for (const entry of readdirSync(path, { withFileTypes: true }))
      entry.isDirectory() ? walk(join(path, entry.name)) : files.push(join(path, entry.name));
  };
  walk(join(root, 'runtime-sessions'));
  const target = files.find((file) => file.endsWith(`${runtimeDigest(binding)}.json`));
  assert.ok(target);
  return target;
}

/** A later Host that tries to open the next generation of the same member. */
function nextGeneration(root: string, incarnation = 'host-2') {
  const pending = Promise.withResolvers<never>();
  const runtime = owner(root, incarnation, () => pending.promise);
  return {
    runtime,
    async tryOpen() {
      const opened = runtime.openSession({ binding: next, config: config(2) });
      const settled = await Promise.race([
        opened.then(
          () => 'opened',
          (error: { code?: string }) => error.code ?? 'rejected'
        ),
        new Promise((resolve) => setImmediate(() => resolve('pending'))),
      ]);
      return settled;
    },
  };
}

test('graceful dispose that confirmed cleanup leaves evidence, and only the next Host releases from it', async (t) => {
  const { root, read } = await disposedDuringOpen(t, true);
  const held = read();
  assert.equal(held?.phase, 'held');
  assert.equal(held?.custody, 'unknown');
  assert.equal(held?.diagnostic, 'open-unknown');
  assert.deepEqual(held?.cleanupConfirmed, {
    hostIncarnation: 'host-1',
    bindingDigest: runtimeDigest(binding),
  });
  const later = nextGeneration(root);
  assert.equal(await later.tryOpen(), 'hold', 'without recovery the new generation stays blocked');
  later.runtime.stoppedOpens.recover(next);
  const released = read();
  assert.equal(released?.phase, 'closed');
  assert.equal(released?.custody, 'released');
  assert.equal(released?.diagnostic, 'open-refused');
  assert.ok(released?.cleanupConfirmed, 'the evidence of the recovery is retained');
  assert.notEqual(await later.tryOpen(), 'hold', 'the new generation passes the sibling guard');
  later.runtime.stoppedOpens.recover(next);
  assert.equal(read()?.phase, 'closed', 'a repeated start is idempotent');
});

test('an open that failed before its provider existed also leaves the evidence', async (t) => {
  const { root, read } = await disposedDuringOpen(t, true, false);
  assert.equal(read()?.phase, 'held');
  assert.ok(read()?.cleanupConfirmed);
  const later = nextGeneration(root);
  later.runtime.stoppedOpens.recover(next);
  assert.equal(read()?.phase, 'closed');
});

test('unconfirmed cleanup leaves no evidence and the record stays held', async (t) => {
  const { root, read } = await disposedDuringOpen(t, false);
  assert.equal(read()?.cleanupConfirmed, undefined);
  const later = nextGeneration(root);
  later.runtime.stoppedOpens.recover(next);
  assert.equal(read()?.phase, 'held');
  assert.equal(await later.tryOpen(), 'hold');
});

test('an unclean end (no marker) and the same incarnation never release', async (t) => {
  const { root, read } = await disposedDuringOpen(t, true);
  // Same incarnation: the record belongs to the running Host, whose own open settlement owns it.
  const same = nextGeneration(root, 'host-1');
  same.runtime.stoppedOpens.recover(next);
  assert.equal(read()?.phase, 'held');
  const store = new FileRuntimeStore(root);
  store.fenced(binding, (tx) => {
    const record = tx.get()!;
    delete record.cleanupConfirmed;
    tx.put(record);
  });
  const later = nextGeneration(root);
  later.runtime.stoppedOpens.recover(next);
  assert.equal(read()?.phase, 'held', 'a killed Host leaves no marker');
});

test('a marker of another incarnation or binding is refused by the store and by a raw edit', async (t) => {
  const { root, read } = await disposedDuringOpen(t, true);
  const genuine = structuredClone(read());
  const store = new FileRuntimeStore(root);
  const markers = [
    { hostIncarnation: 'host-other', bindingDigest: runtimeDigest(binding) },
    { hostIncarnation: 'host-1', bindingDigest: runtimeDigest(next) },
  ];
  for (const marker of markers) {
    assert.throws(() =>
      store.fenced(binding, (tx) => {
        const record = tx.get()!;
        record.cleanupConfirmed = marker;
        tx.put(record);
      })
    );
    assert.deepEqual(read(), genuine, 'the refused put leaves the record untouched');
  }
  const path = recordFile(root);
  for (const marker of markers) {
    await writeFile(path, JSON.stringify({ ...genuine, cleanupConfirmed: marker }));
    const later = nextGeneration(root);
    assert.throws(() => later.runtime.stoppedOpens.recover(next));
    assert.equal(await later.tryOpen(), 'hold');
  }
});

test('a corrupt record is not released', async (t) => {
  const { root } = await disposedDuringOpen(t, true);
  const target = recordFile(root);
  await writeFile(target, '{"corrupt":');
  const later = nextGeneration(root);
  assert.throws(() => later.runtime.stoppedOpens.recover(next));
  assert.equal(await later.tryOpen(), 'hold');
});
