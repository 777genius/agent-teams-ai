import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  lstatSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, parse as parsePath, sep } from 'node:path';
import { PassThrough } from 'node:stream';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { createFilesystemTeamOwner } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { FileTeamRegistryStore } from '../dist/adapters/team-registry/FileTeamRegistryStore.js';
import { FileRuntimeStore } from '../dist/adapters/runtime/FileRuntimeStore.js';
import { admitRegistryTeamNamespace } from '../dist/adapters/team-registry/admitRegistryTeamNamespace.js';
import { captureCreateTeamDraft } from '../dist/composition/captureCreateTeamDraft.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import { CreateTeamLaunchCoordinator } from '../dist/composition/CreateTeamLaunchCoordinator.js';
import { CreateTeamCaptureCache } from '../dist/composition/createTeamCaptureCache.js';
import { HostTeamProjectContexts } from '../dist/team-project-context/HostTeamProjectContexts.js';
import { ManagementFingerprintIdentity } from '../dist/composition/ManagementFingerprintIdentity.js';
import { ProviderManagementCoordinator } from '../dist/composition/ProviderManagementCoordinator.js';
import { createOpenCodeLocalModelReadiness } from '../dist/adapters/providers/OpenCodeLocalModelReadiness.js';
import { captureOpenCodeReadinessOrigin } from '../dist/adapters/providers/OpenCodeReadinessOrigin.js';
import { bindPreparedReadinessOrigin, protectRetainedReadinessOrigin } from '../dist/adapters/providers/PreparedOpenCodeReadinessOrigin.js';
import { executeTeamModelProbe, teamModelProbeMechanism } from '../dist/composition/teamLaunchModelProbe.js';
import { prepareOpenCodeProbeAccount } from '../dist/composition/openCodeProbeAccount.js';
import { PreparedTeamModelIdentity } from '../dist/composition/prepareTeamModelIdentity.js';
import { PreparedOpenCodeAccount } from '../dist/adapters/providers/PreparedOpenCodeAccount.js';
import { PreparedManagementTarget } from '../dist/management/PreparedManagementTarget.js';
import { managementDigest, managementValuesEqual } from '../dist/management/identity.js';
import { actualCaptureReadinessCommandId } from '../dist/team-launch/launchReadiness.js';
import { RuntimeTeamCoordinator } from '../dist/composition/RuntimeTeamCoordinator.js';
import { RuntimeOwner } from '../dist/runtime/RuntimeOwner.js';
import { RuntimeOwnerError } from '../dist/runtime/contracts.js';
import { TeamOwnerError } from '../dist/team/contracts.js';
import { createTeamHost } from '../dist/composition/TeamHost.js';
import { ModelProbeOwner } from '../dist/management/ModelProbeOwner.js';
import { ManagementResourceFence } from '../dist/management/ManagementResourceFence.js';
import { TeamRegistry } from '../dist/team-registry/TeamRegistry.js';
import { TeamLaunchError } from '../dist/team-launch/contracts.js';
import { ManagementCommandError } from '../dist/management/commandRecords.js';
import { digest } from '../dist/team/identity.js';
import { runtimeSourceSelectionFixture } from './fixtures/runtime-source-selection.ts';
import { prepareRuntimeTemplateFixture } from './fixtures/prepared-runtime-templates.ts';
import { stoppedDefinitionMembers } from './projectTeamFixture.ts';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';
import type { HostedTeam } from '../dist/composition/MemberEntry.js';
import type { CreateTeamLaunchPreparationInput } from '../dist/team-registry/createLaunchContracts.js';
import type { TeamLaunchRecord } from '../dist/team-launch/contracts.js';
import type { RuntimeBinding, RuntimeSessionRecord, RuntimeTransaction } from '../dist/runtime/contracts.js';
import type { Session } from '@agent-teams/provider-session-contracts';
import type { ProviderManagementProfile } from '../dist/management/profile.js';
import type { LocalModelReadinessPreparation, ReadinessSourceReference, ManagementTarget } from '../dist/management/commandRecords.js';
import type { ModelProbeInput, ModelProbePreparation, NativeModelProbePurpose } from '../dist/management/ModelProbeOwner.js';
import type { TeamProbeManagement } from '../dist/composition/captureTeamProbePreparation.js';
import type { ReadinessManagement } from '../dist/composition/PreparedModelReadinessSource.js';

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

for (const provider of ['claude', 'opencode'] as const) test(`per-project Create retains logical navigation and allocates only its original ${provider} child`, async (t) => {
  const f = await fixture(false, provider);
  let observation: ReturnType<typeof observeCreatePreparation> | undefined;
  f.input.draft.savedSettings.projectContextMode = 'per_project';
  try {
    const origin = await f.origin();
    await f.coordinator.prepare('start', f.input, origin); await f.green();
    if (provider === 'opencode') { await f.coordinator.prepare('start', f.input, origin); await f.green(); }
    assert.equal((await f.coordinator.prepare('read', f.input)).ready, true);
    const captured = provider === 'opencode' ? await f.coordinator.capture('TEST-project-create', f.input, 90000) : undefined;
    if (captured) {
      assert.equal(captured.partialCreated, true); assert.equal(f.opens(), 0);
      assert.ok(captured.execution, 'actual child was captured with the original create probes');
    }
    observation = observeCreatePreparation(t, f);
    const result = await f.coordinator.submit('TEST-project-create', f.input, captured
      ? { launchId: captured.launch.launchId, rosterRevision: captured.launch.rosterRevision } : undefined);
    const logical = result.creation.record, child = result.execution!;
    assert.ok(child); assert.notEqual(child.teamId, logical.teamId);
    assert.equal(logical.projectContextMode, 'per_project');
    assert.equal(child.projectContext?.logicalTeamId, logical.teamId);
    assert.equal(child.projectContext?.logicalHandleId, logical.binding.handleId);
    assert.equal(child.projectContext?.projectPath, realpathSync(f.input.draft.savedSettings.cwd));
    assert.equal(f.teams.get(logical.teamId)!.owner.runtimeCaptures(f.profile.principalId).length, 0);
    assert.equal(f.teams.get(child.teamId)!.owner.runtimeCaptures(f.profile.principalId).length, 1);
    await f.waitForOriginalAllocation(result.launch.members);
    assert.equal(f.opens(), 2);
    assert.ok(result.launch.members.every(row => row.binding?.teamId === child.teamId));
    const recovered = f.coordinator.lookup('TEST-project-create', f.input)!;
    assert.equal(recovered.execution?.teamId, child.teamId);
    assert.equal(recovered.launch.launchId, result.launch.launchId);
    assert.equal(f.registry.list('TEST-context').teams.length, 2);
    await f.coordinator.submit('TEST-project-create', f.input);
    assert.equal(f.opens(), 2, 'original retry never creates a replacement native session');
  } catch (error) { observation?.report(); throw error; }
  finally { try { observation?.restore(); } finally { await f.close(); } }
});

function observeCreatePreparation(t: TestContext, f: Awaited<ReturnType<typeof fixture>>) {
  type Event = { call: number; phase: string; state: 'started' | 'settled' | 'refused'; at: number;
    failure?: { kind: string; code?: string; reason?: string } };
  const events: Event[] = [], restorers: (() => void)[] = [];
  let calls = 0, dropped = 0;
  const owned = (cwd: string) => cwd === f.root || cwd.startsWith(f.root + sep);
  const record = (call: number, phase: string, state: Event['state'], error?: unknown) => {
    try {
      if (events.length === 64) { dropped++; return; }
      const failure = error instanceof ManagementCommandError ? { kind: 'management', code: error.code }
        : error instanceof TeamLaunchError ? { kind: 'team-launch', code: error.code,
          reason: /^[a-zA-Z0-9_:-]{1,80}$/u.test(error.reason) ? error.reason : 'other' }
          : { kind: error instanceof Error ? 'Error' : typeof error };
      events.push({ call, phase, state, at: Date.now(), ...(state === 'refused' ? { failure } : {}) });
    } catch { /* Passive observation cannot replace an original result or refusal. */ }
  };
  const observe = <T>(phase: string, run: () => Promise<T>): Promise<T> => {
    const call = ++calls;
    record(call, phase, 'started');
    let original: Promise<T>;
    try { original = run(); }
    catch (error) { record(call, phase, 'refused', error); throw error; }
    try {
      void original.then(() => record(call, phase, 'settled'), error => record(call, phase, 'refused', error));
    } catch { /* Installing an observation never changes the original Promise. */ }
    return original;
  };
  const restore = () => {
    let failed = false, failure: unknown;
    for (const restoreOriginal of restorers.splice(0).reverse()) {
      try { restoreOriginal(); }
      catch (error) { if (!failed) { failed = true; failure = error; } }
    }
    if (failed) throw failure;
  };
  try {
    const createTarget = PreparedManagementTarget.create;
    const targetCreation = t.mock.method(PreparedManagementTarget, 'create', function (
      this: typeof PreparedManagementTarget, ...args: Parameters<typeof PreparedManagementTarget.create>
    ) {
      return owned(args[0].cwd) ? observe('target-create', () => createTarget.apply(this, args))
        : createTarget.apply(this, args);
    });
    restorers.push(() => targetCreation.mock.restore());
    const prepareIdentity = PreparedTeamModelIdentity.prepare;
    const identity = t.mock.method(PreparedTeamModelIdentity, 'prepare', function (
      this: typeof PreparedTeamModelIdentity, ...args: Parameters<typeof PreparedTeamModelIdentity.prepare>
    ) {
      return args[0].profiles.length > 0 && args[0].profiles.every(profile => owned(profile.cwd))
        ? observe('identity:' + args[0].purpose, () => prepareIdentity.apply(this, args))
        : prepareIdentity.apply(this, args);
    });
    restorers.push(() => identity.mock.restore());
    const prepareTarget = f.modelReadiness.prepareProfileTarget;
    const target = t.mock.method(f.modelReadiness, 'prepareProfileTarget', function (
      this: typeof f.modelReadiness, ...args: Parameters<typeof prepareTarget>
    ) {
      return owned(args[0].cwd) ? observe('profile-target', () => prepareTarget.apply(this, args))
        : prepareTarget.apply(this, args);
    });
    restorers.push(() => target.mock.restore());
    const freshAccount = PreparedOpenCodeAccount.fresh;
    const account = t.mock.method(PreparedOpenCodeAccount, 'fresh', function (
      this: typeof PreparedOpenCodeAccount, ...args: Parameters<typeof PreparedOpenCodeAccount.fresh>
    ) {
      return owned(args[0].cwd) ? observe('account-fresh', () => freshAccount.apply(this, args))
        : freshAccount.apply(this, args);
    });
    restorers.push(() => account.mock.restore());
  } catch (error) {
    try { restore(); } finally { throw error; }
  }
  return {
    restore,
    report() {
      try { t.diagnostic(JSON.stringify({ kind: 'TEST-create-preparation', events, dropped })); }
      catch { /* The original test failure and cleanup retain their original ownership. */ }
    },
  };
}

