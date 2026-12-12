// @vitest-environment node
import { DEFAULT_HOST_LIMITS } from '@agent-teams/legacy-agent-host/contracts';
import { afterEach, expect, it, vi } from 'vitest';

import { BackendOwnerRouter } from '../../../src/features/agent-backend/main/application/BackendOwnerRouter';
import { restoreHostScheduleTarget } from '../../../src/features/agent-backend/main/application/captureHostScheduleTarget';
import { createDesktopBackendFacade } from '../../../src/features/agent-backend/main/composition/createDesktopBackendFacade';
import { createTeamBudgetAdmission } from '../../../src/main/services/team/budget/createTeamBudgetControls';

import type { DesktopBackendCompositionContext } from '../../../src/features/agent-backend/main/composition/DesktopBackendCompositionContext';
import type { DesktopBackendFeature } from '../../../src/features/agent-backend/main/composition/DesktopBackendFeature';
import type { TokenUsageBudgetStatusDto } from '../../../src/features/token-usage/contracts';
import type { JsonValue } from '@agent-teams/legacy-agent-host/contracts';

// Only the legacy alias storage and native effect boundary are doubled. Admission,
// ordinary Main facade, launch-readiness routing and monetary policy are production code.
vi.mock('@features/team-project-context/main', () => ({
  TeamProjectContextRegistry: {
    fromCurrentApp: () => ({
      resolveOwnedExecutionAlias: async () => null,
    }),
  },
}));
afterEach(() => vi.restoreAllMocks());

