import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { createFilesystemTeamOwner } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { deliveryFingerprint } from '../dist/runtime/identity.js';
import { teamCommandPath } from '../dist/team/commandEntries.js';
import { teamCommandFingerprint } from '../dist/team/teamCommandFingerprint.js';
import { DeliveryRecovery } from '../dist/team/DeliveryRecovery.js';
import type { CommandReceipt, DeliveryAdmission, DeliveryIntent, TeamRuntimeDeliveryPort } from '../dist/team/contracts.js';

const location = 'outbox/TEST-input.json';

/** An input the first generation accepted; its member already runs the second one. */
function fixture(t: TestContext, oldPhase: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-delivery-transfer-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new TeamOwnerStore(root, 'TEST-team');
  const binding = { backendId: 'TEST-owner', teamId: 'TEST-team-id', teamName: 'TEST-team', runId: 'TEST-run',
    memberId: 'bob', generation: 'first' };
  const receipt = (generation: string, phase: string) => ({ schemaVersion: 1, inputId: 'TEST-input',
    binding: { ...binding, generation }, fingerprint: generation, operationRef: 'TEST-operation-' + generation, phase });
  const intent: DeliveryIntent = { schemaVersion: 1, binding, commandId: 'TEST-message', principalId: 'user',
    authorityRevision: 1, messageId: 'TEST-inbox', deliveryId: 'TEST-input', inputId: 'TEST-input',
    content: 'original exact message', phase: 'admitted', runtimeReceipt: receipt('first', 'admitted') };
  store.fenced(() => store.write(location, intent));
  const calls = { lookups: 0, unconfirmed: 0, admitted: [] as string[] };
  const inputs = new Map([['first', oldPhase]]);
  const answer = (generation: string): DeliveryAdmission => {
    const phase = inputs.get(generation);
    if (!phase) return { inputId: 'TEST-input', outcome: 'not_admitted' };
    return { inputId: 'TEST-input', outcome: ['cancelled', 'rejected'].includes(phase) ? 'not_admitted' : 'admitted',
      receipt: receipt(generation, phase) };
  };
  const state = { generation: 'second', ready: true };
  const runtime: TeamRuntimeDeliveryPort = {
    fingerprintDelivery: (raw) => raw.binding.generation,
    acceptsDelivery: () => state.ready,
    async lookupDelivery(raw) { calls.lookups++; return answer(raw.binding.generation); },
    async admitDelivery(raw) {
      if (!inputs.has(raw.binding.generation)) {
        inputs.set(raw.binding.generation, 'admitted'); calls.admitted.push(raw.binding.generation);
      }
      return answer(raw.binding.generation);
    },
  };
  const open = () => new DeliveryRecovery(store, (raw) => raw.binding.generation === state.generation, () => {}, {
    current: () => [{ ...binding, generation: state.generation }],
    transferred: (raw) => {
      const { runtimeReceipt: _receipt, ...original } = raw;
      return { ...original, phase: 'pending', binding: { ...binding, generation: state.generation },
        transferredFrom: raw.transferredFrom ?? raw.binding };
    },
    unconfirmed: () => { calls.unconfirmed++; },
  });
  return { store, intent, calls, inputs, state, runtime, open,
    saved: () => store.fenced(() => store.read<DeliveryIntent>(location)!) };
}

test('unsent input survives a failure on either side of its transfer and is admitted exactly once', async t => {
  const f = fixture(t, 'cancelled');
  f.state.ready = false;
  await f.open().resume(f.runtime);
  assert.deepEqual(f.saved(), f.intent, 'nothing moves before the new generation is ready');
  f.state.ready = true;
  const write = t.mock.method(f.store, 'write', () => { throw new Error('TEST disk failure'); });
  await f.open().resume(f.runtime);
  write.mock.restore();
  assert.deepEqual(f.saved(), f.intent, 'a failed transfer keeps the original entry');
  assert.deepEqual(f.calls.admitted, []);

  const admit = f.runtime.admitDelivery;
  f.runtime.admitDelivery = async (raw) => { await admit(raw); throw new Error('TEST lost admission reply'); };
  await f.open().resume(f.runtime);
  assert.equal(f.saved().phase, 'pending');
  f.runtime.admitDelivery = admit;
  await f.open().resume(f.runtime);
  await f.open().resume(f.runtime);
  const saved = f.saved();
  assert.deepEqual(f.calls.admitted, ['second']);
  assert.equal(saved.phase, 'admitted'); assert.equal(saved.binding.generation, 'second');
  assert.deepEqual(saved.transferredFrom, f.intent.binding);
  assert.deepEqual([saved.messageId, saved.deliveryId, saved.content],
    [f.intent.messageId, f.intent.deliveryId, f.intent.content]);

  // A second replacement keeps the binding its command receipt captured.
  f.inputs.set('second', 'cancelled'); f.state.generation = 'third';
  await f.open().resume(f.runtime);
  assert.deepEqual(f.calls.admitted, ['second', 'third']);
  assert.deepEqual(f.saved().transferredFrom, f.intent.binding);
});

