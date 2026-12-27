import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { projectTeamFixture, openProjectTeamFixture } from './projectTeamFixture.ts';
import { replaceRosterPayloadSchema } from '../dist/team/rosterSchema.js';
import type { OwnerState } from '../dist/team/ownerState.js';

test('a workspace-less definition restores cold without project history and launches only through an explicitly selected child', t => {
  const f = projectTeamFixture(t), logical = f.create('TEST-workspace-less', 'per_project', { cwd: '' }).record;
  const initial = f.contexts.read(f.target(logical), {});
  assert.deepEqual(initial, { kind: 'team-project-context', histories: [], view: { mode: 'per_project', state: 'needs_project' } });
  assert.throws(() => f.contexts.assertLaunchAllowed(f.target(logical)), { code: 'forbidden' });
  f.close();
  const cold = openProjectTeamFixture(f.root);
  try {
    assert.deepEqual(cold.contexts.read(cold.target(logical), {}), initial);
    assert.equal(cold.registry.list(cold.contextId).teams.length, 1);
    assert.equal(cold.target(logical).team.connection.readRoster().savedSettings!.cwd, '');
    const prepared = cold.prepare(logical, 'TEST-select-project'), child = cold.child(logical);
    assert.equal(prepared.prepared?.executionHandleId, child.binding.handleId);
    assert.equal(child.projectContext?.projectPath, f.project);
    assert.equal(cold.target(child).team.connection.readRoster().savedSettings!.cwd, f.project);
    assert.equal(cold.target(logical).team.connection.readRoster().savedSettings!.cwd, '');
    assert.doesNotThrow(() => cold.contexts.assertLaunchAllowed(cold.target(child)));
    assert.equal(cold.registry.list(cold.contextId).teams.length, 2);
  } finally { cold.close(); }
});

test('readonly project navigation never materializes a history or substitutes shared mode', t => {
  const f = projectTeamFixture(t), logical = f.create().record, target = f.target(logical);
  assert.deepEqual(f.contexts.read(target, {}), { kind: 'team-project-context', histories: [], view: { mode: 'per_project', state: 'needs_project' } });
  assert.equal(f.contexts.read(target, { projectPath: f.project }).view.state, 'empty');
  assert.equal(f.registry.list(f.contextId).teams.length, 1);
  assert.throws(() => f.contexts.assertLaunchAllowed(target), { code: 'forbidden' });
});

test('board read distinguishes a published child from qualified history without changing prepare or navigation', t => {
  let ready = false, reads = 0;
  const f = projectTeamFixture(t, { readBoardReadiness(team) {
    reads++; assert.equal(team.definition.scope.projectId, f.contextId); return ready;
  } }), logical = f.create().record, target = f.target(logical);
  f.prepare(logical, 'TEST-board');
  const original = f.contexts.read(target, { projectPath: f.project });
  assert.equal(original.view.state, 'ready'); assert.equal(reads, 0);
  assert.equal(f.contexts.read(target, { projectPath: f.project, board: true }).boardReady, false);
  ready = true;
  const qualified = f.contexts.read(target, { projectPath: f.project, board: true });
  assert.equal(qualified.boardReady, true); assert.deepEqual(qualified.view, original.view);
  assert.deepEqual(f.contexts.read(target, { projectPath: f.project }), original);
  assert.equal(reads, 2); assert.equal(f.registry.list(f.contextId).teams.length, 2);
});

test('project prepare publishes only the exact original owner child and readonly alias relation', t => {
  const f = projectTeamFixture(t), logical = f.create().record;
  const value = f.prepare(logical, 'TEST-launch');
  const child = f.child(logical), target = f.target(child);
  assert.equal(value.view.state, 'ready');
  assert.equal(value.prepared?.executionHandleId, child.binding.handleId);
  assert.equal(child.projectContext?.logicalHandleId, logical.binding.handleId);
  assert.equal(child.projectContext?.logicalTeamId, logical.teamId);
  assert.equal(child.projectContext?.projectPath, f.project);
  assert.equal(child.contextId, logical.contextId);
  assert.equal(child.projectContextMode, 'shared');
  assert.equal(f.contexts.read(target, {}).view.state, 'redirect');
  assert.throws(() => f.contexts.assertDefinitionAdmission(target), { code: 'forbidden' });
  assert.doesNotThrow(() => f.contexts.assertLaunchAllowed(target));
  assert.equal(f.contexts.readLaunchSource(target, { logicalHandleId: logical.binding.handleId, commandId: 'TEST-launch' }).roster.commandId,
    value.prepared?.rosterCommandId);
});

test('a new folder creates separate history while both registry children retain exact parent', t => {
  const f = projectTeamFixture(t), logical = f.create().record, second = join(f.root, 'TEST-second');
  mkdirSync(second); f.prepare(logical, 'TEST-first'); f.prepare(logical, 'TEST-second', second);
  const a = f.child(logical), b = f.child(logical, second);
  assert.notEqual(a.teamId, b.teamId); assert.notEqual(a.projectContext!.workContextId, b.projectContext!.workContextId);
  assert.equal(f.contexts.read(f.target(logical), {}).histories.length, 2);
  assert.equal(a.projectContext!.logicalTeamId, b.projectContext!.logicalTeamId);
  assert.notEqual(f.teams.get(a.teamId)!.connection.readRoster().members[1]!.memberId,
    f.teams.get(b.teamId)!.connection.readRoster().members[1]!.memberId);
});

