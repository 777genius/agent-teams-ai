import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { applyLaunchConfiguration } from '../dist/composition/launchConfiguration.js';
import { withOpenCodeSelectedProvider } from '../dist/composition/withOpenCodeSelectedProvider.js';
import { OpenCodeManagementHost } from '../dist/adapters/providers/OpenCodeManagementHost.js';
import { runOpenCodeModelProbe } from '../dist/adapters/providers/runOpenCodeModelProbe.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { ProviderManagementCoordinator } from '../dist/composition/ProviderManagementCoordinator.js';
import { hasV1NativeModelProbeIdentity } from '../dist/composition/captureTeamProbePreparation.js';
import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { createFilesystemTeamOwner } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import { FileTeamRuntimeBindings } from '../dist/adapters/team/FileTeamRuntimeBindings.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { captureOpenCodeManagementCoordinates } from '../dist/composition/captureOpenCodeManagementCoordinates.js';
import { createMemberObservation, qualifyMemberObservation, readMemberProfilePairs } from '../dist/composition/createMemberEntry.js';
import type { HostedTeam } from '../dist/composition/MemberEntry.js';
import type { ReadinessManagement } from '../dist/composition/PreparedModelReadinessSource.js';
import { captureNativeRestartReadiness, capturePreparedModelReference } from '../dist/composition/prepareTeamModelReadiness.js';
import { preflightNativeMemberModel } from '../dist/composition/preflightNativeMemberModel.js';
import { compileRuntimeMemberProfile } from '../dist/composition/runtimeCaptureSource.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import { teamModelProbeProfile, teamModelProbeMechanism } from '../dist/composition/teamLaunchModelProbe.js';
import { applyTeamModelProbeSelection } from '../dist/composition/teamModelProbeRecipe.js';
import { ModelProbeOwner } from '../dist/management/ModelProbeOwner.js';
import { ManagementResourceFence } from '../dist/management/ManagementResourceFence.js';
import { ManagementCommandError, storedModelProbeSchema } from '../dist/management/commandRecords.js';
import { modelReadinessMechanismDigest } from '../dist/team-launch/launchReadiness.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { opencodeV2ModelProbeProfile } from './fixtures/opencode-v2-model-probe-profile.ts';
import type { OpenCodeProbeClient } from '../dist/adapters/providers/runOpenCodeModelProbe.js';
import type { ModelProbeInput, NativeModelProbe } from '../dist/management/ModelProbeOwner.js';
import type { ProviderManagementProfile } from '../dist/management/profile.js';
import type { RuntimeMemberProfile } from '../dist/composition/runtimeProfile.js';
import type { TestContext } from 'node:test';

const providerId = 'TEST-provider', nestedModel = providerId + '/auto';
function fixture(t: TestContext, model = nestedModel) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-v1-model-identity-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { embedded: _embedded, nativeGeneration: _generation, ...common } = opencodeV2ModelProbeProfile(root, model);
  const member = runtimeMemberProfileSchema.parse({ ...common, protocolRevision: '1.19.4' });
  return { root, member, before: structuredClone(member) };
}
function fingerprintIdentity(root: string) {
  return new FileHostFingerprintIdentity(root,
    { ownerId: 'TEST-owner', profileId: 'TEST-host' }, () => {}).createInitial(() => {});
}
function historicalProfile(member: RuntimeMemberProfile) {
  const prefix = member.provider === 'opencode' && member.model.startsWith(member.nativeOptions.providerId + '/')
    ? 'team-probe-v1-native-model-' : 'team-probe-';
  const key = prefix + runtimeDigest(member);
  return { ...teamModelProbeMechanism(member), profileId: key, configRevision: key };
}
function pair(member: RuntimeMemberProfile) {
  assert.equal(member.provider, 'opencode');
  if (member.provider !== 'opencode') throw Error('TEST expected OpenCode');
  return { providerId: member.nativeOptions.providerId, modelId: member.model };
}
function capture(f: ReturnType<typeof fixture>, role: 'lead' | 'member', model?: string) {
  return compileRuntimeMemberProfile(f.member,
    { commandId: 'TEST-command', configurationRevision: 'TEST-roster',
      savedSettings: { cwd: f.root, providerId: 'opencode', ...(model === undefined ? {} : { model }) } },
    { memberId: f.member.memberId, role, settings: {} }, 'opencode', 'TEST-launch');
}
const selection = (memberId: string, model: string) => ({
  launchId: 'TEST-launch', rosterRevision: 'TEST-roster', memberId, model,
});

