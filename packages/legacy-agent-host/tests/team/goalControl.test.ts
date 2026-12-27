import assert from 'node:assert/strict';
import { test } from 'node:test';

import { applyGoalControl } from '../../dist/team/goalControl.js';

import type { GoalControl, GoalRecord } from '../../src/team/goalContracts.ts';

const binding = { backendId: 'TEST-owner', teamId: 'TEST-team', runId: 'TEST-run', memberId: 'TEST-lead', generation: '1' };
const proposal = {
  commandId: 'TEST-proposal', result: 'TEST result', source: { binding, inputId: 'TEST-input',
    operationRef: 'TEST-op', inputFingerprint: 'a'.repeat(64) },
  principalId: 'TEST-lead', revision: 1, authorityRevision: 1, taskFingerprint: 'b'.repeat(64),
  evidenceFingerprint: 'c'.repeat(64), resultMessageId: 'TEST-result',
};
const goal = (change: Partial<GoalRecord> = {}): GoalRecord => ({
  goalId: 'TEST-goal', revision: 1, rootCommandId: 'TEST-root', rootPrincipalId: 'TEST-user',
  rootBinding: binding, rootMode: 'do', startedAt: new Date(Date.now() - 3600000).toISOString(),
  deadlineAt: new Date(Date.now() + 3600000).toISOString(), attemptLimit: 10, disposition: 'active',
  debits: {}, ...change,
});
const control = (action: GoalControl['action'], change: Partial<GoalControl> = {}): GoalControl =>
  ({ commandId: 'TEST-control', goalId: 'TEST-goal', expectedRevision: 1, action, ...change });
const refused = (record: GoalRecord, value: GoalControl, ready: boolean, code: string) => {
  const before = structuredClone(record);
  assert.throws(() => applyGoalControl(record, value, ready), { code });
  assert.deepEqual(record, before, 'a refused control leaves the record unchanged');
};

test('Close refuses work in progress and dismisses every goal that no longer works on its own', () => {
  refused(goal({ disposition: 'finalizing', proposal }), control('close'), true, 'hold');
  refused(goal({ disposition: 'accepted', proposal }), control('close'), true, 'hold');
  refused(goal(), control('close'), true, 'invalid');
  refused(goal({ disposition: 'stopped', reason: 'runtime-stopped' }), control('close'), false, 'hold');

  const published = goal({ disposition: 'accepted', proposal, published: true });
  applyGoalControl(published, control('close'), true);
  assert.deepEqual([published.disposition, published.closed], ['accepted', true]);

  const runtimeStopped = goal({ disposition: 'stopped', reason: 'runtime-stopped' });
  applyGoalControl(runtimeStopped, control('close'), true);
  assert.deepEqual([runtimeStopped.disposition, runtimeStopped.reason, runtimeStopped.closed],
    ['stopped', 'runtime-stopped', true]);

  const exhausted = goal({ attemptLimit: 1, debits: { 'TEST-input': { commandId: 'TEST-next', binding } } });
  applyGoalControl(exhausted, control('close'), true);
  assert.deepEqual([exhausted.disposition, exhausted.reason, exhausted.closed],
    ['stopped', 'attempt-limit-reached', true]);
});

test('Extend applies whole or not at all', () => {
  const record = goal();
  refused(record, control('extend', { attemptLimit: 9 }), false, 'invalid');
  refused(record, control('extend', { deadlineAt: new Date(Date.now() + 1800000).toISOString() }), false, 'invalid');
  refused(record, control('extend', { deadlineAt: new Date(Date.now() + 25 * 3600000).toISOString() }), false, 'invalid');
  refused(record, control('extend', { deadlineAt: new Date(Date.now() + 7200000).toISOString(), attemptLimit: 9 }),
    false, 'invalid');
  refused(goal({ disposition: 'accepted', proposal }), control('extend', { attemptLimit: 20 }), false, 'invalid');
  const deadlineAt = new Date(Date.now() + 7200000).toISOString();
  applyGoalControl(record, control('extend', { deadlineAt, attemptLimit: 20 }), false);
  assert.deepEqual([record.deadlineAt, record.attemptLimit], [deadlineAt, 20]);
});