test('a team with a history elsewhere points at it from empty and needs_project views', t => {
  const f = projectTeamFixture(t), logical = f.create().record, target = f.target(logical), other = join(f.root, 'TEST-other');
  mkdirSync(other); f.prepare(logical, 'TEST-history');
  const none = f.contexts.read(target, {}).view;
  assert.deepEqual(none, { mode: 'per_project', state: 'needs_project', lastProjectPath: f.project });
  assert.deepEqual(f.contexts.read(target, { projectPath: other }).view, { mode: 'per_project', state: 'empty', otherProjectPath: f.project });
  assert.equal(f.contexts.read(target, { projectPath: f.project }).view.state, 'ready');
});

test('missing folder remains a readonly empty view but cannot admit prepare or a schedule', t => {
  const f = projectTeamFixture(t), logical = f.create().record, missing = join(f.root, 'TEST-missing');
  assert.equal(f.contexts.read(f.target(logical), { projectPath: missing }).view.state, 'empty');
  assert.throws(() => f.prepare(logical, 'TEST-launch', missing), { code: 'invalid' });
  assert.throws(() => f.contexts.read(f.target(logical), { projectPath: missing, scheduleAdmission: true }), { code: 'invalid' });
  assert.equal(f.registry.list(f.contextId).teams.length, 1);
});

test('same prepare command cannot be rebound to another project or launch options', t => {
  const f = projectTeamFixture(t), logical = f.create().record, target = f.target(logical), second = join(f.root, 'TEST-second');
  mkdirSync(second); f.prepare(logical, 'TEST-launch');
  assert.throws(() => f.prepare(logical, 'TEST-launch', second), { code: 'conflict' });
  assert.throws(() => f.contexts.prepare(target, 'TEST-launch', { projectPath: f.project,
    expectedRevision: target.team.connection.readRoster().revision, launchSettings: { skipPermissions: false } }), { code: 'conflict' });
  assert.equal(f.registry.list(f.contextId).teams.length, 2);
});

test('cold original retry restores the same history and preparation receipt without another child', t => {
  const f = projectTeamFixture(t), logical = f.create().record, original = f.prepare(logical, 'TEST-launch');
  const record = f.child(logical); f.close();
  const cold = openProjectTeamFixture(f.root);
  try {
    assert.deepEqual(cold.prepare(logical, 'TEST-launch'), original);
    assert.deepEqual(cold.child(logical), record);
    assert.equal(cold.registry.list(cold.contextId).teams.length, 2);
  } finally { cold.close(); }
});

test('selected live history remains schedulable while a different live history closes admission', t => {
  const f = projectTeamFixture(t), logical = f.create().record, second = join(f.root, 'TEST-second');
  mkdirSync(second); f.prepare(logical, 'TEST-first'); f.prepare(logical, 'TEST-second', second);
  const a = f.child(logical), b = f.child(logical, second);
  f.live.add(a.teamId);
  assert.equal(f.contexts.read(f.target(logical), { projectPath: f.project, scheduleAdmission: true }).view.state, 'ready');
  assert.throws(() => f.contexts.read(f.target(logical), { projectPath: second, scheduleAdmission: true }), { code: 'hold' });
  assert.throws(() => f.contexts.assertLaunchAllowed(f.target(b)), { code: 'hold' });
  f.live.delete(a.teamId); f.live.add(b.teamId);
  assert.throws(() => f.contexts.read(f.target(logical), { projectPath: f.project, scheduleAdmission: true }), { code: 'hold' });
  f.live.delete(b.teamId);
  const lifecycle = f.target(a).team.owner.lifecycleCommands(f.principalId);
  lifecycle.execute({ commandId: 'TEST-trash-selected', operation: 'trash', expectedRevision: lifecycle.view().revision });
  assert.equal(f.contexts.read(f.target(logical), { projectPath: f.project }).view.state, 'ready');
  assert.throws(() => f.contexts.read(f.target(logical), { projectPath: f.project, scheduleAdmission: true }), { code: 'hold' });
});

test('an already captured launch keeps fresh prepare and sibling launch out until its await completes', async t => {
  const f = projectTeamFixture(t), logical = f.create().record; f.prepare(logical, 'TEST-launch');
  let release!: () => void;
  const running = f.contexts.withLaunch(f.target(f.child(logical)), () => new Promise<void>(resolve => { release = resolve; }));
  assert.throws(() => f.prepare(logical, 'TEST-new-launch'), { code: 'hold' });
  await assert.rejects(f.contexts.withLaunch(f.target(f.child(logical)), async () => {}), { code: 'hold' });
  release(); await running;
});

test('lost child roster ACK recovers the original retained child and does not issue its effect again', t => {
  const f = projectTeamFixture(t), logical = f.create().record; f.prepare(logical, 'TEST-initial');
  const child = f.teams.get(f.child(logical).teamId)!, connection = child.connection;
  let writes = 0;
  child.connection = { ...connection, replaceRoster(input) { writes++; connection.replaceRoster(input); throw new Error('TEST lost ACK'); } };
  assert.throws(() => f.prepare(logical, 'TEST-unknown'), /lost ACK/);
  assert.equal(f.prepare(logical, 'TEST-unknown').view.state, 'ready');
  assert.equal(writes, 1);
});

