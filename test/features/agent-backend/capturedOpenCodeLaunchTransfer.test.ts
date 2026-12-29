// @vitest-environment node
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

import { expect, it, onTestFailed, onTestFinished, vi } from 'vitest';

import { FileHostFingerprintIdentity } from '../../../packages/legacy-agent-host/dist/adapters/profile/FileHostFingerprintIdentity.js';
import { FileManagementCommandStore } from '../../../packages/legacy-agent-host/dist/adapters/providers/FileManagementCommandStore.js';
import { readinessOriginSources } from '../../../packages/legacy-agent-host/dist/adapters/providers/PreparedOpenCodeReadinessOrigin.js';
import { createFilesystemTeamOwner } from '../../../packages/legacy-agent-host/dist/adapters/team/createFilesystemTeamOwner.js';
import { TeamOwnerStore } from '../../../packages/legacy-agent-host/dist/adapters/team/TeamOwnerStore.js';
import { ProviderManagementCoordinator } from '../../../packages/legacy-agent-host/dist/composition/ProviderManagementCoordinator.js';
import { runtimeMemberProfileSchema } from '../../../packages/legacy-agent-host/dist/composition/runtimeProfile.js';
import { RuntimeTeamCoordinator } from '../../../packages/legacy-agent-host/dist/composition/RuntimeTeamCoordinator.js';
import { modelConfigurationFromLaunch } from '../../../packages/legacy-agent-host/dist/composition/savedTeamModelProbe.js';
import { teamHostProfileSchema } from '../../../packages/legacy-agent-host/dist/composition/TeamHost.js';
import { executeTeamModelProbe, teamModelProbeProfile } from '../../../packages/legacy-agent-host/dist/composition/teamLaunchModelProbe.js';
import { readTeamModelProbeStatus } from '../../../packages/legacy-agent-host/dist/composition/teamLaunchModelProbeStatus.js';
import { managementDigest } from '../../../packages/legacy-agent-host/dist/management/identity.js';
import { runtimeDigest } from '../../../packages/legacy-agent-host/dist/runtime/identity.js';
import { TeamLaunchOwner } from '../../../packages/legacy-agent-host/dist/team-launch/TeamLaunchOwner.js';
import { prepareRuntimeTemplateFixture } from '../../../packages/legacy-agent-host/tests/fixtures/prepared-runtime-templates.ts';
import { legacyReadinessReference } from '../../../packages/legacy-agent-host/tests/fixtures/readiness-origin.ts';
import { projectBackendResult } from '../../../src/features/agent-backend/main/adapters/output/projectBackendResult';
import { projectLaunchConfiguration, projectLaunchModelConfiguration } from '../../../src/features/agent-backend/main/adapters/output/projectLaunchConfiguration';
import { prepareCapturedTeamModels } from '../../../src/features/agent-backend/main/application/prepareCapturedTeamModels';
import { captureLocalModelReadinessOrigin, captureRequestReadinessBudget, createReadinessPreparation, readinessPreparationWire } from '../../../src/features/agent-backend/main/infrastructure/CapturedLocalModelReadiness';
import { FileTeamModelProbeIntents } from '../../../src/features/agent-backend/main/infrastructure/FileTeamModelProbeIntents';
import { JsonLocalProviderPrivateNetworkApprovalStore } from '../../../src/features/runtime-provider-management/main/readiness';
import { parseOpenCodeQualifiedModelRef } from '../../../src/shared/utils/opencodeModelRef';
import { emulatedSourceOpenCodeRequestTimeoutMs, readEmulatedSourceActionProbe } from '../../../tools/owned-process-broker/nativeEmulatedSourceReadiness';

import type { TeamLaunchRecord } from '../../../packages/legacy-agent-host/dist/team-launch/contracts.js';
import type { BackendLaunchModelSelection } from '../../../src/features/agent-backend/contracts/launch';
import type { BackendOperationRequest, BackendOperationResult } from '../../../src/features/agent-backend/contracts/operations';
import type { LocalModelReadinessContext } from '../../../src/features/agent-backend/main/infrastructure/CapturedLocalModelReadiness';

