import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { RuntimeOwner } from '../dist/runtime/RuntimeOwner.js';
import { TeamRosterTransitions } from '../dist/team/TeamRosterTransitions.js';
import { TeamLaunchOwner } from '../dist/team-launch/TeamLaunchOwner.js';
import { createFilesystemTeamOwner } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { TeamOwnerError } from '../dist/team/contracts.js';
import { HostProjectDefinitionEdits } from '../dist/team-project-context/HostProjectDefinitionEdits.js';
import type { HostedTeam } from '../dist/composition/MemberEntry.js';
import type { TeamSavedSettings } from '../dist/team/rosterContracts.js';
import type { GoalSession } from './fixtures/autonomous-goal-host.ts';
import { eventually, goalHost, success } from './fixtures/autonomous-goal-host.ts';
import { leadOwners, leadRuntimeEdit } from './fixtures/lead-owners.ts';

interface Attempt { memberId: string; binding: { generation: string }; attempt: { status: string } }
interface Launch { launchId: string; rosterRevision: string; members: Attempt[] }
interface Roster { revision: string; savedSettings: { model?: string }; members: { name: string; role: string; settings: object }[] }
interface Refusal { ok: boolean; code?: string; outcome?: string }
interface Checkpoints { status: string; sourceGeneration: string; checkpoints: { reference: string }[] }

/** A captured, running team whose lead already had one turn; only the provider boundary is controlled. */
async function liveTeam(t: TestContext, savedSettings: true | Partial<TeamSavedSettings> = true) {
  const owners = leadOwners(t);
  let opened: ((session: GoalSession, model: string) => void) | undefined;
  const f = await goalHost(t, { provider: 'claude', timeoutMs: 30000, savedSettings, beforeOpened(context, session) {
    session.checkpoint = () => ({ ok: true, value: { history: ['TEST before the change'] } });
    if (context.request.checkpointRef) opened?.(session, context.profile.model);
  } });
  const roster = async () => success<Roster>(await f.rpc('team.roster.read', {}));
  const saved = await roster();
  success(await f.rpc('team.roster.replace', { expectedRevision: saved.revision, members: saved.members
    .filter((row) => row.role !== 'lead').map((row) => ({ name: row.name, ...row.settings })) }, 'TEST-roster'));
  success(await f.rpc('team.launch.capture', { rosterCommandId: 'TEST-roster' }, 'TEST-capture', undefined, 30000));
  const launch = async () => success<Launch>(await f.rpc('team.launch.read', {}));
  const first = await launch();
  success(await f.rpc('team.launch.start', { launchId: first.launchId, rosterRevision: first.rosterRevision }, 'TEST-start'));
  await eventually(() => f.opens() === 2 && f.session().ready && f.session('worker').ready, 'the team is ready', 30000);
  const send = async (text: string) => f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead', text } });
  const settled = () => eventually(() => owners.runtime().readSession(owners.lead().binding).record!.inputs
    .every((input) => input.phase === 'terminal'), 'the turn settles');
  success(await send('TEST before the change'));
  await eventually(() => f.session().submits.length === 1, 'the first message is delivered');
  success(await f.rpc('runtime.read', { memberId: 'lead-id' }));
  const generation = async (id: string) => (await launch()).members.find((row) => row.memberId === id)!.binding.generation;
  let sequence = 0;
  const edit = (model = 'TEST-next-model') => {
    const { commandId: _id, ...payload } = leadRuntimeEdit(owners.lead().team, '', { model, effort: 'high' });
    const id = `TEST-lead-edit-${++sequence}`;
    return {
      change: async () => await f.rpc('team.roster.replace', payload, id, { phase: 'capture', remainingMs: 100000 }, 60000) as Refusal,
      lookup: async () => await f.rpc('team.roster.lookup', { expected: payload }, id, { phase: 'read' }) as Refusal,
    };
  };
  return { f, owners, roster, launch, generation, send, settled, edit, finish: async () => { f.session().finish(0); await settled(); },
    admission: (model = 'TEST-next-model') => {
      const { commandId: _id, ...payload } = leadRuntimeEdit(owners.lead().team, '', { model, effort: 'high' });
      return owners.admission(payload);
    },
    model: () => f.contexts.get('lead')!.profile.model,
    onLeadOpened: (callback: typeof opened) => { opened = callback; } };
}
const unready = (session: GoalSession) => { session.checkReadiness = async () => ({ ok: false, code: 'provider-failure' }); };

