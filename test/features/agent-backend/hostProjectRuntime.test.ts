import { describe, expect, it, vi } from 'vitest';

import { hostTeamRunId } from '../../../src/features/agent-backend/contracts/teamRunSelection';
import { hostTeamSelectionKey } from '../../../src/features/agent-backend/contracts/teamSelection';
import { createHostProjectRuntimeApi } from '../../../src/features/agent-backend/renderer/createHostProjectRuntimeApi';
import {
  createHostTeamLifecycle,
  START_WAIT_MS,
} from '../../../src/features/agent-backend/renderer/createHostTeamLifecycle';
import { TeamProductReadOrder } from '../../../src/features/agent-backend/renderer/TeamProductReadOrder';

import type { BackendConnectionSnapshot } from '../../../src/features/agent-backend/contracts/connections';
import type {
  BackendLaunchConfigurationView,
  BackendLaunchSnapshot,
} from '../../../src/features/agent-backend/contracts/launch';
import type {
  AgentBackendApi,
  BackendRuntimeSnapshot,
} from '../../../src/features/agent-backend/contracts/operations';
import type { BackendTeamSnapshot } from '../../../src/features/agent-backend/contracts/teamSnapshot';

function fixture(timing?: Parameters<typeof createHostTeamLifecycle>[1]) {
  const logical = 'TEST-logical',
    children = ['TEST-project-A', 'TEST-project-B'];
  const bindings: BackendConnectionSnapshot['bindings'] = [
    {
      handle: { handleId: logical },
      label: 'TEST logical',
      members: [],
      ownerResourceRef: 'TEST-owner',
      teamResourceRef: 'TEST-logical-ref',
      projectContextMode: 'per_project',
    },
    ...children.map((handleId, index) => ({
      handle: { handleId },
      label: 'TEST execution',
      members: [],
      ownerResourceRef: 'TEST-owner',
      teamResourceRef: `TEST-child-ref-${index}`,
      projectContextMode: 'shared' as const,
      projectContext: {
        logicalHandleId: logical,
        projectPath: `/TEST/project-${index}`,
        workContextId: `TEST-work-${index}`,
      },
    })),
  ];
  const launch = (handleId: string, index: number): BackendLaunchSnapshot => ({
    launchId: `TEST-launch-${handleId}`,
    rosterRevision: 'TEST-revision',
    startedAtMs: index + 100,
    observedAtMs: 200,
    status: 'ready',
    ready: 1,
    expected: 1,
    retryCapability: 'same-binding-no-allocation-only',
    members: [
      {
        memberId: 'TEST-lead',
        generation: `TEST-generation-${index}`,
        attemptId: 'TEST-attempt',
        status: 'ready',
        nativeReady: true,
        usable: true,
        controlAvailable: true,
        noAllocation: false,
        reason: 'ready',
      },
    ],
  });
  const launches = new Map(children.map((id, index) => [id, launch(id, index)]));
  const sessions = new Map<string, BackendRuntimeSnapshot>(
    children.map((id, index) => [
      id,
      {
        memberId: 'TEST-lead',
        generation: `TEST-generation-${index}`,
        phase: 'allocated',
        sealed: false,
        custody: 'owned',
        attached: true,
        nativeReady: true,
        inputs: [],
        interactions: [],
      },
    ])
  );
  const extraMembers: BackendLaunchConfigurationView['members'] = [];
  const extraSessions = new Map<string, BackendRuntimeSnapshot>();
  let onConfigurationRead: ((launch: BackendLaunchSnapshot) => void) | undefined;
  const snapshot: BackendTeamSnapshot = {
    teamName: 'TEST-logical',
    revision: 'a'.repeat(64),
    runtimeNeverLaunched: true,
    feed: { streamId: 'TEST-stream', sequence: 0, cursor: 'TEST-cursor' },
    members: [],
    tasks: [],
    messages: [],
    kanbanState: { teamName: 'TEST-logical', reviewers: [], tasks: {} },
  };
  let current = true,
    onStop: ((handleId: string) => void) | undefined;
  const events: string[] = [];
  // Handles whose absent launch the Host proves released; any other absence stays unproven.
  const released = new Set<string>();
  const backend: AgentBackendApi = {
    getConnections: vi.fn(async () => structuredClone({ state: 'ready' as const, bindings })),
    invoke: vi.fn<AgentBackendApi['invoke']>(async (request) => {
      const id = request.handle.handleId;
      events.push(`${request.operation}:${id}`);
      if (
        request.operation === 'team.launch.read' &&
        request.payload.requireReleased &&
        !launches.has(id)
      )
        return released.has(id)
          ? { ok: true, value: null }
          : { ok: false, code: 'hold', outcome: 'unknown' };
      if (request.operation === 'team.launch.read')
        return { ok: true, value: structuredClone(launches.get(id) ?? null) };
      if (request.operation === 'team.snapshot')
        return { ok: true, value: structuredClone(snapshot) };
      if (request.operation === 'team.launch.configuration.read') {
        const configuration = structuredClone(launches.get(id)!);
        onConfigurationRead?.(configuration);
        return {
          ok: true,
          value: {
            launch: configuration,
            members: [
              {
                memberId: 'TEST-lead',
                label: 'alice',
                role: 'lead',
                selected: {
                  provider: 'codex',
                  workspace: '/TEST/execution',
                  model: 'TEST-model',
                  capabilities: [],
                },
              },
              ...structuredClone(extraMembers),
            ],
          },
        };
      }
      if (request.operation !== 'runtime.read' && request.operation !== 'runtime.stop')
        throw new Error('Unexpected operation');
      if (request.operation === 'runtime.stop') onStop?.(id);
      const session =
        request.payload.memberId === 'TEST-lead'
          ? sessions.get(id)!
          : extraSessions.get(request.payload.memberId)!;
      if (session.generation !== request.payload.expectedGeneration)
        return { ok: false, code: 'conflict', outcome: 'rejected' };
      if (request.operation === 'runtime.stop')
        Object.assign(session, { attached: false, custody: 'released', phase: 'closed' });
      return { ok: true, value: structuredClone(session) };
    }),
  };
  const api = createHostProjectRuntimeApi({
    backend,
    captureScope: () => () => current,
    readOrder: new TeamProductReadOrder(),
    lifecycle: createHostTeamLifecycle(backend, timing),
  });
  return {
    logical,
    children,
    bindings,
    launches,
    sessions,
    snapshot,
    backend,
    api,
    events,
    released,
    key: hostTeamSelectionKey(logical),
    invalidate: () => {
      current = false;
    },
    onStop: (callback: typeof onStop) => {
      onStop = callback;
    },
    extraMembers,
    extraSessions,
    onConfigurationRead: (callback: typeof onConfigurationRead) => {
      onConfigurationRead = callback;
    },
  };
}

