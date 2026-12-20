import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CommandReceipt } from '../dist/team/contracts.js';
import { eventually, goalHost, success, type GoalMember } from './fixtures/autonomous-goal-host.ts';

type Launch = { launchId: string; rosterRevision: string };

// Desktop: Stop the Team while a member is still working on its task, then Relaunch.
test('Relaunch after Stop mid-task and a deduplicated lead reply captures the stopped roster', async t => {
  const f = await goalHost(t);
  success(await f.rpc('team.launch.capture', { initial: true }, 'TEST-relaunch-initial'));
  const initial = success<Launch>(await f.rpc('team.launch.read', {}));
  success(await f.rpc('team.launch.start', {
    launchId: initial.launchId, rosterRevision: initial.rosterRevision,
  }, 'TEST-relaunch-start'));
  await eventually(() => f.opens() === 2 && f.session().ready && f.session('worker').ready,
    'the original lead and worker are ready');
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST finish a goal first', actionMode: 'do',
    autonomousGoal: { durationHours: 12, maxAttempts: 8 } } }, 'TEST-relaunch-goal'));
  await eventually(() => f.session().submits.length === 1, 'the goal input starts');
  const proposed = await f.tool('lead', 'goal_propose', { commandId: 'TEST-relaunch-goal-final',
    result: 'TEST goal result' }) as { disposition?: string };
  assert.equal(proposed.disposition, 'finalizing', JSON.stringify(proposed));
  f.session().finish(0);
  await eventually(() => f.goal()?.published === true, 'the goal result publishes');
  const task = await f.tool('lead', 'task_create', { commandId: 'TEST-relaunch-task',
    subject: 'TEST unfinished worker task', owner: 'worker' }) as CommandReceipt;
  assert.equal(task.phase, 'completed');
  await eventually(() => f.session('worker').submits.length === 1, 'the worker starts its task');
  await eventually(() => f.runtime('worker')?.inputs[0]?.phase === 'consumed',
    'the worker turn is running');
  const taskId = task.effects.taskId as string;
  for (const [name, args] of [['task_start', { taskId }], ['task_complete', { taskId }],
    ['message_send', { to: 'lead', text: 'TEST task done' }]] as const) {
    const receipt = await f.tool('worker', name, { commandId: `TEST-relaunch-${name}`, ...args }) as CommandReceipt;
    assert.equal(receipt.phase, 'completed', `${name}: ${JSON.stringify(receipt)}`);
  }
  await eventually(() => (f.runtime('lead')?.inputs.length ?? 0) >= 2, 'the worker reports reach the lead');
  // Round 7A: on the completed board the lead answered the user, then restated it. The inbox kept
  // the first answer; the restatement used to stay a held command that blocked every Relaunch.
  const answered = await f.tool('lead', 'message_send', { commandId: 'TEST-relaunch-answer',
    to: 'user', text: 'TEST all done' }) as CommandReceipt;
  assert.equal(answered.phase, 'completed', JSON.stringify(answered));
  const restated = await f.tool('lead', 'message_send', { commandId: 'TEST-relaunch-restated',
    to: 'user', text: 'TEST accepted, the task is already closed' }) as CommandReceipt;
  assert.equal(restated.phase, 'rejected', JSON.stringify(restated));
  assert.deepEqual({ ...restated.result as object, message: undefined }, { rejected: true,
    reason: 'duplicate', duplicateOfMessageId: answered.effects.messageId, message: undefined });

  for (const name of ['worker', 'lead'] as GoalMember[]) {
    const { generation } = f.contexts.get(name)!.endpoint.binding;
    success(await f.rpc('runtime.stop', { memberId: `${name}-id`, expectedGeneration: generation },
      `TEST-relaunch-stop-${name}`));
  }
  await eventually(() => (['lead', 'worker'] as GoalMember[]).every(name =>
    f.runtime(name)?.custody === 'released'), 'Stop releases both original members');
  assert.equal(f.runtime('worker')!.inputs[0]?.phase, 'unknown', 'the interrupted turn keeps its honest outcome');

  const roster = success<{ revision: string }>(await f.rpc('team.roster.read', {}));
  success(await f.rpc('team.roster.replace', { expectedRevision: roster.revision,
    members: [{ name: 'worker' }],
    savedSettings: { cwd: f.workspace, providerId: 'anthropic', model: 'TEST-controlled-model' },
  }, 'TEST-relaunch-roster'));
  const captured = await f.rpc('team.launch.capture', { rosterCommandId: 'TEST-relaunch-roster' },
    'TEST-relaunch-capture');
  const relaunch = success<{ launch: Launch }>(captured).launch;
  success(await f.rpc('team.launch.start', {
    launchId: relaunch.launchId, rosterRevision: relaunch.rosterRevision,
  }, 'TEST-relaunch-capture-start'));
  await eventually(() => f.opens() === 4 && f.session().ready && f.session('worker').ready,
    'both members open new sessions');
  assert.equal(f.session('worker').submits.length, 0, 'the uncertain turn is never replayed');
});
