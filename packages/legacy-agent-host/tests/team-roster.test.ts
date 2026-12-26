import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createFilesystemTeamOwner as createOwner } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { TeamOwnerError } from '../dist/team/contracts.js';
import { hasRuntimeOpening, registerRuntimeOpening } from '../dist/composition/createRuntimeLifecyclePorts.js';
import { digest } from '../dist/team/identity.js';
import {
  isCurrentCapturedLiveRosterReceipt,
  parseLiveRosterPrivateInput,
  parseLiveRosterResponse,
  validateLiveRosterMembership,
} from '../dist/team/liveRosterMembership.js';
import { isManagedOpenCodeGatewayProviderId } from '../dist/composition/managedOpenCodeProviderId.js';
import type { LiveRosterOriginal } from '../dist/team/liveRosterMembership.js';
import type { StoredRosterReceipt } from '../dist/team/rosterContracts.js';
import type { FilesystemTeamOwnerOptions } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import { memberBinding } from '../dist/team/DeliveryRecovery.js';
import { teamRosterRevision } from '../dist/team/rosterSchema.js';
import type { AuthoredRosterChange } from '../dist/team/authoredRosterChanges.js';
import type { OwnerState } from '../dist/team/ownerState.js';
import type {
  ReplaceTeamRoster,
  TeamMemberSettings,
  TeamSavedSettings,
  TeamRosterConfiguration,
  TeamMemberSettingsRelaunchIntent,
} from '../dist/team/rosterContracts.js';
import type { TestContext } from 'node:test';

function fixture(t: TestContext, edit?: (options: FilesystemTeamOwnerOptions) => void) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-roster-owner-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const binding = { backendId: 'TEST-backend', teamId: 'TEST-team', teamName: 'test-roster' };
  const store = new TeamOwnerStore(root, binding.teamName);
  const options: FilesystemTeamOwnerOptions = {
    root,
    binding,
    store,
    members: [
      { memberId: 'lead-id', name: 'captain', role: 'lead' },
      { memberId: 'alice-id', name: 'alice', role: 'member' },
      { memberId: 'bob-id', name: 'bob', role: 'member' },
    ],
    grants: [
      {
        principalId: 'human',
        memberName: 'user',
        permissions: ['read', 'admin', 'task.write', 'message.write'],
      },
      {
        principalId: 'alice-session',
        memberName: 'alice',
        permissions: ['read', 'task.write', 'message.write'],
      },
    ],
  };
  edit?.(options);
  const owner = createOwner(options),
    human = owner.connect('human');
  const request = (
    commandId: string,
    members: ReplaceTeamRoster['members'] = [{ name: 'alice' }, { name: 'bob' }]
  ): ReplaceTeamRoster => ({ commandId, expectedRevision: human.readRoster().revision, members });
  return {
    root,
    options,
    owner,
    human,
    store,
    request,
    config: () => readFileSync(join(root, 'teams', binding.teamName, 'config.json'), 'utf8'),
    state: () => store.read<OwnerState>('state.json')!,
  };
}

function leadRuntimeFixture(t: TestContext) {
  const f = fixture(t, options => {
    options.savedSettings = { cwd: '/TEST/project', providerId: 'anthropic', model: 'TEST-model', prompt: 'TEST original' };
    for (const member of options.members.slice(0, 2))
      member.delivery = { ...options.binding, runId: 'TEST-run', memberId: member.memberId, generation: '1' };
  });
  const source = memberBinding(f.options.members[0]!.delivery!), next = { ...source, generation: '2' };
  const change = (commandId: string, saved: Partial<TeamSavedSettings>, members?: ReplaceTeamRoster['members']) => {
    const roster = f.human.readRoster(), savedSettings = { ...roster.savedSettings!, ...saved };
    return { ...f.request(commandId, members), savedSettings, memberSettingsRelaunch:
      settingsIntent(roster, 'captain', savedSettings.model ?? null, savedSettings.effort ?? null) };
  };
  const roster = f.owner.nativeRoster;
  const publish = (input: ReplaceTeamRoster) => {
    assert.equal(roster.beginLeadRuntime('human', input, source).phase, 'pending');
    return roster.publishLeadRuntime('human', input, source, next);
  };
  return { ...f, change, publish, source, next };
}

test('a lead-only restart publishes model and effort in place and keeps every captured member current', t => {
  const f = leadRuntimeFixture(t), before = f.state(), source = f.human.readRoster();
  const input = f.change('TEST-lead', { model: 'TEST-next', effort: 'high' });
  assert.deepEqual(f.owner.nativeRoster.previewLeadRuntime('human', input, f.source), input.savedSettings);
  assert.deepEqual(f.state(), before, 'a preview writes nothing');
  assert.equal(f.owner.nativeRoster.replaceAuthored('human', input), undefined);
  const receipt = f.publish(input);
  assert.deepEqual(f.owner.nativeRoster.publishLeadRuntime('human', input, f.source, f.next), receipt);
  assert.throws(() => f.owner.nativeRoster.publishLeadRuntime('human', input, f.source, { ...f.next, generation: '3' }), { code: 'conflict' });
  const after = f.state(), settings = f.human.readRoster().savedSettings!;
  assert.equal(settings.model, 'TEST-next'); assert.equal(settings.effort, 'high'); assert.equal(settings.prompt, 'TEST original');
  assert.deepEqual(after.members, before.members); assert.deepEqual(after.grants, before.grants);
  f.owner.nativeRoster.replaceAuthored('human', { ...f.request('TEST-text'), savedSettings: { ...settings, prompt: 'TEST later' } });
  f.publish(f.change('TEST-lead-2', { model: 'TEST-last' }));
  assert.deepEqual(f.owner.nativeRoster.savedSettingsAt(receipt.revision, before.savedSettings), settings);
  assert.deepEqual(f.owner.nativeRoster.savedSettingsAt(source.revision, before.savedSettings), before.savedSettings);
  const current = (saved = before.savedSettings) =>
    f.owner.nativeRoster.capturedMemberCurrent('human', source.revision, before.members[1]!, saved);
  assert.equal(current(), true, 'the walk crosses lead and authored edits');
  assert.equal(current(settings), false, 'the captured settings themselves must still match');
  assert.ok(f.human.lookupRoster('TEST-lead', (({ commandId: _id, ...payload }) => payload)(input))!.settingsFingerprint);
});

test('a lead-only restart refuses every other difference, stale revisions and unsettled membership', t => {
  const f = leadRuntimeFixture(t), roster = f.owner.nativeRoster;
  const refused: [string, ReplaceTeamRoster][] = [
    ['prompt', f.change('TEST-prompt', { model: 'TEST-next', prompt: 'TEST other' })],
    ['provider', f.change('TEST-provider', { model: 'TEST-next', providerId: 'codex' })],
    ['member', f.change('TEST-member', { model: 'TEST-next' }, [{ name: 'alice', model: 'TEST-x' }, { name: 'bob' }])],
    ['nothing', f.change('TEST-nothing', {})],
    ['no intent', { ...f.request('TEST-plain'), savedSettings: { ...f.human.readRoster().savedSettings!, model: 'TEST-next' } }],
  ];
  for (const [name, input] of refused) {
    assert.equal(roster.previewLeadRuntime('human', input, f.source), undefined, name);
    assert.throws(() => roster.beginLeadRuntime('human', input, f.source), { code: 'invalid' }, name);
  }
  const late = f.change('TEST-late', { model: 'TEST-next' });
  roster.replaceAuthored('human', { ...f.request('TEST-text'), savedSettings: { ...f.human.readRoster().savedSettings!, prompt: 'TEST' } });
  assert.throws(() => roster.previewLeadRuntime('human', late, f.source), { code: 'conflict' });
  assert.throws(() => roster.beginLeadRuntime('human', late, f.source), { code: 'conflict' });
  const removal = f.request('TEST-remove', [{ name: 'alice' }]), now = Date.now(), input = f.change('TEST-lead', { model: 'TEST-next' });
  roster.liveMembership().begin('human', removal, digest(removal), { launchId: 'TEST-run', sourceCaptureDigest: digest('TEST'),
    hostIncarnation: 'TEST-host', cutoff: now + 60_000, assertCurrent() {} });
  assert.throws(() => roster.previewLeadRuntime('human', input, f.source), { code: 'hold' });
  assert.throws(() => roster.beginLeadRuntime('human', input, f.source), { code: 'hold' });
});

