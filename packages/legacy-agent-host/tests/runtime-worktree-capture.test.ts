import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { createFilesystemTeamOwner } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { FileTeamRuntimeBindings } from '../dist/adapters/team/FileTeamRuntimeBindings.js';
import { RuntimeTeamCoordinator } from '../dist/composition/RuntimeTeamCoordinator.js';
import { RuntimeTeamCaptures } from '../dist/composition/RuntimeTeamCaptures.js';
import { createCapturedRuntimePreparation } from '../dist/composition/RuntimeTeamInitialization.js';
import { readRuntimeCaptureSourceOriginal } from '../dist/composition/retainedRuntimeCapture.js';
import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { prepareRuntimeTemplateFixture } from './fixtures/prepared-runtime-templates.ts';
import { prepareRuntimeCaptureProfiles } from '../dist/composition/createRuntimeTeamLaunch.js';
import { PreparedRuntimeProfileIdentity } from '../dist/composition/PreparedRuntimeRecipeTemplates.js';
import { TeamLiveRosterMembership } from '../dist/team/liveRosterMembership.js';
import {
  capturedTeam,
  runtimeCaptureRecipeCandidates,
  runtimeCaptureSourceSchema,
} from '../dist/composition/runtimeCaptureSource.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { effectId } from '../dist/team/identity.js';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';
import type { RuntimeCaptureSource } from '../dist/composition/runtimeCaptureSource.js';
import type { RuntimeRecipeSources } from '../dist/composition/runtimeSourceContracts.js';
import type { HostedTeam, MemberEntry } from '../dist/composition/MemberEntry.js';
import type { TeamLaunchRecord } from '../dist/team-launch/contracts.js';
import { TeamLaunchOwner } from '../dist/team-launch/TeamLaunchOwner.js';
import type { MemberProvider } from '../dist/adapters/providers/MemberProvider.js';
import type { TeamMcpEndpoint } from '../dist/mcp/contracts.js';
import { MemberWorkSyncNudgeDispatchScheduler } from '../dist/work-sync/scheduling/MemberWorkSyncNudgeDispatchScheduler.js';
import { closeRuntimeAfterSeal, sealRuntimeEntries } from '../dist/composition/createRuntimeLifecyclePorts.js';
import type { OwnerState } from '../dist/team/ownerState.js';
import type { Session } from '@agent-teams/provider-session-contracts';
import { canFinalizeWorktreeLaunch } from '../dist/team-launch/worktreePreparation.js';
import { capturedMcpSourceCurrent } from '../dist/mcp-catalog/capturedSource.js';
import { liveRuntimeCaptureSchema, restoreLiveRosterRuntimeEntries } from '../dist/composition/captureLiveRosterMember.js';
import { restoreLiveRuntimeOriginals } from '../dist/composition/liveRuntimeCaptureSchema.js';
import { liveRosterHostedTeam, compileLiveProfile } from '../dist/composition/nativeMemberRuntimeCapture.js';
import { readMemberProfilePairs } from '../dist/composition/createMemberEntry.js';
import { selectedLaunchConfiguration } from '../dist/composition/launchConfiguration.js';
import type { RetainedNativeLaunch } from '../dist/composition/createRuntimeNativeMemberCreation.js';
import { assertRuntimeWorktree } from '../dist/composition/runtimeWorktreeCapture.js';
import { createLiveRosterLaunch } from '../dist/team-launch/liveRosterMembership.js';
import { applyUnconfiguredMemberSelections } from '../dist/team-launch/applyUnconfiguredMemberSelections.js';
import { validateRestoreJournal } from '../dist/team-launch/validateRestoreJournal.js';
import type { LiveRosterPrivateInput } from '../dist/team/liveRosterMembership.js';
import type { LiveLaunchRecord } from '../dist/team-launch/liveRosterMembership.js';
import type { ExpectedLaunchMember } from '../dist/team-launch/contracts.js';
import { initialContextDigest } from '../dist/team-launch/context.js';

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}
async function fixture(t: TestContext) {
  // Git reports long canonical paths; the Windows tmpdir may be an 8.3 alias such as RUNNER~1.
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'TEST-worktree-composition-')));
  const repo = join(root, 'project'),
    storageRoot = join(root, 'storage');
  mkdirSync(repo);
  mkdirSync(storageRoot);
  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'core.autocrlf', 'false');
  git(repo, 'config', 'user.name', 'iliya');
  git(repo, 'config', 'user.email', 'iliyazelenkog@gmail.com');
  writeFileSync(join(repo, 'progress.txt'), 'original\n');
  writeFileSync(
    join(repo, '.mcp.json'),
    JSON.stringify({
      mcpServers: {
        'TEST-project-tool': {
          command: 'TEST-do-not-execute',
          args: ['exact'],
        },
      },
    })
  );
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'TEST workspace');
  const config = join(root, 'TEST-claude.json');
  writeFileSync(config, '{}');
  const binding = {
    backendId: 'TEST-backend',
    teamId: 'TEST-team',
    teamName: 'test-worktree',
  };
  const definition: TeamHostProfile['teams'][number] = {
    binding,
    scope: {
      projectId: 'TEST-project',
      workspaceId: 'TEST-workspace',
      teamId: binding.teamId,
      runId: 'TEST-base',
      memberId: 'human',
      generation: '0',
    },
    members: [
      { memberId: 'lead', name: 'captain', role: 'lead' },
      {
        memberId: 'alice',
        name: 'alice',
        role: 'member',
        settings: { isolation: 'worktree' },
      },
    ],
    savedSettings: {
      cwd: repo,
      worktree: 'global-test',
      providerId: 'anthropic',
      extraCliArgs: '--max-turns 3',
    },
    grants: [
      {
        principalId: 'human',
        memberName: 'user',
        permissions: ['read', 'admin', 'task.write', 'message.write'],
      },
    ],
  };
  const profile: TeamHostProfile = {
    schemaVersion: 1,
    principalId: 'human',
    teams: [definition],
    owner: {
      ownerId: 'TEST-owner',
      profileId: 'TEST-profile',
      revision: 'TEST-revision',
      storageRoot,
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
          model: 'TEST-model',
          accountBinding: 'TEST-private-account',
          cwd: repo,
          executable: { path: join(root, 'TEST-never-native'), sha256: 'a'.repeat(64) },
          environment: { HOME: root, CLAUDE_CONFIG_DIR: root },
          nativeTools: [],
          autoAllowedTools: [],
          mcpCatalogSource: { claudeConfigPath: config },
          limits: {
            queuedInputs: 8,
            inputBytes: 4096,
            outputBytes: 8192,
            outputEvents: 128,
            pendingInteractions: 8,
            // Match the normal Desktop member allowance from buildHostProfile.ts.
            timeoutMs: 300_000,
          },
        },
      ],
    },
  };
  let runtime: RuntimeTeamCoordinator;
  const owner = createFilesystemTeamOwner({
    root: storageRoot,
    binding,
    members: definition.members.map(({ memberId, name, role, settings }) => ({
      memberId,
      name,
      role,
      ...(settings === undefined ? {} : { settings }),
    })),
    savedSettings: definition.savedSettings!,
    grants: definition.grants.map(({ principalId, memberName, permissions }) => ({
      principalId,
      memberName,
      permissions: [...permissions],
    })),
    assertRosterEditable: (members, excludeOpening) =>
      runtime?.assertRosterEditable(binding.teamId, members, excludeOpening),
  });
  const connection = owner.connect('human');
  const team: HostedTeam = {
    definition,
    owner,
    connection,
    operatorPrincipalId: 'human',
  };
  const observed: { memberId: string; cwd: string }[] = [];
  const created: { provider: MemberProvider; endpoint: TeamMcpEndpoint; session: Session }[] = [];
  let checkedClose: Promise<void> | undefined;
  let current = true;
  const assertWriter = () => { if (!current) throw new Error('TEST stale writer'); };
  const header = new FileHostFingerprintIdentity(storageRoot,
    { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId }, assertWriter);
  header.createInitial(assertWriter);
  const captureFingerprintIdentity = () => {
    const identity = header.readExisting();
    assert.ok(identity, 'the original TEST Host Header remains available');
    return identity;
  };
  let templates = await prepareRuntimeTemplateFixture(profile, captureFingerprintIdentity, assertWriter);
  const captureTemplates = () => { assert.ok(templates); return templates; };
  const makeRuntime = () =>
    new RuntimeTeamCoordinator({
      profile,
      captureFingerprintIdentity,
      captureTemplates,
      teams: new Map([[binding.teamId, team]]),
      assertWriter,
      createProvider(context) {
        observed.push({
          memberId: context.profile.memberId,
          cwd: context.profile.cwd,
        });
        let end!: () => void;
        let opened = false;
        const done = new Promise<void>((resolve) => {
          end = resolve;
        });
        const session: Session = {
          sessionRef: `TEST-${observed.length}`,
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
          checkReadiness: async () => ({ ok: true, value: undefined }),
          checkpoint: () => ({ ok: false, code: 'unsupported' }),
          close: async () => {
            end();
            return { logicallyClosed: true, cleanup: 'confirmed' };
          },
        };
        const provider: MemberProvider = {
          factory: {
            open: async () => {
              assert.equal(context.canAllocate(), true);
              opened = true;
              return { driver: session, capabilities: [...context.request.requiredCapabilities] };
            },
          },
          isReady: () => true,
          initialContextEvidence: () => opened ? {
            kind: 'native-configuration', contextDigest: initialContextDigest(context.instructions),
            generation: context.endpoint.binding.generation, configRevision: context.request.configRevision,
          } : undefined,
          seal() {},
          cleanup: async () => true,
        };
        created.push({ provider, endpoint: context.endpoint, session });
        return provider;
      },
    });
  runtime = makeRuntime();
  t.after(async () => {
    current = true;
    await (checkedClose ?? runtime.close());
    rmSync(root, { recursive: true, force: true });
  });
  const roster = connection.readRoster();
  connection.replaceRoster({
    commandId: 'TEST-roster',
    expectedRevision: roster.revision,
    savedSettings: definition.savedSettings!,
    members: [{ name: 'alice', isolation: 'worktree' }],
  });
  const store = new TeamOwnerStore(storageRoot, binding.teamName);
  const record = (commandId: string) =>
    store.read<TeamLaunchRecord>(
      `launches/${runtimeDigest(effectId('team-launch', binding.teamId, commandId))}.json`
    )!;
  return {
    root,
    repo,
    profile,
    team,
    owner,
    connection,
    store,
    observed,
    created,
    async assertClose(check: (closing: Promise<void>) => Promise<void>) {
      assert.equal(checkedClose, undefined, 'this original close is checked exactly once');
      checkedClose = check(runtime.close());
      await checkedClose;
    },
    record,
    captureTemplates,
    captureFingerprintIdentity,
    async prepareCapture(commandId: string) {
      const source = runtimeCaptureSourceSchema.parse(record(commandId).definition.capture);
      const readOriginal = () => runtimeCaptureSourceSchema.parse(record(commandId).definition.capture);
      const assertOriginal = () => { assertWriter(); assert.deepEqual(readOriginal(), source); };
      return prepareRuntimeCaptureProfiles({ profile, team, source, mode: 'restore',
        captureFingerprintIdentity, captureTemplates, readOriginal,
        assertStableOriginal: assertOriginal, assertPreparationCurrent: assertOriginal });
    },
    runtime: () => runtime,
    capture: (id: string) =>
      runtime.executeLaunch(binding.teamId, 'capture', id, {
        rosterCommandId: 'TEST-roster',
      }),
    stale: () => {
      current = false;
    },
    restart: async (afterClose?: () => void) => {
      await runtime.close();
      afterClose?.();
      templates = await prepareRuntimeTemplateFixture(profile, captureFingerprintIdentity, assertWriter);
      runtime = makeRuntime();
    },
  };
}

