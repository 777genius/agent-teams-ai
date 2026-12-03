import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TeamGoals } from '../dist/team/TeamGoals.js';
import type { GoalStatus } from '../dist/team/goalContracts.js';
import type { CommandReceipt } from '../dist/team/contracts.js';
import type { GoalWaitReport } from '../dist/work-sync/policy/core/domain/GoalWaitPolicy.js';
import type { MemberWorkSyncStatus } from '../dist/work-sync/policy/contracts/types.js';
import { eventually, goalHost, success } from './fixtures/autonomous-goal-host.ts';
import type { GoalMember } from './fixtures/autonomous-goal-host.ts';

test('shared exact CI wait permits independent work, charges one due observer, ignores old-SHA success and stops at its horizon', async t => {
  // Advance only wall-clock observations; all Host/store/MCP work and disposal run normally.
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-27T12:00:00.000Z') });
  const f = await goalHost(t);
  await f.open('lead');
  await f.open('worker');
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST finish both tasks and observe the original CI operation', actionMode: 'delegate',
    autonomousGoal: { durationHours: 12, maxAttempts: 16 } } }, 'TEST-ci-intake'));
  await eventually(() => f.session().submits.length === 1, 'lead receives original objective');
  const first = await f.tool('lead', 'task_create', { commandId: 'TEST-ci-wait-task',
    subject: 'TEST task waiting for exact original CI', owner: 'worker' }) as CommandReceipt;
  const independent = await f.tool('lead', 'task_create', { commandId: 'TEST-ci-independent-task',
    subject: 'TEST independent useful work', owner: 'worker' }) as CommandReceipt;
  assert.equal(first.phase, 'completed');
  assert.equal(independent.phase, 'completed');
  await eventually(() => f.session('worker').submits.length === 1, 'first assignment reaches actual worker');
  assert.equal((await f.tool('worker', 'task_start', {
    commandId: 'TEST-ci-wait-start', taskId: first.effects.taskId,
  }) as CommandReceipt).phase, 'completed');

  let reports = 0;
  const report = async (member: GoalMember, wait: GoalWaitReport) => {
    const id = `TEST-ci-sync-${++reports}`;
    const status = await f.tool(member, 'member_work_sync_status', { commandId: `${id}-status` }) as MemberWorkSyncStatus;
    assert.ok(status.reportToken, 'original native status issues the real signed report token');
    const request = { commandId: `${id}-report`, state: 'blocked',
      agendaFingerprint: status.agenda.fingerprint, reportToken: status.reportToken,
      taskIds: [], wait };
    const result = await f.tool(member, 'member_work_sync_report', request) as { accepted: boolean };
    assert.equal(result.accepted, true, JSON.stringify(result));
    assert.deepEqual(await f.tool(member, 'member_work_sync_report', request), result,
      'replayed original report is not another wait or attempt');
    return result;
  };
  const wait: GoalWaitReport = { kind: 'ci', repository: 'TEST-owner/TEST-repository',
    runId: '1001', expectedCommit: 'a'.repeat(40), taskId: first.effects.taskId,
    horizonAt: '2026-11-27T12:30:00.000Z', status: 'pending' };
  await report('worker', wait);
  t.mock.timers.tick(1);
  await report('lead', wait);
  assert.deepEqual(await f.tool('worker', 'member_work_sync_status', {
    commandId: 'TEST-ci-no-force', forceNudge: true,
  }), { error: { code: 'unsupported' } }, 'goal reports do not gain a separate uncharged DO nudge');

  f.session('worker').finish(0);
  await eventually(() => f.session('worker').submits.length === 2,
    'a waiting branch does not strand the already authorized independent assignment');
  assert.equal((await f.tool('worker', 'task_start', {
    commandId: 'TEST-ci-independent-start', taskId: independent.effects.taskId,
  }) as CommandReceipt).phase, 'completed');
  assert.equal((await f.tool('worker', 'task_complete', {
    commandId: 'TEST-ci-independent-complete', taskId: independent.effects.taskId,
  }) as CommandReceipt).phase, 'completed');
  f.session('worker').finish(1);
  f.session().finish(0);
  await eventually(() => f.runtime('worker')?.inputs[1]?.terminal === 'succeeded' &&
    f.runtime('lead')?.inputs[0]?.terminal === 'succeeded', 'both current original inputs settle');
  const beforeDue = Object.keys(f.goal()!.debits).length;
  for (let read = 0; read < 3; read++) success(await f.rpc('team.snapshot', {}));
  assert.equal(f.session('worker').submits.length, 2);
  assert.equal(f.session().submits.length, 1, 'shared pending CI is quiet before its due observation');
  assert.equal(Object.keys(f.goal()!.debits).length, beforeDue);

  t.mock.timers.tick(6 * 60_000);
  f.contexts.get('lead')!.onProgress();
  await eventually(() => f.session('worker').submits.length === 3, 'only the original observer receives the due check');
  assert.equal(f.session().submits.length, 1);
  assert.equal(Object.keys(f.goal()!.debits).length, beforeDue + 1);
  assert.match(f.session('worker').submits[2]!.content, /read-only|read.only/u);
  assert.match(f.session('worker').submits[2]!.content, /1001/u);
  assert.match(f.session('worker').submits[2]!.content, new RegExp('a'.repeat(40), 'u'));

  // A different run remains independent; a late old result cannot release the newer wait.
  const newer = { ...wait, runId: '1002', expectedCommit: 'b'.repeat(40) };
  await report('worker', newer);
  t.mock.timers.tick(1);
  await report('worker', { ...wait, status: 'succeeded' });
  f.session('worker').finish(2);
  await eventually(() => f.runtime('worker')?.inputs[2]?.terminal === 'succeeded', 'original due observation settles');
  for (let read = 0; read < 3; read++) success(await f.rpc('team.snapshot', {}));
  assert.equal(f.session('worker').submits.length, 3, 'old green SHA cannot release newer pending work');
  assert.notEqual(f.goal()!.published, true);

  t.mock.timers.tick(25 * 60_000);
  f.contexts.get('worker')!.onProgress();
  await eventually(() => /Waiting limit reached/u.test(f.goal()?.reason ?? ''), 'original finite horizon becomes visible Attention');
  assert.match(f.goal()!.reason!, /1002/u);
  assert.equal(f.session('worker').submits.length, 3, 'expired horizon creates no catch-up checks');
  assert.equal(f.session().submits.length, 1);
  assert.equal(Object.keys(f.goal()!.debits).length, beforeDue + 1);
});