test('a lead restart intent names its launch, blocks other edits and ends exactly once', t => {
  const f = leadRuntimeFixture(t), roster = f.owner.nativeRoster, before = f.state();
  const input = f.change('TEST-lead', { model: 'TEST-next' });
  for (const foreign of [{ runId: 'TEST-other-run' }, { memberId: 'alice-id' }, { teamId: 'TEST-other-team' }])
    assert.throws(() => roster.beginLeadRuntime('human', input, { ...f.source, ...foreign }), { code: 'hold' });
  assert.throws(() => roster.publishLeadRuntime('human', input, f.source, f.next), { code: 'conflict' }, 'no intent, no settings');
  assert.deepEqual(f.state(), before);
  roster.beginLeadRuntime('human', input, f.source);
  // A new Host reads the same intent; nothing else moved.
  const cold = createOwner(f.options).nativeRoster, pending = f.state();
  assert.deepEqual(cold.beginLeadRuntime('human', input, f.source), { phase: 'pending', source: f.source, input });
  assert.deepEqual({ ...pending, rosterCommands: undefined }, { ...before, rosterCommands: undefined });
  const { commandId, ...expected } = input;
  assert.throws(() => f.human.lookupRoster(commandId, expected), { code: 'hold' });
  assert.throws(() => cold.beginLeadRuntime('human', input, f.next), { code: 'conflict' });
  assert.throws(() => cold.beginLeadRuntime('human', f.change('TEST-second', { model: 'TEST-x' }), f.source), { code: 'hold' });
  assert.throws(() => cold.replaceAuthored('human', { ...f.request('TEST-text'), savedSettings: { ...before.savedSettings!, prompt: 'TEST' } }), { code: 'hold' });
  for (const foreign of [f.source, { ...f.next, runId: 'TEST-other-run' }])
    assert.throws(() => cold.publishLeadRuntime('human', input, f.source, foreign), { code: 'hold' });
  assert.deepEqual(f.state(), pending);
  cold.rejectLeadRuntime('human', input, f.source); cold.rejectLeadRuntime('human', input, f.source);
  assert.deepEqual(f.human.readRoster().savedSettings, before.savedSettings);
  assert.throws(() => f.human.lookupRoster(commandId, expected), { code: 'conflict' });
  assert.throws(() => cold.publishLeadRuntime('human', input, f.source, f.next), { code: 'conflict' });
  f.publish(f.change('TEST-second', { model: 'TEST-x' }));
  assert.equal(f.human.readRoster().savedSettings!.model, 'TEST-x');
});

test('a lead restart that could not be published is refused before its intent', t => {
  const f = leadRuntimeFixture(t), roster = f.owner.nativeRoster;
  const prompt = 'x'.repeat(60 * 1024);
  roster.replaceAuthored('human', { ...f.request('TEST-text'), savedSettings: { ...f.human.readRoster().savedSettings!, prompt } });
  let published = 0;
  for (; published < 20; published++) {
    const input = f.change('TEST-lead-' + published, { model: 'TEST-' + published }), before = f.state();
    try { roster.previewLeadRuntime('human', input, f.source); }
    catch (error) {
      assert.equal((error as TeamOwnerError).code, 'hold');
      assert.throws(() => roster.beginLeadRuntime('human', input, f.source), { code: 'hold' });
      assert.deepEqual(f.state(), before);
      break;
    }
    f.publish(input);
  }
  assert.ok(published > 0 && published < 20, 'the state limit is reached by preview, never after a stop');
  const used = f.change('TEST-lead-0', { model: 'TEST-used' });
  assert.throws(() => roster.beginLeadRuntime('human', used, f.source), { code: 'conflict' });
});

test('a forged lead-only record that changes another setting or a member holds the Team', t => {
  for (const forge of [
    (edge: AuthoredRosterChange) => { edge.afterSettings!.cwd = '/TEST/other'; },
    (edge: AuthoredRosterChange) => { edge.after[1]!.settings = { model: 'TEST-forged' }; },
    (edge: AuthoredRosterChange) => { edge.input.memberSettingsRelaunch!.targetKind = 'member'; },
  ]) {
    const f = leadRuntimeFixture(t);
    f.publish(f.change('TEST-lead', { model: 'TEST-next' }));
    f.store.fenced(() => {
      const state = f.state(), row = state.rosterCommands![0]!;
      assert.ok(row.leadRuntime?.phase === 'published');
      const edge = row.leadRuntime.change;
      forge(edge);
      // A consistent forgery: only the lead-only rule itself can refuse it.
      edge.afterRevision = row.revision = teamRosterRevision(edge.after, edge.afterVersion, edge.afterSettings);
      edge.input.savedSettings = edge.afterSettings!;
      edge.input.members = edge.after.slice(1).map(member => ({ name: member.name, ...member.settings }));
      row.fingerprint = digest({ binding: state.binding, principalId: row.principalId, operation: 'roster.replace', input: edge.input });
      f.store.write('state.json', state);
    });
    assert.throws(() => f.human.readRoster(), { code: 'hold' });
  }
});

test('managed OpenCode provider identity is exact; arbitrary gateway-prefixed providers stay ordinary', () => {
  assert.equal(isManagedOpenCodeGatewayProviderId('gateway-team-lead-0123456789ab'), true);
  assert.equal(isManagedOpenCodeGatewayProviderId('gateway-team-member-abcdef012345'), true);
  assert.equal(isManagedOpenCodeGatewayProviderId('gateway-company'), false);
  assert.equal(isManagedOpenCodeGatewayProviderId('gateway-team-lead-not-a-hash'), false);
  assert.equal(isManagedOpenCodeGatewayProviderId('custom-provider'), false);
});