test('V1 launch and creation probe enable only their selected provider from the same template', t => {
  const f = fixture(t);
  assert(f.member.provider === 'opencode');
  const config = {
    enabled_providers: [providerId], disabled_providers: ['TEST-disabled'],
    provider: { [providerId]: { options: { apiKey: '{file:TEST-owned-key}' } } },
    plugin: [], permission: { '*': 'deny' },
  };
  f.member.environment.OPENCODE_CONFIG_CONTENT = JSON.stringify(config);
  const before = structuredClone(f.member);
  for (const [role, selectedProvider] of [
    ['lead', 'TEST-managed-lead'], ['member', 'TEST-managed-member'],
  ] as const) {
    const alias = `${selectedProvider}/TEST-native/model`;
    const selected = capture(f, role, alias);
    assert.equal(selected.provider, 'opencode');
    if (selected.provider !== 'opencode') throw Error('TEST expected OpenCode');
    assert.deepEqual(pair(selected), { providerId: selectedProvider, modelId: 'TEST-native/model' });
    const expected = { ...config, enabled_providers: [providerId, selectedProvider] };
    assert.deepEqual(JSON.parse(selected.environment.OPENCODE_CONFIG_CONTENT!), expected);
    // Create's probe recipe retains the original environment and receives the chosen native pair.
    const probe = teamModelProbeMechanism({
      ...f.member, nativeOptions: selected.nativeOptions, model: selected.model,
    });
    assert.deepEqual(probe.environment, selected.environment);
    assert.deepEqual(teamModelProbeMechanism(selected).environment, selected.environment);
    assert.notEqual(selected.configRevision, f.member.configRevision);
  }
  const ordinary = applyLaunchConfiguration(f.member, {});
  assert.deepEqual(ordinary.environment, before.environment);
  assert.deepEqual(f.member, before, 'one member cannot change the next member template');
  assert.deepEqual(readdirSync(f.root), [], 'selection does not create configuration or key files');
});

test('V1 selected-provider policy preserves unrestricted and already-enabled environments', () => {
  const environments: Record<string, string>[] = [
    { HOME: '/TEST/home' },
    { HOME: '/TEST/home', OPENCODE_CONFIG_CONTENT: '{ "provider": {}, "disabled_providers": [] }' },
    { HOME: '/TEST/home', OPENCODE_CONFIG_CONTENT: '{ "enabled_providers": ["TEST-selected"] }' },
  ];
  for (const environment of environments) {
    const next = withOpenCodeSelectedProvider(environment, 'TEST-selected');
    assert.deepEqual(next, environment);
    assert.notEqual(next, environment);
  }
});

test('V1 selection refuses explicitly disabled providers and malformed native policy before capture', t => {
  const f = fixture(t);
  f.member.environment.OPENCODE_CONFIG_CONTENT = JSON.stringify({
    enabled_providers: [providerId], disabled_providers: ['TEST-selected'],
  });
  const before = structuredClone(f.member);
  assert.throws(() => applyLaunchConfiguration(f.member, { model: 'TEST-selected/model' }),
    { reason: 'launch-provider-disabled' });
  const member = f.member;
  if (member.provider !== 'opencode') throw Error('TEST expected OpenCode');
  assert.throws(() => teamModelProbeMechanism({ ...member,
    nativeOptions: { ...member.nativeOptions, providerId: 'TEST-selected' },
  }), { reason: 'launch-provider-disabled' });
  for (const content of ['{', '[]', 'null', '{"enabled_providers":false}',
    '{"enabled_providers":[1]}', '{"disabled_providers":"TEST-selected"}'])
    assert.throws(() => withOpenCodeSelectedProvider({ OPENCODE_CONFIG_CONTENT: content }, 'TEST-selected'),
      { reason: 'launch-provider-policy' });
  assert.deepEqual(f.member, before);
  assert.deepEqual(readdirSync(f.root), []);
});