test('a new lead model restarts only the lead and keeps its conversation and messages', async (t) => {
  const h = await liveTeam(t), { f } = h;
  const busy = h.edit();
  assert.equal(h.admission(), 'lead-busy');
  assert.deepEqual(await busy.change(), { ok: false, code: 'lead-busy', outcome: 'rejected' });
  await h.finish();
  assert.equal(h.admission(), 'admit');
  const before = await h.roster(), worker = f.session('worker'), workerGeneration = await h.generation('worker-id');
  const generation = await h.generation('lead-id');
  const original = f.session(), capture = RuntimeOwner.prototype.captureCheckpoint;
  const paused = t.mock.method(RuntimeOwner.prototype, 'captureCheckpoint', async function (
    this: RuntimeOwner, ...args: Parameters<typeof capture>) {
    // The Host keeps delivering and settling meanwhile; neither may reach the lead or end its change.
    success(await h.send('TEST during the change'));
    for (const memberId of ['lead-id', 'worker-id']) await f.rpc('runtime.dispatch', { memberId });
    assert.equal(h.admission('TEST-other-model'), 'hold', 'one change at a time');
    assert.equal(original.submits.length, 1, 'the lead takes no input before its checkpoint');
    return capture.apply(this, args);
  });
  const edit = h.edit();
  const [changed, repeated] = await Promise.all([edit.change(), edit.lookup()]);
  assert.equal(changed.ok, true, JSON.stringify(changed));
  assert.equal(repeated.ok, false, 'an unfinished change is not reported as saved');
  paused.mock.restore();
  assert.equal(h.model(), 'TEST-next-model');
  assert.deepEqual(f.restored, [{ history: ['TEST before the change'] }]);
  const after = await h.roster();
  assert.equal(after.savedSettings.model, 'TEST-next-model');
  assert.notEqual(after.revision, before.revision);
  assert.deepEqual(await edit.lookup().then(({ ok }) => ok), true);
  assert.notEqual(await h.generation('lead-id'), generation);
  assert.equal(f.session('worker'), worker);
  assert.equal(worker.ready, true);
  assert.equal(await h.generation('worker-id'), workerGeneration);
  await eventually(() => f.session().submits.length === 1, 'the message sent during the change arrives once');
  assert.match(f.session().submits[0]!.content, /TEST during the change/);
  await h.finish();
  const next = await h.edit('TEST-third-model').change();
  assert.equal(next.ok, true, `the next change starts from this one: ${JSON.stringify(next)}`);
  assert.equal(h.model(), 'TEST-third-model');
  assert.equal(f.opens(), 4);
});

for (const outcome of ['busy', 'restarted'] as const)
  test(`a message queued just before the pause is delivered once: the lead is ${outcome}`, async (t) => {
    const h = await liveTeam(t), { f } = h;
    await h.finish();
    const original = f.session(), { readSession, captureCheckpoint } = RuntimeOwner.prototype;
    success(await h.send('TEST running message'));
    await eventually(() => original.submits.length === 2, 'the running message is delivered');
    success(await h.send('TEST queued message'));
    const queued = () => h.owners.runtime().readSession(h.owners.lead().binding).record!.inputs.at(-1)!;
    await eventually(() => queued().intent.content.includes('TEST queued message'), 'the next message is queued');
    // Both arrived after the lead was seen idle and before its pause.
    let idle = true;
    t.mock.method(RuntimeOwner.prototype, 'readSession', function (this: RuntimeOwner, ...args: Parameters<typeof readSession>) {
      const observed = readSession.apply(this, args);
      return idle && observed.record ? { ...observed, record: { ...observed.record, inputs: [] } } : observed;
    });
    t.mock.method(RuntimeOwner.prototype, 'captureCheckpoint', async function (
      this: RuntimeOwner, ...args: Parameters<typeof captureCheckpoint>) {
      idle = false;
      if (outcome === 'restarted') {
        original.finish(1);
        await eventually(() => readSession.call(this, args[0].binding).record!.inputs[1]!.phase === 'terminal', 'the turn ends');
      }
      for (let pass = 0; pass < 3; pass++) await f.rpc('runtime.dispatch', { memberId: 'lead-id' });
      assert.equal(queued().phase, 'admitted', 'the queued message waits for the result');
      return captureCheckpoint.apply(this, args);
    });
    const changed = await h.edit().change();
    if (outcome === 'busy') {
      assert.deepEqual(changed, { ok: false, code: 'lead-busy', outcome: 'rejected' });
      original.finish(1);
    } else assert.equal(changed.ok, true, JSON.stringify(changed));
    const received = () => f.session().submits.filter((input) => input.content.includes('TEST queued message'));
    await eventually(() => received().length === 1, 'the queued message is delivered');
    assert.equal(f.session() === original, outcome === 'busy');
  });

