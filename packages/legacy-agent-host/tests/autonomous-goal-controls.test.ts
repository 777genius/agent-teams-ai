import assert from 'node:assert/strict';
import { test } from 'node:test';

import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import type { GoalRecord, GoalStatus } from '../dist/team/goalContracts.js';
import { eventually, goalHost, success } from './fixtures/autonomous-goal-host.ts';

test('Stop during finalization suppresses its late publication and explicit Resume requires a fresh original proposal', async t => {
  const f = await goalHost(t);
  await f.open('lead');
  await f.open('worker');
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST stop before final publication', actionMode: 'do',
    autonomousGoal: { durationHours: 12, maxAttempts: 8 } } }, 'TEST-finalizing-stop-intake'));
  await eventually(() => f.session().submits.length === 1, 'original goal input starts');
  assert.equal((await f.tool('lead', 'goal_propose', {
    commandId: 'TEST-finalizing-stop-old', result: 'TEST original result suppressed by Stop',
  }) as GoalStatus).disposition, 'finalizing');
  const oldResultId = f.goal()!.proposal!.resultMessageId;
  const originalGoal = f.goal()!;
  const stop = { goalId: originalGoal.goalId, expectedRevision: originalGoal.revision, action: 'stop' };
  const stopped = success<GoalStatus>(await f.rpc('team.goal.control', stop, 'TEST-finalizing-stop'));
  assert.equal(stopped.disposition, 'stopped');
  assert.deepEqual(success(await f.rpc('team.goal.control', stop, 'TEST-finalizing-stop')), stopped);
  f.session().finish(0);
  await eventually(() => f.runtime('lead')?.inputs[0]?.terminal === 'succeeded', 'original proposer settles after Stop');
  assert.notEqual(f.goal()!.published, true);
  assert.equal(f.session().submits.length, 1);
  const current = f.goal()!;
  success(await f.rpc('team.goal.control', { goalId: current.goalId,
    expectedRevision: current.revision, action: 'resume' }, 'TEST-finalizing-resume'));
  await eventually(() => f.session().submits.length === 2, 'explicit Resume creates one fresh verification input');
  assert.equal(f.goal()!.goalId, originalGoal.goalId);
  assert.equal(f.goal()!.proposal, undefined);
  assert.equal((await f.tool('lead', 'goal_propose', {
    commandId: 'TEST-finalizing-stop-new', result: 'TEST fresh result after explicit Resume',
  }) as GoalStatus).disposition, 'finalizing');
  f.session().finish(1);
  await eventually(() => f.goal()?.published === true, 'fresh proposal finishes after its original terminal');
  const page = success<{ messages: { messageId?: string }[] }>(await f.rpc('team.messages.page', {}));
  assert.equal(page.messages.filter(row => row.messageId === oldResultId).length, 0);
  assert.equal(page.messages.filter(row => row.messageId === f.goal()!.proposal!.resultMessageId).length, 1);
});

test('observed expiry survives wall-clock rollback and only explicit extension reopens attempts while a produced result may finish', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-27T12:00:00.000Z') });
  const f = await goalHost(t);
  await f.open('lead');
  await f.open('worker');
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST bounded work across a wall-clock rollback', actionMode: 'do',
    autonomousGoal: { durationHours: 1, maxAttempts: 8 } } }, 'TEST-clock-intake'));
  await eventually(() => f.session().submits.length === 1, 'original input begins within the deadline');
  t.mock.timers.tick(60 * 60_000 + 1);
  f.contexts.get('lead')!.onProgress();
  await eventually(() => f.goal()?.deadlineReached === true, 'the production pump durably observes original expiry');
  t.mock.timers.setTime(Date.parse('2026-11-27T12:30:00.000Z'));
  f.session().finish(0);
  await eventually(() => f.runtime('lead')?.inputs[0]?.terminal === 'succeeded', 'original input settles after clock rollback');
  for (let read = 0; read < 3; read++) {
    const status = success<{ autonomousGoal: GoalStatus }>(await f.rpc('team.snapshot', {})).autonomousGoal;
    assert.equal(status.reason, 'deadline-reached');
  }
  assert.equal(f.goal()!.deadlineReached, true);
  assert.equal(f.session().submits.length, 1, 'clock rollback cannot silently reopen authorization');
  const current = f.goal()!;
  const extension = { goalId: current.goalId, expectedRevision: current.revision,
    action: 'extend', deadlineAt: '2026-11-27T14:30:00.000Z' };
  const extended = success<GoalStatus>(await f.rpc('team.goal.control', extension, 'TEST-clock-extend'));
  assert.deepEqual(success(await f.rpc('team.goal.control', extension, 'TEST-clock-extend')), extended);
  await eventually(() => f.session().submits.length === 2, 'explicit future deadline permits one new original attempt');
  assert.notEqual(f.goal()!.deadlineReached, true);
  assert.equal((await f.tool('lead', 'goal_propose', {
    commandId: 'TEST-clock-final', result: 'TEST result produced before the extended deadline',
  }) as GoalStatus).disposition, 'finalizing');
  const attempts = Object.keys(f.goal()!.debits).length;
  t.mock.timers.setTime(Date.parse('2026-11-27T14:30:00.001Z'));
  f.session().finish(1);
  await eventually(() => f.goal()?.published === true, 'expiry cannot discard an already produced quiescent final result');
  assert.equal(Object.keys(f.goal()!.debits).length, attempts);
  assert.equal(f.session().submits.length, 2);
});

