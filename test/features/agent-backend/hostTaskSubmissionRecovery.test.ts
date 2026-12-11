// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createFilesystemTeamOwner } from '@agent-teams/legacy-agent-host/team/filesystem';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { TeamOwnerStore } from '../../../packages/legacy-agent-host/dist/adapters/team/TeamOwnerStore.js';
import { AttachmentArtifactStore } from '../../../packages/legacy-agent-host/dist/attachments/AttachmentArtifactStore.js';
import { boundProductCommandReceipt } from '../../../packages/legacy-agent-host/dist/team/boundProductCommandReceipt.js';

import { HostTaskSubmissionRefusal } from '../../../src/features/agent-backend/contracts/taskSubmission';
import { parseBackendOperation } from '../../../src/features/agent-backend/main/adapters/input/validateBackendOperation';
import { projectBackendResult } from '../../../src/features/agent-backend/main/adapters/output/projectBackendResult';
import { projectTeamSnapshot } from '../../../src/features/agent-backend/main/adapters/output/projectTeamSnapshot';
import { createHostTeamMutations } from '../../../src/features/agent-backend/renderer/createHostTeamMutations';
import { readHostPagedSnapshot } from '../../../src/features/agent-backend/renderer/readHostPagedSnapshot';
import {
  __resetRetainedTaskSubmissionsForTests,
  acknowledgeHostTaskSubmission,
} from '../../../src/features/agent-backend/renderer/retainedTaskSubmissions';
import { TeamProductReadOrder } from '../../../src/features/agent-backend/renderer/TeamProductReadOrder';

import type {
  AgentBackendApi,
  BackendOperationRequest,
  BackendOperationResult,
} from '../../../src/features/agent-backend/contracts/operations';

const roots: string[] = [];
beforeEach(__resetRetainedTaskSubmissionsForTests);
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
const identity = (commandId = 'TEST-comment') => ({ commandId, idempotencyKey: commandId });
function fixture(bounded = false) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-task-submission-')));
  roots.push(root);
  const owner = createFilesystemTeamOwner({
    root,
    binding: { backendId: 'TEST-backend', teamId: 'TEST-team', teamName: 'test-team' },
    members: [{ memberId: 'lead', name: 'lead', role: 'lead' }],
    grants: [
      { principalId: 'human', memberName: 'user', permissions: ['read', 'task.write'] },
      { principalId: 'admin', memberName: 'user', permissions: ['read', 'admin'] },
    ],
  });
  const human = owner.connect('human');
  const seed = human.execute({
    commandId: 'TEST-seed',
    operation: 'task.create',
    payload: { subject: 'TEST seed' },
  });
  const taskId = seed.effects.taskId,
    handle = { handleId: 'TEST-original' };
  const publicReceipts: unknown[] = [];
  const publicReceipt = (receipt: ReturnType<typeof human.execute>) => {
    const value = bounded ? boundProductCommandReceipt(receipt) : receipt;
    publicReceipts.push(value);
    return value;
  };
  let current = true,
    drop = true,
    epoch = 0;
  let intercept:
    | ((request: BackendOperationRequest) => Promise<BackendOperationResult> | undefined)
    | undefined;
  const invoke = vi.fn<AgentBackendApi['invoke']>(async (raw) => {
    const request = parseBackendOperation(raw);
    const intercepted = intercept?.(request);
    if (intercepted) return intercepted;
    if (request.operation === 'command.lookup') {
      const found = human.lookup(request.commandId);
      return projectBackendResult(request, {
        ok: true,
        value: found ? publicReceipt(found) : null,
      });
    }
    if (request.operation !== 'task.comment' && request.operation !== 'task.create')
      throw new Error('Unexpected operation');
    const receipt = human.execute({
      commandId: request.commandId,
      operation: request.operation,
      payload: request.payload,
    } as never);
    if (drop) {
      drop = false;
      throw new Error('TEST lost ACK after commit');
    }
    return projectBackendResult(request, { ok: true, value: publicReceipt(receipt) });
  });
  const getConnections = vi.fn<AgentBackendApi['getConnections']>(async () => ({
    state: 'ready',
    bindings: [{ handle, label: 'test-team', members: [] }],
  }));
  const backend: AgentBackendApi = { invoke, getConnections };
  const resolve = vi.fn(async () => ({ handle, teamName: 'test-team' }));
  const adapter = () =>
    createHostTeamMutations({
      backend,
      resolve,
      captureScope: () => {
        const captured = epoch;
        return () => current && captured === epoch;
      },
    });
  return {
    root,
    owner,
    human,
    taskId,
    handle,
    invoke,
    resolve,
    getConnections,
    publicReceipts,
    adapter,
    setCurrent(value: boolean) {
      if (current !== value) epoch++;
      current = value;
    },
    keepAck() {
      drop = false;
    },
    intercept(fn: typeof intercept) {
      intercept = fn;
    },
  };
}
it.each([false, true])(
  'releases a failed original owner read before Create and permits correction=%s',
  async (corrected) => {
    const f = fixture();
    f.keepAck();
    const request = {
      command: identity('TEST-create-discovery'),
      subject: 'TEST original',
    };
    f.resolve.mockRejectedValueOnce(new Error('Host teams unavailable'));
    await expect(f.adapter().createTask('host-team:TEST-original', request)).rejects.toMatchObject({
      name: 'HostTaskSubmissionRefusal',
      code: 'owner-unavailable',
      outcome: 'not-dispatched',
      commandId: request.command.commandId,
    });
    expect(f.invoke).not.toHaveBeenCalled();
    expect(f.human.listTasks()).toHaveLength(1);
    expect(f.human.lookup(request.command.commandId)).toBeUndefined();

    const next = corrected ? { ...request, subject: 'TEST corrected' } : request;
    const task = await f.adapter().createTask('host-team:TEST-original', next);
    expect(task.subject).toBe(next.subject);
    expect(f.human.getTask(task.id).subject).toBe(next.subject);
    expect(f.human.listTasks()).toHaveLength(2);
    expect(f.resolve).toHaveBeenCalledTimes(2);
    expect(f.invoke.mock.calls.map(([r]) => r.operation)).toEqual(['task.create']);
    expect(f.human.lookup(request.command.commandId)).toMatchObject({
      commandId: request.command.commandId,
      phase: 'completed',
    });
  }
);