test('actual capture persists worktree intent before Git, then captures real target MCP and native cwd', async (t) => {
  const f = await fixture(t),
    commandId = 'TEST-capture-one';
  const launchId = effectId('team-launch', f.team.definition.binding.teamId, commandId);
  const recordPath = join(f.store.directory, 'launches', `${runtimeDigest(launchId)}.json`);
  const marker = join(f.root, 'TEST-during-checkout.json');
  const script = join(f.root, 'TEST-record-proof.mjs');
  writeFileSync(
    script,
    `import {copyFileSync} from 'node:fs'; copyFileSync(${JSON.stringify(recordPath)}, ${JSON.stringify(marker)});`
  );
  const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
  const hook = join(f.repo, '.git/hooks/post-checkout');
  git(f.repo, 'config', 'core.hooksPath', join(f.repo, '.git/hooks'));
  writeFileSync(hook, `#!/bin/sh\n${quote(process.execPath)} ${quote(script)}\n`);
  chmodSync(hook, 0o700);
  await f.capture(commandId);
  const during = JSON.parse(readFileSync(marker, 'utf8')) as TeamLaunchRecord;
  assert.equal(
    during.definition.members.length,
    0,
    'future native profiles are not admitted before actual catalog bytes exist'
  );
  assert.equal(during.members.length, 0);
  assert.ok(during.worktreePreparation);
  assert.equal(during.worktreePreparation.completedSourceDigest, undefined);
  assert.ok(during.worktrees?.some((row) => row.state === 'attempted'));
  assert.equal(f.observed.length, 0, 'capture finalizes metadata without opening native members');
  const record = f.record(commandId),
    source = runtimeCaptureSourceSchema.parse(record.definition.capture);
  assert.equal(record.worktreePreparation!.completedSourceDigest, runtimeDigest(source));
  assert.equal(record.definition.members.length, 2);
  assert.deepEqual(
    record.worktrees!.map((row) => row.state),
    ['completed', 'completed']
  );
  const compiled = await f.prepareCapture(commandId);
  const pendingStore = new TeamOwnerStore(join(f.root, 'TEST-pending'), f.team.definition.binding.teamName);
  pendingStore.write(`launches/${runtimeDigest(launchId)}.json`, during);
  for (const member of compiled.registration.members) {
    assert.throws(
      () => new FileTeamRuntimeBindings(pendingStore).current(member.delivery),
      { code: 'hold' },
      'unfinished intent must remain unavailable to finalized runtime binding lookup'
    );
    assert.equal(
      new FileTeamRuntimeBindings(f.store).current(member.delivery)!.configurationDigest,
      record.definition.members.find((row) => row.memberId === member.memberId)!.configurationDigest
    );
  }
  const candidates = runtimeCaptureRecipeCandidates(
    f.profile,
    f.team.definition.binding.teamId,
    source,
    undefined,
    f.captureTemplates()
  );
  assert.deepEqual(
    candidates.map((recipe) => recipe.cwd),
    compiled.profiles.map((recipe) => recipe.cwd)
  );
  for (const selected of compiled.profiles) {
    assert.ok(existsSync(join(selected.cwd, '.mcp.json')));
    assert.ok(selected.capturedMcpServers?.['TEST-project-tool']);
    assert.notEqual(selected.cwd, f.repo);
    assert.deepEqual(selected.extraArgs, ['--max-turns', '3']);
    assert.equal(
      record.definition.members.find((row) => row.memberId === selected.memberId)!
        .configurationDigest,
      compiled.identities.get(selected.memberId)!.digest(selected)
    );
    assert.deepEqual(record.definition.members.find(row => row.memberId === selected.memberId)!.configurationIdentity,
      compiled.identities.get(selected.memberId)!.identity);
    assert.notEqual(compiled.identities.get(selected.memberId)!.digest(selected), runtimeDigest(selected));
    await f.runtime().execute(f.team.definition.binding.teamId, 'open', {
      memberId: selected.memberId,
    });
    assert.equal(f.observed.find((row) => row.memberId === selected.memberId)!.cwd, selected.cwd);
    await f.runtime().execute(f.team.definition.binding.teamId, 'stop', {
      memberId: selected.memberId,
    });
  }
  assert.notEqual(compiled.profiles[0]!.cwd, compiled.profiles[1]!.cwd);
  const immutable = (value: TeamLaunchRecord) => ({
    definition: value.definition,
    worktreePreparation: value.worktreePreparation,
    worktrees: value.worktrees,
  });
  const before = immutable(f.record(commandId)),
    opens = f.observed.length;
  await f.capture(commandId);
  assert.deepEqual(
    immutable(f.record(commandId)),
    before,
    'response loss retains original final source and workspace receipts'
  );
  assert.equal(f.observed.length, opens);

  const live = await fixture(t), liveCommand = 'TEST-live-capture', baseCommand = 'TEST-live-base';
  await live.capture(baseCommand);
  await live.runtime().execute(live.team.definition.binding.teamId, 'open', { memberId: 'lead' });
  const original = structuredClone(live.record(baseCommand));
  const roster = live.connection.readRoster(), settings = {
    isolation: 'worktree' as const, providerId: 'anthropic' as const, providerBackendId: 'adapter' as const,
    model: 'TEST-member-model', effort: 'high' as const, fastMode: 'on' as const,
    role: 'TEST reviewer', workflow: 'TEST exact workflow',
  };
  const payload = { expectedRevision: roster.revision,
    members: [...roster.members.filter(member => member.role !== 'lead').map(member =>
      ({ name: member.name, ...member.settings })), { name: 'charlie', ...settings }] };
  const invoke = (conversation: LiveRosterPrivateInput) => live.runtime().executeLiveRoster({
    teamId: live.team.definition.binding.teamId, commandId: liveCommand,
    payload: conversation.phase === 'read' ? { expected: payload } : payload, conversation,
    method: conversation.phase === 'read' ? 'team.roster.lookup' : 'team.roster.replace',
    binding: { schemaVersion: 1, handleId: 'TEST-live-handle', owner: live.profile.owner,
      scope: live.team.definition.scope },
  });
  const response = await invoke({ phase: 'capture', remainingMs: 100_000 });
  assert.ok(response.ok && 'liveRosterCapture' in response);
  const view = response.liveRosterCapture, captured = live.record(baseCommand), row = captured.liveMembership![0]!;
  assert.equal(row.phase, 'captured');
  const capture = liveRuntimeCaptureSchema.parse(row.capture);
  assert.deepEqual(capture.member.settings, settings);
  assert.equal(view.target.workspace, capture.workspace);
  assert.equal(view.target.configurationDigest, capture.configurationDigest);
  assert.deepEqual(view.target.configurationIdentity, capture.configurationIdentity);
  assert.ok(capture.configurationIdentity && capture.recipeIdentity && capture.templateDigestIdentity);
  assert.deepEqual(capture.configurationIdentity, capture.recipeIdentity);
  assert.deepEqual(capture.recipeIdentity, capture.templateDigestIdentity);
  assert.deepEqual(capture.templateIdentity?.fingerprintKdf, capture.templateDigestIdentity.fingerprintKdf);
  assert.notEqual(capture.workspace, live.repo);
  assert.notEqual(capture.workspace, original.worktrees![0]!.target.path);
  assert.equal(capture.worktree!.binding.target.path, capture.workspace);
  assert.ok(lstatSync(capture.workspace).isDirectory());
  assert.deepEqual(captured.definition, original.definition, 'private capture does not publish a target');
  assert.deepEqual(captured.members, original.members, 'private capture does not claim a target');
  assert.deepEqual(captured.worktrees!.slice(0, original.worktrees!.length), original.worktrees);
  assert.deepEqual(live.connection.readRoster(), roster);
  assert.equal(live.observed.length, 1, 'only the original lead has an allocated provider');
  const pending = await invoke({ phase: 'capture', remainingMs: 100_000 });
  assert.deepEqual(pending, response, 'duplicate capture retains the exact original private view');
  const wrong = await invoke({ phase: 'continue', captureDigest: 'f'.repeat(64), remainingMs: 100_000 });
  assert.deepEqual(wrong, pending);
  assert.equal(live.observed.length, 1);
  const retainedWorkspace = { inode: lstatSync(capture.workspace, { bigint: true }).ino.toString(), head: git(capture.workspace, 'rev-parse', 'HEAD') };
  await live.restart();
  assert.deepEqual(await invoke({ phase: 'read' }), pending);
  assert.deepEqual(await invoke({ phase: 'continue', captureDigest: view.captureDigest, remainingMs: 100_000 }), pending);
  assert.equal(live.observed.length, 1, 'cold lookup cannot recreate the first continuation');
  assert.equal(lstatSync(capture.workspace, { bigint: true }).ino.toString(), retainedWorkspace.inode);
  assert.equal(git(capture.workspace, 'rev-parse', 'HEAD'), retainedWorkspace.head);
  assert.deepEqual(live.record(baseCommand).liveMembership, captured.liveMembership);
});

