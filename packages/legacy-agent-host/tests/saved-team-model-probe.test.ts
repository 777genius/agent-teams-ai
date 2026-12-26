import assert from 'node:assert/strict';
import crypto, { createHash } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import fs from 'node:fs';
import {
  mkdirSync,
  lstatSync,
  writeFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, parse as parsePath, sep } from 'node:path';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { ManagementFingerprintIdentity } from '../dist/composition/ManagementFingerprintIdentity.js';
import { PreparedManagementTargets } from '../dist/management/PreparedManagementTargets.js';
import { createFilesystemTeamOwner } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { ClaudeManagementCoordinator } from '../dist/composition/ClaudeManagementCoordinator.js';
import { RuntimeTeamCoordinator } from '../dist/composition/RuntimeTeamCoordinator.js';
import { captureSavedTeamModelProbe, readSavedTeamModelConfiguration } from '../dist/composition/savedTeamModelProbe.js';
import { executeTeamModelProbe, teamModelProbeProfile } from '../dist/composition/teamLaunchModelProbe.js';
import { captureRuntimeSourceMaterial, runtimeCaptureMaterialRecipes } from '../dist/composition/runtimeCaptureSource.js';
import { prepareRuntimeCaptureProfiles } from '../dist/composition/createRuntimeTeamLaunch.js';
import { PreparedClaudeConnection, captureClaudeConnectionFile } from '../dist/management/claudeConnection.js';
import { RuntimeSourceRecipeOriginal } from '../dist/composition/RuntimeSourcePreparation.js';
import { ManagementResourceFence } from '../dist/management/ManagementResourceFence.js';
import { ModelProbeOwner } from '../dist/management/ModelProbeOwner.js';
import { launchStartWindowMs } from '../dist/management/readinessEpoch.js';
import { ManagementCommandError, storedModelProbeSchema } from '../dist/management/commandRecords.js';
import { managementDigest, managementValuesEqual } from '../dist/management/identity.js';
import { PreparedOpenCodeConfigurationSource } from '../dist/adapters/providers/OpenCodeConfigurationSource.js';
import { prepareOpenCodeProbeAccount } from '../dist/composition/openCodeProbeAccount.js';
import { PreparedOpenCodeReadinessOrigin, bindPreparedReadinessOrigin, protectRetainedReadinessOrigin,
  readinessOriginSources } from '../dist/adapters/providers/PreparedOpenCodeReadinessOrigin.js';
import { PreparedTeamModelIdentity } from '../dist/composition/prepareTeamModelIdentity.js';
import { observeReadinessCrypto, observeSavedProbeCost, readinessOriginFixture, readinessEvidence } from './fixtures/readiness-origin.ts';
import { PreparedModelReadinessSource } from '../dist/composition/PreparedModelReadinessSource.js';
import type { ReadinessManagement } from '../dist/composition/PreparedModelReadinessSource.js';
import type { PreparedOpenCodeAccount } from '../dist/adapters/providers/PreparedOpenCodeAccount.js';
import { captureOpenCodeReadinessOrigin, captureReadinessPreparation } from '../dist/adapters/providers/OpenCodeReadinessOrigin.js';
import { AcceptedOpenCodeV2FileKey, DeferredOpenCodeV2FileKey, createOpenCodeV2FileMaterialization,
  openCodeV2SelectedSourceReference, selectedFilePaths } from '../dist/adapters/providers/OpenCodeV2SelectedFileKey.js';
import { captureOpenCodeProbeAccount, capturePreparedModelReference, captureNativeRestartReadiness, captureActionModelReadiness,
  attachMemberModelReadiness, prepareMemberModelReadiness, inspectMemberModelReadiness, consumeMemberModelReadiness, captureLaunchModelReadiness, memberReadinessSelection } from '../dist/composition/prepareTeamModelReadiness.js';
import type { LocalModelReadinessTransfer } from '../dist/composition/prepareTeamModelReadiness.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { FileTeamRuntimeBindings } from '../dist/adapters/team/FileTeamRuntimeBindings.js';
import { createMemberObservation, qualifyMemberObservation, readMemberProfilePairs } from '../dist/composition/createMemberEntry.js';
import { PreparedRuntimeProfileIdentity } from '../dist/composition/PreparedRuntimeRecipeTemplates.js';
import type { RuntimeMemberProfile } from '../dist/composition/runtimeProfile.js';
import { TeamLaunchOwner } from '../dist/team-launch/TeamLaunchOwner.js';
import { TeamRosterTransitions } from '../dist/team/TeamRosterTransitions.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import { attachInitialRuntimeModelAdmission } from '../dist/composition/PreparedModelReadinessSource.js';
import { captureInitialRuntimeModelAdmission,
  captureInitialRuntimeMemberAdmission, initialRuntimeModelProbeScope } from '../dist/composition/initialRuntimeModelAdmission.js';
import { resolveTeamModelProbeRecipe, applyTeamModelProbeSelection } from '../dist/composition/teamModelProbeRecipe.js';
import { applyLaunchConfiguration } from '../dist/composition/launchConfiguration.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { RuntimeOwner } from '../dist/runtime/RuntimeOwner.js';
import { emptySession } from '../dist/runtime/sessionState.js';
import { teamHostProfileSchema } from '../dist/composition/TeamHost.js';
import { runtimeSourceSelectionFixture } from './fixtures/runtime-source-selection.ts';
import { prepareRuntimeTemplateFixture } from './fixtures/prepared-runtime-templates.ts';
import type { HostedTeam, MemberEntry, MemberProfilePairs } from '../dist/composition/MemberEntry.js';
import type { LocalModelReadinessOrigin, ReadinessSourceReference, NativeLocalReadinessEvidence, StoredModelProbe } from '../dist/management/commandRecords.js';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';
import type { ProviderManagementProfile } from '../dist/management/profile.js';
import type { TeamModelProbeSelection } from '../dist/composition/teamLaunchModelProbe.js';
import type { RuntimeSourceProcessOrigin } from '../dist/composition/runtimeSourceProcessOrigin.js';
import type { ModelProbePreparation } from '../dist/management/ModelProbeOwner.js';
import type { TeamProbeManagement } from '../dist/composition/captureTeamProbePreparation.js';
import type { OwnerState } from '../dist/team/ownerState.js';
import type { TestContext } from 'node:test';

function files(root: string, prefix = ''): unknown[] {
  return readdirSync(join(root, prefix), { withFileTypes: true }).flatMap((entry): unknown[] => {
    const path = join(prefix, entry.name);
    return entry.isDirectory()
      ? files(root, path)
      : [
          [
            path,
            createHash('sha256')
              .update(readFileSync(join(root, path)))
              .digest('hex'),
          ],
        ];
  });
}
async function fixture(t: TestContext, withSources = false, configure?: (profile: TeamHostProfile) => void,
  onAllocation?: () => void, windowsMain = false) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-saved-model-source-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const binding = {
    backendId: 'TEST-owner',
    teamId: 'TEST-imported-team',
    teamName: 'test-imported',
  };
  const definition: TeamHostProfile['teams'][number] = {
    binding,
    scope: {
      projectId: 'TEST-project',
      workspaceId: 'TEST-workspace',
      teamId: binding.teamId,
      runId: 'TEST-import',
      memberId: 'human',
      generation: '1',
    },
    savedSettings: {
      cwd: root,
      providerId: 'anthropic',
      model: 'TEST-lead-model',
      effort: 'low',
      syncModelsWithLead: false,
      limitContext: true,
    },
    members: [
      { memberId: 'team-lead', name: 'team-lead', role: 'lead', settings: {} },
      {
        memberId: 'alice',
        name: 'alice',
        role: 'member',
        settings: {
          providerId: 'anthropic',
          providerBackendId: 'cli-sdk',
          model: 'TEST-alice-model',
          effort: 'high',
        },
      },
    ],
    grants: [
      {
        principalId: 'TEST-human',
        memberName: 'user',
        permissions: ['read', 'admin'],
      },
    ],
  };
  const profile: TeamHostProfile = {
    schemaVersion: 1,
    principalId: 'TEST-human',
    teams: [definition],
    owner: {
      ownerId: 'TEST-owner',
      revision: 'TEST-revision',
      storageRoot: root,
      profileId: 'TEST-profile',
      protocolVersion: 1,
      buildId: 'TEST-build',
      nodeSha256: 'a'.repeat(64),
      hostEntrySha256: 'b'.repeat(64),
    },
    runtime: {
      members: [],
      providerTemplates: [
        {
          provider: 'claude',
          teamId: 'TEST-template-team',
          memberId: 'TEST-template-member',
          principalId: 'TEST-template-agent',
          sessionId: 'TEST-template-session',
          generation: 1,
          configRevision: 'TEST-private-recipe',
          cwd: root,
          model: 'TEST-default-model',
          accountBinding: 'TEST-private-account',
          executable: { path: join(root, 'TEST-never-launched-claude'), sha256: 'c'.repeat(64) },
          environment: {
            HOME: root,
            CLAUDE_CONFIG_DIR: root,
            TEST_PRIVATE: 'TEST-secret',
          },
          nativeTools: [],
          autoAllowedTools: [],
          limits: {
            queuedInputs: 1,
            inputBytes: 4096,
            outputBytes: 8192,
            outputEvents: 100,
            pendingInteractions: 1,
            timeoutMs: 1000,
          },
        },
      ],
    },
  };
  if (windowsMain) {
    profile.processCustody = { kind: 'main-windows-v1' };
    profile.runtime!.providerTemplates![0]!.windowsBroker = {
      path: 'C:\\TEST\\broker.exe', sha256: 'e'.repeat(64), arch: 'x64', protocol: 1,
      capability: 'service-scopes-v1',
    };
    assert.deepEqual(teamHostProfileSchema.parse(profile), profile);
  }
  configure?.(profile);
  const owner = createFilesystemTeamOwner({
    root,
    binding,
    savedSettings: definition.savedSettings!,
    members: definition.members.map(({ memberId, name, role, settings }) => ({
      memberId,
      name,
      role,
      ...(settings === undefined ? {} : { settings }),
    })),
    grants: definition.grants.map(({ principalId, memberName, permissions }) => ({
      principalId,
      memberName,
      permissions,
    })),
  });
  const team: HostedTeam = {
    definition,
    owner,
    connection: owner.connect(profile.principalId),
  };
  let current = true;
  const assertWriter = () => { if (!current) throw new Error('TEST-stale-owner'); };
  const identityStore = new ManagementFingerprintIdentity(root,
    { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId }, assertWriter,
    new FileManagementCommandStore(root), assertWriter);
  const originalIdentity = identityStore.capture();
  const captureFingerprintIdentity = () => {
    originalIdentity.assertCurrent();
    return originalIdentity;
  };
  const targets = new PreparedManagementTargets(captureFingerprintIdentity);
  const sources = withSources
    ? await runtimeSourceSelectionFixture(profile, assertWriter, captureFingerprintIdentity,
      saved => identityStore.captureOriginal(saved)) : undefined;
  let templates = await prepareRuntimeTemplateFixture(profile, captureFingerprintIdentity, assertWriter);
  const captureTemplates = () => templates;
  const runtime = new RuntimeTeamCoordinator({
    profile,
    ...(sources ? { sources: sources.index, initializeSources: () => sources.index.initialize() } : {}),
    captureFingerprintIdentity, captureTemplates,
    teams: new Map([[binding.teamId, team]]),
    assertWriter: () => {
      if (!current) throw new Error('TEST-stale-owner');
    },
    createProvider: () => {
      onAllocation?.();
      throw new Error('TEST-no-native-team-allocation');
    },
  });
  await runtime.initialize();
  const view = async () =>
    await runtime.executeLaunch(
      binding.teamId,
      'model.configuration.read',
      'TEST-read',
      {}
    ) as unknown as {
      source: { sourceId: string; rosterRevision: string };
      members: {
        memberId: string;
        selected: {
          model: string;
          workspaceInherited?: boolean;
          effort?: 'low' | 'high';
          context: 'model-default';
        };
      }[];
    };
  const selection = async (memberId = 'team-lead'): Promise<TeamModelProbeSelection> => {
    const observed = await view(),
      member = observed.members.find((row) => row.memberId === memberId)!;
    return {
      launchId: observed.source.sourceId,
      rosterRevision: observed.source.rosterRevision,
      memberId,
      model: member.selected.model,
      effort: member.selected.effort!,
      context: member.selected.context,
    };
  };
  return {
    root,
    profile,
    sources,
    targets,
    captureFingerprintIdentity, captureTemplates,
    async prepareTemplates() { templates = await prepareRuntimeTemplateFixture(profile, captureFingerprintIdentity, assertWriter); },
    owner,
    team,
    runtime,
    view,
    selection,
    stale: () => {
      current = false;
    },
  };
}

/** Real protected Team/launch originals for private readiness inspection; no Runtime is allocated. */
async function readinessMemberOriginal(options: {
  fixture: Awaited<ReturnType<typeof fixture>>;
  profile: RuntimeMemberProfile;
  binding: MemberEntry['binding'];
  rosterRevision: string;
  hostIncarnation: string;
  definition?: HostedTeam['definition'];
  preparedBaseIdentity?: PreparedRuntimeProfileIdentity;
  initial?: boolean;
  open(): Promise<never>;
}) {
  const f = options.fixture, definition = structuredClone(options.definition ?? f.team.definition);
  const member = definition.members.find(row => row.memberId === options.profile.memberId);
  assert.ok(member);
  member.delivery = { ...definition.binding, ...options.binding };
  const grant = definition.grants.find(row => row.principalId === options.profile.principalId);
  if (grant) assert.equal(grant.memberName, member.name);
  else definition.grants.push({ principalId: options.profile.principalId, memberName: member.name, permissions: ['read'] });
  const root = join(f.root, 'TEST-readiness-original-' + runtimeDigest(options.binding));
  mkdirSync(root, { mode: 0o700 });
  const store = new TeamOwnerStore(root, definition.binding.teamName);
  const owner = createFilesystemTeamOwner({
    root,
    store,
    binding: definition.binding,
    ...(definition.savedSettings ? { savedSettings: definition.savedSettings } : {}),
    members: definition.members.map((row) => ({
      memberId: row.memberId,
      name: row.name,
      role: row.role,
      ...(row.settings === undefined ? {} : { settings: row.settings }),
      ...(row.delivery === undefined ? {} : { delivery: row.delivery }),
    })),
    grants: definition.grants.map(({ revoked, ...grant }) => ({
      ...grant,
      ...(revoked === undefined ? {} : { revoked }),
    })),
  });
  const team: HostedTeam = { definition, owner, connection: owner.connect(f.profile.principalId) };
  const bindings = new FileTeamRuntimeBindings(store);
  const createLaunch = (pairs: MemberProfilePairs) => new TeamLaunchOwner({ definition: { launchId: options.binding.runId, rosterRevision: options.rosterRevision,
    members: [{ memberId: options.profile.memberId, binding: options.binding,
      ...pairs,
      runtimeGeneration: options.profile.generation, contextDigest: runtimeDigest('TEST-no-input'),
      configRevision: options.profile.configRevision, skipped: false, timeoutMs: 1000 }] },
    hostIncarnation: options.hostIncarnation, store,
    authorized: (action, callback) => owner.withLaunchAuthority(f.profile.principalId, action, callback),
    runtime: { read: () => ({ attached: false, nativeReady: false }), open: options.open } });
  const current = () => {
    f.captureFingerprintIdentity().assertCurrent();
    owner.withLaunchAuthority(f.profile.principalId, 'read', () => {});
    if (!owner.authorizeMemberBinding(options.binding, 'read')) throw new ManagementCommandError('held');
  };
  const preparedBaseIdentity = options.preparedBaseIdentity ?? await PreparedRuntimeProfileIdentity.prepare({
    profile: options.profile, identity: f.captureFingerprintIdentity(),
    assertCurrent: current, assertPreparationCurrent: current });
  const digest = preparedBaseIdentity.digest(options.profile);
  const preparedPairs = { configurationDigest: digest, baseConfigurationDigest: digest,
    configurationIdentity: preparedBaseIdentity.identity, baseConfigurationIdentity: preparedBaseIdentity.identity };
  let launch = options.initial ? undefined : createLaunch(preparedPairs);
  const readOriginal = () => owner.withLaunchAuthority(f.profile.principalId, 'read', () =>
    store.fenced(() => bindings.profileOriginal(options.binding)));
  const observation = createMemberObservation({ ownerId: f.profile.owner.ownerId, team,
    baseProfile: options.profile, assertOriginal: current, readOriginal,
    captureFingerprintIdentity: f.captureFingerprintIdentity });
  const entry = await qualifyMemberObservation({ observation, baseProfile: options.profile,
    identity: f.captureFingerprintIdentity(), preparedBaseIdentity,
    assertStableOriginal: current, assertPreparationCurrent: current, readOriginal });
  // Initial preparation captures the entry before its Launch publishes any runtime selection.
  const expectedPairs = options.initial ? readMemberProfilePairs(entry) : preparedPairs;
  launch ??= createLaunch(expectedPairs);
  assert.deepEqual(entry.binding, options.binding);
  assert.deepEqual(entry.readProfileOriginal().pairs, expectedPairs);
  if (options.initial) assert.equal(entry.selection, undefined);
  return { entry, launch };
}

/** Real protected targets/accounts with a controlled native adapter; no synthetic credential capability. */
function controlledProbeManagement(
  f: Awaited<ReturnType<typeof fixture>>,
  probes: ModelProbeOwner,
  resourceId: string,
  prepare: (profile: ProviderManagementProfile, source?: RuntimeSourceProcessOrigin,
    account?: PreparedOpenCodeAccount) => ModelProbePreparation
): TeamProbeManagement & ReadinessManagement {
  const profiles = new Map<string, ProviderManagementProfile>();
  const admit = (profile: ProviderManagementProfile) => {
    const previous = profiles.get(profile.profileId);
    if (previous && !managementValuesEqual(previous, profile)) throw new ManagementCommandError('conflict');
    if (!previous) profiles.set(profile.profileId, structuredClone(profile));
  };
  const prepareProfileTarget: TeamProbeManagement['prepareProfileTarget'] = async (profile, assertOperation) => {
    assertOperation();
    admit(profile);
    return f.targets.prepare(profile, () => {
      const stat = lstatSync(f.root);
      return { resourceId, directories: { root: f.root, dev: stat.dev, ino: stat.ino } };
    }, () => {
      if (!managementValuesEqual(profiles.get(profile.profileId), profile))
        throw new ManagementCommandError('held');
    }, assertOperation);
  };
  return {
    probes, prepareProfileTarget,
    captureFingerprintIdentity: f.captureFingerprintIdentity,
    admitTeamProbeProfile: admit,
    readinessTarget: profile => f.targets.current(profile).target,
    async prepareSelection(profileId, configRevision, assertOperation) {
      const profile = profiles.get(profileId);
      if (!profile || profile.configRevision !== configRevision) throw new ManagementCommandError('conflict');
      await prepareProfileTarget(profile, assertOperation);
    },
    readinessMechanismDigest: (profileId, configRevision) =>
      f.targets.forSelection(profileId, configRevision).mechanismDigest,
    prepareTeamProbeAdmission: async (profile, input, assertOperation, source, purpose, origin) => {
      const original = structuredClone({ input, source, purpose, origin });
      const target = await prepareProfileTarget(profile, assertOperation);
      const current = () => {
        try { target.assertMatches(profile); return true; } catch { return false; }
      };
      const check = () => {
        assertOperation(); assert.equal(current(), true);
        assert.deepEqual({ input, source, purpose, origin }, original);
      };
      check();
      const account = profile.provider === 'opencode' ? await prepareOpenCodeProbeAccount({
        profile, input, inputMode: 'probe', target, isCurrent: current,
        assertOperationOriginal: check, ...(origin ? { capturedOrigin: origin } : {}),
      }) : undefined;
      check();
      const native = prepare(profile, source, account);
      let consumed = false;
      const prepared: ModelProbePreparation = (next, ownerCurrent, nextPurpose, nextOrigin) => {
        assert.equal(consumed, false);
        assert.equal(ownerCurrent() && current(), true);
        assert.deepEqual({ input: next, source, purpose: nextPurpose, origin: nextOrigin }, original);
        account?.assertCurrent(); consumed = true;
        return native(next, ownerCurrent, nextPurpose, nextOrigin);
      };
      return { prepare: bindPreparedReadinessOrigin(prepared, account?.readinessOrigin),
        account: account?.hasAccount() ? account : undefined };
    },
  };
}

test('historical saved Team probe uses its original public status, not retired green receipt bytes', async t => {
  const f = await fixture(t);
  const payload = await f.selection(), teamId = f.team.definition.binding.teamId;
  const cleanup = await f.runtime.captureLaunchModelProbe(teamId, payload, 'cancel');
  const commandId = 'TEST-historical-saved-probe';
  const target = { profileId: 'TEST-historical-profile', configRevision: 'TEST-historical-config',
    resourceId: 'b'.repeat(64), selectionDigest: 'a'.repeat(64) };
  const store = new FileManagementCommandStore(f.root);
  let spends = 0, closes = 0;
  const probes = new ModelProbeOwner({ store, fence: new ManagementResourceFence(store.list()),
    assertWriter: () => {}, select: () => target,
    prepare: () => ({ timeoutMs: 30000, run: async () => { spends++; return true; },
      close: async () => { closes++; return true; } }),
  });
  t.after(() => probes.close());
  const management = { ...controlledProbeManagement(f, probes, target.resourceId, () => assert.fail('No native replay')),
    captureFingerprintIdentity: () => assert.fail('Historical display must not prepare new identity'),
    prepareProfileTarget: async () => assert.fail('Historical display must not prepare a target') };
  probes.start({ commandId, profileId: target.profileId, configRevision: target.configRevision,
    providerId: 'anthropic', modelId: payload.model, context: cleanup.context,
    ...(payload.effort === undefined ? {} : { effort: payload.effort }),
    ...(payload.context === undefined ? {} : { modelContext: payload.context }) });
  await probes.awaitPrepared(commandId, cleanup.context);
  const original = probes.readRetainedProbe(commandId, cleanup.context);
  assert.equal(original.selectionFingerprintKdf, undefined);
  const request = { runtime: f.runtime, management, teamId, commandId, payload, action: 'read' as const };
  assert.equal((await executeTeamModelProbe(request))?.ok, true);
  await probes.cancelRetained(commandId, cleanup.context);
  const retired = probes.readRetainedProbe(commandId, cleanup.context);
  assert.equal(retired.phase, 'completed'); assert.equal(retired.ok, true);
  assert.equal(retired.readinessRetired, true);
  const before = files(join(f.root, 'management-commands'));
  const displayed = await executeTeamModelProbe(request);
  assert.equal(displayed?.phase, 'completed'); assert.equal(displayed?.ok, false);
  assert.equal(displayed?.expiresAt, original.expiresAt);
  assert.deepEqual(files(join(f.root, 'management-commands')), before);
  assert.equal(spends, 1); assert.equal(closes, 1);
});