it('releases discovery refusal before attachment upload but retains the original comment after lost ACK', async () => {
  const f = fixture();
  const binding = { backendId: 'TEST-backend', teamId: 'TEST-team', teamName: 'test-team' };
  const store = new TeamOwnerStore(f.root, binding.teamName);
  const artifacts = new AttachmentArtifactStore(f.root, binding, store);
  f.intercept((operation) =>
    operation.operation === 'attachment.upload'
      ? Promise.resolve(
          projectBackendResult(operation, {
            ok: true,
            value: store.fenced(() => artifacts.upload(operation.payload)),
          })
        )
      : undefined
  );
  const bytes = 'TEST attachment';
  const request = {
    command: identity('TEST-comment-discovery'),
    text: 'TEST original comment',
    attachments: [
      { id: 'TEST-file', filename: 'small.txt', mimeType: 'text/plain', base64Data: btoa(bytes) },
    ],
  };
  f.resolve.mockRejectedValueOnce(new Error('Host teams unavailable'));
  await expect(
    f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request)
  ).rejects.toMatchObject({
    name: 'HostTaskSubmissionRefusal',
    code: 'owner-unavailable',
    outcome: 'not-dispatched',
    commandId: request.command.commandId,
  });
  expect(f.invoke).not.toHaveBeenCalled();
  expect(f.human.lookup(request.command.commandId)).toBeUndefined();
  expect(f.human.getTask(f.taskId).comments ?? []).toHaveLength(0);
  await expect(
    f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request)
  ).rejects.toMatchObject({ outcome: 'unknown' });
  const original = f.human.lookup(request.command.commandId)!;
  expect(original.phase).toBe('completed');
  const recovered = await f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request);
  expect(recovered).toMatchObject({
    text: request.text,
    attachments: [{ id: 'TEST-file', filename: 'small.txt', mimeType: 'text/plain', size: bytes.length }],
  });
  expect(f.human.lookup(request.command.commandId)).toEqual(original);
  expect(f.human.getTask(f.taskId).comments).toHaveLength(1);
  expect(f.resolve).toHaveBeenCalledTimes(2);
  expect(f.invoke.mock.calls.map(([r]) => r.operation)).toEqual([
    'attachment.upload',
    'task.comment',
    'command.lookup',
  ]);
});

it('recovers a real filesystem comment after lost ACK by one original lookup, without second command/effect/resolve', async () => {
  const f = fixture(),
    request = { text: 'TEST original', command: identity() };
  await expect(
    f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request)
  ).rejects.toMatchObject({ outcome: 'unknown' });
  expect(f.human.getTask(f.taskId).comments).toHaveLength(1);
  const comment = await f
    .adapter()
    .addTaskComment('host-team:TEST-original', f.taskId, structuredClone(request));
  expect(comment).toMatchObject({
    id: (f.human.getTask(f.taskId) as { comments?: { id: string }[] }).comments?.[0]?.id,
    text: request.text,
  });
  expect(f.invoke.mock.calls.map(([r]) => r.operation)).toEqual(['task.comment', 'command.lookup']);
  expect(f.invoke.mock.calls.every(([r]) => r.handle.handleId === f.handle.handleId)).toBe(true);
  expect(f.resolve).toHaveBeenCalledTimes(1);
  expect(f.human.getTask(f.taskId).comments).toHaveLength(1);
  acknowledgeHostTaskSubmission('host-team:TEST-original', request.command.commandId);
});
it('holds changed payload and changed owner after actual committed lost ACK', async () => {
  const f = fixture(),
    request = { text: 'TEST original', command: identity() };
  await expect(
    f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request)
  ).rejects.toMatchObject({ outcome: 'unknown' });
  await expect(
    f
      .adapter()
      .addTaskComment('host-team:TEST-original', f.taskId, { ...request, text: 'TEST changed' })
  ).rejects.toMatchObject({ code: 'submission-payload-conflict', outcome: 'unknown' });
  f.setCurrent(false);
  await expect(
    f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request)
  ).rejects.toMatchObject({ code: 'context-changed', outcome: 'unknown' });
  expect(f.invoke).toHaveBeenCalledTimes(1);
  expect(f.human.getTask(f.taskId).comments).toHaveLength(1);
});
it('revocation before original lookup remains UNKNOWN despite the original committed effect', async () => {
  const f = fixture(),
    request = { text: 'TEST original', command: identity() };
  await expect(
    f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request)
  ).rejects.toMatchObject({ outcome: 'unknown' });
  f.owner.connect('admin').revoke('human');
  await expect(
    f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request)
  ).rejects.toMatchObject({ code: 'lookup-unavailable', outcome: 'unknown' });
  expect(f.invoke.mock.calls.map(([r]) => r.operation)).toEqual(['task.comment', 'command.lookup']);
});
it.each([
  null,
  { ok: false, code: 'forbidden', outcome: 'rejected' },
  { ok: false, code: 'hold', outcome: 'unknown' },
])('never releases an UNKNOWN obligation on absent or failed lookup %j', async (value) => {
  const f = fixture(),
    request = { text: 'TEST original', command: identity() };
  await expect(
    f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request)
  ).rejects.toMatchObject({ outcome: 'unknown' });
  f.intercept((request) =>
    request.operation === 'command.lookup'
      ? Promise.resolve(
          value === null ? { ok: true, value: null } : (value as BackendOperationResult)
        )
      : undefined
  );
  await expect(
    f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request)
  ).rejects.toMatchObject({ outcome: 'unknown' });
  await expect(
    f.adapter().addTaskComment('host-team:TEST-original', f.taskId, { ...request, text: 'Changed' })
  ).rejects.toMatchObject({ code: 'submission-payload-conflict' });
  expect(f.human.getTask(f.taskId).comments).toHaveLength(1);
});
it('releases only an initial finite rejected result plus authoritative original absence, allowing correction', async () => {
  const f = fixture(),
    request = { text: 'TEST original', command: identity() };
  f.intercept((request) =>
    request.operation === 'task.comment'
      ? Promise.resolve({ ok: false, code: 'invalid', outcome: 'rejected' })
      : undefined
  );
  await expect(
    f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request)
  ).rejects.toBeInstanceOf(HostTaskSubmissionRefusal);
  expect(f.human.getTask(f.taskId).comments ?? []).toHaveLength(0);
  expect(f.invoke.mock.calls.map(([r]) => r.operation)).toEqual(['task.comment', 'command.lookup']);
  f.intercept(undefined);
  f.keepAck();
  await expect(
    f
      .adapter()
      .addTaskComment('host-team:TEST-original', f.taskId, { ...request, text: 'TEST corrected' })
  ).resolves.toMatchObject({ text: 'TEST corrected' });
});
it('holds an initial finite rejection when original lookup proves a published receipt', async () => {
  const f = fixture(),
    request = { text: 'TEST original', command: identity() };
  f.intercept((request) => {
    if (request.operation !== 'task.comment') return undefined;
    f.human.execute({
      commandId: request.commandId,
      operation: 'task.comment',
      payload: request.payload,
    });
    return Promise.resolve({ ok: false, code: 'forbidden', outcome: 'rejected' });
  });
  await expect(
    f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request)
  ).rejects.not.toBeInstanceOf(HostTaskSubmissionRefusal);
  await expect(
    f.adapter().addTaskComment('host-team:TEST-original', f.taskId, { ...request, text: 'Changed' })
  ).rejects.toMatchObject({ code: 'submission-payload-conflict' });
  expect(f.human.getTask(f.taskId).comments).toHaveLength(1);
});
it('rejects malformed actual comment effect/task correlation at the strict Main boundary', () => {
  const f = fixture();
  f.keepAck();
  const request = parseBackendOperation({
    handle: f.handle,
    commandId: 'TEST-comment',
    operation: 'task.comment',
    payload: { taskId: f.taskId, text: 'TEST original' },
  });
  const receipt = f.human.execute({
    commandId: request.commandId,
    operation: 'task.comment',
    payload: { taskId: f.taskId, text: 'TEST original' },
  });
  expect(projectBackendResult(request, { ok: true, value: receipt })).toMatchObject({
    ok: true,
    value: {
      taskSubmission: {
        commandId: request.commandId,
        operation: 'task.comment',
        payload: request.payload,
      },
    },
  });
  const badComment = structuredClone(receipt);
  (badComment.result as { comment: { id: string } }).comment.id = 'WRONG';
  expect(() => projectBackendResult(request, { ok: true, value: badComment })).toThrow();
  const badTask = structuredClone(receipt);
  (badTask.result as { task: { id: string } }).task.id = 'WRONG';
  expect(() => projectBackendResult(request, { ok: true, value: badTask })).toThrow();
});

