import assert from 'node:assert/strict';
import { readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { captureOpenCodeReadinessOrigin } from '../dist/adapters/providers/OpenCodeReadinessOrigin.js';
import { PreparedOpenCodeReadinessOrigin, bindPreparedReadinessOrigin, preparedReadinessOrigin,
  protectRetainedReadinessOrigin, readOpenCodeReadinessSource, readinessOriginSources } from '../dist/adapters/providers/PreparedOpenCodeReadinessOrigin.js';
import { executeTeamModelProbe } from '../dist/composition/teamLaunchModelProbe.js';
import { readinessSourceReferenceSchema } from '../dist/management/commandRecords.js';
import { managementDigest } from '../dist/management/identity.js';
import { ManagementResourceFence } from '../dist/management/ManagementResourceFence.js';
import { ModelProbeOwner, nativeLocalReadinessPurpose } from '../dist/management/ModelProbeOwner.js';
import { observeReadinessCrypto, readinessEvidence, readinessOriginFixture } from './fixtures/readiness-origin.ts';
import { prepareOpenCodeTestAccount } from './fixtures/prepared-opencode-account.ts';
import type { TestContext } from 'node:test';
import type { LocalModelReadinessOrigin, StoredModelProbe } from '../dist/management/commandRecords.js';
import type { ModelProbePreparation } from '../dist/management/ModelProbeOwner.js';

const noop = () => {};
function fixture(t: TestContext) {
  const f = readinessOriginFixture(); t.after(f.close);
  const crypto = observeReadinessCrypto(); t.after(crypto.restore);
  return { ...f, crypto };
}
const present = (origin: LocalModelReadinessOrigin) => readinessOriginSources(origin).find(row => row.present)!;

test('present source protection commits original BOM bytes and strict marker shape without a fast witness', async t => {
  const f = fixture(t), origin = await protectRetainedReadinessOrigin(f.origin, noop);
  const source = present(origin);
  assert.ok('fingerprintKdf' in source);
  assert.notEqual(source.digest, present(f.origin).digest);
  assert.deepEqual(Object.keys(source).sort(), ['digest', 'fingerprintKdf', 'path', 'present', 'root']);
  assert.equal(f.crypto.materials.length, 1);
  assert.deepEqual(Buffer.from(f.crypto.materials[0]!.bytes as string, 'base64'), f.bytes);
  assert.equal(f.crypto.materials[0]!.path, f.path);
  assert.equal(typeof f.crypto.materials[0]!.file, 'object');
  assert.ok(!JSON.stringify(origin).includes('TEST-inline-readiness-key'));
  assert.ok(!JSON.stringify(origin).includes(present(f.origin).digest));
  const absent = readinessOriginSources(origin).find(row => !row.present)!;
  assert.deepEqual(absent, readinessOriginSources(f.origin).find(row => row.path === absent.path));
  for (const marker of [undefined, null, {}, { version: 2, salt: 'a'.repeat(32) },
    { version: 1, salt: 'a'.repeat(32), extra: true }]) {
    assert.equal(readinessSourceReferenceSchema.safeParse({ ...source, fingerprintKdf: marker }).success, false);
  }
  assert.equal(readinessSourceReferenceSchema.safeParse({ ...absent, fingerprintKdf: source.fingerprintKdf }).success, false);
});

test('protected source preparation shares only adjacent synchronous boundaries', async t => {
  const f = fixture(t), origin = await protectRetainedReadinessOrigin(f.origin, noop);
  const sources = readinessOriginSources(origin);
  const protectedCount = sources.filter(row => 'fingerprintKdf' in row).length;
  assert.equal(sources.length, 4);
  assert.equal(protectedCount, 1);
  const before = f.crypto.materials.length;
  let checks = 0;
  const proof = await PreparedOpenCodeReadinessOrigin.prepare(origin, f.profile, f.providerId,
    () => true, () => { checks++; });
  assert.ok(proof);
  // One opening check, one closing check per source, and both sides of every KDF.
  assert.equal(checks, 1 + sources.length + 2 * protectedCount);
  assert.equal(f.crypto.materials.length - before, protectedCount);
  assert.equal(readOpenCodeReadinessSource(present(origin), 1024 * 1024, noop, proof), f.bytes.toString('utf8').slice(1));
});

test('a retained V1 source requalifies the exact bytes under a new member without repeating source KDF', async t => {
  const f = fixture(t), origin = await protectRetainedReadinessOrigin(f.origin, noop);
  let originalCurrent = true, newCurrent = true;
  const proof = await PreparedOpenCodeReadinessOrigin.prepare(origin, f.profile, f.providerId,
    () => originalCurrent, noop);
  assert.ok(proof);
  const before = f.crypto.materials.length;
  const selected = { ...f.profile, profileId: 'TEST-new-member', configRevision: 'TEST-new-revision' };
  let checks = 0;
  const next = await PreparedOpenCodeReadinessOrigin.prepare(origin, selected, f.providerId,
    () => newCurrent, () => { checks++; }, proof);
  assert.ok(next && next !== proof);
  assert.equal(checks, 2);
  assert.equal(f.crypto.materials.length, before, 'The same protected bytes need no new source KDF');
  assert.throws(() => PreparedOpenCodeReadinessOrigin.assert(proof, origin, selected, f.providerId), { code: 'held' });
  assert.throws(() => PreparedOpenCodeReadinessOrigin.assert(next, origin, f.profile, f.providerId), { code: 'held' });
  assert.equal(readOpenCodeReadinessSource(present(origin), 1024 * 1024, noop, next), f.bytes.toString('utf8').slice(1));
  // The actual fresh account constructor consumes only the newly bound source evidence.
  const account = await prepareOpenCodeTestAccount(selected, { providerId: f.providerId, modelId: f.modelId },
    () => newCurrent, { capturedOrigin: origin, retainedReadinessOrigin: proof });
  assert.ok(account.account.hasAccount());
  assert.equal(f.crypto.materials.length, before);
  assert.ok(account.account.isCurrent());
  originalCurrent = false;
  assert.throws(() => PreparedOpenCodeReadinessOrigin.assert(proof, origin, f.profile, f.providerId), { code: 'held' });
  assert.equal(readOpenCodeReadinessSource(present(origin), 1024 * 1024, noop, next), f.bytes.toString('utf8').slice(1));
  newCurrent = false;
  assert.throws(() => PreparedOpenCodeReadinessOrigin.assert(next, origin, selected, f.providerId), { code: 'held' });
  newCurrent = true;
  assert.throws(() => PreparedOpenCodeReadinessOrigin.assert(next, origin, selected, f.providerId), { code: 'held' });
});

for (const fault of ['origin', 'provider', 'workspace', 'owner', 'new-owner', 'closing-write'] as const)
  test('retained source requalification rejects ' + fault + ' without deriving or rebinding', async t => {
    const f = fixture(t), origin = await protectRetainedReadinessOrigin(f.origin, noop);
    let current = true;
    const proof = await PreparedOpenCodeReadinessOrigin.prepare(origin, f.profile, f.providerId,
      () => current, noop);
    assert.ok(proof);
    const before = f.crypto.materials.length;
    let checks = 0;
    if (fault === 'owner') current = false;
    await assert.rejects(PreparedOpenCodeReadinessOrigin.prepare(
      fault === 'origin' ? { ...origin, commandId: 'TEST-other' } : origin,
      { ...f.profile, cwd: fault === 'workspace' ? f.home : f.profile.cwd },
      fault === 'provider' ? 'TEST-foreign' : f.providerId,
      () => fault !== 'new-owner',
      () => {
        if (++checks === 2 && fault === 'closing-write')
          writeFileSync(f.path, f.bytes.toString().replace('TEST-inline', 'TEST-changed'));
      }, proof), { code: 'held' });
    assert.equal(f.crypto.materials.length, before);
    if (fault === 'closing-write')
      assert.throws(() => PreparedOpenCodeReadinessOrigin.assert(proof, origin, f.profile, f.providerId), { code: 'held' });
  });

test('protected sync reads use the completed nominal only, derive nothing, and outlive preparation completion', async t => {
  const f = fixture(t), origin = await protectRetainedReadinessOrigin(f.origin, noop);
  let preparing = true;
  const proof = await PreparedOpenCodeReadinessOrigin.prepare(origin, f.profile, f.providerId,
    () => true, () => { assert.equal(preparing, true); });
  assert.ok(proof);
  preparing = false;
  const derivations = f.crypto.materials.length;
  for (let index = 0; index < 3; index++) {
    const observed = captureOpenCodeReadinessOrigin(origin, f.profile, f.providerId, () => true, proof);
    assert.equal(observed.invalid, false);
    assert.equal(observed.isCurrent(), true);
    assert.equal(readOpenCodeReadinessSource(present(origin), 1024 * 1024, noop, proof), f.bytes.toString('utf8').slice(1));
  }
  assert.equal(f.crypto.materials.length, derivations);
  assert.throws(() => captureOpenCodeReadinessOrigin(origin, f.profile, f.providerId, () => true), { code: 'held' });
  let effects = 0;
  const falseProofs = [Object.create(PreparedOpenCodeReadinessOrigin.prototype),
    new Proxy(proof, { get() { effects++; throw Error('TEST getter must not run'); } })];
  for (const forged of falseProofs) {
    assert.equal(PreparedOpenCodeReadinessOrigin.is(forged), false);
    assert.throws(() => PreparedOpenCodeReadinessOrigin.assert(forged, origin, f.profile, f.providerId), { code: 'held' });
  }
  assert.throws(() => Reflect.construct(PreparedOpenCodeReadinessOrigin,
    [Symbol('TEST-forged'), origin, f.profile, f.providerId, [], noop]), { code: 'held' });
  const getter = Object.defineProperty(() => {}, 'readinessOrigin', { get() { effects++; return proof; } });
  assert.throws(() => preparedReadinessOrigin(getter), { code: 'held' });
  assert.throws(() => preparedReadinessOrigin(new Proxy(() => {}, {
    getOwnPropertyDescriptor() { effects++; throw Error('TEST factory Proxy'); },
  })), { code: 'held' });
  assert.equal(effects, 0);
  for (const other of [
    () => PreparedOpenCodeReadinessOrigin.assert(proof, { ...origin, ownerDigest: 'f'.repeat(64) }, f.profile, f.providerId),
    () => PreparedOpenCodeReadinessOrigin.assert(proof, origin, { ...f.profile, configRevision: 'TEST-foreign' }, f.providerId),
    () => PreparedOpenCodeReadinessOrigin.assert(proof, origin, f.profile, 'test-foreign'),
  ]) assert.throws(other, { code: 'held' });
  const foreign = await PreparedOpenCodeReadinessOrigin.prepare({ ...origin, commandId: 'TEST-other' },
    f.profile, f.providerId, () => true, noop);
  assert.throws(() => captureOpenCodeReadinessOrigin(origin, f.profile, f.providerId, () => true, foreign), { code: 'held' });
  const prepared = bindPreparedReadinessOrigin(() => {}, proof);
  assert.equal(preparedReadinessOrigin(prepared), proof);
  assert.deepEqual(Object.getOwnPropertyDescriptor(prepared, 'readinessOrigin'),
    { value: proof, writable: false, enumerable: false, configurable: false });
});

for (const boundary of ['opening', 'closing'] as const)
  test(`readiness sticky loss Host ${boundary} reentry remains held after owner restoration`, async t => {
    const f = fixture(t), origin = await protectRetainedReadinessOrigin(f.origin, noop);
    let ownerCurrent = true, ownerCalls = 0, onCurrent = noop;
    const proof = await PreparedOpenCodeReadinessOrigin.prepare(origin, f.profile, f.providerId, () => {
      ownerCalls++;
      if (!ownerCurrent) return false;
      onCurrent();
      return ownerCurrent;
    }, noop);
    assert.ok(proof);
    const source = present(origin), derivations = f.crypto.materials.length;
    let calls = 0;
    onCurrent = () => {
      if (++calls !== (boundary === 'opening' ? 1 : 2)) return;
      onCurrent = noop;
      ownerCurrent = false;
      try {
        assert.throws(() => PreparedOpenCodeReadinessOrigin.read(proof, source, 1024 * 1024), { code: 'held' });
      } finally { ownerCurrent = true; }
    };
    // Admission has one opening check; a source read also has a closing check after observing bytes.
    const outer = boundary === 'opening'
      ? () => PreparedOpenCodeReadinessOrigin.assertInput(proof, origin, f.input)
      : () => PreparedOpenCodeReadinessOrigin.read(proof, source, 1024 * 1024);
    assert.throws(outer, { code: 'held' });
    assert.equal(calls, boundary === 'opening' ? 1 : 2);
    const observedCalls = ownerCalls;
    assert.throws(() => PreparedOpenCodeReadinessOrigin.assert(proof, origin, f.profile, f.providerId), { code: 'held' });
    assert.throws(() => PreparedOpenCodeReadinessOrigin.assertInput(proof, origin, f.input), { code: 'held' });
    assert.throws(() => PreparedOpenCodeReadinessOrigin.read(proof, source, 1024 * 1024), { code: 'held' });
    assert.equal(ownerCalls, observedCalls, 'observed loss remains sticky before further owner callbacks');
    assert.equal(f.crypto.materials.length, derivations);
    assert.deepEqual(readFileSync(f.path), f.bytes);
  });

test('actual owner finish retains proof after preparation closes; completed reads prepare explicitly without rewrite', async t => {
  const f = fixture(t), origin = await protectRetainedReadinessOrigin(f.origin, noop);
  const store = new FileManagementCommandStore(f.root);
  const target = { profileId: f.profile.profileId, configRevision: f.profile.configRevision,
    selectionDigest: 'a'.repeat(64), selectionFingerprintKdf: { version: 1 as const, salt: 'b'.repeat(32) }, resourceId: 'c'.repeat(64) };
  const result = Promise.withResolvers<boolean>();
  let factories = 0, nativeRuns = 0, closes = 0;
  const native: ModelProbePreparation = () => {
    factories++;
    return { timeoutMs: 60000, run: async () => { nativeRuns++; return result.promise; },
      close: async () => { closes++; return true; }, readiness: () => readinessEvidence };
  };
  const owner = new ModelProbeOwner({ store, fence: new ManagementResourceFence([]), assertWriter: noop,
    select: () => target, prepare: native,
    readinessOriginCurrent: (raw, input, current, proof) =>
      captureOpenCodeReadinessOrigin(raw, f.profile, input.providerId, current ?? (() => true), proof).isCurrent(),
  });
  t.after(async () => { result.resolve(false); await owner.close(); });
  const preparation = { origin, anchor: f.anchor(origin) };
  let preparationOpen = true;
  await owner.prepareContextual(f.input.commandId, f.input.context, f.input, async pending => {
    const proof = await PreparedOpenCodeReadinessOrigin.prepare(origin, f.profile, f.providerId, () => true,
      () => { assert.equal(pending() && preparationOpen, true); });
    const factory = bindPreparedReadinessOrigin(native, proof);
    owner.startPrepared(f.input, () => true, preparation, undefined, factory);
  });
  preparationOpen = false;
  assert.deepEqual({ factories, nativeRuns }, { factories: 1, nativeRuns: 1 });
  result.resolve(true);
  await owner.awaitPrepared(f.input.commandId, f.input.context);
  const saved = store.read(f.input.commandId);
  assert.equal(saved?.phase, 'completed');
  assert.equal(closes, 1);
  assert.throws(() => owner.readCurrent({ commandId: f.input.commandId, profileId: f.input.profileId,
    configRevision: f.input.configRevision }), { code: 'held' });
  const readOriginal = () => assert.deepEqual(store.read(f.input.commandId), saved);
  const cold = await PreparedOpenCodeReadinessOrigin.prepare(origin, f.profile, f.providerId,
    () => { readOriginal(); return true; }, readOriginal);
  const bytes = readdirSync(join(f.root, 'management-commands')).map(name => readFileSync(join(f.root, 'management-commands', name), 'utf8'));
  const derivations = f.crypto.materials.length;
  assert.equal(owner.readCurrent({ commandId: f.input.commandId, profileId: f.input.profileId,
    configRevision: f.input.configRevision }, cold)?.phase, 'completed');
  assert.equal(owner.readNativeReadiness({ commandId: f.input.commandId, profileId: f.input.profileId,
    configRevision: f.input.configRevision, context: f.input.context }, cold)?.readiness.evidence.decision, 'allow');
  assert.equal(f.crypto.materials.length, derivations);
  assert.deepEqual(readdirSync(join(f.root, 'management-commands')).map(name => readFileSync(join(f.root, 'management-commands', name), 'utf8')), bytes);
});

for (const change of ['bytes', 'identity', 'owner'] as const)
  test(`actual asynchronous source verification refuses ${change} drift before durable claim or native allocation`, async t => {
    const f = fixture(t), origin = await protectRetainedReadinessOrigin(f.origin, noop);
    const store = new FileManagementCommandStore(f.root);
    const target = { profileId: f.input.profileId, configRevision: f.input.configRevision,
      selectionDigest: 'a'.repeat(64), resourceId: 'b'.repeat(64) };
    let current = true, factories = 0;
    const owner = new ModelProbeOwner({ store, fence: new ManagementResourceFence([]), assertWriter: noop,
      select: () => target, prepare: () => { factories++; throw Error('TEST unexpected native'); } });
    t.after(() => owner.close());
    const entered = f.crypto.holdNext();
    const pending = owner.prepareContextual(f.input.commandId, f.input.context, f.input, async isPreparing => {
      const proof = await PreparedOpenCodeReadinessOrigin.prepare(origin, f.profile, f.providerId,
        () => current, () => { assert.equal(isPreparing(), true); });
      owner.startPrepared(f.input, () => current, { origin, anchor: f.anchor(origin) }, undefined,
        bindPreparedReadinessOrigin(() => { factories++; throw Error('TEST unexpected factory'); }, proof));
    });
    const refused = assert.rejects(pending, { code: 'held' });
    const resume = await entered;
    assert.equal([...store.list()].length, 0); assert.equal(factories, 0);
    if (change === 'bytes') writeFileSync(f.path, Buffer.from(f.bytes.toString().replace('TEST-inline', 'TEST-edited')));
    else if (change === 'identity') {
      writeFileSync(f.path + '.TEST-replacement', f.bytes); renameSync(f.path + '.TEST-replacement', f.path);
    } else current = false;
    resume(); await refused;
    assert.equal([...store.list()].length, 0); assert.equal(factories, 0);
  });

test('fresh and retained admission refuse weak present-source material while historical reads preserve the original', async t => {
  const f = fixture(t), protectedOrigin = await protectRetainedReadinessOrigin(f.origin, noop);
  const store = new FileManagementCommandStore(f.root);
  const target = { profileId: f.input.profileId, configRevision: f.input.configRevision,
    selectionDigest: 'a'.repeat(64), selectionFingerprintKdf: { version: 1 as const, salt: 'b'.repeat(32) }, resourceId: 'c'.repeat(64) };
  let effects = 0;
  const owner = new ModelProbeOwner({ store, fence: new ManagementResourceFence([]), assertWriter: noop,
    select: () => target, prepare: () => { effects++; throw Error('TEST no fresh native'); },
    readinessOriginCurrent: (origin, input, current, proof) =>
      captureOpenCodeReadinessOrigin(origin, f.profile, input.providerId, current ?? (() => true), proof).isCurrent(),
  });
  t.after(() => owner.close());
  for (const origin of [f.origin, protectedOrigin]) {
    assert.throws(() => owner.startPrepared(f.input, () => true, { origin, anchor: f.anchor(origin) }), { code: 'held' });
    assert.equal([...store.list()].length, 0); assert.equal(effects, 0);
  }
  const origin = f.origin, anchor = f.anchor(origin);
  const saved: StoredModelProbe = { schemaVersion: 1, kind: 'model.probe', ...target, ...f.input,
    purpose: nativeLocalReadinessPurpose, localModelReadinessOrigin: origin, localModelReadinessPreparation: anchor,
    fingerprint: managementDigest({ ...f.input, purpose: nativeLocalReadinessPurpose, target,
      localModelReadinessOrigin: origin, localModelReadinessPreparation: anchor }),
    phase: 'cancelled', resourceHeld: false, ok: false, expiresAt: anchor.expiresAt };
  store.write(saved);
  const bytes = readdirSync(join(f.root, 'management-commands')).map(name => readFileSync(join(f.root, 'management-commands', name), 'utf8'));
  const derivations = f.crypto.materials.length;
  assert.throws(() => owner.startPrepared(f.input, () => true, { origin, anchor }), { code: 'held' });
  await assert.rejects(PreparedOpenCodeReadinessOrigin.prepare(origin, f.profile, f.providerId, () => true, noop),
    { code: 'held' });
  assert.throws(() => readOpenCodeReadinessSource(present(origin), 1024 * 1024, noop), { code: 'held' });
  const read = { commandId: f.input.commandId, profileId: f.input.profileId, configRevision: f.input.configRevision };
  assert.throws(() => owner.readCurrent(read), { code: 'held' });
  assert.equal(owner.read(read)?.phase, 'cancelled', 'original metadata remains readable without material qualification');
  assert.equal(f.crypto.materials.length, derivations); assert.equal(effects, 0);
  assert.deepEqual(store.read(f.input.commandId), saved);
  assert.deepEqual(readdirSync(join(f.root, 'management-commands')).map(name => readFileSync(join(f.root, 'management-commands', name), 'utf8')), bytes);
});

async function activeTeamReadFixture(t: TestContext) {
  let close = async () => {};
  t.after(() => close()); // Physical owner cleanup must precede deletion of its TEST roots.
  const f = fixture(t), origin = await protectRetainedReadinessOrigin(f.origin, noop);
  const prepared = await prepareOpenCodeTestAccount(f.profile, f.input, () => true, { capturedOrigin: origin });
  assert.ok(prepared.account.hasAccount());
  const accountDigest = prepared.account.digest;
  const store = new FileManagementCommandStore(f.root), result = Promise.withResolvers<boolean>();
  let selectHook = noop, debt = false, closed = false, runs = 0, closes = 0;
  const native = bindPreparedReadinessOrigin(() => ({ timeoutMs: 60000,
    run: async () => { runs++; return result.promise; }, close: async () => { closes++; return true; },
    readiness: () => ({ ...readinessEvidence, accountDigest }),
  }), prepared.account.readinessOrigin);
  const owner = new ModelProbeOwner({ store, fence: new ManagementResourceFence([]), assertWriter: noop,
    select: () => { selectHook(); return prepared.target.target; }, prepare: native,
    readinessOriginCurrent: (raw, input, current, proof) =>
      captureOpenCodeReadinessOrigin(raw, f.profile, input.providerId, current ?? (() => true), proof).isCurrent(),
  });
  close = async () => {
    if (closed) return;
    closed = true; result.resolve(false);
    if (debt) await assert.rejects(owner.close(), { code: 'held' });
    else await owner.close();
    assert.equal(closes, 1);
  };
  owner.startPrepared(f.input, () => true, { origin, anchor: f.anchor(origin) });
  const common = { context: f.input.context, model: f.modelId, effort: undefined,
    modelContext: undefined, isCurrent: () => true };
  const runtime: Parameters<typeof executeTeamModelProbe>[0]['runtime'] = {
    async captureLaunchModelProbe(_teamId, _input, action, check) {
      check?.();
      if (action === 'cancel') return { ...common, profile: null, assertOperationAuthority: noop };
      assert.equal(action, 'read');
      return { ...common, profile: f.profile, providerId: f.providerId, launcherSource: undefined,
        launchEvidenceParticipants: 1,
        provenance: { teamBindingDigest: 'a'.repeat(64), selectionDigest: 'b'.repeat(64),
          sourceRevision: 'TEST-source', rosterRevision: 'TEST-roster', destinationKeys: ['TEST-destination'] },
        readinessCapture: undefined, assertReadinessCapture: noop };
    },
  };
  const management: Parameters<typeof executeTeamModelProbe>[0]['management'] = {
    probes: owner,
    prepareProfileTarget: async (profile, check) => { check(); prepared.target.assertMatches(profile); return prepared.target; },
    prepareTeamProbeAdmission: async () => assert.fail('TEST a read cannot admit another native probe'),
    captureFingerprintIdentity: () => assert.fail('TEST selected identity is already captured'),
    admitTeamProbeProfile: () => assert.fail('TEST a read cannot admit another profile'),
    prepareSelection: async () => assert.fail('TEST a read cannot replace its selection'),
    readinessMechanismDigest: () => prepared.target.mechanismDigest,
  };
  const read = () => executeTeamModelProbe({ runtime, management, teamId: 'TEST-team', action: 'read',
    commandId: f.input.commandId, payload: { launchId: 'TEST-launch', rosterRevision: 'TEST-roster',
      memberId: 'TEST-member', model: f.modelId } });
  return { ...f, store, owner, read, result, close, counts: () => ({ runs, closes }),
    expectDebt: () => { debt = true; }, onSelect: (hook: () => void) => { selectHook = hook; } };
}

test('actual Team running read uses its active proof; completion enters only the exact cold branch', async t => {
  const f = await activeTeamReadFixture(t), before = f.crypto.materials.length;
  const entered = f.crypto.holdNext();
  const pending = f.read().then(value => ({ kind: 'value' as const, value }), error => ({ kind: 'error' as const, error }));
  const observed = await Promise.race([pending, entered.then(resume => ({ kind: 'crypto' as const, resume }))]);
  if (observed.kind === 'crypto') {
    // The previous implementation loses a legitimate acknowledged completion at this exact await.
    f.result.resolve(true); await f.owner.awaitPrepared(f.input.commandId, f.input.context);
    observed.resume();
    const completedRead = await pending;
    assert.fail('TEST running read entered the cold KDF and returned ' + completedRead.kind);
  }
  assert.equal(observed.kind, 'value');
  assert.equal(observed.kind === 'value' && observed.value?.phase, 'running');
  assert.equal(f.crypto.materials.length, before, 'an active original performs zero new source derivations');
  f.crypto.restore(); // The unused callback barrier must not hold the subsequent explicit cold read.
  f.result.resolve(true); await f.owner.awaitPrepared(f.input.commandId, f.input.context);
  const saved = f.store.read(f.input.commandId), bytes = readFileSync(join(f.root, 'management-commands', readdirSync(join(f.root, 'management-commands'))[0]!));
  assert.equal(saved?.phase, 'completed');
  const cold = observeReadinessCrypto(); t.after(cold.restore);
  assert.equal((await f.read())?.phase, 'completed');
  assert.equal(cold.materials.length, 1, 'completed reads still verify the exact retained protected reference');
  assert.deepEqual(f.store.read(f.input.commandId), saved);
  assert.deepEqual(readFileSync(join(f.root, 'management-commands', readdirSync(join(f.root, 'management-commands'))[0]!)), bytes);
  assert.deepEqual(f.counts(), { runs: 1, closes: 1 });
});

for (const change of ['source', 'receipt'] as const)
  test(`actual Team active read refuses changed ${change} without a cold fallback`, async t => {
    const f = await activeTeamReadFixture(t), before = f.crypto.materials.length;
    const original = f.store.read(f.input.commandId); assert.ok(original?.kind === 'model.probe');
    const changed = { ...original, expiresAt: original.expiresAt + 1 };
    if (change === 'source') writeFileSync(f.path, f.bytes.toString().replace('TEST-inline', 'TEST-changed'));
    else {
      f.expectDebt();
      f.onSelect(() => { f.onSelect(noop); f.store.write(changed); });
    }
    await assert.rejects(f.read(), { code: 'held' });
    assert.equal(f.crypto.materials.length, before, 'refusal cannot obtain a substitute cold proof');
    assert.deepEqual(f.store.read(f.input.commandId), change === 'receipt' ? changed : original);
    await f.close();
    assert.deepEqual(f.counts(), { runs: 1, closes: 1 });
    if (change === 'receipt') assert.deepEqual(f.store.read(f.input.commandId), changed,
      'lost original acknowledgement remains held without replacing the foreign row');
  });
