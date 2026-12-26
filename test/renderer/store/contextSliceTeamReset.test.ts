import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  acceptTaskDetailLiveTeamSnapshot,
  captureTaskDetailReadScope,
} from '../../../src/renderer/store/team/taskDetailReadAuthority';
import { selectTaskDetailReadDemands } from '../../../src/renderer/store/team/taskDetailReadInterest';
import {
  invalidateContextScopedRequestEpoch,
  resetContextScopedRequestEpochForTests,
} from '../../../src/renderer/store/utils/contextScopedRequestEpoch';
import {
  registerChangeReviewLifecycleOwner,
  requestChangeReviewLifecycleReservation,
  resetChangeReviewLifecycleCoordinatorForTests,
} from '../../../src/renderer/utils/changeReviewLifecycleCoordinator';

import { createTestStore } from './storeTestUtils';

import type { Tab } from '../../../src/renderer/types/tabs';
import type { TeamTaskWithKanban, TeamViewSnapshot } from '../../../src/shared/types';

const apiMock = vi.hoisted(() => ({
  context: {
    switch: vi.fn(async () => undefined),
    list: vi.fn(async () => [{ id: 'local', type: 'local' }]),
    getActive: vi.fn(async () => 'local'),
    onChanged: vi.fn(() => () => undefined),
  },
  getSessionsPaginated: vi.fn(),
  getProjects: vi.fn(async (): Promise<unknown[]> => []),
  getRepositoryGroups: vi.fn(async (): Promise<unknown[]> => []),
  notifications: {
    get: vi.fn(async () => ({
      notifications: [],
      total: 0,
      totalCount: 0,
      unreadCount: 0,
      hasMore: false,
    })),
  },
  teams: {
    list: vi.fn(async () => []),
    getAllTasks: vi.fn(async () => []),
    getTask: vi.fn(async (): Promise<unknown> => null),
    showMessageNotification: vi.fn(async () => undefined),
  },
  ssh: {
    connect: vi.fn(async () => ({ state: 'connected', host: 'dev', error: null })),
    disconnect: vi.fn(async () => ({ state: 'disconnected', host: null, error: null })),
    saveLastConnection: vi.fn(async () => undefined),
  },
}));

const contextStorageMock = vi.hoisted(() => ({
  saveSnapshot: vi.fn(async (_contextId: string, _snapshot: unknown) => undefined),
  loadSnapshot: vi.fn(),
  cleanupExpired: vi.fn(async () => undefined),
  isAvailable: vi.fn(async () => true),
}));

const draftStorageMock = vi.hoisted(() => ({
  cleanupExpired: vi.fn(async () => undefined),
}));

vi.mock('@renderer/api', () => ({
  api: apiMock,
}));

vi.mock('@renderer/services/contextStorage', () => ({
  contextStorage: contextStorageMock,
}));

vi.mock('@renderer/services/draftStorage', () => ({
  draftStorage: draftStorageMock,
}));

