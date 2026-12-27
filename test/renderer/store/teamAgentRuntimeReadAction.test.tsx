import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { createHostProjectRuntimeApi } from '@features/agent-backend/renderer/createHostProjectRuntimeApi';
import { createHostTeamLifecycle } from '@features/agent-backend/renderer/createHostTeamLifecycle';
import { TeamProductReadOrder } from '@features/agent-backend/renderer/TeamProductReadOrder';
import { ScopedReadRequests, type TeamReadScope } from '@features/team-read-recovery/renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStore } from 'zustand';

import { createTeamAgentRuntimeReadAction } from '../../../src/renderer/store/team/teamAgentRuntimeReadAction';

import type { TeamAgentRuntimeSnapshot } from '../../../src/shared/types/team';
import type { BackendLaunchSnapshot } from '@features/agent-backend/contracts/launch';
import type {
  AgentBackendApi,
  BackendRuntimeSnapshot,
} from '@features/agent-backend/contracts/operations';

const watcher = vi.hoisted(() => ({
  state: {
    leadActivityByTeam: {} as Record<string, 'active' | 'idle' | undefined>,
    fetchTeamAgentRuntime: async (_team: string): Promise<void> => undefined,
  },
}));
vi.mock('@renderer/store', () => ({
  useStore: <T,>(select: (state: typeof watcher.state) => T): T => select(watcher.state),
}));
vi.mock('@renderer/store/slices/teamSlice', () => ({
  isTeamProvisioningActive: () => false,
  selectTeamDataForName: () => ({ isAlive: true }),
}));

import {
  __resetTeamAgentRuntimeWatcherForTests,
  useTeamAgentRuntimeWatcher,
} from '../../../src/renderer/components/team/useTeamAgentRuntimeWatcher';

type RuntimeState = ReturnType<Parameters<typeof createTeamAgentRuntimeReadAction>[0]['get']>;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const snapshot = (alive: boolean, teamName = 'TEST-team'): TeamAgentRuntimeSnapshot => ({
  teamName,
  runId: 'TEST-run',
  updatedAt: '2026-12-15T00:00:00.000Z',
  members: {
    lead: { memberName: 'lead', alive, restartable: alive, updatedAt: '2026-12-15T00:00:00.000Z' },
  },
});

function fixture(readSnapshot = vi.fn<(team: string) => Promise<TeamAgentRuntimeSnapshot>>()) {
  const store = createStore<RuntimeState>(() => ({
    provisioningRuns: {},
    currentProvisioningRunIdByTeam: {},
    currentRuntimeRunIdByTeam: {},
    provisioningErrorByTeam: {},
    ignoredProvisioningRunIds: {},
    provisioningStartedAtFloorByTeam: {},
    ignoredRuntimeRunIds: {},
    leadActivityByTeam: {},
    memberSpawnStatusesByTeam: {},
    teamAgentRuntimeByTeam: {},
  }));
  const scope: TeamReadScope = { contextId: 'TEST-local', contextEpoch: 0, teamStateEpoch: 0 };
  const requests = new ScopedReadRequests<void>(() => undefined);
  const refresh = createTeamAgentRuntimeReadAction({
    get: store.getState,
    set: (update) => store.setState(update),
    requests,
    available: () => true,
    captureScope: () => ({ ...scope }),
    isScopeCurrent: (_team, captured) =>
      captured.contextId === scope.contextId &&
      captured.contextEpoch === scope.contextEpoch &&
      captured.teamStateEpoch === scope.teamStateEpoch,
    readSnapshot,
    previousFreshness: (_team, visible) => visible,
    rememberFreshness: vi.fn(),
    refreshAdoptedRun: vi.fn(),
  });
  return { store, scope, requests, refresh, readSnapshot };
}

async function microtasks(): Promise<void> {
  for (let index = 0; index < 15; index++) await Promise.resolve();
}