// Complete TEST file references, computed independently of the bounded production reader.
function readinessReference(path: string, root: string): ReadinessSourceReference {
  const directories: unknown[] = [];
  let directory = parsePath(path).root;
  for (const part of ['', ...dirname(path).slice(directory.length).split(sep).filter(Boolean)]) {
    if (part) directory = join(directory, part);
    let stat;
    try { stat = lstatSync(directory); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return { path, root, present: false, digest: digest({ path, root, directories, missing: directory }) };
    }
    directories.push([directory, stat.dev, stat.ino, stat.mode, stat.uid]);
  }
  let stat;
  try { stat = lstatSync(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return { path, root, present: false, digest: digest({ path, root, directories, missing: path }) };
  }
  return { path, root, present: true, digest: digest({ path, root, directories,
    file: [stat.dev, stat.ino, stat.mode, stat.uid, stat.size, stat.mtimeMs, stat.ctimeMs, stat.nlink],
    bytes: createHash('sha256').update(readFileSync(path)).digest('hex'),
  }) };
}

async function fixture(withSources = false, provider: 'claude' | 'opencode' = 'claude', worktree = false) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-create-launch-')));
  for (const name of ['project', 'home', 'config']) mkdirSync(join(root, name));
  const profile: TeamHostProfile = {
    schemaVersion: 1,
    principalId: 'TEST-human',
    teams: [],
    creation: { contextIds: ['TEST-context'] },
    owner: {
      ownerId: 'TEST-owner',
      profileId: 'TEST-profile',
      revision: 'TEST-revision',
      storageRoot: root,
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
          teamId: 'TEST-template',
          memberId: 'TEST-template',
          principalId: 'TEST-template',
          sessionId: 'TEST-template',
          generation: 0,
          configRevision: 'TEST-template',
          accountBinding: 'TEST-account',
          model: 'TEST-model',
          cwd: join(root, 'project'),
          executable: { path: process.execPath, sha256: 'a'.repeat(64) },
          environment: {
            HOME: join(root, 'home'),
            CLAUDE_CONFIG_DIR: join(root, 'config'),
            PATH: '/TEST/bin',
          },
          nativeTools: [],
          autoAllowedTools: [],
          limits: {
            queuedInputs: 8,
            inputBytes: 4096,
            outputBytes: 8192,
            outputEvents: 128,
            pendingInteractions: 8,
            timeoutMs: 30_000,
          },
        },
      ],
    },
  };
  if (provider === 'opencode') {
    const template = profile.runtime!.providerTemplates![0]!;
    if (template.provider !== 'claude') assert.fail('expected original TEST Claude template');
    const { nativeTools: _tools, autoAllowedTools: _allowed, ...base } = template;
    profile.runtime!.providerTemplates = [runtimeMemberProfileSchema.parse({ ...base,
      provider, protocolRevision: '1.19.4', endpoint: 'http://127.0.0.1:19189',
      mcpPolicyPlugin: testPolicyPlugin(root), accountBinding: 'TEST-opencode-account',
      nativeOptions: { providerId: 'test-local', agent: 'build', variant: 'medium' },
      environment: { HOME: join(root, 'home'), XDG_CONFIG_HOME: join(root, 'config'),
        XDG_DATA_HOME: join(root, 'config'), XDG_CACHE_HOME: join(root, 'config') },
    })];
    writeFileSync(join(root, 'project', 'opencode.json'), JSON.stringify({ provider: {
      'test-local': { npm: '@ai-sdk/openai-compatible', options: { baseURL: 'https://example.test/v1', apiKey: 'TEST-only-key' } },
    } }));
  }
  if (worktree) {
    const git = (...args: string[]) => execFileSync('git', ['-C', join(root, 'project'), ...args], { stdio: 'pipe' });
    git('init', '-b', 'main');
    git('config', 'user.name', 'TEST');
    git('config', 'user.email', 'test@example.invalid');
    git('add', '.');
    git('commit', '-m', 'TEST captured OpenCode configuration');
  }
  let current = true,
    opens = 0,
    spends = 0;
  const assertCurrent = () => {
    if (!current) throw new TeamLaunchError('hold', 'TEST-writer');
  };
  // The fixture owns a fresh TEST root; production header-adoption policy is not bypassed.
  const identityStore = new ManagementFingerprintIdentity(root,
    { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId }, assertCurrent,
    new FileManagementCommandStore(root), assertCurrent);
  const identity = identityStore.capture();
  const captureFingerprintIdentity = () => { identity.assertCurrent(); return identity; };
  const sources = withSources
    ? await runtimeSourceSelectionFixture(profile, assertCurrent, captureFingerprintIdentity,
      saved => identityStore.captureOriginal(saved)) : undefined;
  let templates = await prepareRuntimeTemplateFixture(profile, captureFingerprintIdentity, assertCurrent);
  const captureTemplates = () => templates;
  const openedExecutables: string[] = [], probeProfiles: string[] = [];
  const allocatedMembers = new Map<string, number>();
  const allocationTimings = new Map<string, {
    providerCreatedAtMs: number; factoryOpenedAtMs?: number; readinessObservedAtMs?: number;
  }>();
  let resolveAllocated!: () => void;
  const allocated = new Promise<void>(resolve => { resolveAllocated = resolve; });
  const teams = new Map<string, HostedTeam>();
  const projectStores = new Map<string, TeamOwnerStore>();
  const registry = new TeamRegistry({
    ownerId: profile.owner.ownerId,
    profileId: profile.owner.profileId,
    principalId: profile.principalId,
    contextIds: profile.creation!.contextIds,
    staticTeams: [],
    store: new FileTeamRegistryStore(root, assertCurrent),
    assertWriter: assertCurrent,
    admit: (definition, fresh, published) =>
      admitRegistryTeamNamespace(root, definition.binding, fresh, published),
    attach: (definition) => {
      if (teams.has(definition.binding.teamId)) return;
      const projectStore = new TeamOwnerStore(root, definition.binding.teamName);
      projectStores.set(definition.binding.teamId, projectStore);
      const owner = createFilesystemTeamOwner({
        root,
        store: projectStore,
        binding: definition.binding,
        members: definition.members.map(({ memberId, name, role, settings, delivery }) => ({
          memberId,
          name,
          role,
          ...(settings === undefined ? {} : { settings }),
          ...(delivery === undefined ? {} : { delivery }),
        })),
        grants: definition.grants.map(({ principalId, memberName, permissions, revoked }) => ({
          principalId,
          memberName,
          permissions,
          ...(revoked === undefined ? {} : { revoked }),
        })),
        ...(definition.savedSettings === undefined
          ? {}
          : { savedSettings: definition.savedSettings }),
        assertRosterEditable: (members, excludeOpening) =>
          runtime.assertRosterEditable(definition.binding.teamId, members, excludeOpening),
      });
      teams.set(definition.binding.teamId, {
        definition,
        owner,
        connection: owner.connect(profile.principalId),
        operatorPrincipalId: profile.principalId,
      });
    },
  });
  const createRuntime = () =>
    new RuntimeTeamCoordinator({
      profile,
      modelReadiness,
      captureFingerprintIdentity, captureTemplates,
      ...(sources ? { sources: sources.index, initializeSources: () => sources.index.initialize() } : {}),
      teams,
      assertWriter: assertCurrent,
      createProvider: (context) => {
        const timing: { providerCreatedAtMs: number; factoryOpenedAtMs?: number; readinessObservedAtMs?: number } = {
          providerCreatedAtMs: Date.now(),
        };
        allocationTimings.set(context.profile.memberId, timing);
        opens++;
        openedExecutables.push(context.profile.executable.path);
        let ended!: () => void;
        const done = new Promise<void>((resolve) => {
          ended = resolve;
        });
        const driver: Session = {
          sessionRef: `TEST-${opens}`,
          submit: async () => ({ ok: false, code: 'unsupported' }),
          observe: async function* () {
            await done;
            yield* [];
          },
          respondToInteraction: async () => ({
            ok: false,
            code: 'unsupported',
          }),
          interrupt: async () => ({ ok: false, code: 'unsupported' }),
          checkReadiness: async () => {
            if (!allocatedMembers.has(context.profile.memberId)) {
              timing.readinessObservedAtMs = Date.now();
              allocatedMembers.set(context.profile.memberId, timing.readinessObservedAtMs);
            }
            if (allocatedMembers.size === 2) resolveAllocated();
            return { ok: true, value: undefined };
          },
          checkpoint: () => ({ ok: false, code: 'unsupported' }),
          close: async () => {
            ended();
            return { logicallyClosed: true, cleanup: 'confirmed' };
          },
        };
        return {
          factory: {
            open: async () => {
              timing.factoryOpenedAtMs ??= Date.now();
              return { driver, capabilities: [...context.request.requiredCapabilities] };
            },
          },
          isReady: () => false,
          seal() {},
          cleanup: async () => true,
        };
      },
    });
  let runtime: RuntimeTeamCoordinator;
  const targets = new ProviderManagementCoordinator([], assertCurrent, root, { captureFingerprintIdentity });
  const claude = targets.claude;
  const profiles = new Map<string, ProviderManagementProfile>();
  const store = new FileManagementCommandStore(root);
  const pending: Array<{ commandId: string; resolve(ok: boolean): void }> = [];
  let legacyTarget: ManagementTarget | undefined;
  const native = (
    input: ModelProbeInput, ownerCurrent: () => boolean, purpose?: NativeModelProbePurpose,
    origin?: Parameters<ModelProbePreparation>[3],
    prepared?: Parameters<typeof createOpenCodeLocalModelReadiness>[5]
  ) => {
    const ordinary = {
      timeoutMs: 90000,
      run: () => {
        spends++;
        probeProfiles.push(input.profileId);
        return new Promise<boolean>(resolve => pending.push({ commandId: input.commandId, resolve }));
      },
      close: async () => {
        const index = pending.findIndex(row => row.commandId === input.commandId);
        if (index >= 0) pending.splice(index, 1)[0]!.resolve(false);
        return true;
      },
    };
    const selected = profiles.get(input.profileId);
    if (selected?.provider !== 'opencode') return ordinary;
    assert.equal(purpose, 'native-local-readiness-v1');
    assert.ok(origin);
    assert.ok(prepared);
    return createOpenCodeLocalModelReadiness(selected, input, ownerCurrent, {
      ordinary(observe) { return { ...ordinary, async run() {
        observe({ id: input.providerId, npm: '@ai-sdk/openai-compatible',
          options: { baseURL: 'https://example.test/v1', apiKey: 'TEST-only-key' } });
        return ordinary.run();
      } }; },
      coordination() { assert.fail('keyed TEST source cannot start an authless coordination probe'); },
      fetchImpl: async () => { assert.fail('keyed TEST source cannot discover metadata'); },
    }, origin, prepared);
  };
  const probes = new ModelProbeOwner({
    store,
    fence: new ManagementResourceFence(store.list()),
    assertWriter: assertCurrent,
    select: (id, revision, original) => {
      if (legacyTarget?.profileId === id) return legacyTarget;
      const selected = profiles.get(id);
      return selected?.provider === 'opencode'
        ? targets.readinessTarget(selected, original) : claude.target(id, revision, original);
    },
    readinessOriginCurrent(origin, input, isCurrent = () => true, prepared) {
      const selected = profiles.get(input.profileId);
      return selected?.provider === 'opencode' &&
        captureOpenCodeReadinessOrigin(origin, selected, input.providerId, isCurrent, prepared).isCurrent();
    },
    prepare: native,
  });
  const modelReadiness: TeamProbeManagement & ReadinessManagement = {
    probes, captureFingerprintIdentity,
    readinessTarget: targets.readinessTarget.bind(targets),
    readinessMechanismDigest: targets.readinessMechanismDigest.bind(targets),
    prepareSelection: targets.prepareSelection.bind(targets),
    admitTeamProbeProfile(value) {
      profiles.set(value.profileId, structuredClone(value));
      targets.admitTeamProbeProfile(value);
    },
    async prepareProfileTarget(value, assertOperation) {
      modelReadiness.admitTeamProbeProfile(value);
      return targets.prepareProfileTarget(value, assertOperation);
    },
    async prepareTeamProbeAdmission(value, request, assertOperation, source, purpose, origin) {
      const selected = structuredClone(value), original = structuredClone({ request, source, purpose, origin });
      const target = await modelReadiness.prepareProfileTarget(selected, assertOperation);
      const isCurrent = () => {
        try {
          assertCurrent(); target.assertMatches(selected);
          return managementValuesEqual(profiles.get(selected.profileId), selected);
        } catch { return false; }
      };
      const check = () => {
        assertOperation();
        assert.equal(isCurrent(), true);
        assert.deepEqual({ request, source, purpose, origin }, original);
      };
      check();
      const account = selected.provider === 'opencode' ? await prepareOpenCodeProbeAccount({
        profile: selected, input: request, target, inputMode: 'probe', isCurrent,
        assertOperationOriginal: check, ...(origin ? { capturedOrigin: origin } : {}),
      }) : undefined;
      check();
      let consumed = false;
      const prepare: ModelProbePreparation = (next, ownerCurrent, nextPurpose, nextOrigin) => {
        assert.equal(consumed, false);
        assert.equal(ownerCurrent() && isCurrent(), true);
        assert.deepEqual({ request: next, source, purpose: nextPurpose, origin: nextOrigin }, original);
        account?.assertCurrent();
        consumed = true;
        return native(next, ownerCurrent, nextPurpose, nextOrigin, account ? { target, account } : undefined);
      };
      // Only the original native driver is controlled; target/account derivation and Owner are real.
      return { prepare: bindPreparedReadinessOrigin(prepare, account?.readinessOrigin),
        account: account?.hasAccount() ? account : undefined };
    },
  };
  runtime = createRuntime();
  await runtime.initialize();
  const projects = new HostTeamProjectContexts({ principalId: profile.principalId, registry,
    team: id => teams.get(id), store: team => projectStores.get(team.definition.binding.teamId)!, assertCurrent,
    assertStopped: team => runtime.assertRosterEditable(team.definition.binding.teamId, stoppedDefinitionMembers(team.definition.members)) });
  const createCoordinator = () =>
    new CreateTeamLaunchCoordinator({
      profile, captureTemplates,
      ...(sources ? { sources: sources.index } : {}),
      registry,
      projects,
      runtime,
      assertCurrent,
      team: (id) => teams.get(id),
      management: modelReadiness,
    });
  let coordinator = createCoordinator();
  const input: CreateTeamLaunchPreparationInput = {
    preparationId: 'TEST-preparation',
    draft: {
      contextId: 'TEST-context',
      teamName: 'TEST-created',
      savedSettings: {
        cwd: join(root, 'project'),
        providerId: 'anthropic',
        model: 'TEST-model',
        effort: 'medium',
        limitContext: true,
        prompt: 'TEST initial prompt',
      },
      members: [{ name: 'worker', memberSettings: { role: 'TEST role' } }],
    },
  };
  if (provider === 'opencode') {
    input.draft.savedSettings.providerId = 'opencode';
    input.draft.savedSettings.model = 'test-local/TEST-model';
  }
  if (worktree) {
    input.draft.savedSettings.worktree = 'test-b2-worktree';
    input.draft.members[0]!.memberSettings.isolation = 'worktree';
  }
  return {
    root,
    profile,
    sources,
    identity, captureTemplates,
    async prepareTemplates() { templates = await prepareRuntimeTemplateFixture(profile, captureFingerprintIdentity, assertCurrent); },
    assertCurrent,
    seedLegacyTarget: (value: ManagementTarget | undefined) => { legacyTarget = value; },
    openedExecutables,
    probeProfiles,
    input,
    get coordinator() {
      return coordinator;
    },
    get runtime() {
      return runtime;
    },
    registry,
    teams,
    store,
    probes,
    claude,
    modelReadiness,
    async origin(actual?: { workspace: string; commandId: string; selection: unknown }): Promise<LocalModelReadinessPreparation | undefined> {
      if (provider !== 'opencode') return undefined;
      const workspace = actual?.workspace ?? join(root, 'project'), selectedPath = join(workspace, 'opencode.json');
      return { remainingMs: 90000, origin: await protectRetainedReadinessOrigin({ schemaVersion: 1, kind: actual ? 'team' : 'create',
        ownerDigest: digest(profile.owner), contextId: input.draft.contextId,
        commandId: actual?.commandId ?? input.preparationId, selectionDigest: digest(actual?.selection ?? input),
        workspaces: [{ path: workspace, project: { selectedPath, invalid: false,
          sources: ['opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc']
            .map(name => readinessReference(join(workspace, name), workspace)),
          providers: [{ providerId: 'test-local', baseUrl: 'https://example.test/v1', preset: 'custom', hasConfiguredApiKey: true }],
        }, global: { notConsulted: 'project-precedence' } }], approval: { notConsulted: 'no-private-target' },
      }, () => { assertCurrent(); identity.assertCurrent(); }) };
    },
    opens: () => opens,
    spends: () => spends,
    originalAllocationTimes: () => [...allocationTimings].map(([memberId, timing]) => ({
      memberId, ...timing, allocatedAtMs: allocatedMembers.get(memberId),
    })),
    async waitForOriginalAllocation(members: { memberId: string; attempt: { deadlineMs: number } }[]) {
      const expected = members.map(({ memberId, attempt }) => ({ memberId, deadline: attempt.deadlineMs }));
      assert.equal(expected.length, 2);
      assert.equal(new Set(expected.map(row => row.memberId)).size, 2);
      assert.ok(expected.every(row => Number.isSafeInteger(row.deadline) && row.deadline > 0));
      const cutoff = Math.max(...expected.map(row => row.deadline));
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([allocated, new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('Original Create allocation deadline expired')),
            Math.max(0, cutoff - Date.now()));
        })]);
        assert.deepEqual([...allocatedMembers.keys()].sort(), expected.map(row => row.memberId).sort());
        for (const { memberId, deadline } of expected) {
          const observedAtMs = allocatedMembers.get(memberId)!, timing = allocationTimings.get(memberId);
          assert.ok(observedAtMs < deadline, 'allocation must precede its own original deadline: ' + JSON.stringify({
            memberId, deadlineMs: deadline, ...timing, observedAtMs, readinessDeltaMs: observedAtMs - deadline,
            ...(timing?.factoryOpenedAtMs === undefined ? {} : { factoryDeltaMs: timing.factoryOpenedAtMs - deadline }),
            ...(timing === undefined ? {} : { providerDeltaMs: timing.providerCreatedAtMs - deadline }),
          }));
        }
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    },
    async green() {
      const selected = pending.shift();
      assert.ok(selected, 'TEST original native probe must be running');
      selected.resolve(true);
      const original = store.read(selected.commandId);
      assert.ok(original?.kind === 'model.probe' && original.context);
      await probes.awaitPrepared(original.commandId, original.context);
    },
    invalidate() {
      current = false;
    },
    async restart() {
      await runtime.close();
      runtime = createRuntime();
      await runtime.initialize();
      coordinator = createCoordinator();
    },
    async close() {
      current = true;
      await probes.close();
      await targets.close();
      await runtime.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}

