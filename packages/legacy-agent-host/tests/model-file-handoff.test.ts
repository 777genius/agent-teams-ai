import assert from 'node:assert/strict';
import { ZodError } from 'zod';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { PreparedOpenCodeConfigurationSource } from '../dist/adapters/providers/OpenCodeConfigurationSource.js';
import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import type { PreparedOpenCodeAccount } from '../dist/adapters/providers/PreparedOpenCodeAccount.js';
import { ProviderManagementCoordinator } from '../dist/composition/ProviderManagementCoordinator.js';
import { prepareOpenCodeProbeAccount } from '../dist/composition/openCodeProbeAccount.js';
import { PreparedModelReadinessSource } from '../dist/composition/PreparedModelReadinessSource.js';
import type { ReadinessManagement } from '../dist/composition/PreparedModelReadinessSource.js';
import type { TeamProbeManagement } from '../dist/composition/captureTeamProbePreparation.js';
import {
  AcceptedOpenCodeV2FileKey,
  createOpenCodeV2FileMaterialization,
  openCodeV2SelectedSourceReference,
  selectedFilePaths,
} from '../dist/adapters/providers/OpenCodeV2SelectedFileKey.js';
import { FileRuntimeStore } from '../dist/adapters/runtime/FileRuntimeStore.js';
import { createFilesystemTeamOwner } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import { FileTeamRuntimeBindings } from '../dist/adapters/team/FileTeamRuntimeBindings.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import {
  createMemberObservation,
  qualifyMemberObservation,
  readMemberProfilePairs,
} from '../dist/composition/createMemberEntry.js';
import { createRuntimeMemberProviderFactory } from '../dist/composition/createRuntimeMemberProviderFactory.js';
import { createRuntimeTeamLaunch } from '../dist/composition/createRuntimeTeamLaunch.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import { teamModelProbeProfile } from '../dist/composition/teamLaunchModelProbe.js';
import { PreparedTeamModelIdentity } from '../dist/composition/prepareTeamModelIdentity.js';
import { prepareTeamModelReadiness } from '../dist/composition/prepareOwnedTeamModelReadiness.js';
import {
  assertMemberModelReadinessFileHandoffsAvailable,
  attachMemberModelReadiness,
  captureActionModelReadiness,
  captureNativeRestartReadiness,
  capturePreparedModelReference,
  installMemberModelReadinessFileKey,
  readMemberModelReadinessFileKey,
  settleMemberModelReadinessFileHandoff,
  takeMemberModelReadinessFileKey,
} from '../dist/composition/prepareTeamModelReadiness.js';
import type { PreparedModelReadinessReference } from '../dist/composition/prepareTeamModelReadiness.js';
import type { HostedTeam, MemberEntry } from '../dist/composition/MemberEntry.js';
import type { MemberProviderContext } from '../dist/adapters/providers/MemberProvider.js';
import type { OpenCodeManagementProfile } from '../dist/management/profile.js';
import { ToolEvidenceWindows } from '../dist/evidence/ToolEvidenceWindows.js';
import { ManagementResourceFence } from '../dist/management/ManagementResourceFence.js';
import { ModelProbeOwner } from '../dist/management/ModelProbeOwner.js';
import { RuntimeOwner } from '../dist/runtime/RuntimeOwner.js';
import { runtimeDigest as digest } from '../dist/runtime/identity.js';

import type { TeamLaunchOwner } from '../dist/team-launch/TeamLaunchOwner.js';
import type { TeamLaunchRecord } from '../dist/team-launch/contracts.js';
import { Driver } from './native-member-actions-fixture.ts';