test('live authored settings retain original runtime custody, member IDs and captured successor provenance', t => {
  const f = fixture(t, options => {
    options.savedSettings = { cwd: '/TEST/project', providerId: 'anthropic', model: 'TEST-model', prompt: 'TEST original' };
    options.members[1]!.delivery = { ...options.binding, runId: 'TEST-run', memberId: 'alice-id', generation: '1' };
    options.assertRosterEditable = () => { throw new TeamOwnerError('hold'); };
  });
  const before = f.state(), source = f.human.readRoster();
  const input = { ...f.request('TEST-authored', [{ name: 'alice', role: 'Writer', workflow: 'TEST-workflow' }, { name: 'bob' }]),
    savedSettings: { ...source.savedSettings!, language: 'ru', prompt: 'TEST authored next run' } };
  const receipt = f.owner.nativeRoster.replaceAuthored('human', input)!;
  assert.ok(receipt); assert.deepEqual(f.owner.nativeRoster.replaceAuthored('human', input), receipt);
  const after = f.state();
  assert.deepEqual(after.grants, before.grants);
  assert.deepEqual(after.members[1]!.delivery, before.members[1]!.delivery);
  assert.equal(after.members[1]!.memberId, before.members[1]!.memberId);
  assert.equal(f.owner.nativeRoster.capturedMemberCurrent('human', source.revision, before.members[1]!, before.savedSettings), true);
  assert.deepEqual(f.owner.nativeRoster.readExpectation('human', input.commandId), { expectedRevision: source.revision, revision: receipt.revision });
  assert.equal(f.owner.nativeRoster.replaceAuthored('human', { ...f.request('TEST-runtime-change'),
    savedSettings: { ...source.savedSettings!, model: 'TEST-different-model' } }), undefined);
  assert.throws(() => f.human.replaceRoster({ ...f.request('TEST-runtime-change'),
    savedSettings: { ...source.savedSettings!, model: 'TEST-different-model' } }), { code: 'hold' });
});

test('a role or workflow edit without a settings relaunch intent stays authored and restarts nobody', t => {
  const f = fixture(t, options => {
    options.members[1]!.delivery = { ...options.binding, runId: 'TEST-run', memberId: 'alice-id', generation: '1' };
  });
  const before = f.state(), live = f.owner.nativeRoster.liveMembership();
  const input = f.request('TEST-role', [{ name: 'alice', role: 'Reviewer', workflow: 'TEST-workflow' }, { name: 'bob' }]);
  assert.equal(live.preview('human', input), undefined, 'no live transition may start for authored text');
  assert.ok(f.owner.nativeRoster.replaceAuthored('human', input));
  const after = f.state();
  assert.deepEqual(after.members[1], { ...before.members[1]!, settings: { role: 'Reviewer', workflow: 'TEST-workflow' } });
  assert.deepEqual(after.grants, before.grants);
  assert.equal(after.rosterCommands!.at(-1)!.liveMembership, undefined);
});

test('authored no-op retains the original settings receipt and corrupted authored provenance fails closed', t => {
  const f = fixture(t), request = f.request('TEST-no-changes');
  const receipt = f.owner.nativeRoster.replaceAuthored('human', request)!;
  assert.equal(receipt.revision, request.expectedRevision);
  assert.deepEqual(f.human.lookupRoster(request.commandId), receipt);
  const change = f.request('TEST-authored', [{ name: 'alice', role: 'Writer' }, { name: 'bob' }]);
  f.owner.nativeRoster.replaceAuthored('human', change);
  f.store.fenced(() => {
    const state = f.state(), edge = state.rosterCommands!.find(row => row.commandId === change.commandId)!.authored!;
    edge.after[1]!.settings!.model = 'TEST-forged-native-model'; f.store.write('state.json', state);
  });
  assert.throws(() => f.human.readRoster(), { code: 'hold' });
});
const code = (expected: string) => (error: unknown) =>
  error instanceof TeamOwnerError && error.code === expected;

function settingsIntent(
  roster: TeamRosterConfiguration,
  memberName: string,
  model: string | null,
  effort: TeamMemberSettingsRelaunchIntent['effort']
): TeamMemberSettingsRelaunchIntent {
  const target = roster.members.find((member) => member.name === memberName)!;
  return {
    memberName,
    targetKind: target.role,
    expectedFingerprint: target.settingsFingerprint!,
    expectedTeamSettingsFingerprint: roster.revision,
    baseline: roster.members.map((member) => ({
      memberName: member.name,
      expectedFingerprint: member.settingsFingerprint!,
    })),
    model,
    effort,
  };
}

test('a live settings update checks its intent in preview and begin and keeps its original member identity', t => {
  const f = fixture(t, options => {
    options.members[1]!.delivery = { ...options.binding, runId: 'TEST-run', memberId: 'alice-id', generation: '1' };
  });
  const live = f.owner.nativeRoster.liveMembership(), roster = f.human.readRoster();
  const input = { ...f.request('TEST-update', [{ name: 'alice', model: 'TEST-next' }, { name: 'bob' }]),
    memberSettingsRelaunch: settingsIntent(roster, 'alice', 'TEST-next', null) };
  const source = { launchId: 'TEST-run', sourceCaptureDigest: '1'.repeat(64), hostIncarnation: 'TEST-host',
    cutoff: Date.now() + 60_000, assertCurrent() {} };
  const stale = { ...input, memberSettingsRelaunch: { ...input.memberSettingsRelaunch, expectedFingerprint: 'f'.repeat(64) } };
  const before = f.state();
  assert.throws(() => live.preview('human', stale), code('conflict'));
  assert.throws(() => live.begin('human', stale, '2'.repeat(64), source), code('conflict'));
  assert.deepEqual(f.state(), before);
  // Only the intended member may differ.
  assert.equal(live.preview('human', { ...input, members: [input.members[0]!, { name: 'bob', role: 'TEST-other' }] }), undefined);
  const { delta } = live.preview('human', input)!;
  assert.equal(delta.kind, 'update');
  assert.deepEqual(delta.before, before.members[1]); assert.equal(delta.after!.delivery, undefined);
  const { record } = live.begin('human', input, '2'.repeat(64), source);
  assert.equal(record.settingsMemberId, 'alice-id');
  f.store.fenced(() => {
    const state = f.state();
    state.rosterCommands!.at(-1)!.settingsMemberId = 'bob-id'; f.store.write('state.json', state);
  });
  assert.throws(() => f.human.readRoster(), code('hold'));
});

for (const targetKind of ['lead', 'member'] as const) {
  test(`member-settings ${targetKind} intent saves, clears, and replays the original decision`, (t) => {
    const f = fixture(t, (options) => {
      options.savedSettings = { cwd: '/TEST/project' };
    });
    const targetName = targetKind === 'lead' ? 'captain' : 'alice';
    let original: ReplaceTeamRoster | undefined;
    let originalReceipt: { commandId: string; revision: string } | undefined;
    for (const clear of [false, true]) {
      const roster = f.human.readRoster();
      for (const member of roster.members)
        assert.equal(
          member.settingsFingerprint,
          digest({
            binding: f.options.binding,
            revision: roster.revision,
            memberId: member.memberId,
          })
        );
      const model = clear ? null : 'TEST-selected';
      const effort = clear ? null : 'ultra';
      const input = {
        ...f.request(`TEST-editor-${clear}`),
        memberSettingsRelaunch: settingsIntent(roster, targetName, model, effort),
      };
      const choices = clear ? {} : { model: model!, effort: 'ultra' as const };
      if (targetKind === 'lead') input.savedSettings = { cwd: '/TEST/project', ...choices };
      else input.members[0] = { name: 'alice', ...choices };
      const receipt = f.human.replaceRoster(input);
      if (!original) {
        original = input;
        originalReceipt = receipt;
      }
      const saved = f.human.readRoster();
      const settings = targetKind === 'lead' ? saved.savedSettings! : saved.members[1]!.settings;
      assert.equal(settings.model ?? null, model);
      assert.equal(settings.effort ?? null, effort);
      assert.notEqual(
        saved.members[1]!.settingsFingerprint,
        roster.members[1]!.settingsFingerprint
      );
      assert.deepEqual(createOwner(f.options).connect('human').replaceRoster(input), receipt);
    }
    assert.deepEqual(
      f.human.replaceRoster(original!),
      originalReceipt,
      'replay precedes comparison with newer target/baseline tokens'
    );
    const before = f.config();
    f.human.revoke('human');
    assert.throws(() => f.human.replaceRoster(original!), code('forbidden'));
    assert.equal(f.config(), before);
  });
}

