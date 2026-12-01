import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { FileHostFingerprintIdentity, HostFingerprintIdentityUnavailable } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { FileRuntimeSourceIndex } from '../dist/adapters/profile/FileRuntimeSourceIndex.js';
import { acquireProfileWriterLease } from '../dist/adapters/profile/ProfileWriterLease.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { PreparedRuntimeSourceSeed, PreparedRuntimeSourceSeeds } from '../dist/composition/PreparedRuntimeSourceSeed.js';
import { RuntimeSourceIndex } from '../dist/composition/RuntimeSourceIndex.js';
import { providerManagementProfileSchema } from '../dist/management/profile.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import {
  prepareRetainedRuntimeSourceSelection, readRetainedRuntimeSourceSelections,
  runtimeSourceProcessContextSchema,
} from '../dist/owned-process/runtimeSourceSelections.js';
import type { TestContext } from 'node:test';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';
import type { RuntimeSourceGrant } from '../dist/composition/runtimeSourceContracts.js';
import type { StoredRuntimeSourceCommand } from '../dist/management/commandRecords.js';

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-protected-source-')));
  const lease = acquireProfileWriterLease(root), headerPath = join(root, '.host-fingerprint-identity.json');
  t.after(() => { lease.release(); rmSync(root, { recursive: true, force: true }); });
  const bytes = 'TEST inert source bytes; never executed\n', path = join(root, 'TEST-source');
  writeFileSync(path, bytes, { mode: 0o700 });
  const executable = { path, sha256: createHash('sha256').update(bytes).digest('hex') };
  const profile: TeamHostProfile = {
    schemaVersion: 1, principalId: 'TEST-human', teams: [], creation: { contextIds: ['TEST-context'] },
    owner: { ownerId: 'TEST-owner', revision: 'TEST-owner-revision', profileId: 'TEST-host-profile',
      storageRoot: root, protocolVersion: 1, buildId: 'TEST-build', nodeSha256: 'a'.repeat(64), hostEntrySha256: 'b'.repeat(64) },
    management: [providerManagementProfileSchema.parse({
      provider: 'codex', protocolRevision: '0.162.0', profileId: 'TEST-seed', configRevision: 'TEST-seed-revision',
      accountBinding: 'TEST-account', cwd: root, executable, timeoutMs: 1000,
      environment: { HOME: root, CODEX_HOME: root, PATH: root, TEST_SECRET: 'TEST-private-original' },
    })],
  };
  const grant: RuntimeSourceGrant = { targetId: 'c'.repeat(64), ownerId: profile.owner.ownerId,
    ownerRevision: profile.owner.revision, contextId: 'TEST-context', projectPath: root, runtimeId: 'codex',
    profileId: 'TEST-seed', configRevision: 'TEST-seed-revision', teamScopes: [] };
  const assertWriter = () => lease.assertCurrent();
  let nativeChecks = 0;
  const open = (selected = profile) => {
    const header = new FileHostFingerprintIdentity(root,
      { ownerId: selected.owner.ownerId, profileId: selected.owner.profileId }, assertWriter);
    const index: RuntimeSourceIndex = new RuntimeSourceIndex(selected, assertWriter, {
      captureFingerprintIdentity: () => header.readExisting() ??
        header.createInitial(() => index.assertFingerprintIdentityCreationEligible()),
      createNativeCheck: () => { nativeChecks++; return assert.fail('TEST source proof must not allocate native work'); },
    });
    return index;
  };
  const candidate = { sourceKind: 'captured' as const, executable };
  const publish = async (index: RuntimeSourceIndex, commandId: string) => index.publish({
    grant, commandId, expectedRevision: (await index.current({ grant })).revision, candidate,
  }, () => {});
  const legacy = () => {
    const seed = profile.management![0]!, selectionDigest = runtimeDigest({ grant, seed });
    const input = { grant, commandId: 'TEST-legacy', expectedRevision: selectionDigest, candidate };
    const selected = { previousRevision: input.expectedRevision, commandId: input.commandId, grant, candidate };
    const record = { ...selected, revision: runtimeDigest(selected) };
    const receipt: StoredRuntimeSourceCommand = {
      schemaVersion: 1, kind: 'runtime.source', commandId: input.commandId, profileId: seed.profileId,
      configRevision: seed.configRevision, providerId: seed.provider, fingerprint: runtimeDigest(input),
      selectionDigest, resourceId: grant.targetId, resourceHeld: false, sourceId: grant.targetId,
      revision: record.revision, expectedRevision: input.expectedRevision, publicationJson: JSON.stringify(input),
      phase: 'published',
    };
    new FileManagementCommandStore(root).write(receipt);
    new FileRuntimeSourceIndex(root, assertWriter).publish(record, selectionDigest);
    return { record, receipt, selectionDigest };
  };
  const files = () => readdirSync(root, { recursive: true, encoding: 'utf8' }).sort()
    .map(name => [name, statSync(join(root, name)).isFile()
      ? readFileSync(join(root, name)).toString('hex') : null]);
  return { root, headerPath, profile, grant, candidate, open, publish, legacy, files, assertWriter,
    commands: () => new FileManagementCommandStore(root), nativeChecks: () => nativeChecks };
}

