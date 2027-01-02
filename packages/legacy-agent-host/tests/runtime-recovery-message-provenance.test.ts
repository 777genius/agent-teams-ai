import assert from 'node:assert/strict';
import { test } from 'node:test';
import { teamCommandPath } from '../dist/team/commandEntries.js';
import { boundProductCommandReceipt } from '../dist/team/boundProductCommandReceipt.js';
import { TeamOwner } from '../dist/team/TeamOwner.js';
import { checkRuntimeRecoveryEffects } from '../dist/composition/checkRuntimeRecoveryEffects.js';
import type { MemberEntry } from '../dist/composition/MemberEntry.js';
import type { CommandReceipt } from '../dist/team/contracts.js';
import { eventually, goalHost, success } from './fixtures/autonomous-goal-host.ts';

test('a native message receipt retains the original input across a later command replay', async t => {
  const f = await goalHost(t, { solo: true });
  await f.open('lead');
  const send = (commandId: string, text: string) => f.rpc('team.execute', {
    operation: 'message.send', payload: { to: 'lead', text, actionMode: 'do' },
  }, commandId);
  success(await send('TEST-first', 'TEST first input'));
  await eventually(() => f.runtime('lead')?.inputs[0]?.phase === 'consumed', 'first native input');
  const original = f.runtime('lead')!.inputs[0]!;
  const commandId = 'TEST-native-reply';
  const args = { commandId, to: 'user', text: 'TEST original reply' };
  const visible = await f.tool('lead', 'message_send', args) as Record<string, unknown>;
  assert.equal(visible.nativeInputSource, undefined);
  const lookup = await f.tool('lead', 'command_lookup', { commandId }) as Record<string, unknown>;
  assert.equal(lookup.nativeInputSource, undefined);
  const receipt = () => f.teamStore.fenced(() => f.teamStore.read<CommandReceipt>(teamCommandPath(commandId)));
  assert.equal(receipt()?.phase, 'completed');
  assert.equal(Object.hasOwn(boundProductCommandReceipt(receipt()!) as object, 'nativeInputSource'), false);
  assert.deepEqual(receipt()?.nativeInputSource, {
    binding: original.intent.binding,
    inputId: original.intent.inputId,
    operationRef: original.operationRef,
    inputFingerprint: original.fingerprint,
  });
  f.session().finish(0);
  await eventually(() => f.runtime('lead')?.inputs[0]?.phase === 'terminal', 'first terminal');
  success(await send('TEST-second', 'TEST second input'));
  await eventually(() => f.runtime('lead')?.inputs[1]?.phase === 'consumed', 'second native input');
  const replay = await f.tool('lead', 'message_send', args) as Record<string, unknown>;
  assert.equal(replay.phase, 'completed', 'the exact replay returns the original completed receipt');
  assert.equal(receipt()?.nativeInputSource?.inputId, original.intent.inputId,
    'a command replay cannot adopt the later input');
  f.session().finish(1);
});

test('ordinary messages still work when no active native input can be captured', async t => {
  const f = await goalHost(t, { solo: true });
  await f.open('lead');
  const commandId = 'TEST-no-original';
  await f.tool('lead', 'message_send', { commandId, to: 'user', text: 'TEST no source' });
  const receipt = f.teamStore.fenced(() => f.teamStore.read<CommandReceipt>(teamCommandPath(commandId)));
  assert.equal(receipt?.phase, 'completed');
  assert.equal(receipt?.nativeInputSource, undefined);
});