for (const originalLoss of ['owned worktree', 'captured MCP artifact'] as const)
test(`actual qualified live member keeps selected profile choices and rejects a substituted ${originalLoss}`, async t => {
  const f = await fixture(t), baseCommand = 'TEST-live-worktree-base', commandId = 'TEST-live-worktree-add';
  await f.capture(baseCommand);
  await f.runtime().execute(f.team.definition.binding.teamId, 'open', { memberId: 'lead' });
  const roster = f.connection.readRoster();
  const settings = { isolation: 'worktree' as const, providerId: 'anthropic' as const,
    providerBackendId: 'adapter' as const, model: 'TEST-member-model', effort: 'high' as const,
    fastMode: 'on' as const, role: 'TEST reviewer', workflow: 'TEST exact workflow' };
  const payload = { expectedRevision: roster.revision, members: [
    ...roster.members.filter(member => member.role !== 'lead').map(member => ({ name: member.name, ...member.settings })),
    { name: 'charlie', ...settings }] };
  const invoke = (conversation: LiveRosterPrivateInput) => f.runtime().executeLiveRoster({
    teamId: f.team.definition.binding.teamId, commandId, payload, conversation, method: 'team.roster.replace',
    binding: { schemaVersion: 1, handleId: 'TEST-live-worktree-handle', owner: f.profile.owner,
      scope: f.team.definition.scope } });
  const captured = await invoke({ phase: 'capture', remainingMs: 100_000 });
  assert.ok(captured.ok && 'liveRosterCapture' in captured);
  const view = captured.liveRosterCapture;
  const completed = await invoke({ phase: 'continue', captureDigest: view.captureDigest, remainingMs: 100_000 });
  assert.ok(completed.ok && 'value' in completed, JSON.stringify(completed));
  const entries = (f.runtime() as unknown as { entries: Map<string, MemberEntry> }).entries;
  const entry = [...entries.values()].find(value => value.profile.memberId === view.target.memberId)!;
  assert.ok(entry, 'the original continuation installed the actual qualified entry');
  assert.equal(entry.profile.cwd, view.target.workspace);
  assert.equal(entry.profile.model, settings.model);
  assert.equal(entry.profile.provider, 'claude');
  if (entry.profile.provider !== 'claude') throw new Error('TEST provider mismatch');
  assert.match(entry.profile.nativeOptions!.projectInstructions!.append!, /TEST exact workflow/);
  assert.ok(entry.profile.capturedMcpServers?.['TEST-project-tool']);
  assert.deepEqual(entry.profile.extraArgs, ['--max-turns', '3']);
  const pairs = readMemberProfilePairs(entry);
  assert.deepEqual(pairs.configurationIdentity, view.target.configurationIdentity);
  assert.equal(pairs.configurationDigest, view.target.configurationDigest);
  assert.notEqual(pairs.configurationDigest, runtimeDigest(entry.profile));
  assert.equal(entry.readProcessOrigin?.(), undefined);
  const owner = f.runtime() as unknown as { retainedLaunches: Map<string, RetainedNativeLaunch> };
  const retained = [...owner.retainedLaunches.values()].find(value => value.team.launchId === view.launchId)!;
  assert.ok(retained);
  const derive = t.mock.method(crypto, 'scrypt', () => assert.fail('live metadata cannot derive material'));
  syncBuiltinESMExports();
  try {
    const rows = restoreLiveRosterRuntimeEntries({ profile: f.profile, team: retained.team,
      assertCurrent() { assert.equal([...owner.retainedLaunches.values()].includes(retained), true); },
      captureFingerprintIdentity: f.captureFingerprintIdentity });
    const original = rows.find(value => value.observation.profile.memberId === view.target.memberId)!.observation;
    original.assertOriginal(); original.assertProfileIdentity();
    assert.deepEqual(original.configuration, selectedLaunchConfiguration(entry.profile));
    assert.deepEqual(original.profilePairs, pairs);
    assert.equal(derive.mock.callCount(), 0);
    const directory = f.store.directory, detached = directory + '-TEST-live-callback-original';
    const launchPath = join(directory, 'launches', `${runtimeDigest(view.launchId)}.json`);
    const launchBytes = readFileSync(launchPath);
    let removed = false;
    try {
      assert.throws(() => restoreLiveRuntimeOriginals({
        profile: f.profile,
        team: retained.team,
        assertCurrent() { assert.equal([...owner.retainedLaunches.values()].includes(retained), true); },
        captureFingerprintIdentity: f.captureFingerprintIdentity,
      }, {
        hostedTeam(selectedTeam, member, selection, revision) {
          const target = liveRosterHostedTeam(selectedTeam, member, selection, revision);
          assert.equal(removed, false);
          renameSync(directory, detached);
          removed = true;
          return target;
        },
        compileProfile: compileLiveProfile,
        prepare: async () => assert.fail('metadata inspection cannot prepare a native member'),
      }), { code: 'hold' });
      assert.equal(removed, true, 'the actual hosted-Team callback removed the original namespace');
      assert.equal(existsSync(directory), false, 'metadata continuation must not recreate missing custody');
      assert.equal(derive.mock.callCount(), 0);
    } finally {
      if (removed) {
        if (existsSync(directory)) rmSync(directory, { recursive: true });
        renameSync(detached, directory);
      }
    }
    assert.deepEqual(readFileSync(launchPath), launchBytes);
  } finally { derive.mock.restore(); syncBuiltinESMExports(); }
  await assertRuntimeWorktree(entry);
  const opens = f.observed.length;
  if (originalLoss === 'owned worktree') {
    git(f.repo, 'worktree', 'move', view.target.workspace, `${view.target.workspace}-TEST-retained`);
    mkdirSync(view.target.workspace);
    writeFileSync(join(view.target.workspace, 'foreign.txt'), 'TEST foreign live workspace');
    await assert.rejects(assertRuntimeWorktree(entry), { reason: 'owned-worktree-identity-changed' });
    assert.equal(readFileSync(join(view.target.workspace, 'foreign.txt'), 'utf8'), 'TEST foreign live workspace');
  } else {
    const store = new TeamOwnerStore(f.profile.owner.storageRoot, f.team.definition.binding.teamName);
    const artifactPath = join(store.directory, 'launches/mcp-recipes',
      `${runtimeDigest([commandId, view.target.memberId])}.json`);
    const originalBytes = readFileSync(artifactPath);
    const changed = JSON.parse(originalBytes.toString('utf8'));
    changed.baseRecipeDigest = '0'.repeat(64);
    writeFileSync(artifactPath, JSON.stringify(changed));
    assert.throws(() => readMemberProfilePairs(entry), { code: 'hold' },
      'the actual qualified live entry re-reads its original artifact before using its profile proof');
    writeFileSync(artifactPath, originalBytes);
    assert.throws(() => readMemberProfilePairs(entry), { code: 'hold' },
      'restoring artifact bytes cannot heal an already lost original proof');
    assert.deepEqual(readFileSync(artifactPath), originalBytes);
  }
  assert.equal(f.observed.length, opens, 'original resource verification allocates no provider');
});

// An original replaced on disk (no own write) after the qualification await is seen only by the
// physical closing check before publication, never by the operation's earlier in-memory verdict.
for (const loss of ['Team', 'recipe'] as const)
test(`live Add refuses a ${loss} original replaced before its publication closing check`, async t => {
  const f = await fixture(t);
  await f.capture('TEST-closing-base');
  await f.runtime().execute(f.team.definition.binding.teamId, 'open', { memberId: 'lead' });
  const roster = f.connection.readRoster(), commandId = 'TEST-closing-add';
  const payload = { expectedRevision: roster.revision, members: [
    ...roster.members.filter(member => member.role !== 'lead').map(member => ({ name: member.name, ...member.settings })),
    { name: 'charlie', isolation: 'worktree' as const }] };
  const invoke = (conversation: LiveRosterPrivateInput) => f.runtime().executeLiveRoster({
    teamId: f.team.definition.binding.teamId, commandId, payload, conversation, method: 'team.roster.replace',
    binding: { schemaVersion: 1, handleId: 'TEST-closing-handle', owner: f.profile.owner, scope: f.team.definition.scope } });
  const captured = await invoke({ phase: 'capture', remainingMs: 100_000 });
  assert.ok(captured.ok && 'liveRosterCapture' in captured, JSON.stringify(captured));
  const path = loss === 'Team' ? join(f.store.directory, 'state.json') : join(f.store.directory,
    'launches/mcp-recipes', `${runtimeDigest([commandId, captured.liveRosterCapture.target.memberId])}.json`);
  let original: Buffer | undefined;
  for (const name of ['prepare', 'prepareDerived'] as const) {
    const prepare = PreparedRuntimeProfileIdentity[name] as (...args: unknown[]) => Promise<unknown>;
    t.mock.method(PreparedRuntimeProfileIdentity, name, async (...args: unknown[]) => {
      const value = await prepare.apply(PreparedRuntimeProfileIdentity, args);
      if (!original) {
        original = readFileSync(path);
        const replaced = JSON.parse(original.toString('utf8'));
        if (loss === 'Team') replaced.savedSettings = { ...replaced.savedSettings, prompt: 'TEST foreign' };
        else replaced.baseRecipeDigest = '0'.repeat(64);
        writeFileSync(path, JSON.stringify(replaced));
      }
      return value;
    });
  }
  const publish = t.mock.method(TeamLiveRosterMembership.prototype, 'publishTarget');
  const completed = await invoke({ phase: 'continue', captureDigest: captured.liveRosterCapture.captureDigest,
    remainingMs: 100_000 });
  assert.ok(original, 'the original was replaced after the qualification await');
  writeFileSync(path, original); // Only the original Team releases the refused Add.
  assert.equal(completed.ok, false, JSON.stringify(completed));
  assert.equal(publish.mock.callCount(), 0, 'nothing is published after the replacement');
});