test('published source is shared by Create preflight and launch, while retained model defaults survive another publication', async () => {
  const f = await fixture(true);
  try {
    const selected = await f.sources!.publish('TEST-source-B');
    const preview = await captureCreateTeamDraft(f.profile, f.input, f.identity, f.assertCurrent, true, f.sources!.index, undefined, f.captureTemplates());
    assert.ok(preview.selections.every(row => row.selection.profile.executable.path === selected.executable.path));
    await f.coordinator.prepare('start', f.input);
    await f.green();
    assert.equal(f.probeProfiles[0], preview.selections[0]!.selection.profile.profileId);
    const created = await f.coordinator.submit('TEST-source-create', f.input);
    await f.waitForOriginalAllocation(created.launch.members);
    assert.deepEqual(f.openedExecutables, [selected.executable.path, selected.executable.path]);
    const team = f.teams.get(created.creation.record.teamId)!;
    const originalSources = f.runtime.readLaunchSourceSelections(created.creation.record.teamId, created.launch.launchId);
    assert.ok(originalSources.every(row => row.revision === selected.selection.revision));
    await f.sources!.publish('TEST-source-C');
    const retained = await f.runtime.captureLaunchModelProbe(created.creation.record.teamId, {
      launchId: created.launch.launchId,
      rosterRevision: created.launch.rosterRevision,
      memberId: team.definition.members[0]!.memberId,
      model: '__provider_default__',
      draft: { providerId: 'anthropic', target: { kind: 'lead' }, workspace: join(f.root, 'project') },
    }, 'start');
    assert.equal(retained.profile?.executable.path, selected.executable.path);
    assert.equal(retained.model, 'TEST-model');
    assert.equal(retained.isCurrent(), true);
    await f.coordinator.submit('TEST-source-create', f.input);
    assert.equal(f.opens(), 2);
    assert.equal(f.spends(), 1);
  } finally { await f.close(); }
});