test('original prepare retry must finish review synchronization before claiming ready, including a running replay', t => {
  let fail = true, calls = 0;
  const f = projectTeamFixture(t, { synchronizeHistory() { calls++; if (fail) throw new Error('TEST policy unavailable'); } });
  const logical = f.create().record;
  assert.throws(() => f.prepare(logical, 'TEST-launch'), /policy unavailable/);
  const child = f.child(logical); f.live.add(child.teamId);
  assert.throws(() => f.prepare(logical, 'TEST-launch'), /policy unavailable/);
  fail = false;
  assert.equal(f.prepare(logical, 'TEST-launch').view.state, 'ready');
  assert.equal(calls, 3);
});

test('definition model choices change by original CAS while project permissions and CLI flags remain local', t => {
  const f = projectTeamFixture(t), logical = f.create('TEST-logical', 'per_project',
    { providerId: 'anthropic', model: 'TEST-old', skipPermissions: true, worktree: 'TEST-initial', extraCliArgs: '--TEST-old' }).record;
  const target = f.target(logical), before = target.team.connection.readRoster().revision;
  const input = { projectPath: f.project, expectedRevision: before, launchSettings: {
    providerId: 'codex' as const, model: 'TEST-new', skipPermissions: false, worktree: 'TEST-local', extraCliArgs: null } };
  const prepared = f.contexts.prepare(target, 'TEST-selected', input);
  const root = target.team.connection.readRoster(), child = f.teams.get(f.child(logical).teamId)!.connection.readRoster();
  assert.notEqual(root.revision, before); assert.equal(prepared.prepared?.sourceRevision, root.revision);
  assert.equal(root.savedSettings!.providerId, 'codex'); assert.equal(root.savedSettings!.skipPermissions, true);
  assert.equal(child.savedSettings!.skipPermissions, false); assert.equal(child.savedSettings!.worktree, 'TEST-local');
  assert.equal(child.savedSettings!.extraCliArgs, undefined);
  assert.deepEqual(f.contexts.prepare(target, 'TEST-selected', input), prepared);
  assert.throws(() => f.contexts.prepare(target, 'TEST-selected', { ...input, launchSettings: { ...input.launchSettings, model: 'TEST-other' } }), { code: 'conflict' });
});

test('project launch inherits effort provider from its original source before any first effect', t => {
  for (const providerId of ['codex', 'anthropic'] as const) {
    const f = projectTeamFixture(t), logical = f.create('TEST-effort', 'per_project', { providerId }).record;
    const target = f.target(logical), store = f.stores.get(logical.teamId)!;
    const original = target.team.connection.readRoster();
    const input = { projectPath: f.project, expectedRevision: original.revision, launchSettings: { effort: 'xhigh' as const } };
    if (providerId === 'anthropic') {
      assert.throws(() => f.contexts.prepare(target, 'TEST-effort-original', input), { code: 'invalid' });
      assert.deepEqual(target.team.connection.readRoster(), original);
      assert.equal(store.read('project-context-launch-index.json'), undefined);
      assert.equal(f.registry.list(f.contextId).teams.length, 1);
    } else {
      const prepared = f.contexts.prepare(target, 'TEST-effort-original', input);
      assert.equal(target.team.connection.readRoster().savedSettings!.effort, 'xhigh');
      assert.deepEqual(f.contexts.prepare(target, 'TEST-effort-original', input), prepared);
      assert.throws(() => f.contexts.prepare(target, 'TEST-effort-original', {
        ...input, launchSettings: { effort: 'high' },
      }), { code: 'conflict' });
    }
  }
});

test('later definition projection retains the existing project flags and changed authored source closes old launch', async t => {
  const f = projectTeamFixture(t), logical = f.create('TEST-logical', 'per_project', { skipPermissions: true }).record;
  const target = f.target(logical), original = target.team.connection.readRoster();
  f.contexts.prepare(target, 'TEST-first', { projectPath: f.project, expectedRevision: original.revision,
    launchSettings: { skipPermissions: false, worktree: 'TEST-local' } });
  const child = f.child(logical), roster = target.team.connection.readRoster();
  target.team.connection.replaceRoster({ commandId: 'TEST-authored', expectedRevision: roster.revision,
    members: [{ name: 'alice', role: 'Writer' }], savedSettings: roster.savedSettings });
  assert.throws(() => f.contexts.assertLaunchAllowed(f.target(child)), { code: 'conflict' });
  f.prepare(logical, 'TEST-refresh');
  const after = f.teams.get(child.teamId)!.connection.readRoster();
  assert.equal(after.savedSettings!.skipPermissions, false); assert.equal(after.savedSettings!.worktree, 'TEST-local');
  assert.equal(after.members[1]!.settings.role, 'Writer');
  assert.doesNotThrow(() => f.contexts.assertLaunchAllowed(f.target(child)));
});

test('logical original authority revocation closes an already prepared child launch and readiness transfer', t => {
  const f = projectTeamFixture(t), logical = f.create().record; f.prepare(logical, 'TEST-launch');
  const target = f.target(f.child(logical)), store = f.stores.get(logical.teamId)!;
  store.fenced(() => {
    const state = store.read<OwnerState>('state.json')!;
    state.grants.find(row => row.principalId === f.principalId)!.revoked = true;
    store.write('state.json', state);
  });
  assert.throws(() => f.contexts.assertLaunchAllowed(target));
  assert.throws(() => f.contexts.readLaunchSource(target, { logicalHandleId: logical.binding.handleId, commandId: 'TEST-launch' }));
});

