import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ModelProbeOwner } from '../dist/management/ModelProbeOwner.js';
import { ManagementResourceFence } from '../dist/management/ManagementResourceFence.js';
import { ManagementCommandError, storedManagementCommandSchema } from '../dist/management/commandRecords.js';
import type { ManagementCommandStore, StoredManagementCommand } from '../dist/management/commandRecords.js';

const preliminary = '1'.repeat(64), resolved = '2'.repeat(64);
const target = { profileId: 'TEST-profile', configRevision: 'TEST-revision',
  selectionDigest: '3'.repeat(64), resourceId: '4'.repeat(64),
  selectionFingerprintKdf: { version: 1 as const, salt: '5'.repeat(32) } };
const input = { commandId: 'TEST-probe', profileId: target.profileId,
  configRevision: target.configRevision, providerId: 'TEST-provider',
  modelId: 'TEST-provider/model', context: resolved };
const selector = { operation: 'TEST-team-probe', launchId: 'TEST-launch', memberId: 'TEST-member' };

function fixture() {
  const rows = new Map<string, StoredManagementCommand>();
  const writes: StoredManagementCommand[] = [];
  const store: ManagementCommandStore = {
    read: id => structuredClone(rows.get(id)),
    list: () => [...rows.values()].map(row => structuredClone(row)),
    write: raw => {
      const row = storedManagementCommandSchema.parse(structuredClone(raw));
      rows.set(row.commandId, row);
      writes.push(structuredClone(row));
    },
  };
  const nativeCompletion = Promise.withResolvers<boolean>();
  let factories = 0, runs = 0, closes = 0;
  const createOwner = (select = () => target) => new ModelProbeOwner({
    store, fence: new ManagementResourceFence(store.list()), assertWriter: () => {},
    select,
    prepare: () => {
      factories++;
      return {
        timeoutMs: 30000,
        run: async () => { runs++; return nativeCompletion.promise; },
        close: async () => { closes++; nativeCompletion.resolve(false); return true; },
      };
    },
  });
  return { rows, writes, store, createOwner,
    counts: () => ({ factories, runs, closes }) };
}

test('cancel during private preparation retires the original before any journal or native claim', async () => {
  const f = fixture(), owner = f.createOwner();
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const pending = owner.prepareContextual(input.commandId, preliminary, selector, async (current, bind) => {
    entered.resolve();
    await release.promise;
    if (!current()) throw new ManagementCommandError('held');
    bind(resolved);
    return owner.start(input, current);
  });
  await entered.promise;
  await assert.rejects(owner.cancelContextual(input.commandId, preliminary), { code: 'conflict' });
  release.resolve();
  await assert.rejects(pending, { code: 'held' });
  assert.deepEqual(f.counts(), { factories: 0, runs: 0, closes: 0 });
  assert.equal(f.writes.length, 0);
  await owner.close();
});

test('same original preparation coalesces, conflicts refuse and claimed currentness survives map cleanup', async () => {
  const f = fixture(), owner = f.createOwner();
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let retainedCurrent: (() => boolean) | undefined;
  const pending = owner.prepareContextual(input.commandId, preliminary, selector, async (current, bind) => {
    retainedCurrent = current;
    entered.resolve();
    await release.promise;
    bind(resolved);
    return owner.start(input, current);
  });
  await entered.promise;
  const duplicate = owner.prepareContextual(input.commandId, preliminary, structuredClone(selector),
    async () => { throw new Error('Duplicate must not prepare again'); });
  assert.equal(duplicate, pending);
  await assert.rejects(owner.prepareContextual(input.commandId, preliminary,
    { ...selector, memberId: 'TEST-other' }, async () => null), { code: 'conflict' });
  release.resolve();
  const result = await pending;
  assert.equal(result.phase, 'running');
  await Promise.resolve();
  assert.equal(retainedCurrent?.(), true);
  const saved = f.rows.get(input.commandId);
  assert.ok(saved?.kind === 'model.probe');
  assert.equal(saved.preparationContext, preliminary);
  assert.equal(saved.context, resolved);
  assert.deepEqual(f.counts(), { factories: 1, runs: 1, closes: 0 });
  assert.equal((await owner.cancelContextual(input.commandId, preliminary)).phase, 'cancelled');
  await owner.close();
});

test('a foreign cancellation selector cannot retire another pending original', async () => {
  const f = fixture(), owner = f.createOwner();
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const pending = owner.prepareContextual(input.commandId, preliminary, selector, async (current, bind) => {
    entered.resolve();
    await release.promise;
    bind(resolved);
    return owner.start(input, current);
  });
  await entered.promise;
  assert.equal(owner.readPreparationContextual(input.commandId, preliminary), null);
  assert.throws(() => owner.readPreparationContextual(input.commandId, '9'.repeat(64)), { code: 'conflict' });
  await assert.rejects(owner.cancelContextual(input.commandId, '9'.repeat(64)), { code: 'conflict' });
  release.resolve();
  assert.equal((await pending).phase, 'running');
  assert.equal(f.counts().runs, 1);
  await owner.close();
});