test('member-settings stale targets, baselines and contradictory intent cannot publish', (t) => {
  const f = fixture(t);
  const initial = f.human.readRoster();
  const base: ReplaceTeamRoster = {
    ...f.request('TEST-editor-invalid'),
    memberSettingsRelaunch: settingsIntent(initial, 'alice', null, null),
  };
  const beforeConfig = f.config(),
    beforeState = f.state();
  const changes: ((input: ReplaceTeamRoster) => void)[] = [
    (input) => {
      input.memberSettingsRelaunch!.expectedFingerprint = '0'.repeat(64);
    },
    (input) => {
      input.memberSettingsRelaunch!.expectedTeamSettingsFingerprint = '0'.repeat(64);
    },
    (input) => {
      input.memberSettingsRelaunch!.baseline[0]!.expectedFingerprint = '0'.repeat(64);
    },
    (input) => {
      input.memberSettingsRelaunch!.baseline.pop();
    },
    (input) => {
      input.memberSettingsRelaunch!.baseline[1] = input.memberSettingsRelaunch!.baseline[0]!;
    },
    (input) => {
      input.memberSettingsRelaunch!.baseline[0]!.memberName = 'unknown';
    },
    (input) => {
      input.memberSettingsRelaunch!.targetKind = 'lead';
    },
    (input) => {
      input.memberSettingsRelaunch!.memberName = 'unknown';
    },
    (input) => {
      input.memberSettingsRelaunch!.model = 'TEST-mismatch';
    },
    (input) => {
      input.memberSettingsRelaunch!.effort = 'low';
    },
    (input) => {
      input.members.pop();
    },
    (input) => {
      input.members[1]!.name = 'renamed';
    },
    (input) => {
      input.members.push({ name: 'extra' });
    },
    (input) => {
      input.memberSettingsRelaunch = settingsIntent(initial, 'captain', null, null);
    },
  ];
  for (const change of changes) {
    const input = structuredClone(base);
    change(input);
    assert.throws(() => f.human.replaceRoster(input), code('conflict'));
    assert.equal(f.config(), beforeConfig);
    assert.deepEqual(f.state(), beforeState);
  }
  for (const bad of [
    { nativeSessionId: 'TEST-private' },
    { expectedFingerprint: 'A'.repeat(64) },
    { effort: 'unsupported' },
    { model: 'x'.repeat(257) },
    {
      baseline: [
        {
          memberName: 'alice',
          expectedFingerprint: initial.members[1]!.settingsFingerprint,
          environment: {},
        },
      ],
    },
  ]) {
    const input = {
      ...base,
      memberSettingsRelaunch: { ...base.memberSettingsRelaunch, ...bad },
    } as ReplaceTeamRoster;
    assert.throws(() => f.human.replaceRoster(input), code('invalid'));
    assert.deepEqual(f.state(), beforeState);
  }
});

test('configured Team choices survive cold reopen, teammate-only saves and explicit default/clear replacements', (t) => {
  const f = fixture(t, (options) => {
    options.savedSettings = {
      cwd: '/TEST/project',
      displayName: 'TEST display',
      description: 'TEST description',
      color: '#123456',
      prompt: '  TEST prompt\n',
      providerId: 'anthropic',
      providerBackendId: 'cli-sdk',
      model: 'TEST-chosen',
      effort: 'high',
      fastMode: 'off',
      syncModelsWithLead: false,
      limitContext: false,
      skipPermissions: false,
      worktree: 'TEST-worktree',
      extraCliArgs: ' --TEST="quoted text" ',
      allowExperimentalLocalModels: false,
    };
  });
  const initial = f.human.readRoster();
  assert.deepEqual(initial.savedSettings, f.options.savedSettings);
  assert.equal(f.owner.matchesCapturedRoster(f.options.members, f.options.savedSettings), true);
  const reopened = createOwner({
    ...f.options,
    savedSettings: { cwd: '/TEST/wrong-reopen' },
  }).connect('human');
  assert.deepEqual(
    reopened.readRoster(),
    initial,
    'descriptor bootstrap never overwrites owner choices'
  );
  f.human.replaceRoster(f.request('TEST-members-only'));
  assert.deepEqual(f.human.readRoster().savedSettings, initial.savedSettings);
  const explicit = { ...f.request('TEST-defaults'), savedSettings: { cwd: '/TEST/project' } };
  const receipt = f.human.replaceRoster(explicit);
  assert.notEqual(receipt.revision, initial.revision);
  assert.deepEqual(f.human.readRoster().savedSettings, { cwd: '/TEST/project' });
  assert.deepEqual(JSON.parse(f.config()).savedSettings, { cwd: '/TEST/project' });
  assert.ok(
    !f.config().includes('TEST-chosen'),
    'clearing does not retain old projected overrides'
  );
  assert.deepEqual(createOwner(f.options).connect('human').replaceRoster(explicit), receipt);
  assert.throws(
    () => f.human.replaceRoster({ ...explicit, savedSettings: undefined }),
    code('conflict')
  );
  assert.equal(f.owner.matchesCapturedRoster(f.options.members, f.options.savedSettings), false);
});

test('settings-only edits require current released Runtime proof and invalidate all old capture authority', (t) => {
  const f = fixture(t, (options) => {
    options.members[1]!.delivery = {
      ...options.binding,
      runId: 'TEST-run',
      memberId: 'alice-id',
      generation: '1',
    };
  });
  const input = {
    ...f.request('TEST-settings-only'),
    savedSettings: { cwd: '/TEST/new', skipPermissions: false },
  };
  const before = f.config();
  assert.equal(
    f.human.readRoster().savedSettings,
    undefined,
    'unknown capture is not default settings'
  );
  assert.throws(() => f.human.replaceRoster(input), code('hold'));
  assert.equal(f.config(), before);
  const released = createOwner({ ...f.options, assertRosterEditable: () => {} }).connect('human');
  const receipt = released.replaceRoster(input);
  assert.notEqual(receipt.revision, input.expectedRevision);
  assert.ok(f.state().members.every((member) => !member.delivery));
  assert.throws(() => f.owner.connect('alice-session').readRoster(), code('forbidden'));
  const snapshot = released.readSnapshot() as { configurationRevision: string };
  assert.equal(snapshot.configurationRevision, receipt.revision);
  assert.throws(
    () => released.replaceRoster({ ...input, commandId: 'TEST-old-form' }),
    code('conflict')
  );
});