test('V1 saved capture Default preserves a native provider-prefixed model for lead and inherited member', t => {
  const f = fixture(t);
  for (const role of ['lead', 'member'] as const)
    for (const model of [undefined, '__provider_default__'])
      assert.deepEqual(pair(capture(f, role, model)), { providerId, modelId: nestedModel });
  assert.deepEqual(f.member, f.before);
  assert.deepEqual(readdirSync(f.root), [], 'selection allocates no provider files');
});
test('V1 Team probe Default preserves the exact captured native pair and variant', t => {
  const f = fixture(t);
  const result = applyTeamModelProbeSelection(f.member, selection(f.member.memberId, '__provider_default__'));
  assert.deepEqual(pair(result), { providerId, modelId: nestedModel });
  if (result.provider !== 'opencode') throw Error('TEST expected OpenCode');
  assert.equal(result.nativeOptions.variant, 'high');
  assert.deepEqual(f.member, f.before);
  assert.deepEqual(readdirSync(f.root), []);
});
test('V1 explicit foreign alias that equals the prior native spelling selects that foreign pair', t => {
  const alias = 'TEST-foreign/auto', f = fixture(t, alias);
  for (const result of [
    applyLaunchConfiguration(f.member, { model: alias }),
    applyTeamModelProbeSelection(f.member, selection(f.member.memberId, alias)),
    capture(f, 'lead', alias), capture(f, 'member', alias),
  ]) {
    assert.deepEqual(pair(result), { providerId: 'TEST-foreign', modelId: 'auto' });
    if (result.provider !== 'opencode') throw Error('TEST expected OpenCode');
    assert.equal(result.nativeOptions.variant, undefined, 'another provider cannot inherit the old variant');
    assert.deepEqual(result.executable, f.before.executable);
    assert.equal(result.accountBinding, f.before.accountBinding);
  }
  assert.deepEqual(pair(applyLaunchConfiguration(f.member, {})), { providerId, modelId: alias });
  assert.deepEqual(f.member, f.before);
  assert.deepEqual(readdirSync(f.root), []);
});
test('V1 no-override and exactly qualified nested aliases remain stable without widening the existing bound', t => {
  const f = fixture(t);
  for (const choice of [{}, { model: providerId + '/' + nestedModel }])
    assert.deepEqual(pair(applyLaunchConfiguration(f.member, choice)), { providerId, modelId: nestedModel });
  assert.throws(() => applyLaunchConfiguration(f.member, { model: providerId + '/' + 'x'.repeat(256) }),
    { reason: 'launch-option-unsupported' });
  assert.deepEqual(f.member, f.before);
});

test('V1 private preparation probes the exact native model through the ordinary V1 decoder', async t => {
  const f = fixture(t), storage = join(f.root, 'store'); mkdirSync(storage);
  const sent: { providerID: string; modelID: string }[] = [];
  const client = {
    getConfig: async () => ({ permission: { '*': 'deny' } }),
    getProviders: async () => ({ all: [{ id: providerId, models: {
      auto: { variants: { high: {} } }, [nestedModel]: { variants: { high: {} } },
    } }] }),
    listExperimentalToolIds: async () => [],
    createSession: async () => ({ id: `TEST-probe-${sent.length}` }),
    sendSessionMessage: async (sessionId: string, request: { model: { providerID: string; modelID: string } }) => {
      sent.push(structuredClone(request.model));
      return { info: { sessionID: sessionId, role: 'assistant', ...request.model, time: { completed: 1 } },
        parts: [{ type: 'text', text: 'OK' }] };
    },
  } as unknown as OpenCodeProbeClient;
  t.mock.method(OpenCodeManagementHost.prototype, 'probeModel', async (
    input: Parameters<OpenCodeManagementHost['probeModel']>[0],
    _signal: AbortSignal, _timeout: number, current?: () => boolean
  ) => runOpenCodeModelProbe(client, { ...input, cwd: f.root,
    ...(current ? { isCurrent: current } : {}) }));
  const identity = fingerprintIdentity(storage);
  const profiles = await Promise.all([nestedModel, 'auto'].map(model =>
    teamModelProbeProfile({ ...f.member, model }, identity, identity.assertCurrent)));
  const owner = new ProviderManagementCoordinator(profiles, () => {}, storage, {
    captureFingerprintIdentity: () => identity,
    createProcess: (_profile, current) => {
      assert.equal(current(), true);
      return { launch: () => assert.fail('TEST native process must never start'),
        seal() {}, isRunning: () => false, confirmStopped: async () => true };
    },
  });
  try {
    for (const [index, profile] of profiles.entries()) {
      const input = { profileId: profile.profileId, configRevision: profile.configRevision,
        commandId: `TEST-private-${index}`, providerId, modelId: index === 0 ? nestedModel : 'auto', effort: 'high' } satisfies ModelProbeInput;
      const original = structuredClone(input);
      const admission = await owner.prepareTeamProbeAdmission(profile, input, () => {});
      const probe = admission.prepare(input, () => true);
      assert.equal(await probe.run(new AbortController().signal), true);
      assert.equal(await probe.close(), true);
      assert.deepEqual(input, original, 'the original stored request remains the native pair');
    }
    assert.deepEqual(sent, [
      { providerID: providerId, modelID: nestedModel },
      { providerID: providerId, modelID: 'auto' },
    ], 'a nested native ID and its suffix must reach different native models');
  } finally { await owner.close(); }
});