test('fresh capture after cold relaunch reuses exact owned named/member paths and keeps progress bytes', async (t) => {
  const f = await fixture(t);
  await f.capture('TEST-original');
  const first = f.record('TEST-original');
  for (const receipt of first.worktrees!) {
    const cwd = receipt.target.path;
    writeFileSync(join(cwd, 'progress.txt'), 'committed member progress\n');
    git(cwd, 'commit', '-am', 'TEST progress');
    writeFileSync(join(cwd, 'scratch.bin'), Buffer.from([0, 1, 2, 255]));
  }
  const before = first.worktrees!.map((row) => ({
    path: row.target.path,
    inode: lstatSync(row.target.path, { bigint: true }).ino.toString(),
    head: git(row.target.path, 'rev-parse', 'HEAD'),
    status: git(row.target.path, 'status', '--porcelain=v1'),
  }));
  await f.restart();
  await f.capture('TEST-fresh');
  const fresh = f.record('TEST-fresh');
  assert.deepEqual(
    fresh.worktrees!.map((row) => row.target.path),
    before.map((row) => row.path)
  );
  for (const expected of before) {
    assert.equal(lstatSync(expected.path, { bigint: true }).ino.toString(), expected.inode);
    assert.equal(git(expected.path, 'rev-parse', 'HEAD'), expected.head);
    assert.equal(git(expected.path, 'status', '--porcelain=v1'), expected.status);
    assert.deepEqual(readFileSync(join(expected.path, 'scratch.bin')), Buffer.from([0, 1, 2, 255]));
  }
  const intents = runtimeCaptureSourceSchema.parse(fresh.worktreePreparation!.intent);
  for (const row of intents.worktrees!)
    assert.equal(
      row.plan.proof.head,
      before.find((item) => item.path === row.plan.targetPath)!.head
    );

  // Controlled journal boundary: the old unconfigured Skip has no historical Runtime binding.
  const unconfigured: ExpectedLaunchMember = { memberId: 'TEST-unconfigured', binding: null,
    configurationDigest: null, contextDigest: null, configRevision: null, skipped: false, timeoutMs: 30_000 };
  const initial = { ...structuredClone(fresh.definition), members: [unconfigured] };
  initial.rosterRevision = runtimeDigest({ scope: initial.rosterScope ?? initial.launchId, members: initial.members });
  const skipped = { ...unconfigured, skipped: true }, skipCommand = 'TEST-old-unconfigured-skip';
  const skipAtom = { input: { commandId: skipCommand, launchId: initial.launchId,
      rosterRevision: initial.rosterRevision, memberId: unconfigured.memberId,
      expectedGeneration: null, action: 'skip' as const },
    actor: { principalId: 'human', authorityRevision: 1 }, noAllocation: true,
    sourceAttemptId: `initial-${runtimeDigest({ launchId: initial.launchId, memberId: unconfigured.memberId })}`,
    source: unconfigured, selected: skipped };
  const skip = { ...skipAtom, fingerprint: runtimeDigest(skipAtom), phase: 'selected' as const };
  const definition = { ...initial, members: [skipped] };
  definition.rosterRevision = runtimeDigest({ scope: definition.rosterScope ?? definition.launchId, members: definition.members });
  const originalAttempt = { ...structuredClone(fresh.members[0]!.attempts[0]!),
    attemptId: `action-${runtimeDigest(skipCommand)}`, status: 'skipped' as const };
  let journal: LiveLaunchRecord = { ...structuredClone(fresh), definition,
    fingerprint: runtimeDigest(definition), memberActions: [skip], restorations: [],
    members: [{ memberId: unconfigured.memberId, currentAttemptId: originalAttempt.attemptId, attempts: [originalAttempt] }] };
  const launch = createLiveRosterLaunch({ authorized: callback => callback(), read: () => journal,
    write: next => { journal = next; },
    initial: (_member, attemptId) => ({ ...originalAttempt, attemptId, status: 'not-started' }) });
  const identity = { requestDigest: '1'.repeat(64), originalFingerprint: '2'.repeat(64), authorityRevision: 1,
    principalId: 'human', launchId: initial.launchId, sourceCaptureDigest: runtimeDigest(initial.capture),
    expectedRevision: '3'.repeat(64), hostIncarnation: 'TEST-original-host', cutoff: Date.now() + 100_000,
    memberId: unconfigured.memberId, source: skipped, previous: skipped };
  assert.equal(launch.begin({ ...identity, commandId: 'TEST-live-remove', kind: 'remove' }), true);
  launch.publish('TEST-live-remove', '4'.repeat(64));
  const restoreCommand = 'TEST-live-restore';
  assert.equal(launch.begin({ ...identity, commandId: restoreCommand, kind: 'restore' }), true);
  launch.seed(restoreCommand, { test: 'original immutable capture source' });
  const selected: ExpectedLaunchMember = { ...structuredClone(fresh.definition.members[0]!),
    memberId: unconfigured.memberId, binding: { ...fresh.definition.members[0]!.binding!,
      memberId: unconfigured.memberId, generation: `live-${runtimeDigest({ commandId: restoreCommand,
        requestDigest: identity.requestDigest, previous: null })}` },
    runtimeGeneration: 2, configurationDigest: '5'.repeat(64), baseConfigurationDigest: '5'.repeat(64), skipped: false };
  launch.capture(restoreCommand, { test: 'fresh configured selection' }, selected);
  launch.publish(restoreCommand, '6'.repeat(64));
  validateRestoreJournal(journal);
  assert.deepEqual(applyUnconfiguredMemberSelections(initial, journal).members, [skipped]);
  assert.deepEqual(journal.memberActions, [skip], 'cold projection cannot rewrite the old Skip atom');
  assert.deepEqual(journal.definition.members, [selected], 'fresh current selection remains separate');
  const altered = structuredClone(journal), changed = altered.memberActions![0]!;
  changed.source.timeoutMs++; changed.selected.timeoutMs++;
  const { fingerprint: _fingerprint, phase: _phase, ...changedAtom } = changed;
  changed.fingerprint = runtimeDigest(changedAtom);
  assert.throws(() => applyUnconfiguredMemberSelections(initial, altered), { code: 'hold' });
});

test('stale operator admission refuses before Git and does not mint a launch record', async (t) => {
  const f = await fixture(t);
  f.stale();
  await assert.rejects(async () => f.capture('TEST-stale'), /TEST stale writer/);
  assert.equal(f.record('TEST-stale'), undefined);
  assert.equal(git(f.repo, 'worktree', 'list', '--porcelain').split('worktree ').length - 1, 1);
});

test('replaced target inode is held before the captured native driver can open', async (t) => {
  const f = await fixture(t);
  await f.capture('TEST-before-replacement');
  const target = f.record('TEST-before-replacement').worktrees![0]!.target.path;
  git(f.repo, 'worktree', 'move', target, `${target}-TEST-retained`);
  mkdirSync(target);
  writeFileSync(join(target, 'foreign.txt'), 'foreign replacement bytes');
  await assert.rejects(
    f.runtime().execute(f.team.definition.binding.teamId, 'open', { memberId: 'lead' }),
    { reason: 'owned-worktree-identity-changed' }
  );
  assert.equal(f.observed.length, 0, 'the native factory must never receive the replaced cwd');
  assert.equal(readFileSync(join(target, 'foreign.txt'), 'utf8'), 'foreign replacement bytes');
});

test('cold replay after completed-receipt ACK loss keeps original plans when base HEAD moves', async (t) => {
  const f = await fixture(t),
    command = 'TEST-lost-worktree-ack';
  const originalWrite = TeamOwnerStore.prototype.write;
  let lost = false;
  TeamOwnerStore.prototype.write = function (name, value) {
    originalWrite.call(this, name, value);
    const record = value as Partial<TeamLaunchRecord>;
    if (
      !lost &&
      name.startsWith('launches/') &&
      record.worktreePreparation &&
      record.worktrees?.some((row) => row.state === 'completed')
    ) {
      lost = true;
      throw new Error('TEST durable worktree completion ACK lost');
    }
  };
  try {
    await assert.rejects(f.capture(command), /TEST durable worktree completion ACK lost/);
  } finally {
    TeamOwnerStore.prototype.write = originalWrite;
  }
  const interrupted = f.record(command),
    originalPlans = runtimeCaptureSourceSchema.parse(
      interrupted.worktreePreparation!.intent
    ).worktrees!;
  assert.equal(interrupted.definition.members.length, 0);
  assert.equal(f.owner.runtimeCaptures('human').length, 0);
  assert.equal(f.observed.length, 0);
  writeFileSync(join(f.repo, 'progress.txt'), 'later base commit\n');
  git(f.repo, 'commit', '-am', 'TEST base advanced after original receipt');
  await f.restart();
  await f.capture(command);
  const completed = f.record(command);
  assert.deepEqual(
    runtimeCaptureSourceSchema.parse(completed.worktreePreparation!.intent).worktrees,
    originalPlans
  );
  for (const row of completed.worktrees!) {
    const original = originalPlans.find((plan) => plan.plan.slotId === row.binding!.slotId)!;
    assert.equal(git(row.target.path, 'rev-parse', 'HEAD'), original.plan.capturedCommit);
    assert.equal(row.target.inode, lstatSync(row.target.path, { bigint: true }).ino.toString());
  }
  assert.equal(f.owner.runtimeCaptures('human').length, 1);
});