test('saved settings round-trip every existing member option and full replacement clears omitted overrides', (t) => {
  const f = fixture(t);
  const settings: TeamMemberSettings = {
    role: 'Reviewer',
    workflow: 'Use existing project rules',
    isolation: 'worktree',
    cwd: f.root,
    providerId: 'codex',
    providerBackendId: 'codex-native',
    model: 'TEST-model',
    effort: 'ultra',
    fastMode: 'off',
    mcpPolicy: {
      mode: 'inheritScopes',
      scopes: { user: false, project: true, local: false },
      serverNames: ['TEST-server'],
    },
  };
  const original = f.human.readRoster();
  const receipt = f.human.replaceRoster(
    f.request('TEST-settings', [{ name: 'alice', ...settings }, { name: 'bob' }])
  );
  const saved = f.human.readRoster();
  assert.notEqual(saved.revision, original.revision);
  assert.equal(saved.revision, receipt.revision);
  assert.deepEqual(saved.members[1], {
    memberId: 'alice-id',
    name: 'alice',
    role: 'member',
    settingsFingerprint: saved.members[1]!.settingsFingerprint,
    settings,
  });
  assert.deepEqual(createOwner(f.options).connect('human').readRoster(), saved);
  f.human.replaceRoster(f.request('TEST-clear'));
  assert.deepEqual(f.human.readRoster().members[1]!.settings, {});
  assert.ok(!f.config().includes('TEST-model'));
  assert.notEqual(
    f.human.readRoster().revision,
    original.revision,
    'returning to prior values cannot revive an old revision'
  );
});

test('add/remove/restore retain product IDs and Task bytes; an old member grant never revives', (t) => {
  const f = fixture(t);
  const task = f.human.execute({
    commandId: 'TEST-task',
    operation: 'task.create',
    payload: { subject: 'Keep original history', owner: 'alice' },
  });
  const taskPath = join(f.root, 'tasks', 'test-roster', task.effects.taskId + '.json');
  const before = readFileSync(taskPath);
  f.human.replaceRoster(
    f.request('TEST-remove', [{ name: 'new-worker', workflow: 'TEST instructions' }])
  );
  const removed = f.human.readRoster();
  assert.deepEqual(
    removed.members.map((member) => member.name),
    ['captain', 'new-worker']
  );
  assert.equal(
    removed.removedMembers.find((member) => member.name === 'alice')!.memberId,
    'alice-id'
  );
  assert.deepEqual(readFileSync(taskPath), before);
  assert.throws(() => f.owner.connect('alice-session').readRoster(), code('forbidden'));
  f.human.replaceRoster(f.request('TEST-restore', [{ name: 'alice' }, { name: 'new-worker' }]));
  const restored = f.human.readRoster();
  assert.equal(restored.members.find((member) => member.name === 'alice')!.memberId, 'alice-id');
  assert.ok(!restored.removedMembers.some((member) => member.memberId === 'alice-id'));
  assert.throws(
    () =>
      f.owner.connect('alice-session').execute({
        commandId: 'TEST-old-agent',
        operation: 'task.create',
        payload: { subject: 'Must refuse' },
      }),
    code('forbidden')
  );
  assert.deepEqual(readFileSync(taskPath), before);
  assert.ok(!f.state().members.find((member) => member.name === 'alice')!.delivery);

  // Team-owner rules only: Runtime allocation/release is exercised by the connected Host case.
  const live = fixture(t, options => {
    options.savedSettings = { cwd: '/TEST/project' };
    options.members[1]!.delivery = { ...options.binding, runId: 'TEST-live-run', memberId: 'alice-id', generation: '1' };
  });
  const usecase = live.owner.nativeRoster.liveMembership();
  const originalPeers = structuredClone(live.state().members), originalGrants = structuredClone(live.state().grants);
  const source = { launchId: 'TEST-live-run', sourceCaptureDigest: 'a'.repeat(64),
    hostIncarnation: 'TEST-host', cutoff: Date.now() + 60_000, assertCurrent() {} };
  const start = (commandId: string, members: ReplaceTeamRoster['members']) => {
    const input = live.request(commandId, members), { commandId: _id, ...payload } = input;
    const requestDigest = digest({ commandId, payload });
    const begun = usecase.begin('human', input, requestDigest, source);
    assert.equal(begun.fresh, true);
    const admission: LiveRosterOriginal = { ...source, principalId: 'human', commandId, requestDigest,
      fingerprint: begun.record.fingerprint, authorityRevision: begun.record.liveMembership.authorityRevision };
    return { input, requestDigest, admission, record: begun.record };
  };
  const prepared = (action: ReturnType<typeof start>) => {
    const target = action.record.liveMembership.delta.after!, captureDigest = digest(action.input);
    usecase.captured(action.admission, { schemaVersion: 1, commandId: action.input.commandId,
      teamId: live.options.binding.teamId, requestDigest: action.requestDigest,
      expectedRevision: action.input.expectedRevision, launchId: source.launchId,
      sourceCaptureDigest: source.sourceCaptureDigest, captureDigest,
      target: { memberId: target.memberId, name: target.name, provider: 'codex', modelProviderId: null,
        modelId: 'TEST-model', workspace: live.root, optionsDigest: 'b'.repeat(64), configurationDigest: 'c'.repeat(64) } });
    usecase.preparing(action.admission, captureDigest);
    return { principalId: `agent:${action.input.commandId}`, configurationDigest: 'c'.repeat(64),
      delivery: { ...live.options.binding, runId: source.launchId, memberId: target.memberId, generation: action.input.commandId } };
  };
  const choices = [{ name: 'alice' }, { name: 'bob' }, { name: 'worker', workflow: 'TEST own instructions' }];
  assert.equal(usecase.preview('human', live.request('TEST-not-single', [{ name: 'another' }])), undefined);
  const configBefore = live.config(), add = start('TEST-live-add', choices);
  assert.equal(live.config(), configBefore, 'capture decision is not product publication');
  assert.throws(() => live.human.lookupRoster(add.input.commandId), code('hold'));
  assert.equal(usecase.begin('human', add.input, add.requestDigest, source).fresh, false);
  const cold = createOwner(live.options).nativeRoster.liveMembership();
  assert.equal((cold.lookup('human', add.input, add.requestDigest) as { liveRosterPending: { phase: string } }).liveRosterPending.phase, 'pending');
  assert.throws(() => cold.lookup('human', { ...add.input, members: [] }, add.requestDigest), code('conflict'));
  const selected = prepared(add);
  usecase.publishTarget(add.admission, selected);
  const added = usecase.complete(add.admission);
  assert.deepEqual(usecase.lookup('human', add.input, add.requestDigest), added);
  assert.deepEqual(live.state().members.filter(row => row.name !== 'worker'), originalPeers);
  assert.deepEqual(live.state().grants.filter(row => row.memberName !== 'worker'), originalGrants);
  live.owner.connect('alice-session').readRoster();
  const productId = live.state().members.find(row => row.name === 'worker')!.memberId;
  const remove = start('TEST-live-remove', choices.slice(0, 2));
  usecase.publishTarget(remove.admission); usecase.complete(remove.admission);
  assert.equal(live.state().removedMembers!.find(row => row.name === 'worker')!.memberId, productId);
  const removedState = live.state(), removedReceipt = removedState.rosterCommands!.find(row => row.commandId === remove.input.commandId)!;
  const removedAfter = removedReceipt.liveMembership!.publication!.removedAfter!;
  assert.equal(removedAfter.removalCommandId, remove.input.commandId);
  assert.equal(removedAfter.removalRevision, removedReceipt.revision);
  assert.deepEqual(removedState.removedMembers!.find(row => row.memberId === productId), removedAfter);
  type RemovedMember = NonNullable<OwnerState['removedMembers']>[number];
  const invalidRemovalReceipts: [string, (removed: RemovedMember) => void][] = [
    ['missing command', removed => { delete removed.removalCommandId; }],
    ['missing revision', removed => { delete removed.removalRevision; }],
    ['foreign command', removed => { removed.removalCommandId = 'TEST-foreign-remove'; }],
    ['foreign revision', removed => { removed.removalRevision = 'f'.repeat(64); }],
    ['unknown field', removed => { Object.assign(removed, { foreign: 'TEST-foreign' }); }],
    ['changed member', removed => { removed.settings = { model: 'TEST-forged-model' }; }],
  ];
  for (const [reason, tamper] of invalidRemovalReceipts) {
    const corrupt = structuredClone(removedState);
    tamper(corrupt.rosterCommands!.find(row => row.commandId === remove.input.commandId)!.liveMembership!.publication!.removedAfter!);
    assert.throws(() => validateLiveRosterMembership(corrupt), code('hold'), reason);
  }
  const legacy = structuredClone(removedState);
  for (const removed of [
    legacy.removedMembers!.find(row => row.memberId === productId)!,
    legacy.rosterCommands!.find(row => row.commandId === remove.input.commandId)!.liveMembership!.publication!.removedAfter!,
  ]) {
    delete removed.removalCommandId;
    delete removed.removalRevision;
  }
  assert.doesNotThrow(() => validateLiveRosterMembership(legacy), 'old removal receipts retain their original meaning');
  assert.throws(() => live.owner.connect(selected.principalId).readRoster(), code('forbidden'));
  const restore = start('TEST-live-restore', choices), restoredSelection = prepared(restore);
  assert.equal(restore.record.liveMembership.delta.kind, 'restore');
  assert.deepEqual(restore.record.liveMembership.delta.removedBefore, removedAfter);
  assert.equal(restoredSelection.delivery.memberId, productId);
  assert.notEqual(restoredSelection.delivery.generation, selected.delivery.generation);
  assert.notEqual(restoredSelection.principalId, selected.principalId);
  usecase.publishTarget(restore.admission, restoredSelection); usecase.complete(restore.admission);
  assert.deepEqual(live.state().members.filter(row => row.name !== 'worker'), originalPeers);
  assert.deepEqual(live.state().grants.filter(row => row.memberName !== 'worker'), originalGrants);
  assert.throws(() => live.owner.connect(selected.principalId).readRoster(), code('forbidden'));
  const failed = start('TEST-live-compensation', [...choices, { name: 'trial' }]);
  usecase.publishTarget(failed.admission, prepared(failed)); usecase.compensating(failed.admission);
  const refusal = usecase.rejectReleased(failed.admission, 'hold');
  assert.deepEqual(refusal, { ok: false, code: 'hold', outcome: 'rejected' });
  assert.deepEqual(cold.lookup('human', failed.input, failed.requestDigest), refusal);
  assert.ok(!live.state().members.some(row => row.name === 'trial'));
  assert.ok(!live.state().removedMembers!.some(row => row.name === 'trial'));
  const debt = start('TEST-live-probe-debt', [...choices, { name: 'held' }]);
  usecase.hold(debt.admission);
  assert.equal((cold.lookup('human', debt.input, debt.requestDigest) as { liveRosterPending: { phase: string } }).liveRosterPending.phase, 'held');
  assert.throws(() => live.human.replaceRoster(live.request('TEST-replacement', choices.slice(0, 2))), code('hold'));
  assert.throws(() => parseLiveRosterPrivateInput('team.roster.lookup', { phase: 'capture', remainingMs: 1 }), code('invalid'));
  assert.throws(() => parseLiveRosterPrivateInput('team.roster.replace', { phase: 'continue', captureDigest: 'a'.repeat(64), remainingMs: 2 }, { remainingMs: 1 }), code('invalid'));
  assert.throws(() => parseLiveRosterResponse({ ok: true, liveRosterPending: { commandId: 'TEST', requestDigest: 'a'.repeat(64), phase: 'held', captureDigest: null, raw: 'TEST-not-a-field' } }));
});