describe('ordinary runtime refresh ownership', () => {
  it('coalesces overlapping callers into one fresh successor without caching settled results', async () => {
    const first = deferred<TeamAgentRuntimeSnapshot>(),
      second = deferred<TeamAgentRuntimeSnapshot>();
    const f = fixture();
    f.readSnapshot
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockResolvedValueOnce(snapshot(true));
    const original = f.refresh('TEST-team');
    const completed = vi.fn();
    const joined = Array.from({ length: 12 }, () => f.refresh('TEST-team').then(completed));
    expect(f.readSnapshot).toHaveBeenCalledTimes(1);
    first.resolve(snapshot(true));
    await original;
    await microtasks();
    expect(f.readSnapshot).toHaveBeenCalledTimes(2);
    expect(completed).not.toHaveBeenCalled();
    expect(f.store.getState().teamAgentRuntimeByTeam['TEST-team'].members.lead.alive).toBe(true);
    second.resolve(snapshot(false));
    await Promise.all(joined);
    expect(completed).toHaveBeenCalledTimes(12);
    expect(f.store.getState().teamAgentRuntimeByTeam['TEST-team'].members.lead.alive).toBe(false);
    await f.refresh('TEST-team');
    expect(f.readSnapshot).toHaveBeenCalledTimes(3);
    expect(f.store.getState().teamAgentRuntimeByTeam['TEST-team'].members.lead.alive).toBe(true);
  });

  it('runs the requested fresh successor after a failed predecessor', async () => {
    const first = deferred<TeamAgentRuntimeSnapshot>(),
      second = deferred<TeamAgentRuntimeSnapshot>();
    const f = fixture();
    f.readSnapshot.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const original = f.refresh('TEST-team'),
      joined = f.refresh('TEST-team');
    expect(f.readSnapshot).toHaveBeenCalledTimes(1);
    first.reject(new Error('TEST original read unavailable'));
    await original;
    await microtasks();
    expect(f.readSnapshot).toHaveBeenCalledTimes(2);
    expect(f.store.getState().teamAgentRuntimeByTeam).toEqual({});
    second.resolve(snapshot(false));
    await joined;
    expect(f.store.getState().teamAgentRuntimeByTeam['TEST-team'].members.lead.alive).toBe(false);
  });

  it.each(['contextEpoch', 'teamStateEpoch'] as const)(
    'retires queued demand and rejects old publication after %s changes',
    async (field) => {
      const first = deferred<TeamAgentRuntimeSnapshot>(),
        current = deferred<TeamAgentRuntimeSnapshot>();
      const f = fixture();
      f.readSnapshot
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(current.promise)
        .mockResolvedValueOnce(snapshot(false));
      const original = f.refresh('TEST-team'),
        retired = f.refresh('TEST-team');
      expect(f.readSnapshot).toHaveBeenCalledTimes(1);
      Object.assign(f.scope, { [field]: 1 });
      const fresh = f.refresh('TEST-team');
      await retired;
      expect(f.readSnapshot).toHaveBeenCalledTimes(2);
      first.resolve(snapshot(true));
      await original;
      expect(f.store.getState().teamAgentRuntimeByTeam).toEqual({});
      const next = f.refresh('TEST-team');
      expect(f.readSnapshot).toHaveBeenCalledTimes(2);
      current.resolve(snapshot(false));
      await Promise.all([fresh, next]);
      expect(f.readSnapshot).toHaveBeenCalledTimes(3);
      expect(f.store.getState().teamAgentRuntimeByTeam['TEST-team'].members.lead.alive).toBe(false);
    }
  );

  it.each(['delete', 'clear'] as const)(
    'settles queued callers when existing cleanup calls %s',
    async (cleanup) => {
      const first = deferred<TeamAgentRuntimeSnapshot>();
      const f = fixture();
      f.readSnapshot.mockReturnValueOnce(first.promise).mockResolvedValueOnce(snapshot(false));
      const original = f.refresh('TEST-team'),
        retired = f.refresh('TEST-team');
      expect(f.readSnapshot).toHaveBeenCalledTimes(1);
      Object.assign(f.scope, { teamStateEpoch: 1 });
      if (cleanup === 'delete') f.requests.delete('TEST-team');
      else f.requests.clear();
      await retired;
      await f.refresh('TEST-team');
      expect(f.readSnapshot).toHaveBeenCalledTimes(2);
      const current = f.store.getState().teamAgentRuntimeByTeam['TEST-team'];
      first.resolve(snapshot(true));
      await original;
      expect(f.store.getState().teamAgentRuntimeByTeam['TEST-team']).toBe(current);
      expect(current.members.lead.alive).toBe(false);
    }
  );

  it('keeps unrelated teams independent while one team has a pending read', async () => {
    const first = deferred<TeamAgentRuntimeSnapshot>();
    const f = fixture();
    f.readSnapshot
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(snapshot(false, 'TEST-other'));
    const pending = f.refresh('TEST-team');
    await f.refresh('TEST-other');
    expect(f.store.getState().teamAgentRuntimeByTeam['TEST-other'].members.lead.alive).toBe(false);
    first.resolve(snapshot(true));
    await pending;
  });
});

