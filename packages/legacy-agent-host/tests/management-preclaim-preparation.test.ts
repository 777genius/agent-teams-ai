import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CredentialCommandOwner } from '../dist/management/CredentialCommandOwner.js';
import { ModelProbeOwner } from '../dist/management/ModelProbeOwner.js';
import { startPreparedManagementProbe } from '../dist/composition/startPreparedManagementProbe.js';
import { OAuthOperationOwner } from '../dist/management/OAuthOperationOwner.js';
import { ManagementResourceFence } from '../dist/management/ManagementResourceFence.js';
import { ManagementCommandError, storedManagementCommandSchema } from '../dist/management/commandRecords.js';
import type { ManagementCommandStore, StoredManagementCommand } from '../dist/management/commandRecords.js';

const target = { profileId: 'TEST-profile', configRevision: 'TEST-revision',
  selectionDigest: '1'.repeat(64), resourceId: '2'.repeat(64),
  selectionFingerprintKdf: { version: 1 as const, salt: '3'.repeat(32) } };
const credential = { ...{ profileId: target.profileId, configRevision: target.configRevision },
  commandId: 'TEST-credential', providerId: 'TEST-provider', kind: 'credential.set' as const,
  key: 'TEST-never-a-real-secret' };
const oauth = { operationId: 'TEST-oauth', profileId: target.profileId, configRevision: target.configRevision,
  providerId: 'TEST-provider', methodIndex: 0 };

function fixture() {
  const rows = new Map<string, StoredManagementCommand>(), writes: StoredManagementCommand[] = [];
  const store: ManagementCommandStore = {
    list: () => [...rows.values()].map(row => structuredClone(row)),
    read: id => structuredClone(rows.get(id)),
    write: input => {
      const row = storedManagementCommandSchema.parse(structuredClone(input));
      rows.set(row.commandId, row);
      writes.push(structuredClone(row));
    },
  };
  return { rows, writes, store, fence: new ManagementResourceFence([]) };
}

test('credential selection preparation cannot claim an ID replaced during its await', async () => {
  const f = fixture(), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let native = 0;
  const owner = new CredentialCommandOwner({
    store: f.store, fence: f.fence, assertCurrent: () => {}, select: () => target,
    prepareSelection: async (_input, current) => { entered.resolve(); await release.promise; current(); },
    perform: async () => { native++; return { ok: true, settled: true }; },
  });
  const pending = owner.execute(credential);
  await entered.promise;
  f.store.write({ ...target, schemaVersion: 1, kind: 'credential.forget',
    commandId: credential.commandId, providerId: credential.providerId,
    fingerprint: '4'.repeat(64), phase: 'completed', resourceHeld: false, finishedAtMs: 1 });
  const original = f.store.read(credential.commandId);
  release.resolve();
  await assert.rejects(pending, { code: 'conflict' });
  assert.equal(native, 0);
  assert.equal(f.writes.length, 1);
  assert.deepEqual(f.store.read(credential.commandId), original);
  assert.doesNotThrow(() => f.fence.assertAvailable(target.resourceId));
});

test('credential source loss during secret derivation releases only its unclaimed resource', async () => {
  const f = fixture();
  let valid = true, checks = 0, native = 0;
  const owner = new CredentialCommandOwner({
    store: f.store, fence: f.fence, assertCurrent: () => {}, select: () => target,
    prepareSelection: async (_input, current) => current(),
    assertPrepared: () => {
      checks++;
      if (!valid) throw new ManagementCommandError('held');
      if (checks === 1) queueMicrotask(() => { valid = false; });
    },
    perform: async () => { native++; return { ok: true, settled: true }; },
  });
  await assert.rejects(owner.execute(credential), { code: 'held' });
  assert.equal(checks, 2);
  assert.equal(native, 0);
  assert.equal(f.writes.length, 0);
  assert.doesNotThrow(() => f.fence.assertAvailable(target.resourceId));
});

