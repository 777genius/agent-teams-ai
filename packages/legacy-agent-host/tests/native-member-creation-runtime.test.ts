import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import { mkdtempSync, realpathSync, rmSync, mkdirSync, writeFileSync, unlinkSync, existsSync, renameSync, readFileSync } from 'node:fs';
import { CapturedClaudeMcpCatalogReader } from '../dist/mcp-catalog/captureClaudeCatalog.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { RuntimeTeamCoordinator } from '../dist/composition/RuntimeTeamCoordinator.js';
import { ProviderManagementCoordinator } from '../dist/composition/ProviderManagementCoordinator.js';
import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { PreparedRuntimeRecipeTemplates } from '../dist/composition/PreparedRuntimeRecipeTemplates.js';
import { nativeMemberRuntimeCaptureSchema } from '../dist/composition/nativeMemberRuntimeCapture.js';
import { restoreNativeRuntimeEntries } from '../dist/composition/restoreNativeRuntimeEntries.js';
import { capturedTeam } from '../dist/composition/runtimeCaptureSource.js';
import { readRuntimeCaptureSourceOriginal } from '../dist/composition/retainedRuntimeCapture.js';
import { readMemberProfilePairs } from '../dist/composition/createMemberEntry.js';
import { prepareOpenCodeProbeAccount } from '../dist/composition/openCodeProbeAccount.js';
import { managementValuesEqual } from '../dist/management/identity.js';
import type { TeamProbeManagement } from '../dist/composition/captureTeamProbePreparation.js';
import type { ReadinessManagement } from '../dist/composition/PreparedModelReadinessSource.js';
import type { ModelProbePreparation } from '../dist/management/ModelProbeOwner.js';
import { preflightNativeMemberModel } from '../dist/composition/preflightNativeMemberModel.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { ModelProbeOwner } from '../dist/management/ModelProbeOwner.js';
import { gatewayOwnershipLocation } from '../dist/adapters/providers/OpenCodeGatewayArtifactOwnership.js';
import { ManagementResourceFence } from '../dist/management/ManagementResourceFence.js';
import { createFilesystemTeamOwner } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import { FileRuntimeStore } from '../dist/adapters/runtime/FileRuntimeStore.js';
import { normalizeBinding } from '../dist/runtime/identity.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { FileTeamRuntimeBindings } from '../dist/adapters/team/FileTeamRuntimeBindings.js';
import { createTeamMcpTools } from '../dist/mcp/tools.js';
import { initialContextDigest } from '../dist/team-launch/context.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { leadRuntimeEdit, recordLeadRuntime } from './fixtures/lead-owners.ts';
import type { Event, Input, Session } from '@agent-teams/provider-session-contracts';
import type { TestContext } from 'node:test';
import type { RuntimeMemberProfile } from '../dist/composition/runtimeProfile.js';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';
import type { HostedTeam, MemberEntry } from '../dist/composition/MemberEntry.js';
import type { MemberProviderContext } from '../dist/adapters/providers/MemberProvider.js';
import type { OwnerState } from '../dist/team/ownerState.js';
import type { TeamLaunchRecord } from '../dist/team-launch/contracts.js';
import type { NativeMemberModelPreflight, RetainedNativeLaunch } from '../dist/composition/createRuntimeNativeMemberCreation.js';
import type { ProviderManagementProfile } from '../dist/management/profile.js';

/**
 * native-member-creation-runtime.test.ts exercises native member creation against
 * the real Team owner, launch coordinator and filesystem stores. Controlled provider
 * sessions expose their actual input and event boundaries so tests can inspect
 * allocations, custody and captured source identity without launching an external CLI.
 *
 * The fixtures retain launch records and private runtime profiles across coordinator
 * restarts. Cases verify that saved roster changes, native additions and recovered
 * metadata preserve their original ownership checks. Closed session observations and
 * explicit refusals distinguish a released generation from missing or unusable material.
 */

class ControlledSession implements Session {
  readonly sessionRef: string;
  readonly submits: Input[] = [];
  closed = false;
  private done = false;
  private waiting: ((r: IteratorResult<Event>) => void) | undefined;
  constructor(id: string) {
    this.sessionRef = `TEST-controlled-${id}`;
  }
  observe = (): AsyncIterable<Event> => ({
    [Symbol.asyncIterator]: () => ({
      next: () =>
        this.done
          ? Promise.resolve({ done: true, value: undefined })
          : new Promise((resolve) => {
              this.waiting = resolve;
            }),
    }),
  });
  submit: Session['submit'] = async (input) => {
    this.submits.push(input);
    return {
      ok: true,
      value: {
        inputId: input.inputId,
        operationRef: input.operationRef,
        delivery: 'client-consumed',
        providerAcceptance: 'unknown',
      },
    };
  };
  interrupt: Session['interrupt'] = async () => ({
    ok: false,
    code: 'unsupported',
  });
  respondToInteraction: Session['respondToInteraction'] = async () => ({
    ok: false,
    code: 'unsupported',
  });
  checkpoint: Session['checkpoint'] = () => ({
    ok: false,
    code: 'unsupported',
  });
  checkReadiness: Session['checkReadiness'] = async () => ({
    ok: true,
    value: undefined,
  });
  result(index = 0): void {
    const input = this.submits[index], next = this.waiting;
    assert.ok(input && next && !this.done);
    this.waiting = undefined;
    next({ done: false, value: {
      kind: 'result', sessionRef: this.sessionRef, inputId: input.inputId,
      operationRef: input.operationRef, outcome: 'succeeded',
    } });
  }
  close: Session['close'] = async () => {
    this.closed = true;
    this.done = true;
    this.waiting?.({ done: true, value: undefined });
    return { logicallyClosed: true, cleanup: 'confirmed' };
  };
}
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
async function until(check: () => boolean) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await tick();
  }
  assert.fail('controlled fixture did not settle');
}