test('Stop retires an admitted automatic head without refunding its debit or stranding ordinary user input', async t => {
  const f = await goalHost(t);
  await f.open('lead');
  await f.open('worker');
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST stop an admitted but unclaimed continuation', actionMode: 'do',
    autonomousGoal: { durationHours: 12, maxAttempts: 8 } } }, 'TEST-queued-stop-intake'));
  await eventually(() => f.session().submits.length === 1, 'original intake starts');
  const originalWrite = TeamOwnerStore.prototype.write;
  const originalGoalId = f.goal()!.goalId;
  let blocked = false;
  t.mock.method(TeamOwnerStore.prototype, 'write', function(this: TeamOwnerStore, name: string, value: unknown) {
    originalWrite.call(this, name, value);
    const state = value as { autonomousGoal?: GoalRecord };
    if (!blocked && this.directory === f.teamStore.directory && name === 'state.json' &&
        state.autonomousGoal?.goalId === originalGoalId && Object.keys(state.autonomousGoal.debits).length === 1) {
      blocked = true;
      f.session().ready = false;
    }
  });
  f.session().finish(0);
  await eventually(() => f.runtime('lead')?.inputs[1]?.phase === 'admitted',
    'real admission persists before the controlled provider becomes unready');
  assert.equal(f.session().submits.length, 1);
  const queuedId = f.runtime('lead')!.inputs[1]!.intent.inputId;
  const debit = structuredClone(f.goal()!.debits[queuedId]);
  assert.ok(debit);
  const current = f.goal()!;
  success(await f.rpc('team.goal.control', { goalId: current.goalId,
    expectedRevision: current.revision, action: 'stop' }, 'TEST-queued-stop-control'));
  f.session().ready = true;
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST independent ordinary question after stopped queue', actionMode: 'ask' } }, 'TEST-queued-stop-ordinary'));
  await eventually(() => f.session().submits.length === 2, 'ordinary user input passes the retired automatic head');
  assert.match(f.session().submits[1]!.content, /TEST independent ordinary question/u);
  assert.notEqual(f.session().submits[1]!.inputId, queuedId);
  assert.ok(['cancelled', 'not-sent', 'rejected'].includes(f.runtime('lead')!.inputs[1]!.phase));
  assert.deepEqual(f.goal()!.debits[queuedId], debit);
  f.session().finish(1);
  await eventually(() => f.runtime('lead')!.inputs.find(row => row.intent.inputId === f.session().submits[1]!.inputId)?.terminal === 'succeeded',
    'ordinary input settles without resuming the goal');
  assert.equal(f.goal()!.disposition, 'stopped');
  assert.notEqual(f.goal()!.published, true);
});

