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

type Behaviour = 'not-opened' | 'opening' | undefined;
/** Real Host: no session record -> hold/unknown; a sealed record still opening -> held/unknown. */
function host(
  read: () => BackendLaunchSnapshot,
  failFirstStopOf?: string,
  behaviour: (memberId: string, attempt: number) => Behaviour = () => undefined,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise<void>((r) => setTimeout(r, ms))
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
      const attempt = stops.filter((stop) => stop.memberId === memberId).length;
      const mode = behaviour(memberId, attempt);
      if (mode === 'not-opened') return { ok: false, code: 'hold', outcome: 'unknown' } as never;
      if (mode === 'opening')
        return {
          ok: true,
          value: { ...released(memberId, expectedGeneration), custody: 'unknown', phase: 'held' },
        } as never;
      if (memberId === failFirstStopOf && !failed) {
        failed = true;
        return { ok: false, code: 'unavailable', outcome: 'unknown' } as never;
      }
      return { ok: true, value: released(memberId, expectedGeneration) } as never;
    },
  };
  const timing = {
    startPollMs: 5,
    sleep,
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

  const early = (
    id: string,
    status: 'not-started' | 'pending-bootstrap' | 'ready' = 'not-started'
  ) => ({
    ...member(id, '2'),
    status,
  });
  const wait = { waitForStart: true, deadlineMs: Date.now() + 5_000 };

  it('replays the same Stop for a member the Host has not opened or is still opening', async () => {
    const launch = snapshot([member('a', '1'), early('b'), early('c', 'pending-bootstrap')]);
    const modes: Record<string, Behaviour> = { b: 'not-opened', c: 'opening' };
    const f = host(
      () => launch,
      undefined,
      (id, attempt) => (attempt > 2 ? undefined : modes[id])
    );
    await f.lifecycle.stopCaptured(connection, launch, () => true, wait);
    for (const id of ['b', 'c']) {
      const sent = f.stops.filter((s) => s.memberId === id);
      expect(sent).toHaveLength(3);
      expect(new Set(sent.map((s) => s.commandId)).size).toBe(1);
    }
    expect(f.stops.filter((s) => s.memberId === 'a')).toHaveLength(1);
  });

  it('gives every member one pass before any replay', async () => {
    const members = [early('b1'), early('b2'), early('b3'), early('b4'), member('run', '1')];
    const launch = snapshot(members);
    const f = host(
      () => launch,
      undefined,
      (id, attempt) => (id.startsWith('b') && attempt < 3 ? 'not-opened' : undefined)
    );
    await f.lifecycle.stopCaptured(connection, launch, () => true, wait);
    const firstPass = f.stops.slice(0, 5).map((s) => s.memberId);
    expect(firstPass).toContain('run');
  });

  it('reports a Stop that outlived the shared wait as launch-starting, never as stopped', async () => {
    const launch = snapshot([early('b')]);
    const f = host(
      () => launch,
      undefined,
      () => 'not-opened'
    );
    await expect(
      f.lifecycle.stopCaptured(connection, launch, () => true, {
        waitForStart: true,
        deadlineMs: Date.now() + 40,
      })
    ).rejects.toMatchObject({ code: 'launch-starting', outcome: 'unknown' });
    // Another Team of the same Stop shares the spent budget: one attempt, no waiting.
    const spent = host(
      () => launch,
      undefined,
      () => 'not-opened'
    );
    await expect(
      spent.lifecycle.stopCaptured(connection, launch, () => true, {
        waitForStart: true,
        deadlineMs: Date.now() - 1,
      })
    ).rejects.toMatchObject({ code: 'launch-starting' });
    expect(spent.stops).toHaveLength(1);
  });

  it('reports a still-starting member over any other failure of the same Stop', async () => {
    const launch = snapshot([member('lead', '1'), early('b')]);
    const f = host(
      () => launch,
      'lead',
      (id) => (id === 'b' ? 'not-opened' : undefined)
    );
    await expect(
      f.lifecycle.stopCaptured(connection, launch, () => true, {
        waitForStart: true,
        deadlineMs: Date.now() + 30,
      })
    ).rejects.toMatchObject({ code: 'launch-starting' });
  });

  it('keeps a changed context over a starting member as launch-starting, not forbidden', async () => {
    const launch = snapshot([early('b')]);
    let valid = true;
    const f = host(
      () => launch,
      undefined,
      () => {
        valid = false;
        return 'not-opened';
      }
    );
    await expect(
      f.lifecycle.stopCaptured(connection, launch, () => valid, wait)
    ).rejects.toMatchObject({ code: 'launch-starting' });
  });

  it('keeps a context that changes while waiting to replay as launch-starting', async () => {
    const launch = snapshot([early('b')]);
    let valid = true;
    const f = host(
      () => launch,
      undefined,
      () => 'not-opened',
      () => {
        valid = false;
        return Promise.resolve();
      }
    );
    await expect(
      f.lifecycle.stopCaptured(connection, launch, () => valid, wait)
    ).rejects.toMatchObject({ code: 'launch-starting' });
    expect(f.stops).toHaveLength(1);
  });

  it('does not replay for a budgeted Stop or a member that is already open', async () => {
    const launch = snapshot([early('b')]);
    const budget = host(
      () => launch,
      undefined,
      () => 'not-opened'
    );
    await expect(
      budget.lifecycle.stopCaptured(connection, launch, () => true)
    ).rejects.toMatchObject({ code: 'hold' });
    expect(budget.stops).toHaveLength(1);
    const open = snapshot([early('b', 'ready')]);
    const ready = host(
      () => open,
      undefined,
      () => 'not-opened'
    );
    await expect(
      ready.lifecycle.stopCaptured(connection, open, () => true, wait)
    ).rejects.toMatchObject({ code: 'hold' });
    expect(ready.stops).toHaveLength(1);
  });

  it('keeps an unbound allocation as a hold while stopping every known generation', async () => {
    const mixed = snapshot([member('a', '1'), member('b', null)]);
    const f = host(() => mixed);
    await expect(
      f.lifecycle.stopCaptured(connection, mixed, () => true, wait)
    ).rejects.toMatchObject({ code: 'hold' });
    expect(f.stops.map((s) => s.memberId)).toEqual(['a']);
  });
});