const digest = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Failure-only values already observed by the original test; never another source read. */
function observeFailure(read: () => Record<string, unknown>) {
  onTestFailed(() => {
    try { console.error(JSON.stringify({ kind: 'TEST_OPENCODE_TRANSFER_FAILURE', ...read() })); }
    catch { /* Diagnostics cannot change the original failure. */ }
  });
}

/** Observe the same owner flight instead of repeatedly reading during preparation. */
function observeLaunchPreparation(memberId: string) {
  const original = TeamLaunchOwner.prototype.startMember;
  const pending = new Set<Promise<void>>();
  const observer = vi.spyOn(TeamLaunchOwner.prototype, 'startMember').mockImplementation(function (
    this: TeamLaunchOwner, ...args: Parameters<typeof original>
  ) {
    const result = original.apply(this, args);
    if (result && args[0] === memberId) { pending.add(result); void result.catch(() => {}); }
    return result;
  });
  const restore = () => observer.mockRestore();
  onTestFinished(restore);
  return { restore, async waitUntil(deadline: number) {
    assert.equal(pending.size, 1, 'One original member preparation');
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.all(pending),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('Original finite Runtime readiness budget')),
            Math.max(0, deadline - performance.now()));
        }),
      ]);
    } finally { if (timer !== undefined) clearTimeout(timer); }
  } };
}