function targetSnapshot() {
  return {
    projects: [
      {
        id: 'ssh-project',
        name: 'SSH Project',
        path: '/ssh/project',
        sessions: [],
        createdAt: new Date(0).toISOString(),
        updatedAt: new Date(0).toISOString(),
      },
    ],
    selectedProjectId: null,
    repositoryGroups: [],
    selectedRepositoryId: null,
    selectedWorktreeId: null,
    viewMode: 'flat' as const,
    sessions: [],
    selectedSessionId: null,
    sessionsCursor: null,
    sessionsHasMore: false,
    sessionsTotalCount: 0,
    pinnedSessionIds: [],
    notifications: [],
    unreadCount: 0,
    openTabs: [],
    activeTabId: null,
    selectedTabIds: [],
    activeProjectId: null,
    paneLayout: {
      panes: [
        {
          id: 'pane-default',
          tabs: [],
          activeTabId: null,
          selectedTabIds: [],
          widthFraction: 1,
        },
      ],
      focusedPaneId: 'pane-default',
    },
    sidebarCollapsed: false,
    _metadata: {
      contextId: 'ssh-dev',
      capturedAt: Date.now(),
      version: 1,
    },
  };
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((innerResolve) => {
    resolve = innerResolve;
  });
  return { promise, resolve };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

async function registerBlockedChangeReview(): Promise<ReturnType<typeof vi.fn>> {
  const requestClose = vi.fn().mockResolvedValue(false);
  await requestChangeReviewLifecycleReservation({
    hostId: 'changes-host',
    sessionId: 'changes-session',
  });
  registerChangeReviewLifecycleOwner({
    hostId: 'changes-host',
    sessionId: 'changes-session',
    requestClose,
  });
  return requestClose;
}

describe('context slice team/task reset', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetContextScopedRequestEpochForTests();
    contextStorageMock.loadSnapshot.mockResolvedValue(targetSnapshot());
    apiMock.context.getActive.mockResolvedValue('local');
    apiMock.getProjects.mockResolvedValue(targetSnapshot().projects);
    apiMock.getRepositoryGroups.mockResolvedValue([]);
    apiMock.teams.list.mockResolvedValue([]);
    apiMock.teams.getAllTasks.mockResolvedValue([]);
  });

  afterEach(() => {
    resetContextScopedRequestEpochForTests();
    resetChangeReviewLifecycleCoordinatorForTests();
    vi.restoreAllMocks();
  });

  it.each(['success', 'failure'] as const)(
    'clears cached-context loading and ignores an old initial read %s',
    async (outcome) => {
      let resolveOld!: (value: unknown) => void;
      let rejectOld!: (error: Error) => void;
      const oldRead = new Promise((resolve, reject) => {
        resolveOld = resolve;
        rejectOld = reject;
      });
      const newRead = deferred<unknown>();
      const scan = deferred<unknown[]>();
      apiMock.getSessionsPaginated
        .mockReturnValueOnce(oldRead)
        .mockReturnValueOnce(newRead.promise);
      apiMock.getProjects.mockReturnValueOnce(scan.promise);
      const store = createTestStore();
      store.setState({ selectedProjectId: 'local-project', sessionsLoadingMore: true });
      const oldLoad = store.getState().fetchSessionsInitial('local-project');
      const switchPromise = store.getState().switchContext('ssh-dev');
      await flushMicrotasks();

      expect(store.getState().activeContextId).toBe('ssh-dev');
      expect(store.getState().sessionsLoading).toBe(false);
      expect(store.getState().sessionsLoadingMore).toBe(false);
      const newLoad = store.getState().fetchSessionsInitial('ssh-project');
      if (outcome === 'success')
        resolveOld({ sessions: [{ id: 'old' }], nextCursor: null, hasMore: false, totalCount: 1 });
      else rejectOld(new Error('old failure'));
      await oldLoad;
      expect(store.getState().sessions).toEqual([]);
      expect(store.getState().sessionsError).toBeNull();
      expect(store.getState().sessionsLoading).toBe(true);

      scan.resolve(targetSnapshot().projects);
      await switchPromise;
      expect(store.getState().sessionsLoading).toBe(true);
      store.setState({
        loadPinnedSessions: vi.fn(async () => undefined),
        loadHiddenSessions: vi.fn(async () => undefined),
      });
      newRead.resolve({
        sessions: [{ id: 'new' }],
        nextCursor: null,
        hasMore: false,
        totalCount: 1,
      });
      await newLoad;
      expect(store.getState().sessionsLoading).toBe(false);
      expect(store.getState().sessions[0]?.id).toBe('new');
    }
  );

  it('clears pending next-page loading when restoring a cached context', async () => {
    const pageRead = deferred<unknown>();
    apiMock.getSessionsPaginated.mockReturnValueOnce(pageRead.promise);
    const store = createTestStore();
    store.setState({
      selectedProjectId: 'local-project',
      sessionsCursor: 'cursor',
      sessionsHasMore: true,
    });
    const pageLoad = store.getState().fetchSessionsMore();
    expect(store.getState().sessionsLoadingMore).toBe(true);
    await store.getState().switchContext('ssh-dev');
    expect(store.getState().sessionsLoadingMore).toBe(false);
    pageRead.resolve({
      sessions: [{ id: 'old-page' }],
      nextCursor: null,
      hasMore: false,
      totalCount: 1,
    });
    await pageLoad;
    expect(store.getState().sessions).toEqual([]);
    expect(store.getState().sessionsLoadingMore).toBe(false);
  });

  it('restores valid task tabs and removes malformed or foreign identities from every pane', async () => {
    const ordinary: Tab = {
      id: 'ordinary',
      type: 'team',
      teamName: 'alpha',
      label: 'Alpha',
      createdAt: 0,
    };
    const valid: Tab = {
      id: 'valid',
      type: 'team',
      teamName: ' alpha ',
      label: 'Task X',
      createdAt: 0,
      taskDetail: { contextId: 'ssh-dev', taskId: ' X ' },
    };
    const foreign: Tab = {
      id: 'foreign',
      type: 'team',
      teamName: 'alpha',
      label: 'Foreign',
      createdAt: 0,
      taskDetail: { contextId: 'local', taskId: 'X' },
    };
    const malformed = {
      id: 'malformed',
      type: 'team',
      teamName: 'alpha',
      label: 'Malformed',
      createdAt: 0,
      taskDetail: { contextId: 'ssh-dev', taskId: 7 },
    } as unknown as Tab;
    const tabs = [ordinary, valid, foreign, malformed];
    const snapshot = targetSnapshot();
    contextStorageMock.loadSnapshot.mockResolvedValue({
      ...snapshot,
      openTabs: tabs,
      activeTabId: 'foreign',
      selectedTabIds: tabs.map((tab) => tab.id),
      paneLayout: {
        focusedPaneId: 'pane-default',
        panes: [
          {
            ...snapshot.paneLayout.panes[0],
            tabs,
            activeTabId: 'malformed',
            selectedTabIds: tabs.map((tab) => tab.id),
          },
        ],
      },
    });
    const store = createTestStore();
    await store.getState().switchContext('ssh-dev');

    expect(store.getState().openTabs.map((tab) => tab.id)).toEqual(['ordinary', 'valid']);
    expect(store.getState().activeTabId).toBe('ordinary');
    expect(store.getState().selectedTabIds).toEqual(['ordinary', 'valid']);
    expect(store.getState().paneLayout.panes[0]).toMatchObject({
      activeTabId: 'ordinary',
      selectedTabIds: ['ordinary', 'valid'],
      tabs: [
        ordinary,
        { ...valid, teamName: 'alpha', taskDetail: { contextId: 'ssh-dev', taskId: 'X' } },
      ],
    });
    expect(store.getState().selectedTeamName).toBeNull();
  });

  it('never persists copied-team seed contents in context tab snapshots', async () => {
    const seedTab: Tab = {
      id: 'teams-with-copy-seed',
      type: 'teams',
      label: 'Teams',
      createdAt: 0,
      teamsCreationPage: true,
      teamsCreationSeed: {
        id: 'copy-once',
        copyData: { teamName: 'copied-team', members: [], prompt: 'personal copied prompt' },
      },
    };
    const pane = {
      id: 'pane-default',
      tabs: [seedTab],
      activeTabId: seedTab.id,
      selectedTabIds: [seedTab.id],
      widthFraction: 1,
    };
    const store = createTestStore();
    store.setState({
      openTabs: [seedTab],
      activeTabId: seedTab.id,
      paneLayout: { focusedPaneId: pane.id, panes: [pane] },
    });

    await store.getState().switchContext('ssh-dev');

    const saved = contextStorageMock.saveSnapshot.mock.calls.find(([context]) => context === 'local')?.[1] as {
      openTabs: Tab[];
      paneLayout: { panes: { tabs: Tab[] }[] };
    } | undefined;
    expect(saved?.openTabs[0]).toMatchObject({
      type: 'teams',
      teamsCreationPage: false,
      teamsCreationSeed: undefined,
    });
    expect(saved?.paneLayout.panes[0].tabs[0].teamsCreationSeed).toBeUndefined();
    expect(JSON.stringify(saved)).not.toContain('personal copied prompt');
  });

  it('drops old persisted creation seeds when restoring a context', async () => {
    const savedTab: Tab = {
      id: 'teams-with-stale-seed',
      type: 'teams',
      label: 'Teams',
      createdAt: 0,
      teamsCreationPage: true,
      teamsCreationSeed: {
        id: 'old-copy',
        copyData: { teamName: 'old-copy', members: [], prompt: 'stale copy should not replay' },
      },
    };
    const snapshot = targetSnapshot();
    contextStorageMock.loadSnapshot.mockResolvedValue({
      ...snapshot,
      openTabs: [savedTab],
      activeTabId: savedTab.id,
      paneLayout: {
        focusedPaneId: 'pane-default',
        panes: [{
          ...snapshot.paneLayout.panes[0],
          tabs: [savedTab],
          activeTabId: savedTab.id,
        }],
      },
    });
    const store = createTestStore();

    await store.getState().switchContext('ssh-dev');

    expect(store.getState().openTabs[0]).toMatchObject({
      type: 'teams',
      teamsCreationPage: false,
      teamsCreationSeed: undefined,
    });
    expect(store.getState().paneLayout.panes[0].tabs[0].teamsCreationSeed).toBeUndefined();
  });

  it('does not switch context when Changes cannot flush durably', async () => {
    const requestClose = await registerBlockedChangeReview();
    const store = createTestStore();

    await store.getState().switchContext('ssh-dev');

    expect(requestClose).toHaveBeenCalledTimes(1);
    expect(apiMock.context.switch).not.toHaveBeenCalled();
    expect(contextStorageMock.saveSnapshot).not.toHaveBeenCalled();
    expect(store.getState().activeContextId).toBe('local');
    expect(store.getState().isContextSwitching).toBe(false);
  });

  it('does not reset an initialized context when Changes cannot flush durably', async () => {
    apiMock.context.getActive.mockResolvedValue('ssh-dev');
    const requestClose = await registerBlockedChangeReview();
    const store = createTestStore();

    await store.getState().initializeContextSystem();

    expect(requestClose).toHaveBeenCalledTimes(1);
    expect(store.getState().activeContextId).toBe('local');
    expect(apiMock.getProjects).not.toHaveBeenCalled();
    expect(apiMock.context.list).toHaveBeenCalledTimes(1);
  });

  it('does not connect or disconnect SSH when Changes cannot flush durably', async () => {
    const requestClose = await registerBlockedChangeReview();
    const store = createTestStore();

    await store.getState().connectSsh({
      host: 'dev',
      port: 22,
      username: 'me',
      authMethod: 'privateKey',
      privateKeyPath: '/tmp/key',
    });
    await store.getState().disconnectSsh();

    expect(requestClose).toHaveBeenCalledTimes(2);
    expect(apiMock.ssh.connect).not.toHaveBeenCalled();
    expect(apiMock.ssh.disconnect).not.toHaveBeenCalled();
    expect(store.getState().activeContextId).toBe('local');
  });

  it('does not refetch context-scoped data when lazy initialization keeps the same context', async () => {
    const store = createTestStore();
    store.setState({
      activeContextId: 'local',
      projects: [
        {
          id: 'local-project',
          name: 'Local Project',
          path: '/local/project',
          sessions: [],
          createdAt: new Date(0).toISOString(),
          updatedAt: new Date(0).toISOString(),
        },
      ],
      projectsInitialized: true,
      repositoryGroups: [
        {
          id: 'local-repo',
          identity: null,
          name: 'Local Repo',
          totalSessions: 0,
          worktrees: [],
        },
      ],
      repositoryGroupsInitialized: true,
      teams: [
        {
          teamName: 'local-team',
          displayName: 'Local Team',
          projectPath: '/local/project',
        },
      ],
      globalTasks: [
        {
          id: 'local-task',
          subject: 'Local task',
          status: 'todo',
          teamName: 'local-team',
          teamDisplayName: 'Local Team',
          projectPath: '/local/project',
          comments: [],
        },
      ],
      globalTasksInitialized: true,
    } as never);

    await store.getState().initializeContextSystem();

    expect(store.getState().activeContextId).toBe('local');
    expect(store.getState().projectsInitialized).toBe(true);
    expect(store.getState().repositoryGroupsInitialized).toBe(true);
    expect(apiMock.context.list).toHaveBeenCalledTimes(1);
    expect(apiMock.getProjects).not.toHaveBeenCalled();
    expect(apiMock.getRepositoryGroups).not.toHaveBeenCalled();
    expect(apiMock.teams.list).not.toHaveBeenCalled();
    expect(apiMock.teams.getAllTasks).not.toHaveBeenCalled();
  });

  it('drops previous-context team and task caches before refreshing the target context', async () => {
    const store = createTestStore();
    store.setState({
      activeContextId: 'local',
      teams: [
        {
          teamName: 'local-team',
          displayName: 'Local Team',
          projectPath: '/local/project',
        },
      ],
      teamByName: {
        'local-team': {
          teamName: 'local-team',
          displayName: 'Local Team',
          projectPath: '/local/project',
        },
      },
      teamBySessionId: {},
      globalTasks: [
        {
          id: 'local-task',
          subject: 'Local task',
          status: 'todo',
          teamName: 'local-team',
          teamDisplayName: 'Local Team',
          projectPath: '/local/project',
          comments: [],
        },
      ],
      globalTasksInitialized: true,
      selectedTeamName: 'local-team',
      selectedTeamData: { teamName: 'local-team' },
      teamsProjectNavigationIntent: {
        projectId: 'local-project',
        projectPath: '/local/project',
      },
      teamDataCacheByName: { 'local-team': { teamName: 'local-team' } },
    } as never);

    await store.getState().switchContext('ssh-dev');

    expect(store.getState().activeContextId).toBe('ssh-dev');
    expect(store.getState().teams).toEqual([]);
    expect(store.getState().teamByName).toEqual({});
    expect(store.getState().globalTasks).toEqual([]);
    expect(store.getState().selectedTeamName).toBeNull();
    expect(store.getState().selectedTeamData).toBeNull();
    expect(store.getState().teamsProjectNavigationIntent).toBeNull();
    expect(store.getState().teamDataCacheByName).toEqual({});
    expect(apiMock.teams.list).toHaveBeenCalledTimes(1);
    expect(apiMock.teams.getAllTasks).toHaveBeenCalledTimes(1);
  });

  it('requires a fresh full read after A/B/A while preserving the A draft and pending file registration', async () => {
    const snapshots = new Map<string, unknown>();
    contextStorageMock.saveSnapshot.mockImplementation(async (contextId, snapshot) => {
      snapshots.set(contextId, snapshot);
    });
    contextStorageMock.loadSnapshot.mockImplementation(async (contextId) => {
      return snapshots.get(contextId) ?? (contextId === 'ssh-dev' ? targetSnapshot() : null);
    });

    const identity = { contextId: 'local', teamName: 'alpha', taskId: 'task-a' };
    const tab: Tab = {
      id: 'task-a-tab',
      type: 'team',
      teamName: 'alpha',
      label: 'Task A',
      createdAt: 0,
      taskDetail: { contextId: 'local', taskId: 'task-a' },
    };
    const pane = {
      id: 'pane-default',
      tabs: [tab],
      activeTabId: tab.id,
      selectedTabIds: [tab.id],
      widthFraction: 1,
    };
    const oldFullTask: TeamTaskWithKanban = {
      id: 'task-a',
      subject: 'old full subject',
      status: 'pending',
      comments: [],
    };
    const liveTeamSnapshot: TeamViewSnapshot = {
      teamName: identity.teamName,
      config: { name: identity.teamName },
      tasks: [oldFullTask],
      members: [],
      kanbanState: { teamName: identity.teamName, reviewers: [], tasks: {} },
      processes: [],
    };
    const store = createTestStore();
    store.setState({
      activeContextId: 'local',
      openTabs: [tab],
      activeTabId: tab.id,
      selectedTabIds: [tab.id],
      paneLayout: { focusedPaneId: 'pane-default', panes: [pane] },
      refreshTeamData: vi.fn(async () => {
        acceptTaskDetailLiveTeamSnapshot(
          captureTaskDetailReadScope(identity.teamName, identity.contextId),
          liveTeamSnapshot
        );
        store.setState({
          selectedTeamName: identity.teamName,
          selectedTeamData: liveTeamSnapshot,
          teamDataCacheByName: { [identity.teamName]: liveTeamSnapshot },
        });
      }),
      fetchTeams: vi.fn(async () => undefined),
      fetchAllTasks: vi.fn(async () => undefined),
    });

    apiMock.teams.getTask.mockResolvedValueOnce(oldFullTask);
    await store.getState().ensureTaskDetail(identity);

    const oldEntry = Object.values(store.getState().taskDetailById).find(
      (entry) =>
        entry.identity.contextId === 'local' &&
        entry.identity.teamName === 'alpha' &&
        entry.identity.taskId === 'task-a'
    );
    expect(oldEntry?.phase).toBe('ready');
    expect(oldEntry?.full).toMatchObject({
      id: 'task-a',
      subject: 'old full subject',
      status: 'pending',
    });
    expect(oldEntry?.fullToken?.scope.contextId).toBe('local');
    const oldFullToken = oldEntry?.fullToken;

    store.setState({
      taskDetailResourcesById: {
        'old-resource': {
          identity,
          kind: 'activity',
          signature: 'old-exact-log',
          data: [],
          error: null,
          loading: false,
          loaded: true,
          refreshPending: false,
          sourceRevision: 1,
          scope: {
            contextId: 'local',
            teamName: 'alpha',
            contextEpoch: 1,
            teamStateEpoch: 1,
          },
        },
      },
    });

    const pendingFileId = 'pending-file-a';
    store.getState().updateTaskDetailSessionPart(identity, 'commentText', 'preserved A draft');
    store.getState().beginTaskDetailPendingAttachmentSession(identity, {
      id: pendingFileId,
      filename: 'pending-a.txt',
      mimeType: 'text/plain',
      base64Data: '',
      previewUrl: '',
      size: 5,
    });

    await store.getState().switchContext('ssh-dev');
    expect(store.getState().activeContextId).toBe('ssh-dev');
    expect(store.getState().taskDetailById).toEqual({});
    expect(store.getState().taskDetailResourcesById).toEqual({});

    await store.getState().switchContext('local');
    expect(store.getState().activeContextId).toBe('local');
    const restoredEntry = Object.values(store.getState().taskDetailById).find(
      (entry) =>
        entry.identity.contextId === 'local' &&
        entry.identity.teamName === 'alpha' &&
        entry.identity.taskId === 'task-a'
    );
    expect(restoredEntry).toBeUndefined();

    const demand = selectTaskDetailReadDemands(store.getState()).find(
      (candidate) =>
        candidate.contextId === 'local' &&
        candidate.teamName === 'alpha' &&
        candidate.taskId === 'task-a'
    );
    expect(demand).toMatchObject({ needsRead: true, visible: false });

    const restoredSession = Object.values(store.getState().taskDetailSessionById).find(
      (session) => session.commentText === 'preserved A draft'
    );
    expect(restoredSession?.commentText).toBe('preserved A draft');
    expect(restoredSession?.pendingAttachmentPreparationIds).toEqual([pendingFileId]);
    expect(restoredSession?.pendingAttachments).toMatchObject([
      { id: pendingFileId, filename: 'pending-a.txt' },
    ]);

    apiMock.teams.getTask.mockResolvedValueOnce({
      id: 'task-a',
      subject: 'fresh full subject',
      status: 'in_progress',
      comments: [],
    });
    await store.getState().ensureTaskDetail(identity);
    const freshEntry = Object.values(store.getState().taskDetailById).find(
      (entry) =>
        entry.identity.contextId === 'local' &&
        entry.identity.teamName === 'alpha' &&
        entry.identity.taskId === 'task-a'
    );
    expect(freshEntry?.phase).toBe('ready');
    expect(freshEntry?.full).toMatchObject({
      id: 'task-a',
      subject: 'fresh full subject',
      status: 'in_progress',
    });
    expect(freshEntry?.fullToken?.scope.contextId).toBe('local');
    expect(freshEntry?.fullToken?.scope.contextEpoch).not.toBe(oldFullToken?.scope.contextEpoch);
    expect(freshEntry?.fullToken).not.toBe(oldFullToken);
    expect(Object.values(store.getState().taskDetailResourcesById)).toEqual([]);
  });

  it('updates the active context before slow first-visit project scans can trigger team refreshes', async () => {
    contextStorageMock.loadSnapshot.mockResolvedValue(null);
    const projectScan = deferred<unknown[]>();
    apiMock.getProjects.mockReturnValue(projectScan.promise);
    apiMock.getRepositoryGroups.mockResolvedValue([]);
    const store = createTestStore();
    store.setState({
      activeContextId: 'local',
      teams: [
        {
          teamName: 'local-team',
          displayName: 'Local Team',
          projectPath: '/local/project',
        },
      ],
      globalTasks: [
        {
          id: 'local-task',
          subject: 'Local task',
          status: 'todo',
          teamName: 'local-team',
          teamDisplayName: 'Local Team',
          projectPath: '/local/project',
          comments: [],
        },
      ],
      globalTasksInitialized: true,
    } as never);

    const switchPromise = store.getState().switchContext('ssh-dev');
    await Promise.resolve();
    await Promise.resolve();

    expect(store.getState().activeContextId).toBe('ssh-dev');
    expect(store.getState().isContextSwitching).toBe(true);
    expect(store.getState().teams).toEqual([]);
    expect(store.getState().globalTasks).toEqual([]);

    projectScan.resolve(targetSnapshot().projects);
    await switchPromise;

    expect(store.getState().activeContextId).toBe('ssh-dev');
    expect(store.getState().isContextSwitching).toBe(false);
  });

  it('does not apply a slow background project refresh after the context epoch changes again', async () => {
    const projectScan = deferred<unknown[]>();
    apiMock.getProjects.mockReturnValue(projectScan.promise);
    apiMock.getRepositoryGroups.mockResolvedValue([]);
    const store = createTestStore();
    const localProject = {
      id: 'local-project',
      name: 'Local Project',
      path: '/local/project',
      sessions: [],
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
    };

    const switchPromise = store.getState().switchContext('ssh-dev');
    await Promise.resolve();
    await Promise.resolve();

    expect(store.getState().activeContextId).toBe('ssh-dev');
    expect(store.getState().isContextSwitching).toBe(false);

    invalidateContextScopedRequestEpoch();
    store.setState({
      activeContextId: 'local',
      projects: [localProject],
      repositoryGroups: [],
      isContextSwitching: false,
      targetContextId: null,
    } as never);
    projectScan.resolve([
      {
        id: 'late-ssh-project',
        name: 'Late SSH Project',
        path: '/ssh/late',
        sessions: [],
        createdAt: new Date(0).toISOString(),
        updatedAt: new Date(0).toISOString(),
      },
    ]);
    await switchPromise;

    expect(store.getState().activeContextId).toBe('local');
    expect(store.getState().projects).toEqual([localProject]);
    expect(apiMock.teams.list).not.toHaveBeenCalled();
    expect(apiMock.teams.getAllTasks).not.toHaveBeenCalled();
  });

  it('drops previous-context team and task caches when lazy context initialization changes context', async () => {
    apiMock.context.getActive.mockResolvedValue('ssh-dev');
    const store = createTestStore();
    store.setState({
      activeContextId: 'local',
      projects: [
        {
          id: 'local-project',
          name: 'Local Project',
          path: '/local/project',
          sessions: [],
          createdAt: new Date(0).toISOString(),
          updatedAt: new Date(0).toISOString(),
        },
      ],
      projectsInitialized: true,
      repositoryGroups: [
        {
          id: 'local-repo',
          identity: null,
          name: 'Local Repo',
          totalSessions: 0,
          worktrees: [],
        },
      ],
      repositoryGroupsInitialized: true,
      teams: [
        {
          teamName: 'local-team',
          displayName: 'Local Team',
          projectPath: '/local/project',
        },
      ],
      teamByName: {
        'local-team': {
          teamName: 'local-team',
          displayName: 'Local Team',
          projectPath: '/local/project',
        },
      },
      globalTasks: [
        {
          id: 'local-task',
          subject: 'Local task',
          status: 'todo',
          teamName: 'local-team',
          teamDisplayName: 'Local Team',
          projectPath: '/local/project',
          comments: [],
        },
      ],
      globalTasksInitialized: true,
    } as never);

    await store.getState().initializeContextSystem();

    expect(store.getState().activeContextId).toBe('ssh-dev');
    expect(store.getState().projects).toEqual(targetSnapshot().projects);
    expect(store.getState().projectsInitialized).toBe(true);
    expect(store.getState().repositoryGroups).toEqual([]);
    expect(store.getState().repositoryGroupsInitialized).toBe(true);
    expect(store.getState().teams).toEqual([]);
    expect(store.getState().teamByName).toEqual({});
    expect(store.getState().globalTasks).toEqual([]);
    expect(apiMock.getProjects).toHaveBeenCalledTimes(1);
    expect(apiMock.getRepositoryGroups).toHaveBeenCalledTimes(1);
    expect(apiMock.teams.list).toHaveBeenCalledTimes(1);
    expect(apiMock.teams.getAllTasks).toHaveBeenCalledTimes(1);
  });

  it('clears project and repository loading guards before lazy context initialization refetches', async () => {
    apiMock.context.getActive.mockResolvedValue('ssh-dev');
    const projectScan = deferred<unknown[]>();
    const repositoryScan = deferred<unknown[]>();
    apiMock.getProjects.mockReturnValue(projectScan.promise);
    apiMock.getRepositoryGroups.mockReturnValue(repositoryScan.promise);
    const store = createTestStore();
    store.setState({
      activeContextId: 'local',
      projectsLoading: true,
      repositoryGroupsLoading: true,
    } as never);

    await store.getState().initializeContextSystem();

    expect(apiMock.getProjects).toHaveBeenCalledTimes(1);
    expect(apiMock.getRepositoryGroups).toHaveBeenCalledTimes(1);
    expect(store.getState().projectsLoading).toBe(true);
    expect(store.getState().repositoryGroupsLoading).toBe(true);

    projectScan.resolve([]);
    repositoryScan.resolve([]);
    await Promise.all([projectScan.promise, repositoryScan.promise]);
    await flushMicrotasks();

    expect(store.getState().projectsLoading).toBe(false);
    expect(store.getState().repositoryGroupsLoading).toBe(false);
  });

  it('drops previous-context team and task caches on direct SSH connect', async () => {
    const store = createTestStore();
    store.setState({
      activeContextId: 'local',
      teams: [
        {
          teamName: 'local-team',
          displayName: 'Local Team',
          projectPath: '/local/project',
        },
      ],
      teamByName: {
        'local-team': {
          teamName: 'local-team',
          displayName: 'Local Team',
          projectPath: '/local/project',
        },
      },
      globalTasks: [
        {
          id: 'local-task',
          subject: 'Local task',
          status: 'todo',
          teamName: 'local-team',
          teamDisplayName: 'Local Team',
          projectPath: '/local/project',
          comments: [],
        },
      ],
      globalTasksInitialized: true,
      isContextSwitching: true,
      targetContextId: 'local',
    } as never);

    await store.getState().connectSsh({
      host: 'dev',
      port: 22,
      username: 'me',
      authMethod: 'privateKey',
      privateKeyPath: '/tmp/key',
    });

    expect(store.getState().activeContextId).toBe('ssh-dev');
    expect(store.getState().teams).toEqual([]);
    expect(store.getState().teamByName).toEqual({});
    expect(store.getState().globalTasks).toEqual([]);
    expect(store.getState().isContextSwitching).toBe(false);
    expect(store.getState().targetContextId).toBeNull();
    expect(apiMock.teams.list).toHaveBeenCalledTimes(1);
    expect(apiMock.teams.getAllTasks).toHaveBeenCalledTimes(1);
  });

  it('clears project and repository loading guards before direct SSH connect refetches', async () => {
    const projectScan = deferred<unknown[]>();
    const repositoryScan = deferred<unknown[]>();
    apiMock.getProjects.mockReturnValue(projectScan.promise);
    apiMock.getRepositoryGroups.mockReturnValue(repositoryScan.promise);
    const store = createTestStore();
    store.setState({
      activeContextId: 'local',
      projectsLoading: true,
      repositoryGroupsLoading: true,
    } as never);

    await store.getState().connectSsh({
      host: 'dev',
      port: 22,
      username: 'me',
      authMethod: 'privateKey',
      privateKeyPath: '/tmp/key',
    });

    expect(apiMock.getProjects).toHaveBeenCalledTimes(1);
    expect(apiMock.getRepositoryGroups).toHaveBeenCalledTimes(1);
    expect(store.getState().projectsLoading).toBe(true);
    expect(store.getState().repositoryGroupsLoading).toBe(true);

    projectScan.resolve([]);
    repositoryScan.resolve([]);
    await Promise.all([projectScan.promise, repositoryScan.promise]);
    await flushMicrotasks();

    expect(store.getState().projectsLoading).toBe(false);
    expect(store.getState().repositoryGroupsLoading).toBe(false);
  });

  it('drops previous-context team and task caches on direct SSH disconnect', async () => {
    const store = createTestStore();
    store.setState({
      activeContextId: 'ssh-dev',
      teams: [
        {
          teamName: 'ssh-team',
          displayName: 'SSH Team',
          projectPath: '/ssh/project',
        },
      ],
      teamByName: {
        'ssh-team': {
          teamName: 'ssh-team',
          displayName: 'SSH Team',
          projectPath: '/ssh/project',
        },
      },
      globalTasks: [
        {
          id: 'ssh-task',
          subject: 'SSH task',
          status: 'todo',
          teamName: 'ssh-team',
          teamDisplayName: 'SSH Team',
          projectPath: '/ssh/project',
          comments: [],
        },
      ],
      globalTasksInitialized: true,
      isContextSwitching: true,
      targetContextId: 'local',
    } as never);

    await store.getState().disconnectSsh();

    expect(store.getState().activeContextId).toBe('local');
    expect(store.getState().teams).toEqual([]);
    expect(store.getState().teamByName).toEqual({});
    expect(store.getState().globalTasks).toEqual([]);
    expect(store.getState().isContextSwitching).toBe(false);
    expect(store.getState().targetContextId).toBeNull();
    expect(apiMock.teams.list).toHaveBeenCalledTimes(1);
    expect(apiMock.teams.getAllTasks).toHaveBeenCalledTimes(1);
  });

  it('clears project and repository loading guards before direct SSH disconnect refetches', async () => {
    const projectScan = deferred<unknown[]>();
    const repositoryScan = deferred<unknown[]>();
    apiMock.getProjects.mockReturnValue(projectScan.promise);
    apiMock.getRepositoryGroups.mockReturnValue(repositoryScan.promise);
    const store = createTestStore();
    store.setState({
      activeContextId: 'ssh-dev',
      projectsLoading: true,
      repositoryGroupsLoading: true,
    } as never);

    await store.getState().disconnectSsh();

    expect(apiMock.getProjects).toHaveBeenCalledTimes(1);
    expect(apiMock.getRepositoryGroups).toHaveBeenCalledTimes(1);
    expect(store.getState().projectsLoading).toBe(true);
    expect(store.getState().repositoryGroupsLoading).toBe(true);

    projectScan.resolve([]);
    repositoryScan.resolve([]);
    await Promise.all([projectScan.promise, repositoryScan.promise]);
    await flushMicrotasks();

    expect(store.getState().projectsLoading).toBe(false);
    expect(store.getState().repositoryGroupsLoading).toBe(false);
  });
});
