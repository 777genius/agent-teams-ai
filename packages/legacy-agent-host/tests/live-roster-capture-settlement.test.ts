import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFilesystemTeamOwner } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import { settleUncontinuedLiveRoster } from '../dist/composition/settleUncontinuedLiveRoster.js';
import { TeamOwnerError } from '../dist/team/contracts.js';
import { digest } from '../dist/team/identity.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { parseLiveRosterPrivateInput } from '../dist/team/liveRosterMembership.js';
import { TeamLaunchOwner } from '../dist/team-launch/TeamLaunchOwner.js';
import { projectTeamFixture, stoppedDefinitionMembers } from './projectTeamFixture.ts';
import type { TestContext } from 'node:test';
import type { HostedTeam } from '../dist/composition/MemberEntry.js';
import type { LiveRosterOperation } from '../dist/composition/executeLiveRosterMembership.js';
import type {
  LiveRosterOriginal,
  LiveRosterCaptureView,
} from '../dist/team/liveRosterMembership.js';
import type { ExpectedLaunchMember, TeamLaunchOptions } from '../dist/team-launch/contracts.js';

function fixture(t: TestContext) {
  const f = projectTeamFixture(t),
    record = f.create('TEST-settlement', 'shared').record;
  let team = f.teams.get(record.teamId)!,
    owner = team.owner.nativeRoster.liveMembership();
  const store = f.stores.get(record.teamId)!;
  const payload = {
    expectedRevision: team.connection.readRoster().revision,
    members: [
      { name: 'alice', role: 'Researcher' },
      { name: 'bob', providerId: 'codex' as const, model: 'TEST-model' },
    ],
  };
  const commandId = 'TEST-original-add',
    input = { commandId, ...payload };
  const source = {
    launchId: 'TEST-existing-launch',
    sourceCaptureDigest: runtimeDigest(team.capture ?? null),
    hostIncarnation: 'TEST-original-host',
    cutoff: Date.now() + 60_000,
    assertCurrent: () => f.lease.assertCurrent(),
  };
  // Match the production Team request commitment separately from Runtime identity hashes.
  const begun = owner.begin(f.principalId, input, digest({ commandId, payload }), source);
  const original: LiveRosterOriginal = {
    ...source,
    principalId: f.principalId,
    commandId,
    fingerprint: begun.record.fingerprint,
    requestDigest: begun.record.liveMembership.requestDigest,
    authorityRevision: begun.record.liveMembership.authorityRevision,
  };
  const target = begun.record.liveMembership.delta.after!;
  const expected = (memberId: string): ExpectedLaunchMember => ({
    memberId,
    binding: {
      backendId: team.definition.binding.backendId,
      teamId: record.teamId,
      runId: source.launchId,
      memberId,
      generation: 'TEST-' + memberId,
    },
    configurationDigest: 'a'.repeat(64),
    contextDigest: 'b'.repeat(64),
    configRevision: 'TEST-config',
    skipped: false,
    timeoutMs: 1_000,
  });
  let nativeEffects = 0;
  const launchOptions: TeamLaunchOptions = {
    definition: {
      launchId: source.launchId,
      rosterRevision: payload.expectedRevision,
      members: team.connection.readRoster().members.map((member) => expected(member.memberId)),
    },
    hostIncarnation: source.hostIncarnation,
    store,
    authorized: (_action, work) => work(),
    runtime: {
      read: () => ({ attached: false, nativeReady: false }),
      open: async () => {
        nativeEffects++;
      },
    },
  };
  let launch = new TeamLaunchOwner(launchOptions);
  const live = launch.liveMembership((work) => owner.withOriginal(original, work));
  live.begin({
    commandId,
    requestDigest: original.requestDigest,
    originalFingerprint: original.fingerprint,
    authorityRevision: original.authorityRevision,
    principalId: f.principalId,
    launchId: source.launchId,
    sourceCaptureDigest: source.sourceCaptureDigest,
    expectedRevision: payload.expectedRevision,
    hostIncarnation: source.hostIncarnation,
    cutoff: source.cutoff,
    kind: 'add',
    memberId: target.memberId,
    source: null,
    previous: null,
  });
  live.seed(commandId, { seed: 'TEST-original' });
  const material = { capture: 'TEST-original' },
    selected = expected(target.memberId);
  selected.baseConfigurationDigest = selected.configurationDigest!;
  selected.runtimeGeneration = 0;
  selected.binding = {
    ...selected.binding!,
    generation: `live-${runtimeDigest({
      commandId,
      requestDigest: original.requestDigest,
      previous: null,
    })}`,
  };
  live.capture(commandId, material, selected);
  const capture: LiveRosterCaptureView = {
    schemaVersion: 1,
    commandId,
    teamId: record.teamId,
    requestDigest: original.requestDigest,
    expectedRevision: payload.expectedRevision,
    launchId: source.launchId,
    sourceCaptureDigest: source.sourceCaptureDigest,
    captureDigest: runtimeDigest(material),
    runtimeBinding: selected.binding!,
    target: {
      memberId: target.memberId,
      name: 'bob',
      provider: 'codex',
      modelProviderId: null,
      modelId: 'TEST-model',
      workspace: f.project,
      optionsDigest: 'c'.repeat(64),
      configurationDigest: selected.configurationDigest!,
    },
  };
  owner.captured(original, capture);
  const key = runtimeDigest({ teamId: record.teamId, launchId: source.launchId });
  const retainedLaunches = new Map([[key, { team, launch, entries: [] }]]);
  let attached = false,
    current = true;
  const options: Parameters<typeof settleUncontinuedLiveRoster>[0] = {
    profile: f.profile,
    teams: f.teams,
    capturedTeams: f.teams,
    retainedLaunches,
    runtime: {
      readCapturedSession: (binding) => {
        assert.deepEqual(binding, capture.runtimeBinding);
        return { attached, record: undefined };
      },
    },
    assertCurrent: () => {
      f.lease.assertCurrent();
      if (!current) throw new TeamOwnerError('forbidden');
    },
    onProgress() {},
  };
  const operation: LiveRosterOperation = {
    teamId: record.teamId,
    method: 'team.roster.lookup',
    commandId,
    payload,
    binding: { ...record.binding, owner: f.profile.owner },
    conversation: { phase: 'settle', captureDigest: capture.captureDigest },
  };
  const settle = (request = operation) =>
    settleUncontinuedLiveRoster(options, request, team, owner);
  const reopen = () => {
    const next = createFilesystemTeamOwner({
      root: f.root,
      binding: team.definition.binding,
      store,
      ...(team.definition.savedSettings ? { savedSettings: team.definition.savedSettings } : {}),
      members: stoppedDefinitionMembers(team.definition.members),
      grants: team.definition.grants.map(({ revoked, ...grant }) => ({
        ...grant,
        ...(revoked === undefined ? {} : { revoked }),
      })),
    });
    team = { ...team, owner: next, connection: next.connect(f.principalId) } satisfies HostedTeam;
    owner = next.nativeRoster.liveMembership();
    launch = new TeamLaunchOwner({ ...launchOptions, hostIncarnation: 'TEST-replacement-host' });
    f.teams.set(record.teamId, team);
    retainedLaunches.set(key, { team, launch, entries: [] });
  };
  return {
    f,
    store,
    original,
    operation,
    capture,
    settle,
    reopen,
    nativeEffects: () => nativeEffects,
    owner: () => owner,
    team: () => team,
    live: () => launch.liveMembership((work) => owner.withOriginal(original, work)),
    attach: () => {
      attached = true;
    },
    revoke: () => {
      current = false;
    },
  };
}

