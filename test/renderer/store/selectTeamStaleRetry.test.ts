import { hostTeamRunId, hostTeamSelectionKey } from '@features/agent-backend/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { create } from 'zustand';

import { projectHostProjectProgress } from '../../../src/features/agent-backend/renderer/hostProjectProvisioningOwner';
import {
  __resetTeamSliceModuleStateForTests,
  createTeamSlice,
} from '../../../src/renderer/store/slices/teamSlice';
import { createTeamTaskDetailSlice } from '../../../src/renderer/store/slices/teamTaskDetailSlice';
import {
  resetSelectTeamLoadLatchForTests,
  SELECT_TEAM_STALE_RETRY_BASE_DELAY_MS,
  SELECT_TEAM_STALE_RETRY_LIMIT,
} from '../../../src/renderer/store/team/selectTeamLoadLatch';
import { registerVisiblePhysicalTeam } from '../../../src/renderer/store/team/teamViewVisibility';
import { clearAllTeamLocalStateEpochs } from '../../../src/renderer/store/team/teamLocalStateEpoch';
import { invalidateContextScopedRequestEpoch } from '../../../src/renderer/store/utils/contextScopedRequestEpoch';

import type { TeamSlice } from '../../../src/renderer/store/slices/teamSlice';
import type { AppState } from '../../../src/renderer/store/types';
import type { TeamViewSnapshot } from '../../../src/shared/types';

const apiMock = vi.hoisted(() => ({
  teams: {
    list: vi.fn(),
    getAllTasks: vi.fn(),
    getData: vi.fn(),
    getTask: vi.fn(),
    getTaskActivity: vi.fn(),
    getMessagesPage: vi.fn(),
    getMemberActivityMeta: vi.fn(),
    getMemberSpawnStatuses: vi.fn(),
    getTeamAgentRuntime: vi.fn(),
    getTaskChangePresence: vi.fn(),
    getDeletedTasks: vi.fn(),
    updateToolApprovalSettings: vi.fn(() => Promise.resolve(undefined)),
    showMessageNotification: vi.fn(() => Promise.resolve(undefined)),
    onProvisioningProgress: vi.fn(() => () => undefined),
  },
  review: {
    invalidateTaskChangeSummaries: vi.fn(() => Promise.resolve(undefined)),
  },
  crossTeam: {
    listTargets: vi.fn(),
  },
}));

vi.mock('@renderer/api', () => ({ api: apiMock }));
vi.mock('@renderer/services/composerDraftRepository', () => ({
  composerDraftRepository: {
    discardNamespace: vi.fn(() => Promise.resolve(undefined)),
  },
}));

type HarnessState = TeamSlice &
  Pick<
    AppState,
    | 'activeContextId'
    | 'getAllPaneTabs'
    | 'invalidateTaskChangePresence'
    | 'openTab'
    | 'paneLayout'
    | 'selectedProjectId'
    | 'setActiveTab'
    | 'updateTabLabel'
    | 'warmTaskChangeSummaries'
    | 'invalidateTaskDetailTeamSource'
    | 'taskDetailById'
  >;

function createHarnessStore() {
  return create<HarnessState>()((set, get, store) => ({
    ...createTeamSlice(set as never, get as never, store as never),
    ...createTeamTaskDetailSlice(set as never, get as never, store as never),
    activeContextId: 'local',
    paneLayout: {
      focusedPaneId: 'pane-default',
      panes: [
        {
          id: 'pane-default',
          widthFraction: 1,
          tabs: [],
          activeTabId: null,
          selectedTabIds: [],
        },
      ],
    } as AppState['paneLayout'],
    selectedProjectId: null,
    openTab: vi.fn(),
    setActiveTab: vi.fn(),
    updateTabLabel: vi.fn(),
    getAllPaneTabs: vi.fn(() => []),
    warmTaskChangeSummaries: vi.fn(() => Promise.resolve(undefined)),
    invalidateTaskChangePresence: vi.fn(),
    fetchTeams: vi.fn(() => Promise.resolve(undefined)),
    fetchAllTasks: vi.fn(() => Promise.resolve(undefined)),
  }));
}

const TEAM = 'stale-team';