describe('Host runtime reads through an ordinary watcher transition', () => {
  let root: Root | undefined;
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    __resetTeamAgentRuntimeWatcherForTests();
    watcher.state.leadActivityByTeam = {};
  });
  afterEach(() => {
    act(() => root?.unmount());
    root = undefined;
    document.body.innerHTML = '';
    __resetTeamAgentRuntimeWatcherForTests();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('preserves one active backend probe when idle becomes active before the original read settles', async () => {
    const handleId = 'TEST-pending-runtime-probe',
      team = 'host-team:' + handleId;
    const gate = deferred<void>();
    const reads: string[] = [];
    let active = 0,
      maximumActive = 0;
    const members: BackendLaunchSnapshot['members'] = Array.from({ length: 5 }, (_, index) => ({
      memberId: 'TEST-member-' + index,
      generation: 'TEST-generation-' + index,
      attemptId: 'TEST-attempt-' + index,
      status: 'ready',
      nativeReady: true,
      usable: true,
      controlAvailable: true,
      noAllocation: false,
      reason: 'ready',
    }));
    const launch: BackendLaunchSnapshot = {
      launchId: 'TEST-launch',
      rosterRevision: 'TEST-roster',
      startedAtMs: 100,
      observedAtMs: 200,
      status: 'ready',
      ready: 5,
      expected: 5,
      retryCapability: 'same-binding-no-allocation-only',
      members,
    };
    const backend: AgentBackendApi = {
      getConnections: async () => ({
        state: 'ready',
        bindings: [
          {
            handle: { handleId },
            label: 'TEST runtime',
            projectContextMode: 'shared',
            ownerResourceRef: 'TEST-owner',
            teamResourceRef: 'TEST-team',
            members: [],
          },
        ],
      }),
      invoke: async (request) => {
        if (request.operation === 'team.launch.read')
          return { ok: true, value: structuredClone(launch) };
        if (request.operation === 'team.launch.configuration.read')
          return {
            ok: true,
            value: {
              launch: structuredClone(launch),
              members: members.map((member, index) => ({
                memberId: member.memberId,
                label: index === 0 ? 'team-lead' : 'worker-' + index,
                role: index === 0 ? 'lead' : 'member',
                selected: {
                  provider: 'codex' as const,
                  workspace: '/TEST/runtime-overlap',
                  model: 'TEST-model',
                  capabilities: [],
                },
              })),
            },
          };
        if (request.operation !== 'runtime.read') throw new Error('Unexpected operation');
        reads.push(request.payload.memberId);
        active++;
        maximumActive = Math.max(maximumActive, active);
        try {
          await gate.promise;
          const value: BackendRuntimeSnapshot = {
            memberId: request.payload.memberId,
            generation: request.payload.expectedGeneration,
            phase: 'allocated',
            sealed: false,
            custody: 'owned',
            attached: true,
            nativeReady: true,
            inputs: [],
            interactions: [],
          };
          return { ok: true, value };
        } finally {
          active--;
        }
      },
    };
    const api = createHostProjectRuntimeApi({
      backend,
      captureScope: () => () => true,
      readOrder: new TeamProductReadOrder(),
      lifecycle: createHostTeamLifecycle(backend),
    });
    const f = fixture(vi.fn((name) => api.getTeamAgentRuntime(name)));
    const pending: Promise<void>[] = [];
    watcher.state.fetchTeamAgentRuntime = (name) => {
      const read = f.refresh(name);
      pending.push(read);
      return read;
    };
    const Probe = () => {
      useTeamAgentRuntimeWatcher({ teamName: team, enabled: true });
      return null;
    };
    watcher.state.leadActivityByTeam[team] = 'idle';
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    try {
      await act(async () => {
        root!.render(React.createElement(Probe));
        await microtasks();
      });
      expect(reads).toEqual(['TEST-member-0']);
      watcher.state.leadActivityByTeam[team] = 'active';
      await act(async () => {
        root!.render(React.createElement(Probe));
        await microtasks();
      });
      expect(pending).toHaveLength(2);
      expect(reads).toEqual(['TEST-member-0']);
      expect(maximumActive).toBe(1);
    } finally {
      await act(async () => {
        gate.resolve();
        await Promise.all(pending);
      });
    }
    expect(f.readSnapshot).toHaveBeenCalledTimes(2);
    expect(reads).toHaveLength(10);
    expect(maximumActive).toBe(1);
    expect(active).toBe(0);
    expect(Object.keys(f.store.getState().teamAgentRuntimeByTeam[team].members)).toHaveLength(5);
  });
});
