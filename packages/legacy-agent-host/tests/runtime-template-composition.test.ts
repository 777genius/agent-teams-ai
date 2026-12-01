import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { ProviderManagementCoordinator } from '../dist/composition/ProviderManagementCoordinator.js';
import { PreparedManagementTarget } from '../dist/management/PreparedManagementTarget.js';
import { PreparedManagementTargets } from '../dist/management/PreparedManagementTargets.js';
import { openCodeManagementProfileSchema } from '../dist/management/profile.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { createHostProviderManagementComposition } from '../dist/composition/createHostProviderManagementComposition.js';
import { PreparedRuntimeRecipeTemplates } from '../dist/composition/PreparedRuntimeRecipeTemplates.js';
import { RuntimeSourceIndex } from '../dist/composition/RuntimeSourceIndex.js';
import { RuntimeTeamCoordinator } from '../dist/composition/RuntimeTeamCoordinator.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import { ManagementCommandError } from '../dist/management/commandRecords.js';
import { SecretFingerprintError } from '../dist/management/secretFingerprint.js';
import { RuntimeOwnerError } from '../dist/runtime/contracts.js';
import { TeamLaunchError } from '../dist/team-launch/contracts.js';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';

const options = { concurrency: false, timeout: 15_000 };
const held = (error: unknown) => error instanceof ManagementCommandError && error.code === 'held';
const templateHeld = (error: unknown) => error instanceof TeamLaunchError && error.code === 'hold';

function fixture(t: TestContext, withTemplates = true) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-template-composition-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const template = runtimeMemberProfileSchema.parse({
    provider: 'claude', cwd: root,
    executable: { path: realpathSync(process.execPath), sha256: 'a'.repeat(64) },
    environment: { HOME: root, USERPROFILE: root, TEST_KEY: 'TEST-private-template-key' },
    teamId: 'TEST-template-team', memberId: 'TEST-template-member', principalId: 'TEST-template-principal',
    sessionId: 'TEST-template-session', generation: 0, configRevision: 'TEST-template-revision',
    model: 'TEST-model', accountBinding: 'TEST-account', nativeTools: [], autoAllowedTools: [],
    limits: { queuedInputs: 4, inputBytes: 65536, outputBytes: 8192,
      outputEvents: 16, pendingInteractions: 4, timeoutMs: 1000 },
  });
  const profile: TeamHostProfile = {
    schemaVersion: 1, owner: { ownerId: 'TEST-owner', profileId: 'TEST-profile',
      revision: 'TEST-revision', storageRoot: root, protocolVersion: 1, buildId: 'TEST-build',
      nodeSha256: 'b'.repeat(64), hostEntrySha256: 'c'.repeat(64) },
    principalId: 'TEST-user', teams: [],
    runtime: { members: [], providerTemplates: withTemplates ? [template] : [] },
  };
  let current = true;
  const assertWriter = () => { t.signal.throwIfAborted(); if (!current) throw new ManagementCommandError('held'); };
  const create = () => createHostProviderManagementComposition(profile, assertWriter, () => {});
  return { root, profile, template, create, revoke: () => { current = false; },
    header: join(root, '.host-fingerprint-identity.json') };
}

test('no templates and no Sources require no identity file or preparation', options, async t => {
  const f = fixture(t, false);
  t.mock.method(PreparedRuntimeRecipeTemplates, 'prepare', () => assert.fail('empty templates cannot run crypto'));
  const composition = f.create();
  assert.equal(composition.sources, undefined);
  assert.equal(composition.management, undefined);
  assert.equal(composition.captureTemplates(), undefined);
  await composition.initialize();
  assert.equal(composition.captureTemplates(), undefined);
  assert.equal(existsSync(f.header), false);
});

