import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import type { RuntimeInput, RuntimeSessionRecord } from '../dist/runtime/contracts.js';
import { TeamOwnerError } from '../dist/team/contracts.js';
import type { OwnerState } from '../dist/team/ownerState.js';
import { eventually, goalHost, success } from './fixtures/autonomous-goal-host.ts';
import { ALLOCATION_READ_OVERLAP_ATTEMPTS, allocationOnlyMode, readAllocationProbeTeamState,
  requireEmptyAllocationProof } from './fixtures/real-vendor/goal-allocation-oracle.ts';
import type { AllocationProbeTeamState } from './fixtures/real-vendor/goal-allocation-oracle.ts';

async function allocated(t: TestContext) {
  const f = await goalHost(t);
  const names = ['lead', 'worker'] as const;
  for (const name of names) await f.open(name);
  const bindings = names.map(name => f.runtimeBinding(name));
  const records = () => names.map(name => {
    const record = f.runtime(name);
    assert.ok(record);
    return record;
  });
  const team = () => readAllocationProbeTeamState(f.root,
    f.selected.teams[0]!.binding, names);
  const stop = async () => {
    for (const binding of bindings)
      success(await f.rpc('runtime.stop', { memberId: binding.memberId, expectedGeneration: binding.generation }));
  };
  return { f, names, bindings, records, team, stop };
}

test('allocation-only selection refuses a misspelled mode before it can fall through to productive work', () => {
  assert.equal(allocationOnlyMode(undefined), false);
  assert.equal(allocationOnlyMode('1'), true);
  for (const value of ['0', '', 'true', 'yes', 'allocation-only'])
    assert.throws(() => allocationOnlyMode(value), /REAL_GOAL_ALLOCATION_ONLY/u);
});

test('allocation-only proof joins both actual empty allocations to their released original generations', async t => {
  const { f, names, bindings, records, team, stop } = await allocated(t);
  assert.equal(f.opens(), 2);
  const originals = records();
  const opened = requireEmptyAllocationProof(bindings, originals, team(), 'allocated');
  assert.equal(opened.inputCount, 0);
  assert.throws(() => requireEmptyAllocationProof(bindings, records(), team(), 'closed', originals));
  await stop();
  assert.equal((await f.close()).cleanup, 'completed', 'the same original Host confirms cleanup');
  const closed = requireEmptyAllocationProof(bindings, records(), team(), 'closed', originals);
  assert.deepEqual(closed.bindings, opened.bindings);
  assert.equal(closed.goalCount, 0);
  assert.equal(f.goal(), undefined);
  for (const name of names) assert.equal(f.session(name).submits.length, 0);
});