test('protected V1 probe identities preserve the native-prefix distinction and original account resources', async t => {
  const f = fixture(t), storage = join(f.root, 'store'); mkdirSync(storage);
  const identity = fingerprintIdentity(storage);
  const profile = await teamModelProbeProfile(f.member, identity, identity.assertCurrent);
  assert.ok(profile.provider === 'opencode', 'the captured V1 member has an OpenCode probe profile');
  const oldKey = 'team-probe-' + runtimeDigest(f.member);
  const legacy = { ...profile, profileId: oldKey, configRevision: oldKey };
  const plainMember = { ...f.member, model: 'auto' };
  const plain = await teamModelProbeProfile(plainMember, identity, identity.assertCurrent);
  assert.match(profile.profileId, /^team-probe-v1-native-model-v2-[a-f0-9]{32}-[a-f0-9]{64}$/u);
  assert.equal(profile.configRevision, profile.profileId);
  assert.match(plain.profileId, /^team-probe-v2-[a-f0-9]{32}-[a-f0-9]{64}$/u);
  assert.equal(hasV1NativeModelProbeIdentity(profile), true);
  assert.equal(hasV1NativeModelProbeIdentity(legacy), false, 'the old ambiguous native proof remains unqualified');
  assert.equal(hasV1NativeModelProbeIdentity(plain), false);
  assert.equal(captureOpenCodeManagementCoordinates(profile).resourceId,
    captureOpenCodeManagementCoordinates(legacy).resourceId);
  assert.deepEqual(profile.environment, legacy.environment);
  assert.equal(profile.accountBinding, legacy.accountBinding);
});