// Regression: Desktop polled the full verified read every 200 ms while a group ran, and each one
// re-verified the whole protected draft, saturating the Host main thread during Create.
test('a waiting Create status observes only the running original group and re-verifies no draft', async (t) => {
  const f = await fixture();
  try {
    const started = await f.coordinator.prepare('start', f.input);
    const commandId = started.probes[0]!.commandId;
    assert.equal(started.probes[0]!.phase, 'running');
    const original = f.store.read(commandId);
    // The full read's draft verification: its protected capture (peek), the whole draft/source
    // re-check (prepareModels), the provider target and the original replay.
    const verifications = [
      t.mock.method(CreateTeamCaptureCache.prototype, 'peek'),
      t.mock.method(CreateTeamLaunchCoordinator.prototype as unknown as {
        prepareModels(...args: unknown[]): unknown;
      }, 'prepareModels'),
      t.mock.method(f.modelReadiness, 'prepareProfileTarget'),
      t.mock.method(ModelProbeOwner.prototype, 'startPrepared'),
    ];
    for (let poll = 0; poll < 25; poll++)
      assert.deepEqual(f.coordinator.status(commandId, f.input), { commandId, running: true });
    // Waiting polls recapture and re-verify no draft, source or provider target and change nothing.
    assert.deepEqual(verifications.map((mock) => mock.mock.callCount()), [0, 0, 0, 0]);
    assert.deepEqual(f.store.read(commandId), original);
    assert.equal(f.spends(), 1);
    // The full read still re-verifies all of them; it alone may project an outcome.
    assert.equal((await f.coordinator.prepare('read', f.input)).probes[0]!.phase, 'running');
    assert.ok(verifications.every((mock) => mock.mock.callCount() > 0));
    // Only an exact original command of this exact preparation is observable.
    assert.throws(() => f.coordinator.status('TEST-other-command', f.input), { code: 'invalid' });
    const other = structuredClone(f.input);
    other.preparationId = 'TEST-other-preparation';
    assert.throws(() => f.coordinator.status(commandId, other), { code: 'invalid' });
    const changed = structuredClone(f.input);
    changed.draft.savedSettings.prompt = 'TEST-foreign-intent';
    assert.throws(() => f.coordinator.status(commandId, changed), { code: 'conflict' });
    // The status admits only a creation context this Host profile serves, like the full read.
    const foreign = structuredClone(f.input);
    foreign.draft.contextId = 'TEST-foreign-context';
    assert.throws(() => f.coordinator.status(commandId, foreign), { code: 'forbidden' });
    await f.green();
    // A finished original is never "running"; only the full read reports its outcome.
    assert.deepEqual(f.coordinator.status(commandId, f.input), { commandId, running: false });
    assert.equal((await f.coordinator.prepare('read', f.input)).ready, true);
    assert.equal(f.spends(), 1);
    f.invalidate();
    assert.throws(() => f.coordinator.status(commandId, f.input), { code: 'hold' });
  } finally { await f.close(); }
});

test('source publication invalidates old Create proof but exact cancellation still settles its original intent', async () => {
  const f = await fixture(true);
  try {
    await f.sources!.publish('TEST-source-B');
    const running = await f.coordinator.prepare('start', f.input);
    await f.sources!.publish('TEST-source-C');
    await assert.rejects(f.coordinator.submit('TEST-source-create', f.input));
    assert.equal(existsSync(join(f.root, 'teams')), false);
    assert.equal(f.opens(), 0);
    const changed = structuredClone(f.input);
    changed.draft.savedSettings.prompt = 'TEST-foreign-intent';
    await assert.rejects(f.coordinator.prepare('cancel', changed), { code: 'conflict' });
    const cancelled = await f.coordinator.prepare('cancel', f.input);
    assert.equal(cancelled.probes[0]!.commandId, running.probes[0]!.commandId);
    assert.equal(cancelled.probes[0]!.phase, 'cancelled');
    assert.equal(f.spends(), 1);
    assert.equal((await f.coordinator.prepare('cancel', f.input)).probes[0]!.phase, 'cancelled');
  } finally { await f.close(); }
});

test('legacy seed probe receipts remain cancellable after the first source publication', async () => {
  const f = await fixture(true);
  try {
    const initial = await f.coordinator.prepare('read', f.input);
    const seed = await captureCreateTeamDraft(f.profile, f.input, f.identity, f.assertCurrent, true, undefined, undefined, f.captureTemplates());
    const recipe = seed.selections[0]!.recipe;
    // Historical profile IDs used raw JSON insertion order; the old draft/context used sorted digest.
    const key = 'team-probe-' + createHash('sha256').update(JSON.stringify(recipe)).digest('hex');
    const legacyProfile: ProviderManagementProfile = {
      ...teamModelProbeMechanism(recipe), profileId: key, configRevision: key,
    };
    if (legacyProfile.provider !== 'claude') assert.fail('TEST legacy seed is Claude');
    const selection = { ...seed.selections[0]!.selection, profile: legacyProfile };
    const draftDigest = digest({ owner: f.profile.owner, principalId: f.profile.principalId,
      draft: seed.input.draft, templates: f.profile.runtime!.providerTemplates });
    const context = digest({ draftDigest, preparationId: f.input.preparationId, selection });
    const roots = Object.fromEntries([
      ['cwd', legacyProfile.cwd], ['home', legacyProfile.environment.HOME!],
      ['config', legacyProfile.environment.CLAUDE_CONFIG_DIR!],
    ].map(([name, path]) => {
      const stat = lstatSync(path!);
      return [name, { path, dev: stat.dev, ino: stat.ino }];
    }));
    f.modelReadiness.admitTeamProbeProfile(legacyProfile);
    f.seedLegacyTarget({ profileId: key, configRevision: key,
      resourceId: managementDigest({ provider: 'claude', config: roots.config }),
      selectionDigest: managementDigest({ profile: legacyProfile, roots }) });
    try {
      f.probes.start({
        commandId: initial.probes[0]!.commandId,
        profileId: key, configRevision: key,
        providerId: selection.providerId, modelId: selection.model, context,
        ...(selection.effort === undefined ? {} : { effort: selection.effort }),
        ...(selection.context === undefined ? {} : { modelContext: selection.context }),
      });
    } finally { f.seedLegacyTarget(undefined); }
    const commandId = initial.probes[0]!.commandId;
    const path = join(f.root, 'management-commands', managementDigest(commandId) + '.json');
    const bytes = readFileSync(path);
    const original = f.store.read(commandId)!;
    assert.ok(original.kind === 'model.probe');
    assert.equal(original.selectionFingerprintKdf, undefined);
    assert.equal(original.readinessScope, undefined);
    assert.equal(f.probes.readContextual(commandId, context)!.phase, 'running');
    assert.throws(() => f.probes.readContextual(commandId, context + '-changed'), { code: 'conflict' });
    await assert.rejects(f.coordinator.prepare('read', f.input), { code: 'held' });
    await assert.rejects(f.coordinator.prepare('start', f.input), { code: 'held' });
    assert.deepEqual(f.store.read(commandId), original);
    assert.deepEqual(readFileSync(path), bytes, 'live replay refusal cannot relabel the old receipt');
    assert.equal(f.probes.readContextual(commandId, context)!.phase, 'running');
    assert.equal(f.spends(), 1);
    assert.equal(f.opens(), 0);
    await f.sources!.publish('TEST-legacy-to-B');
    assert.equal((await f.coordinator.prepare('cancel', f.input)).probes[0]!.phase, 'cancelled');
    assert.equal(f.store.read(commandId)!.selectionFingerprintKdf, undefined);
    assert.equal(f.probes.readContextual(commandId, context)!.phase, 'cancelled');
    assert.equal(f.spends(), 1);
    assert.equal(f.opens(), 0);
  } finally { await f.close(); }
});