test('sealing the existing owner drains the actual preparation before close acknowledges cleanup', async () => {
  const f = fixture(), owner = f.createOwner();
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const pending = owner.prepareContextual(input.commandId, preliminary, selector, async (current, bind) => {
    entered.resolve();
    await release.promise;
    if (!current()) throw new ManagementCommandError('held');
    bind(resolved);
    return owner.start(input, current);
  });
  const refused = assert.rejects(pending, { code: 'held' });
  await entered.promise;
  let closed = false;
  const closing = owner.close().then(() => { closed = true; });
  try {
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(closed, false, 'the original callback is still behind its barrier');
  } finally {
    release.resolve();
    await Promise.all([refused, closing]);
  }
  assert.equal(f.writes.length, 0);
  assert.equal(f.counts().factories, 0);
});

test('a record appearing during preparation stays the original and is never overwritten', async () => {
  const f = fixture(), owner = f.createOwner();
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const pending = owner.prepareContextual(input.commandId, preliminary, selector, async (current, bind) => {
    entered.resolve();
    await release.promise;
    bind(resolved);
    return owner.start(input, current);
  });
  await entered.promise;
  f.store.write({ schemaVersion: 1, ...target, ...input, kind: 'model.probe',
    fingerprint: '8'.repeat(64), phase: 'cancelled', resourceHeld: false,
    ok: false, expiresAt: Date.now() + 30000 });
  const original = structuredClone(f.rows.get(input.commandId));
  release.resolve();
  await assert.rejects(pending, { code: 'held' });
  assert.deepEqual(f.rows.get(input.commandId), original);
  assert.equal(f.writes.length, 1);
  assert.equal(f.counts().runs, 0);
  await owner.close();
});

test('cold cleanup uses the persisted preliminary selector without deriving a new target', async () => {
  const f = fixture(), owner = f.createOwner();
  await owner.prepareContextual(input.commandId, preliminary, selector, async (current, bind) => {
    bind(resolved);
    return owner.start(input, current);
  });
  await owner.cancelContextual(input.commandId, preliminary);
  await owner.close();
  const original = structuredClone(f.rows.get(input.commandId));
  const cold = f.createOwner(() => { throw new Error('Target/header must not be selected by cleanup'); });
  assert.equal((await cold.cancelContextual(input.commandId, preliminary)).phase, 'cancelled');
  assert.deepEqual(f.rows.get(input.commandId), original);
  await assert.rejects(cold.cancelContextual(input.commandId, '9'.repeat(64)), { code: 'conflict' });
  await cold.close();
});

test('legacy cleanup requires the exact retained identity and never adds a new selector marker', async () => {
  const f = fixture(), owner = f.createOwner();
  owner.start(input);
  await assert.rejects(owner.cancelContextual(input.commandId, preliminary, () => ({
    profileId: 'TEST-foreign', configRevision: input.configRevision, context: resolved,
  })), { code: 'conflict' });
  assert.equal(f.counts().closes, 0);
  assert.equal((await owner.cancelContextual(input.commandId, preliminary, () => ({
    profileId: input.profileId, configRevision: input.configRevision, context: resolved,
  }))).phase, 'cancelled');
  const saved = f.rows.get(input.commandId);
  assert.ok(saved?.kind === 'model.probe');
  assert.equal(saved.preparationContext, undefined);
  await owner.close();
});

test('a pending replay cannot hide the already claimed original from cancellation', async () => {
  const f = fixture(), owner = f.createOwner();
  owner.start(input);
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const pending = owner.prepareContextual(input.commandId, preliminary, selector, async (current, bind) => {
    entered.resolve();
    await release.promise;
    bind(resolved);
    return owner.start(input, current);
  });
  await entered.promise;
  assert.equal((await owner.cancelContextual(input.commandId, preliminary, () => ({
    profileId: input.profileId, configRevision: input.configRevision, context: resolved,
  }))).phase, 'cancelled');
  release.resolve();
  await assert.rejects(pending, { code: 'held' });
  assert.equal(f.counts().runs, 1);
  await owner.close();
});