it('fences simultaneous submissions and retains a completed unacked result for a failed caller workflow', async () => {
  const f = fixture(),
    request = { text: 'TEST original', command: identity() };
  let release!: (result: BackendOperationResult) => void;
  f.intercept((command) =>
    command.operation === 'task.comment'
      ? new Promise((resolve) => {
          release = resolve;
        })
      : undefined
  );
  const pending = f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request);
  await vi.waitFor(() => expect(f.invoke).toHaveBeenCalledTimes(1));
  await expect(
    f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request)
  ).rejects.toMatchObject({ code: 'submission-pending' });
  const raw = f.invoke.mock.calls[0]![0];
  const receipt = f.human.execute({
    commandId: raw.commandId,
    operation: 'task.comment',
    payload: { taskId: f.taskId, text: request.text },
  });
  release(projectBackendResult(raw, { ok: true, value: receipt }));
  await pending;
  await f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request);
  expect(f.invoke.mock.calls.map(([r]) => r.operation)).toEqual(['task.comment', 'command.lookup']);
});
it.each(['prepared', 'applying', 'held', 'rejected'] as const)(
  'keeps original intent for noncompleted original lookup phase %s',
  async (phase) => {
    const f = fixture(),
      request = { text: 'TEST original', command: identity() };
    await expect(
      f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request)
    ).rejects.toMatchObject({ outcome: 'unknown' });
    f.intercept((lookup) =>
      lookup.operation === 'command.lookup'
        ? Promise.resolve({
            ok: true,
            value: { commandId: 'TEST-comment', operation: 'task.comment', phase },
          })
        : undefined
    );
    await expect(
      f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request)
    ).rejects.toMatchObject({ outcome: 'unknown' });
    await expect(
      f
        .adapter()
        .addTaskComment('host-team:TEST-original', f.taskId, { ...request, text: 'CHANGED' })
    ).rejects.toMatchObject({ code: 'submission-payload-conflict' });
  }
);
it('does not re-upload attachments after a lost comment ACK and validates original metadata on lookup', async () => {
  const handle = { handleId: 'TEST-original' },
    data = btoa('TEST attachment'),
    digest = createHash('sha256').update('TEST attachment').digest('hex');
  const reference = { artifactId: 'TEST-artifact', mimeType: 'text/plain', byteLength: 15, digest };
  let receipt: unknown;
  const invoke = vi.fn<AgentBackendApi['invoke']>(async (request) => {
    if (request.operation === 'attachment.upload')
      return { ok: true, value: { nextOffset: null, reference } };
    if (request.operation === 'command.lookup') return { ok: true, value: receipt as never };
    if (request.operation !== 'task.comment') throw new Error('Unexpected operation');
    receipt = {
      commandId: request.commandId,
      operation: request.operation,
      phase: 'completed',
      taskSubmission: {
        commandId: request.commandId,
        operation: request.operation,
        payload: request.payload,
      },
      comment: {
        id: 'TEST-comment',
        text: request.payload.text,
        author: 'user',
        type: 'regular',
        createdAt: '2026-10-27',
        attachments: [{ id: 'TEST-file', filename: 'small.txt', mimeType: 'text/plain', size: 15 }],
      },
    };
    throw new Error('TEST lost ACK');
  });
  const resolve = vi.fn(async () => ({ handle, teamName: 'test-team' }));
  const adapter = createHostTeamMutations({
    backend: { invoke, getConnections: vi.fn() },
    resolve,
    captureScope: () => () => true,
  });
  const request = {
    text: 'TEST with attachment',
    command: identity(),
    attachments: [
      { id: 'TEST-file', filename: 'small.txt', mimeType: 'text/plain', base64Data: data },
    ],
  };
  await expect(
    adapter.addTaskComment('host-team:TEST-original', 'TEST-task', request)
  ).rejects.toMatchObject({ outcome: 'unknown' });
  await expect(
    adapter.addTaskComment('host-team:TEST-original', 'TEST-task', request)
  ).resolves.toMatchObject({ id: 'TEST-comment' });
  expect(invoke.mock.calls.map(([r]) => r.operation)).toEqual([
    'attachment.upload',
    'task.comment',
    'command.lookup',
  ]);
  expect(resolve).toHaveBeenCalledTimes(1);
  (receipt as { comment: { attachments: { size: number }[] } }).comment.attachments[0]!.size = 999;
  await expect(
    adapter.addTaskComment('host-team:TEST-original', 'TEST-task', request)
  ).rejects.toMatchObject({ code: 'invalid-attachments' });
});
it('acknowledges normal completed workflows without a quota on successful history', async () => {
  const handle = { handleId: 'TEST-original' };
  const invoke = vi.fn<AgentBackendApi['invoke']>(async (request) => {
    if (request.operation !== 'task.comment') throw new Error('Unexpected operation');
    return {
      ok: true,
      value: {
        commandId: request.commandId,
        operation: request.operation,
        phase: 'completed',
        taskSubmission: {
          commandId: request.commandId,
          operation: request.operation,
          payload: request.payload,
        },
        comment: {
          id: request.commandId,
          text: request.payload.text,
          author: 'user',
          type: 'regular',
          createdAt: '2026-10-27',
        },
      },
    };
  });
  const adapter = createHostTeamMutations({
    backend: { invoke, getConnections: vi.fn() },
    resolve: async () => ({ handle, teamName: 'test-team' }),
    captureScope: () => () => true,
  });
  for (let index = 0; index < 260; index++) {
    const command = identity(`TEST-success-${index}`);
    await adapter.addTaskComment('host-team:TEST-original', 'TEST-task', {
      text: `TEST ${index}`,
      command,
    });
    acknowledgeHostTaskSubmission('host-team:TEST-original', command.commandId);
  }
  expect(invoke).toHaveBeenCalledTimes(260);
});