test('an interrupted published Create preserves B and permits an explicit proved fresh Launch on C', async (t) => {
  const f = await fixture(true);
  const runtimeDirectory = join(f.root, 'runtime-sessions');
  const runtimeOpeningWrites = new Map<string, {
    binding: RuntimeBinding; writeEnteredAtMs: number; writeCompletedAtMs: number;
  }>();
  let restoreRuntimeStoreObservation: (() => void) | undefined;
  try {
    const originalFenced = FileRuntimeStore.prototype.fenced;
    // Case-only synchronous observation; no retained mock call history or additional store reads.
    FileRuntimeStore.prototype.fenced = function <T>(
      this: FileRuntimeStore, binding: RuntimeBinding, action: (transaction: RuntimeTransaction) => T
    ): T {
      const directory: unknown = Object.getOwnPropertyDescriptor(this, 'directory')?.value;
      if (directory !== runtimeDirectory) return (originalFenced<T>).call(this, binding, action);
      return (originalFenced<T>).call(this, binding, transaction => action({
        ...transaction,
        put(record, purpose) {
          if (record.phase !== 'opening' || record.custody !== 'unknown' || !record.openFingerprint)
            return transaction.put(record, purpose);
          const key = JSON.stringify([binding.backendId, binding.teamId, binding.runId, binding.memberId, binding.generation]);
          if (runtimeOpeningWrites.has(key)) return transaction.put(record, purpose);
          const writeEnteredAtMs = Date.now();
          const result = transaction.put(record, purpose);
          const writeCompletedAtMs = Date.now();
          runtimeOpeningWrites.set(key, { binding: { ...record.binding }, writeEnteredAtMs, writeCompletedAtMs });
          return result;
        },
      }));
    };
    restoreRuntimeStoreObservation = () => { FileRuntimeStore.prototype.fenced = originalFenced; };
    await f.sources!.publish('TEST-source-B');
    await f.coordinator.prepare('start', f.input);
    await f.green();
    const read = f.runtime.readLaunchSourceSelections.bind(f.runtime);
    let concurrent: Promise<unknown> | undefined;
    f.runtime.readLaunchSourceSelections = () => {
      assert.throws(() => f.coordinator.lookup('TEST-source-create', f.input), { reason: 'creation-pending' });
      concurrent = assert.rejects(f.coordinator.submit('TEST-source-create', f.input), { reason: 'creation-pending' });
      throw new TeamLaunchError('hold', 'TEST-interrupted-before-start');
    };
    await assert.rejects(f.coordinator.submit('TEST-source-create', f.input), { code: 'hold' });
    f.runtime.readLaunchSourceSelections = read;
    await concurrent;
    assert.equal(f.registry.list('TEST-context').teams.length, 1);
    assert.equal(f.opens(), 0);
    const selectedC = await f.sources!.publish('TEST-source-C');
    const renewed = { ...f.input, preparationId: 'TEST-source-C-preflight' };
    const partial = await f.coordinator.submit('TEST-source-create', renewed);
    assert.equal(partial.partialCreated, true);
    assert.equal(partial.launch.admission, undefined);
    assert.equal(partial.launch.startedAtMs, null);
    const teamId = partial.creation.record.teamId, team = f.teams.get(teamId)!;
    const records = new TeamOwnerStore(f.root, partial.creation.record.teamName);
    const oldPath = join(records.directory, 'launches', `${digest(partial.launch.launchId)}.json`);
    const oldBytes = readFileSync(oldPath);
    await f.restart();
    const cold = f.coordinator.lookup('TEST-source-create', renewed)!;
    assert.equal(cold.partialCreated, true);
    assert.equal(cold.launch.launchId, partial.launch.launchId);
    const view = await f.runtime.executeLaunch(teamId, 'model.configuration.read', 'TEST-next-model-read', {}) as {
      source: { sourceId: string; rosterRevision: string };
      members: Array<{ memberId: string }>;
    };
    assert.ok(view.source.sourceId.startsWith('saved-model-'));
    const checked = await f.runtime.captureLaunchModelProbe(teamId, {
      launchId: view.source.sourceId, rosterRevision: view.source.rosterRevision,
      memberId: view.members[0]!.memberId, model: 'TEST-model',
      draft: { providerId: 'anthropic', target: { kind: 'lead' }, workspace: join(f.root, 'project') },
    }, 'start');
    assert.equal(checked.profile?.provider, 'claude');
    assert.equal(checked.profile?.executable.path, selectedC.executable.path);
    assert.equal(checked.isCurrent(), true);
    const nativeProfile = checked.profile!;
    if (nativeProfile.provider !== 'claude') assert.fail('expected Claude probe');
    await f.modelReadiness.prepareProfileTarget(nativeProfile, () => { assert.equal(checked.isCurrent(), true); });
    const probeId = { commandId: 'TEST-fresh-launch-model', profileId: nativeProfile.profileId,
      configRevision: nativeProfile.configRevision };
    f.probes.start({ ...probeId, providerId: 'anthropic', modelId: checked.model, context: checked.context }, checked.isCurrent);
    await f.green();
    assert.equal(f.probes.read(probeId)?.ok, true);
    assert.equal(f.opens(), 0);
    assert.equal(f.spends(), 2);
    team.connection.replaceRoster({ commandId: 'TEST-fresh-roster', expectedRevision: team.connection.readRoster().revision,
      savedSettings: f.input.draft.savedSettings,
      members: f.input.draft.members.map(({ name, memberSettings }) => ({ name, ...memberSettings })) });
    const next = await f.runtime.executeLaunch(teamId, 'capture', 'TEST-fresh-capture', { rosterCommandId: 'TEST-fresh-roster' }) as {
      launch: { launchId: string; rosterRevision: string };
    };
    assert.ok(f.runtime.readLaunchSourceSelections(teamId, next.launch.launchId).every(row => row.revision === selectedC.selection.revision));
    const nextScope = { launchId: next.launch.launchId, rosterRevision: next.launch.rosterRevision };
    const started = await f.runtime.executeLaunch(teamId, 'start', 'TEST-fresh-start', nextScope);
    assert.ok(started && typeof started === 'object' && !Array.isArray(started));
    assert.equal(started.launchId, next.launch.launchId);
    assert.ok(Array.isArray(started.members));
    const members = started.members.map((member: unknown) => {
      assert.ok(member && typeof member === 'object' && 'memberId' in member && typeof member.memberId === 'string');
      assert.ok('attempt' in member && member.attempt && typeof member.attempt === 'object'
        && 'deadlineMs' in member.attempt && typeof member.attempt.deadlineMs === 'number');
      return { memberId: member.memberId, attempt: { deadlineMs: member.attempt.deadlineMs } };
    });
    try { await f.waitForOriginalAllocation(members); }
    catch (error) {
      let failureSnapshot: unknown;
      try {
        const readStartedAtMs = Date.now();
        const record = JSON.parse(readFileSync(join(records.directory, 'launches',
          `${digest(next.launch.launchId)}.json`), 'utf8')) as TeamLaunchRecord;
        failureSnapshot = { readStartedAtMs, readCompletedAtMs: Date.now(),
          launchId: record.definition.launchId, startCommandId: record.startCommandId, members: record.members };
      } catch (snapshotError) {
        failureSnapshot = { readFailure: String(snapshotError) };
      }
      try { t.diagnostic(JSON.stringify({ originalCLaunchFailure: failureSnapshot,
        admitted: { launchId: started.launchId, observedAtMs: started.observedAtMs, status: started.status,
          members: started.members } })); }
      catch { /* Preserve the original wait failure. */ }
      throw error;
    }
    finally { t.diagnostic(JSON.stringify({ originalMembers: members, events: f.originalAllocationTimes(),
      runtimeOpeningWrites: [...runtimeOpeningWrites.values()] })); }
    assert.deepEqual(f.openedExecutables, [selectedC.executable.path, selectedC.executable.path]);
    await f.runtime.executeLaunch(teamId, 'start', 'TEST-fresh-start', nextScope);
    // The original partial Create cannot regain editable custody while the fresh Launch runs.
    await assert.rejects(f.coordinator.submit('TEST-source-create', renewed), {
      code: 'hold',
      reason: 'creation-launch-unresolved',
    });
    assert.equal(f.opens(), 2);
    assert.deepEqual(readFileSync(oldPath), oldBytes);
    assert.equal(f.registry.list('TEST-context').teams.length, 1);
  } finally {
    try { restoreRuntimeStoreObservation?.(); }
    finally { await f.close(); }
  }
});

