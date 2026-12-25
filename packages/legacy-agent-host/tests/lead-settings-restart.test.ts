import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { RuntimeOwner } from '../dist/runtime/RuntimeOwner.js';
import { TeamRosterTransitions } from '../dist/team/TeamRosterTransitions.js';
import { TeamLaunchOwner } from '../dist/team-launch/TeamLaunchOwner.js';
import type { GoalSession } from './fixtures/autonomous-goal-host.ts';
import { eventually, goalHost, success } from './fixtures/autonomous-goal-host.ts';
import { leadOwners, leadRuntimeEdit } from './fixtures/lead-owners.ts';

interface Attempt { memberId: string; binding: { generation: string }; attempt: { status: string } }
interface Launch { launchId: string; rosterRevision: string; members: Attempt[] }
interface Roster { revision: string; savedSettings: { model?: string }; members: { name: string; role: string; settings: object }[] }
interface Refusal { ok: boolean; code?: string; outcome?: string }
interface Checkpoints { status: string; sourceGeneration: string; checkpoints: { reference: string }[] }

/** A captured, running team whose lead already had one turn; only the provider boundary is controlled. */
async function liveTeam(t: TestContext, provider: 'claude' | 'codex' = 'claude') {
  const owners = leadOwners(t);
  let opened: ((session: GoalSession, model: string) => void) | undefined;
  const f = await goalHost(t, { provider, timeoutMs: 30000, savedSettings: true, beforeOpened(context, session) {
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
    model: () => f.contexts.get('lead')!.profile.model,
    onLeadOpened: (callback: typeof opened) => { opened = callback; } };
}
const unready = (session: GoalSession) => { session.checkReadiness = async () => ({ ok: false, code: 'provider-failure' }); };

for (const provider of ['claude', 'codex'] as const)
  test(`a new ${provider} lead model restarts only the lead and keeps its conversation and messages`, async (t) => {
    const h = await liveTeam(t, provider), { f } = h;
    const busy = h.edit();
    assert.deepEqual(await busy.change(), { ok: false, code: 'lead-busy', outcome: 'rejected' });
    await h.finish();
    const before = await h.roster(), worker = f.session('worker'), workerGeneration = await h.generation('worker-id');
    const generation = await h.generation('lead-id');
    let during: Promise<unknown> | undefined;
    h.onLeadOpened(() => { during ??= h.send('TEST during the change'); });
    const edit = h.edit();
    const [changed, repeated] = await Promise.all([edit.change(), edit.lookup()]);
    assert.equal(changed.ok, true, JSON.stringify(changed));
    assert.equal(repeated.ok, false, 'an unfinished change is not reported as saved');
    success(await during);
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
    assert.equal((await h.edit('TEST-third-model').change()).ok, true, 'the next change starts from this one');
    assert.equal(h.model(), 'TEST-third-model');
    assert.equal(f.opens(), 4);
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
  assert.equal((await h.edit('TEST-other-model').change()).ok, true, 'a later change still works');
});

test("a user's Stop during the change is final", async (t) => {
  const h = await liveTeam(t), { f } = h;
  await h.finish();
  const before = await h.roster();
  h.onLeadOpened((session) => {
    unready(session);
    const { generation } = h.owners.lead().binding;
    setTimeout(() => void f.rpc('runtime.stop', { memberId: 'lead-id', expectedGeneration: generation }), 0);
    session.checkReadiness = async () => { await new Promise((resolve) => setTimeout(resolve, 500)); return { ok: false, code: 'provider-failure' }; };
  });
  assert.equal((await h.edit().change()).ok, false);
  assert.equal(f.opens(), 3, 'the lead is not opened again');
  assert.deepEqual(await h.roster(), before);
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
      expectedGeneration: available.sourceGeneration }, 'TEST-resume'));
    assert.equal(h.model(), published ? 'TEST-next-model' : 'TEST-controlled-model');
    success(await h.send('TEST after the resume'));
    await eventually(() => f.session().submits.length === 1, 'the resumed lead works');
  });