test('Stop preserves a queued original human Goal intake and Resume continues from that same settled input', async t => {
  const f = await goalHost(t);
  await f.open('lead');
  await f.open('worker');
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST ordinary work already occupying the lead', actionMode: 'ask' } }, 'TEST-intake-stop-ordinary'));
  await eventually(() => f.runtime('lead')?.inputs[0]?.phase === 'consumed', 'ordinary human input is active');
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST original human objective queued behind ordinary work', actionMode: 'do',
    autonomousGoal: { durationHours: 12, maxAttempts: 8 } } }, 'TEST-intake-stop-goal'));
  await eventually(() => f.runtime('lead')?.inputs[1]?.phase === 'admitted', 'original Goal intake is durably queued');
  const original = structuredClone(f.runtime('lead')!.inputs[1]!);
  const originalGoal = structuredClone(f.goal()!);
  assert.deepEqual(originalGoal.rootBinding, f.runtimeBinding('lead'));
  assert.equal(f.session().submits.length, 1, 'the active ordinary input is not preempted');
  assert.deepEqual(originalGoal.debits, {});
  const stopped = success<GoalStatus>(await f.rpc('team.goal.control', {
    goalId: originalGoal.goalId, expectedRevision: originalGoal.revision, action: 'stop',
  }, 'TEST-intake-stop-control'));
  assert.equal(stopped.disposition, 'stopped');
  f.session().finish(0);
  await eventually(() => ['consumed', 'rejected', 'cancelled', 'not-sent'].includes(
    f.runtime('lead')!.inputs.find(row => row.intent.inputId === original.intent.inputId)!.phase),
  'the original queued intake reaches its original dispatch decision');
  const dispatched = f.runtime('lead')!.inputs.find(row => row.intent.inputId === original.intent.inputId)!;
  assert.equal(dispatched.phase, 'consumed', 'Stop continuation must not irreversibly reject the original human request');
  assert.deepEqual(dispatched.intent, original.intent);
  assert.equal(dispatched.fingerprint, original.fingerprint);
  assert.equal(dispatched.operationRef, original.operationRef);
  assert.equal(f.session().submits.length, 2);
  assert.equal(f.session().submits[1]!.inputId, original.intent.inputId);
  assert.equal(f.session().submits[1]!.operationRef, original.operationRef);
  assert.deepEqual(f.goal()!.debits, {}, 'the original human request is not an automatic attempt');
  assert.equal(f.goal()!.disposition, 'stopped');
  f.session().finish(1);
  await eventually(() => f.runtime('lead')!.inputs.find(row => row.intent.inputId === original.intent.inputId)?.terminal === 'succeeded',
    'the same original human input settles while continuation is stopped');
  for (let read = 0; read < 3; read++) {
    const status = success<{ autonomousGoal: GoalStatus }>(await f.rpc('team.snapshot', {})).autonomousGoal;
    assert.equal(status.disposition, 'stopped');
  }
  assert.equal(f.session().submits.length, 2, 'Stop still prevents automatic continuation');
  assert.equal(f.session('worker').submits.length, 0);
  assert.deepEqual(f.goal()!.debits, {});
  assert.notEqual(f.goal()!.published, true);
  const resumed = success<GoalStatus>(await f.rpc('team.goal.control', {
    goalId: originalGoal.goalId, expectedRevision: originalGoal.revision, action: 'resume',
  }, 'TEST-intake-stop-resume'));
  assert.equal(resumed.disposition, 'active');
  await eventually(() => f.session().submits.length === 3, 'Resume continues from the successful original Goal input');
  assert.equal(f.goal()!.goalId, originalGoal.goalId);
  assert.equal(f.goal()!.revision, originalGoal.revision);
  assert.deepEqual(f.goal()!.rootBinding, originalGoal.rootBinding);
  assert.equal(f.session().submits.filter(input => input.inputId === original.intent.inputId).length, 1);
  assert.deepEqual(Object.keys(f.goal()!.debits), [f.session().submits[2]!.inputId]);
  assert.equal((await f.tool('lead', 'goal_propose', {
    commandId: 'TEST-intake-stop-result', result: 'TEST original queued objective completed after Resume',
  }) as GoalStatus).disposition, 'finalizing');
  f.session().finish(2);
  await eventually(() => f.goal()?.published === true, 'one fresh result publishes after the resumed input settles');
  assert.equal(f.session().submits.length, 3);
  const page = success<{ messages: { messageId?: string }[] }>(await f.rpc('team.messages.page', {}));
  assert.equal(page.messages.filter(row => row.messageId === f.goal()!.proposal!.resultMessageId).length, 1);
});