test('template-only composition prepares one shared proof and preserves the Header across cold startup', options, async t => {
  const f = fixture(t), originalPrepare = PreparedRuntimeRecipeTemplates.prepare;
  let calls = 0;
  t.mock.method(PreparedRuntimeRecipeTemplates, 'prepare', (...args: Parameters<typeof originalPrepare>) => {
    calls++; return originalPrepare(...args);
  });
  const composition = f.create();
  assert.equal(composition.sources, undefined); assert.equal(composition.management, undefined);
  assert.throws(() => composition.captureTemplates(), held);
  const first = composition.initialize(), second = composition.initialize();
  assert.equal(first, second);
  await Promise.all([first, second]);
  const captured = composition.captureTemplates();
  assert.ok(captured); assert.equal(calls, 1);
  assert.equal(composition.captureTemplates(), captured);
  const fingerprint = captured.fingerprint(f.template), bytes = readFileSync(f.header);
  const cold = f.create();
  await cold.initialize();
  assert.equal(cold.captureTemplates()!.fingerprint(f.template), fingerprint);
  assert.deepEqual(readFileSync(f.header), bytes);
});

test('an issued template proof cannot recover after its original material loss was observed', options, async t => {
  const f = fixture(t), composition = f.create();
  await composition.initialize();
  const original = composition.captureTemplates();
  assert.ok(original);
  const key = f.profile.runtime!.providerTemplates![0]!.environment.TEST_KEY!;
  f.profile.runtime!.providerTemplates![0]!.environment.TEST_KEY = 'TEST-temporary-replacement';
  assert.throws(() => composition.captureTemplates(), held);
  f.profile.runtime!.providerTemplates![0]!.environment.TEST_KEY = key;
  assert.throws(() => composition.captureTemplates(), templateHeld);
  assert.throws(() => original.assertCurrent(), templateHeld);
  const fresh = f.create();
  await fresh.initialize();
  assert.ok(fresh.captureTemplates());
  assert.notEqual(fresh.captureTemplates(), original);
  assert.throws(() => original.assertCurrent(), templateHeld);
});

test('an observed missing Header permits metadata initialization but cannot issue or renew a template proof', options, async t => {
  const f = fixture(t), composition = f.create();
  const original = readFileSync(f.header);
  unlinkSync(f.header);
  await composition.initialize();
  assert.throws(() => composition.captureTemplates(), held);
  assert.equal(existsSync(f.header), false);
  writeFileSync(f.header, original, { mode: 0o600 });
  await composition.initialize();
  assert.throws(() => composition.captureTemplates(), held);
  assert.deepEqual(readFileSync(f.header), original);
});

test('a corrupt existing Header remains unchanged while template admission stays held', options, async t => {
  const f = fixture(t);
  writeFileSync(f.header, 'TEST-invalid-header', { mode: 0o600 });
  const composition = f.create(), original = readFileSync(f.header);
  await composition.initialize();
  assert.throws(() => composition.captureTemplates(), held);
  assert.deepEqual(readFileSync(f.header), original);
});

for (const loss of ['writer', 'original'] as const) {
  test('template preparation cannot conceal ' + loss + ' loss as readonly compatibility', options, async t => {
    const f = fixture(t), originalPrepare = PreparedRuntimeRecipeTemplates.prepare;
    const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    t.mock.method(PreparedRuntimeRecipeTemplates, 'prepare', async (...args: Parameters<typeof originalPrepare>) => {
      try {
        const result = await originalPrepare(...args);
        entered.resolve(); await release.promise; return result;
      } catch (error) { entered.reject(error); throw error; }
    });
    const composition = f.create(), pending = composition.initialize(), drained = Promise.allSettled([pending]);
    try {
      await entered.promise;
      if (loss === 'writer') f.revoke();
      else f.profile.runtime!.providerTemplates![0]!.environment.TEST_KEY = 'TEST-replaced';
      release.resolve();
      await assert.rejects(pending, held);
      assert.throws(() => composition.captureTemplates(), held);
      if (loss === 'original') {
        f.profile.runtime!.providerTemplates![0]!.environment.TEST_KEY = 'TEST-private-template-key';
        await assert.rejects(composition.initialize(), held);
        assert.throws(() => composition.captureTemplates(), held);
      }
    } finally { release.resolve(); await drained; }
  });
}

