import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { AgentChangeLedgerReader, TaskChangeLedgerReader } from '@agent-teams/task-change-ledger';
import { evidenceProjectDir } from '../dist/evidence/evidenceProjectDir.js';
import { validateCommandEntry } from '../dist/team/commandEntries.js';
import { digest } from '../dist/team/identity.js';
import { teamCommandFingerprint } from '../dist/team/teamCommandFingerprint.js';
import { TeamGoals } from '../dist/team/TeamGoals.js';
import type { CommandReceipt, DeliveryIntent } from '../dist/team/contracts.js';
import type { GoalContinuation, GoalStatus } from '../dist/team/goalContracts.js';
import { eventually, goalHost, success } from './fixtures/autonomous-goal-host.ts';

test('canonical primary task references bind dependency notifications to the child task, preserving ordinary commands', async t => {
  const f = await goalHost(t, { capture: true, review: true });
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
  const notificationInput = f.session('worker').submits[1]!;
  const delivery = f.teamStore.fenced(() => f.teamStore.read<DeliveryIntent>(
    `outbox/${notificationInput.inputId}.json`)!);
  assert.equal(delivery.commandId, completion.commandId);
  assert.notEqual(delivery.deliveryId, completion.effects.deliveryId,
    'a task notification has its own delivery identity, not the command message effect');
  const hostReview = success<{ value: { files: { snippets: { toolUseId: string }[] }[] } }>(
    await f.rpc('team.review.getTaskChanges', { taskId: child.effects.taskId, options: { summaryOnly: false } },
      'TEST-provenance-dependency-host-review'));
  assert.ok(hostReview.value.files.some(file =>
    file.snippets.some(snippet => snippet.toolUseId === 'TEST-file-write-1')),
  'Host task review accepts the original dependency notification, not just continuation messages');
  const childStart = await f.tool('worker', 'task_start', {
    commandId: 'TEST-provenance-child-start', taskId: child.effects.taskId,
  }) as CommandReceipt;
  assert.equal(childStart.phase, 'completed');
  const childComplete = await f.tool('worker', 'task_complete', {
    commandId: 'TEST-provenance-child-complete', taskId: child.effects.taskId,
  }) as CommandReceipt;
  assert.equal(childComplete.phase, 'completed');
  f.session('worker').finish(1);
  await eventually(() => f.runtime('worker')?.inputs[1]?.terminal === 'succeeded',
    'the original dependency notification settles before goal acceptance');
  const proposal = await f.tool('lead', 'goal_propose', {
    commandId: 'TEST-provenance-final', result: 'TEST final result includes the original dependent task artifact',
  }) as GoalStatus;
  assert.equal(proposal.disposition, 'finalizing');
  f.session('lead').finish(0);
  await eventually(() => f.goal()?.published === true,
    'the original task notification evidence passes final goal verification');
  const accepted = f.goal()!;
  assert.equal(accepted.disposition, 'accepted');
  assert.ok(accepted.proposal?.resultMessageId);
  const page = success<{ messages: { messageId?: string }[] }>(await f.rpc('team.messages.page', {}));
  assert.equal(page.messages.filter(message => message.messageId === accepted.proposal!.resultMessageId).length, 1,
    'the verified dependent task result has one original final publication');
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

  const sourceCommandPath = `commands/${digest(sourceIntent.commandId)}.json`;
  const sourceCommand = f.teamStore.fenced(() => f.teamStore.read<CommandReceipt>(sourceCommandPath)!);
  assert.equal(sourceCommand.goal?.goalId, origin.goalId);
  assert.equal(sourceCommand.goal?.revision, origin.revision);
  const differentGoalSource: CommandReceipt = { ...sourceCommand,
    goal: { ...sourceCommand.goal!, goalId: 'TEST-unrelated-goal' } };
  differentGoalSource.fingerprint = teamCommandFingerprint(differentGoalSource);
  assert.doesNotThrow(() => validateCommandEntry(differentGoalSource),
    'the cross-goal source has a valid receipt fingerprint, so checksum refusal cannot satisfy this case');
  const mutations: { name: string; path: string;
    original: DeliveryIntent | CommandReceipt; changed: DeliveryIntent | CommandReceipt }[] = [
    { name: 'content', path: sourcePath, original: sourceIntent,
      changed: { ...sourceIntent, content: sourceIntent.content + '\nTEST changed original content' } },
    { name: 'goal', path: sourceCommandPath, original: sourceCommand,
      changed: differentGoalSource },
  ];
  for (const mutation of mutations) {
    f.teamStore.fenced(() => f.teamStore.write(mutation.path, mutation.changed));
    let refusedReview: unknown;
    try {
      refusedReview = await f.rpc('team.review.getTaskChanges', { taskId, options: { summaryOnly: false } },
        `TEST-continuation-host-review-changed-source-${mutation.name}`);
    } finally {
      f.teamStore.fenced(() => f.teamStore.write(mutation.path, mutation.original));
    }
    assert.deepEqual(refusedReview, { ok: false, code: 'hold', outcome: 'unknown' },
      `a changed original source ${mutation.name} cannot be reused to attribute continuation evidence`);
  }

  const completion = await f.tool('worker', 'task_complete', {
    commandId: 'TEST-continuation-complete', taskId,
  }) as CommandReceipt;
  assert.equal(completion.phase, 'completed',
    'the existing message/DO authority remains intact for the continuation');
  f.session('worker').finish(1);
  await eventually(() => f.runtime('worker')?.inputs[1]?.terminal === 'succeeded',
    'the exact continuation input settles before goal evidence acceptance');
  const queuedLeadInput = f.runtime('lead')!.inputs[1]!;
  assert.equal(queuedLeadInput.phase, 'admitted');
  const queuedLeadIntent = f.teamStore.fenced(() =>
    f.teamStore.read<DeliveryIntent>(`outbox/${queuedLeadInput.intent.inputId}.json`)!);
  assert.equal(queuedLeadIntent.commandId, completion.commandId,
    'the queued original lead follow-up belongs to the worker task completion');
  const heldProposal = await f.tool('lead', 'goal_propose', {
    commandId: 'TEST-continuation-final',
    result: 'TEST final result includes the automatic continuation artifact',
  });
  assert.deepEqual(heldProposal, { error: { code: 'hold', reason: 'inputs-unsettled' } },
    'goal evidence acceptance waits for the original admitted lead follow-up');
  f.session('lead').finish(0);
  await eventually(() => f.session('lead').submits.length === 2 &&
    f.runtime('lead')?.inputs[1]?.phase === 'consumed',
  'the exact original lead follow-up is consumed before proposal');
  assert.equal(f.session('lead').submits[1]!.inputId, queuedLeadInput.intent.inputId);
  const proposal = await f.tool('lead', 'goal_propose', {
    commandId: 'TEST-continuation-final-after-lead-followup',
    result: 'TEST final result includes the automatic continuation artifact',
  }) as GoalStatus;
  assert.equal(proposal.disposition, 'finalizing',
    `goal progress evidence accepts the same authenticated continuation receipt: ${JSON.stringify(proposal)}`);
  f.session('lead').finish(1);
  await eventually(() => f.goal()?.published === true,
    'goal completion validates the task continuation evidence and publishes once');
});


