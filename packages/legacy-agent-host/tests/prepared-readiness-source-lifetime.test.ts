import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { PreparedManagementTarget } from '../dist/management/PreparedManagementTarget.js';
import { prepareOpenCodeProbeAccount } from '../dist/composition/openCodeProbeAccount.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { captureOpenCodeManagementCoordinates } from '../dist/composition/captureOpenCodeManagementCoordinates.js';
import { PreparedModelReadinessSource } from '../dist/composition/PreparedModelReadinessSource.js';
import type { ReadinessManagement } from '../dist/composition/PreparedModelReadinessSource.js';
import { assertPreparedMemberModelReadiness, capturePreparedModelReference } from '../dist/composition/prepareTeamModelReadiness.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import { teamModelProbeMechanism } from '../dist/composition/teamLaunchModelProbe.js';
import { ManagementResourceFence } from '../dist/management/ManagementResourceFence.js';
import { ModelProbeOwner } from '../dist/management/ModelProbeOwner.js';
import { ManagementCommandError, storedModelProbeSchema } from '../dist/management/commandRecords.js';
import { managementDigest } from '../dist/management/identity.js';
import { modelReadinessMechanismDigest } from '../dist/team-launch/launchReadiness.js';

const options = { concurrency: false, timeout: 15_000 };
const held = (error: unknown) => error instanceof ManagementCommandError && error.code === 'held';
const forbidden = (): never => { throw new Error('TEST readonly retained source must not prepare fresh authority'); };

async function fixture(t: TestContext, legacy = false) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-readiness-source-lifetime-')));
  let ownedProbes: ModelProbeOwner | undefined = undefined;
  t.after(async () => {
    try { await ownedProbes?.close(); } finally { rmSync(root, { recursive: true, force: true }); }
  });
  const home = join(root, 'home'), data = join(root, 'data'), config = join(root, 'config');
  const cache = join(root, 'cache'), cwd = join(root, 'workspace');
  for (const path of [home, data, config, cache, cwd]) mkdirSync(path, { mode: 0o700 });
  writeFileSync(join(cwd, 'opencode.json'), JSON.stringify({ provider: { 'TEST-provider': {
    npm: '@ai-sdk/openai-compatible',
    options: { baseURL: 'https://example.test/v1', apiKey: 'TEST-original-configured-key' },
  } } }), { mode: 0o600 });
  const profile = runtimeMemberProfileSchema.parse({
    provider: 'opencode', protocolRevision: '1.19.4', teamId: 'TEST-team', memberId: 'TEST-member',
    principalId: 'TEST-principal', sessionId: 'TEST-session', generation: 0, configRevision: 'TEST-revision',
    accountBinding: 'TEST-account', cwd, model: 'TEST-model',
    executable: { path: realpathSync(process.execPath), sha256: 'a'.repeat(64) },
    environment: { HOME: home, XDG_DATA_HOME: data, XDG_CONFIG_HOME: config, XDG_CACHE_HOME: cache,
      ...(process.platform === 'win32' ? { USERPROFILE: home } : {}) },
    endpoint: 'http://127.0.0.1:12345',
    limits: { queuedInputs: 1, inputBytes: 1024, outputBytes: 4096, outputEvents: 32,
      pendingInteractions: 1, timeoutMs: 1000 },
    nativeOptions: { providerId: 'TEST-provider', agent: 'build' },
  });
  assert.equal(profile.provider, 'opencode');
  const mechanism = teamModelProbeMechanism(profile);
  assert.ok(mechanism.provider === 'opencode');
  const selected = { ...mechanism, profileId: 'TEST-probe-profile', configRevision: 'TEST-probe-revision' };
  const coordinates = captureOpenCodeManagementCoordinates(selected);
  const identity = legacy ? undefined : new FileHostFingerprintIdentity(root,
    { ownerId: 'TEST-owner', profileId: 'TEST-host' }, () => {}).createInitial(() => {});
  const assertCurrent = () => { identity?.assertCurrent(); };
  const preparedTarget = identity && await PreparedManagementTarget.create(selected, coordinates,
    identity.value.fingerprintKdf, assertCurrent);
  const preparedAccount = preparedTarget && await prepareOpenCodeProbeAccount({ profile: selected,
    input: { providerId: 'TEST-provider', modelId: 'TEST-model' }, target: preparedTarget,
    isCurrent: () => { assertCurrent(); return true; }, assertOperationOriginal: assertCurrent });
  if (preparedAccount) assert.ok(preparedAccount.digest);
  const target = preparedTarget?.target ?? { profileId: selected.profileId, configRevision: selected.configRevision,
    resourceId: coordinates.resourceId, selectionDigest: managementDigest({
      profile: selected, directories: coordinates.directories,
    }) };
  const original = storedModelProbeSchema.parse({
    schemaVersion: 1, ...target, kind: 'model.probe', commandId: 'TEST-original-probe',
    providerId: 'TEST-provider', modelId: 'TEST-model', fingerprint: 'b'.repeat(64), context: 'c'.repeat(64),
    phase: 'completed', ok: true, resourceHeld: false, expiresAt: Date.now() + 60_000,
    readinessScope: { schemaVersion: 1, kind: 'native', teamBindingDigest: 'd'.repeat(64),
      actionDigest: 'e'.repeat(64), selectionDigest: 'f'.repeat(64), sourceRevision: 'TEST-source',
      rosterRevision: 'TEST-roster', mechanismDigest: preparedTarget?.mechanismDigest ?? modelReadinessMechanismDigest(selected), workspace: cwd,
      cutoff: Date.now() + 60_000, destinationKeys: ['TEST-member'],
      accountDigest: preparedAccount?.digest ?? managementDigest({ binding: profile.accountBinding, key: null,
        configuredKey: 'TEST-original-configured-key' }),
    },
  });
  const store = new FileManagementCommandStore(root);
  store.write(original);
  const probes = new ModelProbeOwner({ store, fence: new ManagementResourceFence(store.list()),
    assertWriter: () => {}, select: () => target, prepare: forbidden });
  ownedProbes = probes;
  const management: ReadinessManagement = {
    probes, readinessTarget: value => { preparedTarget?.assertMatches(value); return target; },
    prepareProfileTarget: async (value, current) => {
      current();
      if (!preparedTarget) return forbidden();
      preparedTarget.assertMatches(value);
      current();
      return preparedTarget;
    },
    captureFingerprintIdentity: forbidden,
  };
  const current = () => true;
  const capture = () => capturePreparedModelReference({ management, profile,
    commandId: original.commandId, context: original.context!, kind: 'native', isCurrent: current });
  const check = (prepared: Awaited<ReturnType<typeof capture>>) =>
    assertPreparedMemberModelReadiness({ management, profile, prepared, isCurrent: current });
  const read = () => probes.readRetainedProbe(original.commandId, original.context!);
  return { management, profile, store, original, capture, check, read };
}