test('saved model evidence follows the published source and cannot authorize a later source revision', async (t) => {
  const f = await fixture(t, true);
  const seed = (await f.view());
  const selected = await f.sources!.publish('TEST-saved-source-B');
  const current = (await f.view());
  assert.notEqual(current.source.sourceId, seed.source.sourceId);
  const input = (await f.selection());
  const captured = await f.runtime.captureLaunchModelProbe('TEST-imported-team', input, 'start');
  assert.equal(captured.profile?.executable.path, selected.executable.path);
  assert.equal(captured.isCurrent(), true);
  const { effort: _effort, ...withoutEffort } = input;
  const defaults = await f.runtime.captureLaunchModelProbe('TEST-imported-team', {
    ...withoutEffort, model: '__provider_default__',
    draft: { providerId: 'anthropic', target: { kind: 'lead' }, workspace: f.root },
  }, 'start');
  assert.equal(defaults.profile?.executable.path, selected.executable.path);
  assert.equal(defaults.model, 'TEST-default-model');
  await f.sources!.publish('TEST-saved-source-C');
  assert.equal(captured.isCurrent(), false);
  assert.equal(defaults.isCurrent(), false);
  await assert.rejects(() => f.runtime.captureLaunchModelProbe('TEST-imported-team', input, 'start'), { reason: 'saved-model-source' });
  const cleanup = await f.runtime.captureLaunchModelProbe('TEST-imported-team', input, 'cancel');
  assert.equal(cleanup.profile, null);
  assert.equal(cleanup.context, captured.context);
  assert.deepEqual(f.owner.runtimeCaptures('TEST-human'), []);
});

async function initialSeedFixture(t: TestContext, onAllocation?: () => void) {
  return await fixture(t, true, profile => {
    const definition = profile.teams[0]!;
    const lead = definition.members.find(member => member.role === 'lead')!;
    definition.members = [{ ...lead, delivery: {
      backendId: definition.binding.backendId, teamId: definition.binding.teamId,
      teamName: definition.binding.teamName, runId: definition.scope.runId,
      memberId: lead.memberId, generation: '1',
    } }];
    definition.grants.push({ principalId: 'TEST-seed-agent', memberName: lead.name,
      permissions: ['read', 'task.write', 'message.write'] });
    const seed = profile.runtime!.providerTemplates![0]!;
    seed.teamId = definition.binding.teamId;
    seed.memberId = lead.memberId;
    seed.principalId = 'TEST-seed-agent';
    seed.sessionId = 'TEST-original-seed-session';
    seed.model = definition.savedSettings!.model!;
    profile.runtime!.members = [seed];
  }, onAllocation);
}

/** Namespace validation still runs when a held fence reuses its exact directory census. */
function observeTeamNamespaceValidation(t: TestContext, directory: string, observe: () => void) {
  const seam = TeamOwnerStore.prototype as unknown as {
    validateNamespace(snapshot?: unknown, lockHeld?: boolean): unknown;
  };
  const validate = seam.validateNamespace;
  return t.mock.method(seam, 'validateNamespace', function(this: TeamOwnerStore,
    ...args: Parameters<typeof validate>) {
    if (this.directory === directory) observe();
    return validate.call(this, ...args);
  });
}

test('saved source shares only adjacent Team reads while retaining every original observation and refusal', async t => {
  const f = await initialSeedFixture(t), principal = f.profile.principalId;
  await f.sources!.publish('TEST-saved-fence-source');
  const directory = join(f.root, 'teams/test-imported'), ownerDirectory = join(directory, '.host-owner');
  const lock = join(ownerDirectory, 'authority.lock'), statePath = join(ownerDirectory, 'state.json');
  const originalState = readFileSync(statePath), before = files(f.root), expected = (await f.view());
  const order = ['NS1', 'NS2', 'stateA', 'NS3', 'NS4', 'stateB', 'stateC'];
  let observing = false, namespaces = 0, fullCensuses = 0, states = 0, publications = 0;
  let trace: string[] = [], tokens: string[] = [], boundaries: string[] = [];
  let failAt: string | undefined, afterA: (() => void) | undefined;
  const fault = new Error('TEST original saved-source failure');
  const point = (name: string) => { trace.push(name); if (failAt === name) throw fault; };
  const outside = (name: string) => {
    assert.equal(fs.existsSync(lock), false, name + ' must remain outside Team authority');
    boundaries.push(name); if (failAt === name) throw fault;
  };
  const link = fs.linkSync, directories = fs.readdirSync, read = TeamOwnerStore.prototype.read;
  const roster = TeamRosterTransitions.prototype.read, sources = f.sources!.index;
  const currentSource = sources.currentForRecipe, resolveRecipe = sources.resolveRecipe;
  const captureSelection = sources.captureRecipeSelection, resolvePreparedRecipe = sources.resolvePreparedRecipe;
  const mocks = [
    t.mock.method(fs, 'linkSync', (...args: Parameters<typeof fs.linkSync>) => {
      const result = link(...args); if (observing && args[1] === lock) publications++; return result;
    }),
    observeTeamNamespaceValidation(t, ownerDirectory, () => {
      if (observing) point('NS' + ++namespaces);
    }),
    t.mock.method(fs, 'readdirSync', (...args: Parameters<typeof fs.readdirSync>) => {
      if (observing && args[0] === directory) fullCensuses++;
      return directories(...args);
    }),
    t.mock.method(TeamOwnerStore.prototype, 'read', function<T>(this: TeamOwnerStore,
      name: string, decode?: (text: string) => T): T | undefined {
      const selected = observing && this.directory === ownerDirectory && name === 'state.json';
      if (selected) {
        point('state' + String.fromCharCode(65 + states++));
        const [pid, , token] = readFileSync(lock, 'utf8').split('\n');
        assert.equal(pid, String(process.pid)); assert.match(token!, /^[a-f0-9-]{36}$/); tokens.push(token!);
      }
      const row = (read<T>).call(this, name, decode);
      if (selected && states === 1) afterA?.();
      return row;
    }),
    t.mock.method(TeamRosterTransitions.prototype, 'read', function(this: TeamRosterTransitions, actor: string) {
      outside('roster'); observing = false; return roster.call(this, actor);
    }),
    t.mock.method(sources, 'currentForRecipe', (...args: Parameters<typeof currentSource>) => {
      outside('source'); return currentSource.apply(sources, args);
    }),
    t.mock.method(sources, 'resolveRecipe', (...args: Parameters<typeof resolveRecipe>) => {
      outside('recipe'); return resolveRecipe.apply(sources, args);
    }),
    t.mock.method(sources, 'captureRecipeSelection', (...args: Parameters<typeof captureSelection>) => {
      outside('source'); return captureSelection.apply(sources, args);
    }),
    t.mock.method(sources, 'resolvePreparedRecipe', (...args: Parameters<typeof resolvePreparedRecipe>) => {
      outside('recipe'); return resolvePreparedRecipe.apply(sources, args);
    }),
  ];
  syncBuiltinESMExports();
  const actual = () => readSavedTeamModelConfiguration({ profile: f.profile, team: f.team, sources,
    captureFingerprintIdentity: f.captureFingerprintIdentity, captureTemplates: f.captureTemplates,
    assertCurrent: () => outside('current'), assertRuntimeHistory: () => { outside('history'); observing = false; } });
  const original = () => {
    const authority = f.owner.withLaunchAuthority(principal, 'read', revision => revision);
    return { authority, hasCaptures: f.owner.runtimeCaptures(principal).length > 0 };
  };
  const measure = async (action: () => unknown, failure?: string, mutate?: () => void) => {
    trace = []; tokens = []; boundaries = []; namespaces = fullCensuses = states = publications = 0;
    failAt = failure; afterA = mutate; observing = true;
    try { return { value: await action(), error: undefined, trace, tokens, boundaries, publications, fullCensuses }; }
    catch (error) { return { value: undefined, error, trace, tokens, boundaries, publications, fullCensuses }; }
    finally { observing = false; failAt = undefined; afterA = undefined;
      assert.equal(fs.existsSync(lock), false, 'original synchronous exit releases its Team lock'); for (const mock of mocks) mock.mock.resetCalls(); }
  };
  try {
    const old = await measure(original), joined = await measure(actual);
    assert.equal(old.error, undefined); assert.equal(joined.error, undefined); assert.deepEqual(joined.value, expected);
    assert.deepEqual(old.trace, order); assert.deepEqual(joined.trace, order);
    assert.equal(old.publications, 2); assert.equal(joined.publications, 1);
    assert.equal(old.fullCensuses, 2); assert.equal(joined.fullCensuses, 1,
      'each original physical fence retains a complete namespace preflight');
    assert.notEqual(old.tokens[0], old.tokens[1]); assert.equal(old.tokens[1], old.tokens[2]);
    assert.equal(new Set(joined.tokens).size, 1); assert.equal(joined.tokens.length, 3);
    assert.deepEqual(joined.boundaries.slice(0, 3), ['current', 'history', 'roster']);
    assert.ok(joined.boundaries.includes('source')); assert.ok(joined.boundaries.includes('recipe'));
    assert.equal(joined.boundaries.at(-1), 'current');
    const later = await measure(actual); assert.equal(later.error, undefined);
    assert.notEqual(later.tokens[0], joined.tokens[0], 'a later source read obtains a fresh lock token');
    const ordinary = await measure(() => f.owner.runtimeCaptures(principal));
    assert.deepEqual(ordinary.value, []); assert.equal(ordinary.publications, 1);
    assert.deepEqual(ordinary.trace, ['NS1', 'NS2', 'stateA', 'stateB']);
    const unjoined = await measure(() => f.owner.runtimeCaptures(principal, true));
    assert.deepEqual(unjoined.value, []); assert.equal(unjoined.publications, 1);
    assert.deepEqual(unjoined.trace, ['NS1', 'NS2', 'NS3', 'stateA', 'stateB']);
    t.diagnostic(JSON.stringify({ savedSourceFence: { order, originalPublications: old.publications,
      joinedPublications: joined.publications, freshStateReads: joined.tokens.length } }));
    for (const [index, boundary] of order.entries()) for (const action of [original, actual]) {
      const refused = await measure(action, boundary);
      assert.equal(refused.error, fault); assert.deepEqual(refused.trace, order.slice(0, index + 1));
      assert.equal(refused.publications, index === 0 ? 0 : action === original && index >= 4 ? 2 : 1);
      assert.equal((await measure(actual)).error, undefined, 'failure does not retain a lock or nesting depth');
    }
    for (const kind of ['revoke', 'missing', 'malformed'] as const) for (const action of [original, actual]) {
      const refused = await measure(action, undefined, () => {
        if (kind === 'missing') fs.unlinkSync(statePath);
        else if (kind === 'malformed') writeFileSync(statePath, '{');
        else { const state = JSON.parse(originalState.toString());
          state.grants.find((grant: { principalId: string }) => grant.principalId === principal).revoked = true;
          writeFileSync(statePath, JSON.stringify(state)); }
      });
      assert.equal((refused.error as { code?: string })?.code, kind === 'revoke' ? 'forbidden' : 'hold');
      assert.deepEqual(refused.trace, order.slice(0, 6), 'fresh state B observes the change after state A');
      writeFileSync(statePath, originalState); assert.equal((await measure(actual)).error, undefined);
    }
    for (const boundary of ['current', 'history', 'roster', 'source', 'recipe']) {
      const refused = await measure(actual, boundary); assert.equal(refused.error, fault);
      assert.equal(refused.publications, boundary === 'current' ? 0 : 1);
      assert.equal((await measure(actual)).error, undefined);
    }
    assert.deepEqual(files(f.root), before, 'read and refusal tests leave original durable bytes unchanged');
  } finally {
    observing = false; writeFileSync(statePath, originalState);
    for (const mock of mocks) { mock.mock.resetCalls(); mock.mock.restore(); }
    syncBuiltinESMExports();
  }
});

test('saved probe currentness joins only adjacent Team authority reads and reobserves every refusal', observeSavedProbeCost('adjacent-current', async t => {
  let allocations = 0;
  const f = await initialSeedFixture(t, () => { allocations++; }), principal = f.profile.principalId;
  await f.sources!.publish('TEST-current-fence-source');
  const directory = join(f.root, 'teams/test-imported'), ownerDirectory = join(directory, '.host-owner');
  const lock = join(ownerDirectory, 'authority.lock'), statePath = join(ownerDirectory, 'state.json');
  const originalState = readFileSync(statePath), before = files(f.root);
  const order = ['NS1', 'NS2', 'stateA', 'current', 'NS3', 'NS4', 'stateB', 'NS5', 'NS6', 'stateC', 'stateD'];
  let observing = false, namespaces = 0, fullCensuses = 0, states = 0, publications = 0, ownerCurrent = true;
  let trace: string[] = [], tokens: string[] = [], outsideCalls: string[] = [];
  let selectedOriginals = new Set<RuntimeSourceRecipeOriginal>(), globalSelections = 0;
  let failAt: string | undefined, afterA: (() => void) | undefined;
  const fault = new Error('TEST original currentness failure');
  const point = (name: string) => { trace.push(name); if (failAt === name) throw fault; };
  const outside = (name: string) => {
    assert.equal(fs.existsSync(lock), false, name + ' must remain outside Team authority');
    outsideCalls.push(name); if (failAt === name) throw fault;
  };
  const options = { profile: f.profile, team: f.team, sources: f.sources!.index,
    captureFingerprintIdentity: f.captureFingerprintIdentity, captureTemplates: f.captureTemplates,
    assertCurrent: () => { if (observing) point('current'); if (!ownerCurrent) throw fault; },
    assertRuntimeHistory: () => { outside('history'); observing = false; } };
  const input = await f.selection();
  const captures = [];
  for (const action of ['start', 'read'] as const)
    captures.push({ action, captured: await captureSavedTeamModelProbe({ ...options, input, action }) });
  const link = fs.linkSync, directories = fs.readdirSync, read = TeamOwnerStore.prototype.read;
  const roster = TeamRosterTransitions.prototype.read, sources = f.sources!.index;
  const currentSource = sources.currentForRecipe, resolveRecipe = sources.resolveRecipe;
  const resolvePreparedRecipe = sources.resolvePreparedRecipe;
  const assertSelectedOriginal = RuntimeSourceRecipeOriginal.prototype.assertCurrent;
  const mocks = [
    t.mock.method(fs, 'linkSync', (...args: Parameters<typeof fs.linkSync>) => {
      const result = link(...args); if (observing && args[1] === lock) publications++; return result;
    }),
    observeTeamNamespaceValidation(t, ownerDirectory, () => {
      if (observing) point('NS' + ++namespaces);
    }),
    t.mock.method(fs, 'readdirSync', (...args: Parameters<typeof fs.readdirSync>) => {
      if (observing && args[0] === directory) fullCensuses++;
      return directories(...args);
    }),
    t.mock.method(TeamOwnerStore.prototype, 'read', function<T>(this: TeamOwnerStore,
      name: string, decode?: (text: string) => T): T | undefined {
      const selected = observing && this.directory === ownerDirectory && name === 'state.json';
      if (selected) {
        point('state' + String.fromCharCode(65 + states++));
        const [pid, , token] = readFileSync(lock, 'utf8').split('\n');
        assert.equal(pid, String(process.pid)); assert.match(token!, /^[a-f0-9-]{36}$/); tokens.push(token!);
      }
      const row = (read<T>).call(this, name, decode);
      if (selected && states === 1) afterA?.();
      return row;
    }),
    t.mock.method(TeamRosterTransitions.prototype, 'read', function(this: TeamRosterTransitions, actor: string) {
      outside('roster'); return roster.call(this, actor);
    }),
    t.mock.method(sources, 'currentForRecipe', (...args: Parameters<typeof currentSource>) => {
      globalSelections++;
      outside('source'); return currentSource.apply(sources, args);
    }),
    t.mock.method(sources, 'resolveRecipe', (...args: Parameters<typeof resolveRecipe>) => {
      outside('recipe'); return resolveRecipe.apply(sources, args);
    }),
    t.mock.method(RuntimeSourceRecipeOriginal.prototype, 'assertCurrent', function(this: RuntimeSourceRecipeOriginal) {
      outside('source'); selectedOriginals.add(this); return assertSelectedOriginal.call(this);
    }),
    t.mock.method(sources, 'resolvePreparedRecipe', (...args: Parameters<typeof resolvePreparedRecipe>) => {
      outside('recipe'); return resolvePreparedRecipe.apply(sources, args);
    }),
  ];
  syncBuiltinESMExports();
  const measure = (action: () => unknown, failure?: string, mutate?: () => void) => {
    trace = []; tokens = []; outsideCalls = []; namespaces = fullCensuses = states = publications = 0;
    selectedOriginals = new Set(); globalSelections = 0;
    failAt = failure; afterA = mutate; observing = true;
    try { return { value: action(), error: undefined, trace, tokens, outsideCalls, publications, fullCensuses, selectedOriginals, globalSelections }; }
    catch (error) { return { value: false, error: error instanceof Error ? error.stack : String(error),
      trace, tokens, outsideCalls, publications, fullCensuses, selectedOriginals, globalSelections }; }
    finally { observing = false; failAt = undefined; afterA = undefined; ownerCurrent = true;
      assert.equal(fs.existsSync(lock), false, 'every synchronous exit releases its Team lock'); for (const mock of mocks) mock.mock.resetCalls(); }
  };
  try {
    for (const entry of captures) {
      const { action } = entry;
      let captured = entry.captured;
      const originalIds = { profileId: captured.profile?.profileId, configRevision: captured.profile?.configRevision,
        context: captured.context };
      assert.ok(captured.profile);
      const preparedTarget = await f.targets.prepare(captured.profile, () => {
        const stat = lstatSync(f.root);
        return { resourceId: runtimeDigest('TEST-fence-only-target'), directories: { dev: stat.dev, ino: stat.ino } };
      }, () => {}, () => {});
      const original = () => {
        f.owner.withLaunchAuthority(principal, action === 'start' ? 'control' : 'read', () => undefined);
        // The original synchronous observation is retained as the fence/order control.
        options.assertCurrent();
        const hasCaptures = f.owner.withLaunchAuthority(principal, 'read',
          () => f.owner.runtimeCaptures(principal, true).length > 0);
        if (hasCaptures || f.team.definition.members.some(member => member.delivery))
          options.assertRuntimeHistory();
        const roster = f.team.connection.readRoster();
        const templates = f.captureTemplates();
        const { source } = captureRuntimeSourceMaterial(f.profile, f.team, 'model-preflight', 'model-preflight',
          roster, { sources, ...(templates ? { templates } : {}) });
        options.assertCurrent();
        runtimeCaptureMaterialRecipes(f.profile, f.team, source, sources, f.captureTemplates());
        options.assertCurrent();
        return true;
      };
      const actual = () => captured.isCurrent();
      const recover = async (lost: boolean) => {
        const previous = captured;
        if (lost) assert.equal(previous.isCurrent(), false, 'an issued proof never revives after observed original loss');
        const view = await f.view();
        assert.equal(view.source.sourceId, input.launchId);
        assert.equal(view.source.rosterRevision, input.rosterRevision);
        captured = await captureSavedTeamModelProbe({ ...options, input, action });
        assert.deepEqual({ profileId: captured.profile?.profileId, configRevision: captured.profile?.configRevision,
          context: captured.context }, originalIds, 'a new capture of the same full original retains its stable public IDs');
        assert.equal(captured.isCurrent(), true);
        assert.ok(captured.profile);
        assert.equal(f.targets.current(captured.profile), preparedTarget,
          'a transient Team observation cannot poison the independently retained target or Host header');
        if (lost) assert.equal(previous.isCurrent(), false);
        assert.equal(allocations, 0);
        assert.deepEqual(files(f.root), before, 'fresh metadata/capture recovery has no durable effect');
        for (const mock of mocks) mock.mock.resetCalls();
      };
      const old = measure(original), joined = measure(actual);
      assert.equal(old.value, true, old.error); assert.equal(joined.value, true, joined.error);
      assert.deepEqual(old.trace, order); assert.deepEqual(joined.trace, order);
      assert.equal(old.publications, 2); assert.equal(joined.publications, 1);
      assert.equal(old.fullCensuses, 2); assert.equal(joined.fullCensuses, 1,
        'joining authority preserves the original complete namespace census');
      assert.notEqual(old.tokens[0], old.tokens[1]);
      assert.equal(new Set(joined.tokens).size, 1); assert.equal(joined.tokens.length, 4);
      for (const boundary of ['history', 'roster', 'source', 'recipe']) assert.ok(joined.outsideCalls.includes(boundary));
      assert.equal(joined.globalSelections, 0, 'currentness never substitutes a new global source selection');
      assert.equal(old.globalSelections, f.team.definition.members.length);
      assert.equal(joined.selectedOriginals.size, f.team.definition.members.length,
        'every exact selected source original rechecks its current relation outside Team authority');
      assert.equal(old.outsideCalls.filter(value => value === 'recipe').length -
        joined.outsideCalls.filter(value => value === 'recipe').length, f.team.definition.members.length,
        'only the unused second full-roster compilation is removed');
      const later = measure(actual); assert.equal(later.value, true);
      assert.notEqual(later.tokens[0], joined.tokens[0], 'consecutive current calls never share an authority observation');
      for (const [index, boundary] of order.entries()) for (const inspect of [original, actual]) {
        const refused = measure(inspect, boundary);
        assert.equal(refused.value, false); assert.deepEqual(refused.trace, order.slice(0, index + 1));
        await recover(inspect === actual);
        assert.equal(measure(actual).value, true, 'a fresh capture retains no failed lock or nesting depth');
      }
      for (const kind of ['revoke', 'replace-revoked', 'missing', 'malformed', 'owner'] as const)
        for (const inspect of [original, actual]) {
          const refused = measure(inspect, undefined, () => {
            if (kind === 'owner') ownerCurrent = false;
            else if (kind === 'missing') fs.unlinkSync(statePath);
            else if (kind === 'malformed') writeFileSync(statePath, '{');
            else {
              const state = JSON.parse(originalState.toString());
              state.grants.find((grant: { principalId: string }) => grant.principalId === principal).revoked = true;
              if (kind === 'replace-revoked') {
                const replacement = join(ownerDirectory, 'TEST-replacement-state');
                writeFileSync(replacement, JSON.stringify(state)); renameSync(replacement, statePath);
              } else writeFileSync(statePath, JSON.stringify(state));
            }
          });
          assert.equal(refused.value, false);
          assert.deepEqual(refused.trace, order.slice(0, kind === 'owner' ? 4 : 7),
            'the original second authority read observes changed bytes and replacement files');
          writeFileSync(statePath, originalState);
          await recover(inspect === actual);
          assert.equal(measure(actual).value, true);
        }
      for (const boundary of ['history', 'roster', 'source', 'recipe']) {
        assert.equal(measure(actual, boundary).value, false);
        await recover(true);
        assert.equal(measure(actual).value, true);
      }
    }
    assert.deepEqual(files(f.root), before, 'currentness checks leave original durable bytes unchanged');
  } finally {
    observing = false; writeFileSync(statePath, originalState);
    for (const mock of mocks) { mock.mock.resetCalls(); mock.mock.restore(); }
    syncBuiltinESMExports();
  }
}));