/** Finite peer only: no vendor binary, authentication or inference is used. */
async function fixture(options: { runtimeEnabled?: boolean; projectConfiguration?: boolean } = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-desktop-backend-')));
  const scope = join(root, 'TEST-peer-opencode-scope'), workspace = join(root, 'workspace');
  for (const path of [scope, workspace, join(root, 'hoststore'),
    ...['home', 'tmp', 'config', 'data', 'cache'].map(name => join(scope, name))]) await mkdir(path, { mode: 0o700 });
  const node = await realpath(process.execPath);
  const source = await realpath(resolve('tools/owned-process-broker/fixtures/providerDesktopPeer.mjs'));
  const sourceHash = digest(await readFile(source));
  const bytes = `#!${node}\nimport assert from 'node:assert/strict';
import{createHash}from'node:crypto';import{readFileSync,realpathSync}from'node:fs';
assert.equal(realpathSync(${JSON.stringify(source)}),${JSON.stringify(source)});
assert.equal(createHash('sha256').update(readFileSync(${JSON.stringify(source)})).digest('hex'),${JSON.stringify(sourceHash)});
await import(${JSON.stringify(pathToFileURL(source).href)});\n`;
  const executable = { path: join(root, 'TEST-opencode-peer.mjs'), sha256: digest(bytes) };
  await writeFile(executable.path, bytes, { mode: 0o700, flag: 'wx' });
  const config = { provider: { 'test-provider': { npm: '@ai-sdk/openai-compatible',
    options: { baseURL: 'http://127.0.0.1:19999/TEST-no-network', apiKey: 'TEST-LOCALHOST-ONLY' },
    models: { 'TEST-model': { name: 'TEST model', limit: { context: 4096, output: 1024 } } } } } };
  if (options.projectConfiguration !== false) await writeFile(join(workspace, 'opencode.json'), JSON.stringify(config), { mode: 0o600, flag: 'wx' });
  const server = createServer(); await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const address = server.address(); assert.ok(address && typeof address === 'object');
  await new Promise<void>((done, reject) => server.close(error => error ? reject(error) : done()));
  const member = runtimeMemberProfileSchema.parse({ provider: 'opencode', protocolRevision: '1.19.4',
    teamId: 'TEST-team', memberId: 'alice-id', principalId: 'alice-session', sessionId: 'TEST-seed-session',
    generation: 1, configRevision: 'TEST-runtime', accountBinding: 'TEST-no-vendor-account', model: 'TEST-model',
    cwd: workspace, executable, endpoint: `http://127.0.0.1:${address.port}`,
    environment: { HOME: join(scope, 'home'), TMPDIR: join(scope, 'tmp'), XDG_CONFIG_HOME: join(scope, 'config'),
      XDG_DATA_HOME: join(scope, 'data'), XDG_CACHE_HOME: join(scope, 'cache'), PATH: `${dirname(node)}:/usr/bin:/bin`,
      TEST_EMULATED_DESKTOP_PROVIDER: '1', TEST_PEER_SCENARIO: 'desktop-ui-v1', TEST_PEER_PROVIDER: 'opencode',
      TEST_PEER_ROLE: 'runtime', TEST_DESKTOP_PEER_ROOT: scope, TEST_DESKTOP_PEER_WORKSPACE: workspace,
      TEST_PEER_EFFECTS: join(scope, 'effects.ndjson'), OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
      ...(options.runtimeEnabled ? { TEST_PEER_MCP_POLICY_SHA256: digest(await readFile(resolve(
        'packages/legacy-agent-host/dist/adapters/providers/OpenCodeMcpPolicyPlugin.js'))) } : {}) },
    nativeOptions: { providerId: 'test-provider', agent: 'build', toolApprovalMode: 'manual' },
    limits: { queuedInputs: 1, inputBytes: 65536, outputBytes: 65536, outputEvents: 100,
      pendingInteractions: 1, timeoutMs: 10000 } });
  const binding = { backendId: 'TEST-owner', teamId: 'TEST-team', teamName: 'test-opencode-transfer' };
  const profile = teamHostProfileSchema.parse({ schemaVersion: 1, principalId: 'TEST-human',
    owner: { ownerId: binding.backendId, revision: 'TEST-owner-revision', storageRoot: join(root, 'hoststore'),
      profileId: 'TEST-profile', protocolVersion: 1, buildId: 'TEST-build', nodeSha256: digest(await readFile(node)),
      hostEntrySha256: digest(await readFile(resolve('packages/legacy-agent-host/dist/cli.js'))) },
    runtime: { members: [member], providerTemplates: [structuredClone(member)] }, teams: [{ binding,
      scope: { projectId: 'TEST-project', workspaceId: 'TEST-workspace', teamId: binding.teamId,
        runId: 'TEST-original-run', memberId: 'human', generation: '1' },
      members: [{ memberId: member.memberId, name: 'alice', role: 'lead',
        delivery: { ...binding, runId: 'TEST-original-run', memberId: member.memberId, generation: '1' } }],
      savedSettings: { cwd: workspace, providerId: 'opencode', model: 'test-provider/TEST-model', prompt: '', skipPermissions: false },
      grants: [{ principalId: 'TEST-human', memberName: 'user', permissions: ['read', 'admin'] },
        { principalId: member.principalId, memberName: 'alice', permissions: ['read', 'message.write'] }] }] });
  // The same actual TEST profile namespace owns management and Runtime identities.
  const assertWriter = () => { /* One unchanged TEST owner remains current until cleanup. */ };
  const identityStore = new FileHostFingerprintIdentity(profile.owner.storageRoot,
    { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId }, assertWriter);
  const identity = identityStore.createInitial(() => {});
  const captureFingerprintIdentity = () => { identity.assertCurrent(); return identity; };
  const templates = await prepareRuntimeTemplateFixture(profile, captureFingerprintIdentity, assertWriter);
  const probeProfile = await teamModelProbeProfile(member, identity, assertWriter);
  const definition = profile.teams[0];
  const owner = createFilesystemTeamOwner({ root: profile.owner.storageRoot, binding,
    members: definition.members, savedSettings: definition.savedSettings, grants: definition.grants,
    assertRosterEditable: (members, excludeOpening) => runtime.assertRosterEditable(binding.teamId, members, excludeOpening) });
  const team = { definition, owner, connection: owner.connect(profile.principalId) };
  const management = new ProviderManagementCoordinator([probeProfile], assertWriter,
    profile.owner.storageRoot, { captureFingerprintIdentity });
  const runtime: RuntimeTeamCoordinator = new RuntimeTeamCoordinator({ profile, teams: new Map([[binding.teamId, team]]), modelReadiness: management,
    assertWriter, captureFingerprintIdentity, captureTemplates: () => templates,
    ...(options.runtimeEnabled ? {} : {
      createProvider() { assert.fail('Model preflight and capture must not allocate a Team Runtime'); } }) });
  return { root, scope, workspace, profile, team, management, runtime, async close() {
    await runtime.close(); await management.close(); await rm(root, { recursive: true, force: true });
  } };
}

