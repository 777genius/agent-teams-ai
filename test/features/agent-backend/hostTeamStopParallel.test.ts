import { describe, expect, it } from 'vitest';

import { createHostTeamLifecycle } from '../../../src/features/agent-backend/core/application/createHostTeamLifecycle';

import type { BackendLaunchSnapshot } from '../../../src/features/agent-backend/contracts/launch';
import type { AgentBackendApi } from '../../../src/features/agent-backend/contracts/operations';

const connection = { handle: { handleId: 'original' }, label: 'Team', members: [] };
const member = (
  memberId: string,
  generation: string | null,
  attemptId = 'attempt-' + memberId
) => ({
  memberId,
  generation,
  attemptId,
  status: 'pending-bootstrap' as const,
  nativeReady: false,
  usable: false,
  controlAvailable: false,
  noAllocation: false,
  reason: 'preparing',
});
const snapshot = (
  members: BackendLaunchSnapshot['members'],
  launchId = 'run'
): BackendLaunchSnapshot => ({
  launchId,
  rosterRevision: 'revision',
  status: 'pending',
  ready: 0,
  expected: members.length,
  retryCapability: 'same-binding-no-allocation-only',
  members,
});
const released = (memberId: string, generation: string) => ({
  memberId,
  generation,
  phase: 'closed',
  sealed: false,
  custody: 'released',
  attached: false,
  nativeReady: false,
  inputs: [],
  interactions: [],
});

function host(read: () => BackendLaunchSnapshot, failFirstStopOf?: string) {
  const stops: { memberId: string; commandId: string; generation: string }[] = [];
  let inFlight = 0,
    peak = 0,
    failed = false;
  const backend: AgentBackendApi = {
    getConnections: () => Promise.reject(new Error('unused')),
    invoke: async (request) => {
      if (request.operation === 'team.launch.read') return { ok: true, value: read() } as never;
      if (request.operation !== 'runtime.stop') throw new Error('Unexpected ' + request.operation);
      const { memberId } = request.payload;
      const expectedGeneration = request.payload.expectedGeneration ?? '';
      stops.push({ memberId, commandId: request.commandId, generation: expectedGeneration });
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight--;
      if (memberId === failFirstStopOf && !failed) {
        failed = true;
        return { ok: false, code: 'unavailable', outcome: 'unknown' } as never;
      }
      return { ok: true, value: released(memberId, expectedGeneration) } as never;
    },
  };
  const timing = {
    allocationWaitMs: 60,
    allocationPollMs: 5,
    sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  };
  return { stops, peak: () => peak, lifecycle: createHostTeamLifecycle(backend, timing) };
}

describe('parallel Team Stop', () => {
  it('stops at most four members at once and replays the same command identities', async () => {
    const members = Array.from({ length: 9 }, (_, i) => member('m' + i, '1'));
    const f = host(() => snapshot(members), 'm3');
    const stop = f.lifecycle.captureStop(connection, snapshot(members), () => true);
    await expect(stop()).rejects.toMatchObject({ code: 'unavailable' });
    expect(f.peak()).toBeGreaterThan(1);
    expect(f.peak()).toBeLessThanOrEqual(4);
    await stop();
    const ids = (memberId: string) =>
      f.stops.filter((s) => s.memberId === memberId).map((s) => s.commandId);
    expect(new Set(ids('m3')).size).toBe(1);
    expect(ids('m3')).toHaveLength(2);
  });

  it('waits for a still-allocating member and stops the generation it receives, once chosen', async () => {
    const original = snapshot([member('a', '1'), member('b', null)]);
    let reads = 0;
    const f = host(() => snapshot([member('a', '1'), member('b', ++reads > 2 ? '7' : null)]));
    await f.lifecycle.stopCaptured(connection, original, () => true, { awaitAllocation: true });
    expect(f.stops).toEqual([
      expect.objectContaining({ memberId: 'a', generation: '1' }),
      expect.objectContaining({ memberId: 'b', generation: '7' }),
    ]);
  });

  it('holds without waiting for a budgeted Stop and after the wait expires', async () => {
    const pending = snapshot([member('a', '1'), member('b', null)]);
    const budget = host(() => pending);
    await expect(
      budget.lifecycle.stopCaptured(connection, pending, () => true)
    ).rejects.toMatchObject({ code: 'hold' });
    expect(budget.stops.map((s) => s.memberId)).toEqual(['a']);
    const user = host(() => pending);
    await expect(
      user.lifecycle.stopCaptured(connection, pending, () => true, { awaitAllocation: true })
    ).rejects.toMatchObject({ code: 'hold' });
  });

  it('never moves the intent onto a replacement attempt or launch', async () => {
    const original = snapshot([member('b', null)]);
    for (const replacement of [
      snapshot([member('b', '9', 'new')]),
      snapshot([member('b', '9')], 'other'),
    ]) {
      const f = host(() => replacement);
      await expect(
        f.lifecycle.stopCaptured(connection, original, () => true, { awaitAllocation: true })
      ).rejects.toMatchObject({ code: 'conflict' });
      expect(f.stops).toEqual([]);
    }
  });
});