test('a fresh explicit capture cannot replace the nominal source held by an older readiness reference',
  options, async t => {
    const f = await fixture(t), first = await f.capture();
    const firstSource = PreparedModelReadinessSource.read(f.management, f.profile, f.read());
    assert.ok(firstSource.account);
    f.store.write({ ...f.original, expiresAt: f.original.expiresAt + 1 });
    assert.throws(() => firstSource.account!.assertCurrent(), held);
    f.store.write(f.original);
    const next = await f.capture();
    const nextSource = PreparedModelReadinessSource.read(f.management, f.profile, f.read());
    assert.notEqual(nextSource, firstSource);
    assert.deepEqual(next.reference, first.reference, 'a matching public locator does not replace private provenance');
    assert.doesNotThrow(() => f.check(next));
    assert.throws(() => f.check(first), held);
    assert.deepEqual(f.read(), f.original, 'readonly recapture leaves the original journal unchanged');
  });

test('an issued readiness reference retains an observed full-record refusal after old bytes return',
  options, async t => {
    const f = await fixture(t), first = await f.capture();
    f.store.write({ ...f.original, expiresAt: f.original.expiresAt + 1 });
    assert.throws(() => f.check(first), held);
    f.store.write(f.original);
    const next = await f.capture();
    assert.doesNotThrow(() => f.check(next));
    assert.throws(() => f.check(first), held);
    assert.deepEqual(f.read(), f.original);
  });

test('independent unchanged captures can both use their own original readonly source',
  options, async t => {
    const f = await fixture(t), first = await f.capture(), second = await f.capture();
    assert.notEqual(first, second);
    assert.deepEqual(first.reference, second.reference);
    assert.doesNotThrow(() => f.check(first));
    assert.doesNotThrow(() => f.check(second));
    assert.deepEqual(f.read(), f.original);
  });

test('an old account proof remains unchanged and cannot issue a readiness source', options, async t => {
  const f = await fixture(t, true);
  const original = JSON.stringify(f.read());
  const configPath = join(f.profile.cwd, 'opencode.json'), config = readFileSync(configPath, 'utf8');
  await assert.rejects(f.capture(), held);
  assert.equal(JSON.stringify(f.read()), original);
  assert.equal(readFileSync(configPath, 'utf8'), config);
});