function fixture(
  options: {
    used?: number;
    project?: boolean;
    foreignLogical?: boolean;
    action?: 'block_launch' | 'stop_team';
    retainedProbe?: boolean;
    unknownRead?: boolean;
    unknownProbe?: boolean;
  } = {}
) {
  const handle = { handleId: 'TEST-opaque-budget-handle' };
  const owner = { ownerId: 'TEST-owner', revision: '1' };
  const definition = {
    ...handle,
    owner,
    contextId: 'TEST-context',
    label: 'Untrusted display label',
    ...(options.project
      ? {
          projectContext: {
            logicalHandleId: 'TEST-logical-handle',
            projectPath: '/TEST/project',
            workContextId: 'TEST-work-context',
          },
        }
      : {}),
    members: [{ memberId: 'alice', label: 'Alice' }],
    scope: { teamId: 'TEST-internal-id', runId: 'TEST-run', memberId: 'alice', generation: '1' },
  };
  const launch = {
    launchId: 'TEST-launch',
    rosterRevision: 'TEST-roster',
    status: 'pending',
    ready: 0,
    expected: 1,
    retryCapability: 'same-binding-no-allocation-only',
    members: [
      {
        memberId: 'alice',
        binding: { memberId: 'alice', generation: '1' },
        attempt: {
          attemptId: 'TEST-attempt',
          status: 'not-started',
          nativeReady: false,
          usable: false,
          controlAvailable: false,
          noAllocation: true,
          reason: 'not-started',
        },
      },
    ],
  };
  const view = {
    launch,
    members: [
      {
        memberId: 'alice',
        label: 'Alice',
        role: 'lead',
        selected: {
          provider: 'claude',
          workspace: '/TEST/project',
          model: 'TEST-model',
          capabilities: ['model'],
        },
      },
    ],
  };
  const status: TokenUsageBudgetStatusDto = {
    settingsUpdatedAt: '2026-12-10T00:00:00Z',
    period: {
      key: '2026-12',
      from: '2026-12-01T00:00:00Z',
      to: '2027-01-01T00:00:00Z',
      timeZone: 'UTC',
    },
    computedAt: '2026-12-10T00:00:00Z',
    stale: false,
    degraded: false,
    notificationPolicy: { enabled: false, nativeToasts: false },
    options: [{ scope: 'team', id: 'team:alpha', label: 'alpha' }],
    targets: [
      {
        scope: 'team',
        id: 'team:alpha',
        label: 'alpha',
        onExceeded: options.action ?? 'block_launch',
        thresholds: [80, 100],
        notificationsEnabled: false,
        metrics: [
          {
            metric: 'tokens',
            value: options.used ?? 100,
            limit: 100,
            percent: options.used ?? 100,
            remaining: 100 - (options.used ?? 100),
            incomplete: false,
          },
        ],
      },
    ],
  };
  const reader = {
    getBudgetSettings: vi.fn(async () => ({
      updatedAt: status.settingsUpdatedAt,
      teams: {
        'team:alpha': {
          monthlyTokenLimit: 100,
          onExceeded: options.action ?? 'block_launch',
          thresholds: [80, 100],
          notificationsEnabled: false,
        },
      },
    })),
    getBudgetStatus: vi.fn(async () => status),
    refreshSnapshot: vi.fn(async () => {
      throw new Error('Known matching exhaustion needs no refresh');
    }),
  };
  const admission = vi.fn(createTeamBudgetAdmission(() => reader));
  const router = new BackendOwnerRouter({ read: async () => null, create: async () => true });
  vi.spyOn(router, 'startOwner').mockResolvedValue({
    protocolVersion: 1,
    buildId: 'TEST-build',
    hostIncarnation: 'TEST-incarnation',
    capabilities: [],
    limits: { ...DEFAULT_HOST_LIMITS },
  });
  vi.spyOn(router, 'ownerDisplayRef').mockReturnValue('TEST-budget-owner-resource');
  vi.spyOn(router, 'ownerBinding').mockReturnValue({
    ...owner,
    protocolVersion: 1,
    profileId: 'TEST-profile',
    buildId: 'TEST-build',
    nodeSha256: 'a'.repeat(64),
    hostEntrySha256: 'b'.repeat(64),
    storageRoot: '/TEST/storage',
  });
  const effects: string[] = [];
  let admitted: { commandId: string; sourceRosterRevision: string } | undefined;
  const retainedProbe = {
    commandId: 'TEST-probe',
    launchId: launch.launchId,
    rosterRevision: launch.rosterRevision,
    memberId: 'alice',
    model: 'TEST-model',
    phase: 'completed',
    ok: true,
    expiresAt: Date.now() + 60000,
  };
  const request = vi
    .spyOn(router, 'request')
    .mockImplementation(async (_handle, command): Promise<JsonValue> => {
      if (command.method === 'team.snapshot') return { ok: true, value: { teamName: 'alpha' } };
      if (command.method === 'team.launch.configuration.read')
        return options.unknownRead
          ? { ok: false, code: 'hold', outcome: 'unknown' }
          : {
              ok: true,
              value: {
                ...structuredClone(view),
                launch: {
                  ...structuredClone(launch),
                  ...(admitted ? { admission: admitted } : {}),
                },
              },
              localModelReadinessCapture: null,
            };
      if (command.method === 'team.launch.probe.read')
        return options.unknownProbe
          ? { ok: false, code: 'hold', outcome: 'unknown' }
          : { ok: true, value: options.retainedProbe ? retainedProbe : null };
      if (command.method === 'team.launch.probe.start') {
        if (!options.retainedProbe) effects.push(command.commandId);
        return { ok: true, value: retainedProbe };
      }
      if (command.method === 'team.launch.start') {
        if (!admitted) {
          effects.push(command.commandId);
          admitted = {
            commandId: command.commandId,
            sourceRosterRevision: launch.rosterRevision,
          };
        }
        return { ok: true, value: { ...structuredClone(launch), admission: admitted } };
      }
      throw new Error('Unexpected TEST method ' + command.method);
    });
  const definitions = [
    definition,
    ...(options.project
      ? [
          {
            ...definition,
            handleId: 'TEST-logical-handle',
            projectContext: undefined,
            owner: options.foreignLogical ? { ...owner, ownerId: 'TEST-foreign' } : owner,
          },
        ]
      : []),
  ];
  let current = true;
  const guard = { isCurrent: () => current };
  const context = {
    sealed: false,
    state: 'ready',
    router,
    options: {
      descriptor: null,
      bindingDirectory: '/TEST/bindings',
      assertTeamBudgetAdmission: admission,
    },
    clients: new Map([
      [
        JSON.stringify([owner.ownerId, owner.revision]),
        { client: { profile: { requestTimeoutMs: 10000 } } },
      ],
    ]),
    initialize: async () => undefined,
    definitions: () => definitions,
    authorizeHandle: (contextId: string, candidate: typeof handle) =>
      current &&
      definitions.some((row) => row.contextId === contextId && row.handleId === candidate.handleId),
  } as unknown as DesktopBackendCompositionContext;
  const facade = createDesktopBackendFacade(context);
  const command = {
    handle,
    commandId: 'TEST-original-launch',
    operation: 'team.launch.start' as const,
    payload: { launchId: launch.launchId, rosterRevision: launch.rosterRevision },
  };
  const probe = {
    ...command,
    commandId: 'TEST-probe',
    operation: 'team.launch.probe.start' as const,
    payload: {
      launchId: launch.launchId,
      rosterRevision: launch.rosterRevision,
      memberId: 'alice',
      model: 'TEST-model',
    },
  };
  return {
    facade,
    command,
    probe,
    effects,
    admission,
    reader,
    request,
    guard,
    revoke: () => {
      current = false;
    },
    exhaust: () => {
      status.targets[0].metrics[0].value = 100;
      status.targets[0].metrics[0].percent = 100;
      status.targets[0].metrics[0].remaining = 0;
    },
  };
}