for (const invalid of ['other-native-model', 'pre-fix-identity'] as const)
test(`V1 private readiness refuses ${invalid} for capture and native Restart`, async t => {
  const f = fixture(t), storage = join(f.root, 'store'); mkdirSync(storage);
  const binding = { backendId: 'TEST-backend', teamId: f.member.teamId, teamName: 'test-v1-readiness' };
  const member = { memberId: f.member.memberId, name: 'test-member', role: 'lead' as const,
    delivery: { ...binding, runId: 'TEST-run', memberId: f.member.memberId,
      generation: String(f.member.generation) } };
  const grants = [{ principalId: f.member.principalId, memberName: member.name,
    permissions: ['read', 'admin'] as ('read' | 'admin')[] }];
  const owner = createFilesystemTeamOwner({ root: f.root, binding, members: [member], grants });
  const team: HostedTeam = { owner, connection: owner.connect(f.member.principalId),
    definition: { binding, members: [member], grants,
      scope: { projectId: 'TEST-project', workspaceId: 'TEST-workspace', teamId: binding.teamId,
        runId: 'TEST-run', memberId: 'TEST-host', generation: '1' } } };
  const bindings = new FileTeamRuntimeBindings(new TeamOwnerStore(f.root, binding.teamName));
  const assertOriginal = () => owner.withLaunchAuthority(f.member.principalId, 'read', () => {});
  const readOriginal = () => owner.withLaunchAuthority(f.member.principalId, 'read',
    () => bindings.profileOriginal(member.delivery));
  // Qualify the actual member before reading the historical probe; no read can mint its replacement.
  const identity = new FileHostFingerprintIdentity(storage,
    { ownerId: binding.backendId, profileId: 'TEST-host' }, assertOriginal).createInitial(assertOriginal);
  const observation = createMemberObservation({ ownerId: binding.backendId, team,
    baseProfile: f.member, assertOriginal, readOriginal });
  const entry = await qualifyMemberObservation({ observation, baseProfile: f.member, identity,
    assertStableOriginal: assertOriginal, assertPreparationCurrent: assertOriginal, readOriginal });
  const profile = historicalProfile(f.member);
  const oldKey = 'team-probe-' + runtimeDigest(f.member);
  const legacy = { ...profile, profileId: oldKey, configRevision: oldKey };
  const profiles = new Map([[profile.profileId, profile], [legacy.profileId, legacy]]);
  const target = (value: ProviderManagementProfile) => ({
    profileId: value.profileId, configRevision: value.configRevision,
    selectionDigest: runtimeDigest(value), resourceId: runtimeDigest('TEST-shared-account'),
  });
  const context = runtimeDigest('TEST-context');
  const saved = storedModelProbeSchema.parse({ schemaVersion: 1, kind: 'model.probe',
    commandId: 'TEST-native-proof', ...target(profile), providerId, modelId: nestedModel,
    fingerprint: runtimeDigest('TEST-original-probe'), resourceHeld: false,
    effort: 'high', context, phase: 'completed', ok: true, expiresAt: Date.now() + 10_000,
    readinessScope: { schemaVersion: 1, kind: 'native',
      teamBindingDigest: runtimeDigest('TEST-team'), actionDigest: runtimeDigest('TEST-action'),
      selectionDigest: runtimeDigest('TEST-selection'), sourceRevision: 'TEST-source', rosterRevision: 'TEST-roster',
      mechanismDigest: modelReadinessMechanismDigest(profile), workspace: f.root,
      cutoff: Date.now() + 10_000, destinationKeys: ['TEST-member'] } });
  const store = new FileManagementCommandStore(storage); store.write(saved);
  const probes = new ModelProbeOwner({ store, fence: new ManagementResourceFence(store.list()),
    assertWriter() {}, select: (profileId, configRevision) => {
      const current = profiles.get(profileId); assert.ok(current); assert.equal(current.configRevision, configRevision);
      return target(current);
    }, prepare() { throw Error('TEST retained reads cannot run another probe'); } });
  const management: ReadinessManagement = { probes, readinessTarget: target,
    prepareProfileTarget: async () => { throw Error('TEST historical readiness cannot prepare a fresh target'); },
    captureFingerprintIdentity: () => { throw Error('TEST historical readiness cannot create a Header'); } };
  const capture = () => capturePreparedModelReference({ management,
    profile: f.member, commandId: saved.commandId, context, kind: 'native', isCurrent: () => true });
  const originalReference = () => probes.captureReadinessReference(saved.commandId, context,
    current => ({ target: target(profiles.get(current.profileId)!), originCurrent: true }));
  const restart = () => {
    const reference = originalReference();
    const consumerIdentity = {
      memberId: f.member.memberId, actionId: saved.commandId,
      actorDigest: runtimeDigest('TEST-actor'), inputDigest: saved.fingerprint,
      binding: structuredClone(entry.binding), sourceAttemptId: 'TEST-attempt',
      ...readMemberProfilePairs(entry),
      configRevision: f.member.configRevision, cutoff: reference.expiresAt, groupCommandId: saved.commandId,
    };
    return captureNativeRestartReadiness({ management, entry,
      launch: { readModelReadinessSource: () => ({ reference,
        consumer: { ...consumerIdentity, consumerId: runtimeDigest(consumerIdentity), disposition: 'consumed' },
      }) }, isCurrent: () => true, cutoff: Date.now() + 10_000,
    });
  };
  try {
    assert.equal((await capture()).reference.commandId, saved.commandId, 'new nested proof remains usable');
    assert.equal((await restart()).reference.commandId, saved.commandId);
    store.write(invalid === 'other-native-model' ? { ...saved, modelId: 'auto' }
      : { ...saved, ...target(legacy) });
    await assert.rejects(capture, { code: 'held' });
    await assert.rejects(restart, { code: 'held' });
    assert.equal([...store.list()].length, 1, 'refusal cannot allocate or migrate another receipt');
  } finally { await probes.close(); }
});