test('definition fanout uses one root command and live authored edits preserve child member identities', async t => {
  const f = projectTeamFixture(t), logical = f.create().record; f.prepare(logical, 'TEST-launch');
  const target = f.target(logical), child = f.child(logical), before = f.teams.get(child.teamId)!.connection.readRoster();
  f.live.add(child.teamId);
  const source = target.team.connection.readRoster();
  const payload = { expectedRevision: source.revision, members: [{ name: 'alice', role: 'Writer' }],
    savedSettings: { ...source.savedSettings!, language: 'ru', prompt: 'TEST new authored' } };
  const response = await f.definitions.execute(target, { teamId: logical.teamId, commandId: 'TEST-edit', method: 'team.roster.replace',
    payload, binding: { ...logical.binding, owner: f.profile.owner }, conversation: { phase: 'capture', remainingMs: 10000 } });
  assert.equal(response?.ok, true);
  const after = f.teams.get(child.teamId)!.connection.readRoster();
  assert.equal(after.members[1]!.memberId, before.members[1]!.memberId);
  assert.equal(after.members[1]!.settings.role, 'Writer'); assert.equal(after.savedSettings!.language, 'ru');
  assert.equal(f.definitions.lookup(target, 'TEST-edit', payload)?.commandId, 'TEST-edit');
});

test('a member model change is refused before the definition is written while a project copy runs', async t => {
  let dispatches = 0;
  const f = projectTeamFixture(t, { async executeLive() { dispatches++; return { ok: false, code: 'hold', outcome: 'unknown' }; } });
  const logical = f.create().record; f.prepare(logical, 'TEST-launch');
  const target = f.target(logical), child = f.child(logical), source = target.team.connection.readRoster();
  const copy = f.teams.get(child.teamId)!.connection.readRoster();
  f.live.add(child.teamId);
  const input = { teamId: logical.teamId, commandId: 'TEST-model', method: 'team.roster.replace' as const,
    payload: { expectedRevision: source.revision, members: [{ name: 'alice', role: 'Researcher', model: 'TEST-new' }] },
    binding: { ...logical.binding, owner: f.profile.owner }, conversation: { phase: 'capture' as const, remainingMs: 10000 } };
  assert.deepEqual(await f.definitions.execute(target, input), { ok: false, code: 'stop-required', outcome: 'rejected' });
  assert.deepEqual(target.team.connection.readRoster(), source);
  assert.deepEqual(f.teams.get(child.teamId)!.connection.readRoster(), copy);
  assert.equal(target.team.connection.lookupRoster('TEST-model') ?? null, null);
  assert.equal(f.definitions.lookup(target, 'TEST-model'), undefined, 'no plan is left behind');
  assert.equal(dispatches, 0);
  f.live.delete(child.teamId);
  await f.definitions.execute(target, input);
  assert.equal(dispatches, 1, 'the same edit is admitted once the copy is stopped');
});

test('adding or removing a teammate is refused before the definition is written while a project copy runs', async t => {
  let dispatches = 0;
  const f = projectTeamFixture(t, { async executeLive() { dispatches++; return { ok: false, code: 'hold', outcome: 'unknown' }; } });
  const logical = f.create().record; f.prepare(logical, 'TEST-launch');
  const target = f.target(logical), child = f.child(logical), source = target.team.connection.readRoster();
  const copy = f.teams.get(child.teamId)!.connection.readRoster();
  f.live.add(child.teamId);
  const edit = (commandId: string, members: { name: string; role: string }[]) => ({ teamId: logical.teamId, commandId,
    method: 'team.roster.replace' as const, payload: { expectedRevision: source.revision, members },
    binding: { ...logical.binding, owner: f.profile.owner }, conversation: { phase: 'capture' as const, remainingMs: 10000 } });
  const added = edit('TEST-add', [{ name: 'alice', role: 'Writer' }, { name: 'carol', role: 'Reviewer' }]);
  const removed = edit('TEST-remove', []);
  for (const input of [added, removed]) {
    assert.deepEqual(await f.definitions.execute(target, input), { ok: false, code: 'stop-required', outcome: 'rejected' });
    assert.equal(f.definitions.lookup(target, input.commandId), undefined, 'no plan is left behind');
    assert.equal(target.team.connection.lookupRoster(input.commandId) ?? null, null, 'the logical roster has no receipt');
  }
  assert.deepEqual(target.team.connection.readRoster(), source);
  assert.deepEqual(f.teams.get(child.teamId)!.connection.readRoster(), copy);
  assert.equal(dispatches, 0);
});

test('a running project copy that takes the change in place gets the add, the removal and a replacement', async t => {
  const dispatched: string[] = [];
  const f = projectTeamFixture(t, { liveMembershipAdmission: () => 'admit', async executeLive(input) {
    dispatched.push(input.commandId); return { ok: false, code: 'hold', outcome: 'unknown' }; } });
  const logical = f.create().record; f.prepare(logical, 'TEST-launch');
  const target = f.target(logical), child = f.child(logical), source = target.team.connection.readRoster();
  f.live.add(child.teamId);
  const edit = (commandId: string, members: { name: string; role: string }[]) => ({ teamId: logical.teamId, commandId,
    method: 'team.roster.replace' as const, payload: { expectedRevision: source.revision, members },
    binding: { ...logical.binding, owner: f.profile.owner }, conversation: { phase: 'capture' as const, remainingMs: 10000 } });
  await f.definitions.execute(target, edit('TEST-add', [{ name: 'alice', role: 'Writer' }, { name: 'carol', role: 'Reviewer' }]));
  assert.equal(dispatched.length, 1, 'the add reaches the running copy');
});