test('credential preparation preserves the original target descriptor and at-most-once replay', async () => {
  const f = fixture();
  let native = 0;
  const owner = new CredentialCommandOwner({
    store: f.store, fence: f.fence, assertCurrent: () => {}, select: () => target,
    prepareSelection: async (_input, current) => current(),
    perform: async (_command, selected, _progress, current) => {
      current();
      assert.deepEqual(selected.selectionFingerprintKdf, target.selectionFingerprintKdf);
      native++;
      return { ok: true, settled: true };
    },
  });
  const first = await owner.execute(credential);
  assert.equal(first.phase, 'completed');
  assert.deepEqual(await owner.execute(credential), first);
  assert.equal(native, 1);
  assert.equal(f.writes.length, 2);
});

for (const stopping of ['cancel', 'seal'] as const) {
  test(`OAuth ${stopping} during selection preparation prevents all native and journal admission`, async () => {
    const f = fixture(), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    let native = 0, closes = 0;
    const owner = new OAuthOperationOwner({
      store: f.store, fence: f.fence, assertWriter: () => {}, select: () => target,
      prepareSelection: async (_input, current) => { entered.resolve(); await release.promise; current(); },
      prepare: () => {
        native++;
        return { timeoutMs: 1000,
          authorize: async () => ({ authorizationUrl: 'https://test.invalid/auth',
            completionMethod: 'code' as const, instructions: 'TEST-only authorization' }),
          complete: async () => false,
          close: async () => { closes++; return true; } };
      },
    });
    const pending = owner.start(oauth);
    const refused = assert.rejects(pending, { code: 'held' });
    await entered.promise;
    let closing: Promise<void> | undefined, closed = false;
    try {
      if (stopping === 'cancel') {
        const result = await owner.cancel({ operationId: oauth.operationId,
          profileId: oauth.profileId, configRevision: oauth.configRevision });
        assert.equal(result.phase, 'cancelled');
      } else {
        closing = owner.close().then(() => { closed = true; });
        await new Promise<void>(resolve => setImmediate(resolve));
        assert.equal(closed, false, 'selection is still running without a native owner');
      }
      assert.equal(native, 0);
      assert.equal(closes, 0);
      assert.equal(f.writes.length, 0);
    } finally {
      release.resolve();
      await Promise.all([refused, closing]);
    }
    assert.doesNotThrow(() => f.fence.assertAvailable(target.resourceId));
    await owner.close();
  });
}

test('public model-probe cancellation retires its typed original before preparation can admit', async () => {
  const f = fixture(), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let native = 0;
  const owner = new ModelProbeOwner({
    store: f.store, fence: f.fence, assertWriter: () => {}, select: () => target,
    prepare: () => { native++; throw new Error('TEST-native-must-not-be-constructed'); },
  });
  const input = { commandId: 'TEST-probe', profileId: target.profileId,
    configRevision: target.configRevision, providerId: 'TEST-provider', modelId: 'TEST-model' };
  const pending = startPreparedManagementProbe({
    owner, input, current: () => true, readOriginal: () => f.store.read(input.commandId),
    prepare: async current => {
      entered.resolve();
      await release.promise;
      current();
      return () => { native++; throw new Error('TEST-native-must-not-be-constructed'); };
    },
  });
  await entered.promise;
  await assert.rejects(owner.cancel({ commandId: input.commandId,
    profileId: input.profileId, configRevision: input.configRevision }), { code: 'invalid' });
  release.resolve();
  await assert.rejects(pending, { code: 'held' });
  assert.equal(native, 0);
  assert.equal(f.writes.length, 0);
  await owner.close();
});

test('credential validation cannot hide an observed original loss by restoring the writer', async () => {
  const f = fixture();
  let writerCurrent = true, native = 0;
  const owner = new CredentialCommandOwner({
    store: f.store, fence: f.fence,
    assertCurrent: () => { if (!writerCurrent) throw new ManagementCommandError('held'); },
    select: () => target,
    validate: async (_command, current) => {
      writerCurrent = false;
      assert.throws(current, { code: 'held' });
      writerCurrent = true;
      await Promise.resolve();
    },
    perform: async () => { native++; return { ok: true, settled: true }; },
  });
  await assert.rejects(owner.execute(credential), { code: 'held' });
  assert.equal(native, 0);
  assert.equal(f.writes.length, 0);
  assert.doesNotThrow(() => f.fence.assertAvailable(target.resourceId));
});