test('unchanged roster records one original intent without detaching targets or invoking Runtime proof', (t) => {
  let proofs = 0;
  const f = fixture(t, (options) => {
    options.assertRosterEditable = () => {
      proofs++;
    };
    options.members[1]!.delivery = {
      ...options.binding,
      runId: 'TEST-run',
      memberId: 'alice-id',
      generation: '1',
    };
  });
  const input = f.request('TEST-noop');
  input.memberSettingsRelaunch = settingsIntent(f.human.readRoster(), 'alice', null, null);
  const first = f.human.replaceRoster(input);
  assert.equal(first.revision, input.expectedRevision);
  assert.deepEqual(f.human.replaceRoster(input), first);
  assert.equal(f.state().rosterCommands!.length, 1);
  assert.equal(proofs, 0);
  assert.equal(f.state().members[1]!.delivery!.generation, '1');
  assert.equal(f.owner.matchesCapturedRoster(f.options.members), true);
  const opaque = f.request(' TEST-opaque ');
  assert.equal(f.human.replaceRoster(opaque).commandId, opaque.commandId);
  assert.equal(
    f.human.lookupRoster('TEST-opaque'),
    undefined,
    'command identity is never trimmed into another intent'
  );
});

test('no Runtime proof cannot edit a bound member; confirmed release detaches all old targets/grants', (t) => {
  const f = fixture(t, (options) => {
    options.members[1]!.delivery = {
      ...options.binding,
      runId: 'TEST-run',
      memberId: 'alice-id',
      generation: '1',
    };
  });
  const input = f.request('TEST-bound-edit', [{ name: 'alice', model: 'TEST-new' }]);
  const before = f.config();
  assert.throws(() => f.human.replaceRoster(input), code('hold'));
  assert.equal(f.config(), before);
  assert.equal(f.human.lookupRoster(input.commandId), undefined);
  const asynchronous = createOwner({ ...f.options, assertRosterEditable: async () => {} }).connect(
    'human'
  );
  assert.throws(
    () => asynchronous.replaceRoster(input),
    code('hold'),
    'an asynchronous proof is never treated as synchronous custody evidence'
  );
  const released = createOwner({ ...f.options, assertRosterEditable: () => {} }).connect('human');
  released.replaceRoster(input);
  assert.ok(f.state().members.every((member) => !member.delivery));
  assert.throws(() => f.owner.connect('alice-session').readRoster(), code('forbidden'));
  assert.equal(f.owner.matchesCapturedRoster(f.options.members), false);
});

test('stale revisions, changed payload IDs, unauthorized replay and cross-operation reuse fail before product writes', (t) => {
  const f = fixture(t);
  const old = f.request('TEST-original', [{ name: 'alice', model: 'TEST-original' }]);
  const receipt = f.human.replaceRoster(old);
  const before = f.config();
  assert.throws(() => f.human.replaceRoster({ ...old, commandId: 'TEST-stale' }), code('conflict'));
  assert.throws(
    () => f.human.replaceRoster({ ...old, members: [{ name: 'bob' }] }),
    code('conflict')
  );
  assert.deepEqual(f.human.lookupRoster(old.commandId), receipt);
  assert.throws(() => f.owner.connect('alice-session').replaceRoster(old), code('forbidden'));
  assert.throws(
    () => f.owner.connect('alice-session').lookupRoster(old.commandId),
    code('forbidden')
  );
  assert.throws(
    () =>
      f.human.execute({
        commandId: old.commandId,
        operation: 'task.create',
        payload: { subject: 'Wrong operation' },
      }),
    code('conflict')
  );
  f.human.execute({
    commandId: 'TEST-task-id',
    operation: 'task.create',
    payload: { subject: 'Original Task' },
  });
  assert.throws(() => f.human.replaceRoster(f.request('TEST-task-id')), code('conflict'));
  assert.equal(f.config(), before);
});