for (const outcome of ['succeeded', 'horizon', 'stopped'] as const) {
  test(`a CI wait registered after finalization reopens bounded observation through ${outcome}`, async t => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-27T12:00:00.000Z') });
    const f = await goalHost(t, { solo: true });
    await f.open('lead');
    success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
      text: 'TEST verify the original exact CI check before publishing the objective', actionMode: 'do',
      autonomousGoal: { durationHours: 1, maxAttempts: 8 } } }, 'TEST-late-ci-intake'));
    await eventually(() => f.session().submits.length === 1, 'original lead input is active');
    const original = f.session().submits[0]!;
    assert.equal((await f.tool('lead', 'goal_propose', {
      commandId: 'TEST-late-ci-premature', result: 'TEST result proposed before discovering the required check',
    }) as GoalStatus).disposition, 'finalizing');
    const candidate = f.goal()!.proposal!;
    const initial = f.goal()!;
    const wait: GoalWaitReport = { kind: 'ci', repository: 'TEST-owner/TEST-repository', runId: '2001',
      expectedCommit: 'c'.repeat(40), horizonAt: '2026-11-27T12:30:00.000Z', status: 'pending' };
    const report = async (commandId: string, observed: GoalWaitReport) => {
      const status = await f.tool('lead', 'member_work_sync_status', { commandId: `${commandId}-status` }) as MemberWorkSyncStatus;
      assert.ok(status.reportToken, 'the still-running original input retains its real signed report authority');
      const request = { commandId, state: 'blocked', taskIds: [],
        agendaFingerprint: status.agenda.fingerprint, reportToken: status.reportToken, wait: observed };
      const result = await f.tool('lead', 'member_work_sync_report', request) as { accepted: boolean };
      assert.equal(result.accepted, true, JSON.stringify(result));
      assert.deepEqual(await f.tool('lead', 'member_work_sync_report', request), result,
        'the exact report replay cannot allocate a second observation or debit');
    };
    await report('TEST-late-ci-pending', wait);
    f.contexts.get('lead')!.onProgress();
    await eventually(() => f.goal()?.reason === 'verification-waiting' || f.goal()?.disposition === 'active',
      'the original reconciliation observes the newly registered external wait');
    assert.equal(f.goal()!.disposition, 'active', 'a late external wait must reopen the existing bounded observer');
    assert.equal(f.goal()!.proposal, undefined, 'the original final candidate is invalidated');
    assert.equal(f.goal()!.published, undefined);
    assert.equal(f.goal()!.goalId, initial.goalId);
    assert.equal(f.goal()!.revision, initial.revision);
    assert.equal(f.goal()!.deadlineAt, initial.deadlineAt);
    assert.equal(f.goal()!.attemptLimit, initial.attemptLimit);
    assert.deepEqual(f.goal()!.debits, initial.debits);
    assert.equal(f.session().submits.length, 1, 'reopening while the original input runs does not dispatch another turn');

    f.session().finish(0);
    await eventually(() => f.runtime('lead')?.inputs[0]?.terminal === 'succeeded', 'the original proposing input settles');
    assert.equal(f.runtime('lead')!.inputs[0]!.intent.inputId, original.inputId);
    assert.equal(f.runtime('lead')!.inputs[0]!.operationRef, original.operationRef);
    assert.equal(f.runtime('lead')!.inputs[0]!.fingerprint, candidate.source.inputFingerprint);
    for (let read = 0; read < 3; read++) success(await f.rpc('team.snapshot', {}));
    assert.equal(f.session().submits.length, 1, 'passive reads do not poll before the original due time');
    assert.deepEqual(f.goal()!.debits, initial.debits);

    if (outcome === 'stopped') {
      const stopped = success<GoalStatus>(await f.rpc('team.goal.control', { goalId: initial.goalId,
        expectedRevision: initial.revision, action: 'stop' }, 'TEST-late-ci-stop'));
      assert.equal(stopped.disposition, 'stopped');
      t.mock.timers.tick(6 * 60_000);
      f.contexts.get('lead')!.onProgress();
      for (let read = 0; read < 3; read++) success(await f.rpc('team.snapshot', {}));
      assert.equal(f.goal()!.disposition, 'stopped', 'a retained pending CI wait cannot reopen explicit Stop');
      assert.equal(f.session().submits.length, 1);
      assert.deepEqual(f.goal()!.debits, initial.debits);
      assert.equal(f.goal()!.published, undefined);
    } else if (outcome === 'horizon') {
      t.mock.timers.tick(31 * 60_000);
      f.contexts.get('lead')!.onProgress();
      await eventually(() => /Waiting limit reached/u.test(f.goal()?.reason ?? ''),
        'the original finite horizon reaches visible Attention without a manual resume');
      assert.match(f.goal()!.reason!, /2001/u);
      assert.equal(f.session().submits.length, 1, 'an expired wait must not dispatch catch-up observations');
      assert.deepEqual(f.goal()!.debits, initial.debits);
      assert.equal(f.goal()!.published, undefined);
    } else {
      t.mock.timers.tick(6 * 60_000);
      f.contexts.get('lead')!.onProgress();
      await eventually(() => f.session().submits.length === 2, 'the original due time schedules exactly one observer');
      assert.equal(Object.keys(f.goal()!.debits).length, Object.keys(initial.debits).length + 1);
      assert.match(f.session().submits[1]!.content, /read-only|read.only/u);
      assert.match(f.session().submits[1]!.content, /2001/u);
      assert.match(f.session().submits[1]!.content, new RegExp(wait.expectedCommit, 'u'));
      await report('TEST-late-ci-succeeded', { ...wait, status: 'succeeded' });
      assert.equal((await f.tool('lead', 'goal_propose', {
        commandId: 'TEST-late-ci-verified', result: 'TEST exact original check succeeded and the result is verified',
      }) as GoalStatus).disposition, 'finalizing');
      assert.notEqual(f.goal()!.proposal!.resultMessageId, candidate.resultMessageId);
      f.session().finish(1);
      await eventually(() => f.goal()?.published === true, 'a fresh verified proposal and its successful terminal publish once');
      assert.equal(f.session().submits.length, 2);
      const page = success<{ messages: { messageId?: string }[] }>(await f.rpc('team.messages.page', {}));
      assert.equal(page.messages.filter(row => row.messageId === f.goal()!.proposal!.resultMessageId).length, 1);
    }
    const page = success<{ messages: { messageId?: string }[] }>(await f.rpc('team.messages.page', {}));
    assert.equal(page.messages.filter(row => row.messageId === candidate.resultMessageId).length, 0,
      'the invalidated candidate is never published');
  });
}

