import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';

import { createTeamPolicy } from '../../../dist/adapters/team/ControllerAdapter.js';
import { TeamOwnerStore } from '../../../dist/adapters/team/TeamOwnerStore.js';
import { normalizeBinding, runtimeDigest } from '../../../dist/runtime/identity.js';
import type { RuntimeBinding, RuntimeSessionRecord } from '../../../dist/runtime/contracts.js';
import type { TeamBinding } from '../../../dist/team/contracts.js';
import type { OwnerState } from '../../../dist/team/ownerState.js';

export interface AllocationProbeTeamState {
  goal: unknown;
  commandCount: number;
  taskCount: number;
  deletedTaskCount: number;
  sentMessageCount: number;
  inboxMessageCount: number;
}

export function allocationOnlyMode(value: string | undefined): boolean {
  assert.ok(value === undefined || value === '1', 'REAL_GOAL_ALLOCATION_ONLY must be unset or exactly 1');
  return value === '1';
}

/** Read the original TEST stores before and after the same Host closes. */
export function readAllocationProbeTeamState(root: string, binding: TeamBinding,
  memberNames: readonly string[]): AllocationProbeTeamState {
  const store = new TeamOwnerStore(root, binding.teamName, { createNamespace: false });
  return store.fenced(() => {
    const state = store.read<OwnerState>('state.json');
    assert.ok(state, 'allocation-only proof requires the original Team state');
    assert.equal(state.schemaVersion, 1);
    assert.equal(state.ready, true);
    assert.deepEqual(state.binding, binding, 'allocation-only proof retains its original Team binding');
    const policy = createTeamPolicy(root, binding.teamName);
    const board = policy.taskBoard('user');
    assert.ok(policy.readSentMessages, 'allocation-only proof requires the canonical sent-message reader');
    return {
      goal: state.autonomousGoal,
      commandCount: store.list('commands').length,
      taskCount: board.listTasks().length,
      deletedTaskCount: board.listDeletedTasks().length,
      sentMessageCount: policy.readSentMessages().length,
      inboxMessageCount: ['user', ...memberNames].reduce((count, name) =>
        count + policy.readInbox(name).length, 0),
    };
  });
}

/** Allocation-only evidence never qualifies productive inference or active Stop. */
export function requireEmptyAllocationProof(expected: readonly RuntimeBinding[],
  records: readonly RuntimeSessionRecord[], team: AllocationProbeTeamState,
  phase: 'allocated' | 'closed', originals?: readonly RuntimeSessionRecord[]) {
  const key = (binding: RuntimeBinding) => runtimeDigest(normalizeBinding(binding));
  assert.ok(expected.length > 0, 'allocation proof requires original bindings');
  assert.equal(new Set(expected.map(key)).size, expected.length);
  assert.equal(records.length, expected.length, 'every original allocation must remain available');
  assert.equal(new Set(records.map(record => key(record.binding))).size, records.length);
  assert.equal(team.goal === undefined, true, 'allocation-only proof cannot contain a Goal');
  for (const field of ['commandCount', 'taskCount', 'deletedTaskCount', 'sentMessageCount', 'inboxMessageCount'] as const)
    assert.equal(team[field], 0, 'allocation-only proof requires empty ' + field);
  if (phase === 'closed') {
    assert.ok(originals, 'closed proof requires the captured ready allocations');
    requireEmptyAllocationProof(expected, originals, team, 'allocated');
  }
  for (const binding of expected) {
    const record = records.find(candidate => key(candidate.binding) === key(binding));
    assert.ok(record, 'allocation proof retains the exact original Runtime binding');
    assert.equal(record.phase, phase);
    assert.equal(record.nativeReady, phase === 'allocated');
    assert.equal(record.sealed, phase === 'closed');
    assert.equal(record.custody, phase === 'allocated' ? 'owned' : 'released');
    assert.ok(record.config !== null && typeof record.openFingerprint === 'string' &&
      /^[a-f0-9]{64}$/u.test(record.openFingerprint), 'allocation proof retains its original configuration');
    assert.ok(record.profileId && record.hostIncarnation && record.sessionRef,
      'allocation proof requires original profile, Host and native Session identities');
    assert.equal(record.inputs.length, 0, 'allocation-only proof cannot contain any Runtime input');
    assert.equal(record.interactions.length, 0, 'allocation-only proof cannot contain an interaction');
    assert.equal(record.control === undefined, true, 'allocation-only proof cannot retain input control');
    assert.equal(record.restoredFrom === undefined, true, 'allocation-only proof must use fresh generations');
    if (phase === 'closed') {
      const original = originals!.find(candidate => key(candidate.binding) === key(binding))!;
      const identity = (row: RuntimeSessionRecord) => ({ profileId: row.profileId,
        hostIncarnation: row.hostIncarnation, sessionRef: row.sessionRef,
        openFingerprint: row.openFingerprint, config: row.config });
      assert.equal(isDeepStrictEqual(identity(record), identity(original)), true,
        'cleanup must retain the exact original allocation; private configuration is never printed');
    }
  }
  return { bindings: expected.map(normalizeBinding), phase, inputCount: 0,
    goalCount: 0, commandCount: 0, taskCount: 0, messageCount: 0 };
}
