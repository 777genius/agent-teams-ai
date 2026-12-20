import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createHostTeamChanges,
  HOST_PROGRESS_IDLE_READ_MS,
} from '../../../src/features/agent-backend/renderer/createHostTeamChanges';
import { hostTeamSelectionKey } from '../../../src/features/agent-backend/renderer/hostTeamRouting';
import { TeamProductReadOrder } from '../../../src/features/agent-backend/renderer/TeamProductReadOrder';

import type { BackendLaunchConfigurationView } from '../../../src/features/agent-backend/contracts/launch';
import type { AgentBackendApi } from '../../../src/features/agent-backend/contracts/operations';
import type { TeamChangeEvent, TeamProvisioningProgress } from '@shared/types/team';

const stream = '11111111-1111-4111-8111-111111111111';
const stops: (() => void)[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-12T09:00:00Z'));
});
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  vi.useRealTimers();
});

function started(): BackendLaunchConfigurationView {
  return {
    launch: {
      launchId: 'TEST-run',
      rosterRevision: 'TEST-revision',
      startedAtMs: Date.now(),
      observedAtMs: Date.now(),
      status: 'pending',
      ready: 0,
      expected: 1,
      retryCapability: 'same-binding-no-allocation-only',
      members: [
        {
          memberId: 'TEST-lead',
          generation: null,
          attemptId: 'TEST-attempt',
          status: 'pending-bootstrap',
          nativeReady: false,
          usable: false,
          controlAvailable: false,
          noAllocation: false,
          reason: 'bootstrap',
        },
      ],
    },
    members: [{ memberId: 'TEST-lead', label: 'lead', role: 'lead', selected: null }],
  };
}

function fixture() {
  let configuration: BackendLaunchConfigurationView | null = null;
  let configurationGate: Promise<void> | undefined;
  let sequence = 0;
  const reads = { configuration: 0, changes: 0 };
  const backend: AgentBackendApi = {
    getConnections: async () => {
      await Promise.resolve();
      return {
        state: 'ready',
        bindings: [{ handle: { handleId: 'TEST-A' }, label: 'TEST', members: [] }],
      };
    },
    invoke: async (request) => {
      if (request.operation === 'team.launch.configuration.read') {
        reads.configuration++;
        const value = structuredClone(configuration);
        await configurationGate;
        return { ok: true, value };
      }
      if (request.operation === 'team.changes.read') {
        reads.changes++;
        await Promise.resolve();
        return {
          ok: true,
          value: {
            streamId: stream,
            sequence,
            cursor: `TEST_${sequence}`,
            events: sequence
              ? [{ sequence, eventId: `${stream}:${sequence}`, kind: 'invalidate' as const }]
              : [],
          },
        };
      }
      throw new Error(`Unexpected effect ${request.operation}`);
    },
  };
  const watch = createHostTeamChanges({
    backend,
    captureScope: () => () => true,
    selectionKey: hostTeamSelectionKey,
    readOrder: new TeamProductReadOrder(),
  });
  const progress: TeamProvisioningProgress[] = [];
  const changes: TeamChangeEvent[] = [];
  stops.push(watch.subscribeProgress((_event, value) => progress.push(value)));
  stops.push(watch.subscribe((_event, value) => changes.push(value)));
  return {
    watch,
    reads,
    progress,
    changes,
    start: () => {
      configuration = started();
    },
    advanceFeed: () => {
      sequence++;
    },
    gateConfiguration: () => {
      let release!: () => void;
      configurationGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return () => {
        configurationGate = undefined;
        release();
      };
    },
  };
}

describe('Host progress observation cadence', () => {
  it('reads an unlaunched configuration less often while product changes keep their cadence', async () => {
    const f = fixture();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.reads).toEqual({ configuration: 1, changes: 1 });
    await vi.advanceTimersByTimeAsync(2000);
    await vi.advanceTimersByTimeAsync(2000);
    expect(f.reads).toEqual({ configuration: 1, changes: 3 });
    // An unhinted launch is still observed when the idle wait ends.
    f.start();
    await vi.advanceTimersByTimeAsync(HOST_PROGRESS_IDLE_READ_MS - 4000);
    expect(f.reads.configuration).toBe(2);
    expect(f.progress).toHaveLength(1);
    // A started launch keeps the original two-second progress cadence.
    await vi.advanceTimersByTimeAsync(2000);
    expect(f.reads.configuration).toBe(3);
  });

  it('delivers product changes from an unlaunched Team every cycle', async () => {
    const f = fixture();
    await vi.advanceTimersByTimeAsync(0);
    const delivered = f.changes.length;
    f.advanceFeed();
    await vi.advanceTimersByTimeAsync(2000);
    expect(f.changes.length).toBeGreaterThan(delivered);
    expect(f.reads.configuration).toBe(1);
  });

  it('reads a hinted handle on the next cycle, including a hint during its read', async () => {
    const f = fixture();
    const release = f.gateConfiguration();
    await vi.advanceTimersByTimeAsync(0);
    // The in-flight read predates the launch that the hint reports.
    f.watch.expedite('TEST-A');
    f.start();
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.progress).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(f.reads.configuration).toBe(2);
    expect(f.progress).toHaveLength(1);
  });

  it('reads an idle handle on the next cycle for a progress subscriber that joined during its read', async () => {
    const f = fixture();
    const release = f.gateConfiguration();
    await vi.advanceTimersByTimeAsync(0);
    // The running read finds no launch, but it predates the new subscriber.
    const joined: TeamProvisioningProgress[] = [];
    stops.push(f.watch.subscribeProgress((_event, value) => joined.push(value)));
    release();
    await vi.advanceTimersByTimeAsync(0);
    f.start();
    await vi.advanceTimersByTimeAsync(2000);
    expect(f.reads.configuration).toBe(2);
    expect(joined).toHaveLength(1);
  });
});