test('Close dismisses only a goal that stopped working on its own and frees the team for a new goal', async t => {
  const f = await goalHost(t);
  await f.open('lead');
  await f.open('worker');
  const goalMessage = (text: string) => ({ operation: 'message.send', payload: { to: 'lead', text,
    actionMode: 'do', autonomousGoal: { durationHours: 12, maxAttempts: 8 } } });
  success(await f.rpc('team.execute', goalMessage('TEST first objective'), 'TEST-close-first'));
  await eventually(() => f.session().submits.length === 1, 'first objective reaches the lead');
  const first = f.goal()!;
  const control = (action: string) => ({ goalId: first.goalId, expectedRevision: first.revision, action });

  const refused = await f.rpc('team.goal.control', control('close'), 'TEST-close-active') as { ok: boolean; code?: string };
  assert.deepEqual([refused.ok, refused.code], [false, 'invalid'], 'an active goal with budget left is stopped, not closed');
  assert.equal(f.goal()!.closed, undefined);
  assert.equal(f.goal()!.disposition, 'active');

  success(await f.rpc('team.goal.control', control('stop'), 'TEST-close-stop'));
  f.session().finish(0);
  await eventually(() => f.runtime('lead')?.inputs[0]?.terminal === 'succeeded', 'first input settles after Stop');
  const blocked = await f.rpc('team.execute', goalMessage('TEST blocked by stopped objective'), 'TEST-close-blocked') as { ok: boolean };
  assert.equal(blocked.ok, false, 'a stopped goal still holds the team until it is closed');
  assert.equal(success<{ autonomousGoalAvailable: boolean }>(await f.rpc('team.snapshot', {})).autonomousGoalAvailable, false);

  const closed = success<GoalStatus>(await f.rpc('team.goal.control', control('close'), 'TEST-close-stopped'));
  assert.equal(closed.closed, true);
  assert.equal(closed.disposition, 'stopped');
  assert.equal(closed.canResume, undefined, 'a closed goal cannot be resumed');
  assert.deepEqual(success(await f.rpc('team.goal.control', control('close'), 'TEST-close-stopped')), closed,
    'the original Close receipt replays unchanged');
  const stale = await f.rpc('team.goal.control', control('resume'), 'TEST-close-resume') as { ok: boolean; code?: string };
  assert.deepEqual([stale.ok, stale.code], [false, 'conflict']);
  const snapshot = success<{ autonomousGoal?: GoalStatus; autonomousGoalAvailable: boolean }>(
    await f.rpc('team.snapshot', {}));
  assert.equal(snapshot.autonomousGoal, undefined, 'a closed goal leaves the team surface');
  assert.equal(snapshot.autonomousGoalAvailable, true);

  success(await f.rpc('team.execute', goalMessage('TEST second objective after Close'), 'TEST-close-second'));
  await eventually(() => f.goal()?.goalId !== first.goalId, 'a new goal replaces the closed one');
  assert.equal(f.goal()!.disposition, 'active');
  assert.equal(f.goal()!.closed, undefined);
  await eventually(() => f.session().submits.length === 2, 'the new objective reaches the lead');
  assert.match(f.session().submits[1]!.content, /TEST second objective after Close/u);
});

test('Close dismisses an active goal whose time limit ran out without spending another attempt', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-27T12:00:00.000Z') });
  const f = await goalHost(t);
  await f.open('lead');
  await f.open('worker');
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST objective that runs out of time', actionMode: 'do',
    autonomousGoal: { durationHours: 1, maxAttempts: 8 } } }, 'TEST-close-expired-intake'));
  await eventually(() => f.session().submits.length === 1, 'original input begins within the deadline');
  t.mock.timers.tick(60 * 60_000 + 1);
  f.contexts.get('lead')!.onProgress();
  await eventually(() => f.goal()?.deadlineReached === true, 'expiry is observed');
  const current = f.goal()!;
  const close = { goalId: current.goalId, expectedRevision: current.revision, action: 'close' };
  const early = await f.rpc('team.goal.control', close, 'TEST-close-expired-early') as { ok: boolean; code?: string };
  assert.deepEqual([early.ok, early.code], [false, 'hold'], 'Close waits for the running original request');
  f.session().finish(0);
  await eventually(() => f.runtime('lead')?.inputs[0]?.terminal === 'succeeded', 'original input settles');
  const status = success<{ autonomousGoal: GoalStatus }>(await f.rpc('team.snapshot', {})).autonomousGoal;
  assert.deepEqual([status.disposition, status.reason], ['active', 'deadline-reached']);
  const closed = success<GoalStatus>(await f.rpc('team.goal.control', close, 'TEST-close-expired'));
  assert.deepEqual([closed.disposition, closed.reason, closed.closed], ['stopped', 'deadline-reached', true]);
  assert.equal(f.session().submits.length, 1, 'Close never starts automatic work');
  assert.deepEqual(f.goal()!.debits, {});
});