for (const preparation of ['available', 'admission-unavailable', 'header-unavailable'] as const)
test(`native-member V1 nested preflight ${preparation === 'available'
  ? 'uses the captured private factory' : preparation === 'admission-unavailable'
    ? 'refuses unavailable private preparation' : 'refuses a lost fingerprint Header before private admission'}`, async t => {
  const available = preparation === 'available';
  const f = fixture(t), storage = join(f.root, 'store'); mkdirSync(storage);
  const identity = fingerprintIdentity(storage);
  const coordinator = new ProviderManagementCoordinator([], () => {}, storage,
    { captureFingerprintIdentity: () => identity });
  if (preparation === 'header-unavailable') rmSync(join(storage, '.host-fingerprint-identity.json'));
  const prepareAdmission = coordinator.prepareTeamProbeAdmission.bind(coordinator);
  const admission = t.mock.method(coordinator, 'prepareTeamProbeAdmission',
    async (...args: Parameters<typeof prepareAdmission>) => {
      if (preparation === 'admission-unavailable') throw new ManagementCommandError('held');
      return prepareAdmission(...args);
    });
  const management = coordinator;
  let probe: NativeModelProbe | undefined;
  const stop = new Error('TEST stop before durable admission or native execution');
  const start = t.mock.method(coordinator.probes, 'startPrepared',
    (...[raw, current, _prepared, _scope, prepare]: Parameters<ModelProbeOwner['startPrepared']>) => {
      assert.ok(prepare);
      const input = raw as ModelProbeInput;
      assert.equal(input.providerId, providerId);
      assert.equal(input.modelId, nestedModel, 'the journal keeps the original native pair');
      probe = prepare(input, current);
      throw stop;
    });
  const binding = { backendId: 'TEST-backend', teamId: 'TEST-team', runId: 'TEST-run',
    memberId: 'TEST-lead', generation: '1' };
  const original = { inputId: 'TEST-input', deliveryId: 'TEST-delivery', messageId: 'TEST-message' };
  try {
    await assert.rejects(preflightNativeMemberModel({ management, profile: f.member,
      teamBindingDigest: runtimeDigest('TEST-team-binding'), assertCurrent() {},
      input: { commandId: 'TEST-create', expectedRosterRevision: runtimeDigest('TEST-roster'),
        member: { name: 'TEST-new-member', role: 'member', workflow: 'auto', providerId: 'opencode' } },
      source: { fingerprint: runtimeDigest('TEST-native-authority'), assertCurrent() {}, assertTeamCurrent() {},
        team: { principalId: 'TEST-lead', authorityRevision: 1, actorId: 'TEST-lead', memberName: 'lead',
          role: 'lead', source: binding, original, mode: 'do', fingerprint: runtimeDigest('TEST-team-authority'),
          cause: { ...original, binding, messageCommandId: 'TEST-message-command' } } },
    }), available ? error => error === stop
      : preparation === 'header-unavailable'
        ? (error: unknown) => error instanceof ManagementCommandError && error.code === 'held'
        : { code: 'held' });
    assert.equal(admission.mock.callCount(), preparation === 'header-unavailable' ? 0 : 1,
      'only an intact Header and target may reach the private admission boundary');
    assert.equal(start.mock.callCount(), available ? 1 : 0);
    assert.deepEqual([...new FileManagementCommandStore(storage).list()], []);
    if (probe) assert.equal(await probe.close(), true);
  } finally { await probe?.close(); await coordinator.close(); }
});

