import assert from 'node:assert/strict';
import { test } from 'node:test';
import { teamCommandPath } from '../dist/team/commandEntries.js';
import { boundProductCommandReceipt } from '../dist/team/boundProductCommandReceipt.js';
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
  await f.tool('lead', 'message_send', args);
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