for (const reply of ['none', 'captured', 'unattributed', 'report'] as const) {
  test(`failed input effects classify a ${reply} reply without borrowing another input`, async t => {
    let owner: TeamOwner | undefined;
    const originalConnect = TeamOwner.prototype.connect;
    t.mock.method(TeamOwner.prototype, 'connect', function (this: TeamOwner, principalId: string) {
      if (principalId === 'human') owner = this;
      return originalConnect.call(this, principalId);
    });
    const f = await goalHost(t, { solo: true });
    await f.open('lead');
    assert.ok(owner);
    success(await f.rpc('team.execute', { operation: 'message.send', payload: {
      to: 'lead', text: 'TEST input requiring a reply', actionMode: 'do',
    } }, `TEST-original-${reply}`));
    await eventually(() => f.runtime('lead')?.inputs[0]?.phase === 'consumed', 'original input');
    const command = { commandId: `TEST-reply-${reply}`, operation: 'message.send' as const,
      payload: { to: 'user', text: 'TEST reply' } };
    if (reply === 'captured') await f.tool('lead', 'message_send', {
      commandId: command.commandId, ...command.payload,
    });
    if (reply === 'unattributed') owner.connect('lead-session').execute(command);
    if (reply === 'report') {
      const status = await f.tool('lead', 'member_work_sync_status', { commandId: 'TEST-status' }) as {
        reportToken: string; agenda: { fingerprint: string };
      };
      assert.ok(status.reportToken);
      const report = await f.tool('lead', 'member_work_sync_report', {
        commandId: 'TEST-report', state: 'caught_up', taskIds: [],
        agendaFingerprint: status.agenda.fingerprint, reportToken: status.reportToken,
      }) as { accepted: boolean };
      assert.equal(report.accepted, true);
    }
    f.session().finish(0, 'failed');
    await eventually(() => f.runtime('lead')?.inputs[0]?.terminal === 'failed', 'failed input');
    const record = f.runtime('lead')!, input = record.inputs[0]!;
    const expected = reply === 'captured' || reply === 'report' ? 'answered' : reply === 'unattributed' ? 'unknown' : 'none';
    assert.equal(owner.inspectRuntimeRecoveryEffects('lead-session', input), expected);
    if (reply === 'none') {
      const internal = owner as unknown as { preparedCommands: { flights: Map<string, unknown> } };
      internal.preparedCommands.flights.set('TEST-pending-reply', { done: false,
        capture: { receipt: { principalId: 'lead-session', command: { operation: 'message.send' } } } });
      assert.equal(owner.inspectRuntimeRecoveryEffects('lead-session', input), 'unknown',
        'an unpublished in-flight message cannot prove absence of a reply');
      internal.preparedCommands.flights.delete('TEST-pending-reply');
    }
    const entry = { profile: { provider: 'opencode', principalId: 'lead-session' },
      binding: record.binding, team: { owner } } as unknown as MemberEntry;
    const runtime = { readSession: () => ({ attached: true, record }) };
    assert.deepEqual(checkRuntimeRecoveryEffects({ entry, record, runtime, hostIncarnation: record.hostIncarnation,
      inputId: input.intent.inputId, assertReadCurrent: () => {} }), expected === 'unknown'
      ? { effects: 'unknown' } : { effects: expected, sourceMessageId: input.intent.messageId });
    assert.deepEqual(checkRuntimeRecoveryEffects({ entry, record, runtime, hostIncarnation: 'TEST-other-host',
      inputId: input.intent.inputId, assertReadCurrent: () => {} }), { effects: 'unknown' });
    const publicRead = success<{ recoveryEffects?: string }>(await f.rpc('runtime.read', {
      memberId: 'lead-id', recoveryInputId: input.intent.inputId,
    }));
    assert.equal(publicRead.recoveryEffects, 'unknown', 'non-OpenCode runtime never grants this proof');
  });
}

for (const answered of [false, true]) {
  test(`Host recovery command ${answered ? 'refuses an answered turn' : 'replays the same source once'}`, async t => {
    let owner: TeamOwner | undefined;
    const originalConnect = TeamOwner.prototype.connect;
    t.mock.method(TeamOwner.prototype, 'connect', function (this: TeamOwner, principalId: string) {
      if (principalId === 'human') owner = this;
      return originalConnect.call(this, principalId);
    });
    const f = await goalHost(t, { solo: true });
    await f.open('lead');
    assert.ok(owner);
    success(await f.rpc('team.execute', { operation: 'message.send', payload: {
      to: 'lead', text: 'TEST original delivery', actionMode: 'do',
    } }, `TEST-recovery-original-${answered}`));
    await eventually(() => f.runtime('lead')?.inputs[0]?.phase === 'consumed', 'original consumed');
    if (answered) await f.tool('lead', 'message_send', {
      commandId: 'TEST-already-answered', to: 'user', text: 'TEST completed answer',
    });
    const submitted = f.session().submits[0]!;
    f.session().emit({ sessionRef: f.session().sessionRef, inputId: submitted.inputId,
      operationRef: submitted.operationRef, kind: 'result', outcome: 'failed', code: 'unavailable' });
    await eventually(() => f.runtime('lead')?.inputs[0]?.terminalCode === 'unavailable', 'failure captured');
    const failed = f.runtime('lead')!.inputs[0]!;
    const command = { commandId: 'TEST-runtime-recovery', operation: 'message.send' as const,
      payload: { to: 'lead', text: 'TEST continue', actionMode: 'do' as const,
        messageId: 'TEST-runtime-recovery' } };
    const execute = () => owner!.executeRuntimeRecovery({ principalId: 'human',
      actorPrincipalId: 'lead-session', failed, command, assertCurrent: () => {} });
    if (answered) {
      assert.throws(execute, { code: 'hold' });
      assert.equal(owner.connect('human').lookup(command.commandId), undefined);
    } else {
      const receipt = execute();
      assert.equal(receipt.phase, 'completed');
      assert.equal(receipt.recoverySource?.inputId, failed.intent.inputId);
      assert.equal(Object.hasOwn(boundProductCommandReceipt(receipt) as object, 'recoverySource'), false);
      assert.equal(owner.connect('human').lookup(command.commandId, command)?.phase, 'completed');
      assert.deepEqual(execute(), receipt, 'the same command and source returns its original receipt');
      assert.throws(() => owner!.executeRuntimeRecovery({ principalId: 'human', actorPrincipalId: 'lead-session',
        failed, command: { ...command, payload: { ...command.payload, text: 'TEST changed' } },
        assertCurrent: () => {} }), { code: 'conflict' });
      assert.equal(owner.inspectRuntimeRecoveryEffects('lead-session', failed), 'answered',
        'a completed recovery command closes the original failed input');
      assert.throws(() => owner!.executeRuntimeRecovery({ principalId: 'human', actorPrincipalId: 'lead-session',
        failed, command: { ...command, commandId: 'TEST-runtime-recovery-second',
          payload: { ...command.payload, messageId: 'TEST-runtime-recovery-second' } },
        assertCurrent: () => {} }), { code: 'hold' });
    }
  });
}