test('a per-project definition restarts the lead of its running copy while a message still waits for delivery', async (t) => {
  const h = await liveTeam(t, { projectContextMode: 'shared' }), { f } = h;
  await h.finish();
  const copy = h.owners.lead().team, coordinator = h.owners.coordinator(), source = copy.connection.readRoster();
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-lead-definition-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const binding = { ...copy.definition.binding, teamId: 'TEST-logical', teamName: 'test-logical' };
  const scope = { ...copy.definition.scope, teamId: binding.teamId };
  const store = new TeamOwnerStore(root, binding.teamName), principalId = 'human';
  const members = copy.definition.members.map(({ memberId, name, role }) => ({ memberId, name, role }));
  const owner = createFilesystemTeamOwner({ root, store, binding, members,
    savedSettings: { ...source.savedSettings!, projectContextMode: 'per_project' },
    grants: [{ principalId, memberName: 'user', permissions: ['read', 'task.write', 'message.write', 'admin'] }] });
  const logical = { definition: { ...copy.definition, binding, scope, members }, owner,
    connection: owner.connect(principalId), operatorPrincipalId: principalId } as HostedTeam;
  const record = (team: HostedTeam, handleId: string) => ({ contextId: scope.projectId, teamId: team.definition.binding.teamId,
    teamName: team.definition.binding.teamName, members: [], binding: { schemaVersion: 1 as const, handleId, scope: team.definition.scope } });
  const catalog = { held: [], teams: [record(logical, 'TEST-logical-handle'), { ...record(copy, 'TEST-goal-handle'),
    projectContext: { logicalTeamId: binding.teamId, logicalHandleId: 'TEST-logical-handle', projectPath: f.workspace,
      workContextId: 'TEST-work-context', projectKey: 'a'.repeat(64) } }] };
  const definitions = new HostProjectDefinitionEdits({ principalId, registry: () => ({ list: () => catalog }) as never,
    teams: new Map([[binding.teamId, logical], [copy.definition.binding.teamId, copy]]),
    stores: new Map([[binding.teamId, store], [copy.definition.binding.teamId, f.teamStore]]),
    assertCurrent: () => {}, assertNotLaunching: () => {},
    assertStopped(team) { if (team === copy) throw new TeamOwnerError('hold'); },
    liveMembershipAdmission: (...args) => coordinator.operations.liveRosterAdmission(...args),
    executeLive: (input) => coordinator.executeLiveRoster(input) });
  const { admitDelivery } = RuntimeOwner.prototype;
  const delivery = t.mock.method(RuntimeOwner.prototype, 'admitDelivery', async function (
    this: RuntimeOwner, ...args: Parameters<typeof admitDelivery>) {
    if (args[0].binding.memberId === 'worker-id') throw new Error('TEST delivery waits');
    return admitDelivery.apply(this, args);
  });
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'worker', text: 'TEST waiting message' } }));
  const { commandId: _id, ...payload } = leadRuntimeEdit(logical, '', { model: 'TEST-next-model', effort: 'high' });
  const response = await definitions.execute({ team: logical, handleId: 'TEST-logical-handle' }, { teamId: binding.teamId,
    commandId: 'TEST-definition-lead', method: 'team.roster.replace', payload,
    binding: { schemaVersion: 1, handleId: 'TEST-logical-handle', owner: f.selected.owner, scope },
    conversation: { phase: 'capture', remainingMs: 100000 } });
  assert.equal(response?.ok, true, JSON.stringify(response));
  assert.equal(h.model(), 'TEST-next-model');
  assert.equal(f.opens(), 3, 'only the lead restarted');
  for (const team of [logical, copy]) assert.equal(team.connection.readRoster().savedSettings!.model, 'TEST-next-model');
  delivery.mock.restore();
  await f.rpc('runtime.dispatch', { memberId: 'worker-id' });
  await eventually(() => f.session('worker').submits.length === 1, 'the waiting message arrives');
});