test('input that never reached the replaced generation is admitted once by the new one', async t => {
  const f = fixture(t, 'cancelled');
  f.inputs.delete('first');
  const { runtimeReceipt: _receipt, ...pending } = f.intent;
  f.store.fenced(() => f.store.write(location, { ...pending, phase: 'pending' }));
  await f.open().resume(f.runtime);
  await f.open().resume(f.runtime);
  assert.deepEqual(f.calls.admitted, ['second']);
  assert.equal(f.saved().phase, 'admitted');
});

test('sent or uncertain input of a replaced generation is never repeated', async t => {
  for (const phase of ['admitted', 'claimed', 'consumed', 'unknown', 'terminal', 'rejected']) {
    const f = fixture(t, phase);
    await f.open().resume(f.runtime);
    const lookups = f.calls.lookups;
    await f.open().resume(f.runtime);
    assert.deepEqual(f.calls.admitted, [], phase);
    assert.equal(f.saved().binding.generation, 'first', phase);
    assert.equal(f.calls.unconfirmed, phase === 'unknown' ? 1 : 0, phase + ': the user hears about it once');
    assert.equal(f.calls.lookups - lookups, ['admitted', 'claimed'].includes(phase) ? 1 : 0,
      phase + ': a final answer is not looked up again');
  }
});

test('input accepted after the native process was gone follows its member', async t => {
  const f = fixture(t, 'not-sent');
  f.store.fenced(() => f.store.write(location, { ...f.intent,
    runtimeReceipt: { ...(f.intent.runtimeReceipt as object), phase: 'not-sent' } }));
  await f.open().resume(f.runtime);
  await f.open().resume(f.runtime);
  assert.deepEqual(f.calls.admitted, ['second']);
  assert.equal(f.saved().binding.generation, 'second');
});

test('input of the current generation is left to its own session', async t => {
  const f = fixture(t, 'cancelled');
  f.state.generation = 'first';
  await f.open().resume(f.runtime);
  assert.deepEqual(f.saved(), f.intent);
  assert.equal(f.calls.lookups, 0);
});

test('input of another run of the team stays where it was', async t => {
  const f = fixture(t, 'cancelled');
  const other = { ...f.intent, binding: { ...f.intent.binding, runId: 'TEST-earlier-run' },
    runtimeReceipt: { ...(f.intent.runtimeReceipt as object), binding: { ...f.intent.binding, runId: 'TEST-earlier-run' } } };
  f.store.fenced(() => f.store.write(location, other));
  await f.open().resume(f.runtime);
  assert.deepEqual(f.saved(), other);
  assert.equal(f.calls.lookups, 0);
});

test('a change between the Runtime answer and the transfer write keeps the changed entry', async t => {
  const f = fixture(t, 'cancelled'), lookup = f.runtime.lookupDelivery;
  const cancelled = { ...f.intent, phase: 'not_admitted' as const,
    runtimeReceipt: { ...(f.intent.runtimeReceipt as object), phase: 'cancelled' } };
  f.runtime.lookupDelivery = async (raw) => {
    f.store.fenced(() => f.store.write(location, cancelled));
    return lookup(raw);
  };
  await f.open().resume(f.runtime);
  assert.deepEqual(f.saved(), cancelled, 'an explicit cancellation wins');
  f.store.fenced(() => f.store.write(location, f.intent));
  f.runtime.lookupDelivery = async (raw) => { f.state.generation = 'third'; return lookup(raw); };
  await f.open().resume(f.runtime);
  assert.deepEqual(f.saved(), f.intent, 'a newer generation starts over');
});