test('allocation-only proof rejects changed, missing and unready original records before and after release', async t => {
  const { bindings, records, team, stop } = await allocated(t);
  const open = records();
  const empty = team();
  const common: [string, (rows: RuntimeSessionRecord[]) => void][] = [
    ['missing original', rows => { rows.pop(); }],
    ['duplicate original', rows => { rows[1] = structuredClone(rows[0]!); }],
    ['different generation', rows => { rows[0]!.binding.generation = '2'; }],
    ['different run', rows => { rows[0]!.binding.runId += '-other'; }],
    ['different team', rows => { rows[0]!.binding.teamId += '-other'; }],
    ['unknown custody', rows => { rows[0]!.custody = 'unknown'; }],
    ['held allocation', rows => { rows[0]!.phase = 'held'; }],
    ['input control', rows => {
      rows[0]!.control = { inputId: 'TEST-control', operationRef: 'TEST-operation', phase: 'unknown' };
    }],
    ['interaction', rows => {
      rows[0]!.interactions.push({ interactionRef: 'TEST-interaction', inputId: 'TEST-input',
        operationRef: 'TEST-operation', kind: 'permission', expiresAt: Date.now(), phase: 'unknown' });
    }],
    ['restored generation', rows => {
      rows[0]!.restoredFrom = { reference: 'TEST-restore', sourceBinding: { ...bindings[0]!, generation: '0' } };
    }],
  ];
  const openFaults: typeof common = [...common,
    ['not ready', rows => { rows[0]!.nativeReady = false; }],
    ['sealed allocation', rows => { rows[0]!.sealed = true; }],
  ];
  for (const [label, mutate] of openFaults) {
    const candidate = structuredClone(open);
    mutate(candidate);
    assert.throws(() => requireEmptyAllocationProof(bindings, candidate, empty, 'allocated'), label);
  }
  assert.throws(() => requireEmptyAllocationProof([], [], empty, 'allocated'));
  assert.throws(() => requireEmptyAllocationProof([bindings[0]!, bindings[0]!], open, empty, 'allocated'));
  await stop();
  const closed = records();
  const closedFaults: typeof common = [...common,
    ['still owned', rows => { rows[0]!.custody = 'owned'; }],
    ['still ready', rows => { rows[0]!.nativeReady = true; }],
    ['not sealed', rows => { rows[0]!.sealed = false; }],
    ['different Host incarnation', rows => { rows[0]!.hostIncarnation += '-other'; }],
    ['different profile', rows => { rows[0]!.profileId += '-other'; }],
    ['different native Session', rows => { rows[0]!.sessionRef += '-other'; }],
    ['different well-formed open fingerprint', rows => { rows[0]!.openFingerprint = 'f'.repeat(64); }],
    ['lost original configuration', rows => { rows[0]!.config = null; }],
  ];
  for (const [label, mutate] of closedFaults) {
    const candidate = structuredClone(closed);
    mutate(candidate);
    assert.throws(() => requireEmptyAllocationProof(bindings, candidate, empty, 'closed', open), label);
  }
  assert.throws(() => requireEmptyAllocationProof(bindings, closed, empty, 'closed'));
  assert.throws(() => requireEmptyAllocationProof(bindings, closed, empty, 'closed', closed));
  requireEmptyAllocationProof(bindings, records(), team(), 'closed', open);
});

test('allocation-only proof rejects real ordinary work and every retained input disposition', async t => {
  const { f, bindings, records, team, stop } = await allocated(t);
  const emptyRecords = records();
  const emptyTeam = team();
  success(await f.rpc('team.execute', { operation: 'message.send', payload: {
    to: 'lead', text: 'TEST ordinary input must disqualify an allocation-only receipt', actionMode: 'ask',
  } }, 'TEST-allocation-negative-input'));
  await eventually(() => f.runtime('lead')?.inputs[0]?.phase === 'consumed', 'the actual original input is consumed');
  const original = f.runtime('lead')!.inputs[0]!;
  assert.equal(f.session().submits.length, 1);
  assert.ok(team().commandCount > 0);
  assert.ok(team().sentMessageCount + team().inboxMessageCount > 0);
  assert.throws(() => requireEmptyAllocationProof(bindings, records(), team(), 'allocated'));
  const phases: RuntimeInput['phase'][] = ['admitted', 'claimed', 'consumed', 'terminal',
    'cancelled', 'rejected', 'not-sent', 'unknown'];
  for (const phase of phases) {
    const candidate = structuredClone(emptyRecords);
    candidate[0]!.inputs.push({ ...structuredClone(original), phase,
      ...(phase === 'terminal' ? { terminal: 'succeeded' as const } : {}) });
    assert.throws(() => requireEmptyAllocationProof(bindings, candidate, emptyTeam, 'allocated'), phase);
  }
  f.session().finish(0);
  await eventually(() => f.runtime('lead')?.inputs[0]?.terminal === 'succeeded', 'the original input settles');
  await stop();
  assert.throws(() => requireEmptyAllocationProof(bindings, records(), team(), 'closed', emptyRecords));
});

