import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { prepareRestoredProfile } from '../dist/composition/prepareRestoredProfile.js';
import { RuntimeOpenNotDispatchedError } from '../dist/runtime/contracts.js';
import type { RuntimeBinding } from '../dist/runtime/contracts.js';
import { eventually, goalHost, success } from './fixtures/autonomous-goal-host.ts';
import { configuration, leadOwners, recordLeadRuntime } from './fixtures/lead-owners.ts';

/** The real Host with its private owners; only the provider boundary is controlled. */
async function leadHost(t: TestContext, provider: 'claude' | 'codex',
  cleanup: 'completed' | 'failed' = 'completed') {
  const owners = leadOwners(t), { lead } = owners;
  let refuse: Error | 'unready' | undefined;
  const f = await goalHost(t, { provider, cleanup, timeoutMs: 30000, savedSettings: true, beforeOpened(context, session) {
    const reference = context.request.checkpointRef;
    if (!reference) return;
    if (provider === 'claude')
      assert.equal(context.readCheckpointSource!(reference, context.request)?.reference, reference);
    if (!refuse) return;
    if (refuse !== 'unready') throw refuse;
    session.checkReadiness = async () => ({ ok: false, code: 'provider-failure' });
  } });
  await f.open('lead');
  const { profile, request } = f.contexts.get('lead')!, original = structuredClone({ profile, request });
  const session = f.session();
  success(await f.rpc('team.execute', { operation: 'message.send',
    payload: { to: 'lead', text: 'TEST before the change' } }));
  await eventually(() => session.submits.length === 1, 'the first message is delivered');
  session.finish(0);
  const record = (binding: RuntimeBinding = lead().binding) => owners.runtime().readSession(binding).record;
  await eventually(() => record()?.inputs[0]?.phase === 'terminal', 'the first turn settles');
  const stop = async () => success(await f.rpc('runtime.stop',
    { memberId: 'lead-id', expectedGeneration: lead().binding.generation }));
  session.checkpoint = () => ({ ok: true, value: { history: ['TEST before the change'] } });
  const checkpoint = success<{ reference: string }>(await f.rpc('runtime.checkpoint',
    { memberId: 'lead-id', checkpointId: 'TEST-before-change' }));
  await stop();
  const restore = (commandId: string,
    { reference = checkpoint.reference, ...options }: Parameters<typeof owners.restore>[2] & { reference?: string } = {}) =>
    owners.restore(commandId, reference, options);
  const capture = (checkpointId: string) =>
    owners.runtime().captureCheckpoint({ binding: lead().binding, checkpointId });
  const send = async (text: string) => success(await f.rpc('team.execute',
    { operation: 'message.send', payload: { to: 'lead', text } }));
  return { f, lead, record, stop, capture, send, generations: owners.generations, restore, original, checkpoint,
    refuseWith: (error: typeof refuse) => { refuse = error; } };
}