test('source construction checks normal admission before creating either physical namespace', (t) => {
  const f = fixture(t), before = readdirSync(f.root).sort();
  let normal = 0, cleanup = 0;
  assert.throws(() => new RuntimeSourceIndex(f.profile, () => {
    normal++;
    f.assertWriter();
    throw new Error('TEST admission sealed');
  }, {
    assertCleanupWriter: () => { cleanup++; f.assertWriter(); },
  }), /TEST admission sealed/);
  assert.equal(normal, 1);
  assert.deepEqual(readdirSync(f.root).sort(), before, 'a live cleanup lease is not new-admission authority');
  assert.equal(cleanup, 0);
});

test('initial public source revision uses the full private seed and one retained descriptor across cold owners', async t => {
  const f = fixture(t), owner = f.open(), first = await owner.current({ grant: f.grant });
  assert.notEqual(first.revision, runtimeDigest({ grant: f.grant, seed: f.profile.management![0]! }));
  assert.equal(JSON.stringify(first).includes('TEST-private-original'), false);
  await owner.close();
  const cold = f.open();
  assert.deepEqual(await cold.current({ grant: f.grant }), first);
  await cold.close();
  const changed = structuredClone(f.profile);
  changed.management![0]!.environment.TEST_SECRET = 'TEST-private-replacement';
  assert.notEqual((await f.open(changed).current({ grant: f.grant })).revision, first.revision);
  assert.equal(f.nativeChecks(), 0);
});

test('new publication retains its strong marker and cold bootstrap prepares only referenced original seeds', async t => {
  const f = fixture(t), owner = f.open();
  const initial = await owner.current({ grant: f.grant }), published = await f.publish(owner, 'TEST-strong');
  assert.equal(published.phase, 'published');
  const saved = f.commands().read('TEST-strong');
  assert.ok(saved?.kind === 'runtime.source');
  assert.equal(saved.selectionFingerprintKdf?.version, 1);
  assert.equal(saved.selectionDigest, initial.revision);
  assert.equal(JSON.stringify(saved).includes('TEST-private-original'), false);
  await owner.close();
  const selected = structuredClone(f.profile);
  selected.management!.push({ ...selected.management![0]!, profileId: 'TEST-unused',
    configRevision: 'TEST-unused-revision', environment: { ...selected.management![0]!.environment, TEST_SECRET: 'TEST-unreferenced' } });
  const calls: string[] = [], create = PreparedRuntimeSourceSeed.create;
  t.mock.method(PreparedRuntimeSourceSeed, 'create', async (...args: Parameters<typeof create>) => {
    calls.push(args[0].profileId); return create(...args);
  });
  const cold = f.open(selected);
  assert.throws(() => cold.retainedManagementState(), { code: 'held' });
  await cold.initialize();
  assert.deepEqual(calls, ['TEST-seed']);
  assert.deepEqual(await cold.current({ grant: f.grant }), published.selection);
  assert.equal(cold.retainedManagementState().profiles.length, 1);
  assert.equal(f.nativeChecks(), 0);
});

test('legacy-to-strong continuation preserves the first receipt anchor and exact original replay', async t => {
  const f = fixture(t), legacy = f.legacy(), owner = f.open();
  assert.equal((await owner.current({ grant: f.grant })).revision, legacy.record.revision);
  const next = await f.publish(owner, 'TEST-strong-continuation');
  const saved = f.commands().read('TEST-strong-continuation');
  assert.ok(saved?.kind === 'runtime.source' && saved.selectionFingerprintKdf);
  assert.equal(saved.expectedRevision, legacy.record.revision);
  assert.notEqual(saved.selectionDigest, legacy.selectionDigest);
  assert.deepEqual(f.commands().read(legacy.receipt.commandId), legacy.receipt);
  await owner.close();
  const cold = f.open();
  await cold.initialize();
  const retained = await cold.retained({ grant: f.grant });
  assert.equal(retained[0]!.revision, legacy.selectionDigest);
  assert.deepEqual(retained.slice(1).map(row => row.revision), [legacy.record.revision, next.selection!.revision]);
  assert.equal((await cold.lookup({ grant: f.grant, commandId: legacy.receipt.commandId }))?.phase, 'published');
  assert.equal(f.nativeChecks(), 0);
});