test('partial Create recovery classifies Runtime custody holds and preserves other failures', async (t) => {
  const f = await fixture(true);
  let restoreRelease: (() => void) | undefined;
  try {
    await f.coordinator.prepare('start', f.input);
    await f.green();
    const read = f.runtime.readLaunchSourceSelections.bind(f.runtime);
    f.runtime.readLaunchSourceSelections = () => {
      throw new TeamLaunchError('hold', 'TEST-interrupted-before-start');
    };
    try {
      await assert.rejects(f.coordinator.submit('TEST-create-error-contract', f.input),
        { code: 'hold', reason: 'TEST-interrupted-before-start' });
    } finally { f.runtime.readLaunchSourceSelections = read; }
    const partial = f.coordinator.lookup('TEST-create-error-contract', f.input);
    assert.equal(partial?.partialCreated, true);
    let fault: unknown;
    const release = RuntimeOwner.prototype.assertMemberReleased;
    const observation = t.mock.method(RuntimeOwner.prototype, 'assertMemberReleased', function (
      this: RuntimeOwner, ...args: Parameters<typeof release>
    ) {
      release.apply(this, args);
      if (fault !== undefined) throw fault;
    });
    restoreRelease = () => observation.mock.restore();
    fault = new RuntimeOwnerError('hold');
    assert.throws(() => f.coordinator.lookup('TEST-create-error-contract', f.input),
      (error: unknown) => error instanceof TeamLaunchError && error.code === 'hold' &&
        error.reason === 'creation-launch-unresolved');
    for (fault of [
      ...(['forbidden', 'conflict', 'invalid', 'busy'] as const).map(code => new RuntimeOwnerError(code)),
      new TeamOwnerError('hold'), new Error('TEST unrelated failure'), { code: 'hold' },
    ]) {
      assert.throws(() => f.coordinator.lookup('TEST-create-error-contract', f.input),
        (error: unknown) => error === fault);
    }
    fault = undefined;
    const recovered = f.coordinator.lookup('TEST-create-error-contract', f.input);
    assert.equal(recovered?.partialCreated, true);
    assert.equal(recovered?.launch.launchId, partial?.launch.launchId);
    assert.equal(f.opens(), 0);
    assert.equal(f.registry.list('TEST-context').teams.length, 1);
  } finally {
    try { restoreRelease?.(); }
    finally { await f.close(); }
  }
});

// Unauthorized or unsupported input becoming a Team, probe spend or captured session makes this red.
test('draft preflight rejects unsupported intent and foreign context before Team writes or probe spend', async () => {
  const f = await fixture();
  try {
    for (const change of [
      (input: CreateTeamLaunchPreparationInput) => {
        input.draft.savedSettings.cwd = '';
      },
      (input: CreateTeamLaunchPreparationInput) => {
        input.draft.contextId = 'foreign';
      },
      (input: CreateTeamLaunchPreparationInput) => {
        input.draft.savedSettings.providerId = 'codex';
      },
      (input: CreateTeamLaunchPreparationInput) => {
        input.draft.members[0]!.memberSettings.providerId = 'opencode';
      },
      (input: CreateTeamLaunchPreparationInput) => {
        input.draft.savedSettings.extraCliArgs = '--mcp-config=/TEST/foreign';
      },
      (input: CreateTeamLaunchPreparationInput) => {
        input.draft.members[0]!.memberSettings.mcpPolicy = {
          mode: 'strictAllowlist',
        };
      },
      (input: CreateTeamLaunchPreparationInput) => {
        input.draft.members[0]!.name = 'worker-2';
      },
    ]) {
      const input = structuredClone(f.input);
      change(input);
      await assert.rejects(f.coordinator.prepare('start', input));
      await assert.rejects(f.coordinator.submit('TEST-create', input));
    }
    assert.equal(f.spends(), 0);
    assert.equal(f.opens(), 0);
    assert.equal(existsSync(join(f.root, 'teams')), false);
    assert.deepEqual([...f.store.list()], []);
  } finally {
    await f.close();
  }
});

// Reads/duplicates spending twice, stale proof authorizing a Team, or changed drafts escaping the original record makes this red.
test('preparation reuses original scoped probe, binds the full draft and requires an unexpired green record', async () => {
  const f = await fixture();
  try {
    const empty = await f.coordinator.prepare('read', f.input);
    assert.equal(empty.ready, false);
    assert.equal(f.spends(), 0);
    assert.equal((await f.coordinator.prepare('start', f.input)).probes[0]!.phase, 'running');
    await f.coordinator.prepare('start', f.input);
    assert.equal(f.spends(), 1, 'identical members share one native probe');
    assert.equal(existsSync(join(f.root, 'teams')), false);
    assert.equal(f.opens(), 0);
    const altered = structuredClone(f.input);
    altered.draft.savedSettings.prompt = 'TEST changed prompt';
    await assert.rejects(
      f.coordinator.prepare('start', altered),
      (error: unknown) => error instanceof TeamLaunchError && error.code === 'conflict' &&
        error.reason === 'creation-probe-selection'
    );
    assert.equal(f.spends(), 1);
    await f.green();
    const green = await f.coordinator.prepare('read', f.input);
    assert.equal(green.ready, true);
    assert.equal(green.probes[0]!.commandId, green.probes[1]!.commandId);
    const saved = f.store.read(green.probes[0]!.commandId)!;
    if (saved.kind !== 'model.probe') throw new Error('Expected probe');
    f.store.write({ ...saved, expiresAt: Date.now() - 1 });
    assert.equal((await f.coordinator.prepare('read', f.input)).ready, false);
    await assert.rejects(f.coordinator.submit('TEST-create', f.input));
    assert.equal(existsSync(join(f.root, 'teams')), false);
    assert.equal(f.opens(), 0);
  } finally {
    await f.close();
  }
});

for (const mode of ['display', 'submit'] as const) {
  test('Create ' + mode + ' distinguishes acknowledged original completion during protected target read', async t => {
    const f = await fixture();
    try {
      const started = await f.coordinator.prepare('start', f.input);
      const commandId = started.probes[0]!.commandId;
      assert.equal(started.probes[0]!.phase, 'running');
      const original = f.store.read(commandId);
      assert.ok(original?.kind === 'model.probe' && original.selectionFingerprintKdf);
      const prepare = f.modelReadiness.prepareProfileTarget.bind(f.modelReadiness);
      let completed = false;
      t.mock.method(f.modelReadiness, 'prepareProfileTarget', async (...args: Parameters<typeof prepare>) => {
        assert.equal(args[0].profileId, original.profileId);
        assert.equal(f.store.read(commandId)?.phase, 'running');
        args[1]();
        if (!completed) {
          completed = true;
          await f.green(); // The same already admitted native owner publishes its acknowledged terminal row.
        }
        return prepare(...args);
      });
      if (mode === 'display') {
        const shown = await f.coordinator.prepare('read', f.input);
        assert.equal(shown.ready, true);
        assert.ok(shown.probes.every(row => row.commandId === commandId && row.phase === 'completed' && row.ok));
      } else {
        await assert.rejects(f.coordinator.submit('TEST-create-during-completion', f.input), { code: 'hold' });
      }
      assert.equal(completed, true);
      assert.equal(f.spends(), 1);
      assert.equal(f.opens(), 0);
      assert.equal(existsSync(join(f.root, 'teams')), false);
      const final = f.store.read(commandId);
      assert.ok(final?.kind === 'model.probe' && final.phase === 'completed' && final.ok && !final.resourceHeld);
      assert.equal(final.fingerprint, original.fingerprint);
      assert.deepEqual([...f.store.list()], [final]);
    } finally { await f.close(); }
  });
}

// A replaced cwd retaining the old green admission would authorize a different project inode.
test('submit revalidates the original green target identity before any registry mutation', async () => {
  const f = await fixture();
  try {
    await f.coordinator.prepare('start', f.input);
    await f.green();
    renameSync(join(f.root, 'project'), join(f.root, 'original-project'));
    mkdirSync(join(f.root, 'project'));
    await assert.rejects(f.coordinator.submit('TEST-create', f.input));
    assert.equal(existsSync(join(f.root, 'teams')), false);
    assert.equal(f.opens(), 0);
    assert.equal(f.spends(), 1);
  } finally {
    await f.close();
  }
});

// A fresh preparation may renew proof, but a lost original running receipt must never spend again.
test('cancelled original proof is retained and a new preparation renews without allocating a Team', async () => {
  const f = await fixture();
  try {
    await f.coordinator.prepare('start', f.input);
    const cancelled = await f.coordinator.prepare('cancel', f.input);
    assert.equal(cancelled.probes[0]!.phase, 'cancelled');
    await f.coordinator.prepare('start', f.input);
    assert.equal(f.spends(), 1);
    const next = { ...f.input, preparationId: 'TEST-fresh-proof' };
    await f.coordinator.prepare('start', next);
    assert.equal(f.spends(), 2);
    assert.equal(existsSync(join(f.root, 'teams')), false);
    assert.equal(f.opens(), 0);
    const rows = [...f.store.list()];
    assert.equal(rows.length, 2);
    assert.equal(
      rows.some((row) => row.commandId === cancelled.probes[0]!.commandId),
      true
    );
  } finally {
    await f.close();
  }
});