/** Actual Launch/Runtime/journal owners; only the native Session is a controlled TEST driver. */
async function fixture(
  t: TestContext,
  setup: { anchorOnlyPreparation?: boolean; beforeOpen?(): Promise<void> } = {}
) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-model-file-handoff-')));
  const binding = { backendId: 'TEST-backend', teamId: 'TEST-team', teamName: 'test-file-handoff' };
  const members = ['A', 'B'].map((memberId) => ({
    memberId,
    name: memberId === 'A' ? 'alice' : 'bob',
    role: memberId === 'A' ? ('lead' as const) : ('member' as const),
    delivery: { ...binding, runId: 'TEST-run', memberId, generation: '1' },
  }));
  const grants = [
    {
      principalId: 'TEST-human',
      memberName: 'user',
      permissions: ['read', 'admin'] as ('read' | 'admin')[],
    },
    ...members.map((member) => ({
      principalId: `TEST-${member.memberId}`,
      memberName: member.name,
      permissions: ['read', 'task.write', 'message.write'] as (
        | 'read'
        | 'task.write'
        | 'message.write'
      )[],
    })),
  ];
  const owner = createFilesystemTeamOwner({ root, binding, members, grants });
  const team: HostedTeam = {
    owner,
    connection: owner.connect('TEST-human'),
    definition: {
      binding,
      members,
      grants,
      scope: {
        projectId: 'TEST-project',
        workspaceId: 'TEST-workspace',
        teamId: binding.teamId,
        runId: 'TEST-run',
        memberId: 'TEST-host',
        generation: '1',
      },
    },
  };
  const home = join(root, 'home'),
    data = join(root, 'data');
  mkdirSync(home);
  mkdirSync(data);
  writeFileSync(join(root, 'TEST-selected.key'), 'TEST-original-file-key', { mode: 0o600 });
  writeFileSync(
    join(root, 'opencode.json'),
    JSON.stringify({
      provider: {
        'test-local': {
          npm: '@ai-sdk/openai-compatible',
          options: { baseURL: 'http://127.0.0.1:9/v1', apiKey: '{file:TEST-selected.key}' },
          models: { 'TEST-model': { name: 'TEST-model' } },
        },
      },
    }),
    { mode: 0o600 }
  );
  const identity = new FileHostFingerprintIdentity(
    root,
    { ownerId: binding.backendId, profileId: 'TEST-host' },
    () => {}
  ).createInitial(() => {});
  const bindings = new FileTeamRuntimeBindings(new TeamOwnerStore(root, binding.teamName));
  const assertOriginal = () => owner.withLaunchAuthority('TEST-human', 'read', () => {});
  const entries = new Map<string, MemberEntry>();
  for (const member of members) {
    const profile = runtimeMemberProfileSchema.parse({
      provider: 'opencode',
      nativeGeneration: 'v2',
      protocolRevision: '2.1.4',
      teamId: binding.teamId,
      memberId: member.memberId,
      principalId: `TEST-${member.memberId}`,
      sessionId: `TEST-session-${member.memberId}`,
      generation: 1,
      configRevision: 'TEST-config',
      accountBinding: 'TEST-account',
      model: 'TEST-model',
      cwd: root,
      executable: { path: join(root, 'TEST-never-executed-bun'), sha256: 'a'.repeat(64) },
      endpoint: 'http://127.0.0.1:9',
      environment: {
        HOME: home,
        USERPROFILE: home,
        XDG_CONFIG_HOME: home,
        XDG_DATA_HOME: data,
        XDG_CACHE_HOME: home,
      },
      embedded: {
        directory: join(root, 'TEST-engine'),
        manifestSha256: 'b'.repeat(64),
        version: '2.1.4',
        platform: process.platform,
        arch: process.arch,
        externalDirectory: 'deny',
      },
      nativeOptions: { providerId: 'test-local', agent: 'build' },
      limits: {
        queuedInputs: 2,
        inputBytes: 4096,
        outputBytes: 8192,
        outputEvents: 128,
        pendingInteractions: 1,
        timeoutMs: 30000,
      },
    });
    assert.equal(profile.provider, 'opencode');
    if (profile.provider !== 'opencode') assert.fail();
    profile.embedded!.configurationSource = (await PreparedOpenCodeConfigurationSource.fresh(
      profile,
      identity.value.fingerprintKdf,
      () => { assertOriginal(); identity.assertCurrent(); return true; },
      assertOriginal
    )).reference;
    const readOriginal = () =>
      owner.withLaunchAuthority('TEST-human', 'read', () =>
        bindings.profileOriginal(member.delivery)
      );
    const observation = createMemberObservation({
      ownerId: binding.backendId,
      team,
      baseProfile: profile,
      assertOriginal,
      readOriginal,
    });
    entries.set(
      member.memberId,
      await qualifyMemberObservation({
        observation,
        baseProfile: profile,
        identity,
        assertStableOriginal: assertOriginal,
        assertPreparationCurrent: assertOriginal,
        readOriginal,
      })
    );
  }
  const parent = new ProviderManagementCoordinator([], () => {}, root, {
    captureFingerprintIdentity: () => identity,
  });
  const profiles = new Map<string, OpenCodeManagementProfile>();
  const memberProfiles = new Map<string, OpenCodeManagementProfile>();
  const accounts = new Map<string, PreparedOpenCodeAccount>();
  for (const entry of entries.values()) {
    const profile = await teamModelProbeProfile(entry.profile, identity, identity.assertCurrent);
    assert.ok(profile.provider === 'opencode');
    const target = await parent.prepareProfileTarget(profile, () => {});
    const account = await prepareOpenCodeProbeAccount({
      profile,
      input: { providerId: 'test-local', modelId: 'TEST-model' },
      target,
      isCurrent: () => true,
      assertOperationOriginal() {},
    });
    profiles.set(profile.profileId, profile);
    memberProfiles.set(entry.profile.memberId, profile);
    accounts.set(entry.profile.memberId, account);
  }
  const source = accounts.get('A')!.configuration?.selectedFile;
  assert.ok(source);
  const policy = {
    kind: 'protected' as const,
    key: { version: 1 as const, salt: '1'.repeat(32) },
    files: { version: 1 as const, salt: '2'.repeat(32) },
  };
  const materialization = createOpenCodeV2FileMaterialization(source.descriptor, () => {}, policy);
  const key = selectedFilePaths(source.descriptor)
    .map((path) => materialization.readFileString(path).trim())
    .join('');
  const nonce = 'c'.repeat(64),
    integrationId = 'test-local';
  const issuer = {
    nonce,
    pid: process.pid,
    integrationId,
    reference: openCodeV2SelectedSourceReference(source.descriptor, nonce, integrationId, 'fresh'),
  };
  const password = Buffer.alloc(32, 7).toString('base64url'),
    request = { method: 'POST' as const, deadline: Date.now() + 30000 };
  await materialization.prepareIssue(key, issuer, request, password);
  const nativeProof = AcceptedOpenCodeV2FileKey.accept(
    source,
    materialization.issue(key, issuer),
    issuer,
    () => true,
    { policy, password, request }
  );
  const records = new FileManagementCommandStore(root);
  const probes = new ModelProbeOwner({
    store: records,
    fence: new ManagementResourceFence(records.list()),
    assertWriter() {},
    select(profileId, configRevision, original) {
      const profile = profiles.get(profileId);
      assert.ok(profile);
      assert.equal(configRevision, profile.configRevision);
      return parent.readinessTarget(profile, original);
    },
    prepare: () => ({
      timeoutMs: 30000,
      run: async () => true,
      close: async () => true,
      nativeFileKeyWitness: () => nativeProof,
    }),
  });
  const management: TeamProbeManagement & ReadinessManagement = {
    probes,
    readinessTarget: parent.readinessTarget.bind(parent),
    captureFingerprintIdentity: parent.captureFingerprintIdentity.bind(parent),
    prepareProfileTarget: parent.prepareProfileTarget.bind(parent),
    admitTeamProbeProfile: parent.admitTeamProbeProfile.bind(parent),
    prepareSelection: parent.prepareSelection.bind(parent),
    prepareTeamProbeAdmission: parent.prepareTeamProbeAdmission.bind(parent),
    readinessMechanismDigest: parent.readinessMechanismDigest.bind(parent),
  };
  const prepared = new Map<string, PreparedModelReadinessReference>();
  for (const entry of entries.values()) {
    const profile = memberProfiles.get(entry.profile.memberId)!,
      commandId = `TEST-probe-${entry.profile.memberId}`;
    const account = await accounts
      .get(entry.profile.memberId)!
      .withFileKey(profile, nativeProof, () => {});
    const context = digest(commandId),
      cutoff = Date.now() + 30000;
    probes.startPrepared(
      {
        commandId,
        context,
        profileId: profile.profileId,
        configRevision: profile.configRevision,
        providerId: 'test-local',
        modelId: 'TEST-model',
      },
      () => true,
      setup.anchorOnlyPreparation
        ? {
            anchor: {
              originDigest: digest({ commandId, context }),
              ownerDigest: digest(binding),
              contextId: context,
              commandId,
              selectionDigest: digest({ providerId: 'test-local', modelId: 'TEST-model' }),
              anchorCommandId: commandId,
              expiresAt: cutoff,
            },
          }
        : undefined,
      {
        schemaVersion: 1,
        kind: 'native',
        teamBindingDigest: digest(binding),
        actionDigest: digest(commandId),
        selectionDigest: digest({ providerId: 'test-local', modelId: 'TEST-model' }),
        sourceRevision: 'TEST-source',
        rosterRevision: 'TEST-roster',
        mechanismDigest: parent.readinessMechanismDigest(profile.profileId, profile.configRevision),
        accountDigest: account.digest,
        workspace: root,
        cutoff,
        destinationKeys: [digest({ launchId: 'TEST-run', memberId: entry.profile.memberId })],
      }
    );
    await probes.awaitPrepared(commandId, context);
    const pair = await capturePreparedModelReference({
      management,
      profile: entry.profile,
      commandId,
      context,
      kind: 'native',
      isCurrent: () => true,
    });
    assert.ok(pair.fileKey);
    prepared.set(entry.profile.memberId, pair);
  }
  let writer = true,
    sealed = false,
    progress = 0;
  const progressed = Promise.withResolvers<void>();
  const denied = new Set<string>(),
    contexts: MemberProviderContext[] = [],
    drivers: Driver[] = [];
  const events: string[] = [];
  const assertWriter = () => {
    if (!writer) throw new Error('TEST writer revoked');
  };
  const assertCurrent = (entry: MemberEntry) => {
    assertWriter();
    if (sealed || denied.has(entry.profile.memberId)) throw new Error('TEST original unavailable');
  };
  const factory = createRuntimeMemberProviderFactory({
    entries,
    storageRoot: root,
    profileId: 'TEST-profile',
    principalId: 'TEST-human',
    hostIncarnation: 'TEST-host',
    windows: new ToolEvidenceWindows(),
    modelReadiness: management,
    readinessLaunch: () => launch,
    isSealed: () => sealed,
    assertWriter,
    assertCurrent,
    readRuntime: (binding) => runtime.readCapturedSession(binding),
    readCheckpoint: (reference, request) => runtime.readCheckpoint(reference, request),
    observe: (...args) => runtime.observeProviderActivity(...args),
    captureInteractions() {},
    settleDeliveries: async () => {},
    onProgress() {},
    createProvider(context) {
      contexts.push(context);
      events.push(`factory-${context.profile.memberId}`);
      const driver = new Driver(context.profile.memberId);
      drivers.push(driver);
      return {
        factory: { open: async () => ({ driver, capabilities: ['text', 'tools'] }) },
        isReady: () => true,
        seal() {},
        cleanup: async () => true,
      };
    },
  });
  const runtime: RuntimeOwner = new RuntimeOwner({
    store: new FileRuntimeStore(root),
    profileId: 'TEST-profile',
    hostIncarnation: 'TEST-host',
    authorize: (selected, action, intent) =>
      intent
        ? owner.authorizeDeliveryIntent(intent, action)
        : owner.authorizeMemberBinding(selected, action),
    canDispatch: () => true,
    driverFactory: factory,
  });
  const launch: TeamLaunchOwner = createRuntimeTeamLaunch({
    root,
    team,
    entries: [...entries.values()],
    principalId: 'TEST-human',
    hostIncarnation: 'TEST-host',
    runtime,
    modelReadiness: management,
    isCurrent: (entry) => !denied.has(entry.profile.memberId),
    isSealed: () => sealed,
    assertWriter,
    trackOpening: (pending, scope) => {
      const open = () => (typeof pending === 'function' ? pending() : pending);
      return setup.beforeOpen && scope?.operation === 'launch.member.open'
        ? setup.beforeOpen().then(open)
        : open();
    },
    onProgress: () => {
      progress++;
      progressed.resolve();
    },
  });
  t.after(async () => {
    sealed = true;
    launch.seal();
    for (const entry of entries.values()) {
      await runtime.stopCapturedSession(entry.binding);
      entry.endpoint?.revoke();
      await entry.endpoint?.close();
    }
    await probes.close();
    await parent.close();
    rmSync(root, { recursive: true, force: true });
  });
  const selected = (entry: MemberEntry) => {
    const { configurationDigest, configurationIdentity } = readMemberProfilePairs(entry);
    return {
      binding: entry.binding,
      configRevision: entry.profile.configRevision,
      configurationDigest,
      ...(configurationIdentity ? { configurationIdentity } : {}),
    };
  };
  const options = (entry: MemberEntry) => ({
    launch,
    entry,
    hostIncarnation: 'TEST-host',
    assertCurrent: () => assertCurrent(entry),
  });
  const attach = (entry: MemberEntry) => {
    const pair = prepared.get(entry.profile.memberId)!;
    attachMemberModelReadiness({
      launch,
      entry,
      reference: pair.reference,
      commandId: 'TEST-start',
      actorDigest: digest('TEST-human'),
      inputDigest: digest('TEST-start'),
      cutoff: pair.reference.expiresAt,
    });
  };
  for (const entry of entries.values()) attach(entry);
  const install = (entry: MemberEntry, pair = prepared.get(entry.profile.memberId)!) => {
    const handoff = installMemberModelReadinessFileKey({
      ...options(entry),
      prepared: pair,
      expectedAttemptId: launch.readModelReadiness(selected(entry)).attempt.attemptId,
    });
    assert.ok(handoff);
    return handoff;
  };
  return {
    root,
    team,
    entries,
    management,
    records,
    nativeProof,
    prepared,
    runtime,
    launch,
    contexts,
    drivers,
    events,
    options,
    selected,
    install,
    attach,
    denied,
    progressed: progressed.promise,
    get progress() {
      return progress;
    },
    revokeWriter: () => {
      writer = false;
    },
    seal: () => {
      sealed = true;
      launch.seal();
    },
  };
}