test('allocation-only proof cannot hide Goal, command, task or message facts behind empty Runtime rows', async t => {
  const { bindings, records, team } = await allocated(t);
  const empty = team();
  const faults: [string, (state: AllocationProbeTeamState) => void][] = [
    ['present Goal', state => { state.goal = { goalId: 'TEST-foreign-goal' }; }],
    ['malformed Goal', state => { state.goal = null; }],
    ...(['commandCount', 'taskCount', 'deletedTaskCount', 'sentMessageCount', 'inboxMessageCount'] as const)
      .map<[string, (state: AllocationProbeTeamState) => void]>(field =>
        [field, state => { state[field] = 1; }]),
  ];
  for (const [label, mutate] of faults) {
    const candidate = structuredClone(empty);
    mutate(candidate);
    assert.throws(() => requireEmptyAllocationProof(bindings, records(), candidate, 'allocated'), label);
  }
  requireEmptyAllocationProof(bindings, records(), team(), 'allocated');
});

test('allocation-only live Team read re-reads only a bounded census overlap with the Host fence', async t => {
  const { f, team } = await allocated(t);
  const expected = team();
  const fenced = TeamOwnerStore.prototype.fenced;
  const gone = (path: string) => () => Object.assign(new Error('TEST ENOENT'), { code: 'ENOENT', path });
  const gate = join(f.root, 'teams', f.selected.teams[0]!.binding.teamName, '.host-owner', 'TEST.lock-transition-v2');
  let calls = 0;
  // team() is synchronous, so no Host callback can run while the prototype is replaced.
  const failWith = (error: () => Error, failures: number) => {
    t.mock.restoreAll();
    calls = 0;
    t.mock.method(TeamOwnerStore.prototype, 'fenced', function (this: TeamOwnerStore, action: () => unknown) {
      if (++calls <= failures) throw error();
      return fenced.call(this, action);
    } as typeof fenced);
  };
  for (const overlap of [() => new TeamOwnerError('hold'), gone(gate)]) {
    failWith(overlap, 1);
    assert.deepEqual(team(), expected, 'one overlap with the live Host fence does not change the proof');
    assert.equal(calls, 2);
    failWith(overlap, Infinity);
    assert.throws(team, (error: unknown) => (error as { code?: unknown }).code === (overlap() as { code?: unknown }).code);
    assert.equal(calls, ALLOCATION_READ_OVERLAP_ATTEMPTS, 'a persistent overlap still fails the proof');
  }
  const refusals = [...(['invalid', 'conflict', 'forbidden'] as const).map(code => () => new TeamOwnerError(code)),
    gone(join(f.root, 'TEST-outside-namespace')), () => new assert.AssertionError({ message: 'TEST proof' })];
  for (const refusal of refusals) {
    failWith(refusal, Infinity);
    assert.throws(team);
    assert.equal(calls, 1, 'other refusals and proof assertions are never re-read');
  }
  // The same overlap-shaped errors after the fence is held are genuine read failures.
  for (const inside of [() => new TeamOwnerError('hold'), gone(gate)]) {
    t.mock.restoreAll();
    calls = 0;
    t.mock.method(TeamOwnerStore.prototype, 'fenced', function (this: TeamOwnerStore, action: () => unknown) {
      calls++;
      return fenced.call(this, action);
    } as typeof fenced);
    t.mock.method(TeamOwnerStore.prototype, 'read', () => { throw inside(); });
    assert.throws(team, (error: unknown) => (error as { code?: unknown }).code === (inside() as { code?: unknown }).code);
    assert.equal(calls, 1, 'a failure inside the held fence is never re-read');
  }
  t.mock.restoreAll();
});

test('allocation-only Team read refuses malformed, unready and foreign original state', async t => {
  const { f, team } = await allocated(t);
  const original = f.teamStore.fenced(() => f.teamStore.read<OwnerState>('state.json'));
  assert.ok(original);
  const candidates: unknown[] = [null, 'TEST-invalid-state',
    { ...original, schemaVersion: 2 }, { ...original, ready: false },
    { ...original, binding: { ...original.binding, teamId: 'TEST-other-team' } }];
  for (const candidate of candidates) {
    try {
      f.teamStore.fenced(() => f.teamStore.write('state.json', candidate));
      assert.throws(team);
    } finally {
      f.teamStore.fenced(() => f.teamStore.write('state.json', original));
    }
  }
  assert.equal(team().goal, undefined);
});
