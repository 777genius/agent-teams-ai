import { HOST_TEAM_CHANGE_DETAILS, hostTeamSelectionKey } from '@features/agent-backend/contracts';
import { invalidateContextScopedRequestEpoch } from '@renderer/store/utils/contextScopedRequestEpoch';
import { getContextScopedTeamResetState } from '@renderer/store/utils/stateResetHelpers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TeamManagementCommittedChange } from '@features/team-prompt-management/contracts';

const hoisted = vi.hoisted(() => ({
  onTeamChangeCb: null as
    | ((
        event: unknown,
        data: {
          type?: string;
          teamName: string;
          detail?: string;
          runId?: string;
          taskId?: string;
          taskSignalKind?: 'log' | 'change';
          management?: TeamManagementCommittedChange;
        }
      ) => void)
    | null,
  onProvisioningProgressCb: null as
    | ((event: unknown, data: { runId: string; teamName: string }) => void)
    | null,
  updateToolApprovalSettings: vi.fn(async () => undefined),
}));

vi.mock('@renderer/api', () => ({
  api: {
    externalAgentConnection: {
      getConnectionInfo: vi.fn(async () => ({
        context: {
          appInstanceId: 'test-app',
          dataRootFingerprint: 'test-root',
          connectionGeneration: 1,
        },
      })),
    },
    config: {
      get: vi.fn(async () => ({
        general: { theme: 'dark' },
        notifications: { enabled: true, triggers: [] },
      })),
    },
    getRepositoryGroups: vi.fn(async () => []),
    notifications: {
      onNew: vi.fn(() => () => undefined),
      onUpdated: vi.fn(() => () => undefined),
      onClicked: vi.fn(() => () => undefined),
      setViewedTeam: vi.fn(async () => true),
      get: vi.fn(async () => ({
        notifications: [],
        total: 0,
        totalCount: 0,
        unreadCount: 0,
        hasMore: false,
      })),
    },
    teams: {
      setChangePresenceTracking: vi.fn(async () => undefined),
      setToolActivityTracking: vi.fn(async () => undefined),
      setTaskLogStreamTracking: vi.fn(async () => undefined),
      onTeamChange: vi.fn(
        (
          cb: (
            event: unknown,
            data: {
              teamName: string;
              type?: string;
              detail?: string;
              runId?: string;
              taskId?: string;
              taskSignalKind?: 'log' | 'change';
              management?: TeamManagementCommittedChange;
            }
          ) => void
        ): (() => void) => {
          hoisted.onTeamChangeCb = cb;
          return () => {
            hoisted.onTeamChangeCb = null;
          };
        }
      ),
      onProvisioningProgress: vi.fn(
        (cb: (event: unknown, data: { runId: string; teamName: string }) => void): (() => void) => {
          hoisted.onProvisioningProgressCb = cb;
          return () => {
            hoisted.onProvisioningProgressCb = null;
          };
        }
      ),
      getAllTasks: vi.fn(async () => []),
      list: vi.fn(async () => []),
      updateToolApprovalSettings: hoisted.updateToolApprovalSettings,
    },
    schedules: {
      list: vi.fn(async () => []),
      onScheduleChange: vi.fn(() => () => undefined),
    },
  },
}));

import { api } from '@renderer/api';

import { hostTeamFeedHealth } from '../../../src/features/agent-backend/renderer/hostTeamFeedHealth';
import { initializeNotificationListeners, useStore } from '../../../src/renderer/store';
import { createLoadingMultimodelCliStatus } from '../../../src/renderer/store/slices/cliInstallerSlice';
import { __resetTeamSliceModuleStateForTests } from '../../../src/renderer/store/slices/teamSlice';
import { GLOBAL_TASKS_REFRESH_THROTTLE_MS } from '../../../src/renderer/store/team/teamChangeAggregateRefresh';
import {
  __resetTeamRefreshFanoutDiagnosticsForTests,
  getTeamRefreshFanoutSnapshotForTests,
  summarizeTeamRefreshFanout,
  type TeamRefreshFanoutSnapshot,
} from '../../../src/renderer/store/teamRefreshFanoutDiagnostics';

const actualFetchTeams = useStore.getState().fetchTeams;