test('queued opening retains its original proof when an equal competing continuation resumes first', async (t) => {
  const entered = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  t.after(() => release.resolve());
  const f = await fixture(t, {
      async beforeOpen() {
        entered.resolve();
        await release.promise;
      },
    }),
    entry = f.entries.get('A')!,
    pair = f.prepared.get('A')!;
  const fileKey = pair.fileKey;
  assert.ok(fileKey);
  const nativeSource = await captureNativeRestartReadiness({
    management: f.management,
    launch: f.launch,
    entry,
    isCurrent: () => true,
    cutoff: Date.now() + 30000,
  });
  const before = f.launch.readModelReadiness(f.selected(entry)).consumer;
  const competitor = entered.promise.then(() => {
    f.events.push('competitor');
    assert.equal(f.launch.readModelReadiness(f.selected(entry)).attempt.claimed, true);
    assert.equal(f.contexts.length, 0, 'the real opening is held before provider allocation');
    assert.equal(f.runtime.readCapturedSession(entry.binding).record, undefined);
    assert.throws(() => f.install(entry), { code: 'held' });
    assert.throws(() => f.install(entry, { reference: structuredClone(pair.reference), fileKey }), {
      code: 'held',
    });
    assert.throws(
      () =>
        captureActionModelReadiness({
          management: f.management,
          launch: f.launch,
          targets: [
            {
              entry,
              profile: entry.profile,
              binding: entry.binding,
              profileIdentity: entry.profileIdentity,
            },
          ],
          commandId: 'TEST-competing-open',
          payload: { memberId: 'A' },
          actorDigest: digest('TEST-native'),
          nativeSource,
          assertCurrent() {},
        }),
      { code: 'held' }
    );
    assert.deepEqual(
      f.launch.readModelReadiness(f.selected(entry)).consumer,
      before,
      'the refused admission-only publication must not retire the queued original consumer'
    );
  });
  const handoff = f.install(entry),
    opening = f.launch.startMember('A');
  assert.ok(opening);
  assert.equal(entry.modelReadinessFileHandoff, handoff);
  try {
    await Promise.race([
      competitor,
      opening.then(() => assert.fail('opening completed without entering its allocation barrier')),
    ]);
  } finally {
    release.resolve();
    await opening;
  }
  assert.deepEqual(f.events, ['competitor', 'factory-A']);
  assert.equal(f.contexts[0]?.readinessFileKey, fileKey.proof);
  assert.equal(entry.modelReadinessFileHandoff, undefined);
  assert.equal(f.runtime.readCapturedSession(entry.binding).record?.phase, 'allocated');
  assert.equal(f.progress, 1);
});