test('protected native-member context reuses its original receipt and refuses changed authority', async t => {
  const f = fixture(t), storage = join(f.root, 'store'); mkdirSync(storage);
  const identity = fingerprintIdentity(storage);
  let processFactories = 0, nativeLaunches = 0;
  const owner = new ProviderManagementCoordinator([], () => {}, storage, {
    captureFingerprintIdentity: () => { identity.assertCurrent(); return identity; },
    createProcess: (_profile, current) => {
      processFactories++;
      assert.equal(current(), true);
      return {
        launch: () => { nativeLaunches++; assert.fail('TEST native process must never start'); },
        seal() {}, isRunning: () => false, confirmStopped: async () => true,
      };
    },
  });
  const probe = t.mock.method(OpenCodeManagementHost.prototype, 'probeModel', async (
    input: Parameters<OpenCodeManagementHost['probeModel']>[0],
    _signal: AbortSignal, _timeout: number, current?: () => boolean
  ) => {
    assert.equal(current?.(), true);
    assert.deepEqual(input, { providerId, modelId: providerId + '/' + nestedModel, variant: 'high' });
    return true;
  });
  const originalStart = owner.probes.startPrepared;
  const start = t.mock.method(owner.probes, 'startPrepared', function (
    this: ModelProbeOwner, ...args: Parameters<ModelProbeOwner['startPrepared']>
  ) {
    return originalStart.apply(this, args);
  });
  const binding = { backendId: 'TEST-backend', teamId: 'TEST-team', runId: 'TEST-run',
    memberId: 'TEST-lead', generation: '1' };
  const originalInput = { inputId: 'TEST-input', deliveryId: 'TEST-delivery', messageId: 'TEST-message' };
  const options: Parameters<typeof preflightNativeMemberModel>[0] = {
    management: owner, profile: f.member, teamBindingDigest: runtimeDigest('TEST-team-binding'),
    assertCurrent: identity.assertCurrent,
    input: { commandId: 'TEST-create', expectedRosterRevision: runtimeDigest('TEST-roster'),
      member: { name: 'TEST-new-member', role: 'member', workflow: 'auto', providerId: 'opencode' } },
    source: {
      fingerprint: runtimeDigest('TEST-native-authority'),
      assertCurrent: identity.assertCurrent, assertTeamCurrent: identity.assertCurrent,
      team: { principalId: 'TEST-lead', authorityRevision: 1, actorId: 'TEST-lead', memberName: 'lead',
        role: 'lead', source: binding, original: originalInput, mode: 'do',
        fingerprint: runtimeDigest('TEST-team-authority'),
        cause: { ...originalInput, binding, messageCommandId: 'TEST-message-command' } },
    },
  };
  const store = new FileManagementCommandStore(storage);
  const namespaces = readdirSync(f.root).sort();
  try {
    assert.deepEqual([...store.list()], []);
    const first = await preflightNativeMemberModel(options);
    assert.ok(first);
    first.assertCurrent();
    const records = [...store.list()];
    assert.equal(records.length, 1);
    const original = storedModelProbeSchema.parse(records[0]);
    assert.equal(original.phase, 'completed');
    assert.equal(original.ok, true);
    assert.equal(original.resourceHeld, false);
    assert.equal(original.purpose, undefined);
    assert.equal(original.readinessScope?.kind, 'native');
    assert.equal(original.modelId, nestedModel);
    assert.match(original.context ?? '', /^[a-f0-9]{64}$/u);
    assert.deepEqual(original.selectionFingerprintKdf, identity.value.fingerprintKdf);
    assert.equal(first.prepared.reference.context, original.context);
    assert.equal(start.mock.callCount(), 1);
    assert.equal(probe.mock.callCount(), 1);
    assert.equal(processFactories, 1);
    assert.equal(nativeLaunches, 0);

    const replay = await preflightNativeMemberModel(options);
    assert.ok(replay);
    replay.assertCurrent();
    assert.deepEqual(replay.prepared.reference, first.prepared.reference);
    assert.deepEqual([...store.list()], records);
    await assert.rejects(preflightNativeMemberModel({
      ...options, source: { ...options.source, fingerprint: runtimeDigest('TEST-other-authority') },
    }), { code: 'hold', reason: 'native-member-model-preflight' });
    assert.deepEqual([...store.list()], records, 'replay and refusal preserve the original receipt');
    assert.equal(start.mock.callCount(), 1);
    assert.equal(probe.mock.callCount(), 1);
    assert.equal(processFactories, 1);
    assert.equal(nativeLaunches, 0);
    assert.deepEqual(readdirSync(f.root).sort(), namespaces, 'no native namespace was allocated');
    assert.deepEqual(f.member, f.before);
  } finally { await owner.close(); }
});