test('canonical continuation evidence authenticates a different source member and task independently from its target', async t => {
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
  const sourceStart = success<CommandReceipt>(await f.rpc('team.execute', {
    operation: 'task.start', payload: { taskId: sourceTaskId, notification: 'user' },
  }, 'TEST-source-task-B-start'));
  assert.equal(sourceStart.phase, 'completed');
  f.session('lead').finish(0);
  await eventually(() => f.session('lead').submits.length === 2,
    'the source task notification is delivered to the lead');
  await f.captureWrite('lead', 1, 'TEST source task B implementation\n');

  // Hold only the controlled provider boundary until the genuine source turn settles.
  f.session('worker').ready = false;
  const targetTask = f.contexts.get('lead')!.connection.execute({ commandId: 'TEST-target-task-A',
    operation: 'task.create', payload: { subject: 'TEST target task A', owner: 'worker', notifyOwner: false } });
  assert.equal(targetTask.phase, 'completed', JSON.stringify(targetTask));
  assert.equal(targetTask.goal?.source?.inputId, f.session('lead').submits[1]!.inputId);
  const targetTaskId = targetTask.effects.taskId as string;
  const sourceComplete = await f.tool('lead', 'task_complete', {
    commandId: 'TEST-source-task-B-complete', taskId: sourceTaskId,
  }) as CommandReceipt;
  assert.equal(sourceComplete.phase, 'completed');
  f.session('lead').finish(1);
  await eventually(() => f.runtime('lead')?.inputs[1]?.terminal === 'succeeded',
    'the different source member input settles before target continuation');
  const targetStart = success<CommandReceipt>(await f.rpc('team.execute', {
    operation: 'task.lifecycle', payload: { taskId: targetTaskId, action: 'start' },
  }, 'TEST-target-task-A-start'));
  assert.equal(targetStart.phase, 'completed');
  const originalSource = f.runtime('lead')!.inputs[1]!;
  assert.equal(originalSource.phase, 'terminal');
  const continueGoal = TeamGoals.prototype.continue;
  // Exercise canonical evidence validation for this genuine historical task source;
  // automatic scheduler source preference is not the boundary under test.
  const selectedContinuation = t.mock.method(TeamGoals.prototype, 'continue', function (this: TeamGoals, next: GoalContinuation) {
    return continueGoal.call(this, next.target.memberId === 'worker-id' ? { ...next, source: {
      binding: originalSource.intent.binding, inputId: originalSource.intent.inputId,
      operationRef: originalSource.operationRef, inputFingerprint: originalSource.fingerprint,
    } } : next);
  });
  t.after(() => selectedContinuation.mock.restore());
  assert.equal(f.session('worker').submits.length, 0);
  f.session('worker').ready = true;
  f.contexts.get('worker')!.onProgress();
  await eventually(() => f.session('worker').submits.length === 1,
    'the target worker receives only the canonical continuation');

  const continuationInput = f.session('worker').submits[0]!;
  const continuationIntent = f.teamStore.fenced(() =>
    f.teamStore.read<DeliveryIntent>(`outbox/${continuationInput.inputId}.json`)!);
  const continuationReceipt = f.teamStore.fenced(() =>
    f.teamStore.read<CommandReceipt>(`commands/${digest(continuationIntent.commandId)}.json`)!);
  const origin = continuationReceipt.goal;
  assert.ok(origin?.kind === 'continuation' && origin.continuation && origin.source);
  const sourceInputId = origin.source.inputId;
  assert.equal(sourceInputId, f.session('lead').submits[1]!.inputId);
  const sourceIntent = f.teamStore.fenced(() =>
    f.teamStore.read<DeliveryIntent>(`outbox/${sourceInputId}.json`)!);
  const sourceReceipt = f.teamStore.fenced(() =>
    f.teamStore.read<CommandReceipt>(`commands/${digest(sourceIntent.commandId)}.json`)!);
  assert.equal(sourceIntent.binding.memberId, 'lead-id');
  assert.ok(sourceReceipt.command.operation === 'task.start');
  assert.equal(sourceReceipt.command.payload.taskId, sourceTaskId);
  assert.notEqual(sourceReceipt.command.payload.taskId, targetTaskId);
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
  await eventually(() => f.session('lead').submits.length === 3 &&
    f.runtime('lead')?.inputs[2]?.phase === 'consumed',
  'the original target completion notification reaches the lead');
  const leadFollowup = f.teamStore.fenced(() =>
    f.teamStore.read<DeliveryIntent>(`outbox/${f.session('lead').submits[2]!.inputId}.json`)!);
  assert.equal(leadFollowup.commandId, targetComplete.commandId);
  const proposal = await f.tool('lead', 'goal_propose', {
    commandId: 'TEST-source-separation-final',
    result: 'TEST final result preserves distinct source and target task evidence',
  }) as GoalStatus;
  assert.equal(proposal.disposition, 'finalizing', JSON.stringify(proposal));
  f.session('lead').finish(2);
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

test('ordinary human task start retains its notification-specific delivery identity in Host review', async t => {
  const f = await goalHost(t, { capture: true, review: true });
  await f.open('lead'); await f.open('worker');
  const receipt = success<CommandReceipt>(await f.rpc('team.execute', { operation: 'task.create',
    payload: { subject: 'TEST ordinary immediate task', owner: 'worker', startImmediately: true } },
  'TEST-ordinary-task-review-create'));
  assert.equal(receipt.phase, 'completed');
  assert.equal(receipt.goal, undefined);
  const taskId = receipt.effects.taskId as string;
  await eventually(() => f.session('worker').submits.length === 1, 'original ordinary task notification reaches worker');
  const input = f.session('worker').submits[0]!;
  const outbox = f.teamStore.fenced(() => f.teamStore.read<DeliveryIntent>(`outbox/${input.inputId}.json`)!);
  assert.equal(outbox.commandId, receipt.commandId);
  assert.notEqual(outbox.deliveryId, receipt.effects.deliveryId,
    'ordinary task notification uses its own canonical delivery ID');
  await f.captureWrite('worker', 0, 'TEST ordinary task implementation\n');
  const changes = await new TaskChangeLedgerReader().readTaskChanges({
    teamName: f.selected.teams[0]!.binding.teamName, taskId,
    projectDir: evidenceProjectDir(f.root, f.selected.teams[0]!.binding.teamName),
    projectPath: f.workspace, includeDetails: true,
  });
  assert.ok(changes?.files.some(file =>
    file.snippets.some(snippet => snippet.toolUseId === 'TEST-file-write-1')));
  const readReview = (id: string) => f.rpc('team.review.getTaskChanges',
    { taskId, options: { summaryOnly: false } }, id);
  const result = success<{ value: { computedAt: string; files: { snippets: { toolUseId: string }[] }[] } }>(
    await readReview('TEST-ordinary-task-review-original'));
  assert.ok(result.value.files.some(file =>
    file.snippets.some(snippet => snippet.toolUseId === 'TEST-file-write-1')));
  const key = `task-obligations/${digest(receipt.commandId)}.json`;
  const obligations = f.teamStore.fenced(() => f.teamStore.read<{
    fingerprint: string; deliveries: DeliveryIntent[];
  }>(key)!);
  assert.equal(obligations.deliveries.filter(row => row.deliveryId === outbox.deliveryId).length, 1);
  f.teamStore.fenced(() => f.teamStore.write(key, { ...obligations,
    deliveries: obligations.deliveries.filter(row => row.deliveryId !== outbox.deliveryId) }));
  try {
    assert.deepEqual(await readReview('TEST-ordinary-task-review-missing-obligation'),
      { ok: false, code: 'hold', outcome: 'unknown' },
      'a correct notification ID alone must not bypass the original task obligation');
  } finally {
    f.teamStore.fenced(() => f.teamStore.write(key, obligations));
  }
  const restored = success<typeof result>(await readReview('TEST-ordinary-task-review-restored-obligation'));
  assert.ok(Number.isFinite(Date.parse(result.value.computedAt)));
  assert.ok(Number.isFinite(Date.parse(restored.value.computedAt)));
  assert.deepEqual({ ...restored, value: { ...restored.value, computedAt: result.value.computedAt } }, result,
    'restoring the exact original notification obligation restores the same review evidence');
  f.session('worker').finish(0);
});
