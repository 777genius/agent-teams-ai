import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { CommandReceipt } from '../dist/team/contracts.js';
import type { GoalStatus } from '../dist/team/goalContracts.js';
import { eventually, goalHost, success } from './fixtures/autonomous-goal-host.ts';

// Desktop: the lead answers the user after the board completed, then proposes the goal result.
// The inbox treated that result as a restatement of the answer and held it until a user message.
test('a goal result publishes after the lead already answered the completed board', async t => {
  const f = await goalHost(t);
  await f.open('lead');
  await f.open('worker');
  const lead = f.session(), worker = f.session('worker');
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST delegate the goal', actionMode: 'delegate',
    autonomousGoal: { durationHours: 12, maxAttempts: 8 } } }, 'TEST-delegated-goal-intake'));
  await eventually(() => lead.submits.length === 1, 'the goal input starts');
  const created = await f.tool('lead', 'task_create', { commandId: 'TEST-delegated-goal-task',
    subject: 'TEST goal step', owner: 'worker' }) as CommandReceipt;
  assert.equal(created.phase, 'completed', JSON.stringify(created));
  const taskId = created.effects.taskId as string;
  lead.finish(0);
  await eventually(() => worker.submits.length === 1, 'the worker receives its task');
  for (const [name, args] of [['task_start', { taskId }], ['task_complete', { taskId }],
    ['message_send', { to: 'lead', text: 'TEST step done' }]] as const) {
    const receipt = await f.tool('worker', name, { commandId: `TEST-worker-${name}`, ...args }) as CommandReceipt;
    assert.equal(receipt.phase, 'completed', `${name}: ${JSON.stringify(receipt)}`);
  }
  worker.finish(0);
  // The lead handles the board notification first, then proposes in the turn of the report.
  await eventually(() => lead.submits.length === 2, 'the board notification reaches the lead');
  lead.finish(1);
  await eventually(() => lead.submits.length === 3, 'the worker report reaches the lead');
  const answered = await f.tool('lead', 'message_send', { commandId: 'TEST-delegated-goal-answer',
    to: 'user', text: 'TEST done' }) as CommandReceipt;
  assert.equal(answered.phase, 'completed', JSON.stringify(answered));
  const proposed = await f.tool('lead', 'goal_propose', {
    commandId: 'TEST-delegated-goal-final', result: 'TEST goal result',
    evidence: `task ${taskId} completed`,
  }) as GoalStatus;
  assert.equal(proposed.disposition, 'finalizing', JSON.stringify(proposed));
  lead.finish(2);
  await eventually(() => f.goal()?.published === true,
    () => `the accepted result is published: ${JSON.stringify({ ...f.goal(), debits: undefined })}`);
});
