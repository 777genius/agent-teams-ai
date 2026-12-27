import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';

import { prepareTeamModelReadiness } from '../dist/composition/prepareOwnedTeamModelReadiness.js';
import { V1_NATIVE_MODEL_PROBE_PREFIX } from '../dist/composition/captureTeamProbePreparation.js';
import { teamModelProbeMechanism } from '../dist/composition/teamLaunchModelProbe.js';
import { PreparedManagementTarget } from '../dist/management/PreparedManagementTarget.js';
import { ModelProbeOwner } from '../dist/management/ModelProbeOwner.js';
import { ManagementResourceFence } from '../dist/management/ManagementResourceFence.js';
import { storedManagementCommandSchema, storedModelProbeSchema } from '../dist/management/commandRecords.js';
import { modelReadinessMechanismDigest } from '../dist/team-launch/launchReadiness.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import type { ManagementCommandStore, StoredManagementCommand } from '../dist/management/commandRecords.js';
import type { CapturedHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import type { TeamProbeManagement } from '../dist/composition/captureTeamProbePreparation.js';
import type { ReadinessManagement } from '../dist/composition/PreparedModelReadinessSource.js';
import type { OpenCodeMemberProfile } from '../dist/composition/runtimeProfile.js';
import type { ModelProbeInput } from '../dist/management/ModelProbeOwner.js';

const noop = () => {};
const descriptor = { version: 1 as const, salt: '61'.repeat(16) };
const root = resolve(tmpdir(), 'TEST-team-readiness-preparation');
const profile = (): OpenCodeMemberProfile => ({
  provider: 'opencode', protocolRevision: '1.19.4',
  teamId: 'TEST-team', memberId: 'TEST-member', principalId: 'TEST-principal',
  sessionId: 'TEST-session', generation: 0, configRevision: 'TEST-revision',
  cwd: root, accountBinding: 'TEST-account', model: 'TEST-provider/model',
  executable: { path: resolve(root, 'TEST-opencode'), sha256: '1'.repeat(64) },
  environment: { HOME: root, XDG_CONFIG_HOME: root, XDG_DATA_HOME: root, XDG_CACHE_HOME: root },
  endpoint: 'http://127.0.0.1:12456',
  limits: { queuedInputs: 1, inputBytes: 1024, outputBytes: 4096, outputEvents: 32,
    pendingInteractions: 1, timeoutMs: 1000 },
  nativeOptions: { providerId: 'TEST-provider', agent: 'build' },
});

function fixture() {
  const rows = new Map<string, StoredManagementCommand>(), writes: StoredManagementCommand[] = [];
  const store: ManagementCommandStore = {
    list: () => [...rows.values()].map(row => structuredClone(row)),
    read: id => structuredClone(rows.get(id)),
    write: raw => {
      const row = storedManagementCommandSchema.parse(raw);
      rows.set(row.commandId, row); writes.push(structuredClone(row));
    },
  };
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const admittedInputs: ModelProbeInput[] = [];
  let admissions = 0, factories = 0;
  const probes = new ModelProbeOwner({
    store, fence: new ManagementResourceFence([]), assertWriter: noop,
    select: () => { throw new Error('TEST-unexpected-journal-admission'); },
    prepare: () => { factories++; throw new Error('TEST-unexpected-native-factory'); },
  });
  const header: CapturedHostFingerprintIdentity = {
    value: { schemaVersion: 1, ownerId: 'TEST-owner', profileId: 'TEST-host', fingerprintKdf: descriptor },
    assertCurrent: noop,
  };
  const management: TeamProbeManagement & ReadinessManagement = {
    probes, captureFingerprintIdentity: () => header,
    admitTeamProbeProfile: noop, prepareSelection: async () => {},
    readinessTarget: () => { throw new Error('TEST-unexpected-readiness-read'); },
    readinessMechanismDigest: () => { throw new Error('TEST-unexpected-mechanism-read'); },
    prepareProfileTarget: async selected => {
      const target = await PreparedManagementTarget.create(selected,
        { resourceId: '2'.repeat(64), directories: {} }, descriptor, noop);
      entered.resolve();
      await release.promise;
      return target;
    },
    prepareTeamProbeAdmission: async (_profile, input) => {
      admissions++;
      admittedInputs.push(structuredClone(input));
      throw new Error('TEST-admission-boundary');
    },
  };
  const cutoff = Date.now() + 100000;
  const options: Parameters<typeof prepareTeamModelReadiness>[0] = {
    management, profile: profile(), commandId: 'TEST-readiness', context: '3'.repeat(64), cutoff,
    scope: { schemaVersion: 1, kind: 'team', teamBindingDigest: '4'.repeat(64),
      actionDigest: '5'.repeat(64), selectionDigest: '6'.repeat(64),
      sourceRevision: 'TEST-source', rosterRevision: 'TEST-roster', workspace: root,
      cutoff, destinationKeys: ['TEST-member'] },
    processOrigin: { sourceId: '7'.repeat(64), revision: '8'.repeat(64),
      origin: { kind: 'management', profileId: 'TEST-source-profile', configRevision: 'TEST-source-revision' } },
    isCurrent: () => true,
  };
  const waitEntered = (pending: Promise<unknown>) => Promise.race([
    entered.promise,
    pending.then(() => { throw new Error('TEST-preparation-finished-before-barrier'); }),
  ]);
  return { options, probes, store, entered, release, writes, waitEntered, admittedInputs,
    counts: () => ({ admissions, factories }) };
}

function retainPreparation(f: ReturnType<typeof fixture>) {
  // Retained V1 nested-model probes use the established exact native-model identity.
  const profileId = V1_NATIVE_MODEL_PROBE_PREFIX + runtimeDigest(f.options.profile);
  const target = { profileId, configRevision: profileId,
    resourceId: 'a'.repeat(64), selectionDigest: 'b'.repeat(64) };
  const selected = { ...teamModelProbeMechanism(f.options.profile),
    profileId: target.profileId, configRevision: target.configRevision };
  assert.equal(selected.provider, 'opencode');
  assert.ok(f.options.profile.provider === 'opencode');
  f.options.scope.kind = 'native';
  f.options.prepared = { anchor: {
    originDigest: 'c'.repeat(64), ownerDigest: 'd'.repeat(64), contextId: 'TEST-context',
    commandId: 'TEST-preparation', selectionDigest: 'e'.repeat(64),
    anchorCommandId: f.options.commandId, expiresAt: f.options.cutoff,
  } };
  const original = storedModelProbeSchema.parse({
    schemaVersion: 1, kind: 'model.probe', ...target, commandId: f.options.commandId,
    context: f.options.context, providerId: f.options.profile.nativeOptions.providerId,
    modelId: f.options.profile.model, fingerprint: 'f'.repeat(64),
    phase: 'completed', ok: true, resourceHeld: false, expiresAt: f.options.cutoff,
    readinessScope: { ...f.options.scope, mechanismDigest: modelReadinessMechanismDigest(selected) },
    localModelReadinessPreparation: f.options.prepared.anchor,
  });
  f.store.write(original);
  f.options.management.readinessTarget = () => target;
  return original;
}

test('a changed process origin cannot cross the owned readiness preparation await', async t => {
  const f = fixture();
  t.after(async () => { f.release.resolve(); await f.probes.close(); });
  const pending = prepareTeamModelReadiness(f.options);
  await f.waitEntered(pending);
  assert.ok(f.options.processOrigin);
  f.options.processOrigin.revision = '9'.repeat(64);
  const refused = assert.rejects(pending, { code: 'held' });
  f.release.resolve();
  await refused;
  assert.deepEqual(f.counts(), { admissions: 0, factories: 0 });
  assert.equal(f.writes.length, 0);
});

test('replacing the command cutoff cannot extend an already captured readiness operation', async t => {
  const f = fixture();
  t.after(async () => { f.release.resolve(); await f.probes.close(); });
  const pending = prepareTeamModelReadiness(f.options);
  await f.waitEntered(pending);
  f.options.cutoff += 100000;
  const refused = assert.rejects(pending, { code: 'held' });
  f.release.resolve();
  await refused;
  assert.deepEqual(f.counts(), { admissions: 0, factories: 0 });
  assert.equal(f.writes.length, 0);
});

test('cancellation reaches the readiness owner while its target preparation is awaiting', async t => {
  const f = fixture();
  t.after(async () => { f.release.resolve(); await f.probes.close(); });
  const pending = prepareTeamModelReadiness(f.options);
  await f.waitEntered(pending);
  await assert.rejects(f.probes.cancelContextual(f.options.commandId, f.options.context), { code: 'conflict' });
  const refused = assert.rejects(pending, { code: 'held' });
  f.release.resolve();
  await refused;
  assert.deepEqual(f.counts(), { admissions: 0, factories: 0 });
  assert.equal(f.writes.length, 0);
});

test('an unchanged original reaches account admission after the same preparation boundary', async t => {
  const f = fixture();
  t.after(async () => { f.release.resolve(); await f.probes.close(); });
  const pending = prepareTeamModelReadiness(f.options);
  await f.waitEntered(pending);
  const atAdmission = assert.rejects(pending, /TEST-admission-boundary/u);
  f.release.resolve();
  await atAdmission;
  assert.deepEqual(f.counts(), { admissions: 1, factories: 0 });
  assert.equal(Object.hasOwn(f.admittedInputs[0]!, 'effort'), false);
  assert.equal(f.writes.length, 0);
});

test('absent optional preparation and process origin reach account admission', async t => {
  const f = fixture();
  delete f.options.processOrigin;
  t.after(async () => { f.release.resolve(); await f.probes.close(); });
  const pending = prepareTeamModelReadiness(f.options);
  await f.waitEntered(pending);
  const atAdmission = assert.rejects(pending, /TEST-admission-boundary/u);
  f.release.resolve();
  await atAdmission;
  assert.deepEqual(f.counts(), { admissions: 1, factories: 0 });
  assert.equal(f.writes.length, 0);
});

for (const change of ['added', 'removed', 'null'] as const) {
  test(`an optional process origin ${change} during preparation is held`, async t => {
    const f = fixture(), original = structuredClone(f.options.processOrigin);
    assert.ok(original);
    if (change !== 'removed') delete f.options.processOrigin;
    t.after(async () => { f.release.resolve(); await f.probes.close(); });
    const pending = prepareTeamModelReadiness(f.options);
    await f.waitEntered(pending);
    if (change === 'added') f.options.processOrigin = original;
    else if (change === 'removed') delete f.options.processOrigin;
    else Reflect.set(f.options, 'processOrigin', null);
    const refused = assert.rejects(pending, { code: 'held' });
    f.release.resolve();
    await refused;
    assert.deepEqual(f.counts(), { admissions: 0, factories: 0 });
    assert.equal(f.writes.length, 0);
  });
}

test('an optional preparation added during the target await cannot gain admission', async t => {
  const f = fixture();
  t.after(async () => { f.release.resolve(); await f.probes.close(); });
  const pending = prepareTeamModelReadiness(f.options);
  await f.waitEntered(pending);
  f.options.prepared = { anchor: {
    originDigest: 'a'.repeat(64), ownerDigest: 'b'.repeat(64), contextId: 'TEST-context',
    commandId: 'TEST-preparation', selectionDigest: 'c'.repeat(64),
    anchorCommandId: f.options.commandId, expiresAt: f.options.cutoff,
  } };
  const refused = assert.rejects(pending, { code: 'held' });
  f.release.resolve();
  await refused;
  assert.deepEqual(f.counts(), { admissions: 0, factories: 0 });
  assert.equal(f.writes.length, 0);
});

test('a retained preparation with no origin replays without fresh admission or effects', async t => {
  const f = fixture(), original = retainPreparation(f);
  t.after(async () => { f.release.resolve(); await f.probes.close(); });
  const result = await prepareTeamModelReadiness(f.options);
  assert.equal(result.reference.commandId, original.commandId);
  assert.equal(result.reference.context, original.context);
  assert.equal(result.reference.purpose, 'ordinary');
  assert.deepEqual(f.counts(), { admissions: 0, factories: 0 });
  assert.deepEqual(f.writes, [original]);
  assert.deepEqual(f.store.read(original.commandId), original);
});

for (const change of ['anchor', 'null origin'] as const) {
  test(`a retained preparation replay rejects a changed ${change}`, async t => {
    const f = fixture(), original = retainPreparation(f);
    t.after(async () => { f.release.resolve(); await f.probes.close(); });
    assert.ok(f.options.prepared);
    if (change === 'anchor') f.options.prepared.anchor.contextId = 'TEST-other-context';
    else Reflect.set(f.options.prepared, 'origin', null);
    await assert.rejects(prepareTeamModelReadiness(f.options), { code: 'conflict' });
    assert.deepEqual(f.counts(), { admissions: 0, factories: 0 });
    assert.deepEqual(f.writes, [original]);
    assert.deepEqual(f.store.read(original.commandId), original);
  });
}

test('a supported original effort reaches account admission unchanged', async t => {
  const f = fixture();
  assert.ok(f.options.profile.provider === 'opencode');
  f.options.profile.nativeOptions.variant = 'high';
  t.after(async () => { f.release.resolve(); await f.probes.close(); });
  const pending = prepareTeamModelReadiness(f.options);
  await f.waitEntered(pending);
  const atAdmission = assert.rejects(pending, /TEST-admission-boundary/u);
  f.release.resolve();
  await atAdmission;
  assert.deepEqual(f.counts(), { admissions: 1, factories: 0 });
  const input = f.admittedInputs[0]!;
  assert.equal(input.effort, 'high');
  assert.equal(input.providerId, f.options.profile.nativeOptions.providerId);
  assert.equal(input.modelId, f.options.profile.model);
  assert.equal(input.context, f.options.context);
  assert.equal(f.writes.length, 0);
});

test('an unsupported original effort rejects before account admission or native effects', async t => {
  const f = fixture();
  assert.ok(f.options.profile.provider === 'opencode');
  f.options.profile.nativeOptions.variant = 'TEST-unsupported-effort';
  t.after(async () => { f.release.resolve(); await f.probes.close(); });
  const pending = prepareTeamModelReadiness(f.options);
  await f.waitEntered(pending);
  const refused = assert.rejects(pending, { name: 'ZodError' });
  f.release.resolve();
  await refused;
  assert.deepEqual(f.counts(), { admissions: 0, factories: 0 });
  assert.deepEqual(f.admittedInputs, []);
  assert.equal(f.writes.length, 0);
});