test('a replacement with the same number of teammates is a membership change for a running copy', async t => {
  let dispatches = 0;
  const f = projectTeamFixture(t, { async executeLive() { dispatches++; return { ok: false, code: 'hold', outcome: 'unknown' }; } });
  const logical = f.create().record; f.prepare(logical, 'TEST-launch');
  const target = f.target(logical), child = f.child(logical), source = target.team.connection.readRoster();
  f.live.add(child.teamId);
  const replaced = { teamId: logical.teamId, commandId: 'TEST-replace', method: 'team.roster.replace' as const,
    payload: { expectedRevision: source.revision, members: [{ name: 'carol', role: 'Reviewer' }] },
    binding: { ...logical.binding, owner: f.profile.owner }, conversation: { phase: 'capture' as const, remainingMs: 10000 } };
  assert.deepEqual(await f.definitions.execute(target, replaced), { ok: false, code: 'stop-required', outcome: 'rejected' });
  assert.equal(dispatches, 0);
  assert.equal(f.definitions.lookup(target, 'TEST-replace'), undefined);
});

test('a temporary refusal of a running copy is a plain hold, not a stop, and writes nothing', async t => {
  const f = projectTeamFixture(t, { liveMembershipAdmission: () => 'hold' });
  const logical = f.create().record; f.prepare(logical, 'TEST-launch');
  const target = f.target(logical), child = f.child(logical), source = target.team.connection.readRoster();
  f.live.add(child.teamId);
  const input = { teamId: logical.teamId, commandId: 'TEST-busy', method: 'team.roster.replace' as const,
    payload: { expectedRevision: source.revision, members: [{ name: 'alice', role: 'Writer' }, { name: 'carol', role: 'Reviewer' }] },
    binding: { ...logical.binding, owner: f.profile.owner }, conversation: { phase: 'capture' as const, remainingMs: 10000 } };
  assert.deepEqual(await f.definitions.execute(target, input), { ok: false, code: 'hold', outcome: 'rejected' });
  assert.equal(f.definitions.lookup(target, 'TEST-busy'), undefined);
  assert.deepEqual(target.team.connection.readRoster(), source);
});

for (const outcome of ['published', 'rolled back', 'busy'] as const)
  test(`a running project copy takes a new lead model before its definition: ${outcome}`, async t => {
    const dispatched: string[] = [], other = () => join(f.root, 'TEST-other');
    const rolledBack = { ok: false as const, code: 'lead-restart-rolled-back' as const, outcome: 'rejected' as const };
    let duringRestart: string | undefined;
    const f = projectTeamFixture(t, { liveMembershipAdmission: () => outcome === 'busy' ? 'lead-busy' : 'admit',
      async executeLive(input) {
        const payload = replaceRosterPayloadSchema.parse(input.payload), copy = f.teams.get(input.teamId)!;
        dispatched.push(input.teamId);
        if (!f.live.has(input.teamId)) return { ok: true, value: copy.connection.replaceRoster({ ...payload, commandId: input.commandId }) };
        const roster = copy.connection.readRoster(), intent = payload.memberSettingsRelaunch!;
        assert.equal(intent.expectedTeamSettingsFingerprint, roster.revision, 'the edit names the revision of the copy');
        assert.equal(intent.expectedFingerprint, roster.members.find(row => row.role === 'lead')!.settingsFingerprint);
        assert.equal(payload.savedSettings!.model, 'TEST-next');
        duringRestart = target.team.connection.readRoster().revision;
        if (outcome === 'rolled back') return rolledBack;
        f.live.delete(input.teamId); // The fixture owner saves settings only for a stopped team.
        try { return { ok: true, value: copy.connection.replaceRoster({ ...payload, commandId: input.commandId }) }; }
        finally { f.live.add(input.teamId); }
      } });
    mkdirSync(other(), { recursive: true });
    const logical = f.create().record;
    f.prepare(logical, 'TEST-launch'); f.prepare(logical, 'TEST-launch-other', other());
    const target = f.target(logical), running = f.child(logical), stopped = f.child(logical, other());
    f.live.add(running.teamId);
    const source = target.team.connection.readRoster(), lead = source.members.find(row => row.role === 'lead')!;
    const edit = (commandId: string) => ({ teamId: logical.teamId, commandId, method: 'team.roster.replace' as const,
      payload: { expectedRevision: source.revision, members: [{ name: 'alice', role: 'Researcher' }],
        savedSettings: { ...source.savedSettings!, model: 'TEST-next' },
        memberSettingsRelaunch: { memberName: lead.name, targetKind: 'lead' as const, expectedFingerprint: lead.settingsFingerprint!,
          expectedTeamSettingsFingerprint: source.revision, model: 'TEST-next', effort: null,
          baseline: source.members.map(row => ({ memberName: row.name, expectedFingerprint: row.settingsFingerprint! })) } },
      binding: { ...logical.binding, owner: f.profile.owner }, conversation: { phase: 'capture' as const, remainingMs: 10000 } });
    f.live.add(stopped.teamId);
    if (outcome !== 'busy') assert.deepEqual(await f.definitions.execute(target, edit('TEST-two-running')),
      { ok: false, code: 'stop-required', outcome: 'rejected' }, 'two running copies could end on different models');
    f.live.delete(stopped.teamId);
    assert.deepEqual(dispatched, []);
    const response = await f.definitions.execute(target, edit('TEST-lead'));
    const model = (team: string) => f.teams.get(team)!.connection.readRoster().savedSettings!.model;
    if (outcome === 'published') {
      assert.equal(response?.ok, true, JSON.stringify(response));
      assert.equal(duringRestart, source.revision, 'the definition waits for the running lead');
      assert.deepEqual(dispatched, [running.teamId, stopped.teamId]);
      assert.deepEqual([logical.teamId, running.teamId, stopped.teamId].map(model), ['TEST-next', 'TEST-next', 'TEST-next']);
      return;
    }
    assert.deepEqual(response, outcome === 'busy' ? { ok: false, code: 'lead-busy', outcome: 'rejected' } : rolledBack);
    assert.deepEqual(dispatched, outcome === 'busy' ? [] : [running.teamId]);
    assert.deepEqual(target.team.connection.readRoster(), source);
    assert.deepEqual([running.teamId, stopped.teamId].map(model), [undefined, undefined]);
    f.live.delete(running.teamId);
    assert.equal((await f.definitions.execute(target, edit('TEST-lead-again')))?.ok, true, 'the refusal blocks no later edit');
  });