test('Close waits until a queued original request is delivered and settled before a new goal may start', async t => {
  const f = await goalHost(t);
  await f.open('lead');
  await f.open('worker');
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST ordinary work occupying the lead', actionMode: 'ask' } }, 'TEST-queued-close-ordinary'));
  await eventually(() => f.runtime('lead')?.inputs[0]?.phase === 'consumed', 'ordinary human input is active');
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST original objective queued behind ordinary work', actionMode: 'do',
    autonomousGoal: { durationHours: 12, maxAttempts: 8 } } }, 'TEST-queued-close-goal'));
  await eventually(() => f.runtime('lead')?.inputs[1]?.phase === 'admitted', 'original Goal intake is queued');
  const original = f.runtime('lead')!.inputs[1]!.intent.inputId;
  const first = f.goal()!;
  const control = (action: string) => ({ goalId: first.goalId, expectedRevision: first.revision, action });
  success(await f.rpc('team.goal.control', control('stop'), 'TEST-queued-close-stop'));
  const queued = await f.rpc('team.goal.control', control('close'), 'TEST-queued-close-1') as { ok: boolean; code?: string };
  assert.deepEqual([queued.ok, queued.code], [false, 'hold'], 'Close cannot strand the queued original request');
  f.session().finish(0);
  await eventually(() => f.session().submits.length === 2, 'the original request is delivered after Stop');
  assert.equal(f.session().submits[1]!.inputId, original);
  const running = await f.rpc('team.goal.control', control('close'), 'TEST-queued-close-2') as { ok: boolean; code?: string };
  assert.deepEqual([running.ok, running.code], [false, 'hold'], 'Close waits for the delivered request to settle');
  f.session().finish(1);
  await eventually(() => f.runtime('lead')!.inputs.find(row => row.intent.inputId === original)?.terminal === 'succeeded',
    'the original request settles');
  assert.equal(success<GoalStatus>(await f.rpc('team.goal.control', control('close'), 'TEST-queued-close-3')).closed, true);
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST successor objective', actionMode: 'do', autonomousGoal: { durationHours: 12, maxAttempts: 8 } } },
  'TEST-queued-close-successor'));
  await eventually(() => f.session().submits.length === 3, 'the successor objective reaches the lead');
  assert.equal(f.session().submits.filter(input => input.inputId === original).length, 1, 'no loss and no second delivery');
  assert.notEqual(f.goal()!.goalId, first.goalId);
});

test('Close of a goal out of attempts keeps its running continuation from publishing for it or its successor', async t => {
  const f = await goalHost(t);
  await f.open('lead');
  await f.open('worker');
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST objective with one automatic attempt', actionMode: 'do',
    autonomousGoal: { durationHours: 12, maxAttempts: 1 } } }, 'TEST-limit-close-intake'));
  await eventually(() => f.session().submits.length === 1, 'original input starts');
  f.session().finish(0);
  await eventually(() => f.session().submits.length === 2, 'the only automatic attempt is claimed');
  const first = f.goal()!;
  const status = success<{ autonomousGoal: GoalStatus }>(await f.rpc('team.snapshot', {})).autonomousGoal;
  assert.deepEqual([status.disposition, status.reason, status.attemptsUsed], ['active', 'attempt-limit-reached', 1]);
  const close = { goalId: first.goalId, expectedRevision: first.revision, action: 'close' };
  const closed = success<GoalStatus>(await f.rpc('team.goal.control', close, 'TEST-limit-close'));
  assert.deepEqual([closed.disposition, closed.closed], ['stopped', true]);
  const closedPropose = await f.tool('lead', 'goal_propose', {
    commandId: 'TEST-limit-close-propose-old', result: 'TEST result for a closed goal' }) as { error?: { code?: string } };
  assert.equal(closedPropose.error?.code, 'hold', 'a closed goal never accepts a result');
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST successor while the old continuation runs', actionMode: 'do',
    autonomousGoal: { durationHours: 12, maxAttempts: 8 } } }, 'TEST-limit-close-successor'));
  await eventually(() => f.goal()?.goalId !== first.goalId, 'the successor goal is recorded');
  const stalePropose = await f.tool('lead', 'goal_propose', {
    commandId: 'TEST-limit-close-propose-stale', result: 'TEST stale result from the old continuation' }) as { error?: { code?: string } };
  assert.equal(stalePropose.error?.code, 'forbidden', 'the old continuation cannot finish the successor');
  assert.equal(f.goal()!.disposition, 'active');
  assert.equal(f.goal()!.proposal, undefined);
  const replay = await f.rpc('team.goal.control', close, 'TEST-limit-close') as { ok: boolean; code?: string };
  assert.deepEqual([replay.ok, replay.code], [false, 'conflict'], 'a replaced goal keeps no control receipts');
  f.session().finish(1);
  await eventually(() => f.session().submits.length === 3, 'the successor intake runs after the old continuation');
  assert.match(f.session().submits[2]!.content, /TEST successor while the old continuation runs/u);
  assert.equal(Object.keys(f.goal()!.debits).length, 0);
});