// Renewal changing registry identity, duplicate starts/prompts, or old expired proof blocking original read makes this red.
test('submit uses original registry/roster/capture/start receipts and recovers same-ID admission after proof expiry', async (t) => {
  const openSession = RuntimeOwner.prototype.openSession;
  t.mock.method(RuntimeOwner.prototype, 'openSession', function (
    this: RuntimeOwner, ...args: Parameters<RuntimeOwner['openSession']>
  ) {
    const original = openSession.apply(this, args);
    void original.catch(error => {
      try { t.diagnostic('original Runtime open rejected: ' +
        (error instanceof Error ? error.stack ?? error.message : String(error)).slice(0, 8192)); }
      catch { /* Evidence cannot alter settlement of the original Promise. */ }
    });
    return original;
  });
  for (const { provider, worktree } of [
    { provider: 'claude', worktree: false },
    { provider: 'opencode', worktree: false },
    { provider: 'opencode', worktree: true },
  ] as const) {
    const f = await fixture(false, provider, worktree);
    let observation: ReturnType<typeof observeCreatePreparation> | undefined;
    const preparationProbeCount = provider === 'opencode' ? 2 : 1;
    try {
      assert.equal(f.coordinator.lookup('TEST-create', f.input), null);
      const origin = await f.origin();
      const first = await f.coordinator.prepare('start', f.input, origin);
      await f.green();
      if (provider === 'opencode') {
        const next = await f.coordinator.prepare('start', f.input, origin);
        assert.equal(next.probes[0]!.commandId, first.probes[0]!.commandId);
        assert.equal(next.probes[0]!.phase, 'completed');
        assert.equal(next.probes[1]!.phase, 'running');
        assert.notEqual(next.probes[0]!.commandId, next.probes[1]!.commandId,
          'the original worker role retains its distinct full native recipe');
        assert.ok(next.probes[1]!.expiresAt <= first.probes[0]!.expiresAt,
          'the next original group cannot renew the first preparation cutoff');
        await f.green();
      }
      const prepared = await f.coordinator.prepare('read', f.input);
      assert.equal(prepared.ready, true);
      const captured = provider === 'opencode'
        ? await f.coordinator.capture('TEST-create', f.input, 90000) : undefined;
      if (captured) {
        assert.equal(captured.partialCreated, true);
        assert.equal(f.opens(), 0, 'materializing the original capture cannot allocate a Session');
        assert.equal(f.spends(), preparationProbeCount, 'capture retains both original recipes without another model input');
      }
      if (worktree) {
        assert.ok(captured);
        const teamId = captured.creation.record.teamId, team = f.teams.get(teamId)!;
        const expected = { launchId: captured.launch.launchId, rosterRevision: captured.launch.rosterRevision };
        const view = f.runtime.readModelReadinessCapture(teamId, expected)!;
        assert.equal(view.targets.length, 2);
        const records = new TeamOwnerStore(f.root, captured.creation.record.teamName);
        const path = `launches/${digest(captured.launch.launchId)}.json`;
        const before = records.read<TeamLaunchRecord>(path)!;
        assert.equal(before.readiness?.groups.length, preparationProbeCount, 'each original project recipe retains its own preparation');
        const cutoff = before.readiness!.capture!.cutoff;
        const configuration = await f.runtime.executeLaunch(teamId, 'configuration.read', 'TEST-actual-read',
          { launchId: expected.launchId }) as {
          members: Array<{ memberId: string; selected: { workspace: string; model: string; effort?: string } | null }>;
        };
        for (const target of view.targets) {
          const selected = configuration.members.find(row => row.memberId === target.memberId)!.selected!;
          assert.notEqual(selected.workspace, target.originalWorkspace);
          assert.equal(target.originalWorkspace, join(f.root, 'project'));
          const commandId = actualCaptureReadinessCommandId(view.preparationId, view.captureCommandId, target.memberId);
          const payload = { ...expected, memberId: target.memberId, model: selected.model,
            ...(selected.effort === undefined ? {} : { effort: selected.effort }) };
          const handleId = 'TEST-create-worktree', scope = team.definition.scope;
          const spent = f.spends();
          await assert.rejects(executeTeamModelProbe({ runtime: f.runtime, management: f.modelReadiness, teamId,
            commandId, payload, action: 'start', readiness: { owner: f.profile.owner, handleId, scope,
              preparation: (await f.origin({ workspace: target.originalWorkspace, commandId,
                selection: { handleId, scope, payload } }))! } }));
          assert.equal(f.spends(), spent, 'original project policy cannot authorize the actual worktree');
          await executeTeamModelProbe({ runtime: f.runtime, management: f.modelReadiness, teamId,
            commandId, payload, action: 'start', readiness: { owner: f.profile.owner, handleId, scope,
              preparation: (await f.origin({ workspace: selected.workspace, commandId, selection: { handleId, scope, payload } }))! } });
          await f.green();
          const child = f.store.read(commandId);
          assert.ok(child?.kind === 'model.probe');
          assert.equal(child.readiness?.evidence.decision, 'allow');
          assert.equal(child.readinessScope?.workspace, selected.workspace);
          assert.ok(child.expiresAt <= cutoff);
          assert.equal(f.opens(), 0, 'actual-cwd proof precedes the original allocation');
        }
        assert.equal(records.read<TeamLaunchRecord>(path)!.readiness!.capture!.cutoff, cutoff);
      }
      observation = observeCreatePreparation(t, f);
      const result = await f.coordinator.submit('TEST-create', f.input, captured && {
        launchId: captured.launch.launchId, rosterRevision: captured.launch.rosterRevision,
      });
      assert.equal(result.creation.phase, 'published');
      // Both OpenCode modes now perform private asynchronous preparation before opening.
      // Observe the original allocation event, still inside each captured attempt deadline.
      await f.waitForOriginalAllocation(result.launch.members);
      await tick();
      assert.equal(f.opens(), 2);
      const team = f.teams.get(result.creation.record.teamId)!;
      assert.equal(team.owner.runtimeCaptures(f.profile.principalId).length, 1);
      assert.equal((team.connection.readSnapshot() as { messages: unknown[] }).messages.length, 1);
      const originalProbes = [...f.store.list()].filter(row => row.kind === 'model.probe')
        .filter(row => provider !== 'opencode' || row.readinessScope?.kind === 'create');
      assert.equal(originalProbes.length, preparationProbeCount);
      const probe = originalProbes[0]!;
      if (probe.kind !== 'model.probe') throw new Error('Expected probe');
      if (provider === 'opencode') {
        for (const original of originalProbes) {
          assert.equal(original.readiness?.evidence.decision, 'allow');
          assert.equal(original.readiness?.evidence.ordinary, 'confirmed');
          assert.equal(original.resourceHeld, false);
        }
        const record = new TeamOwnerStore(f.root, result.creation.record.teamName)
          .read<TeamLaunchRecord>(`launches/${digest(result.launch.launchId)}.json`)!;
        assert.deepEqual(record.readiness?.consumers.map(row => row.disposition), ['consumed', 'consumed']);
        if (worktree) {
          assert.equal(record.readiness!.groups.length, 2, 'only the two used actual-cwd references occupy destination slots');
          assert.ok(record.readiness!.groups.every(row => !originalProbes.some(probe => row.commandId === probe.commandId)));
          assert.ok(record.readiness!.consumers.every(row => row.groupCommandId ===
            actualCaptureReadinessCommandId(record.readiness!.capture!.preparationId,
              record.readiness!.capture!.commandId, row.memberId)));
          for (const original of originalProbes) assert.equal(f.store.read(original.commandId)!.fingerprint, original.fingerprint,
            'replacing an unused parent reference preserves the original probe record');
        } else for (const consumer of record.readiness!.consumers) {
          const member = team.definition.members.find(row => row.memberId === consumer.memberId);
          assert.ok(member);
          const original = prepared.probes.find(row => row.memberName === member.name);
          assert.ok(original);
          assert.equal(consumer.groupCommandId, original.commandId);
        }
      }
      for (const original of f.store.list()) {
        if (original.kind === 'model.probe') f.store.write({ ...original, expiresAt: Date.now() - 1 });
      }
      f.profile.owner.revision = 'TEST-next-host-revision';
      await f.restart();
      const renewal = { ...f.input, preparationId: 'TEST-renewal-no-probe' };
      const original = f.coordinator.lookup('TEST-create', renewal)!;
      assert.equal(original.creation.record.teamId, result.creation.record.teamId);
      const duplicate = await f.coordinator.submit('TEST-create', renewal);
      assert.equal(duplicate.launch.launchId, result.launch.launchId);
      await tick();
      assert.equal(f.opens(), 2);
      assert.equal(f.spends(), preparationProbeCount + (worktree ? 2 : 0));
      assert.equal((team.connection.readSnapshot() as { messages: unknown[] }).messages.length, 1);
      const altered = structuredClone(renewal);
      altered.draft.savedSettings.prompt = 'TEST changed';
      assert.throws(() => f.coordinator.lookup('TEST-create', altered));
      await assert.rejects(f.coordinator.submit('TEST-create', altered));
      assert.equal(f.registry.list('TEST-context').teams.length, 1);
      f.invalidate();
      assert.throws(() => f.coordinator.lookup('TEST-create', f.input));
    } catch (error) {
      observation?.report();
      t.diagnostic(JSON.stringify({ provider, worktree, opens: f.opens(), spends: f.spends(),
        ownerRevision: f.profile.owner.revision,
        originalAllocationTimes: f.originalAllocationTimes(),
        originalFailure: error instanceof Error ? error.stack : String(error) }));
      try {
        const runtimeRoot = join(f.root, 'runtime-sessions');
        const runtimeRecords = readdirSync(runtimeRoot).flatMap(member =>
          readdirSync(join(runtimeRoot, member)).filter(file => file.endsWith('.json'))
            .map(file => JSON.parse(readFileSync(join(runtimeRoot, member, file), 'utf8')) as RuntimeSessionRecord));
        const launches = [...f.teams.values()].flatMap(team => {
          const directory = join(f.root, 'teams', team.definition.binding.teamName, '.host-owner', 'launches');
          return existsSync(directory) ? readdirSync(directory).filter(file => file.endsWith('.json'))
            .map(file => JSON.parse(readFileSync(join(directory, file), 'utf8')) as TeamLaunchRecord) : [];
        });
        t.diagnostic(JSON.stringify({ probes: [...f.store.list()].filter(row => row.kind === 'model.probe')
          .map(({ commandId, fingerprint, phase, ok, resourceHeld, expiresAt, readinessScope, readinessRetired }) =>
            ({ commandId, fingerprint, phase, ok, resourceHeld, expiresAt, readinessScope, readinessRetired })),
          runtime: runtimeRecords.map(({ binding, profileId, hostIncarnation, phase, custody, sealed, nativeReady,
            closeClaimed, diagnostic, inputs }) => ({ binding, profileId, hostIncarnation, phase, custody,
            sealed, nativeReady, closeClaimed, diagnostic,
            inputs: inputs.map(({ operationRef, phase }) => ({ operationRef, phase })) })),
          launches: launches.map(({ definition, startCommandId, readiness, members }) =>
            ({ launchId: definition.launchId, startCommandId, readiness, members })) }));
      } catch (snapshotError) {
        t.diagnostic(`Original failure snapshot unavailable: ${String(snapshotError)}`);
      }
      throw error;
    } finally {
      try { observation?.restore(); } finally { await f.close(); }
    }
  }
});