test('Host initialization retains original owner loss after restoration without provider allocation', options, async t => {
  const f = fixture(t), composition = f.create(), revision = f.profile.owner.revision;
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const runtimeHeld = (error: unknown) => error instanceof RuntimeOwnerError && error.code === 'hold';
  let providerCalls = 0, sourcePreparations = 0;
  const create = (initializeSources: () => Promise<void>) => new RuntimeTeamCoordinator({
    profile: f.profile, teams: new Map(), initializeSources,
    captureFingerprintIdentity: composition.captureFingerprintIdentity,
    captureTemplates: composition.captureTemplates,
    assertWriter: () => {
      t.signal.throwIfAborted();
      composition.captureFingerprintIdentity().assertCurrent();
    },
    createProvider() {
      providerCalls++;
      return assert.fail('TEST metadata initialization cannot allocate a provider');
    },
  });
  const original = create(async () => {
    sourcePreparations++;
    await composition.initialize();
    entered.resolve();
    await release.promise;
  });
  const pending = original.initialize(), drained = Promise.allSettled([pending]);
  let fresh: RuntimeTeamCoordinator | undefined;
  try {
    await Promise.race([entered.promise, pending.then(() =>
      assert.fail('TEST initialization must wait at its original source boundary'))]);
    assert.ok(composition.captureTemplates(), 'the real source preparation completed before the pause');
    const header = readFileSync(f.header);
    assert.equal(sourcePreparations, 1);
    assert.equal(providerCalls, 0);
    f.profile.owner.revision = 'TEST-replaced-owner-during-initialization';
    release.resolve();
    await assert.rejects(pending, runtimeHeld);
    f.profile.owner.revision = revision;
    await assert.rejects(original.initialize(), runtimeHeld,
      'restoring the original profile cannot retry its refused initialization');
    assert.equal(sourcePreparations, 1, 'the original initializer does not repeat source preparation');
    fresh = create(() => composition.initialize());
    await fresh.initialize();
    await assert.rejects(original.initialize(), runtimeHeld,
      'a fresh valid coordinator cannot revive the previous refused initializer');
    assert.equal(sourcePreparations, 1);
    assert.equal(providerCalls, 0);
    assert.deepEqual(readFileSync(f.header), header, 'source restoration cannot create a replacement identity');
  } finally {
    f.profile.owner.revision = revision;
    release.resolve();
    await drained;
    // Both schedulers are disposed; the refused initializer still reports its original hold.
    const closed = await Promise.allSettled([
      original.close(), fresh?.close(), composition.sources?.close(), composition.management?.close(),
    ]);
    assert.equal(closed[0]!.status, 'rejected');
    if (closed[0]!.status === 'rejected') assert.ok(runtimeHeld(closed[0]!.reason));
    for (const result of closed.slice(1)) if (result.status === 'rejected') throw result.reason;
  }
});

for (const failure of [new SecretFingerprintError('busy'), new Error('TEST-unexpected-template-failure')]) {
  test('template initialization preserves ' + failure.message + ' failures', options, async t => {
    const f = fixture(t);
    t.mock.method(PreparedRuntimeRecipeTemplates, 'prepare', () => Promise.reject(failure));
    const composition = f.create();
    await assert.rejects(composition.initialize(), error => error === failure);
    assert.throws(() => composition.captureTemplates(), held);
  });
}

test('a Source initialization refusal is never converted into template-only compatibility', options, async t => {
  const f = fixture(t);
  mkdirSync(join(f.root, 'runtime-sources'));
  const failure = new ManagementCommandError('held');
  t.mock.method(RuntimeSourceIndex.prototype, 'initialize', () => Promise.reject(failure));
  const composition = f.create();
  await assert.rejects(composition.initialize(), error => error === failure);
  assert.throws(() => composition.captureTemplates(), held);
});