it('correlates the raw canonical command while accepting actual trimmed create subjects and unchanged comment whitespace', async () => {
  const f = fixture();
  f.keepAck();
  const created = await f.adapter().createTask('host-team:TEST-original', {
    subject: '  TEST whitespace task  ',
    command: identity('TEST-whitespace-create'),
  });
  expect(created.subject).toBe('TEST whitespace task');
  const comment = await f.adapter().addTaskComment('host-team:TEST-original', created.id, {
    text: '  TEST comment whitespace  ',
    command: identity('TEST-whitespace-comment'),
  });
  expect(comment.text).toBe('  TEST comment whitespace  ');
  expect(
    (f.human.lookup('TEST-whitespace-create')!.command.payload as { subject: string }).subject
  ).toBe('  TEST whitespace task  ');
});
it.each([false, true])(
  'releases only a correlated actual no-effect policy receipt after lost ACK=%s',
  async (lostAck) => {
    const f = fixture();
    if (!lostAck) f.keepAck();
    const request = {
      subject: 'TEST invalid blocker',
      blockedBy: ['TEST-missing'],
      command: identity('TEST-policy-rejection'),
    };
    if (lostAck)
      await expect(
        f.adapter().createTask('host-team:TEST-original', request)
      ).rejects.toMatchObject({ outcome: 'unknown' });
    await expect(f.adapter().createTask('host-team:TEST-original', request)).rejects.toBeInstanceOf(
      HostTaskSubmissionRefusal
    );
    expect(f.human.lookup(request.command.commandId)).toMatchObject({
      phase: 'rejected',
      result: { rejected: true, reason: 'policy' },
    });
    expect(f.human.listTasks()).toHaveLength(1);
    await expect(
      f.adapter().createTask('host-team:TEST-original', {
        subject: 'TEST corrected',
        command: identity('TEST-corrected'),
      })
    ).resolves.toMatchObject({ subject: 'TEST corrected' });
    expect(f.human.listTasks()).toHaveLength(2);
  }
);
it('requires an exact original command and exact no-effect marker at Main and renderer boundaries', async () => {
  const f = fixture();
  f.keepAck();
  const request = parseBackendOperation({
    handle: f.handle,
    commandId: 'TEST-rejected',
    operation: 'task.create',
    payload: { subject: 'TEST invalid blocker', blockedBy: ['TEST-missing'] },
  });
  const receipt = f.human.execute({
    commandId: request.commandId,
    operation: 'task.create',
    payload: { subject: 'TEST invalid blocker', blockedBy: ['TEST-missing'] },
  });
  expect(projectBackendResult(request, { ok: true, value: receipt })).toMatchObject({
    ok: true,
    value: { taskSubmissionNoEffect: true },
  });
  expect(
    projectBackendResult(request, {
      ok: true,
      value: { ...receipt, result: { rejected: true, reason: 'policy', message: 'TEST why' } },
    })
  ).toMatchObject({ ok: true, value: { taskSubmissionNoEffect: true } });
  for (const result of [
    { rejected: true, reason: 'policy', extra: true },
    { rejected: true, reason: 'policy', message: 1 },
    { rejected: true, reason: 'policy', message: 'x'.repeat(513) },
    { rejected: true },
    { rejected: false, reason: 'policy' },
    { rejected: true, reason: 'other' },
  ])
    expect(() =>
      projectBackendResult(request, { ok: true, value: { ...receipt, result } })
    ).toThrow();
  expect(() =>
    projectBackendResult(request, {
      ok: true,
      value: { ...receipt, command: { ...receipt.command, commandId: 'WRONG' } },
    })
  ).toThrow();
  expect(() =>
    projectBackendResult(request, {
      ok: true,
      value: { ...receipt, command: { ...receipt.command, unknownField: true } },
    })
  ).toThrow();
  const original = { text: 'TEST original', command: identity() };
  f.intercept((command) =>
    command.operation === 'task.comment'
      ? Promise.resolve({
          ok: true,
          value: {
            commandId: command.commandId,
            operation: command.operation,
            phase: 'rejected',
            taskSubmissionNoEffect: true,
            taskSubmission: {
              commandId: command.commandId,
              operation: command.operation,
              payload: { ...command.payload, text: 'WRONG ORIGINAL' },
            },
          },
        })
      : undefined
  );
  await expect(
    f.adapter().addTaskComment('host-team:TEST-original', f.taskId, original)
  ).rejects.toMatchObject({ code: 'invalid-correlation', outcome: 'unknown' });
  await expect(
    f
      .adapter()
      .addTaskComment('host-team:TEST-original', f.taskId, { ...original, text: 'Changed' })
  ).rejects.toMatchObject({ code: 'submission-payload-conflict' });
});