/** A real Team owner whose member moves to another generation; Runtime alone is controlled. */
async function owned(t: TestContext, send: 'message' | 'task' | 'nudge' = 'message') {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-owned-transfer-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const binding = { backendId: 'TEST-owner', teamId: 'TEST-team-id', teamName: 'TEST-team' };
  const store = new TeamOwnerStore(root, binding.teamName), state = { fits: true };
  const delivery = { ...binding, runId: 'TEST-run', memberId: 'alice', generation: '1' };
  const owner = createFilesystemTeamOwner({ root, binding, store, inputPreflight: () => state.fits,
    members: [{ memberId: 'lead', name: 'team-lead', role: 'lead' }, { memberId: 'alice', name: 'alice', role: 'member', delivery },
      { memberId: 'bob', name: 'bob', role: 'member', delivery: { ...delivery, memberId: 'bob' } }],
    grants: [{ principalId: 'human', memberName: 'user', permissions: ['read', 'task.write', 'message.write', 'admin'] },
      { principalId: 'alice', memberName: 'alice', permissions: ['read', 'message.write'] },
      { principalId: 'bob', memberName: 'bob', permissions: ['read', 'message.write'] }] });
  const human = owner.connect('human');
  const message = (commandId: string, text = commandId) => human.execute({ commandId, operation: 'message.send',
    payload: { to: 'alice', text, messageId: commandId, ...(send === 'nudge' ? { actionMode: 'do' as const } : {}) } });
  const commandId = send === 'nudge' ? 'work-sync-delivery:' + 'a'.repeat(64) : 'TEST-first';
  const taskId = send === 'task' ? human.execute({ commandId, operation: 'task.create',
    payload: { subject: 'TEST', owner: 'alice' } }).effects.taskId : (message(commandId), undefined);
  const inputs = new Map<string, string>(), admitted: string[] = [];
  const answer = (raw: Pick<DeliveryIntent, 'binding' | 'inputId'>): DeliveryAdmission => {
    const phase = inputs.get(raw.inputId + raw.binding.generation);
    if (!phase) return { inputId: raw.inputId, outcome: 'not_admitted' };
    return { inputId: raw.inputId, outcome: phase === 'cancelled' ? 'not_admitted' : 'admitted',
      receipt: { schemaVersion: 1, inputId: raw.inputId, binding: { ...raw.binding }, phase,
        fingerprint: deliveryFingerprint(raw as DeliveryIntent), operationRef: 'TEST-operation' } };
  };
  const runtime = {
    fingerprintDelivery: deliveryFingerprint,
    acceptsDelivery: () => true,
    lookupDelivery: async (raw) => answer(raw),
    async admitDelivery(raw) {
      const key = raw.inputId + raw.binding.generation;
      if (!inputs.has(key)) { inputs.set(key, 'admitted'); admitted.push(raw.messageId + '@' + raw.binding.generation); }
      return answer(raw);
    },
    cancelDelivery: async (raw) => answer(raw),
  } satisfies TeamRuntimeDeliveryPort;
  const resume = () => owner.resumeDeliveries(runtime);
  /** The old generation is closed with its queue in `phase`; the member continues in `next`. */
  const move = (next: { generation?: string; runId?: string }, phase = 'cancelled') => store.fenced(() => {
    for (const [key, value] of inputs) if (value === 'admitted') inputs.set(key, phase);
    const saved = store.read<{ members: { memberId: string; delivery?: object }[] }>('state.json')!;
    store.write('state.json', { ...saved, members: saved.members.map(row =>
      row.memberId === 'alice' ? { ...row, delivery: { ...row.delivery, ...next } } : row) });
  });
  const outbox = (id = commandId) => store.fenced(() => store.list<DeliveryIntent>('outbox').find(row => row.commandId === id)!);
  await resume();
  assert.equal(outbox().phase, 'admitted');
  return { store, owner, human, state, commandId, taskId, inputs, admitted, runtime, message, resume, move, outbox };
}

for (const kind of ['message', 'task'] as const)
  test(`a queued ${kind} follows its member through two replacements under its captured binding`, async t => {
    const f = await owned(t, kind), original = f.outbox();
    for (const generation of ['2', '3']) {
      f.move({ generation });
      await f.resume(); await f.resume();
      assert.equal(f.outbox().phase, 'admitted'); assert.equal(f.outbox().binding.generation, generation);
      assert.deepEqual(f.outbox().transferredFrom, original.binding);
    }
    assert.deepEqual(f.admitted, ['1', '2', '3'].map(generation => original.messageId + '@' + generation));
  });