test('a running project copy restarts only the teammate whose settings were edited, at its own revision', async t => {
  const dispatched: { teamId: string; intent: NonNullable<ReturnType<typeof replaceRosterPayloadSchema.parse>['memberSettingsRelaunch']> }[] = [];
  const f = projectTeamFixture(t, { liveMembershipAdmission: () => 'admit', async executeLive(input) {
    const payload = replaceRosterPayloadSchema.parse(input.payload), copy = f.teams.get(input.teamId)!;
    dispatched.push({ teamId: input.teamId, intent: payload.memberSettingsRelaunch! });
    f.live.delete(input.teamId); // The fixture owner saves settings only for a stopped team.
    try { return { ok: true, value: copy.connection.replaceRoster({ ...payload, commandId: input.commandId }) }; }
    finally { f.live.add(input.teamId); }
  } });
  const logical = f.create().record; f.prepare(logical, 'TEST-launch');
  const target = f.target(logical), child = f.child(logical), source = target.team.connection.readRoster();
  f.live.add(child.teamId);
  const alice = source.members.find(row => row.name === 'alice')!;
  const input = (commandId: string, memberName: string) => ({ teamId: logical.teamId, commandId, method: 'team.roster.replace' as const,
    payload: { expectedRevision: source.revision, members: [{ name: 'alice', role: 'Researcher' }],
      memberSettingsRelaunch: { memberName, targetKind: 'member' as const, expectedFingerprint: alice.settingsFingerprint!,
        expectedTeamSettingsFingerprint: source.revision, model: null, effort: null,
        baseline: source.members.map(row => ({ memberName: row.name, expectedFingerprint: row.settingsFingerprint! })) } },
    binding: { ...logical.binding, owner: f.profile.owner }, conversation: { phase: 'capture' as const, remainingMs: 10000 } });
  await assert.rejects(f.definitions.execute(target, input('TEST-missing', 'nobody')), { code: 'conflict' });
  const stale = input('TEST-stale', 'alice');
  stale.payload.memberSettingsRelaunch.expectedFingerprint = 'f'.repeat(64);
  await assert.rejects(f.definitions.execute(target, stale), { code: 'conflict' });
  const staleBaseline = input('TEST-stale-baseline', 'alice');
  staleBaseline.payload.memberSettingsRelaunch.baseline = staleBaseline.payload.memberSettingsRelaunch.baseline.map(row => ({ ...row, expectedFingerprint: 'f'.repeat(64) }));
  await assert.rejects(f.definitions.execute(target, staleBaseline), { code: 'conflict' });
  assert.equal(dispatched.length, 0, 'a stale intent is refused before any copy is written');
  assert.equal(dispatched.length, 0, 'an edit naming a member the copy lacks is refused before any effect');
  assert.deepEqual(target.team.connection.readRoster(), source);
  const before = f.teams.get(child.teamId)!.connection.readRoster();
  const response = await f.definitions.execute(target, input('TEST-member', 'alice'));
  assert.equal(response?.ok, true, JSON.stringify(response));
  assert.equal(dispatched.length, 1);
  assert.equal(dispatched[0]!.intent.memberName, 'alice');
  assert.equal(dispatched[0]!.intent.targetKind, 'member');
  assert.equal(dispatched[0]!.intent.expectedTeamSettingsFingerprint, before.revision, 'built against the copy revision');
  assert.equal(dispatched[0]!.intent.expectedFingerprint, before.members.find(row => row.name === 'alice')!.settingsFingerprint);
  const copy = f.teams.get(child.teamId)!.connection.readRoster();
  assert.equal(copy.members.find(row => row.name === 'alice')!.settings.role, 'Researcher');
});

