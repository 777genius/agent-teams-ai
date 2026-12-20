import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { projectBackendResult } from '../../../src/features/agent-backend/main/adapters/output/projectBackendResult';
import {
  createHostToolApprovals,
  HOST_APPROVAL_IDLE_POLL_MS,
} from '../../../src/features/agent-backend/renderer/createHostToolApprovals';
import { hostTeamSelectionKey } from '../../../src/features/agent-backend/renderer/hostTeamRouting';
import { TeamProductReadOrder } from '../../../src/features/agent-backend/renderer/TeamProductReadOrder';

import type {
  AgentBackendApi,
  BackendOperationRequest,
} from '../../../src/features/agent-backend/contracts/operations';
import type { ToolApprovalEvent } from '@shared/types/team';

const stops: (() => void)[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-12T09:00:00Z'));
});
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  vi.useRealTimers();
});

/** One launched Team `TEST-A` (optional) and one Team `TEST-B` that never launches. */
function fixture(options: { controllable?: boolean } = {}) {
  const launched = new Set<string>();
  const failing = new Set<string>();
  const calls: BackendOperationRequest[] = [];
  let connectionReads = 0;
  const fact = {
    inputId: 'TEST-input',
    interactionRef: 'TEST-ref',
    kind: 'permission' as const,
    phase: 'pending',
    expiresAt: Date.now() + 300_000,
  };
  const backend: AgentBackendApi = {
    getConnections: async () => {
      connectionReads++;
      await Promise.resolve();
      return {
        state: 'ready',
        bindings: ['TEST-A', 'TEST-B'].map((handleId) => ({
          handle: { handleId },
          label: handleId,
          members: [{ memberId: 'TEST-alice', label: 'alice' }],
        })),
      };
    },
    invoke: async (request) => {
      calls.push(request);
      await Promise.resolve();
      const handleId = request.handle.handleId;
      if (request.operation === 'team.launch.read') {
        if (failing.has(handleId)) throw new Error('TEST launch read unavailable');
        if (!launched.has(handleId)) return { ok: true, value: null };
        return {
          ok: true,
          value: {
            launchId: 'TEST-launch',
            rosterRevision: 'TEST-roster',
            status: 'pending',
            expected: 1,
            ready: 0,
            retryCapability: 'same-binding-no-allocation-only',
            members: [
              {
                memberId: 'TEST-alice',
                generation: options.controllable === false ? null : 'TEST-generation',
                attemptId: 'TEST-attempt',
                status: 'pending-human',
                nativeReady: true,
                usable: false,
                controlAvailable: options.controllable !== false,
                noAllocation: false,
                reason: 'human-required',
              },
            ],
          },
        };
      }
      if (request.operation === 'runtime.activity.snapshot')
        return projectBackendResult(request, {
          ok: true,
          value: {
            memberId: 'TEST-alice',
            cursor: 'TEST_cursor',
            retainedFrom: 1,
            events: [],
            hasMore: false,
            state: {
              phase: 'allocated',
              custody: 'owned',
              sealed: false,
              nativeReady: true,
              activeInputs: 1,
              queuedInputs: 0,
              partial: false,
              control: null,
              diagnostic: null,
              interactions: [fact],
            },
            latest: {
              text: [],
              tools: [],
              usage: [],
              compaction: null,
              interactions: [
                {
                  eventId: 'TEST-event',
                  sequence: 1,
                  inputId: fact.inputId,
                  data: {
                    kind: 'interaction',
                    interactionRef: fact.interactionRef,
                    request: { kind: 'permission', tool: 'Bash', input: { command: 'TEST' } },
                  },
                },
              ],
            },
          },
        });
      if (request.operation === 'runtime.activity.feed')
        return projectBackendResult(request, {
          ok: true,
          value: {
            memberId: 'TEST-alice',
            cursor: 'TEST_cursor',
            retainedFrom: 1,
            events: [],
            hasMore: false,
          },
        });
      throw new Error(`Unexpected effect ${request.operation}`);
    },
  };
  const approvals = createHostToolApprovals({
    backend,
    captureScope: () => () => true,
    readOrder: new TeamProductReadOrder(),
  });
  const events: ToolApprovalEvent[] = [];
  const reads = (operation: string, handleId?: string) =>
    calls.filter(
      (call) =>
        call.operation === operation &&
        (handleId === undefined || call.handle.handleId === handleId)
    ).length;
  return {
    approvals,
    backend,
    events,
    launched,
    failing,
    calls,
    reads,
    connectionReads: () => connectionReads,
    subscribe: () => stops.push(approvals.subscribe((_event, value) => events.push(value))),
  };
}