test('historical capture remains readable while a fresh cold launch captures the edited owned catalog', async (t) => {
  const f = await fixture(t),
    command = 'TEST-immutable-catalog';
  await f.capture(command);
  const original = f.record(command),
    target = original.worktrees![0]!.target.path;
  writeFileSync(
    join(target, '.mcp.json'),
    JSON.stringify({
      mcpServers: { 'TEST-changed': { command: 'TEST-never-execute' } },
    })
  );
  await f.capture(command);
  await f.restart();
  const readCold = () => f.runtime().executeLaunch(f.team.definition.binding.teamId,
    'read', 'TEST-cold-owner-original', { launchId: original.definition.launchId });
  const cold = readCold();
  assert.ok(cold && typeof cold === 'object' && !Array.isArray(cold));
  assert.equal(cold.launchId, original.definition.launchId);
  const historical = await f.prepareCapture(command);
  assert.ok(
    historical.profiles.every((profile) => profile.capturedMcpServers?.['TEST-project-tool'])
  );
  assert.ok(historical.profiles.every((profile) => !capturedMcpSourceCurrent(profile)));
  await f.capture('TEST-edited-catalog-new-command');
  const fresh = await f.prepareCapture('TEST-edited-catalog-new-command');
  assert.ok(fresh.profiles.every((profile) => profile.capturedMcpServers?.['TEST-changed']));
  assert.ok(fresh.profiles.every((profile) => capturedMcpSourceCurrent(profile)));
  assert.deepEqual(f.record(command).definition, original.definition);
  assert.deepEqual(f.record(command).worktreePreparation, original.worktreePreparation);
  assert.equal(f.owner.runtimeCaptures('human').length, 2);
  assert.equal(f.observed.length, 0);

  const proofOwner = await f.prepareCapture('TEST-edited-catalog-new-command');
  const [first, second] = proofOwner.profileProofs;
  assert.ok(first && second);
  assert.notEqual(first.profile.memberId, second.profile.memberId);
  const originalProof = first.identity, laterProof = second.identity;
  const replacement = await PreparedRuntimeProfileIdentity.prepareDerived({
    profile: first.profile,
    previous: originalProof,
    assertCurrent: () => originalProof.assertCurrent(),
    assertPreparationCurrent: proofOwner.assertPreparationCurrent,
  });
  assert.notEqual(replacement, originalProof);
  assert.deepEqual(replacement.identity, originalProof.identity);
  assert.equal(replacement.digest(first.profile), originalProof.digest(first.profile),
    'a genuine alternate nominal has the same material pair but cannot replace the captured owner');
  // Member proofs are digested inside one Team guard bracket; swap the earlier row right after the
  // later member proof was digested there, before the selected owners are compared.
  const withGuard = PreparedRuntimeProfileIdentity.withGuard;
  let swapped = false;
  const observe = t.mock.method(PreparedRuntimeProfileIdentity, 'withGuard',
    (...[guard, inspect]: Parameters<typeof withGuard>) =>
      withGuard.call(PreparedRuntimeProfileIdentity, guard, (digest) =>
        inspect((proof, profile) => {
          const result = digest(proof, profile);
          if (!swapped && proof === laterProof) {
            swapped = true;
            first.identity = replacement;
          }
          return result;
        })));
  try {
    assert.throws(() => proofOwner.assertStableOriginal(), { code: 'hold' },
      'the later member callback cannot transfer an earlier selected nominal owner');
    assert.equal(swapped, true, 'the original later-member proof callback was exercised');
  } finally {
    first.identity = originalProof;
    observe.mock.restore();
  }
  assert.throws(() => proofOwner.assertStableOriginal(), { code: 'hold' },
    'restoring the original proof row cannot revive its observed loss');

  fresh.assertStableOriginal();
  const reference = fresh.source.mcpRecipeReferences?.[0];
  assert.ok(reference);
  const artifactPath = join(f.store.directory, 'launches/mcp-recipes',
    `${runtimeDigest([fresh.source.commandId, reference.memberId])}.json`);
  const artifactBytes = readFileSync(artifactPath);
  const substituted = JSON.parse(artifactBytes.toString('utf8'));
  substituted.baseRecipeDigest = '0'.repeat(64);
  try {
    writeFileSync(artifactPath, JSON.stringify(substituted));
    assert.throws(() => fresh.assertStableOriginal(), { code: 'hold' },
      'the captured recipe owner rereads the physical artifact after full initial qualification');
  } finally {
    writeFileSync(artifactPath, artifactBytes);
  }
  assert.deepEqual(readFileSync(artifactPath), artifactBytes);
  assert.throws(() => fresh.assertStableOriginal(), { code: 'hold' },
    'restoring artifact bytes cannot revive the captured recipe owner');
  assert.equal(f.observed.length, 0, 'proof and artifact verification allocate no native member');

  // Observe the original launch once more before intentionally losing its captured owner.
  // The fresh launch's proof and artifact controls above do not replace this old original.
  const beforeOwnerLoss = readCold();
  assert.ok(beforeOwnerLoss && typeof beforeOwnerLoss === 'object' && !Array.isArray(beforeOwnerLoss));
  assert.equal(beforeOwnerLoss.launchId, original.definition.launchId);
  const originalOwner = f.team.owner;
  const storedOwner = originalOwner.withLaunchAuthority(f.profile.principalId, 'read',
    (_revision, original) => original.read<OwnerState>('state.json'));
  assert.ok(storedOwner);
  const otherOwner = createFilesystemTeamOwner({ root: f.profile.owner.storageRoot,
    binding: f.team.definition.binding, members: storedOwner.members,
    grants: storedOwner.grants });
  assert.notEqual(otherOwner, originalOwner);
  let foreignAuthorityCalls = 0;
  const foreign = t.mock.method(otherOwner, 'withLaunchAuthority', () => {
    foreignAuthorityCalls++;
    assert.fail('a replaced base owner must be refused before entering its different store fence');
  });
  try {
    f.team.owner = otherOwner;
    assert.throws(readCold, { code: 'hold' });
    assert.equal(foreignAuthorityCalls, 0);
    assert.equal(f.observed.length, 0);
  } finally {
    f.team.owner = originalOwner;
    foreign.mock.restore();
  }
  assert.throws(readCold, { code: 'hold' },
    'restoring the original owner cannot revive the captured launch after observed loss');
  assert.equal(foreignAuthorityCalls, 0);
  assert.equal(f.observed.length, 0);
  const dispose = MemberWorkSyncNudgeDispatchScheduler.prototype.dispose;
  let wakeDisposed = false;
  const wake = t.mock.method(MemberWorkSyncNudgeDispatchScheduler.prototype, 'dispose',
    async function (this: MemberWorkSyncNudgeDispatchScheduler) {
      await dispose.call(this);
      wakeDisposed = true;
    });
  try {
    await f.assertClose(async closing => {
      await assert.rejects(closing, { code: 'hold', reason: 'original-lost' });
      assert.equal(wake.mock.callCount(), 1, 'the original scheduler cleanup is reached after refusal');
      assert.equal(wakeDisposed, true, 'close joins actual owned cleanup before preserving HOLD');
    });
    assert.equal(f.observed.length, 0, 'refused shutdown never allocates a native replacement');
  } finally { wake.mock.restore(); }
});

test('captured original checks close each row and then all rows after actual member callbacks', async (t) => {
  const f = await fixture(t), command = 'TEST-captured-original-closing-order';
  await f.capture(command);
  const record = f.record(command), launchId = record.definition.launchId;
  const registration = f.owner.runtimeCaptures(f.profile.principalId)
    .find((row) => row.launchId === launchId);
  assert.ok(registration);
  assert.equal(registration.members.length, 2);
  const first = registration.members[0]!, later = registration.members[1]!;
  const selected = record.definition.members.find((row) => row.memberId === first.memberId);
  assert.ok(selected?.binding);
  const launchPath = join(f.store.directory, 'launches', runtimeDigest(launchId) + '.json');
  const originalBytes = readFileSync(launchPath);
  const skipCommand = 'TEST-captured-original-real-skip';
  const skip = { launchId, rosterRevision: record.definition.rosterRevision,
    memberId: first.memberId, expectedGeneration: selected.binding.generation, action: 'skip' };
  for (const operation of ['prepare', 'execute'] as const)
    await f.runtime().executeMemberAction(f.team.definition.binding.teamId, operation, skipCommand, skip);
  const skipped = f.record(command), selectedBytes = readFileSync(launchPath);
  assert.equal(skipped.memberActions?.find((row) => row.input.commandId === skipCommand)?.phase, 'selected');
  assert.equal(skipped.definition.members.find((row) => row.memberId === first.memberId)?.skipped, true);
  assert.equal(f.observed.length, 0, 'the actual Skip publishes without allocating a native member');

  // Both byte images come from the real transition; the old owner closes on its selected bytes.
  const captured: { inventory?: RuntimeTeamCaptures } = {};
  const restore = RuntimeTeamCaptures.prototype.restore;
  const restoreObserver = t.mock.method(RuntimeTeamCaptures.prototype, 'restore', function (
    this: RuntimeTeamCaptures, ...args: Parameters<RuntimeTeamCaptures['restore']>
  ) {
    const result = restore.apply(this, args);
    captured.inventory = this;
    return result;
  });
  // The coordinator constructor restores eagerly, so rollback belongs after close and before creation.
  await f.restart(() => f.store.fenced(() => writeFileSync(launchPath, originalBytes)));
  await f.runtime().initialize();
  restoreObserver.mock.restore();
  assert.ok(captured.inventory);
  const inventory = captured.inventory, teamId = f.team.definition.binding.teamId;
  const actualRead = FileTeamRuntimeBindings.prototype.profileOriginal;
  for (const boundary of ['row-local', 'all-members'] as const) {
    assert.doesNotThrow(() => inventory.assertOriginals(teamId, launchId));
    const reads: string[] = [];
    let changed = false, restoredFromLater = false;
    const reader = t.mock.method(FileTeamRuntimeBindings.prototype, 'profileOriginal', function (
      this: FileTeamRuntimeBindings, ...args: Parameters<FileTeamRuntimeBindings['profileOriginal']>
    ) {
      const original = actualRead.apply(this, args);
      const binding = args[0];
      if (binding.runId !== launchId) return original;
      reads.push(binding.memberId);
      const trigger = boundary === 'row-local' ? first.memberId : later.memberId;
      if (!changed && binding.memberId === trigger) {
        changed = true;
        // This callback runs after the actual physical read, inside its original Team fence.
        writeFileSync(launchPath, selectedBytes);
      } else if (boundary === 'row-local' && changed && binding.memberId === later.memberId) {
        restoredFromLater = true;
        writeFileSync(launchPath, originalBytes);
      }
      return original;
    });
    try {
      assert.throws(() => inventory.assertOriginals(teamId, launchId), { code: 'hold' },
        'a later callback cannot leave an earlier captured original unchecked');
      assert.equal(changed, true, 'the actual member reader reached the intended callback');
      if (boundary === 'row-local') {
        assert.equal(restoredFromLater, false, 'the first row closes before any later row can heal it');
        assert.deepEqual(new Set(reads), new Set([first.memberId]));
        assert.ok(reads.length >= 2, 'the local close performs its own physical original read');
      } else {
        assert.deepEqual(reads.slice(0, 4), [first.memberId, first.memberId, later.memberId, later.memberId]);
        assert.equal(reads.at(-1), first.memberId,
          'the final pass rechecks the earlier row after the later row has closed');
      }
      assert.deepEqual(readFileSync(launchPath), selectedBytes);
    } finally {
      reader.mock.restore();
      f.store.fenced(() => writeFileSync(launchPath, originalBytes));
    }
  }
  // A new invocation observes a genuine same-owner selection transition, not a retained old DTO.
  try {
    f.store.fenced(() => writeFileSync(launchPath, selectedBytes));
    assert.doesNotThrow(() => inventory.assertOriginals(teamId, launchId));
    const current = inventory.readObservations(teamId, launchId)
      .find((row) => row.profile.memberId === first.memberId);
    assert.ok(current?.selection);
    assert.equal(current.selection.skipped, true);
    assert.equal(current.profile.generation,
      skipped.definition.members.find((row) => row.memberId === first.memberId)?.runtimeGeneration);
  } finally {
    f.store.fenced(() => writeFileSync(launchPath, originalBytes));
  }
  assert.deepEqual(f.record(command), record);
  assert.equal(f.observed.length, 0);
});