it('releases a typed initial not-dispatched refusal without treating any lookup failure as proof', async () => {
  const f = fixture(),
    request = { text: 'TEST initial invalid', command: identity() };
  f.intercept((command) =>
    command.operation === 'task.comment'
      ? Promise.resolve({ ok: false, code: 'invalid', outcome: 'not-dispatched' })
      : undefined
  );
  await expect(
    f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request)
  ).rejects.toBeInstanceOf(HostTaskSubmissionRefusal);
  expect(f.invoke.mock.calls.map(([r]) => r.operation)).toEqual(['task.comment']);
  f.intercept(undefined);
  f.keepAck();
  await expect(
    f
      .adapter()
      .addTaskComment('host-team:TEST-original', f.taskId, { ...request, text: 'TEST corrected' })
  ).resolves.toMatchObject({ text: 'TEST corrected' });
});
it('does not classify generic rejected outcomes as finite absence proof', async () => {
  const f = fixture(),
    request = { text: 'TEST original', command: identity() };
  f.intercept((command) =>
    command.operation === 'task.comment'
      ? Promise.resolve({ ok: false, code: 'busy', outcome: 'rejected' })
      : undefined
  );
  await expect(
    f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request)
  ).rejects.not.toBeInstanceOf(HostTaskSubmissionRefusal);
  expect(f.invoke.mock.calls.map(([r]) => r.operation)).toEqual(['task.comment']);
  await expect(
    f.adapter().addTaskComment('host-team:TEST-original', f.taskId, { ...request, text: 'Changed' })
  ).rejects.toMatchObject({ code: 'submission-payload-conflict' });
});

it('acknowledges an accepted 140k CJK description without changing the durable task or receipt', async () => {
  const f = fixture(true);
  f.keepAck();
  const description = '界'.repeat(140_000);
  const created = await f.adapter().createTask('host-team:TEST-original', {
    command: identity('TEST-cjk-create'), subject: 'TEST CJK', description,
  });
  expect(f.human.getTask(created.id).description).toBe(description);
  const saved = f.human.lookup('TEST-cjk-create')!;
  expect(saved.command.payload).toMatchObject({ description });
  expect(saved.result).toMatchObject({ description });
  expect(Buffer.byteLength(JSON.stringify(f.publicReceipts[0]))).toBeLessThan(768 * 1024);
  expect(f.human.lookup('TEST-cjk-create')).toEqual(saved);
});

it.each([false, true])('recovers a command larger than the ACK budget with lost ACK=%s', async (lost) => {
  const f = fixture(true);
  if (!lost) f.keepAck();
  const request = {
    command: identity('TEST-large-create'), subject: '  TEST large command  ',
    description: '界'.repeat(180_000), prompt: '文'.repeat(100_000),
  };
  expect(Buffer.byteLength(JSON.stringify(request))).toBeGreaterThan(768 * 1024);
  expect(Buffer.byteLength(JSON.stringify(request))).toBeLessThan(1024 * 1024 - 4096);
  if (lost) await expect(f.adapter().createTask('host-team:TEST-original', request))
    .rejects.toMatchObject({ outcome: 'unknown' });
  const created = await f.adapter().createTask('host-team:TEST-original', request);
  expect(created.subject).toBe(request.subject.trim());
  expect(f.human.getTask(created.id)).toMatchObject({ description: request.description, prompt: request.prompt });
  expect(f.publicReceipts.at(-1)).toMatchObject({ taskSubmissionProof: { schemaVersion: 1 } });
  expect(Buffer.byteLength(JSON.stringify(f.publicReceipts.at(-1)))).toBeLessThan(768 * 1024);
  expect(f.human.listTasks()).toHaveLength(2);
  expect(f.resolve).toHaveBeenCalledTimes(1);
  expect(f.invoke.mock.calls.map(([r]) => r.operation)).toEqual(
    lost ? ['task.create', 'command.lookup'] : ['task.create']
  );
});

it.each([false, true])('restores exact large comment text from an original proof with lost ACK=%s', async (lost) => {
  const f = fixture(true);
  if (!lost) f.keepAck();
  const request = { command: identity('TEST-large-comment'), text: 'TEST ' + '\u0001'.repeat(140_000) };
  expect(Buffer.byteLength(JSON.stringify(request))).toBeLessThan(1024 * 1024 - 4096);
  if (lost) await expect(f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request))
    .rejects.toMatchObject({ outcome: 'unknown' });
  const comment = await f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request);
  expect(comment.text).toBe(request.text);
  expect(f.human.getTask(f.taskId).comments).toHaveLength(1);
  expect(f.publicReceipts.at(-1)).toMatchObject({ taskSubmissionProof: {
    schemaVersion: 1, taskId: f.taskId, commentTextSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
  } });
  expect(Buffer.byteLength(JSON.stringify(f.publicReceipts.at(-1)))).toBeLessThan(768 * 1024);
  expect(f.invoke.mock.calls.map(([r]) => r.operation)).toEqual(
    lost ? ['task.comment', 'command.lookup'] : ['task.comment']
  );
});