test('invalid/hostile full requests never partially publish, and descriptive role cannot replace the lead', (t) => {
  const f = fixture(t);
  const before = f.config();
  const choices: unknown[] = [
    [{ name: 'alice' }, { name: 'Alice' }],
    [{ name: 'captain' }],
    [{ name: 'user' }],
    [{ name: 'team-lead' }],
    [{ name: 'worker-10' }],
    [{ name: 'alice', memberId: 'lead-id' }],
    [{ name: 'alice', environment: { TOKEN: 'TEST-no-secret' } }],
    [{ name: 'alice', mcpPolicy: { mode: 'appOnly', scopes: { user: 'false' } } }],
    [{ name: 'alice', fastMode: false }],
    [{ name: 'alice', effort: 'unsupported' }],
  ];
  for (const members of choices)
    assert.throws(
      () => f.human.replaceRoster({ ...f.request('TEST-invalid'), members } as ReplaceTeamRoster),
      code('invalid')
    );
  for (const savedSettings of [
    null,
    {},
    { cwd: ' ' },
    { cwd: '/TEST/project', environment: { TOKEN: 'TEST' } },
    { cwd: '/TEST/project', skipPermissions: 'false' },
    { cwd: '/TEST/project', extraCliArgs: '\0TEST' },
  ])
    assert.throws(
      () =>
        f.human.replaceRoster({
          ...f.request('TEST-invalid-global'),
          savedSettings,
        } as ReplaceTeamRoster),
      code('invalid')
    );
  assert.equal(f.config(), before);
  assert.equal(f.state().rosterCommands, undefined);
  f.human.replaceRoster(f.request('TEST-role', [{ name: 'alice', role: 'team-lead' }]));
  assert.equal(f.human.readRoster().members[0]!.role, 'lead');
  assert.equal(f.human.readRoster().members[1]!.role, 'member');
  const config = JSON.parse(f.config()) as { members: { name: string; role: string }[] };
  assert.equal(config.members.find((member) => member.name === 'alice')!.role, 'member');
  assert.equal(f.human.readRoster().members[1]!.settings.role, 'team-lead');
});

for (const point of ['state-admission', 'config-projection', 'state-completion'] as const) {
  test(`lost ${point} acknowledgement recovers the exact decided roster and original receipt`, (t) => {
    const f = fixture(t);
    const input = f.request('TEST-ambiguous', [
      { name: 'alice', workflow: 'TEST preserved' },
      { name: 'bob' },
    ]);
    input.memberSettingsRelaunch = settingsIntent(f.human.readRoster(), 'alice', null, null);
    input.savedSettings = {
      cwd: '/TEST/project',
      prompt: 'TEST recover exact global settings',
      skipPermissions: false,
    };
    const write = f.store.write.bind(f.store);
    let failed = false;
    f.store.write = (name, value) => {
      write(name, value);
      const state = value as OwnerState;
      if (
        !failed &&
        (point === 'state-admission'
          ? name === 'state.json' && !!state.rosterProjection
          : point === 'config-projection'
            ? name === '../config.json'
            : name === 'state.json' && !!state.rosterCommands?.length && !state.rosterProjection)
      ) {
        failed = true;
        throw new Error('TEST-write-observation-lost');
      }
    };
    assert.throws(() => f.human.replaceRoster(input), /TEST-write-observation-lost/);
    f.store.write = write;
    const stateBeforePresence = readFileSync(join(f.store.directory, 'state.json'), 'utf8');
    const configBeforePresence = f.config();
    assert.equal(f.owner.hasRetainedRuntime(), false,
      'a genuine pending product projection does not create native history');
    assert.equal(readFileSync(join(f.store.directory, 'state.json'), 'utf8'), stateBeforePresence);
    assert.equal(f.config(), configBeforePresence, 'presence must not apply pending roster recovery');
    const recovered = createOwner(f.options).connect('human');
    const saved = recovered.readRoster();
    const bytes = f.config();
    assert.equal(saved.members[2]!.name, 'bob');
    assert.equal(saved.members[1]!.settings.workflow, 'TEST preserved');
    assert.deepEqual(saved.savedSettings, input.savedSettings);
    assert.deepEqual(recovered.replaceRoster(input), {
      commandId: input.commandId,
      revision: saved.revision,
    });
    assert.equal(f.config(), bytes);
    assert.equal(f.state().rosterCommands!.length, 1);
    assert.equal(f.state().rosterProjection, undefined);
  });
}

test('projection recovery refuses a foreign config instead of overwriting it', (t) => {
  const f = fixture(t);
  const write = f.store.write.bind(f.store);
  f.store.write = (name, value) => {
    write(name, value);
    if (name === 'state.json' && (value as OwnerState).rosterProjection)
      throw new Error('TEST-admitted');
  };
  assert.throws(
    () => f.human.replaceRoster(f.request('TEST-foreign', [{ name: 'alice' }])),
    /TEST-admitted/
  );
  f.store.write = write;
  const foreign = JSON.stringify({ name: 'test-roster', members: [], TEST: 'foreign-writer' });
  writeFileSync(join(f.root, 'teams', 'test-roster', 'config.json'), foreign);
  assert.throws(() => createOwner(f.options).connect('human').readRoster(), code('hold'));
  assert.equal(f.config(), foreign);
});

test('pending canonical Task or delivery obligations hold a new roster decision', (t) => {
  const f = fixture(t);
  const input = f.request('TEST-held', [{ name: 'alice' }]);
  f.store.write('commands/TEST-pending.json', { phase: 'held' });
  assert.throws(() => f.human.replaceRoster(input), code('hold'));
  rmSync(join(f.store.directory, 'commands', 'TEST-pending.json'));
  f.store.write('outbox/TEST-pending.json', { phase: 'pending' });
  assert.throws(() => f.human.replaceRoster(input), code('hold'));
  assert.equal(f.human.lookupRoster(input.commandId), undefined);
});

test('authority is rechecked after Runtime proof and an actor cannot publish after revoke', (t) => {
  const f = fixture(t, (options) => {
    options.assertRosterEditable = () => f.human.revoke('human');
  });
  const input = f.request('TEST-revoked', [{ name: 'alice' }]);
  assert.throws(() => f.human.replaceRoster(input), code('forbidden'));
  assert.equal(f.state().rosterCommands, undefined);
});

test('storage budgets and corrupt recorded settings hold without a replacement intent', (t) => {
  const f = fixture(t);
  const state = f.state();
  state.rosterVersion = Number.MAX_SAFE_INTEGER;
  f.store.write('state.json', state);
  assert.throws(() => f.human.readRoster(), code('hold'));
  state.rosterVersion = 0;
  state.savedSettings = {
    cwd: '/TEST/project',
    nativeSessionId: 'TEST-private',
  } as NonNullable<typeof state.savedSettings>;
  f.store.write('state.json', state);
  assert.throws(() => f.human.readRoster(), code('hold'));
  delete state.savedSettings;
  state.members[1]!.settings = { environment: 'TEST-denied' } as TeamMemberSettings;
  f.store.write('state.json', state);
  assert.throws(() => f.human.readRoster(), code('hold'));
  assert.equal(f.store.read(`commands/${digest('TEST-not-admitted')}.json`), undefined);
});