const visible = (events: ToolApprovalEvent[]) => events.filter((event) => 'toolName' in event);

describe('Host approval observation cadence', () => {
  it('uses an observable connection read for the background poll', async () => {
    const f = fixture();
    const observe = vi.fn(() => f.backend.getConnections());
    f.backend.observeConnections = observe;
    f.subscribe();
    await vi.advanceTimersByTimeAsync(0);
    expect(observe).toHaveBeenCalledTimes(1);
    expect(f.reads('team.launch.read')).toBe(2);
  });

  it('does not re-read Teams without a launch every second', async () => {
    const f = fixture();
    f.subscribe();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.reads('team.launch.read')).toBe(2);
    expect(f.connectionReads()).toBe(1);
    await vi.advanceTimersByTimeAsync(HOST_APPROVAL_IDLE_POLL_MS - 1);
    expect(f.reads('team.launch.read')).toBe(2);
    expect(f.connectionReads()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.reads('team.launch.read')).toBe(4);
    expect(f.connectionReads()).toBe(2);
  });

  it('still finds an unhinted launch within the idle bound and then polls it every second', async () => {
    const f = fixture();
    f.subscribe();
    await vi.advanceTimersByTimeAsync(0);
    f.launched.add('TEST-A');
    await vi.advanceTimersByTimeAsync(HOST_APPROVAL_IDLE_POLL_MS);
    expect(visible(f.events)).toHaveLength(1);
    expect(visible(f.events)[0]).toMatchObject({ teamName: hostTeamSelectionKey('TEST-A') });
    const launchedReads = f.reads('team.launch.read', 'TEST-A');
    const idleReads = f.reads('team.launch.read', 'TEST-B');
    await vi.advanceTimersByTimeAsync(3000);
    // The launched Team keeps the original cadence; the idle Team is not re-read yet.
    expect(f.reads('team.launch.read', 'TEST-A')).toBe(launchedReads + 3);
    expect(f.reads('team.launch.read', 'TEST-B')).toBe(idleReads);
    // The delivered approval stays pending (no dismissal) across the cycles.
    expect(f.events.filter((event) => 'dismissed' in event)).toHaveLength(0);
  });

  it('delivers a hinted launch approval without the idle wait', async () => {
    const f = fixture();
    f.subscribe();
    await vi.advanceTimersByTimeAsync(0);
    f.launched.add('TEST-A');
    f.approvals.expedite();
    await vi.advanceTimersByTimeAsync(0);
    expect(visible(f.events)).toHaveLength(1);
  });

  it('applies a hint that arrives while a cycle is already reading', async () => {
    const f = fixture();
    f.subscribe();
    // The first cycle is in flight; its reads predate the launch.
    f.launched.add('TEST-A');
    f.approvals.expedite('TEST-A');
    f.launched.delete('TEST-A');
    await vi.advanceTimersByTimeAsync(0);
    expect(visible(f.events)).toHaveLength(0);
    f.launched.add('TEST-A');
    await vi.advanceTimersByTimeAsync(1000);
    expect(visible(f.events)).toHaveLength(1);
  });

  it('keeps the one-second cadence after a failed read', async () => {
    const f = fixture();
    f.failing.add('TEST-B');
    f.subscribe();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.connectionReads()).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.connectionReads()).toBe(2);
    expect(f.reads('team.launch.read', 'TEST-B')).toBe(2);
  });

  it('skips confirming tool reads when no tool evidence was staged', async () => {
    const f = fixture({ controllable: false });
    f.launched.add('TEST-A');
    stops.push(f.approvals.subscribeActivity(() => undefined));
    await f.approvals.setToolActivityTracking(hostTeamSelectionKey('TEST-A'), true);
    await vi.advanceTimersByTimeAsync(0);
    const before = { launch: f.reads('team.launch.read'), connections: f.connectionReads() };
    await vi.advanceTimersByTimeAsync(1000);
    // One launch read and one discovery per cycle: no confirming launch or final discovery.
    expect(f.reads('team.launch.read') - before.launch).toBe(1);
    expect(f.connectionReads() - before.connections).toBe(1);
    expect(f.reads('runtime.read')).toBe(0);
  });
});
