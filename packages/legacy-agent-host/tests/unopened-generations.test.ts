import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeBinding, runtimeDigest } from '../dist/runtime/identity.js';
import { unopenedGenerations } from '../dist/team-launch/unopenedGenerations.js';
import type { TeamLaunchRecord } from '../dist/team-launch/contracts.js';

const binding = (generation: string) => ({ backendId: 'TEST-owner', teamId: 'TEST-team', runId: 'TEST-run',
  memberId: 'bob', generation });
const attemptId = (kind: string) => `${kind}-${runtimeDigest('TEST-command')}`;
const restart = (phase: string, action = 'restart') => ({ memberActions: [{ phase,
  input: { commandId: 'TEST-command', action }, source: { binding: binding('first') },
  selected: { binding: binding(action === 'skip' ? 'first' : 'second') } }] });
const restore = { restorations: [{ commandId: 'TEST-command', member: { binding: binding('second') } }] };
const live = (phase: string) => ({ liveMembership: [{ phase, intent: { commandId: 'TEST-command' },
  selected: { binding: binding('second') } }] });

/** The launch rows of one member whose first generation really ran, and what may lack a session record. */
const cases: [name: string, rows: object, attempts: [id: string, claimed: boolean][], unopened: boolean][] = [
  ['Restart never claimed', restart('selected'), [[attemptId('action'), false]], true],
  ['Restart claimed', restart('selected'), [[attemptId('action'), true]], false],
  ['Restart claimed by its Retry', restart('selected'), [[attemptId('action'), false], ['TEST-retry', true]], false],
  ['Restart and its Retry never claimed', restart('selected'), [[attemptId('action'), false], ['TEST-retry', false]], true],
  ['Restart claimed before an unclaimed Retry', restart('selected'), [[attemptId('action'), true], ['TEST-retry', false]], false],
  ['Restart refused', restart('refused'), [], true],
  ['Restart prepared', restart('prepared'), [], false],
  ['Restart requested', restart('requested'), [], false],
  ['Restart still closing its source', restart('closed'), [], false],
  ['Skip refused', restart('refused', 'skip'), [], false],
  ['restore never claimed', restore, [[attemptId('restore'), false]], true],
  ['restore claimed', restore, [[attemptId('restore'), true]], false],
  ['restore claimed by its Retry', restore, [[attemptId('restore'), false], ['TEST-retry', true]], false],
  ['live change rejected', live('rejected'), [], true],
  ['live change never claimed', live('selected'), [[attemptId('live'), false]], true],
  ['live change claimed', live('selected'), [[attemptId('live'), true]], false],
  ['live change still held', live('held'), [], false],
];
for (const [name, rows, attempts, unopened] of cases)
  test(`${name}: a missing session record is ${unopened ? 'accepted' : 'refused'}`, () => {
    const record = { ...rows, members: [{ memberId: 'bob', attempts: [['initial', true] as const, ...attempts]
      .map(([id, claimed]) => ({ attemptId: id, claimed })) }] } as unknown as TeamLaunchRecord;
    assert.deepEqual([...unopenedGenerations(record)],
      unopened ? [runtimeDigest(normalizeBinding(binding('second')))] : []);
  });
