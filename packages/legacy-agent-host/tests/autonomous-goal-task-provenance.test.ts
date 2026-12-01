import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { AgentChangeLedgerReader, TaskChangeLedgerReader } from '@agent-teams/task-change-ledger';
import { evidenceProjectDir } from '../dist/evidence/evidenceProjectDir.js';
import { digest } from '../dist/team/identity.js';
import type { CommandReceipt, DeliveryIntent } from '../dist/team/contracts.js';
import type { GoalStatus } from '../dist/team/goalContracts.js';
import { eventually, goalHost, success } from './fixtures/autonomous-goal-host.ts';

test('canonical primary task references bind dependency notifications to the child task, preserving ordinary commands', async t => {
  const f = await goalHost(t, { capture: true });
  await f.open('lead'); await f.open('worker');
  const ordinary = success<CommandReceipt>(await f.rpc('team.execute', { operation: 'task.create',
    payload: { subject: 'TEST ordinary unrelated backlog' } }, 'TEST-provenance-ordinary'));
  assert.equal(ordinary.phase, 'completed');
  assert.equal(ordinary.goal, undefined);
  assert.equal(f.goal(), undefined);
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST finish the two dependent artifacts', actionMode: 'delegate',
    autonomousGoal: { durationHours: 12, maxAttempts: 12 } } }, 'TEST-provenance-intake'));
  await eventually(() => f.session().submits.length === 1, 'original goal reaches the lead');
  const parent = await f.tool('lead', 'task_create', { commandId: 'TEST-provenance-parent',
    subject: 'TEST prerequisite artifact', owner: 'worker', descriptionTaskRefs: [{
      taskId: ordinary.effects.taskId, displayId: ordinary.effects.taskId,
      teamName: f.selected.teams[0]!.binding.teamName,
    }] }) as CommandReceipt;
  const child = await f.tool('lead', 'task_create', { commandId: 'TEST-provenance-child',
    subject: 'TEST dependent artifact', owner: 'worker', blockedBy: [parent.effects.taskId] }) as CommandReceipt;
  assert.equal(parent.phase, 'completed'); assert.equal(child.phase, 'completed');
  const plan = (commandId: string) => f.teamStore.fenced(() => f.teamStore.read<{
    notifications: { taskId?: string; messageId: string }[];
  }>(`task-plans/${digest(commandId)}.json`)!);
  assert.equal(plan(parent.commandId).notifications[0]!.taskId, parent.effects.taskId,
    'a context reference cannot replace the canonical notification task');
  assert.equal(plan(child.commandId).notifications.length, 0, 'unresolved dependency remains quiet');
  await eventually(() => f.session('worker').submits.length === 1, 'original parent assignment starts');
  await f.tool('worker', 'task_start', { commandId: 'TEST-provenance-start', taskId: parent.effects.taskId });
  const completion = await f.tool('worker', 'task_complete', { commandId: 'TEST-provenance-complete',
    taskId: parent.effects.taskId }) as CommandReceipt;
  assert.equal(completion.phase, 'completed');
  assert.deepEqual(plan(completion.commandId).notifications.map(row => row.taskId), [child.effects.taskId],
    'the child task is the notification cause, independently of the completing command task');
  f.session('worker').finish(0);
  await eventually(() => f.session('worker').submits.length === 2, 'exact dependency notification starts');
  await f.captureWrite('worker', 1, 'TEST child artifact from the original dependency notification\n');
  const captured = await new AgentChangeLedgerReader().readAgentChangesWithEvidence({
    teamName: f.selected.teams[0]!.binding.teamName, memberName: 'worker', actorId: 'worker-id',
    projectDir: evidenceProjectDir(f.root, f.selected.teams[0]!.binding.teamName), projectPath: f.workspace,
  });
  assert.ok(captured.evidence.some(event => {
    const cause = event.causalBinding as Record<string, unknown>;
    return cause.inputId === f.session('worker').submits[1]!.inputId &&
      cause.goalTaskCommandId === completion.commandId && cause.goalTaskId === child.effects.taskId;
  }), 'real captured file effect retains the exact child task and original producing receipt');
  f.session('worker').finish(1);
});