test('missing protected header cannot be recreated from a successful original source receipt', async t => {
  const f = fixture(t), owner = f.open();
  await f.publish(owner, 'TEST-strong');
  await owner.close();
  const receipt = f.commands().read('TEST-strong');
  rmSync(f.headerPath);
  const cold = f.open();
  assert.throws(() => cold.assertFingerprintIdentityCreationEligible(), { code: 'held' });
  await assert.rejects(cold.initialize());
  assert.equal(existsSync(f.headerPath), false);
  assert.deepEqual(f.commands().read('TEST-strong'), receipt);
  assert.equal(f.nativeChecks(), 0);
});

test('cold changed private seed remains unavailable without replacing the published source or namespace', async t => {
  const f = fixture(t), owner = f.open(), published = await f.publish(owner, 'TEST-strong');
  await owner.close();
  const header = readFileSync(f.headerPath), changed = structuredClone(f.profile);
  changed.management![0]!.environment.TEST_SECRET = 'TEST-different-private-value';
  const cold = f.open(changed);
  await cold.initialize();
  assert.deepEqual(cold.retainedManagementState().profiles, []);
  assert.deepEqual(cold.retainedManagementState().unavailable, [{
    profileId: published.selection!.profileId, configRevision: published.selection!.configRevision,
  }]);
  await assert.rejects(cold.current({ grant: f.grant }));
  assert.deepEqual(readFileSync(f.headerPath), header);
  assert.equal(f.commands().read('TEST-strong')?.phase, 'published');
});

test('independent Main cold verification pins the original Header and cannot create one or allocate native work', async t => {
  const f = fixture(t), owner = f.open(), published = await f.publish(owner, 'TEST-strong');
  await owner.close();
  const profile = runtimeSourceProcessContextSchema.parse(f.profile);
  const reference = { sourceId: f.grant.targetId, revision: published.selection!.revision };
  const read = (proofs: PreparedRuntimeSourceSeeds) =>
    readRetainedRuntimeSourceSelections(profile, [f.grant], () => {}, proofs, reference);
  const prepare = (proofs: PreparedRuntimeSourceSeeds) =>
    prepareRetainedRuntimeSourceSelection(profile, [f.grant], reference, proofs, () => {});
  const derive = t.mock.method(PreparedRuntimeSourceSeed, 'create', PreparedRuntimeSourceSeed.create);
  const before = readdirSync(f.root).sort(), header = readFileSync(f.headerPath), beforeFiles = f.files();
  const receipt = f.commands().read('TEST-strong'), proofs = new PreparedRuntimeSourceSeeds();
  assert.ok(receipt?.kind === 'runtime.source' && receipt.selectionFingerprintKdf);
  assert.throws(() => read(proofs));
  await prepare(proofs);
  assert.deepEqual(read(proofs).map(row => row.record.revision), [reference.revision]);
  assert.equal(derive.mock.callCount(), 1);
  assert.deepEqual(readFileSync(f.headerPath), header);
  assert.deepEqual(readdirSync(f.root).sort(), before);
  assert.deepEqual(f.files(), beforeFiles);
  assert.equal(existsSync(f.headerPath), true);
  assert.deepEqual(f.commands().read('TEST-strong'), receipt);

  rmSync(f.headerPath);
  const missing = readdirSync(f.root).sort(), missingFiles = f.files(), cold = new PreparedRuntimeSourceSeeds();
  assert.throws(() => read(proofs), HostFingerprintIdentityUnavailable, 'first observed header loss keeps its exact refusal');
  assert.throws(() => read(proofs), { code: 'held' }, 'issued proof remains permanently held');
  await assert.rejects(prepare(cold), { code: 'held' });
  assert.throws(() => read(cold), { code: 'held' });
  assert.equal(derive.mock.callCount(), 1, 'missing original refuses before new crypto preparation');
  assert.deepEqual(readdirSync(f.root).sort(), missing);
  assert.deepEqual(f.files(), missingFiles);
  assert.equal(existsSync(f.headerPath), false);
  assert.deepEqual(f.commands().read('TEST-strong'), receipt);
  assert.equal(f.nativeChecks(), 0);
});

