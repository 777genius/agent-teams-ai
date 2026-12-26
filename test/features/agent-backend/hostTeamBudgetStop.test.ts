// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { hostTeamSelectionKey } from '../../../src/features/agent-backend/contracts/teamSelection';
import { BackendOperationsFacade } from '../../../src/features/agent-backend/main/adapters/input/BackendOperationsFacade';
import { createDesktopHostBudgetRuntime } from '../../../src/main/composition/createDesktopHostBudgetRuntime';
import { createTeamBudgetControls } from '../../../src/main/services/team/budget/createTeamBudgetControls';

import type { BackendConnectionSnapshot } from '../../../src/features/agent-backend/contracts/connections';
import type { CapturedHostReadScope } from '../../../src/features/agent-backend/main/application/CapturedHostTeamReads';
import type { TokenUsageBudgetStatusDto } from '../../../src/features/token-usage/contracts';
import type { JsonValue } from '@agent-teams/legacy-agent-host/contracts';

// The monetary policy, observer, local Main capture, Host facade and shared
// lifecycle are production code. Authorized catalog metadata and the native
// transport boundary are controlled fixtures, not a real Desktop/Host process.
function fixture() {
  const logical = 'TEST-logical-alpha',
    children = ['TEST-child-a', 'TEST-child-b'];
  const foreign = 'TEST-foreign-beta';
  const bindings: BackendConnectionSnapshot['bindings'] = [
    {
      handle: { handleId: logical },
      label: 'not the policy key',
      members: [],
      ownerResourceRef: 'TEST-owner-alpha',
      teamResourceRef: 'TEST-resource-alpha',
      projectContextMode: 'per_project',
    },
    ...children.map((handleId, index) => ({
      handle: { handleId },
      label: 'not alpha',
      members: [],
      ownerResourceRef: 'TEST-owner-alpha',
      teamResourceRef: `TEST-resource-${index}`,
      projectContextMode: 'shared' as const,
      projectContext: {
        logicalHandleId: logical,
        projectPath: `/TEST/project-${index}`,
        workContextId: `TEST-work-${index}`,
      },
    })),
    {
      handle: { handleId: foreign },
      label: 'alpha',
      members: [],
      ownerResourceRef: 'TEST-owner-beta',
      teamResourceRef: 'TEST-resource-beta',
      projectContextMode: 'shared',
    },
  ];
  const launches = new Map(
    [...children, foreign].map((id, index) => [
      id,
      {
        launchId: `TEST-launch-${id}`,
        rosterRevision: 'TEST-roster',
        status: 'ready',
        ready: 1,
        expected: 1,
        retryCapability: 'same-binding-no-allocation-only',
        members: [
          {
            memberId: 'alice',
            binding: { memberId: 'alice', generation: `TEST-generation-${index}` },
            attempt: {
              attemptId: `TEST-attempt-${id}`,
              status: 'ready',
              nativeReady: true,
              usable: true,
              controlAvailable: true,
              noAllocation: false,
              reason: 'context-applied',
            },
          },
        ],
      },
    ])
  );
  const sessions = new Map(
    [...children, foreign].map((id, index) => [
      id,
      {
        memberId: 'alice',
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
  const names = new Map([
    [logical, 'alpha'],
    [foreign, 'beta'],
  ]);
  const status: TokenUsageBudgetStatusDto = {
    computedAt: '2026-12-10T00:00:00Z',
    period: {
      key: '2026-12',
      from: '2026-12-01T00:00:00Z',
      to: '2027-01-01T00:00:00Z',
      timeZone: 'UTC',
    },
    stale: false,
    degraded: false,
    notificationPolicy: { enabled: false, nativeToasts: false },
    options: [],
    targets: [
      {
        scope: 'team',
        id: 'team:alpha',
        label: 'alpha',
        thresholds: [100],
        notificationsEnabled: false,
        onExceeded: 'stop_team',
        metrics: [
          {
            metric: 'tokens',
            value: 150,
            limit: 100,
            remaining: -50,
            percent: 150,
            incomplete: false,
          },
        ],
      },
    ],
  };
  const effects: string[] = [],
    events: string[] = [];
  const lostReplies = new Set<string>(),
    unknownReads = new Map<string, number>();
  // Launched before, then a saved roster change after Stop: no current launch, not never-launched.
  const launchedBefore = new Set<string>(),
    released = new Set<string>();
  const completed = new Map<string, typeof sessions extends Map<string, infer T> ? T : never>();
  const request = vi.fn<ConstructorParameters<typeof BackendOperationsFacade>[0]['request']>(
    async (handle, command): Promise<JsonValue> => {
      const id = handle.handleId;
      events.push(`${command.method}:${id}`);
      if (command.method === 'team.snapshot') {
        const name = names.get(id) ?? id;
        return {
          ok: true,
          value: {
            teamName: name,
            revision: 'a'.repeat(64),
            ...(!launches.has(id) && !launchedBefore.has(id) ? { runtimeNeverLaunched: true } : {}),
            feed: {
              streamId: '11111111-1111-4111-8111-111111111111',
              sequence: 0,
              cursor: '22222222-2222-4222-8222-222222222222',
            },
            members: [],
            tasks: [],
            messages: [],
            kanbanState: { teamName: name, reviewers: [], tasks: {} },
          },
        };
      }
      if (command.method === 'team.launch.read') {
        const proof =
          !!command.payload &&
          typeof command.payload === 'object' &&
          !Array.isArray(command.payload) &&
          command.payload.requireReleased === true;
        if (proof && !launches.has(id))
          return released.has(id)
            ? { ok: true, value: null }
            : { ok: false, code: 'hold', outcome: 'unknown', reason: 'runtime-release-unproven' };
        return { ok: true, value: structuredClone(launches.get(id) ?? null) };
      }
      if (command.method !== 'runtime.read' && command.method !== 'runtime.stop')
        throw new Error('Unexpected operation');
      if (!command.payload || typeof command.payload !== 'object' || Array.isArray(command.payload))
        throw new Error('Invalid runtime payload');
      const session = sessions.get(id)!;
      if (command.payload.expectedGeneration !== session.generation)
        return { ok: false, code: 'conflict', outcome: 'rejected' };
      if (command.method === 'runtime.read' && (unknownReads.get(id) ?? 0) > 0) {
        unknownReads.set(id, unknownReads.get(id)! - 1);
        return { ok: false, code: 'hold', outcome: 'unknown' };
      }
      if (command.method === 'runtime.stop') {
        const replay = completed.get(command.commandId);
        if (replay) return { ok: true, value: structuredClone(replay) };
        effects.push(id);
        Object.assign(session, { attached: false, custody: 'released', phase: 'closed' });
        completed.set(command.commandId, structuredClone(session));
        if (lostReplies.delete(id)) {
          unknownReads.set(id, 1);
          return { ok: false, code: 'hold', outcome: 'unknown' };
        }
      }
      return { ok: true, value: structuredClone(session) };
    }
  );
  const facade = new BackendOperationsFacade({ request, lookup: async () => null });
  const contexts: string[] = [];
  const snapshot = (): BackendConnectionSnapshot => ({
    state: 'ready',
    bindings: structuredClone(bindings),
  });
  const feature: CapturedHostReadScope['feature'] = {
    initialize: async () => undefined,
    discoverBindings: async (contextId) => {
      contexts.push(contextId);
      return snapshot();
    },
    listBindings: () => snapshot(),
    authorizeHandle: (contextId, handle) =>
      contextId === 'local' && bindings.some((row) => row.handle.handleId === handle.handleId),
    facade,
    originalTeamOperations: {
      matchesNativeTeam: () => {
        throw new Error('Unexpected native-team qualification in BudgetStop');
      },
    },
  };
  let active: { feature: typeof feature; selected: boolean } | undefined = {
    feature,
    selected: true,
  };
  const capture = vi.fn(createDesktopHostBudgetRuntime(() => active));
  const legacyStop = vi.fn(async () => undefined),
    warn = vi.fn();
  const controls = createTeamBudgetControls(
    () => ({
      getBudgetStatus: async () => status,
      getBudgetSettings: async () => ({}),
      refreshSnapshot: async () => undefined,
    }),
    {
      getAliveTeams: () => [],
      isTeamManagedByThisProfile: async () => false,
      stopTeam: legacyStop,
      isTeamAlive: async () => false,
    },
    () => ({
      notifyOnUsageBudgetAlerts: false,
      notifyOnUsageBudgetWarning: false,
      notifyOnUsageBudgetCritical: false,
      notifyOnUsageBudgetNativeToast: false,
    }),
    warn,
    capture
  );
  const publish = async () => {
    controls.observer.observe(status);
    // All fake transport operations settle in the microtask queue; this lets
    // the non-awaited publisher finish without real timers or larger deadlines.
    await new Promise<void>((resolve) => setImmediate(resolve));
  };
  return {
    logical,
    children,
    foreign,
    bindings,
    launches,
    sessions,
    names,
    status,
    effects,
    events,
    lostReplies,
    unknownReads,
    launchedBefore,
    released,
    request,
    contexts,
    feature,
    capture,
    legacyStop,
    warn,
    controls,
    publish,
    replaceShell: () => {
      active = { feature, selected: true };
    },
    selectLegacy: () => {
      active = { feature, selected: false };
    },
    removeShell: () => {
      active = undefined;
    },
  };
}

describe('local Host budget stop uses the original ordinary lifecycle', () => {
  it('stops every captured alpha generation, leaving a foreign beta runtime alive', async () => {
    const f = fixture();
    f.controls.observer.observe(f.status);
    await f.publish();
    expect(f.effects).toEqual(f.children);
    expect(f.contexts).toEqual(['local']);
    expect(f.capture).toHaveBeenCalledExactlyOnceWith('alpha');
    expect(f.sessions.get(f.foreign)).toMatchObject({ attached: true, custody: 'owned' });
    const firstStop = f.events.findIndex((event) => event.startsWith('runtime.stop:'));
    for (const id of [f.logical, ...f.children])
      expect(f.events.indexOf(`team.launch.read:${id}`)).toBeLessThan(firstStop);
    const stops = f.request.mock.calls.filter(([, command]) => command.method === 'runtime.stop');
    expect(stops.map(([handle, command]) => [handle.handleId, command.payload])).toEqual(
      f.children.map((id, index) => [
        id,
        { memberId: 'alice', expectedGeneration: `TEST-generation-${index}` },
      ])
    );
    expect(f.legacyStop).not.toHaveBeenCalled();
    expect(f.warn).not.toHaveBeenCalled();
  });

  it.each(['policy', 'owner'] as const)(
    'honors a %s change during capture before any native effect',
    async (change) => {
      const f = fixture(),
        original = f.capture.getMockImplementation()!;
      f.capture.mockImplementation(async (name) => {
        const result = await original(name);
        if (change === 'policy') f.status.targets[0].onExceeded = 'notify';
        else f.bindings[1].ownerResourceRef = 'TEST-replacement-owner';
        return result;
      });
      await f.publish();
      expect(f.effects).toEqual([]);
      expect(f.legacyStop).not.toHaveBeenCalled();
      if (change === 'policy') expect(f.warn).not.toHaveBeenCalled();
      else expect(f.warn).toHaveBeenCalled();
      expect(f.events).toContain(`team.launch.read:${f.children[1]}`);
    }
  );

  it.each(['unknown-read', 'confirmed-release'] as const)(
    'reconciles one unknown Stop via %s without redirecting its original command',
    async (read) => {
      const f = fixture(),
        target = f.children[0];
      f.lostReplies.add(target);
      await f.publish();
      expect(f.effects).toEqual(f.children);
      expect(f.warn).toHaveBeenCalledOnce();
      if (read === 'confirmed-release') f.unknownReads.clear();
      f.bindings.push({
        handle: { handleId: 'TEST-unrelated' },
        label: 'unrelated',
        members: [],
        ownerResourceRef: 'TEST-unrelated-owner',
        teamResourceRef: 'TEST-unrelated-resource',
        projectContextMode: 'shared',
      });
      await f.publish();
      const stops = f.request.mock.calls.filter(
        ([handle, command]) => handle.handleId === target && command.method === 'runtime.stop'
      );
      expect(stops).toHaveLength(read === 'unknown-read' ? 2 : 1);
      if (read === 'unknown-read') {
        expect(stops[1][1].commandId).toBe(stops[0][1].commandId);
        expect(stops[1][1].payload).toEqual(stops[0][1].payload);
      }
      expect(f.capture).toHaveBeenCalledOnce();
      expect(f.effects).toEqual(f.children);
      expect(f.sessions.get(f.foreign)!.attached).toBe(true);
      expect(f.warn).toHaveBeenCalledOnce();
    }
  );

  it.each(['generation', 'family', 'shell'] as const)(
    'never redirects a pending Stop after %s drift',
    async (drift) => {
      const f = fixture(),
        target = f.children[0];
      f.lostReplies.add(target);
      await f.publish();
      if (drift === 'generation') {
        f.launches.get(target)!.members[0].binding.generation = 'TEST-replacement';
        Object.assign(f.sessions.get(target)!, {
          generation: 'TEST-replacement',
          attached: true,
          custody: 'owned',
        });
      } else if (drift === 'family') f.bindings[1].ownerResourceRef = 'TEST-replacement-owner';
      else f.replaceShell();
      await f.publish();
      expect(f.capture).toHaveBeenCalledOnce();
      expect(f.effects).toEqual(f.children);
      expect(
        f.request.mock.calls.filter(([, command]) => command.method === 'runtime.stop')
      ).toHaveLength(2);
      expect(f.sessions.get(f.foreign)!.attached).toBe(true);
      expect(f.warn.mock.calls.length).toBeGreaterThan(1);
    }
  );

  it.each([false, true])(
    'stops the running sibling of a child edited after Stop only with its released proof (%s)',
    async (proven) => {
      const f = fixture(),
        [edited, running] = f.children;
      f.launches.delete(edited);
      f.launchedBefore.add(edited);
      if (proven) f.released.add(edited);
      await f.publish();
      expect(f.effects).toEqual(proven ? [running] : []);
      if (proven) expect(f.warn).not.toHaveBeenCalled();
      else expect(f.warn).toHaveBeenCalledOnce();
      // The proof read passes the real Main operation validation unchanged.
      expect(
        f.request.mock.calls.some(
          ([handle, command]) =>
            handle.handleId === edited &&
            command.method === 'team.launch.read' &&
            JSON.stringify(command.payload) === JSON.stringify({ requireReleased: true })
        )
      ).toBe(true);
      expect(f.sessions.get(f.foreign)).toMatchObject({ attached: true, custody: 'owned' });
      expect(f.legacyStop).not.toHaveBeenCalled();
    }
  );

  it('never turns unknown runtime custody into a confirmed offline result', async () => {
    const f = fixture(),
      target = f.children[0];
    const port = await f.capture('alpha');
    Object.assign(f.sessions.get(target)!, { attached: false, custody: 'unknown' });
    await expect(port!.isTeamAlive(hostTeamSelectionKey(target))).rejects.toMatchObject({
      code: 'hold',
      outcome: 'unknown',
    });
    expect(f.effects).toEqual([]);
  });

  it('uses legacy only for an explicit legacy selection and refuses an unavailable local owner', async () => {
    const f = fixture();
    f.selectLegacy();
    await expect(f.capture('alpha')).resolves.toBeUndefined();
    f.removeShell();
    await expect(f.capture('alpha')).rejects.toThrow('Captured local budget owner unavailable');
    expect(f.request).not.toHaveBeenCalled();
  });

  it('refuses ambiguous canonical policy names and foreign family owners without a legacy fallback', async () => {
    const duplicate = fixture();
    duplicate.names.set(duplicate.foreign, 'alpha');
    await duplicate.publish();
    expect(duplicate.effects).toEqual([]);
    expect(duplicate.warn).toHaveBeenCalledOnce();
    expect(duplicate.legacyStop).not.toHaveBeenCalled();
    const foreign = fixture();
    foreign.bindings[1].ownerResourceRef = 'TEST-foreign-owner';
    await foreign.publish();
    expect(foreign.effects).toEqual([]);
    expect(foreign.warn).toHaveBeenCalledOnce();
    expect(foreign.legacyStop).not.toHaveBeenCalled();
  });
});