test('unstarted seed model preflight follows current published source without allocating or rebinding the original runtime', async t => {
  let allocations = 0;
  const f = await initialSeedFixture(t, () => { allocations++; });
  const originals = () => f.runtime.readInitialRuntimeObservations().map(({ binding, profile }) => ({ binding, profile }));
  const initial = structuredClone(originals());
  assert.equal(initial.length, 1);
  assert.equal(initial[0]!.binding.runId, f.profile.teams[0]!.scope.runId);
  const selected = await f.sources!.publish('TEST-initial-seed-source-B');
  const before = files(f.root);
  const view = (await f.view());
  const input: TeamModelProbeSelection = { ...(await f.selection()),
    draft: { providerId: 'anthropic', target: { kind: 'lead' }, workspace: f.root } };
  const probe = await f.runtime.captureLaunchModelProbe('TEST-imported-team', input, 'start');
  assert.equal(probe.profile?.executable.path, selected.executable.path);
  assert.match(view.source.sourceId, /^saved-model-/u);
  let runtimeReads = 0;
  const readRuntime = RuntimeOwner.prototype.assertMemberReleased;
  const runtimeObservation = t.mock.method(RuntimeOwner.prototype, 'assertMemberReleased', function(this: RuntimeOwner,
    binding: Parameters<typeof readRuntime>[0]) {
    assert.equal(fs.existsSync(join(f.root, 'teams/test-imported/.host-owner/authority.lock')), false);
    runtimeReads++; return readRuntime.call(this, binding);
  });
  try { assert.equal(probe.isCurrent(), true); assert.ok(runtimeReads > 0, 'actual retained Runtime history was read'); }
  finally { runtimeObservation.mock.restore(); }
  assert.equal(allocations, 0);
  assert.deepEqual(f.owner.runtimeCaptures('TEST-human'), []);
  assert.deepEqual(files(f.root), before);
  assert.deepEqual(originals(), initial, 'preflight preserves the real initial bindings and public profile metadata');
  assert.equal(f.runtime.hasCurrentCapture('TEST-imported-team'), false);
  assert.throws(() => f.runtime.executeLaunch('TEST-imported-team', 'configuration.read', 'TEST-original-read', {}),
    { code: 'invalid', reason: 'team' }, 'metadata-only initialization has no Launch before explicit initial capture');
  assert.deepEqual(files(f.root), before);
  await f.sources!.publish('TEST-initial-seed-source-C');
  assert.equal(probe.isCurrent(), false);
  await assert.rejects(() => f.runtime.captureLaunchModelProbe('TEST-imported-team', input, 'start'),
    { reason: 'saved-model-source' });
  assert.equal(allocations, 0);
  assert.deepEqual(f.owner.runtimeCaptures('TEST-human'), []);
});

for (const blocked of ['attached', 'held', 'pending-input', 'unavailable'] as const) {
  test(`unstarted seed retains current model reads and refuses prospective evidence when ${blocked}`, async t => {
    let allocations = 0;
    const f = await initialSeedFixture(t, () => { allocations++; });
    await f.runtime.executeLaunch('TEST-imported-team', 'capture', 'TEST-seed-initial-' + blocked, { initial: true });
    await f.sources!.publish(`TEST-seed-guard-${blocked}`);
    const input: TeamModelProbeSelection = { ...(await f.selection()),
      draft: { providerId: 'anthropic', target: { kind: 'lead' }, workspace: f.root } };
    assert.match(input.launchId, /^saved-model-/u);
    const probe = await f.runtime.captureLaunchModelProbe('TEST-imported-team', input, 'start');
    assert.equal(probe.isCurrent(), true);
    const before = files(f.root);
    const originalRead = RuntimeOwner.prototype.readCapturedSession;
    t.mock.method(RuntimeOwner.prototype, 'readCapturedSession', function (this: RuntimeOwner,
      binding: Parameters<RuntimeOwner['readCapturedSession']>[0]) {
      if (blocked === 'unavailable') throw new Error('TEST-original-runtime-read-unavailable');
      const observed = originalRead.call(this, binding);
      if (blocked === 'attached') return { ...observed, attached: true };
      const record = emptySession(binding, f.profile.owner.profileId, 'TEST-original-incarnation');
      if (blocked === 'held') { record.phase = 'held'; record.custody = 'unknown'; }
      else record.inputs.push({ phase: 'admitted', operationRef: 'TEST-pending-operation',
        fingerprint: 'a'.repeat(64), intent: { binding, deliveryId: 'TEST-pending-delivery',
          inputId: 'TEST-pending-input', messageId: 'TEST-pending-message', content: 'TEST-pending' } });
      return { ...observed, record };
    });
    assert.equal((await f.view()).source.sourceId, f.profile.teams[0]!.scope.runId);
    assert.equal(probe.isCurrent(), false);
    await assert.rejects(() => f.runtime.captureLaunchModelProbe('TEST-imported-team', input, 'start'),
      { reason: 'saved-model-runtime-history' });
    assert.equal(allocations, 0);
    assert.deepEqual(f.owner.runtimeCaptures('TEST-human'), []);
    assert.deepEqual(files(f.root), before);
  });
}

test('saved no-draft and same-provider draft probes retain their source origin outside original profile and journal bytes', async t => {
  const f = await fixture(t, true, undefined, undefined, true), published = await f.sources!.publish('TEST-saved-source-A');
  const input = (await f.selection()), captured = await f.runtime.captureLaunchModelProbe('TEST-imported-team', input, 'start');
  assert.ok(captured.profile && captured.launcherSource);
  assert.equal(captured.processOrigin, undefined, 'capture must not prepare native launcher material eagerly');
  const selection = {
    kind: 'runtime-source', sourceId: published.selection.sourceId,
    revision: published.selection.revision, role: 'template', index: 0,
    memberId: input.memberId,
    scope: { teamId: f.team.definition.binding.teamId, projectId: 'TEST-project', workspaceId: 'TEST-workspace' },
    projectPath: f.root,
  };
  assert.deepEqual(captured.launcherSource.selection, selection);
  const prepareSource = async (
    launcher: NonNullable<Parameters<TeamProbeManagement['prepareTeamProbeAdmission']>[6]>,
    current: () => void
  ) => {
    assert.deepEqual(launcher.selection, selection);
    const flight = launcher.prepare(f.captureFingerprintIdentity(), current);
    try {
      const prepared = await flight.result;
      current();
      prepared.assertCurrent();
      return prepared;
    } finally {
      assert.equal((await flight.settlement).confirmed, true);
    }
  };
  const before = files(f.root);
  const prepared = await prepareSource(captured.launcherSource, () => assert.equal(captured.isCurrent(), true));
  const origin = prepared.readProcessOrigin(), profile = structuredClone(captured.profile);
  assert.ok(origin);
  const originalOrigin = structuredClone(origin);
  assert.equal(origin.revision, published.selection.revision);
  assert.equal(origin.sourceId, published.selection.sourceId);
  assert.equal(origin.origin.kind, 'runtime');
  assert.equal('processOrigin' in profile, false);
  assert.equal('runtimeSourceOrigin' in profile, false);
  const workspace = join(f.root, 'TEST-probe-workspace'); mkdirSync(workspace);
  const { effort: _effort, ...withoutEffort } = input;
  const draft = await f.runtime.captureLaunchModelProbe('TEST-imported-team', {
    ...withoutEffort, model: '__provider_default__',
    draft: { providerId: 'anthropic', target: { kind: 'lead' }, workspace },
  }, 'start');
  assert.ok(draft.profile && draft.launcherSource);
  assert.equal(draft.processOrigin, undefined);
  const preparedDraft = await prepareSource(draft.launcherSource, () => assert.equal(draft.isCurrent(), true));
  assert.deepEqual(preparedDraft.readProcessOrigin(), origin, 'default selection cannot replace the original saved source witness');
  assert.deepEqual(files(f.root), before, 'launcher proof preparation cannot mutate durable state');
  assert.equal(draft.profile?.cwd, workspace);
  assert.equal(draft.model, 'TEST-default-model');
  assert.equal(draft.isCurrent(), true);
  const store = new FileManagementCommandStore(f.root);
  let factories = 0, runs = 0, closes = 0, finish!: (value: boolean) => void;
  const probes = new ModelProbeOwner({ store, fence: new ManagementResourceFence(store.list()),
    assertWriter() {}, select: (profileId, configRevision) => f.targets.forSelection(profileId, configRevision).target,
    prepare: () => assert.fail('A source-derived probe must use its original private preparation') });
  t.after(() => probes.close());
  const controlled = controlledProbeManagement(f, probes, runtimeDigest('TEST-original-account'), (value, selected) => {
    assert.deepEqual(value, profile); assert.deepEqual(selected, origin);
    return () => {
      factories++;
      return { timeoutMs: 10000, run: () => { runs++; return new Promise<boolean>(resolve => { finish = resolve; }); },
        close: async () => { closes++; finish(false); return true; } };
    };
  });
  const management: typeof controlled = {
    ...controlled,
    async prepareTeamProbeAdmission(raw, input, current, source, purpose, origin, launcherSource) {
      assert.equal(source, undefined);
      assert.ok(launcherSource, 'admission receives the exact deferred launcher selector');
      const prepared = await prepareSource(launcherSource, current);
      const selected = prepared.readProcessOrigin();
      assert.ok(selected);
      const check = () => { current(); prepared.assertCurrent(); };
      const admission = await controlled.prepareTeamProbeAdmission(raw, input, check, selected, purpose, origin);
      return { ...admission, prepare: (...args) => {
        prepared.assertCurrent();
        return admission.prepare(...args);
      } };
    },
  };
  const request = { runtime: f.runtime, management, teamId: 'TEST-imported-team',
    commandId: 'TEST-original-source-probe', payload: input };
  assert.equal(await executeTeamModelProbe({ ...request, action: 'read' }), null);
  assert.equal(factories, 0);
  assert.equal((await executeTeamModelProbe({ ...request, action: 'start' }))?.phase, 'running');
  const journal = store.read(request.commandId)!;
  assert.equal(factories, 1); assert.equal(runs, 1);
  await executeTeamModelProbe({ ...request, action: 'start' });
  assert.equal(factories, 1); assert.equal(runs, 1); assert.deepEqual(store.read(request.commandId), journal);
  assert.equal(JSON.stringify(journal).includes('processOrigin'), false);
  assert.equal(JSON.stringify(journal).includes('runtimeSourceOrigin'), false);
  assert.equal((await executeTeamModelProbe({ ...request, action: 'cancel' }))?.phase, 'cancelled');
  assert.equal(closes, 1);
  await probes.close();
  await f.sources!.publish('TEST-saved-source-B');
  assert.equal(captured.isCurrent(), false); assert.equal(draft.isCurrent(), false);
  assert.deepEqual(captured.launcherSource.selection, selection);
  assert.deepEqual(draft.launcherSource.selection, selection);
  assert.deepEqual(origin, originalOrigin);
  assert.deepEqual(f.owner.runtimeCaptures('TEST-human'), []);
});

test('never-captured saved/imported lead and Alice resolve explicit private recipes without any product/runtime writes', async (t) => {
  const f = await fixture(t),
    before = files(f.root),
    state = readFileSync(join(f.root, 'teams/test-imported/.host-owner/state.json'));
  const first = (await f.view());
  assert.equal(first.source.sourceId.startsWith('saved-model-'), true);
  assert.deepEqual((await f.view()), first);
  assert.deepEqual(
    first.members.map((row) => row.selected.model),
    ['TEST-lead-model', 'TEST-alice-model']
  );
  assert.deepEqual(
    first.members.map((row) => row.selected.effort),
    ['low', 'high']
  );
  assert.equal('launch' in first, false);
  for (const member of first.members) {
    const captured = await f.runtime.captureLaunchModelProbe(
      'TEST-imported-team',
      (await f.selection(member.memberId)),
      'read'
    );
    assert.equal(captured.profile?.accountBinding, 'TEST-private-account');
    assert.equal(captured.profile?.environment.TEST_PRIVATE, 'TEST-secret');
    assert.equal(captured.isCurrent(), true);
  }
  assert.deepEqual(files(f.root), before);
  assert.deepEqual(readFileSync(join(f.root, 'teams/test-imported/.host-owner/state.json')), state);
  assert.deepEqual(f.owner.runtimeCaptures('TEST-human'), []);
});

test('missing/ambiguous templates, changed source and stale owner refuse without authorizing a new launch', async (t) => {
  const f = await fixture(t),
    selection = (await f.selection()),
    captured = await f.runtime.captureLaunchModelProbe('TEST-imported-team', selection, 'start');
  f.profile.runtime!.providerTemplates![0]!.accountBinding = 'TEST-replaced-account';
  assert.equal(captured.isCurrent(), false);
  await f.prepareTemplates();
  await assert.rejects(() => f.runtime.captureLaunchModelProbe('TEST-imported-team', selection, 'start'), {
    reason: 'saved-model-source',
  });
  f.profile.runtime!.providerTemplates!.push(
    structuredClone(f.profile.runtime!.providerTemplates![0]!)
  );
  await assert.rejects(f.view, { reason: 'runtime-template-ambiguous' });
  f.profile.runtime!.providerTemplates = [];
  await assert.rejects(f.view, { reason: 'runtime-recipe-unconfigured' });
  f.stale();
  await assert.rejects(f.view);
  assert.deepEqual(f.owner.runtimeCaptures('TEST-human'), []);
});

function selectProvider(f: Awaited<ReturnType<typeof fixture>>, provider: 'claude' | 'codex' | 'opencode') {
  if (provider === 'claude') return;
  const {
    nativeTools: _tools,
    autoAllowedTools: _allowed,
    ...base
  } = f.profile.runtime!.providerTemplates![0]! as Extract<
    NonNullable<TeamHostProfile['runtime']>['members'][number],
    { provider: 'claude' }
  >;
  f.profile.runtime!.providerTemplates = [
    runtimeMemberProfileSchema.parse({
      ...base,
      provider,
      accountBinding: `TEST-${provider}-account`,
      ...(provider === 'codex'
        ? {
            protocolRevision: '0.162.0',
            environment: { HOME: f.root, CODEX_HOME: f.root },
            nativeOptions: {
              approvalPolicy: 'never',
              sandbox: 'read-only',
              modelProvider: 'TEST-local',
            },
          }
        : {
            protocolRevision: '1.19.4',
            mcpPolicyPlugin: testPolicyPlugin(f.root),
            endpoint: 'http://127.0.0.1:19181',
            environment: {
              HOME: f.root,
              XDG_CONFIG_HOME: f.root,
              XDG_DATA_HOME: f.root,
              XDG_CACHE_HOME: f.root,
            },
            nativeOptions: { providerId: 'TEST-local', agent: 'build' },
          }),
    }),
  ];
  const roster = f.team.connection.readRoster();
  f.team.connection.replaceRoster({
    commandId: `TEST-${provider}-settings`,
    expectedRevision: roster.revision,
    savedSettings: {
      cwd: f.root,
      providerId: provider,
      model: 'TEST-model',
      syncModelsWithLead: false,
      limitContext: true,
    },
    members: [{ name: 'alice', providerId: provider, model: 'TEST-alice-model' }],
  });
}

test('initial saved source retains exact removal receipt metadata and legacy removed members', async (t) => {
  const f = await fixture(t);
  const receipt = f.team.connection.replaceRoster({
    commandId: 'TEST-remove-with-original-receipt',
    expectedRevision: f.team.connection.readRoster().revision,
    members: [{ name: 'bob' }],
  });
  const statePath = join(f.root, 'teams/test-imported/.host-owner/state.json');
  const original = readFileSync(statePath);
  const state = JSON.parse(original.toString('utf8')) as OwnerState;
  assert.ok(state.removedMembers);
  assert.equal(state.removedMembers.length, 1);
  assert.equal(state.removedMembers[0]!.removalCommandId, receipt.commandId);
  assert.equal(state.removedMembers[0]!.removalRevision, receipt.revision);
  assert.equal((await f.view()).source.rosterRevision, receipt.revision);
  const controls: { label: string; mutate(state: OwnerState): void; error?: { name: string } }[] = [
    { label: 'command without revision', mutate: (s) => { delete s.removedMembers![0]!.removalRevision; } },
    { label: 'revision without command', mutate: (s) => { delete s.removedMembers![0]!.removalCommandId; } },
    { label: 'foreign command', mutate: (s) => { s.removedMembers![0]!.removalCommandId = 'TEST-foreign'; } },
    { label: 'foreign revision', mutate: (s) => { s.removedMembers![0]!.removalRevision = runtimeDigest('TEST-foreign'); } },
    { label: 'malformed command', mutate: (s) => { s.removedMembers![0]!.removalCommandId = 'TEST\0invalid'; } },
    { label: 'malformed revision', mutate: (s) => { s.removedMembers![0]!.removalRevision = 'TEST-invalid'; } },
    { label: 'duplicate original receipt', mutate: (s) => { s.rosterCommands!.push(structuredClone(s.rosterCommands![0]!)); } },
    { label: 'unknown member metadata', mutate: (s) => { Object.assign(s.removedMembers![0]!, { TEST_unknown: true }); },
      error: { name: 'ZodError' } },
  ];
  try {
    for (const control of controls) {
      const changed = structuredClone(state);
      control.mutate(changed);
      writeFileSync(statePath, JSON.stringify(changed));
      await assert.rejects(() => f.view(), control.error ?? { code: 'hold' }, control.label);
    }
    const legacy = structuredClone(state);
    delete legacy.removedMembers![0]!.removalCommandId;
    delete legacy.removedMembers![0]!.removalRevision;
    writeFileSync(statePath, JSON.stringify(legacy));
    assert.equal((await f.view()).source.rosterRevision, receipt.revision);
  } finally {
    writeFileSync(statePath, original);
  }
  assert.equal((await f.view()).source.rosterRevision, receipt.revision);
});