it.each([false, true])('keeps no-effect policy proof for oversized rejected input with lost ACK=%s', async (lost) => {
  const f = fixture(true);
  if (!lost) f.keepAck();
  const request = {
    command: identity('TEST-large-rejected'), subject: 'TEST invalid dependency',
    description: '界'.repeat(180_000), prompt: '文'.repeat(100_000), blockedBy: ['TEST-missing'],
  };
  if (lost) await expect(f.adapter().createTask('host-team:TEST-original', request))
    .rejects.toMatchObject({ outcome: 'unknown' });
  await expect(f.adapter().createTask('host-team:TEST-original', request))
    .rejects.toBeInstanceOf(HostTaskSubmissionRefusal);
  expect(f.human.listTasks()).toHaveLength(1);
  expect(f.human.lookup(request.command.commandId)).toMatchObject({
    phase: 'rejected', result: { rejected: true, reason: 'policy' },
  });
  expect(Buffer.byteLength(JSON.stringify(f.publicReceipts.at(-1)))).toBeLessThan(768 * 1024);
});

it.each(['commandSha256', 'commentTextSha256', 'taskId', 'effect'] as const)(
  'refuses a changed compact %s without submitting a second effect', async (field) => {
    const f = fixture(true);
    const request = { command: identity('TEST-large-tamper'), text: 'TEST ' + '\u0001'.repeat(140_000) };
    await expect(f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request))
      .rejects.toMatchObject({ outcome: 'unknown' });
    f.intercept((lookup) => {
      if (lookup.operation !== 'command.lookup') return undefined;
      const value = structuredClone(boundProductCommandReceipt(f.human.lookup(request.command.commandId)!)) as {
        taskSubmissionProof: Record<string, unknown>; effects: { commentId: string };
      };
      if (field === 'effect') value.effects.commentId = 'TEST-wrong-effect';
      else value.taskSubmissionProof[field] = field === 'taskId' ? 'TEST-wrong-task' : '0'.repeat(64);
      return Promise.resolve().then(() => projectBackendResult(lookup, { ok: true, value }));
    });
    await expect(f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request))
      .rejects.toMatchObject({ outcome: 'unknown' });
    expect(f.invoke.mock.calls.map(([r]) => r.operation)).toEqual(['task.comment', 'command.lookup']);
    expect(f.human.getTask(f.taskId).comments).toHaveLength(1);
  }
);

it('rechecks the original context after asynchronous compact proof verification', async () => {
  const f = fixture(true);
  const request = {
    command: identity('TEST-large-context'), subject: 'TEST context',
    description: '界'.repeat(180_000), prompt: '文'.repeat(100_000),
  };
  await expect(f.adapter().createTask('host-team:TEST-original', request))
    .rejects.toMatchObject({ outcome: 'unknown' });
  const originalDigest = crypto.subtle.digest.bind(crypto.subtle);
  let restoreDigest: (() => void) | undefined;
  f.intercept((lookup) => {
    if (lookup.operation !== 'command.lookup') return undefined;
    const value = boundProductCommandReceipt(f.human.lookup(request.command.commandId)!);
    const spy = vi.spyOn(crypto.subtle, 'digest').mockImplementationOnce((algorithm, data) => {
      f.setCurrent(false);
      return originalDigest(algorithm, data);
    });
    restoreDigest = () => spy.mockRestore();
    return Promise.resolve(projectBackendResult(lookup, { ok: true, value }));
  });
  try {
    await expect(f.adapter().createTask('host-team:TEST-original', request))
      .rejects.toMatchObject({ code: 'context-changed', outcome: 'unknown' });
    expect(f.invoke.mock.calls.map(([r]) => r.operation)).toEqual(['task.create', 'command.lookup']);
    expect(f.human.listTasks()).toHaveLength(2);
  } finally { restoreDigest?.(); }
});

it.each(['event count', 'history text'] as const)(
  'projects committed ACKs and lookups when retained %s exceeds Main limits below the wire budget',
  async (limit) => {
    const f = fixture(true);
    const history = limit === 'event count'
      ? Array.from({ length: 4097 }, (_, index) => ({
          id: 'TEST-event-' + index, timestamp: '2026-01-01T00:00:00.000Z',
          type: 'status_changed',
          from: index % 2 === 0 ? 'in_progress' : 'pending',
          to: index % 2 === 0 ? 'pending' : 'in_progress',
        }))
      : Array.from({ length: 3 }, (_, index) => ({
          id: 'TEST-review-' + index, timestamp: '2026-01-01T00:00:00.000Z',
          type: 'review_requested', from: 'none', to: 'review', note: 'x'.repeat(180_000),
        }));
    // Existing controller task files retain the complete imported history.
    writeFileSync(join(f.root, 'tasks', 'test-team', f.taskId + '.json'), JSON.stringify({
      ...f.human.getTask(f.taskId), historyEvents: history,
    }));
    const commands = [
      { operation: 'task.update', payload: { taskId: f.taskId, subject: 'TEST updated' } },
      { operation: 'task.comment', payload: { taskId: f.taskId, text: 'TEST single comment' } },
      { operation: 'task.start', payload: { taskId: f.taskId, notification: 'user' } },
    ] as const;
    for (const command of commands) {
      const commandId = 'TEST-retained-' + command.operation;
      const request = parseBackendOperation({ handle: f.handle, commandId, ...command });
      const receipt = f.human.execute({ commandId, ...command });
      expect(receipt.phase).toBe('completed');
      const original = JSON.stringify(receipt);
      expect(Buffer.byteLength(JSON.stringify({ ok: true, value: receipt }))).toBeLessThan(768 * 1024);
      expect(() => projectBackendResult(request, { ok: true, value: receipt }))
        .toThrow('Oversized task history');

      const bounded = boundProductCommandReceipt(receipt);
      expect(JSON.stringify(bounded)).not.toContain('"historyEvents"');
      const ack = projectBackendResult(request, { ok: true, value: bounded });
      expect(ack).toMatchObject({ ok: true, value: {
        commandId, phase: 'completed', operation: command.operation,
        task: { id: f.taskId, subject: 'TEST updated',
          status: command.operation === 'task.start' ? 'in_progress' : 'pending' },
      } });
      if (command.operation === 'task.comment')
        expect(ack).toMatchObject({ value: { comment: { text: 'TEST single comment' } } });
      if (command.operation === 'task.start')
        expect(ack).toMatchObject({ value: { notifiedOwner: false } });
      const lookup = parseBackendOperation({
        handle: f.handle, commandId, operation: 'command.lookup', payload: {},
      });
      expect(projectBackendResult(lookup, {
        ok: true, value: boundProductCommandReceipt(f.human.lookup(commandId)!),
      })).toEqual(ack);
      expect(JSON.stringify(receipt)).toBe(original);
      expect(JSON.stringify(f.human.lookup(commandId))).toBe(original);
    }

    const canonical = f.human.getTask(f.taskId);
    expect(canonical.historyEvents).toHaveLength(history.length + 1);
    expect(canonical.comments).toHaveLength(1);
    const pageSizes: number[] = [];
    const invoke: AgentBackendApi['invoke'] = vi.fn<AgentBackendApi['invoke']>(async (request) => {
      if (request.operation !== 'team.snapshot') throw new Error('Unexpected fixture read');
      const raw = f.human.readSnapshot(request.payload);
      pageSizes.push(Buffer.byteLength(JSON.stringify(raw)));
      return { ok: true, value: projectTeamSnapshot(raw) };
    });
    const complete = await readHostPagedSnapshot(
      { invoke }, { handle: f.handle, label: 'TEST retained history', members: [] },
      () => true, new TeamProductReadOrder()
    );
    complete.assertCurrent();
    expect(complete.data.tasks[0]?.historyEvents).toEqual(canonical.historyEvents);
    expect(pageSizes.length).toBeGreaterThan(1);
    expect(pageSizes.every((size) => size <= 384 * 1024)).toBe(true);
  }
);