test('historical native Restart permits own retirement but never renews the original readiness', async (t) => {
  // These serial readonly observations share one original action cutoff. Advance
  // its Date explicitly below; actual preparation/launch timing is tested separately.
  const observationNow = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now: observationNow });
  const f = await fixture(t),
    entry = f.entries.get('A')!;
  f.install(entry);
  const opening = f.launch.startMember('A');
  assert.ok(opening);
  await opening;
  const selected = f.selected(entry),
    before = f.launch.readModelReadinessSource(selected);
  assert.equal(before?.consumer.disposition, 'consumed');
  const assertCurrent = f.options(entry).assertCurrent;
  const isCurrent = () => {
    try {
      assertCurrent();
      return true;
    } catch {
      return false;
    }
  };
  const options = {
    management: f.management,
    launch: f.launch,
    entry,
    isCurrent,
    cutoff: Date.now() + 30000,
  };
  const reference = f.prepared.get('A')!.reference;
  const originalProbe = f.records.read(reference.commandId);
  assert.ok(originalProbe?.kind === 'model.probe');
  const freshSource = PreparedModelReadinessSource.read(f.management, entry.profile, originalProbe);
  const nativeSource = await captureNativeRestartReadiness(options);
  const consumerRollbackSource = await captureNativeRestartReadiness(options);
  assert.equal(
    PreparedModelReadinessSource.read(f.management, entry.profile, originalProbe),
    freshSource,
    'historical capture never replaces the fresh allocation cache'
  );
  assert.equal(originalProbe.readinessRetired, undefined);
  captureActionModelReadiness({
    management: f.management,
    launch: f.launch,
    targets: [
      {
        entry,
        profile: entry.profile,
        binding: entry.binding,
        profileIdentity: entry.profileIdentity,
      },
    ],
    commandId: 'TEST-original-restart',
    payload: { memberId: 'A' },
    actorDigest: digest('TEST-native'),
    nativeSource,
    assertCurrent,
  });
  assert.deepEqual(f.launch.readModelReadinessSource(selected), {
    ...before,
    consumer: { ...before!.consumer, disposition: 'retired' },
  });
  assert.doesNotThrow(nativeSource.assertCurrent, 'the original consumer may become historical');
  await f.management.probes.cancelRetained(
    nativeSource.reference.commandId,
    nativeSource.reference.context
  );
  const retiredProbe = f.records.read(nativeSource.reference.commandId);
  assert.ok(retiredProbe?.kind === 'model.probe');
  assert.deepEqual(retiredProbe, { ...originalProbe, readinessRetired: true });
  assert.doesNotThrow(nativeSource.assertCurrent, 'physical cleanup may retire the original probe');
  assert.doesNotThrow(consumerRollbackSource.assertCurrent);
  await assert.rejects(
    capturePreparedModelReference({
      management: f.management,
      profile: entry.profile,
      commandId: nativeSource.reference.commandId,
      context: nativeSource.reference.context,
      kind: 'native',
      isCurrent,
    }),
    { code: 'held' }
  );
  const retiredSource = await captureNativeRestartReadiness(options);
  assert.doesNotThrow(retiredSource.assertCurrent);
  assert.equal(
    PreparedModelReadinessSource.read(f.management, entry.profile, originalProbe),
    freshSource
  );
  assert.throws(
    () => PreparedModelReadinessSource.read(f.management, entry.profile, retiredProbe),
    { code: 'held' }
  );

  await t.test(
    'other selected consumer metadata permanently holds its captured proof after retirement',
    async (t) => {
      const rejected = await captureNativeRestartReadiness(options);
      const read = f.launch.readModelReadinessSource.bind(f.launch);
      const changed = t.mock.method(
        f.launch,
        'readModelReadinessSource',
        (input: Parameters<TeamLaunchOwner['readModelReadinessSource']>[0]) => {
          const source = read(input);
          assert.ok(source);
          return {
            ...source,
            consumer: { ...source.consumer, actorDigest: digest('TEST-other-actor') },
          };
        }
      );
      try {
        assert.throws(rejected.assertCurrent, { code: 'held' });
      } finally {
        changed.mock.restore();
      }
      assert.throws(
        rejected.assertCurrent,
        { code: 'held' },
        'restoring original bytes cannot revive a lost proof'
      );
    }
  );
  await t.test('an originally retired consumer cannot become active again', async (t) => {
    const rejected = await captureNativeRestartReadiness(options);
    const read = f.launch.readModelReadinessSource.bind(f.launch);
    const changed = t.mock.method(
      f.launch,
      'readModelReadinessSource',
      (input: Parameters<TeamLaunchOwner['readModelReadinessSource']>[0]) => {
        const source = read(input);
        assert.ok(source);
        return { ...source, consumer: { ...source.consumer, disposition: 'consumed' as const } };
      }
    );
    try {
      assert.throws(rejected.assertCurrent, { code: 'held' });
    } finally {
      changed.mock.restore();
    }
    assert.throws(
      rejected.assertCurrent,
      { code: 'held' },
      'restoring original bytes cannot revive a lost proof'
    );
  });
  await t.test('an originally retired probe cannot lose its retirement flag', async () => {
    const rejected = await captureNativeRestartReadiness(options);
    const { readinessRetired: _retired, ...active } = retiredProbe;
    f.records.write(active);
    try {
      assert.throws(rejected.assertCurrent, { code: 'held' });
    } finally {
      f.records.write(retiredProbe);
    }
    assert.throws(
      rejected.assertCurrent,
      { code: 'held' },
      'restoring original bytes cannot revive a lost proof'
    );
  });
  await t.test(
    'a consumer observed retiring after capture cannot roll back to the captured active row',
    (t) => {
      const read = f.launch.readModelReadinessSource.bind(f.launch);
      const changed = t.mock.method(
        f.launch,
        'readModelReadinessSource',
        (input: Parameters<TeamLaunchOwner['readModelReadinessSource']>[0]) => {
          const source = read(input);
          assert.ok(source);
          return { ...source, consumer: { ...source.consumer, disposition: 'consumed' as const } };
        }
      );
      try {
        assert.throws(consumerRollbackSource.assertCurrent, { code: 'held' });
      } finally {
        changed.mock.restore();
      }
      assert.throws(consumerRollbackSource.assertCurrent, { code: 'held' });
    }
  );
  await t.test(
    'owner admission loss cannot be undone for a captured historical source',
    async () => {
      const rejected = await captureNativeRestartReadiness(options);
      f.denied.add('A');
      try {
        assert.throws(rejected.assertCurrent, { code: 'held' });
      } finally {
        f.denied.delete('A');
      }
      assert.throws(rejected.assertCurrent, { code: 'held' });
    }
  );
  await t.test(
    'owner loss inside the readonly account observation is checked before return',
    async (t) => {
      const rejected = await captureNativeRestartReadiness(options);
      const read = f.management.probes.readReadinessProvenance.bind(f.management.probes);
      const changed = t.mock.method(
        f.management.probes,
        'readReadinessProvenance',
        (...args: Parameters<typeof read>) => {
          const result = read(...args);
          f.denied.add('A');
          return result;
        }
      );
      try {
        assert.throws(rejected.assertCurrent, { code: 'held' });
      } finally {
        changed.mock.restore();
        f.denied.delete('A');
      }
      assert.throws(
        rejected.assertCurrent,
        { code: 'held' },
        'restoring authority never revives the lost proof'
      );
    }
  );
  for (const loss of ['owner', 'cutoff'] as const) {
    await t.test(
      'initial readonly account observation checks ' + loss + ' before publishing a source',
      async (context) => {
        const read = f.management.probes.readReadinessProvenance.bind(f.management.probes);
        let observed = false;
        const changed = context.mock.method(
          f.management.probes,
          'readReadinessProvenance',
          (...args: Parameters<typeof read>) => {
            const result = read(...args);
            observed = true;
            if (loss === 'owner') f.denied.add('A');
            else t.mock.timers.setTime(options.cutoff);
            return result;
          }
        );
        try {
          await assert.rejects(captureNativeRestartReadiness(options), { code: 'held' });
          assert.ok(observed, 'refusal follows the actual initial provenance read');
        } finally {
          changed.mock.restore();
          if (loss === 'owner') f.denied.delete('A');
          else t.mock.timers.setTime(observationNow);
        }
      }
    );
  }
  await t.test('a completed readonly observation does not survive a later owner loss', async () => {
    let current = true;
    const rejected = await captureNativeRestartReadiness({
      ...options,
      isCurrent: () => current && isCurrent(),
    });
    assert.doesNotThrow(rejected.assertCurrent);
    await Promise.resolve();
    current = false;
    assert.throws(rejected.assertCurrent, { code: 'held' });
    current = true;
    assert.throws(
      rejected.assertCurrent,
      { code: 'held' },
      'a later restored owner is a different observation'
    );
  });
  await t.test(
    'the exact original cutoff expires an observation and cannot be rolled back',
    async () => {
      const expired = await captureNativeRestartReadiness(options);
      t.mock.timers.setTime(options.cutoff);
      try {
        assert.throws(expired.assertCurrent, { code: 'held' });
      } finally {
        t.mock.timers.setTime(observationNow);
      }
      assert.throws(expired.assertCurrent, { code: 'held' });
    }
  );
  await t.test(
    'runtime profile replacement permanently holds only the observing source',
    async () => {
      const rejected = await captureNativeRestartReadiness(options),
        profile = entry.profile;
      entry.profile = { ...profile, configRevision: 'TEST-replaced-revision' };
      try {
        assert.throws(rejected.assertCurrent, { code: 'held' });
      } finally {
        entry.profile = profile;
      }
      assert.throws(rejected.assertCurrent, { code: 'held' });
    }
  );
  assert.doesNotThrow(
    nativeSource.assertCurrent,
    'the separate positive proof never observed a foreign source'
  );
  assert.doesNotThrow(
    retiredSource.assertCurrent,
    'the separate already-retired proof remains valid'
  );
  assert.equal(f.contexts.length, 1, 'historical inspections never allocate another provider');
  assert.equal(
    [...f.records.list()].length,
    2,
    'historical inspections never create another probe'
  );
});