test('captured metadata retains original loss while Header loss preserves structural custody', async (t) => {
  const f = await fixture(t), command = 'TEST-metadata-original-loss';
  await f.capture(command);
  const record = f.record(command);
  const registration = f.owner.runtimeCaptures(f.profile.principalId)
    .find((row) => row.launchId === record.definition.launchId);
  assert.ok(registration);
  const source = readRuntimeCaptureSourceOriginal(f.profile, f.team, registration);
  const team = capturedTeam(f.team, source, registration);
  const selected = registration.members[0];
  assert.ok(selected);
  assert.notEqual(record.definition.members.find((row) => row.memberId === selected.memberId)
    ?.runtimeGeneration, undefined, 'the actual captured member already owns its runtime generation');
  let sourceReads = 0;
  const preparation = createCapturedRuntimePreparation({
    profile: f.profile, team, registration, memberId: selected.memberId,
    captureTemplates: f.captureTemplates,
    captureFingerprintIdentity: f.captureFingerprintIdentity,
    assertCurrent: () => f.owner.withLaunchAuthority(f.profile.principalId, 'read', () => undefined),
    readSource: (withSource) => {
      sourceReads++;
      return readRuntimeCaptureSourceOriginal(f.profile, f.team, registration, withSource);
    },
    readRuntimeSiblings: () => assert.fail('captured metadata must use its actual published generation'),
  });
  const beforePublic = sourceReads, observation = preparation.observation;
  const publicConstructionReads = sourceReads - beforePublic;
  assert.ok(preparation.captureOriginal);
  const beforePrivate = sourceReads, closeOriginal = preparation.captureOriginal();
  assert.equal(sourceReads - beforePrivate, publicConstructionReads,
    'the private view preserves all source callbacks from public metadata construction');
  const beforePublicClose = sourceReads;
  observation.assertOriginal();
  const publicCloseReads = sourceReads - beforePublicClose;
  const beforePrivateClose = sourceReads;
  closeOriginal.assertOriginal();
  assert.equal(sourceReads - beforePrivateClose, publicCloseReads);
  assert.ok(publicCloseReads > 0, 'each final close performs a fresh physical source read');
  observation.assertProfileIdentity();
  const generation = observation.binding.generation;
  try {
    observation.binding.generation = 'TEST-replaced-metadata-generation';
    assert.throws(() => observation.assertOriginal(), { code: 'hold' });
  } finally {
    observation.binding.generation = generation;
  }
  assert.throws(() => observation.assertOriginal(), { code: 'hold' },
    'restoring mutable metadata cannot revive the same observation after original loss');
  assert.throws(() => observation.assertProfileIdentity(), { code: 'hold' });
  const revoked = preparation.observation, revokedOriginal = preparation.captureOriginal();
  revoked.assertOriginal();
  const statePath = join(f.store.directory, 'state.json'), stateBytes = readFileSync(statePath);
  try {
    f.connection.revoke(f.profile.principalId);
    assert.throws(() => revoked.assertOriginal(), { code: 'forbidden' });
    assert.throws(() => revokedOriginal.assertOriginal(), { code: 'forbidden' });
  } finally {
    f.store.fenced(() => writeFileSync(statePath, stateBytes));
  }
  assert.throws(() => revoked.assertOriginal(), { code: 'hold' },
    'restoring the original grant bytes cannot revive the observation that saw revocation');
  assert.throws(() => revokedOriginal.assertOriginal(), { code: 'hold' },
    'the private closing witness also retains its own observed original loss');
  const custody = preparation.observation, custodyOriginal = preparation.captureOriginal();
  custody.assertProfileIdentity();
  const headerPath = join(f.profile.owner.storageRoot, '.host-fingerprint-identity.json');
  const headerBytes = readFileSync(headerPath);
  try {
    rmSync(headerPath);
    assert.throws(() => custody.assertProfileIdentity());
    assert.doesNotThrow(() => custody.assertOriginal());
    assert.doesNotThrow(() => custodyOriginal.assertOriginal());
    assert.doesNotThrow(() => preparation.captureOriginal!().assertOriginal());
  } finally {
    writeFileSync(headerPath, headerBytes, { mode: 0o600 });
  }
  assert.doesNotThrow(() => custody.assertOriginal());
  assert.doesNotThrow(() => custodyOriginal.assertOriginal());
  assert.deepEqual(f.record(command), record);
  assert.deepEqual(readFileSync(statePath), stateBytes);
  assert.equal(f.observed.length, 0);
});

test('preallocation completion preserves original settings even when workspace receipts are complete', async (t) => {
  const f = await fixture(t);
  await f.capture('TEST-original-settings');
  const final = f.record('TEST-original-settings'),
    pending = structuredClone(final);
  delete pending.worktreePreparation!.completedSourceDigest;
  pending.definition = {
    launchId: final.definition.launchId,
    rosterRevision: 'TEST-preparation',
    capture: pending.worktreePreparation!.intent,
    members: [],
  };
  pending.fingerprint = runtimeDigest(pending.definition);
  pending.members = [];
  assert.equal(canFinalizeWorktreeLaunch(pending, final.definition), true);
  const changed = structuredClone(final.definition);
  const source = runtimeCaptureSourceSchema.parse(changed.capture);
  source.savedSettings.prompt = 'changed after workspace preparation';
  changed.capture = JSON.parse(JSON.stringify(source));
  assert.throws(() => canFinalizeWorktreeLaunch(pending, changed), {
    reason: 'worktree-capture-choices-changed',
  });
  assert.equal(f.observed.length, 0);
});

test('close drains its actual in-flight Git capture and sealed authority prevents final publication', async (t) => {
  const f = await fixture(t);
  const marker = join(f.root, 'TEST-checkout-entered');
  const release = join(f.root, 'TEST-checkout-release');
  const hook = join(f.repo, '.git', 'hooks', 'post-checkout');
  git(f.repo, 'config', 'core.hooksPath', join(f.repo, '.git', 'hooks'));
  const script = join(f.root, 'TEST-checkout-hold.cjs');
  // Git for Windows runs hooks through sh; a `#!C:\...\node.exe` shebang never executes there.
  writeFileSync(hook, `#!/bin/sh\nexec '${process.execPath.replaceAll("'", "'\\''")}' '${script.replaceAll("'", "'\\''")}'\n`, {
    mode: 0o700,
  });
  writeFileSync(
    script,
    `const fs = require('node:fs');
fs.writeFileSync(${JSON.stringify(marker)}, 'TEST-entered');
const deadline = Date.now() + 10000;
while (!fs.existsSync(${JSON.stringify(release)}) && Date.now() < deadline)
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
if (!fs.existsSync(${JSON.stringify(release)})) process.exit(2);
`,
    { mode: 0o700 }
  );
  const pending = f.capture('TEST-close-during-checkout');
  let failure: unknown;
  void pending.catch((error: unknown) => {
    failure = error;
  });
  const deadline = Date.now() + 5000;
  while (!existsSync(marker) && !failure && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(
    existsSync(marker),
    `actual Git checkout reached its original TEST hook: ${String(failure)}`
  );
  const headerReads = t.mock.method(FileHostFingerprintIdentity.prototype, 'readExisting');
  try {
    await assert.rejects(f.capture('TEST-competing-capture'), { code: 'hold' });
    assert.equal(
      headerReads.mock.callCount(),
      0,
      'excluding the competing capture itself must still refuse the actual pending Team capture before preparation'
    );
    assert.equal(f.record('TEST-competing-capture'), undefined);
    assert.equal(f.owner.runtimeCaptures('human').length, 0);
    assert.equal(f.observed.length, 0);
  } finally {
    headerReads.mock.restore();
  }
  let closed = false;
  const closing = f
    .runtime()
    .close()
    .then(() => {
      closed = true;
    });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closed, false, 'close retains the original in-flight capture obligation');
  writeFileSync(release, 'TEST-release');
  await assert.rejects(pending, { reason: 'sealed' });
  await closing;
  assert.equal(f.owner.runtimeCaptures('human').length, 0);
  assert.equal(f.record('TEST-close-during-checkout').members.length, 0);
  assert.equal(f.observed.length, 0);
});