test('missing original input and a pending interaction alone retain finalization without an external wait', async t => {
  let owner: TeamGoals | undefined;
  let observedPendingInteraction = false;
  const reconcile = TeamGoals.prototype.reconcileCandidate;
  t.mock.method(TeamGoals.prototype, 'reconcileCandidate', function (this: TeamGoals,
    ...args: Parameters<TeamGoals['reconcileCandidate']>) {
    if (this.snapshot()?.rootCommandId === 'TEST-non-ci-finalizing-intake') {
      owner = this;
      if (args[1] === true) observedPendingInteraction = true;
    }
    return reconcile.apply(this, args);
  });
  const f = await goalHost(t, { solo: true });
  await f.open('lead');
  success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
    text: 'TEST preserve final settlement while original evidence is missing or an interaction is pending',
    actionMode: 'do', autonomousGoal: { durationHours: 1, maxAttempts: 8 } } }, 'TEST-non-ci-finalizing-intake'));
  await eventually(() => f.session().submits.length === 1 && owner !== undefined, 'the original owner and input are observed');
  assert.equal((await f.tool('lead', 'goal_propose', {
    commandId: 'TEST-non-ci-candidate', result: 'TEST original candidate still awaiting its input settlement',
  }) as GoalStatus).disposition, 'finalizing');
  const candidate = f.goal()!.proposal!;
  assert.ok(owner);
  owner.reconcileCandidate([]);
  assert.equal(f.goal()!.disposition, 'finalizing', 'missing original input evidence is not an external-wait invalidation');
  assert.deepEqual(f.goal()!.proposal, candidate);
  assert.deepEqual(f.goal()!.debits, {});

  const input = f.session().submits[0]!;
  f.session().emit({ kind: 'interaction', sessionRef: f.session().sessionRef,
    inputId: input.inputId, operationRef: input.operationRef, interactionRef: 'TEST-finalizing-permission',
    request: { kind: 'permission', tool: 'TEST-tool', input: {} } });
  await eventually(() => f.runtime('lead')?.interactions.some(row => row.phase === 'pending') === true &&
    observedPendingInteraction, 'the original Runtime interaction reaches the actual pending reconciliation');
  assert.equal(f.goal()!.disposition, 'finalizing', 'an unresolved interaction keeps the original settlement hold');
  assert.deepEqual(f.goal()!.proposal, candidate);
  assert.deepEqual(f.goal()!.debits, {});
  assert.equal(f.goal()!.published, undefined);
  assert.equal(f.session().submits.length, 1);
});