for (const loss of ['missing', 'different-descriptor'] as const) {
  test('independent Main refuses a ' + loss + ' protected Header before derivation without effects', async t => {
    const f = fixture(t), owner = f.open(), published = await f.publish(owner, 'TEST-strong');
    await owner.close();
    if (loss === 'missing') rmSync(f.headerPath);
    else {
      const identity = new FileHostFingerprintIdentity(f.root, {
        ownerId: f.profile.owner.ownerId, profileId: f.profile.owner.profileId,
      }, () => {}).readExisting();
      assert.ok(identity);
      const salt = identity.value.fingerprintKdf.salt;
      writeFileSync(f.headerPath, JSON.stringify({ ...identity.value, fingerprintKdf: {
        ...identity.value.fingerprintKdf, salt: (salt[0] === '0' ? '1' : '0') + salt.slice(1),
      } }), { mode: 0o600 });
    }
    const before = f.files(), profile = runtimeSourceProcessContextSchema.parse(f.profile);
    const proofs = new PreparedRuntimeSourceSeeds();
    const reference = { sourceId: f.grant.targetId, revision: published.selection!.revision };
    const create = t.mock.method(PreparedRuntimeSourceSeed, 'create', () =>
      assert.fail('lost protected Header must refuse before derivation'));
    await assert.rejects(prepareRetainedRuntimeSourceSelection(profile, [f.grant], reference, proofs, () => {}),
      { code: 'held' });
    assert.throws(() => readRetainedRuntimeSourceSelections(profile, [f.grant], () => {}, proofs, reference),
      { code: 'held' });
    assert.equal(create.mock.callCount(), 0);
    assert.deepEqual(f.files(), before);
    assert.equal(existsSync(f.headerPath), loss !== 'missing');
    assert.equal(f.nativeChecks(), 0);
  });
}

test('source seal joins the actual original fingerprint preparation before cleanup settles', { timeout: 15000 }, async t => {
  const f = fixture(t), owner = f.open();
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const create = PreparedRuntimeSourceSeed.create;
  t.mock.method(PreparedRuntimeSourceSeed, 'create', async (...args: Parameters<typeof create>) => {
    entered.resolve(); await release.promise; return create(...args);
  });
  const pending = owner.current({ grant: f.grant });
  const rejected = assert.rejects(pending);
  let closed = false;
  let closing: Promise<void> | undefined;
  try {
    await Promise.race([entered.promise, pending.then(() => { throw new Error('TEST preparation completed before its barrier'); })]);
    closing = owner.close().then(() => { closed = true; });
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(closed, false, 'public refusal does not settle the actual preparation dependency');
    assert.equal([...f.commands().list()].length, 0);
    assert.equal(f.nativeChecks(), 0);
  } finally { release.resolve(); await Promise.allSettled([closing, rejected]); }
  await rejected;
  assert.equal(closed, true);
  assert.equal([...f.commands().list()].length, 0);
});