describe('team change throttling', () => {
  let cleanup: (() => void) | null = null;

  beforeEach(async () => {
    vi.useFakeTimers();
    __resetTeamSliceModuleStateForTests();
    __resetTeamRefreshFanoutDiagnosticsForTests();
    const fetchTeams = vi.fn(async () => undefined);
    const fetchMemberSpawnStatuses = vi.fn(async () => undefined);
    const fetchTeamAgentRuntime = vi.fn(async () => undefined);
    const refreshTeamData = vi.fn(async () => undefined);
    const refreshTeamMessagesHead = vi.fn(async () => ({
      feedChanged: true,
      headChanged: true,
      feedRevision: 'rev-1',
    }));
    const refreshMemberActivityMeta = vi.fn(async () => undefined);
    const refreshTeamChangePresence = vi.fn(async () => undefined);

    useStore.setState({
      fetchTeams,
      teamManagementNoticeByTeam: {},
      connectionMode: 'local',
      fetchMemberSpawnStatuses,
      fetchTeamAgentRuntime,
      refreshTeamData,
      refreshTeamMessagesHead,
      refreshMemberActivityMeta,
      refreshTeamChangePresence,
      selectedTeamName: null,
      selectedTeamData: null,
      teamDataCacheByName: {},
      globalTasks: [],
      provisioningRuns: {},
      currentProvisioningRunIdByTeam: {},
      currentRuntimeRunIdByTeam: {},
      ignoredProvisioningRunIds: {},
      ignoredRuntimeRunIds: {},
      toolApprovalSettingsByTeam: {},
      activeTaskLogActivityByTeam: {},
      memberSpawnStatusesByTeam: {},
      memberSpawnSnapshotsByTeam: {},
      teamAgentRuntimeByTeam: {},
      memberActivityMetaByTeam: {},
      paneLayout: {
        focusedPaneId: 'p1',
        panes: [
          {
            id: 'p1',
            widthFraction: 1,
            tabs: [{ id: 't1', type: 'team', teamName: 'my-team', label: 'my-team' }],
            activeTabId: 't1',
          },
        ],
      },
    } as never);

    cleanup = initializeNotificationListeners();

    // Flush microtask queue so the sequential init chain completes
    // before test assertions start (prevents init calls from leaking into spies).
    await vi.advanceTimersByTimeAsync(0);
  });

  afterEach(() => {
    cleanup?.();
    cleanup = null;
    __resetTeamSliceModuleStateForTests();
    __resetTeamRefreshFanoutDiagnosticsForTests();
    window.localStorage.removeItem('team:processLiteFanout');
    vi.mocked(console.warn).mockClear();
    vi.useRealTimers();
  });

  it('rejects every ignored alias and removes only the restarted owner from shared tombstones', () => {
    useStore.setState({
      ignoredProvisioningRunIds: { 'run-old': ['builders', 'my-team'] },
      ignoredRuntimeRunIds: { 'run-old': ['builders', 'my-team'], 'run-new': 'other-team' },
    });

    hoisted.onTeamChangeCb?.(
      {},
      { type: 'lead-activity', teamName: 'my-team', detail: 'active', runId: 'run-old' }
    );
    expect(useStore.getState().currentRuntimeRunIdByTeam['my-team']).toBeUndefined();

    hoisted.onTeamChangeCb?.(
      {},
      { type: 'lead-activity', teamName: 'my-team', detail: 'active', runId: 'run-new' }
    );
    expect(useStore.getState().currentRuntimeRunIdByTeam['my-team']).toBe('run-new');
    expect(useStore.getState().ignoredRuntimeRunIds['run-old']).toBe('builders');
    expect(useStore.getState().ignoredRuntimeRunIds['run-new']).toBe('other-team');

    hoisted.onTeamChangeCb?.(
      {},
      { type: 'lead-activity', teamName: 'my-team', detail: 'offline', runId: 'run-new' }
    );
    expect(useStore.getState().ignoredRuntimeRunIds['run-new']).toEqual(['other-team', 'my-team']);
  });

  it('throttles both team list and detail refresh', async () => {
    const state = useStore.getState();
    const fetchTeamsSpy = vi.spyOn(state, 'fetchTeams');
    const refreshTeamDataSpy = vi.spyOn(state, 'refreshTeamData');

    // Fire 3 rapid events
    hoisted.onTeamChangeCb?.({}, { teamName: 'my-team' });
    hoisted.onTeamChangeCb?.({}, { teamName: 'my-team' });
    hoisted.onTeamChangeCb?.({}, { teamName: 'my-team' });

    // Both are throttled — nothing called synchronously
    expect(fetchTeamsSpy).not.toHaveBeenCalled();
    expect(refreshTeamDataSpy).not.toHaveBeenCalled();

    // Detail refresh fires at 800ms
    await vi.advanceTimersByTimeAsync(799);
    expect(refreshTeamDataSpy).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(refreshTeamDataSpy).toHaveBeenCalledTimes(1);
    expect(refreshTeamDataSpy).toHaveBeenCalledWith('my-team', { withDedup: true });

    // List refresh fires at 2000ms
    expect(fetchTeamsSpy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1200);
    expect(fetchTeamsSpy).toHaveBeenCalledTimes(1);
  });

  it('rehydrates every cached team approval policy to main on initialization', async () => {
    cleanup?.();
    cleanup = null;
    hoisted.updateToolApprovalSettings.mockClear();
    const alpha = {
      autoAllowAll: true,
      autoAllowFileEdits: false,
      autoAllowSafeBash: false,
      timeoutAction: 'wait' as const,
      timeoutSeconds: 30,
    };
    const beta = { ...alpha, autoAllowAll: false, autoAllowSafeBash: true };
    useStore.setState({ toolApprovalSettingsByTeam: { alpha, beta } });

    cleanup = initializeNotificationListeners();
    await vi.advanceTimersByTimeAsync(0);

    expect(hoisted.updateToolApprovalSettings).toHaveBeenCalledWith('alpha', alpha);
    expect(hoisted.updateToolApprovalSettings).toHaveBeenCalledWith('beta', beta);
  });

  it('does not scan repository groups during centralized startup initialization', async () => {
    const getRepositoryGroupsSpy = vi.mocked(api.getRepositoryGroups);
    getRepositoryGroupsSpy.mockClear();

    cleanup?.();
    cleanup = initializeNotificationListeners();
    await vi.advanceTimersByTimeAsync(0);

    expect(getRepositoryGroupsSpy).not.toHaveBeenCalled();
  });

  it('hydrates global tasks immediately after the initial team list', async () => {
    const fetchAllTasksSpy = vi.fn(async () => undefined);
    useStore.setState({ fetchAllTasks: fetchAllTasksSpy } as never);

    cleanup?.();
    cleanup = initializeNotificationListeners();
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchAllTasksSpy).toHaveBeenCalledTimes(1);
  });

  it('does not start the initial global task fetch after listener cleanup', async () => {
    let releaseTeams!: () => void;
    const teamsGate = new Promise<void>((resolve) => {
      releaseTeams = resolve;
    });
    const fetchAllTasksSpy = vi.fn(async () => undefined);
    cleanup?.();
    cleanup = null;
    useStore.setState({
      fetchTeams: vi.fn(() => teamsGate),
      fetchAllTasks: fetchAllTasksSpy,
    } as never);

    cleanup = initializeNotificationListeners();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchAllTasksSpy).not.toHaveBeenCalled();
    cleanup();
    cleanup = null;
    releaseTeams();
    await Promise.resolve();
    await Promise.resolve();

    expect(fetchAllTasksSpy).not.toHaveBeenCalled();
  });

  it('defers OpenCode runtime and generic provider hydration to the same idle window', async () => {
    const originalFetchConfig = useStore.getState().fetchConfig;
    const originalBootstrapCliStatus = useStore.getState().bootstrapCliStatus;
    const originalFetchCliProviderStatus = useStore.getState().fetchCliProviderStatus;
    const originalFetchOpenCodeRuntimeStatus = useStore.getState().fetchOpenCodeRuntimeStatus;
    const originalNavigatorPlatform = Object.getOwnPropertyDescriptor(window.navigator, 'platform');
    const startupConfig = useStore.getState().appConfig;
    if (!startupConfig) {
      throw new Error('Expected startup config to be loaded by the test harness');
    }
    const fetchConfig = vi.fn(async () => {
      useStore.setState({
        appConfig: {
          ...startupConfig,
          general: {
            ...startupConfig.general,
            multimodelEnabled: true,
          },
        },
      });
    });
    let resolveBootstrap!: () => void;
    const bootstrapCompletion = new Promise<void>((resolve) => {
      resolveBootstrap = resolve;
    });
    const bootstrapCliStatus = vi.fn(() => {
      useStore.setState({ cliStatus: createLoadingMultimodelCliStatus() });
      return bootstrapCompletion;
    });
    const fetchCliProviderStatus = vi.fn(
      async (..._args: Parameters<typeof originalFetchCliProviderStatus>) => true
    );
    const fetchOpenCodeRuntimeStatus = vi.fn(async () => undefined);

    cleanup?.();
    cleanup = null;
    Object.defineProperty(window.navigator, 'platform', {
      configurable: true,
      value: 'MacIntel',
    });
    Object.assign(api, { cliInstaller: {}, openCodeRuntime: {} });
    useStore.setState({
      fetchConfig,
      bootstrapCliStatus,
      fetchCliProviderStatus,
      fetchOpenCodeRuntimeStatus,
    } as never);

    try {
      cleanup = initializeNotificationListeners();
      await vi.advanceTimersByTimeAsync(0);

      expect(api.cliInstaller).toBeDefined();
      expect(fetchConfig).toHaveBeenCalledTimes(1);
      expect(bootstrapCliStatus).toHaveBeenCalledWith({
        multimodelEnabled: true,
        providerStatusMode: 'defer',
        isActive: expect.any(Function),
      });
      expect(fetchCliProviderStatus).not.toHaveBeenCalled();
      expect(fetchOpenCodeRuntimeStatus).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(3_000);
      expect(fetchCliProviderStatus).not.toHaveBeenCalled();
      expect(fetchOpenCodeRuntimeStatus).not.toHaveBeenCalled();

      resolveBootstrap();
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(fetchOpenCodeRuntimeStatus).toHaveBeenCalledTimes(1);
      expect(fetchCliProviderStatus).toHaveBeenCalledWith('opencode', {
        silent: false,
        checkReason: 'startup',
      });
      expect(fetchCliProviderStatus).toHaveBeenCalledWith('anthropic', {
        silent: false,
        checkReason: 'startup',
      });
      expect(fetchCliProviderStatus).toHaveBeenCalledWith('codex', {
        silent: false,
        checkReason: 'startup',
      });
      expect(
        fetchCliProviderStatus.mock.calls.filter(([providerId]) => providerId === 'opencode')
      ).toHaveLength(1);
    } finally {
      cleanup?.();
      cleanup = null;
      Reflect.deleteProperty(api, 'cliInstaller');
      Reflect.deleteProperty(api, 'openCodeRuntime');
      if (originalNavigatorPlatform) {
        Object.defineProperty(window.navigator, 'platform', originalNavigatorPlatform);
      } else {
        Reflect.deleteProperty(window.navigator, 'platform');
      }
      useStore.setState({
        fetchConfig: originalFetchConfig,
        bootstrapCliStatus: originalBootstrapCliStatus,
        fetchCliProviderStatus: originalFetchCliProviderStatus,
        fetchOpenCodeRuntimeStatus: originalFetchOpenCodeRuntimeStatus,
      } as never);
    }
  });

  it('allows next refresh after throttle window passes', async () => {
    const state = useStore.getState();
    const refreshTeamDataSpy = vi.spyOn(state, 'refreshTeamData');

    hoisted.onTeamChangeCb?.({}, { teamName: 'my-team' });
    await vi.advanceTimersByTimeAsync(800);
    expect(refreshTeamDataSpy).toHaveBeenCalledTimes(1);

    // Second event after throttle window
    hoisted.onTeamChangeCb?.({}, { teamName: 'my-team' });
    await vi.advanceTimersByTimeAsync(800);
    expect(refreshTeamDataSpy).toHaveBeenCalledTimes(2);
  });

  it('keeps process events on the existing structural refresh path and records fanout', async () => {
    const state = useStore.getState();
    const refreshTeamDataSpy = vi.spyOn(state, 'refreshTeamData');

    hoisted.onTeamChangeCb?.({}, { type: 'process', teamName: 'my-team' });

    await vi.advanceTimersByTimeAsync(800);

    expect(refreshTeamDataSpy).toHaveBeenCalledTimes(1);
    expect(refreshTeamDataSpy).toHaveBeenCalledWith('my-team', { withDedup: true });

    const snapshot = getTeamRefreshFanoutSnapshotForTests(
      'my-team'
    ) as TeamRefreshFanoutSnapshot | null;
    expect(snapshot?.counts['team-change-listener:event:process:refreshTeamData:scheduled']).toBe(
      1
    );
    expect(snapshot?.counts['team-change-listener:event:process:refreshTeamData:executed']).toBe(1);
  });

  it('uses process-lite for strict candidates and delays structural reconcile', async () => {
    useStore.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: {
        teamName: 'my-team',
        config: { name: 'My Team', members: [], projectPath: '/repo' },
        tasks: [],
        members: [],
        kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
        processes: [],
      },
      currentRuntimeRunIdByTeam: { 'my-team': 'run-1' },
    } as never);

    const state = useStore.getState();
    const fetchTeamsSpy = vi.spyOn(state, 'fetchTeams');
    const fetchMemberSpawnStatusesSpy = vi.spyOn(state, 'fetchMemberSpawnStatuses');
    const fetchTeamAgentRuntimeSpy = vi.spyOn(state, 'fetchTeamAgentRuntime');
    const refreshTeamDataSpy = vi.spyOn(state, 'refreshTeamData');

    hoisted.onTeamChangeCb?.(
      {},
      { type: 'process', teamName: 'my-team', detail: 'processes.json' }
    );

    await vi.advanceTimersByTimeAsync(500);
    expect(fetchMemberSpawnStatusesSpy).toHaveBeenCalledTimes(1);
    expect(fetchMemberSpawnStatusesSpy).toHaveBeenCalledWith('my-team');
    expect(fetchTeamAgentRuntimeSpy).not.toHaveBeenCalled();
    expect(refreshTeamDataSpy).not.toHaveBeenCalled();
    expect(fetchTeamsSpy).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1999);
    expect(refreshTeamDataSpy).not.toHaveBeenCalled();
    expect(fetchTeamsSpy).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(fetchTeamsSpy).toHaveBeenCalledTimes(1);
    expect(refreshTeamDataSpy).toHaveBeenCalledTimes(1);
    expect(refreshTeamDataSpy).toHaveBeenCalledWith('my-team', { withDedup: true });

    await vi.advanceTimersByTimeAsync(2_500);
    expect(fetchTeamAgentRuntimeSpy).toHaveBeenCalledTimes(1);
    expect(fetchTeamAgentRuntimeSpy).toHaveBeenCalledWith('my-team');

    const summary = summarizeTeamRefreshFanout('my-team');
    expect(summary.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: 'dry-run:process-lite:processes-json-visible-runtime-context',
          operation: 'wouldUseProcessLite',
          phase: 'skipped',
        }),
        expect.objectContaining({
          reason: 'event:process-lite:structural-suppressed',
          operation: 'refreshTeamData',
          phase: 'skipped',
        }),
        expect.objectContaining({
          reason: 'event:process-lite',
          operation: 'fetchMemberSpawnStatuses',
          phase: 'executed',
        }),
        expect.objectContaining({
          reason: 'event:process-lite',
          operation: 'fetchTeamAgentRuntime',
          phase: 'executed',
        }),
        expect.objectContaining({
          reason: 'event:process-lite:structural-reconcile',
          operation: 'refreshTeamData',
          phase: 'executed',
        }),
        expect.objectContaining({
          reason: 'event:process-lite:structural-reconcile',
          operation: 'fetchTeams',
          phase: 'executed',
        }),
      ])
    );
  });

  it('uses process-lite when an active provisioning run exists without current runtime', async () => {
    useStore.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: {
        teamName: 'my-team',
        config: { name: 'My Team', members: [], projectPath: '/repo' },
        tasks: [],
        members: [],
        kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
        processes: [],
      },
      currentProvisioningRunIdByTeam: { 'my-team': 'run-1' },
      provisioningRuns: {
        'run-1': {
          runId: 'run-1',
          teamName: 'my-team',
          state: 'spawning',
          message: 'Spawning',
          startedAt: '2026-05-03T00:00:00.000Z',
          updatedAt: '2026-05-03T00:00:00.000Z',
        },
      },
      currentRuntimeRunIdByTeam: {},
    } as never);

    const state = useStore.getState();
    const refreshTeamDataSpy = vi.spyOn(state, 'refreshTeamData');
    const fetchMemberSpawnStatusesSpy = vi.spyOn(state, 'fetchMemberSpawnStatuses');
    const fetchTeamsSpy = vi.spyOn(state, 'fetchTeams');

    hoisted.onTeamChangeCb?.(
      {},
      { type: 'process', teamName: 'my-team', detail: 'processes.json' }
    );

    await vi.advanceTimersByTimeAsync(500);
    expect(fetchMemberSpawnStatusesSpy).toHaveBeenCalledWith('my-team');
    expect(refreshTeamDataSpy).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchTeamsSpy).not.toHaveBeenCalled();
    expect(refreshTeamDataSpy).not.toHaveBeenCalled();

    const summary = summarizeTeamRefreshFanout('my-team');
    expect(summary.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: 'event:process-lite:structural-reconcile:suppressed-during-launch',
          operation: 'refreshTeamData',
          phase: 'skipped',
        }),
      ])
    );
  });

  it('keeps active launch process file events runtime-only before team data hydrates', async () => {
    useStore.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: null,
      currentProvisioningRunIdByTeam: { 'my-team': 'run-1' },
      provisioningRuns: {
        'run-1': {
          runId: 'run-1',
          teamName: 'my-team',
          state: 'spawning',
          message: 'Spawning',
          startedAt: '2026-05-03T00:00:00.000Z',
          updatedAt: '2026-05-03T00:00:00.000Z',
        },
      },
      currentRuntimeRunIdByTeam: {},
    } as never);

    const state = useStore.getState();
    const fetchTeamsSpy = vi.spyOn(state, 'fetchTeams');
    const refreshTeamDataSpy = vi.spyOn(state, 'refreshTeamData');
    const fetchMemberSpawnStatusesSpy = vi.spyOn(state, 'fetchMemberSpawnStatuses');
    const fetchTeamAgentRuntimeSpy = vi.spyOn(state, 'fetchTeamAgentRuntime');

    hoisted.onTeamChangeCb?.(
      {},
      { type: 'process', teamName: 'my-team', detail: 'processes.json' }
    );

    expect(refreshTeamDataSpy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(799);
    expect(refreshTeamDataSpy).not.toHaveBeenCalled();
    expect(fetchMemberSpawnStatusesSpy).toHaveBeenCalledWith('my-team');
    expect(fetchTeamAgentRuntimeSpy).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMemberSpawnStatusesSpy).toHaveBeenCalledTimes(1);
    expect(fetchTeamAgentRuntimeSpy).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(4_200);
    expect(fetchTeamAgentRuntimeSpy).toHaveBeenCalledWith('my-team');
    expect(useStore.getState().selectedTeamData).toBeNull();
    expect(useStore.getState().teamDataCacheByName['my-team']).toBeUndefined();

    await vi.advanceTimersByTimeAsync(15_000);
    expect(fetchTeamsSpy).not.toHaveBeenCalled();
    expect(refreshTeamDataSpy).not.toHaveBeenCalled();

    const summary = summarizeTeamRefreshFanout('my-team');
    expect(summary.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: 'dry-run:process-lite:missing-visible-team-data',
          operation: 'wouldKeepStructuralProcess',
          phase: 'skipped',
        }),
        expect.objectContaining({
          reason: 'event:process-lite:structural-suppressed-during-launch',
          operation: 'refreshTeamData',
          phase: 'skipped',
        }),
      ])
    );
  });

  it('keeps active launch process file events structural when process-lite is disabled', async () => {
    window.localStorage.setItem('team:processLiteFanout', '0');
    useStore.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: null,
      currentProvisioningRunIdByTeam: { 'my-team': 'run-1' },
      provisioningRuns: {
        'run-1': {
          runId: 'run-1',
          teamName: 'my-team',
          state: 'spawning',
          message: 'Spawning',
          startedAt: '2026-05-03T00:00:00.000Z',
          updatedAt: '2026-05-03T00:00:00.000Z',
        },
      },
      currentRuntimeRunIdByTeam: {},
    } as never);

    const refreshTeamDataSpy = vi.spyOn(useStore.getState(), 'refreshTeamData');

    hoisted.onTeamChangeCb?.(
      {},
      { type: 'process', teamName: 'my-team', detail: 'processes.json' }
    );

    await vi.advanceTimersByTimeAsync(800);
    expect(refreshTeamDataSpy).toHaveBeenCalledWith('my-team', { withDedup: true });
  });

  it('suppresses idle-watchdog structural refresh during active launch', async () => {
    useStore.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: {
        teamName: 'my-team',
        config: { name: 'My Team', members: [], projectPath: '/repo' },
        tasks: [],
        members: [],
        kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
        processes: [],
      },
      currentProvisioningRunIdByTeam: { 'my-team': 'run-1' },
      provisioningRuns: {
        'run-1': {
          runId: 'run-1',
          teamName: 'my-team',
          state: 'spawning',
          message: 'Spawning',
          startedAt: '2026-05-03T00:00:00.000Z',
          updatedAt: '2026-05-03T00:00:00.000Z',
        },
      },
      currentRuntimeRunIdByTeam: { 'my-team': 'run-1' },
    } as never);

    const refreshTeamDataSpy = vi.spyOn(useStore.getState(), 'refreshTeamData');

    hoisted.onTeamChangeCb?.(
      {},
      { type: 'process', teamName: 'my-team', detail: 'processes.json', runId: 'run-1' }
    );

    await vi.advanceTimersByTimeAsync(30_000);
    expect(refreshTeamDataSpy).not.toHaveBeenCalled();
  });

  it('keeps idle-watchdog structural refresh available when process-lite is disabled', async () => {
    window.localStorage.setItem('team:processLiteFanout', '0');
    useStore.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: {
        teamName: 'my-team',
        config: { name: 'My Team', members: [], projectPath: '/repo' },
        tasks: [],
        members: [],
        kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
        processes: [],
      },
      currentProvisioningRunIdByTeam: { 'my-team': 'run-1' },
      provisioningRuns: {
        'run-1': {
          runId: 'run-1',
          teamName: 'my-team',
          state: 'spawning',
          message: 'Spawning',
          startedAt: '2026-05-03T00:00:00.000Z',
          updatedAt: '2026-05-03T00:00:00.000Z',
        },
      },
      currentRuntimeRunIdByTeam: { 'my-team': 'run-1' },
    } as never);

    const refreshTeamDataSpy = vi.spyOn(useStore.getState(), 'refreshTeamData');

    hoisted.onTeamChangeCb?.(
      {},
      { type: 'lead-activity', teamName: 'my-team', detail: 'active', runId: 'run-1' }
    );

    await vi.advanceTimersByTimeAsync(59_999);
    expect(refreshTeamDataSpy).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(refreshTeamDataSpy).toHaveBeenCalledWith('my-team', { withDedup: true });
  });

  it('does not treat terminal or unknown provisioning states as process-lite active', async () => {
    useStore.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: {
        teamName: 'my-team',
        config: { name: 'My Team', members: [], projectPath: '/repo' },
        tasks: [],
        members: [],
        kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
        processes: [],
      },
      currentProvisioningRunIdByTeam: { 'my-team': 'run-1' },
      provisioningRuns: {
        'run-1': {
          runId: 'run-1',
          teamName: 'my-team',
          state: 'ready',
          message: 'Ready',
          startedAt: '2026-05-03T00:00:00.000Z',
          updatedAt: '2026-05-03T00:00:00.000Z',
        },
      },
      currentRuntimeRunIdByTeam: {},
    } as never);

    const refreshTeamDataSpy = vi.spyOn(useStore.getState(), 'refreshTeamData');

    hoisted.onTeamChangeCb?.(
      {},
      { type: 'process', teamName: 'my-team', detail: 'processes.json' }
    );

    await vi.advanceTimersByTimeAsync(800);
    expect(refreshTeamDataSpy).toHaveBeenCalledWith('my-team', { withDedup: true });
  });

  it('keeps unsafe process details structural during active launch', async () => {
    useStore.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: {
        teamName: 'my-team',
        config: { name: 'My Team', members: [], projectPath: '/repo' },
        tasks: [],
        members: [],
        kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
        processes: [],
      },
      currentProvisioningRunIdByTeam: { 'my-team': 'run-1' },
      provisioningRuns: {
        'run-1': {
          runId: 'run-1',
          teamName: 'my-team',
          state: 'spawning',
          message: 'Spawning',
          startedAt: '2026-05-03T00:00:00.000Z',
          updatedAt: '2026-05-03T00:00:00.000Z',
        },
      },
      currentRuntimeRunIdByTeam: { 'my-team': 'run-1' },
    } as never);

    const refreshTeamDataSpy = vi.spyOn(useStore.getState(), 'refreshTeamData');
    const fetchMemberSpawnStatusesSpy = vi.spyOn(useStore.getState(), 'fetchMemberSpawnStatuses');

    hoisted.onTeamChangeCb?.({}, { type: 'process', teamName: 'my-team', detail: 'failed' });

    await vi.advanceTimersByTimeAsync(500);
    expect(fetchMemberSpawnStatusesSpy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(300);
    expect(refreshTeamDataSpy).toHaveBeenCalledWith('my-team', { withDedup: true });

    const summary = summarizeTeamRefreshFanout('my-team');
    expect(summary.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: 'dry-run:process-lite:unsafe-process-detail',
          operation: 'wouldKeepStructuralProcess',
          phase: 'skipped',
        }),
      ])
    );
  });

  it('keeps strict process candidates on the structural path when process-lite is disabled', async () => {
    window.localStorage.setItem('team:processLiteFanout', '0');
    useStore.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: {
        teamName: 'my-team',
        config: { name: 'My Team', members: [], projectPath: '/repo' },
        tasks: [],
        members: [],
        kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
        processes: [],
      },
      currentRuntimeRunIdByTeam: { 'my-team': 'run-1' },
    } as never);

    const state = useStore.getState();
    const fetchTeamsSpy = vi.spyOn(state, 'fetchTeams');
    const refreshTeamDataSpy = vi.spyOn(state, 'refreshTeamData');
    const fetchTeamAgentRuntimeSpy = vi.spyOn(state, 'fetchTeamAgentRuntime');

    hoisted.onTeamChangeCb?.(
      {},
      { type: 'process', teamName: 'my-team', detail: 'processes.json' }
    );

    await vi.advanceTimersByTimeAsync(800);
    expect(refreshTeamDataSpy).toHaveBeenCalledWith('my-team', { withDedup: true });
    expect(fetchTeamAgentRuntimeSpy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1200);
    expect(fetchTeamsSpy).toHaveBeenCalledTimes(1);

    const summary = summarizeTeamRefreshFanout('my-team');
    expect(summary.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: 'event:process-lite:disabled',
          operation: 'wouldKeepStructuralProcess',
          phase: 'skipped',
        }),
      ])
    );
  });

  it('coalesces process-lite structural reconcile until idle or max wait', async () => {
    useStore.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: {
        teamName: 'my-team',
        config: { name: 'My Team', members: [], projectPath: '/repo' },
        tasks: [],
        members: [],
        kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
        processes: [],
      },
      currentRuntimeRunIdByTeam: { 'my-team': 'run-1' },
    } as never);

    const state = useStore.getState();
    const fetchTeamsSpy = vi.spyOn(state, 'fetchTeams');
    const refreshTeamDataSpy = vi.spyOn(state, 'refreshTeamData');

    hoisted.onTeamChangeCb?.(
      {},
      { type: 'process', teamName: 'my-team', detail: 'processes.json' }
    );
    for (let elapsed = 2_000; elapsed <= 14_000; elapsed += 2_000) {
      await vi.advanceTimersByTimeAsync(2_000);
      hoisted.onTeamChangeCb?.(
        {},
        { type: 'process', teamName: 'my-team', detail: 'processes.json' }
      );
      expect(refreshTeamDataSpy).not.toHaveBeenCalled();
      expect(fetchTeamsSpy).not.toHaveBeenCalled();
    }

    await vi.advanceTimersByTimeAsync(999);
    expect(refreshTeamDataSpy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchTeamsSpy).toHaveBeenCalledTimes(1);
    expect(refreshTeamDataSpy).toHaveBeenCalledTimes(1);
  });

  it('cancels pending process-lite structural reconcile when launch becomes active', async () => {
    useStore.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: {
        teamName: 'my-team',
        config: { name: 'My Team', members: [], projectPath: '/repo' },
        tasks: [],
        members: [],
        kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
        processes: [],
      },
      currentRuntimeRunIdByTeam: { 'my-team': 'run-1' },
    } as never);

    const state = useStore.getState();
    const fetchTeamsSpy = vi.spyOn(state, 'fetchTeams');
    const refreshTeamDataSpy = vi.spyOn(state, 'refreshTeamData');

    hoisted.onTeamChangeCb?.(
      {},
      { type: 'process', teamName: 'my-team', detail: 'processes.json' }
    );

    await vi.advanceTimersByTimeAsync(500);
    useStore.setState({
      currentProvisioningRunIdByTeam: { 'my-team': 'run-2' },
      provisioningRuns: {
        'run-2': {
          runId: 'run-2',
          teamName: 'my-team',
          state: 'spawning',
          message: 'Spawning',
          startedAt: '2026-05-03T00:00:00.000Z',
          updatedAt: '2026-05-03T00:00:00.000Z',
        },
      },
      currentRuntimeRunIdByTeam: { 'my-team': 'run-2' },
    } as never);
    hoisted.onTeamChangeCb?.(
      {},
      { type: 'process', teamName: 'my-team', detail: 'processes.json', runId: 'run-2' }
    );

    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchTeamsSpy).not.toHaveBeenCalled();
    expect(refreshTeamDataSpy).not.toHaveBeenCalled();

    const summary = summarizeTeamRefreshFanout('my-team');
    expect(summary.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: 'event:process-lite:structural-reconcile:cancelled-during-launch',
          operation: 'refreshTeamData',
          phase: 'skipped',
        }),
      ])
    );
  });

  it('skips pending process-lite structural reconcile if provisioning becomes active before the timer fires', async () => {
    useStore.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: {
        teamName: 'my-team',
        config: { name: 'My Team', members: [], projectPath: '/repo' },
        tasks: [],
        members: [],
        kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
        processes: [],
      },
      currentRuntimeRunIdByTeam: { 'my-team': 'run-1' },
    } as never);

    const state = useStore.getState();
    const fetchTeamsSpy = vi.spyOn(state, 'fetchTeams');
    const refreshTeamDataSpy = vi.spyOn(state, 'refreshTeamData');

    hoisted.onTeamChangeCb?.(
      {},
      { type: 'process', teamName: 'my-team', detail: 'processes.json', runId: 'run-1' }
    );

    await vi.advanceTimersByTimeAsync(500);
    useStore.setState({
      currentProvisioningRunIdByTeam: { 'my-team': 'run-2' },
      provisioningRuns: {
        'run-2': {
          runId: 'run-2',
          teamName: 'my-team',
          state: 'spawning',
          message: 'Spawning',
          startedAt: '2026-05-03T00:00:00.000Z',
          updatedAt: '2026-05-03T00:00:00.000Z',
        },
      },
      currentRuntimeRunIdByTeam: { 'my-team': 'run-2' },
    } as never);

    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchTeamsSpy).not.toHaveBeenCalled();
    expect(refreshTeamDataSpy).not.toHaveBeenCalled();

    const summary = summarizeTeamRefreshFanout('my-team');
    expect(summary.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: 'event:process-lite:structural-reconcile:suppressed-during-launch',
          operation: 'refreshTeamData',
          phase: 'skipped',
        }),
      ])
    );
  });

  it('keeps pending process-lite structural reconcile available when process-lite is disabled before the timer fires', async () => {
    useStore.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: {
        teamName: 'my-team',
        config: { name: 'My Team', members: [], projectPath: '/repo' },
        tasks: [],
        members: [],
        kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
        processes: [],
      },
      currentRuntimeRunIdByTeam: { 'my-team': 'run-1' },
    } as never);

    const state = useStore.getState();
    const fetchTeamsSpy = vi.spyOn(state, 'fetchTeams');
    const refreshTeamDataSpy = vi.spyOn(state, 'refreshTeamData');

    hoisted.onTeamChangeCb?.(
      {},
      { type: 'process', teamName: 'my-team', detail: 'processes.json', runId: 'run-1' }
    );

    await vi.advanceTimersByTimeAsync(500);
    window.localStorage.setItem('team:processLiteFanout', '0');
    useStore.setState({
      currentProvisioningRunIdByTeam: { 'my-team': 'run-2' },
      provisioningRuns: {
        'run-2': {
          runId: 'run-2',
          teamName: 'my-team',
          state: 'spawning',
          message: 'Spawning',
          startedAt: '2026-05-03T00:00:00.000Z',
          updatedAt: '2026-05-03T00:00:00.000Z',
        },
      },
      currentRuntimeRunIdByTeam: { 'my-team': 'run-2' },
    } as never);

    await vi.advanceTimersByTimeAsync(2_000);
    expect(fetchTeamsSpy).toHaveBeenCalledTimes(1);
    expect(refreshTeamDataSpy).toHaveBeenCalledWith('my-team', { withDedup: true });
  });

  it('cancels pending process-lite reconcile when a normal structural event wins', async () => {
    useStore.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: {
        teamName: 'my-team',
        config: { name: 'My Team', members: [], projectPath: '/repo' },
        tasks: [],
        members: [],
        kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
        processes: [],
      },
      currentRuntimeRunIdByTeam: { 'my-team': 'run-1' },
    } as never);

    const state = useStore.getState();
    const refreshTeamDataSpy = vi.spyOn(state, 'refreshTeamData');

    hoisted.onTeamChangeCb?.(
      {},
      { type: 'process', teamName: 'my-team', detail: 'processes.json' }
    );
    await vi.advanceTimersByTimeAsync(500);
    hoisted.onTeamChangeCb?.({}, { type: 'task', teamName: 'my-team' });

    await vi.advanceTimersByTimeAsync(800);
    expect(refreshTeamDataSpy).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(15_000);
    expect(refreshTeamDataSpy).toHaveBeenCalledTimes(1);
  });

  it('does not let process-lite coalescing weaken member-spawn runtime refresh semantics', async () => {
    useStore.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: {
        teamName: 'my-team',
        config: { name: 'My Team', members: [], projectPath: '/repo' },
        tasks: [],
        members: [],
        kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
        processes: [],
      },
      currentRuntimeRunIdByTeam: { 'my-team': 'run-1' },
    } as never);

    const state = useStore.getState();
    const fetchMemberSpawnStatusesSpy = vi.spyOn(state, 'fetchMemberSpawnStatuses');
    const fetchTeamAgentRuntimeSpy = vi.spyOn(state, 'fetchTeamAgentRuntime');

    hoisted.onTeamChangeCb?.(
      {},
      { type: 'process', teamName: 'my-team', detail: 'processes.json' }
    );
    hoisted.onTeamChangeCb?.({}, { type: 'member-spawn', teamName: 'my-team' });

    useStore.setState({
      paneLayout: {
        focusedPaneId: 'p1',
        panes: [
          {
            id: 'p1',
            widthFraction: 1,
            tabs: [{ id: 't2', type: 'team', teamName: 'other-team', label: 'other-team' }],
            activeTabId: 't2',
          },
        ],
      },
    } as never);

    await vi.advanceTimersByTimeAsync(500);
    expect(fetchMemberSpawnStatusesSpy).toHaveBeenCalledTimes(1);
    expect(fetchMemberSpawnStatusesSpy).toHaveBeenCalledWith('my-team');
    expect(fetchTeamAgentRuntimeSpy).toHaveBeenCalledTimes(1);
    expect(fetchTeamAgentRuntimeSpy).toHaveBeenCalledWith('my-team');
  });

  it('cleans up pending process-lite reconcile timers', async () => {
    useStore.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: {
        teamName: 'my-team',
        config: { name: 'My Team', members: [], projectPath: '/repo' },
        tasks: [],
        members: [],
        kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
        processes: [],
      },
      currentRuntimeRunIdByTeam: { 'my-team': 'run-1' },
    } as never);

    const state = useStore.getState();
    const fetchTeamsSpy = vi.spyOn(state, 'fetchTeams');
    const refreshTeamDataSpy = vi.spyOn(state, 'refreshTeamData');

    hoisted.onTeamChangeCb?.(
      {},
      { type: 'process', teamName: 'my-team', detail: 'processes.json' }
    );
    cleanup?.();
    cleanup = null;

    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchTeamsSpy).not.toHaveBeenCalled();
    expect(refreshTeamDataSpy).not.toHaveBeenCalled();
  });

  it('records unsafe process details as structural dry-run without changing refresh behavior', async () => {
    useStore.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: {
        teamName: 'my-team',
        config: { name: 'My Team', members: [], projectPath: '/repo' },
        tasks: [],
        members: [],
        kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
        processes: [],
      },
      currentRuntimeRunIdByTeam: { 'my-team': 'run-1' },
    } as never);

    const refreshTeamDataSpy = vi.spyOn(useStore.getState(), 'refreshTeamData');

    hoisted.onTeamChangeCb?.({}, { type: 'process', teamName: 'my-team', detail: 'cancelled' });

    await vi.advanceTimersByTimeAsync(800);
    expect(refreshTeamDataSpy).toHaveBeenCalledWith('my-team', { withDedup: true });

    const summary = summarizeTeamRefreshFanout('my-team');
    expect(summary.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: 'dry-run:process-lite:unsafe-process-detail',
          operation: 'wouldKeepStructuralProcess',
          phase: 'skipped',
        }),
      ])
    );
  });

  it('keeps hidden process events out of visible detail refresh while recording structural dry-run', async () => {
    useStore.setState({
      paneLayout: {
        focusedPaneId: 'p1',
        panes: [
          {
            id: 'p1',
            widthFraction: 1,
            tabs: [{ id: 't1', type: 'team', teamName: 'my-team', label: 'my-team' }],
            activeTabId: 't1',
          },
        ],
      },
      teamDataCacheByName: {
        'other-team': {
          teamName: 'other-team',
          config: { name: 'Other Team', members: [], projectPath: '/repo' },
          tasks: [],
          members: [],
          kanbanState: { teamName: 'other-team', reviewers: [], tasks: {} },
          processes: [],
        },
      },
      currentRuntimeRunIdByTeam: { 'other-team': 'run-1' },
    } as never);

    const refreshTeamDataSpy = vi.spyOn(useStore.getState(), 'refreshTeamData');

    hoisted.onTeamChangeCb?.(
      {},
      { type: 'process', teamName: 'other-team', detail: 'processes.json' }
    );

    await vi.advanceTimersByTimeAsync(800);
    expect(refreshTeamDataSpy).not.toHaveBeenCalledWith('other-team', { withDedup: true });

    const summary = summarizeTeamRefreshFanout('other-team');
    expect(summary.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: 'dry-run:process-lite:hidden-team',
          operation: 'wouldKeepStructuralProcess',
          phase: 'skipped',
        }),
      ])
    );
  });

  it('keeps task and config events on the existing global task refresh path', async () => {
    const fetchAllTasksSpy = vi.fn(async () => undefined);
    const invalidateTaskDetailTeamSource = vi.fn();
    useStore.setState({ fetchAllTasks: fetchAllTasksSpy, invalidateTaskDetailTeamSource });

    hoisted.onTeamChangeCb?.({}, { type: 'task', teamName: 'my-team' });
    expect(invalidateTaskDetailTeamSource).toHaveBeenCalledWith('local', 'my-team', undefined);
    invalidateTaskDetailTeamSource.mockClear();
    hoisted.onTeamChangeCb?.({}, { type: 'config', teamName: 'my-team' });
    expect(invalidateTaskDetailTeamSource).toHaveBeenCalledWith('local', 'my-team', undefined);
    hoisted.onTeamChangeCb?.(
      {},
      { type: 'config', teamName: 'my-team', management: committedChange('created') }
    );

    await vi.advanceTimersByTimeAsync(500);

    expect(fetchAllTasksSpy).toHaveBeenCalledExactlyOnceWith({ afterChange: true });

    const snapshot = getTeamRefreshFanoutSnapshotForTests(
      'my-team'
    ) as TeamRefreshFanoutSnapshot | null;
    expect(snapshot?.counts['team-change-listener:event:task:fetchAllTasks:scheduled']).toBe(1);
    expect(snapshot?.counts['team-change-listener:event:config:fetchAllTasks:coalesced']).toBe(2);
    expect(snapshot?.counts['team-change-listener:event:task:fetchAllTasks:executed']).toBe(1);
    expect(snapshot?.counts['team-change-listener:event:config:fetchAllTasks:executed']).toBe(1);
  });

  describe('Host message fallback poll', () => {
    const hostTeam = hostTeamSelectionKey('TEST-host-fallback');
    let feedCurrent: { mockRestore(): void } | null = null;
    const head = () => vi.mocked(useStore.getState().refreshTeamMessagesHead);
    const showTeam = (teamName: string): void => {
      useStore.setState({
        paneLayout: {
          focusedPaneId: 'p1',
          panes: [
            {
              id: 'p1',
              widthFraction: 1,
              tabs: [{ id: 't1', type: 'team', teamName, label: 'Team' }],
              activeTabId: 't1',
            },
          ],
        },
      } as never);
    };
    // Waits for one fallback poll so each case starts right after a poll tick.
    const alignToFallbackPoll = async (): Promise<void> => {
      head().mockClear();
      for (let step = 0; step < 10 && head().mock.calls.length === 0; step += 1)
        await vi.advanceTimersByTimeAsync(1_000);
      expect(head()).toHaveBeenCalled();
      head().mockClear();
    };
    // A conversation change refreshes the message head through the ordinary event path.
    const refreshFromFeed = async (teamName: string): Promise<void> => {
      hoisted.onTeamChangeCb?.(
        {},
        { type: 'inbox', teamName, detail: HOST_TEAM_CHANGE_DETAILS.conversation }
      );
      await vi.advanceTimersByTimeAsync(800);
      expect(head()).toHaveBeenCalledWith(teamName);
      head().mockClear();
    };
    afterEach(() => {
      feedCurrent?.mockRestore();
      feedCurrent = null;
    });

    it('skips only while the Host feed is healthy and has just refreshed the messages', async () => {
      showTeam(hostTeam);
      await alignToFallbackPoll();
      feedCurrent = vi.spyOn(hostTeamFeedHealth, 'isCurrent').mockReturnValue(true);
      await refreshFromFeed(hostTeam);
      await vi.advanceTimersByTimeAsync(9_200);
      expect(head()).not.toHaveBeenCalled();
      const counts = (getTeamRefreshFanoutSnapshotForTests(hostTeam) as TeamRefreshFanoutSnapshot)
        .counts;
      expect(
        counts[
          'pending-reply-fallback:pending-reply:fallback-poll:host-feed-current:fetchTeamMessageHead:coalesced'
        ]
      ).toBe(1);

      // Without a newer change-driven refresh the poll runs as before.
      await vi.advanceTimersByTimeAsync(10_000);
      expect(head()).toHaveBeenCalledWith(hostTeam);
    });

    it('keeps polling while the Host feed is unhealthy or stale, even after a fresh refresh', async () => {
      showTeam(hostTeam);
      await alignToFallbackPoll();
      feedCurrent = vi.spyOn(hostTeamFeedHealth, 'isCurrent').mockReturnValue(false);
      await refreshFromFeed(hostTeam);
      await vi.advanceTimersByTimeAsync(9_200);
      expect(head()).toHaveBeenCalledWith(hostTeam);
      expect(feedCurrent).toHaveBeenCalledWith(hostTeam, 10_000, expect.any(Number));
    });

    it('keeps polling when the change-driven refresh applied no message page', async () => {
      showTeam(hostTeam);
      await alignToFallbackPoll();
      feedCurrent = vi.spyOn(hostTeamFeedHealth, 'isCurrent').mockReturnValue(true);
      // A stale or superseded head read resolves without applying a page.
      head().mockResolvedValueOnce({ feedChanged: false, headChanged: false, feedRevision: null });
      await refreshFromFeed(hostTeam);
      await vi.advanceTimersByTimeAsync(9_200);
      expect(head()).toHaveBeenCalledWith(hostTeam);
    });

    it('keeps polling a local Team exactly as before', async () => {
      showTeam('local-team');
      await alignToFallbackPoll();
      feedCurrent = vi.spyOn(hostTeamFeedHealth, 'isCurrent').mockReturnValue(true);
      await refreshFromFeed('local-team');
      await vi.advanceTimersByTimeAsync(9_200);
      expect(head()).toHaveBeenCalledWith('local-team');
    });
  });

  describe('visible Host Team invalidations', () => {
    const hostTeam = hostTeamSelectionKey('TEST-host-A');
    const hostInvalidation = {
      type: 'config',
      teamName: hostTeam,
      detail: HOST_TEAM_CHANGE_DETAILS.product,
    };
    beforeEach(() => {
      // Initialization reads the list once; these cases count only change-driven reads.
      vi.mocked(useStore.getState().fetchTeams).mockClear();
    });
    const showHostTeam = (): void => {
      useStore.setState({
        paneLayout: {
          focusedPaneId: 'p1',
          panes: [
            {
              id: 'p1',
              widthFraction: 1,
              tabs: [{ id: 'h1', type: 'team', teamName: hostTeam, label: 'Host' }],
              activeTabId: 'h1',
            },
          ],
        },
      } as never);
    };

    it('keeps only the detail refresh and defers list and global task reconciliation', async () => {
      showHostTeam();
      const fetchAllTasks = vi.fn(async () => undefined);
      useStore.setState({ fetchAllTasks } as never);
      const { fetchTeams, refreshTeamData } = useStore.getState();

      for (let i = 0; i < 5; i++) {
        hoisted.onTeamChangeCb?.({}, hostInvalidation);
        await vi.advanceTimersByTimeAsync(2_000);
      }
      expect(refreshTeamData).toHaveBeenCalledWith(hostTeam, { withDedup: true });
      expect(fetchTeams).not.toHaveBeenCalled();
      expect(fetchAllTasks).not.toHaveBeenCalled();

      // Reconciliation is delayed, never dropped: one trailing read covers every queued change.
      await vi.advanceTimersByTimeAsync(2_000);
      expect(fetchTeams).toHaveBeenCalledTimes(1);
      expect(fetchAllTasks).toHaveBeenCalledExactlyOnceWith({ afterChange: true });
      const counts = (getTeamRefreshFanoutSnapshotForTests(hostTeam) as TeamRefreshFanoutSnapshot)
        .counts;
      const reason = 'event:config:host-reconcile';
      expect(counts[`team-change-listener:${reason}:fetchTeams:deferred`]).toBe(1);
      expect(counts[`team-change-listener:${reason}:fetchTeams:coalesced`]).toBe(4);
      expect(counts[`team-change-listener:${reason}:fetchTeams:executed`]).toBe(1);
      expect(counts[`team-change-listener:${reason}:fetchAllTasks:executed`]).toBe(1);
      expect(counts['team-change-listener:event:config:fetchTeams:scheduled']).toBeUndefined();
    });

    it('lets an ordinary change pull a deferred reconciliation forward', async () => {
      showHostTeam();
      const { fetchTeams } = useStore.getState();
      hoisted.onTeamChangeCb?.({}, hostInvalidation);
      await vi.advanceTimersByTimeAsync(1_000);
      hoisted.onTeamChangeCb?.({}, { type: 'config', teamName: 'legacy-team' });
      await vi.advanceTimersByTimeAsync(2_000);
      expect(fetchTeams).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(12_000);
      expect(fetchTeams).toHaveBeenCalledTimes(1);
    });

    it('pulls the global task read forward when the board has a task the list lacks', async () => {
      showHostTeam();
      const fetchAllTasks = vi.fn(async () => undefined);
      let boardTaskIds = ['1'];
      const refreshTeamData = vi.fn(async () => {
        useStore.setState({
          teamDataCacheByName: {
            [hostTeam]: {
              teamName: hostTeam,
              config: { name: 'Host', members: [] },
              tasks: boardTaskIds.map((id) => ({ id, status: 'pending' })),
              members: [],
              kanbanState: { teamName: hostTeam, reviewers: [], tasks: {} },
              processes: [],
            },
          },
        } as never);
      });
      useStore.setState({
        fetchAllTasks,
        refreshTeamData,
        // Task ids are per Team: another Team's task 2 does not list this board's task 2.
        globalTasks: [
          { id: '1', teamName: hostTeam, status: 'pending' },
          { id: '2', teamName: 'other-team', status: 'pending' },
        ],
      } as never);

      // Known tasks are projected by the detail refresh; the task read stays deferred.
      hoisted.onTeamChangeCb?.({}, hostInvalidation);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(refreshTeamData).toHaveBeenCalledTimes(1);
      expect(fetchAllTasks).not.toHaveBeenCalled();

      // A new task notifies at the ordinary cadence, not after the deferred reconciliation.
      boardTaskIds = ['1', '2'];
      hoisted.onTeamChangeCb?.({}, hostInvalidation);
      await vi.advanceTimersByTimeAsync(800 + GLOBAL_TASKS_REFRESH_THROTTLE_MS);
      expect(fetchAllTasks).toHaveBeenCalledExactlyOnceWith({ afterChange: true });
    });

    it('pulls the task read forward when a queued full read publishes after the listener returns', async () => {
      showHostTeam();
      const fetchAllTasks = vi.fn(async () => undefined);
      const board = {
        teamName: hostTeam,
        config: { name: 'Host', members: [] },
        tasks: [],
        members: [],
        kanbanState: { teamName: hostTeam, reviewers: [], tasks: {} },
        processes: [],
      };
      useStore.setState({
        fetchAllTasks,
        refreshTeamData: vi.fn(async () => undefined),
        teamDataCacheByName: { [hostTeam]: board },
      } as never);

      hoisted.onTeamChangeCb?.({}, hostInvalidation);
      await vi.advanceTimersByTimeAsync(800);
      hoisted.onTeamChangeCb?.({}, hostInvalidation);
      await vi.advanceTimersByTimeAsync(800);
      expect(fetchAllTasks).not.toHaveBeenCalled();

      // Both listeners have returned; the trailing full read now publishes its fresh task.
      useStore.setState({
        teamDataCacheByName: { [hostTeam]: { ...board, tasks: [{ id: '2', status: 'pending' }] } },
      } as never);
      await vi.advanceTimersByTimeAsync(GLOBAL_TASKS_REFRESH_THROTTLE_MS - 1);
      expect(fetchAllTasks).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchAllTasks).toHaveBeenCalledExactlyOnceWith({ afterChange: true });
    });

    it('pulls the task read forward for a board accepted before the Host change', async () => {
      showHostTeam();
      const fetchAllTasks = vi.fn(() => Promise.resolve(undefined));
      useStore.setState({
        fetchAllTasks,
        // The change's own refresh keeps the same snapshot, so no later acceptance follows.
        refreshTeamData: vi.fn(() => Promise.resolve(undefined)),
        globalTasks: [],
        teamDataCacheByName: {
          [hostTeam]: {
            teamName: hostTeam,
            config: { name: 'Host', members: [] },
            tasks: [{ id: 'TEST-earlier', status: 'pending' }],
            members: [],
            kanbanState: { teamName: hostTeam, reviewers: [], tasks: {} },
            processes: [],
          },
        },
      } as never);

      hoisted.onTeamChangeCb?.({}, hostInvalidation);
      await vi.advanceTimersByTimeAsync(GLOBAL_TASKS_REFRESH_THROTTLE_MS - 1);
      expect(fetchAllTasks).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchAllTasks).toHaveBeenCalledExactlyOnceWith({ afterChange: true });
    });

    it('keeps the ordinary list refresh for a hidden Host Team', async () => {
      const { fetchTeams } = useStore.getState();
      hoisted.onTeamChangeCb?.({}, hostInvalidation);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(fetchTeams).toHaveBeenCalledTimes(1);
    });

    it('projects the completed detail read onto the listed summary', async () => {
      showHostTeam();
      const summary = {
        teamName: hostTeam,
        displayName: 'Before',
        description: '',
        memberCount: 1,
        taskCount: 0,
        lastActivity: null,
      };
      const refreshTeamData = vi.fn(async () => {
        useStore.setState({
          teamDataCacheByName: {
            [hostTeam]: {
              teamName: hostTeam,
              config: { name: 'After', description: 'Saved', color: 'blue', members: [] },
              tasks: [
                { id: '1', status: 'pending' },
                { id: '2', status: 'deleted' },
                { id: '3', status: 'completed' },
              ],
              members: [],
              kanbanState: { teamName: hostTeam, reviewers: [], tasks: {} },
              processes: [],
            },
          },
        } as never);
      });
      useStore.setState({
        refreshTeamData,
        teams: [summary],
        teamByName: { [hostTeam]: summary },
        teamBySessionId: { 'TEST-session': summary },
      } as never);

      hoisted.onTeamChangeCb?.({}, hostInvalidation);
      await vi.advanceTimersByTimeAsync(800);

      const state = useStore.getState();
      expect(state.teams[0]).toMatchObject({
        displayName: 'After',
        description: 'Saved',
        color: 'blue',
        taskCount: 2,
        memberCount: 1,
      });
      expect(state.teamByName[hostTeam]).toBe(state.teams[0]);
      expect(state.teamBySessionId['TEST-session']).toBe(state.teams[0]);
      expect(state.fetchTeams).not.toHaveBeenCalled();
    });

    it('keeps the listed summary when the refresh accepts no new snapshot', async () => {
      showHostTeam();
      const summary = {
        teamName: hostTeam,
        displayName: 'Listed',
        description: '',
        memberCount: 1,
        taskCount: 0,
        lastActivity: null,
      };
      useStore.setState({
        // Queued behind a thin read, failed or stale: the refresh resolves without a snapshot.
        refreshTeamData: vi.fn(async () => undefined),
        teams: [summary],
        teamByName: { [hostTeam]: summary },
        teamBySessionId: {},
        teamDataCacheByName: {
          [hostTeam]: {
            teamName: hostTeam,
            config: { name: 'Older', members: [] },
            tasks: [],
            members: [],
            kanbanState: { teamName: hostTeam, reviewers: [], tasks: {} },
            processes: [],
          },
        },
      } as never);

      hoisted.onTeamChangeCb?.({}, hostInvalidation);
      await vi.advanceTimersByTimeAsync(800);
      expect(useStore.getState().teams[0]).toBe(summary);
    });

    it('reconciles a Host change that joins the detail refresh an inbox event scheduled', async () => {
      showHostTeam();
      const fetchAllTasks = vi.fn(async () => undefined);
      const summary = {
        teamName: hostTeam,
        displayName: 'Before',
        description: '',
        memberCount: 1,
        taskCount: 0,
        lastActivity: null,
      };
      const refreshTeamData = vi.fn(async () => {
        useStore.setState({
          teamDataCacheByName: {
            [hostTeam]: {
              teamName: hostTeam,
              config: { name: 'After', members: [] },
              tasks: [{ id: 'TEST-new', status: 'pending' }],
              members: [],
              kanbanState: { teamName: hostTeam, reviewers: [], tasks: {} },
              processes: [],
            },
          },
        } as never);
      });
      useStore.setState({
        fetchAllTasks,
        refreshTeamData,
        teams: [summary],
        teamByName: { [hostTeam]: summary },
        teamBySessionId: {},
      } as never);

      // A conversation change schedules the structural detail refresh first.
      hoisted.onTeamChangeCb?.(
        {},
        { type: 'inbox', teamName: hostTeam, detail: HOST_TEAM_CHANGE_DETAILS.conversation }
      );
      await vi.advanceTimersByTimeAsync(100);
      // The product change defers the aggregate reads and joins that pending refresh.
      hoisted.onTeamChangeCb?.({}, hostInvalidation);
      await vi.advanceTimersByTimeAsync(700);
      expect(refreshTeamData).toHaveBeenCalledTimes(1);
      expect(useStore.getState().teams[0]).toMatchObject({ displayName: 'After', taskCount: 1 });
      await vi.advanceTimersByTimeAsync(GLOBAL_TASKS_REFRESH_THROTTLE_MS);
      expect(fetchAllTasks).toHaveBeenCalledExactlyOnceWith({ afterChange: true });
      expect(useStore.getState().fetchTeams).not.toHaveBeenCalled();
    });
  });

  it('slows global task refreshes during active provisioning', async () => {
    const fetchAllTasksSpy = vi.fn(async () => undefined);
    useStore.setState({
      fetchAllTasks: fetchAllTasksSpy,
      currentProvisioningRunIdByTeam: { 'my-team': 'run-1' },
      provisioningRuns: {
        'run-1': {
          runId: 'run-1',
          teamName: 'my-team',
          state: 'spawning',
          message: 'Spawning',
          startedAt: '2026-05-03T00:00:00.000Z',
          updatedAt: '2026-05-03T00:00:00.000Z',
        },
      },
    } as never);

    await vi.advanceTimersByTimeAsync(5000);
    fetchAllTasksSpy.mockClear();

    hoisted.onTeamChangeCb?.({}, { type: 'task', teamName: 'my-team' });

    await vi.advanceTimersByTimeAsync(4999);
    expect(fetchAllTasksSpy).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(fetchAllTasksSpy).toHaveBeenCalledTimes(1);
  });

  it('lead-message refreshes message head only, not team list, tasks, or structural detail', async () => {
    const state = useStore.getState();
    const fetchTeamsSpy = vi.spyOn(state, 'fetchTeams');
    const refreshTeamDataSpy = vi.spyOn(state, 'refreshTeamData');
    const refreshTeamMessagesHeadSpy = vi.spyOn(state, 'refreshTeamMessagesHead');
    const refreshMemberActivityMetaSpy = vi.spyOn(state, 'refreshMemberActivityMeta');

    // Emit a lead-message event
    hoisted.onTeamChangeCb?.({}, { type: 'lead-message', teamName: 'my-team' });

    // Should NOT trigger fetchTeams
    await vi.advanceTimersByTimeAsync(2100);
    expect(fetchTeamsSpy).not.toHaveBeenCalled();

    expect(refreshTeamDataSpy).not.toHaveBeenCalled();
    expect(refreshTeamMessagesHeadSpy).toHaveBeenCalledTimes(1);
    expect(refreshTeamMessagesHeadSpy).toHaveBeenCalledWith('my-team');
    expect(refreshMemberActivityMetaSpy).toHaveBeenCalledTimes(1);
    expect(refreshMemberActivityMetaSpy).toHaveBeenCalledWith('my-team');
  });

  it('lead-message refreshes visible graph tabs even when the team is not selected', async () => {
    useStore.setState({
      selectedTeamName: 'other-team',
      selectedTeamData: {
        teamName: 'other-team',
        config: { name: 'Other Team', members: [], projectPath: '/repo' },
        tasks: [],
        members: [],
        kanbanState: { teamName: 'other-team', reviewers: [], tasks: {} },
        processes: [],
      },
      paneLayout: {
        focusedPaneId: 'p1',
        panes: [
          {
            id: 'p1',
            widthFraction: 1,
            tabs: [{ id: 'g1', type: 'graph', teamName: 'my-team', label: 'My Team Graph' }],
            activeTabId: 'g1',
          },
        ],
      },
    } as never);

    const refreshTeamDataSpy = vi.spyOn(useStore.getState(), 'refreshTeamData');
    const refreshTeamMessagesHeadSpy = vi.spyOn(useStore.getState(), 'refreshTeamMessagesHead');

    hoisted.onTeamChangeCb?.({}, { type: 'lead-message', teamName: 'my-team' });

    await vi.advanceTimersByTimeAsync(800);
    expect(refreshTeamDataSpy).not.toHaveBeenCalled();
    expect(refreshTeamMessagesHeadSpy).toHaveBeenCalledWith('my-team');
  });

  it('lead-message refreshes hidden teams with an active pending-reply wait state', async () => {
    useStore.getState().syncTeamPendingReplyRefresh('other-team', 'tab-hidden', true, 60_000);
    useStore.setState({
      paneLayout: {
        focusedPaneId: 'p1',
        panes: [
          {
            id: 'p1',
            widthFraction: 1,
            tabs: [{ id: 't1', type: 'team', teamName: 'my-team', label: 'my-team' }],
            activeTabId: 't1',
          },
        ],
      },
    } as never);

    const refreshTeamDataSpy = vi.spyOn(useStore.getState(), 'refreshTeamData');
    const refreshTeamMessagesHeadSpy = vi.spyOn(useStore.getState(), 'refreshTeamMessagesHead');
    const refreshMemberActivityMetaSpy = vi.spyOn(useStore.getState(), 'refreshMemberActivityMeta');

    hoisted.onTeamChangeCb?.({}, { type: 'lead-message', teamName: 'other-team' });

    await vi.advanceTimersByTimeAsync(800);
    expect(refreshTeamDataSpy).not.toHaveBeenCalled();
    expect(refreshTeamMessagesHeadSpy).toHaveBeenCalledWith('other-team');
    expect(refreshMemberActivityMetaSpy).toHaveBeenCalledWith('other-team');
  });

  it('lead-message does not refresh hidden inactive teams without pending replies', async () => {
    useStore.setState({
      paneLayout: {
        focusedPaneId: 'p1',
        panes: [
          {
            id: 'p1',
            widthFraction: 1,
            tabs: [{ id: 't1', type: 'team', teamName: 'my-team', label: 'my-team' }],
            activeTabId: 't1',
          },
        ],
      },
    } as never);

    const refreshTeamMessagesHeadSpy = vi.spyOn(useStore.getState(), 'refreshTeamMessagesHead');
    const refreshMemberActivityMetaSpy = vi.spyOn(useStore.getState(), 'refreshMemberActivityMeta');

    hoisted.onTeamChangeCb?.({}, { type: 'lead-message', teamName: 'other-team' });

    await vi.advanceTimersByTimeAsync(800);
    expect(refreshTeamMessagesHeadSpy).not.toHaveBeenCalledWith('other-team');
    expect(refreshMemberActivityMetaSpy).not.toHaveBeenCalledWith('other-team');
  });

  it('member-spawn refreshes spawn statuses without forcing structural refresh', async () => {
    const fetchMemberSpawnStatusesSpy = vi.spyOn(useStore.getState(), 'fetchMemberSpawnStatuses');
    const refreshTeamDataSpy = vi.spyOn(useStore.getState(), 'refreshTeamData');

    hoisted.onTeamChangeCb?.({}, { type: 'member-spawn', teamName: 'my-team' });

    await vi.advanceTimersByTimeAsync(500);
    expect(fetchMemberSpawnStatusesSpy).toHaveBeenCalledWith('my-team');
    expect(refreshTeamDataSpy).not.toHaveBeenCalled();
  });

  it('inbox/config/process do not refresh member spawn statuses by default', async () => {
    const fetchMemberSpawnStatusesSpy = vi.spyOn(useStore.getState(), 'fetchMemberSpawnStatuses');

    hoisted.onTeamChangeCb?.({}, { type: 'inbox', teamName: 'my-team' });
    hoisted.onTeamChangeCb?.({}, { type: 'config', teamName: 'my-team' });
    hoisted.onTeamChangeCb?.({}, { type: 'process', teamName: 'my-team' });

    await vi.advanceTimersByTimeAsync(800);
    expect(fetchMemberSpawnStatusesSpy).not.toHaveBeenCalled();
  });

  it('lead-message does not call fetchAllTasks', async () => {
    const fetchAllTasksSpy = vi.fn(async () => undefined);
    useStore.setState({ fetchAllTasks: fetchAllTasksSpy } as never);

    hoisted.onTeamChangeCb?.({}, { type: 'lead-message', teamName: 'my-team' });

    await vi.advanceTimersByTimeAsync(2100);
    expect(fetchAllTasksSpy).not.toHaveBeenCalled();
  });

  it('fallback polling refreshes hidden teams with an active pending-reply wait state', async () => {
    useStore.getState().syncTeamPendingReplyRefresh('other-team', 'tab-hidden', true, 60_000);
    const refreshTeamMessagesHeadSpy = vi.spyOn(useStore.getState(), 'refreshTeamMessagesHead');
    const refreshMemberActivityMetaSpy = vi.spyOn(useStore.getState(), 'refreshMemberActivityMeta');

    await vi.advanceTimersByTimeAsync(10_000);

    expect(refreshTeamMessagesHeadSpy).toHaveBeenCalledWith('other-team');
    expect(refreshMemberActivityMetaSpy).toHaveBeenCalledWith('other-team');
  });

  it('log-source-change refreshes only task change presence', async () => {
    useStore.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: {
        teamName: 'my-team',
        config: { name: 'My Team', members: [], projectPath: '/repo' },
        tasks: [],
        members: [],
        kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
        processes: [],
      },
    } as never);

    const state = useStore.getState();
    const fetchTeamsSpy = vi.spyOn(state, 'fetchTeams');
    const refreshTeamDataSpy = vi.spyOn(state, 'refreshTeamData');
    const refreshTeamChangePresenceSpy = vi.spyOn(state, 'refreshTeamChangePresence');

    hoisted.onTeamChangeCb?.({}, { type: 'log-source-change', teamName: 'my-team' });

    await vi.advanceTimersByTimeAsync(399);
    expect(refreshTeamChangePresenceSpy).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(refreshTeamChangePresenceSpy).toHaveBeenCalledTimes(1);
    expect(refreshTeamChangePresenceSpy).toHaveBeenCalledWith('my-team');
    expect(refreshTeamDataSpy).not.toHaveBeenCalled();
    expect(fetchTeamsSpy).not.toHaveBeenCalled();
  });

  it('log-source-change refreshes visible graph tab change presence for non-selected teams', async () => {
    useStore.setState({
      selectedTeamName: 'other-team',
      selectedTeamData: {
        teamName: 'other-team',
        config: { name: 'Other Team', members: [], projectPath: '/repo' },
        tasks: [],
        members: [],
        kanbanState: { teamName: 'other-team', reviewers: [], tasks: {} },
        processes: [],
      },
      teamDataCacheByName: {
        'my-team': {
          teamName: 'my-team',
          config: { name: 'My Team', members: [], projectPath: '/repo' },
          tasks: [],
          members: [],
          kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
          processes: [],
        },
      },
      paneLayout: {
        focusedPaneId: 'p1',
        panes: [
          {
            id: 'p1',
            widthFraction: 1,
            tabs: [{ id: 'g1', type: 'graph', teamName: 'my-team', label: 'My Team Graph' }],
            activeTabId: 'g1',
          },
        ],
      },
    } as never);

    const refreshTeamChangePresenceSpy = vi.spyOn(useStore.getState(), 'refreshTeamChangePresence');

    hoisted.onTeamChangeCb?.({}, { type: 'log-source-change', teamName: 'my-team' });

    await vi.advanceTimersByTimeAsync(400);
    expect(refreshTeamChangePresenceSpy).toHaveBeenCalledWith('my-team');
  });

  it('keeps background polling disabled for unknown in-progress tasks', async () => {
    const invalidateTaskChangePresence = vi.fn();
    const checkTaskHasChanges = vi.fn(async () => undefined);

    useStore.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: {
        teamName: 'my-team',
        config: { name: 'My Team', members: [], projectPath: '/repo' },
        tasks: [
          {
            id: 'task-1',
            owner: 'alice',
            status: 'in_progress',
            createdAt: '2026-03-01T10:00:00.000Z',
            updatedAt: '2026-03-01T10:00:00.000Z',
            workIntervals: [{ startedAt: '2026-03-01T10:00:00.000Z' }],
            historyEvents: [],
            reviewState: 'none',
            changePresence: 'unknown',
          },
          {
            id: 'task-2',
            owner: 'alice',
            status: 'in_progress',
            createdAt: '2026-03-01T10:00:00.000Z',
            updatedAt: '2026-03-01T10:00:00.000Z',
            workIntervals: [{ startedAt: '2026-03-01T10:00:00.000Z' }],
            historyEvents: [],
            reviewState: 'none',
            changePresence: 'unknown',
          },
        ],
        members: [],
        kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
        processes: [],
      },
      invalidateTaskChangePresence,
      checkTaskHasChanges,
    } as never);

    await vi.advanceTimersByTimeAsync(20_000);
    expect(checkTaskHasChanges).not.toHaveBeenCalled();
  });

  it('keeps background polling disabled for visible non-selected graph teams', async () => {
    const invalidateTaskChangePresence = vi.fn();
    const checkTaskHasChanges = vi.fn(async () => undefined);

    useStore.setState({
      selectedTeamName: 'other-team',
      selectedTeamData: {
        teamName: 'other-team',
        config: { name: 'Other Team', members: [], projectPath: '/repo' },
        tasks: [],
        members: [],
        kanbanState: { teamName: 'other-team', reviewers: [], tasks: {} },
        processes: [],
      },
      teamDataCacheByName: {
        'my-team': {
          teamName: 'my-team',
          config: { name: 'My Team', members: [], projectPath: '/repo' },
          tasks: [
            {
              id: 'task-1',
              owner: 'alice',
              status: 'in_progress',
              createdAt: '2026-03-01T10:00:00.000Z',
              updatedAt: '2026-03-01T10:00:00.000Z',
              workIntervals: [{ startedAt: '2026-03-01T10:00:00.000Z' }],
              historyEvents: [],
              reviewState: 'none',
              changePresence: 'unknown',
            },
            {
              id: 'task-2',
              owner: 'alice',
              status: 'in_progress',
              createdAt: '2026-03-01T10:00:00.000Z',
              updatedAt: '2026-03-01T10:00:00.000Z',
              workIntervals: [{ startedAt: '2026-03-01T10:00:00.000Z' }],
              historyEvents: [],
              reviewState: 'none',
              changePresence: 'unknown',
            },
          ],
          members: [],
          kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
          processes: [],
        },
      },
      paneLayout: {
        focusedPaneId: 'p1',
        panes: [
          {
            id: 'p1',
            widthFraction: 1,
            tabs: [{ id: 'g1', type: 'graph', teamName: 'my-team', label: 'My Team Graph' }],
            activeTabId: 'g1',
          },
        ],
      },
      invalidateTaskChangePresence,
      checkTaskHasChanges,
    } as never);

    await vi.advanceTimersByTimeAsync(20_000);
    expect(checkTaskHasChanges).not.toHaveBeenCalled();
  });

  it('per-team throttling: busy team does not block another visible team', async () => {
    // Add a second visible team tab
    useStore.setState({
      paneLayout: {
        focusedPaneId: 'p1',
        panes: [
          {
            id: 'p1',
            widthFraction: 0.5,
            tabs: [{ id: 't1', type: 'team', teamName: 'my-team', label: 'my-team' }],
            activeTabId: 't1',
          },
          {
            id: 'p2',
            widthFraction: 0.5,
            tabs: [{ id: 't2', type: 'team', teamName: 'other-team', label: 'other-team' }],
            activeTabId: 't2',
          },
        ],
      },
    } as never);

    const state = useStore.getState();
    const refreshTeamDataSpy = vi.spyOn(state, 'refreshTeamData');
    const refreshTeamMessagesHeadSpy = vi.spyOn(state, 'refreshTeamMessagesHead');

    // Fire rapid events for my-team (throttled)
    hoisted.onTeamChangeCb?.({}, { type: 'lead-message', teamName: 'my-team' });
    hoisted.onTeamChangeCb?.({}, { type: 'lead-message', teamName: 'my-team' });

    // Fire event for other-team — should NOT be blocked by my-team's throttle
    hoisted.onTeamChangeCb?.({}, { type: 'lead-message', teamName: 'other-team' });

    await vi.advanceTimersByTimeAsync(800);

    // Both teams should get exactly 1 refresh each
    expect(refreshTeamDataSpy).not.toHaveBeenCalled();
    expect(refreshTeamMessagesHeadSpy).toHaveBeenCalledTimes(2);
    expect(refreshTeamMessagesHeadSpy).toHaveBeenCalledWith('my-team');
    expect(refreshTeamMessagesHeadSpy).toHaveBeenCalledWith('other-team');
  });

  it('keeps auto change presence tracking disabled even after selected team data is hydrated', async () => {
    const setChangePresenceTrackingSpy = vi.mocked(api.teams.setChangePresenceTracking);
    setChangePresenceTrackingSpy.mockClear();

    expect(setChangePresenceTrackingSpy).not.toHaveBeenCalled();

    useStore.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: {
        teamName: 'my-team',
        config: { name: 'My Team', members: [], projectPath: '/repo' },
        tasks: [],
        members: [],
        kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
        processes: [],
      },
    } as never);

    await Promise.resolve();

    expect(setChangePresenceTrackingSpy).not.toHaveBeenCalled();

    useStore.setState({
      selectedTeamName: 'other-team',
      selectedTeamData: null,
      paneLayout: {
        focusedPaneId: 'p1',
        panes: [
          {
            id: 'p1',
            widthFraction: 1,
            tabs: [{ id: 't2', type: 'team', teamName: 'other-team', label: 'other-team' }],
            activeTabId: 't2',
          },
        ],
      },
    } as never);

    await Promise.resolve();

    expect(setChangePresenceTrackingSpy).not.toHaveBeenCalled();
  });

  it('tracks visible team tabs for tool activity and disables tracking when tab disappears', async () => {
    const setToolActivityTrackingSpy = vi.mocked(api.teams.setToolActivityTracking);
    setToolActivityTrackingSpy.mockClear();

    cleanup?.();
    cleanup = initializeNotificationListeners();
    await vi.advanceTimersByTimeAsync(0);

    expect(setToolActivityTrackingSpy).toHaveBeenCalledWith('my-team', true);

    useStore.setState({
      paneLayout: {
        focusedPaneId: 'p1',
        panes: [{ id: 'p1', widthFraction: 1, tabs: [], activeTabId: null }],
      },
    } as never);

    await vi.advanceTimersByTimeAsync(0);

    expect(setToolActivityTrackingSpy).toHaveBeenCalledWith('my-team', false);
  });

  it('tracks visible graph tabs for tool activity and disables tracking when graph tab disappears', async () => {
    const setToolActivityTrackingSpy = vi.mocked(api.teams.setToolActivityTracking);
    setToolActivityTrackingSpy.mockClear();

    useStore.setState({
      paneLayout: {
        focusedPaneId: 'p1',
        panes: [
          {
            id: 'p1',
            widthFraction: 1,
            tabs: [{ id: 'g1', type: 'graph', teamName: 'my-team', label: 'My Team Graph' }],
            activeTabId: 'g1',
          },
        ],
      },
    } as never);

    cleanup?.();
    cleanup = initializeNotificationListeners();
    await vi.advanceTimersByTimeAsync(0);

    expect(setToolActivityTrackingSpy).toHaveBeenCalledWith('my-team', true);

    useStore.setState({
      paneLayout: {
        focusedPaneId: 'p1',
        panes: [{ id: 'p1', widthFraction: 1, tabs: [], activeTabId: null }],
      },
    } as never);

    await vi.advanceTimersByTimeAsync(0);
    expect(setToolActivityTrackingSpy).toHaveBeenCalledWith('my-team', false);
  });

  it('tracks visible team tabs for task log activity and disables tracking when tab disappears', async () => {
    const setTaskLogStreamTrackingSpy = vi.mocked(api.teams.setTaskLogStreamTracking);
    setTaskLogStreamTrackingSpy.mockClear();

    cleanup?.();
    cleanup = initializeNotificationListeners();
    await vi.advanceTimersByTimeAsync(0);

    expect(setTaskLogStreamTrackingSpy).toHaveBeenCalledWith('my-team', true);

    useStore.setState({
      paneLayout: {
        focusedPaneId: 'p1',
        panes: [{ id: 'p1', widthFraction: 1, tabs: [], activeTabId: null }],
      },
    } as never);

    await vi.advanceTimersByTimeAsync(0);

    expect(setTaskLogStreamTrackingSpy).toHaveBeenCalledWith('my-team', false);
  });

  it('pulses task log activity only for real log signals and clears it after inactivity', async () => {
    hoisted.onTeamChangeCb?.(
      {},
      {
        type: 'task-log-change',
        teamName: 'my-team',
        taskId: 'task-change-only',
        taskSignalKind: 'change',
      }
    );

    expect(useStore.getState().activeTaskLogActivityByTeam['my-team']).toBeUndefined();

    useStore.setState({ currentRuntimeRunIdByTeam: { 'my-team': 'run-current' } } as never);
    hoisted.onTeamChangeCb?.(
      {},
      {
        type: 'task-log-change',
        teamName: 'my-team',
        runId: 'run-old',
        taskId: 'task-stale',
        taskSignalKind: 'log',
      }
    );

    expect(useStore.getState().activeTaskLogActivityByTeam['my-team']).toBeUndefined();

    hoisted.onTeamChangeCb?.(
      {},
      {
        type: 'task-log-change',
        teamName: 'my-team',
        runId: 'run-current',
        taskId: 'task-live',
        taskSignalKind: 'log',
      }
    );

    expect(useStore.getState().activeTaskLogActivityByTeam['my-team']).toEqual({
      'task-live': true,
    });

    await vi.advanceTimersByTimeAsync(3499);
    expect(useStore.getState().activeTaskLogActivityByTeam['my-team']).toEqual({
      'task-live': true,
    });

    await vi.advanceTimersByTimeAsync(1);
    expect(useStore.getState().activeTaskLogActivityByTeam['my-team']).toBeUndefined();
  });

  it('pulses visible task log activity without refreshing team data for explicit log signals', async () => {
    const state = useStore.getState();
    const refreshTeamDataSpy = vi.spyOn(state, 'refreshTeamData');

    hoisted.onTeamChangeCb?.(
      {},
      {
        type: 'task-log-change',
        teamName: 'my-team',
        taskId: 'task-live',
        taskSignalKind: 'log',
      }
    );

    expect(refreshTeamDataSpy).not.toHaveBeenCalled();
    expect(useStore.getState().activeTaskLogActivityByTeam['my-team']).toEqual({
      'task-live': true,
    });

    await vi.advanceTimersByTimeAsync(800);

    expect(refreshTeamDataSpy).not.toHaveBeenCalled();
  });

  it('refreshes visible team data for task change freshness without pulsing live log activity', async () => {
    const state = useStore.getState();
    const refreshTeamDataSpy = vi.spyOn(state, 'refreshTeamData');

    hoisted.onTeamChangeCb?.(
      {},
      {
        type: 'task-log-change',
        teamName: 'my-team',
        taskId: 'task-completed',
        taskSignalKind: 'change',
      }
    );

    expect(useStore.getState().activeTaskLogActivityByTeam['my-team']).toBeUndefined();

    await vi.advanceTimersByTimeAsync(800);

    expect(refreshTeamDataSpy).toHaveBeenCalledTimes(1);
    expect(refreshTeamDataSpy).toHaveBeenCalledWith('my-team', { withDedup: true });
  });

  it('keeps the bounded team data refresh for legacy task log change events', async () => {
    const state = useStore.getState();
    const refreshTeamDataSpy = vi.spyOn(state, 'refreshTeamData');

    hoisted.onTeamChangeCb?.(
      {},
      {
        type: 'task-log-change',
        teamName: 'my-team',
        taskId: 'task-live',
        detail: 'opencode-runtime-task-event:start',
      }
    );

    expect(useStore.getState().activeTaskLogActivityByTeam['my-team']).toEqual({
      'task-live': true,
    });

    await vi.advanceTimersByTimeAsync(800);

    expect(refreshTeamDataSpy).toHaveBeenCalledTimes(1);
    expect(refreshTeamDataSpy).toHaveBeenCalledWith('my-team', { withDedup: true });
  });

  it('skips the bounded task log refresh if the team is hidden before execution', async () => {
    const state = useStore.getState();
    const refreshTeamDataSpy = vi.spyOn(state, 'refreshTeamData');

    hoisted.onTeamChangeCb?.(
      {},
      {
        type: 'task-log-change',
        teamName: 'my-team',
        taskId: 'task-live',
        taskSignalKind: 'log',
      }
    );

    useStore.setState({
      paneLayout: {
        focusedPaneId: 'p1',
        panes: [{ id: 'p1', widthFraction: 1, tabs: [], activeTabId: null }],
      },
    } as never);

    await vi.advanceTimersByTimeAsync(800);

    expect(refreshTeamDataSpy).not.toHaveBeenCalled();
  });

  it('extends task log activity pulse on repeated log signals and ignores hidden teams', async () => {
    const state = useStore.getState();
    const refreshTeamDataSpy = vi.spyOn(state, 'refreshTeamData');
    const activitySnapshots: Array<Record<string, true> | undefined> = [];
    const unsubscribeActivitySnapshots = useStore.subscribe((nextState, prevState) => {
      if (nextState.activeTaskLogActivityByTeam !== prevState.activeTaskLogActivityByTeam) {
        activitySnapshots.push(nextState.activeTaskLogActivityByTeam['my-team']);
      }
    });

    hoisted.onTeamChangeCb?.(
      {},
      {
        type: 'task-log-change',
        teamName: 'my-team',
        taskId: 'task-live',
        taskSignalKind: 'log',
      }
    );

    expect(activitySnapshots).toEqual([{ 'task-live': true }]);

    await vi.advanceTimersByTimeAsync(2000);
    expect(refreshTeamDataSpy).not.toHaveBeenCalled();

    hoisted.onTeamChangeCb?.(
      {},
      {
        type: 'task-log-change',
        teamName: 'my-team',
        taskId: 'task-live',
        taskSignalKind: 'log',
      }
    );

    expect(activitySnapshots).toEqual([{ 'task-live': true }]);

    await vi.advanceTimersByTimeAsync(3499);
    expect(refreshTeamDataSpy).not.toHaveBeenCalled();
    expect(useStore.getState().activeTaskLogActivityByTeam['my-team']).toEqual({
      'task-live': true,
    });

    await vi.advanceTimersByTimeAsync(1);
    expect(useStore.getState().activeTaskLogActivityByTeam['my-team']).toBeUndefined();
    expect(activitySnapshots).toEqual([{ 'task-live': true }, undefined]);

    useStore.setState({
      paneLayout: {
        focusedPaneId: 'p1',
        panes: [{ id: 'p1', widthFraction: 1, tabs: [], activeTabId: null }],
      },
    } as never);

    hoisted.onTeamChangeCb?.(
      {},
      {
        type: 'task-log-change',
        teamName: 'my-team',
        taskId: 'task-hidden',
        taskSignalKind: 'log',
      }
    );

    expect(useStore.getState().activeTaskLogActivityByTeam['my-team']).toBeUndefined();

    await vi.advanceTimersByTimeAsync(800);
    expect(refreshTeamDataSpy).not.toHaveBeenCalled();
    unsubscribeActivitySnapshots();
  });

  it('applies targeted tool resets without clearing sibling tools', async () => {
    useStore.setState({
      activeToolsByTeam: {
        'my-team': {
          alice: {
            'tool-a': {
              memberName: 'alice',
              toolUseId: 'tool-a',
              toolName: 'Read',
              startedAt: '2026-03-28T10:00:00.000Z',
              state: 'running',
              source: 'runtime',
            },
            'tool-b': {
              memberName: 'alice',
              toolUseId: 'tool-b',
              toolName: 'Bash',
              startedAt: '2026-03-28T10:00:01.000Z',
              state: 'running',
              source: 'runtime',
            },
          },
        },
      },
    } as never);

    hoisted.onTeamChangeCb?.(
      {},
      {
        type: 'tool-activity',
        teamName: 'my-team',
        detail: JSON.stringify({
          action: 'reset',
          memberName: 'alice',
          toolUseIds: ['tool-a'],
        }),
      }
    );

    expect(useStore.getState().activeToolsByTeam['my-team']?.alice?.['tool-a']).toBeUndefined();
    expect(useStore.getState().activeToolsByTeam['my-team']?.alice?.['tool-b']).toBeDefined();
  });

  const committedChange = (
    kind: TeamManagementCommittedChange['kind'],
    operationId = 'op-1'
  ): TeamManagementCommittedChange => ({
    operationId,
    kind,
    committedAt: '2026-10-08T12:00:00.000Z',
    changedFields: kind === 'trashed' ? ['deletedAt'] : ['description'],
    context: {
      appInstanceId: 'test-app',
      dataRootFingerprint: 'test-root',
      connectionGeneration: 1,
    },
  });

  // RED if an in-flight initial list drops the event refresh or erases a pending new team.
  it('keeps an event-before-list notice and follows initial fetch with a fresh canonical list', async () => {
    const team = {
      teamName: 'new-test-team',
      displayName: 'New test team',
      members: [],
      projectPath: '/sandbox/test',
    } as never;
    let release!: (teams: never[]) => void;
    const first = new Promise<never[]>((resolve) => {
      release = resolve;
    });
    const list = vi.mocked(api.teams.list);
    list.mockReset();
    list.mockImplementationOnce(() => first).mockResolvedValueOnce([team]);
    useStore.setState({ fetchTeams: actualFetchTeams, teams: [], teamsLoading: false });
    const loading = actualFetchTeams();
    hoisted.onTeamChangeCb?.(
      {},
      { type: 'config', teamName: 'new-test-team', management: committedChange('created') }
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(useStore.getState().teamManagementNoticeByTeam['new-test-team']?.kind).toBe('created');
    expect(useStore.getState().teams).toEqual([]);
    release([]);
    await loading;
    expect(list).toHaveBeenCalledTimes(2);
    expect(useStore.getState().teams).toEqual([team]);
    expect(useStore.getState().teamManagementNoticeByTeam['new-test-team']?.kind).toBe('created');
    list.mockResolvedValue([]);
  });

  // RED if duplicate/older signals overwrite committed facts or repeat refreshes.
  it('deduplicates committed operations and rejects older notices', async () => {
    const state = useStore.getState();
    vi.mocked(state.fetchTeams).mockClear();
    const change = committedChange('edited');
    for (const management of [
      change,
      change,
      { ...change, operationId: 'old-op', committedAt: '2026-10-07T12:00:00.000Z' },
    ])
      hoisted.onTeamChangeCb?.({}, { type: 'config', teamName: 'my-team', management });
    await vi.advanceTimersByTimeAsync(2000);
    expect(useStore.getState().teamManagementNoticeByTeam['my-team']?.operationId).toBe('op-1');
    expect(state.fetchTeams).toHaveBeenCalledTimes(1);
  });

  // RED when an accepted management edit leaves a nonfocused split pane stale, or refreshes the selected team twice.
  it.each(['other-team', 'my-team'])(
    'refreshes a managed team visible in a split pane once while selected=%s',
    async (selectedTeamName) => {
      useStore.setState({
        selectedTeamName,
        fetchAllTasks: vi.fn(async () => undefined),
        paneLayout: {
          focusedPaneId: 'p1',
          panes: [
            {
              id: 'p1',
              selectedTabIds: [],
              widthFraction: 0.5,
              tabs: [
                { id: 'other', type: 'team', teamName: 'other-team', label: 'Other', createdAt: 0 },
              ],
              activeTabId: 'other',
            },
            {
              id: 'p2',
              selectedTabIds: [],
              widthFraction: 0.5,
              tabs: [
                { id: 'target', type: 'graph', teamName: 'my-team', label: 'Target', createdAt: 0 },
              ],
              activeTabId: 'target',
            },
          ],
        },
      });
      const state = useStore.getState();
      vi.mocked(state.refreshTeamData).mockClear();
      vi.mocked(state.fetchAllTasks).mockClear();
      vi.mocked(state.fetchTeams).mockClear();
      hoisted.onTeamChangeCb?.(
        {},
        { type: 'config', teamName: 'my-team', management: committedChange('edited') }
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(state.refreshTeamData).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(800);
      expect(state.refreshTeamData).toHaveBeenCalledExactlyOnceWith('my-team', { withDedup: true });
      expect(state.fetchAllTasks).toHaveBeenCalledTimes(1);
      expect(useStore.getState().selectedTeamName).toBe(selectedTeamName);
      await vi.advanceTimersByTimeAsync(1200);
      expect(state.fetchTeams).toHaveBeenCalledTimes(1);
    }
  );

  // RED if a scoped management detail timer reads a new root after the event's root was reset.
  it('drops a management detail refresh queued before context reset', async () => {
    const state = useStore.getState();
    vi.mocked(state.refreshTeamData).mockClear();
    hoisted.onTeamChangeCb?.(
      {},
      { type: 'config', teamName: 'my-team', management: committedChange('edited') }
    );
    await vi.advanceTimersByTimeAsync(0);
    invalidateContextScopedRequestEpoch();
    useStore.setState(getContextScopedTeamResetState());
    await vi.advanceTimersByTimeAsync(800);
    expect(state.refreshTeamData).not.toHaveBeenCalled();
  });

  // RED if pending config repopulates trashed caches, or its stale timer swallows a valid post-restore refresh.
  it('replaces a pre-trash detail timer with a fresh restored-team refresh while the trash read is pending', async () => {
    const state = useStore.getState();
    vi.mocked(state.refreshTeamData).mockClear();
    hoisted.onTeamChangeCb?.({}, { type: 'config', teamName: 'my-team' });
    let release!: () => void;
    useStore.setState({
      fetchTeams: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
          })
      ),
    });
    hoisted.onTeamChangeCb?.(
      {},
      { type: 'config', teamName: 'my-team', management: committedChange('trashed') }
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(useStore.getState().teamManagementNoticeByTeam['my-team']?.kind).toBe('trashed');
    await vi.advanceTimersByTimeAsync(400);
    expect(state.refreshTeamData).not.toHaveBeenCalled();
    hoisted.onTeamChangeCb?.({}, { type: 'config', teamName: 'my-team' });
    await vi.advanceTimersByTimeAsync(400);
    expect(state.refreshTeamData).not.toHaveBeenCalled();
    release();
    await vi.advanceTimersByTimeAsync(400);
    expect(state.refreshTeamData).toHaveBeenCalledExactlyOnceWith('my-team', { withDedup: true });
  });

  // RED if an older create resumes structural refresh after a newer trash already invalidated its team-local scope.
  it('does not fan out a created result whose list read finishes after trash', async () => {
    const state = useStore.getState();
    vi.mocked(state.refreshTeamData).mockClear();
    let release!: () => void;
    const listRead = new Promise<void>((resolve) => {
      release = resolve;
    });
    useStore.setState({ fetchTeams: vi.fn(() => listRead) });
    hoisted.onTeamChangeCb?.(
      {},
      {
        type: 'config',
        teamName: 'my-team',
        management: committedChange('created', 'create-before-trash'),
      }
    );
    await vi.advanceTimersByTimeAsync(0);
    hoisted.onTeamChangeCb?.(
      {},
      { type: 'config', teamName: 'my-team', management: committedChange('trashed', 'later-trash') }
    );
    await vi.advanceTimersByTimeAsync(0);
    release();
    await vi.advanceTimersByTimeAsync(800);
    expect(state.refreshTeamData).not.toHaveBeenCalled();
  });

  // RED if root reset leaves details or accepts discovery responses begun before reset.
  it('clears management details on context reset and ignores late context discovery', async () => {
    const info = vi.mocked(api.externalAgentConnection.getConnectionInfo);
    let release!: (
      value: Awaited<ReturnType<typeof api.externalAgentConnection.getConnectionInfo>>
    ) => void;
    info.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );
    useStore.setState({ teamManagementNoticeByTeam: { 'prior-team': committedChange('edited') } });
    const receiving = useStore
      .getState()
      .receiveTeamManagementChange('my-team', committedChange('created'));
    invalidateContextScopedRequestEpoch();
    useStore.setState(getContextScopedTeamResetState());
    release({ context: committedChange('created').context } as never);
    await receiving;
    expect(useStore.getState().teamManagementNoticeByTeam).toEqual({});
  });

  // RED if external trash preserves selection/transient runtime state or invokes another mutation.
  it('cleans external trash through the existing team-local cleanup without deleting again', async () => {
    const cleanupSpy = vi.spyOn(useStore.getState(), 'clearDeletedTeamLocalState');
    useStore.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: { teamName: 'my-team' } as never,
    });
    await useStore.getState().receiveTeamManagementChange('my-team', committedChange('trashed'));
    expect(cleanupSpy).toHaveBeenCalledWith('my-team');
    expect(useStore.getState().selectedTeamName).toBeNull();
    expect(useStore.getState().selectedTeamData).toBeNull();
    expect(useStore.getState().teamManagementNoticeByTeam['my-team']?.kind).toBe('trashed');
    cleanupSpy.mockRestore();
  });

  it('does not queue CLI provider checks after cleanup while config is pending', async () => {
    cleanup?.();
    cleanup = null;
    const mutableApi = api as unknown as Record<string, unknown>;
    const priorCliInstaller = mutableApi.cliInstaller;
    mutableApi.cliInstaller = {};
    const prior = useStore.getState();
    let resolveConfig!: () => void;
    const pendingConfig = new Promise<void>((resolve) => {
      resolveConfig = resolve;
    });
    const bootstrap = vi.fn(async () => undefined);
    const fetchCliStatus = vi.fn(async () => undefined);
    useStore.setState({
      fetchConfig: vi.fn(() => pendingConfig),
      bootstrapCliStatus: bootstrap,
      fetchCliStatus,
    } as never);

    try {
      cleanup = initializeNotificationListeners();
      await vi.advanceTimersByTimeAsync(0);
      cleanup();
      cleanup = null;
      resolveConfig();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(bootstrap).not.toHaveBeenCalled();
      expect(fetchCliStatus).not.toHaveBeenCalled();
    } finally {
      mutableApi.cliInstaller = priorCliInstaller;
      useStore.setState({
        fetchConfig: prior.fetchConfig,
        bootstrapCliStatus: prior.bootstrapCliStatus,
        fetchCliStatus: prior.fetchCliStatus,
      });
    }
  });

  it('does not schedule deferred provider/runtime reads after cleanup during CLI bootstrap', async () => {
    cleanup?.();
    cleanup = null;
    const mutableApi = api as unknown as Record<string, unknown>;
    const priorCliInstaller = mutableApi.cliInstaller;
    const priorOpenCodeRuntime = mutableApi.openCodeRuntime;
    const priorCodexRuntime = mutableApi.codexRuntime;
    mutableApi.cliInstaller = {};
    mutableApi.openCodeRuntime = {};
    mutableApi.codexRuntime = {};
    const prior = useStore.getState();
    let resolveBootstrap!: () => void;
    const pendingBootstrap = new Promise<void>((resolve) => {
      resolveBootstrap = resolve;
    });
    const bootstrap = vi.fn(() => pendingBootstrap);
    const fetchProvider = vi.fn(async () => true);
    const fetchOpenCodeRuntimeStatus = vi.fn(async () => undefined);
    const fetchCodexRuntimeStatus = vi.fn(async () => undefined);
    useStore.setState({
      cliStatus: createLoadingMultimodelCliStatus(),
      appConfig: {
        ...prior.appConfig,
        general: { ...prior.appConfig?.general, multimodelEnabled: true },
      },
      fetchConfig: vi.fn(async () => undefined),
      bootstrapCliStatus: bootstrap,
      fetchCliProviderStatus: fetchProvider,
      fetchOpenCodeRuntimeStatus,
      fetchCodexRuntimeStatus,
    } as never);

    try {
      cleanup = initializeNotificationListeners();
      // Covers Windows' extra 3-second bootstrap delay as well as other platforms.
      await vi.advanceTimersByTimeAsync(4_000);
      expect(bootstrap).toHaveBeenCalledTimes(1);
      cleanup();
      cleanup = null;
      resolveBootstrap();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(fetchProvider).not.toHaveBeenCalled();
      expect(fetchOpenCodeRuntimeStatus).not.toHaveBeenCalled();
      expect(fetchCodexRuntimeStatus).not.toHaveBeenCalled();
    } finally {
      mutableApi.cliInstaller = priorCliInstaller;
      mutableApi.openCodeRuntime = priorOpenCodeRuntime;
      mutableApi.codexRuntime = priorCodexRuntime;
      useStore.setState({
        cliStatus: prior.cliStatus,
        appConfig: prior.appConfig,
        fetchConfig: prior.fetchConfig,
        bootstrapCliStatus: prior.bootstrapCliStatus,
        fetchCliProviderStatus: prior.fetchCliProviderStatus,
        fetchOpenCodeRuntimeStatus: prior.fetchOpenCodeRuntimeStatus,
        fetchCodexRuntimeStatus: prior.fetchCodexRuntimeStatus,
      });
    }
  });

  it('still schedules the single deferred runtime check while startup stays mounted', async () => {
    cleanup?.();
    cleanup = null;
    const mutableApi = api as unknown as Record<string, unknown>;
    const priorCliInstaller = mutableApi.cliInstaller;
    const priorOpenCodeRuntime = mutableApi.openCodeRuntime;
    const priorCodexRuntime = mutableApi.codexRuntime;
    mutableApi.cliInstaller = {};
    mutableApi.openCodeRuntime = {};
    mutableApi.codexRuntime = {};
    const prior = useStore.getState();
    const bootstrap = vi.fn(async () => undefined);
    const fetchProvider = vi.fn(async (_providerId: string, _options: unknown) => true);
    const fetchOpenCodeRuntimeStatus = vi.fn(async () => undefined);
    const fetchCodexRuntimeStatus = vi.fn(async () => undefined);
    useStore.setState({
      cliStatus: createLoadingMultimodelCliStatus(),
      appConfig: {
        ...prior.appConfig,
        general: { ...prior.appConfig?.general, multimodelEnabled: true },
      },
      fetchConfig: vi.fn(async () => undefined),
      bootstrapCliStatus: bootstrap,
      fetchCliProviderStatus: fetchProvider,
      fetchOpenCodeRuntimeStatus,
      fetchCodexRuntimeStatus,
    } as never);

    try {
      cleanup = initializeNotificationListeners();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(bootstrap).toHaveBeenCalledTimes(1);
      for (const providerId of ['anthropic', 'codex', 'opencode']) {
        expect(fetchProvider).toHaveBeenCalledWith(providerId, {
          silent: false,
          checkReason: 'startup',
        });
        expect(fetchProvider.mock.calls.filter(([id]) => id === providerId)).toHaveLength(1);
      }
      expect(fetchOpenCodeRuntimeStatus).toHaveBeenCalledTimes(1);
      expect(fetchCodexRuntimeStatus).toHaveBeenCalledTimes(1);
    } finally {
      mutableApi.cliInstaller = priorCliInstaller;
      mutableApi.openCodeRuntime = priorOpenCodeRuntime;
      mutableApi.codexRuntime = priorCodexRuntime;
      useStore.setState({
        cliStatus: prior.cliStatus,
        appConfig: prior.appConfig,
        fetchConfig: prior.fetchConfig,
        bootstrapCliStatus: prior.bootstrapCliStatus,
        fetchCliProviderStatus: prior.fetchCliProviderStatus,
        fetchOpenCodeRuntimeStatus: prior.fetchOpenCodeRuntimeStatus,
        fetchCodexRuntimeStatus: prior.fetchCodexRuntimeStatus,
      });
    }
  });
});
