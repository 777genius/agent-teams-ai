import assert from 'node:assert/strict';
import { test } from 'node:test';
import { observeDesktopMembershipPoll as observe } from './desktop-live-membership-poll-observation.ts';

const available = (count: number, phase: string | null = null, kind: string | null = null) =>
  ({ status: 'available', count, phase, kind });
const invalid = { status: 'invalid', count: null, phase: null, kind: null };
test('compares only with the original ID set and projects the sole new command', () => {
  const prior = new Set(['old-a', 'old-b']);
  const old = { commandId: 'old-a', liveMembership: { phase: 'completed', delta: { kind: 'restore' } } };
  const fresh = { commandId: 'new-secret', liveMembership: { phase: 'preparing', delta: { kind: 'add' } } };
  const value = { rosterCommands: [old, fresh] }, copy = structuredClone(value);
  assert.deepEqual(observe(value, prior), available(1, 'preparing', 'add'));
  assert.deepEqual(value, copy); assert.deepEqual([...prior], ['old-a', 'old-b']);
  assert.deepEqual(observe({ rosterCommands: [old] }, prior), available(0));
  assert.deepEqual(observe({ rosterCommands: [old, fresh, { commandId: 'another-secret' }] }, prior), available(2));
});
test('missing and invalid inputs remain bounded and never leak data', () => {
  const prior = new Set();
  assert.deepEqual(observe(undefined, prior), { ...invalid, status: 'unavailable' });
  assert.deepEqual(observe({ rosterCommands: 'secret' }, prior), invalid);
  assert.deepEqual(observe({ rosterCommands: Array(1025) }, prior), invalid);
  assert.deepEqual(observe({ rosterCommands: [{ commandId: 'private', liveMembership: { phase: 'secret', delta: { kind: 'private' } } }] }, prior), available(1, 'unknown', 'unknown'));
  assert.deepEqual(observe({ rosterCommands: [{ commandId: 'private' }] }, prior), available(1, 'missing', 'missing'));
  assert.deepEqual(observe({ rosterCommands: Array(1) }, prior), invalid);
});
test('never invokes getter, proxy traps or overridden collection methods', () => {
  let calls = 0;
  const trap = { get() { calls++; throw new Error('trap'); }, getOwnPropertyDescriptor() { calls++; throw new Error('trap'); },
    getPrototypeOf() { calls++; throw new Error('trap'); } };
  const proxy = new Proxy({}, trap), arrayProxy = new Proxy([], trap);
  const getter = () => { calls++; throw new Error('getter'); };
  const commands = [{ commandId: 'new' }];
  Object.defineProperty(commands, 'filter', { get: getter });
  const prior = new Set(); Object.defineProperty(prior, 'has', { get: getter });
  assert.deepEqual(observe(proxy, prior), invalid);
  assert.deepEqual(observe({ rosterCommands: arrayProxy }, prior), invalid);
  assert.deepEqual(observe({ rosterCommands: [proxy] }, prior), invalid);
  assert.deepEqual(observe({ rosterCommands: [{ commandId: 'new', liveMembership: proxy }] }, prior), invalid);
  assert.deepEqual(observe({ rosterCommands: [{ commandId: 'new', liveMembership: { delta: proxy } }] }, prior), invalid);
  assert.deepEqual(observe({ get rosterCommands() { return getter(); } }, prior), invalid);
  const indexed = [{}]; Object.defineProperty(indexed, '0', { get: getter });
  assert.deepEqual(observe({ rosterCommands: indexed }, prior), invalid);
  assert.deepEqual(observe({ rosterCommands: commands }, prior), available(1, 'missing', 'missing'));
  assert.equal(calls, 0);
});