for (const surface of ['prepared', 'published', 'index'] as const)
  for (const boundary of ['before', 'after'] as const)
    test(`source ${surface} ${boundary}-write uncertainty retains its original owner`, async (t) => {
      const f = fixture(t), owner = f.open();
      const commandId = `TEST-uncertain-${surface}-${boundary}`;
      const input = { grant: f.grant, commandId,
        expectedRevision: (await owner.current({ grant: f.grant })).revision, candidate: f.candidate };
      const write = FileManagementCommandStore.prototype.write;
      const publish = FileRuntimeSourceIndex.prototype.publish;
      let failures = 0, admissions = 0;
      const fail = () => { failures++; throw new Error('TEST own write uncertain'); };
      const fault = surface === 'index'
        ? t.mock.method(FileRuntimeSourceIndex.prototype, 'publish',
          function (this: FileRuntimeSourceIndex, ...args: Parameters<typeof publish>) {
            if (boundary === 'before') fail();
            publish.apply(this, args);
            fail();
          })
        : t.mock.method(FileManagementCommandStore.prototype, 'write',
          function (this: FileManagementCommandStore, row: Parameters<typeof write>[0]) {
            const selected = row.commandId === commandId && row.phase === surface;
            if (selected && boundary === 'before') fail();
            write.call(this, row);
            if (selected) fail();
          });
      try {
        await assert.rejects(owner.publish(input, () => { admissions++; }), /TEST own write uncertain/);
      } finally { fault.mock.restore(); }
      assert.equal(failures, 1);
      assert.equal(admissions, surface === 'prepared' ? 0 : 1, 'existing admission ordering is unchanged');
      const receipt = f.commands().read(commandId);
      const path = join(f.root, 'runtime-sources', 'index.json');
      const indexBytes = existsSync(path) ? readFileSync(path) : undefined;
      await assert.rejects(owner.lookup({ grant: f.grant, commandId }), { code: 'held' });
      await assert.rejects(owner.close(), { code: 'held' });
      assert.deepEqual(f.commands().read(commandId), receipt, 'uncertain owner cannot adopt or repair a row');
      assert.deepEqual(existsSync(path) ? readFileSync(path) : undefined, indexBytes);
      const cold = f.open();
      const recovered = await cold.lookup({ grant: f.grant, commandId });
      if (surface === 'prepared' && boundary === 'before') assert.equal(recovered, null);
      else assert.equal(recovered?.phase,
        surface === 'published' || (surface === 'index' && boundary === 'after') ? 'published' : 'prepared');
      await cold.close();
      assert.equal(f.nativeChecks(), 0);
    });

test('source lookup retains physical index loss across exact byte restoration', async (t) => {
  const f = fixture(t), owner = f.open();
  const published = await f.publish(owner, 'TEST-lookup-index-original');
  await owner.close();
  const path = join(f.root, 'runtime-sources', 'index.json');
  const bytes = readFileSync(path), header = readFileSync(f.headerPath);
  const receipt = f.commands().read(published.commandId);
  const cold = f.open();
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const create = PreparedRuntimeSourceSeed.create;
  t.mock.method(PreparedRuntimeSourceSeed, 'create', async (...args: Parameters<typeof create>) => {
    entered.resolve();
    await release.promise;
    return create(...args);
  });
  const lookup = { grant: f.grant, commandId: published.commandId };
  const pending = cold.lookup(lookup);
  const refused = assert.rejects(pending, { code: 'held' });
  try {
    await Promise.race([entered.promise, pending.then(() => assert.fail('original preparation was bypassed'))]);
    rmSync(path);
    await assert.rejects(cold.lookup(lookup), { code: 'held' });
    writeFileSync(path, bytes, { mode: 0o600 });
  } finally { release.resolve(); await refused; }
  await assert.rejects(cold.lookup(lookup), { code: 'held' });
  await assert.rejects(cold.close(), { code: 'held' });
  const fresh = f.open();
  assert.deepEqual(await fresh.lookup(lookup), published);
  await fresh.close();
  assert.deepEqual(readFileSync(path), bytes);
  assert.deepEqual(readFileSync(f.headerPath), header);
  assert.deepEqual(f.commands().read(published.commandId), receipt);
  assert.equal(f.nativeChecks(), 0);
});

test('a shared source-proof waiter cannot regain an original already observed lost while another waiter survives', { timeout: 15000 }, async t => {
  const f = fixture(t), cache = new PreparedRuntimeSourceSeeds(), seed = f.profile.management![0]!;
  const originalDescriptor = { version: 1 as const, salt: '1'.repeat(32) };
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const create = PreparedRuntimeSourceSeed.create;
  let aCurrent = true, observeWaiters: (() => void) | undefined;
  t.mock.method(PreparedRuntimeSourceSeed, 'create', async (...args: Parameters<typeof create>) => {
    observeWaiters = args[3];
    try {
      const value = await create(...args);
      entered.resolve(); await release.promise; return value;
    } catch (error) { entered.reject(error); throw error; }
  });
  const a = cache.prepare(seed, originalDescriptor, () => {}, () => {
    if (!aCurrent) throw new Error('TEST original A was lost');
  });
  const b = cache.prepare(seed, originalDescriptor, () => {}, () => {});
  const settled = Promise.allSettled([a, b]);
  try {
    await entered.promise;
    const check = observeWaiters;
    assert.ok(check);
    aCurrent = false;
    check(); // B keeps the real derivation alive; A's observed loss must remain sticky.
    aCurrent = true;
  } finally { release.resolve(); await settled; }
  await assert.rejects(a);
  const retained = await b;
  assert.equal(cache.current(seed, originalDescriptor), retained);
  assert.equal(f.nativeChecks(), 0);
});
