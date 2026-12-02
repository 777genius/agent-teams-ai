import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import type { CommandReceipt } from '../dist/team/contracts.js';
import type { GoalStatus } from '../dist/team/goalContracts.js';
import { eventually, goalHost, success } from './fixtures/autonomous-goal-host.ts';

// Codex captures whole native input windows. Two windows in one shared workspace record
// input-level notices without a tool id; those must stay warnings, not unreadable evidence.
for (const leadCommand of ['none', 'failed'] as const) {
  test(`codex lead and worker in one workspace complete the goal (lead command: ${leadCommand})`, async t => {
    const f = await goalHost(t, { capture: true, provider: 'codex' });
    await f.open('lead');
    await f.open('worker');
    success(await f.rpc('team.execute', { operation: 'task.board.review-flow', payload: {
      settings: { reviewFlow: 'agent_approval', reviewFlowPrompt: '' } } }, 'TEST-codex-review-policy'));
    success(await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'lead',
      text: 'TEST delegate one artifact', actionMode: 'do',
      autonomousGoal: { durationHours: 1, maxAttempts: 8 } } }, 'TEST-codex-intake'));
    await eventually(() => f.session('lead').submits.length === 1, 'lead receives the objective');
    const capture = (name: 'lead' | 'worker') => {
      const port = f.contexts.get(name)?.codexEvidence;
      assert.ok(port, `${name} uses the production Codex input capture`);
      return port;
    };
    const consumed = (name: 'lead' | 'worker', index: number) => eventually(() =>
      f.runtime(name)?.inputs.find(input => input.intent.inputId === f.session(name).submits[index]!.inputId)?.phase
        === 'consumed', `${name} input ${index} is durably consumed`);
    const window = (name: 'lead' | 'worker', index: number) => {
      const input = f.session(name).submits[index]!;
      return { phase: 'before' as const, sessionRef: f.session(name).sessionRef, inputId: input.inputId,
        operationRef: input.operationRef, windowRef: `TEST-${name}-window-${index}`,
        threadId: `TEST-${name}-thread`, signal: new AbortController().signal };
    };
    const after = (request: ReturnType<typeof window>, items: unknown[]) => ({ ...request, phase: 'after' as const,
      turnId: `${request.windowRef}-turn`, beforeObserved: true, outcome: 'completed' as const, items });

    await consumed('lead', 0);
    const lead = window('lead', 0);
    await capture('lead').observe(lead as never);
    const created = await f.tool('lead', 'task_create', { commandId: 'TEST-codex-task',
      subject: 'TEST write the artifact', owner: 'worker' }) as CommandReceipt;
    const taskId = created.effects.taskId;
    await eventually(() => f.session('worker').submits.length === 1, 'worker receives the task');
    await consumed('worker', 0);
    const worker = window('worker', 0);
    await capture('worker').observe(worker as never);
    assert.equal((await f.tool('worker', 'task_start', { commandId: 'TEST-codex-start', taskId }) as CommandReceipt).phase,
      'completed');
    const artifact = join(f.workspace, 'worker-artifact.json');
    writeFileSync(artifact, '[1,4,9]\n');
    const changes = [{ path: artifact, kind: { type: 'add' }, diff: '[1,4,9]\n' }];
    await capture('worker').observe(after(worker, [
      { itemId: 'TEST-worker-add', phase: 'started', status: 'inProgress', changes },
      { itemId: 'TEST-worker-add', phase: 'completed', status: 'completed', changes },
    ]) as never);
    // The lead window spans the worker write; a failed read-only command is not a file effect.
    const command = { command: 'cat missing-artifact.json', cwd: f.workspace, exitCode: null, isError: false };
    await capture('lead').observe(after(lead, leadCommand === 'none' ? [] : [
      { itemId: 'TEST-lead-cat', phase: 'started', status: 'inProgress', changes: null, nativeCommand: command },
      { itemId: 'TEST-lead-cat', phase: 'completed', status: 'failed', changes: null,
        nativeCommand: { ...command, exitCode: 1, isError: true } },
    ]) as never);
    assert.equal((await f.tool('worker', 'task_complete', { commandId: 'TEST-codex-complete', taskId }) as CommandReceipt).phase,
      'completed');
    f.session('worker').finish(0);
    f.session('lead').finish(0);
    await eventually(() => f.session('lead').submits.length === 2, 'lead receives the completion notice');
    await consumed('lead', 1);

    const proposal = await f.tool('lead', 'goal_propose', { commandId: 'TEST-codex-propose',
      result: 'TEST verified artifact' }) as GoalStatus;
    assert.equal(proposal.disposition, 'finalizing', JSON.stringify(proposal));
    f.session('lead').finish(1);
    await eventually(() => f.goal()?.published === true, 'the original result publishes once');
  });
}