test('a refused launch seal still seals later owners and drains original sessions and endpoints', async (t) => {
  const f = await fixture(t), teamId = f.team.definition.binding.teamId;
  await f.capture('TEST-close-first');
  await f.capture('TEST-close-second');
  for (const member of f.record('TEST-close-second').definition.members)
    await f.runtime().execute(teamId, 'open', { memberId: member.memberId });
  assert.equal(f.created.length, 2);
  for (const row of f.created) {
    assert.equal(new URL(row.endpoint.url).hostname, '127.0.0.1');
    const response = await fetch(row.endpoint.url, { signal: AbortSignal.timeout(1000) });
    await response.arrayBuffer();
  }
  const firstFailure = new Error('TEST original launch seal refusal');
  const laterFailure = new Error('TEST later provider seal refusal');
  const originalSeal = TeamLaunchOwner.prototype.seal;
  const events: string[] = [];
  const launches = t.mock.method(TeamLaunchOwner.prototype, 'seal', function (this: TeamLaunchOwner) {
    originalSeal.call(this);
    events.push('launch');
    if (events.length === 1) throw firstFailure;
  });
  const providers = f.created.map((row, index) => {
    const seal = row.provider.seal.bind(row.provider);
    const sealed = t.mock.method(row.provider, 'seal', () => {
      seal();
      events.push(`provider-${index}`);
      if (index === 0) throw laterFailure;
    });
    return { sealed, session: t.mock.method(row.session, 'close'), endpoint: row.endpoint };
  });
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const provider = f.created[0]!.provider, cleanup = provider.cleanup.bind(provider);
  const pendingCleanup = t.mock.method(provider, 'cleanup', async () => {
    const result = await cleanup();
    entered.resolve();
    await release.promise;
    return result;
  });
  let finished = false;
  const checked = f.assertClose(async closing => {
    await assert.rejects(closing, error => error === firstFailure);
    assert.equal(launches.mock.callCount(), 2, 'the later retained launch seals after the first refusal');
    assert.deepEqual(events, ['launch', 'launch', 'provider-0', 'provider-1']);
    for (const row of providers) {
      assert.equal(row.sealed.mock.callCount(), 1);
      assert.equal(row.session.mock.callCount(), 1, 'the original native driver is closed');
      assert.deepEqual(await row.session.mock.calls[0]!.result,
        { logicallyClosed: true, cleanup: 'confirmed' });
      await assert.rejects(fetch(row.endpoint.url, { signal: AbortSignal.timeout(1000) }),
        { name: 'TypeError' }, 'the original owned server must be closed, not merely revoked');
    }
    assert.equal(pendingCleanup.mock.callCount(), 1);
    assert.equal(f.observed.length, 2, 'shutdown creates no provider replacement');
    await assert.rejects(f.runtime().execute(teamId, 'open', { memberId: 'lead' }), { code: 'hold' });
  });
  void checked.then(() => { finished = true; }, () => { finished = true; });
  try {
    await Promise.race([entered.promise, checked.then(() => assert.fail('close skipped the original cleanup'))]);
    assert.equal(finished, false, 'the seal refusal cannot overtake pending owned cleanup');
  } finally { release.resolve(); }
  await checked;
});

test('close keeps the exact first seal refusal, including falsy values, after all original cleanup', async () => {
  for (const refusal of [undefined, null, false, 0]) {
    const events: string[] = [];
    const closing = closeRuntimeAfterSeal(() => sealRuntimeEntries([
      { launch: { seal() { events.push('first'); throw refusal; } } },
      { launch: { seal() { events.push('later'); } } },
    ], [
      { provider: { seal() { events.push('provider'); throw new Error('TEST later seal'); } } },
    ]), async () => { events.push('cleanup'); throw new Error('TEST cleanup refusal'); });
    const [result] = await Promise.allSettled([closing]);
    assert.ok(result && result.status === 'rejected');
    assert.equal(result.reason, refusal);
    assert.deepEqual(events, ['first', 'later', 'provider', 'cleanup']);
  }
  const cleanupFailure = new Error('TEST cleanup alone');
  await assert.rejects(closeRuntimeAfterSeal(() => {}, async () => { throw cleanupFailure; }),
    error => error === cleanupFailure);
});

test('private raw selection keeps the first canonical refusal for unsupported actual template material', async (t) => {
  const f = await fixture(t),
    command = 'TEST-raw-first-canonical';
  await f.capture(command);
  const template = f.profile.runtime!.providerTemplates![0]!;
  const environment = template.environment;
  const key = 'TEST_FIRST_CANONICAL_UNSUPPORTED';
  assert.equal(Object.hasOwn(environment, key), false);
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  const cases = [
    { name: 'cycle', value: circular, error: 'RangeError' },
    { name: 'bigint', value: 1n, error: 'TypeError' },
  ];
  const headerReads = t.mock.method(FileHostFingerprintIdentity.prototype, 'readExisting');
  try {
    for (const selected of cases) {
      Reflect.set(environment, key, selected.value);
      try {
        await assert.rejects(f.prepareCapture(command), (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.equal(error.name, selected.error, selected.name);
          assert.match(
            error.stack ?? '',
            /management[\\/]identity\.js/,
            'the actual first canonical comparator must refuse, before later preparation'
          );
          return true;
        });
        assert.equal(
          headerReads.mock.callCount(),
          0,
          'unsupported raw material must not pass the first comparison and reach Header qualification'
        );
        assert.equal(f.observed.length, 0);
      } finally {
        Reflect.deleteProperty(environment, key);
      }
    }
  } finally {
    Reflect.deleteProperty(environment, key);
    headerReads.mock.restore();
  }
  const fresh = await f.prepareCapture(command);
  fresh.assertStableOriginal();
  assert.equal(
    f.observed.length,
    0,
    'the actual saved capture remains usable after each failed private preparation is discarded'
  );
});

test('private raw selection rereads actual profile getters and keeps canonical equivalent omissions', async (t) => {
  const f = await fixture(t),
    command = 'TEST-raw-current-extraction';
  await f.capture(command);
  const prepared = await f.prepareCapture(command);
  assert.equal(prepared.sources, undefined, 'this actual preparation owns no external source slot');
  const template = f.profile.runtime!.providerTemplates![0]!;
  const environment = template.environment;
  const home = environment.HOME;
  assert.equal(typeof home, 'string');
  const homeDescriptor = Object.getOwnPropertyDescriptor(environment, 'HOME');
  assert.ok(homeDescriptor);
  const optionalDescriptor = Object.getOwnPropertyDescriptor(template, 'mcpLifetimeMs');
  assert.equal(optionalDescriptor, undefined);
  const path = join(
    f.store.directory,
    'launches',
    runtimeDigest(f.record(command).definition.launchId) + '.json'
  );
  const bytes = readFileSync(path);
  let reads = 0;
  Object.defineProperty(environment, 'HOME', {
    enumerable: true,
    configurable: true,
    get() {
      reads++;
      return home;
    },
  });
  try {
    prepared.assertStableOriginal();
    const readsPerCheck = reads;
    assert.ok(readsPerCheck > 0, 'the real current profile was read during raw selection');
    prepared.assertStableOriginal();
    assert.equal(
      reads,
      2 * readsPerCheck,
      'each complete check repeats the actual current extraction; a successful prior check is not reused'
    );
  } finally {
    Object.defineProperty(environment, 'HOME', homeDescriptor);
  }
  try {
    template.environment = Object.fromEntries(Object.entries(environment).toReversed());
    assert.deepEqual(Object.keys(template.environment), Object.keys(environment).toReversed());
    assert.notDeepEqual(Object.keys(template.environment), Object.keys(environment));
    Reflect.set(template, 'mcpLifetimeMs', undefined);
    assert.equal(Object.hasOwn(template, 'mcpLifetimeMs'), true);
    prepared.assertStableOriginal();
    assert.deepEqual(
      readFileSync(path),
      bytes,
      'canonical equivalent source spelling does not rewrite the real capture'
    );
    assert.equal(f.observed.length, 0);
  } finally {
    template.environment = environment;
    Reflect.deleteProperty(template, 'mcpLifetimeMs');
  }
  prepared.assertStableOriginal();
});

test('private raw selection material loss stays refused after the real template is restored', async (t) => {
  const f = await fixture(t),
    command = 'TEST-raw-current-material-loss';
  await f.capture(command);
  const prepared = await f.prepareCapture(command);
  const environment = f.profile.runtime!.providerTemplates![0]!.environment;
  const key = 'TEST_CHANGED_RAW_MATERIAL';
  assert.equal(Object.hasOwn(environment, key), false);
  prepared.assertStableOriginal();
  try {
    environment[key] = 'TEST-changed';
    assert.throws(
      () => prepared.assertStableOriginal(),
      {
        code: 'hold',
        reason: 'capture-profile-preparation',
      },
      'the actual raw material comparison must reject the changed current profile'
    );
  } finally {
    Reflect.deleteProperty(environment, key);
  }
  assert.throws(
    () => prepared.assertStableOriginal(),
    {
      code: 'hold',
      reason: 'capture-profile-preparation',
    },
    'restoring the selected raw bytes cannot revive the preparation that observed the loss'
  );
  const fresh = await f.prepareCapture(command);
  fresh.assertStableOriginal();
  assert.equal(f.observed.length, 0);
});