test('Close does not wait forever for an original request whose outcome Runtime reports as unknown', async t => {
  const f = await goalHost(t);
  await f.open('lead');
  await f.open('worker');
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST objective with an uncertain outcome', actionMode: 'do',
    autonomousGoal: { durationHours: 12, maxAttempts: 8 } } }, 'TEST-unknown-close-intake'));
  await eventually(() => f.session().submits.length === 1, 'original input starts');
  const first = f.goal()!;
  const control = (action: string) => ({ goalId: first.goalId, expectedRevision: first.revision, action });
  success(await f.rpc('team.goal.control', control('stop'), 'TEST-unknown-close-stop'));
  f.session().finish(0, 'unknown');
  await eventually(() => f.runtime('lead')?.inputs[0]?.phase === 'unknown', 'Runtime records the final unknown outcome');
  assert.equal(success<GoalStatus>(await f.rpc('team.goal.control', control('close'), 'TEST-unknown-close')).closed, true);
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST successor after an unknown outcome', actionMode: 'do',
    autonomousGoal: { durationHours: 12, maxAttempts: 8 } } }, 'TEST-unknown-close-successor'));
  await eventually(() => f.goal()?.goalId !== first.goalId, 'the successor goal is recorded');
  // The successor is active, but Runtime sends nothing more to a lead with an uncertain input
  // until the team is restarted. That is Runtime's delivery rule, not the goal's.
  assert.equal(f.goal()!.disposition, 'active');
  assert.equal(f.session().submits.length, 1, 'the uncertain original is never replayed');
});

test('Close after a submit that threw stays decided when late events arrive for that input', async t => {
  const f = await goalHost(t);
  await f.open('lead');
  await f.open('worker');
  f.session().submitAction = async () => {
    throw new Error('TEST lost native handoff');
  };
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST objective whose submit threw', actionMode: 'do',
    autonomousGoal: { durationHours: 12, maxAttempts: 8 } } }, 'TEST-thrown-close-intake'));
  await eventually(() => f.runtime('lead')?.inputs[0]?.phase === 'unknown', 'a thrown submit leaves the input unknown');
  f.session().submitAction = undefined;
  const first = f.goal()!;
  const control = (action: string) => ({ goalId: first.goalId, expectedRevision: first.revision, action });
  success(await f.rpc('team.goal.control', control('stop'), 'TEST-thrown-close-stop'));
  const closed = success<GoalStatus>(await f.rpc('team.goal.control', control('close'), 'TEST-thrown-close'));
  assert.equal(closed.closed, true);
  const decided = structuredClone(f.goal()!);
  // The native side was still alive, so its late outcome can still arrive after the decision.
  f.session().finish(0);
  f.session().finish(0, 'failed');
  for (let read = 0; read < 3; read++) success(await f.rpc('team.snapshot', {}));
  assert.deepEqual(f.goal(), decided, 'late events do not reopen or rewrite the closed goal');
  assert.deepEqual(success(await f.rpc('team.goal.control', control('close'), 'TEST-thrown-close')), closed);
  assert.equal(f.session().submits.length, 1, 'the uncertain original is never replayed');
});