for (const loss of ['account', 'selected-file'] as const) {
  test(
    'historical native Restart keeps protected ' + loss + ' refusal after restoration',
    async (t) => {
      const f = await fixture(t),
        entry = f.entries.get('A')!;
      f.install(entry);
      const opening = f.launch.startMember('A');
      assert.ok(opening);
      await opening;
      const assertCurrent = f.options(entry).assertCurrent;
      const isCurrent = () => {
        try {
          assertCurrent();
          return true;
        } catch {
          return false;
        }
      };
      const options = {
        management: f.management,
        launch: f.launch,
        entry,
        isCurrent,
        cutoff: Date.now() + 30000,
      };
      const nativeSource = await captureNativeRestartReadiness(options);
      captureActionModelReadiness({
        management: f.management,
        launch: f.launch,
        targets: [
          {
            entry,
            profile: entry.profile,
            binding: entry.binding,
            profileIdentity: entry.profileIdentity,
          },
        ],
        commandId: 'TEST-retired-source-loss',
        payload: { memberId: 'A' },
        actorDigest: digest('TEST-native'),
        nativeSource,
        assertCurrent,
      });
      await f.management.probes.cancelRetained(
        nativeSource.reference.commandId,
        nativeSource.reference.context
      );
      assert.doesNotThrow(nativeSource.assertCurrent);
      const originalProbe = f.records.read(nativeSource.reference.commandId);
      const directory = join(f.root, 'data', 'opencode'),
        existed = existsSync(directory);
      const path =
        loss === 'account' ? join(directory, 'auth.json') : join(f.root, 'TEST-selected.key');
      const originalBytes = existsSync(path) ? readFileSync(path) : undefined;
      if (loss === 'account' && !existed) mkdirSync(directory);
      writeFileSync(
        path,
        loss === 'account'
          ? JSON.stringify({ 'test-local': { type: 'api', key: 'TEST-replaced-account-key' } })
          : 'TEST-replaced-selected-file',
        { mode: 0o600 }
      );
      try {
        assert.throws(nativeSource.assertCurrent, { code: 'held' });
      } finally {
        if (originalBytes) writeFileSync(path, originalBytes, { mode: 0o600 });
        else rmSync(path);
        if (loss === 'account' && !existed) rmSync(directory, { recursive: true });
      }
      assert.throws(nativeSource.assertCurrent, { code: 'held' });
      if (loss === 'account') {
        // This is a separate readonly observation; the rejected original keeps its own cutoff.
        const recaptured = await captureNativeRestartReadiness({
          ...options,
          cutoff: Date.now() + 30000,
        });
        assert.doesNotThrow(
          recaptured.assertCurrent,
          'the restored account is valid only for a separately captured source'
        );
        assert.deepEqual(recaptured.reference, nativeSource.reference);
        assert.throws(nativeSource.assertCurrent, { code: 'held' });
      }
      assert.deepEqual(f.records.read(nativeSource.reference.commandId), originalProbe);
      assert.equal(f.contexts.length, 1);
      assert.equal([...f.records.list()].length, 2);
    }
  );
}

test('all-target reservation refuses before changing an earlier member and never overwrites equal proof', async (t) => {
  const f = await fixture(t),
    a = f.entries.get('A')!,
    b = f.entries.get('B')!;
  const original = f.install(a),
    beforeB = f.launch.readModelReadiness(f.selected(b));
  assert.throws(() => assertMemberModelReadinessFileHandoffsAvailable([b, a]), { code: 'held' });
  assert.throws(() => f.install(a), { code: 'held' });
  assert.equal(a.modelReadinessFileHandoff, original);
  assert.deepEqual(f.launch.readModelReadiness(f.selected(b)), beforeB);
  assert.equal(b.modelReadinessFileHandoff, undefined);
  settleMemberModelReadinessFileHandoff({ ...f.options(a), handoff: original });
  assert.equal(a.modelReadinessFileHandoff, undefined, 'an unclaimed original is cleared');
});

