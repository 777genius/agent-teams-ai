import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { DeliveryRecovery } from '../dist/team/DeliveryRecovery.js';
import type { DeliveryAdmission, DeliveryIntent, TeamRuntimeDeliveryPort } from '../dist/team/contracts.js';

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