for (const provider of ['claude', 'codex', 'opencode'] as const)
  for (const change of ['roster', 'revoke', 'recipe'] as const)
    test(`existing probe journal retains original intents and exact ${provider} cleanup after ${change} without native Team allocation`, async (t) => {
      // Keep the original 1s lease and its timer on the same controlled clock across KDF awaits.
      t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
      const f = await fixture(t);
      selectProvider(f, provider);
      await f.prepareTemplates();
      const payload = await f.selection('alice');
      if (provider === 'opencode') payload.model = `TEST-local/${payload.model}`;
      const store = new FileManagementCommandStore(f.root);
      let runs = 0,
        closes = 0,
        finish!: (ok: boolean) => void;
      const prepare: ModelProbePreparation = () => ({
            timeoutMs: 1000,
            run: () => {
              runs++;
              return new Promise<boolean>((resolve) => {
                finish = resolve;
              });
            },
            close: async () => {
              closes++;
              return true;
            },
          });
      const make = () =>
        new ModelProbeOwner({
          store,
          fence: new ManagementResourceFence(store.list()),
          assertWriter: () => {},
          select: (profileId, configRevision) => f.targets.forSelection(profileId, configRevision).target,
          prepare,
        });
      const probes = make(),
        management = controlledProbeManagement(f, probes, runtimeDigest('TEST-private-account'), () => prepare);
      const request = {
        runtime: f.runtime,
        management,
        teamId: 'TEST-imported-team',
        commandId: 'TEST-original-probe',
        payload,
      };
      assert.equal(await executeTeamModelProbe({ ...request, action: 'read' }), null);
      assert.equal(runs, 0);
      assert.equal(
        (await executeTeamModelProbe({ ...request, action: 'start' }))?.phase,
        'running'
      );
      assert.equal(runs, 1);
      const first = store.read(request.commandId);
      await executeTeamModelProbe({ ...request, action: 'start' });
      assert.equal(runs, 1);
      if (provider === 'opencode') {
        const original = store.read(request.commandId);
        assert.equal(original?.kind, 'model.probe');
        if (original?.kind !== 'model.probe') assert.fail('expected original TEST probe');
        assert.equal(original.readinessScope?.teamBindingDigest, runtimeDigest(f.team.definition.binding));
        assert.equal(original.readinessScope?.selectionDigest, runtimeDigest(payload));
        assert.deepEqual(original.readinessScope?.destinationKeys,
          [runtimeDigest({ launchId: payload.launchId, memberId: payload.memberId })]);
        assert.equal(first?.kind, 'model.probe');
        if (first?.kind !== 'model.probe') assert.fail('expected first TEST probe');
        assert.equal(original.readinessScope?.cutoff, first.readinessScope?.cutoff,
          'same-ID replay retains the first cutoff');
        assert.ok(original.expiresAt <= original.readinessScope!.cutoff);
        await probes.cancelTeamPreparations(runtimeDigest({ ...f.team.definition.binding, teamId: 'TEST-other-team' }));
        assert.equal(closes, 0, 'cleanup cannot select another Team by member name');
      }
      if (change === 'roster') {
        const roster = f.team.connection.readRoster();
        f.team.connection.replaceRoster({
          commandId: 'TEST-edited-roster',
          expectedRevision: roster.revision,
          members: [{ name: 'bob' }],
        });
      } else if (change === 'revoke') f.team.connection.revoke('TEST-human');
      else f.profile.runtime!.providerTemplates![0]!.accountBinding = 'TEST-replaced-account';
      const denied = change === 'revoke' ? { code: 'forbidden' }
        : change === 'recipe' ? { code: 'hold', reason: 'TEST-template-original-changed' }
        : { code: 'conflict', reason: 'saved-model-source' };
      await assert.rejects(() => executeTeamModelProbe({ ...request, action: 'read' }), denied);
      await assert.rejects(
        () =>
          executeTeamModelProbe({
            ...request,
            commandId: 'TEST-new-attempt',
            action: 'start',
          }),
        // Once observed, the original template proof retains its refusal for every later attempt.
        change === 'recipe' ? { code: 'hold', reason: 'runtime-template-original' } : denied
      );
      await assert.rejects(
        () =>
          executeTeamModelProbe({
            ...request,
            commandId: 'TEST-not-original',
            action: 'cancel',
          }),
        { code: 'conflict' }
      );
      const wrong = { ...payload, memberId: 'team-lead' };
      await assert.rejects(
        () =>
          executeTeamModelProbe({
            ...request,
            payload: wrong,
            action: 'cancel',
          }),
        { code: 'conflict' }
      );
      assert.equal(closes, 0);
      assert.equal(
        (await executeTeamModelProbe({ ...request, action: 'cancel' }))?.phase,
        'cancelled'
      );
      finish(true);
      assert.equal(
        (await executeTeamModelProbe({ ...request, action: 'cancel' }))?.phase,
        'cancelled'
      );
      assert.equal(closes, 1);
      assert.equal(runs, 1);
      if (provider === 'opencode') {
        probes.seal();
        await probes.cancelTeamPreparations(runtimeDigest(f.team.definition.binding));
        const retired = store.read(request.commandId);
        assert.equal(retired?.kind, 'model.probe');
        if (retired?.kind !== 'model.probe') assert.fail('expected retained TEST probe');
        assert.equal(retired.readinessRetired, true, 'original cleanup survives seal and grant/source changes');
        assert.equal(retired.resourceHeld, false);
        assert.equal(retired.ok, false, 'late positive completion cannot revive retired evidence');
        assert.equal(closes, 1);
      }
      if (change === 'revoke') await assert.rejects(f.view, { code: 'forbidden' });
      else assert.deepEqual(f.owner.runtimeCaptures('TEST-human'), []);
      const cold = make();
      const original = Array.from(store.list())[0]!;
      assert.equal(
        cold.read({
          commandId: original.commandId,
          profileId: original.profileId,
          configRevision: original.configRevision,
        })?.phase,
        'cancelled'
      );
      if (provider === 'opencode' && change === 'roster') await assertRetainedProductRosterTransfer(t);
    });

test('operator grant revocation invalidates saved source evidence even when the roster and template remain identical', async (t) => {
  const f = await fixture(t),
    captured = await f.runtime.captureLaunchModelProbe('TEST-imported-team', (await f.selection()), 'start');
  assert.equal(captured.isCurrent(), true);
  f.team.connection.revoke('TEST-human');
  assert.equal(captured.isCurrent(), false);
  await assert.rejects(f.view, { code: 'forbidden' });
});

test('Team probe read rejects completed evidence after physical config-directory replacement while exact contextual cleanup remains addressable', observeSavedProbeCost('config-replacement', async (t) => {
  // These synthetic readers validate provenance, not filesystem throughput within the unchanged 1s lease.
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  const f = await fixture(t),
    captured = await f.runtime.captureLaunchModelProbe('TEST-imported-team', (await f.selection()), 'read');
  assert.ok(captured.profile);
  assert.equal(captured.profile.provider, 'claude');
  if (captured.profile.provider !== 'claude') assert.fail('TEST-Claude-profile');
  const home = join(f.root, 'TEST-home'),
    config = join(f.root, 'TEST-config');
  mkdirSync(home);
  mkdirSync(config);
  const profile = {
    ...captured.profile,
    environment: {
      ...captured.profile.environment,
      HOME: home,
      PATH: f.root,
      CLAUDE_CONFIG_DIR: config,
    },
  };
  const claude = new ClaudeManagementCoordinator([profile], () => {}, f.targets);
  const preparedTarget = await claude.prepareTarget(profile, () => {});
  const store = new FileManagementCommandStore(f.root);
  let runs = 0;
  const probes = new ModelProbeOwner({
    store,
    fence: new ManagementResourceFence(store.list()),
    assertWriter: () => {},
    select: (id, revision) => claude.target(id, revision),
    prepare: () => ({
      timeoutMs: 1000,
      run: async () => {
        runs++;
        return true;
      },
      close: async () => true,
    }),
  });
  const identity = {
    commandId: 'TEST-physical-target-probe',
    profileId: profile.profileId,
    configRevision: profile.configRevision,
  };
  probes.start({
    ...identity,
    providerId: 'anthropic',
    modelId: 'TEST-model',
    context: captured.context,
  });
  for (let attempts = 0; attempts < 20 && probes.read(identity)?.phase === 'running'; attempts++)
    await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(probes.readCurrent(identity)?.ok, true);
  const originalProbe = store.read(identity.commandId);
  assert.ok(originalProbe);
  const isHeld = (error: unknown) => error instanceof ManagementCommandError && error.code === 'held';
  renameSync(config, `${config}-original`);
  mkdirSync(config);
  // The retained protected target refuses physical replacement before the saved/current comparison.
  assert.throws(() => probes.readCurrent(identity), isHeld);
  assert.equal(
    (await probes.cancelContextual(identity.commandId, captured.context)).phase,
    'completed'
  );
  assert.deepEqual(store.read(identity.commandId), originalProbe);
  rmSync(config, { recursive: true });
  renameSync(`${config}-original`, config);
  assert.throws(() => preparedTarget.assertCurrent(), isHeld);
  assert.throws(() => probes.readCurrent(identity), isHeld);
  assert.deepEqual(store.read(identity.commandId), originalProbe);
  assert.equal(
    (await probes.cancelContextual(identity.commandId, captured.context)).phase,
    'completed'
  );
  assert.equal(runs, 1);

  // Real source/record/launch readers with an explicitly synthetic native issuer, not native qualification.
  for (const mode of ['native', 'local', 'initial', 'settings', 'missing', 'copied', 'foreign', 'unclean', 'late'] as const) {
    const own = await fixture(t), providerId = 'test-local', modelId = 'TEST-model';
    const home = join(own.root, 'file-home'), data = join(own.root, 'file-data');
    mkdirSync(home); mkdirSync(data);
    const file = join(own.root, 'TEST-selected.key'), config = join(own.root, 'opencode.json');
    writeFileSync(file, 'TEST-original-private-key', { mode: 0o600 });
    writeFileSync(config, JSON.stringify({ provider: { [providerId]: { npm: '@ai-sdk/openai-compatible',
      options: { baseURL: 'http://127.0.0.1:9/v1', apiKey: '{file:TEST-selected.key}' },
      models: { [modelId]: { name: 'TEST-model' } } } } }), { mode: 0o600 });
    const member = runtimeMemberProfileSchema.parse({ provider: 'opencode', nativeGeneration: 'v2',
      protocolRevision: '2.1.4', teamId: own.team.definition.binding.teamId, memberId: 'team-lead',
      principalId: 'TEST-agent', sessionId: 'TEST-file-session', generation: 1,
      configRevision: 'TEST-file-config', accountBinding: 'TEST-file-account', model: modelId, cwd: own.root,
      executable: { path: join(own.root, 'TEST-bun'), sha256: 'a'.repeat(64) }, endpoint: 'http://127.0.0.1:9',
      environment: { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, XDG_DATA_HOME: data, XDG_CACHE_HOME: home },
      embedded: { directory: join(own.root, 'engine'), manifestSha256: 'b'.repeat(64), version: '2.1.4',
        platform: process.platform, arch: process.arch, externalDirectory: 'deny' },
      nativeOptions: { providerId, agent: 'build' },
      limits: { queuedInputs: 1, inputBytes: 4096, outputBytes: 8192, outputEvents: 128,
        pendingInteractions: 1, timeoutMs: 1000 },
    });
    assert.equal(member.provider, 'opencode'); if (member.provider !== 'opencode') assert.fail();
    const configurationIdentity = own.captureFingerprintIdentity();
    member.embedded!.configurationSource = (await PreparedOpenCodeConfigurationSource.fresh(member,
      configurationIdentity.value.fingerprintKdf, () => { configurationIdentity.assertCurrent(); return true; },
      () => configurationIdentity.assertCurrent())).reference;
    const management = await teamModelProbeProfile(member, own.captureFingerprintIdentity(), () => {});
    assert.equal(management.provider, 'opencode'); if (management.provider !== 'opencode') assert.fail();
    const request = { commandId: 'TEST-file-' + mode, profileId: management.profileId,
      configRevision: management.configRevision, providerId,
      modelId, context: runtimeDigest({ mode }) };
    const initialProfile = mode === 'initial' ? structuredClone(own.profile) : undefined;
    if (initialProfile) {
      const team = initialProfile.teams[0]!;
      team.scope.runId = 'TEST-file-run';
      team.members.find(row => row.memberId === member.memberId)!.delivery = {
        ...team.binding, runId: team.scope.runId, memberId: member.memberId, generation: '1' };
      team.grants.push({ principalId: member.principalId, memberName: 'team-lead', permissions: ['read'] });
      initialProfile.management = [management]; initialProfile.runtime!.members = [member];
      initialProfile.runtime!.initialModelAdmissions = [await captureInitialRuntimeModelAdmission(initialProfile, {
        method: 'runtime.open', teamId: member.teamId, commandId: 'TEST-initial-file-open', payload: { memberId: member.memberId },
        prepared: [{ memberId: member.memberId, commandId: request.commandId, profileId: request.profileId,
          configRevision: request.configRevision, context: request.context }],
      })];
    }
    const originalInitialProfile = initialProfile && structuredClone(initialProfile);
    const assertInitialParent = () => {
      if (!initialProfile || !originalInitialProfile || !managementValuesEqual(initialProfile, originalInitialProfile))
        throw new ManagementCommandError('held');
    };
    const preparedTarget = await own.targets.prepare(management, () => {
      const stat = lstatSync(own.root);
      return { resourceId: runtimeDigest({ account: management.accountBinding, mode }),
        directories: { root: own.root, dev: stat.dev, ino: stat.ino } };
    }, () => own.captureFingerprintIdentity().assertCurrent(), () => {});
    const target = preparedTarget.target;
    let preparedAccount = await prepareOpenCodeProbeAccount({
      profile: management, input: request, target: preparedTarget,
      isCurrent: () => true, assertOperationOriginal: () => {},
    });
    const deferred = preparedAccount.configuration?.selectedFile; assert.ok(deferred);
    let completedAccount: PreparedOpenCodeAccount | undefined;
    const recordStore = new FileManagementCommandStore(own.root);
    let closed = false, nativeCalls = 0, witnessReads = 0;
    let complete!: (ok: boolean) => void;
    const nativeReady = Promise.withResolvers<void>();
    let accepted: AcceptedOpenCodeV2FileKey | undefined;
    const evidence = (): NativeLocalReadinessEvidence => ({ schemaVersion: 1, ordinary: 'confirmed',
      coordination: 'not-applicable', decision: 'allow', reasons: ['not-applicable'],
      routeDigest: 'a'.repeat(64), configurationDigest: 'b'.repeat(64),
      // Missing/foreign witness cases intentionally supply unqualified synthetic native evidence.
      accountDigest: completedAccount?.digest ?? 'c'.repeat(64),
      metadata: { provider: 'custom', tools: null, modelListed: null, contextTokens: null,
        parameterCount: null, configuredContextTokens: null, trainedContextTokens: null, contextSource: 'unknown' } });
    const ownerOptions = { store: recordStore, fence: new ManagementResourceFence(recordStore.list()),
      assertWriter() {}, select: () => target,
      readinessOriginCurrent: (origin: LocalModelReadinessOrigin, _input: Parameters<ModelProbePreparation>[0],
        current?: () => boolean, proof?: PreparedOpenCodeReadinessOrigin) =>
        captureOpenCodeReadinessOrigin(origin, management, providerId, current ?? (() => true), proof).isCurrent(),
      prepare: (_input: Parameters<ModelProbePreparation>[0], isCurrent: () => boolean) => ({ timeoutMs: 1000,
        run: async () => {
          try {
          nativeCalls++;
          if (mode !== 'missing') {
            const descriptor = deferred.descriptor, selected = mode === 'foreign'
              ? DeferredOpenCodeV2FileKey.capture({ ...descriptor, origin: {
                ...descriptor.origin, value: descriptor.rawKey }, providerId: 'test-foreign',
                environment: management.environment, isCurrent: () => true }) : deferred;
            const policy = { kind: 'protected' as const,
              key: { version: 1 as const, salt: '1'.repeat(32) }, files: { version: 1 as const, salt: '2'.repeat(32) } };
            const materializer = createOpenCodeV2FileMaterialization(selected.descriptor, () => {}, policy);
            const actual = selectedFilePaths(selected.descriptor).map(path => materializer.readFileString(path).trim()).join('');
            const nonce = 'c'.repeat(64), integrationId = selected.descriptor.providerId;
            const issuer = { nonce, pid: process.pid, integrationId,
              reference: openCodeV2SelectedSourceReference(selected.descriptor, nonce, integrationId, 'fresh') };
            const password = Buffer.alloc(32, 7).toString('base64url'), nativeRequest = { method: 'POST' as const, deadline: Date.now() + 1000 };
            await materializer.prepareIssue(actual, issuer, nativeRequest, password);
            accepted = AcceptedOpenCodeV2FileKey.accept(selected, materializer.issue(actual, issuer), issuer, () => true,
              { policy, password, request: nativeRequest });
            if (mode !== 'foreign') completedAccount = await preparedAccount.withFileKey(management, accepted, () => {
              if (!isCurrent()) throw new ManagementCommandError('held');
            });
          }
          return new Promise<boolean>(resolve => { complete = resolve; nativeReady.resolve(); });
          } catch (error) { nativeReady.reject(error); throw error; }
        },
        readiness: evidence,
        nativeFileKeyWitness: () => {
          assert.equal(closed, true, 'the original owner must close before reading proof'); witnessReads++;
          return mode === 'copied' ? { ...accepted } : accepted;
        },
        close: async () => { closed = true; return mode !== 'unclean'; },
      }) };
    const original = new ModelProbeOwner(ownerOptions);
    const manager = {
      probes: original, readinessTarget: () => target,
      captureFingerprintIdentity: own.captureFingerprintIdentity,
      prepareProfileTarget: async (selected: ProviderManagementProfile, assertOperation: () => void) => {
        assertOperation(); preparedTarget.assertMatches(selected); return preparedTarget;
      },
    };
    try {
      const admittedAt = Date.now(), cutoff = admittedAt + 1000;
      const scope = initialProfile ? await initialRuntimeModelProbeScope({ profile: initialProfile,
        admission: initialProfile.runtime!.initialModelAdmissions![0]!, member, cutoff, prepared: preparedTarget,
        assertParentCurrent: assertInitialParent, assertPreparationCurrent: assertInitialParent })
        : { schemaVersion: 1 as const, kind: mode === 'local' ? 'team' as const : 'native' as const,
        teamBindingDigest: runtimeDigest(own.team.definition.binding), actionDigest: runtimeDigest(request.commandId),
        selectionDigest: runtimeDigest({ providerId, modelId }), sourceRevision: 'TEST-source', rosterRevision: 'TEST-roster',
        mechanismDigest: preparedTarget.mechanismDigest, workspace: management.cwd, cutoff,
        destinationKeys: [runtimeDigest({ launchId: 'TEST-file-run', memberId: member.memberId })] };
      const reference = (path: string): ReadinessSourceReference => {
        const directories: unknown[] = []; let directory = parsePath(path).root;
        for (const part of ['', ...dirname(path).slice(directory.length).split(sep).filter(Boolean)]) {
          if (part) directory = join(directory, part);
          try { const stat = lstatSync(directory); directories.push([directory, stat.dev, stat.ino, stat.mode, stat.uid]); }
          catch (error) { if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error;
            return { path, root: own.root, present: false,
              digest: managementDigest({ path, root: own.root, directories, missing: directory }) }; }
        }
        try { const stat = lstatSync(path); return { path, root: own.root, present: true,
          digest: managementDigest({ path, root: own.root, directories,
            file: [stat.dev, stat.ino, stat.mode, stat.uid, stat.size, stat.mtimeMs, stat.ctimeMs, stat.nlink],
            bytes: createHash('sha256').update(readFileSync(path)).digest('hex') }) }; }
        catch (error) { if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error;
          return { path, root: own.root, present: false, digest: managementDigest({ path, root: own.root, directories, missing: path }) }; }
      };
      const owner = { ownerId: 'TEST-file-owner' }, selection = { providerId, modelId };
      const legacyOrigin: LocalModelReadinessOrigin = { schemaVersion: 1, kind: 'team', ownerDigest: managementDigest(owner),
        contextId: 'TEST-file-context', commandId: 'TEST-file-action', selectionDigest: managementDigest(selection),
        workspaces: [{ path: own.root, project: { selectedPath: config, invalid: false,
          sources: ['opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc']
            .map(name => reference(join(own.root, name))),
          providers: [{ providerId, baseUrl: 'http://127.0.0.1:9/v1', preset: 'custom', hasConfiguredApiKey: true }] },
          global: { notConsulted: 'project-precedence' } }], approval: { notConsulted: 'no-private-target' } };
      const origin = mode === 'local' ? await protectRetainedReadinessOrigin(legacyOrigin, () => {}) : legacyOrigin;
      if (mode === 'local') {
        preparedAccount = await prepareOpenCodeProbeAccount({ profile: management, input: request,
          target: preparedTarget, isCurrent: () => true, assertOperationOriginal() {}, capturedOrigin: origin });
        bindPreparedReadinessOrigin(ownerOptions.prepare, preparedAccount.readinessOrigin);
      }
      const preparation = mode === 'local' ? captureReadinessPreparation({ origin, remainingMs: 1000 }, {
        kind: 'team', owner, contextId: origin.contextId, commandId: origin.commandId, selection,
        workspaces: [own.root], targets: [{ workspace: own.root, providerId }], anchorCommandId: request.commandId,
        admittedAt, original: { present: false } }) : undefined;
      assert.equal(captureOpenCodeProbeAccount(management, request, () => true, undefined,
        preparation?.origin, undefined, preparedAccount), undefined, 'initial scope cannot claim a future effective manual key');
      if (mode === 'settings') original.start(request);
      else if (mode === 'initial') original.startNativeReadiness(request, () => true, scope);
      else original.startPrepared(request, () => true, preparation, scope);
      const admitted = original.readRetainedProbe(request.commandId, request.context);
      assert.equal(admitted.nativeFileKeyWitness, undefined);
      assert.equal(admitted.readinessScope?.accountDigest, undefined);
      await nativeReady.promise;
      if (mode === 'late') await original.cancelContextual(request.commandId, request.context);
      complete(true);
      await original.awaitPrepared(request.commandId, request.context);
      const saved = original.readRetainedProbe(request.commandId, request.context);
      assert.equal(saved.fingerprint, admitted.fingerprint);
      assert.deepEqual(saved.readinessScope, admitted.readinessScope, 'scope/cutoff never acquire a late placeholder digest');
      assert.equal(nativeCalls, 1);
      assert.equal(JSON.stringify(saved).includes('TEST-original-private-key'), false, 'record has only opaque native evidence');
      assert.equal(Object.hasOwn(original.read({ commandId: request.commandId, profileId: request.profileId,
        configRevision: request.configRevision })!, 'nativeFileKeyWitness'), false, 'public snapshot always omits private proof');
      if (['unclean', 'late', 'settings'].includes(mode)) {
        assert.equal(saved.phase, mode === 'unclean' ? 'held' : mode === 'late' ? 'cancelled' : 'completed');
        assert.equal(saved.resourceHeld, mode === 'unclean');
        assert.equal(saved.ok, mode === 'settings');
        assert.equal(witnessReads, 0);
        assert.equal(saved.nativeFileKeyWitness, undefined);
        assert.equal(storedModelProbeSchema.safeParse({ ...saved, nativeFileKeyWitness: accepted?.encoded }).success, false);
      } else if (mode === 'copied' || mode === 'foreign') {
        assert.equal(witnessReads, 1); assert.equal(saved.phase, 'held'); assert.equal(saved.ok, false);
        assert.equal(saved.nativeFileKeyWitness, undefined);
      } else if (mode === 'missing') {
        const historical = original.captureReadinessReference(request.commandId, request.context,
          () => ({ target, originCurrent: true }));
        assert.equal(historical.preparationDigest, managementDigest({ scope: saved.readinessScope, anchor: null, origin: null }),
          'omitting the new witness preserves the historical reference bytes');
        await assert.rejects(() => capturePreparedModelReference({ management: manager, profile: member,
          commandId: request.commandId, context: request.context, kind: 'native', isCurrent: () => true }), { code: 'held' });
      } else {
        assert.ok(saved.nativeFileKeyWitness); assert.equal(witnessReads, 1);
        const capture = () => capturePreparedModelReference({ management: manager, profile: member,
          commandId: request.commandId, context: request.context, ...(mode === 'native' ? { kind: 'native' as const } : {}),
          isCurrent: () => true });
        const prepared = await capture(), selected = prepared.reference;
        const source = PreparedModelReadinessSource.read(manager, member, saved);
        const account = captureOpenCodeProbeAccount(management, request, () => true, saved,
          undefined, prepared.fileKey, source.account); assert.ok(account);
        assert.equal(account.nativeCredentialScopeDigest, accepted?.scopeDigest);
        assert.equal(selected.preparationDigest, managementDigest({ scope: saved.readinessScope,
          anchor: saved.localModelReadinessPreparation ?? null, origin: saved.localModelReadinessOrigin ?? null,
          nativeFileKeyWitness: managementDigest(saved.nativeFileKeyWitness) }));
        const cold = new ModelProbeOwner({ ...ownerOptions, fence: new ManagementResourceFence(recordStore.list()),
          prepare: () => { throw Error('TEST cold account inspection cannot create another probe'); } });
        try { assert.deepEqual((await capturePreparedModelReference({ management: { ...manager, probes: cold }, profile: member,
          commandId: request.commandId, context: request.context, ...(mode === 'native' ? { kind: 'native' as const } : {}),
          isCurrent: () => true })).reference, selected); } finally { await cold.close(); }
        if (mode === 'native') for (const change of ['missing', 'replaced', 'held'] as const) {
          const reached = Promise.withResolvers<void>(), released = Promise.withResolvers<void>();
          const retained = AcceptedOpenCodeV2FileKey.retained;
          const barrier = t.mock.method(AcceptedOpenCodeV2FileKey, 'retained', async (...args: Parameters<typeof retained>) => {
            try {
              const proof = await retained(...args);
              reached.resolve(); await released.promise; return proof;
            } catch (error) { reached.reject(error); throw error; }
          });
          const pending = capture();
          const refused = assert.rejects(pending, error => error instanceof Error && 'code' in error &&
            (error.code === 'held' || error.code === 'conflict'));
          try {
            await reached.promise;
            if (change === 'missing') rmSync(join(own.root, 'management-commands', managementDigest(saved.commandId) + '.json'));
            else if (change === 'replaced') recordStore.write({ ...saved, fingerprint: 'f'.repeat(64) });
            else {
              const changed: StoredModelProbe = { ...saved, phase: 'held', ok: false, resourceHeld: true };
              delete changed.nativeFileKeyWitness; delete changed.readiness; recordStore.write(changed);
            }
            const changedBytes = files(join(own.root, 'management-commands'));
            released.resolve(); await refused;
            assert.deepEqual(files(join(own.root, 'management-commands')), changedBytes,
              'post-crypto refusal cannot repair a ' + change + ' original receipt');
            assert.equal(nativeCalls, 1, 'post-crypto original readback never creates another native probe');
          } finally { released.resolve(); barrier.mock.restore(); recordStore.write(saved); }
        }
        const binding = { backendId: own.team.definition.binding.backendId, teamId: member.teamId,
          runId: 'TEST-file-run', memberId: member.memberId, generation: '1' };
        const { entry, launch } = await readinessMemberOriginal({ fixture: own, profile: member, binding,
          rosterRevision: runtimeDigest(scope), hostIncarnation: 'TEST-file-host',
          ...(initialProfile ? { definition: initialProfile.teams[0]!, initial: true } : {}),
          open: async () => { throw Error('TEST no business allocation in account proof'); } });
        try {
          if (initialProfile) {
            const captured = captureInitialRuntimeMemberAdmission(initialProfile, entry, assertInitialParent); assert.ok(captured);
            entry.initialModelAdmission = captured;
            const admit = (actorDigest = runtimeDigest('TEST-actor')) => attachInitialRuntimeModelAdmission({ launch, entries: [entry], management: manager,
              captureReference: capturePreparedModelReference,
              method: 'runtime.open', teamId: member.teamId, commandId: 'TEST-initial-file-open',
              payload: { memberId: member.memberId }, actorDigest,
              hostIncarnation: 'TEST-file-host', assertCurrent() {} });
            for (const invalid of ['unscoped', 'foreign', 'expired', 'held'] as const) {
              const changed: StoredModelProbe = structuredClone(saved);
              if (invalid === 'unscoped') delete changed.readinessScope;
              else if (invalid === 'foreign') changed.readinessScope = { ...changed.readinessScope!, actionDigest: 'f'.repeat(64) };
              else if (invalid === 'expired') changed.expiresAt = Date.now() - 1;
              else {
                changed.phase = 'held'; changed.ok = false; changed.resourceHeld = true;
                delete changed.nativeFileKeyWitness; delete changed.readiness;
              }
              recordStore.write(changed);
              try { await assert.rejects(() => admit(), 'initial admission cannot adopt ' + invalid + ' proof'); }
              finally { recordStore.write(saved); }
              assert.equal(nativeCalls, 1, 'a refused retained receipt cannot create replacement preparation');
            }
            await admit();
            const attached = launch.readModelReadiness({ binding, configRevision: member.configRevision,
              ...readMemberProfilePairs(entry) });
            assert.deepEqual(attached.reference, selected);
            assert.equal(attached.consumer.cutoff, saved.expiresAt);
            assert.equal(attached.consumer.initialProfile, undefined, 'the original Linux proof remains a prepared arm');
            await admit();
            assert.deepEqual(launch.readModelReadiness({ binding, configRevision: member.configRevision,
              ...readMemberProfilePairs(entry) }), attached, 'same original pending attachment is a read-only replay');
            await assert.rejects(() => admit(runtimeDigest('TEST-another-actor')), { code: 'hold' },
              'another actor cannot replace the retained initial attempt with a new consumer');
            assert.equal(nativeCalls, 1, 'initial attachment replay and refusal never spend a second probe');
            assert.deepEqual(original.readRetainedProbe(request.commandId, request.context), saved,
              'the exact first context, scope, cutoff and clean receipt are never rewritten by allocation attachment');
          } else attachMemberModelReadiness({ launch, entry, reference: selected, commandId: 'TEST-consume',
            actorDigest: runtimeDigest('TEST-actor'), inputDigest: runtimeDigest(request), cutoff });
          const consumed = consumeMemberModelReadiness({ management: manager, launch, entry,
            ...(prepared.fileKey ? { fileKey: prepared.fileKey } : {}),
            hostIncarnation: 'TEST-file-host', assertCurrent() {} });
          assert.equal(consumed.kind, 'preparation'); assert.ok(consumed.assertReadinessCredential);
          let handoffs = 0;
          assert.throws(() => { consumed.assertReadinessCredential!('f'.repeat(64)); handoffs++; }, { code: 'held' });
          assert.equal(handoffs, 0, 'a later foreign native scope is refused before business handoff');
          consumed.assertReadinessCredential(account.nativeCredentialScopeDigest!);
          (await captureNativeRestartReadiness({ management: manager, launch, entry, cutoff, isCurrent: () => true })).assertCurrent();
          if (initialProfile) {
            assert.equal(saved.modelId, member.model,
              'the original native model is retained');
            for (const modelId of ['test-foreign/' + member.model, providerId + '/' + request.modelId]) {
              recordStore.write({ ...saved, modelId });
              try {
                // The exact native pair is rejected before retained file-proof verification.
                await assert.rejects(capture, { code: 'conflict' });
                await assert.rejects(() => captureNativeRestartReadiness({ management: manager, launch, entry,
                  cutoff, isCurrent: () => true }), { code: 'conflict' });
              } finally { recordStore.write(saved); }
            }
            assert.deepEqual(original.readRetainedProbe(request.commandId, request.context), saved,
              'model comparison never rewrites the original scoped receipt or native account witness');
          }
          writeFileSync(file, 'TEST-drifted-original-key', { mode: 0o600 });
          assert.equal(account.isCurrent(), false);
          assert.throws(consumed.assertCurrent);
          await assert.rejects(() => captureNativeRestartReadiness({ management: manager, launch, entry, cutoff, isCurrent: () => true }));
          assert.equal(nativeCalls, 1, 'post-close currentness never starts a replacement native owner');
        } finally { launch.seal(); }
      }
    } finally {
      if (mode === 'unclean') await assert.rejects(original.close(), { code: 'held' });
      else await original.close();
    }
  }
}));