test('automatic task continuation keeps later file effects in task review evidence without granting task-start authority', async t => {
  const f = await goalHost(t, { capture: true, review: true });
  await f.open('lead'); await f.open('worker');
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST keep automatic task continuation evidence attributable', actionMode: 'delegate',
    autonomousGoal: { durationHours: 12, maxAttempts: 12 } } }, 'TEST-continuation-intake'));
  await eventually(() => f.session().submits.length === 1, 'original goal input reaches the lead');
  const task = await f.tool('lead', 'task_create', { commandId: 'TEST-continuation-task',
    subject: 'TEST task with an automatic continuation', owner: 'worker' }) as CommandReceipt;
  assert.equal(task.phase, 'completed');
  const taskId = task.effects.taskId as string;
  await eventually(() => f.session('worker').submits.length === 1, 'canonical task notification reaches the worker');
  await f.tool('worker', 'task_start', { commandId: 'TEST-continuation-start', taskId });
  await f.captureWrite('worker', 0, 'TEST initial task implementation\n');
  f.session('worker').finish(0);
  await eventually(() => f.session('worker').submits.length === 2,
    'an in-progress task receives its automatic continuation');

  const continuationInput = f.session('worker').submits[1]!;
  const continuationIntent = f.teamStore.fenced(() =>
    f.teamStore.read<DeliveryIntent>(`outbox/${continuationInput.inputId}.json`)!);
  const continuationReceipt = f.teamStore.fenced(() =>
    f.teamStore.read<CommandReceipt>(`commands/${digest(continuationIntent.commandId)}.json`)!);
  const origin = continuationReceipt.goal;
  assert.ok(origin?.kind === 'continuation' && origin.continuation);
  assert.ok(origin.source, 'the authenticated continuation retains its original input source');
  assert.equal(continuationReceipt.command.operation, 'message.send');
  assert.ok(origin.continuation.obligationKey.startsWith(`task:${taskId}:`),
    'the canonical continuation key also retains work/review-cycle/member identity');
  assert.equal(origin.continuation.obligationKey.split(':')[1], taskId,
    'the evidence resolver extracts only the canonical task ID');

  await f.captureWrite('worker', 1, 'TEST implementation from automatic continuation\n');
  const projectDir = evidenceProjectDir(f.root, f.selected.teams[0]!.binding.teamName);
  const taskEventsDirectory = join(projectDir, '.board-task-changes', 'events');
  const taskEvents = readdirSync(taskEventsDirectory).flatMap(name =>
    readFileSync(join(taskEventsDirectory, name), 'utf8').trim().split('\n').filter(Boolean)
      .map(line => JSON.parse(line) as Record<string, unknown>));
  const continuationEvent = taskEvents.find(event =>
    event.taskId === taskId && event.toolUseId === 'TEST-file-write-2');
  assert.ok(continuationEvent, 'continuation file effect is written to the canonical task journal');
  const cause = continuationEvent.causalBinding as Record<string, unknown>;
  assert.equal(cause.goalTaskCommandId, continuationReceipt.commandId);
  assert.equal(cause.goalTaskId, taskId);
  assert.equal(cause.inputId, continuationInput.inputId);
  assert.equal(Object.hasOwn(cause, 'taskId'), false,
    'evidence-only task attribution is not a TaskStartCause');

  const taskChanges = await new TaskChangeLedgerReader().readTaskChanges({
    teamName: f.selected.teams[0]!.binding.teamName, taskId, projectDir,
    projectPath: f.workspace, includeDetails: true,
  });
  assert.ok(taskChanges?.files.some(file =>
    file.snippets.some(snippet => snippet.toolUseId === 'TEST-file-write-2')),
  'the canonical task reader sees the continuation implementation change');

  const hostReview = success<{ value: { files: { snippets: { toolUseId: string }[] }[] } }>(
    await f.rpc('team.review.getTaskChanges', { taskId, options: { summaryOnly: false } },
      'TEST-continuation-host-review')
  );
  assert.ok(hostReview.value.files.some(file =>
    file.snippets.some(snippet => snippet.toolUseId === 'TEST-file-write-2')),
  'HostTeamReview validates and returns the continuation evidence');

  const sourceInputId = origin.source.inputId;
  const sourcePath = `outbox/${sourceInputId}.json`;
  const sourceIntent = f.teamStore.fenced(() => f.teamStore.read<DeliveryIntent>(sourcePath)!);
  const tamperedSource = { ...sourceIntent,
    binding: { ...sourceIntent.binding, memberId: 'TEST-foreign-member' } };
  f.teamStore.fenced(() => f.teamStore.write(sourcePath, tamperedSource));
  let tamperedReview: unknown;
  try {
    tamperedReview = await f.rpc('team.review.getTaskChanges',
      { taskId, options: { summaryOnly: false } }, 'TEST-continuation-host-review-tampered-source');
  } finally {
    f.teamStore.fenced(() => f.teamStore.write(sourcePath, sourceIntent));
  }
  assert.deepEqual(tamperedReview, { ok: false, code: 'hold', outcome: 'unknown' },
    'a changed original source binding cannot be reused to attribute continuation evidence');

  const completion = await f.tool('worker', 'task_complete', {
    commandId: 'TEST-continuation-complete', taskId,
  }) as CommandReceipt;
  assert.equal(completion.phase, 'completed',
    'the existing message/DO authority remains intact for the continuation');
  f.session('worker').finish(1);
  await eventually(() => f.runtime('worker')?.inputs[1]?.terminal === 'succeeded',
    'the exact continuation input settles before goal evidence acceptance');
  const proposal = await f.tool('lead', 'goal_propose', {
    commandId: 'TEST-continuation-final',
    result: 'TEST final result includes the automatic continuation artifact',
  }) as GoalStatus;
  assert.equal(proposal.disposition, 'finalizing',
    'goal progress evidence accepts the same authenticated continuation receipt');
  f.session('lead').finish(0);
  await eventually(() => f.goal()?.published === true,
    'goal completion validates the task continuation evidence and publishes once');
});