test('another selector cannot register over a protected original or hide its cancellation', async () => {
  const f = fixture(), owner = f.createOwner();
  await owner.prepareContextual(input.commandId, preliminary, selector, async (current, bind) => {
    bind(resolved);
    return owner.start(input, current);
  });
  await Promise.resolve();
  let called = false;
  await assert.rejects(owner.prepareContextual(input.commandId, '7'.repeat(64),
    { ...selector, memberId: 'TEST-other' }, async () => { called = true; return null; }),
  { code: 'conflict' });
  assert.equal(called, false);
  assert.equal((await owner.cancelContextual(input.commandId, preliminary)).phase, 'cancelled');
  assert.equal(f.counts().runs, 1);
  await owner.close();
});

test('authoritative legacy cleanup takes precedence over a different speculative selector', async () => {
  const f = fixture(), owner = f.createOwner();
  owner.start(input);
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const pending = owner.prepareContextual(input.commandId, '7'.repeat(64),
    { ...selector, memberId: 'TEST-other' }, async (current, bind) => {
      entered.resolve();
      await release.promise;
      bind(resolved);
      return owner.start(input, current);
    });
  await entered.promise;
  assert.equal((await owner.cancelContextual(input.commandId, preliminary, () => ({
    profileId: input.profileId, configRevision: input.configRevision, context: resolved,
  }))).phase, 'cancelled');
  release.resolve();
  await assert.rejects(pending, { code: 'held' });
  assert.equal(f.counts().runs, 1);
  await owner.close();
});

test('private readonly selection needs no target and cannot use a foreign original', async () => {
  const f = fixture(), owner = f.createOwner();
  await owner.prepareContextual(input.commandId, preliminary, selector, async (current, bind) => {
    bind(resolved);
    return owner.start(input, current);
  });
  const cold = f.createOwner(() => { throw new Error('No target or header during original lookup'); });
  const before = f.writes.length;
  const saved = cold.readPreparationContextual(input.commandId, preliminary);
  assert.equal(saved?.context, resolved);
  assert.throws(() => cold.readPreparationContextual(input.commandId, '9'.repeat(64)), { code: 'conflict' });
  assert.equal(f.writes.length, before);
  assert.equal(cold.readPreparationContextual('TEST-absent', preliminary), null);
  await owner.close();
  await cold.close();
});

test('opaque preparation owners are coalesced only by the exact original reference', async () => {
  const f = fixture(), owner = f.createOwner();
  const originalOwner = {}, entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const action = async () => { entered.resolve(); await release.promise; return 'TEST-result'; };
  const pending = owner.prepareContextual(input.commandId, preliminary, selector, action, originalOwner);
  await entered.promise;
  assert.equal(owner.prepareContextual(input.commandId, preliminary, selector, action, originalOwner), pending);
  await assert.rejects(owner.prepareContextual(input.commandId, preliminary, selector, action, {}),
    { code: 'conflict' });
  release.resolve();
  assert.equal(await pending, 'TEST-result');
  assert.equal(f.writes.length, 0);
  await owner.close();
});

test('protected replay retains its original preparation marker after the pending owner is gone', async () => {
  const f = fixture(), owner = f.createOwner();
  await owner.prepareContextual(input.commandId, preliminary, selector, async (current, bind) => {
    bind(resolved);
    return owner.startPrepared(input, current);
  });
  await Promise.resolve();
  const beforeRunning = f.writes.length;
  assert.equal(owner.startPrepared(input, () => true).phase, 'running');
  assert.equal(f.writes.length, beforeRunning);
  await owner.cancelContextual(input.commandId, preliminary);
  await owner.close();
  const original = structuredClone(f.rows.get(input.commandId)), before = f.writes.length;
  const cold = f.createOwner(), counts = f.counts();
  assert.equal(cold.startPrepared(input, () => true).phase, 'cancelled');
  assert.throws(() => cold.startPrepared({ ...input, modelId: 'TEST-provider/other' }, () => true),
    { code: 'conflict' });
  assert.deepEqual(f.rows.get(input.commandId), original);
  assert.equal(f.writes.length, before);
  assert.deepEqual(f.counts(), counts);
  await cold.close();
});

test('owned replay does not invent a preparation marker for a retained unmarked original', async () => {
  const f = fixture(), owner = f.createOwner();
  owner.startPrepared(input, () => true);
  await owner.cancelContextual(input.commandId, resolved);
  const original = structuredClone(f.rows.get(input.commandId)), before = f.writes.length;
  const counts = f.counts();
  const replay = await owner.prepareContextual(input.commandId, preliminary, selector, async (current, bind) => {
    bind(resolved);
    return owner.startPrepared(input, current);
  });
  assert.equal(replay.phase, 'cancelled');
  assert.deepEqual(f.rows.get(input.commandId), original);
  assert.equal(f.writes.length, before);
  assert.deepEqual(f.counts(), counts);
  await owner.close();
});