test('file handoff retains both original profile companions and rejects descriptor substitution', async (t) => {
  const f = await fixture(t),
    entry = f.entries.get('A')!,
    original = f.install(entry);
  const pairs = readMemberProfilePairs(entry),
    consumer = f.launch.readModelReadiness(f.selected(entry)).consumer;
  assert.deepEqual(original.configurationIdentity, pairs.configurationIdentity);
  assert.deepEqual(original.baseConfigurationIdentity, pairs.baseConfigurationIdentity);
  assert.deepEqual(consumer.configurationIdentity, pairs.configurationIdentity);
  assert.deepEqual(consumer.baseConfigurationIdentity, pairs.baseConfigurationIdentity);
  assert.equal(original.configurationDigest, pairs.configurationDigest);
  assert.equal(original.baseConfigurationDigest, pairs.baseConfigurationDigest);
  for (const field of ['configurationIdentity', 'baseConfigurationIdentity'] as const) {
    for (const value of [
      undefined,
      { version: 1, fingerprintKdf: { version: 1, salt: '7'.repeat(32) } },
    ]) {
      const replaced = { ...original };
      Object.defineProperty(replaced, field, { value, enumerable: true });
      entry.modelReadinessFileHandoff = replaced;
      try {
        assert.throws(() => readMemberModelReadinessFileKey(f.options(entry)), { code: 'held' });
      } finally {
        entry.modelReadinessFileHandoff = original;
      }
      assert.equal(readMemberModelReadinessFileKey(f.options(entry)), original.prepared.fileKey);
    }
  }
  assert.deepEqual(f.launch.readModelReadiness(f.selected(entry)).consumer, consumer);
  assert.equal(f.contexts.length, 0);
  assert.equal(f.runtime.readCapturedSession(entry.binding).record, undefined);
});

test('action admission refuses an unprepared target profile before replacing the original consumer', async (t) => {
  const f = await fixture(t),
    entry = f.entries.get('A')!,
    source = f.launch.readModelReadiness(f.selected(entry));
  const nativeSource = await captureNativeRestartReadiness({
    management: f.management,
    launch: f.launch,
    entry,
    isCurrent: () => true,
    cutoff: Date.now() + 30000,
  });
  assert.throws(
    () =>
      captureActionModelReadiness({
        management: f.management,
        launch: f.launch,
        targets: [
          {
            entry,
            profile: { ...entry.profile, model: 'TEST-unprepared-target' },
            binding: entry.binding,
            profileIdentity: entry.profileIdentity,
          },
        ],
        commandId: 'TEST-unprepared-action',
        payload: { memberId: entry.profile.memberId },
        actorDigest: digest('TEST-native'),
        nativeSource,
        assertCurrent() {},
      }),
    { code: 'hold', reason: 'runtime-profile-original' }
  );
  assert.deepEqual(f.launch.readModelReadiness(f.selected(entry)), source);
  assert.equal(
    f.launch.readModelReadinessAction('TEST-unprepared-action', entry.profile.memberId),
    undefined
  );
  assert.equal(f.contexts.length, 0);
});

test('partial aggregate start keeps the preparing first proof and clears only the unclaimed second proof', async (t) => {
  const f = await fixture(t),
    a = f.entries.get('A')!,
    b = f.entries.get('B')!;
  const originalA = f.install(a),
    originalB = f.install(b);
  f.denied.add('B');
  assert.throws(() => f.launch.start('TEST-start'), { code: 'hold' });
  settleMemberModelReadinessFileHandoff({ ...f.options(a), handoff: originalA });
  settleMemberModelReadinessFileHandoff({ ...f.options(b), handoff: originalB });
  assert.equal(a.modelReadinessFileHandoff, originalA);
  assert.equal(b.modelReadinessFileHandoff, undefined);
  const preparing = f.launch.readModelReadiness(f.selected(a)).attempt;
  assert.equal(preparing.claimed, false);
  assert.equal(preparing.noAllocation, true);
  assert.equal(preparing.reason, 'preparing');
  assert.throws(() => takeMemberModelReadinessFileKey({ ...f.options(a), config: a.config }), {
    code: 'held',
  });
  assert.equal(a.modelReadinessFileHandoff, originalA, 'refused take preserves original custody');
  assert.equal(f.runtime.readCapturedSession(a.binding).record, undefined);
  assert.equal(f.contexts.length, 0);
  assert.equal(f.launch.readModelReadiness(f.selected(b)).attempt.claimed, false);
  await f.progressed;
  assert.equal(f.launch.readModelReadiness(f.selected(a)).attempt.claimed, true);
  assert.equal(f.runtime.readCapturedSession(b.binding).record, undefined);
  assert.deepEqual(
    f.contexts.map((context) => context.profile.memberId),
    ['A']
  );
  assert.equal(f.progress, 1);
});

test('a preparing journal row without its actual launch owner cannot retain a file handoff', async (t) => {
  const f = await fixture(t),
    entry = f.entries.get('A')!,
    original = f.install(entry);
  const store = new TeamOwnerStore(f.root, f.team.definition.binding.teamName),
    path = `launches/${digest(f.team.definition.scope.runId)}.json`;
  store.fenced(() => {
    const record = store.read<TeamLaunchRecord>(path)!;
    const attempt = record.members.find((member) => member.memberId === 'A')!.attempts.at(-1)!;
    Object.assign(attempt, {
      hostIncarnation: original.hostIncarnation,
      claimed: false,
      noAllocation: true,
      status: 'pending-bootstrap',
      reason: 'preparing',
      startedAtMs: Date.now(),
      deadlineMs: original.cutoff,
    });
    store.write(path, record);
  });
  const before = f.launch.readModelReadiness(f.selected(entry));
  assert.equal(readMemberModelReadinessFileKey(f.options(entry)), original.prepared.fileKey);
  assert.throws(() => f.launch.assertOpeningOriginal('A'), {
    code: 'hold',
    reason: 'opening-original-unavailable',
  });
  settleMemberModelReadinessFileHandoff({ ...f.options(entry), handoff: original });
  assert.equal(entry.modelReadinessFileHandoff, undefined);
  assert.deepEqual(f.launch.readModelReadiness(f.selected(entry)), before);
  assert.equal(f.runtime.readCapturedSession(entry.binding).record, undefined);
  assert.equal(f.contexts.length, 0);
  assert.equal(f.progress, 0);
});

test('queued authority, seal, cutoff and original-read failures clear the unused slot and forward progress once', async (t) => {
  for (const failure of ['authority', 'seal', 'cutoff', 'read'] as const)
    await t.test(failure, async (t) => {
      const f = await fixture(t),
        entry = f.entries.get('A')!;
      const original = f.install(entry);
      const guard = () => {
        readMemberModelReadinessFileKey(f.options(entry));
      };
      const opening = f.launch.startMember('A', guard);
      assert.ok(opening);
      let restore: (() => void) | undefined;
      if (failure === 'authority') f.revokeWriter();
      else if (failure === 'seal') f.seal();
      else if (failure === 'cutoff') {
        const mocked = t.mock.method(Date, 'now', () => original.cutoff);
        restore = () => mocked.mock.restore();
      } else {
        const mocked = t.mock.method(f.launch, 'readModelReadiness', () => {
          throw new Error('TEST original read failed');
        });
        restore = () => mocked.mock.restore();
      }
      try {
        await opening;
        await f.launch.settlePreparations();
        assert.equal(entry.modelReadinessFileHandoff, undefined);
        assert.equal(
          f.runtime.readCapturedSession(entry.binding).record,
          undefined,
          'the failed queued guard never enters Runtime.open'
        );
        assert.equal(f.contexts.length, 0);
        assert.equal(
          f.progress,
          1,
          'cleanup failure must still forward the original progress callback once'
        );
      } finally {
        restore?.();
      }
    });
});