test('automatic continuation authenticates a different source member and task independently from its target', async t => {
  const f = await goalHost(t, { capture: true, review: true });
  await f.open('lead'); await f.open('worker');
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST source task B remains distinct from target task A', actionMode: 'delegate',
    autonomousGoal: { durationHours: 12, maxAttempts: 12 } } }, 'TEST-source-separation-intake'));
  await eventually(() => f.session('lead').submits.length === 1, 'goal intake reaches the lead');

  const sourceTask = await f.tool('lead', 'task_create', { commandId: 'TEST-source-task-B',
    subject: 'TEST source task B', owner: 'lead' }) as CommandReceipt;
  assert.equal(sourceTask.phase, 'completed');
  const sourceTaskId = sourceTask.effects.taskId as string;
  await eventually(() => f.session('lead').submits.length === 2,
    'the source task notification is delivered to the lead');
  f.session('lead').finish(0);
  const sourceStart = await f.tool('lead', 'task_start', {
    commandId: 'TEST-source-task-B-start', taskId: sourceTaskId, notification: 'user',
  }) as CommandReceipt;
  assert.equal(sourceStart.phase, 'completed');
  await f.captureWrite('lead', 1, 'TEST source task B implementation\n');
  const sourceComplete = await f.tool('lead', 'task_complete', {
    commandId: 'TEST-source-task-B-complete', taskId: sourceTaskId,
  }) as CommandReceipt;
  assert.equal(sourceComplete.phase, 'completed');
  f.session('lead').finish(1);
  await eventually(() => f.runtime('lead')?.inputs[1]?.terminal === 'succeeded',
    'the different source member input settles before target task creation');

  const targetTask = await f.tool('lead', 'task_create', { commandId: 'TEST-target-task-A',
    subject: 'TEST target task A', owner: 'worker', notifyOwner: false }) as CommandReceipt;
  assert.equal(targetTask.phase, 'completed');
  const targetTaskId = targetTask.effects.taskId as string;
  const targetStart = await f.tool('lead', 'task_start', {
    commandId: 'TEST-target-task-A-start', taskId: targetTaskId, notification: 'user',
  }) as CommandReceipt;
  assert.equal(targetStart.phase, 'completed');
  await eventually(() => f.session('worker').submits.length === 1,
    'the target worker receives only the automatic continuation');

  const continuationInput = f.session('worker').submits[0]!;
  const continuationIntent = f.teamStore.fenced(() =>
    f.teamStore.read<DeliveryIntent>(`outbox/${continuationInput.inputId}.json`)!);
  const continuationReceipt = f.teamStore.fenced(() =>
    f.teamStore.read<CommandReceipt>(`commands/${digest(continuationIntent.commandId)}.json`)!);
  const origin = continuationReceipt.goal;
  assert.ok(origin?.kind === 'continuation' && origin.continuation && origin.source);
  assert.equal(origin.source.inputId, f.session('lead').submits[1]!.inputId);
  const sourceIntent = f.teamStore.fenced(() =>
    f.teamStore.read<DeliveryIntent>(`outbox/${origin.source.inputId}.json`)!);
  const sourceReceipt = f.teamStore.fenced(() =>
    f.teamStore.read<CommandReceipt>(`commands/${digest(sourceIntent.commandId)}.json`)!);
  assert.equal(sourceIntent.binding.memberId, 'lead-id');
  assert.equal(sourceReceipt.effects.taskId, sourceTaskId);
  assert.notEqual(sourceReceipt.effects.taskId, targetTaskId);
  assert.equal(origin.continuation.obligationKey.split(':')[1], targetTaskId);

  await f.captureWrite('worker', 0, 'TEST target task A implementation from continuation\n');
  const projectDir = evidenceProjectDir(f.root, f.selected.teams[0]!.binding.teamName);
  const taskEventsDirectory = join(projectDir, '.board-task-changes', 'events');
  const taskEvents = readdirSync(taskEventsDirectory).flatMap(name =>
    readFileSync(join(taskEventsDirectory, name), 'utf8').trim().split('\n').filter(Boolean)
      .map(line => JSON.parse(line) as Record<string, unknown>));
  assert.ok(taskEvents.some(event => event.taskId === targetTaskId && event.toolUseId === 'TEST-file-write-2'));
  assert.ok(!taskEvents.some(event => event.taskId === targetTaskId && event.toolUseId === 'TEST-file-write-1'),
    'the source member/task artifact is not reassigned to the target task');

  const hostReview = success<{ value: { files: { snippets: { toolUseId: string }[] }[] } }>(
    await f.rpc('team.review.getTaskChanges', { taskId: targetTaskId, options: { summaryOnly: false } },
      'TEST-source-separation-host-review')
  );
  assert.ok(hostReview.value.files.some(file =>
    file.snippets.some(snippet => snippet.toolUseId === 'TEST-file-write-2')));
  assert.ok(hostReview.value.files.every(file =>
    file.snippets.every(snippet => snippet.toolUseId !== 'TEST-file-write-1')));

  const targetComplete = await f.tool('worker', 'task_complete', {
    commandId: 'TEST-target-task-A-complete', taskId: targetTaskId,
  }) as CommandReceipt;
  assert.equal(targetComplete.phase, 'completed');
  f.session('worker').finish(0);
  await eventually(() => f.runtime('worker')?.inputs[0]?.terminal === 'succeeded',
    'the target continuation settles after its task is completed');
  const proposal = await f.tool('lead', 'goal_propose', {
    commandId: 'TEST-source-separation-final',
    result: 'TEST final result preserves distinct source and target task evidence',
  }) as GoalStatus;
  assert.equal(proposal.disposition, 'finalizing');
  await eventually(() => f.goal()?.published === true,
    'goal completion accepts the distinct authenticated source and target tasks');
});