// Each independent TEST owner receives the ordinary case budget; no product deadline changes.
// POSIX finite shebang fixture; Windows custody remains under its separate native gate.
it.each([false, true])('unchanged OpenCode readiness binds the original product roster before capture, with one finite probe (prospective=%s)', { skip: process.platform === 'win32' }, async (prospective) => {
  let branch: boolean | null = null, stage = 'fixture', cleanup = 'not-started';
  let details: () => unknown = () => null;
  observeFailure(() => ({ case: 'roster', prospective: branch, stage, cleanup, details: details() }));
  branch = prospective; stage = 'fixture'; cleanup = 'not-started'; details = () => null;
  const f = await fixture();
  try {
    const handle = { handleId: 'TEST-handle' }, teamId = f.team.definition.binding.teamId;
    // Retain the old launch source explicitly; startup now restores only metadata.
    if (!prospective) {
      stage = 'initial-capture';
      await f.runtime.executeLaunch(teamId, 'capture', 'TEST-initial-capture', { initial: true });
    }
    const read = async () => projectLaunchModelConfiguration(prospective
      ? await f.runtime.executeLaunch(teamId, 'model.configuration.read', 'TEST-read', {})
      : modelConfigurationFromLaunch(f.runtime.executeLaunch(teamId, 'configuration.read', 'TEST-read', {})));
    stage = 'configuration';
    const view = prospective ? undefined : await read(), roster = f.team.connection.readRoster();
    if (!prospective) {
      expect(view!.source.sourceId).toBe(f.team.definition.scope.runId);
      expect(view!.source.rosterRevision).not.toBe(roster.revision);
    }
    let checkedInitialConfiguration = false;
    let probeCommand = '', selection: BackendLaunchModelSelection;
    const observations: string[] = [];
    let firstFailure: string | undefined;
    details = () => ({ observations, firstFailure: firstFailure ?? null });
    const observe = (operation: 'configuration' | 'read' | 'start' | 'cancel' | 'status' | 'unexpected',
      stage: 'entry' | 'origin-returned' | 'probe-returned' | 'returned' | 'threw') => {
      try { if (observations.length < 32) observations.push(operation + ':' + stage); } catch { /* Passive only. */ }
    };
    const observeFailure = (error: unknown) => {
      try {
        if (firstFailure !== undefined) return;
        const code = error && typeof error === 'object' ? Object.getOwnPropertyDescriptor(error, 'code')?.value : undefined;
        firstFailure = typeof code === 'string' &&
          ['held', 'invalid', 'conflict', 'busy', 'cancelled', 'timeout', 'ENOENT', 'EACCES', 'EPERM'].includes(code)
          ? code : 'other';
      } catch { firstFailure = 'other'; }
    };
    const invoke = async (request: BackendOperationRequest, budget?: LocalModelReadinessContext): Promise<BackendOperationResult> => {
      const operation = request.operation === 'team.launch.model.configuration.read' ? 'configuration'
        : request.operation === 'team.launch.probe.start' ? 'start'
          : request.operation === 'team.launch.probe.read' ? 'read'
            : request.operation === 'team.launch.probe.cancel' ? 'cancel'
              : request.operation === 'team.launch.probe.status' ? 'status' : 'unexpected';
      observe(operation, 'entry');
      try {
        if (request.operation === 'team.launch.model.configuration.read') {
          const value = await read();
          if (prospective && !checkedInitialConfiguration) {
            expect(value.source.sourceId).toMatch(/^saved-model-/);
            expect(value.source.rosterRevision).toBe(roster.revision);
            checkedInitialConfiguration = true;
          }
          observe(operation, 'returned');
          return { ok: true, value };
        }
        if (request.operation === 'team.launch.probe.status') {
          const value = await readTeamModelProbeStatus({ runtime: f.runtime, management: f.management, teamId,
            commandId: request.commandId, payload: request.payload });
          observe(operation, 'returned');
          return projectBackendResult(request, { ok: true, value });
        }
        if (!['team.launch.probe.start', 'team.launch.probe.read', 'team.launch.probe.cancel'].includes(request.operation))
          assert.fail('Unexpected operation');
        const action = request.operation.slice('team.launch.probe.'.length) as 'start' | 'read' | 'cancel';
        const origin = action === 'start' ? await captureLocalModelReadinessOrigin({ kind: 'team', owner: f.profile.owner,
          contextId: 'local', commandId: request.commandId, selection: { handleId: handle.handleId,
            scope: f.team.definition.scope, payload: request.payload }, workspaces: [f.workspace],
          targets: [{ workspace: f.workspace, providerId: 'test-provider' }],
          current() { /* One original TEST owner and selection. */ }, budget: budget!,
          home: join(f.scope, 'home'), environment: f.profile.runtime!.members[0].environment }) : undefined;
        if (action === 'start') observe(operation, 'origin-returned');
        if (action === 'start') { expect(probeCommand).toBe(''); probeCommand = request.commandId; }
        const value = await executeTeamModelProbe({ runtime: f.runtime, management: f.management, teamId,
          commandId: request.commandId, action, payload: request.payload, ...(origin ? { readiness: {
            preparation: { origin, remainingMs: budget!.remainingMs() }, owner: f.profile.owner,
            handleId: handle.handleId, scope: f.team.definition.scope } } : {}) });
        observe(operation, 'probe-returned');
        return projectBackendResult(request, { ok: true, value });
      } catch (error) {
        observe(operation, 'threw');
        observeFailure(error);
        throw error;
      }
    };
    stage = 'model-preparation';
    if (prospective) {
      const prepared = await prepareCapturedTeamModels({ backend: { invoke }, handle,
        intents: new FileTeamModelProbeIntents(join(f.root, 'intents'), f.root), isCurrent: () => true,
        request: { cwd: f.workspace, providerId: 'opencode', preparationId: 'TEST-preparation',
          modelChecks: [{ providerId: 'opencode', model: 'test-provider/TEST-model', targets: [{ kind: 'lead' }] }] } });
      expect(prepared.ready, JSON.stringify({ publicMessage: prepared.message,
        observations, firstFailure: firstFailure ?? null })).toBe(true);
      expect(checkedInitialConfiguration).toBe(true);
      expect(prepared.capturedTeamReadiness?.selections).toHaveLength(1);
      selection = prepared.capturedTeamReadiness!.selections![0]!;
      expect(selection.draft).toEqual({ providerId: 'opencode', target: { kind: 'lead' }, workspace: f.workspace });
    } else {
      selection = { launchId: view!.source.sourceId, rosterRevision: view!.source.rosterRevision,
        memberId: 'alice-id', model: 'test-provider/TEST-model' };
      const deadline = Date.now() + 100000;
      await invoke({ handle, commandId: 'TEST-old-probe', operation: 'team.launch.probe.start', payload: selection },
        { remainingMs: () => deadline - Date.now() });
      stage = 'capture-probe-profile';
      const selected = await f.runtime.captureLaunchModelProbe(teamId, selection, 'read');
      stage = 'await-probe-settlement';
      await f.management.probes.awaitPrepared(probeCommand, selected.context);
      stage = 'retained-probe-read';
      expect(f.management.probes.readRetainedProbe(probeCommand, selected.context)).toMatchObject({
        phase: 'completed', ok: true, resourceHeld: false });
    }
    stage = 'receipt-and-sources';
    const durable = new FileManagementCommandStore(f.profile.owner.storageRoot).read(probeCommand);
    assert.ok(durable?.kind === 'model.probe' && durable.localModelReadinessOrigin);
    const sources = readinessOriginSources(durable.localModelReadinessOrigin);
    expect(sources.some(source => source.present)).toBe(true);
    for (const source of sources) {
      if (source.present) {
        expect(source).toMatchObject({ fingerprintKdf: { version: 1 } });
        expect(source.digest).not.toBe(legacyReadinessReference(source.path, source.root).digest);
      } else expect(Object.hasOwn(source, 'fingerprintKdf')).toBe(false);
    }
    expect(JSON.stringify(durable.localModelReadinessOrigin)).not.toContain('TEST-LOCALHOST-ONLY');
    stage = 'roster-capture';
    const expected = { expectedRevision: roster.revision, savedSettings: { ...roster.savedSettings!, prompt: 'TEST_UI_BOOT' }, members: [] };
    f.team.connection.replaceRoster({ commandId: 'TEST-roster-CAS', ...expected });
    const capture = () => f.runtime.executeLaunch(teamId, 'capture', 'TEST-capture', { rosterCommandId: 'TEST-roster-CAS' }, {
      preparationId: 'TEST-preparation', remainingMs: 90000, probes: [{ commandId: probeCommand, selection }],
      roster: { commandId: 'TEST-roster-CAS', expected } });
    if (prospective) {
      await capture();
      expect(f.team.owner.runtimeCaptures(f.profile.principalId)).toHaveLength(1);
    } else {
      await expect(capture()).rejects.toMatchObject({ code: 'held' });
      expect(f.team.owner.runtimeCaptures(f.profile.principalId)).toEqual([]);
    }
    stage = 'effects';
    const effects = (await readFile(join(f.scope, 'effects.ndjson'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    expect(effects.filter(row => row.event === 'input')).toEqual([expect.objectContaining({ marker: 'TEST_MODEL_PROBE' })]);
    expect(effects.filter(row => row.event === 'launch')).toHaveLength(1);
    expect(effects.some(row => row.event === 'failure' || row.event === 'connected')).toBe(false);
  } finally { cleanup = 'started'; await f.close(); cleanup = 'completed'; }
});

/** The source gate's aggregate route: original capture, then original action readiness. */
it('captured OpenCode bare Start stays held while its original aggregate probe permits one Runtime without replay', {
  skip: process.platform === 'win32', timeout: 45000,
}, async () => {
  let branch: boolean | null = null, stage = 'fixture', cleanup = 'not-started';
  let lastRuntime: Record<string, unknown> | undefined, refusalBinding: string | undefined;
  let firstRefusal: { phase: string | null; reason: string | null } | undefined;
  observeFailure(() => {
    const field = (name: string): unknown => lastRuntime && Object.getOwnPropertyDescriptor(lastRuntime, name)?.value;
    const phase = field('phase'), custody = field('custody'), nativeReady = field('nativeReady');
    return { case: 'aggregate', prepared: branch, stage, cleanup, firstRefusal: firstRefusal ?? null,
      runtime: lastRuntime ? {
        phase: typeof phase === 'string' && ['unopened', 'opening', 'allocated', 'closing', 'closed', 'held'].includes(phase) ? phase : null,
        custody: typeof custody === 'string' && ['owned', 'released', 'unknown'].includes(custody) ? custody : null,
        nativeReady: typeof nativeReady === 'boolean' ? nativeReady : null,
      } : null };
  });
  const refusals = channel('agent-teams.legacy-host.first-refusal');
  const onRefusal = (event: unknown) => {
    try {
      if (!refusalBinding || firstRefusal || !event || typeof event !== 'object') return;
      const field = (name: string): unknown => Object.getOwnPropertyDescriptor(event, name)?.value;
      if (field('kind') !== 'opencode-open' || field('bindingDigest') !== refusalBinding) return;
      const phase = field('phase');
      firstRefusal = { phase: typeof phase === 'string' && /^[a-z-]{1,64}$/u.test(phase) ? phase : null,
        reason: field('reason') === 'threw' ? 'threw' : null };
    } catch { /* A passive subscriber must never throw into the original operation. */ }
  };
  refusals.subscribe(onRefusal);
  onTestFinished(() => { refusals.unsubscribe(onRefusal); });
  for (const prepared of [false, true]) {
    branch = prepared; stage = 'fixture'; cleanup = 'not-started';
    lastRuntime = undefined; refusalBinding = undefined; firstRefusal = undefined;
    const f = await fixture({ runtimeEnabled: true, projectConfiguration: false });
    const preparation = prepared ? observeLaunchPreparation('alice-id') : undefined;
    try {
      stage = 'capture';
      const teamId = f.team.definition.binding.teamId, handleId = 'TEST-action-handle', contextId = 'local';
      const roster = f.team.connection.readRoster(), rosterCommandId = 'TEST-action-roster';
      f.team.connection.replaceRoster({ commandId: rosterCommandId, expectedRevision: roster.revision,
        savedSettings: roster.savedSettings!, members: [] });
      const view = projectLaunchConfiguration(await f.runtime.executeLaunch(teamId, 'capture',
        'TEST-action-capture', { rosterCommandId }));
      const payload = { launchId: view.launch.launchId, rosterRevision: view.launch.rosterRevision };
      // Use the existing source Desktop V1 caller ceiling, captured once before origin.
      const commandId = 'TEST-action-start', budget = captureRequestReadinessBudget(emulatedSourceOpenCodeRequestTimeoutMs);
      expect(f.runtime.readModelReadinessCapture(teamId, payload)).toBeNull();
      expect(view.launch.admission).toBeUndefined();
      expect(view.launch.members).toHaveLength(1);
      expect(view.launch.members[0]).toMatchObject({ memberId: 'alice-id', status: 'not-started' });
      expect(view.members[0]?.selected).toMatchObject({
        provider: 'opencode', workspace: f.workspace, model: 'TEST-model',
      });
      const store = new TeamOwnerStore(f.profile.owner.storageRoot, f.team.definition.binding.teamName);
      const original = store.read<TeamLaunchRecord>('launches/' + runtimeDigest(payload.launchId) + '.json');
      assert.ok(original?.definition.capture);
      const effectsPath = join(f.scope, 'effects.ndjson');
      if (!prepared) {
        stage = 'bare-start-refusal';
        await expect(f.runtime.executeLaunch(teamId, 'start', commandId, payload)).rejects.toMatchObject({ code: 'held' });
        await expect(readFile(effectsPath)).rejects.toMatchObject({ code: 'ENOENT' });
        continue;
      }
      try { refusalBinding = managementDigest(original.definition.members[0]!.binding); }
      catch { /* Missing diagnostic identity never changes the original operation. */ }
      stage = 'readiness-origin';
      const approvalPath = join(f.root, 'TEST-private-network-approvals.json');
      const origin = await captureLocalModelReadinessOrigin({ kind: 'team', owner: f.profile.owner,
        contextId, commandId, selection: { handleId, scope: f.team.definition.scope, payload },
        workspaces: [f.workspace], targets: [{ workspace: f.workspace,
          providerId: parseOpenCodeQualifiedModelRef(view.members[0]!.selected!.model)?.sourceId ?? null }],
        current() { /* One original TEST owner remains current until cleanup. */ }, budget,
        home: join(f.scope, 'home'), environment: { ...f.profile.runtime!.members[0]!.environment },
        readApprovals: new JsonLocalProviderPrivateNetworkApprovalStore(approvalPath).capture() });
      stage = 'prepared-start';
      await f.runtime.executeLaunch(teamId, 'start', commandId, payload, {
        preparation: readinessPreparationWire(createReadinessPreparation(origin, budget)),
        owner: f.profile.owner, handleId, scope: f.team.definition.scope });
      const read = async () => {
        stage = 'runtime-read';
        const value = await f.runtime.execute(teamId, 'read', { memberId: 'alice-id' }, 'TEST-action-ready');
        assert.ok(value && typeof value === 'object' && !Array.isArray(value));
        lastRuntime = value as Record<string, unknown>; stage = 'runtime-returned';
        return value as Record<string, unknown>;
      };
      const deadline = performance.now() + 15000;
      stage = 'runtime-preparation';
      await preparation!.waitUntil(deadline);
      let runtime = await read();
      assert.ok(performance.now() < deadline, 'Original finite Runtime observation budget');
      while (runtime.nativeReady !== true) {
        assert.ok(performance.now() < deadline, 'Original finite Runtime readiness budget');
        stage = 'runtime-poll-wait';
        await delay(Math.min(25, Math.max(0, deadline - performance.now())));
        runtime = await read();
        assert.ok(performance.now() < deadline, 'Original finite Runtime observation budget');
      }
      stage = 'probe-readback';
      const probeReadback = { profile: f.profile, team: 0, handleId, contextId,
        commandId, payload, fingerprint: original.fingerprint, captureDigest: runtimeDigest(original.definition.capture) };
      const beforeReadback = await readFile(effectsPath, 'utf8');
      const changedProfile = structuredClone(f.profile);
      changedProfile.runtime!.members[0]!.accountBinding = 'TEST-changed-readback-account';
      await expect(readEmulatedSourceActionProbe({ ...probeReadback, profile: changedProfile })).rejects.toThrow();
      const receipt = await readEmulatedSourceActionProbe(probeReadback);
      expect(receipt).toMatchObject({ phase: 'completed', ok: true, resourceHeld: false });
      const beforeReplay = await readFile(effectsPath, 'utf8');
      expect(beforeReplay).toBe(beforeReadback);
      const effects: Record<string, unknown>[] = beforeReplay.trim().split('\n').map(line => JSON.parse(line));
      const probes = effects.filter(row => row.event === 'input');
      expect(effects.filter(row => row.event === 'launch')).toHaveLength(2);
      expect(probes).toEqual([expect.objectContaining({ role: 'runtime', marker: 'TEST_MODEL_PROBE' })]);
      expect(effects.filter(row => row.event === 'terminal')).toEqual([
        expect.objectContaining({ pid: probes[0]!.pid, marker: 'TEST_MODEL_PROBE', outcome: 'succeeded' }),
      ]);
      expect(effects.filter(row => row.event === 'connected')).toHaveLength(1);
      expect(effects.some(row => row.event === 'connected' && row.pid === probes[0]!.pid)).toBe(false);
      expect(effects.some(row => row.event === 'failure')).toBe(false);
      stage = 'replay';
      await f.runtime.executeLaunch(teamId, 'start', commandId, payload);
      expect(await readFile(effectsPath, 'utf8')).toBe(beforeReplay);
      expect(f.runtime.readModelReadinessCapture(teamId, payload)).toBeNull();
      assert.equal(typeof runtime.generation, 'string');
      stage = 'stop';
      await f.runtime.execute(teamId, 'stop', { memberId: 'alice-id', expectedGeneration: runtime.generation }, 'TEST-action-stop');
      expect(await read()).toMatchObject({ phase: 'closed', custody: 'released', nativeReady: false });
      await expect(readFile(approvalPath)).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(readFile(join(f.workspace, 'opencode.json'))).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      preparation?.restore();
      cleanup = 'started'; await f.close(); cleanup = 'completed';
    }
  }
});