for (const provider of ['claude', 'codex'] as const) {
  test(`a stopped ${provider} lead continues its conversation under a new model and effort`, async (t) => {
    const h = await leadHost(t, provider), { f, stop } = h;
    const source = structuredClone(h.lead().binding);
    const changed = await h.restore('TEST-change', { configuration });
    const context = f.contexts.get('lead')!;
    assert.equal(h.record()?.phase, 'allocated');
    assert.notEqual(changed.binding.generation, source.generation);
    assert.equal(context.profile.model, configuration.model);
    assert.equal(context.restored?.profile.model, 'TEST-controlled-model');
    assert.equal(context.restored?.profile.configRevision, h.original.request.configRevision);
    assert.equal(context.restored?.attachments.model, 'TEST-controlled-model');
    assert.deepEqual(f.restored, [{ history: ['TEST before the change'] }]);
    assert.equal((await prepareRestoredProfile(h.lead(), () => {}))?.model, 'TEST-controlled-model');
    const selection = h.lead().selection!;
    for (const change of [{ configurationDigest: 'f'.repeat(64) }, { configRevision: 'TEST-foreign' },
      { configuration: { model: 'TEST-foreign' } }])
      await assert.rejects(prepareRestoredProfile({ ...h.lead(), selection: { ...selection,
        restoreSource: { ...selection.restoreSource!, ...change } } }, () => {}), { code: 'hold' });
    assert.deepEqual((await h.restore('TEST-change',
      { configuration, expectedGeneration: source.generation })).binding, changed.binding);
    await assert.rejects(h.restore('TEST-change', { configuration: { ...configuration, model: 'TEST-other' },
      expectedGeneration: source.generation }), { code: 'conflict' });
    success(await f.rpc('team.execute', { operation: 'message.send',
      payload: { to: 'lead', text: 'TEST after the change' } }));
    await eventually(() => f.session().submits.length === 1, 'the new generation receives new work');
    f.session().finish(0);
    await eventually(() => h.record()?.inputs[0]?.phase === 'terminal', 'the new turn settles');
    f.session().checkpoint = () => ({ ok: true, value: { history: ['TEST before', 'TEST after'] } });
    const next = await h.capture('TEST-after-change');
    await stop();
    // The change worked: its own turn exists only in this generation.
    await assert.rejects(h.restore('TEST-late-return', { returnFromFailed: true }), { code: 'conflict' });
    await f.restart();
    success(await f.rpc('runtime.restore', { memberId: 'lead-id', reference: next.reference!,
      expectedGeneration: changed.binding.generation }, 'TEST-ordinary-restore'));
    const resumed = f.contexts.get('lead')!;
    assert.equal(resumed.profile.model, configuration.model, 'a new Host resumes the selected model');
    assert.equal(resumed.request.configRevision, context.request.configRevision);
    assert.equal(resumed.restored, undefined);
    assert.deepEqual(f.restored.at(-1), { history: ['TEST before', 'TEST after'] });
    f.session().checkpoint = () => ({ ok: true, value: { history: ['TEST third'] } });
    const last = await h.capture('TEST-before-second-change');
    await stop();
    await h.restore('TEST-second-change', { reference: last.reference!,
      configuration: { model: 'TEST-third-model', effort: 'low' } });
    const second = f.contexts.get('lead')!;
    assert.equal(h.record()?.phase, 'allocated');
    assert.equal(second.profile.model, 'TEST-third-model');
    assert.equal(second.restored?.profile.model, configuration.model);
    assert.equal(second.restored?.profile.configRevision, context.request.configRevision);
  });
}

test('a failed change returns once to the original selection, only after its confirmed close', async (t) => {
  const h = await leadHost(t, 'claude'), { f, stop } = h;
  const source = structuredClone(h.lead().binding);
  await assert.rejects(h.restore('TEST-not-failed', { returnFromFailed: true }));
  h.refuseWith('unready');
  await h.restore('TEST-change', { configuration }).catch(() => undefined);
  const failed = structuredClone(h.lead().binding);
  assert.notEqual(failed.generation, source.generation);
  assert.equal(h.record()?.custody, 'owned');
  const cleanup = t.mock.method(h.lead().provider!, 'cleanup');
  await assert.rejects(h.restore('TEST-early-return', { returnFromFailed: true }), { code: 'hold' });
  assert.equal(cleanup.mock.callCount(), 0, 'a refused return never touches the open generation');
  cleanup.mock.restore();
  h.refuseWith(undefined);
  await assert.rejects(h.restore('TEST-return', { returnFromFailed: true }), { code: 'hold' });
  assert.equal(h.lead().binding.generation, failed.generation);
  await h.send('TEST accepted by the failed change');
  await stop();
  assert.equal(h.record()?.custody, 'released');
  await assert.rejects(h.restore('TEST-return', { returnFromFailed: true,
    reference: `cp1-${'0'.repeat(64)}` }), { code: 'conflict' });
  const attempt = () => h.lead().team.owner.runtimeSelection(h.lead().profile.principalId, 'lead-id',
    h.checkpoint.reference)?.checkpointSource?.attemptId;
  const originalAttempt = attempt();
  const pending = h.restore('TEST-return', { returnFromFailed: true });
  await assert.rejects(h.restore('TEST-parallel', { returnFromFailed: true }), { code: 'conflict' });
  const returned = await pending;
  assert.ok(originalAttempt?.startsWith('initial-'));
  assert.equal(attempt(), originalAttempt, 'the return keeps the exact original claimed attempt');
  assert.equal(h.record()?.phase, 'allocated');
  assert.deepEqual(h.generations(), [source, failed, returned.binding].map((row) => row.generation));
  await h.send('TEST after the return');
  await eventually(() => f.session().submits.length === 1, 'the queued message follows the lead back');
  f.session().finish(0);
  await eventually(() => f.session().submits.length === 2, 'later work continues');
  f.session().finish(1);
  assert.match(f.session().submits[0]!.content, /TEST accepted by the failed change/);
  assert.match(f.session().submits[1]!.content, /TEST after the return/);
  await eventually(() => h.record()?.inputs.every((input) => input.phase === 'terminal') === true, 'both turns settle');
  const context = f.contexts.get('lead')!;
  assert.equal(context.restored, undefined);
  assert.equal(context.request.configRevision, h.original.request.configRevision);
  assert.deepEqual(context.profile, { ...h.original.profile, generation: h.lead().profile.generation });
  assert.deepEqual(f.restored.at(-1), { history: ['TEST before the change'] });
  assert.deepEqual((await h.restore('TEST-return', { returnFromFailed: true,
    expectedGeneration: failed.generation })).binding, returned.binding);
  await assert.rejects(h.restore('TEST-return', { returnFromFailed: true,
    expectedGeneration: source.generation }), { code: 'conflict' });
  await assert.rejects(h.restore('TEST-second-return', { returnFromFailed: true }));
  await stop();
  await assert.rejects(h.restore('TEST-second-return', { returnFromFailed: true }));
  await f.restart();
  const read = success<{ generation: string }>(await f.rpc('runtime.read', { memberId: 'lead-id' }));
  assert.equal(read.generation, returned.binding.generation, 'a new Host reads the returned generation');
});