it('keeps an in-budget retained history unchanged at Main’s event-count boundary', () => {
  const f = fixture(true);
  const history = Array.from({ length: 4096 }, (_, index) => ({
    id: 'TEST-event-' + index, timestamp: '2026-01-01T00:00:00.000Z',
    type: 'status_changed', from: 'pending', to: 'in_progress',
  }));
  writeFileSync(join(f.root, 'tasks', 'test-team', f.taskId + '.json'), JSON.stringify({
    ...f.human.getTask(f.taskId), historyEvents: history,
  }));
  const command = {
    commandId: 'TEST-boundary', operation: 'task.update' as const,
    payload: { taskId: f.taskId, subject: 'TEST unchanged history' },
  };
  const receipt = f.human.execute(command);
  const bounded = boundProductCommandReceipt(receipt);
  expect(bounded).toEqual(receipt);
  expect(projectBackendResult(parseBackendOperation({ handle: f.handle, ...command }), {
    ok: true, value: bounded,
  })).toMatchObject({ ok: true, value: { phase: 'completed', task: { historyEvents: history } } });
});

it.each([false, true])(
  'releases the original comment after a first-chunk no-dispatch refusal, corrected=%s',
  async (corrected) => {
    const f = fixture();
    f.keepAck();
    const binding = { backendId: 'TEST-backend', teamId: 'TEST-team', teamName: 'test-team' };
    const store = new TeamOwnerStore(f.root, binding.teamName);
    const artifacts = new AttachmentArtifactStore(f.root, binding, store);
    const request = {
      command: identity('TEST-first-upload-refused'),
      text: 'TEST original',
      attachments: [
        { id: 'TEST-file', filename: 'small.txt', mimeType: 'text/plain', base64Data: btoa('TEST') },
      ],
    };
    f.intercept((operation) =>
      operation.operation === 'attachment.upload'
        ? Promise.resolve({ ok: false, code: 'busy', outcome: 'not-dispatched' })
        : undefined
    );
    await expect(
      f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request)
    ).rejects.toMatchObject({
      name: 'HostTaskSubmissionRefusal',
      code: 'busy',
      outcome: 'not-dispatched',
      commandId: request.command.commandId,
    });
    expect(f.human.lookup(request.command.commandId)).toBeUndefined();
    expect(f.human.getTask(f.taskId).comments ?? []).toHaveLength(0);
    expect(f.invoke.mock.calls.map(([r]) => r.operation)).toEqual(['attachment.upload']);
    f.intercept((operation) =>
      operation.operation === 'attachment.upload'
        ? Promise.resolve(
            projectBackendResult(operation, {
              ok: true,
              value: store.fenced(() => artifacts.upload(operation.payload)),
            })
          )
        : undefined
    );
    const next = corrected ? { ...request, text: 'TEST corrected' } : request;
    await expect(
      f.adapter().addTaskComment('host-team:TEST-original', f.taskId, next)
    ).resolves.toMatchObject({ text: next.text });
    expect(f.human.getTask(f.taskId).comments).toHaveLength(1);
    expect(f.resolve).toHaveBeenCalledTimes(2);
    expect(f.invoke.mock.calls.map(([r]) => r.operation)).toEqual([
      'attachment.upload',
      'attachment.upload',
      'task.comment',
    ]);
  }
);