it('refuses ordinary fresh Host launch on matching exhausted policy before native effects', async () => {
  const f = fixture();
  expect(await f.facade.invoke(f.command, { isCurrent: () => true })).toEqual({
    ok: false,
    code: 'budget-blocked',
    outcome: 'not-dispatched',
    budgetReason: 'monthly-limit',
  });
  expect(f.effects).toEqual([]);
  expect(f.admission).toHaveBeenCalledExactlyOnceWith('alpha');
  expect(f.reader.refreshSnapshot).not.toHaveBeenCalled();
});

it('uses the same existing stop_team policy for fresh Host admission', async () => {
  const f = fixture({ action: 'stop_team' });
  expect(await f.facade.invoke(f.command, f.guard)).toEqual({
    ok: false,
    code: 'budget-blocked',
    outcome: 'not-dispatched',
    budgetReason: 'monthly-limit',
  });
  expect(f.effects).toEqual([]);
});

it('applies the same admission to the original restored schedule target', async () => {
  const f = fixture();
  const target = {
    kind: 'host' as const,
    contextId: 'TEST-context',
    handleId: f.command.handle.handleId,
    ownerResourceRef: 'TEST-owner',
    teamResourceRef: 'TEST-team',
  };
  const snapshot = {
    state: 'ready',
    bindings: [
      {
        handle: f.command.handle,
        ownerResourceRef: target.ownerResourceRef,
        teamResourceRef: target.teamResourceRef,
      },
    ],
  };
  const feature = {
    facade: f.facade,
    listBindings: () => snapshot,
    discoverBindings: async () => snapshot,
    authorizeHandle: () => true,
  } as unknown as DesktopBackendFeature;
  const restored = await restoreHostScheduleTarget(
    feature,
    `host-team:${target.handleId}`,
    target,
    f.guard.isCurrent
  );
  const { handle: _handle, ...command } = f.command;
  expect(await restored.invoke(command)).toEqual({
    ok: false,
    code: 'budget-blocked',
    outcome: 'not-dispatched',
    budgetReason: 'monthly-limit',
  });
  expect(f.effects).toEqual([]);
  expect(f.admission).toHaveBeenCalledExactlyOnceWith('alpha');
});