for (const provider of ['codex', 'opencode'] as const)
  for (const destination of ['lead', 'new-member'] as const)
    test(`saved Launch draft ${provider}/${destination} selects only its explicit private recipe and retains original cancellation after template change`, async (t) => {
      const f = await fixture(t);
      const base = f.profile.runtime!.providerTemplates![0]!;
      const common = {
        teamId: base.teamId,
        memberId: base.memberId,
        principalId: base.principalId,
        sessionId: base.sessionId,
        generation: base.generation,
        configRevision: 'TEST-private-draft-recipe',
        model: 'TEST-private-default-model',
        accountBinding: `TEST-private-${provider}`,
        cwd: f.root,
        environment: base.environment,
        executable: base.executable,
        limits: base.limits,
      };
      const recipe = runtimeMemberProfileSchema.parse({
        ...common,
        provider,
        ...(provider === 'codex'
          ? {
              protocolRevision: '0.162.0',
              environment: { HOME: f.root, CODEX_HOME: f.root, PATH: '/TEST/no-bin' },
              nativeOptions: {
                approvalPolicy: 'never',
                sandbox: 'read-only',
                modelProvider: 'TEST-local',
              },
            }
          : {
              protocolRevision: '1.19.4',
              mcpPolicyPlugin: testPolicyPlugin(f.root),
              endpoint: 'http://127.0.0.1:19181',
              environment: {
                HOME: f.root,
                XDG_CONFIG_HOME: f.root,
                XDG_DATA_HOME: f.root,
                XDG_CACHE_HOME: f.root,
              },
              nativeOptions: { providerId: 'TEST-local', agent: 'build' },
            }),
      });
      f.profile.runtime!.providerTemplates!.push(recipe);
      await f.prepareTemplates();
      const original = (await f.selection());
      const payload: TeamModelProbeSelection = {
        launchId: original.launchId,
        rosterRevision: original.rosterRevision,
        memberId: destination === 'lead' ? original.memberId : 'draft:new-worker',
        model: '__provider_default__',
        draft: {
          providerId: provider,
          target:
            destination === 'lead' ? { kind: 'lead' } : { kind: 'member', name: 'new-worker' },
          workspace: f.root,
        },
      };
      const before = files(f.root);
      const captured = await f.runtime.captureLaunchModelProbe('TEST-imported-team', payload, 'start');
      assert.equal(captured.profile?.provider, provider);
      assert.equal(captured.profile?.accountBinding, `TEST-private-${provider}`);
      assert.equal(captured.model, 'TEST-private-default-model');
      assert.equal(captured.isCurrent(), true);
      assert.deepEqual(files(f.root), before);
      const store = new FileManagementCommandStore(f.root);
      let runs = 0,
        finish!: (ok: boolean) => void;
      const prepare: ModelProbePreparation = () => ({
          timeoutMs: 1000,
          run: () => {
            runs++;
            return new Promise<boolean>((done) => {
              finish = done;
            });
          },
          close: async () => true,
        });
      const probes = new ModelProbeOwner({
        store,
        fence: new ManagementResourceFence(store.list()),
        assertWriter: () => {},
        select: (profileId, configRevision) => f.targets.forSelection(profileId, configRevision).target,
        prepare,
      });
      const request = {
        runtime: f.runtime,
        management: controlledProbeManagement(f, probes, runtimeDigest(provider), () => prepare),
        teamId: 'TEST-imported-team',
        commandId: 'TEST-original-draft-check',
        payload,
      };
      await executeTeamModelProbe({ ...request, action: 'start' });
      recipe.accountBinding = 'TEST-replaced-private-account';
      assert.equal(captured.isCurrent(), false);
      finish(true);
      await new Promise<void>((done) => setImmediate(done));
      await assert.rejects(() => executeTeamModelProbe({ ...request, action: 'read' }), {
        code: 'hold', reason: 'runtime-template-original',
      });
      assert.equal((await executeTeamModelProbe({ ...request, action: 'cancel' }))?.ok, false);
      assert.equal(
        (await executeTeamModelProbe({ ...request, action: 'cancel' }))?.phase,
        'cancelled'
      );
      assert.equal(runs, 1);
      assert.deepEqual(f.owner.runtimeCaptures('TEST-human'), []);
      await probes.close();
    });

test('saved workspace projection distinguishes canonical inheritance from an explicit member cwd', async (t) => {
  const f = await fixture(t);
  assert.equal(
    (await f.view()).members.find((member) => member.memberId === 'team-lead')!.selected.workspaceInherited,
    true
  );
  assert.equal(
    (await f.view()).members.find((member) => member.memberId === 'alice')!.selected.workspaceInherited,
    true
  );
  const roster = f.team.connection.readRoster();
  f.team.connection.replaceRoster({
    commandId: 'TEST-explicit-workspace',
    expectedRevision: roster.revision,
    members: [{ name: 'alice', providerId: 'anthropic', cwd: f.root }],
  });
  assert.equal(
    (await f.view()).members.find((member) => member.memberId === 'alice')!.selected.workspaceInherited,
    false
  );
});

// A saved-only definition may await its project; the Launch dialog's project must complete
// the prospective source exactly, and a saved project must stay authoritative.
test('saved definition awaiting its project checks models only in the exact selected project', async (t) => {
  const f = await fixture(t, true, profile => { profile.teams[0]!.savedSettings!.cwd = ''; });
  await f.sources!.publish('TEST-awaiting-project-source');
  type View = {
    source: { sourceId: string; rosterRevision: string; projectPath?: string };
    members: {
      memberId: string;
      selected: { model: string; workspace: string; effort?: 'low' | 'high'; context: 'model-default' };
    }[];
  };
  const read = async (payload: unknown) => await f.runtime.executeLaunch(
    'TEST-imported-team', 'model.configuration.read', 'TEST-read', payload) as unknown as View;
  const probe = (input: TeamModelProbeSelection) =>
    f.runtime.captureLaunchModelProbe('TEST-imported-team', input, 'read');
  const before = files(f.root);
  await assert.rejects(() => read({}), { reason: 'saved-model-project' });
  await assert.rejects(() => read({ projectPath: 'TEST-relative-project' }));
  await assert.rejects(() => read({ projectPath: `${f.root}${sep}` }), 'only the canonical form is accepted');
  const view = await read({ projectPath: f.root });
  assert.equal(view.source.projectPath, f.root);
  assert.deepEqual(view.members.map((row) => row.selected.workspace), [f.root, f.root]);
  assert.deepEqual(await read({ projectPath: f.root }), view);
  const other = join(f.root, 'TEST-other-project');
  mkdirSync(other);
  const elsewhere = await read({ projectPath: other });
  assert.notEqual(elsewhere.source.sourceId, view.source.sourceId, 'a project is part of the source');
  const lead = view.members.find((row) => row.memberId === 'team-lead')!.selected;
  const input: TeamModelProbeSelection = {
    launchId: view.source.sourceId, rosterRevision: view.source.rosterRevision,
    projectPath: f.root, memberId: 'team-lead', model: lead.model, effort: lead.effort!,
    context: lead.context,
  };
  const captured = await probe(input);
  assert.ok(captured.profile && 'launcherSource' in captured && captured.launcherSource);
  assert.equal(captured.profile.cwd, f.root);
  assert.equal(captured.launcherSource.selection?.projectPath, f.root, 'the source is the selected project one');
  assert.equal(captured.isCurrent(), true);
  await assert.rejects(() => probe({ ...input, projectPath: other }), { reason: 'saved-model-source' });
  const { projectPath: _projectPath, ...unnamed } = input;
  await assert.rejects(() => probe(unnamed), { reason: 'saved-model-project' });
  assert.deepEqual(files(f.root), before, 'reads and probe preparation never persist the selected project');
  const roster = f.team.connection.readRoster();
  f.team.connection.replaceRoster({
    commandId: 'TEST-project-saved', expectedRevision: roster.revision,
    savedSettings: { ...roster.savedSettings!, cwd: f.root },
    members: [{ name: 'alice', ...roster.members.find((row) => row.name === 'alice')!.settings }],
  });
  const saved = await read({ projectPath: other });
  assert.equal(saved.source.projectPath, undefined, 'a saved project is not replaced by the selection');
  assert.deepEqual(saved.members.map((row) => row.selected.workspace), [f.root, f.root]);
  await assert.rejects(() => probe({ ...input, launchId: saved.source.sourceId,
    rosterRevision: saved.source.rosterRevision }), { reason: 'saved-model-source' });
  assert.deepEqual(f.owner.runtimeCaptures('TEST-human'), []);
});

for (const provider of ['codex', 'opencode'] as const)
  test(`${provider} model preflight preserves private default native options and binds explicit effort without rewriting the source`, async (t) => {
    const f = await fixture(t);
    selectProvider(f, provider);
    const template = f.profile.runtime!.providerTemplates![0]!;
    if (template.provider === 'codex') {
      template.nativeOptions.reasoningEffort = 'minimal';
      template.nativeOptions.fastMode = true;
    } else if (template.provider === 'opencode') {
      template.nativeOptions.variant = 'high';
      template.nativeOptions.toolApprovalMode = 'manual';
    }
    await f.prepareTemplates();
    const before = structuredClone(template);
    const selected = (await f.selection());
    const original = await f.runtime.captureLaunchModelProbe('TEST-imported-team', selected, 'start');
    assert.equal(original.profile?.provider, provider);
    if (original.profile?.provider === 'codex') {
      assert.equal(original.profile.reasoningEffort, 'minimal');
      assert.equal(original.profile.fastMode, true);
    }
    if (original.profile?.provider === 'opencode') assert.equal(original.profile.variant, 'high');
    const changed = await f.runtime.captureLaunchModelProbe(
      'TEST-imported-team',
      { ...selected, effort: provider === 'codex' ? 'ultra' : 'low' },
      'start'
    );
    assert.notEqual(changed.profile?.configRevision, original.profile?.configRevision);
    if (changed.profile?.provider === 'codex') {
      assert.equal(changed.profile.reasoningEffort, 'ultra');
      assert.equal(changed.profile.fastMode, true);
    }
    if (changed.profile?.provider === 'opencode') assert.equal(changed.profile.variant, 'low');
    assert.deepEqual(template, before);
    assert.deepEqual(f.owner.runtimeCaptures('TEST-human'), []);
    if (template.provider === 'codex') template.nativeOptions.fastMode = false;
    else if (template.provider === 'opencode') template.nativeOptions.variant = 'medium';
    assert.equal(original.isCurrent(), false);
    assert.equal(changed.isCurrent(), false);
  });

for (const provider of ['claude', 'codex', 'opencode'] as const)
  for (const defaultEffort of ['low', undefined] as const)
    test(`${provider} explicit UI Default ${String(defaultEffort)} resets only model/effort from the same private recipe while absent choices retain captured values`, async (t) => {
      const f = await fixture(t);
      selectProvider(f, provider);
      const template = f.profile.runtime!.providerTemplates![0]!;
      if (template.provider === 'claude')
        template.nativeOptions = {
          ...(defaultEffort === undefined ? {} : { effort: defaultEffort }),
          fastMode: false,
        };
      else if (template.provider === 'codex') {
        if (defaultEffort !== undefined) template.nativeOptions.reasoningEffort = defaultEffort;
        else delete template.nativeOptions.reasoningEffort;
        template.nativeOptions.fastMode = false;
      } else if (defaultEffort !== undefined) template.nativeOptions.variant = defaultEffort;
      else delete template.nativeOptions.variant;
      const roster = f.team.connection.readRoster();
      f.team.connection.replaceRoster({
        commandId: 'TEST-saved-app-overrides',
        expectedRevision: roster.revision,
        savedSettings: {
          ...roster.savedSettings,
          cwd: f.root,
          providerId: provider === 'claude' ? 'anthropic' : provider,
          model: 'TEST-saved-app-model',
          effort: 'high',
          ...(provider === 'opencode' ? {} : { fastMode: 'on' }),
          syncModelsWithLead: false,
          limitContext: true,
        },
        members: roster.members
          .filter((member) => member.role === 'member')
          .map((member) => ({ name: member.name })),
      });
      await f.prepareTemplates();
      const selected = (await f.selection());
      const retained = await f.runtime.captureLaunchModelProbe('TEST-imported-team', selected, 'start');
      assert.equal(retained.model, 'TEST-saved-app-model');
      assert.equal(retained.effort, 'high');
      const { effort: _savedEffort, ...withoutEffort } = selected;
      const explicitDefault: TeamModelProbeSelection = {
        ...withoutEffort,
        model: '__provider_default__',
        draft: {
          providerId: provider === 'claude' ? 'anthropic' : provider,
          target: { kind: 'lead' },
          workspace: f.root,
        },
      };
      const fresh = await f.runtime.captureLaunchModelProbe(
        'TEST-imported-team',
        explicitDefault,
        'start'
      );
      assert.equal(fresh.model, template.model);
      assert.equal(fresh.effort, defaultEffort);
      assert.equal(fresh.profile?.accountBinding, retained.profile?.accountBinding);
      if (fresh.profile?.provider === 'codex') assert.equal(fresh.profile.fastMode, true);
      assert.equal(fresh.isCurrent(), true);
      const saved = structuredClone(template);
      saved.accountBinding = 'TEST-foreign-account';
      assert.throws(
        () =>
          resolveTeamModelProbeRecipe({
            runtime: f.profile.runtime, templates: f.captureTemplates(),
            team: f.team,
            input: explicitDefault,
            saved,
          }),
        { reason: 'probe-default-recipe' }
      );
      assert.deepEqual(f.owner.runtimeCaptures('TEST-human'), []);
    });