test('a running copy that refuses a member edit abandons the plan and leaves the definition as it was', async t => {
  let dispatches = 0;
  const f = projectTeamFixture(t, { liveMembershipAdmission: () => 'admit',
    async executeLive() { dispatches++; return { ok: false, code: 'conflict', outcome: 'rejected' }; } });
  const logical = f.create().record; f.prepare(logical, 'TEST-launch');
  const target = f.target(logical), child = f.child(logical), source = target.team.connection.readRoster();
  f.live.add(child.teamId);
  const alice = source.members.find(row => row.name === 'alice')!;
  const input = { teamId: logical.teamId, commandId: 'TEST-refused', method: 'team.roster.replace' as const,
    payload: { expectedRevision: source.revision, members: [{ name: 'alice', role: 'Researcher' }],
      memberSettingsRelaunch: { memberName: 'alice', targetKind: 'member' as const, expectedFingerprint: alice.settingsFingerprint!,
        expectedTeamSettingsFingerprint: source.revision, model: null, effort: null,
        baseline: source.members.map(row => ({ memberName: row.name, expectedFingerprint: row.settingsFingerprint! })) } },
    binding: { ...logical.binding, owner: f.profile.owner }, conversation: { phase: 'capture' as const, remainingMs: 10000 } };
  const response = await f.definitions.execute(target, input);
  assert.equal(response?.ok, false);
  assert.equal(dispatches, 1);
  assert.deepEqual(target.team.connection.readRoster(), source);
});

test('two running project copies refuse a member restart before any copy or the definition is written', async t => {
  let dispatches = 0;
  const f = projectTeamFixture(t, { liveMembershipAdmission: () => 'admit', async executeLive() { dispatches++; return { ok: false, code: 'hold', outcome: 'unknown' }; } });
  const logical = f.create().record, second = join(f.root, 'TEST-second');
  mkdirSync(second); f.prepare(logical, 'TEST-first'); f.prepare(logical, 'TEST-second', second);
  f.live.add(f.child(logical).teamId); f.live.add(f.child(logical, second).teamId);
  const target = f.target(logical), source = target.team.connection.readRoster();
  const alice = source.members.find(row => row.name === 'alice')!;
  const response = await f.definitions.execute(target, { teamId: logical.teamId, commandId: 'TEST-two-copies', method: 'team.roster.replace' as const,
    payload: { expectedRevision: source.revision, members: [{ name: 'alice', role: 'Researcher' }],
      memberSettingsRelaunch: { memberName: 'alice', targetKind: 'member' as const, expectedFingerprint: alice.settingsFingerprint!,
        expectedTeamSettingsFingerprint: source.revision, model: null, effort: null,
        baseline: source.members.map(row => ({ memberName: row.name, expectedFingerprint: row.settingsFingerprint! })) } },
    binding: { ...logical.binding, owner: f.profile.owner }, conversation: { phase: 'capture' as const, remainingMs: 10000 } });
  assert.deepEqual(response, { ok: false, code: 'stop-required', outcome: 'rejected' });
  assert.equal(dispatches, 0);
  assert.deepEqual(target.team.connection.readRoster(), source);
});

test('a stopped project copy takes an add and a removal without any refusal', async t => {
  const f = projectTeamFixture(t);
  const logical = f.create().record; f.prepare(logical, 'TEST-launch');
  const target = f.target(logical), child = f.child(logical), source = target.team.connection.readRoster();
  const edit = (commandId: string, expectedRevision: string, members: { name: string; role: string }[]) => ({
    teamId: logical.teamId, commandId, method: 'team.roster.replace' as const, payload: { expectedRevision, members },
    binding: { ...logical.binding, owner: f.profile.owner }, conversation: { phase: 'capture' as const, remainingMs: 10000 } });
  const added = await f.definitions.execute(target, edit('TEST-add-stopped', source.revision,
    [{ name: 'alice', role: 'Writer' }, { name: 'carol', role: 'Reviewer' }]));
  assert.equal(added?.ok, true, JSON.stringify(added));
  const next = target.team.connection.readRoster();
  const removed = await f.definitions.execute(target, edit('TEST-remove-stopped', next.revision, [{ name: 'alice', role: 'Writer' }]));
  assert.equal(removed?.ok, true, JSON.stringify(removed));
  assert.ok(!f.teams.get(child.teamId)!.connection.readRoster().members.some(row => row.name === 'carol'));
});

test('a pending original definition journal cannot acknowledge its already committed logical receipt', async t => {
  let dispatches = 0;
  const f = projectTeamFixture(t, { async executeLive() { dispatches++; return { ok: false, code: 'hold', outcome: 'unknown' }; } });
  const logical = f.create().record; f.prepare(logical, 'TEST-launch');
  const child = f.child(logical);
  const target = f.target(logical), source = target.team.connection.readRoster();
  const input = { teamId: logical.teamId, commandId: 'TEST-edit', method: 'team.roster.replace' as const,
    payload: { expectedRevision: source.revision, members: [{ name: 'alice', model: 'TEST-new' }] },
    binding: { ...logical.binding, owner: f.profile.owner }, conversation: { phase: 'capture' as const, remainingMs: 10000 } };
  assert.equal((await f.definitions.execute(target, input))?.ok, false);
  assert.ok(target.team.connection.lookupRoster('TEST-edit'));
  assert.equal(f.definitions.lookup(target, 'TEST-edit', input.payload), null);
  assert.equal((await f.definitions.execute(target, input))?.ok, false);
  assert.equal(dispatches, 1, 'same original cold-style capture cannot dispatch an unknown child again');
  assert.throws(() => f.contexts.assertLaunchAllowed(f.target(child)), { code: 'hold' });
  assert.throws(() => f.contexts.assertProductMutation(f.target(child)), { code: 'hold' });
});