function snapshotFor(teamName: string): TeamViewSnapshot {
  return {
    teamName,
    config: { name: teamName, projectPath: '/TEST/project' },
    tasks: [{ id: 'X', subject: 'X', status: 'in_progress', changePresence: 'no_changes' }],
    members: [],
    kanbanState: { teamName, reviewers: [], tasks: {} },
    processes: [],
  } as unknown as TeamViewSnapshot;
}

function snapshot(): TeamViewSnapshot {
  return snapshotFor(TEAM);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe('selectTeam stale read recovery', () => {
  beforeEach(() => {
    __resetTeamSliceModuleStateForTests();
    resetSelectTeamLoadLatchForTests();
    clearAllTeamLocalStateEpochs();
    vi.clearAllMocks();
  });

  it('reloads instead of latching the skeleton when the snapshot is invalidated mid-read', async () => {
    const store = createHarnessStore();
    const first = deferred<TeamViewSnapshot>();
    apiMock.teams.getData.mockReturnValueOnce(first.promise).mockResolvedValue(snapshot());

    const load = store.getState().selectTeam(TEAM, { skipProjectAutoSelect: true });
    await vi.waitFor(() => expect(apiMock.teams.getData).toHaveBeenCalledTimes(1));
    // The reported trigger: a task/config change event invalidates the team read
    // authority source epoch while the first team:getData read is in flight.
    store.getState().invalidateTaskDetailTeamSource(store.getState().activeContextId, TEAM);
    first.resolve(snapshot());
    await load;

    await vi.waitFor(() => {
      expect(store.getState().selectedTeamLoading).toBe(false);
      expect(store.getState().selectedTeamData?.teamName).toBe(TEAM);
    });
    expect(apiMock.teams.getData).toHaveBeenCalledTimes(2);
  });

  it('recovers a stale config-ready read while provisioning remains active', async () => {
    vi.useFakeTimers();
    try {
      const store = createHarnessStore();
      const first = deferred<TeamViewSnapshot>();
      apiMock.teams.getData.mockReturnValueOnce(first.promise).mockResolvedValue(snapshot());
      const pane = store.getState().paneLayout.panes[0];
      store.setState({
        selectedTeamName: TEAM,
        paneLayout: {
          ...store.getState().paneLayout,
          panes: [
            {
              ...pane,
              activeTabId: 'team-tab',
              tabs: [
                {
                  id: 'team-tab',
                  type: 'team',
                  teamName: TEAM,
                  label: TEAM,
                  createdAt: 0,
                },
              ],
            },
          ],
        },
      });
      store.getState().onProvisioningProgress({
        runId: 'config-ready-run',
        teamName: TEAM,
        state: 'assembling',
        message: 'Config ready',
        configReady: true,
        startedAt: '2026-10-18T00:00:00.000Z',
        updatedAt: '2026-10-18T00:00:01.000Z',
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(apiMock.teams.getData).toHaveBeenCalledTimes(1);
      store.getState().invalidateTaskDetailTeamSource('local', TEAM);
      first.resolve(snapshot());
      await vi.advanceTimersByTimeAsync(0);
      expect(store.getState().selectedTeamLoading).toBe(true);
      await vi.advanceTimersByTimeAsync(SELECT_TEAM_STALE_RETRY_BASE_DELAY_MS);
      expect(apiMock.teams.getData).toHaveBeenCalledTimes(2);
      expect(store.getState().selectedTeamLoading).toBe(false);
      expect(store.getState().selectedTeamData?.teamName).toBe(TEAM);
      expect(store.getState().provisioningRuns['config-ready-run'].state).toBe('assembling');
    } finally {
      vi.useRealTimers();
    }
  });

  it('releases the loading state after the retry budget when every read is stale', async () => {
    const store = createHarnessStore();
    apiMock.teams.getData.mockImplementation(() => {
      store.getState().invalidateTaskDetailTeamSource(store.getState().activeContextId, TEAM);
      return Promise.resolve(snapshot());
    });

    await store.getState().selectTeam(TEAM, { skipProjectAutoSelect: true });

    await vi.waitFor(() => expect(store.getState().selectedTeamLoading).toBe(false), {
      timeout: 4000,
    });
    expect(apiMock.teams.getData).toHaveBeenCalledTimes(SELECT_TEAM_STALE_RETRY_LIMIT + 1);
    expect(store.getState().selectedTeamName).toBe(TEAM);
    // Releasing the latch must surface a retriable error, not a silent empty view.
    expect(store.getState().selectedTeamError).toContain('stale reads');
    const warn = vi.mocked(console.warn);
    expect(warn.mock.calls.flat().join(' ')).toContain('stale reads; releasing loading state');
    warn.mockClear();
  });

  it('resets the retry budget on a fresh selection after switching away mid-load', async () => {
    const store = createHarnessStore();
    const OTHER = 'other-team';
    apiMock.teams.getData.mockImplementation((teamName: string) => {
      store.getState().invalidateTaskDetailTeamSource(store.getState().activeContextId, teamName);
      return Promise.resolve(snapshotFor(teamName));
    });

    await store.getState().selectTeam(TEAM, { skipProjectAutoSelect: true });
    await vi.waitFor(() => expect(apiMock.teams.getData).toHaveBeenCalledTimes(1));
    // Switching away mid-load leaves the consumed retry budget behind on TEAM.
    await store.getState().selectTeam(OTHER, { skipProjectAutoSelect: true });
    await vi.waitFor(() => expect(store.getState().selectedTeamLoading).toBe(false), {
      timeout: 4000,
    });
    const callsBeforeReselect = apiMock.teams.getData.mock.calls.length;

    // A fresh selection must run the full stale-read budget again: if the
    // abandoned load leaked its retry count, this run would exhaust earlier
    // and perform fewer reads.
    await store.getState().selectTeam(TEAM, { skipProjectAutoSelect: true });
    await vi.waitFor(() => expect(store.getState().selectedTeamLoading).toBe(false), {
      timeout: 4000,
    });
    expect(apiMock.teams.getData.mock.calls.length - callsBeforeReselect).toBe(
      SELECT_TEAM_STALE_RETRY_LIMIT + 1
    );
    vi.mocked(console.warn).mockClear();
  });

  it('holds an explicit provisioning signal instead of retrying it as a stale read', async () => {
    const store = createHarnessStore();
    // No provisioning run is recorded in the renderer yet, so the provisioning maps
    // cannot tell this intentional hold apart from a latched stale read.
    apiMock.teams.getData.mockRejectedValue(new Error('TEAM_PROVISIONING'));

    await store.getState().selectTeam(TEAM, {
      skipProjectAutoSelect: true,
      allowReloadWhileProvisioning: true,
    });

    expect(store.getState().selectedTeamLoading).toBe(true);
    expect(store.getState().selectedTeamError).toBeNull();

    // The hold belongs to the provisioning progress callback: the stale-read retry
    // must neither re-read the team nor surface a false load error for it.
    await new Promise((resolve) =>
      setTimeout(
        resolve,
        SELECT_TEAM_STALE_RETRY_BASE_DELAY_MS * (SELECT_TEAM_STALE_RETRY_LIMIT + 1)
      )
    );
    expect(apiMock.teams.getData).toHaveBeenCalledTimes(1);
    expect(store.getState().selectedTeamLoading).toBe(true);
    expect(store.getState().selectedTeamError).toBeNull();
  });

  it('does not let a previous context provisioning hold suppress a new context load', async () => {
    const store = createHarnessStore();
    apiMock.teams.getData.mockRejectedValueOnce(new Error('TEAM_PROVISIONING'));
    await store.getState().selectTeam(TEAM, { skipProjectAutoSelect: true });
    expect(store.getState().selectedTeamLoading).toBe(true);

    // A context switch resets the selection and puts the load nonce back to 0, so the
    // next selection of the same team reuses the nonce the old hold was recorded under.
    store.setState({
      activeContextId: 'ssh-host',
      selectedTeamName: null,
      selectedTeamData: null,
      selectedTeamLoading: false,
      selectedTeamLoadNonce: 0,
      selectedTeamError: null,
    });
    let newContextReads = 0;
    apiMock.teams.getData.mockImplementation((teamName: string) => {
      // Only the first read in the new context is discarded; the retry must commit it.
      newContextReads += 1;
      if (newContextReads === 1)
        store.getState().invalidateTaskDetailTeamSource(store.getState().activeContextId, teamName);
      return Promise.resolve(snapshotFor(teamName));
    });

    await store.getState().selectTeam(TEAM, { skipProjectAutoSelect: true });
    await vi.waitFor(() => expect(store.getState().selectedTeamLoading).toBe(false), {
      timeout: 4000,
    });
    expect(store.getState().selectedTeamData?.teamName).toBe(TEAM);
    expect(store.getState().selectedTeamError).toBeNull();
  });

  it('refuses to run a scheduled retry after the selection moved to another context', async () => {
    vi.useFakeTimers();
    try {
      const store = createHarnessStore();
      const first = deferred<TeamViewSnapshot>();
      apiMock.teams.getData.mockReturnValueOnce(first.promise).mockResolvedValue(snapshot());

      const load = store.getState().selectTeam(TEAM, { skipProjectAutoSelect: true });
      await vi.advanceTimersByTimeAsync(0);
      expect(apiMock.teams.getData).toHaveBeenCalledTimes(1);
      store.getState().invalidateTaskDetailTeamSource(store.getState().activeContextId, TEAM);
      first.resolve(snapshot());
      await vi.advanceTimersByTimeAsync(0);
      // The discarded read leaves a retry scheduled against this context.
      expect(store.getState().selectedTeamLoading).toBe(true);

      store.setState({ activeContextId: 'ssh-host' });
      await vi.advanceTimersByTimeAsync(SELECT_TEAM_STALE_RETRY_BASE_DELAY_MS * 4);
      // The scheduled retry is bound to the context that scheduled it, so it must not
      // fire a selection attempt into a different context. The abandoned context's
      // selection no longer exists, so leaving its flag set is not a latch.
      expect(apiMock.teams.getData).toHaveBeenCalledTimes(1);
      expect(store.getState().selectedTeamLoading).toBe(true);
      void load;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('selectTeam context generation ownership', () => {
  beforeEach(() => {
    __resetTeamSliceModuleStateForTests();
    resetSelectTeamLoadLatchForTests();
    clearAllTeamLocalStateEpochs();
    vi.clearAllMocks();
  });
  it('keeps the new context retry budget when an old-context retry settles late', async () => {
    vi.useFakeTimers();
    try {
      const store = createHarnessStore();
      const oldPending = deferred<TeamViewSnapshot>();
      let localReads = 0;
      let remoteReads = 0;
      apiMock.teams.getData.mockImplementation((teamName: string) => {
        const context = store.getState().activeContextId;
        if (context === 'local') {
          localReads++;
          if (localReads === 2) return oldPending.promise;
          store.getState().invalidateTaskDetailTeamSource(context, teamName);
          return Promise.resolve(snapshotFor(teamName));
        }
        remoteReads++;
        // Three stale reads, then a valid fourth read: exactly within the budget.
        if (remoteReads <= 3) store.getState().invalidateTaskDetailTeamSource(context, teamName);
        return Promise.resolve(snapshotFor(teamName));
      });
      await store.getState().selectTeam(TEAM, { skipProjectAutoSelect: true });
      await vi.advanceTimersByTimeAsync(250);
      expect(localReads).toBe(2);
      store.setState({
        activeContextId: 'ssh-host',
        selectedTeamName: null,
        selectedTeamData: null,
        selectedTeamLoading: false,
        selectedTeamLoadNonce: 0,
        selectedTeamError: null,
      });
      await store.getState().selectTeam(TEAM, { skipProjectAutoSelect: true });
      await vi.advanceTimersByTimeAsync(250);
      expect(remoteReads).toBe(2);
      expect(store.getState().selectedTeamLoadNonce).toBe(2);
      oldPending.resolve(snapshot());
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(3000);
      const result = {
        remoteReads,
        loading: store.getState().selectedTeamLoading,
        error: store.getState().selectedTeamError,
        loaded: store.getState().selectedTeamData?.teamName,
      };
      vi.mocked(console.warn).mockClear();
      expect(result).toEqual({ remoteReads: 4, loading: false, error: null, loaded: TEAM });
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not run an old timer after reconnect resets the nonce in the same context', async () => {
    vi.useFakeTimers();
    try {
      const store = createHarnessStore();
      const pending = deferred<TeamViewSnapshot>();
      apiMock.teams.getData
        .mockImplementationOnce((teamName: string) => {
          store.getState().invalidateTaskDetailTeamSource('local', teamName);
          return Promise.resolve(snapshot());
        })
        .mockReturnValueOnce(pending.promise);
      await store.getState().selectTeam(TEAM, { skipProjectAutoSelect: true });
      invalidateContextScopedRequestEpoch();
      store.setState({
        selectedTeamName: null,
        selectedTeamData: null,
        selectedTeamLoading: false,
        selectedTeamLoadNonce: 0,
        selectedTeamError: null,
      });
      const load = store.getState().selectTeam(TEAM, { skipProjectAutoSelect: true });
      await vi.advanceTimersByTimeAsync(1000);
      expect(store.getState().selectedTeamLoadNonce).toBe(1);
      expect(apiMock.teams.getData).toHaveBeenCalledTimes(2);
      pending.resolve(snapshot());
      await load;
      expect(store.getState().selectedTeamData?.teamName).toBe(TEAM);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('cancelled provisioning draft selection recovery', () => {
  beforeEach(() => {
    __resetTeamSliceModuleStateForTests();
    resetSelectTeamLoadLatchForTests();
    clearAllTeamLocalStateEpochs();
    vi.clearAllMocks();
  });

  it.each([
    { phase: 'held', configReady: false },
    { phase: 'in-flight', configReady: false },
    { phase: 'held', configReady: true },
    { phase: 'in-flight', configReady: true },
  ] as const)(
    'resolves a $phase provisioning-only selection after cancellation (first config-ready: $configReady)',
    async ({ phase, configReady }) => {
      const store = createHarnessStore();
      const progress = {
        runId: 'cancel-run',
        teamName: TEAM,
        state: 'configuring' as const,
        message: 'Configuring',
        startedAt: '2026-10-24T00:00:00.000Z',
        updatedAt: '2026-10-24T00:00:01.000Z',
      };
      store.setState({
        currentProvisioningRunIdByTeam: { [TEAM]: progress.runId },
        provisioningRuns: { [progress.runId]: progress },
      });
      const pane = store.getState().paneLayout.panes[0];
      store.setState({
        paneLayout: {
          ...store.getState().paneLayout,
          panes: [
            {
              ...pane,
              activeTabId: 'team-tab',
              tabs: [
                {
                  id: 'team-tab',
                  type: 'team',
                  teamName: TEAM,
                  label: TEAM,
                  createdAt: 0,
                },
              ],
            },
          ],
        },
      });
      let rejectFirst!: (error: Error) => void;
      const first = new Promise<TeamViewSnapshot>((_resolve, reject) => {
        rejectFirst = reject;
      });
      apiMock.teams.getData.mockReturnValueOnce(first).mockRejectedValue(new Error('TEAM_DRAFT'));
      const load = store.getState().selectTeam(TEAM, { skipProjectAutoSelect: true });
      await vi.waitFor(() => expect(apiMock.teams.getData).toHaveBeenCalledTimes(1));
      if (phase === 'held') {
        rejectFirst(new Error('TEAM_PROVISIONING'));
        await load;
      }
      expect(store.getState().selectedTeamLoading).toBe(true);
      store.getState().onProvisioningProgress({
        ...progress,
        state: 'cancelled',
        ...(configReady ? { configReady: true } : {}),
        message: 'Cancelled',
        updatedAt: '2026-10-24T00:00:02.000Z',
      });
      if (phase === 'in-flight') {
        rejectFirst(new Error('TEAM_PROVISIONING'));
        await load;
      }
      await vi.waitFor(() => {
        expect(store.getState().selectedTeamLoading).toBe(false);
        expect(store.getState().selectedTeamError).toBe('TEAM_DRAFT');
      });
      expect(store.getState().selectedTeamData).toBeNull();
      expect(apiMock.teams.getData).toHaveBeenCalledTimes(2);
      expect(store.getState().provisioningRuns[progress.runId]?.state).toBe('cancelled');
      // Tab revisit must be admitted instead of being dropped as an in-flight load.
      await store.getState().selectTeam(TEAM, { skipProjectAutoSelect: true });
      expect(apiMock.teams.getData).toHaveBeenCalledTimes(3);
      expect(store.getState().selectedTeamError).toBe('TEAM_DRAFT');
    }
  );

  it('does not let a foreign cancelled run reload a newer provisioning-only selection', () => {
    const store = createHarnessStore();
    const progress = {
      runId: 'new-run',
      teamName: TEAM,
      state: 'configuring' as const,
      message: 'Configuring',
      startedAt: '2026-10-24T00:00:03.000Z',
      updatedAt: '2026-10-24T00:00:03.000Z',
    };
    store.setState({
      selectedTeamName: TEAM,
      selectedTeamLoading: true,
      currentProvisioningRunIdByTeam: { [TEAM]: progress.runId },
      provisioningRuns: { [progress.runId]: progress },
    });
    store.getState().onProvisioningProgress({
      ...progress,
      runId: 'old-run',
      state: 'cancelled',
      startedAt: '2026-10-24T00:00:00.000Z',
    });
    expect(apiMock.teams.getData).not.toHaveBeenCalled();
    expect(store.getState().selectedTeamLoading).toBe(true);
    expect(store.getState().currentProvisioningRunIdByTeam[TEAM]).toBe('new-run');
  });
  it.each(['current', 'foreign'] as const)(
    'settles physical project selection only for its verified logical ready run (%s)',
    async (ownership) => {
      const store = createHarnessStore();
      const logicalId = 'TEST-logical';
      const physicalId = 'TEST-physical';
      const logicalName = hostTeamSelectionKey(logicalId);
      const physicalName = hostTeamSelectionKey(physicalId);
      const runId = hostTeamRunId(physicalId, 'TEST-launch', 'TEST-roster');
      const snapshot = {
        state: 'ready' as const,
        bindings: [
          {
            handle: { handleId: logicalId },
            label: 'TEST logical',
            members: [],
            projectContextMode: 'per_project' as const,
            ownerResourceRef: 'TEST-owner',
            teamResourceRef: 'TEST-logical-resource',
          },
          {
            handle: { handleId: physicalId },
            label: 'TEST physical',
            members: [],
            projectContextMode: 'shared' as const,
            ownerResourceRef: 'TEST-owner',
            teamResourceRef: 'TEST-physical-resource',
            projectContext: {
              logicalHandleId: logicalId,
              projectPath: '/TEST/project',
              workContextId: 'TEST-work',
            },
          },
        ],
      };
      const progress = projectHostProjectProgress(
        {
          runId,
          teamName: physicalName,
          state: 'configuring',
          message: 'Configuring',
          startedAt: '2026-12-27T09:42:29.064Z',
          updatedAt: '2026-12-27T09:42:29.064Z',
        },
        snapshot,
        () => undefined
      );
      const newerRunId = hostTeamRunId(physicalId, 'TEST-other-launch', 'TEST-roster');
      const selectedRunId = ownership === 'current' ? runId : newerRunId;
      store.setState({
        currentProvisioningRunIdByTeam: { [logicalName]: runId, [physicalName]: selectedRunId },
        currentRuntimeRunIdByTeam: { [logicalName]: runId, [physicalName]: selectedRunId },
        provisioningRuns: {
          [runId]: progress,
          ...(ownership === 'foreign' ? { [newerRunId]: { ...progress, runId: newerRunId } } : {}),
        },
      });
      const unmount = registerVisiblePhysicalTeam(physicalName);
      try {
        apiMock.teams.getData
          .mockRejectedValueOnce(new Error('TEAM_PROVISIONING'))
          .mockResolvedValue(snapshotFor(physicalName));
        await store.getState().selectTeam(physicalName, { skipProjectAutoSelect: true });
        expect(store.getState().selectedTeamLoading).toBe(true);
        const ready = projectHostProjectProgress(
          {
            ...progress,
            teamName: physicalName,
            state: 'ready',
            configReady: true,
            message: 'Team is ready.',
            updatedAt: '2026-12-27T09:43:41.125Z',
          },
          snapshot,
          () => undefined
        );
        store.getState().onProvisioningProgress(ready);
        if (ownership === 'foreign') {
          expect(store.getState().selectedTeamLoading).toBe(true);
          expect(apiMock.teams.getData).toHaveBeenCalledTimes(1);
          return;
        }
        await vi.waitFor(() => expect(store.getState().selectedTeamLoading).toBe(false));
        expect(store.getState().selectedTeamData?.teamName).toBe(physicalName);
        expect(store.getState().selectedTeamName).toBe(physicalName);
        expect(apiMock.teams.getData.mock.calls.map(([name]) => name)).toEqual([
          physicalName,
          physicalName,
        ]);
        store.getState().onProvisioningProgress(ready);
        expect(apiMock.teams.getData).toHaveBeenCalledTimes(2);
      } finally {
        unmount();
      }
    }
  );
});