test('a lead which cannot start on the new model returns to its earlier settings with its messages', async (t) => {
  const h = await liveTeam(t), { f } = h;
  await h.finish();
  const before = await h.roster();
  let during: Promise<unknown> | undefined;
  h.onLeadOpened((session, model) => {
    if (model !== 'TEST-next-model') return;
    unready(session);
    during = h.send('TEST during the change');
  });
  const edit = h.edit(), rolledBack = { ok: false, code: 'lead-restart-rolled-back', outcome: 'rejected' };
  assert.deepEqual(await edit.change(), rolledBack);
  assert.deepEqual(await edit.lookup(), rolledBack);
  success(await during);
  assert.deepEqual(await h.roster(), before);
  assert.equal(h.model(), 'TEST-controlled-model');
  assert.equal(f.opens(), 4);
  await eventually(() => f.session().submits.length === 1, 'the message follows the lead back');
  await h.finish();
  const later = await h.edit('TEST-other-model').change();
  assert.equal(later.ok, true, `a later change still works: ${JSON.stringify(later)}`);
});

/** The user's Stop reaches the Host inside each window; none of them may leave or open a running lead. */
for (const window of ['closing the old lead', 'after the old lead closed', 'opening the change', 'closing the failed change',
  'opening the return', 'waiting for the return, with the failed generation'] as const)
  test(`a user's Stop while ${window} is final`, async (t) => {
    const h = await liveTeam(t), { f } = h;
    await h.finish();
    const before = await h.roster(), stops: Promise<unknown>[] = [], generations: string[] = [];
    const stop = (generation: string) => {
      const pending = f.rpc('runtime.stop', { memberId: 'lead-id', expectedGeneration: generation }, undefined, undefined, 30000);
      stops.push(pending);
      return pending;
    };
    h.onLeadOpened((session) => {
      generations.push(h.owners.lead().binding.generation);
      const returning = generations.length === 2;
      if (!returning) unready(session); // The return itself would succeed.
      if (window === 'opening the change' && !returning || window === 'opening the return' && returning) void stop(generations.at(-1)!);
      if (window === 'waiting for the return, with the failed generation' && returning) {
        const check = session.checkReadiness.bind(session);
        session.checkReadiness = async () => { if (!stops.length) await stop(generations[0]!); return check(); };
      }
    });
    const close = RuntimeOwner.prototype.stopSession;
    let closes = 0;
    t.mock.method(RuntimeOwner.prototype, 'stopSession', async function (this: RuntimeOwner, ...args: Parameters<typeof close>) {
      const closing = close.apply(this, args);
      if (args[2] !== undefined) return closing; // The user's own Stop.
      closes += 1;
      if (window === (closes === 1 ? 'closing the old lead' : 'closing the failed change')) await stop(args[0].generation);
      const result = await closing;
      if (closes === 1 && window === 'after the old lead closed') await stop(args[0].generation);
      return result;
    });
    const changed = await h.edit().change();
    assert.equal(stops.length, 1, 'the Stop was sent in its window');
    await Promise.all(stops);
    assert.deepEqual(changed, { ok: false, code: 'lead-restart-rolled-back', outcome: 'rejected' });
    assert.equal(f.opens() - 2, { 'closing the old lead': 0, 'after the old lead closed': 0, 'opening the change': 1,
      'closing the failed change': 1, 'opening the return': 2, 'waiting for the return, with the failed generation': 2 }[window]);
    const { attached, record } = h.owners.runtime().readCapturedSession(h.owners.lead().binding);
    assert.equal(attached, false);
    assert.ok(!record || record.phase === 'closed' && record.custody === 'released', JSON.stringify(record));
    assert.deepEqual(await h.roster(), before);
  });

