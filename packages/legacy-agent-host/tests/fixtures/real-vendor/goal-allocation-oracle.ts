import assert from 'node:assert/strict';
import { join, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { createTeamPolicy } from '../../../dist/adapters/team/ControllerAdapter.js';
import { TeamOwnerStore } from '../../../dist/adapters/team/TeamOwnerStore.js';
import { normalizeBinding, runtimeDigest } from '../../../dist/runtime/identity.js';
import type { RuntimeBinding, RuntimeSessionRecord } from '../../../dist/runtime/contracts.js';
import { TeamOwnerError } from '../../../dist/team/contracts.js';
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

/**
 * The first read runs while the live Host can still take its Team fence. The unlocked
 * preflight census of this second store instance can then overlap a lock transition:
 * a directory stamp changes (`hold`) or a listed lock gate directory is already gone
 * (ENOENT inside the censused Team/Tasks namespace). Only those overlaps, and only
 * before the fence callback starts, are re-read a bounded number of times. Any error
 * once the fence is held, every other error and every assertion below fails on the
 * first attempt, and a persistent overlap still fails the proof.
 */
export const ALLOCATION_READ_OVERLAP_ATTEMPTS = 5;
const ALLOCATION_READ_OVERLAP_BACKOFF_MS = 50;

function liveCensusOverlap(error: unknown, namespaces: readonly string[]): boolean {
  if (error instanceof TeamOwnerError) return error.code === 'hold';
  const { code, path } = (error ?? {}) as NodeJS.ErrnoException;
  return code === 'ENOENT' && typeof path === 'string' &&
    namespaces.some(namespace => path === namespace || path.startsWith(namespace + sep));
}

/** Read the original TEST stores before and after the same Host closes. */
export function readAllocationProbeTeamState(root: string, binding: TeamBinding,
  memberNames: readonly string[]): AllocationProbeTeamState {
  const store = new TeamOwnerStore(root, binding.teamName, { createNamespace: false });
  const namespaces = [join(root, 'teams', binding.teamName), join(root, 'tasks', binding.teamName)];
  for (let attempt = 1; ; attempt++) {
    let entered = false;
    try {
      return readFencedAllocationProbeTeamState(store, root, binding, memberNames, () => { entered = true; });
    } catch (error) {
      if (entered || !liveCensusOverlap(error, namespaces) || attempt >= ALLOCATION_READ_OVERLAP_ATTEMPTS)
        throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ALLOCATION_READ_OVERLAP_BACKOFF_MS * attempt);
    }
  }
}

function readFencedAllocationProbeTeamState(store: TeamOwnerStore, root: string, binding: TeamBinding,
  memberNames: readonly string[], onFenceHeld: () => void): AllocationProbeTeamState {
  return store.fenced(() => {
    onFenceHeld();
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