test('a published change never returns, and a new Host can still return a failed one', async (t) => {
  const h = await leadHost(t, 'claude');
  recordLeadRuntime(h.lead().team, h.lead().binding, 'TEST-change', { model: configuration.model });
  await h.restore('TEST-change', { configuration });
  await h.stop();
  await assert.rejects(h.restore('TEST-return', { returnFromFailed: true }), { code: 'conflict' });

  const other = await leadHost(t, 'claude');
  other.refuseWith('unready');
  await other.restore('TEST-change', { configuration }).catch(() => undefined);
  const failed = structuredClone(other.lead().binding);
  await other.stop();
  other.refuseWith(undefined);
  await other.f.restart();
  // A refused control call prepares the cold member's entry without selecting anything.
  assert.equal((await other.f.rpc('runtime.restore', { memberId: 'lead-id', reference: `cp1-${'0'.repeat(64)}`,
    expectedGeneration: failed.generation }) as { ok: boolean }).ok, false);
  await other.restore('TEST-return', { returnFromFailed: true });
  assert.equal(other.record()?.phase, 'allocated');
  assert.equal(other.lead().profile.model, 'TEST-controlled-model');
});

test('an open lost after its launch never returns, because nothing confirms its close', async (t) => {
  const h = await leadHost(t, 'claude', 'failed');
  h.refuseWith(new Error('TEST lost native open'));
  await h.restore('TEST-change', { configuration }).catch(() => undefined);
  h.refuseWith(undefined);
  assert.equal(h.record()?.custody, 'unknown');
  const failed = h.lead().binding.generation;
  for (let attempt = 0; attempt < 2; attempt++) {
    await assert.rejects(h.restore('TEST-return', { returnFromFailed: true }), { code: 'hold' });
    await h.stop().catch(() => undefined);
  }
  assert.equal(h.lead().binding.generation, failed);
});

test('a change refused before its native open returns without a manual stop', async (t) => {
  const h = await leadHost(t, 'codex');
  h.refuseWith(new RuntimeOpenNotDispatchedError(new Error('TEST refused')));
  await h.restore('TEST-change', { configuration }).catch(() => undefined);
  assert.equal(h.record()?.phase, 'closed');
  h.refuseWith(undefined);
  await h.restore('TEST-return', { returnFromFailed: true });
  assert.equal(h.record()?.phase, 'allocated');
  assert.equal(h.lead().profile.model, 'TEST-controlled-model');
});
