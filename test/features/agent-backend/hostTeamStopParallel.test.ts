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

function host(
  read: () => BackendLaunchSnapshot,
  failFirstStopOf?: string,
  notOpened: (memberId: string) => boolean = () => false
) {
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
      if (notOpened(memberId)) return { ok: false, code: 'hold', outcome: 'rejected' } as never;
      if (memberId === failFirstStopOf && !failed) {
        failed = true;
        return { ok: false, code: 'unavailable', outcome: 'unknown' } as never;
      }
      return { ok: true, value: released(memberId, expectedGeneration) } as never;
    },
  };
  const timing = {
    startWaitMs: 60,
    startPollMs: 5,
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

  // The real Host gives a not-started member its generation, but no session until it opens.
  it('replays the same Stop for a member the Host has not opened yet', async () => {
    const early = snapshot([member('a', '1'), { ...member('b', '2'), status: 'not-started' }]);
    let refusals = 2;
    const f = host(
      () => early,
      undefined,
      (memberId) => memberId === 'b' && refusals-- > 0
    );
    await f.lifecycle.stopCaptured(connection, early, () => true, { waitForStart: true });
    const b = f.stops.filter((s) => s.memberId === 'b');
    expect(b).toHaveLength(3);
    expect(new Set(b.map((s) => s.commandId)).size).toBe(1);
    expect(f.stops.filter((s) => s.memberId === 'a')).toHaveLength(1);
  });

  it('holds without replay for a budgeted Stop, an opened member, or once the wait expires', async () => {
    const early = snapshot([{ ...member('b', '2'), status: 'not-started' }]);
    const budget = host(
      () => early,
      undefined,
      () => true
    );
    await expect(
      budget.lifecycle.stopCaptured(connection, early, () => true)
    ).rejects.toMatchObject({ code: 'hold' });
    expect(budget.stops).toHaveLength(1);
    const opened = snapshot([{ ...member('b', '2'), status: 'ready' }]);
    const ready = host(
      () => opened,
      undefined,
      () => true
    );
    await expect(
      ready.lifecycle.stopCaptured(connection, opened, () => true, { waitForStart: true })
    ).rejects.toMatchObject({ code: 'hold' });
    expect(ready.stops).toHaveLength(1);
    const user = host(
      () => early,
      undefined,
      () => true
    );
    await expect(
      user.lifecycle.stopCaptured(connection, early, () => true, { waitForStart: true })
    ).rejects.toMatchObject({ code: 'hold' });
    expect(user.stops.length).toBeGreaterThan(2);
  });

  it('keeps an unbound allocation as a hold while stopping every known generation', async () => {
    const mixed = snapshot([member('a', '1'), member('b', null)]);
    const f = host(() => mixed);
    await expect(
      f.lifecycle.stopCaptured(connection, mixed, () => true, { waitForStart: true })
    ).rejects.toMatchObject({ code: 'hold' });
    expect(f.stops.map((s) => s.memberId)).toEqual(['a']);
  });
});