describe('logical Host runtime controls retain original physical histories', () => {
  it('joins the initial alive-list observation but keeps the final check and Stop fresh', async () => {
    const f = fixture();
    const fresh = vi.mocked(f.backend.getConnections);
    const observed = vi.fn(() => fresh());
    f.backend.observeConnections = observed;

    await f.api.aliveList();
    expect(observed).toHaveBeenCalledTimes(1);
    expect(fresh).toHaveBeenCalledTimes(2); // observed source plus final family check

    fresh.mockClear();
    await f.api.stop(f.key);
    expect(observed).toHaveBeenCalledTimes(1);
    expect(fresh.mock.calls.length).toBeGreaterThan(1);
  });
  it('reports a stopped Host family as not running and refuses Stop before any dispatch', async () => {
    const f = fixture();
    const standalone: BackendConnectionSnapshot['bindings'][number] = {
      handle: { handleId: 'TEST-other' },
      label: 'TEST other',
      members: [],
      ownerResourceRef: 'TEST-other-owner',
      teamResourceRef: 'TEST-other-ref',
    };
    f.launches.set('TEST-other', {
      ...f.launches.get(f.children[1])!,
      launchId: 'TEST-launch-other',
    });
    f.sessions.set('TEST-other', structuredClone(f.sessions.get(f.children[1])!));
    f.bindings.push(standalone);
    for (const binding of f.bindings)
      if (binding.handle.handleId !== 'TEST-other') binding.hostState = 'host-unavailable';
    // Another owner's team keeps its real status; the stopped family is never Running.
    expect(await f.api.aliveList()).toEqual([hostTeamSelectionKey('TEST-other')]);
    expect(f.events.some((event) => !event.endsWith(':TEST-other'))).toBe(false);
    const stopped = { code: 'host-unavailable', outcome: 'not-dispatched' };
    await expect(f.api.stop(f.key)).rejects.toMatchObject(stopped);
    await expect(f.api.processAlive(f.key)).rejects.toMatchObject(stopped);
    expect(f.events.some((event) => event.startsWith('runtime.stop:'))).toBe(false);
    // After the explicit restart the same Stop reaches the Host normally.
    for (const binding of f.bindings) delete binding.hostState;
    await f.api.stop(f.key);
    expect(f.events.filter((event) => event.startsWith('runtime.stop:'))).toHaveLength(2);
  });

  it('folds child liveness into the logical selection without inventing a logical native run', async () => {
    const f = fixture();
    f.sessions.get(f.children[0])!.attached = false;
    f.sessions.get(f.children[0])!.custody = 'released';
    expect(await f.api.processAlive(f.key)).toBe(true);
    expect(await f.api.aliveList()).toEqual([f.key, hostTeamSelectionKey(f.children[1])]);
    expect(await f.api.getTeamAgentRuntime(f.key)).toMatchObject({
      teamName: f.key,
      runId: hostTeamRunId(f.children[1], f.launches.get(f.children[1])!.launchId, 'TEST-revision'),
      members: {
        alice: {
          alive: true,
          runtimeGeneration: 'TEST-generation-1',
          providerId: 'codex',
          runtimeModel: 'TEST-model',
        },
      },
    });
    expect(f.events.some((event) => event.startsWith('runtime.stop:'))).toBe(false);
  });

  it.each([
    ['claude', 'failed', true, 'absent', 'same', true],
    ['codex', 'failed', true, 'unopened', 'same', true],
    ['codex', 'failed', false, 'absent', 'same', false],
    ['claude', 'unknown', true, 'absent', 'same', false],
    ['codex', 'pending-bootstrap', true, 'absent', 'same', false],
    ['claude', 'skipped', true, 'absent', 'same', false],
    ['codex', 'failed', true, 'unknown', 'same', false],
    ['codex', 'failed', true, 'sealed', 'same', false],
    ['claude', 'failed', true, 'absent', 'unknown', false],
    ['codex', 'failed', true, 'absent', 'allocated', false],
  ] as const)(
    'projects %s %s/noAllocation=%s/%s/%s retry as %s',
    async (provider, status, noAllocation, state, observed, expected) => {
      const f = fixture();
      Object.assign(f.sessions.get(f.children[0])!, {
        attached: false,
        custody: 'released',
        phase: 'closed',
      });
      const launch = f.launches.get(f.children[1])!;
      launch.status = 'partial';
      launch.expected = 2;
      const memberId = 'TEST-teammate';
      const generation = state === 'absent' ? null : 'TEST-teammate-generation';
      launch.members.push({
        memberId,
        generation,
        attemptId: 'TEST-failed-attempt',
        status,
        nativeReady: false,
        usable: false,
        controlAvailable: false,
        noAllocation,
        reason: 'TEST',
      });
      f.extraMembers.push({
        memberId,
        label: 'bob',
        role: 'member',
        selected: {
          provider,
          workspace: '/TEST/execution',
          model: 'TEST-model',
          capabilities: [],
        },
      });
      if (generation) {
        f.extraSessions.set(memberId, {
          memberId,
          generation,
          phase: 'unopened',
          sealed: state === 'sealed',
          custody: state === 'unknown' ? 'unknown' : 'released',
          attached: false,
          nativeReady: false,
          inputs: [],
          interactions: [],
        });
      }
      f.onConfigurationRead((configuration) => {
        const row = configuration.members.find((member) => member.memberId === memberId)!;
        if (observed === 'unknown') row.status = 'unknown';
        if (observed === 'allocated') row.noAllocation = false;
      });

      const result = await f.api.getTeamAgentRuntime(f.key);
      expect(result.runId).toBe(
        hostTeamRunId(f.children[1], launch.launchId, launch.rosterRevision)
      );
      expect(result.members.alice).toMatchObject({ alive: true, restartable: true });
      expect(result.members.bob).toMatchObject({
        alive: false,
        restartable: expected,
        providerId: provider === 'claude' ? 'anthropic' : provider,
      });
      expect(f.events.some((event) => event.startsWith('runtime.stop:'))).toBe(false);
    }
  );

  it('captures every child before the first Stop and never follows a concurrent replacement generation', async () => {
    const f = fixture();
    f.onStop((id) => {
      if (id === f.children[0]) f.sessions.get(f.children[1])!.generation = 'TEST-replacement';
    });
    await expect(f.api.stop(f.key)).rejects.toMatchObject({ code: 'conflict', outcome: 'unknown' });
    const firstStop = f.events.findIndex((event) => event.startsWith('runtime.stop:'));
    for (const id of [f.logical, ...f.children])
      expect(f.events.indexOf(`team.launch.read:${id}`)).toBeLessThan(firstStop);
    const stops = vi
      .mocked(f.backend.invoke)
      .mock.calls.map(([request]) => request)
      .filter((request) => request.operation === 'runtime.stop');
    expect(
      stops.map((request) => [request.handle.handleId, request.payload.expectedGeneration])
    ).toEqual([
      [f.children[0], 'TEST-generation-0'],
      [f.children[1], 'TEST-generation-1'],
    ]);
    expect(f.sessions.get(f.children[0])!.custody).toBe('released');
    expect(f.sessions.get(f.children[1])!.custody).toBe('owned');
  });

  describe('a user Stop while members are still starting', () => {
    const starting = (
      f: ReturnType<typeof fixture>,
      holdFor: (attempt: number, handleId: string) => boolean
    ) => {
      for (const id of f.children) f.launches.get(id)!.members[0].status = 'not-started';
      const original = vi.mocked(f.backend.invoke).getMockImplementation()!;
      const attempts = new Map<string, number>();
      vi.mocked(f.backend.invoke).mockImplementation(async (request) => {
        if (request.operation !== 'runtime.stop') return original(request);
        const attempt = (attempts.get(request.handle.handleId) ?? 0) + 1;
        attempts.set(request.handle.handleId, attempt);
        return holdFor(attempt, request.handle.handleId)
          ? { ok: false, code: 'hold', outcome: 'unknown' }
          : original(request);
      });
    };
    const instant = { startPollMs: 1, sleep: () => Promise.resolve() };

    it('replays the same Stop for every project until its members are open', async () => {
      const f = fixture(instant);
      starting(f, (attempt) => attempt < 3);
      await f.api.stop(f.key);
      const stops = vi
        .mocked(f.backend.invoke)
        .mock.calls.map(([r]) => r)
        .filter((r) => r.operation === 'runtime.stop');
      expect(stops).toHaveLength(6);
      for (const id of f.children)
        expect(
          new Set(stops.filter((r) => r.handle.handleId === id).map((r) => r.commandId)).size
        ).toBe(1);
    });

    it('lets a project that opens late replay after another used the whole wait', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        const f = fixture({
          startPollMs: 500,
          sleep: (ms) => {
            vi.setSystemTime(Date.now() + ms);
            return Promise.resolve();
          },
        });
        starting(f, (attempt, id) => id === f.children[0] || attempt < 3);
        await expect(f.api.stop(f.key)).rejects.toMatchObject({ code: 'launch-starting' });
        const stops = vi
          .mocked(f.backend.invoke)
          .mock.calls.map(([r]) => r)
          .filter((r) => r.operation === 'runtime.stop' && r.handle.handleId === f.children[1]);
        expect(stops).toHaveLength(3);
        expect(f.sessions.get(f.children[1])!.custody).toBe('released');
      } finally {
        vi.useRealTimers();
      }
    });

    it('spends one shared wait budget and tells the user to Stop again instead of reporting a stop', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        const start = Date.now();
        const f = fixture({
          startPollMs: 500,
          sleep: (ms) => {
            vi.setSystemTime(Date.now() + ms);
            return Promise.resolve();
          },
        });
        starting(f, () => true);
        await expect(f.api.stop(f.key)).rejects.toMatchObject({
          code: 'launch-starting',
          outcome: 'unknown',
          message: expect.stringMatching(/still starting/),
        });
        expect(Date.now() - start).toBeLessThan(START_WAIT_MS + 1_000);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('keeps the child alias Stop narrow and retains unknown outcome if original context changes after an effect', async () => {
    const alias = fixture();
    await alias.api.stop(hostTeamSelectionKey(alias.children[0]));
    expect(alias.sessions.get(alias.children[0])!.custody).toBe('released');
    expect(alias.sessions.get(alias.children[1])!.attached).toBe(true);
    const f = fixture();
    f.onStop(() => f.invalidate());
    await expect(f.api.stop(f.key)).rejects.toMatchObject({ outcome: 'unknown' });
    expect(f.events.filter((event) => event.startsWith('runtime.stop:'))).toEqual([
      `runtime.stop:${f.children[0]}`,
    ]);
  });

  it('refuses a foreign child or a changed family before any effect instead of reselecting the new catalog', async () => {
    const f = fixture();
    f.bindings[1].ownerResourceRef = 'TEST-foreign-owner';
    await expect(f.api.stop(f.key)).rejects.toMatchObject({ outcome: 'not-dispatched' });
    expect(f.backend.invoke).not.toHaveBeenCalled();
    const changed = fixture();
    const read = vi.mocked(changed.backend.getConnections).getMockImplementation()!;
    vi.mocked(changed.backend.getConnections)
      .mockImplementationOnce(read)
      .mockImplementation(async () => {
        changed.bindings[1].projectContext!.projectPath = '/TEST/rebound';
        return read();
      });
    await expect(changed.api.stop(changed.key)).rejects.toMatchObject({
      outcome: 'not-dispatched',
    });
    expect(changed.events.some((event) => event.startsWith('runtime.stop:'))).toBe(false);
  });

  it('reads a child stopped before a saved roster change as stopped only with the Host released proof', async () => {
    const f = fixture();
    // Stop, then Save: the edited child has no current launch and is no longer never-launched.
    f.launches.delete(f.children[0]);
    delete f.snapshot.runtimeNeverLaunched;
    Object.assign(f.sessions.get(f.children[1])!, {
      attached: false,
      custody: 'released',
      phase: 'closed',
    });
    await expect(f.api.processAlive(f.key)).rejects.toThrow(
      'Host runtime state unavailable (not-dispatched)'
    );
    await expect(f.api.aliveList()).rejects.toThrow(
      'Host runtime state unavailable (not-dispatched)'
    );
    f.released.add(f.logical).add(f.children[0]);
    expect(await f.api.processAlive(f.key)).toBe(false);
    expect(await f.api.aliveList()).toEqual([]);
    expect(await f.api.getTeamAgentRuntime(f.key)).toMatchObject({
      teamName: f.key,
      members: { alice: { alive: false, runtimeGeneration: 'TEST-generation-1' } },
    });
    const proofs = vi
      .mocked(f.backend.invoke)
      .mock.calls.map(([request]) => request)
      .filter(
        (request) => request.operation === 'team.launch.read' && request.payload.requireReleased
      );
    expect(new Set(proofs.map((request) => request.handle.handleId))).toEqual(
      new Set([f.logical, f.children[0]])
    );
    for (const request of proofs) expect(request.payload).toEqual({ requireReleased: true });
    f.released.delete(f.children[0]);
    await expect(f.api.processAlive(f.key)).rejects.toThrow(
      'Host runtime state unavailable (not-dispatched)'
    );
    expect(f.events.some((event) => event.startsWith('runtime.stop:'))).toBe(false);
  });

  it('reports an unreadable team as unknown on its own without hiding or failing the other teams', async () => {
    const f = fixture();
    const standalone: BackendConnectionSnapshot['bindings'][number] = {
      handle: { handleId: 'TEST-other' },
      label: 'TEST other',
      members: [],
      ownerResourceRef: 'TEST-other-owner',
      teamResourceRef: 'TEST-other-ref',
    };
    f.bindings.push(standalone);
    f.launches.set('TEST-other', {
      ...f.launches.get(f.children[1])!,
      launchId: 'TEST-launch-other',
    });
    f.sessions.set('TEST-other', structuredClone(f.sessions.get(f.children[1])!));
    // The logical family is mid-Stop: custody is not released and nothing is attached.
    for (const id of f.children)
      Object.assign(f.sessions.get(id)!, { attached: false, custody: 'owned' });
    expect(await f.api.aliveStates()).toEqual({
      alive: [hostTeamSelectionKey('TEST-other')],
      unknown: [f.key, ...f.children.map((id) => hostTeamSelectionKey(id))],
    });
    // The strict form stays fail-closed for callers that cannot show an unknown team.
    await expect(f.api.aliveList()).rejects.toThrow(
      'Host runtime state unavailable (not-dispatched)'
    );
  });

  it('isolates a busy or held read to its own team and still fails on a refusal', async () => {
    const f = fixture();
    const standalone: BackendConnectionSnapshot['bindings'][number] = {
      handle: { handleId: 'TEST-other' },
      label: 'TEST other',
      members: [],
      ownerResourceRef: 'TEST-other-owner',
      teamResourceRef: 'TEST-other-ref',
    };
    f.bindings.push(standalone);
    f.launches.set('TEST-other', {
      ...f.launches.get(f.children[1])!,
      launchId: 'TEST-launch-other',
    });
    f.sessions.set('TEST-other', structuredClone(f.sessions.get(f.children[1])!));
    const original = vi.mocked(f.backend.invoke).getMockImplementation()!;
    let code = 'busy';
    vi.mocked(f.backend.invoke).mockImplementation(async (request) =>
      request.handle.handleId === 'TEST-other' && request.operation === 'team.launch.read'
        ? ({ ok: false, code, outcome: 'not-dispatched' } as never)
        : original(request)
    );
    for (code of ['busy', 'hold', 'shutting-down'])
      expect(await f.api.aliveStates()).toEqual({
        alive: [f.key, ...f.children.map((id) => hostTeamSelectionKey(id))],
        unknown: [hostTeamSelectionKey('TEST-other')],
      });
    code = 'forbidden';
    await expect(f.api.aliveStates()).rejects.toThrow('forbidden');
  });

  it('reads a Host-failed launch with nothing attached as offline instead of failing every team', async () => {
    const f = fixture();
    const standalone: BackendConnectionSnapshot['bindings'][number] = {
      handle: { handleId: 'TEST-other' },
      label: 'TEST other',
      members: [],
      ownerResourceRef: 'TEST-other-owner',
      teamResourceRef: 'TEST-other-ref',
    };
    f.bindings.push(standalone);
    f.launches.set('TEST-other', {
      ...f.launches.get(f.children[1])!,
      launchId: 'TEST-launch-other',
    });
    f.sessions.set('TEST-other', structuredClone(f.sessions.get(f.children[1])!));
    // Readiness failed: the Host settled the lead as failed while its session custody is unsettled.
    for (const id of f.children) {
      const launch = f.launches.get(id)!;
      Object.assign(launch, { status: 'failed', ready: 0 });
      Object.assign(launch.members[0], {
        status: 'failed',
        usable: false,
        nativeReady: false,
        reason: 'stopped',
      });
      Object.assign(f.sessions.get(id)!, {
        attached: false,
        custody: 'owned',
        sealed: true,
        phase: 'closing',
      });
    }
    expect(await f.api.processAlive(f.key)).toBe(false);
    expect(await f.api.aliveList()).toEqual([hostTeamSelectionKey('TEST-other')]);
    // A non-failed launch with the same unsettled custody stays unknown.
    f.launches.get(f.children[0])!.status = 'pending';
    await expect(f.api.aliveList()).rejects.toThrow(
      'Host runtime state unavailable (not-dispatched)'
    );
  });

  it('does not report unknown custody or an unproven absent root runtime as offline', async () => {
    const f = fixture();
    for (const session of f.sessions.values())
      Object.assign(session, { attached: false, custody: 'unknown' });
    await expect(f.api.processAlive(f.key)).rejects.toThrow('runtime state unavailable');
    await expect(f.api.getTeamAgentRuntime(f.key)).rejects.toMatchObject({
      code: 'runtime-unavailable',
    });
    delete f.snapshot.runtimeNeverLaunched;
    await expect(f.api.stop(f.key)).rejects.toMatchObject({ outcome: 'not-dispatched' });
    // The absent root asked the Host for its released proof and was refused.
    expect(
      vi
        .mocked(f.backend.invoke)
        .mock.calls.some(
          ([request]) =>
            request.handle.handleId === f.logical &&
            request.operation === 'team.launch.read' &&
            request.payload.requireReleased
        )
    ).toBe(true);
    expect(f.events.some((event) => event.startsWith('runtime.stop:'))).toBe(false);
  });
});