for (const outcome of ['failed', 'cancelled'] as const) {
  test(`fresh ${outcome} CI evidence under the Team fence invalidates a stale finalization projection`, async t => {
    let owner: TeamGoals | undefined;
    let suspendReconcile = false;
    const rootCommandId = `TEST-late-ci-${outcome}-intake`;
    const reconcile = TeamGoals.prototype.reconcileCandidate;
    t.mock.method(TeamGoals.prototype, 'reconcileCandidate', function (this: TeamGoals,
      ...args: Parameters<TeamGoals['reconcileCandidate']>) {
      if (this.snapshot()?.rootCommandId === rootCommandId) {
        owner = this;
        // Hold only the outer reconciliation projection; the real signed report, stores,
        // Runtime settlement and final under-fence reconciliation remain unchanged.
        if (suspendReconcile) return;
      }
      return reconcile.apply(this, args);
    });
    const f = await goalHost(t, { solo: true });
    await f.open('lead');
    success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
      text: 'TEST require the fresh original CI evidence before publishing', actionMode: 'do',
      autonomousGoal: { durationHours: 1, maxAttempts: 8 } } }, rootCommandId));
    await eventually(() => f.session().submits.length === 1 && owner !== undefined,
      'the original lead input and owner exist');
    assert.ok(owner);
    assert.equal((await f.tool('lead', 'goal_propose', {
      commandId: 'TEST-stale-projection-candidate', result: 'TEST candidate before CI observation',
    }) as GoalStatus).disposition, 'finalizing');
    const initial = f.goal()!, candidate = initial.proposal!;
    suspendReconcile = true;
    try {
      const status = await f.tool('lead', 'member_work_sync_status', {
        commandId: 'TEST-stale-projection-status',
      }) as MemberWorkSyncStatus;
      assert.ok(status.reportToken);
      const report = await f.tool('lead', 'member_work_sync_report', {
        commandId: 'TEST-stale-projection-report', state: 'blocked', taskIds: [],
        agendaFingerprint: status.agenda.fingerprint, reportToken: status.reportToken,
        wait: { kind: 'ci', repository: 'TEST-owner/TEST-repository', runId: '3001',
          expectedCommit: 'd'.repeat(40), horizonAt: initial.deadlineAt, status: outcome },
      }) as { accepted: boolean };
      assert.equal(report.accepted, true, JSON.stringify(report));
      assert.equal(owner.workSyncReports().length, 1, 'the accepted original report is durable');
      f.session().finish(0);
      await eventually(() => f.runtime('lead')?.inputs[0]?.terminal === 'succeeded',
        'the original proposing input reaches its actual terminal');
      const record = f.runtime('lead');
      assert.ok(record);
      assert.equal(f.goal()!.disposition, 'finalizing');
      // Simulate a stale outside-fence wait projection, not an additional native report.
      reconcile.call(owner, [record], false, undefined, candidate.evidenceFingerprint);
      assert.equal(f.goal()!.disposition, 'active');
      assert.equal(f.goal()!.proposal, undefined);
      assert.equal(f.goal()!.published, undefined);
      assert.equal(f.goal()!.goalId, initial.goalId);
      assert.equal(f.goal()!.deadlineAt, initial.deadlineAt);
      assert.equal(f.goal()!.attemptLimit, initial.attemptLimit);
      assert.deepEqual(f.goal()!.debits, initial.debits);
      const page = success<{ messages: { messageId?: string }[] }>(await f.rpc('team.messages.page', {}));
      assert.equal(page.messages.filter(row => row.messageId === candidate.resultMessageId).length, 0);
    } finally { suspendReconcile = false; }
  });
}