test('cold exact capture settlement releases the original roster hold without native work or a renewed deadline', (t) => {
  const f = fixture(t);
  f.reopen();
  t.mock.method(Date, 'now', () => f.original.cutoff + 1);
  const result = f.settle();
  assert.deepEqual(result, {
    ok: false,
    code: 'hold',
    outcome: 'rejected',
    uncontinuedCapture: f.capture,
  });
  assert.deepEqual(f.settle(), result);
  assert.equal(f.live().read(f.original.commandId).phase, 'rejected');
  assert.equal(f.owner().original(f.original).liveMembership.cutoff, f.original.cutoff);
  assert.equal(f.nativeEffects(), 0);
  const team = f.team();
  assert.equal(
    team.connection.replaceRoster({
      commandId: 'TEST-next-authorized',
      expectedRevision: team.connection.readRoster().revision,
      members: [{ name: 'alice', role: 'Researcher' }],
    }).commandId,
    'TEST-next-authorized'
  );
});

test('a lost Team settlement write can finish after reload using the same already-rejected Launch capture', (t) => {
  const f = fixture(t),
    write = f.store.write.bind(f.store);
  let fail = true;
  t.mock.method(f.store, 'write', (path: Parameters<typeof write>[0], value: Parameters<typeof write>[1]) => {
    if (path === 'state.json' && fail) {
      fail = false;
      throw new Error('TEST Team publication failed');
    }
    return write(path, value);
  });
  assert.throws(() => f.settle(), /Team publication failed/);
  assert.equal(f.live().read(f.original.commandId).phase, 'rejected');
  assert.equal(f.owner().original(f.original).liveMembership.phase, 'captured');
  f.reopen();
  assert.equal(f.settle().ok, false);
  assert.equal(f.owner().original(f.original).liveMembership.phase, 'rejected');
  assert.equal(f.nativeEffects(), 0);
});

for (const change of ['capture', 'payload', 'continued', 'attached', 'authority'] as const)
  test(`uncontinued settlement refuses ${change} evidence without releasing the capture`, (t) => {
    const f = fixture(t),
      operation = structuredClone(f.operation);
    if (change === 'capture')
      operation.conversation = { phase: 'settle', captureDigest: 'f'.repeat(64) };
    if (change === 'payload') operation.payload = { ...(operation.payload as object), members: [] };
    if (change === 'continued') f.owner().preparing(f.original, f.capture.captureDigest);
    if (change === 'attached') f.attach();
    if (change === 'authority') f.revoke();
    assert.throws(() => f.settle(operation));
    assert.equal(
      f.owner().original(f.original).liveMembership.phase,
      change === 'continued' ? 'preparing' : 'captured'
    );
    assert.equal(f.live().read(f.original.commandId).phase, 'captured');
    assert.equal(f.nativeEffects(), 0);
  });

test('settlement stays private to original lookup and cannot carry readiness or continuation time', () => {
  const phase = { phase: 'settle', captureDigest: 'a'.repeat(64) };
  assert.deepEqual(parseLiveRosterPrivateInput('team.roster.lookup', phase), phase);
  assert.throws(() => parseLiveRosterPrivateInput('team.roster.replace', phase));
  assert.throws(() =>
    parseLiveRosterPrivateInput('team.roster.lookup', { ...phase, remainingMs: 1 })
  );
  assert.throws(() => parseLiveRosterPrivateInput('team.roster.lookup', phase, { remainingMs: 1 }));
});