test('V1 saved Default rebases only its proven limit overlay and resets the native provider/model pair', async (t) => {
  const f = await fixture(t);
  selectProvider(f, 'opencode');
  const template = f.profile.runtime!.providerTemplates![0]!;
  assert(template.provider === 'opencode');
  template.model = 'default';
  template.managedPreferences = { defaultModelId: 'TEST-local/default', modelLimitOverrides: {
    'TEST-local/default': { contextTokens: 32000, outputTokens: 1000 },
    'TEST-other/chosen': { contextTokens: 64000, outputTokens: 2000 },
  } };
  template.environment.OPENCODE_CONFIG_CONTENT = JSON.stringify({ enabled_providers: ['TEST-local'], provider: {
    'TEST-local': { models: { default: { limit: { context: 9000, output: 90 } } } },
    'TEST-other': { models: { chosen: { limit: { context: 8000, output: 80 } } } },
  }, testUnrelated: 'TEST-preserved' });
  const roster = f.team.connection.readRoster();
  f.team.connection.replaceRoster({
    commandId: 'TEST-qualified-nondefault', expectedRevision: roster.revision,
    savedSettings: { ...roster.savedSettings, cwd: f.root, providerId: 'opencode',
      model: 'TEST-other/chosen', syncModelsWithLead: false, limitContext: true },
    members: roster.members.filter(row => row.role === 'member').map(row => ({ name: row.name })),
  });
  await f.prepareTemplates();
  const input = (await f.selection());
  const original = await f.runtime.captureLaunchModelProbe('TEST-imported-team', input, 'start');
  assert.ok(original.profile);
  assert.equal(original.model, 'chosen');
  assert.equal(original.providerId, 'TEST-other');
  const originalConfig = JSON.parse(original.profile!.environment.OPENCODE_CONFIG_CONTENT!);
  assert.deepEqual(originalConfig.enabled_providers, ['TEST-local', 'TEST-other']);
  assert.deepEqual(originalConfig.provider['TEST-other'].models.chosen.limit, { context: 64000, output: 2000 });
  const { effort: _effort, ...withoutEffort } = input;
  const fresh = await f.runtime.captureLaunchModelProbe('TEST-imported-team', {
    ...withoutEffort, model: '__provider_default__',
    draft: { providerId: 'opencode', target: { kind: 'lead' }, workspace: f.root },
  }, 'start');
  assert.ok(fresh.profile);
  assert.equal(fresh.model, 'default');
  assert.equal(fresh.providerId, 'TEST-local');
  const config = JSON.parse(fresh.profile!.environment.OPENCODE_CONFIG_CONTENT!);
  assert.deepEqual(config.enabled_providers, ['TEST-local']);
  assert.deepEqual(config.provider['TEST-local'].models.default.limit, { context: 32000, output: 1000 });
  assert.deepEqual(config.provider['TEST-other'].models.chosen.limit, { context: 8000, output: 80 });
  assert.equal(config.testUnrelated, 'TEST-preserved');
  assert.equal(fresh.profile?.accountBinding, original.profile?.accountBinding);
  assert.equal(fresh.isCurrent(), true);
  assert.equal(original.isCurrent(), true);
  assert.deepEqual(f.owner.runtimeCaptures('TEST-human'), [], 'inspection does not allocate a Team');
  template.environment.TEST_UNRELATED_CHANGE = 'TEST-new-private-value';
  assert.equal(fresh.isCurrent(), false, 'only the derived selected limits are normalized');
});

test('V1 saved selected-provider overlay reuses the private source and still rejects source drift', async (t) => {
  const f = await fixture(t);
  selectProvider(f, 'opencode');
  const template = f.profile.runtime!.providerTemplates![0]!;
  assert(template.provider === 'opencode');
  template.environment.OPENCODE_CONFIG_CONTENT = JSON.stringify({
    enabled_providers: ['TEST-local'], disabled_providers: ['TEST-disabled'],
    provider: { 'TEST-managed': { options: { apiKey: '{file:TEST-owned-key}' } } },
  });
  const saved = applyLaunchConfiguration(template, { model: 'TEST-managed/TEST-model' });
  const input: TeamModelProbeSelection = {
    launchId: 'TEST-launch', rosterRevision: f.team.connection.readRoster().revision,
    memberId: 'team-lead', model: 'TEST-managed/TEST-model',
    draft: { providerId: 'opencode', target: { kind: 'lead' }, workspace: f.root },
  };
  const recipe = () => resolveTeamModelProbeRecipe({
    runtime: f.profile.runtime, team: f.team, input, saved,
    readPrivateRecipe: () => ({ recipe: structuredClone(template), processOrigin: undefined }),
  });
  const prepared = applyTeamModelProbeSelection(recipe(), input);
  assert.deepEqual(prepared.environment, saved.environment);
  assert.equal(prepared.accountBinding, saved.accountBinding);
  assert.deepEqual(JSON.parse(prepared.environment.OPENCODE_CONFIG_CONTENT!).enabled_providers,
    ['TEST-local', 'TEST-managed']);
  assert.deepEqual(f.owner.runtimeCaptures('TEST-human'), [], 'preparation does not allocate a runtime');
  template.environment.TEST_CHANGED_SOURCE = 'TEST-new-value';
  assert.throws(recipe, { reason: 'probe-default-recipe' });
});

for (const effort of [undefined, 'high'] as const)
  for (const selected of ['TEST-previous', 'TEST-next'] as const)
    test(`V1 saved discovery overlay rebases ${selected} with ${String(effort)} effort without managed preferences`, async (t) => {
      const f = await fixture(t);
      selectProvider(f, 'opencode');
      const template = f.profile.runtime!.providerTemplates![0]!;
      assert(template.provider === 'opencode');
      assert.equal(template.managedPreferences, undefined);
      template.environment.OPENCODE_CONFIG_CONTENT = JSON.stringify({
        enabled_providers: ['TEST-local'],
        provider: {
          'TEST-previous': { options: { baseURL: 'http://127.0.0.1:43181/v1' } },
          'TEST-next': { options: { baseURL: 'http://127.0.0.1:43182/v1' } },
        },
        testUnrelated: 'TEST-preserved',
      });
      const saved = applyLaunchConfiguration(template, { model: 'TEST-previous/TEST-model' });
      const original = structuredClone(saved);
      const input: TeamModelProbeSelection = {
        launchId: 'TEST-launch', rosterRevision: f.team.connection.readRoster().revision,
        memberId: 'team-lead', model: `${selected}/TEST-model`,
        ...(effort === undefined ? {} : { effort }),
        draft: { providerId: 'opencode', target: { kind: 'lead' }, workspace: f.root },
      };
      const recipe = () => resolveTeamModelProbeRecipe({
        runtime: f.profile.runtime, team: f.team, input, saved,
        readPrivateRecipe: () => ({ recipe: structuredClone(template), processOrigin: undefined }),
      });
      const prepared = applyTeamModelProbeSelection(recipe(), input);
      const nextLaunch = applyLaunchConfiguration(template, {
        model: input.model, ...(effort === undefined ? {} : { effort }),
      });
      assert.deepEqual(prepared.environment, nextLaunch.environment);
      assert.deepEqual(JSON.parse(prepared.environment.OPENCODE_CONFIG_CONTENT!).enabled_providers,
        ['TEST-local', selected]);
      assert.equal(JSON.parse(prepared.environment.OPENCODE_CONFIG_CONTENT!).testUnrelated,
        'TEST-preserved');
      assert.equal(prepared.accountBinding, saved.accountBinding);
      assert.deepEqual(saved, original, 'the original selected recipe remains unchanged');
      assert.deepEqual(f.owner.runtimeCaptures('TEST-human'), [], 'recipe comparison allocates nothing');
      template.environment.TEST_SOURCE_DRIFT = 'TEST-changed';
      assert.throws(recipe, { reason: 'probe-default-recipe' });
    });

test('V1 saved custom provider overlay normalizes the private source before identity comparison', async (t) => {
  const f = await fixture(t);
  selectProvider(f, 'opencode');
  const template = f.profile.runtime!.providerTemplates![0]!;
  assert(template.provider === 'opencode');
  template.environment.OPENCODE_CONFIG_CONTENT = JSON.stringify({
    enabled_providers: ['TEST-local'],
    provider: { 'TEST-managed': { options: { apiKey: '{file:TEST-owned-key}' } } },
  });
  const selected = applyLaunchConfiguration(template, { model: 'TEST-managed/TEST-model' });
  const legacySaved = { ...selected, environment: structuredClone(template.environment) };
  const input: TeamModelProbeSelection = {
    launchId: 'TEST-launch',
    rosterRevision: f.team.connection.readRoster().revision,
    memberId: 'team-lead',
    model: 'TEST-managed/TEST-model',
    draft: { providerId: 'opencode', target: { kind: 'lead' }, workspace: f.root },
  };
  const recipe = resolveTeamModelProbeRecipe({
    runtime: f.profile.runtime,
    team: f.team,
    input,
    saved: legacySaved,
    readPrivateRecipe: () => ({ recipe: structuredClone(template), processOrigin: undefined }),
  });
  const prepared = applyTeamModelProbeSelection(recipe, input);
  assert.deepEqual(
    JSON.parse(prepared.environment.OPENCODE_CONFIG_CONTENT!).enabled_providers,
    ['TEST-local', 'TEST-managed']
  );
  assert.equal(prepared.accountBinding, selected.accountBinding);
});

test('V2 draft Default preserves the native session model and rejects drifted private defaults', async (t) => {
  const f = await fixture(t);
  const base = f.profile.runtime!.providerTemplates![0]!;
  const template = runtimeMemberProfileSchema.parse({
    provider: 'opencode',
    nativeGeneration: 'v2',
    protocolRevision: '2.0.21',
    teamId: 'TEST-template-team',
    memberId: 'TEST-template-member',
    principalId: 'TEST-template-agent',
    sessionId: 'TEST-template-session',
    generation: 1,
    configRevision: 'TEST-native-v2',
    cwd: f.root,
    model: 'TEST-bound-native-model',
    accountBinding: 'TEST-v2-account',
    executable: { path: join(f.root, 'TEST-native-engine'), sha256: 'a'.repeat(64) },
    environment: {
      HOME: f.root, XDG_CONFIG_HOME: f.root,
      XDG_DATA_HOME: f.root, XDG_CACHE_HOME: f.root,
    },
    endpoint: 'http://127.0.0.1:19181',
    limits: base.limits,
    nativeOptions: { providerId: 'TEST-native-provider', agent: 'build', variant: 'TEST-variant' },
  });
  f.profile.runtime!.providerTemplates!.push(template);
  await f.prepareTemplates();
  const saved = runtimeMemberProfileSchema.parse({
    ...template, nativeSessionId: 'ses_TESTbound',
  });
  if (saved.provider !== 'opencode') throw Error('TEST_expected_saved_opencode_profile');
  const { effort: _effort, context: _context, ...selection } = (await f.selection());
  const input: TeamModelProbeSelection = {
    ...selection,
    model: '__provider_default__',
    draft: { providerId: 'opencode', target: { kind: 'lead' }, workspace: f.root },
  };
  const recipe = () => resolveTeamModelProbeRecipe({
    runtime: f.profile.runtime, templates: f.captureTemplates(), team: f.team, input, saved,
  });
  assert.equal(recipe().model, saved.model);
  const selected = applyTeamModelProbeSelection(recipe(), input);
  assert.equal(selected.model, saved.model);
  if (selected.provider !== 'opencode') throw Error('TEST_expected_opencode_profile');
  assert.equal(selected.nativeSessionId, 'ses_TESTbound');
  assert.equal(selected.nativeOptions.variant, 'TEST-variant');
  await assert.rejects(() => teamModelProbeProfile(selected, f.captureFingerprintIdentity(), () => {}),
    { reason: 'probe-v2-unsupported' });
  assert.throws(() => applyTeamModelProbeSelection(recipe(), {
    ...input, model: saved.model,
  }), { reason: 'launch-option-unsupported' });

  // The model probe can show a saved effort without treating the same V2
  // native variant as a request to change it.
  const knownVariant = runtimeMemberProfileSchema.parse({
    ...saved, nativeOptions: { ...saved.nativeOptions, variant: 'high' },
  });
  const unchanged = applyTeamModelProbeSelection(knownVariant, {
    ...input, effort: 'high',
  });
  if (unchanged.provider !== 'opencode') throw Error('TEST_expected_opencode_profile');
  assert.equal(unchanged.nativeSessionId, saved.nativeSessionId);
  assert.equal(unchanged.nativeOptions.variant, 'high');
  assert.throws(() => applyTeamModelProbeSelection(knownVariant, {
    ...input, effort: 'low',
  }), { reason: 'launch-option-unsupported' });

  template.model = 'TEST-drifted-native-model';
  await f.prepareTemplates();
  assert.throws(recipe, { reason: 'probe-default-recipe' });
  template.model = saved.model;
  if (template.provider !== 'opencode') throw Error('TEST_expected_opencode_template');
  template.nativeOptions.variant = 'TEST-drifted-variant';
  await f.prepareTemplates();
  assert.throws(recipe, { reason: 'probe-default-recipe' });

  // The new embedded path binds the native delivery graph as part of the
  // same private Default recipe; a model match cannot hide an engine change.
  const embedded = {
    version: '2.1.4' as const, platform: process.platform, arch: process.arch,
    directory: join(f.root, 'TEST-engine'), manifestSha256: 'b'.repeat(64),
    externalDirectory: 'deny' as const,
  };
  const embeddedSaved = runtimeMemberProfileSchema.parse({ ...saved,
    protocolRevision: '2.1.4', embedded });
  const embeddedTemplate = runtimeMemberProfileSchema.parse({ ...embeddedSaved,
    nativeSessionId: undefined });
  f.profile.runtime!.providerTemplates = [embeddedTemplate];
  await f.prepareTemplates();
  const embeddedRecipe = () => resolveTeamModelProbeRecipe({
    runtime: f.profile.runtime, templates: f.captureTemplates(), team: f.team, input, saved: embeddedSaved,
  });
  assert.equal(embeddedRecipe().model, saved.model);
  assert.equal((await teamModelProbeProfile(embeddedRecipe(), f.captureFingerprintIdentity(), () => {})).provider, 'opencode');
  if (embeddedTemplate.provider !== 'opencode' || !embeddedTemplate.embedded)
    throw Error('TEST_expected_embedded_template');
  embeddedTemplate.model = 'TEST-new-private-default';
  embeddedTemplate.nativeOptions.variant = 'low';
  embeddedTemplate.embedded.providerConfiguration = { models: { 'TEST-new-private-default': {} } };
  await f.prepareTemplates();
  const freshDefault = applyTeamModelProbeSelection(embeddedRecipe(), input);
  assert.equal(freshDefault.model, 'TEST-new-private-default');
  if (freshDefault.provider !== 'opencode') throw Error('TEST_expected_opencode_default');
  assert.equal(freshDefault.nativeOptions.variant, 'low');
  assert.deepEqual(freshDefault.embedded?.providerConfiguration,
    embeddedTemplate.embedded.providerConfiguration);
  assert.equal(embeddedSaved.model, 'TEST-bound-native-model', 'saved native history is unchanged');
  embeddedTemplate.embedded.manifestSha256 = 'c'.repeat(64);
  await f.prepareTemplates();
  assert.throws(embeddedRecipe, { reason: 'probe-default-recipe' });
  assert.deepEqual(f.owner.runtimeCaptures('TEST-human'), []);
});

function testPolicyPlugin(root: string) {
  const path = join(root, 'TEST-opencode-policy.js'),
    bytes = 'export default async () => ({})\n';
  writeFileSync(path, bytes);
  return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
}