test('a change needs room in the launch history for itself and its return', async (t) => {
  const h = await liveTeam(t);
  await h.finish();
  const original = TeamLaunchOwner.prototype.liveMembership;
  type Membership = ReturnType<typeof original>;
  let padding = 0;
  t.mock.method(TeamLaunchOwner.prototype, 'liveMembership', function (this: TeamLaunchOwner, ...args: Parameters<typeof original>) {
    const membership = original.apply(this, args);
    return { ...membership, assertAdmission: (intent: Parameters<Membership['assertAdmission']>[0]) =>
      membership.assertAdmission({ ...intent, transitions: (intent.transitions ?? 1) + padding }) };
  });
  while (h.admission() === 'admit') padding += 1;
  assert.ok(padding > 1);
  assert.equal(h.admission(), 'stop-required', 'one free place is not enough');
  assert.deepEqual(await h.edit().change(), { ok: false, code: 'stop-required', outcome: 'rejected' });
  assert.equal(h.f.opens(), 2);
  padding -= 1;
  assert.equal(h.admission(), 'admit', 'two free places are');
  const lead = h.owners.lead(), launch = h.owners.launch();
  const admit = (transitions: number) => launch.liveMembership((read) => read()).assertAdmission({ launchId: lead.binding.runId,
    cutoff: Date.now() + 100000, kind: 'update', memberId: 'lead-id', transitions });
  admit(2);
  assert.throws(() => admit(3), /./);
});

/** Every settlement fails like the Host that ended at this step; the next Host sees only durable facts. */
for (const step of ['intent', 'stop', 'failed change', 'ready change'] as const)
  test(`a new Host finishes a lead change interrupted after its ${step}`, async (t) => {
    const h = await liveTeam(t), { f } = h;
    await h.finish();
    const lost = () => { throw new Error('TEST Host ended'); };
    const mocks: { mock: { restore(): void } }[] = [t.mock.method(TeamRosterTransitions.prototype, 'rejectLeadRuntime', lost),
      t.mock.method(TeamRosterTransitions.prototype, 'publishLeadRuntime', lost)];
    if (step === 'intent') mocks.push(t.mock.method(RuntimeOwner.prototype, 'captureCheckpoint', lost));
    if (step === 'failed change') h.onLeadOpened(unready);
    if (step === 'stop' || step === 'failed change') {
      const select = TeamLaunchOwner.prototype.selectRestore;
      let allowed = step === 'stop' ? 0 : 1;
      mocks.push(t.mock.method(TeamLaunchOwner.prototype, 'selectRestore', function (
        this: TeamLaunchOwner, ...args: Parameters<typeof select>) {
        return allowed-- > 0 ? select.apply(this, args) : lost();
      }));
    }
    const edit = h.edit();
    assert.deepEqual(await edit.change(), { ok: false, code: 'hold', outcome: 'unknown' });
    assert.equal((await edit.lookup()).outcome, 'unknown');
    await f.restart();
    for (const mock of mocks) mock.mock.restore();
    h.onLeadOpened(undefined);
    const published = step === 'ready change', opens = f.opens();
    let outcome = await edit.lookup();
    for (const end = Date.now() + 10000; outcome.outcome === 'unknown' && Date.now() < end;) {
      await f.rpc('runtime.dispatch', { memberId: 'worker-id' });
      outcome = await edit.lookup();
    }
    assert.equal(outcome.ok, published, JSON.stringify(outcome));
    assert.equal(f.opens(), opens, 'a settlement never opens a session');
    assert.equal((await h.roster()).savedSettings.model, published ? 'TEST-next-model' : undefined);
    const available = success<Checkpoints>(await f.rpc('runtime.checkpoints.read',
      { memberId: 'lead-id', expectedGeneration: await h.generation('lead-id') }));
    assert.equal(available.status, 'owner-eligible', JSON.stringify(available));
    success(await f.rpc('runtime.restore', { memberId: 'lead-id', reference: available.checkpoints.at(-1)!.reference,
      expectedGeneration: available.sourceGeneration }, 'TEST-resume', undefined, 30000));
    assert.equal(h.model(), published ? 'TEST-next-model' : 'TEST-controlled-model');
    success(await h.send('TEST after the resume'));
    await eventually(() => f.session().submits.length === 1, 'the resumed lead works');
  });