it.each(['later chunk', 'later file', 'unknown', 'rejected', 'transport', 'retired'] as const)(
  'retains the original attachment comment on %s without repeating upload',
  async (scenario) => {
    const f = fixture();
    const binding = { backendId: 'TEST-backend', teamId: 'TEST-team', teamName: 'test-team' };
    const store = new TeamOwnerStore(f.root, binding.teamName);
    const artifacts = new AttachmentArtifactStore(f.root, binding, store);
    const file = {
      id: 'TEST-file',
      filename: 'attachment.bin',
      mimeType: 'application/octet-stream',
      base64Data:
        scenario === 'later chunk'
          ? Buffer.alloc(1024 * 1024 + 41, 0x63).toString('base64')
          : btoa('TEST'),
    };
    const request = {
      command: identity('TEST-retained-upload'),
      text: 'TEST original',
      attachments: scenario === 'later file' ? [file, { ...file, id: 'TEST-other' }] : [file],
    };
    let uploads = 0;
    f.intercept((operation) => {
      if (operation.operation !== 'attachment.upload') return undefined;
      uploads++;
      if (uploads === 1 && (scenario === 'later chunk' || scenario === 'later file'))
        return Promise.resolve(
          projectBackendResult(operation, {
            ok: true,
            value: store.fenced(() => artifacts.upload(operation.payload)),
          })
        );
      if (scenario === 'transport')
        return Promise.reject(
          new HostTaskSubmissionRefusal('busy', 'not-dispatched', request.command.commandId)
        );
      if (scenario === 'retired') f.setCurrent(false);
      return Promise.resolve({
        ok: false,
        code: 'busy',
        outcome: scenario === 'unknown' || scenario === 'rejected' ? scenario : 'not-dispatched',
      });
    });
    await expect(
      f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request)
    ).rejects.toMatchObject({ code: 'attachment-upload', outcome: 'unknown' });
    expect(uploads).toBe(scenario === 'later chunk' || scenario === 'later file' ? 2 : 1);
    expect(f.human.lookup(request.command.commandId)).toBeUndefined();
    expect(f.human.getTask(f.taskId).comments ?? []).toHaveLength(0);
    f.intercept(undefined);
    await expect(
      f.adapter().addTaskComment('host-team:TEST-original', f.taskId, request)
    ).rejects.toMatchObject({ outcome: 'unknown' });
    expect(f.invoke.mock.calls.map(([r]) => r.operation)).toEqual([
      ...Array.from({ length: uploads }, () => 'attachment.upload'),
      ...(scenario === 'retired' ? [] : ['command.lookup']),
    ]);
    expect(f.resolve).toHaveBeenCalledTimes(1);
  }
);

it.each([false, true])(
  'recovers the original committed Create after returning to its owner in a new epoch, compact=%s',
  async (bounded) => {
    const f = fixture(bounded);
    const key = 'host-team:TEST-original';
    const request = {
      command: identity('TEST-create-return'),
      subject: 'TEST original Create',
      ...(bounded ? { description: '界'.repeat(180_000), prompt: '文'.repeat(100_000) } : {}),
    };
    await expect(f.adapter().createTask(key, request)).rejects.toMatchObject({ outcome: 'unknown' });
    const original = f.human.lookup(request.command.commandId)!;
    f.setCurrent(false);
    f.setCurrent(true);
    const task = await f.adapter().createTask(key, request);
    expect(task.subject).toBe(request.subject);
    expect(f.human.getTask(task.id).subject).toBe(request.subject);
    expect(f.human.lookup(request.command.commandId)).toEqual(original);
    expect(f.human.listTasks()).toHaveLength(2);
    expect(f.getConnections).toHaveBeenCalledTimes(1);
    expect(f.resolve).toHaveBeenCalledTimes(1);
    expect(f.invoke.mock.calls.map(([r]) => r.operation)).toEqual(['task.create', 'command.lookup']);
    expect(f.invoke.mock.calls.every(([r]) => r.handle.handleId === f.handle.handleId)).toBe(true);
    acknowledgeHostTaskSubmission(key, request.command.commandId);
  }
);

it.each(['foreign', 'duplicate', 'held', 'retired'] as const)(
  'retains a committed Create when fresh owner validation is %s',
  async (scenario) => {
    const f = fixture();
    const key = 'host-team:TEST-original';
    const request = { command: identity('TEST-create-owner-check'), subject: 'TEST original' };
    await expect(f.adapter().createTask(key, request)).rejects.toMatchObject({ outcome: 'unknown' });
    const original = f.human.lookup(request.command.commandId)!;
    f.setCurrent(false);
    f.setCurrent(true);
    f.getConnections.mockImplementationOnce(async () => {
      const binding = { handle: f.handle, label: 'test-team', members: [] };
      if (scenario === 'retired') f.setCurrent(false);
      return {
        state: scenario === 'held' ? 'hold' : 'ready',
        bindings:
          scenario === 'foreign'
            ? [{ ...binding, handle: { handleId: 'TEST-foreign' } }]
            : scenario === 'duplicate'
              ? [binding, binding]
              : [binding],
      };
    });
    await expect(f.adapter().createTask(key, request)).rejects.toMatchObject({
      code: scenario === 'retired' ? 'context-changed' : 'owner-unavailable',
      outcome: 'unknown',
    });
    expect(f.invoke.mock.calls.map(([r]) => r.operation)).toEqual(['task.create']);
    expect(f.human.lookup(request.command.commandId)).toEqual(original);
    f.setCurrent(true);
    await expect(f.adapter().createTask(key, request)).resolves.toMatchObject({
      subject: request.subject,
    });
    expect(f.invoke.mock.calls.map(([r]) => r.operation)).toEqual(['task.create', 'command.lookup']);
    expect(f.human.listTasks()).toHaveLength(2);
  }
);

it('releases an original retired Create only when it never started any effect', async () => {
  const f = fixture();
  const key = 'host-team:TEST-original';
  const request = { command: identity('TEST-create-before-dispatch'), subject: 'TEST original' };
  f.resolve.mockImplementationOnce(async () => {
    f.setCurrent(false);
    return { handle: f.handle, teamName: 'test-team' };
  });
  await expect(f.adapter().createTask(key, request)).rejects.toMatchObject({
    code: 'context-changed',
    outcome: 'not-dispatched',
  });
  f.setCurrent(true);
  await expect(f.adapter().createTask(key, request)).rejects.toMatchObject({
    name: 'HostTaskSubmissionRefusal',
    code: 'context-changed',
    outcome: 'not-dispatched',
    commandId: request.command.commandId,
  });
  expect(f.getConnections).toHaveBeenCalledTimes(1);
  expect(f.invoke).not.toHaveBeenCalled();
  expect(f.human.lookup(request.command.commandId)).toBeUndefined();
  f.keepAck();
  await expect(f.adapter().createTask(key, request)).resolves.toMatchObject({
    subject: request.subject,
  });
  expect(f.invoke.mock.calls.map(([r]) => r.operation)).toEqual(['task.create']);
  expect(f.human.listTasks()).toHaveLength(2);
});