async function fixture(
  t: TestContext,
  preflight?: NativeMemberModelPreflight,
  crossProviderMcp = false,
  nativeProviderId?: string
) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-native-create-runtime-')));
  const binding = {
    backendId: 'TEST-backend',
    teamId: 'TEST-team',
    teamName: 'test-native-create-runtime',
  };
  const members = ['lead', 'peer'].map((name) => ({
    memberId: name,
    name,
    role: name === 'lead' ? ('lead' as const) : ('member' as const),
    delivery: {
      ...binding,
      runId: 'TEST-run',
      memberId: name,
      generation: '1',
    },
  }));
  const grants = [
    {
      principalId: 'human',
      memberName: 'user',
      permissions: ['read', 'task.write', 'message.write', 'admin'] as const,
    },
    ...members.map((member) => ({
      principalId: `native-${member.name}`,
      memberName: member.name,
      permissions: ['read', 'task.write', 'message.write', 'process.write'] as const,
    })),
  ].map((row) => ({ ...row, permissions: [...row.permissions] }));
  const savedSettings = {
    cwd: root,
    providerId: 'anthropic' as const,
    model: 'TEST-saved-model',
  };
  let coordinator: RuntimeTeamCoordinator;
  const owner = createFilesystemTeamOwner({
    root,
    binding,
    members,
    grants,
    savedSettings,
    assertRosterEditable: (members, excludeOpening) =>
      coordinator.assertRosterEditable(binding.teamId, members, excludeOpening),
  });
  const team: HostedTeam = {
    operatorPrincipalId: 'human',
    definition: {
      binding,
      members,
      grants,
      savedSettings,
      scope: {
        projectId: 'TEST-project',
        workspaceId: 'TEST-workspace',
        teamId: binding.teamId,
        runId: 'TEST-run',
        memberId: 'TEST-host',
        generation: '1',
      },
    },
    owner,
    connection: owner.connect('human'),
  };
  const leadProject = join(root, 'TEST-original-lead-project');
  const leadCatalog = join(root, 'TEST-original-lead-catalog.json');
  const targetCatalog = join(root, 'TEST-target-ambient-catalog.json');
  const externalA = {
    'TEST-external-A': { type: 'stdio' as const, command: '/TEST/never-executed-A' },
  };
  if (crossProviderMcp) {
    mkdirSync(leadProject);
    writeFileSync(leadCatalog, JSON.stringify({ mcpServers: externalA }));
    writeFileSync(
      targetCatalog,
      JSON.stringify({ mcpServers: { 'TEST-ambient-B': { command: '/TEST/never-executed-B' } } })
    );
  }
  const profiles = members.map((member) => ({
    provider: 'claude' as const,
    teamId: binding.teamId,
    memberId: member.memberId,
    principalId: `native-${member.name}`,
    sessionId: member.name,
    generation: 1,
    configRevision: 'TEST-config',
    model: 'TEST-model',
    accountBinding: 'TEST-original-account',
    cwd: crossProviderMcp ? leadProject : join(root, 'TEST-lead-worktree-profile'),
    ...(crossProviderMcp
      ? {
          capturedMcpServers: externalA,
          capturedMcpSource: { userConfigPath: leadCatalog, projectPath: leadProject },
          mcpCatalogSource: { claudeConfigPath: leadCatalog },
        }
      : {}),
    environment: { HOME: root },
    executable: { path: join(root, 'TEST-never-run'), sha256: 'a'.repeat(64) },
    nativeTools: [],
    autoAllowedTools: [],
    limits: {
      queuedInputs: 8,
      inputBytes: 65536,
      outputBytes: 65536,
      outputEvents: 100,
      pendingInteractions: 4,
      timeoutMs: 10000,
    },
  }));
  const template = {
    ...profiles[0]!,
    cwd: join(root, 'TEST-template-cwd'),
    accountBinding: 'TEST-template-account',
    environment: { HOME: root, TEST_CAPTURE: 'preserved' },
    capturedMcpServers: {},
  };
  const {
    nativeTools: _nativeTools,
    autoAllowedTools: _autoAllowedTools,
    ...targetCommon
  } = template;
  const targetTemplate: RuntimeMemberProfile = crossProviderMcp
    ? {
        ...targetCommon,
        provider: 'opencode',
        protocolRevision: '1.19.4',
        endpoint: 'http://127.0.0.1:1',
        limits: { ...targetCommon.limits, timeoutMs: 90000 },
        environment: {
          ...template.environment,
          XDG_CONFIG_HOME: root,
          XDG_DATA_HOME: root,
          XDG_CACHE_HOME: root,
          ...(nativeProviderId
            ? {
                OPENCODE_CONFIG_CONTENT: JSON.stringify({
                  provider: {
                    [nativeProviderId]: {
                      npm: '@ai-sdk/openai-compatible',
                      options: {
                        apiKey: 'TEST-ordinary-native-key',
                        baseURL: 'https://ordinary.example/v1',
                      },
                      models: { 'TEST-selected-model': {} },
                    },
                  },
                }),
              }
            : {}),
        },
        nativeOptions: {
          providerId: nativeProviderId ?? 'TEST-target-provider',
          agent: 'build',
          toolApprovalMode: 'manual',
        },
        capturedMcpServers: {
          'TEST-ambient-B': { type: 'stdio', command: '/TEST/never-executed-B' },
        },
        mcpCatalogSource: { claudeConfigPath: targetCatalog },
        capturedMcpSource: { userConfigPath: targetCatalog, projectPath: root },
      }
    : template;
  const profile: TeamHostProfile = {
    schemaVersion: 1,
    owner: {
      ownerId: binding.backendId,
      revision: '1',
      storageRoot: root,
      profileId: 'TEST-profile',
      protocolVersion: 1,
      buildId: 'TEST-build',
      nodeSha256: 'a'.repeat(64),
      hostEntrySha256: 'b'.repeat(64),
    },
    principalId: 'human',
    teams: [team.definition],
    runtime: { members: profiles, providerTemplates: [targetTemplate] },
  };
  const contexts: MemberProviderContext[] = [],
    sessions: ControlledSession[] = [];
  let probe = 0;
  const probeStore = new FileManagementCommandStore(root);
  const identity = new FileHostFingerprintIdentity(root,
    { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId }, () => {}).createInitial(() => {});
  const captureFingerprintIdentity = () => { identity.assertCurrent(); return identity; };
  const templates = await PreparedRuntimeRecipeTemplates.prepare({
    templates: profile.runtime!.providerTemplates!, identity, assertCurrent: () => identity.assertCurrent(),
  });
  const targets = new ProviderManagementCoordinator([], () => {}, root, { captureFingerprintIdentity });
  const selectedProfiles = new Map<string, ProviderManagementProfile>();
  const probeAdmissions: { opens: number; closed: number }[] = [];
  const native: ModelProbePreparation = () => ({ timeoutMs: 90000,
    async run() { probeAdmissions.push({ opens: contexts.length, closed: sessions.filter(row => row.closed).length }); return true; },
    async close() { return true; } });
  const probes = new ModelProbeOwner({ store: probeStore,
    fence: new ManagementResourceFence(probeStore.list()), assertWriter() {},
    select(profileId, configRevision) {
      const selected = selectedProfiles.get(profileId);
      assert.ok(selected?.provider === 'opencode' && selected.configRevision === configRevision);
      return targets.readinessTarget(selected);
    },
    prepare: native,
  });
  const modelReadiness: TeamProbeManagement & ReadinessManagement = { probes, captureFingerprintIdentity,
    admitTeamProbeProfile(selected: ProviderManagementProfile) {
      selectedProfiles.set(selected.profileId, structuredClone(selected));
      targets.admitTeamProbeProfile(selected);
    },
    readinessTarget: targets.readinessTarget.bind(targets),
    readinessMechanismDigest: targets.readinessMechanismDigest.bind(targets),
    prepareSelection: targets.prepareSelection.bind(targets),
    async prepareProfileTarget(selected, assertOperation) {
      modelReadiness.admitTeamProbeProfile(selected);
      return targets.prepareProfileTarget(selected, assertOperation);
    },
    async prepareTeamProbeAdmission(value, request, assertOperation, source, purpose, origin) {
      const selected = structuredClone(value), original = structuredClone({ request, source, purpose, origin });
      const target = await modelReadiness.prepareProfileTarget(selected, assertOperation);
      const isCurrent = () => {
        try {
          identity.assertCurrent(); target.assertMatches(selected);
          return managementValuesEqual(selectedProfiles.get(selected.profileId), selected);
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
      const prepare: ModelProbePreparation = (next, current, nextPurpose, nextOrigin) => {
        assert.equal(consumed, false); assert.equal(current() && isCurrent(), true);
        assert.deepEqual({ request: next, source, purpose: nextPurpose, origin: nextOrigin }, original);
        account?.assertCurrent(); consumed = true;
        return native(next, current, nextPurpose, nextOrigin);
      };
      return { prepare, account: account?.hasAccount() ? account : undefined };
    },
  };
  const store = new TeamOwnerStore(root, binding.teamName);
  let path = `launches/${runtimeDigest('TEST-run')}.json`;
  const create = () =>
    new RuntimeTeamCoordinator({
      profile,
      modelReadiness, captureFingerprintIdentity, captureTemplates: () => templates,
      teams: new Map([[binding.teamId, team]]),
      assertWriter() {},
      nativeMemberModelPreflight: async (input) => {
        probe++;
        input.assertCurrent();
        const expected = store.read<TeamLaunchRecord>(path)!;
        assert.equal(
          expected.nativeAdditions?.length,
          1,
          'expected same-launch binding exists before model preflight'
        );
        assert.equal(expected.members.at(-1)?.attempts[0]?.claimed, false);
        assert.ok(store.read<OwnerState>('state.json')!.members.at(-1)?.delivery);
        await preflight?.(input);
        input.assertCurrent();
        if (input.profile.provider === 'opencode')
          return preflightNativeMemberModel({ ...input, management: modelReadiness });
      },
      createProvider(context) {
        contexts.push(context);
        const session = new ControlledSession(context.profile.sessionId);
        sessions.push(session);
        return {
          factory: {
            async open() {
              assert.equal(context.canAllocate(), true);
              return {
                driver: session,
                capabilities: [...context.request.requiredCapabilities],
              };
            },
          },
          isReady: context.isCurrent,
          initialContextEvidence: () => ({
            kind: 'native-configuration',
            contextDigest: initialContextDigest(context.instructions),
            generation: context.endpoint.binding.generation,
            configRevision: context.request.configRevision,
          }),
          seal() {},
          async cleanup() {
            return true;
          },
        };
      },
    });
  coordinator = create();
  // Finish controlled inputs through their real event stream before a cold custody check.
  const completeInputs = async () => {
    const runtimeStore = new FileRuntimeStore(root);
    for (const [sessionIndex, session] of sessions.entries()) {
      if (session.closed) continue;
      const binding = normalizeBinding(contexts[sessionIndex]!.endpoint.binding);
      for (const [inputIndex, input] of session.submits.entries()) {
        const read = () => runtimeStore.fenced(binding, (tx) =>
          tx.get()?.inputs.find((row) => row.intent.inputId === input.inputId));
        assert.ok(read(), 'every submitted fixture input has its original Runtime receipt');
        if (read()!.phase === 'terminal') continue;
        session.result(inputIndex);
        await until(() => read()?.phase === 'terminal');
      }
    }
  };
  t.after(async () => {
    await completeInputs();
    await coordinator.close();
    await probes.close();
    await targets.close();
    rmSync(root, { recursive: true, force: true });
  });
  if (!crossProviderMcp) {
    team.connection.replaceRoster({
      commandId: 'TEST-saved-roster',
      expectedRevision: team.connection.readRoster().revision,
      members: [{ name: 'peer' }],
    });
    await coordinator.executeLaunch(binding.teamId, 'capture', 'TEST-original-capture', {
      rosterCommandId: 'TEST-saved-roster',
    });
  } else {
    await coordinator.executeLaunch(binding.teamId, 'capture', 'TEST-original-capture', {
      initial: true,
    });
  }
  const launch = coordinator.executeLaunch(binding.teamId, 'read', 'TEST-read', {}) as unknown as {
    launchId: string;
    rosterRevision: string;
  };
  path = `launches/${runtimeDigest(launch.launchId)}.json`;
  await coordinator.executeLaunch(binding.teamId, 'start', 'TEST-original-start', {
    launchId: launch.launchId,
    rosterRevision: launch.rosterRevision,
  });
  await until(() => contexts.length === 2 && contexts.every((context) => context.canAllocate()));
  team.connection.execute({
    commandId: 'TEST-lead-DO',
    operation: 'message.send',
    payload: { to: 'lead', text: 'TEST original DO', actionMode: 'do' },
  });
  coordinator.kick();
  await until(() => sessions[0]!.submits.length === 1);
  const tool = createTeamMcpTools(contexts[0]!.connection);
  const input = {
    commandId: 'TEST-native-create',
    expectedRosterRevision: team.connection.readRoster().revision,
    member: {
      name: 'newcomer',
      providerId: crossProviderMcp ? 'opencode' : 'anthropic',
      model: 'TEST-selected-model',
      role: 'TEST descriptive role',
      workflow: 'TEST standing workflow',
    },
  };
  return {
    root,
    leadProject,
    leadCatalog,
    targetCatalog,
    externalA,
    team,
    owner,
    store,
    path,
    contexts,
    sessions,
    tool,
    input,
    profile,
    probeStore,
    probeAdmissions,
    captureFingerprintIdentity,
    probe: () => probe,
    coordinator: () => coordinator,
    completeInputs,
    async cold() {
      await completeInputs();
      await coordinator.close();
      coordinator = create();
      return coordinator;
    },
  };
}

test('finite MCP create uses original Session DO, same launch and factory; peers survive, reminders wait for real input, cold never allocates', async (t) => {
  const f = await fixture(t),
    before = f.store.read<TeamLaunchRecord>(f.path)!,
    peer = f.contexts[1]!,
    peerSession = f.sessions[1]!;
  const originalPeer = structuredClone(f.store.read<OwnerState>('state.json')!.members[1]);
  const result = await f.tool.callAsync('team_member_create', f.input);
  assert.equal(result.isError, undefined);
  assert.equal(f.contexts.length, 3);
  assert.equal(f.probe(), 1);
  const target = f.contexts[2]!;
  const originalAddition = f.store.read<TeamLaunchRecord>(f.path)!.nativeAdditions![0]!;
  const capturedProfile = nativeMemberRuntimeCaptureSchema.parse(originalAddition.capture);
  assert.ok(capturedProfile.recipeIdentity && originalAddition.member.configurationIdentity);
  assert.deepEqual(capturedProfile.recipeIdentity.fingerprintKdf, f.captureFingerprintIdentity().value.fingerprintKdf);
  assert.deepEqual(capturedProfile.templateIdentity?.fingerprintKdf, capturedProfile.recipeIdentity.fingerprintKdf);
  assert.deepEqual(originalAddition.member.baseConfigurationIdentity, originalAddition.member.configurationIdentity);
  const entries = (f.coordinator() as unknown as { entries: Map<string, MemberEntry> }).entries;
  const created = [...entries.values()].find(row => row.profile.memberId === target.profile.memberId)!;
  assert.ok(created, 'the actual creation owner installs its already qualified entry');
  const pairs = readMemberProfilePairs(created);
  assert.equal(pairs.configurationDigest, originalAddition.member.configurationDigest);
  assert.deepEqual(pairs.configurationIdentity, originalAddition.member.configurationIdentity);
  assert.notEqual(pairs.configurationDigest, runtimeDigest(target.profile));
  assert.equal(created.readProcessOrigin?.(), undefined);
  assert.equal(target.profile.cwd, f.root, 'canonical team root, never lead/template cwd');
  assert.equal(target.profile.accountBinding, 'TEST-template-account');
  assert.equal(target.profile.environment.TEST_CAPTURE, 'preserved');
  assert.equal(target.profile.model, 'TEST-selected-model');
  assert.match(target.instructions, /member/);
  assert.equal(
    target.profile.provider === 'claude' &&
      target.profile.nativeOptions?.projectInstructions?.append?.includes('TEST descriptive role'),
    true
  );
  assert.equal(target.canAllocate(), true);
  assert.equal(peer.canAllocate(), true);
  assert.deepEqual(f.store.read<OwnerState>('state.json')!.members[1], originalPeer);
  assert.deepEqual(f.store.read<TeamLaunchRecord>(f.path)!.members[1], before.members[1]);
  assert.equal(peerSession.submits.length, 0);
  assert.equal(f.sessions[2]!.submits.length, 0, 'creation never sends an initial input');
  const duplicate = await f.tool.callAsync('team_member_create', f.input);
  assert.deepEqual(duplicate, result);
  assert.equal(f.contexts.length, 3);
  assert.equal(f.probe(), 1);
  const epochs = f.store.read<OwnerState>('state.json')!.contextEpochs!;
  assert.equal(epochs.filter((row) => row.sourceRef.startsWith('native-roster:')).length, 2);
  f.team.connection.execute({
    commandId: 'TEST-peer-real-input',
    operation: 'message.send',
    payload: { to: 'peer', text: 'TEST real peer input' },
  });
  f.coordinator().kick();
  await until(() => peerSession.submits.length === 1);
  assert.match(String(peerSession.submits[0]!.content), /newcomer/);
  assert.match(String(peerSession.submits[0]!.content), /TEST real peer input/);
  // Completing the creating input cannot revoke the newly installed target's lifetime.
  const leadBinding = normalizeBinding(f.contexts[0]!.endpoint.binding);
  new FileRuntimeStore(f.root).fenced(leadBinding, (tx) => {
    const record = tx.get()!;
    record.inputs[0]!.phase = 'terminal';
    record.inputs[0]!.terminal = 'succeeded';
    tx.put(record);
  });
  f.team.connection.execute({
    commandId: 'TEST-newcomer-real-input',
    operation: 'message.send',
    payload: { to: 'newcomer', text: 'TEST newcomer real input' },
  });
  f.coordinator().kick();
  await until(() => f.sessions[2]!.submits.length === 1);
  assert.equal(target.canAllocate(), true);
  assert.match(String(f.sessions[2]!.submits[0]!.content), /TEST newcomer real input/);
  const derive = t.mock.method(crypto, 'scrypt', () => assert.fail('cold native metadata cannot derive material'));
  syncBuiltinESMExports();
  try { await f.cold(); assert.equal(derive.mock.callCount(), 0); }
  finally { derive.mock.restore(); syncBuiltinESMExports(); }
  assert.equal(f.contexts.length, 3, 'cold metadata reconstruction must never open Sessions');
  assert.equal(
    f.owner.nativeRoster.nativeCreation().retained('human')[0]?.nativeCreation.phase,
    'completed'
  );
  const cold = f
    .coordinator()
    .executeLaunch('TEST-team', 'read', 'TEST-cold-read', {}) as unknown as {
    expected: number;
  };
  assert.equal(cold.expected, 3);
  assert.equal(
    f.coordinator().hasCurrentCapture('TEST-team'),
    true,
    'explicit native successor retains the same original active capture'
  );
});

test('a member created by the lead inherits the model of the last lead restart', async t => {
  const f = await fixture(t), leadBinding = normalizeBinding(f.contexts[0]!.endpoint.binding);
  const { model: _model, ...member } = f.input.member;
  const pending = leadRuntimeEdit(f.team, 'TEST-lead-pending', { model: 'TEST-never' });
  f.owner.nativeRoster.beginLeadRuntime('human', pending, leadBinding);
  // The restarting lead has no authority, so no member joins meanwhile.
  await assert.rejects(async () => f.tool.callAsync('team_member_create', { ...f.input, commandId: 'TEST-during-restart' }),
    { code: 'forbidden' });
  assert.equal(f.contexts.length, 2);
  f.owner.nativeRoster.rejectLeadRuntime('human', pending, leadBinding);
  recordLeadRuntime(f.team, leadBinding, 'TEST-lead-record', { model: 'TEST-lead-next' });
  const result = await f.tool.callAsync('team_member_create', { ...f.input, member,
    expectedRosterRevision: f.team.connection.readRoster().revision });
  assert.equal(result.isError, undefined, JSON.stringify(result));
  assert.equal(f.contexts[2]!.profile.model, 'TEST-lead-next');
  assert.equal(f.contexts[2]!.canAllocate(), true);
  await f.cold();
  assert.equal(f.coordinator().hasCurrentCapture('TEST-team'), true);
});

test('native original metadata survives Header loss without preparing material or granting a runnable entry', async t => {
  const f = await fixture(t);
  await f.tool.callAsync('team_member_create', f.input);
  const actual = f.coordinator() as unknown as { retainedLaunches: Map<string, RetainedNativeLaunch> };
  const retained = [...actual.retainedLaunches.values()].find(row => row.team.launchId ===
    f.store.read<TeamLaunchRecord>(f.path)!.definition.launchId)!;
  assert.ok(retained);
  const original = structuredClone(f.store.read<TeamLaunchRecord>(f.path));
  const derive = t.mock.method(crypto, 'scrypt', () => assert.fail('original metadata must not derive material'));
  syncBuiltinESMExports();
  try {
    const rows = restoreNativeRuntimeEntries({ profile: f.profile, team: retained.team,
      assertCurrent() { assert.equal([...actual.retainedLaunches.values()].includes(retained), true); },
      captureFingerprintIdentity: f.captureFingerprintIdentity });
    assert.equal(rows.length, 1);
    const observation = rows[0]!.observation;
    observation.assertOriginal(); observation.assertProfileIdentity();
    assert.equal(observation.configuration?.model, 'TEST-selected-model');
    assert.equal(observation.configuration?.workspace, f.root);
    unlinkSync(join(f.root, '.host-fingerprint-identity.json'));
    assert.doesNotThrow(() => observation.assertOriginal());
    assert.throws(() => observation.assertProfileIdentity());
    assert.doesNotThrow(() => rows[0]!.observation.assertOriginal());
    await assert.rejects(async () => rows[0]!.prepare(() => {}));
    assert.equal(derive.mock.callCount(), 0);
    assert.equal(existsSync(join(f.root, '.host-fingerprint-identity.json')), false);
    assert.deepEqual(f.store.read<TeamLaunchRecord>(f.path), original);
    assert.equal(f.contexts.length, 3);
  } finally { derive.mock.restore(); syncBuiltinESMExports(); }
  await f.completeInputs();
  await f.coordinator().close();
  assert.equal(f.sessions.every(session => session.closed), true, 'existing native custody still closes');
});

test('original lead grant revoked during asynchronous model preflight cannot reach target factory or fall back to human admin', async (t) => {
  const f = await fixture(t, async () => {
    await Promise.resolve();
    revoke();
  });
  const revoke = () =>
    f.store.fenced(() => {
      const state = f.store.read<OwnerState>('state.json')!;
      state.grants.find((row) => row.principalId === f.contexts[0]!.profile.principalId)!.revoked =
        true;
      f.store.write('state.json', state);
    });
  await assert.rejects(f.tool.callAsync('team_member_create', f.input));
  assert.equal(f.probe(), 1);
  assert.equal(f.contexts.length, 2);
  assert.equal(
    f.team.connection.readRoster().members.length,
    3,
    'original expected canonical member remains queryable'
  );
  assert.equal(f.store.read<TeamLaunchRecord>(f.path)!.members.at(-1)?.attempts[0]?.claimed, false);
  assert.equal(f.contexts[1]!.canAllocate(), true, 'unrelated peer binding/grant survives');
  await f.cold();
  const retained = f.owner.nativeRoster.nativeCreation().retained('human')[0]!;
  assert.equal(retained.nativeCreation.phase, 'configured');
  await assert.rejects(
    f.coordinator().execute('TEST-team', 'open', {
      memberId: retained.nativeCreation.member.memberId,
    })
  );
  assert.equal(f.contexts.length, 2, 'cold human open cannot replay the original native creation');
});

test('active actual ASK and nonlead DO refuse; finite schema rejects prompt/workspace/authority aliases before canonical mutation', async (t) => {
  const f = await fixture(t),
    before = f.store.read<OwnerState>('state.json')!;
  for (const extra of [
    { prompt: 'no initial prompt' },
    { cwd: f.root },
    { isolation: 'worktree' },
    { inputId: 'pretend-input' },
  ])
    await assert.rejects(f.tool.callAsync('team_member_create', { ...f.input, ...extra }));
  f.team.connection.execute({
    commandId: 'TEST-peer-DO',
    operation: 'message.send',
    payload: { to: 'peer', text: 'TEST peer DO', actionMode: 'do' },
  });
  f.coordinator().kick();
  await until(() => f.sessions[1]!.submits.length === 1);
  await assert.rejects(
    createTeamMcpTools(f.contexts[1]!.connection).callAsync('team_member_create', f.input)
  );
  const binding = normalizeBinding(f.contexts[0]!.endpoint.binding);
  new FileRuntimeStore(f.root).fenced(binding, (tx) => {
    const record = tx.get()!;
    record.inputs[0]!.phase = 'terminal';
    record.inputs[0]!.terminal = 'succeeded';
    tx.put(record);
  });
  f.team.connection.execute({
    commandId: 'TEST-lead-ASK',
    operation: 'message.send',
    payload: { to: 'lead', text: 'TEST actual ASK', actionMode: 'ask' },
  });
  f.coordinator().kick();
  await until(() => f.sessions[0]!.submits.length === 2);
  await assert.rejects(f.tool.callAsync('team_member_create', f.input));
  assert.deepEqual(f.store.read<OwnerState>('state.json')!.members, before.members);
  assert.equal(f.contexts.length, 2);
  assert.equal(f.probe(), 0);
});

test('cross-provider creation inherits original lead A and original locator; target ambient B is never read and target native policy/account stay independent', async (t) => {
  const f = await fixture(t, undefined, true);
  let ambientReads = 0;
  const read = CapturedClaudeMcpCatalogReader.prototype.readCatalog;
  t.mock.method(
    CapturedClaudeMcpCatalogReader.prototype,
    'readCatalog',
    function (
      this: CapturedClaudeMcpCatalogReader,
      options: Parameters<CapturedClaudeMcpCatalogReader['readCatalog']>[0]
    ) {
      if (options.userConfigPath === f.targetCatalog) {
        ambientReads++;
        throw new Error('TEST ambient target catalog read forbidden');
      }
      return read.call(this, options);
    }
  );
  await f.tool.callAsync('team_member_create', f.input);
  const target = f.contexts[2]!.profile,
    lead = f.contexts[0]!.profile;
  assert.equal(target.provider, 'opencode');
  assert.deepEqual(target.capturedMcpServers, f.externalA);
  assert.deepEqual(target.capturedMcpSource, lead.capturedMcpSource);
  assert.equal(target.capturedMcpSource?.projectPath, f.leadProject);
  assert.equal(target.cwd, f.root);
  assert.notEqual(target.cwd, target.capturedMcpSource?.projectPath);
  assert.equal(target.accountBinding, 'TEST-template-account');
  assert.equal(target.environment.TEST_CAPTURE, 'preserved');
  assert.ok(target.provider === 'opencode' && target.mcpPolicyPlugin);
  assert.equal(
    target.provider === 'opencode' && target.nativeOptions.providerId,
    'TEST-target-provider'
  );
  assert.equal(
    'capturedMcpCatalog' in target,
    false,
    'lead native catalog must never become target native census'
  );
  assert.equal(ambientReads, 0);
  const original = f.store.read<TeamLaunchRecord>(f.path)!;
  const createdAttempt = original.members.find(row => row.memberId === target.memberId)!.attempts.at(-1)!;
  assert.equal(createdAttempt.deadlineMs - createdAttempt.startedAtMs, 90000);
  const consumer = original.readiness?.consumers.find(row => row.memberId === target.memberId);
  assert.equal(consumer?.disposition, 'consumed', 'actual native Create factory consumes its original ordinary receipt');
  const sourceProbe = f.probeStore.read(consumer!.groupCommandId!);
  assert.ok(sourceProbe?.kind === 'model.probe');
  assert.equal(sourceProbe.purpose, undefined, 'Host-only native Create does not acquire Main-local authority');
  assert.equal(sourceProbe.localModelReadinessOrigin, undefined);
  assert.equal(sourceProbe.readinessScope?.kind, 'native');
  assert.equal(sourceProbe.readinessRetired, undefined);
  assert.deepEqual(f.probeAdmissions, [{ opens: 2, closed: 0 }]);
  const restart = { commandId: 'TEST-native-created-restart', launchId: original.definition.launchId,
    rosterRevision: original.definition.rosterRevision, memberId: target.memberId,
    expectedGeneration: f.contexts[2]!.endpoint.binding.generation, action: 'restart' };
  await f.tool.callAsync('team_member_action_prepare', restart);
  assert.equal(f.probeAdmissions.length, 1, 'prepare is metadata only');
  const restartResult = await f.tool.callAsync('team_member_action_execute', restart);
  assert.deepEqual(f.probeAdmissions, [{ opens: 2, closed: 0 }, { opens: 3, closed: 1 }],
    'same-target native Restart prepares only after original physical closure and before the successor factory');
  assert.equal(f.contexts.length, 4,
    f.contexts.length === 4 ? undefined : JSON.stringify(restartResult).slice(0, 4096));
  assert.equal(f.sessions[2]!.closed, true);
  await f.tool.callAsync('team_member_action_execute', restart);
  assert.equal(f.probeAdmissions.length, 2, 'same-ID replay never renews the original action proof');
  assert.equal(f.contexts.length, 4);
  const retained = f.store.read<TeamLaunchRecord>(f.path)!;
  const restartAttempt = retained.members.find(row => row.memberId === target.memberId)!.attempts.at(-1)!;
  assert.equal(restartAttempt.deadlineMs - restartAttempt.startedAtMs, 90000);
  assert.equal(retained.readiness?.consumers.find(row => row.actionId === restart.commandId)?.disposition, 'consumed');
  assert.deepEqual(retained.readiness?.consumers.find(row => row.consumerId === consumer!.consumerId),
    { ...consumer, disposition: 'retired' }, 'Restart preserves the original retired consumer facts');
  assert.deepEqual(f.probeStore.read(sourceProbe.commandId), { ...sourceProbe, readinessRetired: true },
    'Restart retires the original completed probe without changing its evidence');
  assert.notEqual(retained.readiness?.consumers.find(row => row.actionId === restart.commandId)?.groupCommandId,
    consumer!.groupCommandId, 'the consumed Restart reference belongs to the fresh probe');
});

test(
  'an ordinary Gateway-shaped native provider creates and restarts once through the actual captured owners',
  async (t) => {
    const providerId = 'gateway-test-ordinary-0123456789ab';
    const f = await fixture(t, undefined, true, providerId);
    const created = await f.tool.callAsync('team_member_create', f.input);
    assert.equal(f.contexts.length, 3);
    const target = f.contexts[2]!,
      original = f.store.read<TeamLaunchRecord>(f.path)!;
    assert.ok(target.profile.provider === 'opencode');
    assert.equal(target.profile.nativeOptions.providerId, providerId);
    const restart = {
      commandId: 'TEST-ordinary-lookalike-restart',
      launchId: original.definition.launchId,
      rosterRevision: original.definition.rosterRevision,
      memberId: target.profile.memberId,
      expectedGeneration: target.endpoint.binding.generation,
      action: 'restart',
    };
    await f.tool.callAsync('team_member_action_prepare', restart);
    const restarted = await f.tool.callAsync('team_member_action_execute', restart);
    assert.equal(f.contexts.length, 4);
    assert.equal(f.sessions[2]!.closed, true);
    assert.deepEqual(f.probeAdmissions, [
      { opens: 2, closed: 0 },
      { opens: 3, closed: 1 },
    ]);
    const marker = gatewayOwnershipLocation(
      f.root,
      join(f.root, '.config', 'opencode', 'opencode.json'),
      providerId
    );
    mkdirSync(marker.directory, { recursive: true });
    writeFileSync(marker.markerPath, JSON.stringify({ schemaVersion: 1, owner: 'agent-teams-gateway' }));
    assert.deepEqual(
      await f.tool.callAsync('team_member_create', f.input),
      created,
      'an already completed original remains readable without a new native admission'
    );
    assert.deepEqual(await f.tool.callAsync('team_member_action_execute', restart), restarted);
    assert.equal(f.contexts.length, 4, 'same-ID replays do not allocate after source ownership changes');
    assert.equal(f.probeAdmissions.length, 2);
  }
);

test(
  'Gateway ownership appearing during ordinary native preflight holds before the target factory',
  async (t) => {
    const providerId = 'gateway-test-ordinary-0123456789ab';
    const f = await fixture(
      t,
      async () => {
        await Promise.resolve();
        const marker = gatewayOwnershipLocation(
          f.root,
          join(f.root, '.config', 'opencode', 'opencode.json'),
          providerId
        );
        mkdirSync(marker.directory, { recursive: true });
        writeFileSync(
          marker.markerPath,
          JSON.stringify({ schemaVersion: 1, owner: 'agent-teams-gateway' })
        );
      },
      true,
      providerId
    );
    await assert.rejects(f.tool.callAsync('team_member_create', f.input), { code: 'hold' });
    assert.equal(f.probe(), 1, 'the original ordinary source was admitted before the awaited boundary');
    assert.equal(f.contexts.length, 2);
    assert.equal(f.store.read<TeamLaunchRecord>(f.path)!.members.at(-1)?.attempts[0]?.claimed, false);
    assert.equal(
      f.owner.nativeRoster.nativeCreation().retained('human')[0]!.nativeCreation.phase,
      'held'
    );
    assert.equal(f.probeAdmissions.length, 0);
  }
);

test('lead MCP source changing A to C during native model preflight holds before target allocation, preserving original A in its receipt', async (t) => {
  const f = await fixture(
    t,
    async () => {
      await Promise.resolve();
      writeFileSync(
        f.leadCatalog,
        JSON.stringify({ mcpServers: { 'TEST-new-C': { command: '/TEST/never-executed-C' } } })
      );
    },
    true
  );
  let ambientReads = 0;
  const read = CapturedClaudeMcpCatalogReader.prototype.readCatalog;
  t.mock.method(
    CapturedClaudeMcpCatalogReader.prototype,
    'readCatalog',
    function (
      this: CapturedClaudeMcpCatalogReader,
      options: Parameters<CapturedClaudeMcpCatalogReader['readCatalog']>[0]
    ) {
      if (options.userConfigPath === f.targetCatalog) {
        ambientReads++;
        throw new Error('TEST ambient target catalog read forbidden');
      }
      return read.call(this, options);
    }
  );
  await assert.rejects(f.tool.callAsync('team_member_create', f.input));
  assert.equal(f.contexts.length, 2, 'source change must precede target factory admission');
  assert.equal(ambientReads, 0);
  assert.equal(f.store.read<TeamLaunchRecord>(f.path)!.members.at(-1)?.attempts[0]?.claimed, false);
  const original = f.owner.nativeRoster.nativeCreation().retained('human')[0]!;
  assert.equal(original.nativeCreation.phase, 'held');
  assert.deepEqual(
    f.contexts[0]!.profile.capturedMcpServers,
    f.externalA,
    'original snapshot must never be recaptured as C'
  );
});

for (const boundary of ['observation', 'preparation'] as const) {
  test(`native ${boundary} refuses callback-time namespace loss without recreating custody`, async (t) => {
    const f = await fixture(t);
    const created = await f.tool.callAsync('team_member_create', f.input);
    assert.equal(created.isError, undefined);
    f.sessions[0]!.result();
    await until(() => new FileRuntimeStore(f.root).fenced(
      normalizeBinding(f.contexts[0]!.endpoint.binding),
      (tx) => tx.get()?.inputs[0]?.phase === 'terminal'
    ));
    await f.coordinator().close();
    assert.equal(f.sessions.every((session) => session.closed), true);
    const record = f.store.read<TeamLaunchRecord>(f.path)!;
    assert.equal(record.nativeAdditions?.length, 1);
    const registration = f.owner.runtimeCaptures(f.profile.principalId)
      .find((row) => row.launchId === record.definition.launchId);
    assert.ok(registration);
    const team = capturedTeam(f.team,
      readRuntimeCaptureSourceOriginal(f.profile, f.team, registration), registration);
    const directory = f.store.directory, detached = directory + '-TEST-callback-original';
    const launchBytes = readFileSync(join(directory, f.path));
    const stateBytes = readFileSync(join(directory, 'state.json'));
    const opens = f.contexts.length;
    let removed = false;
    const removeOriginal = () => {
      assert.equal(removed, false, 'the original callback boundary is reached once');
      renameSync(directory, detached);
      removed = true;
    };
    const readRows = () => restoreNativeRuntimeEntries({
      profile: f.profile,
      team,
      assertCurrent() {
        f.owner.withLaunchAuthority(f.profile.principalId, 'read', () => undefined);
        if (boundary === 'observation') removeOriginal();
      },
      captureFingerprintIdentity(descriptor) {
        const identity = f.captureFingerprintIdentity();
        assert.deepEqual(descriptor, identity.value.fingerprintKdf);
        if (boundary === 'preparation') removeOriginal();
        return identity;
      },
    });
    try {
      if (boundary === 'observation') assert.throws(readRows, { code: 'hold' });
      else {
        const rows = readRows();
        assert.equal(rows.length, 1);
        await assert.rejects(rows[0]!.prepare(() =>
          f.owner.withLaunchAuthority(f.profile.principalId, 'read', () => undefined)), { code: 'hold' });
      }
      assert.equal(removed, true, 'the test exercised physical loss after the original read');
      assert.equal(existsSync(directory), false, 'checking continuation must not mkdir the lost namespace');
      assert.equal(f.contexts.length, opens, 'a failed original continuation allocates no provider');
    } finally {
      if (removed) {
        if (existsSync(directory)) rmSync(directory, { recursive: true });
        renameSync(detached, directory);
      }
    }
    assert.deepEqual(readFileSync(join(directory, f.path)), launchBytes);
    assert.deepEqual(readFileSync(join(directory, 'state.json')), stateBytes);
  });
}

test('a retained native member close keeps every custody read and never projects configuration', async t => {
  const f = await fixture(t);
  await f.tool.callAsync('team_member_create', f.input);
  const actual = f.coordinator() as unknown as { retainedLaunches: Map<string, RetainedNativeLaunch> };
  const launchId = f.store.read<TeamLaunchRecord>(f.path)!.definition.launchId;
  const retained = [...actual.retainedLaunches.values()].find(row => row.team.launchId === launchId)!;
  assert.ok(retained);
  const counts = { recipes: 0, structural: 0, originals: 0 };
  let recipes: 'healthy' | 'missing' = 'healthy', missing = false, changeAfter: number | undefined;
  let memberId: string | undefined = undefined;
  // Every configuration projection starts from the runtime recipes; a custody close never reads them.
  const profile: TeamHostProfile = { ...f.profile, get runtime() {
    counts.recipes++;
    return recipes === 'missing' ? undefined : f.profile.runtime;
  } };
  // Only the physical reader's answer for the native member is replaced; every read still happens.
  const actualRead = FileTeamRuntimeBindings.prototype.profileOriginal;
  t.mock.method(FileTeamRuntimeBindings.prototype, 'profileOriginal', function (
    this: FileTeamRuntimeBindings, ...args: Parameters<FileTeamRuntimeBindings['profileOriginal']>
  ) {
    const value = actualRead.apply(this, args);
    if (memberId === undefined || args[0].memberId !== memberId) return value;
    counts.originals++;
    if (missing) return { selection: undefined, pairs: undefined };
    if (changeAfter !== undefined && counts.originals > changeAfter && value.pairs)
      return { ...value, pairs: { ...value.pairs, configurationDigest: '0'.repeat(64) } };
    return value;
  });
  const rows = restoreNativeRuntimeEntries({ profile, team: retained.team,
    assertCurrent() {
      counts.structural++;
      assert.equal([...actual.retainedLaunches.values()].includes(retained), true);
    },
    captureFingerprintIdentity: f.captureFingerprintIdentity });
  assert.equal(rows.length, 1);
  const row = rows[0]!;
  memberId = row.observation.profile.memberId;
  const delta = (run: () => void) => {
    const before = { ...counts };
    run();
    return { recipes: counts.recipes - before.recipes, structural: counts.structural - before.structural,
      originals: counts.originals - before.originals };
  };
  // The exact close RuntimeTeamCaptures.assertOriginals runs for every retained row.
  const close = () => (row.captureOriginal?.() ?? row.observation).assertOriginal();
  assert.deepEqual(Object.keys(row.captureOriginal!()).sort(), ['assertOriginal', 'binding'],
    'a custody witness carries no observation');
  const observed = delta(() => assert.equal(row.observation.configuration?.model, 'TEST-selected-model'));
  assert.ok(observed.recipes > 0, 'a display observation still projects its configuration');
  const custody = { recipes: 0, structural: 3, originals: 3 };
  assert.deepEqual(delta(close), custody,
    'the close keeps every structural and member original read and never projects');
  recipes = 'missing';
  assert.equal(row.observation.configuration, undefined, 'missing recipes only withhold the configuration');
  assert.deepEqual(delta(close), custody, 'missing recipes never change the close verdict');
  missing = true;
  assert.throws(close, { code: 'hold' }, 'a lost member original refuses the close');
  recipes = 'healthy';
  assert.throws(close, { code: 'hold' }, 'healthy recipes cannot hide the lost original');
  missing = false;
  changeAfter = counts.originals + 1;
  assert.throws(close, { code: 'hold' }, 'an original changed after its first read refuses the close');
  changeAfter = undefined;
  assert.deepEqual(delta(close), custody);
  await f.completeInputs();
  await f.coordinator().close();
});

// A Desktop restart retains registered launch history after a saved detach, but its recreated
// profile supplies provider templates instead of obsolete initial sessions. Release proof must
// read every captured generation and must not require a never-launched owner publication.
test('cold registered capture proves stopped roster after initial profile slots disappear', async t => {
  const f = await fixture(t);
  // Finish controlled inference before Stop so the test isolates durable release
  // from an interrupted input and keeps the original completion receipts terminal.
  await f.completeInputs();
  for (const context of f.contexts) {
    await f.coordinator().execute('TEST-team', 'stop', {
      memberId: context.profile.memberId,
      expectedGeneration: context.endpoint.binding.generation,
    });
  }
  const roster = f.team.connection.readRoster();
  f.team.connection.replaceRoster({
    commandId: 'TEST-detach-before-cold-release',
    expectedRevision: roster.revision,
    members: [],
  });
  assert.ok(f.owner.runtimeCaptures('human').length > 0, 'real capture registration is retained');
  // Close the prior coordinator before replacing its profile, so its original
  // authority remains intact during cleanup and the next Host reads a new snapshot.
  await f.coordinator().close();
  // Dynamic registry definitions carry authored members, while their registered capture retains
  // the technical delivery identities. Recreate that profile only after the old coordinator closes.
  f.team.definition.members = f.team.definition.members.map(
    ({ delivery: _delivery, ...member }) => member
  );
  f.profile.runtime!.members = [];
  await f.cold();
  assert.doesNotThrow(() => f.coordinator().assertRosterEditable(
    'TEST-team', f.team.connection.readRoster().members
  ));
  assert.equal(f.contexts.length, 2, 'the proof allocates no replacement provider');
  // A removed member still owns its exact generation. Replacing that delivery with an unrepresented
  // generation must refuse release, even when every current member and registered launch is closed.
  const originalState = f.store.fenced(() => f.store.read<OwnerState>('state.json'))!;
  const changed = structuredClone(originalState);
  const removed = changed.removedMembers?.find(member => member.delivery);
  assert.ok(removed?.delivery);
  removed.delivery.generation = 'TEST-unproven-removed-generation';
  f.store.fenced(() => f.store.write('state.json', changed));
  try {
    assert.throws(() => f.coordinator().assertRosterEditable(
      'TEST-team', f.team.connection.readRoster().members
    ), { code: 'hold' });
  } finally {
    // Restore the synthetic publication before fixture disposal checks its original closed sessions.
    f.store.fenced(() => f.store.write('state.json', originalState));
  }
  assert.doesNotThrow(() => f.coordinator().assertRosterEditable(
    'TEST-team', f.team.connection.readRoster().members
  ));
});