test('source proof cannot be replaced with another logical parent or guessed preparation command', t => {
  const f = projectTeamFixture(t), logical = f.create().record, other = f.create('TEST-other').record;
  f.prepare(logical, 'TEST-launch'); const child = f.target(f.child(logical));
  assert.throws(() => f.contexts.readLaunchSource(child, { logicalHandleId: other.binding.handleId, commandId: 'TEST-launch' }));
  assert.throws(() => f.contexts.readLaunchSource(child, { logicalHandleId: logical.binding.handleId, commandId: 'TEST-other-command' }));
});

test('trash retains readonly project history while new launch, schedule, readiness and delivery remain closed', t => {
  const f = projectTeamFixture(t), logical = f.create().record;
  f.prepare(logical, 'TEST-launch'); const child = f.child(logical), target = f.target(logical);
  const lifecycle = target.team.owner.lifecycleCommands(f.principalId);
  lifecycle.execute({ commandId: 'TEST-trash', operation: 'trash', expectedRevision: lifecycle.view().revision });
  const read = f.contexts.read(target, { projectPath: f.project });
  assert.equal(read.view.state, 'ready'); assert.equal(read.histories.length, 1);
  assert.throws(() => f.contexts.assertLaunchAllowed(f.target(child)), { code: 'hold' });
  assert.throws(() => f.contexts.assertProductMutation(f.target(child)), { code: 'hold' });
  assert.throws(() => f.prepare(logical, 'TEST-later'), { code: 'hold' });
  assert.throws(() => f.contexts.read(target, { projectPath: f.project, scheduleAdmission: true }), { code: 'hold' });
  assert.throws(() => f.contexts.readLaunchSource(f.target(child), { logicalHandleId: logical.binding.handleId, commandId: 'TEST-launch' }), { code: 'hold' });
  const other = f.create('TEST-other', 'shared').record;
  assert.throws(() => f.contexts.assertCrossTeamPair(f.target(child).team, f.target(other).team), { code: 'hold' });
});

test('a physical project history may read its original roster receipt but never author another replacement', async t => {
  const f = projectTeamFixture(t), logical = f.create().record;
  const prepared = f.prepare(logical, 'TEST-launch'), child = f.child(logical), target = f.target(child);
  const source = f.contexts.readLaunchSource(target, { logicalHandleId: logical.binding.handleId, commandId: 'TEST-launch' });
  const input = { teamId: child.teamId, commandId: prepared.prepared!.rosterCommandId, method: 'team.roster.lookup' as const,
    payload: { expected: source.roster.expected }, binding: { ...child.binding, owner: f.profile.owner }, conversation: { phase: 'read' as const } };
  assert.equal(await f.definitions.execute(target, input), undefined, 'original child ledger retains the read');
  assert.ok(target.team.connection.lookupRoster(input.commandId, source.roster.expected));
  await assert.rejects(f.definitions.execute(target, { ...input, method: 'team.roster.replace', payload: source.roster.expected,
    conversation: { phase: 'capture', remainingMs: 10000 } }), { code: 'forbidden' });
});

test('retained exact histories stay readable when saved parent mode is shared, without granting fresh child launch', t => {
  const f = projectTeamFixture(t), logical = f.create().record;
  f.prepare(logical, 'TEST-launch'); const child = f.child(logical), target = f.target(logical);
  const source = target.team.connection.readRoster();
  target.team.connection.replaceRoster({ commandId: 'TEST-saved-shared', expectedRevision: source.revision,
    members: source.members.filter(row => row.role !== 'lead').map(row => ({ name: row.name, ...row.settings })),
    savedSettings: { ...source.savedSettings!, projectContextMode: 'shared' } });
  const read = f.contexts.read(target, {});
  assert.equal(read.view.mode, 'shared'); assert.equal(read.histories.length, 1);
  assert.equal(f.contexts.read(f.target(child), {}).view.state, 'redirect');
  assert.throws(() => f.contexts.assertLaunchAllowed(f.target(child)), { code: 'forbidden' });
  assert.throws(() => f.contexts.assertProductMutation(f.target(child)), { code: 'forbidden' });
  f.live.add(child.teamId);
  assert.throws(() => f.contexts.assertLaunchAllowed(target), { code: 'hold' });
});

test('a logical lead carrying its own row settings, as an imported legacy team does, does not close the project copy launch', t => {
  const f = projectTeamFixture(t), logical = f.create().record;
  f.prepare(logical, 'TEST-launch');
  const child = f.child(logical), logicalTeam = f.target(logical).team, read = logicalTeam.connection.readRoster.bind(logicalTeam.connection);
  assert.doesNotThrow(() => f.contexts.assertLaunchAllowed(f.target(child)));
  const connection = Object.fromEntries(Object.entries(logicalTeam.connection).map(([key, value]) =>
    [key, typeof value === 'function' ? value.bind(logicalTeam.connection) : value])) as typeof logicalTeam.connection;
  logicalTeam.connection = {
    ...connection,
    readRoster() {
      const roster = read();
      return { ...roster, members: roster.members.map(row => row.role === 'lead' ? { ...row, settings: { model: 'TEST-lead-model' } } : row) };
    },
  };
  assert.doesNotThrow(() => f.contexts.assertLaunchAllowed(f.target(child)));
});