it('preserves the exact admitted command after the policy becomes exhausted without duplicate effects', async () => {
  const f = fixture({ used: 99 });
  const original = await f.facade.invoke(f.command, f.guard);
  expect(original.ok).toBe(true);
  expect(f.effects).toEqual([f.command.commandId]);
  f.exhaust();
  expect(await f.facade.invoke(f.command, f.guard)).toEqual(original);
  expect(f.effects).toEqual([f.command.commandId]);
  expect(f.admission).toHaveBeenCalledOnce();
});

it('blocks new native model checks before their first effect but retains an exact old check', async () => {
  const fresh = fixture();
  expect(await fresh.facade.invoke(fresh.probe, fresh.guard)).toEqual({
    ok: false,
    code: 'budget-blocked',
    outcome: 'not-dispatched',
    budgetReason: 'monthly-limit',
  });
  expect(fresh.effects).toEqual([]);
  const retained = fixture({ retainedProbe: true });
  expect(await retained.facade.invoke(retained.probe, retained.guard)).toMatchObject({ ok: true });
  expect(retained.effects).toEqual([]);
  expect(retained.admission).not.toHaveBeenCalled();
});

it('preserves an unknown original model check instead of treating it as absent', async () => {
  const f = fixture({ unknownProbe: true });
  expect(await f.facade.invoke(f.probe, f.guard)).toEqual({
    ok: false,
    code: 'hold',
    outcome: 'unknown',
  });
  expect(f.effects).toEqual([]);
  expect(f.admission).not.toHaveBeenCalled();
});

it('fails closed before any native effect when the existing budget service is unavailable', async () => {
  const f = fixture({ used: 99 });
  f.admission.mockImplementation(createTeamBudgetAdmission(() => null));
  expect(await f.facade.invoke(f.command, f.guard)).toEqual({
    ok: false,
    code: 'budget-blocked',
    outcome: 'not-dispatched',
  });
  expect(f.effects).toEqual([]);
});

it('keeps ordinary reads available and never treats an unknown launch read as fresh admission', async () => {
  const f = fixture();
  expect(
    await f.facade.invoke(
      {
        ...f.command,
        operation: 'team.launch.configuration.read',
        payload: { launchId: f.command.payload.launchId },
      },
      f.guard
    )
  ).toMatchObject({ ok: true });
  expect(f.admission).not.toHaveBeenCalled();
  const unknown = fixture({ unknownRead: true });
  expect(await unknown.facade.invoke(unknown.command, unknown.guard)).toMatchObject({ ok: false });
  expect(unknown.effects).toEqual([]);
  expect(unknown.admission).not.toHaveBeenCalled();
});

it('resolves project execution to the trusted logical owner, never the renderer key or label', async () => {
  const f = fixture({ project: true });
  expect(await f.facade.invoke(f.command, f.guard)).toEqual({
    ok: false,
    code: 'budget-blocked',
    outcome: 'not-dispatched',
    budgetReason: 'monthly-limit',
  });
  expect(
    f.request.mock.calls.find(([, command]) => command.method === 'team.snapshot')?.[0]
  ).toEqual({ handleId: 'TEST-logical-handle' });
  expect(f.admission).toHaveBeenCalledExactlyOnceWith('alpha');
  const foreign = fixture({ project: true, foreignLogical: true });
  expect(await foreign.facade.invoke(foreign.command, foreign.guard)).toEqual({
    ok: false,
    code: 'conflict',
    outcome: 'not-dispatched',
  });
  expect(foreign.admission).not.toHaveBeenCalled();
  expect(foreign.effects).toEqual([]);
});

it('retains the original sender guard across the monetary read before dispatch', async () => {
  const f = fixture({ used: 99 });
  f.admission.mockImplementationOnce(async () => {
    f.revoke();
  });
  expect(await f.facade.invoke(f.command, f.guard)).toEqual({
    ok: false,
    code: 'forbidden',
    outcome: 'not-dispatched',
  });
  expect(f.effects).toEqual([]);
});