async function assertRetainedProductRosterTransfer(t: TestContext) {
  const providerId = 'test-local', modelId = 'TEST-model';
  let allocations = 0;
  const own = await fixture(t, false, profile => {
    const definition = profile.teams[0]!, root = profile.owner.storageRoot;
    const alice = definition.members.find(row => row.memberId === 'alice')!;
    alice.settings = { providerId: 'opencode', model: modelId };
    alice.delivery = { ...definition.binding, runId: definition.scope.runId, memberId: 'alice', generation: '1' };
    definition.grants.push({ principalId: 'TEST-retained-agent', memberName: 'alice', permissions: ['read'] });
    profile.runtime!.members = [runtimeMemberProfileSchema.parse({
      provider: 'opencode', protocolRevision: '1.19.4', teamId: definition.binding.teamId, memberId: 'alice',
      principalId: 'TEST-retained-agent', sessionId: 'TEST-retained-session', generation: 1,
      configRevision: 'TEST-retained-config', accountBinding: 'TEST-retained-account', model: modelId, cwd: root,
      executable: { path: join(root, 'TEST-opencode'), sha256: 'c'.repeat(64) }, endpoint: 'http://127.0.0.1:9',
      mcpPolicyPlugin: testPolicyPlugin(root),
      environment: { HOME: root, XDG_CONFIG_HOME: root, XDG_DATA_HOME: root, XDG_CACHE_HOME: root },
      nativeOptions: { providerId, agent: 'build' },
      limits: { queuedInputs: 1, inputBytes: 4096, outputBytes: 8192, outputEvents: 100,
        pendingInteractions: 1, timeoutMs: 1000 },
    })];
    writeFileSync(join(root, 'opencode.json'), JSON.stringify({ provider: { [providerId]: {
      npm: '@ai-sdk/openai-compatible', options: { baseURL: 'http://127.0.0.1:9/v1', apiKey: 'TEST-retained-key' },
      models: { [modelId]: { name: modelId } },
    } } }), { mode: 0o600 });
  }, () => { allocations++; });
  const teamId = own.team.definition.binding.teamId;
  // Metadata-only initialization does not install a retained Launch. Select the
  // original initial seed explicitly, without opening a native member.
  assert.throws(() => own.runtime.executeLaunch(teamId, 'configuration.read',
    'TEST-before-retained-capture', {}), { code: 'invalid', reason: 'team' });
  const selected = await own.runtime.executeLaunch(teamId, 'capture',
    'TEST-retained-initial-capture', { initial: true }) as unknown as {
    launch: { launchId: string; rosterRevision: string };
  };
  const initial = await own.runtime.executeLaunch(teamId, 'configuration.read',
    'TEST-retained-configuration', { launchId: selected.launch.launchId }) as unknown as {
    launch: { launchId: string; rosterRevision: string };
  };
  assert.deepEqual(initial.launch, selected.launch);
  assert.equal(allocations, 0);
  const originalRoster = own.team.connection.readRoster();
  const payload: TeamModelProbeSelection = {
    launchId: initial.launch.launchId, rosterRevision: initial.launch.rosterRevision,
    memberId: 'alice', model: providerId + '/' + modelId,
    draft: { providerId: 'opencode', target: { kind: 'member', name: 'alice', originalName: 'alice' } },
  };
  assert.notEqual(payload.rosterRevision, originalRoster.revision,
    'technical Launch and product-roster revisions are separate identities');
  assert.equal(payload.launchId.startsWith('saved-model-'), false);
  const captured = await own.runtime.captureLaunchModelProbe(own.team.definition.binding.teamId, payload, 'read');
  assert.ok('productRosterRevision' in captured);
  assert.equal(captured.productRosterRevision, originalRoster.revision,
    'the exact prospective destination binds the original product revision');
  assert.equal(captured.profile?.provider, 'opencode');
  if (captured.profile?.provider !== 'opencode') assert.fail('TEST-retained-OpenCode-profile');
  const profile = captured.profile, commandId = 'TEST-retained-product-probe';
  const records = new FileManagementCommandStore(own.root);
  const reference = (path: string): ReadinessSourceReference => {
    const directories: unknown[] = []; let directory = parsePath(path).root;
    for (const part of ['', ...dirname(path).slice(directory.length).split(sep).filter(Boolean)]) {
      if (part) directory = join(directory, part);
      try { const stat = lstatSync(directory); directories.push([directory, stat.dev, stat.ino, stat.mode, stat.uid]); }
      catch (error) { if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error;
        return { path, root: own.root, present: false,
          digest: managementDigest({ path, root: own.root, directories, missing: directory }) }; }
    }
    try { const stat = lstatSync(path); return { path, root: own.root, present: true,
      digest: managementDigest({ path, root: own.root, directories,
        file: [stat.dev, stat.ino, stat.mode, stat.uid, stat.size, stat.mtimeMs, stat.ctimeMs, stat.nlink],
        bytes: createHash('sha256').update(readFileSync(path)).digest('hex') }) }; }
    catch (error) { if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error;
      return { path, root: own.root, present: false,
        digest: managementDigest({ path, root: own.root, directories, missing: path }) }; }
  };
  const handleId = 'TEST-retained-handle', scope = own.team.definition.scope;
  const origin: LocalModelReadinessOrigin = await protectRetainedReadinessOrigin({
    schemaVersion: 1, kind: 'team', ownerDigest: managementDigest(own.profile.owner),
    contextId: 'TEST-retained-context', commandId,
    selectionDigest: managementDigest({ handleId, scope, payload }),
    workspaces: [{ path: own.root, project: { selectedPath: join(own.root, 'opencode.json'), invalid: false,
      sources: ['opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc']
        .map(name => reference(join(own.root, name))),
      providers: [{ providerId, baseUrl: 'http://127.0.0.1:9/v1', preset: 'custom', hasConfiguredApiKey: true }],
    }, global: { notConsulted: 'project-precedence' } }], approval: { notConsulted: 'no-private-target' },
  }, () => {});
  const target = (selected: ProviderManagementProfile) => own.targets.current(selected).target;
  let runs = 0, closes = 0, complete!: (ok: boolean) => void;
  const probes = new ModelProbeOwner({
    store: records, fence: new ManagementResourceFence(records.list()), assertWriter() {},
    select: (id, revision) => own.targets.forSelection(id, revision).target,
    readinessOriginCurrent: (selected, input, current, proof) =>
      captureOpenCodeReadinessOrigin(selected, profile, input.providerId, current ?? (() => true), proof).isCurrent(),
    prepare: () => assert.fail('TEST original prepared account is required before the native adapter'),
  });
  const management = controlledProbeManagement(own, probes, runtimeDigest(profile.accountBinding),
    (_selected, _source, preparedAccount) => (input, current, purpose, selectedOrigin) => {
      assert.equal(purpose, 'native-local-readiness-v1');
      assert.deepEqual(selectedOrigin, origin);
      assert.ok(preparedAccount);
      const account = captureOpenCodeProbeAccount(profile, input, current, undefined,
        selectedOrigin, undefined, preparedAccount);
      assert.ok(account);
      return { timeoutMs: 1000,
        run: () => { runs++; return new Promise<boolean>(resolve => { complete = resolve; }); },
        close: async () => { closes++; return true; },
        readiness: (): NativeLocalReadinessEvidence => ({
          schemaVersion: 1, ordinary: 'confirmed', coordination: 'not-applicable', decision: 'allow',
          reasons: ['not-applicable'], routeDigest: 'a'.repeat(64), configurationDigest: 'b'.repeat(64),
          accountDigest: account.digest, metadata: { provider: 'custom', tools: null, modelListed: null,
            contextTokens: null, parameterCount: null, configuredContextTokens: null,
            trainedContextTokens: null, contextSource: 'unknown' },
        }),
      };
    });
  const request = { runtime: own.runtime, management, teamId: own.team.definition.binding.teamId,
    commandId, payload, readiness: { preparation: { origin, remainingMs: 1000 },
      owner: own.profile.owner, handleId, scope } };
  assert.equal((await executeTeamModelProbe({ ...request, action: 'start' }))?.phase, 'running');
  const admitted = probes.readRetainedProbe(commandId, captured.context);
  await executeTeamModelProbe({ ...request, action: 'start' });
  assert.equal(runs, 1, 'same-ID replay must not prepare another native probe');
  assert.equal(probes.readRetainedProbe(commandId, captured.context).expiresAt, admitted.expiresAt);
  complete(true);
  await probes.awaitPrepared(commandId, captured.context);
  const original = probes.readRetainedProbe(commandId, captured.context);
  assert.equal(original.phase, 'completed'); assert.equal(original.ok, true);
  assert.equal(original.resourceHeld, false); assert.equal(closes, 1);
  assert.equal(original.purpose, 'native-local-readiness-v1');
  assert.equal(original.readiness?.evidence.ordinary, 'confirmed');
  assert.equal(original.readinessScope?.sourceRevision, payload.launchId);
  assert.equal(original.readinessScope?.rosterRevision, payload.rosterRevision);
  const transfer: LocalModelReadinessTransfer = {
    preparationId: 'TEST-retained-preparation', remainingMs: 1000, probes: [{ commandId, selection: payload }],
    roster: { commandId: 'TEST-retained-full-CAS', expected: {
      expectedRevision: originalRoster.revision, savedSettings: originalRoster.savedSettings!,
      members: [{ name: 'alice', providerId: 'opencode', model: payload.model }],
    } },
  };
  own.team.connection.replaceRoster({ commandId: transfer.roster.commandId, ...transfer.roster.expected });
  const published = own.team.connection.readRoster();
  const templates = own.captureTemplates();
  const material = captureRuntimeSourceMaterial(own.profile, own.team, 'TEST-retained-capture', transfer.roster.commandId,
    published, { deferMcp: true, ...(templates ? { templates } : {}) });
  const compiled = await prepareRuntimeCaptureProfiles({ profile: own.profile, team: own.team,
    source: material.source, mode: 'model-preflight',
    captureFingerprintIdentity: own.captureFingerprintIdentity, captureTemplates: own.captureTemplates,
    assertStableOriginal: () => own.captureFingerprintIdentity().assertCurrent(),
    assertPreparationCurrent() {
      own.owner.withLaunchAuthority(own.profile.principalId, 'read', () => {});
      assert.deepEqual(own.team.connection.readRoster(), published);
    } });
  const source = compiled.source;
  const options = { management, team: own.team, source, profiles: compiled.profiles,
    principalId: own.profile.principalId, hostIncarnation: 'TEST-retained-host', transfer,
    admittedAt: Date.now(), isCurrent: () => true };
  const transferred = await captureLaunchModelReadiness(options);
  assert.equal(transferred.groups.length, 1);
  assert.equal(transferred.groups[0]!.commandId, commandId);
  assert.equal(transferred.groups[0]!.context, captured.context);
  // A completed Launch check is evidence for its capture epoch, beyond its own 1 s run allowance;
  // the start gets its own window after the capture's remaining budget, never past the evidence.
  const evidenceCutoff = original.readinessScope?.evidenceCutoff;
  assert.ok(evidenceCutoff !== undefined && evidenceCutoff > original.expiresAt);
  assert.equal(transferred.groups[0]!.expiresAt, evidenceCutoff);
  assert.equal(
    transferred.capture.cutoff,
    Math.min(options.admittedAt + transfer.remainingMs + launchStartWindowMs(1), evidenceCutoff)
  );
  // The capture's own readiness still ends with its remaining budget.
  await assert.rejects(
    () => captureLaunchModelReadiness({ ...options, admittedAt: Date.now() - transfer.remainingMs }),
    { code: 'held' }
  );
  assert.equal(transferred.capture.rosterRevision, published.revision);
  assert.equal(transferred.capture.targets[0]!.originalProbeCommandId, commandId);
  assert.equal(transferred.capture.targets[0]!.originalContext, captured.context);
  assert.equal(allocations, 0); assert.deepEqual(own.owner.runtimeCaptures(own.profile.principalId), []);
  await assert.rejects(() => executeTeamModelProbe({ ...request, action: 'start' }), { code: 'hold' });
  assert.equal(runs, 1, 'the changed product roster cannot renew the original admission');
  const originalBytes = files(join(own.root, 'management-commands'));
  for (const actionDigest of [
    runtimeDigest({ commandId, context: captured.context }),
    runtimeDigest({ commandId, context: captured.context, productRosterRevision: 'f'.repeat(64) }),
  ]) {
    try {
      records.write({ ...original, readinessScope: { ...original.readinessScope!, actionDigest } });
      await assert.rejects(() => captureLaunchModelReadiness(options), { code: 'held' });
    } finally {
      records.write(original); assert.deepEqual(files(join(own.root, 'management-commands')), originalBytes);
    }
  }
  await assert.rejects(() => captureLaunchModelReadiness({ ...options, transfer: { ...transfer,
    probes: [{ commandId: commandId + '-foreign', selection: payload }] } }), { code: 'conflict' });
  await assert.rejects(() => captureLaunchModelReadiness({ ...options, transfer: { ...transfer,
    probes: [{ commandId, selection: { ...payload, model: providerId + '/TEST-other-model' } }] } }), { code: 'conflict' });
  try {
    // Without a Launch evidence window the spent run deadline still bounds the evidence.
    const { evidenceCutoff: _window, ...runBound } = original.readinessScope!;
    records.write({ ...original, readinessScope: runBound, expiresAt: Date.now() - 1 });
    await assert.rejects(() => captureLaunchModelReadiness(options), { code: 'held' });
  } finally {
    records.write(original); assert.deepEqual(files(join(own.root, 'management-commands')), originalBytes);
  }
  t.mock.timers.setTime(original.expiresAt - 1);
  assert.deepEqual(await captureLaunchModelReadiness(options), transferred,
    'the original readiness remains usable strictly before its unchanged cutoff');
  // A later Launch capture with its own fresh budget still uses the same unchanged evidence; the
  // in-inspection expiry case below shows it ends exactly at the evidence cutoff.
  t.mock.timers.setTime(original.expiresAt);
  assert.deepEqual((await captureLaunchModelReadiness({ ...options, admittedAt: Date.now() })).groups,
    transferred.groups, 'the completed check outlives its spent run deadline as evidence');
  assert.deepEqual(files(join(own.root, 'management-commands')), originalBytes);
  assert.equal(runs, 1); assert.equal(closes, 1); assert.equal(allocations, 0);

  // Exercise the private allocation inspector against the original completed V1
  // receipt; public capture/transfer alone cannot enter its synchronous bracket.
  const member = compiled.profiles.find((row) => row.memberId === 'alice')!;
  assert.equal(member.provider, 'opencode');
  const preparedBaseIdentity = compiled.identities.get(member.memberId);
  assert.ok(preparedBaseIdentity);
  const selectedReference = transferred.groups[0]!, shadowDirectory = join(own.root, 'opencode'),
    shadow = join(shadowDirectory, 'opencode.json'), consulted = join(own.root, 'opencode.jsonc');
  const originalProject = readFileSync(join(own.root, 'opencode.json'), 'utf8');
  let businessOpens = 0;
  for (const change of ['unchanged', 'shadowed-native', 'main-origin', 'owner', 'expiry', 'credential'] as const) {
    // Independent observations of the same fixed lease, never an updated receipt.
    t.mock.timers.setTime(original.expiresAt - 1);
    const binding: MemberEntry['binding'] = { backendId: own.team.definition.binding.backendId, teamId: member.teamId,
      runId: 'TEST-private-origin-' + change, memberId: member.memberId, generation: '1' };
    const { entry, launch } = await readinessMemberOriginal({ fixture: own, profile: member, binding,
      rosterRevision: published.revision, hostIncarnation: 'TEST-retained-host',
      preparedBaseIdentity,
      open: async () => { businessOpens++; throw Error('TEST no business allocation during readiness inspection'); } });
    let active = true, targetReads = 0, changed = false, preparing = true;
    let diagnosticNow = 0, performanceReads = 0, authorityCalls = 0, authorityCost = 11;
    let failDiagnosticClock = false, diagnosticReadsAfterUnsubscribe = 0;
    const manager = { ...management, readinessTarget: (selected: ProviderManagementProfile) => {
      if (preparing) return target(selected);
      targetReads++;
      if (change === 'unchanged') diagnosticNow += 23;
      if (!changed) {
        changed = true;
        if (change === 'main-origin') writeFileSync(consulted, '{}', { flag: 'wx', mode: 0o600 });
        else if (change === 'owner') active = false;
        // The selected reference carries the Launch evidence cutoff, not the spent run deadline.
        else if (change === 'expiry') t.mock.timers.setTime(selectedReference.expiresAt);
      }
      return target(selected);
    } };
    const diagnostic = channel('agent-teams.legacy-host.first-refusal'), observations: unknown[] = [];
    const observe = (value: unknown) => { observations.push(value); };
    if (change === 'unchanged') diagnostic.subscribe(observe);
    const inspection = { management: manager, launch, entry, hostIncarnation: 'TEST-retained-host',
      assertCurrent() {
        if (!preparing && change === 'unchanged') { diagnosticNow += authorityCost; authorityCalls++; }
        if (!active) throw Error('TEST original member owner revoked');
      } };
    const readinessSelection = memberReadinessSelection(entry);
    const read = (): ReturnType<TeamLaunchOwner['readModelReadiness']> => launch.readModelReadiness(readinessSelection);
    const originalRead = launch.readModelReadiness;
    const measuredRead = change === 'unchanged' ? t.mock.method(launch, 'readModelReadiness',
      (selected: Parameters<TeamLaunchOwner['readModelReadiness']>[0]) => {
        if (!preparing) diagnosticNow += 7; return originalRead.call(launch, selected);
      }) : undefined;
    const originalClock = performance.now.bind(performance);
    const measuredClock = change === 'unchanged' ? t.mock.method(performance, 'now', () => {
      if (preparing) return originalClock();
      performanceReads++;
      if (failDiagnosticClock) { failDiagnosticClock = false; throw Error('TEST observational clock failure'); }
      return diagnosticNow;
    }) : undefined;
    try {
      attachMemberModelReadiness({ launch, entry, reference: selectedReference,
        commandId: 'TEST-private-consume-' + change, actorDigest: runtimeDigest('TEST-original-actor'),
        inputDigest: runtimeDigest(payload), cutoff: original.expiresAt });
      // Resolve the actual original source before measuring the unchanged synchronous allocation bracket.
      await prepareMemberModelReadiness({ management: manager, launch, entry, isCurrent: () => active });
      preparing = false;
      const pending = read();
      assert.equal(pending.consumer.disposition, 'pending');
      assert.deepEqual(pending.reference, selectedReference);
      assert.equal(pending.consumer.cutoff, original.expiresAt);
      if (change === 'main-origin' || change === 'owner' || change === 'expiry') {
        assert.throws(() => consumeMemberModelReadiness(inspection), { code: 'held' });
        assert.equal(targetReads, 1, 'the change occurs inside the original target inspection');
        assert.deepEqual(read(), pending, 'failed final validation never consumes the original reference');
        if (change === 'expiry') {
          assert.deepEqual(files(join(own.root, 'management-commands')), originalBytes);
          assert.deepEqual(probes.readRetainedProbe(commandId, captured.context), original);
          assert.equal(runs, 1); assert.equal(closes, 1);
          assert.equal(allocations, 0); assert.equal(businessOpens, 0);
          continue; // An expired consumer is never qualified again.
        }
        if (change === 'main-origin') rmSync(consulted);
        active = true;
      }
      const inspected = inspectMemberModelReadiness(inspection);
      assert.equal(inspected.kind, 'preparation');
      assert.equal(inspected.assertReadinessCredential, undefined, 'V1 configured-key inspection has no file-key capability');
      assert.deepEqual(inspected.reference, selectedReference);
      assert.deepEqual(read(), pending, 'readonly inspection leaves consumption to its existing owner');
      inspected.assertCurrent();
      if (change === 'unchanged') {
        const isHeld = (error: unknown) => error instanceof ManagementCommandError && error.code === 'held';
        const originalCheck = inspection.assertCurrent, failure = Error('TEST exact original current refusal');
        const successfulAuthorityCalls = authorityCalls;
        inspection.assertCurrent = () => { diagnosticNow += 11; throw failure; };
        try {
          assert.throws(inspected.assertCurrent, error => error === failure);
          assert.throws(inspected.assertCurrent, isHeld);
        } finally { inspection.assertCurrent = originalCheck; }
        assert.throws(inspected.assertCurrent, isHeld, 'an observed inspector cannot revive after authority returns');
        assert.equal(observations.length, 1, 'only the first failure of this actual inspector is observed');
        const observed = observations[0] as Record<string, unknown>;
        assert.equal(observed.kind, 'consumer'); assert.equal(observed.phase, 'initial-authority');
        assert.equal(observed.reason, 'threw'); assert.equal(observed.bindingDigest, managementDigest(binding));
        assert.equal(observed.consumerId, pending.consumer.consumerId);
        assert.ok(observed.currentCalls && typeof observed.currentCalls === 'object', 'actual current calls retain bounded timings');
        const timing = observed.currentCalls as { count: number; totalMs: number; maxMs: number; lastMs: number | null;
          truncated: boolean; regions?: Record<string, number> };
        assert.deepEqual(Object.keys(timing).sort(), ['count', 'lastMs', 'maxMs', 'regions', 'totalMs', 'truncated']);
        assert.equal(timing.count, 3, 'initial inspection, explicit check, and first failed check are measured once');
        assert.equal(timing.truncated, false);
        assert.ok([timing.totalMs, timing.maxMs, timing.lastMs].every(value => Number.isSafeInteger(value) && value! >= 0));
        assert.ok(timing.totalMs >= timing.maxMs && timing.maxMs >= timing.lastMs!);
        assert.equal(targetReads, 2);
        assert.equal(successfulAuthorityCalls, 22, 'two V1 inspections retain source capture and closing currentness checks');
        assert.deepEqual(timing.regions, { initialAuthorityCount: 3, initialAuthorityMs: 33,
          readConsumerCount: 2, readConsumerMs: 14,
          referenceCount: 2, referenceMs: 11 * (successfulAuthorityCalls - 4) + 2 * 23,
          finalAuthorityCount: 2, finalAuthorityMs: 22,
          referenceAccountCount: 2, referenceAccountMs: 11 * (successfulAuthorityCalls - 6) + 2 * 23,
          referenceAccountAuthorityCount: 2, referenceAccountAuthorityMs: 11 * (successfulAuthorityCalls - 6) });
        assert.equal(timing.totalMs, 11 * (successfulAuthorityCalls + 1) + 2 * 7 + 2 * 23);
        assert.equal(timing.lastMs, 11, 'the first timed partial throw retains its elapsed region');
        assert.equal(performanceReads, 20 + 2 * (successfulAuthorityCalls - 6),
          'original clocks plus account intervals and nested authority; no replay after first latch');
        diagnostic.unsubscribe(observe);
        assert.deepEqual(read(), pending, 'observation and the unchanged error never consume readiness');
        for (const clockFailure of [false, true]) {
          const partial: unknown[] = [], capturePartial = (value: unknown) => { partial.push(value); };
          const originalTarget = manager.readinessTarget, targetFailure = Error('TEST exact account target refusal');
          const previousAuthorityCalls = authorityCalls, previousClockReads = performanceReads;
          authorityCost = 11.4;
          manager.readinessTarget = () => {
            targetReads++; diagnosticNow += 23; failDiagnosticClock = clockFailure;
            throw targetFailure;
          };
          diagnostic.subscribe(capturePartial);
          try {
            assert.throws(() => inspectMemberModelReadiness(inspection), error => error === targetFailure);
            assert.equal(partial.length, 2, 'the original reference refusal and its containing consumer are observed once');
            const consumer = partial.find(value => (value as Record<string, unknown>).kind === 'consumer') as Record<string, unknown>;
            assert.equal(consumer.phase, 'reference'); assert.equal(consumer.reason, 'threw');
            const nested = consumer.currentCalls as { count: number; truncated: boolean; regions: Record<string, number> };
            assert.equal(nested.count, 1); assert.equal(nested.truncated, clockFailure);
            const callbacks = authorityCalls - previousAuthorityCalls;
            assert.equal(callbacks, 8, 'the original target throws before the closing policy and final authority checks');
            assert.equal(nested.regions.referenceAccountAuthorityCount, 1);
            assert.equal(nested.regions.referenceAccountAuthorityMs, Math.round(authorityCost * (callbacks - 2)),
              'sum fractional nested intervals before the single outer-call rounding');
            if (!clockFailure) {
              assert.equal(nested.regions.referenceAccountCount, 1);
              assert.equal(nested.regions.referenceAccountMs, Math.round(authorityCost * (callbacks - 2) + 23));
            }
            assert.equal(performanceReads - previousClockReads, 7 + 2 * (callbacks - 2));
            assert.deepEqual(read(), pending, 'partial timing and a failed observer do not consume readiness');
          } finally {
            diagnostic.unsubscribe(capturePartial); manager.readinessTarget = originalTarget; authorityCost = 11;
          }
        }
        const authorityTiming: { observe?(part: 'provider' | 'allocation'): (() => void) | undefined } = {};
        const parts: unknown[] = [], observeParts = (value: unknown) => { parts.push(value); };
        const previousAuthorityCalls = authorityCalls, previousClockReads = performanceReads;
        const timedInspection = { ...inspection, authorityTiming,
          assertCurrent() {
            const endProvider = authorityTiming.observe?.('provider');
            try { originalCheck(); } finally { endProvider?.(); }
            const endAllocation = authorityTiming.observe?.('allocation');
            try { diagnosticNow += 7; } finally { endAllocation?.(); }
          } };
        diagnostic.subscribe(observeParts);
        try {
          const original = inspectMemberModelReadiness(timedInspection);
          assert.equal(authorityCalls - previousAuthorityCalls, 11,
            'all eight account callbacks and the three surrounding checks still run');
          assert.equal(Object.hasOwn(authorityTiming, 'observe'), false, 'the original synchronous account interval releases its observer');
          const originalTimedCheck = timedInspection.assertCurrent;
          timedInspection.assertCurrent = () => { diagnosticNow += 11; throw failure; };
          try {
            assert.throws(original.assertCurrent, error => error === failure);
            assert.throws(original.assertCurrent, isHeld);
          } finally { timedInspection.assertCurrent = originalTimedCheck; }
          assert.throws(original.assertCurrent, isHeld);
          assert.equal(parts.length, 1, 'the existing first-refusal latch is unchanged');
          const observed = parts[0] as { currentCalls: { count: number; truncated: boolean; regions: Record<string, number> } };
          assert.equal(observed.currentCalls.count, 2); assert.equal(observed.currentCalls.truncated, false);
          assert.deepEqual(Object.fromEntries(Object.entries(observed.currentCalls.regions)
            .filter(([name]) => /^referenceAccount(?:Provider|Allocation)/.test(name))), {
            referenceAccountProviderCount: 1, referenceAccountProviderMs: 8 * 11,
            referenceAccountAllocationCount: 1, referenceAccountAllocationMs: 8 * 7,
          }, 'new counts retain one containing interval, while milliseconds sum all original callbacks');
          assert.equal(observed.currentCalls.regions.referenceAccountAuthorityMs, 8 * (11 + 7));
          assert.equal(performanceReads - previousClockReads, 25 + 4 * 8 + 2,
            'only the original timed account callbacks add two clock pairs each');
          assert.deepEqual(read(), pending);
        } finally { diagnostic.unsubscribe(observeParts); }
        const clocksWithoutSubscriber = performanceReads;
        let diagnosticReads = 0, originalChecks = 0;
        const brokenObservation = { ...inspection,
          get authorityTiming(): never { diagnosticReads++; throw Error('TEST private diagnostic getter failure'); },
          assertCurrent() { originalChecks++; throw failure; } };
        assert.throws(() => inspectMemberModelReadiness(brokenObservation), error => error === failure);
        assert.equal(diagnosticReads, 1); assert.equal(originalChecks, 1);
        assert.equal(performanceReads, clocksWithoutSubscriber, 'disabled observation adds no clock reads even when its field throws');
        diagnosticReadsAfterUnsubscribe = performanceReads;
      }
      if (change === 'shadowed-native') {
        mkdirSync(shadowDirectory, { mode: 0o700 });
        const shadowConfig = (key: string) => JSON.stringify({ provider: { [providerId]: {
          options: { apiKey: key },
        } } });
        writeFileSync(shadow, shadowConfig('TEST-shadowed-first'), { flag: 'wx', mode: 0o600 });
        inspected.assertCurrent();
        renameSync(shadow, shadow + '.original');
        writeFileSync(shadow, shadowConfig('TEST-shadowed-replacement'), { flag: 'wx', mode: 0o600 });
        inspected.assertCurrent();
        assert.deepEqual(read(), pending, 'fresh native source inspection preserves project precedence');
      }
      if (change === 'credential') {
        writeFileSync(join(own.root, 'opencode.json'),
          originalProject.replace('TEST-retained-key', 'TEST-changed-key'), { mode: 0o600 });
        assert.throws(inspected.assertCurrent, { code: 'held' });
        assert.throws(() => consumeMemberModelReadiness(inspection), { code: 'held' });
        assert.deepEqual(read(), pending, 'changed original credential cannot consume old evidence');
      } else {
        const consumed = consumeMemberModelReadiness(inspection);
        const committed = read();
        assert.equal(committed.consumer.disposition, 'consumed');
        assert.equal(committed.consumer.consumerId, pending.consumer.consumerId);
        assert.equal(committed.consumer.cutoff, original.expiresAt);
        assert.deepEqual(committed.reference, selectedReference);
        consumed.assertCurrent();
        assert.equal(consumeMemberModelReadiness(inspection).consumerId, consumed.consumerId);
        assert.deepEqual(read(), committed, 'repeat consumption retains the same original consumer');
      }
      assert.deepEqual(files(join(own.root, 'management-commands')), originalBytes);
      assert.deepEqual(probes.readRetainedProbe(commandId, captured.context), original);
      assert.equal(runs, 1); assert.equal(closes, 1);
      assert.equal(allocations, 0); assert.equal(businessOpens, 0);
      if (change === 'unchanged') {
        assert.equal(performanceReads, diagnosticReadsAfterUnsubscribe, 'fresh original consumption checks add no diagnostic clocks without a subscriber');
        assert.equal(targetReads, 8, 'the two partial checks, one timed inspection and original three consumption checks inspect the target freshly');
      }
    } finally {
      measuredRead?.mock.restore();
      measuredClock?.mock.restore();
      diagnostic.unsubscribe(observe);
      launch.seal();
      if (change === 'shadowed-native') rmSync(shadowDirectory, { recursive: true, force: true });
      rmSync(consulted, { force: true });
      t.mock.timers.setTime(original.expiresAt);
    }
  }
}