test('an ordinary runtime projects its full Host owner into the exact persistent identity schema', options, async t => {
  const f = fixture(t, false);
  f.profile.runtime!.members.push(f.template);
  f.profile.owner.buildId = 'TEST-build';
  f.profile.owner.nodeSha256 = 'a'.repeat(64);
  f.profile.owner.hostEntrySha256 = 'b'.repeat(64);
  t.mock.method(PreparedRuntimeRecipeTemplates, 'prepare', () => assert.fail('an exact runtime has no template preparation'));
  const composition = f.create();
  let cold: ReturnType<typeof f.create> | undefined;
  try {
    assert.ok(composition.management);
    const identity = composition.captureFingerprintIdentity(), bytes = readFileSync(f.header);
    assert.equal(identity.value.ownerId, f.profile.owner.ownerId);
    assert.equal(identity.value.profileId, f.profile.owner.profileId);
    assert.deepEqual(Object.keys(JSON.parse(bytes.toString('utf8'))).sort(),
      ['fingerprintKdf', 'ownerId', 'profileId', 'schemaVersion']);
    await composition.initialize();
    assert.equal(composition.captureTemplates(), undefined);
    cold = f.create();
    await cold.initialize();
    assert.deepEqual(cold.captureFingerprintIdentity().value, identity.value);
    assert.deepEqual(readFileSync(f.header), bytes);
    identity.assertCurrent();
  } finally {
    await cold?.management?.close();
    await composition.management?.close();
  }
});


function managementProfile(root: string) {
  return openCodeManagementProfileSchema.parse({
    provider: 'opencode', profileId: 'TEST-management', configRevision: 'TEST-revision',
    accountBinding: 'TEST-account', cwd: root,
    executable: { path: realpathSync(process.execPath), sha256: 'a'.repeat(64) },
    environment: { HOME: root, XDG_CONFIG_HOME: root, XDG_DATA_HOME: root, XDG_CACHE_HOME: root },
    endpoint: 'http://127.0.0.1:12345', timeoutMs: 1000,
  });
}

test('composition settlement never initializes fresh work and joins its actual started template callback', options, async t => {
  const f = fixture(t), composition = f.create();
  const original = PreparedRuntimeRecipeTemplates.prepare;
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let calls = 0;
  t.mock.method(PreparedRuntimeRecipeTemplates, 'prepare', async (...args: Parameters<typeof original>) => {
    calls++;
    const proof = await original(...args);
    entered.resolve();
    await release.promise;
    return proof;
  });
  await composition.settlePreparations();
  assert.equal(calls, 0, 'draining alone cannot start template preparation');
  const preparing = composition.initialize(), refused = assert.rejects(preparing, held);
  await entered.promise;
  const bytes = readFileSync(f.header);
  f.revoke();
  let settled = false;
  const draining = composition.settlePreparations().then(() => { settled = true; });
  try {
    await new Promise<void>(done => setImmediate(done));
    assert.equal(settled, false);
  } finally {
    release.resolve();
    await Promise.all([refused, draining]);
  }
  assert.equal(calls, 1);
  assert.equal(composition.initialize(), preparing);
  assert.deepEqual(readFileSync(f.header), bytes);
});

for (const started of [false, true]) {
  test('Runtime close joins only its ' + (started ? 'already started' : 'absent') + ' initialization', options, async t => {
    const f = fixture(t), composition = f.create();
    const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    let preparations = 0, native = 0;
    const runtime = new RuntimeTeamCoordinator({
      profile: f.profile, teams: new Map(),
      captureFingerprintIdentity: composition.captureFingerprintIdentity,
      captureTemplates: composition.captureTemplates, assertWriter() {},
      async initializeSources() { preparations++; entered.resolve(); await release.promise; },
      createProvider() { native++; return assert.fail('TEST cleanup cannot allocate a provider'); },
    });
    const preparing = started ? runtime.initialize() : undefined;
    const observed = preparing ? assert.rejects(preparing, { code: 'hold' }) : Promise.resolve();
    if (started) await entered.promise;
    let closed = false;
    const closing = runtime.close().finally(() => { closed = true; });
    const heldClose = assert.rejects(closing, { code: 'hold' });
    try {
      await new Promise<void>(done => setImmediate(done));
      assert.equal(preparations, started ? 1 : 0, 'close never invokes initialize');
      assert.equal(closed, !started, 'only an actual existing callback delays cleanup');
    } finally {
      release.resolve();
      await Promise.all([observed, heldClose]);
    }
    assert.equal(native, 0);
    assert.equal(preparations, started ? 1 : 0);
  });
}