test('only the exact captured receipt can release a live roster capture', () => {
  const capture = {
    launchId: 'TEST-launch',
    sourceCaptureDigest: 'c'.repeat(64),
    captureDigest: 'a'.repeat(64),
  };
  const receipt = {
    commandId: 'TEST-command',
    revision: 'TEST-revision',
    principalId: 'TEST-principal',
    fingerprint: 'TEST-fingerprint',
    liveMembership: {
      schemaVersion: 1,
      phase: 'captured',
      launchId: capture.launchId,
      sourceCaptureDigest: capture.sourceCaptureDigest,
      capture,
    },
  } as unknown as StoredRosterReceipt;
  assert.equal(isCurrentCapturedLiveRosterReceipt(receipt, capture), true);
  assert.equal(
    isCurrentCapturedLiveRosterReceipt(
      { ...receipt, liveMembership: { ...receipt.liveMembership!, phase: 'held' } },
      capture
    ),
    false
  );
  assert.equal(
    isCurrentCapturedLiveRosterReceipt(
      {
        ...receipt,
        liveMembership: { ...receipt.liveMembership!, sourceCaptureDigest: 'b'.repeat(64) },
      },
      capture
    ),
    false
  );
  assert.equal(
    isCurrentCapturedLiveRosterReceipt(receipt, { ...capture, captureDigest: 'd'.repeat(64) }),
    false
  );
  assert.equal(isCurrentCapturedLiveRosterReceipt(undefined, capture), false);
});

test('verified roster lookup proves the original payload after later edits without replaying effects', (t) => {
  const f = fixture(t);
  const original = f.request('TEST-verified', [
    { name: 'alice', model: 'TEST-configured' },
    { name: 'bob' },
  ]);
  original.memberSettingsRelaunch = settingsIntent(
    f.human.readRoster(),
    'alice',
    'TEST-configured',
    null
  );
  const receipt = f.human.replaceRoster(original);
  const { commandId, ...expected } = original;
  f.human.replaceRoster(f.request('TEST-newer'));
  const before = f.state(),
    config = f.config();
  const originalTarget = f.state().rosterCommands!.find(row => row.commandId === commandId)!.settingsMemberId;
  assert.equal(originalTarget, 'alice-id');
  const settingsFingerprint = digest({ binding: f.options.binding, revision: receipt.revision, memberId: originalTarget });
  assert.deepEqual(f.human.lookupRoster(commandId, expected), { ...receipt, settingsFingerprint });
  assert.deepEqual(createOwner(f.options).connect('human').lookupRoster(commandId, expected),
    { ...receipt, settingsFingerprint });
  assert.notEqual(f.human.readRoster().members.find(row => row.memberId === originalTarget)!.settingsFingerprint,
    settingsFingerprint);
  assert.equal(f.human.lookupRoster('TEST-absent', expected), undefined);
  assert.throws(
    () => f.human.lookupRoster(commandId, { ...expected, members: [] }),
    code('conflict')
  );
  assert.throws(
    () => f.owner.connect('alice-session').lookupRoster(commandId, expected),
    code('forbidden')
  );
  assert.throws(
    () =>
      f.human.lookupRoster(commandId, {
        ...expected,
        nativeSessionId: 'TEST-private',
      } as typeof expected),
    code('invalid')
  );
  assert.deepEqual(f.state(), before);
  assert.equal(f.config(), config);
});

for (const historical of [false, true]) {
  test(`original settings lookup survives later removal and cold restart (historical=${historical})`, t => {
    const f = fixture(t);
    const input = f.request('TEST-original-settings', [{ name: 'alice', role: 'Writer' }, { name: 'bob' }]);
    input.memberSettingsRelaunch = settingsIntent(f.human.readRoster(), 'alice', null, null);
    const receipt = f.owner.nativeRoster.replaceAuthored('human', input)!;
    const fingerprint = f.human.readRoster().members.find(row => row.memberId === 'alice-id')!.settingsFingerprint;
    f.human.replaceRoster(f.request('TEST-remove-later', [{ name: 'bob' }]));
    if (historical) f.store.fenced(() => {
      const state = f.state();
      delete state.rosterCommands!.find(row => row.commandId === input.commandId)!.settingsMemberId;
      f.store.write('state.json', state);
    });
    const { commandId, ...expected } = input;
    const cold = createOwner(f.options).connect('human');
    const before = f.state(), bytes = f.config();
    assert.deepEqual(cold.lookupRoster(commandId, expected), { ...receipt, settingsFingerprint: fingerprint });
    assert.deepEqual(cold.lookupRoster(commandId), receipt);
    assert.equal(f.config(), bytes);
    assert.deepEqual(f.state(), before);
  });
}

for (const mode of ['own', 'same-team', 'unscoped', 'foreign-token', 'public'] as const) {
  test(`original roster opening keeps every other Runtime hold (${mode})`, async (t) => {
    const opening = new Set<Promise<unknown>>();
    const original = Promise.withResolvers<void>(), competing = Promise.withResolvers<void>();
    const seen: (Promise<unknown> | undefined)[] = [];
    const f = fixture(t, options => {
      options.assertRosterEditable = (_members, excludeOpening) => {
        seen.push(excludeOpening);
        if (hasRuntimeOpening(opening, options.binding.teamId, excludeOpening))
          throw new TeamOwnerError('hold');
      };
    });
    const pending = registerRuntimeOpening(opening, () => original.promise, {
      teamId: f.options.binding.teamId, operation: 'live-roster.capture',
    });
    const other = mode === 'same-team' || mode === 'unscoped'
      ? registerRuntimeOpening(opening, competing.promise, mode === 'same-team'
        ? { teamId: f.options.binding.teamId, operation: 'team.launch.capture' } : undefined)
      : undefined;
    const before = f.state(), config = f.config();
    const input = { ...f.request('TEST-original-opening'),
      savedSettings: { cwd: f.root, allowExperimentalLocalModels: false } };
    const exclude = mode === 'foreign-token' ? competing.promise : pending;
    try {
      const replace = () => mode === 'public' ? f.human.replaceRoster(input)
        : f.owner.nativeRoster.replaceWhileOpening('human', input, exclude);
      if (mode === 'own') {
        const receipt = replace();
        assert.deepEqual(f.human.lookupRoster(input.commandId), receipt);
        assert.equal(f.human.readRoster().savedSettings?.allowExperimentalLocalModels, false);
        assert.equal(seen[0], pending);
      } else {
        assert.throws(replace, code('hold'));
        assert.deepEqual(f.state(), before);
        assert.equal(f.config(), config);
        assert.equal(f.human.lookupRoster(input.commandId), undefined);
        assert.equal(seen[0], mode === 'public' ? undefined : exclude);
      }
      assert.equal(opening.has(pending), true, 'the original opening remains owned until settlement');
      if (other) assert.equal(opening.has(other), true, 'a competing opening is never removed');
    } finally {
      original.resolve(); competing.resolve();
      await Promise.all([pending, ...(other ? [other] : [])]);
    }
    assert.equal(opening.size, 0);
  });
}

test('private roster opening rechecks the original actor after Runtime proof', (t) => {
  const pending = Promise.resolve();
  const f = fixture(t, options => {
    options.assertRosterEditable = (_members, excludeOpening) => {
      assert.equal(excludeOpening, pending);
      f.human.revoke('human');
    };
  });
  const config = f.config(), input = f.request('TEST-opening-revoked', [{ name: 'alice' }]);
  assert.throws(() => f.owner.nativeRoster.replaceWhileOpening('human', input, pending), code('forbidden'));
  assert.equal(f.state().rosterCommands, undefined);
  assert.equal(f.config(), config);
});