test('a captured original close keeps every custody read and never projects configuration', async (t) => {
  const f = await fixture(t), command = 'TEST-custody-close';
  await f.capture(command);
  const launchId = f.record(command).definition.launchId;
  const registration = f.owner.runtimeCaptures(f.profile.principalId)
    .find((row) => row.launchId === launchId);
  assert.ok(registration);
  const memberId = registration.members[0]!.memberId;
  const team = capturedTeam(f.team, readRuntimeCaptureSourceOriginal(f.profile, f.team, registration),
    registration);
  // A retained source reference sends the configuration projection through a counted source owner.
  const reference = { sourceId: 'e'.repeat(64), revision: 'f'.repeat(64) };
  const referenced = (source: RuntimeCaptureSource): RuntimeCaptureSource =>
    ({ ...source, recipeSources: [{ memberId, ...reference }] });
  const counts = { selections: 0, projections: 0, structural: 0, sources: 0, originals: 0 };
  let projection: 'healthy' | 'failed' = 'healthy';
  const sources: RuntimeRecipeSources = {
    captureRecipeSelection(selection) {
      counts.selections++;
      assert.deepEqual(selection.selection, { kind: 'reference', reference });
      return { reference, assertCurrent() {} };
    },
    projectRecipeConfiguration(_original, project) {
      counts.projections++;
      if (projection === 'failed') throw new Error('TEST configuration material is unavailable');
      return project(structuredClone(f.profile.runtime!.providerTemplates![0]!));
    },
    currentForRecipe: () => assert.fail('a retained selection never reads the current source'),
    resolveRecipe: () => assert.fail('a retained selection resolves only its own original'),
  };
  // Only the physical reader's answer for this one member is replaced; every read still happens.
  let missing = false, changeAfter: number | undefined;
  const actualRead = FileTeamRuntimeBindings.prototype.profileOriginal;
  t.mock.method(FileTeamRuntimeBindings.prototype, 'profileOriginal', function (
    this: FileTeamRuntimeBindings, ...args: Parameters<FileTeamRuntimeBindings['profileOriginal']>
  ) {
    const value = actualRead.apply(this, args);
    if (args[0].runId !== launchId || args[0].memberId !== memberId) return value;
    counts.originals++;
    if (missing) return { selection: undefined, pairs: undefined };
    if (changeAfter !== undefined && counts.originals > changeAfter && value.pairs)
      return { ...value, pairs: { ...value.pairs, configurationDigest: '0'.repeat(64) } };
    return value;
  });
  const preparation = createCapturedRuntimePreparation({
    profile: f.profile, team, registration, memberId, sources,
    captureTemplates: f.captureTemplates,
    captureFingerprintIdentity: f.captureFingerprintIdentity,
    assertCurrent: () => {
      counts.structural++;
      f.owner.withLaunchAuthority(f.profile.principalId, 'read', () => undefined);
    },
    readSource: (withSource) => {
      counts.sources++;
      return referenced(readRuntimeCaptureSourceOriginal(f.profile, f.team, registration,
        withSource && ((source) => withSource(referenced(source)))));
    },
    readRuntimeSiblings: () => assert.fail('captured metadata uses its actual published generation'),
  });
  const delta = (run: () => void) => {
    const before = { ...counts };
    run();
    return { selections: counts.selections - before.selections,
      projections: counts.projections - before.projections,
      structural: counts.structural - before.structural, sources: counts.sources - before.sources,
      originals: counts.originals - before.originals };
  };
  // One retained launch guard call per row: capture the closing witness, then close it.
  const close = () => preparation.captureOriginal!().assertOriginal();
  assert.deepEqual(Object.keys(preparation.captureOriginal!()).sort(), ['assertOriginal', 'binding'],
    'a custody witness carries no observation');
  const observed = delta(() => assert.ok(preparation.observation.configuration));
  assert.deepEqual([observed.selections, observed.projections], [1, 1],
    'a display observation still projects its selected configuration');
  const custody = { selections: 0, projections: 0, structural: 6, sources: 3, originals: 3 };
  assert.deepEqual(delta(close), custody,
    'the close keeps every structural, source and member original read and never projects');

  projection = 'failed';
  const withheld = delta(() => assert.equal(preparation.observation.configuration, undefined));
  assert.equal(withheld.projections, 1, 'a failed projection only withholds the selection');
  assert.deepEqual(delta(close), custody, 'a failed projection never changes the close verdict');
  const stop = new Error('TEST preparation guard');
  const preparing = counts.projections;
  await assert.rejects(preparation.prepare(() => { throw stop; }), (error) => error === stop,
    'prepare withholds a failed projection and reaches its own guard');
  assert.equal(counts.projections - preparing, 1, 'prepare still projects its selection');

  missing = true;
  assert.throws(close, { code: 'hold' }, 'a lost member original refuses the close');
  projection = 'healthy';
  assert.throws(close, { code: 'hold' }, 'a healthy projection cannot hide the lost original');
  missing = false;
  changeAfter = counts.originals + 1;
  assert.throws(close, { code: 'hold' }, 'an original changed after its first read refuses the close');
  changeAfter = undefined;
  assert.deepEqual(delta(close), custody);
  assert.equal(f.observed.length, 0);
});

test('a capture preparation guard runs the caller guard first and names it', async (t) => {
  const f = await fixture(t), command = 'TEST-preparation-guard-first';
  await f.capture(command);
  const readOriginal = () => runtimeCaptureSourceSchema.parse(f.record(command).definition.capture);
  const source = readOriginal(), events: string[] = [];
  const guard = () => { events.push('guard'); };
  const prepared = await prepareRuntimeCaptureProfiles({ profile: f.profile, team: f.team, source,
    mode: 'restore', captureFingerprintIdentity: f.captureFingerprintIdentity,
    captureTemplates: f.captureTemplates, readOriginal,
    assertStableOriginal: () => {
      events.push('stable');
      assert.deepEqual(readOriginal(), source);
    },
    assertPreparationCurrent: guard });
  // RuntimeTeamCaptures skips its own repeat of this guard only because of this contract.
  assert.equal(prepared.preparationGuard, guard, 'the result names the guard it runs');
  events.length = 0;
  prepared.assertPreparationCurrent();
  assert.equal(events[0], 'guard', 'the caller guard runs before any other preparation check');
  assert.equal(events.filter((event) => event === 'guard').length, 1);
  assert.equal(f.observed.length, 0);
});

test('a retained live roster close keeps every custody read and never projects configuration', async (t) => {
  const f = await fixture(t), baseCommand = 'TEST-live-custody-base', commandId = 'TEST-live-custody-add';
  await f.capture(baseCommand);
  await f.runtime().execute(f.team.definition.binding.teamId, 'open', { memberId: 'lead' });
  const roster = f.connection.readRoster();
  const payload = { expectedRevision: roster.revision, members: [
    ...roster.members.filter(member => member.role !== 'lead').map(member => ({ name: member.name, ...member.settings })),
    { name: 'charlie', isolation: 'worktree' as const, providerId: 'anthropic' as const,
      providerBackendId: 'adapter' as const, model: 'TEST-member-model' }] };
  const invoke = (conversation: LiveRosterPrivateInput) => f.runtime().executeLiveRoster({
    teamId: f.team.definition.binding.teamId, commandId, payload, conversation, method: 'team.roster.replace',
    binding: { schemaVersion: 1, handleId: 'TEST-live-custody-handle', owner: f.profile.owner,
      scope: f.team.definition.scope } });
  const captured = await invoke({ phase: 'capture', remainingMs: 100_000 });
  assert.ok(captured.ok && 'liveRosterCapture' in captured);
  const view = captured.liveRosterCapture;
  const completed = await invoke({ phase: 'continue', captureDigest: view.captureDigest, remainingMs: 100_000 });
  assert.ok(completed.ok && 'value' in completed, JSON.stringify(completed));
  const owner = f.runtime() as unknown as { retainedLaunches: Map<string, RetainedNativeLaunch> };
  const retained = [...owner.retainedLaunches.values()].find(value => value.team.launchId === view.launchId)!;
  assert.ok(retained);
  const counts = { projections: 0, structural: 0, originals: 0 };
  let projection: 'healthy' | 'failed' = 'healthy', missing = false, changeAfter: number | undefined;
  // Only the physical reader's answer for the live member is replaced; every read still happens.
  const actualRead = FileTeamRuntimeBindings.prototype.profileOriginal;
  t.mock.method(FileTeamRuntimeBindings.prototype, 'profileOriginal', function (
    this: FileTeamRuntimeBindings, ...args: Parameters<FileTeamRuntimeBindings['profileOriginal']>
  ) {
    const value = actualRead.apply(this, args);
    if (args[0].memberId !== view.target.memberId) return value;
    counts.originals++;
    if (missing) return { selection: undefined, pairs: undefined };
    if (changeAfter !== undefined && counts.originals > changeAfter && value.pairs)
      return { ...value, pairs: { ...value.pairs, configurationDigest: '0'.repeat(64) } };
    return value;
  });
  const rows = restoreLiveRuntimeOriginals({ profile: f.profile, team: retained.team,
    assertCurrent() {
      counts.structural++;
      assert.equal([...owner.retainedLaunches.values()].includes(retained), true);
    },
    captureFingerprintIdentity: f.captureFingerprintIdentity,
  }, {
    hostedTeam: liveRosterHostedTeam,
    compileProfile(...args: Parameters<typeof compileLiveProfile>) {
      counts.projections++;
      if (projection === 'failed') throw new Error('TEST live configuration material is unavailable');
      return compileLiveProfile(...args);
    },
    prepare: async () => assert.fail('a custody close never prepares a native member'),
  });
  assert.equal(rows.length, 1);
  const row = rows[0]!;
  const delta = (run: () => void) => {
    const before = { ...counts };
    run();
    return { projections: counts.projections - before.projections,
      structural: counts.structural - before.structural, originals: counts.originals - before.originals };
  };
  // The exact close RuntimeTeamCaptures.assertOriginals runs for every retained row.
  const close = () => (row.captureOriginal?.() ?? row.observation).assertOriginal();
  assert.deepEqual(Object.keys(row.captureOriginal!()).sort(), ['assertOriginal', 'binding'],
    'a custody witness carries no observation');
  const observed = delta(() => assert.ok(row.observation.configuration));
  assert.equal(observed.projections, 1, 'a display observation still projects its configuration');
  const custody = { projections: 0, structural: 3, originals: 3 };
  assert.deepEqual(delta(close), custody,
    'the close keeps every structural and member original read and never projects');
  projection = 'failed';
  assert.equal(row.observation.configuration, undefined, 'a failed projection only withholds it');
  assert.deepEqual(delta(close), custody, 'a failed projection never changes the close verdict');
  missing = true;
  assert.throws(close, { code: 'hold' }, 'a lost member original refuses the close');
  projection = 'healthy';
  assert.throws(close, { code: 'hold' }, 'a healthy projection cannot hide the lost original');
  missing = false;
  changeAfter = counts.originals + 1;
  assert.throws(close, { code: 'hold' }, 'an original changed after its first read refuses the close');
  changeAfter = undefined;
  assert.deepEqual(delta(close), custody);
});