test('unknown original task effect blocks reassignment publication; original settlement preserves evidence and permits handoff', async t => {
  const f = await goalHost(t, { capture: true });
  await f.open('lead'); await f.open('worker');
  success(await f.rpc('team.execute', { operation: 'task.create', payload: {
    subject: 'TEST unrelated backlog avoids board-wide completion notification',
  } }, 'TEST-reassignment-ordinary'));
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST finish the exact artifact with a verified owner handoff', actionMode: 'delegate',
    autonomousGoal: { durationHours: 12, maxAttempts: 12 } } }, 'TEST-reassignment-intake'));
  await eventually(() => f.session().submits.length === 1, 'original lead input starts');
  const task = await f.tool('lead', 'task_create', { commandId: 'TEST-reassignment-task',
    subject: 'TEST artifact needing a safe owner handoff', owner: 'worker' }) as CommandReceipt;
  assert.equal(task.phase, 'completed');
  await eventually(() => f.session('worker').submits.length === 1, 'original worker input starts');
  await f.captureWrite('worker', 0, 'TEST original worker artifact retained across handoff\n');
  const originalInput = f.session('worker').submits[0]!.inputId;
  f.session('worker').finish(0, 'unknown');
  await eventually(() => f.runtime('worker')!.inputs[0]!.phase === 'unknown', 'original uncertainty is durable');
  const assignmentId = 'TEST-reassignment-handoff';
  assert.deepEqual(await f.rpc('team.execute', { operation: 'task.assign',
    payload: { taskId: task.effects.taskId, owner: 'lead' } }, assignmentId),
  { ok: false, code: 'hold', outcome: 'unknown' }, 'the original command remains unresolved, never falsely successful');
  const held = f.teamStore.fenced(() => f.teamStore.read<CommandReceipt>(`commands/${digest(assignmentId)}.json`)!);
  assert.equal(held.phase, 'held');
  assert.equal((await f.tool('lead', 'task_get', { taskId: task.effects.taskId }) as { owner: string }).owner, 'worker');
  assert.equal(f.session('worker').submits.length, 1, 'unknown original is neither replaced nor replayed');
  assert.ok(f.goal()!.debits[originalInput]);
  // Only an actual event from that original native operation settles the uncertainty.
  f.session('worker').finish(0);
  await eventually(() => f.teamStore.fenced(() => f.teamStore.read<CommandReceipt>(
    `commands/${digest(assignmentId)}.json`)?.phase === 'completed'), 'original handoff publishes after proven settlement');
  assert.equal((await f.tool('lead', 'task_get', { taskId: task.effects.taskId }) as { owner: string }).owner, 'lead');
  await eventually(() => f.session('worker').submits.length === 2, 'existing old-owner handoff notification is preserved');
  assert.match(f.session('worker').submits[1]!.content, /reassigned away from you/u);
  f.session('worker').finish(1);
  await f.tool('lead', 'task_start', { commandId: 'TEST-reassignment-lead-start', taskId: task.effects.taskId });
  await f.tool('lead', 'task_complete', { commandId: 'TEST-reassignment-lead-complete', taskId: task.effects.taskId });
  assert.equal((await f.tool('lead', 'goal_propose', { commandId: 'TEST-reassignment-propose',
    result: 'TEST verified original artifact after the exact owner handoff' }) as GoalStatus).disposition, 'finalizing');
  f.session().finish(0);
  await eventually(() => f.goal()?.published === true, 'historical original artifact evidence remains verifiable after handoff');
  assert.equal(f.runtime('worker')!.inputs[0]!.terminal, 'succeeded');
  assert.ok(f.goal()!.debits[originalInput], 'the original charged witness is never refunded or rewritten');
});
