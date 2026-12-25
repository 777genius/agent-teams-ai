import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { RuntimeTeamCoordinator } from '../dist/composition/RuntimeTeamCoordinator.js';
import { restoreMemberSession } from '../dist/composition/restoreMemberSession.js';
import { RuntimeOpenNotDispatchedError } from '../dist/runtime/contracts.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import type { MemberEntry } from '../dist/composition/MemberEntry.js';
import type { RuntimeOwner } from '../dist/runtime/RuntimeOwner.js';
import type { TeamLaunchOwner } from '../dist/team-launch/TeamLaunchOwner.js';
import type { RuntimeBinding } from '../dist/runtime/contracts.js';
import { eventually, goalHost, success } from './fixtures/autonomous-goal-host.ts';

interface Owners {
  entries: Map<string, MemberEntry>;
  runtime: RuntimeOwner;
  launches: Map<string, TeamLaunchOwner>;
}
const configuration = { model: 'TEST-next-model', effort: 'high' };

/** The real Host with its private owners; only the provider boundary is controlled. */
async function leadHost(t: TestContext, provider: 'claude' | 'codex',
  cleanup: 'completed' | 'failed' = 'completed') {
  let owners: Owners | undefined;
  const execute = RuntimeTeamCoordinator.prototype.execute;
  t.mock.method(RuntimeTeamCoordinator.prototype, 'execute', function (
    this: RuntimeTeamCoordinator, ...args: Parameters<typeof execute>) {
    owners = this as unknown as Owners;
    return execute.apply(this, args);
  });
  let refuse: Error | 'unready' | undefined;
  const f = await goalHost(t, { provider, cleanup, beforeOpened(context, session) {
    if (!context.request.checkpointRef || !refuse) return;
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
  const lead = () => [...owners!.entries.values()].find((entry) => entry.profile.memberId === 'lead-id')!;
  const record = (binding: RuntimeBinding = lead().binding) => owners!.runtime.readSession(binding).record;
  await eventually(() => record()?.inputs[0]?.phase === 'terminal', 'the first turn settles');
  const stop = async () => success(await f.rpc('runtime.stop',
    { memberId: 'lead-id', expectedGeneration: lead().binding.generation }));
  session.checkpoint = () => ({ ok: true, value: { history: ['TEST before the change'] } });
  const checkpoint = success<{ reference: string }>(await f.rpc('runtime.checkpoint',
    { memberId: 'lead-id', checkpointId: 'TEST-before-change' }));
  await stop();
  const restore = (commandId: string, options: { configuration?: typeof configuration;
    returnFromFailed?: boolean; expectedGeneration?: string; reference?: string } = {}) => {
    const entry = lead();
    return restoreMemberSession({
      entry, runtime: owners!.runtime, launch: owners!.launches.get(entry.profile.teamId)!, commandId,
      reference: checkpoint.reference, expectedGeneration: entry.binding.generation, ...options,
      rekey(previous, selected) {
        owners!.entries.delete(runtimeDigest(previous));
        owners!.entries.set(runtimeDigest(selected.binding), selected);
      },
    });
  };
  const capture = (checkpointId: string) =>
    owners!.runtime.captureCheckpoint({ binding: lead().binding, checkpointId });
  return { f, lead, record, stop, capture, restore, original, checkpoint,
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
    await f.restart();
    success(await f.rpc('runtime.restore', { memberId: 'lead-id', reference: next.reference!,
      expectedGeneration: changed.binding.generation }, 'TEST-ordinary-restore'));
    const resumed = f.contexts.get('lead')!;
    assert.equal(resumed.profile.model, configuration.model, 'a new Host resumes the selected model');
    assert.equal(resumed.request.configRevision, context.request.configRevision);
    assert.equal(resumed.restored, undefined);
    assert.deepEqual(f.restored.at(-1), { history: ['TEST before', 'TEST after'] });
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
  h.refuseWith(undefined);
  await assert.rejects(h.restore('TEST-return', { returnFromFailed: true }), { code: 'hold' });
  assert.equal(h.lead().binding.generation, failed.generation);
  await stop();
  assert.equal(h.record()?.custody, 'released');
  await assert.rejects(h.restore('TEST-return', { returnFromFailed: true,
    reference: `cp1-${'0'.repeat(64)}` }), { code: 'conflict' });
  const returned = await h.restore('TEST-return', { returnFromFailed: true });
  assert.equal(h.record()?.phase, 'allocated');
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