test('sealed target cache retains actual proof work and refuses late publication or new preparation', options, async t => {
  const f = fixture(t), composition = f.create(), profile = managementProfile(f.root);
  const cache = new PreparedManagementTargets(composition.captureFingerprintIdentity);
  const original = PreparedManagementTarget.create;
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let calls = 0;
  t.mock.method(PreparedManagementTarget, 'create', async (...args: Parameters<typeof original>) => {
    calls++;
    const value = await original(...args);
    entered.resolve();
    await release.promise;
    return value;
  });
  const coordinates = () => ({ resourceId: 'b'.repeat(64), directories: { HOME: f.root } });
  const preparing = cache.prepare(profile, coordinates, () => {}, () => {});
  const refused = assert.rejects(preparing, held);
  await entered.promise;
  cache.sealPreparations();
  let settled = false;
  const draining = cache.settlePreparations().then(() => { settled = true; });
  try {
    await new Promise<void>(done => setImmediate(done));
    assert.equal(settled, false);
    await assert.rejects(cache.prepare(profile, coordinates, () => {}, () => {}), held);
    assert.equal(calls, 1);
  } finally {
    release.resolve();
    await Promise.all([refused, draining]);
  }
  assert.throws(() => cache.current(profile), held);
  assert.throws(() => cache.forSelection(profile.profileId, profile.configRevision), held);
  assert.deepEqual([...new FileManagementCommandStore(f.root).list()], []);
});

for (const callback of ['identity', 'coordinates'] as const) {
  test('target cache refuses reentrant seal from ' + callback + ' before starting a derivation', options, async t => {
    const f = fixture(t), composition = f.create(), profile = managementProfile(f.root);
    let calls = 0;
    const cache = new PreparedManagementTargets(() => {
      if (callback === 'identity') cache.sealPreparations();
      return composition.captureFingerprintIdentity();
    });
    t.mock.method(PreparedManagementTarget, 'create', async () => { calls++; return assert.fail('TEST no post-seal derivation'); });
    await assert.rejects(cache.prepare(profile, () => {
      if (callback === 'coordinates') cache.sealPreparations();
      return { resourceId: 'b'.repeat(64), directories: { HOME: f.root } };
    }, () => {}, () => {}), held);
    await cache.settlePreparations();
    assert.equal(calls, 0);
  });
}

for (const action of ['catalog', 'team-probe'] as const) {
  test('management close joins complete ' + action + ' preparation before any native owner exists', options, async t => {
    const f = fixture(t), composition = f.create(), profile = managementProfile(f.root);
    const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    let native = 0;
    const coordinator = new ProviderManagementCoordinator([profile], () => {}, f.root, {
      captureFingerprintIdentity: composition.captureFingerprintIdentity,
      ...(action === 'catalog' ? { initializeProfiles: async () => { entered.resolve(); await release.promise; } } : {}),
      createProcess() { native++; return assert.fail('TEST cleanup cannot allocate a native process'); },
    });
    if (action === 'team-probe') {
      const original = coordinator.prepareProfileTarget.bind(coordinator);
      t.mock.method(coordinator, 'prepareProfileTarget', async (...args: Parameters<typeof original>) => {
        const target = await original(...args);
        entered.resolve();
        await release.promise;
        return target;
      });
    }
    const selected = { profileId: profile.profileId, configRevision: profile.configRevision };
    const preparing = action === 'catalog' ? coordinator.catalog(selected)
      : coordinator.prepareTeamProbeAdmission(profile, { ...selected,
        commandId: 'TEST-team-probe', providerId: 'TEST-provider', modelId: 'TEST-model' }, () => {});
    const refused = assert.rejects(preparing, { code: 'unavailable' });
    await entered.promise;
    let closed = false;
    const closing = coordinator.close().then(() => { closed = true; });
    try {
      await new Promise<void>(done => setImmediate(done));
      assert.equal(closed, false, 'the complete original call is retained outside the target/native maps');
      assert.equal(native, 0);
    } finally {
      release.resolve();
      await Promise.all([refused, closing]);
    }
    assert.equal(native, 0);
    assert.deepEqual([...new FileManagementCommandStore(f.root).list()], []);
  });
}