// A forged captured owner reaching the new host-scoped entrypoints makes this red.
test('Host creation methods reject a foreign captured owner without any native allocation', async () => {
  const f = await fixture();
  const input = new PassThrough(),
    output = new PassThrough();
  const lines = createInterface({ input: output });
  const frames = lines[Symbol.asyncIterator]();
  const host = createTeamHost(f.profile, { input, output });
  let id = 0;
  try {
    input.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: ++id,
        method: 'host.handshake',
        params: { protocolVersion: 1 },
      }) + '\n'
    );
    await frames.next();
    for (const method of ['prepare', 'probe.read', 'probe.status', 'probe.cancel', 'submit', 'lookup']) {
      input.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: ++id,
          method: `team.creation.${method}`,
          params: {
            owner: { ...f.profile.owner, revision: 'foreign' },
            commandId: 'TEST-command',
            payload: f.input,
          },
        }) + '\n'
      );
      const result = JSON.parse((await frames.next()).value!).result;
      assert.equal(result.ok, false);
      assert.equal(result.code, 'forbidden');
    }
    assert.equal(existsSync(join(f.root, 'teams')), false);
  } finally {
    await host.dispose();
    lines.close();
    await f.close();
  }
});

test('Create compiles the same mixed-provider form into private member model checks without Team or native allocation', async () => {
  const f = await fixture();
  try {
    const claude = f.profile.runtime!.providerTemplates![0]!;
    const common = {
      teamId: claude.teamId,
      memberId: claude.memberId,
      principalId: claude.principalId,
      sessionId: claude.sessionId,
      generation: 0,
      configRevision: 'TEST-recipe',
      cwd: claude.cwd,
      executable: claude.executable,
      limits: claude.limits,
      model: 'TEST-model',
    };
    f.profile.runtime!.providerTemplates!.push(
      runtimeMemberProfileSchema.parse({
        ...common,
        provider: 'codex',
        protocolRevision: '0.162.0',
        accountBinding: 'TEST-codex-account',
        environment: {
          HOME: join(f.root, 'home'),
          CODEX_HOME: join(f.root, 'config'),
        },
        nativeOptions: {
          approvalPolicy: 'never',
          sandbox: 'read-only',
          modelProvider: 'TEST-local',
          reasoningEffort: 'minimal',
          fastMode: true,
        },
      }),
      runtimeMemberProfileSchema.parse({
        ...common,
        provider: 'opencode',
        mcpPolicyPlugin: testPolicyPlugin(f.root),
        protocolRevision: '1.19.4',
        accountBinding: 'TEST-opencode-account',
        endpoint: 'http://127.0.0.1:19189',
        environment: {
          HOME: join(f.root, 'home'),
          XDG_CONFIG_HOME: join(f.root, 'config'),
          XDG_DATA_HOME: join(f.root, 'config'),
          XDG_CACHE_HOME: join(f.root, 'config'),
        },
        nativeOptions: { providerId: 'TEST-local', agent: 'build', variant: 'high' },
      })
    );
    f.input.draft.savedSettings.fastMode = 'on';
    f.input.draft.savedSettings.skipPermissions = false;
    f.input.draft.members = [
      {
        name: 'codex-worker',
        memberSettings: { providerId: 'codex', model: 'TEST-codex', effort: 'ultra' },
      },
      {
        name: 'opencode-worker',
        memberSettings: {
          providerId: 'opencode',
          model: 'TEST-local/TEST-open',
          effort: 'low',
        },
      },
    ];
    await f.prepareTemplates();
    const first = await captureCreateTeamDraft(f.profile, f.input, f.identity, f.assertCurrent, true, undefined, undefined, f.captureTemplates());
    assert.deepEqual(
      first.selections.map(({ selection }) => [
        selection.profile.provider,
        selection.profile.accountBinding,
        selection.providerId,
        selection.model,
      ]),
      [
        ['claude', 'TEST-account', 'anthropic', 'TEST-model'],
        ['codex', 'TEST-codex-account', 'codex', 'TEST-codex'],
        ['opencode', 'TEST-opencode-account', 'TEST-local', 'TEST-open'],
      ]
    );
    assert.equal(first.selections[1]!.selection.profile.provider, 'codex');
    const codex = first.selections[1]!.selection.profile;
    if (codex.provider !== 'codex') assert.fail('TEST-codex');
    assert.equal(codex.reasoningEffort, 'ultra');
    assert.equal(codex.fastMode, true);
    const opencode = first.selections[2]!.selection.profile;
    if (opencode.provider !== 'opencode') assert.fail('TEST-opencode');
    assert.equal(opencode.variant, 'low');
    assert.deepEqual(
      first.selections.map((row) => row.selection.effort),
      ['medium', 'ultra', 'low']
    );
    const same = await captureCreateTeamDraft(f.profile, f.input, f.identity, f.assertCurrent, true, undefined, undefined, f.captureTemplates());
    const { assertCurrent: firstCurrent, ...firstValue } = first;
    const { assertCurrent: sameCurrent, ...sameValue } = same;
    // Each capture carries its own liveness closures (distinct references by design); the captured
    // values themselves must be identical.
    const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
    assert.deepEqual(plain(sameValue), plain(firstValue));
    firstCurrent(); sameCurrent();
    f.profile.runtime!.providerTemplates![1]!.accountBinding = 'TEST-new-account';
    await f.prepareTemplates();
    assert.notEqual((await captureCreateTeamDraft(f.profile, f.input, f.identity, f.assertCurrent, true, undefined, undefined, f.captureTemplates())).draftDigest, first.draftDigest);
    f.input.draft.members[1]!.memberSettings.model = 'foreign/TEST-open';
    const foreign = (await captureCreateTeamDraft(f.profile, f.input, f.identity, f.assertCurrent, true, undefined, undefined, f.captureTemplates())).selections[2]!.selection;
    assert.deepEqual(
      [foreign.providerId, foreign.model, foreign.profile.accountBinding],
      ['foreign', 'TEST-open', 'TEST-opencode-account']
    );
    assert.equal(f.teams.size, 0);
    assert.equal(f.opens(), 0);
    assert.equal(f.spends(), 0);
  } finally {
    await f.close();
  }
});

test('worktree draft model preflight accepts existing controls without creating Git worktrees or a Team', async () => {
  const f = await fixture();
  try {
    const input = structuredClone(f.input);
    input.draft.savedSettings.worktree = 'TEST-named';
    input.draft.members[0]!.memberSettings.isolation = 'worktree';
    const captured = await captureCreateTeamDraft(f.profile, input, f.identity, f.assertCurrent, true, undefined, undefined, f.captureTemplates());
    assert.equal(captured.selections.length, 2);
    assert.equal(existsSync(join(f.root, 'teams')), false);
    assert.equal(existsSync(join(f.root, '.host-worktrees')), false);
    assert.equal(f.opens(), 0);
    assert.equal(f.spends(), 0);
  } finally {
    await f.close();
  }
});

function testPolicyPlugin(root: string) {
  const path = join(root, 'TEST-opencode-policy.js'),
    bytes = 'export default async () => ({})\n';
  writeFileSync(path, bytes);
  return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
}