test('production factory takes before its first worktree await and keeps the original proof in its invocation', async (t) => {
  const f = await fixture(t),
    entry = f.entries.get('A')!,
    first = f.prepared.get('A')!;
  const replacementPair = await capturePreparedModelReference({
    management: f.management,
    profile: entry.profile,
    commandId: first.reference.commandId,
    context: first.reference.context,
    kind: 'native',
    isCurrent: () => true,
  });
  assert.notEqual(first.fileKey?.proof, replacementPair.fileKey?.proof);
  const original = f.install(entry);
  let observed = false;
  // Observe the actual first worktree read, after asynchronous preclaim preparation has finished.
  Object.defineProperty(entry, 'liveRosterCapture', {
    configurable: true,
    get() {
      if (observed || entry.modelReadinessFileHandoff !== undefined) return undefined;
      observed = true;
      assert.equal(
        entry.modelReadinessFileHandoff,
        undefined,
        'take is synchronous before the first worktree await'
      );
      assert.equal(f.contexts.length, 0, 'provider has not yet been constructed');
      const replacement = f.install(entry, replacementPair);
      settleMemberModelReadinessFileHandoff({ ...f.options(entry), handoff: original });
      assert.equal(
        entry.modelReadinessFileHandoff,
        replacement,
        'late cleanup cannot clear a different slot'
      );
      return undefined;
    },
  });
  try {
    const opening = f.launch.startMember('A');
    assert.ok(opening);
    await opening;
    assert.equal(observed, true, 'the original factory reached its first worktree read');
  } finally {
    delete entry.liveRosterCapture;
  }
  assert.equal(f.contexts[0]?.readinessFileKey, first.fileKey?.proof);
  assert.notEqual(f.contexts[0]?.readinessFileKey, replacementPair.fileKey?.proof);
  assert.equal(f.runtime.readCapturedSession(entry.binding).record?.phase, 'allocated');
  assert.equal(f.progress, 1, 'the original terminal progress callback is forwarded once');
  assert.equal(
    entry.modelReadinessFileHandoff,
    undefined,
    'terminal progress clears the unused replacement slot after the original factory consumes its own proof'
  );
});

test('a worktree read failure after the factory takes the proof cannot reach native construction', async (t) => {
  const f = await fixture(t),
    entry = f.entries.get('A')!;
  f.install(entry);
  let worktreeReads = 0;
  // Inject the original source-read failure at the real worktree boundary, after synchronous take.
  Object.defineProperty(entry, 'liveRosterCapture', {
    configurable: true,
    get() {
      if (entry.modelReadinessFileHandoff !== undefined) return undefined;
      worktreeReads++;
      throw new Error('TEST original worktree read failed');
    },
  });
  const opening = f.launch.startMember('A');
  assert.ok(opening);
  await opening;
  delete entry.liveRosterCapture;
  assert.equal(worktreeReads, 1);
  assert.equal(entry.modelReadinessFileHandoff, undefined);
  assert.equal(f.contexts.length, 0);
  assert.equal(f.runtime.readCapturedSession(entry.binding).record?.phase, 'held');
  assert.equal(f.progress, 1);
});

async function actionPreparationFixture(t: TestContext) {
  const f = await fixture(t),
    entry = f.entries.get('A')!;
  // Retain an already retired consumer so the new action leaves its original source unchanged.
  f.launch.retireModelReadiness(entry.profile.memberId);
  const nativeSource = await captureNativeRestartReadiness({
    management: f.management,
    launch: f.launch,
    entry,
    isCurrent: () => true,
    cutoff: Date.now() + 30000,
  });
  const action = captureActionModelReadiness({
    management: f.management,
    launch: f.launch,
    targets: [
      {
        entry,
        profile: entry.profile,
        binding: entry.binding,
        profileIdentity: entry.profileIdentity,
      },
    ],
    commandId: 'TEST-action-context',
    payload: { memberId: entry.profile.memberId },
    actorDigest: digest('TEST-native-action'),
    nativeSource,
    assertCurrent() {},
  });
  return { f, entry, action, originalRows: JSON.stringify([...f.records.list()]) };
}

test(
  'the actual action producer reaches owned admission with its protected 64-hex context',
  { concurrency: false, timeout: 30000 },
  async (t) => {
    const { f, entry, action, originalRows } = await actionPreparationFixture(t);
    const originalPrepare = PreparedTeamModelIdentity.prepare;
    const identities: PreparedTeamModelIdentity[] = [];
    t.mock.method(
      PreparedTeamModelIdentity,
      'prepare',
      async (...args: Parameters<typeof originalPrepare>) => {
        const identity = await originalPrepare(...args);
        if (args[0].purpose === 'team-model-context-v2') identities.push(identity);
        return identity;
      }
    );
    const owned = t.mock.method(f.management.probes, 'prepareContextual');
    const boundary = new Error('TEST-action-account-admission');
    const inputs: Parameters<typeof f.management.prepareTeamProbeAdmission>[1][] = [];
    const admission = t.mock.method(
      f.management,
      'prepareTeamProbeAdmission',
      async (...args: Parameters<typeof f.management.prepareTeamProbeAdmission>) => {
        inputs.push(structuredClone(args[1]));
        throw boundary;
      }
    );
    await assert.rejects(action.prepare(), (error) => error === boundary);
    assert.equal(identities.length, 1, 'the real action context derivation completed');
    assert.equal(owned.mock.callCount(), 1, 'the real owner accepted the original context shape');
    const context = owned.mock.calls[0]!.arguments[1];
    assert.equal(context, identities[0]!.fingerprint);
    assert.ok(typeof context === 'string');
    assert.match(context, /^[a-f0-9]{64}$/u);
    assert.equal(admission.mock.callCount(), 1);
    assert.equal(inputs[0]!.context, context);
    assert.equal(
      JSON.stringify([...f.records.list()]),
      originalRows,
      'the boundary precedes a new probe receipt'
    );
    assert.equal(f.contexts.length, 0, 'no Runtime provider was opened');
    assert.equal(f.runtime.readCapturedSession(entry.binding).record, undefined);
  }
);

test(
  'the actual action producer rechecks its completed identity before entering the readiness owner',
  { concurrency: false, timeout: 30000 },
  async (t) => {
    const { f, entry, action, originalRows } = await actionPreparationFixture(t);
    const originalHeader = f.management.captureFingerprintIdentity();
    const unavailable = new Error('TEST-completed-action-identity-unavailable');
    let current = true,
      completed = 0;
    const header = {
      value: originalHeader.value,
      assertCurrent() {
        originalHeader.assertCurrent();
        if (!current) throw unavailable;
      },
    };
    t.mock.method(f.management, 'captureFingerprintIdentity', () => header);
    const originalPrepare = PreparedTeamModelIdentity.prepare;
    t.mock.method(
      PreparedTeamModelIdentity,
      'prepare',
      async (...args: Parameters<typeof originalPrepare>) => {
        const identity = await originalPrepare(...args);
        if (args[0].purpose === 'team-model-context-v2') {
          assert.equal(args[0].identity, header);
          completed++;
          current = false; // The actual nominal exists; its original read fails only at the handoff.
        }
        return identity;
      }
    );
    const owned = t.mock.method(f.management.probes, 'prepareContextual');
    const admission = t.mock.method(f.management, 'prepareTeamProbeAdmission', async () => {
      assert.fail('lost action identity cannot reach account admission');
    });
    await assert.rejects(action.prepare(), (error) => error === unavailable);
    assert.equal(completed, 1);
    assert.equal(
      owned.mock.callCount(),
      0,
      'a property-only fingerprint substitution drops this guard'
    );
    assert.equal(admission.mock.callCount(), 0);
    assert.equal(JSON.stringify([...f.records.list()]), originalRows);
    assert.equal(f.contexts.length, 0);
    assert.equal(f.runtime.readCapturedSession(entry.binding).record, undefined);
  }
);