const stays: Record<string, { send?: 'task' | 'nudge'; phase?: string;
  before?(f: Awaited<ReturnType<typeof owned>>): Promise<void> | void;
  during?(f: Awaited<ReturnType<typeof owned>>): Promise<void> | void }> = {
  'the user discards it during the transfer': { async during(f) {
    const queue = f.owner.queuedMessages('human', { ...f.runtime, cancelDelivery: async () => { throw new Error('TEST'); } });
    await assert.rejects(queue.discard({ commandId: 'TEST-discard', member: 'alice', messageIds: [f.outbox().messageId] }));
  } },
  'the user discarded it after Runtime had dropped it': { phase: 'not-sent', async before(f) {
    f.inputs.set(f.outbox().inputId + '1', 'not-sent');
    await f.owner.queuedMessages('human', f.runtime)
      .discard({ commandId: 'TEST-discard', member: 'alice', messageIds: [f.outbox().messageId] });
  } },
  'its task is deleted during the transfer': { send: 'task', during(f) {
    assert.throws(() => f.human.execute({ commandId: 'TEST-delete', operation: 'task.lifecycle',
      payload: { taskId: f.taskId!, action: 'delete' } }), { code: 'hold' }, 'open until Runtime proves the cancellation');
  } },
  'the new generation cannot take its size': { before(f) { f.state.fits = false; } },
  'it is a self-nudge': { send: 'nudge', before(f) { mark(f, { workSyncNudge: true }); } },
  'it belongs to a goal': { before(f) { mark(f, { goal: { goalId: 'TEST-goal', revision: 1, kind: 'intake' } }); } },
};
function mark(f: Awaited<ReturnType<typeof owned>>, fields: Partial<CommandReceipt>): void {
  f.store.fenced(() => {
    const path = teamCommandPath(f.commandId), receipt = { ...f.store.read<CommandReceipt>(path)!, ...fields };
    f.store.write(path, { ...receipt, fingerprint: teamCommandFingerprint(receipt) });
  });
}
for (const [reason, { send, phase, before, during }] of Object.entries(stays))
  test(`queued input does not follow its member when ${reason}`, async t => {
    const f = await owned(t, send);
    await before?.(f);
    f.move({ generation: '2' }, phase);
    const lookup = f.runtime.lookupDelivery;
    let calls = 0;
    f.runtime.lookupDelivery = async (raw) => {
      if (!calls++) await during?.(f);
      return lookup(raw);
    };
    await f.resume(); await f.resume();
    assert.equal(calls > 0, !!during);
    assert.equal(f.outbox().binding.generation, '1');
    assert.equal(f.admitted.length, 1);
  });

for (const [change, next] of Object.entries({ 'another run': { generation: '2', runId: 'TEST-later-run' },
  'the generation that holds the input': { generation: '1' } }))
test(`a member that moves to ${change} during a transfer pass takes no queued input along`, async t => {
  const f = await owned(t);
  f.message('TEST-second');
  await f.resume();
  f.move({ generation: '2' });
  const lookup = f.runtime.lookupDelivery;
  f.runtime.lookupDelivery = async (raw) => {
    f.move(next);
    return lookup(raw);
  };
  await f.resume();
  for (const id of [f.commandId, 'TEST-second']) {
    assert.equal(f.outbox(id).binding.runId, 'TEST-run'); assert.equal(f.outbox(id).binding.generation, '1');
    assert.equal(f.outbox(id).transferredFrom, undefined);
  }
  assert.equal(f.admitted.length, 2);
});

test('an interrupted first admission keeps the order in which the messages were sent', async t => {
  const f = await owned(t), ids = [f.commandId];
  for (let index = 2; index < 7; index++) {
    await new Promise(resolve => setTimeout(resolve, 5));
    ids.push('TEST-message-' + index); f.message(ids.at(-1)!);
  }
  const listed = f.store.fenced(() => f.store.list<DeliveryIntent>('outbox').map(row => row.commandId));
  assert.notDeepEqual(listed, ids, 'the directory has another order');
  await f.resume();
  f.move({ generation: '2' });
  const admit = f.runtime.admitDelivery;
  f.runtime.admitDelivery = async () => { throw new Error('TEST Runtime unavailable'); };
  await f.resume();
  assert.equal(f.outbox().phase, 'pending');
  f.runtime.admitDelivery = admit;
  await f.resume();
  assert.deepEqual(f.admitted, [...ids.map(id => id + '@1'), ...ids.map(id => id + '@2')]);
});
