import { describe, expect, it } from 'vitest';

import { isBoardReadIdentity, isMonitorRequest } from '../../../src/features/pr-monitor/contracts';
import { createBoardReadCoordinator } from '../../../src/features/pr-monitor/main/adapters/input/boardReadCoordinator';

import type { MonitorRequest, MonitorResponse } from '../../../src/features/pr-monitor/contracts';

type BoardOperation = Extract<MonitorRequest, { operation: 'board' }>;

const request: BoardOperation = {
  operation: 'board', contextId: 'local', projectId: 'TEST', requestId: 'one',
  windowStart: '2026-11-28T00:00:00Z',
};
const success: MonitorResponse = { ok: true, value: { items: [], nextPage: null, fetchedAt: request.windowStart } };
function fixture() {
  const calls: Array<{ request: BoardOperation; signal: AbortSignal; resolve: (value: MonitorResponse) => void }> = [];
  const coordinator = createBoardReadCoordinator((input, signal) => new Promise((resolve) => calls.push({ request: input, signal, resolve })));
  return { coordinator, calls };
}

describe('native board operation coordinator', () => {
  it('coalesces an identical operation and rejects changed parameters under the same ID', async () => {
    const { coordinator, calls } = fixture();
    const first = coordinator.read(1, request);
    expect(coordinator.read(1, { ...request })).toBe(first);
    expect(await coordinator.read(1, { ...request, includeDeployments: true })).toMatchObject({ error: { kind: 'invalid_request' } });
    expect(calls).toHaveLength(1);
    calls[0]!.resolve(success);
    expect(await first).toEqual(success);
    coordinator.dispose();
  });
  it('late completion cannot retire the replacement operation', async () => {
    const { coordinator, calls } = fixture();
    const first = coordinator.read(1, request);
    await Promise.resolve();
    const replacement = { ...request, requestId: 'two' };
    const second = coordinator.read(1, replacement);
    expect(await first).toMatchObject({ error: { kind: 'aborted' } });
    calls[0]!.resolve(success);
    await Promise.resolve();
    expect(coordinator.read(1, replacement)).toBe(second);
    coordinator.cancel(1, { ...request, requestId: 'one' });
    expect(calls[1]!.signal.aborted).toBe(false);
    calls[1]!.resolve(success);
    expect(await second).toEqual(success);
    coordinator.dispose();
  });
  it('keeps distinct projects and owners isolated and cancels them on dispose', async () => {
    const { coordinator, calls } = fixture();
    const first = coordinator.read(1, request);
    const second = coordinator.read(1, { ...request, projectId: 'other' });
    await Promise.resolve();
    coordinator.cancel(2, { ...request, requestId: 'one' });
    coordinator.cancel(1, { ...request, requestId: 'wrong' });
    expect(calls.every((call) => !call.signal.aborted)).toBe(true);
    coordinator.dispose();
    expect(await first).toMatchObject({ error: { kind: 'aborted' } });
    expect(await second).toMatchObject({ error: { kind: 'aborted' } });
    expect(calls.every((call) => call.signal.aborted)).toBe(true);
  });
  it('caps active scopes without starting an excess source read', async () => {
    const { coordinator, calls } = fixture();
    const pending = Array.from({ length: 16 }, (_, i) => coordinator.read(1, { ...request, projectId: 'project-' + i }));
    expect(await coordinator.read(1, { ...request, projectId: 'overflow' })).toMatchObject({ error: { kind: 'unknown' } });
    expect(calls).toHaveLength(16);
    coordinator.dispose();
    expect((await Promise.all(pending)).every((result) => !result.ok && result.error.kind === 'aborted')).toBe(true);
  });
  it('does not invoke a source after cancellation before scheduling', async () => {
    const { coordinator, calls } = fixture();
    const pending = coordinator.read(1, request);
    coordinator.cancel(1, { ...request, requestId: 'one' });
    expect(await pending).toMatchObject({ error: { kind: 'aborted' } });
    expect(calls).toHaveLength(0);
    coordinator.dispose();
  });
  it('sanitizes a rejected provider read and permits a fresh operation', async () => {
    let fail!: (error: Error) => void;
    let finish!: (value: MonitorResponse) => void;
    let calls = 0;
    const coordinator = createBoardReadCoordinator(() => {
      calls++;
      return new Promise((resolve, reject) => {
        if (calls === 1) fail = reject;
        else finish = resolve;
      });
    });
    const first = coordinator.read(1, request);
    await Promise.resolve();
    fail(new Error('PRIVATE_PROVIDER_PAYLOAD'));
    const result = await first;
    expect(result).toMatchObject({ error: { kind: 'unknown' } });
    expect(JSON.stringify(result)).not.toContain('PRIVATE_PROVIDER_PAYLOAD');
    const next = coordinator.read(1, request);
    await Promise.resolve();
    finish(success);
    expect(await next).toEqual(success);
    coordinator.dispose();
  });
  it('validates operation IDs and preserves legacy board compatibility', () => {
    expect(isMonitorRequest(request)).toBe(true);
    expect(isBoardReadIdentity(request)).toBe(true);
    const { requestId: _id, ...legacy } = request;
    expect(isMonitorRequest(legacy)).toBe(true);
    expect(isBoardReadIdentity(legacy)).toBe(false);
    for (const requestId of ['', 'a'.repeat(65), 'bad/path', 'a\n']) {
      expect(isMonitorRequest({ ...request, requestId })).toBe(false);
      expect(isBoardReadIdentity({ ...request, requestId })).toBe(false);
    }
  });
});