for (const variant of ['high', 'TEST-unsupported-variant'] as const)
  test(
    'owned readiness validates effort ' + variant + ' before account admission',
    { concurrency: false, timeout: 30000 },
    async (t) => {
      const f = await fixture(t),
        entry = f.entries.get('A')!;
      const profile = structuredClone(entry.profile);
      assert.equal(profile.provider, 'opencode');
      if (profile.provider !== 'opencode') assert.fail();
      profile.nativeOptions.variant = variant;
      const originalProfile = JSON.stringify(profile),
        originalRows = JSON.stringify([...f.records.list()]);
      const commandId = 'TEST-owned-effort-' + variant,
        cutoff = Date.now() + 30000;
      const target = t.mock.method(f.management, 'prepareProfileTarget');
      const boundary = new Error('TEST-effort-account-admission');
      const inputs: Parameters<typeof f.management.prepareTeamProbeAdmission>[1][] = [];
      const admission = t.mock.method(
        f.management,
        'prepareTeamProbeAdmission',
        async (...args: Parameters<typeof f.management.prepareTeamProbeAdmission>) => {
          inputs.push(structuredClone(args[1]));
          throw boundary;
        }
      );
      const pending = prepareTeamModelReadiness({
        management: f.management,
        profile,
        commandId,
        context: digest(commandId),
        cutoff,
        isCurrent: () => true,
        scope: {
          schemaVersion: 1,
          kind: 'native',
          teamBindingDigest: digest(f.team.definition.binding),
          actionDigest: digest(commandId),
          selectionDigest: digest({ variant }),
          sourceRevision: 'TEST-effort-source',
          rosterRevision: 'TEST-effort-roster',
          workspace: profile.cwd,
          cutoff,
          destinationKeys: [entry.profile.memberId],
        },
      });
      if (variant === 'high') {
        await assert.rejects(pending, (error) => error === boundary);
        assert.equal(admission.mock.callCount(), 1);
        assert.equal(
          inputs[0]!.effort,
          variant,
          'the permitted effort reaches the original admission unchanged'
        );
      } else {
        await assert.rejects(pending, (error) => {
          assert.ok(error instanceof ZodError);
          assert.deepEqual(
            error.issues.map((issue) => issue.path),
            [['effort']]
          );
          return true;
        });
        assert.equal(
          admission.mock.callCount(),
          0,
          'an arbitrary variant cannot reach account preparation'
        );
      }
      assert.equal(
        target.mock.callCount(),
        1,
        'the real profile/target selectors accepted the original variant'
      );
      const selected = target.mock.calls[0]!.arguments[0];
      assert.equal(selected.provider, 'opencode');
      if (selected.provider !== 'opencode') assert.fail();
      assert.equal(selected.variant, variant);
      const preparedTarget = await target.mock.calls[0]!.result;
      assert.ok(preparedTarget);
      preparedTarget.assertCurrent();
      assert.equal(JSON.stringify(profile), originalProfile);
      assert.equal(JSON.stringify([...f.records.list()]), originalRows);
      assert.equal(f.contexts.length, 0);
      assert.equal(f.runtime.readCapturedSession(entry.binding).record, undefined);
    }
  );

for (const anchorOnlyPreparation of [true, false])
  test(
    anchorOnlyPreparation
      ? 'owned readiness replays the actual completed anchor-only original without adding an origin'
      : 'owned readiness refuses a supplied anchor when the actual completed original has none',
    { concurrency: false, timeout: 30000 },
    async (t) => {
      const f = await fixture(t, { anchorOnlyPreparation }),
        entry = f.entries.get('A')!;
      const reference = f.prepared.get('A')!.reference;
      const original = f.management.probes.readPreparationContextual(
        reference.commandId,
        reference.context
      );
      assert.ok(original?.readinessScope);
      assert.equal(original.phase, 'completed');
      assert.equal(original.ok, true);
      assert.equal(original.resourceHeld, false);
      assert.equal(original.localModelReadinessOrigin, undefined);
      assert.equal(original.localModelReadinessPreparation !== undefined, anchorOnlyPreparation);
      const {
        mechanismDigest: _mechanism,
        accountDigest: _account,
        ...scope
      } = original.readinessScope;
      assert.equal(scope.kind, 'native');
      const ownerDigest = scope.teamBindingDigest;
      assert.ok(ownerDigest);
      const anchor = original.localModelReadinessPreparation ?? {
        originDigest: digest({ commandId: reference.commandId, context: reference.context }),
        ownerDigest,
        contextId: reference.context,
        commandId: reference.commandId,
        selectionDigest: scope.selectionDigest,
        anchorCommandId: reference.commandId,
        expiresAt: scope.cutoff,
      };
      const originalRows = JSON.stringify([...f.records.list()]);
      const writes = t.mock.method(f.records, 'write');
      const starts = t.mock.method(f.management.probes, 'startPrepared');
      const preparations = t.mock.method(f.management.probes, 'prepareContextual');
      const admission = t.mock.method(f.management, 'prepareTeamProbeAdmission');
      const awaited = t.mock.method(f.management.probes, 'awaitPrepared');
      const pending = prepareTeamModelReadiness({
        management: f.management,
        profile: entry.profile,
        commandId: reference.commandId,
        context: reference.context,
        cutoff: scope.cutoff,
        scope,
        prepared: { anchor },
        isCurrent: () => true,
      });
      if (anchorOnlyPreparation) {
        const replayed = await pending;
        assert.deepEqual(replayed.reference, reference);
        assert.ok(replayed.fileKey, 'the real retained account/file proof is preserved');
        assert.equal(awaited.mock.callCount(), 1, 'only the already admitted original is awaited');
      } else {
        await assert.rejects(pending, { code: 'conflict' });
        assert.equal(
          awaited.mock.callCount(),
          0,
          'the missing original anchor refuses before replay'
        );
      }
      assert.equal(writes.mock.callCount(), 0);
      assert.equal(starts.mock.callCount(), 0);
      assert.equal(preparations.mock.callCount(), 0);
      assert.equal(admission.mock.callCount(), 0);
      assert.equal(JSON.stringify([...f.records.list()]), originalRows);
      assert.equal(f.contexts.length, 0);
      assert.equal(f.runtime.readCapturedSession(entry.binding).record, undefined);
    }
  );