for (const mode of ['fresh', 'protected replay', 'legacy replay', 'parent drift', 'child drift', 'action expiry'] as const)
  test(`readiness source child ${mode} retains the actual parent and exact replay commitment`, observeSavedProbeCost(mode === 'fresh' ? 'child-fresh' : undefined, async t => {
    const launchCleanup: { seal?: () => void } = {};
    t.after(() => launchCleanup.seal?.());
    const own = await fixture(t), material = readinessOriginFixture(); t.after(material.close);
    const member = runtimeMemberProfileSchema.parse({ provider: 'opencode', protocolRevision: '1.19.4',
      teamId: own.team.definition.binding.teamId, memberId: 'team-lead', principalId: 'TEST-agent',
      sessionId: 'TEST-readiness-session', generation: 1, configRevision: 'TEST-runtime-revision',
      cwd: material.cwd, model: material.modelId, accountBinding: material.profile.accountBinding,
      executable: material.profile.executable, environment: { ...material.profile.environment, XDG_CACHE_HOME: material.data },
      endpoint: material.profile.endpoint, nativeOptions: { providerId: material.providerId, agent: 'build' },
      limits: { queuedInputs: 1, inputBytes: 4096, outputBytes: 8192, outputEvents: 128,
        pendingInteractions: 1, timeoutMs: 30000 } });
    assert.ok(member.provider === 'opencode');
    const profile = await teamModelProbeProfile(member, own.captureFingerprintIdentity(), () => {});
    assert.ok(profile.provider === 'opencode');
    const store = new FileManagementCommandStore(own.root);
    let nativeRuns = 0, factories = 0;
    const probes = new ModelProbeOwner({ store, fence: new ManagementResourceFence(store.list()), assertWriter() {},
      select: (id, revision) => own.targets.forSelection(id, revision).target,
      prepare: () => assert.fail('TEST fresh source must reach its owned preparation'),
      readinessOriginCurrent: (origin, input, current, proof) =>
        captureOpenCodeReadinessOrigin(origin, profile, input.providerId, current ?? (() => true), proof).isCurrent(),
    });
    t.after(() => probes.close());
    const management = controlledProbeManagement(own, probes, runtimeDigest('TEST-child-resource'),
      (_profile, _source, account) => () => {
        factories++; assert.ok(account?.hasAccount());
        return { timeoutMs: 60000, run: async () => { nativeRuns++; return true; }, close: async () => true,
          readiness: () => ({ ...readinessEvidence, accountDigest: account.digest }) };
      });
    const target = await management.prepareProfileTarget(profile, () => {});
    const now = Date.now(), cutoff = now + 170000;
    // Keep the original logical replay age independent of real KDF duration.
    t.mock.timers.enable({ apis: ['Date'], now });
    const parentId = 'TEST-retained-readiness-parent', parentContext = 'c'.repeat(64);
    const parentInput = { commandId: parentId, profileId: profile.profileId, configRevision: profile.configRevision,
      context: parentContext, providerId: material.providerId, modelId: member.model };
    const parentOrigin = await protectRetainedReadinessOrigin(material.origin, () => target.assertCurrent());
    const parentAccount = await prepareOpenCodeProbeAccount({ profile, input: parentInput, target,
      capturedOrigin: parentOrigin, isCurrent: () => true, assertOperationOriginal() {} });
    const parentScope = { schemaVersion: 1 as const, kind: 'native' as const,
      teamBindingDigest: runtimeDigest(own.team.definition.binding), actionDigest: runtimeDigest(parentId),
      selectionDigest: parentContext, sourceRevision: 'TEST-parent-source', rosterRevision: 'TEST-parent-roster',
      workspace: member.cwd, cutoff, destinationKeys: ['TEST-parent-destination'],
      mechanismDigest: target.mechanismDigest, accountDigest: parentAccount.digest };
    const parent = storedModelProbeSchema.parse({ schemaVersion: 1, kind: 'model.probe', ...target.target,
      ...parentInput, purpose: 'native-local-readiness-v1', localModelReadinessOrigin: parentOrigin,
      localModelReadinessPreparation: { ...material.anchor(parentOrigin, cutoff), anchorCommandId: parentId },
      readinessScope: parentScope, fingerprint: 'd'.repeat(64), phase: 'completed', resourceHeld: false,
      ok: true, expiresAt: cutoff, readiness: { context: parentContext,
        selectionDigest: target.target.selectionDigest, evidence: { ...readinessEvidence, accountDigest: parentAccount.digest } } });
    store.write(parent);
    const binding = { backendId: own.team.definition.binding.backendId, teamId: member.teamId,
      runId: 'TEST-readiness-original-run', memberId: member.memberId, generation: '1' };
    const { entry, launch } = await readinessMemberOriginal({ fixture: own, profile: member, binding,
      rosterRevision: 'TEST-readiness-roster', hostIncarnation: 'TEST-readiness-host',
      open: async () => assert.fail('TEST no Runtime allocation') });
    launchCleanup.seal = () => launch.seal();
    const retained = await capturePreparedModelReference({ management, profile: member,
      commandId: parentId, context: parentContext, kind: 'native', isCurrent: () => true });
    attachMemberModelReadiness({ launch, entry, reference: retained.reference, commandId: 'TEST-parent-attachment',
      actorDigest: runtimeDigest('TEST-actor'), inputDigest: runtimeDigest('TEST-parent-input'), cutoff });
    const nativeSource = await captureNativeRestartReadiness({ management, launch, entry, cutoff, isCurrent: () => true });
    const commandId = 'TEST-native-restart', payload = { memberId: member.memberId }, actorDigest = runtimeDigest('TEST-actor');
    const childId = 'action-probe-' + runtimeDigest({ commandId, team: runtimeDigest(own.team.definition.binding), members: [member.memberId] });
    let child: StoredModelProbe | undefined;
    if (mode !== 'fresh') {
      const identity = await PreparedTeamModelIdentity.prepare({ purpose: 'team-model-context-v2', profiles: [member],
        context: { commandId: childId, selection: { payload, targets: [{ binding }] }, actor: actorDigest },
        identity: own.captureFingerprintIdentity(), assertCurrent: nativeSource.assertCurrent });
      const selectionDigest = identity.fingerprint;
      const rawOrigin = { ...(mode === 'legacy replay' ? material.origin : parentOrigin), commandId, selectionDigest };
      const origin = mode === 'legacy replay' ? rawOrigin : await protectRetainedReadinessOrigin(rawOrigin, nativeSource.assertCurrent);
      const input = { ...parentInput, commandId: childId, context: selectionDigest };
      // Seed the retired source as stored history; never qualify it through today's live preparation.
      const account = mode === 'legacy replay' ? parentAccount : await prepareOpenCodeProbeAccount({
        profile, input, target, capturedOrigin: origin, isCurrent: () => true,
        assertOperationOriginal: nativeSource.assertCurrent });
      const anchor = { ...parent.localModelReadinessPreparation!, commandId, selectionDigest, anchorCommandId: childId,
        expiresAt: now + 150000, originDigest: managementDigest({ originalAggregate: [origin, { workspace: 'TEST-other-original' }] }) };
      child = storedModelProbeSchema.parse({ ...parent, ...input, localModelReadinessOrigin: origin,
        localModelReadinessPreparation: anchor, fingerprint: 'e'.repeat(64), expiresAt: now + 120000,
        readinessScope: { ...parentScope, actionDigest: runtimeDigest({ commandId, actor: actorDigest, inputDigest: runtimeDigest(payload) }),
          selectionDigest, sourceRevision: runtimeDigest(entry.team.capture ?? entry.team.definition),
          rosterRevision: runtimeDigest(binding), cutoff: now + 120000,
          destinationKeys: [runtimeDigest({ launchId: binding.runId, memberId: member.memberId })], accountDigest: account.digest },
        readiness: { context: selectionDigest, selectionDigest: target.target.selectionDigest,
          evidence: { ...readinessEvidence, accountDigest: account.digest } } });
      store.write(child);
      assert.notEqual(anchor.originDigest, managementDigest(origin), 'historical aggregate commitment differs from its stored subset');
    }
    const action = captureActionModelReadiness({ management, launch,
      targets: [{ entry, profile: member, binding, profileIdentity: entry.profileIdentity }], commandId, payload, actorDigest,
      nativeSource, admittedAt: mode === 'fresh' ? now : now - 70000, assertCurrent() {} });
    if (mode !== 'fresh') assert.equal(action.cutoff, now + 110000);
    const originalBytes = files(join(own.root, 'management-commands'));
    if (mode === 'legacy replay') {
      assert.ok(readinessOriginSources(child!.localModelReadinessOrigin!).filter(row => row.present)
        .every(row => !('fingerprintKdf' in row)));
      await assert.rejects(action.prepare(), { code: 'held' });
      assert.deepEqual(store.read(parentId), parent); assert.deepEqual(store.read(childId), child);
      assert.deepEqual(files(join(own.root, 'management-commands')), originalBytes,
        'retired source authority stays readable without rewrite, renewal, or another command');
      assert.equal(factories, 0); assert.equal(nativeRuns, 0);
    } else if (mode === 'parent drift' || mode === 'child drift' || mode === 'action expiry') {
      const crypto = observeReadinessCrypto(); t.after(crypto.restore);
      const entered = crypto.holdNext(), pending = action.prepare();
      const refused = mode === 'action expiry' ? assert.rejects(pending, { code: 'held' }) : assert.rejects(pending);
      const resume = await Promise.race([entered, pending.then(
        () => assert.fail('TEST child finished before the actual KDF barrier'),
        () => assert.fail('TEST child refused before the actual KDF barrier'))]);
      if (mode === 'action expiry') {
        assert.equal(Date.now(), now);
        assert.ok(action.cutoff < child!.readinessScope!.cutoff);
        t.mock.timers.setTime(action.cutoff);
      } else {
        const original = mode === 'parent drift' ? parent : child!;
        store.write({ ...original, expiresAt: original.expiresAt + 1 });
      }
      const changedBytes = files(join(own.root, 'management-commands'));
      if (mode === 'action expiry') assert.deepEqual(changedBytes, originalBytes);
      resume(); await refused;
      assert.deepEqual(files(join(own.root, 'management-commands')), changedBytes,
        'post-KDF refusal preserves the actual receipts without repair or another command');
      assert.equal(factories, 0); assert.equal(nativeRuns, 0);
    } else {
      const result = await action.prepare(); assert.ok(result.get(member.memberId));
      const actual = store.read(childId); assert.ok(actual?.kind === 'model.probe' && actual.localModelReadinessOrigin);
      assert.deepEqual(store.read(parentId), parent, 'reading the retained parent cannot rewrite its protected references or selection marker');
      if (mode === 'fresh') {
        assert.equal(factories, 1); assert.equal(nativeRuns, 1);
        assert.equal(actual.localModelReadinessPreparation!.originDigest, managementDigest(actual.localModelReadinessOrigin));
        for (const source of readinessOriginSources(actual.localModelReadinessOrigin).filter(row => row.present))
          assert.ok('fingerprintKdf' in source);
        assert.ok(readinessOriginSources(parentOrigin).filter(row => row.present).every(row => 'fingerprintKdf' in row));
      } else {
        assert.equal(factories, 0); assert.equal(nativeRuns, 0);
        assert.deepEqual(actual, child);
        assert.deepEqual(files(join(own.root, 'management-commands')), originalBytes);
        assert.ok(action.cutoff < child!.readinessScope!.cutoff, 'live cutoff is narrower without changing the committed replay tuple');
      }
    }
  }));

test('saved probe cost observation forwards original callbacks and nested sync work without private data', async t => {
  const output: string[] = [], secret = 'TEST-private-cost-material';
  let nested = false, calls = 0, callbacks = 0, tick = 0;
  const sink = t.mock.method(t, 'diagnostic', (value: string) => { output.push(value); });
  const clock = t.mock.method(performance, 'now', () => ++tick);
  const read = t.mock.method(fs, 'readSync', (function(this: typeof fs) {
    assert.equal(this, fs); calls++;
    if (nested) return 7;
    nested = true; try { return fs.readSync(0, Buffer.alloc(0), 0, 0, 0); } finally { nested = false; }
  }) as typeof fs.readSync);
  const derive = t.mock.method(crypto, 'scrypt', ((...args: unknown[]) => {
    const callback = args.at(-1) as (error: Error | null, bytes: Buffer) => void;
    callback(null, Buffer.from(secret));
  }) as typeof crypto.scrypt);
  const originalRead = fs.readSync, originalCrypto = crypto.scrypt, native = fs.realpathSync.native;
  try {
    await observeSavedProbeCost('adjacent-current', async () => {
      assert.equal(fs.realpathSync.native, native);
      assert.equal(fs.readSync(0, Buffer.alloc(0), 0, 0, 0), 7);
      crypto.scrypt(secret, 'TEST-salt', 32, (error, bytes) => {
        assert.equal(error, null); assert.equal(bytes.toString(), secret); callbacks++;
      });
    })(t);
    assert.equal(calls, 2); assert.equal(callbacks, 1); assert.equal(output.length, 1);
    assert.equal(fs.readSync, originalRead); assert.equal(crypto.scrypt, originalCrypto);
    assert.equal(fs.realpathSync.native, native); assert.ok(Buffer.byteLength(output[0]!) <= 4096);
    assert.equal(output[0]!.includes(secret), false);
    const report = JSON.parse(output[0]!).savedProbeCost as { incomplete: boolean; callbacks: number; pending: number;
      coverage: string; inclusiveRowsAreAdditive: boolean; syncUnionWallMs: number;
      rows: { name: string; calls: number; inclusiveWallMs: number }[] };
    assert.equal(report.coverage, 'observed-original-ports/best-effort'); assert.equal(report.incomplete, false);
    assert.equal(report.inclusiveRowsAreAdditive, false); assert.equal(report.pending, 0); assert.equal(report.callbacks, 1);
    const row = report.rows.find(value => value.name === 'fs.readSync')!;
    assert.equal(row.calls, 2); assert.ok(report.syncUnionWallMs < row.inclusiveWallMs);
    assert.equal(report.rows.find(value => value.name === 'scrypt')?.calls, 1);
  } finally { derive.mock.restore(); read.mock.restore(); clock.mock.restore(); sink.mock.restore(); syncBuiltinESMExports(); }
});

test('saved probe cost observation preserves original errors and refuses to restore over another wrapper', async t => {
  const originalError = new Error('TEST-private-original-cost-error'), output: string[] = [];
  const sink = t.mock.method(t, 'diagnostic', (value: string) => { output.push(value); });
  const read = t.mock.method(fs, 'readSync', (() => { throw originalError; }) as typeof fs.readSync);
  const clock = t.mock.method(performance, 'now', () => { throw new Error('TEST-private-observer-clock'); });
  const descriptor = Object.getOwnPropertyDescriptor(fs, 'readSync')!;
  try {
    await assert.rejects(observeSavedProbeCost('config-replacement', async () => {
      fs.readSync(0, Buffer.alloc(0), 0, 0, 0);
    })(t), error => error === originalError);
    assert.deepEqual(Object.getOwnPropertyDescriptor(fs, 'readSync'), descriptor);
    assert.equal(JSON.parse(output[0]!).savedProbeCost.incomplete, true);
    assert.equal(JSON.parse(output[0]!).savedProbeCost.wallMs, null);
    assert.equal(output[0]!.includes('TEST-private'), false); clock.mock.restore();
    const foreign = (() => 9) as typeof fs.readSync;
    await observeSavedProbeCost('child-fresh', async () => {
      Object.defineProperty(fs, 'readSync', { ...descriptor, value: foreign });
    })(t);
    assert.equal(fs.readSync, foreign); assert.equal(JSON.parse(output[1]!).savedProbeCost.incomplete, true);
    Object.defineProperty(fs, 'readSync', descriptor);
    sink.mock.restore();
    const brokenSink = t.mock.method(t, 'diagnostic', () => { throw new Error('TEST-private-observer-sink'); });
    try {
      await assert.rejects(observeSavedProbeCost('config-replacement', async () => {
        fs.readSync(0, Buffer.alloc(0), 0, 0, 0);
      })(t), error => error === originalError);
    } finally { brokenSink.mock.restore(); }
  } finally { Object.defineProperty(fs, 'readSync', descriptor); read.mock.restore(); clock.mock.restore(); sink.mock.restore(); syncBuiltinESMExports(); }
});

/** A prepared launcher must project the selected connection, without mutating its raw template. */
test('saved native launcher origin retains the source-selected Claude connection', async t => {
  const f = await fixture(t, true, undefined, undefined, true);
  const connection = await PreparedClaudeConnection.prepare({
    version: 1, mode: 'compatible', projectPath: f.root,
    baseUrl: 'http://127.0.0.1:18439', authToken: 'TEST-never-sent-token',
    credential: { source: 'app-vault', id: 'TEST-selected-key' }, apiKey: 'TEST-never-sent-key',
    configFile: captureClaudeConnectionFile(join(f.root, 'TEST-config.json')),
    keyFile: captureClaudeConnectionFile(join(f.root, 'TEST-key.json')),
  }, f.captureFingerprintIdentity(), () => {});
  const raw = structuredClone(f.profile.runtime!.providerTemplates![0]!);
  const published = await f.sources!.publish('TEST-source-selected-connection', connection);
  const captured = await f.runtime.captureLaunchModelProbe('TEST-imported-team', await f.selection(), 'start');
  assert.ok(captured.profile && captured.launcherSource);
  const flight = captured.launcherSource.prepare(f.captureFingerprintIdentity(), () => assert.equal(captured.isCurrent(), true));
  const prepared = await flight.result;
  assert.equal((await flight.settlement).confirmed, true);
  const origin = prepared.readProcessOrigin();
  assert.ok(origin);
  assert.equal(origin.revision, published.selection.revision);
  assert.deepEqual(origin.claudeConnection, connection.reference);
  const { teamId, projectId, workspaceId } = f.team.definition.scope;
  const original = f.sources!.index.captureRecipeSelection({
    slot: { kind: 'template', index: 0 }, scope: { teamId, projectId, workspaceId },
    projectPath: f.root, selection: { kind: 'reference', reference: {
      sourceId: published.selection.sourceId, revision: published.selection.revision,
    } },
  });
  const selected = f.sources!.index.prepareRecipeSelection(original, () => {});
  await selected.result;
  assert.equal((await selected.settlement).confirmed, true);
  const projected = f.sources!.index.preparedProcessOrigin(original, { ...raw, teamId, memberId: 'team-lead' });
  assert.deepEqual(projected?.claudeConnection, connection.reference);
  assert.deepEqual(f.profile.runtime!.providerTemplates![0], raw);
  f.stale();
  assert.throws(() => prepared.readProcessOrigin());
});
