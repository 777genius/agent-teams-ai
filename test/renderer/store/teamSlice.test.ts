import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

import {
  hostTeamRunId,
  hostTeamSelectionKey,
  parseHostTeamRunId,
} from '@features/agent-backend/contracts';
import {
  isTeamReadUnavailable,
  normalizeTeamAggregateRead,
} from '@shared/utils/normalizeTeamAggregateRead';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { create } from 'zustand';

import { HostTeamOperationError } from '../../../src/features/agent-backend/contracts/taskSubmission';
import {
  captureHostProvisioningMemberSnapshot,
  createHostMemberSpawnStatuses,
  projectHostMemberSpawnStatuses,
} from '../../../src/features/agent-backend/renderer/createHostMemberSpawnStatuses';
import { createHostTeamChanges } from '../../../src/features/agent-backend/renderer/createHostTeamChanges';
import { createHostTeamProvisioning } from '../../../src/features/agent-backend/renderer/createHostTeamProvisioning';
import { projectHostProjectProgress } from '../../../src/features/agent-backend/renderer/hostProjectProvisioningOwner';
import { projectHostProvisioningProgress } from '../../../src/features/agent-backend/renderer/projectHostProvisioningProgress';
import { TeamProductReadOrder } from '../../../src/features/agent-backend/renderer/TeamProductReadOrder';
import {
  acquireComposerSubmission,
  isComposerSubmissionActive,
  releaseComposerSubmission,
  resetComposerSubmissionForTests,
  runComposerSubmission,
} from '../../../src/renderer/components/team/messages/composerSubmission';
import { useComposerSubmissionFeedback } from '../../../src/renderer/components/team/messages/useComposerSubmissionFeedback';
import { getLaunchJoinMilestonesFromMembers } from '../../../src/renderer/components/team/provisioningSteps';
import { createTeamTaskDetailStoreSlices } from '../../../src/renderer/store/slices/taskDetailStoreSlices';
import {
  __getTeamScopedTransientStateForTests,
  __resetTeamSliceModuleStateForTests,
  createTeamSlice,
  getActiveTeamPendingReplyWaits,
  getCurrentProvisioningProgressForTeam,
  hasActiveTeamPendingReplyWait,
  loadPersistedMessagesPanelMode,
  savePersistedMessagesPanelMode,
  selectMemberMessagesForTeamMember,
  selectResolvedMemberForTeamName,
  selectResolvedMembersForTeamName,
  selectTeamDataForName,
  selectTeamMessages,
} from '../../../src/renderer/store/slices/teamSlice';
import { invalidateTeamLocalStateEpoch } from '../../../src/renderer/store/team/teamLocalStateEpoch';
import {
  holdFailedResumeProgress,
  stopHostResume,
} from '../../../src/renderer/store/team/pendingProvisioningRun';
import {
  __resetTeamRefreshFanoutDiagnosticsForTests,
  getTeamRefreshFanoutSnapshotForTests,
  type TeamRefreshFanoutSnapshot,
} from '../../../src/renderer/store/teamRefreshFanoutDiagnostics';
import { invalidateContextScopedRequestEpoch } from '../../../src/renderer/store/utils/contextScopedRequestEpoch';
import { getContextScopedTeamResetState } from '../../../src/renderer/store/utils/stateResetHelpers';
import { composerDraftAddressKey } from '../../../src/renderer/utils/composerDraftIdentity';
import { TEAM_LAUNCH_UNCONFIRMED_MESSAGE } from '../../../src/renderer/utils/memberLaunchFailureReasonText';

import type { BackendConnectionSnapshot } from '../../../src/features/agent-backend/contracts/connections';
import type { BackendLaunchConfigurationView } from '../../../src/features/agent-backend/contracts/launch';
import type {
  AgentBackendApi,
  BackendOperationResult,
} from '../../../src/features/agent-backend/contracts/operations';
import type { ComposerBeginAttemptResult } from '../../../src/renderer/hooks/useComposerDraft';
import type { TeamSlice } from '../../../src/renderer/store/slices/teamSlice';
import type { TeamLaunchParams } from '../../../src/renderer/store/team/teamLaunchParams';
import type { AppState } from '../../../src/renderer/store/types';
import type { ComposerDraftRepository } from '../../../src/renderer/types/composerDraft';
import type {
  CrossTeamSendRequest,
  CrossTeamSendResult,
  GlobalTask,
  InboxMessage,
  KanbanState,
  MemberSpawnStatusEntry,
  MemberSpawnStatusesSnapshot,
  TeamAgentRuntimeResourceSample,
  TeamAgentRuntimeSnapshot,
  TeamConfig,
  TeamMemberSnapshot,
  TeamProvisioningProgress,
  TeamReadUnavailable,
  TeamSummary,
  TeamTaskWithKanban,
  TeamViewSnapshot,
} from '../../../src/shared/types';

const hoisted = vi.hoisted(() => ({
  isElectronMode: vi.fn(() => false),
  useOriginalTeamListUnwrapOnce: false,
  list: vi.fn(),
  getData: vi.fn(),
  getTaskChangePresence: vi.fn(),
  getMessagesPage: vi.fn(),
  getMemberActivityMeta: vi.fn(),
  createTeam: vi.fn(),
  launchTeam: vi.fn(),
  getProjectContextView: vi.fn(),
  getProvisioningStatus: vi.fn(),
  getMemberSpawnStatuses: vi.fn(),
  getTeamAgentRuntime: vi.fn(),
  cancelProvisioning: vi.fn(),
  deleteTeam: vi.fn(),
  restoreTeam: vi.fn(),
  permanentlyDeleteTeam: vi.fn(),
  discardComposerDraftNamespace: vi.fn(),
  captureManualQueueNamespace: vi.fn(),
  discardManualMessageQueueNamespace: vi.fn(),
  sendMessage: vi.fn(),
  sendCrossTeamMessage: vi.fn(),
  listCrossTeamTargets: vi.fn(),
  getOpenCodeRuntimeDeliveryStatus: vi.fn(),
  retryFailedOpenCodeSecondaryLanes: vi.fn(),
  createTask: vi.fn(),
  saveTaskAttachment: vi.fn(),
  addTaskComment: vi.fn(),
  restartMember: vi.fn(),
  skipMemberForLaunch: vi.fn(),
  requestReview: vi.fn(),
  updateKanban: vi.fn(),
  updateToolApprovalSettings: vi.fn(),
  invalidateTaskChangeSummaries: vi.fn(),
  getDeletedTasks: vi.fn(),
  onProvisioningProgress: vi.fn(() => () => undefined),
  capturePostHogEvent: vi.fn(),
}));

const originalWindowAnimationFrame =
  typeof window === 'undefined'
    ? null
    : {
        hasRequest: Object.prototype.hasOwnProperty.call(window, 'requestAnimationFrame'),
        hasCancel: Object.prototype.hasOwnProperty.call(window, 'cancelAnimationFrame'),
        requestAnimationFrame: window.requestAnimationFrame,
        cancelAnimationFrame: window.cancelAnimationFrame,
      };

vi.mock('@renderer/api', () => ({
  isElectronMode: hoisted.isElectronMode,
  api: {
    teams: {
      list: hoisted.list,
      getData: hoisted.getData,
      getTaskChangePresence: hoisted.getTaskChangePresence,
      getMessagesPage: hoisted.getMessagesPage,
      getMemberActivityMeta: hoisted.getMemberActivityMeta,
      createTeam: hoisted.createTeam,
      // Electron's Host teams API returns a fresh dispatcher on each access.
      get launchTeam() {
        return hoisted.launchTeam.bind(undefined);
      },
      getProjectContextView: hoisted.getProjectContextView,
      getProvisioningStatus: hoisted.getProvisioningStatus,
      getMemberSpawnStatuses: hoisted.getMemberSpawnStatuses,
      getTeamAgentRuntime: hoisted.getTeamAgentRuntime,
      cancelProvisioning: hoisted.cancelProvisioning,
      showMessageNotification: vi.fn(async () => undefined),
      deleteTeam: hoisted.deleteTeam,
      restoreTeam: hoisted.restoreTeam,
      permanentlyDeleteTeam: hoisted.permanentlyDeleteTeam,
      sendMessage: hoisted.sendMessage,
      getOpenCodeRuntimeDeliveryStatus: hoisted.getOpenCodeRuntimeDeliveryStatus,
      retryFailedOpenCodeSecondaryLanes: hoisted.retryFailedOpenCodeSecondaryLanes,
      createTask: hoisted.createTask,
      saveTaskAttachment: hoisted.saveTaskAttachment,
      addTaskComment: hoisted.addTaskComment,
      restartMember: hoisted.restartMember,
      skipMemberForLaunch: hoisted.skipMemberForLaunch,
      requestReview: hoisted.requestReview,
      updateKanban: hoisted.updateKanban,
      updateToolApprovalSettings: hoisted.updateToolApprovalSettings,
      getDeletedTasks: hoisted.getDeletedTasks,
      onProvisioningProgress: hoisted.onProvisioningProgress,
    },
    crossTeam: {
      send: hoisted.sendCrossTeamMessage,
      listTargets: hoisted.listCrossTeamTargets,
    },
    review: {
      invalidateTaskChangeSummaries: hoisted.invalidateTaskChangeSummaries,
    },
  },
}));

vi.mock('@features/manual-message-queue', () => ({
  captureManualQueueNamespace: hoisted.captureManualQueueNamespace,
  discardManualMessageQueueNamespace: hoisted.discardManualMessageQueueNamespace,
}));

vi.mock('@renderer/services/composerDraftRepository', () => ({
  composerDraftRepository: {
    discardNamespace: hoisted.discardComposerDraftNamespace,
  },
}));

vi.mock('@renderer/analytics/productAnalytics', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../src/renderer/analytics/productAnalytics')>();
  return {
    ...actual,
    recordAttachmentAttachEnd: (input: Record<string, unknown>) => {
      const mimeTypes = Array.isArray(input.mimeTypes) ? input.mimeTypes : [];
      const mimeType = typeof mimeTypes[0] === 'string' ? mimeTypes[0] : '';
      hoisted.capturePostHogEvent('attachment_management:attach_end', {
        source: input.source,
        success: input.success,
        file_count_bucket: actual.bucketCount(input.fileCount as number | null),
        size_bucket:
          typeof input.totalSizeBytes === 'number' && input.totalSizeBytes > 0
            ? '1_100kb'
            : 'unknown',
        file_type_family: mimeType === 'application/pdf' ? 'document' : 'unknown',
        error_class: input.errorClass,
      });
    },
    recordCrossTeamMessageSend: () => undefined,
    recordTaskFirstOutput: (input: Record<string, unknown>) => {
      hoisted.capturePostHogEvent('task_management:first_output', {
        target_type: input.targetType,
        duration_ms_bucket: actual.bucketDurationMs(input.durationMs as number | null),
        provider: input.provider,
        team_size_bucket: actual.bucketCount(input.teamSize as number | null),
        has_attachments: input.hasAttachments,
        has_task_refs: input.hasTaskRefs,
      });
    },
    recordTeamDelete: () => undefined,
    recordTeamLaunchStepEnd: (input: Record<string, unknown>) => {
      const providerIds = Array.isArray(input.providerIds)
        ? (input.providerIds as (string | null)[])
        : [];
      hoisted.capturePostHogEvent('team_management:launch_step_end', {
        step: input.step,
        success: input.success,
        duration_ms_bucket: actual.bucketDurationMs(input.durationMs as number | null),
        member_count_bucket: actual.bucketCount(input.memberCount as number | null),
        provider_mix:
          providerIds
            .filter(Boolean)
            .sort((left, right) => String(left).localeCompare(String(right)))
            .join('+') || 'unknown',
        error_class: input.errorClass,
        partial_failure: input.partialFailure,
      });
    },
  };
});

vi.mock('@renderer/posthog', () => ({
  capturePostHogEvent: hoisted.capturePostHogEvent,
}));

vi.mock('../../../src/renderer/utils/unwrapIpc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/renderer/utils/unwrapIpc')>();
  return {
    ...actual,
    unwrapIpc: async <T>(operation: string, fn: () => Promise<T>): Promise<T> => {
      if (hoisted.useOriginalTeamListUnwrapOnce && operation === 'team:list') {
        hoisted.useOriginalTeamListUnwrapOnce = false;
        return actual.unwrapIpc(operation, fn);
      }
      try {
        return await fn();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new actual.IpcError('mock-op', message, error);
      }
    },
  };
});

type TeamSliceHarnessState = TeamSlice &
  Pick<
    AppState,
    | 'activeContextId'
    | 'isContextSwitching'
    | 'getAllPaneTabs'
    | 'invalidateTaskChangePresence'
    | 'openTab'
    | 'paneLayout'
    | 'selectedProjectId'
    | 'setActiveTab'
    | 'updateTabLabel'
    | 'warmTaskChangeSummaries'
  > &
  Partial<
    Pick<
      AppState,
      | 'projects'
      | 'repositoryGroups'
      | 'selectedRepositoryId'
      | 'selectedWorktreeId'
      | 'fetchSessionsInitial'
      | 'activeProjectId'
    >
  >;

type TestTabInput = Omit<AppState['paneLayout']['panes'][number]['tabs'][number], 'createdAt'> & {
  createdAt?: number;
};

type TestTab = AppState['paneLayout']['panes'][number]['tabs'][number];

type TeamTaskFixture = Omit<Partial<TeamTaskWithKanban>, 'id'> & Pick<TeamTaskWithKanban, 'id'>;

type GlobalTaskFixture = Omit<Partial<GlobalTask>, 'id' | 'teamName'> &
  Pick<GlobalTask, 'id' | 'teamName'>;

type TeamMemberSnapshotFixture = Omit<Partial<TeamMemberSnapshot>, 'name'> &
  Pick<TeamMemberSnapshot, 'name'>;

type TeamSnapshotFixtureOverrides = Omit<
  Partial<TeamViewSnapshot>,
  'config' | 'kanbanState' | 'members' | 'tasks'
> & {
  config?: Partial<TeamConfig>;
  kanbanState?: Partial<KanbanState>;
  members?: TeamMemberSnapshotFixture[];
  tasks?: TeamTaskFixture[];
};

function createTestTab(tab: TestTabInput): TestTab {
  return { createdAt: 0, ...tab };
}

function createPaneLayout(tabs: TestTabInput[] = []): AppState['paneLayout'] {
  return {
    focusedPaneId: 'pane-default',
    panes: [
      {
        id: 'pane-default',
        widthFraction: 1,
        tabs: tabs.map(createTestTab),
        activeTabId: tabs[0]?.id ?? null,
        selectedTabIds: [],
      },
    ],
  };
}

function createTeamTaskFixture(task: TeamTaskFixture): TeamTaskWithKanban {
  return {
    ...task,
    subject: task.subject ?? task.id,
    status: task.status ?? 'pending',
  };
}

function createGlobalTaskFixture(task: GlobalTaskFixture): GlobalTask {
  return {
    ...task,
    subject: task.subject ?? task.id,
    status: task.status ?? 'pending',
    teamDisplayName: task.teamDisplayName ?? task.teamName,
  };
}

function createTeamMemberSnapshotFixture(member: TeamMemberSnapshotFixture): TeamMemberSnapshot {
  return {
    currentTaskId: null,
    taskCount: 0,
    ...member,
  };
}

function createSliceStore(aggregateReads = false) {
  return create<TeamSliceHarnessState>()(
    (set, get, store) =>
      ({
        ...createTeamSlice(set as never, get as never, store as never),
        ...createTeamTaskDetailStoreSlices(set as never, get as never, store as never),
        activeContextId: 'local',
        isContextSwitching: false,
        paneLayout: createPaneLayout(),
        selectedProjectId: null,
        openTab: vi.fn(),
        setActiveTab: vi.fn(),
        updateTabLabel: vi.fn(),
        getAllPaneTabs: vi.fn(() => []),
        warmTaskChangeSummaries: vi.fn(async () => undefined),
        invalidateTaskChangePresence: vi.fn(),
        ...(aggregateReads
          ? {}
          : {
              fetchTeams: vi.fn(async () => undefined),
              fetchAllTasks: vi.fn(async () => undefined),
            }),
      }) satisfies TeamSliceHarnessState
  );
}

function createTeamSnapshot(overrides: TeamSnapshotFixtureOverrides = {}): TeamViewSnapshot {
  const { config, kanbanState, members, tasks, ...rest } = overrides;
  const teamName = rest.teamName ?? 'my-team';

  return {
    teamName,
    config: { name: 'My Team', ...config },
    tasks: tasks?.map(createTeamTaskFixture) ?? [],
    members: members?.map(createTeamMemberSnapshotFixture) ?? [],
    kanbanState: { teamName, reviewers: [], tasks: {}, ...kanbanState },
    processes: [],
    ...rest,
  };
}

function createMemberSpawnStatus(
  overrides: Partial<MemberSpawnStatusEntry> = {}
): MemberSpawnStatusEntry {
  return {
    status: 'online',
    launchState: 'confirmed_alive',
    error: undefined,
    updatedAt: '2026-03-12T10:00:00.000Z',
    runtimeAlive: true,
    livenessSource: 'heartbeat',
    bootstrapConfirmed: true,
    hardFailure: false,
    firstSpawnAcceptedAt: '2026-03-12T09:59:30.000Z',
    lastHeartbeatAt: '2026-03-12T10:00:00.000Z',
    ...overrides,
  };
}

function createMemberSpawnSnapshot(
  overrides: Partial<MemberSpawnStatusesSnapshot> = {}
): MemberSpawnStatusesSnapshot {
  return {
    runId: 'runtime-run',
    teamLaunchState: 'clean_success',
    launchPhase: 'finished',
    expectedMembers: ['alice'],
    updatedAt: '2026-03-12T10:00:00.000Z',
    summary: {
      confirmedCount: 1,
      pendingCount: 0,
      failedCount: 0,
      runtimeAlivePendingCount: 0,
    },
    source: 'merged',
    statuses: { alice: createMemberSpawnStatus() },
    ...overrides,
  };
}

function createDeferredPromise<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function defineWindowAnimationFrame(
  requestAnimationFrame: ((callback: FrameRequestCallback) => number) | undefined,
  cancelAnimationFrame: ((handle: number) => void) | undefined
): void {
  if (typeof window === 'undefined') {
    return;
  }
  if (requestAnimationFrame === undefined) {
    delete (window as Partial<Window>).requestAnimationFrame;
  } else {
    Object.defineProperty(window, 'requestAnimationFrame', {
      configurable: true,
      writable: true,
      value: requestAnimationFrame,
    });
  }
  if (cancelAnimationFrame === undefined) {
    delete (window as Partial<Window>).cancelAnimationFrame;
  } else {
    Object.defineProperty(window, 'cancelAnimationFrame', {
      configurable: true,
      writable: true,
      value: cancelAnimationFrame,
    });
  }
}

function restoreWindowAnimationFrame(): void {
  if (typeof window === 'undefined' || originalWindowAnimationFrame === null) {
    return;
  }
  defineWindowAnimationFrame(
    originalWindowAnimationFrame.hasRequest
      ? originalWindowAnimationFrame.requestAnimationFrame
      : undefined,
    originalWindowAnimationFrame.hasCancel
      ? originalWindowAnimationFrame.cancelAnimationFrame
      : undefined
  );
}

function stubAnimationFrameWithTimer(): void {
  defineWindowAnimationFrame(
    (callback) => setTimeout(() => callback(Date.now()), 16) as unknown as number,
    (handle) => clearTimeout(handle as unknown as ReturnType<typeof setTimeout>)
  );
}

function stubAnimationFrameNeverFires(): void {
  defineWindowAnimationFrame(
    () => 1,
    () => undefined
  );
}

async function flushPostPaintTeamEnrichments(): Promise<void> {
  await vi.advanceTimersByTimeAsync(16);
  await vi.runOnlyPendingTimersAsync();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

async function flushAsyncWork(): Promise<void> {
  await flushMicrotasks();
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
  await flushMicrotasks();
}

function createRuntimeSnapshot(
  overrides: Partial<TeamAgentRuntimeSnapshot> = {}
): TeamAgentRuntimeSnapshot {
  return {
    teamName: 'my-team',
    updatedAt: '2026-03-12T10:00:00.000Z',
    runId: 'runtime-run',
    members: {
      alice: {
        memberName: 'alice',
        alive: true,
        restartable: true,
        backendType: 'tmux',
        pid: 4242,
        runtimeModel: 'gpt-5.4-mini',
        rssBytes: 256 * 1024 * 1024,
        updatedAt: '2026-03-12T10:00:00.000Z',
      },
    },
    ...overrides,
  };
}

describe('teamSlice actions', () => {
  it('reuses the existing team tab instead of opening a second one', () => {
    const store = createSliceStore();
    const existing = createTestTab({
      id: 'team-tab',
      type: 'team',
      teamName: 'builders',
      label: 'Builders',
    });
    store.setState({
      getAllPaneTabs: vi.fn(() => [existing]),
      projects: [
        {
          id: 'current-project',
          path: '/TEST/current-project',
          name: 'current-project',
          sessions: [],
          totalSessions: 0,
          createdAt: 0,
          mostRecentSession: 0,
        },
      ],
      selectedProjectId: 'current-project',
      teamByName: {
        builders: {
          teamName: 'builders',
          displayName: 'Builders',
          description: '',
          memberCount: 0,
          taskCount: 0,
          lastActivity: null,
          projectContextMode: 'per_project',
        },
      } as AppState['teamByName'],
    });
    store.getState().openTeamTab('builders', '/TEST/current-project');
    expect(store.getState().setActiveTab).toHaveBeenCalledWith('team-tab');
    expect(store.getState().openTab).not.toHaveBeenCalled();
  });

  it('selects a grouped worktree before opening the logical project team tab', () => {
    const store = createSliceStore();
    const fetchSessionsInitial = vi.fn().mockResolvedValue(undefined);
    store.setState({
      projects: [],
      repositoryGroups: [
        {
          id: 'repo-b',
          identity: null,
          name: 'B',
          mostRecentSession: 0,
          totalSessions: 0,
          worktrees: [
            {
              id: 'worktree-b',
              path: '/TEST/project-b',
              name: 'project-b',
              isMainWorktree: false,
              source: 'git',
              sessions: [],
              totalSessions: 0,
              createdAt: 1,
            },
          ],
        },
      ] as AppState['repositoryGroups'],
      selectedProjectId: 'unrelated-project',
      selectedWorktreeId: null,
      selectedRepositoryId: null,
      fetchSessionsInitial,
    });
    store.getState().openTeamTab('builders', '/TEST/project-b');
    expect(store.getState()).toMatchObject({
      selectedRepositoryId: 'repo-b',
      selectedWorktreeId: 'worktree-b',
      selectedProjectId: 'worktree-b',
      activeProjectId: 'worktree-b',
    });
    expect(fetchSessionsInitial).toHaveBeenCalledWith('worktree-b');
    expect(store.getState().openTab).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'team',
        teamName: 'builders',
      })
    );
  });

  it('addresses group tasks to the existing team tab and consumes only the newest intent', () => {
    const store = createSliceStore();
    const existing = createTestTab({
      id: 'other-pane-team',
      type: 'team',
      label: 'Target',
      teamName: 'target',
    });
    store.setState({ kanbanFilterQuery: 'stale search', getAllPaneTabs: vi.fn(() => [existing]) });
    store.getState().showGroupTasks('target', 'group-a');
    const first = store.getState().groupTaskNavigation!;
    expect(first).toMatchObject({ contextId: 'local', teamName: 'target', groupChatId: 'group-a' });
    expect(store.getState().setActiveTab).toHaveBeenCalledWith(existing.id);
    expect(store.getState().openTab).not.toHaveBeenCalled();
    expect(store.getState().kanbanFilterQuery).toBeNull();
    store.setState({ activeContextId: 'test-root' });
    store.getState().showGroupTasks('target', 'group-b');
    const second = store.getState().groupTaskNavigation!;
    expect(second.token).not.toBe(first.token);
    expect(second.contextId).toBe('test-root');
    store.getState().consumeGroupTaskNavigation(first.token);
    expect(store.getState().groupTaskNavigation).toBe(second);
    store.getState().consumeGroupTaskNavigation(second.token);
    expect(store.getState().groupTaskNavigation).toBeNull();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    __resetTeamSliceModuleStateForTests();
    __resetTeamRefreshFanoutDiagnosticsForTests();
    hoisted.list.mockResolvedValue([]);
    hoisted.getData.mockResolvedValue(createTeamSnapshot());
    hoisted.getTaskChangePresence.mockResolvedValue({});
    hoisted.getMessagesPage.mockResolvedValue({
      messages: [],
      nextCursor: null,
      hasMore: false,
      feedRevision: 'rev-1',
    });
    hoisted.getMemberActivityMeta.mockResolvedValue({
      teamName: 'my-team',
      computedAt: '2026-03-12T10:00:00.000Z',
      members: {},
      feedRevision: 'rev-1',
    });
    hoisted.sendMessage.mockResolvedValue({ deliveredToInbox: true, messageId: 'm1' });
    hoisted.sendCrossTeamMessage.mockResolvedValue({
      deliveredToInbox: true,
      messageId: 'cross-1',
      toTeam: 'team-b',
      toMember: 'bob',
    });
    hoisted.listCrossTeamTargets.mockResolvedValue([]);
    hoisted.getOpenCodeRuntimeDeliveryStatus.mockResolvedValue(null);
    hoisted.createTask.mockResolvedValue({
      id: 'task-1',
      subject: 'Task',
      status: 'in_progress',
      owner: 'alice',
      createdAt: '2026-03-12T10:00:00.000Z',
      updatedAt: '2026-03-12T10:00:00.000Z',
      comments: [],
      attachments: [],
      historyEvents: [],
    });
    hoisted.saveTaskAttachment.mockResolvedValue(undefined);
    hoisted.addTaskComment.mockResolvedValue({
      id: 'comment-1',
      author: 'user',
      text: 'comment',
      createdAt: '2026-03-12T10:00:00.000Z',
      type: 'regular',
    });
    hoisted.requestReview.mockResolvedValue(undefined);
    hoisted.updateKanban.mockResolvedValue(undefined);
    hoisted.updateToolApprovalSettings.mockResolvedValue(undefined);
    hoisted.getDeletedTasks.mockResolvedValue([]);
    hoisted.createTeam.mockResolvedValue({ runId: 'run-1' });
    hoisted.launchTeam.mockResolvedValue({ runId: 'run-1' });
    hoisted.getProjectContextView.mockImplementation(async (teamName: string) => ({
      mode: 'shared',
      state: 'ready',
      executionTeamName: teamName,
    }));
    hoisted.invalidateTaskChangeSummaries.mockResolvedValue(undefined);
    hoisted.getProvisioningStatus.mockResolvedValue({
      runId: 'run-1',
      teamName: 'my-team',
      state: 'spawning',
      message: 'Starting',
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    hoisted.getMemberSpawnStatuses.mockResolvedValue({ statuses: {}, runId: null });
    hoisted.getTeamAgentRuntime.mockResolvedValue(
      createRuntimeSnapshot({ runId: null, members: {} })
    );
    hoisted.cancelProvisioning.mockResolvedValue(undefined);
    hoisted.deleteTeam.mockResolvedValue(undefined);
    hoisted.restoreTeam.mockResolvedValue(undefined);
    hoisted.permanentlyDeleteTeam.mockResolvedValue(undefined);
    hoisted.discardComposerDraftNamespace.mockResolvedValue('discarded');
    hoisted.captureManualQueueNamespace.mockResolvedValue({
      transport: 'desktop-local-teams-v1',
      root: '/original/.claude',
      contextId: 'local',
      host: null,
      teamName: 'my-team',
    });
    hoisted.discardManualMessageQueueNamespace.mockResolvedValue(undefined);
    hoisted.retryFailedOpenCodeSecondaryLanes.mockResolvedValue({
      attempted: [],
      confirmed: [],
      pending: [],
      failed: [],
      skipped: [],
    });
    hoisted.restartMember.mockResolvedValue({ status: 'restarted' });
    hoisted.skipMemberForLaunch.mockResolvedValue(undefined);
    window.localStorage.removeItem('team:messagesPanelMode');
    for (let i = window.localStorage.length - 1; i >= 0; i--) {
      const key = window.localStorage.key(i);
      if (
        key?.startsWith('team:launchParams:') ||
        key?.startsWith('team:toolApprovalSettings:') ||
        key === 'team:toolApprovalSettings'
      ) {
        window.localStorage.removeItem(key);
      }
    }
  });

  afterEach(() => {
    restoreWindowAnimationFrame();
    vi.useRealTimers();
  });

  it('normalizes complete arrays and matches only the original unavailable Team or owner', () => {
    const items = [createGlobalTaskFixture({ id: 'TEST-task', teamName: 'TEST-team' })];
    expect(normalizeTeamAggregateRead(items)).toEqual({ items, unavailable: [] });
    expect(normalizeTeamAggregateRead(items).items).toBe(items);
    const unavailable: TeamReadUnavailable[] = [
      { kind: 'owner', ownerResourceRef: 'TEST-owner-a', code: 'unavailable', outcome: 'unknown' },
      {
        kind: 'team',
        teamName: 'TEST-team-b',
        displayName: 'Team B',
        code: 'busy',
        outcome: 'rejected',
      },
    ];
    const partial = { items, unavailable };
    expect(normalizeTeamAggregateRead(partial)).toBe(partial);
    expect(isTeamReadUnavailable(unavailable, { teamName: 'TEST-team-b' })).toBe(true);
    expect(
      isTeamReadUnavailable(unavailable, {
        teamName: 'TEST-team-a',
        ownerResourceRef: 'TEST-owner-a',
      })
    ).toBe(true);
    expect(isTeamReadUnavailable(unavailable, { teamName: 'TEST-team-a' })).toBe(false);
    expect(
      isTeamReadUnavailable(unavailable, {
        teamName: 'TEST-team-a',
        ownerResourceRef: 'TEST-owner-b',
      })
    ).toBe(false);
  });

  it('keeps healthy Teams and the original notice through repeated owner outages and a failed refresh', async () => {
    const store = createSliceStore(true);
    const a: TeamSummary = {
      teamName: 'TEST-team-a',
      displayName: 'Team A',
      description: '',
      memberCount: 1,
      taskCount: 1,
      lastActivity: null,
      ownerResourceRef: 'TEST-owner-a',
      leadSessionId: 'TEST-session-a',
    };
    const b: TeamSummary = {
      ...a,
      teamName: 'TEST-team-b',
      displayName: 'Team B',
      ownerResourceRef: 'TEST-owner-b',
      leadSessionId: 'TEST-session-b',
    };
    const sibling = {
      ...a,
      teamName: 'TEST-team-a-without-notice',
      leadSessionId: 'TEST-sibling-session',
    };
    const notice: TeamSlice['teamManagementNoticeByTeam'][string] = {
      operationId: 'TEST-original-edit',
      committedAt: '2026-11-15T00:00:00.000Z',
      kind: 'edited',
      changedFields: ['description'],
      context: {
        appInstanceId: 'TEST-app',
        dataRootFingerprint: 'TEST-root',
        connectionGeneration: 1,
      },
    };
    const unavailable: TeamReadUnavailable[] = [
      { kind: 'owner', ownerResourceRef: 'TEST-owner-a', code: 'unavailable', outcome: 'unknown' },
    ];
    hoisted.list.mockResolvedValueOnce([a, b, sibling]);
    await store.getState().fetchTeams();
    store.setState({
      selectedTeamName: a.teamName,
      teamManagementNoticeByTeam: { [a.teamName]: notice },
    });
    const publications: { names: string[]; unavailable: TeamReadUnavailable[] }[] = [];
    const unsubscribe = store.subscribe((state) =>
      publications.push({
        names: state.teams.map((team) => team.teamName),
        unavailable: state.teamsUnavailable,
      })
    );
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      hoisted.list.mockResolvedValueOnce({ items: [b], unavailable });
      await store.getState().fetchTeams();
      const accepted = store.getState();
      expect(accepted.teams).toEqual([b]);
      expect(accepted.teamsUnavailable).toEqual(unavailable);
      expect(accepted.teamByName[a.teamName]).toEqual(a);
      expect(accepted.teamByName[sibling.teamName]).toBeUndefined();
      expect(accepted.teamBySessionId[a.leadSessionId!]).toBeUndefined();
      expect(accepted.teamBySessionId[b.leadSessionId!]).toEqual(b);
      expect(accepted.teamManagementNoticeByTeam[a.teamName]).toBe(notice);

      hoisted.list.mockResolvedValueOnce({
        items: [{ ...b }],
        unavailable: structuredClone(unavailable),
      });
      await store.getState().fetchTeams();
      expect(store.getState().teams).toBe(accepted.teams);
      expect(store.getState().teamsUnavailable).toBe(accepted.teamsUnavailable);
      expect(store.getState().teamManagementNoticeByTeam[a.teamName]).toBe(notice);

      hoisted.useOriginalTeamListUnwrapOnce = true;
      hoisted.list.mockRejectedValueOnce(new Error('TEST original registry failed'));
      await store.getState().fetchTeams();
      expect(store.getState().teams).toBe(accepted.teams);
      expect(store.getState().teamsUnavailable).toBe(accepted.teamsUnavailable);
      // One failed refresh of a loaded list shows no error; a second in a row does.
      expect(store.getState().teamsError).toBeNull();
      hoisted.useOriginalTeamListUnwrapOnce = true;
      hoisted.list.mockRejectedValueOnce(new Error('TEST original registry failed'));
      await store.getState().fetchTeams();
      expect(store.getState().teamsError).toBe('TEST original registry failed');
      expect(consoleError).toHaveBeenCalledTimes(2);
      expect(consoleError).toHaveBeenCalledWith(
        '[Renderer:unwrapIpc]',
        '[team:list] TEST original registry failed'
      );

      hoisted.list.mockResolvedValueOnce([b]);
      await store.getState().fetchTeams();
      expect(store.getState().teamsUnavailable).toEqual([]);
      expect(store.getState().teamsError).toBeNull();
      expect(store.getState().teamByName[a.teamName]).toBeUndefined();
      expect(store.getState().teamManagementNoticeByTeam[a.teamName]).toBeUndefined();
      expect(store.getState().selectedTeamName).toBe(a.teamName);
      expect(
        publications.filter((row) => row.unavailable.length > 0).length
      ).toBeGreaterThanOrEqual(2);
      for (const publication of publications.filter((row) => row.unavailable.length > 0)) {
        expect(publication.names).toEqual([b.teamName]);
      }
      expect(hoisted.list).toHaveBeenCalledTimes(6);
    } finally {
      hoisted.useOriginalTeamListUnwrapOnce = false;
      unsubscribe();
      consoleError.mockRestore();
    }
  });

  describe('a Host run retried after a member failure', () => {
    const handleId = 'TEST-retry-team';
    const team = hostTeamSelectionKey(handleId);
    const runId = hostTeamRunId(handleId, 'TEST-launch', 'TEST-revision');
    const at = (state: TeamProvisioningProgress['state'], second: number) =>
      projectHostProjectProgress(
        {
          runId,
          teamName: team,
          state,
          message: state,
          startedAt: '2026-12-25T10:00:00.000Z',
          updatedAt: `2026-12-25T10:00:0${second}.000Z`,
          ...(state === 'failed' ? { error: 'TEST member failed' } : {}),
        },
        { state: 'ready', bindings: [{ handle: { handleId }, label: 'TEST team', members: [] }] },
        () => undefined
      );

    it('turns ready on newer progress, and then ignores an older failure', () => {
      const store = createSliceStore(true);
      store.getState().onProvisioningProgress(at('failed', 1));
      expect(store.getState().provisioningRuns[runId]?.state).toBe('failed');
      store.getState().onProvisioningProgress(at('ready', 3));
      expect(store.getState().provisioningRuns[runId]?.state).toBe('ready');
      expect(store.getState().currentProvisioningRunIdByTeam[team]).toBe(runId);
      expect(store.getState().provisioningErrorByTeam[team] ?? null).toBeNull();
      store.getState().onProvisioningProgress(at('failed', 2));
      expect(store.getState().provisioningRuns[runId]?.state).toBe('ready');
    });
  });

  describe('a Host resume settling its launch card', () => {
    const team = 'TEST-resume-team';
    const run = (state: TeamProvisioningProgress['state']): TeamProvisioningProgress => ({
      runId: 'TEST-run',
      teamName: team,
      state,
      message: state,
      startedAt: '2026-12-25T10:00:00.000Z',
      updatedAt: '2026-12-25T10:00:01.000Z',
    });
    const start = (state: TeamProvisioningProgress['state']) => {
      const store = createSliceStore(true);
      store.setState({
        provisioningRuns: { 'TEST-run': run(state) },
        currentProvisioningRunIdByTeam: { [team]: 'TEST-run' },
      });
      return store;
    };
    const settled = async (store: ReturnType<typeof start>) => {
      await vi.waitFor(() =>
        expect(
          Object.keys(store.getState().provisioningRuns).some((id) => id.startsWith('pending:'))
        ).toBe(false)
      );
    };

    it('accepts the resumed run again after a later launch attempt had retired it', async () => {
      const store = createSliceStore(true);
      store.setState({
        ignoredProvisioningRunIds: { 'TEST-run': team, 'TEST-other': team },
        ignoredRuntimeRunIds: { 'TEST-run': team },
        provisioningStartedAtFloorByTeam: { [team]: '2026-12-25T11:00:00.000Z' },
      });
      const { settle } = store.getState().beginHostResume(team, 'TEST-run');
      store.getState().onProvisioningProgress(run('assembling'));
      expect(store.getState().currentProvisioningRunIdByTeam[team]).toBe('TEST-run');
      expect(store.getState().ignoredProvisioningRunIds).toEqual({ 'TEST-other': team });
      settle();
      await settled(store);
    });

    it('reads the final state back after a failed run of the same id', async () => {
      const store = start('failed');
      const { settle } = store.getState().beginHostResume(team);
      expect(store.getState().provisioningRuns['TEST-run']).toBeUndefined();
      hoisted.getProvisioningStatus.mockResolvedValueOnce(run('ready'));
      settle();
      await settled(store);
      expect(store.getState().provisioningRuns['TEST-run']?.state).toBe('ready');
      expect(store.getState().currentProvisioningRunIdByTeam[team]).toBe('TEST-run');
    });

    it('ends a resume whose members came back stopped as a failed launch, not an endless one', async () => {
      const store = createSliceStore(true);
      const { settle } = store.getState().beginHostResume(team, 'TEST-run');
      store.getState().onProvisioningProgress(run('disconnected'));
      settle(0, { error: 'TEST members failed', failed: true });
      await settled(store);
      expect(store.getState().provisioningRuns['TEST-run']).toMatchObject({
        state: 'failed',
        error: 'TEST members failed',
      });
      expect(store.getState().provisioningErrorByTeam[team]).toBe('TEST members failed');
    });

    it('gives the replaced run back when every read fails, whatever state it had', async () => {
      for (const state of ['failed', 'ready'] as const) {
        const store = start(state);
        const { settle } = store.getState().beginHostResume(team);
        hoisted.getProvisioningStatus.mockRejectedValue(new Error('TEST read failed'));
        settle();
        await settled(store);
        expect(store.getState().provisioningRuns['TEST-run']?.state).toBe(state);
        expect(store.getState().currentProvisioningRunIdByTeam[team]).toBe('TEST-run');
      }
      hoisted.getProvisioningStatus.mockReset();
    });

    it('keeps the failure that stood through the resume when the read fails', async () => {
      const store = start('ready');
      const { settle } = store.getState().beginHostResume(team);
      // Progress arrives while the resume runs: a failure is held, not shown.
      store.getState().onProvisioningProgress(run('failed'));
      hoisted.getProvisioningStatus.mockRejectedValue(new Error('TEST read failed'));
      settle();
      await settled(store);
      expect(store.getState().provisioningRuns['TEST-run']?.state).toBe('failed');
      hoisted.getProvisioningStatus.mockReset();
    });

    it('keeps a failure that arrived after the run moved on to assembling', async () => {
      const store = start('failed');
      const { settle } = store.getState().beginHostResume(team);
      store.getState().onProvisioningProgress(run('assembling'));
      // Host-owned progress is held by the resume; the store route for it needs a verified owner.
      expect(holdFailedResumeProgress({ ...run('failed'), error: 'TEST member failed' })).toBe(
        true
      );
      expect(store.getState().provisioningRuns['TEST-run']?.state).toBe('assembling');
      hoisted.getProvisioningStatus.mockRejectedValue(new Error('TEST read failed'));
      settle();
      await vi.waitFor(() =>
        expect(store.getState().provisioningRuns['TEST-run']?.state).toBe('failed')
      );
      expect(store.getState().provisioningErrorByTeam[team]).toBe('TEST member failed');
      hoisted.getProvisioningStatus.mockReset();
    });

    it('does not write a stale failure over a state that arrived while the card was kept', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout'] });
      try {
        const store = start('failed');
        const { settle } = store.getState().beginHostResume(team);
        expect(holdFailedResumeProgress({ ...run('failed'), error: 'TEST old failure' })).toBe(
          true
        );
        hoisted.getProvisioningStatus.mockRejectedValue(new Error('TEST read failed'));
        settle(60_000);
        await vi.advanceTimersByTimeAsync(0);
        // Both reads failed and the card is kept; the run then moves on and retires the failure.
        holdFailedResumeProgress(run('assembling'));
        store.getState().onProvisioningProgress(run('assembling'));
        store.getState().onProvisioningProgress(run('ready'));
        await vi.advanceTimersByTimeAsync(60_000);
        expect(store.getState().provisioningRuns['TEST-run']?.state).toBe('ready');
        expect(store.getState().provisioningErrorByTeam[team]).toBeUndefined();
      } finally {
        hoisted.getProvisioningStatus.mockReset();
        vi.useRealTimers();
      }
    });

    it('writes nothing about a resume into another app context', async () => {
      const store = start('failed');
      const card = store.getState().beginHostResume(team);
      expect(card.isCurrent()).toBe(true);
      store.setState({ activeContextId: 'TEST-other-context' });
      expect(card.isCurrent()).toBe(false);
      const before = store.getState();
      hoisted.getProvisioningStatus.mockClear();
      card.settle(0, { error: 'TEST still starting', failed: false });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(store.getState().provisioningErrorByTeam).toBe(before.provisioningErrorByTeam);
      expect(store.getState().provisioningRuns).toBe(before.provisioningRuns);
      expect(hoisted.getProvisioningStatus).not.toHaveBeenCalled();
    });

    it('stops the resume behind a cancelled card and cancels the run of the owner', async () => {
      const store = start('failed');
      const card = store.getState().beginHostResume(team, 'TEST-owner-run');
      const shown = store.getState().currentProvisioningRunIdByTeam[team]!;
      hoisted.cancelProvisioning.mockResolvedValueOnce(undefined);
      await store.getState().cancelProvisioning(shown);
      expect(card.isCurrent()).toBe(false);
      expect(hoisted.cancelProvisioning).toHaveBeenLastCalledWith('TEST-owner-run');
      card.settle();
    });

    describe('with progress carrying a verified Host owner', () => {
      const handleId = 'TEST-owner-team';
      const ownerTeam = hostTeamSelectionKey(handleId);
      const ownerRun = hostTeamRunId(handleId, 'TEST-launch', 'TEST-revision');
      const snapshot: BackendConnectionSnapshot = {
        state: 'ready',
        bindings: [{ handle: { handleId }, label: 'TEST team', members: [] }],
      };
      const owned = (state: TeamProvisioningProgress['state'], isCurrent: () => boolean) =>
        projectHostProjectProgress(
          {
            runId: ownerRun,
            teamName: ownerTeam,
            state,
            message: state,
            startedAt: '2026-12-25T10:00:00.000Z',
            updatedAt: '2026-12-25T10:00:01.000Z',
          },
          snapshot,
          () => {
            if (!isCurrent()) throw new Error('TEST context changed');
          }
        );
      const begin = () => {
        const store = createSliceStore(true);
        const first = owned('failed', () => true);
        store.setState({
          provisioningRuns: { [ownerRun]: first },
          currentProvisioningRunIdByTeam: { [ownerTeam]: ownerRun },
        });
        return { store, settle: store.getState().beginHostResume(ownerTeam).settle };
      };

      /** One owner observation: `lead` plus teammates, as the launch poll delivers it. */
      const observe = (
        teammates: Record<string, 'ready' | 'stopped' | 'starting'>,
        options: { roster?: string; admitted?: boolean; at?: number } = {}
      ): TeamProvisioningProgress => {
        const rows = Object.entries<'ready' | 'stopped' | 'starting'>({
          lead: 'ready',
          ...teammates,
        });
        const roster = options.roster ?? 'TEST-revision';
        const at = Date.parse('2026-12-25T10:00:05.000Z') + (options.at ?? 0);
        const ready = rows.filter(([, status]) => status === 'ready').length;
        const view: BackendLaunchConfigurationView = {
          members: rows.map(([label]) => ({
            memberId: `TEST-${label}`,
            label,
            role: label === 'lead' ? 'lead' : 'member',
            selected: null,
          })),
          launch: {
            launchId: 'TEST-launch',
            rosterRevision: roster,
            startedAtMs: Date.parse('2026-12-25T10:00:00.000Z'),
            observedAtMs: at,
            status: ready === rows.length ? 'ready' : 'partial',
            ready,
            expected: rows.length,
            retryCapability: 'same-binding-no-allocation-only',
            ...(options.admitted
              ? { admission: { commandId: 'TEST-start', sourceRosterRevision: 'TEST-revision' } }
              : {}),
            members: rows.map(([label, status]) => ({
              memberId: `TEST-${label}`,
              generation: 'TEST-generation',
              attemptId: `TEST-attempt-${label}`,
              status:
                status === 'ready'
                  ? 'ready'
                  : status === 'stopped'
                    ? 'failed'
                    : 'pending-bootstrap',
              nativeReady: status === 'ready',
              usable: status === 'ready',
              controlAvailable: status === 'ready',
              noAllocation: false,
              reason: status === 'stopped' ? 'explicit-stop' : 'context-applied',
            })),
          },
        };
        const current = () => {};
        return captureHostProvisioningMemberSnapshot(
          projectHostProjectProgress(
            projectHostProvisioningProgress(handleId, view),
            snapshot,
            current
          ),
          projectHostMemberSpawnStatuses(handleId, view),
          current
        );
      };
      const joined = (store: ReturnType<typeof createSliceStore>) =>
        getLaunchJoinMilestonesFromMembers({
          members: [],
          memberSpawnStatuses: store.getState().memberSpawnStatusesByTeam[ownerTeam],
          memberSpawnSnapshot: store.getState().memberSpawnSnapshotsByTeam[ownerTeam],
        });

      it.each([true, false])(
        'counts a teammate added to the running launch (admitted: %s)',
        (admitted) => {
          const store = createSliceStore(true);
          const report = (progress: TeamProvisioningProgress) =>
            store.getState().onProvisioningProgress(progress);
          report(observe({ alice: 'ready' }, { admitted }));
          expect(joined(store)).toMatchObject({
            expectedTeammateCount: 1,
            heartbeatConfirmedCount: 1,
          });
          const after = { admitted, roster: 'TEST-revision-2' };
          report(observe({ alice: 'ready', bob: 'starting' }, { ...after, at: 1_000 }));
          report(observe({ alice: 'ready', bob: 'ready' }, { ...after, at: 2_000 }));
          expect(joined(store)).toMatchObject({
            expectedTeammateCount: 2,
            heartbeatConfirmedCount: 2,
          });
          const run = store.getState().currentProvisioningRunIdByTeam[ownerTeam]!;
          expect(store.getState().provisioningRuns[run]?.state).toBe('ready');
        }
      );

      it('names the member the owner refused to restore, even when that shows only later', async () => {
        const store = createSliceStore(true);
        const { settle } = store.getState().beginHostResume(ownerTeam, ownerRun);
        const error = 'TEST bob was refused';
        // The lead is still starting when the resume ends at the refused teammate.
        hoisted.getProvisioningStatus.mockResolvedValue(
          observe({ alice: 'starting', bob: 'stopped' })
        );
        settle(0, { error, failed: true, memberName: 'bob' });
        await vi.waitFor(() =>
          expect(store.getState().currentProvisioningRunIdByTeam[ownerTeam]).toBe(ownerRun)
        );
        expect(store.getState().provisioningRuns[ownerRun]?.state).toBe('assembling');
        expect(store.getState().memberSpawnStatusesByTeam[ownerTeam]?.bob).toMatchObject({
          launchState: 'failed_to_start',
          hardFailureReason: error,
        });
        store
          .getState()
          .onProvisioningProgress(observe({ alice: 'ready', bob: 'stopped' }, { at: 1_000 }));
        expect(store.getState().provisioningRuns[ownerRun]).toMatchObject({
          state: 'ready',
          messageSeverity: 'warning',
          message: error,
        });
        // A Stop ends the notice about the earlier resume.
        stopHostResume(ownerTeam);
        store
          .getState()
          .onProvisioningProgress(observe({ alice: 'stopped', bob: 'stopped' }, { at: 2_000 }));
        expect(store.getState().provisioningRuns[ownerRun]).toMatchObject({
          state: 'ready',
          message: 'Some team members were stopped.',
        });
        hoisted.getProvisioningStatus.mockReset();
      });

      it('holds a verified failure and writes it back when the reads fail', async () => {
        const { store, settle } = begin();
        store.getState().onProvisioningProgress(owned('failed', () => true));
        expect(store.getState().provisioningRuns[ownerRun]).toBeUndefined();
        hoisted.getProvisioningStatus.mockRejectedValue(new Error('TEST read failed'));
        settle();
        await vi.waitFor(() =>
          expect(store.getState().provisioningRuns[ownerRun]?.state).toBe('failed')
        );
        hoisted.getProvisioningStatus.mockReset();
      });

      it('keeps the held failure when the context changes during the read', async () => {
        const { store, settle } = begin();
        store.getState().onProvisioningProgress(owned('failed', () => true));
        let current = true;
        hoisted.getProvisioningStatus.mockImplementation(async () => {
          const progress = owned('ready', () => current);
          current = false;
          return progress;
        });
        settle();
        await vi.waitFor(() =>
          expect(store.getState().provisioningRuns[ownerRun]?.state).toBe('failed')
        );
        hoisted.getProvisioningStatus.mockReset();
      });
    });

    it('lets a second click inherit the run of the first while its card is still up', async () => {
      const store = start('failed');
      const first = store.getState().beginHostResume(team);
      hoisted.getProvisioningStatus.mockRejectedValue(new Error('TEST read failed'));
      first.settle(60_000);
      await vi.waitFor(() => expect(hoisted.getProvisioningStatus).toHaveBeenCalled());
      const second = store.getState().beginHostResume(team);
      hoisted.getProvisioningStatus.mockReset();
      hoisted.getProvisioningStatus.mockResolvedValueOnce(run('ready'));
      second.settle();
      await vi.waitFor(() =>
        expect(store.getState().provisioningRuns['TEST-run']?.state).toBe('ready')
      );
    });
  });

  it('shows a list refresh error only on consecutive failures and retries a single one itself', async () => {
    vi.useFakeTimers();
    try {
      const store = createSliceStore(true);
      const summary: TeamSummary = {
        teamName: 'TEST-list-team',
        displayName: 'Team',
        description: '',
        memberCount: 1,
        taskCount: 0,
        lastActivity: null,
      };
      hoisted.list.mockResolvedValueOnce([summary]);
      await store.getState().fetchTeams();
      const calls = hoisted.list.mock.calls.length;
      hoisted.list.mockRejectedValueOnce(new Error('TEST list failed'));
      await store.getState().fetchTeams();
      expect(store.getState().teamsError).toBeNull();
      // The silent failure schedules its own re-read, which recovers without any event.
      hoisted.list.mockResolvedValueOnce([summary]);
      await vi.advanceTimersByTimeAsync(3_100);
      expect(hoisted.list.mock.calls.length).toBe(calls + 2);
      // A success in between restarts the count: one more failure is silent again.
      hoisted.list.mockRejectedValueOnce(new Error('TEST list failed'));
      await store.getState().fetchTeams();
      expect(store.getState().teamsError).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('retains only an unknown Host notice when owner membership cannot yet be observed', async () => {
    const store = createSliceStore(true);
    const unknown = hostTeamSelectionKey('TEST-never-observed');
    const foreign = hostTeamSelectionKey('TEST-known-foreign');
    const legacy = 'TEST-deleted-legacy-team';
    const foreignSummary: TeamSummary = {
      teamName: foreign,
      displayName: 'Known foreign Team',
      description: '',
      memberCount: 1,
      taskCount: 0,
      lastActivity: null,
      ownerResourceRef: 'TEST-owner-b',
    };
    const legacySummary: TeamSummary = {
      teamName: legacy,
      displayName: 'Legacy Team',
      description: '',
      memberCount: 1,
      taskCount: 0,
      lastActivity: null,
    };
    hoisted.list.mockResolvedValueOnce([foreignSummary, legacySummary]);
    await store.getState().fetchTeams();
    const notice = (name: string): TeamSlice['teamManagementNoticeByTeam'][string] => ({
      operationId: 'TEST-edit-' + name,
      committedAt: '2026-11-15T00:00:00.000Z',
      kind: 'edited',
      changedFields: ['description'],
      context: {
        appInstanceId: 'TEST-app',
        dataRootFingerprint: 'TEST-root',
        connectionGeneration: 1,
      },
    });
    const unknownNotice = notice(unknown);
    store.setState({
      teamManagementNoticeByTeam: {
        [unknown]: unknownNotice,
        [foreign]: notice(foreign),
        [legacy]: notice(legacy),
      },
    });
    const unavailable: TeamReadUnavailable[] = [
      { kind: 'owner', ownerResourceRef: 'TEST-owner-a', code: 'unavailable', outcome: 'unknown' },
    ];
    for (let read = 0; read < 2; read++) {
      hoisted.list.mockResolvedValueOnce({ items: [], unavailable: structuredClone(unavailable) });
      await store.getState().fetchTeams();
      expect(store.getState().teams).toEqual([]);
      expect(store.getState().teamsUnavailable).toEqual(unavailable);
      expect(store.getState().teamManagementNoticeByTeam).toEqual({ [unknown]: unknownNotice });
      expect(store.getState().teamManagementNoticeByTeam[unknown]).toBe(unknownNotice);
      expect(store.getState().teamByName).toEqual({});
      expect(store.getState().teamBySessionId).toEqual({});
    }
    hoisted.list.mockResolvedValueOnce([]);
    await store.getState().fetchTeams();
    expect(store.getState().teamsUnavailable).toEqual([]);
    expect(store.getState().teamManagementNoticeByTeam).toEqual({});
    expect(store.getState().teamByName).toEqual({});
    expect(hoisted.list).toHaveBeenCalledTimes(4);
  });

  it('clears both unavailable collections through the original context reset', () => {
    const store = createSliceStore();
    const unavailable: TeamReadUnavailable[] = [
      {
        kind: 'owner',
        ownerResourceRef: 'TEST-owner',
        code: 'shutting-down',
        outcome: 'not-dispatched',
      },
    ];
    store.setState({ teamsUnavailable: unavailable, globalTasksUnavailable: unavailable });
    store.setState(getContextScopedTeamResetState());
    expect(store.getState().teamsUnavailable).toEqual([]);
    expect(store.getState().globalTasksUnavailable).toEqual([]);
    expect(store.getState().teamsError).toBeNull();
    expect(store.getState().globalTasksError).toBeNull();
  });

  it('keeps an explicit project intent when opening Teams and clears it for generic navigation', () => {
    const store = createSliceStore();
    store.setState({ selectedProjectId: 'worktree-alpha' });

    store.getState().openTeamsTab('/tmp/alpha');

    expect(store.getState().teamsProjectNavigationIntent).toEqual({
      projectId: 'worktree-alpha',
      projectPath: '/tmp/alpha',
    });
    expect(store.getState().openTab).toHaveBeenCalledWith({
      type: 'teams',
      label: 'Teams',
    });

    store.getState().openTeamsTab();

    expect(store.getState().teamsProjectNavigationIntent).toBeNull();
  });

  it('records task first output once through createTask and refresh without leaking prompt text', async () => {
    const store = createSliceStore();
    const initialTeamData = createTeamSnapshot({
      members: [{ name: 'alice', providerId: 'xai' as TeamMemberSnapshot['providerId'] }],
    });
    const taskWithFirstOutput = {
      id: 'task-1',
      subject: 'Sensitive subject should not leak',
      status: 'in_progress' as const,
      owner: 'alice',
      createdAt: '2026-03-12T10:00:00.000Z',
      updatedAt: '2026-03-12T10:00:05.000Z',
      comments: [
        {
          id: 'comment-1',
          author: 'alice',
          text: 'Sensitive teammate reply should not leak',
          createdAt: '2026-03-12T10:00:05.000Z',
          type: 'regular' as const,
        },
      ],
      attachments: [],
      historyEvents: [],
    };
    store.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: initialTeamData,
    });
    hoisted.getData.mockResolvedValue(
      createTeamSnapshot({
        members: [{ name: 'alice', providerId: 'xai' as TeamMemberSnapshot['providerId'] }],
        tasks: [taskWithFirstOutput],
      })
    );

    await store.getState().createTeamTask('my-team', {
      subject: 'Sensitive subject should not leak',
      owner: 'alice',
      prompt: 'Sensitive prompt should not leak',
      promptTaskRefs: [{ taskId: 'task-0', displayId: 'task-0', teamName: 'my-team' }],
    });
    await store.getState().refreshTeamData('my-team');

    const firstOutputCalls = hoisted.capturePostHogEvent.mock.calls.filter(
      ([eventName]) => eventName === 'task_management:first_output'
    );
    expect(firstOutputCalls).toHaveLength(1);
    expect(firstOutputCalls[0]).toEqual([
      'task_management:first_output',
      expect.objectContaining({
        target_type: 'member',
        provider: 'xai',
        team_size_bucket: '1',
        has_attachments: false,
        has_task_refs: true,
      }),
    ]);
    expect(JSON.stringify(hoisted.capturePostHogEvent.mock.calls)).not.toContain(
      'Sensitive prompt'
    );
    expect(JSON.stringify(hoisted.capturePostHogEvent.mock.calls)).not.toContain(
      'Sensitive teammate reply'
    );
  });

  it('records task attachment metadata through saveTaskAttachment without leaking file names', async () => {
    const store = createSliceStore();

    await store.getState().saveTaskAttachment('my-team', 'task-1', {
      name: 'secret-roadmap.pdf',
      type: 'application/pdf',
      base64: 'aGVsbG8=',
    });

    expect(hoisted.saveTaskAttachment).toHaveBeenCalledWith(
      'my-team',
      'task-1',
      expect.any(String),
      'secret-roadmap.pdf',
      'application/pdf',
      'aGVsbG8='
    );
    expect(hoisted.capturePostHogEvent).toHaveBeenCalledWith('attachment_management:attach_end', {
      source: 'task',
      success: true,
      file_count_bucket: '1',
      size_bucket: '1_100kb',
      file_type_family: 'document',
      error_class: 'none',
    });
    expect(JSON.stringify(hoisted.capturePostHogEvent.mock.calls)).not.toContain('secret-roadmap');
  });

  it('records launch step transitions from provisioning progress once per step', () => {
    const store = createSliceStore();
    store.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: createTeamSnapshot({
        members: [{ name: 'alice', providerId: 'xai' as TeamMemberSnapshot['providerId'] }],
      }),
      currentProvisioningRunIdByTeam: { 'my-team': 'run-analytics' },
    });

    store.getState().onProvisioningProgress({
      runId: 'run-analytics',
      teamName: 'my-team',
      state: 'validating',
      message: 'Validating',
      startedAt: '2026-03-12T10:00:00.000Z',
      updatedAt: '2026-03-12T10:00:00.000Z',
    });
    store.getState().onProvisioningProgress({
      runId: 'run-analytics',
      teamName: 'my-team',
      state: 'spawning',
      message: 'Spawning',
      startedAt: '2026-03-12T10:00:00.000Z',
      updatedAt: '2026-03-12T10:00:02.000Z',
    });
    store.getState().onProvisioningProgress({
      runId: 'run-analytics',
      teamName: 'my-team',
      state: 'spawning',
      message: 'Spawning',
      startedAt: '2026-03-12T10:00:00.000Z',
      updatedAt: '2026-03-12T10:00:02.000Z',
    });

    const launchStepCalls = hoisted.capturePostHogEvent.mock.calls.filter(
      ([eventName]) => eventName === 'team_management:launch_step_end'
    );
    expect(launchStepCalls).toEqual([
      [
        'team_management:launch_step_end',
        expect.objectContaining({
          step: 'config_validation',
          success: true,
          duration_ms_bucket: '1_5s',
          member_count_bucket: '1',
          provider_mix: 'xai',
          error_class: 'none',
          partial_failure: false,
        }),
      ],
    ]);
  });

  it('restores the selected messages panel mode from localStorage', () => {
    window.localStorage.setItem('team:messagesPanelMode', 'bottom-sheet');

    const store = createSliceStore();

    expect(store.getState().messagesPanelMode).toBe('bottom-sheet');
  });

  it('persists messages panel mode changes and ignores invalid stored values', () => {
    const store = createSliceStore();

    store.getState().setMessagesPanelMode('floating-composer');

    expect(window.localStorage.getItem('team:messagesPanelMode')).toBe('floating-composer');
    expect(loadPersistedMessagesPanelMode()).toBe('floating-composer');

    window.localStorage.setItem('team:messagesPanelMode', 'bad-mode');

    expect(loadPersistedMessagesPanelMode()).toBe('sidebar');

    savePersistedMessagesPanelMode('inline');

    expect(window.localStorage.getItem('team:messagesPanelMode')).toBe('inline');
  });

  it('updates selected team task change presence in one batch', () => {
    const store = createSliceStore();
    const existingData = createTeamSnapshot({
      teamName: 'my-team',
      tasks: [
        { id: 'task-1', subject: 'One', changePresence: 'unknown' },
        { id: 'task-2', subject: 'Two', changePresence: 'unknown' },
      ],
    });
    store.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: existingData,
      teamDataCacheByName: { 'my-team': existingData },
      globalTasks: [
        createGlobalTaskFixture({ teamName: 'my-team', id: 'task-1', changePresence: 'unknown' }),
        createGlobalTaskFixture({ teamName: 'my-team', id: 'task-2', changePresence: 'unknown' }),
        createGlobalTaskFixture({
          teamName: 'other-team',
          id: 'task-1',
          changePresence: 'unknown',
        }),
      ],
    });

    store.getState().setSelectedTeamTaskChangePresences('my-team', {
      'task-1': 'no_changes',
      'task-2': 'has_changes',
    });

    expect(
      store
        .getState()
        .selectedTeamData?.tasks.map((task: { changePresence?: string }) => task.changePresence)
    ).toEqual(['no_changes', 'has_changes']);
    expect(
      store
        .getState()
        .teamDataCacheByName[
          'my-team'
        ].tasks.map((task: { changePresence?: string }) => task.changePresence)
    ).toEqual(['no_changes', 'has_changes']);
    expect(
      store.getState().globalTasks.map((task: { changePresence?: string }) => task.changePresence)
    ).toEqual(['no_changes', 'has_changes', 'unknown']);
  });

  it('records terminal provisioning fanout diagnostics without changing visible graph hydrate behavior', () => {
    const store = createSliceStore();
    const fetchTeams = vi.fn(async () => undefined);
    const refreshTeamData = vi.fn(async () => undefined);
    store.setState({
      fetchTeams,
      refreshTeamData,
      selectedTeamName: 'other-team',
      selectedTeamData: createTeamSnapshot({
        teamName: 'other-team',
        config: { name: 'Other Team' },
      }),
      paneLayout: createPaneLayout([
        { id: 'graph-my-team', type: 'graph', teamName: 'my-team', label: 'Graph' },
      ]),
    });

    store.getState().onProvisioningProgress({
      runId: 'run-ready',
      teamName: 'my-team',
      state: 'ready',
      message: 'Ready',
      startedAt: '2026-03-12T10:00:00.000Z',
      updatedAt: '2026-03-12T10:00:01.000Z',
    } as never);

    expect(fetchTeams).toHaveBeenCalledTimes(1);
    expect(refreshTeamData).toHaveBeenCalledTimes(1);
    expect(refreshTeamData).toHaveBeenCalledWith('my-team', { withDedup: true });
    expect(hoisted.getMemberSpawnStatuses).toHaveBeenCalledWith('my-team');
    expect(hoisted.getTeamAgentRuntime).toHaveBeenCalledWith('my-team');

    const snapshot = getTeamRefreshFanoutSnapshotForTests(
      'my-team'
    ) as TeamRefreshFanoutSnapshot | null;
    expect(
      snapshot?.counts['provisioning-progress:provisioning:terminal-ready:fetchTeams:scheduled']
    ).toBe(1);
    expect(
      snapshot?.counts[
        'provisioning-progress:provisioning:terminal-ready:refreshTeamData:scheduled'
      ]
    ).toBe(1);
    expect(
      snapshot?.counts[
        'provisioning-progress:provisioning:terminal-ready:fetchMemberSpawnStatuses:scheduled'
      ]
    ).toBe(1);
    expect(
      snapshot?.counts[
        'provisioning-progress:provisioning:terminal-ready:fetchTeamAgentRuntime:scheduled'
      ]
    ).toBe(1);
  });

  function observedHostRoster(runId: string) {
    const selected = parseHostTeamRunId(runId);
    const members: BackendLaunchConfigurationView['members'] = [
      { memberId: 'lead', label: 'alice', role: 'lead', selected: null },
      { memberId: 'bob', label: 'bob', role: 'member', selected: null },
    ];
    const view: BackendLaunchConfigurationView = {
      members,
      launch: {
        launchId: selected.launchId,
        rosterRevision: selected.rosterRevision,
        startedAtMs: Date.parse('2026-03-12T10:00:00.000Z'),
        observedAtMs: Date.parse('2026-03-12T10:00:01.000Z'),
        status: 'ready',
        expected: 2,
        ready: 2,
        retryCapability: 'same-binding-no-allocation-only',
        members: members.map((member) => ({
          memberId: member.memberId,
          generation: 'TEST-' + member.memberId + '-generation',
          attemptId: 'TEST-' + member.memberId + '-attempt',
          status: 'ready',
          nativeReady: true,
          usable: true,
          controlAvailable: true,
          noAllocation: false,
          reason: 'TEST-current-context',
        })),
      },
    };
    const backend: AgentBackendApi = {
      getConnections: vi.fn(async () => ({
        state: 'ready' as const,
        bindings: [{ handle: { handleId: selected.handleId }, label: 'TEST Team', members: [] }],
      })),
      invoke: vi.fn<AgentBackendApi['invoke']>(async (request) => {
        if (request.operation !== 'team.launch.configuration.read')
          throw new Error('Unexpected Host operation');
        return { ok: true, value: structuredClone(view) };
      }),
    };
    const captureScope = () => () => true;
    const readOrder = new TeamProductReadOrder();
    const control = createHostTeamProvisioning(backend, captureScope, readOrder);
    const readMembers = createHostMemberSpawnStatuses(backend, captureScope, readOrder);
    return {
      progress: () => control.getProvisioningStatus(runId),
      members: () => readMembers(hostTeamSelectionKey(selected.handleId)),
    };
  }

  it.each(['original', 'unseen-roster'] as const)(
    'keeps the latest Host roster when a deferred %s status read resolves after its notification',
    async (lateRoster) => {
      const store = createSliceStore();
      const teamName = hostTeamSelectionKey('TEST-collaboration-owner');
      const originalRun = hostTeamRunId('TEST-collaboration-owner', 'TEST-launch', 'initial');
      const latestRun = hostTeamRunId('TEST-collaboration-owner', 'TEST-launch', 'restored');
      const requestedRun =
        lateRoster === 'original'
          ? originalRun
          : hostTeamRunId('TEST-collaboration-owner', 'TEST-launch', 'added');
      const ready = {
        runId: originalRun,
        teamName,
        state: 'ready' as const,
        message: 'Ready',
        startedAt: '2026-03-12T10:00:00.000Z',
        updatedAt: '2026-03-12T10:00:01.000Z',
      };
      store.setState({
        currentProvisioningRunIdByTeam: { [teamName]: originalRun },
        currentRuntimeRunIdByTeam: { [teamName]: originalRun },
        provisioningRuns: { [originalRun]: ready },
        memberSpawnStatusesByTeam: {
          [teamName]: { bob: createMemberSpawnStatus({ status: 'online', runtimeAlive: true }) },
        },
        fetchTeams: vi.fn(async () => undefined),
      });
      const deferred = createDeferredPromise<typeof ready>();
      hoisted.getProvisioningStatus.mockReturnValueOnce(deferred.promise);
      const pending = store.getState().getProvisioningStatus(requestedRun);

      // Same observation millisecond: ordering comes from the captured request and owner.
      store.getState().onProvisioningProgress(await observedHostRoster(latestRun).progress());
      expect(store.getState().currentProvisioningRunIdByTeam[teamName]).toBe(latestRun);
      expect(store.getState().currentRuntimeRunIdByTeam[teamName]).toBe(latestRun);

      deferred.resolve({ ...ready, runId: requestedRun });
      await pending;
      expect(store.getState().currentProvisioningRunIdByTeam[teamName]).toBe(latestRun);
      expect(store.getState().currentRuntimeRunIdByTeam[teamName]).toBe(latestRun);
      expect(Object.keys(store.getState().provisioningRuns)).toEqual([latestRun]);

      store.getState().onProvisioningProgress({
        ...ready,
        runId: latestRun,
        state: 'disconnected',
        message: 'Team launch stopped.',
      });
      expect(getCurrentProvisioningProgressForTeam(store.getState(), teamName)?.state).toBe(
        'disconnected'
      );
      expect(store.getState().memberSpawnStatusesByTeam[teamName]).toBeUndefined();
    }
  );

  it('does not roll back a newer Runtime roster while its provisioning read is still pending', async () => {
    const store = createSliceStore();
    const teamName = hostTeamSelectionKey('TEST-runtime-owner');
    const originalRun = hostTeamRunId('TEST-runtime-owner', 'TEST-launch', 'original');
    const intermediateRun = hostTeamRunId('TEST-runtime-owner', 'TEST-launch', 'intermediate');
    const latestRun = hostTeamRunId('TEST-runtime-owner', 'TEST-launch', 'latest');
    const ready = {
      runId: originalRun,
      teamName,
      state: 'ready' as const,
      message: 'Ready',
      startedAt: '2026-03-12T10:00:00.000Z',
      updatedAt: '2026-03-12T10:00:01.000Z',
    };
    store.setState({
      currentProvisioningRunIdByTeam: { [teamName]: originalRun },
      currentRuntimeRunIdByTeam: { [teamName]: originalRun },
      provisioningRuns: { [originalRun]: ready },
      memberSpawnStatusesByTeam: {
        [teamName]: { bob: createMemberSpawnStatus({ status: 'offline', runtimeAlive: false }) },
      },
      fetchTeams: vi.fn(async () => undefined),
    });
    const intermediate = createDeferredPromise<typeof ready>();
    const latest = createDeferredPromise<typeof ready>();
    hoisted.getProvisioningStatus
      .mockReturnValueOnce(intermediate.promise)
      .mockReturnValueOnce(latest.promise);
    const pending = store.getState().getProvisioningStatus(intermediateRun);
    hoisted.getMemberSpawnStatuses.mockResolvedValue(await observedHostRoster(latestRun).members());
    await store.getState().fetchMemberSpawnStatuses(teamName);
    expect(store.getState().currentProvisioningRunIdByTeam[teamName]).toBe(originalRun);
    expect(store.getState().currentRuntimeRunIdByTeam[teamName]).toBe(latestRun);

    intermediate.resolve({ ...ready, runId: intermediateRun });
    await pending;
    expect(store.getState().currentProvisioningRunIdByTeam[teamName]).toBe(originalRun);
    expect(store.getState().currentRuntimeRunIdByTeam[teamName]).toBe(latestRun);

    latest.resolve({ ...ready, runId: latestRun });
    await flushMicrotasks();
    expect(store.getState().currentProvisioningRunIdByTeam[teamName]).toBe(latestRun);
    expect(store.getState().currentRuntimeRunIdByTeam[teamName]).toBe(latestRun);
  });

  it.each(['initial', 'spawn successor', 'team reset'] as const)(
    'keeps the Host status request scope for %s',
    async (scenario) => {
      const store = createSliceStore();
      const teamName = hostTeamSelectionKey('TEST-status-owner');
      const runId = hostTeamRunId('TEST-status-owner', 'TEST-launch', 'selected');
      const progress = {
        runId,
        teamName,
        state: 'ready' as const,
        message: 'Ready',
        startedAt: '2026-03-12T10:00:00.000Z',
        updatedAt: '2026-03-12T10:00:01.000Z',
      };
      store.setState({ fetchTeams: vi.fn(async () => undefined) });
      if (scenario === 'spawn successor') {
        const previous = hostTeamRunId('TEST-status-owner', 'TEST-launch', 'previous');
        store.setState({
          currentProvisioningRunIdByTeam: { [teamName]: previous },
          currentRuntimeRunIdByTeam: { [teamName]: runId },
          provisioningRuns: { [previous]: { ...progress, runId: previous } },
        });
      }
      const deferred = createDeferredPromise<typeof progress>();
      hoisted.getProvisioningStatus.mockReturnValueOnce(deferred.promise);
      const pending = store.getState().getProvisioningStatus(runId);
      if (scenario === 'team reset') invalidateTeamLocalStateEpoch(teamName);
      deferred.resolve(progress);
      await pending;
      expect(store.getState().currentProvisioningRunIdByTeam[teamName]).toBe(
        scenario === 'team reset' ? undefined : runId
      );
    }
  );

  it('keeps ready log updates without restarting terminal hydration, and hydrates the next terminal state', () => {
    const store = createSliceStore();
    const fetchTeams = vi.fn(async () => undefined);
    const selectTeam = vi.fn(async () => undefined);
    const fetchMemberSpawnStatuses = vi.fn(async () => undefined);
    const fetchTeamAgentRuntime = vi.fn(async () => undefined);
    store.setState({
      fetchTeams,
      selectTeam,
      fetchMemberSpawnStatuses,
      fetchTeamAgentRuntime,
      selectedTeamName: 'my-team',
      selectedTeamData: createTeamSnapshot(),
      paneLayout: createPaneLayout([
        { id: 'team-my-team', type: 'team', teamName: 'my-team', label: 'Team' },
      ]),
    });
    const ready = {
      runId: 'run-ready',
      teamName: 'my-team',
      state: 'ready' as const,
      message: 'Ready',
      startedAt: '2026-03-12T10:00:00.000Z',
      updatedAt: '2026-03-12T10:00:01.000Z',
    };
    store.getState().onProvisioningProgress(ready);
    store.getState().onProvisioningProgress({
      ...ready,
      updatedAt: '2026-03-12T10:00:02.000Z',
      cliLogsTail: 'new retained log',
      assistantOutput: 'new response',
    });

    expect(fetchTeams).toHaveBeenCalledTimes(1);
    expect(selectTeam).toHaveBeenCalledTimes(1);
    expect(fetchMemberSpawnStatuses).toHaveBeenCalledTimes(1);
    expect(fetchTeamAgentRuntime).toHaveBeenCalledTimes(1);
    expect(store.getState().provisioningRuns['run-ready']).toMatchObject({
      cliLogsTail: 'new retained log',
      assistantOutput: 'new response',
    });

    store.getState().onProvisioningProgress({ ...ready, state: 'disconnected' });
    expect(fetchTeams).toHaveBeenCalledTimes(2);
    expect(selectTeam).toHaveBeenCalledTimes(2);
    store.getState().onProvisioningProgress({
      ...ready,
      state: 'disconnected',
      updatedAt: '2026-03-12T10:00:03.000Z',
    });
    expect(fetchTeams).toHaveBeenCalledTimes(2);

    store.setState({ currentProvisioningRunIdByTeam: { 'my-team': 'pending:create' } });
    store.getState().onProvisioningProgress({ ...ready, runId: 'next-run-ready' });
    expect(fetchTeams).toHaveBeenCalledTimes(3);
    expect(selectTeam).toHaveBeenCalledTimes(3);
    expect(fetchMemberSpawnStatuses).toHaveBeenCalledTimes(3);
    expect(fetchTeamAgentRuntime).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['ready', 'disconnected'],
    ['failed', 'failed'],
    ['cancelled', 'cancelled'],
  ] as const)(
    'retains a terminal cleanup error after %s → %s and rejects late ready',
    (baselineState, failureState) => {
      const store = createSliceStore();
      const ready = {
        runId: 'cleanup-root',
        teamName: 'my-team',
        state: baselineState,
        message: 'Ready',
        startedAt: '2026-03-12T10:00:00.000Z',
        updatedAt: '2026-03-12T10:00:01.000Z',
      };
      store.getState().onProvisioningProgress(ready);
      const failure = {
        ...ready,
        state: failureState,
        messageSeverity: 'error' as const,
        message: 'OpenCode runtime lane stopped but exact cleanup failed',
        error: 'Exact cleanup owner changed',
        updatedAt: '2026-03-12T10:01:00.000Z',
      };
      store.getState().onProvisioningProgress(failure);
      expect(store.getState().provisioningRuns[ready.runId]).toEqual(failure);
      expect(store.getState().provisioningErrorByTeam['my-team']).toBe(failure.error);
      store.getState().onProvisioningProgress({
        ...ready,
        state: 'ready',
        updatedAt: '2026-03-12T10:02:00.000Z',
      });
      expect(store.getState().provisioningRuns[ready.runId]).toEqual(failure);
      expect(store.getState().provisioningErrorByTeam['my-team']).toBe(failure.error);
    }
  );

  it('does not demand team-wide provisioning refreshes from a visible task-detail tab', () => {
    const store = createSliceStore();
    const fetchTeams = vi.fn(async () => undefined);
    const selectTeam = vi.fn(async () => undefined);
    const refreshTeamData = vi.fn(async () => undefined);
    const fetchMemberSpawnStatuses = vi.fn(async () => undefined);
    const fetchTeamAgentRuntime = vi.fn(async () => undefined);
    store.setState({
      fetchTeams,
      selectTeam,
      refreshTeamData,
      fetchMemberSpawnStatuses,
      fetchTeamAgentRuntime,
      selectedTeamName: 'my-team',
      selectedTeamData: null,
      paneLayout: createPaneLayout([
        {
          id: 'task-detail-my-team',
          type: 'team',
          teamName: 'my-team',
          label: 'Task 1',
          taskDetail: { contextId: 'local', taskId: '1' },
        },
      ]),
    });

    store.getState().onProvisioningProgress({
      runId: 'run-task-only-ready',
      teamName: 'my-team',
      state: 'ready',
      message: 'Ready',
      startedAt: '2026-10-14T10:00:00.000Z',
      updatedAt: '2026-10-14T10:00:01.000Z',
    } as never);

    expect(fetchTeams).toHaveBeenCalledTimes(1);
    expect(selectTeam).not.toHaveBeenCalled();
    expect(refreshTeamData).not.toHaveBeenCalled();
    expect(fetchMemberSpawnStatuses).not.toHaveBeenCalled();
    expect(fetchTeamAgentRuntime).not.toHaveBeenCalled();
    expect(hoisted.getMemberSpawnStatuses).not.toHaveBeenCalled();
    expect(hoisted.getTeamAgentRuntime).not.toHaveBeenCalled();
  });

  it('maps inbox verify failure to user-friendly text', async () => {
    const store = createSliceStore();
    hoisted.sendMessage.mockRejectedValue(new Error('Failed to verify inbox write'));

    await expect(
      store.getState().sendTeamMessage('my-team', { member: 'alice', text: 'hello' })
    ).rejects.toThrow('Failed to verify inbox write');

    expect(store.getState().sendMessageError).toBe(
      'Message was written but not verified (race). Please try again.'
    );
  });

  it('returns the accepted send result even when detached refresh rejects', async () => {
    const store = createSliceStore();
    const refresh = vi.fn().mockRejectedValue(new Error('refresh failed'));
    store.setState({ refreshTeamMessagesHead: refresh } as Partial<AppState>);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const result = await store
      .getState()
      .sendTeamMessage('my-team', { member: 'alice', text: 'hello' });
    expect(result).toEqual({ deliveredToInbox: true, messageId: 'm1' });
    expect(store.getState().sendMessageError).toBeNull();
    expect(store.getState().lastSendMessageResult).toEqual(result);
    await flushMicrotasks();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('returns the exact typed cross-team result', async () => {
    const store = createSliceStore();
    const result = await store.getState().sendCrossTeamMessage({
      fromTeam: 'my-team',
      fromMember: 'user',
      toTeam: 'team-b',
      toMember: 'bob',
      text: 'hello',
    });
    expect(result).toEqual({
      deliveredToInbox: true,
      messageId: 'cross-1',
      toTeam: 'team-b',
      toMember: 'bob',
    });
  });

  describe('request-scoped Cross-Team submission failures', () => {
    const mountedFeedback: { root: ReturnType<typeof createRoot>; container: HTMLDivElement }[] =
      [];
    beforeEach(() => vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true));
    afterEach(() => {
      for (const { root, container } of mountedFeedback) {
        act(() => root.unmount());
        container.remove();
      }
      mountedFeedback.length = 0;
      resetComposerSubmissionForTests();
      vi.unstubAllGlobals();
    });

    function renderFeedback(addressKey: string) {
      const container = document.createElement('div');
      document.body.append(container);
      const root = createRoot(container);
      mountedFeedback.push({ root, container });
      let current: ReturnType<typeof useComposerSubmissionFeedback> | null = null;
      function FeedbackProbe({ addressKey: key }: { addressKey: string }) {
        current = useComposerSubmissionFeedback(key, null, null, null);
        return null;
      }
      const rerender = (key: string) => {
        act(() => root.render(createElement(FeedbackProbe, { addressKey: key })));
      };
      rerender(addressKey);
      return {
        get current() {
          if (!current) throw new Error('TEST feedback was not rendered');
          return current;
        },
        rerender,
      };
    }

    function originalAttempt() {
      const messageId = 'TEST-cross-team-original';
      const request: CrossTeamSendRequest = {
        fromTeam: 'my-team',
        fromMember: 'user',
        toTeam: 'team-b',
        toMember: 'bob',
        text: 'TEST original cross-team text',
        summary: 'TEST original summary',
        actionMode: 'do',
        taskRefs: [],
        messageId,
        conversationId: 'TEST-original-conversation',
        replyToConversationId: 'TEST-original-parent',
      };
      const prepared: ComposerBeginAttemptResult = {
        address: {
          contextId: 'local',
          teamName: request.fromTeam,
          target: { kind: 'cross-team', toTeam: request.toTeam, toMember: 'bob' },
        },
        result: {
          kind: 'prepared',
          workingCleared: true,
          currentWorkingRevision: 'TEST-original-cleared-revision',
          status: 'durable',
        },
        attempt: {
          attemptId: 'TEST-cross-team-attempt',
          snapshot: {
            content: { text: request.text, chips: [], attachments: [], actionMode: 'do' },
            editorContext: { kind: 'plain' },
          },
          preparedRequest: { kind: 'cross-team', request },
          createdAt: 1,
        },
        localEditCounter: 1,
      };
      return { messageId, request, prepared };
    }

    // An observable repository port, not an IndexedDB or Host persistence substitute.
    function submissionRepository() {
      const active = new Set<string>();
      const settleAttempt = vi
        .fn<ComposerDraftRepository['settleAttempt']>()
        .mockResolvedValue('durable');
      const repository: ComposerDraftRepository = {
        loadWorking: vi.fn(),
        saveWorking: vi.fn(),
        listWorkingSummaries: vi.fn(),
        discardWorking: vi.fn(),
        moveWorkingAsNew: vi.fn(),
        discardNamespace: vi.fn(),
        beginAttempt: vi.fn(),
        settleAttempt,
        stashWorking: vi.fn(),
        listRecoveries: vi.fn(),
        loadRecovery: vi.fn(),
        restoreRecovery: vi.fn(),
        reconcileRecovery: vi.fn(),
        discardRecovery: vi.fn(),
        subscribe: () => () => undefined,
        isAttemptActive: (id) => active.has(id),
        setAttemptActive: (id, value) => {
          if (value) active.add(id);
          else active.delete(id);
        },
      };
      return { repository, settleAttempt };
    }

    it.each([
      ['busy', 'not-dispatched'],
      ['invalid', 'rejected'],
      ['hold', 'unknown'],
    ] as const)('preserves the exact %s/%s error at the store boundary', async (code, outcome) => {
      const store = createSliceStore();
      const { messageId, request } = originalAttempt();
      const before = structuredClone(request);
      const failure = new HostTeamOperationError(code, outcome, messageId);
      const refresh = vi.fn<TeamSlice['refreshTeamMessagesHead']>().mockResolvedValue({
        feedChanged: false,
        headChanged: false,
        feedRevision: null,
      });
      store.setState({ refreshTeamMessagesHead: refresh });
      hoisted.sendCrossTeamMessage.mockRejectedValueOnce(failure);

      await expect(store.getState().sendCrossTeamMessage(request)).rejects.toBe(failure);

      expect(hoisted.sendCrossTeamMessage).toHaveBeenCalledExactlyOnceWith(request);
      expect(request).toEqual(before);
      expect(store.getState()).toMatchObject({
        sendingMessage: false,
        sendMessageError: failure.message,
        lastSendMessageResult: null,
      });
      expect(refresh).not.toHaveBeenCalled();
    });

    it.each([
      ['busy', 'not-dispatched', false],
      ['invalid', 'rejected', false],
      ['hold', 'unknown', false],
      ['hold', 'unknown', true],
    ] as const)(
      'settles original %s/%s feedback once when context retirement is %s',
      async (code, outcome, retireContext) => {
        const store = createSliceStore();
        const { messageId, request, prepared } = originalAttempt();
        const before = structuredClone(prepared);
        const { repository, settleAttempt } = submissionRepository();
        const attemptId = prepared.attempt.attemptId;
        const contextId = prepared.address.contextId;
        const originalAddressKey = composerDraftAddressKey(prepared.address);
        const otherAddressKey = composerDraftAddressKey({
          ...prepared.address,
          contextId: 'TEST-next-context',
        });
        const failure = new HostTeamOperationError(code, outcome, messageId);
        const pending = createDeferredPromise<CrossTeamSendResult>();
        const refresh = vi.fn<TeamSlice['refreshTeamMessagesHead']>().mockResolvedValue({
          feedChanged: false,
          headChanged: false,
          feedRevision: null,
        });
        store.setState({ refreshTeamMessagesHead: refresh });
        hoisted.sendCrossTeamMessage.mockReturnValueOnce(pending.promise);
        const prepare = vi.fn(() => Promise.resolve(prepared));
        const transport = vi.fn((captured: ComposerBeginAttemptResult) => {
          const original = captured.attempt.preparedRequest;
          if (original.kind !== 'cross-team')
            throw new Error('TEST expected original Cross-Team request');
          return store.getState().sendCrossTeamMessage(original.request);
        });
        const feedback = renderFeedback(originalAddressKey);
        const resultPromise = runComposerSubmission({
          attemptId,
          contextId,
          prepare,
          isContextCurrent: () => store.getState().activeContextId === contextId,
          transport,
          repository,
        });
        await flushMicrotasks();

        expect(prepare).toHaveBeenCalledOnce();
        expect(transport).toHaveBeenCalledExactlyOnceWith(prepared);
        expect(hoisted.sendCrossTeamMessage).toHaveBeenCalledExactlyOnceWith(request);
        expect(settleAttempt).not.toHaveBeenCalled();
        expect(repository.isAttemptActive(attemptId)).toBe(true);
        expect(isComposerSubmissionActive(attemptId)).toBe(true);
        const duplicatePrepare = vi.fn(() => Promise.resolve(prepared));
        const duplicateTransport = vi.fn(() => Promise.resolve(null));
        expect(
          await runComposerSubmission({
            attemptId: 'TEST-concurrent-attempt',
            contextId,
            prepare: duplicatePrepare,
            isContextCurrent: () => true,
            transport: duplicateTransport,
            repository,
          })
        ).toEqual({ kind: 'blocked', attemptId: 'TEST-concurrent-attempt' });
        expect(duplicatePrepare).not.toHaveBeenCalled();
        expect(duplicateTransport).not.toHaveBeenCalled();

        const nextContextResult = { messageId: 'TEST-next-message', deliveredToInbox: true };
        if (retireContext) {
          invalidateContextScopedRequestEpoch();
          store.setState({
            activeContextId: 'TEST-next-context',
            sendingMessage: true,
            sendMessageError: 'TEST next-context feedback',
            lastSendMessageResult: nextContextResult,
          });
          feedback.rerender(otherAddressKey);
        }
        pending.reject(failure);
        const result = await resultPromise;

        expect(result).toEqual({ kind: 'unconfirmed', attemptId, detail: failure.message });
        expect(settleAttempt).toHaveBeenCalledExactlyOnceWith(prepared.address, attemptId, {
          kind: 'unconfirmed',
          detail: failure.message,
        });
        expect(prepared).toEqual(before);
        expect(hoisted.sendCrossTeamMessage).toHaveBeenCalledExactlyOnceWith(request);
        expect(refresh).not.toHaveBeenCalled();
        expect(repository.saveWorking).not.toHaveBeenCalled();
        expect(repository.restoreRecovery).not.toHaveBeenCalled();
        expect(repository.reconcileRecovery).not.toHaveBeenCalled();
        expect(repository.isAttemptActive(attemptId)).toBe(false);
        expect(isComposerSubmissionActive(attemptId)).toBe(false);
        expect(acquireComposerSubmission(contextId, 'TEST-latch-reacquisition')).toBe(true);
        releaseComposerSubmission(contextId, 'TEST-latch-reacquisition');
        if (retireContext) {
          expect(store.getState()).toMatchObject({
            activeContextId: 'TEST-next-context',
            sendingMessage: true,
            sendMessageError: 'TEST next-context feedback',
            lastSendMessageResult: nextContextResult,
          });
        } else {
          expect(store.getState()).toMatchObject({
            sendingMessage: false,
            sendMessageError: failure.message,
            lastSendMessageResult: null,
          });
        }
        act(() => feedback.current.record(originalAddressKey, result));
        expect(feedback.current.submissionError).toBe(retireContext ? null : failure.message);
        feedback.rerender(otherAddressKey);
        expect(feedback.current.submissionError).toBeNull();
        feedback.rerender(originalAddressKey);
        expect(feedback.current.submissionError).toBe(failure.message);
      }
    );

    it('keeps the exact accepted Cross-Team result when detached refresh rejects', async () => {
      const store = createSliceStore();
      const { messageId, request, prepared } = originalAttempt();
      const { repository, settleAttempt } = submissionRepository();
      const accepted: CrossTeamSendResult = {
        deliveredToInbox: true,
        messageId,
        toTeam: request.toTeam,
        toMember: request.toMember,
        deduplicated: true,
      };
      const refreshFailure = new Error('TEST detached refresh failure');
      const loggedError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const refresh = vi
        .fn<TeamSlice['refreshTeamMessagesHead']>()
        .mockRejectedValue(refreshFailure);
      store.setState({ refreshTeamMessagesHead: refresh });
      hoisted.sendCrossTeamMessage.mockResolvedValueOnce(accepted);
      const result = await runComposerSubmission({
        attemptId: prepared.attempt.attemptId,
        contextId: prepared.address.contextId,
        prepare: () => Promise.resolve(prepared),
        isContextCurrent: () => true,
        transport: () => store.getState().sendCrossTeamMessage(request),
        repository,
      });

      expect(result).toEqual({
        kind: 'accepted',
        attemptId: prepared.attempt.attemptId,
        messageId,
        deduplicated: true,
      });
      expect(settleAttempt).toHaveBeenCalledExactlyOnceWith(
        prepared.address,
        prepared.attempt.attemptId,
        {
          kind: 'accepted',
          messageId,
        }
      );
      expect(hoisted.sendCrossTeamMessage).toHaveBeenCalledExactlyOnceWith(request);
      expect(store.getState().sendMessageError).toBeNull();
      expect(store.getState().lastSendMessageResult).toEqual({
        messageId,
        deliveredToInbox: true,
        deduplicated: true,
      });
      await flushMicrotasks();
      expect(refresh).toHaveBeenCalledExactlyOnceWith(request.fromTeam);
      expect(loggedError).toHaveBeenCalledExactlyOnceWith(
        '[teamSlice]',
        'Post-send cross-team refresh failed',
        refreshFailure
      );
      expect(repository.isAttemptActive(prepared.attempt.attemptId)).toBe(false);
      expect(isComposerSubmissionActive(prepared.attempt.attemptId)).toBe(false);
    });
  });

  it('keeps queued optimistic messages unread until live delivery is confirmed', async () => {
    const store = createSliceStore();
    hoisted.sendMessage
      .mockResolvedValueOnce({ deliveredToInbox: true, messageId: 'm-queued' })
      .mockResolvedValueOnce({
        deliveredToInbox: false,
        deliveredViaStdin: true,
        messageId: 'm-live',
      });

    await store.getState().sendTeamMessage('my-team', { member: 'alice', text: 'queued' });
    expect(
      selectTeamMessages(store.getState(), 'my-team').find(
        (message) => message.messageId === 'm-queued'
      )?.read
    ).toBe(false);

    await store.getState().sendTeamMessage('my-team', { member: 'alice', text: 'live' });
    expect(
      selectTeamMessages(store.getState(), 'my-team').find(
        (message) => message.messageId === 'm-live'
      )?.read
    ).toBe(true);
  });

  it('does not present an unconfirmed send as a sent message', async () => {
    const store = createSliceStore();
    hoisted.sendMessage.mockResolvedValue({ deliveredToInbox: false, messageId: 'm-unconfirmed' });

    await store.getState().sendTeamMessage('my-team', { member: 'alice', text: 'hello' });

    expect(selectTeamMessages(store.getState(), 'my-team')).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ messageId: 'm-unconfirmed' })])
    );
  });

  it('keeps send dialog result non-terminal when OpenCode runtime delivery fails after inbox persistence', async () => {
    const store = createSliceStore();
    hoisted.sendMessage.mockResolvedValue({
      deliveredToInbox: true,
      messageId: 'm-opencode-1',
      runtimeDelivery: {
        providerId: 'opencode',
        attempted: true,
        delivered: false,
        reason: 'opencode_runtime_not_active',
      },
    });

    const result = await store.getState().sendTeamMessage('my-team', {
      member: 'bob',
      text: 'hello',
    });

    expect(result.messageId).toBe('m-opencode-1');
    expect(store.getState().lastSendMessageResult).toBeNull();
    expect(store.getState().sendMessageError).toBeNull();
    expect(store.getState().sendMessageWarning).toBe(
      'OpenCode runtime delivery failed. Message was saved to inbox, but live delivery did not complete.'
    );
    expect(store.getState().sendMessageDebugDetails).toMatchObject({
      messageId: 'm-opencode-1',
      providerId: 'opencode',
      delivered: false,
      responsePending: null,
      responseState: null,
      ledgerStatus: null,
      acceptanceUnknown: null,
      reason: 'opencode_runtime_not_active',
      diagnostics: [],
    });
  });

  it('stores hidden OpenCode runtime diagnostics while live response is pending', async () => {
    const store = createSliceStore();
    hoisted.sendMessage.mockResolvedValue({
      deliveredToInbox: true,
      messageId: 'm-opencode-pending',
      runtimeDelivery: {
        providerId: 'opencode',
        attempted: true,
        delivered: true,
        responsePending: true,
        responseState: 'pending',
        ledgerStatus: 'accepted',
        acceptanceUnknown: false,
        reason: 'assistant_response_pending',
        diagnostics: ['assistant_response_pending'],
      },
    });

    const result = await store.getState().sendTeamMessage('my-team', {
      member: 'bob',
      text: 'hello',
    });

    expect(store.getState().lastSendMessageResult).toBe(result);
    expect(store.getState().sendMessageWarning).toBe(
      'OpenCode delivery is still being checked. Message was saved and will be observed before retry if needed.'
    );
    expect(store.getState().sendMessageDebugDetails).toMatchObject({
      messageId: 'm-opencode-pending',
      providerId: 'opencode',
      delivered: true,
      responsePending: true,
      responseState: 'pending',
      ledgerStatus: 'accepted',
      acceptanceUnknown: false,
      reason: 'assistant_response_pending',
      diagnostics: ['assistant_response_pending'],
    });
  });

  it('updates pending OpenCode runtime diagnostics when delivery becomes terminal', async () => {
    const store = createSliceStore();
    hoisted.sendMessage.mockResolvedValue({
      deliveredToInbox: true,
      messageId: 'm-opencode-pending',
      runtimeDelivery: {
        providerId: 'opencode',
        attempted: true,
        delivered: true,
        responsePending: true,
        responseState: 'pending',
        ledgerStatus: 'accepted',
        acceptanceUnknown: false,
        reason: 'assistant_response_pending',
        diagnostics: ['assistant_response_pending'],
      },
    });
    hoisted.getOpenCodeRuntimeDeliveryStatus.mockResolvedValue({
      messageId: 'm-opencode-pending',
      providerId: 'opencode',
      attempted: true,
      delivered: false,
      responsePending: false,
      responseState: 'empty_assistant_turn',
      ledgerStatus: 'failed_terminal',
      acceptanceUnknown: false,
      reason: 'empty_assistant_turn',
      diagnostics: ['empty_assistant_turn'],
    });

    await store.getState().sendTeamMessage('my-team', {
      member: 'bob',
      text: 'hello',
    });
    await store.getState().refreshSendMessageRuntimeDeliveryStatus('my-team', 'm-opencode-pending');

    expect(store.getState().sendMessageWarning).toBe(
      'OpenCode runtime delivery failed. Message was saved to inbox, but live delivery did not complete. Reason: OpenCode returned an empty assistant turn.'
    );
    expect(store.getState().sendMessageDebugDetails).toMatchObject({
      messageId: 'm-opencode-pending',
      delivered: false,
      responsePending: false,
      responseState: 'empty_assistant_turn',
      ledgerStatus: 'failed_terminal',
      reason: 'empty_assistant_turn',
      diagnostics: ['empty_assistant_turn'],
    });
  });

  it('checks the original message when queued blocker impact is no longer user-visible', async () => {
    const store = createSliceStore();
    hoisted.sendMessage.mockResolvedValue({
      deliveredToInbox: true,
      messageId: 'm-opencode-queued',
      runtimeDelivery: {
        providerId: 'opencode',
        attempted: true,
        delivered: true,
        responsePending: true,
        responseState: 'pending',
        ledgerStatus: 'accepted',
        queuedBehindMessageId: 'm-opencode-blocker',
        reason: 'opencode_delivery_response_pending',
        diagnostics: ['opencode_delivery_response_pending'],
        userVisibleImpact: {
          state: 'checking',
        },
      },
    });
    hoisted.getOpenCodeRuntimeDeliveryStatus
      .mockResolvedValueOnce({
        messageId: 'm-opencode-blocker',
        providerId: 'opencode',
        attempted: true,
        delivered: true,
        responsePending: true,
        responseState: 'responded_non_visible_tool',
        ledgerStatus: 'responded',
        acceptanceUnknown: false,
        reason: 'non_visible_tool_without_task_progress',
        diagnostics: ['non_visible_tool_without_task_progress'],
        userVisibleImpact: {
          state: 'none',
        },
      })
      .mockResolvedValueOnce({
        messageId: 'm-opencode-queued',
        providerId: 'opencode',
        attempted: true,
        delivered: false,
        responsePending: false,
        responseState: 'empty_assistant_turn',
        ledgerStatus: 'failed_terminal',
        acceptanceUnknown: false,
        reason: 'empty_assistant_turn',
        diagnostics: ['empty_assistant_turn'],
        userVisibleImpact: {
          state: 'error',
          reasonCode: 'backend_error',
          message: 'empty_assistant_turn',
        },
      });

    await store.getState().sendTeamMessage('my-team', {
      member: 'bob',
      text: 'hello',
    });
    await store.getState().refreshSendMessageRuntimeDeliveryStatus('my-team', {
      messageId: 'm-opencode-queued',
      statusMessageId: 'm-opencode-blocker',
    });

    expect(hoisted.getOpenCodeRuntimeDeliveryStatus).toHaveBeenNthCalledWith(
      1,
      'my-team',
      'm-opencode-blocker'
    );
    expect(hoisted.getOpenCodeRuntimeDeliveryStatus).toHaveBeenNthCalledWith(
      2,
      'my-team',
      'm-opencode-queued'
    );
    expect(store.getState().sendMessageWarning).toBe(
      'OpenCode runtime delivery failed. Message was saved to inbox, but live delivery did not complete. Reason: OpenCode returned an empty assistant turn.'
    );
    expect(store.getState().sendMessageDebugDetails).toMatchObject({
      messageId: 'm-opencode-queued',
      statusMessageId: 'm-opencode-queued',
      userVisibleState: 'error',
    });
  });

  it('clears OpenCode runtime diagnostics only for the matching message id', async () => {
    const store = createSliceStore();
    hoisted.sendMessage.mockResolvedValue({
      deliveredToInbox: true,
      messageId: 'm-opencode-pending',
      runtimeDelivery: {
        providerId: 'opencode',
        attempted: true,
        delivered: true,
        responsePending: true,
        responseState: 'pending',
        ledgerStatus: 'accepted',
        acceptanceUnknown: false,
        reason: 'assistant_response_pending',
        diagnostics: ['assistant_response_pending'],
      },
    });

    await store.getState().sendTeamMessage('my-team', {
      member: 'bob',
      text: 'hello',
    });

    store.getState().clearSendMessageRuntimeDiagnostics('other-message');
    expect(store.getState().sendMessageWarning).toBe(
      'OpenCode delivery is still being checked. Message was saved and will be observed before retry if needed.'
    );
    expect(store.getState().sendMessageDebugDetails?.messageId).toBe('m-opencode-pending');

    store.getState().clearSendMessageRuntimeDiagnostics('m-opencode-pending');
    expect(store.getState().sendMessageWarning).toBeNull();
    expect(store.getState().sendMessageDebugDetails).toBeNull();
  });

  it('clears OpenCode runtime diagnostics after normal success or send failure', async () => {
    const store = createSliceStore();
    hoisted.sendMessage
      .mockResolvedValueOnce({
        deliveredToInbox: true,
        messageId: 'm-opencode-failed',
        runtimeDelivery: {
          providerId: 'opencode',
          attempted: true,
          delivered: false,
          reason: 'runtime_unavailable',
        },
      })
      .mockResolvedValueOnce({
        deliveredToInbox: true,
        messageId: 'm-ok',
      })
      .mockRejectedValueOnce(new Error('boom'));

    await store.getState().sendTeamMessage('my-team', { member: 'bob', text: 'first' });
    expect(store.getState().sendMessageDebugDetails?.messageId).toBe('m-opencode-failed');

    await store.getState().sendTeamMessage('my-team', { member: 'alice', text: 'second' });
    expect(store.getState().sendMessageWarning).toBeNull();
    expect(store.getState().sendMessageDebugDetails).toBeNull();
    expect(store.getState().lastSendMessageResult?.messageId).toBe('m-ok');

    await expect(
      store.getState().sendTeamMessage('my-team', { member: 'alice', text: 'third' })
    ).rejects.toThrow('boom');
    expect(store.getState().sendMessageWarning).toBeNull();
    expect(store.getState().sendMessageDebugDetails).toBeNull();
    expect(store.getState().sendMessageError).toBe('boom');
  });

  it('maps task status verify failure in updateKanban and rethrows', async () => {
    const store = createSliceStore();
    hoisted.updateKanban.mockRejectedValue(new Error('Task status update verification failed: 12'));

    await expect(
      store.getState().updateKanban('my-team', '12', { op: 'request_changes' })
    ).rejects.toThrow('Task status update verification failed: 12');

    expect(store.getState().reviewActionError).toBe(
      'Failed to update task status (possible agent conflict).'
    );
  });

  it('maps task status verify failure in requestReview and rethrows', async () => {
    const store = createSliceStore();
    hoisted.requestReview.mockRejectedValue(
      new Error('Task status update verification failed: 22')
    );

    await expect(store.getState().requestReview('my-team', '22')).rejects.toThrow(
      'Task status update verification failed: 22'
    );
    expect(store.getState().reviewActionError).toBe(
      'Failed to update task status (possible agent conflict).'
    );
  });

  it('does not warm task-change summaries on team open', async () => {
    const store = createSliceStore();
    hoisted.getData.mockResolvedValue({
      teamName: 'my-team',
      config: { name: 'My Team' },
      tasks: [
        {
          id: 'completed-1',
          owner: 'alice',
          status: 'completed',
          createdAt: '2026-03-20T08:00:00.000Z',
          updatedAt: '2026-03-20T12:00:00.000Z',
        },
      ],
      members: [],
      messages: [],
      kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
    });

    await store.getState().selectTeam('my-team');

    expect(store.getState().warmTaskChangeSummaries).not.toHaveBeenCalled();
  });

  it('commits owner slot drops in the current session while persistence is disabled', () => {
    const store = createSliceStore();

    store
      .getState()
      .commitTeamGraphOwnerSlotDrop(
        'my-team',
        'agent-alice',
        { ringIndex: 0, sectorIndex: 2 },
        'agent-bob',
        { ringIndex: 0, sectorIndex: 1 }
      );

    expect(store.getState().slotAssignmentsByTeam['my-team']).toEqual({
      'agent-alice': { ringIndex: 0, sectorIndex: 2 },
      'agent-bob': { ringIndex: 0, sectorIndex: 1 },
    });
    expect(store.getState().graphLayoutSessionByTeam['my-team']).toEqual({
      mode: 'manual',
      signature: null,
    });
  });

  it('stores non-default graph layout mode without mutating radial slot assignments', () => {
    const store = createSliceStore();
    store
      .getState()
      .commitTeamGraphOwnerSlotDrop('my-team', 'agent-alice', { ringIndex: 0, sectorIndex: 2 });

    store.getState().setTeamGraphLayoutMode('my-team', 'radial');

    expect(store.getState().graphLayoutModeByTeam['my-team']).toBe('radial');
    expect(store.getState().slotAssignmentsByTeam['my-team']).toEqual({
      'agent-alice': { ringIndex: 0, sectorIndex: 2 },
    });

    store.getState().setTeamGraphLayoutMode('my-team', 'grid-under-lead');

    expect(store.getState().graphLayoutModeByTeam['my-team']).toBe('grid-under-lead');
    expect(store.getState().slotAssignmentsByTeam['my-team']).toEqual({
      'agent-alice': { ringIndex: 0, sectorIndex: 2 },
    });
  });

  it('swaps grid owners from canonical visible order without mutating radial slots', () => {
    const store = createSliceStore();
    store.setState({
      teamDataCacheByName: {
        'my-team': createTeamSnapshot({
          config: {
            name: 'My Team',
            members: [
              { name: 'team-lead', agentId: 'lead-agent' },
              { name: 'alice', agentId: 'agent-alice' },
              { name: 'bob', agentId: 'agent-bob' },
              { name: 'tom', agentId: 'agent-tom' },
            ],
          },
          members: [
            { name: 'team-lead', agentId: 'lead-agent', agentType: 'team-lead' },
            { name: 'alice', agentId: 'agent-alice' },
            { name: 'bob', agentId: 'agent-bob' },
            { name: 'tom', agentId: 'agent-tom' },
          ],
        }),
      },
      slotAssignmentsByTeam: {
        'my-team': {
          'agent-alice': { ringIndex: 0, sectorIndex: 2 },
        },
      },
    });

    store.getState().swapTeamGraphGridOwners('my-team', 'agent-alice', 'agent-tom');

    expect(store.getState().gridOwnerOrderByTeam['my-team']).toEqual([
      'agent-tom',
      'agent-bob',
      'agent-alice',
    ]);
    expect(store.getState().slotAssignmentsByTeam['my-team']).toEqual({
      'agent-alice': { ringIndex: 0, sectorIndex: 2 },
    });
  });

  it('keeps grid owner order unchanged when radial slots are committed', () => {
    const store = createSliceStore();
    store.setState({
      gridOwnerOrderByTeam: {
        'my-team': ['agent-bob', 'agent-alice'],
      },
    });

    store
      .getState()
      .commitTeamGraphOwnerSlotDrop('my-team', 'agent-alice', { ringIndex: 0, sectorIndex: 2 });

    expect(store.getState().gridOwnerOrderByTeam['my-team']).toEqual(['agent-bob', 'agent-alice']);
  });

  it('replaces persisted slot assignments with defaults while persistence is disabled', () => {
    const store = createSliceStore();
    store.setState({
      slotLayoutVersion: 'stable-slots-v1',
      slotAssignmentsByTeam: {
        'my-team': {
          alice: { ringIndex: 0, sectorIndex: 3 },
        },
      },
    });

    store.getState().ensureTeamGraphSlotAssignments('my-team', [
      { name: 'alice', agentId: 'agent-alice' },
      { name: 'bob', agentId: 'agent-bob' },
    ]);

    expect(store.getState().slotAssignmentsByTeam['my-team']).toEqual({
      'agent-alice': { ringIndex: 0, sectorIndex: 0 },
      'agent-bob': { ringIndex: 0, sectorIndex: 1 },
    });
  });

  it('seeds first-open cardinal slot defaults for small visible teams with no saved placements', () => {
    const store = createSliceStore();

    store.getState().ensureTeamGraphSlotAssignments('my-team', [
      { name: 'alice', agentId: 'agent-alice' },
      { name: 'bob', agentId: 'agent-bob' },
      { name: 'tom', agentId: 'agent-tom' },
      { name: 'jack', agentId: 'agent-jack' },
    ]);

    expect(store.getState().slotAssignmentsByTeam['my-team']).toEqual({
      'agent-alice': { ringIndex: 0, sectorIndex: 0 },
      'agent-bob': { ringIndex: 0, sectorIndex: 1 },
      'agent-jack': { ringIndex: 0, sectorIndex: 2 },
      'agent-tom': { ringIndex: 0, sectorIndex: 3 },
    });
  });

  it('uses config member order instead of transient visible member array order for defaults', () => {
    const store = createSliceStore();

    store.getState().ensureTeamGraphSlotAssignments(
      'my-team',
      [
        { name: 'jack', agentId: 'agent-jack' },
        { name: 'tom', agentId: 'agent-tom' },
        { name: 'alice', agentId: 'agent-alice' },
        { name: 'bob', agentId: 'agent-bob' },
      ],
      [
        { name: 'alice', agentId: 'agent-alice' },
        { name: 'bob', agentId: 'agent-bob' },
        { name: 'tom', agentId: 'agent-tom' },
        { name: 'jack', agentId: 'agent-jack' },
      ]
    );

    expect(store.getState().slotAssignmentsByTeam['my-team']).toEqual({
      'agent-alice': { ringIndex: 0, sectorIndex: 0 },
      'agent-bob': { ringIndex: 0, sectorIndex: 1 },
      'agent-tom': { ringIndex: 0, sectorIndex: 2 },
      'agent-jack': { ringIndex: 0, sectorIndex: 3 },
    });
  });

  it('ignores the lead member when deriving small-team cardinal defaults', () => {
    const store = createSliceStore();

    store.getState().ensureTeamGraphSlotAssignments('my-team', [
      { name: 'team-lead', agentId: 'lead-id' },
      { name: 'alice', agentId: 'agent-alice' },
      { name: 'bob', agentId: 'agent-bob' },
      { name: 'tom', agentId: 'agent-tom' },
      { name: 'jack', agentId: 'agent-jack' },
    ]);

    expect(store.getState().slotAssignmentsByTeam['my-team']).toEqual({
      'agent-alice': { ringIndex: 0, sectorIndex: 0 },
      'agent-bob': { ringIndex: 0, sectorIndex: 1 },
      'agent-jack': { ringIndex: 0, sectorIndex: 2 },
      'agent-tom': { ringIndex: 0, sectorIndex: 3 },
    });
  });

  it('drops hidden persisted slot assignments and reseeds visible members while persistence is disabled', () => {
    const store = createSliceStore();
    store.setState({
      slotLayoutVersion: 'stable-slots-v1',
      slotAssignmentsByTeam: {
        'my-team': {
          'agent-hidden': { ringIndex: 2, sectorIndex: 4 },
        },
      },
    });

    store.getState().ensureTeamGraphSlotAssignments('my-team', [
      { name: 'hidden', agentId: 'agent-hidden', removedAt: 1776326400000 },
      { name: 'alice', agentId: 'agent-alice' },
      { name: 'bob', agentId: 'agent-bob' },
    ]);

    expect(store.getState().slotAssignmentsByTeam['my-team']).toEqual({
      'agent-alice': { ringIndex: 0, sectorIndex: 0 },
      'agent-bob': { ringIndex: 0, sectorIndex: 1 },
    });
  });

  it('resets stale slot assignments when slot layout version mismatches', () => {
    const store = createSliceStore();
    store.setState({
      slotLayoutVersion: 'legacy-layout-version',
      slotAssignmentsByTeam: {
        'other-team': {
          'agent-old': { ringIndex: 9, sectorIndex: 9 },
        },
        'my-team': {
          alice: { ringIndex: 0, sectorIndex: 1 },
        },
      },
    });

    store
      .getState()
      .ensureTeamGraphSlotAssignments('my-team', [{ name: 'alice', agentId: 'agent-alice' }]);

    expect(store.getState().slotLayoutVersion).toBe('stable-slots-v1');
    expect(store.getState().slotAssignmentsByTeam).toEqual({
      'my-team': {
        'agent-alice': { ringIndex: 0, sectorIndex: 0 },
      },
    });
  });

  it('ignores hidden-member persisted slot assignments while persistence is disabled', () => {
    const store = createSliceStore();
    store.setState({
      slotLayoutVersion: 'stable-slots-v1',
      slotAssignmentsByTeam: {
        'my-team': {
          'agent-hidden': { ringIndex: 1, sectorIndex: 5 },
          'agent-visible': { ringIndex: 0, sectorIndex: 2 },
        },
      },
    });

    store
      .getState()
      .ensureTeamGraphSlotAssignments('my-team', [{ name: 'visible', agentId: 'agent-visible' }]);

    expect(store.getState().slotAssignmentsByTeam['my-team']).toEqual({
      'agent-visible': { ringIndex: 0, sectorIndex: 0 },
    });
  });

  it('reseeds defaults again while the team remains in default mode and visible owners change', () => {
    const store = createSliceStore();

    store.getState().ensureTeamGraphSlotAssignments('my-team', [
      { name: 'alice', agentId: 'agent-alice' },
      { name: 'bob', agentId: 'agent-bob' },
    ]);

    store.getState().ensureTeamGraphSlotAssignments('my-team', [
      { name: 'alice', agentId: 'agent-alice' },
      { name: 'bob', agentId: 'agent-bob' },
      { name: 'tom', agentId: 'agent-tom' },
      { name: 'jack', agentId: 'agent-jack' },
    ]);

    expect(store.getState().slotAssignmentsByTeam['my-team']).toEqual({
      'agent-alice': { ringIndex: 0, sectorIndex: 0 },
      'agent-bob': { ringIndex: 0, sectorIndex: 1 },
      'agent-jack': { ringIndex: 0, sectorIndex: 2 },
      'agent-tom': { ringIndex: 0, sectorIndex: 3 },
    });
    expect(store.getState().graphLayoutSessionByTeam['my-team']).toEqual({
      mode: 'default',
      signature: 'agent-alice|agent-bob|agent-jack|agent-tom',
    });
  });

  it('does not reshuffle existing owners after the team enters manual mode', () => {
    const store = createSliceStore();

    store.getState().ensureTeamGraphSlotAssignments('my-team', [
      { name: 'alice', agentId: 'agent-alice' },
      { name: 'bob', agentId: 'agent-bob' },
    ]);

    store.getState().setTeamGraphOwnerSlotAssignment('my-team', 'agent-alice', {
      ringIndex: 1,
      sectorIndex: 4,
    });

    store.getState().ensureTeamGraphSlotAssignments('my-team', [
      { name: 'alice', agentId: 'agent-alice' },
      { name: 'bob', agentId: 'agent-bob' },
      { name: 'tom', agentId: 'agent-tom' },
      { name: 'jack', agentId: 'agent-jack' },
    ]);

    expect(store.getState().slotAssignmentsByTeam['my-team']).toEqual({
      'agent-alice': { ringIndex: 1, sectorIndex: 4 },
      'agent-bob': { ringIndex: 0, sectorIndex: 1 },
    });
    expect(store.getState().graphLayoutSessionByTeam['my-team']).toEqual({
      mode: 'manual',
      signature: 'agent-alice|agent-bob',
    });
  });

  it('normalizes legacy six-owner row-orbit slots before preserving manual layout', () => {
    const store = createSliceStore();
    const members = [
      { name: 'alice', agentId: 'agent-alice' },
      { name: 'bob', agentId: 'agent-bob' },
      { name: 'tom', agentId: 'agent-tom' },
      { name: 'jack', agentId: 'agent-jack' },
      { name: 'nova', agentId: 'agent-nova' },
      { name: 'atlas', agentId: 'agent-atlas' },
    ];
    store.setState({
      slotAssignmentsByTeam: {
        'my-team': {
          'agent-alice': { ringIndex: 0, sectorIndex: 0 },
          'agent-atlas': { ringIndex: 0, sectorIndex: 1 },
          'agent-bob': { ringIndex: 0, sectorIndex: 2 },
          'agent-jack': { ringIndex: 1, sectorIndex: 0 },
          'agent-nova': { ringIndex: 1, sectorIndex: 1 },
          'agent-tom': { ringIndex: 1, sectorIndex: 2 },
        },
      },
      graphLayoutSessionByTeam: {
        'my-team': {
          mode: 'manual',
          signature: null,
        },
      },
    });

    store.getState().ensureTeamGraphSlotAssignments('my-team', members);

    expect(store.getState().slotAssignmentsByTeam['my-team']).toEqual({
      'agent-alice': { ringIndex: 0, sectorIndex: 0 },
      'agent-atlas': { ringIndex: 0, sectorIndex: 1 },
      'agent-bob': { ringIndex: 0, sectorIndex: 2 },
      'agent-jack': { ringIndex: 2, sectorIndex: 0 },
      'agent-nova': { ringIndex: 2, sectorIndex: 1 },
      'agent-tom': { ringIndex: 2, sectorIndex: 2 },
    });
    expect(store.getState().graphLayoutSessionByTeam['my-team']).toEqual({
      mode: 'manual',
      signature: null,
    });
  });

  it('resets graph slot assignments back to defaults when reopening the graph surface', () => {
    const store = createSliceStore();
    store.setState({
      teamDataCacheByName: {
        'my-team': createTeamSnapshot({
          members: [
            { name: 'alice', agentId: 'agent-alice' },
            { name: 'bob', agentId: 'agent-bob' },
            { name: 'tom', agentId: 'agent-tom' },
            { name: 'jack', agentId: 'agent-jack' },
          ],
        }),
      },
    });

    store.getState().ensureTeamGraphSlotAssignments('my-team', [
      { name: 'alice', agentId: 'agent-alice' },
      { name: 'bob', agentId: 'agent-bob' },
      { name: 'tom', agentId: 'agent-tom' },
      { name: 'jack', agentId: 'agent-jack' },
    ]);

    store
      .getState()
      .commitTeamGraphOwnerSlotDrop(
        'my-team',
        'agent-alice',
        { ringIndex: 0, sectorIndex: 2 },
        'agent-jack',
        { ringIndex: 0, sectorIndex: 0 }
      );

    store.getState().resetTeamGraphSlotAssignmentsToDefaults('my-team');

    expect(store.getState().slotAssignmentsByTeam['my-team']).toEqual({
      'agent-alice': { ringIndex: 0, sectorIndex: 0 },
      'agent-bob': { ringIndex: 0, sectorIndex: 1 },
      'agent-jack': { ringIndex: 0, sectorIndex: 2 },
      'agent-tom': { ringIndex: 0, sectorIndex: 3 },
    });
    expect(store.getState().graphLayoutSessionByTeam['my-team']).toEqual({
      mode: 'default',
      signature: 'agent-alice|agent-bob|agent-jack|agent-tom',
    });
  });

  it('syncs both team and graph tab labels when the team display name changes', async () => {
    const store = createSliceStore();
    const getAllPaneTabs = vi.fn(() => [
      createTestTab({ id: 'team-tab', type: 'team', teamName: 'my-team', label: 'my-team' }),
      createTestTab({
        id: 'graph-tab',
        type: 'graph',
        teamName: 'my-team',
        label: 'my-team Graph',
      }),
    ]);
    const updateTabLabel = vi.fn();

    store.setState({
      getAllPaneTabs,
      updateTabLabel,
    });

    hoisted.getData.mockResolvedValue({
      teamName: 'my-team',
      config: { name: 'Northstar', members: [], projectPath: '/repo' },
      tasks: [],
      members: [],
      messages: [],
      kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
      processes: [],
    });

    await store.getState().selectTeam('my-team');

    expect(updateTabLabel).toHaveBeenCalledWith('team-tab', 'Northstar');
    expect(updateTabLabel).toHaveBeenCalledWith('graph-tab', 'Northstar Graph');
  });

  it('labels a host team tab with the summary name, not the technical id', async () => {
    const store = createSliceStore();
    const hostId = 'host-team:4900dab8-9f1f-5000-8000-000000000000';
    const updateTabLabel = vi.fn();
    store.setState({
      getAllPaneTabs: vi.fn(() => [
        createTestTab({ id: 'team-tab', type: 'team', teamName: hostId, label: hostId }),
      ]),
      updateTabLabel,
      teamByName: { [hostId]: { teamName: hostId, displayName: 'zz-a2' } },
    } as never);
    hoisted.getData.mockResolvedValue({
      teamName: hostId,
      config: { name: hostId, members: [], projectPath: '/repo' },
      tasks: [],
      members: [],
      messages: [],
      kanbanState: { teamName: hostId, reviewers: [], tasks: {} },
      processes: [],
    });

    await store.getState().selectTeam(hostId);

    expect(updateTabLabel).toHaveBeenCalledWith('team-tab', 'zz-a2');
  });

  it('clears stale selectedTeamData immediately when selecting an uncached team', async () => {
    const store = createSliceStore();
    const nextTeamData = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();

    store.setState({
      selectedTeamName: 'alpha-team',
      selectedTeamData: createTeamSnapshot({
        teamName: 'alpha-team',
        config: { name: 'Alpha Team' },
      }),
    });

    hoisted.getData.mockImplementationOnce(async () => nextTeamData.promise);

    const selectPromise = store.getState().selectTeam('beta-team');

    expect(store.getState().selectedTeamName).toBe('beta-team');
    expect(store.getState().selectedTeamLoading).toBe(true);
    expect(store.getState().selectedTeamData).toBeNull();

    nextTeamData.resolve(
      createTeamSnapshot({
        teamName: 'beta-team',
        config: { name: 'Beta Team' },
      })
    );
    await selectPromise;

    expect(store.getState().selectedTeamData?.teamName).toBe('beta-team');
  });

  it('repoints selectedTeamData to the cached snapshot immediately on team switch', async () => {
    const store = createSliceStore();
    const nextTeamData = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();
    const cachedBeta = createTeamSnapshot({
      teamName: 'beta-team',
      config: { name: 'Beta Team' },
    });

    store.setState({
      selectedTeamName: 'alpha-team',
      selectedTeamData: createTeamSnapshot({
        teamName: 'alpha-team',
        config: { name: 'Alpha Team' },
      }),
      teamDataCacheByName: {
        'beta-team': cachedBeta,
      },
    });

    hoisted.getData.mockImplementationOnce(async () => nextTeamData.promise);

    const selectPromise = store.getState().selectTeam('beta-team');

    expect(store.getState().selectedTeamName).toBe('beta-team');
    expect(store.getState().selectedTeamData).toBe(cachedBeta);

    nextTeamData.resolve(cachedBeta);
    await selectPromise;

    expect(store.getState().selectedTeamData).toBe(cachedBeta);

    const hostKey = 'host-team:TEST-retained-selection';
    const hostData = createTeamSnapshot({ teamName: hostKey });
    const cache = { ...store.getState().teamDataCacheByName, [hostKey]: hostData };
    store.setState({ teamDataCacheByName: cache });
    hoisted.isElectronMode.mockReturnValue(true);
    vi.stubGlobal('navigator', { platform: 'Win32' });
    try {
      for (const message of ['Host team read unavailable', 'Host teams unavailable']) {
        hoisted.getData.mockRejectedValueOnce(new Error(message));
        await store.getState().selectTeam(hostKey, { forceFreshSnapshot: true });

        expect(store.getState().selectedTeamName).toBe(hostKey);
        expect(store.getState().selectedTeamData).toBe(hostData);
        expect(store.getState().teamDataCacheByName).toBe(cache);
        expect(store.getState().selectedTeamError).toBe(message);
        expect(store.getState().selectedTeamLoading).toBe(false);
      }
      hoisted.getData.mockResolvedValueOnce(hostData);
      await store.getState().selectTeam(hostKey, { forceFreshSnapshot: true });

      expect(store.getState().selectedTeamError).toBeNull();
      expect(store.getState().selectedTeamData).toBe(hostData);
    } finally {
      hoisted.isElectronMode.mockReturnValue(false);
      vi.unstubAllGlobals();
    }
  });

  it('commits selectTeam thin snapshot before post-paint messages and activity meta refreshes', async () => {
    vi.useFakeTimers();
    stubAnimationFrameWithTimer();
    const store = createSliceStore();
    const messagesRequest = createDeferredPromise<{
      messages: Array<{
        from: string;
        text: string;
        timestamp: string;
        messageId: string;
        source: 'inbox';
      }>;
      nextCursor: null;
      hasMore: false;
      feedRevision: string;
    }>();
    const metaRequest = createDeferredPromise<{
      teamName: string;
      computedAt: string;
      feedRevision: string;
      members: Record<string, never>;
    }>();
    const thinSnapshot = createTeamSnapshot({
      config: { name: 'Thin Team' },
      members: [{ name: 'alice', role: 'developer', currentTaskId: null }],
    });

    hoisted.getData.mockResolvedValueOnce(thinSnapshot);
    hoisted.getMessagesPage.mockImplementationOnce(() => messagesRequest.promise);
    hoisted.getMemberActivityMeta.mockImplementationOnce(() => metaRequest.promise);

    await store.getState().selectTeam('my-team');

    expect(hoisted.getData).toHaveBeenCalledWith('my-team', {
      includeMemberBranches: false,
    });
    expect(store.getState().selectedTeamLoading).toBe(false);
    expect(store.getState().selectedTeamData).toEqual(thinSnapshot);
    expect(hoisted.getMessagesPage).not.toHaveBeenCalled();
    expect(hoisted.getMemberActivityMeta).not.toHaveBeenCalled();

    await flushPostPaintTeamEnrichments();

    expect(hoisted.getMessagesPage).toHaveBeenCalledWith('my-team', { limit: 50 });
    expect(hoisted.getMemberActivityMeta).not.toHaveBeenCalled();

    messagesRequest.resolve({
      messages: [],
      nextCursor: null,
      hasMore: false,
      feedRevision: 'rev-thin',
    });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(hoisted.getMemberActivityMeta).toHaveBeenCalledWith('my-team');

    metaRequest.resolve({
      teamName: 'my-team',
      computedAt: '2026-03-12T10:00:00.000Z',
      feedRevision: 'rev-thin',
      members: {},
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(store.getState().selectedTeamData).toEqual(thinSnapshot);
    expect(store.getState().selectedTeamError).toBeNull();
  });

  it('refetches messages head after paint even if a head was already hydrated during this load', async () => {
    vi.useFakeTimers();
    stubAnimationFrameWithTimer();
    const store = createSliceStore();
    const thinSnapshot = createTeamSnapshot({
      config: { name: 'Thin Team' },
      members: [{ name: 'alice', role: 'developer', currentTaskId: null }],
    });
    const dataRequest = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();

    hoisted.getData.mockImplementationOnce(() => dataRequest.promise);
    hoisted.getMessagesPage.mockResolvedValue({
      messages: [],
      nextCursor: null,
      hasMore: false,
      feedRevision: 'rev-during-load',
    });

    const selectPromise = store.getState().selectTeam('my-team');
    await store.getState().refreshTeamMessagesHead('my-team');
    expect(hoisted.getMessagesPage).toHaveBeenCalledTimes(1);

    dataRequest.resolve(thinSnapshot);
    await selectPromise;
    await flushPostPaintTeamEnrichments();
    await Promise.resolve();
    await Promise.resolve();

    expect(hoisted.getMessagesPage).toHaveBeenCalledTimes(2);
    expect(store.getState().selectedTeamData).toEqual(thinSnapshot);
  });

  it('does not apply deleted tasks from a team that is no longer selected', async () => {
    const store = createSliceStore();
    const firstRequest = createDeferredPromise<Array<{ id: string }>>();
    hoisted.getDeletedTasks
      .mockImplementationOnce(() => firstRequest.promise)
      .mockResolvedValueOnce([{ id: 'task-b' }]);

    store.setState({ selectedTeamName: 'team-a' });
    const first = store.getState().fetchDeletedTasks('team-a');
    store.setState({ selectedTeamName: 'team-b' });
    firstRequest.resolve([{ id: 'task-a' }]);
    await first;

    expect(store.getState().deletedTasks).toEqual([]);
    expect(store.getState().deletedTasksLoading).toBe(false);

    await store.getState().fetchDeletedTasks('team-b');
    expect(store.getState().deletedTasks).toEqual([{ id: 'task-b' }]);
  });

  it('does not let a stale deleted-task fetch clear loading for a newer request', async () => {
    const store = createSliceStore();
    const firstRequest = createDeferredPromise<Array<{ id: string }>>();
    const secondRequest = createDeferredPromise<Array<{ id: string }>>();
    hoisted.getDeletedTasks
      .mockImplementationOnce(() => firstRequest.promise)
      .mockImplementationOnce(() => secondRequest.promise);

    store.setState({ selectedTeamName: 'team-a' });
    const first = store.getState().fetchDeletedTasks('team-a');
    store.setState({ selectedTeamName: 'team-b' });
    const second = store.getState().fetchDeletedTasks('team-b');
    firstRequest.resolve([{ id: 'task-a' }]);
    await first;

    expect(store.getState().deletedTasks).toEqual([]);
    expect(store.getState().deletedTasksLoading).toBe(true);

    secondRequest.resolve([{ id: 'task-b' }]);
    await second;
    expect(store.getState().deletedTasks).toEqual([{ id: 'task-b' }]);
    expect(store.getState().deletedTasksLoading).toBe(false);
  });

  it('clears deleted tasks when selectTeam switches to a different team', async () => {
    const store = createSliceStore();
    hoisted.getData.mockResolvedValueOnce(
      createTeamSnapshot({
        config: { name: 'Team B' },
        members: [{ name: 'alice', role: 'developer', currentTaskId: null }],
      })
    );
    store.setState({
      selectedTeamName: 'team-a',
      deletedTasks: [createTeamTaskFixture({ id: 'task-a' })],
      deletedTasksLoading: true,
    });

    const selectPromise = store.getState().selectTeam('team-b');
    expect(store.getState().deletedTasks).toEqual([]);
    expect(store.getState().deletedTasksLoading).toBe(false);
    await selectPromise;
    expect(store.getState().deletedTasks).toEqual([]);
    expect(store.getState().deletedTasksLoading).toBe(false);
  });

  it('keeps deleted tasks when selectTeam reloads the same team', async () => {
    const store = createSliceStore();
    hoisted.getData.mockResolvedValueOnce(
      createTeamSnapshot({
        config: { name: 'Team A' },
        members: [{ name: 'alice', role: 'developer', currentTaskId: null }],
      })
    );
    store.setState({
      selectedTeamName: 'team-a',
      deletedTasks: [createTeamTaskFixture({ id: 'task-a' })],
      deletedTasksLoading: false,
    });

    await store.getState().selectTeam('team-a');
    expect(store.getState().deletedTasks).toEqual([createTeamTaskFixture({ id: 'task-a' })]);
  });

  it('refetches messages head after paint when the cached head is from an older load', async () => {
    vi.useFakeTimers();
    stubAnimationFrameWithTimer();
    const store = createSliceStore();
    const thinSnapshot = createTeamSnapshot({
      config: { name: 'Thin Team' },
      members: [{ name: 'alice', role: 'developer', currentTaskId: null }],
    });

    hoisted.getData.mockResolvedValueOnce(thinSnapshot);
    store.setState({
      teamMessagesByName: {
        'my-team': {
          canonicalMessages: [],
          optimisticMessages: [],
          feedRevision: 'rev-existing',
          nextCursor: null,
          hasMore: false,
          lastFetchedAt: Date.now() - 5_000,
          loadingHead: false,
          loadingOlder: false,
          headHydrated: true,
        },
      },
    });

    await store.getState().selectTeam('my-team');
    await flushPostPaintTeamEnrichments();
    await Promise.resolve();
    await Promise.resolve();

    expect(hoisted.getMessagesPage).toHaveBeenCalledTimes(1);
    expect(store.getState().selectedTeamData).toEqual(thinSnapshot);
  });

  it('keeps selected team data visible when post-paint message refresh fails', async () => {
    vi.useFakeTimers();
    stubAnimationFrameWithTimer();
    const store = createSliceStore();
    const thinSnapshot = createTeamSnapshot({
      config: { name: 'Thin Team' },
      members: [{ name: 'alice', role: 'developer', currentTaskId: null }],
    });

    hoisted.getData.mockResolvedValueOnce(thinSnapshot);
    hoisted.getMessagesPage.mockRejectedValueOnce(new Error('message feed unavailable'));

    await store.getState().selectTeam('my-team');
    await flushPostPaintTeamEnrichments();
    await Promise.resolve();
    await Promise.resolve();

    expect(hoisted.getMessagesPage).toHaveBeenCalledTimes(1);
    expect(store.getState().selectedTeamData).toEqual(thinSnapshot);
    expect(store.getState().selectedTeamError).toBeNull();
    expect(store.getState().teamMessagesByName['my-team']?.loadingHead).toBe(false);
  });

  it('queues a full team refresh behind an in-flight thin selectTeam snapshot', async () => {
    vi.useFakeTimers();
    stubAnimationFrameWithTimer();
    const store = createSliceStore();
    const thinRequest = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();
    const thinSnapshot = createTeamSnapshot({
      config: { name: 'Thin Team' },
    });
    const fullSnapshot = createTeamSnapshot({
      config: { name: 'Full Team' },
      members: [{ name: 'alice', role: 'developer', currentTaskId: null, gitBranch: 'feature/a' }],
    });

    hoisted.getData
      .mockImplementationOnce(() => thinRequest.promise)
      .mockResolvedValueOnce(fullSnapshot);

    const selectPromise = store.getState().selectTeam('my-team');
    await Promise.resolve();

    await store.getState().refreshTeamData('my-team', { withDedup: true });

    expect(hoisted.getData).toHaveBeenCalledTimes(1);
    expect(__getTeamScopedTransientStateForTests('my-team')).toMatchObject({
      hasQueuedFullTeamDataRefreshAfterThin: true,
    });

    thinRequest.resolve(thinSnapshot);
    await selectPromise;

    expect(store.getState().selectedTeamData).toEqual(thinSnapshot);
    expect(hoisted.getData).toHaveBeenCalledTimes(1);

    await flushPostPaintTeamEnrichments();
    await Promise.resolve();
    await Promise.resolve();

    expect(hoisted.getData).toHaveBeenCalledTimes(2);
    expect(hoisted.getData.mock.calls[1]).toEqual(['my-team']);
    expect(store.getState().selectedTeamData).toEqual(fullSnapshot);
    expect(__getTeamScopedTransientStateForTests('my-team')).toMatchObject({
      hasQueuedFullTeamDataRefreshAfterThin: false,
    });
  });

  it('drains queued full team refresh through the post-paint fallback when rAF never fires', async () => {
    vi.useFakeTimers();
    stubAnimationFrameNeverFires();
    const store = createSliceStore();
    const thinRequest = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();

    hoisted.getData
      .mockImplementationOnce(() => thinRequest.promise)
      .mockResolvedValueOnce(
        createTeamSnapshot({
          config: { name: 'Full Team After Fallback' },
        })
      );

    const selectPromise = store.getState().selectTeam('my-team');
    await Promise.resolve();
    await store.getState().refreshTeamData('my-team', { withDedup: true });

    thinRequest.resolve(createTeamSnapshot({ config: { name: 'Thin Team' } }));
    await selectPromise;

    await vi.advanceTimersByTimeAsync(499);
    expect(hoisted.getData).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    await Promise.resolve();
    await Promise.resolve();

    expect(hoisted.getData).toHaveBeenCalledTimes(2);
    expect(store.getState().selectedTeamData?.config.name).toBe('Full Team After Fallback');
    expect(__getTeamScopedTransientStateForTests('my-team')).toMatchObject({
      hasQueuedFullTeamDataRefreshAfterThin: false,
      hasPostPaintTeamEnrichmentTimer: false,
    });
  });

  it('keeps selected team data visible when post-paint activity meta refresh fails', async () => {
    vi.useFakeTimers();
    stubAnimationFrameWithTimer();
    const store = createSliceStore();
    const thinSnapshot = createTeamSnapshot({
      config: { name: 'Thin Team' },
      members: [{ name: 'alice', role: 'developer', currentTaskId: null }],
    });

    hoisted.getData.mockResolvedValueOnce(thinSnapshot);
    hoisted.getMessagesPage.mockResolvedValueOnce({
      messages: [
        {
          from: 'alice',
          text: 'Fresh message',
          timestamp: '2026-03-12T10:00:00.000Z',
          messageId: 'msg-fresh',
          source: 'inbox',
        },
      ],
      nextCursor: null,
      hasMore: false,
      feedRevision: 'rev-meta-fail',
    });
    hoisted.getMemberActivityMeta.mockRejectedValueOnce(new Error('meta unavailable'));

    await store.getState().selectTeam('my-team');
    await flushPostPaintTeamEnrichments();
    await flushMicrotasks();

    expect(hoisted.getMemberActivityMeta).toHaveBeenCalledWith('my-team');
    expect(store.getState().selectedTeamData).toEqual(thinSnapshot);
    expect(store.getState().selectedTeamError).toBeNull();
  });

  it('does not share a forced full refresh request with an in-flight thin selectTeam request', async () => {
    const store = createSliceStore();
    const thinRequest = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();
    const fullRequest = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();
    const thinSnapshot = createTeamSnapshot({ config: { name: 'Thin Team' } });
    const fullSnapshot = createTeamSnapshot({
      config: { name: 'Full Team' },
      members: [{ name: 'alice', role: 'developer', currentTaskId: null, gitBranch: 'feature/a' }],
    });

    hoisted.getData
      .mockImplementationOnce(() => thinRequest.promise)
      .mockImplementationOnce(() => fullRequest.promise);

    const selectPromise = store.getState().selectTeam('my-team');
    await flushMicrotasks();

    const fullPromise = store.getState().refreshTeamData('my-team', { withDedup: false });

    expect(hoisted.getData).toHaveBeenCalledTimes(2);
    expect(hoisted.getData.mock.calls[0]).toEqual(['my-team', { includeMemberBranches: false }]);
    expect(hoisted.getData.mock.calls[1]).toEqual(['my-team']);

    thinRequest.resolve(thinSnapshot);
    await selectPromise;
    fullRequest.resolve(fullSnapshot);
    await fullPromise;

    expect(store.getState().selectedTeamData).toEqual(fullSnapshot);
  });

  it('does not let a late thin selectTeam snapshot clear members loaded by an earlier full refresh', async () => {
    const store = createSliceStore();
    const thinRequest = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();
    const fullRequest = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();
    const thinSnapshot = createTeamSnapshot({
      config: { name: 'Thin Team' },
      members: [],
    });
    const fullSnapshot = createTeamSnapshot({
      config: { name: 'Full Team' },
      members: [{ name: 'alice', role: 'developer', currentTaskId: null, gitBranch: 'feature/a' }],
    });

    store.setState({
      teamByName: {
        'my-team': {
          teamName: 'my-team',
          displayName: 'My Team',
          description: '',
          memberCount: 1,
          members: [{ name: 'alice', role: 'developer' }],
          taskCount: 0,
          lastActivity: null,
        },
      },
    });
    hoisted.getData
      .mockImplementationOnce(() => thinRequest.promise)
      .mockImplementationOnce(() => fullRequest.promise);

    const selectPromise = store.getState().selectTeam('my-team');
    await flushMicrotasks();
    const fullPromise = store.getState().refreshTeamData('my-team', { withDedup: false });

    fullRequest.resolve(fullSnapshot);
    await fullPromise;
    expect(store.getState().selectedTeamData).toEqual(fullSnapshot);

    thinRequest.resolve(thinSnapshot);
    await selectPromise;

    expect(store.getState().selectedTeamData).toEqual(fullSnapshot);
    expect(store.getState().teamDataCacheByName['my-team']).toEqual(fullSnapshot);
    expect(selectResolvedMembersForTeamName(store.getState(), 'my-team')).toHaveLength(1);
  });

  it('does not let a late failed selectTeam request clear members loaded by a full refresh', async () => {
    const store = createSliceStore();
    const thinRequest = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();
    const fullRequest = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();
    const fullSnapshot = createTeamSnapshot({
      config: { name: 'Full Team' },
      members: [{ name: 'alice', role: 'developer', currentTaskId: null, gitBranch: 'feature/a' }],
    });

    store.setState({
      teamByName: {
        'my-team': {
          teamName: 'my-team',
          displayName: 'My Team',
          description: '',
          memberCount: 1,
          members: [{ name: 'alice', role: 'developer' }],
          taskCount: 0,
          lastActivity: null,
        },
      },
    });
    hoisted.getData
      .mockImplementationOnce(() => thinRequest.promise)
      .mockImplementationOnce(() => fullRequest.promise);

    const selectPromise = store.getState().selectTeam('my-team');
    await flushMicrotasks();
    const fullPromise = store.getState().refreshTeamData('my-team', { withDedup: false });

    fullRequest.resolve(fullSnapshot);
    await fullPromise;
    expect(store.getState().selectedTeamData).toEqual(fullSnapshot);
    expect(store.getState().selectedTeamLoading).toBe(false);

    thinRequest.reject(new Error('Timeout after 30000ms: team:getData(my-team,mode=thin)'));
    await selectPromise;

    expect(store.getState().selectedTeamData).toEqual(fullSnapshot);
    expect(store.getState().teamDataCacheByName['my-team']).toEqual(fullSnapshot);
    expect(store.getState().selectedTeamLoading).toBe(false);
    expect(store.getState().selectedTeamError).toBeNull();
  });

  it('preserves an earlier full refresh even when the cached baseline had the same member names', async () => {
    const store = createSliceStore();
    const thinRequest = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();
    const fullRequest = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();
    const cachedSnapshot = createTeamSnapshot({
      config: { name: 'Cached Team' },
      members: [{ name: 'alice', role: 'developer', currentTaskId: null }],
    });
    const thinSnapshot = createTeamSnapshot({
      config: { name: 'Thin Team' },
      members: [],
    });
    const fullSnapshot = createTeamSnapshot({
      config: { name: 'Full Team' },
      members: [{ name: 'alice', role: 'developer', currentTaskId: null, gitBranch: 'feature/a' }],
    });

    store.setState({
      teamByName: {
        'my-team': {
          teamName: 'my-team',
          displayName: 'My Team',
          description: '',
          memberCount: 1,
          members: [{ name: 'alice', role: 'developer' }],
          taskCount: 0,
          lastActivity: null,
        },
      },
      teamDataCacheByName: {
        'my-team': cachedSnapshot,
      },
    });
    hoisted.getData
      .mockImplementationOnce(() => thinRequest.promise)
      .mockImplementationOnce(() => fullRequest.promise);

    const selectPromise = store.getState().selectTeam('my-team');
    await flushMicrotasks();
    const fullPromise = store.getState().refreshTeamData('my-team', { withDedup: false });

    fullRequest.resolve(fullSnapshot);
    await fullPromise;
    expect(store.getState().selectedTeamData).toEqual(fullSnapshot);

    thinRequest.resolve(thinSnapshot);
    await selectPromise;

    expect(store.getState().selectedTeamData).toEqual(fullSnapshot);
    expect(store.getState().teamDataCacheByName['my-team']).toEqual(fullSnapshot);
  });

  it('does not let an empty selectTeam snapshot clear an already cached member roster', async () => {
    const store = createSliceStore();
    const cachedSnapshot = createTeamSnapshot({
      config: { name: 'Cached Team' },
      members: [{ name: 'alice', role: 'developer', currentTaskId: null, gitBranch: 'feature/a' }],
    });
    const thinSnapshot = createTeamSnapshot({
      config: { name: 'Thin Team' },
      members: [],
    });

    store.setState({
      teamByName: {
        'my-team': {
          teamName: 'my-team',
          displayName: 'My Team',
          description: '',
          memberCount: 1,
          members: [{ name: 'alice', role: 'developer' }],
          taskCount: 0,
          lastActivity: null,
        },
      },
      teamDataCacheByName: {
        'my-team': cachedSnapshot,
      },
    });
    hoisted.getData.mockResolvedValueOnce(thinSnapshot);

    await store.getState().selectTeam('my-team');

    expect(store.getState().selectedTeamData).toEqual(cachedSnapshot);
    expect(store.getState().teamDataCacheByName['my-team']).toEqual(cachedSnapshot);
    expect(selectResolvedMembersForTeamName(store.getState(), 'my-team')).toHaveLength(1);
  });

  it('does not treat a lead-only selectTeam snapshot as a confirmed teammate roster', async () => {
    const store = createSliceStore();
    const cachedSnapshot = createTeamSnapshot({
      config: { name: 'Cached Team' },
      members: [
        { name: 'team-lead', agentType: 'team-lead', currentTaskId: null },
        { name: 'alice', role: 'developer', currentTaskId: null },
      ],
    });
    const leadOnlySnapshot = createTeamSnapshot({
      config: { name: 'Lead Only Thin Team' },
      members: [{ name: 'team-lead', agentType: 'team-lead', currentTaskId: null }],
    });

    store.setState({
      teamByName: {
        'my-team': {
          teamName: 'my-team',
          displayName: 'My Team',
          description: '',
          memberCount: 1,
          members: [{ name: 'alice', role: 'developer' }],
          taskCount: 0,
          lastActivity: null,
        },
      },
      teamDataCacheByName: {
        'my-team': cachedSnapshot,
      },
    });
    hoisted.getData.mockResolvedValueOnce(leadOnlySnapshot);

    await store.getState().selectTeam('my-team');

    expect(store.getState().selectedTeamData).toEqual(cachedSnapshot);
    expect(
      selectResolvedMembersForTeamName(store.getState(), 'my-team').map((m) => m.name)
    ).toEqual(['team-lead', 'alice']);
  });

  it('uses summary fallback instead of a stale cached roster when names no longer match', async () => {
    const store = createSliceStore();
    const cachedSnapshot = createTeamSnapshot({
      config: { name: 'Cached Team' },
      members: [{ name: 'alice', role: 'developer', currentTaskId: null }],
    });
    const emptySnapshot = createTeamSnapshot({
      config: { name: 'Thin Team' },
      members: [],
    });

    store.setState({
      teamByName: {
        'my-team': {
          teamName: 'my-team',
          displayName: 'My Team',
          description: '',
          memberCount: 1,
          members: [{ name: 'bob', role: 'reviewer' }],
          taskCount: 0,
          lastActivity: null,
        },
      },
      teamDataCacheByName: {
        'my-team': cachedSnapshot,
      },
    });
    hoisted.getData.mockResolvedValueOnce(emptySnapshot);

    await store.getState().selectTeam('my-team');

    expect(store.getState().selectedTeamData).toEqual(emptySnapshot);
    expect(selectResolvedMembersForTeamName(store.getState(), 'my-team')).toMatchObject([
      { name: 'bob', role: 'reviewer' },
    ]);
  });

  it('commits an empty selectTeam snapshot when the team summary is already solo', async () => {
    const store = createSliceStore();
    const cachedSnapshot = createTeamSnapshot({
      config: { name: 'Cached Team' },
      members: [{ name: 'alice', role: 'developer', currentTaskId: null }],
    });
    const soloSnapshot = createTeamSnapshot({
      config: { name: 'Solo Team' },
      members: [],
    });

    store.setState({
      teamByName: {
        'my-team': {
          teamName: 'my-team',
          displayName: 'Solo Team',
          description: '',
          memberCount: 0,
          taskCount: 0,
          lastActivity: null,
        },
      },
      teamDataCacheByName: {
        'my-team': cachedSnapshot,
      },
    });
    hoisted.getData.mockResolvedValueOnce(soloSnapshot);

    await store.getState().selectTeam('my-team');

    expect(store.getState().selectedTeamData).toEqual(soloSnapshot);
    expect(store.getState().teamDataCacheByName['my-team']).toEqual(soloSnapshot);
    expect(selectResolvedMembersForTeamName(store.getState(), 'my-team')).toHaveLength(0);
  });

  it('commits an empty cached-team selectTeam snapshot when no summary confirms teammates', async () => {
    const store = createSliceStore();
    const cachedSnapshot = createTeamSnapshot({
      config: { name: 'Cached Team' },
      members: [{ name: 'alice', role: 'developer', currentTaskId: null }],
    });
    const emptySnapshot = createTeamSnapshot({
      config: { name: 'Empty Team' },
      members: [],
    });

    store.setState({
      teamDataCacheByName: {
        'my-team': cachedSnapshot,
      },
      teamByName: {},
    });
    hoisted.getData.mockResolvedValueOnce(emptySnapshot);

    await store.getState().selectTeam('my-team');

    expect(store.getState().selectedTeamData).toEqual(emptySnapshot);
    expect(store.getState().teamDataCacheByName['my-team']).toEqual(emptySnapshot);
  });

  it('does not preserve a cached roster from a summary count without member names', async () => {
    const store = createSliceStore();
    const cachedSnapshot = createTeamSnapshot({
      config: { name: 'Cached Team' },
      members: [{ name: 'alice', role: 'developer', currentTaskId: null }],
    });
    const emptySnapshot = createTeamSnapshot({
      config: { name: 'Empty Team' },
      members: [],
    });

    store.setState({
      teamDataCacheByName: {
        'my-team': cachedSnapshot,
      },
      teamByName: {
        'my-team': {
          teamName: 'my-team',
          displayName: 'My Team',
          description: '',
          memberCount: 1,
          taskCount: 0,
          lastActivity: null,
        },
      },
    });
    hoisted.getData.mockResolvedValueOnce(emptySnapshot);

    await store.getState().selectTeam('my-team');

    expect(store.getState().selectedTeamData).toEqual(emptySnapshot);
    expect(selectResolvedMembersForTeamName(store.getState(), 'my-team')).toHaveLength(0);
  });

  it('preserves a cached roster when full launch failure metadata confirms the member names', async () => {
    const store = createSliceStore();
    const cachedSnapshot = createTeamSnapshot({
      config: { name: 'Cached Team' },
      members: [
        { name: 'alice', role: 'developer', currentTaskId: null },
        { name: 'bob', role: 'reviewer', currentTaskId: null },
      ],
    });
    const leadOnlySnapshot = createTeamSnapshot({
      config: { name: 'Lead Only Team' },
      members: [{ name: 'team-lead', agentType: 'team-lead', currentTaskId: null }],
    });

    store.setState({
      teamDataCacheByName: {
        'my-team': cachedSnapshot,
      },
      teamByName: {
        'my-team': {
          teamName: 'my-team',
          displayName: 'My Team',
          description: '',
          memberCount: 0,
          expectedMemberCount: 2,
          partialLaunchFailure: true,
          missingMembers: ['alice', 'bob'],
          taskCount: 0,
          lastActivity: null,
        },
      },
    });
    hoisted.getData.mockResolvedValueOnce(leadOnlySnapshot);

    await store.getState().selectTeam('my-team');

    expect(store.getState().selectedTeamData).toEqual(cachedSnapshot);
    expect(
      selectResolvedMembersForTeamName(store.getState(), 'my-team').map((member) => member.name)
    ).toEqual(['alice', 'bob']);
  });

  it('does not preserve a cached roster when launch failure metadata only names part of the team', async () => {
    const store = createSliceStore();
    const cachedSnapshot = createTeamSnapshot({
      config: { name: 'Cached Team' },
      members: [
        { name: 'alice', role: 'developer', currentTaskId: null },
        { name: 'bob', role: 'reviewer', currentTaskId: null },
      ],
    });
    const leadOnlySnapshot = createTeamSnapshot({
      config: { name: 'Lead Only Team' },
      members: [{ name: 'team-lead', agentType: 'team-lead', currentTaskId: null }],
    });

    store.setState({
      teamDataCacheByName: {
        'my-team': cachedSnapshot,
      },
      teamByName: {
        'my-team': {
          teamName: 'my-team',
          displayName: 'My Team',
          description: '',
          memberCount: 0,
          expectedMemberCount: 2,
          partialLaunchFailure: true,
          missingMembers: ['bob'],
          taskCount: 0,
          lastActivity: null,
        },
      },
    });
    hoisted.getData.mockResolvedValueOnce(leadOnlySnapshot);

    await store.getState().selectTeam('my-team');

    expect(store.getState().selectedTeamData).toEqual(leadOnlySnapshot);
    expect(
      selectResolvedMembersForTeamName(store.getState(), 'my-team').map((member) => member.name)
    ).toEqual(['team-lead']);
  });

  it('commits a late selectTeam snapshot that explicitly marks members as removed', async () => {
    const store = createSliceStore();
    const selectRequest = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();
    const activeSnapshot = createTeamSnapshot({
      members: [{ name: 'alice', role: 'developer', currentTaskId: null }],
    });
    const removedSnapshot = createTeamSnapshot({
      members: [
        { name: 'alice', role: 'developer', currentTaskId: null, removedAt: 1710000000000 },
      ],
    });

    hoisted.getData.mockImplementationOnce(() => selectRequest.promise);

    const selectPromise = store.getState().selectTeam('my-team');
    await flushMicrotasks();

    store.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: activeSnapshot,
      teamDataCacheByName: {
        'my-team': activeSnapshot,
      },
    });

    selectRequest.resolve(removedSnapshot);
    await selectPromise;

    expect(store.getState().selectedTeamData).toEqual(removedSnapshot);
    expect(store.getState().teamDataCacheByName['my-team']).toEqual(removedSnapshot);
  });

  it('still commits a late selectTeam snapshot when concurrent local state only changed tasks', async () => {
    const store = createSliceStore();
    const selectRequest = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();
    const previousSnapshot = createTeamSnapshot({
      members: [{ name: 'alice', role: 'developer', currentTaskId: null }],
      tasks: [{ id: 'task-1', subject: 'Old task', status: 'pending', owner: 'alice' }],
    });
    const locallyPatchedSnapshot = createTeamSnapshot({
      members: [{ name: 'alice', role: 'developer', currentTaskId: null }],
      tasks: [{ id: 'task-1', subject: 'Old task', status: 'pending', owner: 'alice' }],
    });
    const incomingSnapshot = createTeamSnapshot({
      config: { name: 'Server Team' },
      members: [
        { name: 'alice', role: 'developer', currentTaskId: null },
        { name: 'bob', role: 'reviewer', currentTaskId: null },
      ],
      tasks: [{ id: 'task-2', subject: 'Server task', status: 'pending', owner: 'bob' }],
    });

    store.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: previousSnapshot,
      teamDataCacheByName: {
        'my-team': previousSnapshot,
      },
    });
    hoisted.getData.mockImplementationOnce(() => selectRequest.promise);

    const selectPromise = store.getState().selectTeam('my-team');
    await flushMicrotasks();

    store.setState({
      selectedTeamData: locallyPatchedSnapshot,
      teamDataCacheByName: {
        'my-team': locallyPatchedSnapshot,
      },
    });

    selectRequest.resolve(incomingSnapshot);
    await selectPromise;

    expect(store.getState().selectedTeamData).toMatchObject({
      config: { name: 'Server Team' },
      members: [{ name: 'alice' }, { name: 'bob' }],
    });
  });

  it('does not preserve a stale roster when concurrent local state only changed tasks', async () => {
    const store = createSliceStore();
    const selectRequest = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();
    const previousSnapshot = createTeamSnapshot({
      members: [{ name: 'alice', role: 'developer', currentTaskId: null }],
      tasks: [{ id: 'task-1', subject: 'Old task', status: 'pending', owner: 'alice' }],
    });
    const locallyPatchedSnapshot = createTeamSnapshot({
      members: [{ name: 'alice', role: 'developer', currentTaskId: null }],
      tasks: [{ id: 'task-1', subject: 'Locally changed task', status: 'pending', owner: 'alice' }],
    });
    const leadOnlySnapshot = createTeamSnapshot({
      config: { name: 'Solo Team' },
      members: [{ name: 'team-lead', agentType: 'team-lead', currentTaskId: null }],
      tasks: [],
    });

    store.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: previousSnapshot,
      teamDataCacheByName: {
        'my-team': previousSnapshot,
      },
      teamByName: {
        'my-team': {
          teamName: 'my-team',
          displayName: 'Solo Team',
          description: '',
          memberCount: 0,
          taskCount: 0,
          lastActivity: null,
        },
      },
    });
    hoisted.getData.mockImplementationOnce(() => selectRequest.promise);

    const selectPromise = store.getState().selectTeam('my-team');
    await flushMicrotasks();

    store.setState({
      selectedTeamData: locallyPatchedSnapshot,
      teamDataCacheByName: {
        'my-team': locallyPatchedSnapshot,
      },
    });

    selectRequest.resolve(leadOnlySnapshot);
    await selectPromise;

    expect(store.getState().selectedTeamData).toEqual(leadOnlySnapshot);
    expect(
      selectResolvedMembersForTeamName(store.getState(), 'my-team').map((m) => m.name)
    ).toEqual(['team-lead']);
  });

  it('keeps one queued full refresh for repeated fanout while thin selectTeam is pending', async () => {
    vi.useFakeTimers();
    stubAnimationFrameWithTimer();
    const store = createSliceStore();
    const thinRequest = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();
    const fullSnapshot = createTeamSnapshot({
      config: { name: 'Full Team Once' },
    });

    hoisted.getData
      .mockImplementationOnce(() => thinRequest.promise)
      .mockResolvedValueOnce(fullSnapshot);

    const selectPromise = store.getState().selectTeam('my-team');
    await flushMicrotasks();

    await Promise.all([
      store.getState().refreshTeamData('my-team', { withDedup: true }),
      store.getState().refreshTeamData('my-team', { withDedup: true }),
    ]);

    expect(hoisted.getData).toHaveBeenCalledTimes(1);
    expect(__getTeamScopedTransientStateForTests('my-team')).toMatchObject({
      hasQueuedFullTeamDataRefreshAfterThin: true,
    });

    thinRequest.resolve(createTeamSnapshot({ config: { name: 'Thin Team' } }));
    await selectPromise;
    await flushPostPaintTeamEnrichments();
    await flushMicrotasks();

    expect(hoisted.getData).toHaveBeenCalledTimes(2);
    expect(store.getState().selectedTeamData).toEqual(fullSnapshot);
    expect(__getTeamScopedTransientStateForTests('my-team')).toMatchObject({
      hasQueuedFullTeamDataRefreshAfterThin: false,
    });
  });

  it('drains queued full refresh when thin selectTeam becomes stale after switching teams', async () => {
    const store = createSliceStore();
    const alphaThin = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();
    const alphaFull = createTeamSnapshot({
      teamName: 'alpha-team',
      config: { name: 'Alpha Full' },
    });

    hoisted.getData
      .mockImplementationOnce(() => alphaThin.promise)
      .mockResolvedValueOnce(
        createTeamSnapshot({ teamName: 'beta-team', config: { name: 'Beta' } })
      )
      .mockResolvedValueOnce(alphaFull);

    const alphaSelect = store.getState().selectTeam('alpha-team');
    await flushMicrotasks();
    await store.getState().refreshTeamData('alpha-team', { withDedup: true });

    expect(__getTeamScopedTransientStateForTests('alpha-team')).toMatchObject({
      hasQueuedFullTeamDataRefreshAfterThin: true,
    });

    await store.getState().selectTeam('beta-team');

    alphaThin.resolve(
      createTeamSnapshot({ teamName: 'alpha-team', config: { name: 'Alpha Thin' } })
    );
    await alphaSelect;
    await flushAsyncWork();

    expect(hoisted.getData).toHaveBeenCalledTimes(3);
    expect(hoisted.getData.mock.calls[2]).toEqual(['alpha-team']);
    expect(store.getState().selectedTeamName).toBe('beta-team');
    expect(store.getState().teamDataCacheByName['alpha-team']).toEqual(alphaFull);
    expect(__getTeamScopedTransientStateForTests('alpha-team')).toMatchObject({
      hasQueuedFullTeamDataRefreshAfterThin: false,
    });
  });

  it('clears queued full refresh when thin selectTeam fails structurally', async () => {
    const store = createSliceStore();
    const thinRequest = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();

    hoisted.getData.mockImplementationOnce(() => thinRequest.promise);

    const selectPromise = store.getState().selectTeam('my-team');
    await flushMicrotasks();
    await store.getState().refreshTeamData('my-team', { withDedup: true });

    expect(__getTeamScopedTransientStateForTests('my-team')).toMatchObject({
      hasQueuedFullTeamDataRefreshAfterThin: true,
    });

    thinRequest.reject(new Error('TEAM_DRAFT'));
    await selectPromise;

    expect(store.getState().selectedTeamError).toBe('TEAM_DRAFT');
    expect(__getTeamScopedTransientStateForTests('my-team')).toMatchObject({
      hasQueuedFullTeamDataRefreshAfterThin: false,
    });
  });

  it('lets the newer same-team selectTeam drain queued full refresh after its own paint', async () => {
    vi.useFakeTimers();
    stubAnimationFrameWithTimer();
    const store = createSliceStore();
    const thinRequest = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();
    const fullSnapshot = createTeamSnapshot({
      config: { name: 'Full After Newer Paint' },
    });

    hoisted.getData
      .mockImplementationOnce(() => thinRequest.promise)
      .mockResolvedValueOnce(fullSnapshot);

    const firstSelect = store.getState().selectTeam('my-team');
    await flushMicrotasks();
    await store.getState().refreshTeamData('my-team', { withDedup: true });
    const secondSelect = store
      .getState()
      .selectTeam('my-team', { allowReloadWhileProvisioning: true });

    thinRequest.resolve(createTeamSnapshot({ config: { name: 'Thin Team' } }));
    await Promise.all([firstSelect, secondSelect]);

    expect(hoisted.getData).toHaveBeenCalledTimes(1);
    expect(__getTeamScopedTransientStateForTests('my-team')).toMatchObject({
      hasQueuedFullTeamDataRefreshAfterThin: true,
      hasPostPaintTeamEnrichmentTimer: true,
    });

    await flushPostPaintTeamEnrichments();
    await flushMicrotasks();

    expect(hoisted.getData).toHaveBeenCalledTimes(2);
    expect(hoisted.getData.mock.calls[1]).toEqual(['my-team']);
    expect(store.getState().selectedTeamData).toEqual(fullSnapshot);
    expect(__getTeamScopedTransientStateForTests('my-team')).toMatchObject({
      hasQueuedFullTeamDataRefreshAfterThin: false,
    });
  });

  it('does not run stale post-paint messages for a team after switching away', async () => {
    vi.useFakeTimers();
    stubAnimationFrameWithTimer();
    const store = createSliceStore();

    hoisted.getData
      .mockResolvedValueOnce(
        createTeamSnapshot({ teamName: 'alpha-team', config: { name: 'Alpha' } })
      )
      .mockResolvedValueOnce(
        createTeamSnapshot({ teamName: 'beta-team', config: { name: 'Beta' } })
      );

    await store.getState().selectTeam('alpha-team');
    expect(__getTeamScopedTransientStateForTests('alpha-team')).toMatchObject({
      hasPostPaintTeamEnrichmentTimer: true,
    });

    await store.getState().selectTeam('beta-team');
    await flushPostPaintTeamEnrichments();
    await flushMicrotasks();

    expect(hoisted.getMessagesPage).toHaveBeenCalledTimes(1);
    expect(hoisted.getMessagesPage).toHaveBeenCalledWith('beta-team', { limit: 50 });
    expect(hoisted.getMessagesPage).not.toHaveBeenCalledWith('alpha-team', { limit: 50 });
  });

  it('clears queued full refresh and post-paint timer when deleting a loaded team', async () => {
    vi.useFakeTimers();
    stubAnimationFrameWithTimer();
    const store = createSliceStore();
    const thinRequest = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();

    hoisted.getData.mockImplementationOnce(() => thinRequest.promise);

    const selectPromise = store.getState().selectTeam('my-team');
    await flushMicrotasks();
    await store.getState().refreshTeamData('my-team', { withDedup: true });

    thinRequest.resolve(createTeamSnapshot({ config: { name: 'Thin Team' } }));
    await selectPromise;

    expect(__getTeamScopedTransientStateForTests('my-team')).toMatchObject({
      hasQueuedFullTeamDataRefreshAfterThin: true,
      hasPostPaintTeamEnrichmentTimer: true,
    });

    await store.getState().deleteTeam('my-team');

    expect(__getTeamScopedTransientStateForTests('my-team')).toMatchObject({
      hasQueuedFullTeamDataRefreshAfterThin: false,
      hasPostPaintTeamEnrichmentTimer: false,
    });

    await flushPostPaintTeamEnrichments();

    expect(hoisted.getMessagesPage).not.toHaveBeenCalled();
    expect(hoisted.getData).toHaveBeenCalledTimes(1);
  });

  it('keeps selected team data visible when post-structural sync work throws', async () => {
    const store = createSliceStore();
    const thinSnapshot = createTeamSnapshot({
      config: { name: 'Renamed Team' },
    });
    const updateTabLabel = vi.fn(() => {
      throw new Error('tab label failed');
    });

    store.setState({
      getAllPaneTabs: vi.fn(() => [
        createTestTab({ id: 'tab-1', type: 'team', teamName: 'my-team', label: 'Old Team' }),
      ]),
      updateTabLabel,
    });
    hoisted.getData.mockResolvedValueOnce(thinSnapshot);

    await store.getState().selectTeam('my-team');

    expect(updateTabLabel).toHaveBeenCalledWith('tab-1', 'Renamed Team');
    expect(store.getState().selectedTeamData).toEqual(thinSnapshot);
    expect(store.getState().selectedTeamError).toBeNull();
  });

  it('distinguishes historical feed changes from visible head changes in refreshTeamMessagesHead', async () => {
    const store = createSliceStore();
    const existingMessages: InboxMessage[] = [
      {
        from: 'team-lead',
        text: 'Stable head',
        timestamp: '2026-03-20T08:00:00.000Z',
        read: true,
        source: 'lead_session',
        messageId: 'msg-1',
      },
    ];

    store.setState({
      teamMessagesByName: {
        'my-team': {
          canonicalMessages: existingMessages,
          optimisticMessages: [],
          feedRevision: 'rev-1',
          nextCursor: 'cursor-1',
          hasMore: true,
          lastFetchedAt: 123,
          loadingHead: false,
          loadingOlder: false,
          headHydrated: true,
        },
      },
    });

    hoisted.getMessagesPage.mockResolvedValueOnce({
      messages: existingMessages.map((message) => ({ ...message })),
      nextCursor: 'cursor-1',
      hasMore: true,
      feedRevision: 'rev-2',
    });

    const result = await store.getState().refreshTeamMessagesHead('my-team');
    const nextEntry = store.getState().teamMessagesByName['my-team'];

    expect(result).toEqual({
      feedChanged: true,
      headChanged: false,
      feedRevision: 'rev-2',
    });
    expect(nextEntry?.canonicalMessages).toBe(existingMessages);
    expect(nextEntry?.feedRevision).toBe('rev-2');
    expect(nextEntry?.nextCursor).toBe('cursor-1');
    expect(nextEntry?.hasMore).toBe(true);
  });

  it('retains only explicitly requested older pages at the same source revision', async () => {
    const store = createSliceStore();
    const messages = Array.from(
      { length: 4 },
      (_, index): InboxMessage => ({
        from: 'alice',
        to: 'user',
        text: `message ${4 - index}`,
        read: true,
        messageId: `msg-${4 - index}`,
        timestamp: new Date(10_000 - index * 1_000).toISOString(),
      })
    );
    hoisted.getMessagesPage
      .mockResolvedValueOnce({
        messages: messages.slice(0, 2),
        nextCursor: 'head-cursor',
        hasMore: true,
        feedRevision: 'revision',
      })
      .mockResolvedValueOnce({
        messages: messages.slice(2),
        nextCursor: 'older-cursor',
        hasMore: true,
        feedRevision: 'revision',
      })
      .mockResolvedValueOnce({
        messages: messages.slice(0, 2).map((m) => ({ ...m, read: false })),
        nextCursor: 'head-cursor',
        hasMore: true,
        feedRevision: 'revision',
      });
    await store.getState().refreshTeamMessagesHead('my-team');
    await store.getState().loadOlderTeamMessages('my-team');
    await store.getState().refreshTeamMessagesHead('my-team');
    const entry = store.getState().teamMessagesByName['my-team'];
    expect(entry.canonicalMessages.map((m) => m.messageId)).toEqual([
      'msg-4',
      'msg-3',
      'msg-2',
      'msg-1',
    ]);
    expect(entry.canonicalMessages[0].read).toBe(false);
    expect(entry.nextCursor).toBe('older-cursor');
    expect(entry.provenance?.pages).toEqual([
      expect.objectContaining({
        inputCursor: 'head-cursor',
        outputCursor: 'older-cursor',
        sourceRevision: 'revision',
        requestScope: expect.objectContaining({ contextId: 'local' }),
      }),
    ]);
  });

  it('retains incomplete source history notices through paging and clears them on a complete fresh head', async () => {
    const store = createSliceStore();
    const warning =
      'Some agent replies are incomplete or unavailable. Showing the retained messages.';
    const message: InboxMessage = {
      from: 'alice',
      to: 'user',
      text: 'Retained reply',
      read: true,
      messageId: 'TEST-retained-reply',
      timestamp: '2026-11-14T00:00:00.000Z',
      source: 'lead_session',
    };
    const pages = [
      {
        messages: [message],
        nextCursor: 'older',
        hasMore: true,
        feedRevision: 'partial',
        historyWarning: warning,
      },
      {
        messages: [{ ...message, messageId: 'TEST-older-reply' }],
        nextCursor: null,
        hasMore: false,
        feedRevision: 'partial',
      },
      { messages: [message], nextCursor: null, hasMore: false, feedRevision: 'complete' },
      { messages: [message], nextCursor: null, hasMore: false, feedRevision: 'complete' },
    ];
    hoisted.getMessagesPage.mockImplementation(async () => {
      const page = pages.shift();
      if (!page) throw new Error('Unexpected extra history read');
      return page;
    });
    await store.getState().refreshTeamMessagesHead('my-team');
    expect(store.getState().teamMessagesByName['my-team'].messagesError).toBe(warning);
    await store.getState().loadOlderTeamMessages('my-team');
    expect(store.getState().teamMessagesByName['my-team'].messagesError).toBe(warning);
    expect(store.getState().teamMessagesByName['my-team'].canonicalMessages).toHaveLength(2);
    await store.getState().refreshTeamMessagesHead('my-team');
    expect(store.getState().teamMessagesByName['my-team'].messagesError).toContain(
      'Showing the current history'
    );
    await store.getState().refreshTeamMessagesHead('my-team');
    expect(store.getState().teamMessagesByName['my-team'].messagesError).toBeNull();
  });

  // Old code promotes each message displaced from the poll head into permanent history.
  it('keeps a 50-message head bounded across advancing polls without Load older', async () => {
    const store = createSliceStore();
    for (let newest = 50; newest <= 70; newest += 1) {
      const messages = Array.from(
        { length: 50 },
        (_, index): InboxMessage => ({
          from: 'alice',
          to: 'user',
          text: `message ${newest - index}`,
          read: true,
          messageId: `msg-${newest - index}`,
          timestamp: new Date((newest - index) * 1_000).toISOString(),
        })
      );
      hoisted.getMessagesPage.mockResolvedValueOnce({
        messages,
        nextCursor: `cursor-${newest - 49}`,
        hasMore: true,
        feedRevision: `rev-${newest}`,
      });
      await store.getState().refreshTeamMessagesHead('my-team');
      expect(store.getState().teamMessagesByName['my-team'].canonicalMessages).toEqual(messages);
      expect(selectTeamMessages(store.getState(), 'my-team')).toHaveLength(50);
      expect(store.getState().teamMessagesByName['my-team'].provenance?.pages).toEqual([]);
    }
    expect(hoisted.getMessagesPage.mock.calls.every(([, params]) => !params.cursor)).toBe(true);
  });

  it('invalidates explicitly loaded history on a rewritten source and exposes explicit reload demand', async () => {
    const store = createSliceStore();
    const head: InboxMessage = {
      from: 'alice',
      to: 'user',
      text: 'head',
      read: true,
      timestamp: new Date(2000).toISOString(),
      messageId: 'head',
    };
    const older: InboxMessage = {
      ...head,
      text: 'older',
      timestamp: new Date(1000).toISOString(),
      messageId: 'older',
    };
    hoisted.getMessagesPage
      .mockResolvedValueOnce({
        messages: [head],
        nextCursor: 'head-cursor',
        hasMore: true,
        feedRevision: 'rev-1',
      })
      .mockResolvedValueOnce({
        messages: [older],
        nextCursor: null,
        hasMore: false,
        feedRevision: 'rev-1',
      })
      .mockResolvedValueOnce({
        messages: [head],
        nextCursor: 'fresh-head-cursor',
        hasMore: true,
        feedRevision: 'rev-2',
      });
    await store.getState().refreshTeamMessagesHead('my-team');
    await store.getState().loadOlderTeamMessages('my-team');
    await store.getState().refreshTeamMessagesHead('my-team');
    const entry = store.getState().teamMessagesByName['my-team'];
    expect(entry.canonicalMessages).toEqual([head]);
    expect(entry.historyReloadRequired).toBe(true);
    expect(entry.messagesError).toContain('Load older');
    expect(entry.hasMore).toBe(true);
    expect(entry.nextCursor).toBe('fresh-head-cursor');
    expect(hoisted.getMessagesPage).toHaveBeenCalledTimes(3);
    hoisted.getMessagesPage.mockResolvedValueOnce({
      messages: [{ ...older, text: 'rewritten older' }],
      nextCursor: null,
      hasMore: false,
      feedRevision: 'rev-2',
    });
    await store.getState().loadOlderTeamMessages('my-team');
    expect(store.getState().teamMessagesByName['my-team'].canonicalMessages[1].text).toBe(
      'rewritten older'
    );
    expect(store.getState().teamMessagesByName['my-team'].messagesError).toBeNull();
  });

  it('acknowledges optimistic messages found in an explicitly loaded older page', async () => {
    const store = createSliceStore();
    const message: InboxMessage = {
      from: 'user',
      to: 'alice',
      text: 'task #1',
      read: false,
      timestamp: new Date(1000).toISOString(),
      messageId: 'pending',
      taskRefs: [{ teamName: 'my-team', taskId: '1', displayId: '1' }],
    };
    hoisted.getMessagesPage.mockResolvedValueOnce({
      messages: [],
      nextCursor: 'cursor',
      hasMore: true,
      feedRevision: 'rev',
    });
    await store.getState().refreshTeamMessagesHead('my-team');
    store.setState({
      teamMessagesByName: {
        'my-team': {
          ...store.getState().teamMessagesByName['my-team'],
          optimisticMessages: [message],
        },
      },
    });
    hoisted.getMessagesPage.mockResolvedValueOnce({
      messages: [{ ...message, read: true }],
      nextCursor: null,
      hasMore: false,
      feedRevision: 'rev',
    });
    await store.getState().loadOlderTeamMessages('my-team');
    expect(store.getState().teamMessagesByName['my-team'].optimisticMessages).toEqual([]);
    expect(selectTeamMessages(store.getState(), 'my-team')).toEqual([{ ...message, read: true }]);
  });

  it('finishes stale paging before a queued head refresh without joining its own promise', async () => {
    const store = createSliceStore();
    hoisted.getMessagesPage.mockResolvedValueOnce({
      messages: [],
      nextCursor: 'cursor',
      hasMore: true,
      feedRevision: 'rev-1',
    });
    await store.getState().refreshTeamMessagesHead('my-team');
    const pendingPage = createDeferredPromise<{
      messages: InboxMessage[];
      nextCursor: string | null;
      hasMore: boolean;
      feedRevision: string;
    }>();
    hoisted.getMessagesPage.mockImplementationOnce(() => pendingPage.promise);
    const older = store.getState().loadOlderTeamMessages('my-team');
    const head = store.getState().refreshTeamMessagesHead('my-team');
    hoisted.getMessagesPage.mockResolvedValueOnce({
      messages: [],
      nextCursor: 'fresh-cursor',
      hasMore: true,
      feedRevision: 'rev-2',
    });
    pendingPage.resolve({
      messages: [
        {
          from: 'alice',
          text: 'obsolete page',
          timestamp: new Date(1000).toISOString(),
          read: true,
          messageId: 'obsolete',
        },
      ],
      nextCursor: null,
      hasMore: false,
      feedRevision: 'rev-2',
    });
    await Promise.all([older, head]);
    expect(store.getState().teamMessagesByName['my-team']).toMatchObject({
      canonicalMessages: [],
      feedRevision: 'rev-2',
      nextCursor: 'fresh-cursor',
      loadingHead: false,
      loadingOlder: false,
    });
    expect(hoisted.getMessagesPage).toHaveBeenCalledTimes(3);
  });

  it('rehydrates the current owner before paging from a retained prior-incarnation cache', async () => {
    const store = createSliceStore();
    const message: InboxMessage = {
      from: 'alice',
      to: 'user',
      text: 'old head',
      read: true,
      timestamp: new Date(3000).toISOString(),
      messageId: 'old-head',
    };
    hoisted.getMessagesPage
      .mockResolvedValueOnce({
        messages: [message],
        nextCursor: 'old-head-cursor',
        hasMore: true,
        feedRevision: 'same-revision',
      })
      .mockResolvedValueOnce({
        messages: [{ ...message, messageId: 'old-page', timestamp: new Date(2000).toISOString() }],
        nextCursor: 'old-tail-cursor',
        hasMore: true,
        feedRevision: 'same-revision',
      });
    await store.getState().refreshTeamMessagesHead('my-team');
    await store.getState().loadOlderTeamMessages('my-team');
    const oldEpoch =
      store.getState().teamMessagesByName['my-team'].provenance?.requestScope.teamStateEpoch;
    // The real launch lifecycle can bump the owner while retaining the visible cache.
    invalidateTeamLocalStateEpoch('my-team');
    hoisted.getMessagesPage
      .mockResolvedValueOnce({
        messages: [{ ...message, messageId: 'current-head' }],
        nextCursor: 'current-head-cursor',
        hasMore: true,
        feedRevision: 'same-revision',
      })
      .mockResolvedValueOnce({
        messages: [
          { ...message, messageId: 'current-page', timestamp: new Date(1000).toISOString() },
        ],
        nextCursor: null,
        hasMore: false,
        feedRevision: 'same-revision',
      });
    await store.getState().loadOlderTeamMessages('my-team');
    expect(hoisted.getMessagesPage.mock.calls.slice(2)).toEqual([
      ['my-team', { limit: 50 }],
      ['my-team', { cursor: 'current-head-cursor', limit: 50 }],
    ]);
    const current = store.getState().teamMessagesByName['my-team'];
    expect(current.canonicalMessages.map((m) => m.messageId)).toEqual([
      'current-head',
      'current-page',
    ]);
    expect(current.provenance?.requestScope.teamStateEpoch).not.toBe(oldEpoch);
    expect(current.provenance?.pages).toHaveLength(1);
    expect(current.provenance?.pages[0].inputCursor).toBe('current-head-cursor');
  });

  it('invalidates an exhausted older range when a same-revision live overlay shifts the head boundary', async () => {
    const store = createSliceStore();
    const durable = Array.from(
      { length: 100 },
      (_, index): InboxMessage => ({
        from: 'bob',
        to: 'user',
        text: `durable ${100 - index}`,
        read: true,
        messageId: `D${100 - index}`,
        timestamp: new Date((100 - index) * 1000).toISOString(),
      })
    );
    const live = Array.from(
      { length: 10 },
      (_, index): InboxMessage => ({
        ...durable[0],
        messageId: `L${10 - index}`,
        timestamp: new Date((110 - index) * 1000).toISOString(),
        text: 'live overlay',
      })
    );
    hoisted.getMessagesPage
      .mockResolvedValueOnce({
        messages: durable.slice(0, 50),
        nextCursor: 'D51-cursor',
        hasMore: true,
        feedRevision: 'durable-revision',
      })
      .mockResolvedValueOnce({
        messages: durable.slice(50),
        nextCursor: null,
        hasMore: false,
        feedRevision: 'durable-revision',
      })
      .mockResolvedValueOnce({
        messages: [...live, ...durable.slice(0, 40)],
        nextCursor: 'D61-cursor',
        hasMore: true,
        feedRevision: 'durable-revision',
      });
    await store.getState().refreshTeamMessagesHead('my-team');
    await store.getState().loadOlderTeamMessages('my-team');
    expect(store.getState().teamMessagesByName['my-team'].hasMore).toBe(false);
    await store.getState().refreshTeamMessagesHead('my-team');
    const entry = store.getState().teamMessagesByName['my-team'];
    expect(entry.canonicalMessages).toEqual([...live, ...durable.slice(0, 40)]);
    expect(entry.provenance?.pages).toEqual([]);
    expect(entry).toMatchObject({
      nextCursor: 'D61-cursor',
      hasMore: true,
      historyReloadRequired: true,
      messagesError: expect.stringContaining('Load older'),
    });
    expect(hoisted.getMessagesPage).toHaveBeenCalledTimes(3);
    hoisted.getMessagesPage.mockResolvedValueOnce({
      messages: durable.slice(40, 90),
      nextCursor: 'D11-cursor',
      hasMore: true,
      feedRevision: 'durable-revision',
    });
    await store.getState().loadOlderTeamMessages('my-team');
    expect(hoisted.getMessagesPage.mock.calls[3]).toEqual([
      'my-team',
      { cursor: 'D61-cursor', limit: 50 },
    ]);
    expect(
      store.getState().teamMessagesByName['my-team'].canonicalMessages.map((m) => m.messageId)
    ).toContain('D60');
  });

  it.each(['initial hydration', 'owner rehydration', 'stale-page recovery'] as const)(
    'observes head IPC failure during %s without rejecting the paging action or replacing trusted history',
    async (path) => {
      const store = createSliceStore();
      const message: InboxMessage = {
        from: 'alice',
        to: 'user',
        text: 'trusted',
        read: true,
        timestamp: new Date(1000).toISOString(),
        messageId: 'trusted',
      };
      if (path !== 'initial hydration') {
        hoisted.getMessagesPage.mockResolvedValueOnce({
          messages: [message],
          nextCursor: 'trusted-cursor',
          hasMore: true,
          feedRevision: 'rev-1',
        });
        await store.getState().refreshTeamMessagesHead('my-team');
      }
      const before = store.getState().teamMessagesByName['my-team'];
      if (path === 'owner rehydration') invalidateTeamLocalStateEpoch('my-team');
      if (path === 'stale-page recovery') {
        hoisted.getMessagesPage.mockResolvedValueOnce({
          messages: [{ ...message, messageId: 'stale-page' }],
          nextCursor: null,
          hasMore: false,
          feedRevision: 'rev-2',
        });
      }
      hoisted.getMessagesPage.mockRejectedValueOnce(new Error(`head unavailable during ${path}`));
      await expect(store.getState().loadOlderTeamMessages('my-team')).resolves.toBeUndefined();
      const failed = store.getState().teamMessagesByName['my-team'];
      expect(failed.messagesError).toBe(`head unavailable during ${path}`);
      expect(failed.loadingHead).toBe(false);
      expect(failed.loadingOlder).toBe(false);
      expect(failed.canonicalMessages).toEqual(before?.canonicalMessages ?? []);
      expect(failed.provenance).toBe(before?.provenance);
      expect(failed.nextCursor).toBe(before?.nextCursor ?? null);
      expect(failed.feedRevision).toBe(before?.feedRevision ?? null);
      expect(__getTeamScopedTransientStateForTests('my-team')).toMatchObject({
        hasQueuedHeadRefreshAfterOlder: false,
        hasPendingFreshMessagesHeadRefresh: false,
      });
      const callsAfterFailure = hoisted.getMessagesPage.mock.calls.length;
      // A fresh explicit retry must start a new head operation, not rejoin a retired promise.
      hoisted.getMessagesPage.mockResolvedValueOnce({
        messages: [message],
        nextCursor: 'retry-cursor',
        hasMore: true,
        feedRevision: 'rev-3',
      });
      await store.getState().refreshTeamMessagesHead('my-team');
      expect(hoisted.getMessagesPage).toHaveBeenCalledTimes(callsAfterFailure + 1);
      expect(store.getState().teamMessagesByName['my-team'].feedRevision).toBe('rev-3');
      hoisted.getMessagesPage.mockResolvedValueOnce({
        messages: [],
        nextCursor: null,
        hasMore: false,
        feedRevision: 'rev-3',
      });
      await expect(store.getState().loadOlderTeamMessages('my-team')).resolves.toBeUndefined();
      expect(store.getState().teamMessagesByName['my-team'].messagesError).toBeNull();
    }
  );

  it('observes a shared head IPC failure for paging while direct head callers still receive rejection', async () => {
    const store = createSliceStore();
    const pending = createDeferredPromise<{
      messages: InboxMessage[];
      nextCursor: string | null;
      hasMore: boolean;
      feedRevision: string;
    }>();
    hoisted.getMessagesPage.mockImplementationOnce(() => pending.promise);
    const head = store.getState().refreshTeamMessagesHead('my-team');
    const rejectedHead = expect(head).rejects.toThrow('shared head unavailable');
    const paging = store.getState().loadOlderTeamMessages('my-team');
    pending.reject(new Error('shared head unavailable'));
    await expect(paging).resolves.toBeUndefined();
    await rejectedHead;
    expect(store.getState().teamMessagesByName['my-team']).toMatchObject({
      messagesError: 'shared head unavailable',
      loadingHead: false,
      loadingOlder: false,
      headHydrated: false,
    });
    expect(hoisted.getMessagesPage).toHaveBeenCalledTimes(1);
  });

  it('fences an obsolete owner head failure observed by paging without clearing replacement loading or errors', async () => {
    const store = createSliceStore();
    const pending = createDeferredPromise<{
      messages: InboxMessage[];
      nextCursor: string | null;
      hasMore: boolean;
      feedRevision: string;
    }>();
    hoisted.getMessagesPage.mockImplementationOnce(() => pending.promise);
    const paging = store.getState().loadOlderTeamMessages('my-team');
    invalidateTeamLocalStateEpoch('my-team');
    const replacement = {
      ...store.getState().teamMessagesByName['my-team'],
      feedRevision: 'replacement-revision',
      messagesError: 'replacement notice',
      loadingHead: true,
      nextCursor: 'replacement-cursor',
    };
    store.setState({ teamMessagesByName: { 'my-team': replacement } });
    pending.reject(new Error('obsolete owner head unavailable'));
    await expect(paging).resolves.toBeUndefined();
    expect(store.getState().teamMessagesByName['my-team']).toBe(replacement);
    hoisted.getMessagesPage.mockResolvedValueOnce({
      messages: [],
      nextCursor: null,
      hasMore: false,
      feedRevision: 'replacement-revision',
    });
    await store.getState().refreshTeamMessagesHead('my-team');
    expect(hoisted.getMessagesPage).toHaveBeenCalledTimes(2);
    expect(store.getState().teamMessagesByName['my-team'].loadingHead).toBe(false);
  });

  it('exposes paging failures without replacing trusted history or its cursor', async () => {
    const store = createSliceStore();
    hoisted.getMessagesPage.mockResolvedValueOnce({
      messages: [],
      nextCursor: 'cursor',
      hasMore: true,
      feedRevision: 'rev',
    });
    await store.getState().refreshTeamMessagesHead('my-team');
    hoisted.getMessagesPage.mockRejectedValueOnce(new Error('page unavailable'));
    await store.getState().loadOlderTeamMessages('my-team');
    expect(store.getState().teamMessagesByName['my-team']).toMatchObject({
      loadingOlder: false,
      messagesError: 'page unavailable',
      nextCursor: 'cursor',
      hasMore: true,
    });
  });

  it('single-flights concurrent head refreshes and runs one fresh follow-up pass', async () => {
    const store = createSliceStore();
    const firstRequest = createDeferredPromise<{
      messages: Array<{
        from: string;
        text: string;
        timestamp: string;
        read: boolean;
        source: string;
        messageId: string;
      }>;
      nextCursor: string | null;
      hasMore: boolean;
      feedRevision: string;
    }>();

    store.setState({
      teamMessagesByName: {
        'my-team': {
          canonicalMessages: [],
          optimisticMessages: [],
          feedRevision: null,
          nextCursor: null,
          hasMore: false,
          lastFetchedAt: 0,
          loadingHead: false,
          loadingOlder: false,
          headHydrated: false,
        },
      },
    });

    hoisted.getMessagesPage
      .mockImplementationOnce(() => firstRequest.promise)
      .mockResolvedValueOnce({
        messages: [
          {
            from: 'team-lead',
            text: 'Newest head',
            timestamp: '2026-03-20T08:00:01.000Z',
            read: true,
            source: 'lead_session',
            messageId: 'msg-2',
          },
        ],
        nextCursor: 'cursor-2',
        hasMore: true,
        feedRevision: 'rev-2',
      });

    const p1 = store.getState().refreshTeamMessagesHead('my-team');
    const p2 = store.getState().refreshTeamMessagesHead('my-team');

    expect(hoisted.getMessagesPage).toHaveBeenCalledTimes(1);

    firstRequest.resolve({
      messages: [
        {
          from: 'team-lead',
          text: 'Old head',
          timestamp: '2026-03-20T08:00:00.000Z',
          read: true,
          source: 'lead_session',
          messageId: 'msg-1',
        },
      ],
      nextCursor: 'cursor-1',
      hasMore: true,
      feedRevision: 'rev-1',
    });

    await p1;
    await p2;
    await Promise.resolve();
    await Promise.resolve();

    expect(hoisted.getMessagesPage).toHaveBeenCalledTimes(2);
    expect(store.getState().teamMessagesByName['my-team']).toMatchObject({
      feedRevision: 'rev-2',
      nextCursor: 'cursor-2',
      hasMore: true,
      loadingHead: false,
      headHydrated: true,
    });
    expect(store.getState().teamMessagesByName['my-team']?.canonicalMessages[0]?.messageId).toBe(
      'msg-2'
    );
  });

  it('serializes head refresh behind an in-flight older-page load', async () => {
    const store = createSliceStore();
    const olderRequest = createDeferredPromise<{
      messages: Array<{
        from: string;
        text: string;
        timestamp: string;
        read: boolean;
        source: string;
        messageId: string;
      }>;
      nextCursor: string | null;
      hasMore: boolean;
      feedRevision: string;
    }>();

    store.setState({
      teamMessagesByName: {
        'my-team': {
          canonicalMessages: [
            {
              from: 'team-lead',
              text: 'Head 1',
              timestamp: '2026-03-20T08:00:02.000Z',
              read: true,
              source: 'lead_session',
              messageId: 'msg-3',
            },
            {
              from: 'alice',
              text: 'Head 0',
              timestamp: '2026-03-20T08:00:01.000Z',
              read: true,
              source: 'inbox',
              messageId: 'msg-2',
            },
          ],
          optimisticMessages: [],
          feedRevision: 'rev-1',
          nextCursor: 'cursor-older',
          hasMore: true,
          lastFetchedAt: 123,
          loadingHead: false,
          loadingOlder: false,
          headHydrated: true,
        },
      },
    });

    hoisted.getMessagesPage
      .mockImplementationOnce(() => olderRequest.promise)
      .mockResolvedValueOnce({
        messages: [
          {
            from: 'team-lead',
            text: 'Fresh head',
            timestamp: '2026-03-20T08:00:03.000Z',
            read: true,
            source: 'lead_session',
            messageId: 'msg-4',
          },
          {
            from: 'team-lead',
            text: 'Head 1',
            timestamp: '2026-03-20T08:00:02.000Z',
            read: true,
            source: 'lead_session',
            messageId: 'msg-3',
          },
        ],
        nextCursor: 'cursor-head',
        hasMore: true,
        feedRevision: 'rev-2',
      });

    const olderPromise = store.getState().loadOlderTeamMessages('my-team');
    const headPromise = store.getState().refreshTeamMessagesHead('my-team');

    expect(hoisted.getMessagesPage).toHaveBeenCalledTimes(1);
    expect(hoisted.getMessagesPage.mock.calls[0]).toEqual([
      'my-team',
      { cursor: 'cursor-older', limit: 50 },
    ]);

    olderRequest.resolve({
      messages: [
        {
          from: 'bob',
          text: 'Older tail',
          timestamp: '2026-03-20T08:00:00.000Z',
          read: true,
          source: 'inbox',
          messageId: 'msg-1',
        },
      ],
      nextCursor: null,
      hasMore: false,
      feedRevision: 'rev-1',
    });

    await olderPromise;
    await headPromise;

    expect(hoisted.getMessagesPage).toHaveBeenCalledTimes(2);
    expect(hoisted.getMessagesPage.mock.calls[1]).toEqual(['my-team', { limit: 50 }]);
    expect(
      store
        .getState()
        .teamMessagesByName[
          'my-team'
        ]?.canonicalMessages.map((message: { messageId?: string }) => message.messageId)
    ).toEqual(['msg-4', 'msg-3']);
    expect(store.getState().teamMessagesByName['my-team']).toMatchObject({
      historyReloadRequired: true,
      messagesError: expect.stringContaining('Load older'),
      nextCursor: 'cursor-head',
      hasMore: true,
      loadingHead: false,
      loadingOlder: false,
    });
  });

  it('drops a queued head refresh behind an older-page load when launch invalidates the team epoch', async () => {
    const store = createSliceStore();
    const olderRequest = createDeferredPromise<{
      messages: Array<{
        from: string;
        text: string;
        timestamp: string;
        read: boolean;
        source: string;
        messageId: string;
      }>;
      nextCursor: string | null;
      hasMore: boolean;
      feedRevision: string;
    }>();

    store.setState({
      teamMessagesByName: {
        'my-team': {
          canonicalMessages: [
            {
              from: 'team-lead',
              text: 'Head 1',
              timestamp: '2026-03-20T08:00:02.000Z',
              read: true,
              source: 'lead_session',
              messageId: 'msg-3',
            },
            {
              from: 'alice',
              text: 'Head 0',
              timestamp: '2026-03-20T08:00:01.000Z',
              read: true,
              source: 'inbox',
              messageId: 'msg-2',
            },
          ],
          optimisticMessages: [],
          feedRevision: 'rev-1',
          nextCursor: 'cursor-older',
          hasMore: true,
          lastFetchedAt: 123,
          loadingHead: false,
          loadingOlder: false,
          headHydrated: true,
        },
      },
    });

    hoisted.getMessagesPage.mockImplementationOnce(() => olderRequest.promise);

    const olderPromise = store.getState().loadOlderTeamMessages('my-team');
    const queuedHeadPromise = store.getState().refreshTeamMessagesHead('my-team');

    await Promise.resolve();
    await store.getState().launchTeam({
      teamName: 'my-team',
      cwd: '/tmp/project',
    });

    olderRequest.resolve({
      messages: [
        {
          from: 'bob',
          text: 'Older tail',
          timestamp: '2026-03-20T08:00:00.000Z',
          read: true,
          source: 'inbox',
          messageId: 'msg-1',
        },
      ],
      nextCursor: null,
      hasMore: false,
      feedRevision: 'rev-1',
    });

    await olderPromise;
    await expect(queuedHeadPromise).resolves.toEqual({
      feedChanged: false,
      headChanged: false,
      feedRevision: null,
    });

    expect(hoisted.getMessagesPage).toHaveBeenCalledTimes(1);
    expect(store.getState().teamMessagesByName['my-team']?.feedRevision).toBe('rev-1');
  });

  it('does not continue an older-page fetch with a stale cursor after launch invalidates while waiting for head refresh', async () => {
    const store = createSliceStore();
    const headRequest = createDeferredPromise<{
      messages: Array<{
        from: string;
        text: string;
        timestamp: string;
        read: boolean;
        source: string;
        messageId: string;
      }>;
      nextCursor: string | null;
      hasMore: boolean;
      feedRevision: string;
    }>();

    store.setState({
      teamMessagesByName: {
        'my-team': {
          canonicalMessages: [
            {
              from: 'team-lead',
              text: 'Head 1',
              timestamp: '2026-03-20T08:00:02.000Z',
              read: true,
              source: 'lead_session',
              messageId: 'msg-3',
            },
          ],
          optimisticMessages: [],
          feedRevision: 'rev-1',
          nextCursor: 'cursor-older',
          hasMore: true,
          lastFetchedAt: 123,
          loadingHead: false,
          loadingOlder: false,
          headHydrated: true,
        },
      },
    });

    hoisted.getMessagesPage.mockImplementationOnce(() => headRequest.promise);

    const headPromise = store.getState().refreshTeamMessagesHead('my-team');
    const olderPromise = store.getState().loadOlderTeamMessages('my-team');

    await Promise.resolve();
    await store.getState().launchTeam({
      teamName: 'my-team',
      cwd: '/tmp/project',
    });

    headRequest.resolve({
      messages: [
        {
          from: 'team-lead',
          text: 'Fresh head',
          timestamp: '2026-03-20T08:00:03.000Z',
          read: true,
          source: 'lead_session',
          messageId: 'msg-4',
        },
      ],
      nextCursor: 'cursor-head',
      hasMore: true,
      feedRevision: 'rev-2',
    });

    await headPromise;
    await olderPromise;

    expect(hoisted.getMessagesPage).toHaveBeenCalledTimes(1);
    expect(store.getState().teamMessagesByName['my-team']?.feedRevision).toBe('rev-1');
    expect(store.getState().teamMessagesByName['my-team']?.loadingOlder).toBe(false);
  });

  it('schedules pending-reply refresh through store-owned timers', async () => {
    vi.useFakeTimers();
    try {
      const store = createSliceStore();
      const refreshTeamMessagesHeadSpy = vi
        .spyOn(store.getState(), 'refreshTeamMessagesHead')
        .mockResolvedValue({
          feedChanged: true,
          headChanged: true,
          feedRevision: 'rev-2',
        });
      const refreshMemberActivityMetaSpy = vi
        .spyOn(store.getState(), 'refreshMemberActivityMeta')
        .mockResolvedValue(undefined);

      store.getState().syncTeamPendingReplyRefresh('my-team', 'tab-a', true, 1_000);

      await vi.advanceTimersByTimeAsync(999);
      expect(refreshTeamMessagesHeadSpy).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(refreshTeamMessagesHeadSpy).toHaveBeenCalledTimes(1);
      expect(refreshMemberActivityMetaSpy).toHaveBeenCalledTimes(1);

      store.getState().syncTeamPendingReplyRefresh('my-team', 'tab-a', true, 1_000);
      store.getState().syncTeamPendingReplyRefresh('my-team', 'tab-a', false);

      await vi.advanceTimersByTimeAsync(1_000);
      expect(refreshTeamMessagesHeadSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps pending-reply refresh ownership active while another source still waits for the same team', () => {
    const store = createSliceStore();

    store.getState().syncTeamPendingReplyRefresh('my-team', 'tab-a', true, 1_000);
    store.getState().syncTeamPendingReplyRefresh('my-team', 'tab-b', true, 1_000);
    store.getState().syncTeamPendingReplyRefresh('my-team', 'tab-b', false);

    expect(hasActiveTeamPendingReplyWait('my-team')).toBe(true);
    expect(getActiveTeamPendingReplyWaits()).toEqual(new Set(['my-team']));

    store.getState().syncTeamPendingReplyRefresh('my-team', 'tab-a', false);

    expect(hasActiveTeamPendingReplyWait('my-team')).toBe(false);
    expect(getActiveTeamPendingReplyWaits().size).toBe(0);
  });

  it('single-flights concurrent member activity refreshes and re-fetches after feed revision changes', async () => {
    const store = createSliceStore();
    const firstRequest = createDeferredPromise<{
      teamName: string;
      computedAt: string;
      members: Record<string, unknown>;
      feedRevision: string;
    }>();

    store.setState({
      teamMessagesByName: {
        'my-team': {
          canonicalMessages: [],
          optimisticMessages: [],
          feedRevision: 'rev-1',
          nextCursor: null,
          hasMore: false,
          lastFetchedAt: 0,
          loadingHead: false,
          loadingOlder: false,
          headHydrated: true,
        },
      },
      memberActivityMetaByTeam: {},
    });

    hoisted.getMemberActivityMeta
      .mockImplementationOnce(() => firstRequest.promise)
      .mockResolvedValueOnce({
        teamName: 'my-team',
        computedAt: '2026-03-12T10:00:01.000Z',
        members: {
          alice: {
            memberName: 'alice',
            lastAuthoredMessageAt: '2026-03-12T10:00:01.000Z',
            messageCountExact: 3,
            latestAuthoredMessageSignalsTermination: false,
          },
        },
        feedRevision: 'rev-2',
      });

    const p1 = store.getState().refreshMemberActivityMeta('my-team');

    store.setState((state: TeamSlice) => ({
      teamMessagesByName: {
        ...state.teamMessagesByName,
        'my-team': {
          ...state.teamMessagesByName['my-team'],
          feedRevision: 'rev-2',
        },
      },
    }));

    const p2 = store.getState().refreshMemberActivityMeta('my-team');

    expect(hoisted.getMemberActivityMeta).toHaveBeenCalledTimes(1);

    firstRequest.resolve({
      teamName: 'my-team',
      computedAt: '2026-03-12T10:00:00.000Z',
      members: {
        alice: {
          memberName: 'alice',
          lastAuthoredMessageAt: '2026-03-12T10:00:00.000Z',
          messageCountExact: 2,
          latestAuthoredMessageSignalsTermination: false,
        },
      },
      feedRevision: 'rev-1',
    });

    await p1;
    await p2;
    await Promise.resolve();
    await Promise.resolve();

    expect(hoisted.getMemberActivityMeta).toHaveBeenCalledTimes(2);
    expect(store.getState().memberActivityMetaByTeam['my-team']).toMatchObject({
      feedRevision: 'rev-2',
      members: {
        alice: {
          messageCountExact: 3,
        },
      },
    });
  });

  it('reuses member activity facts and resolved member refs when only meta wrapper fields change', async () => {
    const store = createSliceStore();
    const initialMetaMembers = {
      alice: {
        memberName: 'alice',
        lastAuthoredMessageAt: '2026-03-12T10:00:00.000Z',
        messageCountExact: 2,
        latestAuthoredMessageSignalsTermination: false,
      },
    };

    store.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: createTeamSnapshot({
        members: [
          {
            name: 'alice',
            currentTaskId: null,
            taskCount: 0,
          },
        ],
      }),
      teamDataCacheByName: {
        'my-team': createTeamSnapshot({
          members: [
            {
              name: 'alice',
              currentTaskId: null,
              taskCount: 0,
            },
          ],
        }),
      },
      teamMessagesByName: {
        'my-team': {
          canonicalMessages: [],
          optimisticMessages: [],
          feedRevision: 'rev-2',
          nextCursor: null,
          hasMore: false,
          lastFetchedAt: 0,
          loadingHead: false,
          loadingOlder: false,
          headHydrated: true,
        },
      },
      memberActivityMetaByTeam: {
        'my-team': {
          teamName: 'my-team',
          computedAt: '2026-03-12T10:00:00.000Z',
          members: initialMetaMembers,
          feedRevision: 'rev-1',
        },
      },
      leadActivityByTeam: {
        'my-team': 'active',
      },
      leadContextByTeam: {
        'my-team': {
          promptInputTokens: 12,
          outputTokens: 0,
          contextUsedTokens: 12,
          contextWindowTokens: 100,
          contextUsedPercent: 12,
          promptInputSource: 'anthropic_usage',
          updatedAt: '2026-03-12T10:00:00.000Z',
        },
      },
      memberSpawnStatusesByTeam: {
        'my-team': {
          alice: createMemberSpawnStatus(),
        },
      },
      memberSpawnSnapshotsByTeam: {
        'my-team': createMemberSpawnSnapshot(),
      },
    });

    const initialResolvedMembers = selectResolvedMembersForTeamName(store.getState(), 'my-team');

    hoisted.getMemberActivityMeta.mockResolvedValueOnce({
      teamName: 'my-team',
      computedAt: '2026-03-12T10:00:05.000Z',
      members: {
        alice: {
          memberName: 'alice',
          lastAuthoredMessageAt: '2026-03-12T10:00:00.000Z',
          messageCountExact: 2,
          latestAuthoredMessageSignalsTermination: false,
        },
      },
      feedRevision: 'rev-2',
    });

    await store.getState().refreshMemberActivityMeta('my-team');

    const nextMeta = store.getState().memberActivityMetaByTeam['my-team'];
    const nextResolvedMembers = selectResolvedMembersForTeamName(store.getState(), 'my-team');

    expect(nextMeta?.feedRevision).toBe('rev-2');
    expect(nextMeta?.members).toBe(initialMetaMembers);
    expect(nextResolvedMembers).toBe(initialResolvedMembers);
  });

  it('prefers selected team data over stale cached data for the active team', () => {
    const store = createSliceStore();
    const staleCachedData = createTeamSnapshot({
      members: [],
    });
    const freshSelectedData = createTeamSnapshot({
      members: [
        {
          name: 'alice',
          currentTaskId: null,
          taskCount: 0,
          color: 'blue',
        },
      ],
    });

    store.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: freshSelectedData,
      teamDataCacheByName: {
        'my-team': staleCachedData,
      },
      memberActivityMetaByTeam: {},
    });

    expect(selectTeamDataForName(store.getState(), 'my-team')).toBe(freshSelectedData);
    expect(selectResolvedMembersForTeamName(store.getState(), 'my-team')).toHaveLength(1);
  });

  it('falls back to config roster when snapshot members are temporarily empty', () => {
    const store = createSliceStore();
    const partialSnapshot = createTeamSnapshot({
      config: {
        name: 'My Team',
        members: [
          { name: 'team-lead', agentType: 'team-lead', providerId: 'codex' },
          { name: 'alice', role: 'reviewer', providerId: 'anthropic', color: 'blue' },
          { name: 'bob', role: 'developer', providerId: 'opencode' },
        ],
      },
      members: [],
      tasks: [
        {
          id: 'task-1',
          subject: 'Review current diff',
          status: 'in_progress',
          owner: 'alice',
        },
      ],
    });

    store.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: partialSnapshot,
      teamDataCacheByName: {
        'my-team': partialSnapshot,
      },
      memberActivityMetaByTeam: {},
    });

    const members = selectResolvedMembersForTeamName(store.getState(), 'my-team');

    expect(members.map((member) => member.name)).toEqual(['team-lead', 'alice', 'bob']);
    expect(members.find((member) => member.name === 'alice')).toMatchObject({
      role: 'reviewer',
      currentTaskId: 'task-1',
      taskCount: 1,
    });
    expect(selectResolvedMemberForTeamName(store.getState(), 'my-team', 'bob')).toMatchObject({
      name: 'bob',
      role: 'developer',
    });
  });

  it('falls back to team summary roster when detail snapshot temporarily has no members', () => {
    const store = createSliceStore();
    const partialSnapshot = createTeamSnapshot({
      config: {
        name: 'My Team',
        projectPath: '/repo',
      },
      members: [],
      tasks: [
        {
          id: 'task-1',
          subject: 'Build',
          status: 'in_progress',
          owner: 'alice',
        },
      ],
    });

    store.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: partialSnapshot,
      teamDataCacheByName: {
        'my-team': partialSnapshot,
      },
      teamByName: {
        'my-team': {
          teamName: 'my-team',
          displayName: 'My Team',
          description: '',
          memberCount: 2,
          taskCount: 1,
          lastActivity: null,
          leadName: 'team-lead',
          leadColor: 'purple',
          members: [
            { name: 'alice', role: 'developer', color: 'blue' },
            { name: 'bob', role: 'reviewer', color: 'green' },
          ],
        },
      },
      memberActivityMetaByTeam: {},
    });

    const members = selectResolvedMembersForTeamName(store.getState(), 'my-team');

    expect(members.map((member) => member.name)).toEqual(['team-lead', 'alice', 'bob']);
    expect(members.find((member) => member.name === 'alice')).toMatchObject({
      role: 'developer',
      currentTaskId: 'task-1',
      taskCount: 1,
    });
    expect(selectResolvedMemberForTeamName(store.getState(), 'my-team', 'bob')).toMatchObject({
      name: 'bob',
      role: 'reviewer',
    });
  });

  it('falls back to team summary roster when detail snapshot only has the synthetic lead', () => {
    const store = createSliceStore();
    const leadOnlySnapshot = createTeamSnapshot({
      config: {
        name: 'My Team',
        projectPath: '/repo',
      },
      members: [
        {
          name: 'team-lead',
          agentType: 'team-lead',
          currentTaskId: null,
          role: 'Lead from detail',
          color: 'purple',
        },
      ],
      tasks: [],
    });

    store.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: leadOnlySnapshot,
      teamDataCacheByName: {
        'my-team': leadOnlySnapshot,
      },
      teamByName: {
        'my-team': {
          teamName: 'my-team',
          displayName: 'My Team',
          description: '',
          memberCount: 1,
          taskCount: 0,
          lastActivity: null,
          members: [{ name: 'alice', role: 'developer', color: 'blue' }],
        },
      },
      memberActivityMetaByTeam: {},
    });

    const members = selectResolvedMembersForTeamName(store.getState(), 'my-team');

    expect(members.map((m) => m.name)).toEqual(['team-lead', 'alice']);
    expect(members[0]).toMatchObject({
      name: 'team-lead',
      role: 'Lead from detail',
      color: 'purple',
    });
  });

  it('does not synthesize member cards from launch failure names when summary roster is missing', () => {
    const store = createSliceStore();
    const leadOnlySnapshot = createTeamSnapshot({
      config: {
        name: 'My Team',
        projectPath: '/repo',
      },
      members: [
        {
          name: 'team-lead',
          agentType: 'team-lead',
          currentTaskId: null,
          role: 'Lead from detail',
          color: 'purple',
        },
      ],
      tasks: [
        {
          id: 'task-1',
          subject: 'Build',
          status: 'in_progress',
          owner: 'Alice',
        },
      ],
    });

    store.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: leadOnlySnapshot,
      teamDataCacheByName: {
        'my-team': leadOnlySnapshot,
      },
      teamByName: {
        'my-team': {
          teamName: 'my-team',
          displayName: 'My Team',
          description: '',
          memberCount: 0,
          expectedMemberCount: 2,
          leadName: 'Lead',
          partialLaunchFailure: true,
          missingMembers: ['Lead', 'Alice', 'bob'],
          taskCount: 1,
          lastActivity: null,
        },
      },
      memberActivityMetaByTeam: {},
    });

    const members = selectResolvedMembersForTeamName(store.getState(), 'my-team');

    expect(members.map((m) => m.name)).toEqual(['team-lead']);
    expect(selectResolvedMemberForTeamName(store.getState(), 'my-team', 'Alice')).toBeNull();
  });

  it('memoizes team-scoped member messages selectors over the merged message feed', () => {
    const store = createSliceStore();
    store.setState({
      teamMessagesByName: {
        'my-team': {
          canonicalMessages: [
            {
              from: 'team-lead',
              to: 'alice',
              text: 'Ping Alice',
              summary: 'Ping Alice',
              timestamp: '2026-03-12T10:00:00.000Z',
              read: false,
              messageId: 'msg-1',
            },
            {
              from: 'team-lead',
              to: 'bob',
              text: 'Ping Bob',
              summary: 'Ping Bob',
              timestamp: '2026-03-12T10:00:01.000Z',
              read: false,
              messageId: 'msg-2',
            },
          ],
          optimisticMessages: [],
          feedRevision: 'rev-1',
          nextCursor: null,
          hasMore: false,
          lastFetchedAt: 0,
          loadingHead: false,
          loadingOlder: false,
          headHydrated: true,
        },
      },
    });

    const first = selectMemberMessagesForTeamMember(store.getState(), 'my-team', 'alice');
    const second = selectMemberMessagesForTeamMember(store.getState(), 'my-team', 'alice');

    expect(first).toBe(second);
    expect(first.map((message) => message.messageId)).toEqual(['msg-1']);

    store.setState({
      teamMessagesByName: {
        'my-team': {
          canonicalMessages: [
            {
              from: 'team-lead',
              to: 'alice',
              text: 'Ping Alice',
              summary: 'Ping Alice',
              timestamp: '2026-03-12T10:00:00.000Z',
              read: false,
              messageId: 'msg-1',
            },
            {
              from: 'alice',
              to: 'team-lead',
              text: 'Reply from Alice',
              summary: 'Reply from Alice',
              timestamp: '2026-03-12T10:00:02.000Z',
              read: false,
              messageId: 'msg-3',
            },
          ],
          optimisticMessages: [],
          feedRevision: 'rev-2',
          nextCursor: null,
          hasMore: false,
          lastFetchedAt: 1,
          loadingHead: false,
          loadingOlder: false,
          headHydrated: true,
        },
      },
    });

    const third = selectMemberMessagesForTeamMember(store.getState(), 'my-team', 'alice');
    expect(third).not.toBe(first);
    expect(third.map((message) => message.messageId)).toEqual(['msg-3', 'msg-1']);
  });

  it('removes non-selected team cache entries on permanent delete', async () => {
    const namespace = {
      transport: 'desktop-local-teams-v1',
      root: '/original/.claude',
      contextId: 'context-before-delete',
      host: null,
      teamName: 'my-team',
    };
    hoisted.captureManualQueueNamespace.mockResolvedValue(namespace);
    const store = createSliceStore();
    store.setState({
      activeContextId: 'context-before-delete',
      selectedTeamName: 'other-team',
      selectedTeamData: {
        teamName: 'other-team',
        config: { name: 'Other Team' },
        tasks: [],
        members: [],
        kanbanState: { teamName: 'other-team', reviewers: [], tasks: {} },
        processes: [],
      },
      teamDataCacheByName: {
        'my-team': {
          teamName: 'my-team',
          config: { name: 'My Team' },
          tasks: [],
          members: [],
          kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
          processes: [],
        },
        'other-team': {
          teamName: 'other-team',
          config: { name: 'Other Team' },
          tasks: [],
          members: [],
          kanbanState: { teamName: 'other-team', reviewers: [], tasks: {} },
          processes: [],
        },
      },
    });

    await store.getState().permanentlyDeleteTeam('my-team');

    expect(hoisted.permanentlyDeleteTeam).toHaveBeenCalledWith('my-team');
    expect(hoisted.discardComposerDraftNamespace).toHaveBeenCalledWith(
      'context-before-delete',
      'my-team'
    );
    expect(hoisted.captureManualQueueNamespace).toHaveBeenCalledWith(
      'my-team',
      expect.any(Function)
    );
    expect(hoisted.discardManualMessageQueueNamespace).toHaveBeenCalledWith(namespace);
    expect(store.getState().teamDataCacheByName['my-team']).toBeUndefined();
    expect(store.getState().teamDataCacheByName['other-team']).toBeDefined();
  });

  it('does not clean drafts for soft delete', async () => {
    const store = createSliceStore();
    store.setState({ activeContextId: 'context-a' });
    await store.getState().deleteTeam('my-team');
    expect(hoisted.discardComposerDraftNamespace).not.toHaveBeenCalled();
    expect(hoisted.captureManualQueueNamespace).not.toHaveBeenCalled();
    expect(hoisted.discardManualMessageQueueNamespace).not.toHaveBeenCalled();
  });

  it('keeps the captured context when permanent delete resolves after a context switch', async () => {
    const namespace = {
      transport: 'desktop-local-teams-v1',
      root: '/original/.claude',
      contextId: 'context-original',
      host: null,
      teamName: 'my-team',
    };
    hoisted.captureManualQueueNamespace.mockResolvedValue(namespace);
    let resolveDelete!: () => void;
    hoisted.permanentlyDeleteTeam.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveDelete = resolve;
        })
    );
    const store = createSliceStore();
    store.setState({ activeContextId: 'context-original' });
    const deleting = store.getState().permanentlyDeleteTeam('my-team');
    store.setState({ activeContextId: 'context-new' });
    resolveDelete();
    await deleting;
    expect(hoisted.discardComposerDraftNamespace).toHaveBeenCalledWith(
      'context-original',
      'my-team'
    );
    expect(hoisted.discardManualMessageQueueNamespace).toHaveBeenCalledWith(namespace);
    expect(hoisted.captureManualQueueNamespace.mock.invocationCallOrder[0]).toBeLessThan(
      hoisted.permanentlyDeleteTeam.mock.invocationCallOrder[0]
    );
  });

  it('does not roll back a confirmed permanent delete when local draft cleanup fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    hoisted.discardComposerDraftNamespace.mockRejectedValueOnce(new Error('storage unavailable'));
    hoisted.discardManualMessageQueueNamespace.mockRejectedValueOnce(
      new Error('storage unavailable')
    );
    const store = createSliceStore();
    store.setState({ activeContextId: 'context-a' });
    await expect(store.getState().permanentlyDeleteTeam('my-team')).resolves.toBeUndefined();
    expect(hoisted.permanentlyDeleteTeam).toHaveBeenCalledWith('my-team');
    expect(store.getState().fetchTeams).toHaveBeenCalled();
    expect(hoisted.discardManualMessageQueueNamespace).toHaveBeenCalledOnce();
  });

  it('clears selected team state and cache on soft delete', async () => {
    const store = createSliceStore();
    store.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: {
        teamName: 'my-team',
        config: { name: 'My Team' },
        tasks: [],
        members: [],
        kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
        processes: [],
      },
      teamDataCacheByName: {
        'my-team': {
          teamName: 'my-team',
          config: { name: 'My Team' },
          tasks: [],
          members: [],
          kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
          processes: [],
        },
      },
    });

    await store.getState().deleteTeam('my-team');

    expect(hoisted.deleteTeam).toHaveBeenCalledWith('my-team');
    expect(store.getState().selectedTeamName).toBeNull();
    expect(store.getState().selectedTeamData).toBeNull();
    expect(store.getState().teamDataCacheByName['my-team']).toBeUndefined();
  });

  it('drops stale cache on restore so the next open refetches fresh data', async () => {
    const store = createSliceStore();
    store.setState({
      teamDataCacheByName: {
        'my-team': {
          teamName: 'my-team',
          config: { name: 'My Team' },
          tasks: [],
          members: [],
          kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
          processes: [],
        },
      },
    });

    await store.getState().restoreTeam('my-team');

    expect(hoisted.restoreTeam).toHaveBeenCalledWith('my-team');
    expect(store.getState().teamDataCacheByName['my-team']).toBeUndefined();
  });

  it('clears team-scoped selector and transient caches on delete and restore flows', async () => {
    const store = createSliceStore();
    const message = {
      from: 'alice',
      to: 'team-lead',
      text: 'hello',
      timestamp: '2026-03-12T10:00:00.000Z',
      messageId: 'm-1',
      read: false,
      source: 'inbox' as const,
    };

    store.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: createTeamSnapshot({
        members: [
          {
            name: 'alice',
            role: 'developer',
            currentTaskId: null,
          },
        ],
      }),
      teamDataCacheByName: {
        'my-team': createTeamSnapshot({
          members: [
            {
              name: 'alice',
              role: 'developer',
              currentTaskId: null,
            },
          ],
        }),
      },
      teamMessagesByName: {
        'my-team': {
          canonicalMessages: [message],
          optimisticMessages: [],
          nextCursor: null,
          hasMore: false,
          feedRevision: 'rev-1',
          lastFetchedAt: Date.now(),
          loadingHead: false,
          loadingOlder: false,
          headHydrated: true,
        },
      },
      memberActivityMetaByTeam: {
        'my-team': {
          teamName: 'my-team',
          computedAt: '2026-03-12T10:00:00.000Z',
          feedRevision: 'rev-1',
          members: {
            alice: {
              memberName: 'alice',
              lastAuthoredMessageAt: '2026-03-12T10:00:00.000Z',
              messageCountExact: 1,
              latestAuthoredMessageSignalsTermination: false,
            },
          },
        },
      },
    });

    selectResolvedMembersForTeamName(store.getState(), 'my-team');
    selectResolvedMemberForTeamName(store.getState(), 'my-team', 'alice');
    selectMemberMessagesForTeamMember(store.getState(), 'my-team', 'alice');

    await store.getState().refreshTeamData('my-team', { withDedup: false });
    store.getState().syncTeamPendingReplyRefresh('my-team', 'test-source', true);

    expect(__getTeamScopedTransientStateForTests('my-team')).toMatchObject({
      hasResolvedMembersSelector: true,
      resolvedMemberSelectorCount: 1,
      hasMergedMessagesSelector: true,
      memberMessagesSelectorCount: 1,
      hasLastResolvedTeamDataRefresh: true,
    });

    await store.getState().deleteTeam('my-team');

    expect(__getTeamScopedTransientStateForTests('my-team')).toEqual({
      hasResolvedMembersSelector: false,
      resolvedMemberSelectorCount: 0,
      hasMergedMessagesSelector: false,
      memberMessagesSelectorCount: 0,
      hasPendingFreshTeamDataRefresh: false,
      hasQueuedFullTeamDataRefreshAfterThin: false,
      hasPostPaintTeamEnrichmentTimer: false,
      hasQueuedHeadRefreshAfterOlder: false,
      hasPendingFreshMessagesHeadRefresh: false,
      hasPendingFreshMemberActivityMetaRefresh: false,
      hasLastResolvedTeamDataRefresh: false,
      hasCurrentLocalStateEpoch: true,
      hasMemberSpawnStatusesIpcBackoff: false,
      hasTeamRefreshBurstDiagnostics: false,
      hasMemberSpawnUiEqualLastWarn: false,
    });
    expect(store.getState().leadActivityByTeam['my-team']).toBeUndefined();
    expect(store.getState().leadContextByTeam['my-team']).toBeUndefined();
    expect(store.getState().memberSpawnStatusesByTeam['my-team']).toBeUndefined();
    expect(store.getState().memberSpawnSnapshotsByTeam['my-team']).toBeUndefined();

    store.setState({
      teamDataCacheByName: {
        'my-team': createTeamSnapshot({
          members: [
            {
              name: 'alice',
              role: 'developer',
              currentTaskId: null,
            },
          ],
        }),
      },
      teamMessagesByName: {
        'my-team': {
          canonicalMessages: [message],
          optimisticMessages: [],
          nextCursor: null,
          hasMore: false,
          feedRevision: 'rev-1',
          lastFetchedAt: Date.now(),
          loadingHead: false,
          loadingOlder: false,
          headHydrated: true,
        },
      },
      memberActivityMetaByTeam: {
        'my-team': {
          teamName: 'my-team',
          computedAt: '2026-03-12T10:00:00.000Z',
          feedRevision: 'rev-1',
          members: {
            alice: {
              memberName: 'alice',
              lastAuthoredMessageAt: '2026-03-12T10:00:00.000Z',
              messageCountExact: 1,
              latestAuthoredMessageSignalsTermination: false,
            },
          },
        },
      },
      leadActivityByTeam: {
        'my-team': 'active',
      },
      leadContextByTeam: {
        'my-team': {
          promptInputTokens: 12,
          outputTokens: 0,
          contextUsedTokens: 12,
          contextWindowTokens: 100,
          contextUsedPercent: 12,
          promptInputSource: 'anthropic_usage',
          updatedAt: '2026-03-12T10:00:00.000Z',
        },
      },
      memberSpawnStatusesByTeam: {
        'my-team': {
          alice: createMemberSpawnStatus(),
        },
      },
      memberSpawnSnapshotsByTeam: {
        'my-team': createMemberSpawnSnapshot(),
      },
    });
    selectResolvedMembersForTeamName(store.getState(), 'my-team');
    selectResolvedMemberForTeamName(store.getState(), 'my-team', 'alice');
    selectMemberMessagesForTeamMember(store.getState(), 'my-team', 'alice');

    expect(__getTeamScopedTransientStateForTests('my-team')).toMatchObject({
      hasResolvedMembersSelector: true,
      resolvedMemberSelectorCount: 1,
      hasMergedMessagesSelector: true,
      memberMessagesSelectorCount: 1,
    });

    await store.getState().restoreTeam('my-team');

    expect(__getTeamScopedTransientStateForTests('my-team')).toEqual({
      hasResolvedMembersSelector: false,
      resolvedMemberSelectorCount: 0,
      hasMergedMessagesSelector: false,
      memberMessagesSelectorCount: 0,
      hasPendingFreshTeamDataRefresh: false,
      hasQueuedFullTeamDataRefreshAfterThin: false,
      hasPostPaintTeamEnrichmentTimer: false,
      hasQueuedHeadRefreshAfterOlder: false,
      hasPendingFreshMessagesHeadRefresh: false,
      hasPendingFreshMemberActivityMetaRefresh: false,
      hasLastResolvedTeamDataRefresh: false,
      hasCurrentLocalStateEpoch: true,
      hasMemberSpawnStatusesIpcBackoff: false,
      hasTeamRefreshBurstDiagnostics: false,
      hasMemberSpawnUiEqualLastWarn: false,
    });
    expect(store.getState().leadActivityByTeam['my-team']).toBeUndefined();
    expect(store.getState().leadContextByTeam['my-team']).toBeUndefined();
    expect(store.getState().memberSpawnStatusesByTeam['my-team']).toBeUndefined();
    expect(store.getState().memberSpawnSnapshotsByTeam['my-team']).toBeUndefined();
  });

  it('ignores stale async team snapshot and message refreshes after delete invalidates the team', async () => {
    const store = createSliceStore();
    const deferredData = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();
    const deferredMessages = createDeferredPromise<{
      messages: Array<{
        from: string;
        text: string;
        timestamp: string;
        messageId: string;
        source: 'inbox';
      }>;
      nextCursor: null;
      hasMore: false;
      feedRevision: string;
    }>();
    const deferredMeta = createDeferredPromise<{
      teamName: string;
      computedAt: string;
      feedRevision: string;
      members: Record<
        string,
        {
          memberName: string;
          lastAuthoredMessageAt: string | null;
          messageCountExact: number;
          latestAuthoredMessageSignalsTermination: boolean;
        }
      >;
    }>();

    hoisted.getData.mockImplementation(() => deferredData.promise);
    hoisted.getMessagesPage.mockImplementation(() => deferredMessages.promise);
    hoisted.getMemberActivityMeta.mockImplementation(() => deferredMeta.promise);

    store.setState({
      teamMessagesByName: {
        'my-team': {
          canonicalMessages: [],
          optimisticMessages: [],
          nextCursor: null,
          hasMore: false,
          feedRevision: 'rev-0',
          lastFetchedAt: Date.now(),
          loadingHead: false,
          loadingOlder: false,
          headHydrated: true,
        },
      },
    });

    const refreshDataPromise = store.getState().refreshTeamData('my-team', { withDedup: false });
    const refreshMessagesPromise = store.getState().refreshTeamMessagesHead('my-team');
    const refreshMetaPromise = store.getState().refreshMemberActivityMeta('my-team');

    await Promise.resolve();
    await store.getState().deleteTeam('my-team');

    deferredData.resolve(
      createTeamSnapshot({
        members: [{ name: 'alice', role: 'developer', currentTaskId: null }],
      })
    );
    deferredMessages.resolve({
      messages: [
        {
          from: 'alice',
          text: 'late-message',
          timestamp: '2026-03-12T10:00:00.000Z',
          messageId: 'late-1',
          source: 'inbox',
        },
      ],
      nextCursor: null,
      hasMore: false,
      feedRevision: 'rev-late',
    });
    deferredMeta.resolve({
      teamName: 'my-team',
      computedAt: '2026-03-12T10:00:00.000Z',
      feedRevision: 'rev-late',
      members: {
        alice: {
          memberName: 'alice',
          lastAuthoredMessageAt: '2026-03-12T10:00:00.000Z',
          messageCountExact: 1,
          latestAuthoredMessageSignalsTermination: false,
        },
      },
    });

    await Promise.all([refreshDataPromise, refreshMessagesPromise, refreshMetaPromise]);

    expect(store.getState().teamDataCacheByName['my-team']).toBeUndefined();
    expect(store.getState().teamMessagesByName['my-team']).toBeUndefined();
    expect(store.getState().memberActivityMetaByTeam['my-team']).toBeUndefined();
  });

  it('ignores stale async team refreshes after launch starts a new local epoch for the same team', async () => {
    const store = createSliceStore();
    const existingData = createTeamSnapshot({
      config: { name: 'My Team Before Launch' },
      members: [{ name: 'lead', role: 'lead', currentTaskId: null }],
    });
    const existingMeta: {
      teamName: string;
      computedAt: string;
      feedRevision: string;
      members: Record<
        string,
        {
          memberName: string;
          lastAuthoredMessageAt: string | null;
          messageCountExact: number;
          latestAuthoredMessageSignalsTermination: boolean;
        }
      >;
    } = {
      teamName: 'my-team',
      computedAt: '2026-03-12T09:59:00.000Z',
      feedRevision: 'rev-0',
      members: {
        lead: {
          memberName: 'lead',
          lastAuthoredMessageAt: '2026-03-12T09:59:00.000Z',
          messageCountExact: 1,
          latestAuthoredMessageSignalsTermination: false,
        },
      },
    };
    const deferredData = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();
    const deferredMessages = createDeferredPromise<{
      messages: Array<{
        from: string;
        text: string;
        timestamp: string;
        messageId: string;
        source: 'inbox';
      }>;
      nextCursor: null;
      hasMore: false;
      feedRevision: string;
    }>();
    const deferredMeta = createDeferredPromise<typeof existingMeta>();

    hoisted.getData.mockImplementation(() => deferredData.promise);
    hoisted.getMessagesPage.mockImplementation(() => deferredMessages.promise);
    hoisted.getMemberActivityMeta.mockImplementation(() => deferredMeta.promise);

    store.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: existingData,
      teamDataCacheByName: {
        'my-team': existingData,
      },
      teamMessagesByName: {
        'my-team': {
          canonicalMessages: [],
          optimisticMessages: [],
          nextCursor: null,
          hasMore: false,
          feedRevision: 'rev-0',
          lastFetchedAt: Date.now(),
          loadingHead: false,
          loadingOlder: false,
          headHydrated: true,
        },
      },
      memberActivityMetaByTeam: {
        'my-team': existingMeta,
      },
    });

    const refreshDataPromise = store.getState().refreshTeamData('my-team', { withDedup: false });
    const refreshMessagesPromise = store.getState().refreshTeamMessagesHead('my-team');
    const refreshMetaPromise = store.getState().refreshMemberActivityMeta('my-team');

    await Promise.resolve();
    await store.getState().launchTeam({
      teamName: 'my-team',
      cwd: '/tmp/project',
    });

    expect(store.getState().teamMessagesByName['my-team']?.loadingHead).toBe(false);

    deferredData.resolve(
      createTeamSnapshot({
        config: { name: 'My Team Stale After Launch' },
        members: [{ name: 'alice', role: 'reviewer', currentTaskId: null }],
      })
    );
    deferredMessages.resolve({
      messages: [
        {
          from: 'alice',
          text: 'stale-after-launch',
          timestamp: '2026-03-12T10:00:00.000Z',
          messageId: 'stale-after-launch-1',
          source: 'inbox',
        },
      ],
      nextCursor: null,
      hasMore: false,
      feedRevision: 'rev-stale-after-launch',
    });
    deferredMeta.resolve({
      teamName: 'my-team',
      computedAt: '2026-03-12T10:00:00.000Z',
      feedRevision: 'rev-stale-after-launch',
      members: {
        alice: {
          memberName: 'alice',
          lastAuthoredMessageAt: '2026-03-12T10:00:00.000Z',
          messageCountExact: 3,
          latestAuthoredMessageSignalsTermination: false,
        },
      },
    });

    await Promise.all([refreshDataPromise, refreshMessagesPromise, refreshMetaPromise]);

    expect(store.getState().selectedTeamData).toBe(existingData);
    expect(store.getState().teamDataCacheByName['my-team']).toBe(existingData);
    expect(store.getState().teamMessagesByName['my-team']?.feedRevision).toBe('rev-0');
    expect(store.getState().memberActivityMetaByTeam['my-team']).toEqual(existingMeta);
  });

  it('clears stale selectedTeamLoading when launch invalidates an in-flight selectTeam request', async () => {
    const store = createSliceStore();
    const existingData = createTeamSnapshot({
      config: { name: 'My Team Cached' },
      members: [{ name: 'lead', role: 'lead', currentTaskId: null }],
    });
    const deferredData = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();

    hoisted.getData.mockImplementationOnce(() => deferredData.promise);

    store.setState({
      teamDataCacheByName: {
        'my-team': existingData,
      },
    });

    const selectPromise = store.getState().selectTeam('my-team');
    await Promise.resolve();

    expect(store.getState().selectedTeamLoading).toBe(true);
    expect(store.getState().selectedTeamData).toEqual(existingData);

    await store.getState().launchTeam({
      teamName: 'my-team',
      cwd: '/tmp/project',
    });

    expect(store.getState().selectedTeamLoading).toBe(false);
    expect(store.getState().selectedTeamError).toBeNull();
    expect(store.getState().selectedTeamData).toEqual(existingData);

    deferredData.resolve(
      createTeamSnapshot({
        config: { name: 'My Team Stale Select' },
        members: [{ name: 'alice', role: 'reviewer', currentTaskId: null }],
      })
    );
    await selectPromise;

    expect(store.getState().selectedTeamLoading).toBe(false);
    expect(store.getState().selectedTeamData).toEqual(existingData);
  });

  it('clears stale loadingOlder when launch invalidates an in-flight older messages request', async () => {
    const store = createSliceStore();
    const olderRequest = createDeferredPromise<{
      messages: Array<{
        from: string;
        text: string;
        timestamp: string;
        read: boolean;
        source: string;
        messageId: string;
      }>;
      nextCursor: string | null;
      hasMore: boolean;
      feedRevision: string;
    }>();

    store.setState({
      teamMessagesByName: {
        'my-team': {
          canonicalMessages: [],
          optimisticMessages: [],
          feedRevision: 'rev-1',
          nextCursor: 'cursor-older',
          hasMore: true,
          lastFetchedAt: 123,
          loadingHead: false,
          loadingOlder: false,
          headHydrated: true,
        },
      },
    });

    hoisted.getMessagesPage.mockImplementationOnce(() => olderRequest.promise);

    const olderPromise = store.getState().loadOlderTeamMessages('my-team');
    await Promise.resolve();
    expect(store.getState().teamMessagesByName['my-team']?.loadingOlder).toBe(true);

    await store.getState().launchTeam({
      teamName: 'my-team',
      cwd: '/tmp/project',
    });

    expect(store.getState().teamMessagesByName['my-team']?.loadingOlder).toBe(false);

    olderRequest.resolve({
      messages: [
        {
          from: 'bob',
          text: 'Older tail',
          timestamp: '2026-03-20T08:00:00.000Z',
          read: true,
          source: 'inbox',
          messageId: 'msg-1',
        },
      ],
      nextCursor: null,
      hasMore: false,
      feedRevision: 'rev-1',
    });

    await olderPromise;
    expect(store.getState().teamMessagesByName['my-team']?.loadingOlder).toBe(false);
  });

  it('ignores stale refreshTeamData failures after launch starts a new local epoch', async () => {
    const store = createSliceStore();
    const existingData = createTeamSnapshot({
      config: { name: 'My Team Stable' },
      members: [{ name: 'lead', role: 'lead', currentTaskId: null }],
    });
    const deferredData = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();

    hoisted.getData.mockImplementation(() => deferredData.promise);

    store.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: existingData,
      teamDataCacheByName: {
        'my-team': existingData,
      },
      selectedTeamError: null,
    });

    const refreshPromise = store.getState().refreshTeamData('my-team', { withDedup: false });
    await Promise.resolve();
    await store.getState().launchTeam({
      teamName: 'my-team',
      cwd: '/tmp/project',
    });

    deferredData.reject(new Error('TEAM_DRAFT'));
    await refreshPromise;

    expect(store.getState().selectedTeamData).toBe(existingData);
    expect(store.getState().teamDataCacheByName['my-team']).toBe(existingData);
    expect(store.getState().selectedTeamError).toBeNull();
  });

  it('keeps the newer messages-head request pinned when a stale pre-launch request settles', async () => {
    const store = createSliceStore();
    const deferredOld = createDeferredPromise<{
      messages: Array<{
        from: string;
        text: string;
        timestamp: string;
        messageId: string;
        source: 'inbox';
      }>;
      nextCursor: null;
      hasMore: false;
      feedRevision: string;
    }>();
    const deferredNew = createDeferredPromise<{
      messages: Array<{
        from: string;
        text: string;
        timestamp: string;
        messageId: string;
        source: 'inbox';
      }>;
      nextCursor: null;
      hasMore: false;
      feedRevision: string;
    }>();

    hoisted.getMessagesPage
      .mockImplementationOnce(() => deferredOld.promise)
      .mockImplementationOnce(() => deferredNew.promise);

    const firstPromise = store.getState().refreshTeamMessagesHead('my-team');
    await Promise.resolve();
    await store.getState().launchTeam({
      teamName: 'my-team',
      cwd: '/tmp/project',
    });

    const secondPromise = store.getState().refreshTeamMessagesHead('my-team');
    await Promise.resolve();

    deferredOld.reject(new Error('stale head failed'));
    await expect(firstPromise).resolves.toEqual({
      feedChanged: false,
      headChanged: false,
      feedRevision: null,
    });

    expect(hoisted.getMessagesPage).toHaveBeenCalledTimes(2);

    deferredNew.resolve({
      messages: [
        {
          from: 'bob',
          text: 'fresh-after-launch',
          timestamp: '2026-03-12T10:00:01.000Z',
          messageId: 'fresh-after-launch-1',
          source: 'inbox',
        },
      ],
      nextCursor: null,
      hasMore: false,
      feedRevision: 'rev-fresh-after-launch',
    });

    await secondPromise;

    expect(store.getState().teamMessagesByName['my-team']?.feedRevision).toBe(
      'rev-fresh-after-launch'
    );
  });

  it('does not reuse a pre-delete in-flight team snapshot request after the same team is reselected', async () => {
    const store = createSliceStore();
    const deferredOld = createDeferredPromise<ReturnType<typeof createTeamSnapshot>>();
    const freshSnapshot = createTeamSnapshot({
      config: { name: 'My Team Reloaded' },
      members: [{ name: 'bob', role: 'developer', currentTaskId: null }],
    });

    hoisted.getData
      .mockImplementationOnce(() => deferredOld.promise)
      .mockResolvedValueOnce(freshSnapshot);

    const firstSelectPromise = store.getState().selectTeam('my-team');
    await Promise.resolve();
    await store.getState().deleteTeam('my-team');

    const secondSelectPromise = store.getState().selectTeam('my-team');
    await secondSelectPromise;

    expect(hoisted.getData).toHaveBeenCalledTimes(2);
    expect(store.getState().selectedTeamData).toEqual(freshSnapshot);

    deferredOld.resolve(
      createTeamSnapshot({
        config: { name: 'My Team Stale' },
        members: [{ name: 'alice', role: 'reviewer', currentTaskId: null }],
      })
    );
    await firstSelectPromise;

    expect(store.getState().selectedTeamData).toEqual(freshSnapshot);
  });

  it('does not reuse a pre-delete in-flight messages head request after the same team is reselected', async () => {
    const store = createSliceStore();
    const deferredOld = createDeferredPromise<{
      messages: Array<{
        from: string;
        text: string;
        timestamp: string;
        messageId: string;
        source: 'inbox';
      }>;
      nextCursor: null;
      hasMore: false;
      feedRevision: string;
    }>();

    hoisted.getMessagesPage
      .mockImplementationOnce(() => deferredOld.promise)
      .mockResolvedValueOnce({
        messages: [
          {
            from: 'bob',
            text: 'fresh-message',
            timestamp: '2026-03-12T10:00:01.000Z',
            messageId: 'fresh-1',
            source: 'inbox',
          },
        ],
        nextCursor: null,
        hasMore: false,
        feedRevision: 'rev-fresh',
      });

    const firstHeadPromise = store.getState().refreshTeamMessagesHead('my-team');
    await Promise.resolve();
    await store.getState().deleteTeam('my-team');

    const secondHeadPromise = store.getState().refreshTeamMessagesHead('my-team');
    await secondHeadPromise;

    expect(hoisted.getMessagesPage).toHaveBeenCalledTimes(2);
    expect(store.getState().teamMessagesByName['my-team']?.feedRevision).toBe('rev-fresh');
    expect(store.getState().teamMessagesByName['my-team']?.canonicalMessages).toEqual([
      {
        from: 'bob',
        text: 'fresh-message',
        timestamp: '2026-03-12T10:00:01.000Z',
        messageId: 'fresh-1',
        source: 'inbox',
      },
    ]);

    deferredOld.resolve({
      messages: [
        {
          from: 'alice',
          text: 'stale-message',
          timestamp: '2026-03-12T10:00:00.000Z',
          messageId: 'stale-1',
          source: 'inbox',
        },
      ],
      nextCursor: null,
      hasMore: false,
      feedRevision: 'rev-stale',
    });
    await firstHeadPromise;

    expect(store.getState().teamMessagesByName['my-team']?.feedRevision).toBe('rev-fresh');
  });

  it('tombstones current progress runs when delete clears a team so late progress cannot resurrect it', async () => {
    const store = createSliceStore();
    store.setState({
      provisioningRuns: {
        'run-live': {
          runId: 'run-live',
          teamName: 'my-team',
          state: 'assembling',
          message: 'Live run',
          startedAt: '2026-03-12T10:00:00.000Z',
          updatedAt: '2026-03-12T10:00:00.000Z',
        },
      },
      currentProvisioningRunIdByTeam: {
        'my-team': 'run-live',
      },
      currentRuntimeRunIdByTeam: {
        'my-team': 'run-live',
      },
      provisioningStartedAtFloorByTeam: {
        'my-team': '2026-03-12T10:00:00.000Z',
      },
    });

    await store.getState().deleteTeam('my-team');

    expect(store.getState().ignoredProvisioningRunIds['run-live']).toBe('my-team');
    expect(store.getState().ignoredRuntimeRunIds['run-live']).toBe('my-team');
    expect(store.getState().provisioningStartedAtFloorByTeam['my-team']).toBeTruthy();

    store.getState().onProvisioningProgress({
      runId: 'run-live',
      teamName: 'my-team',
      state: 'ready',
      message: 'Late zombie progress',
      startedAt: '2026-03-12T10:00:00.000Z',
      updatedAt: '2026-03-12T10:00:05.000Z',
    });

    expect(store.getState().provisioningRuns['run-live']).toBeUndefined();
    expect(store.getState().currentProvisioningRunIdByTeam['my-team']).toBeUndefined();
    expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBeUndefined();
  });

  it('stores runtime snapshots and suppresses semantic no-op refreshes', async () => {
    const store = createSliceStore();
    const snapshot = createRuntimeSnapshot();
    hoisted.getTeamAgentRuntime.mockResolvedValue(snapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');
    const firstSnapshot = store.getState().teamAgentRuntimeByTeam['my-team'];

    expect(firstSnapshot).toEqual(snapshot);

    // Sub-cadence (<5s) timestamp-only churn must never replace the visible snapshot.
    hoisted.getTeamAgentRuntime.mockResolvedValue({
      ...snapshot,
      updatedAt: '2026-03-12T10:00:02.000Z',
      members: {
        alice: {
          ...snapshot.members.alice,
          updatedAt: '2026-03-12T10:00:02.000Z',
        },
      },
    });

    await store.getState().fetchTeamAgentRuntime('my-team');

    expect(store.getState().teamAgentRuntimeByTeam['my-team']).toBe(firstSnapshot);
  });

  it('updates runtime snapshots when renderer-facing entry metadata changes', async () => {
    const store = createSliceStore();
    const snapshot = createRuntimeSnapshot({
      members: {
        alice: {
          ...createRuntimeSnapshot().members.alice,
          cwd: '/tmp/project-a',
          runtimeLeaseExpiresAt: '2026-03-12T10:10:00.000Z',
        },
      },
    });
    hoisted.getTeamAgentRuntime.mockResolvedValue(snapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');
    const firstSnapshot = store.getState().teamAgentRuntimeByTeam['my-team'];

    const nextSnapshot = createRuntimeSnapshot({
      members: {
        alice: {
          ...snapshot.members.alice,
          cwd: '/tmp/project-b',
          runtimeLeaseExpiresAt: '2026-03-12T10:20:00.000Z',
        },
      },
    });
    hoisted.getTeamAgentRuntime.mockResolvedValue(nextSnapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');

    expect(store.getState().teamAgentRuntimeByTeam['my-team']).not.toBe(firstSnapshot);
    expect(store.getState().teamAgentRuntimeByTeam['my-team']).toEqual(nextSnapshot);
  });

  it('updates runtime snapshots when renderer-facing snapshot metadata changes', async () => {
    const store = createSliceStore();
    const snapshot = createRuntimeSnapshot({
      providerBackendId: 'codex-native',
      fastMode: 'inherit',
    });
    hoisted.getTeamAgentRuntime.mockResolvedValue(snapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');
    const firstSnapshot = store.getState().teamAgentRuntimeByTeam['my-team'];

    const nextSnapshot = createRuntimeSnapshot({
      providerBackendId: 'api',
      fastMode: 'on',
    });
    hoisted.getTeamAgentRuntime.mockResolvedValue(nextSnapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');

    expect(store.getState().teamAgentRuntimeByTeam['my-team']).not.toBe(firstSnapshot);
    expect(store.getState().teamAgentRuntimeByTeam['my-team']).toEqual(nextSnapshot);
  });

  it('uses timestamp-only runtime observations for stabilization without replacing visible snapshots', async () => {
    vi.useFakeTimers();
    const store = createSliceStore();
    const firstLiveSnapshot = createRuntimeSnapshot({
      updatedAt: '2026-03-12T10:00:00.000Z',
      members: {
        alice: {
          ...createRuntimeSnapshot().members.alice,
          livenessKind: 'runtime_process',
          runtimeLastSeenAt: '2026-03-12T10:00:00.000Z',
          updatedAt: '2026-03-12T10:00:00.000Z',
        },
      },
    });
    vi.setSystemTime(new Date('2026-03-12T10:00:00.000Z'));
    hoisted.getTeamAgentRuntime.mockResolvedValue(firstLiveSnapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');
    const firstSnapshot = store.getState().teamAgentRuntimeByTeam['my-team'];

    // Sub-cadence timestamp-only observation: remembered for stabilization, not made visible.
    const refreshedLiveSnapshot = createRuntimeSnapshot({
      updatedAt: '2026-03-12T10:00:02.000Z',
      members: {
        alice: {
          ...firstLiveSnapshot.members.alice,
          runtimeLastSeenAt: '2026-03-12T10:00:02.000Z',
          updatedAt: '2026-03-12T10:00:02.000Z',
        },
      },
    });
    vi.setSystemTime(new Date('2026-03-12T10:00:02.000Z'));
    hoisted.getTeamAgentRuntime.mockResolvedValue(refreshedLiveSnapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');

    expect(store.getState().teamAgentRuntimeByTeam['my-team']).toBe(firstSnapshot);

    const transientOfflineSnapshot = createRuntimeSnapshot({
      updatedAt: '2026-03-12T10:00:04.000Z',
      members: {
        alice: {
          ...firstLiveSnapshot.members.alice,
          alive: false,
          livenessKind: 'registered_only',
          runtimeDiagnostic: 'registered runtime metadata without live process',
          runtimeDiagnosticSeverity: 'warning',
          runtimeLastSeenAt: undefined,
          updatedAt: '2026-03-12T10:00:04.000Z',
        },
      },
    });
    vi.setSystemTime(new Date('2026-03-12T10:00:04.000Z'));
    hoisted.getTeamAgentRuntime.mockResolvedValue(transientOfflineSnapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');

    expect(store.getState().teamAgentRuntimeByTeam['my-team']).toBe(firstSnapshot);
    expect(store.getState().teamAgentRuntimeByTeam['my-team'].members.alice.alive).toBe(true);

    const expiredOfflineSnapshot = createRuntimeSnapshot({
      updatedAt: '2026-03-12T10:00:30.000Z',
      members: {
        alice: {
          ...transientOfflineSnapshot.members.alice,
          updatedAt: '2026-03-12T10:00:30.000Z',
        },
      },
    });
    vi.setSystemTime(new Date('2026-03-12T10:00:30.000Z'));
    hoisted.getTeamAgentRuntime.mockResolvedValue(expiredOfflineSnapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');

    expect(store.getState().teamAgentRuntimeByTeam['my-team']).not.toBe(firstSnapshot);
    expect(store.getState().teamAgentRuntimeByTeam['my-team']).toEqual(expiredOfflineSnapshot);
  });

  it('does not reuse freshness memory after runtime state resets for the same team and run id', async () => {
    vi.useFakeTimers();
    const store = createSliceStore();
    const firstLiveSnapshot = createRuntimeSnapshot({
      updatedAt: '2026-03-12T10:00:00.000Z',
      members: {
        alice: {
          ...createRuntimeSnapshot().members.alice,
          livenessKind: 'runtime_process',
          runtimeLastSeenAt: '2026-03-12T10:00:00.000Z',
          updatedAt: '2026-03-12T10:00:00.000Z',
        },
      },
    });
    vi.setSystemTime(new Date('2026-03-12T10:00:00.000Z'));
    hoisted.getTeamAgentRuntime.mockResolvedValue(firstLiveSnapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');
    const firstSnapshot = store.getState().teamAgentRuntimeByTeam['my-team'];

    // Sub-cadence timestamp-only observation seeds the freshness memory without a visible change.
    const refreshedLiveSnapshot = createRuntimeSnapshot({
      updatedAt: '2026-03-12T10:00:02.000Z',
      members: {
        alice: {
          ...firstLiveSnapshot.members.alice,
          runtimeLastSeenAt: '2026-03-12T10:00:02.000Z',
          updatedAt: '2026-03-12T10:00:02.000Z',
        },
      },
    });
    vi.setSystemTime(new Date('2026-03-12T10:00:02.000Z'));
    hoisted.getTeamAgentRuntime.mockResolvedValue(refreshedLiveSnapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');

    expect(store.getState().teamAgentRuntimeByTeam['my-team']).toBe(firstSnapshot);

    store.setState({ teamAgentRuntimeByTeam: {} });

    const offlineSnapshotAfterReset = createRuntimeSnapshot({
      updatedAt: '2026-03-12T10:00:12.000Z',
      members: {
        alice: {
          ...firstLiveSnapshot.members.alice,
          alive: false,
          livenessKind: 'registered_only',
          runtimeDiagnostic: 'registered runtime metadata without live process',
          runtimeDiagnosticSeverity: 'warning',
          runtimeLastSeenAt: undefined,
          updatedAt: '2026-03-12T10:00:12.000Z',
        },
      },
    });
    vi.setSystemTime(new Date('2026-03-12T10:00:12.000Z'));
    hoisted.getTeamAgentRuntime.mockResolvedValue(offlineSnapshotAfterReset);

    await store.getState().fetchTeamAgentRuntime('my-team');

    expect(store.getState().teamAgentRuntimeByTeam['my-team']).toEqual(offlineSnapshotAfterReset);
    expect(store.getState().teamAgentRuntimeByTeam['my-team'].members.alice.alive).toBe(false);
  });

  it('does not reuse older freshness memory over a newer visible runtime snapshot', async () => {
    vi.useFakeTimers();
    const store = createSliceStore();
    const firstLiveSnapshot = createRuntimeSnapshot({
      updatedAt: '2026-03-12T10:00:00.000Z',
      members: {
        alice: {
          ...createRuntimeSnapshot().members.alice,
          livenessKind: 'runtime_process',
          runtimeLastSeenAt: '2026-03-12T10:00:00.000Z',
          updatedAt: '2026-03-12T10:00:00.000Z',
        },
      },
    });
    vi.setSystemTime(new Date('2026-03-12T10:00:00.000Z'));
    hoisted.getTeamAgentRuntime.mockResolvedValue(firstLiveSnapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');

    const newerVisibleSnapshot = createRuntimeSnapshot({
      updatedAt: '2026-03-12T10:00:20.000Z',
      members: {
        alice: {
          ...firstLiveSnapshot.members.alice,
          runtimeLastSeenAt: '2026-03-12T10:00:20.000Z',
          updatedAt: '2026-03-12T10:00:20.000Z',
        },
      },
    });
    store.setState({
      teamAgentRuntimeByTeam: {
        'my-team': newerVisibleSnapshot,
      },
    });

    const offlineSnapshot = createRuntimeSnapshot({
      updatedAt: '2026-03-12T10:00:30.000Z',
      members: {
        alice: {
          ...firstLiveSnapshot.members.alice,
          alive: false,
          livenessKind: 'registered_only',
          runtimeDiagnostic: 'registered runtime metadata without live process',
          runtimeDiagnosticSeverity: 'warning',
          runtimeLastSeenAt: undefined,
          updatedAt: '2026-03-12T10:00:30.000Z',
        },
      },
    });
    vi.setSystemTime(new Date('2026-03-12T10:00:30.000Z'));
    hoisted.getTeamAgentRuntime.mockResolvedValue(offlineSnapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');

    // The visible snapshot advances (>= cadence), but the transient-offline member must be
    // stabilized from the NEWER visible entry, never from the older 10:00:00 memory.
    const result = store.getState().teamAgentRuntimeByTeam['my-team'];
    expect(result).not.toBe(newerVisibleSnapshot);
    expect(result.updatedAt).toBe('2026-03-12T10:00:30.000Z');
    expect(result.members.alice).toBe(newerVisibleSnapshot.members.alice);
    expect(result.members.alice.alive).toBe(true);
  });

  it('keeps runtime freshness memory scoped by team name when run ids collide', async () => {
    vi.useFakeTimers();
    const store = createSliceStore();
    const firstLiveSnapshot = createRuntimeSnapshot({
      runId: 'shared-run',
      updatedAt: '2026-03-12T10:00:00.000Z',
      members: {
        alice: {
          ...createRuntimeSnapshot().members.alice,
          livenessKind: 'runtime_process',
          runtimeLastSeenAt: '2026-03-12T10:00:00.000Z',
          updatedAt: '2026-03-12T10:00:00.000Z',
        },
      },
    });
    vi.setSystemTime(new Date('2026-03-12T10:00:00.000Z'));
    hoisted.getTeamAgentRuntime.mockResolvedValue(firstLiveSnapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');
    const firstSnapshot = store.getState().teamAgentRuntimeByTeam['my-team'];

    // Sub-cadence refresh: remembered as my-team's freshness anchor (10:00:02), not visible.
    const refreshedLiveSnapshot = createRuntimeSnapshot({
      runId: 'shared-run',
      updatedAt: '2026-03-12T10:00:02.000Z',
      members: {
        alice: {
          ...firstLiveSnapshot.members.alice,
          runtimeLastSeenAt: '2026-03-12T10:00:02.000Z',
          updatedAt: '2026-03-12T10:00:02.000Z',
        },
      },
    });
    vi.setSystemTime(new Date('2026-03-12T10:00:02.000Z'));
    hoisted.getTeamAgentRuntime.mockResolvedValue(refreshedLiveSnapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');

    expect(store.getState().teamAgentRuntimeByTeam['my-team']).toBe(firstSnapshot);

    const otherTeamSnapshot = createRuntimeSnapshot({
      teamName: 'other-team',
      runId: 'shared-run',
      updatedAt: '2026-03-12T10:00:03.000Z',
      members: {
        alice: {
          ...firstLiveSnapshot.members.alice,
          runtimeLastSeenAt: '2026-03-12T10:00:03.000Z',
          updatedAt: '2026-03-12T10:00:03.000Z',
        },
      },
    });
    vi.setSystemTime(new Date('2026-03-12T10:00:03.000Z'));
    hoisted.getTeamAgentRuntime.mockResolvedValue(otherTeamSnapshot);

    await store.getState().fetchTeamAgentRuntime('other-team');

    // 10:00:16 is inside the 15s transient-offline grace only when anchored to MY team's
    // remembered 10:00:02 observation. A memory keyed by run id alone would surface the
    // other team's snapshot, fail the team check, anchor to 10:00:00, and drop alice.
    const transientOfflineSnapshot = createRuntimeSnapshot({
      runId: 'shared-run',
      updatedAt: '2026-03-12T10:00:16.000Z',
      members: {
        alice: {
          ...firstLiveSnapshot.members.alice,
          alive: false,
          livenessKind: 'registered_only',
          runtimeDiagnostic: 'registered runtime metadata without live process',
          runtimeDiagnosticSeverity: 'warning',
          runtimeLastSeenAt: undefined,
          updatedAt: '2026-03-12T10:00:16.000Z',
        },
      },
    });
    vi.setSystemTime(new Date('2026-03-12T10:00:16.000Z'));
    hoisted.getTeamAgentRuntime.mockResolvedValue(transientOfflineSnapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');

    const result = store.getState().teamAgentRuntimeByTeam['my-team'];
    expect(result).not.toBe(firstSnapshot);
    expect(result.members.alice.alive).toBe(true);
    expect(result.members.alice.updatedAt).toBe('2026-03-12T10:00:02.000Z');
  });

  it('updates runtime snapshots when liveness diagnostics change', async () => {
    const store = createSliceStore();
    const snapshot = createRuntimeSnapshot();
    hoisted.getTeamAgentRuntime.mockResolvedValue(snapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');
    const firstSnapshot = store.getState().teamAgentRuntimeByTeam['my-team'];

    const nextSnapshot = createRuntimeSnapshot({
      members: {
        alice: {
          ...snapshot.members.alice,
          alive: false,
          livenessKind: 'shell_only',
          pidSource: 'tmux_pane',
          runtimeDiagnostic: 'tmux pane foreground command is zsh',
          runtimeDiagnosticSeverity: 'warning',
        },
      },
    });
    hoisted.getTeamAgentRuntime.mockResolvedValue(nextSnapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');

    expect(store.getState().teamAgentRuntimeByTeam['my-team']).not.toBe(firstSnapshot);
    expect(store.getState().teamAgentRuntimeByTeam['my-team']).toEqual(nextSnapshot);
  });

  it('updates runtime snapshots when resource history changes', async () => {
    const store = createSliceStore();
    const firstResourceHistory = [
      {
        timestamp: '2026-03-12T10:00:00.000Z',
        rssBytes: 256 * 1024 * 1024,
        cpuPercent: 4,
        pid: 4242,
      },
    ];
    const snapshot = createRuntimeSnapshot({
      members: {
        alice: {
          ...createRuntimeSnapshot().members.alice,
          cpuPercent: 4,
          resourceHistory: firstResourceHistory,
        },
      },
    });
    hoisted.getTeamAgentRuntime.mockResolvedValue(snapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');
    const firstSnapshot = store.getState().teamAgentRuntimeByTeam['my-team'];

    const nextSnapshot = createRuntimeSnapshot({
      members: {
        alice: {
          ...snapshot.members.alice,
          cpuPercent: 14,
          resourceHistory: [
            ...firstResourceHistory,
            {
              timestamp: '2026-03-12T10:00:05.000Z',
              rssBytes: 270 * 1024 * 1024,
              cpuPercent: 14,
              pid: 4242,
            },
          ],
        },
      },
    });
    hoisted.getTeamAgentRuntime.mockResolvedValue(nextSnapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');

    expect(store.getState().teamAgentRuntimeByTeam['my-team']).not.toBe(firstSnapshot);
    expect(store.getState().teamAgentRuntimeByTeam['my-team']).toEqual(nextSnapshot);
  });

  it('does not crash when runtime resource history contains malformed samples', async () => {
    const store = createSliceStore();
    const validSample = {
      timestamp: '2026-03-12T10:00:00.000Z',
      rssBytes: 256 * 1024 * 1024,
      cpuPercent: 4,
      pid: 4242,
    };
    const snapshot = createRuntimeSnapshot({
      members: {
        alice: {
          ...createRuntimeSnapshot().members.alice,
          cpuPercent: 4,
          resourceHistory: [null, validSample] as unknown as TeamAgentRuntimeResourceSample[],
        },
      },
    });
    hoisted.getTeamAgentRuntime.mockResolvedValue(snapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');
    const firstSnapshot = store.getState().teamAgentRuntimeByTeam['my-team'];

    const semanticallySameSnapshot = createRuntimeSnapshot({
      members: {
        alice: {
          ...snapshot.members.alice,
          resourceHistory: [
            null,
            { ...validSample },
          ] as unknown as TeamAgentRuntimeResourceSample[],
        },
      },
    });
    hoisted.getTeamAgentRuntime.mockResolvedValue(semanticallySameSnapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');

    expect(store.getState().teamAgentRuntimeByTeam['my-team']).toBe(firstSnapshot);
  });

  it('updates runtime snapshots when aggregate runtime load breakdown changes', async () => {
    const store = createSliceStore();
    const firstBreakdownHistorySample = {
      timestamp: '2026-03-12T10:00:00.000Z',
      rssBytes: 300 * 1024 * 1024,
      cpuPercent: 12,
      primaryCpuPercent: 12,
      primaryRssBytes: 300 * 1024 * 1024,
      processCount: 1,
      runtimeLoadScope: 'single-process',
      pid: 4242,
    } satisfies TeamAgentRuntimeResourceSample;
    const snapshot = createRuntimeSnapshot({
      members: {
        alice: {
          ...createRuntimeSnapshot().members.alice,
          cpuPercent: 12,
          rssBytes: 300 * 1024 * 1024,
          primaryCpuPercent: 12,
          primaryRssBytes: 300 * 1024 * 1024,
          processCount: 1,
          runtimeLoadScope: 'single-process',
          resourceHistory: [firstBreakdownHistorySample],
        },
      },
    });
    hoisted.getTeamAgentRuntime.mockResolvedValue(snapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');
    const firstSnapshot = store.getState().teamAgentRuntimeByTeam['my-team'];

    const nextSnapshot = createRuntimeSnapshot({
      members: {
        alice: {
          ...snapshot.members.alice,
          childCpuPercent: 8,
          childRssBytes: 80 * 1024 * 1024,
          processCount: 3,
          runtimeLoadScope: 'process-tree',
          resourceHistory: [
            {
              ...firstBreakdownHistorySample,
              childCpuPercent: 8,
              childRssBytes: 80 * 1024 * 1024,
              processCount: 3,
              runtimeLoadScope: 'process-tree',
            },
          ],
        },
      },
    });
    hoisted.getTeamAgentRuntime.mockResolvedValue(nextSnapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');

    expect(store.getState().teamAgentRuntimeByTeam['my-team']).not.toBe(firstSnapshot);
    expect(store.getState().teamAgentRuntimeByTeam['my-team']).toEqual(nextSnapshot);
  });

  it('updates runtime snapshots when copy-diagnostics details change', async () => {
    const store = createSliceStore();
    const snapshot = createRuntimeSnapshot({
      members: {
        alice: {
          memberName: 'alice',
          alive: false,
          restartable: true,
          backendType: 'tmux',
          pid: 42,
          livenessKind: 'shell_only',
          pidSource: 'tmux_pane',
          paneId: '%42',
          panePid: 42,
          paneCurrentCommand: 'zsh',
          runtimeDiagnostic: 'tmux pane foreground command is zsh',
          diagnostics: ['tmux pane foreground command is zsh'],
          updatedAt: '2026-03-12T10:00:00.000Z',
        },
      },
    });
    hoisted.getTeamAgentRuntime.mockResolvedValue(snapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');
    const firstSnapshot = store.getState().teamAgentRuntimeByTeam['my-team'];

    const nextSnapshot = createRuntimeSnapshot({
      members: {
        alice: {
          ...snapshot.members.alice,
          processCommand: 'node runtime --token [redacted]',
          runtimeSessionId: 'session-alice',
          diagnostics: [
            'tmux pane foreground command is zsh',
            'no verified runtime descendant process was found',
          ],
        },
      },
    });
    hoisted.getTeamAgentRuntime.mockResolvedValue(nextSnapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');

    expect(store.getState().teamAgentRuntimeByTeam['my-team']).not.toBe(firstSnapshot);
    expect(store.getState().teamAgentRuntimeByTeam['my-team']).toEqual(nextSnapshot);
  });

  it('updates runtime snapshots when historical bootstrap state changes', async () => {
    const store = createSliceStore();
    const snapshot = createRuntimeSnapshot();
    hoisted.getTeamAgentRuntime.mockResolvedValue(snapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');
    const firstSnapshot = store.getState().teamAgentRuntimeByTeam['my-team'];

    const nextSnapshot = createRuntimeSnapshot({
      members: {
        alice: {
          ...snapshot.members.alice,
          alive: false,
          historicalBootstrapConfirmed: true,
        },
      },
    });
    hoisted.getTeamAgentRuntime.mockResolvedValue(nextSnapshot);

    await store.getState().fetchTeamAgentRuntime('my-team');

    expect(store.getState().teamAgentRuntimeByTeam['my-team']).not.toBe(firstSnapshot);
    expect(store.getState().teamAgentRuntimeByTeam['my-team']).toEqual(nextSnapshot);
  });

  it('restartMember refreshes spawn statuses and runtime snapshot', async () => {
    const store = createSliceStore();
    hoisted.getMemberSpawnStatuses.mockResolvedValue({
      statuses: {
        alice: createMemberSpawnStatus({ status: 'spawning', launchState: 'starting' }),
      },
      runId: 'runtime-run',
    });
    hoisted.getTeamAgentRuntime.mockResolvedValue(createRuntimeSnapshot());

    await store.getState().restartMember('my-team', 'alice');

    expect(hoisted.restartMember).toHaveBeenCalledWith('my-team', 'alice', undefined);
    expect(store.getState().memberSpawnStatusesByTeam['my-team']).toEqual({
      alice: expect.objectContaining({ status: 'spawning', launchState: 'starting' }),
    });
    expect(store.getState().teamAgentRuntimeByTeam['my-team']).toEqual(createRuntimeSnapshot());
  });

  it('adopts a completed explicit primary restart while secondary members stay live and rejects late predecessor events', async () => {
    const store = createSliceStore();
    const oldStatuses = { alice: createMemberSpawnStatus(), bob: createMemberSpawnStatus() };
    const oldProgress = {
      runId: 'run-old',
      teamName: 'my-team',
      state: 'disconnected' as const,
      message: 'Stopping OpenCode team through runtime adapter',
      startedAt: '2026-03-12T10:00:00.000Z',
      updatedAt: '2026-03-12T10:01:00.000Z',
    };
    store.setState({
      currentRuntimeRunIdByTeam: { 'my-team': 'run-old' },
      currentProvisioningRunIdByTeam: { 'my-team': 'run-old' },
      provisioningRuns: { 'run-old': oldProgress },
      memberSpawnStatusesByTeam: { 'my-team': oldStatuses },
    });
    const fresh = createMemberSpawnSnapshot({
      runId: 'run-new',
      statuses: {
        alice: createMemberSpawnStatus({ updatedAt: '2026-03-12T10:02:00.000Z' }),
        bob: oldStatuses.bob,
      },
    });
    hoisted.getMemberSpawnStatuses.mockResolvedValue(fresh);
    hoisted.getProvisioningStatus.mockResolvedValue({
      ...oldProgress,
      runId: 'run-new',
      state: 'ready',
      message: 'OpenCode member lane restart is ready',
    });
    hoisted.getTeamAgentRuntime.mockResolvedValue(createRuntimeSnapshot({ runId: 'run-new' }));

    await store.getState().restartMember('my-team', 'alice');

    expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBe('run-new');
    expect(store.getState().currentProvisioningRunIdByTeam['my-team']).toBe('run-new');
    expect(store.getState().memberSpawnStatusesByTeam['my-team']).toEqual(fresh.statuses);
    expect(store.getState().provisioningRuns['run-new']?.message).toContain('restart is ready');
    expect(store.getState().teamAgentRuntimeByTeam['my-team']?.runId).toBe('run-new');
    expect(store.getState().ignoredRuntimeRunIds['run-old']).toBe('my-team');
    expect(store.getState().provisioningRuns['run-old']).toBeUndefined();
    store
      .getState()
      .onProvisioningProgress({ ...oldProgress, updatedAt: '2099-01-01T00:00:00.000Z' });
    hoisted.getMemberSpawnStatuses.mockResolvedValue(
      createMemberSpawnSnapshot({ runId: 'run-old' })
    );
    await store.getState().fetchMemberSpawnStatuses('my-team');
    expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBe('run-new');
    expect(store.getState().provisioningRuns['run-old']).toBeUndefined();
  });

  it.each(['stop', 'launch', 'other-restart', 'ignored-successor', 'dead-successor'] as const)(
    'does not hand off a restart snapshot after %s invalidates its authority',
    async (race) => {
      const store = createSliceStore();
      const refreshTruth = vi.fn(() => Promise.resolve());
      store.setState({ refreshTeamData: refreshTruth });
      store.setState({
        currentRuntimeRunIdByTeam: { 'my-team': 'run-old' },
        currentProvisioningRunIdByTeam: { 'my-team': 'run-old' },
        memberSpawnStatusesByTeam: { 'my-team': { bob: createMemberSpawnStatus() } },
      });
      const pending = createDeferredPromise<MemberSpawnStatusesSnapshot>();
      hoisted.getMemberSpawnStatuses.mockReturnValue(pending.promise);
      const restarting = store.getState().restartMember('my-team', 'alice');
      await flushMicrotasks();
      if (race === 'stop') store.setState({ ignoredRuntimeRunIds: { 'run-old': 'my-team' } });
      if (race === 'launch') invalidateTeamLocalStateEpoch('my-team');
      if (race === 'other-restart')
        store.setState({
          currentRuntimeRunIdByTeam: { 'my-team': 'run-later' },
          currentProvisioningRunIdByTeam: { 'my-team': 'run-later' },
        });
      if (race === 'ignored-successor')
        store.setState({ ignoredRuntimeRunIds: { 'run-new': 'my-team' } });
      pending.resolve(
        createMemberSpawnSnapshot({
          runId: 'run-new',
          statuses: {
            alice: createMemberSpawnStatus({ runtimeAlive: race !== 'dead-successor' }),
          },
        })
      );
      await restarting;
      expect(store.getState().currentRuntimeRunIdByTeam['my-team']).not.toBe('run-new');
      expect(store.getState().currentProvisioningRunIdByTeam['my-team']).not.toBe('run-new');
      expect(hoisted.getProvisioningStatus).not.toHaveBeenCalled();
      if (race === 'stop' || race === 'launch') expect(refreshTruth).not.toHaveBeenCalled();
    }
  );

  it('does not grant successful-action handoff to a failed restart with live secondary lanes', async () => {
    const store = createSliceStore();
    hoisted.getData.mockResolvedValue(createTeamSnapshot({ isAlive: true }));
    store.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: createTeamSnapshot({ isAlive: false }),
      currentRuntimeRunIdByTeam: { 'my-team': 'run-old' },
      currentProvisioningRunIdByTeam: { 'my-team': 'run-old' },
      memberSpawnStatusesByTeam: { 'my-team': { bob: createMemberSpawnStatus() } },
    });
    hoisted.restartMember.mockRejectedValueOnce(new Error('restart failed'));
    hoisted.getMemberSpawnStatuses.mockResolvedValue(
      createMemberSpawnSnapshot({ runId: 'run-new' })
    );
    await expect(store.getState().restartMember('my-team', 'alice')).rejects.toThrow(
      'restart failed'
    );
    expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBe('run-old');
    expect(hoisted.getProvisioningStatus).not.toHaveBeenCalled();
    expect(hoisted.getData).toHaveBeenCalledWith('my-team');
    expect(store.getState().selectedTeamData?.isAlive).toBe(true);
  });

  it.each([
    'valid',
    'wrong-team',
    'wrong-member',
    'wrong-predecessor',
    'wrong-successor',
    'primary-alive',
    'no-secondary',
    'stop',
    'launch',
    'other-restart',
    'ignored-successor',
  ] as const)('adopts only this failed retained restart authority: %s', async (variant) => {
    const store = createSliceStore();
    hoisted.getData.mockResolvedValue(
      createTeamSnapshot({ isAlive: true, members: [{ name: 'alice' }, { name: 'bob' }] })
    );
    const progress = {
      runId: 'run-new',
      teamName: 'my-team',
      state: 'failed' as const,
      retainedSecondaryRuntime: true as const,
      message: 'Primary rollback failed',
      error: 'quota exceeded',
      startedAt: '2026-03-12T10:00:00.000Z',
      updatedAt: '2026-03-12T10:02:00.000Z',
    };
    const snapshot = createMemberSpawnSnapshot({
      runId: 'run-new',
      statuses: {
        alice: createMemberSpawnStatus({
          status: 'error',
          launchState: 'failed_to_start',
          runtimeAlive: variant === 'primary-alive',
          hardFailure: true,
          error: 'quota exceeded',
        }),
        bob: createMemberSpawnStatus({ runtimeAlive: variant !== 'no-secondary' }),
      },
    });
    store.setState({
      selectedTeamName: 'my-team',
      selectedTeamData: createTeamSnapshot({ isAlive: true }),
      currentRuntimeRunIdByTeam: { 'my-team': 'run-old' },
      currentProvisioningRunIdByTeam: { 'my-team': 'run-old' },
      memberSpawnStatusesByTeam: { 'my-team': { bob: createMemberSpawnStatus() } },
    });
    hoisted.restartMember.mockResolvedValueOnce({
      status: 'failed_retained',
      error: 'quota exceeded',
      teamName: variant === 'wrong-team' ? 'other-team' : 'my-team',
      memberName: variant === 'wrong-member' ? 'bob' : 'alice',
      predecessorRunId: variant === 'wrong-predecessor' ? 'unrelated-run' : 'run-old',
      successorRunId: variant === 'wrong-successor' ? 'unrelated-successor' : 'run-new',
    });
    hoisted.getProvisioningStatus.mockResolvedValue(progress);
    hoisted.getTeamAgentRuntime.mockResolvedValue(createRuntimeSnapshot({ runId: 'run-new' }));
    const pending = createDeferredPromise<MemberSpawnStatusesSnapshot>();
    hoisted.getMemberSpawnStatuses.mockReturnValueOnce(pending.promise).mockResolvedValue(snapshot);
    const restarting = store.getState().restartMember('my-team', 'alice');
    const rejected = expect(restarting).rejects.toThrow('quota exceeded');
    await flushMicrotasks();
    if (variant === 'stop') store.setState({ ignoredRuntimeRunIds: { 'run-old': 'my-team' } });
    if (variant === 'launch') invalidateTeamLocalStateEpoch('my-team');
    if (variant === 'ignored-successor')
      store.setState({ ignoredRuntimeRunIds: { 'run-new': 'my-team' } });
    if (variant === 'other-restart') {
      hoisted.getMemberSpawnStatuses.mockResolvedValue(
        createMemberSpawnSnapshot({ runId: 'run-old' })
      );
      await store.getState().restartMember('my-team', 'bob');
    }
    pending.resolve(snapshot);
    await rejected;
    expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBe(
      variant === 'valid' ? 'run-new' : 'run-old'
    );
    if (variant === 'valid') {
      expect(store.getState().currentProvisioningRunIdByTeam['my-team']).toBe('run-new');
      expect(store.getState().memberSpawnStatusesByTeam['my-team'].alice.runtimeAlive).toBe(false);
      expect(store.getState().memberSpawnStatusesByTeam['my-team'].bob.runtimeAlive).toBe(true);
      expect(store.getState().provisioningRuns['run-new']?.state).toBe('failed');
      store
        .getState()
        .onProvisioningProgress({ ...progress, updatedAt: '2026-03-12T10:03:00.000Z' });
      await store.getState().fetchMemberSpawnStatuses('my-team');
      expect(store.getState().memberSpawnStatusesByTeam['my-team'].bob.runtimeAlive).toBe(true);
      expect(store.getState().ignoredRuntimeRunIds['run-old']).toBe('my-team');
      store.getState().onProvisioningProgress({ ...progress, runId: 'run-old', state: 'ready' });
      expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBe('run-new');
      expect(store.getState().provisioningRuns['run-new']?.state).toBe('failed');
    }
  });

  it.each(['ordinary', 'retained', 'revoked', 'cancelled', 'disconnected', 'foreign-run'] as const)(
    'only authoritative failed progress retains live secondary status: %s',
    (variant) => {
      const store = createSliceStore();
      const progress = {
        runId: 'run-current',
        teamName: 'my-team',
        state: 'failed' as const,
        message: 'primary failed',
        error: 'quota exceeded',
        startedAt: '2026-03-12T10:00:00.000Z',
        updatedAt: '2026-03-12T10:02:00.000Z',
      };
      store.setState({
        currentRuntimeRunIdByTeam: { 'my-team': 'run-current' },
        currentProvisioningRunIdByTeam: { 'my-team': 'run-current' },
        memberSpawnStatusesByTeam: {
          'my-team': {
            alice: createMemberSpawnStatus({
              status: 'error',
              runtimeAlive: false,
              launchState: 'failed_to_start',
            }),
            bob: createMemberSpawnStatus(),
          },
        },
      });
      if (variant === 'revoked') {
        store.getState().onProvisioningProgress({ ...progress, retainedSecondaryRuntime: true });
        expect(store.getState().memberSpawnStatusesByTeam['my-team'].bob.runtimeAlive).toBe(true);
      }
      const incoming = {
        ...progress,
        ...(variant !== 'ordinary' && variant !== 'revoked'
          ? { retainedSecondaryRuntime: true as const }
          : {}),
        ...(variant === 'cancelled' || variant === 'disconnected' ? { state: variant } : {}),
        ...(variant === 'foreign-run' ? { runId: 'unrelated-run' } : {}),
      };
      store.getState().onProvisioningProgress(incoming);
      expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBe('run-current');
      if (variant === 'retained' || variant === 'foreign-run') {
        expect(store.getState().memberSpawnStatusesByTeam['my-team'].bob.runtimeAlive).toBe(true);
      } else {
        expect(store.getState().memberSpawnStatusesByTeam['my-team'].bob).toBeUndefined();
        expect(store.getState().memberSpawnStatusesByTeam['my-team'].alice.status).toBe('error');
      }
      if (variant === 'revoked')
        expect(
          store.getState().provisioningRuns['run-current'].retainedSecondaryRuntime
        ).toBeUndefined();
    }
  );

  it.each(['restarted', 'failed_retained', 'failed_restored'] as const)(
    'recovers an authoritative %s handoff after a transient snapshot read failure',
    async (status) => {
      const store = createSliceStore();
      store.setState({
        currentRuntimeRunIdByTeam: { 'my-team': 'run-old' },
        currentProvisioningRunIdByTeam: { 'my-team': 'run-old' },
        memberSpawnStatusesByTeam: { 'my-team': { bob: createMemberSpawnStatus() } },
        fetchMemberSpawnStatuses: vi.fn(async () => undefined),
      });
      hoisted.restartMember.mockResolvedValueOnce(
        status === 'restarted'
          ? { status }
          : {
              status,
              error: 'primary restart quota failure',
              teamName: 'my-team',
              memberName: 'alice',
              predecessorRunId: 'run-old',
              successorRunId: 'run-new',
            }
      );
      const snapshot = createMemberSpawnSnapshot({
        runId: 'run-new',
        statuses: {
          alice: createMemberSpawnStatus(
            status === 'failed_retained'
              ? {
                  status: 'error',
                  launchState: 'failed_to_start',
                  runtimeAlive: false,
                  hardFailure: true,
                }
              : {}
          ),
          bob: createMemberSpawnStatus(),
        },
      });
      hoisted.getMemberSpawnStatuses
        .mockRejectedValueOnce(new Error('temporary read unavailable'))
        .mockResolvedValue(snapshot);
      hoisted.getProvisioningStatus.mockResolvedValue({
        runId: 'run-new',
        teamName: 'my-team',
        state: status === 'failed_retained' ? 'failed' : 'ready',
        retainedSecondaryRuntime: status === 'failed_retained' ? true : undefined,
        message: 'current restart outcome',
        startedAt: '2026-03-12T10:00:00.000Z',
        updatedAt: '2026-03-12T10:02:00.000Z',
      });
      const result = store.getState().restartMember('my-team', 'alice');
      if (status !== 'restarted')
        await expect(result).rejects.toThrow('primary restart quota failure');
      else await expect(result).resolves.toBeUndefined();
      expect(hoisted.restartMember).toHaveBeenCalledTimes(1);
      expect(hoisted.getMemberSpawnStatuses).toHaveBeenCalledTimes(2);
      expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBe('run-new');
      expect(store.getState().currentProvisioningRunIdByTeam['my-team']).toBe('run-new');
      expect(store.getState().ignoredRuntimeRunIds['run-old']).toBe('my-team');
      expect(store.getState().memberSpawnStatusesByTeam['my-team'].bob.runtimeAlive).toBe(true);
    }
  );

  it.each(['restarted', 'failed_retained', 'failed_restored'] as const)(
    'reports unavailable status after all three %s handoff reads fail',
    async (status) => {
      const store = createSliceStore();
      store.setState({
        currentRuntimeRunIdByTeam: { 'my-team': 'run-old' },
        currentProvisioningRunIdByTeam: { 'my-team': 'run-old' },
        memberSpawnStatusesByTeam: { 'my-team': { bob: createMemberSpawnStatus() } },
        fetchMemberSpawnStatuses: vi.fn(async () => undefined),
      });
      hoisted.restartMember.mockResolvedValueOnce(
        status === 'restarted'
          ? { status }
          : {
              status,
              error: 'primary restart quota failure',
              teamName: 'my-team',
              memberName: 'alice',
              predecessorRunId: 'run-old',
              successorRunId: 'run-new',
            }
      );
      hoisted.getMemberSpawnStatuses.mockRejectedValue(new Error('read unavailable'));
      await expect(store.getState().restartMember('my-team', 'alice')).rejects.toThrow(
        status === 'restarted'
          ? 'Teammate restarted, but its current status could not be loaded.'
          : "primary restart quota failure The teammate's current status could not be loaded."
      );
      expect(hoisted.restartMember).toHaveBeenCalledTimes(1);
      expect(hoisted.getMemberSpawnStatuses).toHaveBeenCalledTimes(3);
      expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBe('run-old');
      expect(hoisted.getProvisioningStatus).not.toHaveBeenCalled();
      expect(store.getState().ignoredRuntimeRunIds['run-old']).toBeUndefined();
    }
  );

  it.each(['stop', 'launch', 'overlap', 'runtime-pin', 'provisioning-pin', 'context'] as const)(
    'revokes handoff recovery while a failed snapshot read awaits %s',
    async (race) => {
      const store = createSliceStore();
      store.setState({
        currentRuntimeRunIdByTeam: { 'my-team': 'run-old' },
        currentProvisioningRunIdByTeam: { 'my-team': 'run-old' },
        memberSpawnStatusesByTeam: { 'my-team': { bob: createMemberSpawnStatus() } },
        fetchMemberSpawnStatuses: vi.fn(async () => undefined),
      });
      const retryRead = createDeferredPromise<MemberSpawnStatusesSnapshot>();
      hoisted.getMemberSpawnStatuses
        .mockRejectedValueOnce(new Error('temporary unavailable'))
        .mockReturnValueOnce(retryRead.promise)
        .mockResolvedValue(createMemberSpawnSnapshot({ runId: 'run-old' }));
      const restarting = store.getState().restartMember('my-team', 'alice');
      await flushMicrotasks();
      await flushMicrotasks();
      expect(hoisted.getMemberSpawnStatuses).toHaveBeenCalledTimes(2);
      if (race === 'stop') store.setState({ ignoredRuntimeRunIds: { 'run-old': 'my-team' } });
      if (race === 'launch') invalidateTeamLocalStateEpoch('my-team');
      if (race === 'context') store.setState({ activeContextId: 'another-context' });
      if (race === 'runtime-pin')
        store.setState({ currentRuntimeRunIdByTeam: { 'my-team': 'other-run' } });
      if (race === 'provisioning-pin')
        store.setState({ currentProvisioningRunIdByTeam: { 'my-team': 'other-run' } });
      if (race === 'overlap') await store.getState().restartMember('my-team', 'bob');
      retryRead.reject(new Error('second read failed after authority changed'));
      await restarting;
      expect(hoisted.getMemberSpawnStatuses).toHaveBeenCalledTimes(race === 'overlap' ? 3 : 2);
      expect(store.getState().currentRuntimeRunIdByTeam['my-team']).not.toBe('run-new');
      expect(hoisted.getProvisioningStatus).not.toHaveBeenCalled();
    }
  );

  it.each([
    'valid',
    'wrong-team',
    'wrong-member',
    'wrong-predecessor',
    'wrong-successor',
    'stop',
    'launch',
    'ignored-successor',
  ] as const)(
    'adopts only exact restored rollback authority while preserving the restart error: %s',
    async (variant) => {
      const store = createSliceStore();
      store.setState({
        currentRuntimeRunIdByTeam: { 'my-team': 'run-old' },
        currentProvisioningRunIdByTeam: { 'my-team': 'run-old' },
        memberSpawnStatusesByTeam: { 'my-team': { bob: createMemberSpawnStatus() } },
        fetchMemberSpawnStatuses: vi.fn(async () => undefined),
      });
      hoisted.restartMember.mockResolvedValueOnce({
        status: 'failed_restored',
        error: 'requested restart failed',
        teamName: variant === 'wrong-team' ? 'foreign-team' : 'my-team',
        memberName: variant === 'wrong-member' ? 'bob' : 'alice',
        predecessorRunId: variant === 'wrong-predecessor' ? 'foreign-run' : 'run-old',
        successorRunId: variant === 'wrong-successor' ? 'foreign-successor' : 'run-new',
      });
      const progress = {
        runId: 'run-new',
        teamName: 'my-team',
        state: 'ready' as const,
        message: 'Original primary lane was restored',
        messageSeverity: 'warning' as const,
        cliLogsTail: 'requested restart failed',
        startedAt: '2026-03-12T10:00:00.000Z',
        updatedAt: '2026-03-12T10:02:00.000Z',
      };
      hoisted.getProvisioningStatus.mockResolvedValue(progress);
      const pending = createDeferredPromise<MemberSpawnStatusesSnapshot>();
      hoisted.getMemberSpawnStatuses.mockReset().mockReturnValueOnce(pending.promise);
      const result = store.getState().restartMember('my-team', 'alice');
      const rejected = expect(result).rejects.toThrow('requested restart failed');
      await flushMicrotasks();
      if (variant === 'stop') store.setState({ ignoredRuntimeRunIds: { 'run-old': 'my-team' } });
      if (variant === 'launch') invalidateTeamLocalStateEpoch('my-team');
      if (variant === 'ignored-successor')
        store.setState({ ignoredRuntimeRunIds: { 'run-new': 'my-team' } });
      pending.resolve(
        createMemberSpawnSnapshot({
          runId: 'run-new',
          statuses: {
            alice: createMemberSpawnStatus(),
            bob: createMemberSpawnStatus(),
          },
        })
      );
      await rejected;
      expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBe(
        variant === 'valid' ? 'run-new' : 'run-old'
      );
      if (variant === 'valid') {
        expect(store.getState().currentProvisioningRunIdByTeam['my-team']).toBe('run-new');
        expect(store.getState().memberSpawnStatusesByTeam['my-team'].alice.runtimeAlive).toBe(true);
        expect(store.getState().memberSpawnStatusesByTeam['my-team'].bob.runtimeAlive).toBe(true);
        expect(store.getState().provisioningRuns['run-new']).toMatchObject({
          state: 'ready',
          messageSeverity: 'warning',
        });
        expect(store.getState().ignoredRuntimeRunIds['run-old']).toBe('my-team');
      } else expect(hoisted.getProvisioningStatus).not.toHaveBeenCalled();
    }
  );

  it('a delayed earlier restart cannot replace the successor adopted by a rapid second restart', async () => {
    const store = createSliceStore();
    store.setState({
      currentRuntimeRunIdByTeam: { 'my-team': 'run-old' },
      currentProvisioningRunIdByTeam: { 'my-team': 'run-old' },
      memberSpawnStatusesByTeam: { 'my-team': { bob: createMemberSpawnStatus() } },
    });
    const firstSnapshot = createDeferredPromise<MemberSpawnStatusesSnapshot>();
    hoisted.getMemberSpawnStatuses
      .mockReturnValueOnce(firstSnapshot.promise)
      .mockResolvedValue(createMemberSpawnSnapshot({ runId: 'run-second' }));
    hoisted.getTeamAgentRuntime.mockResolvedValue(createRuntimeSnapshot({ runId: 'run-second' }));
    hoisted.getProvisioningStatus.mockResolvedValue({
      runId: 'run-second',
      teamName: 'my-team',
      state: 'ready',
      message: 'Second restart ready',
      startedAt: '2026-03-12T10:00:00.000Z',
      updatedAt: '2026-03-12T10:02:00.000Z',
    });
    const first = store.getState().restartMember('my-team', 'alice');
    await flushMicrotasks();
    await store.getState().restartMember('my-team', 'bob');
    firstSnapshot.resolve(createMemberSpawnSnapshot({ runId: 'run-first' }));
    await first;
    expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBe('run-second');
    expect(store.getState().currentProvisioningRunIdByTeam['my-team']).toBe('run-second');
    expect(hoisted.getProvisioningStatus).toHaveBeenCalledTimes(1);
    expect(hoisted.getProvisioningStatus).toHaveBeenCalledWith('run-second');
  });

  it('retryFailedOpenCodeSecondaryLanes refreshes only spawn statuses and runtime snapshot', async () => {
    const store = createSliceStore();
    const refreshSpawnStatuses = vi.fn(async (_teamName: string) => undefined);
    const refreshRuntimeSnapshot = vi.fn(async (_teamName: string) => undefined);
    const refreshTeamData = vi.fn(async (_teamName: string) => undefined);
    const fetchTeams = vi.fn(async () => undefined);
    store.setState({
      fetchMemberSpawnStatuses: refreshSpawnStatuses,
      fetchTeamAgentRuntime: refreshRuntimeSnapshot,
      refreshTeamData,
      fetchTeams,
    });
    hoisted.retryFailedOpenCodeSecondaryLanes.mockResolvedValueOnce({
      attempted: ['alice'],
      confirmed: [],
      pending: [],
      failed: [{ memberName: 'alice', error: 'OpenRouter credits exhausted' }],
      skipped: [],
    });

    const result = await store.getState().retryFailedOpenCodeSecondaryLanes('my-team');

    expect(result.failed).toEqual([{ memberName: 'alice', error: 'OpenRouter credits exhausted' }]);
    expect(hoisted.retryFailedOpenCodeSecondaryLanes).toHaveBeenCalledWith('my-team');
    expect(refreshSpawnStatuses).toHaveBeenCalledWith('my-team');
    expect(refreshRuntimeSnapshot).toHaveBeenCalledWith('my-team');
    expect(refreshTeamData).not.toHaveBeenCalled();
    expect(fetchTeams).not.toHaveBeenCalled();
  });

  it('restartMember refreshes spawn statuses and runtime snapshot even when restart fails', async () => {
    const store = createSliceStore();
    const refreshSpawnStatuses = vi.fn(async (_teamName: string) => undefined);
    const refreshRuntimeSnapshot = vi.fn(async (_teamName: string) => undefined);
    store.setState({
      fetchMemberSpawnStatuses: refreshSpawnStatuses,
      fetchTeamAgentRuntime: refreshRuntimeSnapshot,
    });
    hoisted.restartMember.mockRejectedValueOnce(new Error('restart failed'));

    await expect(store.getState().restartMember('my-team', 'alice')).rejects.toThrow(
      'restart failed'
    );

    expect(refreshSpawnStatuses).toHaveBeenCalledWith('my-team');
    expect(refreshRuntimeSnapshot).toHaveBeenCalledWith('my-team');
  });

  it('skipMemberForLaunch refreshes spawn statuses, runtime snapshot, and team list', async () => {
    const store = createSliceStore();
    const refreshTeams = vi.fn(async () => undefined);
    store.setState({ fetchTeams: refreshTeams });
    hoisted.getMemberSpawnStatuses.mockResolvedValue({
      statuses: {
        alice: createMemberSpawnStatus({
          status: 'skipped',
          launchState: 'skipped_for_launch',
          skippedForLaunch: true,
        }),
      },
      runId: 'runtime-run',
    });
    hoisted.getTeamAgentRuntime.mockResolvedValue(createRuntimeSnapshot());

    await store.getState().skipMemberForLaunch('my-team', 'alice');

    expect(hoisted.skipMemberForLaunch).toHaveBeenCalledWith('my-team', 'alice');
    expect(store.getState().memberSpawnStatusesByTeam['my-team']).toEqual({
      alice: expect.objectContaining({
        status: 'skipped',
        launchState: 'skipped_for_launch',
        skippedForLaunch: true,
      }),
    });
    expect(store.getState().teamAgentRuntimeByTeam['my-team']).toEqual(createRuntimeSnapshot());
    expect(refreshTeams).toHaveBeenCalled();
  });

  it('skipMemberForLaunch refreshes launch data even when skip fails', async () => {
    const store = createSliceStore();
    const refreshSpawnStatuses = vi.fn(async (_teamName: string) => undefined);
    const refreshRuntimeSnapshot = vi.fn(async (_teamName: string) => undefined);
    const refreshTeams = vi.fn(async () => undefined);
    store.setState({
      fetchMemberSpawnStatuses: refreshSpawnStatuses,
      fetchTeamAgentRuntime: refreshRuntimeSnapshot,
      fetchTeams: refreshTeams,
    });
    hoisted.skipMemberForLaunch.mockRejectedValueOnce(new Error('skip failed'));

    await expect(store.getState().skipMemberForLaunch('my-team', 'alice')).rejects.toThrow(
      'skip failed'
    );

    expect(refreshSpawnStatuses).toHaveBeenCalledWith('my-team');
    expect(refreshRuntimeSnapshot).toHaveBeenCalledWith('my-team');
    expect(refreshTeams).toHaveBeenCalled();
  });

  it('clears stale runtime snapshots on delete', async () => {
    const store = createSliceStore();
    store.setState({
      teamAgentRuntimeByTeam: {
        'my-team': createRuntimeSnapshot(),
      },
    });

    await store.getState().deleteTeam('my-team');

    expect(store.getState().teamAgentRuntimeByTeam['my-team']).toBeUndefined();
  });

  describe('refreshTeamData provisioning safety', () => {
    it('does not set fatal error on TEAM_PROVISIONING', async () => {
      const store = createSliceStore();
      // First, select a team so selectedTeamName is set
      store.setState({
        selectedTeamName: 'my-team',
        selectedTeamData: createTeamSnapshot(),
        selectedTeamError: null,
      });

      hoisted.getData.mockRejectedValue(new Error('TEAM_PROVISIONING'));

      await store.getState().refreshTeamData('my-team');

      // Should NOT set error — team is still provisioning
      expect(store.getState().selectedTeamError).toBeNull();
      // Should preserve existing data
      expect(store.getState().selectedTeamData).not.toBeNull();
      expect(store.getState().selectedTeamData?.teamName).toBe('my-team');
    });

    it('preserves existing data on transient refresh error', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const store = createSliceStore();
      const existingData = createTeamSnapshot();
      store.setState({
        selectedTeamName: 'my-team',
        selectedTeamData: existingData,
        selectedTeamError: null,
      });

      hoisted.getData.mockRejectedValue(new Error('Network timeout'));

      await store.getState().refreshTeamData('my-team');

      // Should NOT replace data with error — preserve existing data
      expect(store.getState().selectedTeamError).toBeNull();
      expect(store.getState().selectedTeamData).toEqual(existingData);

      const hostKey = 'host-team:TEST-retained-refresh';
      const hostData = createTeamSnapshot({ teamName: hostKey });
      const cache = { [hostKey]: hostData };
      store.setState({
        selectedTeamName: hostKey,
        selectedTeamData: hostData,
        teamDataCacheByName: cache,
      });
      hoisted.isElectronMode.mockReturnValue(true);
      vi.stubGlobal('navigator', { platform: 'Win32' });
      try {
        for (const message of ['Host team read unavailable', 'Host teams unavailable']) {
          hoisted.getData.mockRejectedValueOnce(new Error(message));
          await store.getState().refreshTeamData(hostKey);

          expect(store.getState().selectedTeamData).toBe(hostData);
          expect(store.getState().teamDataCacheByName).toBe(cache);
          expect(store.getState().selectedTeamError).toBe(message);
          expect(store.getState().selectedTeamLoading).toBe(false);
        }
        hoisted.getData.mockResolvedValueOnce(hostData);
        await store.getState().refreshTeamData(hostKey);
        expect(store.getState().selectedTeamError).toBeNull();

        hoisted.isElectronMode.mockReturnValue(false);
        hoisted.getData.mockRejectedValueOnce(new Error('Host teams unavailable'));
        await store.getState().refreshTeamData(hostKey);
        expect(store.getState().selectedTeamError).toBeNull();
        expect(store.getState().selectedTeamData).toBe(hostData);

        hoisted.isElectronMode.mockReturnValue(true);
        vi.stubGlobal('navigator', { platform: 'Linux x86_64' });
        hoisted.getData.mockRejectedValueOnce(new Error('Host team read unavailable'));
        await store.getState().refreshTeamData(hostKey);
        expect(store.getState().selectedTeamError).toBeNull();
        expect(store.getState().selectedTeamData).toBe(hostData);
        expect(store.getState().teamDataCacheByName[hostKey]).toBe(hostData);

        // A stopped Host service is retained on every platform, without a stale Running state.
        const stopped = 'Host team operation host-unavailable (not-dispatched)';
        store.setState({ selectedTeamData: { ...hostData, isAlive: true } });
        hoisted.getData.mockRejectedValueOnce(new Error(stopped));
        await store.getState().refreshTeamData(hostKey);
        expect(store.getState().selectedTeamError).toBe(stopped);
        expect(store.getState().selectedTeamData).toEqual(hostData);
        expect(store.getState().selectedTeamData).not.toHaveProperty('isAlive');
      } finally {
        hoisted.isElectronMode.mockReturnValue(false);
        vi.unstubAllGlobals();
      }
    });

    it('reuses the existing selectedTeamData ref on a semantic no-op refresh', async () => {
      const store = createSliceStore();
      const existingData = createTeamSnapshot({
        tasks: [
          {
            id: 'task-1',
            subject: 'Stable task',
            status: 'pending',
            createdAt: '2026-03-20T08:00:00.000Z',
            updatedAt: '2026-03-20T08:00:00.000Z',
          },
        ],
        members: [
          {
            name: 'alice',
            currentTaskId: 'task-1',
            taskCount: 1,
          },
        ],
      });

      store.setState({
        selectedTeamName: 'my-team',
        selectedTeamData: existingData,
        teamDataCacheByName: {
          'my-team': existingData,
        },
        selectedTeamError: 'stale error',
      });

      hoisted.getData.mockResolvedValue({
        ...existingData,
        tasks: existingData.tasks.map((task: unknown) => ({
          ...(task as Record<string, unknown>),
        })),
        members: existingData.members.map((member: unknown) => ({
          ...(member as Record<string, unknown>),
        })),
        kanbanState: {
          ...existingData.kanbanState,
          reviewers: [...existingData.kanbanState.reviewers],
          tasks: { ...existingData.kanbanState.tasks },
        },
        processes: [...existingData.processes],
      });

      await store.getState().refreshTeamData('my-team');

      expect(store.getState().selectedTeamData).toBe(existingData);
      expect(store.getState().teamDataCacheByName['my-team']).toBe(existingData);
      expect(store.getState().selectedTeamError).toBeNull();
    });

    it('memoizes focused resolved member selection against unrelated member activity churn', () => {
      const aliceSnapshot = {
        name: 'alice',
        currentTaskId: null,
        taskCount: 0,
        role: 'Reviewer',
      };
      const bobSnapshot = {
        name: 'bob',
        currentTaskId: null,
        taskCount: 0,
        role: 'Builder',
      };
      const baseState = {
        selectedTeamName: 'my-team',
        selectedTeamData: null,
        teamDataCacheByName: {
          'my-team': createTeamSnapshot({
            members: [aliceSnapshot, bobSnapshot],
          }),
        },
        memberActivityMetaByTeam: {
          'my-team': {
            teamName: 'my-team',
            computedAt: '2026-03-12T10:00:00.000Z',
            feedRevision: 'rev-1',
            members: {
              alice: {
                memberName: 'alice',
                lastAuthoredMessageAt: '2026-03-12T10:00:00.000Z',
                messageCountExact: 3,
                latestAuthoredMessageSignalsTermination: false,
              },
              bob: {
                memberName: 'bob',
                lastAuthoredMessageAt: '2026-03-12T10:01:00.000Z',
                messageCountExact: 1,
                latestAuthoredMessageSignalsTermination: false,
              },
            },
          },
        },
      };

      const firstAlice = selectResolvedMemberForTeamName(baseState as never, 'my-team', 'alice');
      const nextState = {
        ...baseState,
        memberActivityMetaByTeam: {
          'my-team': {
            ...baseState.memberActivityMetaByTeam['my-team'],
            computedAt: '2026-03-12T10:02:00.000Z',
            feedRevision: 'rev-2',
            members: {
              ...baseState.memberActivityMetaByTeam['my-team'].members,
              bob: {
                ...baseState.memberActivityMetaByTeam['my-team'].members.bob,
                messageCountExact: 2,
              },
            },
          },
        },
      };

      const secondAlice = selectResolvedMemberForTeamName(nextState as never, 'my-team', 'alice');

      expect(firstAlice).not.toBeNull();
      expect(secondAlice).toBe(firstAlice);
    });

    it('re-canonicalizes selectedTeamData into the cache on a no-op refresh', async () => {
      const store = createSliceStore();
      const existingData = createTeamSnapshot({
        tasks: [
          {
            id: 'task-1',
            subject: 'Stable task',
            status: 'pending',
            createdAt: '2026-03-20T08:00:00.000Z',
            updatedAt: '2026-03-20T08:00:00.000Z',
          },
        ],
      });

      store.setState({
        selectedTeamName: 'my-team',
        selectedTeamData: existingData,
        teamDataCacheByName: {},
      });

      hoisted.getData.mockResolvedValue({
        ...existingData,
        tasks: existingData.tasks.map((task: unknown) => ({
          ...(task as Record<string, unknown>),
        })),
        members: existingData.members.map((member: unknown) => ({
          ...(member as Record<string, unknown>),
        })),
        kanbanState: {
          ...existingData.kanbanState,
          reviewers: [...existingData.kanbanState.reviewers],
          tasks: { ...existingData.kanbanState.tasks },
        },
        processes: [...existingData.processes],
      });

      await store.getState().refreshTeamData('my-team');

      expect(store.getState().teamDataCacheByName['my-team']).toBe(existingData);
      expect(store.getState().selectedTeamData).toBe(existingData);
    });

    it('clears non-selected cache on TEAM_DRAFT refresh failure', async () => {
      const store = createSliceStore();
      store.setState({
        selectedTeamName: 'other-team',
        selectedTeamData: {
          teamName: 'other-team',
          config: { name: 'Other Team' },
          tasks: [],
          members: [],
          kanbanState: { teamName: 'other-team', reviewers: [], tasks: {} },
          processes: [],
        },
        teamDataCacheByName: {
          'my-team': {
            teamName: 'my-team',
            config: { name: 'My Team' },
            tasks: [],
            members: [],
            kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
            processes: [],
          },
        },
      });

      hoisted.getData.mockRejectedValue(new Error('TEAM_DRAFT'));

      await store.getState().refreshTeamData('my-team');

      expect(store.getState().teamDataCacheByName['my-team']).toBeUndefined();
      expect(store.getState().selectedTeamData?.teamName).toBe('other-team');
    });

    it('clears non-selected cache when the team no longer exists', async () => {
      const store = createSliceStore();
      store.setState({
        selectedTeamName: 'other-team',
        selectedTeamData: {
          teamName: 'other-team',
          config: { name: 'Other Team' },
          tasks: [],
          members: [],
          kanbanState: { teamName: 'other-team', reviewers: [], tasks: {} },
          processes: [],
        },
        teamDataCacheByName: {
          'my-team': {
            teamName: 'my-team',
            config: { name: 'My Team' },
            tasks: [],
            members: [],
            kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
            processes: [],
          },
        },
      });

      hoisted.getData.mockRejectedValue(new Error('Team not found: my-team'));

      await store.getState().refreshTeamData('my-team');

      expect(store.getState().teamDataCacheByName['my-team']).toBeUndefined();
      expect(store.getState().selectedTeamData?.teamName).toBe('other-team');
    });

    it('clears stale selectedTeamError when TEAM_PROVISIONING with existing data', async () => {
      const store = createSliceStore();
      store.setState({
        selectedTeamName: 'my-team',
        selectedTeamData: createTeamSnapshot(),
        selectedTeamError: 'Previous failure',
      });

      hoisted.getData.mockRejectedValue(new Error('TEAM_PROVISIONING'));

      await store.getState().refreshTeamData('my-team');

      // Stale error should be cleared even though provisioning prevents new data
      expect(store.getState().selectedTeamError).toBeNull();
      expect(store.getState().selectedTeamData).not.toBeNull();
    });

    it('clears stale selectedTeamError on transient error when data exists', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const store = createSliceStore();
      const existingData = createTeamSnapshot();
      store.setState({
        selectedTeamName: 'my-team',
        selectedTeamData: existingData,
        selectedTeamError: 'Old stale error',
      });

      hoisted.getData.mockRejectedValue(new Error('Network timeout'));

      await store.getState().refreshTeamData('my-team');

      // Stale error should be cleared because we still have usable data
      expect(store.getState().selectedTeamError).toBeNull();
      expect(store.getState().selectedTeamData).toEqual(existingData);
    });

    it('sets error when no previous data exists', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const store = createSliceStore();
      store.setState({
        selectedTeamName: 'my-team',
        selectedTeamData: null,
        selectedTeamError: null,
      });

      hoisted.getData.mockRejectedValue(new Error('Team not found'));

      await store.getState().refreshTeamData('my-team');

      // No previous data — error should be shown
      expect(store.getState().selectedTeamError).toBe('Team not found');
    });

    it('keeps the team loading, not failed, while its reads cross the mutations of a launch', async () => {
      vi.useFakeTimers();
      try {
        const store = createSliceStore();
        const ready = createTeamSnapshot();
        hoisted.getData
          .mockReset()
          .mockRejectedValueOnce(new Error('Host read crossed a mutation boundary'))
          .mockRejectedValueOnce(new Error('Stale Host launch read'))
          .mockResolvedValue(ready);

        const load = store.getState().selectTeam('my-team');
        await vi.advanceTimersByTimeAsync(500);
        expect(hoisted.getData).toHaveBeenCalledTimes(2);
        expect(store.getState().selectedTeamLoading).toBe(true);
        expect(store.getState().selectedTeamError).toBeNull();

        await vi.advanceTimersByTimeAsync(1_000);
        await load;
        expect(store.getState().selectedTeamLoading).toBe(false);
        expect(store.getState().selectedTeamError).toBeNull();
        expect(store.getState().selectedTeamData?.teamName).toBe('my-team');
      } finally {
        vi.useRealTimers();
      }
    });

    it('invalidates changed task summaries without warming task availability on refresh', async () => {
      const store = createSliceStore();
      const invalidateTaskChangePresence = vi.fn();
      const warmTaskChangeSummaries = vi.fn(async () => undefined);
      store.setState({
        selectedTeamName: 'my-team',
        invalidateTaskChangePresence,
        warmTaskChangeSummaries,
        selectedTeamData: {
          teamName: 'my-team',
          config: { name: 'My Team' },
          tasks: [
            {
              id: 'task-1',
              subject: 'Old completed',
              status: 'completed',
              owner: 'alice',
              createdAt: '2026-03-01T10:00:00.000Z',
              updatedAt: '2026-03-01T10:00:00.000Z',
              workIntervals: [{ startedAt: '2026-03-01T10:05:00.000Z' }],
              historyEvents: [],
              comments: [],
              attachments: [],
            },
            {
              id: 'task-2',
              subject: 'Still approved',
              status: 'completed',
              owner: 'bob',
              createdAt: '2026-03-01T10:00:00.000Z',
              updatedAt: '2026-03-01T10:00:00.000Z',
              workIntervals: [{ startedAt: '2026-03-01T10:05:00.000Z' }],
              historyEvents: [
                {
                  id: 'evt-approved',
                  type: 'review_approved',
                  from: 'review',
                  to: 'approved',
                  timestamp: '2026-03-01T10:10:00.000Z',
                },
              ],
              comments: [],
              attachments: [],
            },
          ],
          members: [],
          kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
          processes: [],
        },
      });

      hoisted.getData.mockResolvedValue({
        teamName: 'my-team',
        config: { name: 'My Team' },
        tasks: [
          {
            id: 'task-1',
            subject: 'Moved to review',
            status: 'completed',
            owner: 'alice',
            createdAt: '2026-03-01T10:00:00.000Z',
            updatedAt: '2026-03-01T11:00:00.000Z',
            workIntervals: [{ startedAt: '2026-03-01T10:05:00.000Z' }],
            historyEvents: [
              {
                id: 'evt-review',
                type: 'review_requested',
                to: 'review',
                timestamp: '2026-03-01T11:00:00.000Z',
              },
            ],
            comments: [],
            attachments: [],
          },
          {
            id: 'task-2',
            subject: 'Still approved',
            status: 'completed',
            owner: 'bob',
            createdAt: '2026-03-01T10:00:00.000Z',
            updatedAt: '2026-03-01T10:00:00.000Z',
            workIntervals: [{ startedAt: '2026-03-01T10:05:00.000Z' }],
            historyEvents: [
              {
                id: 'evt-approved',
                type: 'review_approved',
                to: 'approved',
                timestamp: '2026-03-01T10:10:00.000Z',
              },
            ],
            comments: [],
            attachments: [],
          },
        ],
        members: [],
        kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
        processes: [],
      });

      await store.getState().refreshTeamData('my-team');

      expect(hoisted.invalidateTaskChangeSummaries).toHaveBeenCalledWith('my-team', ['task-1']);
      expect(invalidateTaskChangePresence).toHaveBeenCalledTimes(1);
      expect(warmTaskChangeSummaries).not.toHaveBeenCalled();
    });

    it('preserves known task changePresence across refresh when task change signature is unchanged', async () => {
      const store = createSliceStore();
      store.setState({
        selectedTeamName: 'my-team',
        selectedTeamData: {
          teamName: 'my-team',
          config: { name: 'My Team' },
          tasks: [
            {
              id: 'task-1',
              subject: 'Known changes',
              status: 'in_progress',
              owner: 'alice',
              createdAt: '2026-03-01T10:00:00.000Z',
              updatedAt: '2026-03-01T10:00:00.000Z',
              workIntervals: [{ startedAt: '2026-03-01T10:05:00.000Z' }],
              historyEvents: [],
              comments: [],
              attachments: [],
              changePresence: 'has_changes',
            },
          ],
          members: [],
          kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
          processes: [],
        },
      });

      hoisted.getData.mockResolvedValue({
        teamName: 'my-team',
        config: { name: 'My Team' },
        tasks: [
          {
            id: 'task-1',
            subject: 'Known changes',
            status: 'in_progress',
            owner: 'alice',
            createdAt: '2026-03-01T10:00:00.000Z',
            updatedAt: '2026-03-01T10:00:00.000Z',
            workIntervals: [{ startedAt: '2026-03-01T10:05:00.000Z' }],
            historyEvents: [],
            comments: [],
            attachments: [],
            changePresence: 'unknown',
          },
        ],
        members: [],
        kanbanState: { teamName: 'my-team', reviewers: [], tasks: {} },
        processes: [],
      });

      await store.getState().refreshTeamData('my-team');

      expect(store.getState().selectedTeamData?.tasks[0]?.changePresence).toBe('has_changes');
    });

    it('does not clear known task changePresence when presence refresh returns unknown', async () => {
      const store = createSliceStore();
      store.setState({
        selectedTeamName: 'my-team',
        selectedTeamData: createTeamSnapshot({
          tasks: [
            {
              id: 'task-1',
              subject: 'Known changes',
              status: 'in_progress',
              owner: 'alice',
              createdAt: '2026-03-01T10:00:00.000Z',
              updatedAt: '2026-03-01T10:00:00.000Z',
              workIntervals: [{ startedAt: '2026-03-01T10:05:00.000Z' }],
              historyEvents: [],
              comments: [],
              attachments: [],
              changePresence: 'has_changes',
            },
          ],
        }),
      });

      hoisted.getTaskChangePresence.mockResolvedValue({ 'task-1': 'unknown' });

      await store.getState().refreshTeamChangePresence('my-team');

      expect(store.getState().selectedTeamData?.tasks[0]?.changePresence).toBe('has_changes');
    });
  });

  describe('per-team tool approval settings', () => {
    it('loads the selected team settings and synchronizes them to main', async () => {
      const savedSettings = {
        autoAllowAll: true,
        autoAllowFileEdits: false,
        autoAllowSafeBash: true,
        timeoutAction: 'wait' as const,
        timeoutSeconds: 30,
      };
      window.localStorage.setItem(
        'team:toolApprovalSettings:my-team',
        JSON.stringify(savedSettings)
      );
      const store = createSliceStore();

      await store.getState().selectTeam('my-team');

      expect(store.getState().toolApprovalSettings).toEqual(savedSettings);
      expect(store.getState().toolApprovalSettingsByTeam['my-team']).toEqual(savedSettings);
      expect(hoisted.updateToolApprovalSettings).toHaveBeenCalledWith('my-team', savedSettings);
    });

    it('merges a background team update with that team settings without changing the selected team', async () => {
      const selectedSettings = {
        autoAllowAll: false,
        autoAllowFileEdits: true,
        autoAllowSafeBash: false,
        timeoutAction: 'deny' as const,
        timeoutSeconds: 45,
      };
      const backgroundSettings = {
        autoAllowAll: false,
        autoAllowFileEdits: false,
        autoAllowSafeBash: true,
        timeoutAction: 'wait' as const,
        timeoutSeconds: 30,
      };
      window.localStorage.setItem(
        'team:toolApprovalSettings:beta-team',
        JSON.stringify(backgroundSettings)
      );
      const store = createSliceStore();
      store.setState({
        selectedTeamName: 'alpha-team',
        toolApprovalSettings: selectedSettings,
        toolApprovalSettingsByTeam: { 'alpha-team': selectedSettings },
      });

      await store.getState().updateToolApprovalSettings({ autoAllowAll: true }, 'beta-team');

      expect(store.getState().toolApprovalSettings).toEqual(selectedSettings);
      expect(store.getState().toolApprovalSettingsByTeam['beta-team']).toEqual({
        ...backgroundSettings,
        autoAllowAll: true,
      });
      expect(hoisted.updateToolApprovalSettings).toHaveBeenCalledWith('beta-team', {
        ...backgroundSettings,
        autoAllowAll: true,
      });
    });

    it('keeps the latest desired policy and retries until main acknowledges it', async () => {
      vi.useFakeTimers();
      try {
        const previousSettings = {
          autoAllowAll: false,
          autoAllowFileEdits: false,
          autoAllowSafeBash: true,
          timeoutAction: 'wait' as const,
          timeoutSeconds: 30,
        };
        const store = createSliceStore();
        store.setState({
          selectedTeamName: 'retry-failure-team',
          toolApprovalSettings: previousSettings,
          toolApprovalSettingsByTeam: { 'retry-failure-team': previousSettings },
        });
        hoisted.updateToolApprovalSettings
          .mockRejectedValueOnce(new Error('main unavailable 1'))
          .mockRejectedValueOnce(new Error('main unavailable 2'))
          .mockRejectedValueOnce(new Error('main unavailable 3'))
          .mockRejectedValueOnce(new Error('main unavailable 4'))
          .mockResolvedValueOnce(undefined);

        await store
          .getState()
          .updateToolApprovalSettings({ autoAllowAll: true }, 'retry-failure-team');
        await vi.runAllTimersAsync();

        const expectedSettings = { ...previousSettings, autoAllowAll: true };
        expect(hoisted.updateToolApprovalSettings).toHaveBeenCalledTimes(5);
        expect(hoisted.updateToolApprovalSettings).toHaveBeenLastCalledWith(
          'retry-failure-team',
          expectedSettings
        );
        expect(store.getState().toolApprovalSettings).toEqual(expectedSettings);
        expect(store.getState().toolApprovalSettingsByTeam['retry-failure-team']).toEqual(
          expectedSettings
        );
        expect(
          JSON.parse(
            window.localStorage.getItem('team:toolApprovalSettings:retry-failure-team') ?? '{}'
          )
        ).toEqual(expectedSettings);
        expect(vi.mocked(console.warn).mock.calls.at(-1)?.join(' ')).toContain(
          'Tool approval settings sync retry'
        );
        vi.mocked(console.warn).mockClear();
      } finally {
        vi.useRealTimers();
      }
    });

    it('resets the verified physical runtime policy before relaunch even with an older sync in flight', async () => {
      const store = createSliceStore();
      const oldSettings = {
        autoAllowAll: true,
        autoAllowFileEdits: false,
        autoAllowSafeBash: false,
        timeoutAction: 'wait' as const,
        timeoutSeconds: 30,
      };
      store.setState({
        selectedTeamName: 'ptc-project-a',
        toolApprovalSettings: oldSettings,
        toolApprovalSettingsByTeam: { 'ptc-project-a': oldSettings },
      });
      window.localStorage.setItem(
        'team:toolApprovalSettings:ptc-project-a',
        JSON.stringify(oldSettings)
      );
      hoisted.getProjectContextView.mockResolvedValue({
        mode: 'per_project',
        state: 'ready',
        executionTeamName: 'ptc-project-a',
        workContextId: 'work-a',
        projectPath: '/tmp/project-a',
      });
      const priorWrite = createDeferredPromise<void>();
      hoisted.updateToolApprovalSettings
        .mockImplementationOnce(() => priorWrite.promise)
        .mockResolvedValueOnce(undefined);

      // The user previously enabled auto-allow in the physical approval sheet.
      await store.getState().updateToolApprovalSettings({ autoAllowAll: true }, 'ptc-project-a');
      const launching = store.getState().launchTeam({
        teamName: 'builders',
        cwd: '/tmp/project-a',
        skipPermissions: false,
      });
      await vi.waitFor(() =>
        expect(hoisted.getProjectContextView).toHaveBeenCalledWith('builders', '/tmp/project-a')
      );
      expect(hoisted.launchTeam).not.toHaveBeenCalled();
      priorWrite.resolve();
      await launching;

      const expected = { ...oldSettings, autoAllowAll: false };
      expect(hoisted.updateToolApprovalSettings).toHaveBeenLastCalledWith(
        'ptc-project-a',
        expected
      );
      expect(store.getState().toolApprovalSettingsByTeam['ptc-project-a']).toEqual(expected);
      expect(store.getState().toolApprovalSettings).toEqual(expected);
      expect(
        JSON.parse(window.localStorage.getItem('team:toolApprovalSettings:ptc-project-a') ?? '{}')
      ).toEqual(expected);
      expect(hoisted.launchTeam).toHaveBeenCalledWith({
        teamName: 'builders',
        cwd: '/tmp/project-a',
        skipPermissions: false,
      });

      await store.getState().selectTeam('ptc-project-a');
      expect(store.getState().toolApprovalSettings.autoAllowAll).toBe(false);
    });

    it('refuses a superseded launch before it can overwrite the physical approval policy', async () => {
      const store = createSliceStore();
      const context = {
        mode: 'per_project' as const,
        state: 'ready' as const,
        executionTeamName: 'ptc-project-a',
        workContextId: 'work-a',
        projectPath: '/tmp/project-a',
      };
      const preflight = createDeferredPromise<typeof context>();
      hoisted.getProjectContextView
        .mockReturnValueOnce(preflight.promise)
        .mockResolvedValue(context);
      hoisted.getProvisioningStatus.mockResolvedValue({
        runId: 'run-1',
        teamName: 'builders',
        state: 'ready',
        message: 'Ready',
        startedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      const request = { teamName: 'builders', cwd: '/tmp/project-a' };

      const older = store.getState().launchTeam({ ...request, skipPermissions: true });
      const rejected = expect(older).rejects.toThrow(/superseded/i);
      await store.getState().launchTeam({ ...request, skipPermissions: false });
      preflight.resolve(context);
      await rejected;

      expect(hoisted.launchTeam).toHaveBeenCalledExactlyOnceWith({
        ...request,
        skipPermissions: false,
      });
      expect(hoisted.updateToolApprovalSettings).toHaveBeenCalledTimes(1);
      expect(hoisted.updateToolApprovalSettings).toHaveBeenCalledWith(
        'ptc-project-a',
        expect.objectContaining({ autoAllowAll: false })
      );
      expect(store.getState().toolApprovalSettingsByTeam['ptc-project-a']?.autoAllowAll).toBe(
        false
      );
      expect(
        JSON.parse(window.localStorage.getItem('team:toolApprovalSettings:ptc-project-a') ?? '{}')
      ).toMatchObject({ autoAllowAll: false });
    });

    it('refuses a superseded launch after its physical policy write acknowledges', async () => {
      const store = createSliceStore();
      hoisted.getProjectContextView.mockResolvedValue({
        mode: 'per_project',
        state: 'ready',
        executionTeamName: 'ptc-project-a',
        workContextId: 'work-a',
        projectPath: '/tmp/project-a',
      });
      hoisted.getProvisioningStatus.mockResolvedValue({
        runId: 'run-1',
        teamName: 'builders',
        state: 'ready',
        message: 'Ready',
        startedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      const priorWrite = createDeferredPromise<void>();
      const currentWrite = createDeferredPromise<void>();
      hoisted.updateToolApprovalSettings
        .mockImplementationOnce(() => priorWrite.promise)
        .mockImplementationOnce(() => currentWrite.promise);
      const request = { teamName: 'builders', cwd: '/tmp/project-a' };

      const older = store.getState().launchTeam({ ...request, skipPermissions: true });
      const rejected = expect(older).rejects.toThrow(/superseded/i);
      await vi.waitFor(() => expect(hoisted.updateToolApprovalSettings).toHaveBeenCalledTimes(1));
      const newer = store.getState().launchTeam({ ...request, skipPermissions: false });
      await flushMicrotasks();
      priorWrite.resolve();
      await rejected;
      await vi.waitFor(() => expect(hoisted.updateToolApprovalSettings).toHaveBeenCalledTimes(2));

      expect(hoisted.launchTeam).not.toHaveBeenCalled();
      expect(hoisted.updateToolApprovalSettings).toHaveBeenLastCalledWith(
        'ptc-project-a',
        expect.objectContaining({ autoAllowAll: false })
      );
      currentWrite.resolve();
      await newer;
      expect(hoisted.launchTeam).toHaveBeenCalledExactlyOnceWith({
        ...request,
        skipPermissions: false,
      });
    });

    it('invokes an explicitly supplied launch dispatcher without default project preflight', async () => {
      const store = createSliceStore();
      const request = {
        teamName: 'builders',
        cwd: '/tmp/project-a',
        skipPermissions: false,
      };
      const dispatch = vi.fn().mockImplementation(async () => {
        expect(hoisted.getProjectContextView).not.toHaveBeenCalled();
        return { runId: 'run-1' };
      });

      await store.getState().launchTeam(request, dispatch);

      expect(dispatch).toHaveBeenCalledExactlyOnceWith(request);
      expect(hoisted.launchTeam).not.toHaveBeenCalled();
    });

    it('stages launch settings for the target team without replacing another selected team projection', async () => {
      const selectedSettings = {
        autoAllowAll: false,
        autoAllowFileEdits: true,
        autoAllowSafeBash: false,
        timeoutAction: 'wait' as const,
        timeoutSeconds: 30,
      };
      const store = createSliceStore();
      store.setState({
        selectedTeamName: 'alpha-team',
        toolApprovalSettings: selectedSettings,
        toolApprovalSettingsByTeam: { 'alpha-team': selectedSettings },
      });

      await store.getState().launchTeam({
        teamName: 'beta-team',
        cwd: '/tmp/project',
        skipPermissions: true,
      });

      expect(store.getState().toolApprovalSettings).toEqual(selectedSettings);
      expect(store.getState().toolApprovalSettingsByTeam['beta-team']).toEqual({
        autoAllowAll: true,
        autoAllowFileEdits: false,
        autoAllowSafeBash: false,
        timeoutAction: 'wait',
        timeoutSeconds: 30,
      });
    });
  });

  describe('provisioning run scoping', () => {
    it('restores valid launch params when another persisted entry is malformed', () => {
      window.localStorage.setItem('team:launchParams:broken-team', '{bad json');
      window.localStorage.setItem(
        'team:launchParams:my-team',
        JSON.stringify({
          providerId: 'codex',
          providerBackendId: 'codex-native',
          model: 'gpt-5.4',
          effort: 'medium',
          limitContext: true,
        })
      );

      const store = createSliceStore();

      expect(store.getState().launchParamsByTeam).toEqual({
        'my-team': {
          providerId: 'codex',
          providerBackendId: 'codex-native',
          model: 'gpt-5.4',
          effort: 'medium',
          limitContext: true,
        },
      });

      window.localStorage.removeItem('team:launchParams:broken-team');
      window.localStorage.removeItem('team:launchParams:my-team');
    });

    it('adopts canonical Host Create progress without writing legacy name settings', async () => {
      const store = createSliceStore();
      const teamName = 'host-team:TEST-create-handle';
      const runId = hostTeamRunId('TEST-create-handle', 'TEST-launch', 'TEST-roster');
      hoisted.createTeam.mockResolvedValue({ runId, teamName });
      hoisted.getProvisioningStatus.mockResolvedValue({
        runId,
        teamName,
        state: 'ready',
        message: 'TEST ready',
        startedAt: '2026-10-22T00:00:00.000Z',
        updatedAt: '2026-10-22T00:00:01.000Z',
      });

      const response = await store.getState().createTeam({
        teamName: 'TEST-draft-name',
        cwd: '/TEST-create-project',
        members: [],
        createdTeamReadiness: {
          preparationId: 'TEST-preparation',
          selectionSignature: '{}',
          draftDigest: 'TEST-digest',
          expiresAt: Date.now() + 60_000,
        },
      });

      expect(response).toEqual({ runId, teamName });
      expect(store.getState().fetchTeams).toHaveBeenCalled();
      expect(store.getState().currentProvisioningRunIdByTeam[teamName]).toBe(runId);
      expect(store.getState().provisioningRuns[runId]?.teamName).toBe(teamName);
      expect(store.getState().provisioningSnapshotByTeam['TEST-draft-name']).toBeUndefined();
      expect(store.getState().launchParamsByTeam['TEST-draft-name']).toBeUndefined();
      expect(store.getState().toolApprovalSettingsByTeam['TEST-draft-name']).toBeUndefined();
      expect(window.localStorage.getItem('team:launchParams:TEST-draft-name')).toBeNull();
    });

    it('persists providerBackendId into createTeam launch params', async () => {
      const store = createSliceStore();

      await store.getState().createTeam({
        teamName: 'my-team',
        cwd: '/tmp/project',
        members: [],
        providerId: 'codex',
        providerBackendId: 'codex-native',
        model: 'gpt-5.4',
        effort: 'medium',
      });

      expect(store.getState().launchParamsByTeam['my-team']).toEqual({
        providerId: 'codex',
        providerBackendId: 'codex-native',
        model: 'gpt-5.4',
        effort: 'medium',
        limitContext: false,
      });
    });

    it('persists providerBackendId into launchTeam launch params', async () => {
      const store = createSliceStore();

      await store.getState().launchTeam({
        teamName: 'my-team',
        cwd: '/tmp/project',
        providerId: 'codex',
        providerBackendId: 'codex-native',
        model: 'gpt-5.4',
        effort: 'medium',
      });

      expect(store.getState().launchParamsByTeam['my-team']).toEqual({
        providerId: 'codex',
        providerBackendId: 'codex-native',
        model: 'gpt-5.4',
        effort: 'medium',
        limitContext: false,
      });
    });

    it('stages changed launchTeam params before the launch IPC resolves', async () => {
      const store = createSliceStore();
      const launchRequest = createDeferredPromise<{ runId: string }>();
      hoisted.launchTeam.mockImplementationOnce(() => launchRequest.promise);
      store.setState({
        launchParamsByTeam: {
          'my-team': {
            providerId: 'codex',
            providerBackendId: 'codex-native',
            model: 'gpt-5.5',
            effort: 'medium',
            limitContext: false,
          },
        },
      });

      const launchPromise = store.getState().launchTeam({
        teamName: 'my-team',
        cwd: '/tmp/project',
        providerId: 'anthropic',
        model: 'sonnet',
        effort: 'low',
      });
      await Promise.resolve();

      expect(store.getState().launchParamsByTeam['my-team']).toEqual({
        providerId: 'anthropic',
        providerBackendId: undefined,
        model: 'sonnet',
        effort: 'low',
        limitContext: false,
      });

      launchRequest.resolve({ runId: 'run-2' });
      await launchPromise;

      expect(store.getState().launchParamsByTeam['my-team']).toEqual({
        providerId: 'anthropic',
        providerBackendId: undefined,
        model: 'sonnet',
        effort: 'low',
        limitContext: false,
      });
    });

    it('sanitizes stale providerBackendId before staging launchTeam params', async () => {
      const store = createSliceStore();
      const launchRequest = createDeferredPromise<{ runId: string }>();
      hoisted.launchTeam.mockImplementationOnce(() => launchRequest.promise);

      const launchPromise = store.getState().launchTeam({
        teamName: 'my-team',
        cwd: '/tmp/project',
        providerId: 'anthropic',
        providerBackendId: 'codex-native',
        model: 'haiku',
        effort: 'low',
      });
      await Promise.resolve();

      expect(store.getState().launchParamsByTeam['my-team']).toEqual({
        providerId: 'anthropic',
        providerBackendId: undefined,
        model: 'haiku',
        effort: 'low',
        limitContext: false,
      });

      launchRequest.resolve({ runId: 'run-2' });
      await launchPromise;

      expect(store.getState().launchParamsByTeam['my-team']).toEqual({
        providerId: 'anthropic',
        providerBackendId: undefined,
        model: 'haiku',
        effort: 'low',
        limitContext: false,
      });
    });

    it('does not stage a previous model when launchTeam changes provider without a model', async () => {
      const store = createSliceStore();
      const launchRequest = createDeferredPromise<{ runId: string }>();
      hoisted.launchTeam.mockImplementationOnce(() => launchRequest.promise);
      store.setState({
        launchParamsByTeam: {
          'my-team': {
            providerId: 'codex',
            providerBackendId: 'codex-native',
            model: 'gpt-5.5',
            effort: 'medium',
            limitContext: true,
          },
        },
      });

      const launchPromise = store.getState().launchTeam({
        teamName: 'my-team',
        cwd: '/tmp/project',
        providerId: 'anthropic',
      });
      await Promise.resolve();

      expect(store.getState().launchParamsByTeam['my-team']).toEqual({
        providerId: 'anthropic',
        providerBackendId: undefined,
        model: 'default',
        effort: undefined,
        limitContext: false,
      });

      launchRequest.resolve({ runId: 'run-2' });
      await launchPromise;
    });

    it('stages Default when launchTeam keeps the provider but explicitly clears the model', async () => {
      const store = createSliceStore();
      const launchRequest = createDeferredPromise<{ runId: string }>();
      hoisted.launchTeam.mockImplementationOnce(() => launchRequest.promise);
      store.setState({
        launchParamsByTeam: {
          'my-team': {
            providerId: 'codex',
            providerBackendId: 'codex-native',
            model: 'gpt-5.5',
            effort: 'medium',
            limitContext: false,
          },
        },
      });

      const launchPromise = store.getState().launchTeam({
        teamName: 'my-team',
        cwd: '/tmp/project',
        providerId: 'codex',
        providerBackendId: 'codex-native',
        model: undefined,
        effort: 'low',
      });
      await Promise.resolve();

      expect(store.getState().launchParamsByTeam['my-team']).toEqual({
        providerId: 'codex',
        providerBackendId: 'codex-native',
        model: 'default',
        effort: 'low',
        limitContext: false,
      });

      launchRequest.resolve({ runId: 'run-2' });
      await launchPromise;
    });

    it('keeps previous launch params while a metadata-only relaunch request is pending', async () => {
      const store = createSliceStore();
      const previousParams = {
        providerId: 'codex',
        providerBackendId: 'codex-native',
        model: 'gpt-5.5',
        effort: 'medium',
        limitContext: false,
      } satisfies TeamLaunchParams;
      store.setState({
        launchParamsByTeam: {
          'my-team': previousParams,
        },
      });
      const launchRequest = createDeferredPromise<{ runId: string }>();
      hoisted.launchTeam.mockImplementationOnce(() => launchRequest.promise);

      const launchPromise = store.getState().launchTeam({
        teamName: 'my-team',
        cwd: '/tmp/project',
      });
      await Promise.resolve();

      expect(store.getState().launchParamsByTeam['my-team']).toEqual(previousParams);

      launchRequest.resolve({ runId: 'run-2' });
      await launchPromise;

      expect(store.getState().launchParamsByTeam['my-team']).toEqual(previousParams);
    });

    it.each(['rejected', 'unconfirmed'] as const)(
      'rolls back staged launch state without claiming a confirmed run (%s)',
      async (outcome) => {
        const store = createSliceStore();
        const previousParams = {
          providerId: 'codex',
          providerBackendId: 'codex-native',
          model: 'gpt-5.5',
          effort: 'medium',
          limitContext: false,
        } satisfies TeamLaunchParams;
        store.setState({
          launchParamsByTeam: {
            'my-team': previousParams,
          },
        });
        const message =
          outcome === 'unconfirmed' ? TEAM_LAUNCH_UNCONFIRMED_MESSAGE : 'launch failed';
        if (outcome === 'unconfirmed')
          hoisted.launchTeam.mockResolvedValueOnce({
            runId: 'run-unconfirmed',
            launchStatus: 'unconfirmed',
          });
        else hoisted.launchTeam.mockRejectedValueOnce(new Error(message));

        await expect(
          store.getState().launchTeam({
            teamName: 'my-team',
            cwd: '/tmp/project',
            providerId: 'anthropic',
            model: 'sonnet',
            effort: 'low',
          })
        ).rejects.toThrow(message);

        expect(store.getState().launchParamsByTeam['my-team']).toEqual(previousParams);
        expect(store.getState().currentProvisioningRunIdByTeam['my-team']).toBeUndefined();
        expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBeUndefined();
        expect(store.getState().provisioningRuns['run-unconfirmed']).toBeUndefined();
        expect(store.getState().provisioningErrorByTeam['my-team']).toBe(message);
        expect(hoisted.launchTeam).toHaveBeenCalledTimes(1);
        expect(hoisted.getProvisioningStatus).not.toHaveBeenCalled();
      }
    );

    it('clears a real provisioning run promoted before launchTeam rejects', async () => {
      const store = createSliceStore();
      const launchRequest = createDeferredPromise<{ runId: string }>();
      hoisted.launchTeam.mockImplementationOnce(() => launchRequest.promise);

      const launchPromise = store.getState().launchTeam({
        teamName: 'my-team',
        cwd: '/tmp/project',
      });
      const rejection = expect(launchPromise).rejects.toThrow('MCP initialize timed out');
      await Promise.resolve();
      const startedAt = store.getState().provisioningStartedAtFloorByTeam['my-team']!;

      store.getState().onProvisioningProgress({
        runId: 'run-real',
        teamName: 'my-team',
        state: 'spawning',
        message: 'Preparing workspace trust',
        startedAt,
        updatedAt: startedAt,
      });
      expect(store.getState().currentProvisioningRunIdByTeam['my-team']).toBe('run-real');

      launchRequest.reject(new Error('MCP initialize timed out'));
      await rejection;

      expect(store.getState().currentProvisioningRunIdByTeam['my-team']).toBeUndefined();
      expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBeUndefined();
      expect(store.getState().provisioningRuns['run-real']).toBeUndefined();
      expect(store.getState().ignoredProvisioningRunIds['run-real']).toBe('my-team');
      expect(store.getState().ignoredRuntimeRunIds['run-real']).toBe('my-team');
      expect(store.getState().provisioningErrorByTeam['my-team']).toBe('MCP initialize timed out');

      store.getState().onProvisioningProgress({
        runId: 'run-late',
        teamName: 'my-team',
        state: 'spawning',
        message: 'Late progress from the failed launch',
        startedAt,
        updatedAt: startedAt,
      });
      expect(store.getState().provisioningRuns['run-late']).toBeUndefined();
      expect(store.getState().currentProvisioningRunIdByTeam['my-team']).toBeUndefined();
    });

    it('preserves a newer same-millisecond attempt when an older launch rejects', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-09-05T02:45:00.000Z'));
      const store = createSliceStore();
      const oldRequest = createDeferredPromise<{ runId: string }>();
      const newRequest = createDeferredPromise<{ runId: string }>();
      hoisted.launchTeam
        .mockImplementationOnce(() => oldRequest.promise)
        .mockImplementationOnce(() => newRequest.promise);

      const oldLaunch = store.getState().launchTeam({
        teamName: 'my-team',
        cwd: '/tmp/project',
      });
      const oldRejection = expect(oldLaunch).rejects.toThrow('Old launch failed');
      await Promise.resolve();
      const oldPendingRunId = store.getState().currentProvisioningRunIdByTeam['my-team'];
      const oldFloor = store.getState().provisioningStartedAtFloorByTeam['my-team'];

      const newLaunch = store.getState().launchTeam({
        teamName: 'my-team',
        cwd: '/tmp/project',
      });
      const newRejection = expect(newLaunch).rejects.toThrow('New launch cleanup');
      await Promise.resolve();
      const newPendingRunId = store.getState().currentProvisioningRunIdByTeam['my-team'];
      const newFloor = store.getState().provisioningStartedAtFloorByTeam['my-team']!;
      expect(newFloor).toBe(oldFloor);
      expect(newPendingRunId).not.toBe(oldPendingRunId);

      store.getState().onProvisioningProgress({
        runId: 'run-new',
        teamName: 'my-team',
        state: 'spawning',
        message: 'New launch is running',
        startedAt: newFloor,
        updatedAt: newFloor,
      });

      oldRequest.reject(new Error('Old launch failed'));
      await oldRejection;

      expect(store.getState().currentProvisioningRunIdByTeam['my-team']).toBe('run-new');
      expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBe('run-new');
      expect(store.getState().provisioningRuns['run-new']).toBeDefined();
      expect(store.getState().ignoredProvisioningRunIds['run-new']).toBeUndefined();
      expect(store.getState().provisioningErrorByTeam['my-team']).toBeUndefined();
      expect(store.getState().provisioningStartedAtFloorByTeam['my-team']).toBe(newFloor);

      newRequest.reject(new Error('New launch cleanup'));
      await newRejection;
      vi.useRealTimers();
    });

    it.each([
      ['createTeam', false],
      ['createTeam', true],
      ['launchTeam', false],
      ['launchTeam', true],
    ] as const)(
      '%s does not publish an older successful response (newer settled: %s)',
      async (operation, newerSettled) => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-09-05T02:45:00.000Z'));
        const store = createSliceStore();
        const oldResponse = createDeferredPromise<{ runId: string }>();
        const newResponse = createDeferredPromise<{ runId: string }>();
        hoisted[operation]
          .mockImplementationOnce(() => oldResponse.promise)
          .mockImplementationOnce(() => newResponse.promise);
        const request = {
          teamName: 'my-team',
          cwd: '/tmp/project',
          members: [],
          providerId: 'anthropic' as const,
        };

        const oldLaunch = store.getState()[operation]({ ...request, model: 'sonnet' });
        await Promise.resolve();
        const newLaunch = store.getState()[operation]({ ...request, model: 'haiku' });
        await Promise.resolve();
        expect(hoisted[operation]).toHaveBeenCalledTimes(2);
        const newFloor = store.getState().provisioningStartedAtFloorByTeam['my-team']!;
        hoisted.getProvisioningStatus.mockResolvedValue({
          runId: 'run-new',
          teamName: 'my-team',
          state: 'ready',
          message: 'Ready',
          startedAt: newFloor,
          updatedAt: newFloor,
        });

        if (newerSettled) {
          newResponse.resolve({ runId: 'run-new' });
          await newLaunch;
        }
        const before = store.getState();
        const statusCalls = hoisted.getProvisioningStatus.mock.calls.length;
        const storedParams = window.localStorage.getItem('team:launchParams:my-team');
        oldResponse.resolve({ runId: 'run-old' });
        expect(await oldLaunch).toEqual(
          operation === 'createTeam' ? { runId: 'run-old' } : 'run-old'
        );

        const after = store.getState();
        expect(after.currentProvisioningRunIdByTeam).toEqual(before.currentProvisioningRunIdByTeam);
        expect(after.currentRuntimeRunIdByTeam).toEqual(before.currentRuntimeRunIdByTeam);
        expect(after.provisioningRuns).toEqual(before.provisioningRuns);
        expect(after.launchParamsByTeam['my-team']?.model).toBe('haiku');
        expect(window.localStorage.getItem('team:launchParams:my-team')).toBe(storedParams);
        expect(hoisted.getProvisioningStatus).toHaveBeenCalledTimes(statusCalls);

        if (!newerSettled) {
          newResponse.resolve({ runId: 'run-new' });
          await newLaunch;
        }
        expect(store.getState().currentProvisioningRunIdByTeam['my-team']).toBe('run-new');
        expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBe('run-new');
      }
    );

    it.each(['createTeam', 'launchTeam'] as const)(
      '%s clears cleanup busy pending state and waits for an explicit retry',
      async (operation) => {
        vi.useFakeTimers();
        const store = createSliceStore();
        store.setState({ selectedTeamName: 'my-team', selectedTeamLoading: true });
        const response = createDeferredPromise<{ runId: string }>();
        const message =
          'OpenCode startup cleanup is still running. Wait for cleanup to finish, then retry starting the team.';
        hoisted[operation].mockImplementationOnce(() => response.promise);
        const request = { teamName: 'my-team', cwd: '/tmp/cleanup-store-fixture', members: [] };
        const attempt = store.getState()[operation](request);
        const rejection = expect(attempt).rejects.toMatchObject({
          name: 'IpcError',
          message,
        });
        const pendingRunId = store.getState().currentProvisioningRunIdByTeam['my-team'];
        expect(pendingRunId).toMatch(/^pending:/);
        // Admission has not emitted canonical progress; pending run state is enough.
        // Preload reconstructs a plain Error from the main IpcResult.
        response.reject(new Error(message));
        await rejection;
        // Logging may be disabled by the renderer logger; consume only the exact
        // diagnostic if emitted, leaving every other unexpected log visible.
        if (vi.mocked(console.error).mock.calls.length > 0) {
          expect(console.error).toHaveBeenCalledExactlyOnceWith(
            '[Renderer:unwrapIpc]',
            `[team:${operation === 'createTeam' ? 'create' : 'launch'}] ${message}`
          );
          vi.mocked(console.error).mockClear();
        }
        expect(store.getState().provisioningErrorByTeam['my-team']).toBe(message);
        expect(store.getState().currentProvisioningRunIdByTeam['my-team']).toBeUndefined();
        expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBeUndefined();
        expect(store.getState().provisioningRuns).toEqual({});
        expect(store.getState().provisioningSnapshotByTeam['my-team']).toBeUndefined();
        expect(store.getState().selectedTeamLoading).toBe(false);
        expect(store.getState().teamsLoading).toBe(false);
        expect(store.getState().launchParamsByTeam['my-team']).toBeUndefined();
        await vi.advanceTimersByTimeAsync(120_000);
        expect(hoisted[operation]).toHaveBeenCalledTimes(1);
        expect(
          hoisted.getProvisioningStatus.mock.calls.some(([runId]) => runId === pendingRunId)
        ).toBe(false);
        expect(
          hoisted[operation === 'createTeam' ? 'launchTeam' : 'createTeam']
        ).not.toHaveBeenCalled();

        // Admission has become available; changing the response alone must not retry.
        const retryResponse = {
          runId: 'retry-run',
          teamName: 'my-team',
          launchStatus: 'started' as const,
        };
        hoisted[operation].mockResolvedValue(retryResponse);
        await vi.advanceTimersByTimeAsync(120_000);
        expect(hoisted[operation]).toHaveBeenCalledTimes(1);
        hoisted.getProvisioningStatus.mockResolvedValue({
          runId: 'retry-run',
          teamName: 'my-team',
          state: 'ready',
          message: 'Ready',
          startedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        const retryResult = await store.getState()[operation](request);
        if (operation === 'createTeam') expect(retryResult).toEqual(retryResponse);
        else expect(retryResult).toBe(retryResponse.runId);
        expect(hoisted[operation]).toHaveBeenCalledTimes(2);
        expect(store.getState().provisioningErrorByTeam['my-team']).toBeUndefined();
        expect(store.getState().currentProvisioningRunIdByTeam['my-team']).toBe('retry-run');
      }
    );

    it('rolls back optimistic pending run on early createTeam failure', async () => {
      const store = createSliceStore();
      const createRequest = createDeferredPromise<{ runId: string }>();
      const previousParams = {
        providerId: 'codex',
        providerBackendId: 'codex-native',
        model: 'gpt-5.5',
        effort: 'medium',
        limitContext: false,
      } satisfies TeamLaunchParams;
      store.setState({
        launchParamsByTeam: {
          'my-team': previousParams,
        },
      });
      hoisted.createTeam.mockImplementationOnce(() => createRequest.promise);

      const createPromise = store.getState().createTeam({
        teamName: 'my-team',
        cwd: '/tmp/project',
        members: [],
        providerId: 'anthropic',
        model: 'sonnet',
        effort: 'low',
      });
      const rejection = expect(createPromise).rejects.toThrow('create failed');
      await Promise.resolve();
      const startedAt = store.getState().provisioningStartedAtFloorByTeam['my-team']!;
      expect(store.getState().provisioningSnapshotByTeam['my-team']).toBeDefined();

      store.getState().onProvisioningProgress({
        runId: 'create-run-real',
        teamName: 'my-team',
        state: 'spawning',
        message: 'Creating team',
        startedAt,
        updatedAt: startedAt,
      });
      createRequest.reject(new Error('create failed'));
      await rejection;

      expect(store.getState().currentProvisioningRunIdByTeam['my-team']).toBeUndefined();
      expect(Object.values(store.getState().provisioningRuns)).toHaveLength(0);
      expect(store.getState().provisioningSnapshotByTeam['my-team']).toBeUndefined();
      expect(store.getState().provisioningErrorByTeam['my-team']).toBe('create failed');
      expect(store.getState().launchParamsByTeam['my-team']).toEqual(previousParams);
    });

    it('hydrates visible non-selected graph tabs when config becomes ready', () => {
      const store = createSliceStore();
      store.setState({
        selectedTeamName: 'other-team',
        selectedTeamData: {
          teamName: 'other-team',
          config: { name: 'Other Team' },
          tasks: [],
          members: [],
          kanbanState: { teamName: 'other-team', reviewers: [], tasks: {} },
          processes: [],
        },
        paneLayout: createPaneLayout([
          { id: 'graph-1', type: 'graph', teamName: 'my-team', label: 'My Team' },
        ]),
        currentProvisioningRunIdByTeam: {
          'my-team': 'run-current',
        },
      });

      const refreshTeamDataSpy = vi.spyOn(store.getState(), 'refreshTeamData');
      const selectTeamSpy = vi.spyOn(store.getState(), 'selectTeam');

      store.getState().onProvisioningProgress({
        runId: 'run-current',
        teamName: 'my-team',
        state: 'assembling',
        configReady: true,
        message: 'Config written',
        startedAt: '2026-03-12T10:00:00.000Z',
        updatedAt: '2026-03-12T10:00:01.000Z',
      });

      expect(refreshTeamDataSpy).toHaveBeenCalledWith('my-team', { withDedup: true });
      expect(selectTeamSpy).not.toHaveBeenCalled();
    });

    it('refreshes visible non-selected graph tabs when the canonical run reaches ready', () => {
      const store = createSliceStore();
      store.setState({
        selectedTeamName: 'other-team',
        selectedTeamData: {
          teamName: 'other-team',
          config: { name: 'Other Team' },
          tasks: [],
          members: [],
          kanbanState: { teamName: 'other-team', reviewers: [], tasks: {} },
          processes: [],
        },
        paneLayout: createPaneLayout([
          { id: 'graph-1', type: 'graph', teamName: 'my-team', label: 'My Team' },
        ]),
        currentProvisioningRunIdByTeam: {
          'my-team': 'run-current',
        },
      });

      const refreshTeamDataSpy = vi.spyOn(store.getState(), 'refreshTeamData');
      const selectTeamSpy = vi.spyOn(store.getState(), 'selectTeam');

      store.getState().onProvisioningProgress({
        runId: 'run-current',
        teamName: 'my-team',
        state: 'ready',
        message: 'Ready',
        startedAt: '2026-03-12T10:00:00.000Z',
        updatedAt: '2026-03-12T10:00:02.000Z',
      });

      expect(refreshTeamDataSpy).toHaveBeenCalledWith('my-team', { withDedup: true });
      expect(selectTeamSpy).not.toHaveBeenCalled();
    });

    it('keeps the current run pinned when stale progress from another run arrives', () => {
      const store = createSliceStore();
      const startedAt = '2026-03-12T10:00:00.000Z';

      store.getState().onProvisioningProgress({
        runId: 'run-current',
        teamName: 'my-team',
        state: 'spawning',
        message: 'Current run',
        startedAt,
        updatedAt: startedAt,
      });

      store.getState().onProvisioningProgress({
        runId: 'run-stale',
        teamName: 'my-team',
        state: 'failed',
        message: 'Stale failure',
        error: 'stale',
        startedAt: '2026-03-12T10:00:01.000Z',
        updatedAt: '2026-03-12T10:00:01.000Z',
      });

      expect(store.getState().currentProvisioningRunIdByTeam['my-team']).toBe('run-current');
      expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBe('run-current');
      expect(store.getState().provisioningErrorByTeam['my-team']).toBeUndefined();
      expect(store.getState().provisioningRuns['run-stale']).toBeUndefined();
    });

    it('ignores provisioning heartbeat updates when only updatedAt changes', () => {
      const store = createSliceStore();
      const baseProgress = {
        runId: 'run-current',
        teamName: 'my-team',
        state: 'spawning' as const,
        message: 'Waiting for model response',
        startedAt: '2026-03-12T10:00:00.000Z',
        updatedAt: '2026-03-12T10:00:00.000Z',
        pid: 1234,
        assistantOutput: 'partial output',
        warnings: ['slow response'],
        launchDiagnostics: [
          {
            id: 'diag-1',
            severity: 'warning' as const,
            code: 'runtime_process_candidate' as const,
            label: 'Runtime candidate',
            observedAt: '2026-03-12T10:00:00.000Z',
          },
        ],
      };

      store.getState().onProvisioningProgress(baseProgress);
      const firstRuns = store.getState().provisioningRuns;
      const firstProgress = firstRuns['run-current'];

      store.getState().onProvisioningProgress({
        ...baseProgress,
        updatedAt: '2026-03-12T10:00:01.000Z',
      });

      expect(store.getState().provisioningRuns).toBe(firstRuns);
      expect(store.getState().provisioningRuns['run-current']).toBe(firstProgress);

      store.getState().onProvisioningProgress({
        ...baseProgress,
        updatedAt: '2026-03-12T10:00:02.000Z',
        assistantOutput: 'partial output\\nnext chunk',
      });

      expect(store.getState().provisioningRuns).not.toBe(firstRuns);
      expect(store.getState().provisioningRuns['run-current']?.assistantOutput).toContain(
        'next chunk'
      );
    });

    it('promotes a pending run to a real run without throwing', () => {
      const store = createSliceStore();
      store.setState({
        provisioningRuns: {
          'pending:my-team:1': {
            runId: 'pending:my-team:1',
            teamName: 'my-team',
            state: 'spawning',
            message: 'Launching',
            startedAt: '2026-03-12T10:00:00.000Z',
            updatedAt: '2026-03-12T10:00:00.000Z',
          },
        },
        currentProvisioningRunIdByTeam: {
          'my-team': 'pending:my-team:1',
        },
      });

      expect(() =>
        store.getState().onProvisioningProgress({
          runId: 'run-real',
          teamName: 'my-team',
          state: 'assembling',
          message: 'Real run',
          startedAt: '2026-03-12T10:00:01.000Z',
          updatedAt: '2026-03-12T10:00:01.000Z',
        })
      ).not.toThrow();

      expect(store.getState().currentProvisioningRunIdByTeam['my-team']).toBe('run-real');
      expect(store.getState().provisioningRuns['pending:my-team:1']).toBeUndefined();
      expect(store.getState().provisioningRuns['run-real']).toEqual(
        expect.objectContaining({
          runId: 'run-real',
          state: 'assembling',
        })
      );
    });

    it('clears orphaned runs when polling reports Unknown runId', () => {
      const store = createSliceStore();
      store.setState({
        provisioningRuns: {
          'pending:my-team:1': {
            runId: 'pending:my-team:1',
            teamName: 'my-team',
            state: 'spawning',
            message: 'Launching',
            startedAt: '2026-03-12T10:00:00.000Z',
            updatedAt: '2026-03-12T10:00:00.000Z',
          },
        },
        currentProvisioningRunIdByTeam: {
          'my-team': 'pending:my-team:1',
        },
        currentRuntimeRunIdByTeam: {
          'my-team': 'pending:my-team:1',
        },
        memberSpawnStatusesByTeam: {
          'my-team': {
            alice: createMemberSpawnStatus({
              status: 'spawning',
              launchState: 'starting',
              runtimeAlive: false,
              bootstrapConfirmed: false,
            }),
          },
        },
      });

      store.getState().clearMissingProvisioningRun('pending:my-team:1');

      expect(store.getState().provisioningRuns['pending:my-team:1']).toBeUndefined();
      expect(store.getState().currentProvisioningRunIdByTeam['my-team']).toBeUndefined();
      expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBeUndefined();
      expect(store.getState().memberSpawnStatusesByTeam['my-team']).toBeUndefined();
      expect(store.getState().ignoredProvisioningRunIds['pending:my-team:1']).toBe('my-team');
      expect(store.getState().ignoredRuntimeRunIds['pending:my-team:1']).toBe('my-team');
    });

    it('does not resurrect a cleared missing run when late progress arrives', () => {
      const store = createSliceStore();
      store.setState({
        provisioningRuns: {
          'pending:my-team:1': {
            runId: 'pending:my-team:1',
            teamName: 'my-team',
            state: 'spawning',
            message: 'Launching',
            startedAt: '2026-03-12T10:00:00.000Z',
            updatedAt: '2026-03-12T10:00:00.000Z',
          },
        },
        currentProvisioningRunIdByTeam: {
          'my-team': 'pending:my-team:1',
        },
      });

      store.getState().clearMissingProvisioningRun('pending:my-team:1');
      store.getState().onProvisioningProgress({
        runId: 'pending:my-team:1',
        teamName: 'my-team',
        state: 'assembling',
        message: 'Late zombie progress',
        startedAt: '2026-03-12T10:00:00.000Z',
        updatedAt: '2026-03-12T10:00:02.000Z',
      });

      expect(store.getState().provisioningRuns['pending:my-team:1']).toBeUndefined();
      expect(store.getState().currentProvisioningRunIdByTeam['my-team']).toBeUndefined();
    });

    it('keeps runtime run id separate from provisioning run id when fetching spawn statuses', async () => {
      const store = createSliceStore();
      store.setState({
        currentProvisioningRunIdByTeam: {
          'my-team': 'provisioning-run',
        },
      });
      hoisted.getMemberSpawnStatuses.mockResolvedValue({
        runId: 'runtime-run',
        statuses: {
          alice: { status: 'spawning', updatedAt: '2026-03-12T10:00:00.000Z' },
        },
      });

      await store.getState().fetchMemberSpawnStatuses('my-team');

      expect(store.getState().currentProvisioningRunIdByTeam['my-team']).toBe('provisioning-run');
      expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBe('runtime-run');
      expect(store.getState().memberSpawnStatusesByTeam['my-team']).toEqual({
        alice: { status: 'spawning', updatedAt: '2026-03-12T10:00:00.000Z' },
      });
    });

    it('suppresses renderer rewrites when only lastHeartbeatAt changes', async () => {
      const store = createSliceStore();
      const previousSnapshot = createMemberSpawnSnapshot();
      const previousStatuses = previousSnapshot.statuses;

      store.setState({
        currentRuntimeRunIdByTeam: {
          'my-team': 'runtime-run',
        },
        memberSpawnStatusesByTeam: {
          'my-team': previousStatuses,
        },
        memberSpawnSnapshotsByTeam: {
          'my-team': previousSnapshot,
        },
      });

      hoisted.getMemberSpawnStatuses.mockResolvedValue(
        createMemberSpawnSnapshot({
          statuses: {
            alice: createMemberSpawnStatus({
              lastHeartbeatAt: '2026-03-12T10:00:09.000Z',
            }),
          },
        })
      );

      await store.getState().fetchMemberSpawnStatuses('my-team');

      expect(store.getState().memberSpawnStatusesByTeam['my-team']).toBe(previousStatuses);
      expect(store.getState().memberSpawnSnapshotsByTeam['my-team']).toBe(previousSnapshot);
    });

    it('suppresses renderer rewrites when only firstSpawnAcceptedAt changes', async () => {
      const store = createSliceStore();
      const previousSnapshot = createMemberSpawnSnapshot();
      const previousStatuses = previousSnapshot.statuses;

      store.setState({
        currentRuntimeRunIdByTeam: {
          'my-team': 'runtime-run',
        },
        memberSpawnStatusesByTeam: {
          'my-team': previousStatuses,
        },
        memberSpawnSnapshotsByTeam: {
          'my-team': previousSnapshot,
        },
      });

      hoisted.getMemberSpawnStatuses.mockResolvedValue(
        createMemberSpawnSnapshot({
          statuses: {
            alice: createMemberSpawnStatus({
              firstSpawnAcceptedAt: '2026-03-12T09:59:35.000Z',
            }),
          },
        })
      );

      await store.getState().fetchMemberSpawnStatuses('my-team');

      expect(store.getState().memberSpawnStatusesByTeam['my-team']).toBe(previousStatuses);
      expect(store.getState().memberSpawnSnapshotsByTeam['my-team']).toBe(previousSnapshot);
    });

    it('suppresses renderer rewrites when only updatedAt changes', async () => {
      const store = createSliceStore();
      const previousSnapshot = createMemberSpawnSnapshot();
      const previousStatuses = previousSnapshot.statuses;

      store.setState({
        currentRuntimeRunIdByTeam: {
          'my-team': 'runtime-run',
        },
        memberSpawnStatusesByTeam: {
          'my-team': previousStatuses,
        },
        memberSpawnSnapshotsByTeam: {
          'my-team': previousSnapshot,
        },
      });

      hoisted.getMemberSpawnStatuses.mockResolvedValue(
        createMemberSpawnSnapshot({
          updatedAt: '2026-03-12T10:00:11.000Z',
          statuses: {
            alice: createMemberSpawnStatus({
              updatedAt: '2026-03-12T10:00:11.000Z',
            }),
          },
        })
      );

      await store.getState().fetchMemberSpawnStatuses('my-team');

      expect(store.getState().memberSpawnStatusesByTeam['my-team']).toBe(previousStatuses);
      expect(store.getState().memberSpawnSnapshotsByTeam['my-team']).toBe(previousSnapshot);
    });

    it('rewrites renderer state when runtimeAlive changes', async () => {
      const store = createSliceStore();
      const previousSnapshot = createMemberSpawnSnapshot({
        statuses: {
          alice: createMemberSpawnStatus({
            launchState: 'runtime_pending_bootstrap',
            livenessSource: 'process',
            bootstrapConfirmed: false,
          }),
        },
        teamLaunchState: 'partial_pending',
        summary: {
          confirmedCount: 0,
          pendingCount: 1,
          failedCount: 0,
          runtimeAlivePendingCount: 1,
        },
      });
      const previousStatuses = previousSnapshot.statuses;

      store.setState({
        currentRuntimeRunIdByTeam: {
          'my-team': 'runtime-run',
        },
        memberSpawnStatusesByTeam: {
          'my-team': previousStatuses,
        },
        memberSpawnSnapshotsByTeam: {
          'my-team': previousSnapshot,
        },
      });

      const nextSnapshot = createMemberSpawnSnapshot();
      hoisted.getMemberSpawnStatuses.mockResolvedValue(nextSnapshot);

      await store.getState().fetchMemberSpawnStatuses('my-team');

      expect(store.getState().memberSpawnStatusesByTeam['my-team']).not.toBe(previousStatuses);
      expect(store.getState().memberSpawnStatusesByTeam['my-team']).toEqual(nextSnapshot.statuses);
      expect(store.getState().memberSpawnSnapshotsByTeam['my-team']).toEqual(nextSnapshot);
    });

    it('rewrites renderer state when error semantics change', async () => {
      const store = createSliceStore();
      const previousSnapshot = createMemberSpawnSnapshot({
        statuses: {
          alice: createMemberSpawnStatus({
            status: 'waiting',
            launchState: 'runtime_pending_bootstrap',
            runtimeAlive: false,
            livenessSource: undefined,
            bootstrapConfirmed: false,
          }),
        },
        teamLaunchState: 'partial_pending',
        summary: {
          confirmedCount: 0,
          pendingCount: 1,
          failedCount: 0,
          runtimeAlivePendingCount: 0,
        },
      });
      const previousStatuses = previousSnapshot.statuses;

      store.setState({
        currentRuntimeRunIdByTeam: {
          'my-team': 'runtime-run',
        },
        memberSpawnStatusesByTeam: {
          'my-team': previousStatuses,
        },
        memberSpawnSnapshotsByTeam: {
          'my-team': previousSnapshot,
        },
      });

      const nextSnapshot = createMemberSpawnSnapshot({
        teamLaunchState: 'partial_failure',
        summary: {
          confirmedCount: 0,
          pendingCount: 0,
          failedCount: 1,
          runtimeAlivePendingCount: 0,
        },
        statuses: {
          alice: createMemberSpawnStatus({
            status: 'error',
            launchState: 'failed_to_start',
            error: 'bootstrap failed',
            runtimeAlive: false,
            livenessSource: undefined,
            bootstrapConfirmed: false,
            hardFailure: true,
          }),
        },
      });
      hoisted.getMemberSpawnStatuses.mockResolvedValue(nextSnapshot);

      await store.getState().fetchMemberSpawnStatuses('my-team');

      expect(store.getState().memberSpawnStatusesByTeam['my-team']).not.toBe(previousStatuses);
      expect(store.getState().memberSpawnStatusesByTeam['my-team']).toEqual(nextSnapshot.statuses);
      expect(store.getState().memberSpawnSnapshotsByTeam['my-team']).toEqual(nextSnapshot);
    });

    it('rewrites renderer state when only hard failure reason changes', async () => {
      const store = createSliceStore();
      const previousSnapshot = createMemberSpawnSnapshot({
        teamLaunchState: 'partial_failure',
        summary: {
          confirmedCount: 0,
          pendingCount: 0,
          failedCount: 1,
          runtimeAlivePendingCount: 0,
        },
        statuses: {
          alice: createMemberSpawnStatus({
            status: 'error',
            launchState: 'failed_to_start',
            runtimeAlive: false,
            livenessSource: undefined,
            bootstrapConfirmed: false,
            hardFailure: true,
            hardFailureReason: 'initial failure',
          }),
        },
      });
      const previousStatuses = previousSnapshot.statuses;

      store.setState({
        currentRuntimeRunIdByTeam: {
          'my-team': 'runtime-run',
        },
        memberSpawnStatusesByTeam: {
          'my-team': previousStatuses,
        },
        memberSpawnSnapshotsByTeam: {
          'my-team': previousSnapshot,
        },
      });

      const nextSnapshot = createMemberSpawnSnapshot({
        teamLaunchState: 'partial_failure',
        summary: {
          confirmedCount: 0,
          pendingCount: 0,
          failedCount: 1,
          runtimeAlivePendingCount: 0,
        },
        statuses: {
          alice: createMemberSpawnStatus({
            status: 'error',
            launchState: 'failed_to_start',
            runtimeAlive: false,
            livenessSource: undefined,
            bootstrapConfirmed: false,
            hardFailure: true,
            hardFailureReason: 'resolved runtime reported missing auth',
          }),
        },
      });
      hoisted.getMemberSpawnStatuses.mockResolvedValue(nextSnapshot);

      await store.getState().fetchMemberSpawnStatuses('my-team');

      expect(store.getState().memberSpawnStatusesByTeam['my-team']).not.toBe(previousStatuses);
      expect(store.getState().memberSpawnStatusesByTeam['my-team']).toEqual(nextSnapshot.statuses);
      expect(store.getState().memberSpawnSnapshotsByTeam['my-team']).toEqual(nextSnapshot);
    });

    it('rewrites renderer state when top-level launch summary changes', async () => {
      const store = createSliceStore();
      const previousSnapshot = createMemberSpawnSnapshot({
        teamLaunchState: 'partial_pending',
        summary: {
          confirmedCount: 0,
          pendingCount: 1,
          failedCount: 0,
          runtimeAlivePendingCount: 1,
        },
        statuses: {
          alice: createMemberSpawnStatus({
            launchState: 'runtime_pending_bootstrap',
            livenessSource: 'process',
            bootstrapConfirmed: false,
          }),
        },
      });
      const previousStatuses = previousSnapshot.statuses;

      store.setState({
        currentRuntimeRunIdByTeam: {
          'my-team': 'runtime-run',
        },
        memberSpawnStatusesByTeam: {
          'my-team': previousStatuses,
        },
        memberSpawnSnapshotsByTeam: {
          'my-team': previousSnapshot,
        },
      });

      const nextSnapshot = createMemberSpawnSnapshot({
        teamLaunchState: 'clean_success',
        summary: {
          confirmedCount: 1,
          pendingCount: 0,
          failedCount: 0,
          runtimeAlivePendingCount: 0,
        },
      });
      hoisted.getMemberSpawnStatuses.mockResolvedValue(nextSnapshot);

      await store.getState().fetchMemberSpawnStatuses('my-team');

      expect(store.getState().memberSpawnStatusesByTeam['my-team']).not.toBe(previousStatuses);
      expect(store.getState().memberSpawnSnapshotsByTeam['my-team']).toEqual(nextSnapshot);
    });

    it('preserves spawn snapshot references while still updating bookkeeping on suppressed snapshots', async () => {
      const store = createSliceStore();
      const previousSnapshot = createMemberSpawnSnapshot();
      const previousStatuses = previousSnapshot.statuses;

      store.setState({
        ignoredRuntimeRunIds: {
          'runtime-old': 'my-team',
        },
        memberSpawnStatusesByTeam: {
          'my-team': previousStatuses,
        },
        memberSpawnSnapshotsByTeam: {
          'my-team': previousSnapshot,
        },
      });

      hoisted.getMemberSpawnStatuses.mockResolvedValue(
        createMemberSpawnSnapshot({
          statuses: {
            alice: createMemberSpawnStatus({
              lastHeartbeatAt: '2026-03-12T10:00:09.000Z',
            }),
          },
        })
      );

      await store.getState().fetchMemberSpawnStatuses('my-team');

      expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBe('runtime-run');
      expect(store.getState().ignoredRuntimeRunIds['runtime-old']).toBe('my-team');
      expect(store.getState().memberSpawnStatusesByTeam['my-team']).toBe(previousStatuses);
      expect(store.getState().memberSpawnSnapshotsByTeam['my-team']).toBe(previousSnapshot);
    });

    it('does not suppress spawn snapshots when pending permission request ids change', async () => {
      const store = createSliceStore();
      const previousSnapshot = createMemberSpawnSnapshot({
        teamLaunchState: 'partial_pending',
        launchPhase: 'active',
        summary: {
          confirmedCount: 0,
          pendingCount: 1,
          failedCount: 0,
          runtimeAlivePendingCount: 0,
        },
        statuses: {
          alice: createMemberSpawnStatus({
            status: 'waiting',
            launchState: 'runtime_pending_bootstrap',
            runtimeAlive: false,
            livenessSource: undefined,
            bootstrapConfirmed: false,
            firstSpawnAcceptedAt: '2026-03-12T09:59:30.000Z',
            lastHeartbeatAt: undefined,
          }),
        },
      });

      store.setState({
        memberSpawnStatusesByTeam: {
          'my-team': previousSnapshot.statuses,
        },
        memberSpawnSnapshotsByTeam: {
          'my-team': previousSnapshot,
        },
      });

      const nextSnapshot = createMemberSpawnSnapshot({
        teamLaunchState: 'partial_pending',
        launchPhase: 'active',
        summary: {
          confirmedCount: 0,
          pendingCount: 1,
          failedCount: 0,
          runtimeAlivePendingCount: 0,
        },
        statuses: {
          alice: createMemberSpawnStatus({
            status: 'waiting',
            launchState: 'runtime_pending_bootstrap',
            runtimeAlive: false,
            livenessSource: undefined,
            bootstrapConfirmed: false,
            firstSpawnAcceptedAt: '2026-03-12T09:59:30.000Z',
            lastHeartbeatAt: undefined,
            pendingPermissionRequestIds: ['perm-1'],
          }),
        },
      });
      hoisted.getMemberSpawnStatuses.mockResolvedValue(nextSnapshot);

      await store.getState().fetchMemberSpawnStatuses('my-team');

      expect(store.getState().memberSpawnSnapshotsByTeam['my-team']).not.toBe(previousSnapshot);
      expect(store.getState().memberSpawnStatusesByTeam['my-team']).not.toBe(
        previousSnapshot.statuses
      );
      expect(
        store.getState().memberSpawnStatusesByTeam['my-team']?.alice?.pendingPermissionRequestIds
      ).toEqual(['perm-1']);
    });

    it('ignores stale spawn-status fetches after runtime already went offline', async () => {
      const store = createSliceStore();
      store.setState({
        currentProvisioningRunIdByTeam: {
          'my-team': 'provisioning-run',
        },
        leadActivityByTeam: {
          'my-team': 'offline',
        },
      });
      hoisted.getMemberSpawnStatuses.mockResolvedValue({
        runId: 'old-runtime-run',
        statuses: {
          alice: { status: 'spawning', updatedAt: '2026-03-12T10:00:00.000Z' },
        },
      });

      await store.getState().fetchMemberSpawnStatuses('my-team');

      expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBeUndefined();
      expect(store.getState().memberSpawnStatusesByTeam['my-team']).toBeUndefined();
    });

    it('tombstones the previous runtime run and clears tool layers before creating a new run', async () => {
      const store = createSliceStore();
      store.setState({
        currentRuntimeRunIdByTeam: {
          'my-team': 'runtime-old',
        },
        activeToolsByTeam: {
          'my-team': {
            'team-lead': {
              'tool-a': {
                memberName: 'team-lead',
                toolUseId: 'tool-a',
                toolName: 'Read',
                startedAt: '2026-03-12T10:00:00.000Z',
                state: 'running',
                source: 'runtime',
              },
            },
          },
        },
        finishedVisibleByTeam: {
          'my-team': {
            'team-lead': {
              'tool-b': {
                memberName: 'team-lead',
                toolUseId: 'tool-b',
                toolName: 'Bash',
                startedAt: '2026-03-12T10:00:01.000Z',
                finishedAt: '2026-03-12T10:00:02.000Z',
                state: 'complete',
                source: 'runtime',
              },
            },
          },
        },
        toolHistoryByTeam: {
          'my-team': {
            'team-lead': [
              {
                memberName: 'team-lead',
                toolUseId: 'tool-b',
                toolName: 'Bash',
                startedAt: '2026-03-12T10:00:01.000Z',
                finishedAt: '2026-03-12T10:00:02.000Z',
                state: 'complete',
                source: 'runtime',
              },
            ],
          },
        },
      });

      await store.getState().createTeam({
        teamName: 'my-team',
        cwd: '/tmp/project',
        members: [],
      });

      expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBe('run-1');
      expect(store.getState().ignoredRuntimeRunIds['runtime-old']).toBe('my-team');
      expect(store.getState().activeToolsByTeam['my-team']).toBeUndefined();
      expect(store.getState().finishedVisibleByTeam['my-team']).toBeUndefined();
      expect(store.getState().toolHistoryByTeam['my-team']).toBeUndefined();
    });

    it('keeps tombstoned runtime ids ignored during createTeam startup before the new run is pinned', async () => {
      const store = createSliceStore();
      const createDeferred = createDeferredPromise<{ runId: string }>();
      hoisted.createTeam.mockImplementation(() => createDeferred.promise);
      store.setState({
        currentRuntimeRunIdByTeam: {
          'my-team': 'runtime-live',
        },
        ignoredRuntimeRunIds: {
          'runtime-old': 'my-team',
        },
      });

      const createPromise = store.getState().createTeam({
        teamName: 'my-team',
        cwd: '/tmp/project',
        members: [],
      });

      await Promise.resolve();

      expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBeUndefined();
      expect(store.getState().ignoredRuntimeRunIds['runtime-old']).toBe('my-team');
      expect(store.getState().ignoredRuntimeRunIds['runtime-live']).toBe('my-team');

      hoisted.getMemberSpawnStatuses.mockResolvedValue(
        createMemberSpawnSnapshot({
          runId: 'runtime-old',
        })
      );

      await store.getState().fetchMemberSpawnStatuses('my-team');

      expect(store.getState().memberSpawnStatusesByTeam['my-team']).toBeUndefined();
      expect(store.getState().memberSpawnSnapshotsByTeam['my-team']).toBeUndefined();

      createDeferred.resolve({ runId: 'run-1' });
      await createPromise;
    });

    it('keeps older tombstoned runtime ids after canonical provisioning progress arrives', () => {
      const store = createSliceStore();
      store.setState({
        ignoredRuntimeRunIds: {
          'runtime-old': 'my-team',
        },
      });

      store.getState().onProvisioningProgress({
        runId: 'run-current',
        teamName: 'my-team',
        state: 'assembling',
        message: 'Current run',
        startedAt: '2026-03-12T10:00:00.000Z',
        updatedAt: '2026-03-12T10:00:01.000Z',
      });

      expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBe('run-current');
      expect(store.getState().ignoredRuntimeRunIds['runtime-old']).toBe('my-team');
    });

    it('ignores tombstoned runtime spawn-status snapshots', async () => {
      const store = createSliceStore();
      store.setState({
        ignoredRuntimeRunIds: {
          'runtime-old': 'my-team',
        },
      });
      hoisted.getMemberSpawnStatuses.mockResolvedValue({
        runId: 'runtime-old',
        statuses: {
          alice: { status: 'spawning', updatedAt: '2026-03-12T10:00:00.000Z' },
        },
      });

      await store.getState().fetchMemberSpawnStatuses('my-team');

      expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBeUndefined();
      expect(store.getState().memberSpawnStatusesByTeam['my-team']).toBeUndefined();
    });

    it('retargets spawn snapshots onto a live successor after the pinned run is stopped', async () => {
      const store = createSliceStore();
      store.setState({
        currentProvisioningRunIdByTeam: {
          'my-team': 'run-old',
        },
        currentRuntimeRunIdByTeam: {
          'my-team': 'run-old',
        },
        leadActivityByTeam: {
          'my-team': 'offline',
        },
        provisioningRuns: {
          'run-old': {
            runId: 'run-old',
            teamName: 'my-team',
            state: 'ready',
            message: 'Finishing launch',
            startedAt: '2026-03-12T10:00:00.000Z',
            updatedAt: '2026-03-12T10:00:02.000Z',
          },
        },
        memberSpawnStatusesByTeam: {
          'my-team': {
            alice: createMemberSpawnStatus({
              status: 'offline',
              launchState: 'confirmed_alive',
              runtimeAlive: false,
              bootstrapConfirmed: true,
            }),
          },
        },
      });
      hoisted.getMemberSpawnStatuses.mockResolvedValue(
        createMemberSpawnSnapshot({
          runId: 'run-new',
          statuses: {
            alice: createMemberSpawnStatus({
              status: 'online',
              updatedAt: '2026-03-12T10:01:00.000Z',
            }),
          },
        })
      );
      hoisted.getProvisioningStatus.mockResolvedValue({
        runId: 'run-new',
        teamName: 'my-team',
        state: 'assembling',
        message: 'Members joining',
        startedAt: '2026-03-12T10:01:00.000Z',
        updatedAt: '2026-03-12T10:01:00.000Z',
      });

      await store.getState().fetchMemberSpawnStatuses('my-team');
      await flushMicrotasks();

      expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBe('run-new');
      expect(store.getState().memberSpawnStatusesByTeam['my-team']?.alice?.status).toBe('online');
      expect(store.getState().currentProvisioningRunIdByTeam['my-team']).toBe('run-new');
      expect(store.getState().provisioningRuns['run-new']?.state).toBe('assembling');
    });

    describe('run identity recovery regressions', () => {
      const startedAt = '2026-03-12T10:00:00.000Z';
      const old = {
        runId: 'project-r1',
        teamName: 'builders',
        state: 'failed' as const,
        message: 'Old project failure',
        error: 'Old project failure',
        startedAt,
        updatedAt: startedAt,
      };

      it.each(['different-context', 'same-context-after-switch'] as const)(
        'returns a delayed status without applying it in a %s',
        async (contextChange) => {
          const store = createSliceStore();
          const pending = createDeferredPromise<typeof old>();
          const onProgress = vi.fn(store.getState().onProvisioningProgress);
          store.setState({ onProvisioningProgress: onProgress });
          hoisted.getProvisioningStatus.mockReturnValueOnce(pending.promise);

          const request = store.getState().getProvisioningStatus(old.runId);
          store.setState({ activeContextId: 'remote' });
          if (contextChange === 'same-context-after-switch') {
            invalidateContextScopedRequestEpoch();
            store.setState({ activeContextId: 'local' });
          }
          const current = {
            ...old,
            message: 'Current context failure',
            error: 'Current context failure',
          };
          const runtime = createRuntimeSnapshot({ teamName: 'ptc-a', runId: current.runId });
          store.setState({
            provisioningRuns: { [current.runId]: current },
            currentProvisioningRunIdByTeam: { builders: current.runId, 'ptc-a': current.runId },
            currentRuntimeRunIdByTeam: { builders: current.runId, 'ptc-a': current.runId },
            provisioningErrorByTeam: { builders: current.error, 'ptc-a': current.error },
            teamAgentRuntimeByTeam: { 'ptc-a': runtime },
          });

          pending.resolve(old);

          await expect(request).resolves.toBe(old);
          expect(onProgress).not.toHaveBeenCalled();
          for (const owner of ['builders', 'ptc-a']) {
            expect(getCurrentProvisioningProgressForTeam(store.getState(), owner)).toBe(current);
            expect(store.getState().provisioningErrorByTeam[owner]).toBe(current.error);
            expect(store.getState().currentRuntimeRunIdByTeam[owner]).toBe(current.runId);
          }
          expect(store.getState().teamAgentRuntimeByTeam['ptc-a']).toBe(runtime);
        }
      );

      it.each(['fetchTeamAgentRuntime', 'fetchMemberSpawnStatuses'] as const)(
        'keeps the new context intact when adopted status from %s rejects with Unknown runId',
        async (refresh) => {
          const store = createSliceStore();
          const status = createDeferredPromise<typeof old>();
          const successorId = 'project-r2';
          const cleanup = vi.fn(store.getState().clearMissingProvisioningRun);
          store.setState({
            clearMissingProvisioningRun: cleanup,
            provisioningRuns: { [old.runId]: old },
            currentProvisioningRunIdByTeam: { builders: old.runId, 'ptc-a': old.runId },
            currentRuntimeRunIdByTeam: { builders: old.runId, 'ptc-a': old.runId },
            memberSpawnStatusesByTeam: {
              'ptc-a': { alice: createMemberSpawnStatus({ status: 'error', runtimeAlive: false }) },
            },
          });
          hoisted.getProvisioningStatus.mockReturnValueOnce(status.promise);
          hoisted.getTeamAgentRuntime.mockResolvedValue(
            createRuntimeSnapshot({ teamName: 'ptc-a', runId: successorId })
          );
          hoisted.getMemberSpawnStatuses.mockResolvedValue(
            createMemberSpawnSnapshot({ runId: successorId })
          );

          await store.getState()[refresh]('ptc-a');
          expect(hoisted.getProvisioningStatus).toHaveBeenCalledExactlyOnceWith(successorId);
          store.setState({ activeContextId: 'remote' });
          invalidateContextScopedRequestEpoch();
          const current = { ...old, runId: successorId, error: 'Current context failure' };
          const runtime = createRuntimeSnapshot({ teamName: 'ptc-a', runId: successorId });
          const spawn = createMemberSpawnSnapshot({ runId: successorId });
          store.setState({
            activeContextId: 'local',
            provisioningRuns: { [successorId]: current },
            currentProvisioningRunIdByTeam: { builders: successorId, 'ptc-a': successorId },
            currentRuntimeRunIdByTeam: { builders: successorId, 'ptc-a': successorId },
            provisioningErrorByTeam: { builders: current.error, 'ptc-a': current.error },
            memberSpawnStatusesByTeam: { 'ptc-a': spawn.statuses },
            memberSpawnSnapshotsByTeam: { 'ptc-a': spawn },
            teamAgentRuntimeByTeam: { 'ptc-a': runtime },
            ignoredProvisioningRunIds: {},
            ignoredRuntimeRunIds: {},
          });

          status.reject(new Error(`Unknown runId: ${successorId}`));
          await flushMicrotasks();

          expect(cleanup).not.toHaveBeenCalled();
          for (const owner of ['builders', 'ptc-a']) {
            expect(getCurrentProvisioningProgressForTeam(store.getState(), owner)).toBe(current);
            expect(store.getState().provisioningErrorByTeam[owner]).toBe(current.error);
            expect(store.getState().currentRuntimeRunIdByTeam[owner]).toBe(successorId);
          }
          expect(store.getState().memberSpawnStatusesByTeam['ptc-a']).toBe(spawn.statuses);
          expect(store.getState().memberSpawnSnapshotsByTeam['ptc-a']).toBe(spawn);
          expect(store.getState().teamAgentRuntimeByTeam['ptc-a']).toBe(runtime);
          expect(store.getState().ignoredProvisioningRunIds).toEqual({});
          expect(store.getState().ignoredRuntimeRunIds).toEqual({});
        }
      );

      it.each(['createTeam', 'launchTeam'] as const)(
        '%s preserves a shared predecessor for the physical owner when the logical owner relaunches',
        async (operation) => {
          vi.useFakeTimers();
          const store = createSliceStore();
          const response = createDeferredPromise<{ runId: string }>();
          const runtime = createRuntimeSnapshot({ teamName: 'ptc-a', runId: old.runId });
          const spawn = createMemberSpawnSnapshot({ runId: old.runId });
          store.setState({
            provisioningRuns: { [old.runId]: old },
            currentProvisioningRunIdByTeam: { builders: old.runId, 'ptc-a': old.runId },
            currentRuntimeRunIdByTeam: { builders: old.runId, 'ptc-a': old.runId },
            provisioningErrorByTeam: { builders: old.error, 'ptc-a': old.error },
            memberSpawnStatusesByTeam: { 'ptc-a': spawn.statuses },
            memberSpawnSnapshotsByTeam: { 'ptc-a': spawn },
            teamAgentRuntimeByTeam: { 'ptc-a': runtime },
          });
          hoisted[operation].mockReturnValueOnce(response.promise);
          const successor = {
            ...old,
            runId: 'project-r2',
            state: 'ready' as const,
            error: undefined,
            startedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          hoisted.getProvisioningStatus.mockResolvedValue(successor);

          const launching = store.getState()[operation]({
            teamName: 'builders',
            cwd: '/tmp/shared-run-relaunch-fixture',
            members: [],
          });
          const starting = store.getState();
          response.resolve({ runId: successor.runId });
          await launching;

          expect(starting.currentProvisioningRunIdByTeam.builders).toMatch(/^pending:/);
          expect(starting.currentRuntimeRunIdByTeam.builders).toBeUndefined();
          expect(store.getState().currentProvisioningRunIdByTeam.builders).toBe(successor.runId);
          expect(store.getState().currentRuntimeRunIdByTeam.builders).toBe(successor.runId);
          expect(getCurrentProvisioningProgressForTeam(store.getState(), 'builders')).toEqual(
            successor
          );
          for (const state of [starting, store.getState()]) {
            expect(getCurrentProvisioningProgressForTeam(state, 'ptc-a')).toBe(old);
            expect(state.currentRuntimeRunIdByTeam['ptc-a']).toBe(old.runId);
            expect(state.provisioningErrorByTeam['ptc-a']).toBe(old.error);
            expect(state.memberSpawnStatusesByTeam['ptc-a']).toBe(spawn.statuses);
            expect(state.memberSpawnSnapshotsByTeam['ptc-a']).toBe(spawn);
            expect(state.teamAgentRuntimeByTeam['ptc-a']).toBe(runtime);
          }
        }
      );

      it('retains the predecessor progress for another alias when a member restart adopts its successor', async () => {
        const store = createSliceStore();
        const runtime = createRuntimeSnapshot({ teamName: 'ptc-a', runId: old.runId });
        const spawn = createMemberSpawnSnapshot({ runId: old.runId });
        const successor = {
          ...old,
          runId: 'project-r2',
          state: 'ready' as const,
          error: undefined,
        };
        store.setState({
          provisioningRuns: { [old.runId]: old },
          currentProvisioningRunIdByTeam: { builders: old.runId, 'ptc-a': old.runId },
          currentRuntimeRunIdByTeam: { builders: old.runId, 'ptc-a': old.runId },
          provisioningErrorByTeam: { builders: old.error, 'ptc-a': old.error },
          memberSpawnStatusesByTeam: { builders: spawn.statuses, 'ptc-a': spawn.statuses },
          memberSpawnSnapshotsByTeam: { builders: spawn, 'ptc-a': spawn },
          teamAgentRuntimeByTeam: { 'ptc-a': runtime },
        });
        hoisted.getProvisioningStatus.mockResolvedValue(successor);
        hoisted.getMemberSpawnStatuses.mockResolvedValue(
          createMemberSpawnSnapshot({ runId: successor.runId })
        );
        hoisted.getTeamAgentRuntime.mockResolvedValue(
          createRuntimeSnapshot({ teamName: 'builders', runId: successor.runId })
        );

        await store.getState().restartMember('builders', 'alice');

        expect(getCurrentProvisioningProgressForTeam(store.getState(), 'builders')).toEqual(
          successor
        );
        expect(store.getState().currentRuntimeRunIdByTeam.builders).toBe(successor.runId);
        expect(store.getState().provisioningErrorByTeam.builders).toBeUndefined();
        expect(getCurrentProvisioningProgressForTeam(store.getState(), 'ptc-a')).toBe(old);
        expect(store.getState().currentRuntimeRunIdByTeam['ptc-a']).toBe(old.runId);
        expect(store.getState().provisioningErrorByTeam['ptc-a']).toBe(old.error);
        expect(store.getState().memberSpawnStatusesByTeam['ptc-a']).toBe(spawn.statuses);
        expect(store.getState().memberSpawnSnapshotsByTeam['ptc-a']).toBe(spawn);
        expect(store.getState().teamAgentRuntimeByTeam['ptc-a']).toBe(runtime);
      });

      it('preserves a shared run when only the logical team local state is cleared', () => {
        const store = createSliceStore();
        const runtime = createRuntimeSnapshot({ teamName: 'ptc-a', runId: old.runId });
        const spawn = createMemberSpawnSnapshot({ runId: old.runId });
        store.setState({
          provisioningRuns: { [old.runId]: old },
          currentProvisioningRunIdByTeam: { builders: old.runId, 'ptc-a': old.runId },
          currentRuntimeRunIdByTeam: { builders: old.runId, 'ptc-a': old.runId },
          provisioningErrorByTeam: { builders: old.error, 'ptc-a': old.error },
          memberSpawnStatusesByTeam: { 'ptc-a': spawn.statuses },
          memberSpawnSnapshotsByTeam: { 'ptc-a': spawn },
          teamAgentRuntimeByTeam: { 'ptc-a': runtime },
        });

        store.getState().clearDeletedTeamLocalState('builders');

        expect(getCurrentProvisioningProgressForTeam(store.getState(), 'ptc-a')).toBe(old);
        expect(store.getState().currentRuntimeRunIdByTeam['ptc-a']).toBe(old.runId);
        expect(store.getState().provisioningErrorByTeam['ptc-a']).toBe(old.error);
        expect(store.getState().memberSpawnStatusesByTeam['ptc-a']).toBe(spawn.statuses);
        expect(store.getState().memberSpawnSnapshotsByTeam['ptc-a']).toBe(spawn);
        expect(store.getState().teamAgentRuntimeByTeam['ptc-a']).toBe(runtime);
        expect(store.getState().currentProvisioningRunIdByTeam.builders).toBeUndefined();
        expect(store.getState().currentRuntimeRunIdByTeam.builders).toBeUndefined();
        expect(store.getState().provisioningErrorByTeam.builders).toBeUndefined();
      });

      it('preserves promoted launch progress still owned by a physical alias after the launch rejects', async () => {
        const store = createSliceStore();
        const response = createDeferredPromise<{ runId: string }>();
        hoisted.launchTeam.mockReturnValueOnce(response.promise);
        const launching = store.getState().launchTeam({
          teamName: 'builders',
          cwd: '/tmp/shared-failed-launch-fixture',
        });
        const rejection = expect(launching).rejects.toThrow('Launch failed');
        await flushMicrotasks();
        const promoted = {
          ...old,
          state: 'assembling' as const,
          error: undefined,
          startedAt: store.getState().provisioningStartedAtFloorByTeam.builders,
          updatedAt: store.getState().provisioningStartedAtFloorByTeam.builders,
        };
        const runtime = createRuntimeSnapshot({ teamName: 'ptc-a', runId: old.runId });
        const spawn = createMemberSpawnSnapshot({ runId: old.runId });
        store.setState({ currentRuntimeRunIdByTeam: { 'ptc-a': old.runId } });
        store.getState().onProvisioningProgress(promoted);
        store.setState({
          memberSpawnStatusesByTeam: { 'ptc-a': spawn.statuses },
          memberSpawnSnapshotsByTeam: { 'ptc-a': spawn },
          teamAgentRuntimeByTeam: { 'ptc-a': runtime },
        });
        expect(store.getState().currentProvisioningRunIdByTeam['ptc-a']).toBe(old.runId);

        response.reject(new Error('Launch failed'));
        await rejection;

        expect(getCurrentProvisioningProgressForTeam(store.getState(), 'ptc-a')).toBe(promoted);
        expect(store.getState().currentRuntimeRunIdByTeam['ptc-a']).toBe(old.runId);
        expect(store.getState().provisioningErrorByTeam['ptc-a']).toBeUndefined();
        expect(store.getState().memberSpawnStatusesByTeam['ptc-a']).toBe(spawn.statuses);
        expect(store.getState().memberSpawnSnapshotsByTeam['ptc-a']).toBe(spawn);
        expect(store.getState().teamAgentRuntimeByTeam['ptc-a']).toBe(runtime);
        expect(store.getState().currentProvisioningRunIdByTeam.builders).toBeUndefined();
        expect(store.getState().currentRuntimeRunIdByTeam.builders).toBeUndefined();
        expect(store.getState().provisioningErrorByTeam.builders).toBe('Launch failed');
      });

      it.each([
        { operation: 'createTeam', outcome: 'success' },
        { operation: 'createTeam', outcome: 'failure' },
        { operation: 'launchTeam', outcome: 'success' },
        { operation: 'launchTeam', outcome: 'failure' },
      ] as const)(
        'does not apply a stale $operation $outcome after returning to the same context id',
        async ({ operation, outcome }) => {
          const store = createSliceStore();
          const response = createDeferredPromise<{ runId: string }>();
          hoisted[operation].mockReturnValueOnce(response.promise);
          hoisted.getProvisioningStatus.mockResolvedValue({
            ...old,
            runId: 'old-context-result',
            state: 'ready',
            error: undefined,
          });
          const launching = store.getState()[operation]({
            teamName: 'builders',
            cwd: '/tmp/context-launch-fixture',
            members: [],
          });
          const completion =
            outcome === 'success'
              ? operation === 'createTeam'
                ? expect(launching).resolves.toEqual({ runId: 'old-context-result' })
                : expect(launching).resolves.toBe('old-context-result')
              : expect(launching).rejects.toThrow('Old context failed');
          await flushMicrotasks();
          expect(hoisted[operation]).toHaveBeenCalledOnce();
          store.setState({ activeContextId: 'remote' });
          invalidateContextScopedRequestEpoch();
          const current = {
            ...old,
            runId: 'current-context-run',
            error: 'Current context failure',
          };
          const params = { model: 'current-context-model' };
          store.setState({
            activeContextId: 'local',
            provisioningRuns: { [current.runId]: current },
            currentProvisioningRunIdByTeam: { builders: current.runId },
            currentRuntimeRunIdByTeam: { builders: current.runId },
            provisioningErrorByTeam: { builders: current.error },
            provisioningStartedAtFloorByTeam: { builders: current.startedAt },
            launchParamsByTeam: { builders: params },
            ignoredProvisioningRunIds: {},
            ignoredRuntimeRunIds: {},
          });

          if (outcome === 'success') response.resolve({ runId: 'old-context-result' });
          else response.reject(new Error('Old context failed'));
          await completion;

          expect(getCurrentProvisioningProgressForTeam(store.getState(), 'builders')).toBe(current);
          expect(store.getState().currentRuntimeRunIdByTeam.builders).toBe(current.runId);
          expect(store.getState().provisioningErrorByTeam.builders).toBe(current.error);
          expect(store.getState().launchParamsByTeam.builders).toBe(params);
          expect(store.getState().provisioningStartedAtFloorByTeam.builders).toBe(
            current.startedAt
          );
          expect(store.getState().ignoredProvisioningRunIds).toEqual({});
          expect(store.getState().ignoredRuntimeRunIds).toEqual({});
          expect(hoisted.getProvisioningStatus).not.toHaveBeenCalled();
        }
      );

      it('does not launch natively when the context changes during project preflight', async () => {
        const store = createSliceStore();
        const preflight = createDeferredPromise<{
          mode: 'shared';
          state: 'ready';
          executionTeamName: string;
        }>();
        hoisted.getProjectContextView.mockReturnValueOnce(preflight.promise);
        hoisted.getProvisioningStatus.mockResolvedValue({ ...old, runId: 'run-1', state: 'ready' });
        const launching = store.getState().launchTeam({
          teamName: 'builders',
          cwd: '/tmp/context-preflight-fixture',
        });
        const rejection = expect(launching).rejects.toThrow(/context changed/i);
        store.setState({ activeContextId: 'remote' });
        invalidateContextScopedRequestEpoch();
        store.setState({
          activeContextId: 'local',
          provisioningRuns: { [old.runId]: old },
          currentProvisioningRunIdByTeam: { builders: old.runId },
          currentRuntimeRunIdByTeam: { builders: old.runId },
          provisioningErrorByTeam: { builders: old.error },
        });

        preflight.resolve({ mode: 'shared', state: 'ready', executionTeamName: 'builders' });
        await rejection;

        expect(hoisted.launchTeam).not.toHaveBeenCalled();
        expect(hoisted.getProvisioningStatus).not.toHaveBeenCalled();
        expect(getCurrentProvisioningProgressForTeam(store.getState(), 'builders')).toBe(old);
        expect(store.getState().provisioningErrorByTeam.builders).toBe(old.error);
      });

      it.each(['createTeam', 'launchTeam'] as const)(
        'does not start polling when %s initial status completes after a context switch',
        async (operation) => {
          vi.useFakeTimers();
          const store = createSliceStore();
          const initial = {
            ...old,
            state: 'assembling' as const,
            error: undefined,
            startedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          const status = createDeferredPromise<typeof initial>();
          hoisted[operation].mockResolvedValueOnce({ runId: old.runId });
          hoisted.getProvisioningStatus
            .mockReturnValueOnce(status.promise)
            .mockResolvedValue({ ...initial, state: 'ready' });
          const launching = store.getState()[operation]({
            teamName: 'builders',
            cwd: '/tmp/context-status-fixture',
            members: [],
          });
          await flushMicrotasks();
          expect(hoisted.getProvisioningStatus).toHaveBeenCalledOnce();
          store.setState({ activeContextId: 'remote' });
          invalidateContextScopedRequestEpoch();
          const current = { ...initial, message: 'Current context assembling' };
          store.setState({
            activeContextId: 'local',
            provisioningRuns: { [current.runId]: current },
            currentProvisioningRunIdByTeam: { builders: current.runId },
            currentRuntimeRunIdByTeam: { builders: current.runId },
            provisioningStartedAtFloorByTeam: {},
          });

          status.resolve(initial);
          if (operation === 'createTeam')
            await expect(launching).resolves.toEqual({ runId: old.runId });
          else await expect(launching).resolves.toBe(old.runId);
          await vi.advanceTimersByTimeAsync(2_000);

          expect(hoisted.getProvisioningStatus).toHaveBeenCalledOnce();
          expect(getCurrentProvisioningProgressForTeam(store.getState(), 'builders')).toBe(current);
        }
      );

      it.each(['nonterminal-success', 'unknown-run'] as const)(
        'stops background polling after a stale %s without altering the new context',
        async (outcome) => {
          vi.useFakeTimers();
          const store = createSliceStore();
          const initial = {
            ...old,
            state: 'assembling' as const,
            error: undefined,
            startedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          const status = createDeferredPromise<typeof initial>();
          const cleanup = vi.fn(store.getState().clearMissingProvisioningRun);
          store.setState({ clearMissingProvisioningRun: cleanup });
          hoisted.launchTeam.mockResolvedValueOnce({ runId: old.runId });
          hoisted.getProvisioningStatus
            .mockResolvedValueOnce(initial)
            .mockReturnValueOnce(status.promise)
            .mockResolvedValue({ ...initial, state: 'ready' });
          await store.getState().launchTeam({
            teamName: 'builders',
            cwd: '/tmp/context-poll-fixture',
          });
          expect(hoisted.getProvisioningStatus).toHaveBeenCalledTimes(2);
          store.setState({ activeContextId: 'remote' });
          invalidateContextScopedRequestEpoch();
          const current = { ...initial, message: 'Current context assembling' };
          store.setState({
            activeContextId: 'local',
            provisioningRuns: { [current.runId]: current },
            currentProvisioningRunIdByTeam: { builders: current.runId },
            currentRuntimeRunIdByTeam: { builders: current.runId },
            provisioningStartedAtFloorByTeam: {},
            ignoredProvisioningRunIds: {},
            ignoredRuntimeRunIds: {},
          });

          if (outcome === 'unknown-run') status.reject(new Error(`Unknown runId: ${old.runId}`));
          else status.resolve(initial);
          await flushMicrotasks();
          await vi.advanceTimersByTimeAsync(2_000);

          expect(cleanup).not.toHaveBeenCalled();
          expect(hoisted.getProvisioningStatus).toHaveBeenCalledTimes(2);
          expect(getCurrentProvisioningProgressForTeam(store.getState(), 'builders')).toBe(current);
          expect(store.getState().currentRuntimeRunIdByTeam.builders).toBe(current.runId);
          expect(store.getState().ignoredProvisioningRunIds).toEqual({});
          expect(store.getState().ignoredRuntimeRunIds).toEqual({});
        }
      );

      it('keeps a rejected equal-timestamp run while another alias still owns its record', () => {
        const store = createSliceStore();
        const current = { ...old, runId: 'project-r2', state: 'ready' as const, error: undefined };
        store.setState({
          provisioningRuns: { [old.runId]: old, [current.runId]: current },
          currentProvisioningRunIdByTeam: { builders: current.runId, 'ptc-a': old.runId },
          currentRuntimeRunIdByTeam: { builders: current.runId, 'ptc-a': old.runId },
          provisioningStartedAtFloorByTeam: { builders: startedAt },
          provisioningErrorByTeam: { 'ptc-a': old.error },
        });

        store.getState().onProvisioningProgress({ ...old, updatedAt: '2026-03-12T11:00:00.000Z' });

        expect(getCurrentProvisioningProgressForTeam(store.getState(), 'ptc-a')).toEqual(old);
        expect(getCurrentProvisioningProgressForTeam(store.getState(), 'builders')).toEqual(
          current
        );
        expect(store.getState().provisioningErrorByTeam).toEqual({ 'ptc-a': old.error });
      });

      it.each(['present', 'missing'] as const)(
        'clears every missing-run owner with its record %s while preserving owners on R3',
        (record) => {
          const store = createSliceStore();
          const next = { ...old, runId: 'project-r3', error: 'Current R3 failure' };
          const owners = {
            builders: next.runId,
            'ptc-a': old.runId,
            'ptc-shadow': old.runId,
            'ptc-b': next.runId,
          };
          const statuses = {
            alice: createMemberSpawnStatus({ status: 'error', runtimeAlive: false }),
          };
          const runtime = Object.fromEntries(
            Object.entries(owners).map(([teamName, runId]) => [
              teamName,
              createRuntimeSnapshot({ teamName, runId }),
            ])
          );
          const snapshots = Object.fromEntries(
            Object.entries(owners).map(([teamName, runId]) => [
              teamName,
              createMemberSpawnSnapshot({ runId, statuses }),
            ])
          );
          store.setState({
            provisioningRuns: {
              ...(record === 'present' ? { [old.runId]: old } : {}),
              [next.runId]: next,
            },
            currentProvisioningRunIdByTeam: owners,
            currentRuntimeRunIdByTeam: owners,
            provisioningErrorByTeam: {
              builders: next.error,
              'ptc-b': next.error,
              'ptc-a': old.error,
              'ptc-shadow': old.error,
            },
            memberSpawnStatusesByTeam: Object.fromEntries(
              Object.keys(owners).map((owner) => [owner, statuses])
            ),
            memberSpawnSnapshotsByTeam: snapshots,
            teamAgentRuntimeByTeam: runtime,
            activeToolsByTeam: { builders: {}, 'ptc-a': {}, 'ptc-shadow': {}, 'ptc-b': {} },
            finishedVisibleByTeam: { builders: {}, 'ptc-a': {}, 'ptc-shadow': {}, 'ptc-b': {} },
            toolHistoryByTeam: { builders: {}, 'ptc-a': {}, 'ptc-shadow': {}, 'ptc-b': {} },
          });

          store.getState().clearMissingProvisioningRun(old.runId);

          const state = store.getState();
          expect(state.provisioningRuns).toEqual({ [next.runId]: next });
          expect(state.currentProvisioningRunIdByTeam).toEqual({
            builders: next.runId,
            'ptc-b': next.runId,
          });
          expect(state.currentRuntimeRunIdByTeam).toEqual({
            builders: next.runId,
            'ptc-b': next.runId,
          });
          expect(state.provisioningErrorByTeam).toEqual({
            builders: next.error,
            'ptc-b': next.error,
          });
          for (const owner of ['ptc-a', 'ptc-shadow']) {
            expect(state.memberSpawnStatusesByTeam[owner]).toBeUndefined();
            expect(state.memberSpawnSnapshotsByTeam[owner]).toBeUndefined();
            expect(state.teamAgentRuntimeByTeam[owner]).toBeUndefined();
            expect(state.activeToolsByTeam[owner]).toBeUndefined();
            expect(state.finishedVisibleByTeam[owner]).toBeUndefined();
            expect(state.toolHistoryByTeam[owner]).toBeUndefined();
          }
          for (const owner of ['builders', 'ptc-b']) {
            expect(state.memberSpawnStatusesByTeam[owner]).toBe(statuses);
            expect(state.memberSpawnSnapshotsByTeam[owner]).toBe(snapshots[owner]);
            expect(state.teamAgentRuntimeByTeam[owner]).toBe(runtime[owner]);
            expect(state.activeToolsByTeam[owner]).toEqual({});
            expect(state.finishedVisibleByTeam[owner]).toEqual({});
            expect(state.toolHistoryByTeam[owner]).toEqual({});
          }
        }
      );

      it.each(['provisioning', 'runtime'] as const)(
        'preserves R3 caches when only the %s authority still points to missing R1',
        (authority) => {
          const store = createSliceStore();
          const runtime = createRuntimeSnapshot({ teamName: 'ptc-a', runId: 'project-r3' });
          const spawn = createMemberSpawnSnapshot({ runId: 'project-r3' });
          store.setState({
            provisioningRuns: { [old.runId]: old },
            currentProvisioningRunIdByTeam: {
              'ptc-a': authority === 'provisioning' ? old.runId : 'project-r3',
            },
            currentRuntimeRunIdByTeam: {
              'ptc-a': authority === 'runtime' ? old.runId : 'project-r3',
            },
            provisioningErrorByTeam: { 'ptc-a': 'Current error' },
            teamAgentRuntimeByTeam: { 'ptc-a': runtime },
            memberSpawnStatusesByTeam: { 'ptc-a': spawn.statuses },
            memberSpawnSnapshotsByTeam: { 'ptc-a': spawn },
          });

          store.getState().clearMissingProvisioningRun(old.runId);

          expect(store.getState().currentProvisioningRunIdByTeam['ptc-a']).toBe(
            authority === 'provisioning' ? undefined : 'project-r3'
          );
          expect(store.getState().currentRuntimeRunIdByTeam['ptc-a']).toBe(
            authority === 'runtime' ? undefined : 'project-r3'
          );
          expect(store.getState().provisioningErrorByTeam['ptc-a']).toBe(
            authority === 'provisioning' ? undefined : 'Current error'
          );
          expect(store.getState().teamAgentRuntimeByTeam['ptc-a']).toBe(runtime);
          expect(store.getState().memberSpawnStatusesByTeam['ptc-a']).toBe(spawn.statuses);
          expect(store.getState().memberSpawnSnapshotsByTeam['ptc-a']).toBe(spawn);
        }
      );

      it.each(['ready', 'failed'] as const)(
        'reuses already cached %s R2 progress without fetching or applying status twice',
        async (state) => {
          const store = createSliceStore();
          const successor = {
            ...old,
            runId: 'project-r2',
            state,
            error: state === 'failed' ? 'Current R2 failure' : undefined,
          };
          const onProgress = vi.fn(store.getState().onProvisioningProgress);
          store.setState({
            onProvisioningProgress: onProgress,
            provisioningRuns: { [old.runId]: old, [successor.runId]: successor },
            currentProvisioningRunIdByTeam: { builders: successor.runId, 'ptc-a': old.runId },
            currentRuntimeRunIdByTeam: { builders: successor.runId, 'ptc-a': old.runId },
            provisioningErrorByTeam: { 'ptc-a': old.error },
            memberSpawnStatusesByTeam: {
              'ptc-a': { alice: createMemberSpawnStatus({ status: 'error', runtimeAlive: false }) },
            },
          });
          hoisted.getProvisioningStatus.mockResolvedValue(successor);
          hoisted.getTeamAgentRuntime.mockResolvedValue(
            createRuntimeSnapshot({ teamName: 'ptc-a', runId: successor.runId })
          );
          hoisted.getMemberSpawnStatuses.mockResolvedValue(
            createMemberSpawnSnapshot({ runId: successor.runId })
          );

          await store.getState().fetchTeamAgentRuntime('ptc-a');
          await store.getState().fetchMemberSpawnStatuses('ptc-a');
          await flushMicrotasks();

          expect(hoisted.getProvisioningStatus).not.toHaveBeenCalled();
          expect(onProgress).not.toHaveBeenCalled();
          expect(getCurrentProvisioningProgressForTeam(store.getState(), 'ptc-a')).toEqual(
            successor
          );
          expect(store.getState().provisioningErrorByTeam['ptc-a']).toBe(successor.error);
        }
      );

      it('does not revive a missing run through a late alias event or runtime snapshot', async () => {
        const store = createSliceStore();
        store.setState({
          provisioningRuns: { [old.runId]: old },
          currentProvisioningRunIdByTeam: { builders: old.runId, 'ptc-a': old.runId },
          currentRuntimeRunIdByTeam: { builders: old.runId, 'ptc-a': old.runId },
        });
        store.getState().clearMissingProvisioningRun(old.runId);
        store.getState().onProvisioningProgress({ ...old, teamName: 'ptc-a' });
        hoisted.getMemberSpawnStatuses.mockResolvedValue(
          createMemberSpawnSnapshot({ runId: old.runId })
        );
        await store.getState().fetchMemberSpawnStatuses('ptc-a');

        expect(store.getState().provisioningRuns[old.runId]).toBeUndefined();
        expect(store.getState().currentProvisioningRunIdByTeam['ptc-a']).toBeUndefined();
        expect(store.getState().currentRuntimeRunIdByTeam['ptc-a']).toBeUndefined();
        expect(store.getState().memberSpawnStatusesByTeam['ptc-a']).toBeUndefined();
      });

      it('does not restore a missing run from an agent runtime snapshot requested before cleanup', async () => {
        const store = createSliceStore();
        const runtime = createRuntimeSnapshot({ teamName: 'ptc-a', runId: old.runId });
        const response = createDeferredPromise<TeamAgentRuntimeSnapshot>();
        store.setState({
          provisioningRuns: { [old.runId]: old },
          currentProvisioningRunIdByTeam: { builders: old.runId, 'ptc-a': old.runId },
          currentRuntimeRunIdByTeam: { builders: old.runId, 'ptc-a': old.runId },
          teamAgentRuntimeByTeam: { 'ptc-a': runtime },
        });
        hoisted.getTeamAgentRuntime.mockReturnValueOnce(response.promise);
        const fetching = store.getState().fetchTeamAgentRuntime('ptc-a');

        store.getState().clearMissingProvisioningRun(old.runId);
        response.resolve(runtime);
        await fetching;

        expect(store.getState().provisioningRuns[old.runId]).toBeUndefined();
        for (const owner of ['builders', 'ptc-a']) {
          expect(getCurrentProvisioningProgressForTeam(store.getState(), owner)).toBeNull();
          expect(store.getState().currentProvisioningRunIdByTeam[owner]).toBeUndefined();
          expect(store.getState().currentRuntimeRunIdByTeam[owner]).toBeUndefined();
          expect(store.getState().teamAgentRuntimeByTeam[owner]).toBeUndefined();
        }
        expect(hoisted.getProvisioningStatus).not.toHaveBeenCalled();
      });

      it.each(['agent-first', 'member-first'] as const)(
        'hydrates adopted R2 exactly once when snapshots arrive %s',
        async (order) => {
          const store = createSliceStore();
          const successor = {
            ...old,
            runId: 'project-r2',
            error: 'Current R2 failure',
            startedAt: '2026-03-12T10:01:00.000Z',
          };
          const status = createDeferredPromise<typeof successor>();
          const onProgress = vi.fn(store.getState().onProvisioningProgress);
          store.setState({
            onProvisioningProgress: onProgress,
            provisioningRuns: { [old.runId]: old },
            currentProvisioningRunIdByTeam: { builders: old.runId, 'ptc-a': old.runId },
            currentRuntimeRunIdByTeam: { builders: old.runId, 'ptc-a': old.runId },
            provisioningErrorByTeam: { builders: old.error, 'ptc-a': old.error },
            memberSpawnStatusesByTeam: {
              'ptc-a': { alice: createMemberSpawnStatus({ status: 'error', runtimeAlive: false }) },
            },
          });
          hoisted.getProvisioningStatus.mockReturnValue(status.promise);
          hoisted.getTeamAgentRuntime.mockResolvedValue(
            createRuntimeSnapshot({ teamName: 'ptc-a', runId: successor.runId })
          );
          hoisted.getMemberSpawnStatuses.mockResolvedValue(
            createMemberSpawnSnapshot({ runId: successor.runId })
          );
          const first =
            order === 'agent-first' ? 'fetchTeamAgentRuntime' : 'fetchMemberSpawnStatuses';
          const second =
            order === 'agent-first' ? 'fetchMemberSpawnStatuses' : 'fetchTeamAgentRuntime';

          await store.getState()[first]('ptc-a');
          await store.getState()[second]('ptc-a');
          expect(hoisted.getProvisioningStatus).toHaveBeenCalledExactlyOnceWith(successor.runId);
          status.resolve(successor);
          await flushMicrotasks();

          expect(onProgress).toHaveBeenCalledExactlyOnceWith(successor);
          expect(getCurrentProvisioningProgressForTeam(store.getState(), 'ptc-a')).toEqual(
            successor
          );
          expect(store.getState().provisioningErrorByTeam['ptc-a']).toBe(successor.error);
          expect(store.getState().provisioningErrorByTeam.builders).toBe(successor.error);
        }
      );
    });

    it.each(['ready', 'failed'] as const)(
      'binds a project alias banner after logical successor progress has arrived as %s',
      async (nextState) => {
        const store = createSliceStore();
        const old = {
          runId: 'project-r1',
          teamName: 'builders',
          state: 'failed' as const,
          message: 'Old A failure',
          error: 'Old A failure',
          startedAt: '2026-03-12T10:00:00.000Z',
          updatedAt: '2026-03-12T10:00:01.000Z',
        };
        const other = {
          ...old,
          runId: 'project-b-r1',
          teamName: 'ptc-b',
          message: 'B failure',
          error: 'B failure',
        };
        store.setState({
          currentProvisioningRunIdByTeam: {
            builders: 'project-r1',
            'ptc-a': 'project-r1',
            'ptc-b': other.runId,
          },
          currentRuntimeRunIdByTeam: {
            builders: 'project-r1',
            'ptc-a': 'project-r1',
            'ptc-b': other.runId,
          },
          provisioningRuns: { [old.runId]: old, [other.runId]: other },
          provisioningErrorByTeam: {
            builders: 'Old A failure',
            'ptc-a': 'Old A failure',
            'ptc-b': 'B failure',
          },
          leadActivityByTeam: { 'ptc-a': 'offline' },
          memberSpawnStatusesByTeam: {
            'ptc-a': {
              alice: createMemberSpawnStatus({ status: 'error', runtimeAlive: false }),
            },
          },
        });
        hoisted.getMemberSpawnStatuses.mockResolvedValue(
          createMemberSpawnSnapshot({
            runId: 'project-r2',
            statuses: { alice: createMemberSpawnStatus({ status: 'online' }) },
          })
        );
        const successor = {
          ...old,
          runId: 'project-r2',
          teamName: 'builders',
          state: nextState,
          message: nextState === 'failed' ? 'Current A failure' : 'Ready',
          error: nextState === 'failed' ? 'Current A failure' : undefined,
          startedAt: '2026-03-12T10:01:00.000Z',
          updatedAt: '2026-03-12T10:01:01.000Z',
        };
        hoisted.getProvisioningStatus.mockResolvedValue(successor);
        store.setState({
          currentRuntimeRunIdByTeam: {
            ...store.getState().currentRuntimeRunIdByTeam,
            builders: successor.runId,
          },
        });
        store.getState().onProvisioningProgress(successor);

        await store.getState().fetchMemberSpawnStatuses('ptc-a');
        await flushMicrotasks();
        expect(getCurrentProvisioningProgressForTeam(store.getState(), 'ptc-a')).toEqual(successor);
        expect(store.getState().provisioningErrorByTeam['ptc-a']).toBe(
          nextState === 'failed' ? 'Current A failure' : undefined
        );
        expect(store.getState().provisioningErrorByTeam.builders).toBe(
          nextState === 'failed' ? 'Current A failure' : undefined
        );
        expect(store.getState().provisioningErrorByTeam['ptc-b']).toBe('B failure');
        expect(store.getState().currentProvisioningRunIdByTeam['ptc-b']).toBe(other.runId);

        // Both possible transports of R1 are stale even if their event arrives last.
        for (const teamName of ['ptc-a', 'builders']) {
          store.getState().onProvisioningProgress({
            ...old,
            teamName,
            updatedAt: '2026-03-12T11:00:00.000Z',
          });
          for (const owner of ['builders', 'ptc-a']) {
            expect(getCurrentProvisioningProgressForTeam(store.getState(), owner)).toEqual(
              successor
            );
            expect(store.getState().provisioningErrorByTeam[owner]).toBe(successor.error);
          }
          expect(getCurrentProvisioningProgressForTeam(store.getState(), 'ptc-b')).toEqual(other);
          expect(store.getState().provisioningErrorByTeam['ptc-b']).toBe(other.error);
          expect(store.getState().currentRuntimeRunIdByTeam['ptc-a']).toBe('project-r2');
        }
      }
    );

    it.each(['assembling', 'unknown'] as const)(
      'preserves an alias current %s attempt when unrelated canonical progress matches its old runtime',
      (previousState) => {
        const store = createSliceStore();
        const progress = {
          runId: 'runtime-r2',
          teamName: 'builders',
          state: 'ready' as const,
          message: 'Ready',
          startedAt: '2026-03-12T10:01:00.000Z',
          updatedAt: '2026-03-12T10:01:01.000Z',
        };
        store.setState({
          currentProvisioningRunIdByTeam: { builders: progress.runId, 'ptc-a': 'attempt-r3' },
          currentRuntimeRunIdByTeam: { builders: progress.runId, 'ptc-a': progress.runId },
          provisioningRuns:
            previousState === 'unknown'
              ? {}
              : {
                  'attempt-r3': {
                    ...progress,
                    runId: 'attempt-r3',
                    teamName: 'ptc-a',
                    state: previousState,
                  },
                },
          provisioningErrorByTeam: { 'ptc-a': 'Keep this attempt' },
        });
        store.getState().onProvisioningProgress(progress);
        expect(store.getState().currentProvisioningRunIdByTeam['ptc-a']).toBe('attempt-r3');
        expect(store.getState().provisioningErrorByTeam['ptc-a']).toBe('Keep this attempt');
      }
    );

    it('does not use a stopped earlier project pointer to resurrect same-timestamp failure', () => {
      const store = createSliceStore();
      const startedAt = '2026-03-12T10:00:00.000Z';
      const current = {
        runId: 'b-r2',
        teamName: 'builders',
        state: 'ready' as const,
        message: 'Current B ready',
        startedAt,
        updatedAt: startedAt,
      };
      store.setState({
        currentProvisioningRunIdByTeam: { builders: 'b-r2', 'ptc-b': 'b-r2' },
        currentRuntimeRunIdByTeam: { builders: 'b-r2', 'ptc-b': 'b-r2', 'ptc-a': 'a-r1' },
        provisioningRuns: { 'b-r2': current },
        provisioningStartedAtFloorByTeam: { builders: startedAt },
      });
      store.getState().onProvisioningProgress({
        ...current,
        runId: 'a-r1',
        state: 'failed',
        message: 'Late A failure',
      });
      expect(getCurrentProvisioningProgressForTeam(store.getState(), 'builders')).toEqual(current);
      expect(store.getState().provisioningErrorByTeam.builders).toBeUndefined();
      expect(store.getState().currentRuntimeRunIdByTeam.builders).toBe('b-r2');
    });

    it('does not retarget a different run while the pinned spawn is still live', async () => {
      const store = createSliceStore();
      const liveStatuses = {
        alice: createMemberSpawnStatus(),
      };
      store.setState({
        currentRuntimeRunIdByTeam: {
          'my-team': 'run-live',
        },
        memberSpawnStatusesByTeam: {
          'my-team': liveStatuses,
        },
      });
      hoisted.getMemberSpawnStatuses.mockResolvedValue(
        createMemberSpawnSnapshot({
          runId: 'run-old',
          statuses: {
            alice: createMemberSpawnStatus({
              status: 'offline',
              runtimeAlive: false,
              updatedAt: '2026-03-12T10:00:30.000Z',
            }),
          },
        })
      );

      await store.getState().fetchMemberSpawnStatuses('my-team');

      expect(store.getState().currentRuntimeRunIdByTeam['my-team']).toBe('run-live');
      expect(store.getState().memberSpawnStatusesByTeam['my-team']).toBe(liveStatuses);
    });

    it('preserves current spawn statuses when clearing a non-canonical missing run', () => {
      const store = createSliceStore();
      const spawningStatus = createMemberSpawnStatus({
        status: 'spawning',
        launchState: 'starting',
        runtimeAlive: false,
        bootstrapConfirmed: false,
      });
      store.setState({
        provisioningRuns: {
          'run-current': {
            runId: 'run-current',
            teamName: 'my-team',
            state: 'assembling',
            message: 'Current run',
            startedAt: '2026-03-12T10:00:00.000Z',
            updatedAt: '2026-03-12T10:00:00.000Z',
          },
          'run-stale': {
            runId: 'run-stale',
            teamName: 'my-team',
            state: 'failed',
            message: 'Stale run',
            startedAt: '2026-03-12T10:00:01.000Z',
            updatedAt: '2026-03-12T10:00:01.000Z',
          },
        },
        currentProvisioningRunIdByTeam: {
          'my-team': 'run-current',
        },
        memberSpawnStatusesByTeam: {
          'my-team': {
            alice: spawningStatus,
          },
        },
      });

      store.getState().clearMissingProvisioningRun('run-stale');

      expect(store.getState().currentProvisioningRunIdByTeam['my-team']).toBe('run-current');
      expect(store.getState().memberSpawnStatusesByTeam['my-team']).toEqual({
        alice: spawningStatus,
      });
    });

    it('keeps the terminal canonical run pinned and does not fall back to other team runs', () => {
      const store = createSliceStore();
      const startedAt = '2026-03-12T10:00:00.000Z';

      store.getState().onProvisioningProgress({
        runId: 'run-current',
        teamName: 'my-team',
        state: 'assembling',
        message: 'Current run',
        startedAt,
        updatedAt: startedAt,
      });

      store.getState().onProvisioningProgress({
        runId: 'run-current',
        teamName: 'my-team',
        state: 'disconnected',
        message: 'Disconnected',
        startedAt,
        updatedAt: '2026-03-12T10:00:01.000Z',
      });

      store.setState((state: ReturnType<typeof store.getState>) => ({
        provisioningRuns: {
          ...state.provisioningRuns,
          'run-stale': {
            runId: 'run-stale',
            teamName: 'my-team',
            state: 'failed',
            message: 'Stale run',
            startedAt: '2026-03-12T10:00:02.000Z',
            updatedAt: '2026-03-12T10:00:02.000Z',
          },
        },
      }));

      expect(store.getState().currentProvisioningRunIdByTeam['my-team']).toBe('run-current');
      expect(store.getState().memberSpawnStatusesByTeam['my-team']).toBeUndefined();
      expect(getCurrentProvisioningProgressForTeam(store.getState(), 'my-team')).toEqual(
        expect.objectContaining({
          runId: 'run-current',
          state: 'disconnected',
        })
      );
    });

    it('refreshes retained terminal spawn errors after disconnected progress', async () => {
      const store = createSliceStore();
      const startedAt = '2026-03-12T10:00:00.000Z';
      const staleReason = 'CLI process exited (code 1) \u2014 team provisioned but not alive';
      store.setState({
        selectedTeamName: 'my-team',
        selectedTeamData: createTeamSnapshot(),
        paneLayout: createPaneLayout([
          { id: 'team-my-team', type: 'team', teamName: 'my-team', label: 'My Team' },
        ]),
        currentProvisioningRunIdByTeam: {
          'my-team': 'run-current',
        },
        currentRuntimeRunIdByTeam: {
          'my-team': 'run-current',
        },
        memberSpawnStatusesByTeam: {
          'my-team': {
            tom: createMemberSpawnStatus({
              status: 'error',
              launchState: 'failed_to_start',
              error: staleReason,
              hardFailure: true,
              hardFailureReason: staleReason,
              bootstrapConfirmed: true,
              runtimeAlive: false,
            }),
          },
        },
      });
      hoisted.getMemberSpawnStatuses.mockResolvedValue(
        createMemberSpawnSnapshot({
          runId: 'run-current',
          expectedMembers: ['tom'],
          statuses: {
            tom: createMemberSpawnStatus({
              status: 'online',
              launchState: 'confirmed_alive',
              runtimeAlive: false,
              livenessKind: 'confirmed_bootstrap',
              hardFailure: false,
              hardFailureReason: undefined,
              error: undefined,
            }),
          },
        })
      );

      store.getState().onProvisioningProgress({
        runId: 'run-current',
        teamName: 'my-team',
        state: 'disconnected',
        message: 'Disconnected',
        startedAt,
        updatedAt: '2026-03-12T10:00:01.000Z',
      });

      await vi.waitFor(() => {
        expect(store.getState().memberSpawnStatusesByTeam['my-team']?.tom).toMatchObject({
          status: 'online',
          launchState: 'confirmed_alive',
          bootstrapConfirmed: true,
          hardFailure: false,
        });
      });
      expect(
        store.getState().memberSpawnStatusesByTeam['my-team']?.tom?.hardFailureReason
      ).toBeUndefined();
    });

    it('does not fall back to a team-wide latest run when no current run is pinned', () => {
      expect(
        getCurrentProvisioningProgressForTeam(
          {
            currentProvisioningRunIdByTeam: {},
            provisioningRuns: {
              'run-stale': {
                runId: 'run-stale',
                teamName: 'my-team',
                state: 'failed',
                message: 'Stale run',
                startedAt: '2026-03-12T10:00:00.000Z',
                updatedAt: '2026-03-12T10:00:00.000Z',
              },
            },
          },
          'my-team'
        )
      ).toBeNull();
    });
  });

  describe('captured Host progress and live-roster snapshots', () => {
    const handleId = 'TEST-progress-owner';
    const key = hostTeamSelectionKey(handleId);
    const launchId = 'TEST-progress-launch';
    const start = Date.parse('2026-11-15T14:00:00.000Z');
    const disposers: Array<() => void> = [];

    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      for (const dispose of disposers.splice(0)) dispose();
      vi.clearAllTimers();
    });

    async function fixture(phase: 'ready' | 'assembling' = 'ready') {
      const members: BackendLaunchConfigurationView['members'] = [
        { memberId: 'lead', label: 'alice', role: 'lead', selected: null },
        { memberId: 'bob', label: 'bob', role: 'member', selected: null },
      ];
      const view: BackendLaunchConfigurationView = {
        members,
        launch: {
          launchId,
          rosterRevision: 'TEST-R0',
          startedAtMs: start,
          observedAtMs: start + 1000,
          status: phase === 'ready' ? 'ready' : 'partial',
          expected: 2,
          ready: phase === 'ready' ? 2 : 1,
          retryCapability: 'same-binding-no-allocation-only',
          members: members.map((member) => ({
            memberId: member.memberId,
            generation: `TEST-${member.memberId}-generation`,
            attemptId: `TEST-${member.memberId}-attempt`,
            status:
              phase === 'assembling' && member.role === 'lead' ? 'pending-bootstrap' : 'ready',
            nativeReady: true,
            usable: phase === 'ready' || member.role === 'member',
            controlAvailable: true,
            noAllocation: false,
            reason: 'TEST-current-context',
          })),
        },
      };
      let epoch = 0;
      const captureScope = () => {
        const captured = epoch;
        return () => captured === epoch;
      };
      const backend: AgentBackendApi = {
        getConnections: vi.fn(async () => ({
          state: 'ready' as const,
          bindings: [{ handle: { handleId }, label: 'TEST Team', members: [] }],
        })),
        invoke: vi.fn<AgentBackendApi['invoke']>(async (request) => {
          if (request.operation !== 'team.launch.configuration.read')
            throw new Error('Unexpected Host operation');
          return { ok: true, value: structuredClone(view) };
        }),
      };
      const readOrder = new TeamProductReadOrder();
      const readMembers = createHostMemberSpawnStatuses(backend, captureScope, readOrder);
      const control = createHostTeamProvisioning(backend, captureScope, readOrder);
      const changes = createHostTeamChanges({
        backend,
        captureScope,
        readOrder,
        selectionKey: hostTeamSelectionKey,
      });
      const initialSnapshot = await readMembers(key);
      const initial = projectHostProvisioningProgress(handleId, view);
      const store = createSliceStore();
      store.setState({
        currentRuntimeRunIdByTeam: { [key]: initial.runId },
        currentProvisioningRunIdByTeam: { [key]: initial.runId },
        provisioningRuns: { [initial.runId]: initial },
        leadActivityByTeam: { [key]: 'idle' },
        memberSpawnStatusesByTeam: { [key]: initialSnapshot.statuses },
        memberSpawnSnapshotsByTeam: { [key]: initialSnapshot },
      });
      vi.mocked(backend.invoke).mockClear();
      const delivered: TeamProvisioningProgress[] = [];
      return {
        view,
        backend,
        readOrder,
        readMembers,
        control,
        changes,
        store,
        initial,
        delivered,
        runId: () => hostTeamRunId(handleId, launchId, view.launch.rosterRevision),
        changeContext: () => {
          epoch++;
        },
        subscribe(before?: (progress: TeamProvisioningProgress) => void) {
          disposers.push(
            changes.subscribeProgress((_event, progress) => {
              delivered.push(progress);
              before?.(progress);
              store.getState().onProvisioningProgress(progress);
            })
          );
        },
        add() {
          view.members.push({ memberId: 'carol', label: 'carol', role: 'member', selected: null });
          view.launch.members.push({
            ...view.launch.members[1]!,
            memberId: 'carol',
            generation: 'TEST-carol-added',
            attemptId: 'TEST-carol-add',
          });
          Object.assign(view.launch.members[0]!, { status: 'ready', usable: true });
          Object.assign(view.launch, {
            rosterRevision: 'TEST-R1',
            expected: 3,
            ready: 3,
            status: 'ready',
          });
        },
        restorePending() {
          view.launch.rosterRevision = 'TEST-R2';
          Object.assign(view.launch.members[2]!, {
            generation: 'TEST-carol-restored',
            attemptId: 'TEST-carol-restore',
            status: 'pending-bootstrap',
            nativeReady: false,
            usable: false,
          });
          Object.assign(view.launch, { ready: 2, status: 'partial' });
        },
        offline() {
          store.setState((state) => ({
            memberSpawnStatusesByTeam: {
              [key]: Object.fromEntries(
                Object.entries(state.memberSpawnStatusesByTeam[key]).map(([name, entry]) => [
                  name,
                  { ...entry, status: 'offline' as const, runtimeAlive: false },
                ])
              ),
            },
          }));
        },
      };
    }

    it.each(['original', 'unseen-roster'] as const)(
      'keeps the latest captured Host roster after a deferred %s status result',
      async (lateRoster) => {
        const f = await fixture();
        if (lateRoster === 'unseen-roster') f.add();
        const requestedRun = f.runId();
        const late = await f.control.getProvisioningStatus(requestedRun);
        const deferred = createDeferredPromise<TeamProvisioningProgress>();
        hoisted.getProvisioningStatus.mockReturnValueOnce(deferred.promise);
        const pending = f.store.getState().getProvisioningStatus(requestedRun);

        if (lateRoster === 'original') f.add();
        f.restorePending();
        Object.assign(f.view.launch.members[2]!, {
          status: 'ready',
          nativeReady: true,
          usable: true,
        });
        Object.assign(f.view.launch, { status: 'ready', ready: 3 });
        const latest = await f.control.getProvisioningStatus(f.runId());
        f.store.getState().onProvisioningProgress(latest);
        expect(f.store.getState().currentProvisioningRunIdByTeam[key]).toBe(latest.runId);
        expect(f.store.getState().currentRuntimeRunIdByTeam[key]).toBe(latest.runId);

        const publication = vi.spyOn(f.store.getState(), 'onProvisioningProgress');
        try {
          deferred.resolve(late);
          expect(await pending).toBe(late);
          expect(publication).not.toHaveBeenCalled();
        } finally {
          publication.mockRestore();
        }
        expect(f.store.getState().currentProvisioningRunIdByTeam[key]).toBe(latest.runId);
        expect(f.store.getState().currentRuntimeRunIdByTeam[key]).toBe(latest.runId);
        expect(Object.keys(f.store.getState().provisioningRuns)).toEqual([latest.runId]);

        f.store.getState().onProvisioningProgress({
          ...latest,
          state: 'disconnected',
          message: 'Team launch stopped.',
        });
        expect(getCurrentProvisioningProgressForTeam(f.store.getState(), key)?.state).toBe(
          'disconnected'
        );
        expect(f.store.getState().memberSpawnStatusesByTeam[key]).toBeUndefined();
      }
    );

    it('keeps the newer captured Runtime pin while its provisioning result is still pending', async () => {
      const f = await fixture();
      f.add();
      const intermediateRun = f.runId();
      const intermediateProgress = await f.control.getProvisioningStatus(intermediateRun);
      const intermediate = createDeferredPromise<TeamProvisioningProgress>();
      const latest = createDeferredPromise<TeamProvisioningProgress>();
      hoisted.getProvisioningStatus
        .mockReturnValueOnce(intermediate.promise)
        .mockReturnValueOnce(latest.promise);
      const pending = f.store.getState().getProvisioningStatus(intermediateRun);

      f.restorePending();
      hoisted.getMemberSpawnStatuses.mockResolvedValue(await f.readMembers(key));
      await f.store.getState().fetchMemberSpawnStatuses(key);
      expect(f.store.getState().currentProvisioningRunIdByTeam[key]).toBe(f.initial.runId);
      expect(f.store.getState().currentRuntimeRunIdByTeam[key]).toBe(f.runId());

      const publication = vi.spyOn(f.store.getState(), 'onProvisioningProgress');
      try {
        intermediate.resolve(intermediateProgress);
        expect(await pending).toBe(intermediateProgress);
        expect(publication).not.toHaveBeenCalled();
      } finally {
        publication.mockRestore();
      }
      expect(f.store.getState().currentProvisioningRunIdByTeam[key]).toBe(f.initial.runId);
      expect(f.store.getState().currentRuntimeRunIdByTeam[key]).toBe(f.runId());

      latest.resolve(await f.control.getProvisioningStatus(f.runId()));
      await flushMicrotasks();
      expect(f.store.getState().currentProvisioningRunIdByTeam[key]).toBe(f.runId());
      expect(f.store.getState().currentRuntimeRunIdByTeam[key]).toBe(f.runId());
    });

    it('adopts a fresh roster while its ready lead has an assembling teammate', async () => {
      const f = await fixture('assembling');
      Object.assign(f.view.launch.members[0]!, { status: 'ready', usable: true });
      Object.assign(f.view.launch.members[1]!, {
        status: 'pending-bootstrap',
        nativeReady: false,
        usable: false,
      });
      const original = await f.readMembers(key);
      f.store.setState({
        memberSpawnStatusesByTeam: { [key]: original.statuses },
        memberSpawnSnapshotsByTeam: { [key]: original },
      });
      f.subscribe();
      await vi.advanceTimersByTimeAsync(0);
      expect(f.store.getState().provisioningRuns[f.initial.runId].state).toBe('assembling');
      f.add();
      for (const member of f.view.launch.members)
        Object.assign(member, {
          status: 'ready',
          nativeReady: true,
          usable: true,
        });
      await vi.advanceTimersByTimeAsync(2000);
      expect(f.store.getState().currentRuntimeRunIdByTeam[key]).toBe(f.runId());
      expect(f.store.getState().currentProvisioningRunIdByTeam[key]).toBe(f.runId());
      expect(f.store.getState().provisioningRuns[f.runId()].state).toBe('ready');
      expect(f.store.getState().ignoredRuntimeRunIds).toEqual({ [f.initial.runId]: key });
    });

    it.each(['ready', 'assembling'] as const)(
      'converges the original global poll from a %s predecessor without a new member RPC',
      async (phase) => {
        const f = await fixture(phase);
        const bob = f.store.getState().memberSpawnStatusesByTeam[key].bob;
        f.subscribe();
        await vi.advanceTimersByTimeAsync(0);
        f.add();
        await vi.advanceTimersByTimeAsync(2000);
        const state = f.store.getState();
        expect(state.currentRuntimeRunIdByTeam[key]).toBe(f.runId());
        expect(state.currentProvisioningRunIdByTeam[key]).toBe(f.runId());
        expect(state.provisioningRuns[f.runId()].state).toBe('ready');
        expect(state.memberSpawnSnapshotsByTeam[key].expectedMembers).toEqual(['bob', 'carol']);
        expect(state.memberSpawnStatusesByTeam[key].bob).toEqual(bob);
        expect(state.memberSpawnStatusesByTeam[key].carol.bootstrapConfirmed).toBe(true);
        expect(state.ignoredRuntimeRunIds).toEqual({ [f.initial.runId]: key });
        f.view.launch.observedAtMs! += 2000;
        await vi.advanceTimersByTimeAsync(2000);
        expect(f.delivered.map((progress) => progress.runId)).toEqual([f.initial.runId, f.runId()]);
        expect(
          vi.mocked(f.backend.invoke).mock.calls.map(([request]) => request.operation)
        ).toEqual([
          'team.launch.configuration.read',
          'team.launch.configuration.read',
          'team.launch.configuration.read',
        ]);
        expect(hoisted.getMemberSpawnStatuses).not.toHaveBeenCalled();
      }
    );

    it.each(['before-store', 'after-snapshot'] as const)(
      'redelivers unchanged R1 on the next original poll after %s invalidation',
      async (when) => {
        const f = await fixture();
        let invalidated = false;
        f.subscribe((progress) => {
          if (when === 'before-store' && progress.runId !== f.initial.runId && !invalidated) {
            invalidated = true;
            f.readOrder.invalidateReads(handleId);
          }
        });
        if (when === 'after-snapshot')
          disposers.push(
            f.store.subscribe((state) => {
              if (!invalidated && state.currentRuntimeRunIdByTeam[key] !== f.initial.runId) {
                invalidated = true;
                f.readOrder.invalidateReads(handleId);
              }
            })
          );
        await vi.advanceTimersByTimeAsync(0);
        f.add();
        await vi.advanceTimersByTimeAsync(2000);
        expect(invalidated).toBe(true);
        expect(f.store.getState().currentProvisioningRunIdByTeam[key]).toBe(f.initial.runId);
        expect(f.store.getState().currentRuntimeRunIdByTeam[key]).toBe(
          when === 'before-store' ? f.initial.runId : f.runId()
        );
        expect(f.delivered).toHaveLength(2);
        await vi.advanceTimersByTimeAsync(2000);
        expect(f.store.getState().currentRuntimeRunIdByTeam[key]).toBe(f.runId());
        expect(f.store.getState().currentProvisioningRunIdByTeam[key]).toBe(f.runId());
        expect(f.store.getState().memberSpawnStatusesByTeam[key].carol.bootstrapConfirmed).toBe(
          true
        );
        expect(f.delivered).toHaveLength(3);
        f.view.launch.observedAtMs! += 2000;
        await vi.advanceTimersByTimeAsync(2000);
        expect(f.delivered).toHaveLength(3);
        expect(f.backend.invoke).toHaveBeenCalledTimes(4);
        expect(
          vi
            .mocked(f.backend.invoke)
            .mock.calls.every(([request]) => request.operation === 'team.launch.configuration.read')
        ).toBe(true);
      }
    );

    it('converges from the actual superseding progress read while a prior member read is held', async () => {
      const f = await fixture();
      f.subscribe();
      await vi.advanceTimersByTimeAsync(0);
      f.add();
      const old = structuredClone(f.view);
      const entered = createDeferredPromise<void>();
      const held = createDeferredPromise<BackendOperationResult>();
      vi.mocked(f.backend.invoke).mockImplementationOnce(() => {
        entered.resolve();
        return held.promise;
      });
      const pending = f.readMembers(key);
      const rejected = expect(pending).rejects.toThrow('Stale Host launch read');
      await entered.promise;
      f.restorePending();
      await vi.advanceTimersByTimeAsync(2000);
      held.resolve({ ok: true, value: old });
      await rejected;
      const state = f.store.getState();
      expect(state.currentRuntimeRunIdByTeam[key]).toBe(f.runId());
      expect(state.currentProvisioningRunIdByTeam[key]).toBe(f.runId());
      expect(state.provisioningRuns[f.runId()].state).toBe('assembling');
      expect(state.memberSpawnStatusesByTeam[key].bob.bootstrapConfirmed).toBe(true);
      expect(state.memberSpawnStatusesByTeam[key].carol).toMatchObject({
        status: 'spawning',
        bootstrapConfirmed: false,
      });
      expect(f.backend.invoke).toHaveBeenCalledTimes(3);
      expect(f.delivered.map((progress) => progress.runId)).toEqual([f.initial.runId, f.runId()]);
    });

    it.each(['context', 'mutation', 'launch-read'] as const)(
      'rejects actual direct progress invalidated by %s after await, even with offline members',
      async (change) => {
        const f = await fixture();
        f.add();
        const progress = await f.control.getProvisioningStatus(f.runId());
        if (change === 'context') f.changeContext();
        else if (change === 'mutation') f.readOrder.invalidateReads(handleId);
        else await f.readMembers(key);
        f.offline();
        f.store.getState().onProvisioningProgress(progress);
        expect(f.store.getState().currentRuntimeRunIdByTeam[key]).toBe(f.initial.runId);
        expect(f.store.getState().currentProvisioningRunIdByTeam[key]).toBe(f.initial.runId);
      }
    );

    it.each(['clone', 'plain', 'other-owner', 'changed-run'] as const)(
      'does not grant same-launch handoff to %s progress through the offline fallback',
      async (change) => {
        const f = await fixture();
        f.add();
        let progress = await f.control.getProvisioningStatus(f.runId());
        if (change === 'clone') progress = structuredClone(progress);
        if (change === 'plain') progress = projectHostProvisioningProgress(handleId, f.view);
        if (change === 'other-owner') progress.teamName = hostTeamSelectionKey('TEST-other-owner');
        if (change === 'changed-run')
          progress.runId = hostTeamRunId(handleId, launchId, 'TEST-forged');
        f.offline();
        f.store.getState().onProvisioningProgress(progress);
        expect(f.store.getState().currentRuntimeRunIdByTeam).toEqual({ [key]: f.initial.runId });
        expect(f.store.getState().currentProvisioningRunIdByTeam).toEqual({
          [key]: f.initial.runId,
        });
        expect(Object.keys(f.store.getState().provisioningRuns)).toEqual([f.initial.runId]);
      }
    );

    it('keeps skipped R1 and retired R0 progress from rolling R2 back after its members become offline', async () => {
      const f = await fixture();
      f.add();
      const oldView = structuredClone(f.view);
      const held = await f.control.getProvisioningStatus(f.runId());
      const clone = structuredClone(held);
      f.restorePending();
      f.store.getState().onProvisioningProgress(await f.control.getProvisioningStatus(f.runId()));
      expect(f.store.getState().currentProvisioningRunIdByTeam[key]).toBe(f.runId());
      f.offline();
      for (const progress of [
        held,
        clone,
        projectHostProvisioningProgress(handleId, oldView),
        f.initial,
      ])
        f.store.getState().onProvisioningProgress(progress);
      const state = f.store.getState();
      expect(state.currentRuntimeRunIdByTeam[key]).toBe(f.runId());
      expect(state.currentProvisioningRunIdByTeam[key]).toBe(f.runId());
      expect(state.provisioningRuns[f.runId()].state).toBe('assembling');
      expect(state.ignoredRuntimeRunIds).toEqual({ [f.initial.runId]: key });
      expect(state.ignoredRuntimeRunIds[held.runId]).toBeUndefined();
      expect(state.provisioningRuns[held.runId]).toBeUndefined();
    });

    it('rejects an unseen same-launch progress notification after a fresh ready R2', async () => {
      const f = await fixture();
      f.add();
      const held = await f.control.getProvisioningStatus(f.runId());
      const clone = structuredClone(held);
      f.view.launch.rosterRevision = 'TEST-R2';
      f.view.launch.members[2]!.generation = 'TEST-carol-latest';
      f.view.launch.members[2]!.attemptId = 'TEST-carol-latest-attempt';
      f.store.getState().onProvisioningProgress(await f.control.getProvisioningStatus(f.runId()));
      expect(f.store.getState().provisioningRuns[f.runId()].state).toBe('ready');
      expect(f.store.getState().memberSpawnStatusesByTeam[key].bob.status).toBe('online');

      for (const progress of [held, clone]) f.store.getState().onProvisioningProgress(progress);
      const state = f.store.getState();
      expect(state.currentRuntimeRunIdByTeam[key]).toBe(f.runId());
      expect(state.currentProvisioningRunIdByTeam[key]).toBe(f.runId());
      expect(state.provisioningRuns[f.runId()].state).toBe('ready');
      expect(state.ignoredRuntimeRunIds[held.runId]).toBeUndefined();
      expect(state.provisioningRuns[held.runId]).toBeUndefined();
    });

    it('refuses an actual captured status after the original Team request scope is reset', async () => {
      const f = await fixture();
      f.add();
      const observed = await f.control.getProvisioningStatus(f.runId());
      const deferred = createDeferredPromise<TeamProvisioningProgress>();
      hoisted.getProvisioningStatus.mockReturnValueOnce(deferred.promise);
      const pending = f.store.getState().getProvisioningStatus(observed.runId);
      invalidateTeamLocalStateEpoch(key);
      deferred.resolve(observed);
      await pending;
      const state = f.store.getState();
      expect(state.currentRuntimeRunIdByTeam[key]).toBe(f.initial.runId);
      expect(state.currentProvisioningRunIdByTeam[key]).toBe(f.initial.runId);
      expect(Object.keys(state.provisioningRuns)).toEqual([f.initial.runId]);
    });

    it('keeps each observer clone independent while applying its matching current companion', async () => {
      const f = await fixture();
      f.add();
      disposers.push(
        f.changes.subscribeProgress((_event, progress) => {
          progress.teamName = hostTeamSelectionKey('TEST-changed-listener-owner');
        })
      );
      f.subscribe();
      await vi.advanceTimersByTimeAsync(0);
      expect(f.store.getState().currentRuntimeRunIdByTeam).toEqual({ [key]: f.runId() });
      expect(f.store.getState().currentProvisioningRunIdByTeam).toEqual({ [key]: f.runId() });
      expect(f.delivered[0].teamName).toBe(key);
      expect(f.backend.invoke).toHaveBeenCalledTimes(1);
    });

    it('preserves the existing confirmed Stop projection after a current live-roster handoff', async () => {
      const f = await fixture();
      f.add();
      f.subscribe();
      await vi.advanceTimersByTimeAsync(0);
      expect(f.store.getState().provisioningRuns[f.runId()].state).toBe('ready');
      for (const member of f.view.launch.members)
        Object.assign(member, {
          status: 'failed',
          reason: 'explicit-stop',
          nativeReady: false,
          usable: false,
          controlAvailable: false,
        });
      Object.assign(f.view.launch, { status: 'failed', ready: 0 });
      await vi.advanceTimersByTimeAsync(2000);
      expect(f.store.getState().currentProvisioningRunIdByTeam[key]).toBe(f.runId());
      expect(f.store.getState().provisioningRuns[f.runId()]).toMatchObject({
        state: 'disconnected',
        message: 'Team launch stopped.',
      });
      expect(f.backend.invoke).toHaveBeenCalledTimes(2);
    });
  });
});
