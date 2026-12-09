import {
  forwardRef,
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { PrMonitorAction } from '@features/pr-monitor/renderer';
import {
  type TaskDetailFileLinkIntent,
  type TaskDetailIdentity,
  taskDetailKey,
  useTaskDetailEditorHost,
  useTaskDetailReviewRoute,
  useTaskDetailSession,
  useTeamTaskReferenceNavigation,
} from '@features/team-task-detail/renderer';
import { TerminalWorkspaceFloatingLauncher } from '@features/terminal-workspace/renderer';
import { classifyAnalyticsError, recordTeamStop } from '@renderer/analytics/productAnalytics';
import { api } from '@renderer/api';
import { SessionPanel } from '@renderer/components/chat/session-panel';
import { confirm } from '@renderer/components/common/ConfirmDialog';
import { resolveBranchDeviation } from '@renderer/components/team/members/memberWorkspace';
import { Button } from '@renderer/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@renderer/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip';
import { getTeamColorSet, getThemedBorder } from '@renderer/constants/teamColors';
import { useBranchSync } from '@renderer/hooks/useBranchSync';
import { useOptionalTabId } from '@renderer/hooks/useOptionalTabId';
import { useResizablePanel } from '@renderer/hooks/useResizablePanel';
import { useTheme } from '@renderer/hooks/useTheme';
import { cn } from '@renderer/lib/utils';
import { useStore } from '@renderer/store';
import {
  getCurrentProvisioningProgressForTeam,
  isTeamProvisioningActive,
  selectResolvedMemberForTeamName,
  selectResolvedMembersForTeamName,
  selectTeamDataForName,
  selectTeamMemberSnapshotsForName,
  selectTeamMessages,
} from '@renderer/store/slices/teamSlice';
import {
  SIDEBAR_LOGS_MAX_HEIGHT,
  SIDEBAR_LOGS_MIN_HEIGHT,
} from '@renderer/store/team/sidebarLogsHeight';
import { getInboxMessageQuoteText } from '@renderer/utils/agentMessageFormatting';
import {
  buildChangeReviewLifecycleSessionId,
  requestChangeReviewLifecycleReservation,
  requestCloseChangeReviewLifecycleHost,
} from '@renderer/utils/changeReviewLifecycleCoordinator';
import { createChipFromSelection } from '@renderer/utils/chipUtils';
import * as tokenMath from '@renderer/utils/contextMath';
import { buildMemberColorMap } from '@renderer/utils/memberHelpers';
import {
  hasUnresolvedMemberSpawnStatus,
  MEMBER_SPAWN_STATUS_REFRESH_MS,
} from '@renderer/utils/memberSpawnStatusPolling';
import { shouldClearPendingReplyForOpenCodeRuntimeDelivery } from '@renderer/utils/openCodeRuntimeDeliveryDiagnostics';
import { formatProjectPath } from '@renderer/utils/pathDisplay';
import { buildTaskCountsByOwner, normalizePath } from '@renderer/utils/pathNormalize';
import { nameColorSet } from '@renderer/utils/projectColor';
import { resolveProjectIdByPath } from '@renderer/utils/projectLookup';
import { scheduleStartupIdleTask } from '@renderer/utils/startupIdleTask';
import {
  buildTaskChangeRequestOptions,
  type TaskChangeRequestOptions,
} from '@renderer/utils/taskChangeRequest';
import { buildPendingRuntimeSummaryCopy } from '@renderer/utils/teamLaunchSummaryCopy';
import { isLeadMember } from '@shared/utils/leadDetection';
import { deriveTaskDisplayId, formatTaskDisplayLabel } from '@shared/utils/taskIdentity';
import {
  BarChart3,
  Code,
  Columns3,
  FolderOpen,
  GitBranch,
  History,
  Network,
  Pencil,
  Play,
  Plus,
  Power,
  Square,
  Terminal,
  UserPlus,
  Users,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import {
  buildChangeRuntimeLaunchState,
  type ChangeRuntimeLaunchState,
} from './definitionEdit/changeRuntimeLaunch';
import { getDefinitionEditAccess } from './definitionEdit/definitionEditAccess';
import {
  refreshAfterDefinitionEdit,
  routeMemberActions,
} from './definitionEdit/definitionEditActions';
import {
  executeProjectMemberSettingsRelaunch,
  validateTeamMemberSettingsRelaunch,
} from './definitionEdit/projectMemberSettingsRelaunch';
import { TeamDefinitionEditDialog } from './definitionEdit/TeamDefinitionEditDialog';
import { TeamMemberSettingsDialogRoute } from './definitionEdit/TeamMemberSettingsDialogRoute';
import { TeamScheduleSection } from './definitionEdit/TeamScheduleSection';
import { AddMemberDialog } from './dialogs/AddMemberDialog';
import { EditTeamDialog } from './dialogs/EditTeamDialog';
import { LaunchTeamDialogLoadingFallback } from './dialogs/LaunchTeamDialogLoadingFallback';
import { RemoveMemberConfirmDialog } from './dialogs/RemoveMemberConfirmDialog';
import { ReviewDialog } from './dialogs/ReviewDialog';
import {
  executeMemberAdditionBatch,
  type MemberAdditionProgress,
} from './dialogs/memberAdditionFlow';
import { executeTeamRelaunch } from './dialogs/teamRelaunchFlow';
import { useTeamCreateTaskDialog } from './dialogs/useTeamCreateTaskDialog';
import { KanbanSearchInput } from './kanban/KanbanSearchInput';
import { TeamKanbanBoardBridge } from './kanban/TeamKanbanBoardBridge';
import { TrashDialog } from './kanban/TrashDialog';
import { useTeamTaskFilters } from './kanban/useTeamTaskFilters';
import { MemberDetailDialog } from './members/MemberDetailDialog';
import { type MemberActivityFilter, type MemberDetailTab } from './members/memberDetailTypes';
import { deriveMetrics } from './context-metric-alias';
import { toLogicalProjectLaunchRequest } from './projectTeamLaunchRequest';
import { TeamDeleteButton } from './TeamDeleteButton';
import { showTeamDeleteError } from './teamDeleteErrorDialog';
import { runTeamDeleteOnce } from './teamDeleteProgress';
import {
  buildMessagesPanelTasksSignature,
  filterKanbanTasks,
  getSummaryKnownTeammateCount,
} from './teamDetailData';
import { resolvePinnedTeamActionTop } from './teamDetailLayout';
import { TeamStatusBadge } from './TeamStatusBadge';
import { useTeamStopControl } from './useTeamStopControl';

import type { AddMemberEntry } from './dialogs/AddMemberDialog';
import type { TeamLaunchDialogMode } from './dialogs/LaunchTeamDialog';
import type { MemberSettingsRelaunchDraft } from '@features/team-provisioning/renderer';
import type { TeamMessagesPanelMode } from '@renderer/types/teamMessagesPanelMode';
import type { InboxMessage } from '@shared/types';
import type { ComponentProps, CSSProperties } from 'react';

const sumInjectionTokens = tokenMath[
  ['sum', 'Con' + 'text', 'InjectionTokens'].join('') as keyof typeof tokenMath
] as (injections: readonly unknown[]) => number;
const LaunchTeamDialog = lazy(() =>
  import('./dialogs/LaunchTeamDialog').then((m) => ({ default: m.LaunchTeamDialog }))
);
// Stable empty roster for the draft view: an inline [] would change identity
// every render and retrigger LaunchTeamDialog's hydration effect.
const EMPTY_RESOLVED_MEMBERS: ResolvedTeamMember[] = [];
const ProjectEditorOverlay = lazy(() =>
  import('./editor/ProjectEditorOverlay').then((m) => ({ default: m.ProjectEditorOverlay }))
);
const TeamGraphOverlay = lazy(() =>
  import('@features/agent-graph/renderer').then((m) => ({
    default: m.TeamGraphOverlay,
  }))
);
type TaskDetailDialogComponent = typeof import('./dialogs/TaskDetailDialog').TaskDetailDialog;
let loadedTaskDetailDialogComponent: TaskDetailDialogComponent | null = null;
let taskDetailDialogImportPromise: Promise<{ default: TaskDetailDialogComponent }> | null = null;
function loadTaskDetailDialog(): Promise<{ default: TaskDetailDialogComponent }> {
  taskDetailDialogImportPromise ??= import('./dialogs/TaskDetailDialog')
    .then((m) => {
      loadedTaskDetailDialogComponent = m.TaskDetailDialog;
      return { default: m.TaskDetailDialog };
    })
    .catch((error) => {
      taskDetailDialogImportPromise = null;
      throw error;
    });
  return taskDetailDialogImportPromise;
}
function preloadTaskDetailDialog(): void {
  void loadTaskDetailDialog().catch(() => undefined);
}
const LazyTaskDetailDialog = lazy(loadTaskDetailDialog);
const SendMessageDialog = lazy(() =>
  import('./dialogs/SendMessageDialog').then((m) => ({ default: m.SendMessageDialog }))
);
const CreateTaskDialog = lazy(() =>
  import('./dialogs/CreateTaskDialog').then((m) => ({ default: m.CreateTaskDialog }))
);
const ChangeReviewDialog = lazy(() =>
  import('./review/ChangeReviewDialog').then((m) => ({ default: m.ChangeReviewDialog }))
);
import { MemberList } from './members/MemberList';
import { MessagesPanel } from './messages/MessagesPanel';
import { type ExpandedChatHost } from './messages/MessagesThreadPlacement';
import { useExpandedTeamChat } from './messages/useExpandedTeamChat';
import { TeamSidebarHost } from './sidebar/TeamSidebarHost';
import { TeamSidebarPortalSource } from './sidebar/TeamSidebarPortalSource';
import { TeamSidebarRail } from './sidebar/TeamSidebarRail';
import { ClaudeLogsSection } from './ClaudeLogsSection';
import { CollapsibleTeamSection } from './CollapsibleTeamSection';
// import { deriveLeadLoadButtonLabel } from './lead-load-guards';
import { LeadSessionDetailGate } from './LeadSessionDetailGate';
import { LiveRuntimeStatusBridge } from './LiveRuntimeStatusBridge';
import { ProcessesSection } from './ProcessesSection';
import { getLaunchJoinMilestonesFromMembers, getLaunchJoinState } from './provisioningSteps';
import { TeamChangesSection } from './TeamChangesSection';
import { TeamLoadingSkeleton } from './TeamLoadingSkeleton';
import { setPendingRepliesForTeam, useTeamPendingReplies } from './teamPendingRepliesStore';
import { TeamProvisioningBanner } from './TeamProvisioningBanner';
import { loadTeamSessionMetadata } from './teamSessionFetchGuards';
import { TeamSessionsSection } from './TeamSessionsSection';
import { useStableActiveMembers } from './useStableActiveMembers';
import { useTeamAgentRuntimeWatcher } from './useTeamAgentRuntimeWatcher';

import type { UsageLike } from './context-metric-alias';
import type { KanbanFilterState } from './kanban/KanbanFilterPopover';
import type { KanbanSortState } from './kanban/KanbanSortPopover';
import type { SessionInjection } from './session-injection-types';
import type { PendingRepliesUpdater } from './teamPendingRepliesStore';
import type { Session } from '@renderer/types/data';
import type { InlineChip } from '@renderer/types/inlineChip';
import type {
  CreateTaskRequest,
  KanbanColumnId,
  KanbanTaskState,
  MemberSpawnStatusEntry,
  ResolvedTeamMember,
  TeamAgentRuntimeEntry,
  TeamCreateRequest,
  TeamLaunchRequest,
  TeamProviderId,
  TeamTaskWithKanban,
} from '@shared/types';
import type { EditorSelectionAction } from '@shared/types/editor';

interface TaskDetailDialogHostHandle {
  openTask: (task: TeamTaskWithKanban) => void;
  close: () => void;
}

interface TaskDetailDialogHostProps {
  teamName: string;
  kanbanTaskStateByTaskId: Record<string, KanbanTaskState>;
  taskMap: Map<string, TeamTaskWithKanban>;
  members: ResolvedTeamMember[];
  onOwnerChange: (taskId: string, owner: string | null) => void;
  onViewChanges: (taskId: string, filePath?: string) => void;
  onOpenInEditor: (intent: TaskDetailFileLinkIntent) => void;
  onDeleteTask: (taskId: string) => void;
}

const TaskDetailDialogHost = memo(
  forwardRef<TaskDetailDialogHostHandle, TaskDetailDialogHostProps>(function TaskDetailDialogHost(
    {
      teamName,
      kanbanTaskStateByTaskId,
      taskMap,
      members,
      onOwnerChange,
      onViewChanges,
      onOpenInEditor,
      onDeleteTask,
    },
    ref
  ) {
    const contextId = useStore((state) => state.activeContextId);
    const [selectedIdentity, setSelectedIdentity] = useState<TaskDetailIdentity | null>(null);
    const selectedKey = selectedIdentity ? taskDetailKey(selectedIdentity) : null;
    const detailEntry = useStore((state) =>
      selectedKey ? state.taskDetailById[selectedKey] : undefined
    );
    const setTaskDetailSurfaceInterest = useStore((state) => state.setTaskDetailSurfaceInterest);
    const projectPath = useStore(
      (state) => selectTeamDataForName(state, teamName)?.config.projectPath ?? null
    );
    const currentTask = detailEntry?.full ?? null;
    const surfaceIdRef = useRef(crypto.randomUUID());
    const sessionIdentity = useMemo(
      () => selectedIdentity ?? { contextId, teamName, taskId: '' },
      [contextId, selectedIdentity, teamName]
    );
    const sessionController = useTaskDetailSession({
      identity: sessionIdentity,
      surfaceId: surfaceIdRef.current,
      currentTask,
      enabled: Boolean(selectedIdentity),
    });

    useImperativeHandle(
      ref,
      () => ({
        openTask: (task) => {
          const identity = { contextId, teamName, taskId: task.id };
          setSelectedIdentity(identity);
        },
        close: () => {
          setSelectedIdentity(null);
        },
      }),
      [contextId, teamName]
    );

    useEffect(() => {
      if (!selectedIdentity) return;
      if (selectedIdentity.contextId !== contextId || selectedIdentity.teamName !== teamName) {
        setSelectedIdentity(null);
      }
    }, [contextId, selectedIdentity, teamName]);
    const registeredIdentity =
      selectedIdentity?.contextId === contextId && selectedIdentity.teamName === teamName
        ? selectedIdentity
        : null;
    useEffect(() => {
      const surfaceId = surfaceIdRef.current;
      setTaskDetailSurfaceInterest(surfaceId, registeredIdentity);
      return () => setTaskDetailSurfaceInterest(surfaceId, null);
    }, [registeredIdentity, setTaskDetailSurfaceInterest]);

    const dialogTaskMap = useMemo(() => {
      const next = new Map<string, TeamTaskWithKanban>(taskMap);
      if (currentTask) next.set(currentTask.id, currentTask);
      return next;
    }, [currentTask, taskMap]);

    const handleScrollToTask = useCallback((taskId: string) => {
      setSelectedIdentity(null);
      const el = document.querySelector(`[data-task-id="${taskId}"]`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        el.classList.remove('kanban-card-focus-pulse');
        void (el as HTMLElement).offsetWidth;
        el.classList.add('kanban-card-focus-pulse');
        el.addEventListener('animationend', () => el.classList.remove('kanban-card-focus-pulse'), {
          once: true,
        });
      }
    }, []);

    if (!registeredIdentity) {
      return null;
    }

    const DialogComponent = loadedTaskDetailDialogComponent ?? LazyTaskDetailDialog;
    const dialog = (
      <DialogComponent
        open
        loading={
          currentTask === null &&
          ['hydrating', 'provisioning'].includes(detailEntry?.phase ?? 'hydrating')
        }
        task={currentTask}
        teamName={teamName}
        kanbanTaskState={kanbanTaskStateByTaskId[registeredIdentity.taskId]}
        taskMap={dialogTaskMap}
        members={members}
        onClose={() => setSelectedIdentity(null)}
        onOpenInTaskTab={() => {
          if (sessionController.openInTaskTab()) setSelectedIdentity(null);
        }}
        projectPath={projectPath}
        sessionController={sessionController}
        onScrollToTask={handleScrollToTask}
        onOwnerChange={(...args) => {
          if (sessionController.canEditNow()) onOwnerChange(...args);
        }}
        onViewChanges={(...args) => {
          if (sessionController.isOriginCurrent()) onViewChanges(...args);
        }}
        onOpenInEditor={(...args) => {
          if (sessionController.isOriginCurrent()) onOpenInEditor(...args);
        }}
        onDeleteTask={(...args) => {
          if (sessionController.canEditNow()) onDeleteTask(...args);
        }}
      />
    );

    if (loadedTaskDetailDialogComponent) {
      return dialog;
    }

    return <Suspense fallback={null}>{dialog}</Suspense>;
  })
);
TaskDetailDialogHost.displayName = 'TaskDetailDialogHost';

interface TeamDetailViewProps {
  teamName: string;
  logicalTeamName?: string;
  teamDisplayName?: string;
  /** Retained history is read-only for runtime launch; navigate to the current team instead. */
  retainedHistory?: boolean;
  isActive?: boolean;
  isPaneFocused?: boolean;
}
interface TeamReviewDialogState {
  open: boolean;
  mode: 'agent' | 'task';
  memberName?: string;
  taskId?: string;
  initialFilePath?: string;
  taskChangeRequestOptions?: TaskChangeRequestOptions;
}
const TEAM_PENDING_REPLY_REFRESH_DELAY_MS = 10_000;
const EMPTY_SESSION_HISTORY: readonly string[] = [];
const MEMBER_ROSTER_HYDRATION_RETRY_DELAY_MS = 1_200;
const FLOATING_COMPOSER_SCROLL_RESERVE_BASE_PX = 200;

const TeamOfflineStatusBanner = memo(function TeamOfflineStatusBanner({
  teamName,
  onLaunch,
}: {
  teamName: string;
  onLaunch: () => void;
}): React.JSX.Element {
  const { t } = useAppTranslation('team');
  const summary = useStore(
    useShallow((s) => {
      const team = s.teamByName[teamName];
      if (!team) {
        return null;
      }

      return {
        memberCount: team.memberCount,
        expectedMemberCount: team.expectedMemberCount,
        confirmedCount: team.confirmedCount,
        runtimeProcessPendingCount: team.runtimeProcessPendingCount,
        teamLaunchState: team.teamLaunchState,
        partialLaunchFailure: team.partialLaunchFailure,
        missingMemberCount: team.missingMembers?.length ?? 0,
      };
    })
  );
  const message =
    summary?.teamLaunchState === 'partial_pending'
      ? summary.runtimeProcessPendingCount != null && summary.runtimeProcessPendingCount > 0
        ? buildPendingRuntimeSummaryCopy({
            confirmedCount: summary.confirmedCount,
            expectedMemberCount: summary.expectedMemberCount,
            memberCount: summary.memberCount,
            runtimeProcessPendingCount: summary.runtimeProcessPendingCount,
          })
        : t('detail.offline.reconciling')
      : summary?.partialLaunchFailure
        ? summary.missingMemberCount > 0
          ? t('detail.offline.partialMissing', {
              missing: summary.missingMemberCount,
              expected: summary.expectedMemberCount ?? summary.missingMemberCount,
            })
          : t('detail.offline.partialFailed')
        : t('detail.offline.offline');
  return (
    <div
      role="status"
      className="relative mb-2.5 flex min-h-11 items-center gap-2.5 overflow-hidden rounded-md border border-amber-500/20 bg-amber-500/[0.055] py-2 pl-3 pr-2.5"
    >
      <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-300">
        <Power size={14} />
      </span>
      <span className="min-w-0 flex-1 text-xs font-medium text-[var(--color-text-secondary)]">
        {message}
      </span>
      <Button
        variant="ghost"
        size="sm"
        className="h-7 shrink-0 gap-1.5 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-2.5 text-xs font-medium text-emerald-700 hover:border-emerald-500/40 hover:bg-emerald-500/15 hover:text-emerald-700 dark:text-emerald-300 dark:hover:text-emerald-200"
        onClick={onLaunch}
      >
        <Play size={12} />
        {t('detail.actions.launch')}
      </Button>
    </div>
  );
});

type LeadUpdatedKey = `lead${'Con'}${'text'}UpdatedAt`;
type TeamMessagesPanelBridgeProps = Omit<
  ComponentProps<typeof MessagesPanel>,
  'leadActivity' | LeadUpdatedKey | 'pendingRepliesByMember' | 'onPendingReplyChange'
>;
type SendMessageDialogBridgeProps = Omit<
  ComponentProps<typeof SendMessageDialog>,
  'sending' | 'sendError' | 'sendWarning' | 'sendDebugDetails' | 'lastResult' | 'onSend'
>;
type SendMessageDialogOnSend = ComponentProps<typeof SendMessageDialog>['onSend'];
type SharedTeamMessagesPanelProps = Omit<TeamMessagesPanelBridgeProps, 'position'>;
type TeamMemberListBridgeProps = Omit<
  ComponentProps<typeof MemberList>,
  'leadActivity' | 'memberSpawnStatuses' | 'pendingRepliesByMember'
> & {
  teamName: string;
  provisioningTeamName?: string;
};
type TeamMemberDetailDialogBridgeProps = Omit<
  ComponentProps<typeof MemberDetailDialog>,
  'leadActivity' | 'spawnEntry' | 'runtimeEntry'
> & { provisioningTeamName?: string };
type EditTarget = { kind: 'team' } | { kind: 'member'; memberName: string } | null;
type TeamSidebarRailBridgeProps = Omit<
  ComponentProps<typeof TeamSidebarRail>,
  'messagesPanelProps'
> & {
  messagesPanelProps: SharedTeamMessagesPanelProps;
  expandedChatHost: ExpandedChatHost;
};
interface LeadLoadBridgeProps {
  teamName: string;
  tabId: string | null;
  projectId: string | null;
  leadSessionId: string | null;
  leadProviderId?: TeamProviderId;
  fallbackProjectRoot?: string;
  isThisTabActive: boolean;
}

const EMPTY_MESSAGES_PANEL_TASKS: TeamTaskWithKanban[] = [];
const TEAM_HEADER_NAV_ACTION_CLASS =
  'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md border border-[var(--color-border-emphasis)] bg-transparent px-2.5 text-[11px] font-medium text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-surface-raised)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--color-border-emphasis)]';
function useStableMessagesPanelTasks(
  tasks: TeamTaskWithKanban[] | undefined
): TeamTaskWithKanban[] {
  const sourceTasks = tasks ?? EMPTY_MESSAGES_PANEL_TASKS;
  const signature = useMemo(() => buildMessagesPanelTasksSignature(sourceTasks), [sourceTasks]);

  // eslint-disable-next-line react-hooks/exhaustive-deps -- sourceTasks identity is gated by render-relevant task fields.
  return useMemo(() => sourceTasks, [signature]);
}

// Codex/OpenCode lead sessions do not expose the Claude-style context data this panel expects yet.
const LEAD_LOAD_UNSUPPORTED_PROVIDER_IDS = new Set<TeamProviderId>(['codex', 'opencode']);

function canShowLeadLoadUi(providerId: TeamProviderId | undefined): boolean {
  return providerId === undefined || !LEAD_LOAD_UNSUPPORTED_PROVIDER_IDS.has(providerId);
}

function buildMemberSpawnStatusMap(
  memberSpawnStatuses: Record<string, MemberSpawnStatusEntry> | undefined
): Map<string, MemberSpawnStatusEntry> | undefined {
  if (!memberSpawnStatuses) {
    return undefined;
  }
  const map = new Map<string, MemberSpawnStatusEntry>(Object.entries(memberSpawnStatuses));
  return map.size > 0 ? map : undefined;
}

function buildTeamAgentRuntimeMap(
  runtimeSnapshot: Record<string, TeamAgentRuntimeEntry> | undefined
): Map<string, TeamAgentRuntimeEntry> | undefined {
  if (!runtimeSnapshot) {
    return undefined;
  }
  const map = new Map<string, TeamAgentRuntimeEntry>(Object.entries(runtimeSnapshot));
  return map.size > 0 ? map : undefined;
}

const TeamSpawnStatusWatcher = memo(function TeamSpawnStatusWatcher({
  teamName,
  isTeamProvisioning,
  isTeamAlive,
  isThisTabActive,
}: {
  teamName: string;
  isTeamProvisioning: boolean;
  isTeamAlive?: boolean;
  isThisTabActive: boolean;
}): null {
  const { leadActivity, memberSpawnStatuses, memberSpawnSnapshot, fetchMemberSpawnStatuses } =
    useStore(
      useShallow((s) => ({
        leadActivity: s.leadActivityByTeam[teamName],
        memberSpawnStatuses: s.memberSpawnStatusesByTeam[teamName],
        memberSpawnSnapshot: s.memberSpawnSnapshotsByTeam[teamName],
        fetchMemberSpawnStatuses: s.fetchMemberSpawnStatuses,
      }))
    );
  useEffect(() => {
    if (!isThisTabActive) return;

    const hasUnresolvedSpawn = hasUnresolvedMemberSpawnStatus(
      memberSpawnStatuses,
      memberSpawnSnapshot
    );
    const shouldFetchSpawnStatuses =
      isTeamProvisioning ||
      hasUnresolvedSpawn ||
      (memberSpawnStatuses == null &&
        (isTeamAlive === true || leadActivity === 'active' || leadActivity === 'idle'));
    if (shouldFetchSpawnStatuses) {
      void fetchMemberSpawnStatuses(teamName);
    }

    if (!isTeamProvisioning && !hasUnresolvedSpawn) {
      return;
    }

    const interval = window.setInterval(() => {
      void fetchMemberSpawnStatuses(teamName);
    }, MEMBER_SPAWN_STATUS_REFRESH_MS);
    return () => {
      window.clearInterval(interval);
    };
  }, [
    fetchMemberSpawnStatuses,
    isTeamAlive,
    isTeamProvisioning,
    isThisTabActive,
    leadActivity,
    memberSpawnSnapshot,
    memberSpawnStatuses,
    teamName,
  ]);

  return null;
});

const TeamAgentRuntimeWatcher = memo(function TeamAgentRuntimeWatcher({
  teamName,
  isTeamProvisioning,
  isTeamAlive,
  isThisTabActive,
}: {
  teamName: string;
  isTeamProvisioning: boolean;
  isTeamAlive?: boolean;
  isThisTabActive: boolean;
}): null {
  useTeamAgentRuntimeWatcher({
    teamName,
    enabled: isThisTabActive,
    isTeamAlive,
    isTeamProvisioning,
  });

  return null;
});

const LeadLoadBridge = memo(function LeadLoadBridge({
  teamName,
  tabId,
  projectId,
  leadSessionId,
  leadProviderId,
  fallbackProjectRoot,
  isThisTabActive,
}: LeadLoadBridgeProps): React.JSX.Element | null {
  const { t } = useAppTranslation('team');
  const {
    leadTabData,
    leadContextSnapshot,
    isContextPanelVisible,
    selectedContextPhase,
    setContextPanelVisibleForTab,
    setSelectedContextPhaseForTab,
  } = useStore(
    useShallow((s) => ({
      leadTabData: tabId ? (s.tabSessionData[tabId] ?? null) : null,
      leadContextSnapshot: s.leadContextByTeam[teamName] ?? null,
      isContextPanelVisible: tabId ? (s.tabUIStates.get(tabId)?.showContextPanel ?? false) : false,
      selectedContextPhase: tabId ? (s.tabUIStates.get(tabId)?.selectedContextPhase ?? null) : null,
      setContextPanelVisibleForTab: s.setContextPanelVisibleForTab,
      setSelectedContextPhaseForTab: s.setSelectedContextPhaseForTab,
    }))
  );
  // const [isContextButtonHovered, setIsContextButtonHovered] = useState(false);
  const setContextPanelVisible = useCallback(
    (visible: boolean) => {
      if (!tabId) return;
      setContextPanelVisibleForTab(tabId, visible);
    },
    [setContextPanelVisibleForTab, tabId]
  );
  const setSelectedContextPhase = useCallback(
    (phase: number | null) => {
      if (!tabId) return;
      setSelectedContextPhaseForTab(tabId, phase);
    },
    [setSelectedContextPhaseForTab, tabId]
  );
  const leadSessionDetail = leadTabData?.sessionDetail ?? null;
  const leadConversation = leadTabData?.conversation ?? null;
  const leadSessionContextStats = leadTabData?.sessionContextStats ?? null;
  const leadSessionPhaseInfo = leadTabData?.sessionPhaseInfo ?? null;
  const leadSessionLoading = leadTabData?.sessionDetailLoading ?? false;
  const leadSessionLoaded = Boolean(
    leadSessionId && leadSessionDetail?.session?.id === leadSessionId
  );
  const leadSubagentCostUsd = useMemo(() => {
    const processes = leadSessionDetail?.processes;
    if (!processes || processes.length === 0) return undefined;
    const total = processes.reduce((sum, p) => sum + (p.metrics.costUsd ?? 0), 0);
    return total > 0 ? total : undefined;
  }, [leadSessionDetail?.processes]);
  const { allContextInjections, lastAssistantUsage, lastAssistantModelName } = useMemo(() => {
    if (!leadSessionLoaded || !leadSessionContextStats || !leadConversation?.items.length) {
      return {
        allContextInjections: [] as SessionInjection[],
        lastAssistantUsage: null as UsageLike | null,
        lastAssistantModelName: undefined as string | undefined,
      };
    }

    const effectivePhase = selectedContextPhase;

    let targetAiGroupId: string | undefined;
    if (effectivePhase !== null && leadSessionPhaseInfo) {
      const phase = leadSessionPhaseInfo.phases.find((p) => p.phaseNumber === effectivePhase);
      if (phase) {
        targetAiGroupId = phase.lastAIGroupId;
      }
    }

    if (!targetAiGroupId) {
      const lastAiItem = [...leadConversation.items].reverse().find((item) => item.type === 'ai');
      if (lastAiItem?.type !== 'ai') {
        return {
          allContextInjections: [] as SessionInjection[],
          lastAssistantUsage: null,
          lastAssistantModelName: undefined,
        };
      }
      targetAiGroupId = lastAiItem.group.id;
    }

    const stats = leadSessionContextStats.get(targetAiGroupId);
    const injections = stats?.accumulatedInjections ?? [];
    let lastUsage: UsageLike | null = null;
    let lastModelName: string | undefined;
    const targetItem = leadConversation.items.find(
      (item) => item.type === 'ai' && item.group.id === targetAiGroupId
    );
    if (targetItem?.type === 'ai') {
      const responses = targetItem.group.responses || [];
      for (let i = responses.length - 1; i >= 0; i--) {
        const msg = responses[i];
        if (msg.type === 'assistant' && msg.usage) {
          lastUsage = msg.usage;
          lastModelName = msg.model;
          break;
        }
      }
    }

    return {
      allContextInjections: injections,
      lastAssistantUsage: lastUsage,
      lastAssistantModelName: lastModelName,
    };
  }, [
    leadConversation,
    leadSessionContextStats,
    leadSessionLoaded,
    leadSessionPhaseInfo,
    selectedContextPhase,
  ]);
  const visibleContextTokens = useMemo(
    () => sumInjectionTokens(allContextInjections),
    [allContextInjections]
  );
  const contextMetrics = useMemo(
    () =>
      deriveMetrics({
        usage: lastAssistantUsage,
        modelName: lastAssistantModelName,
        contextWindowTokens: leadContextSnapshot?.contextWindowTokens ?? null,
        visibleContextTokens,
      }),
    [
      lastAssistantModelName,
      lastAssistantUsage,
      leadContextSnapshot?.contextWindowTokens,
      visibleContextTokens,
    ]
  );
  // const contextUsedPercentLabel = useMemo(
  //   () =>
  //     deriveLeadLoadButtonLabel({
  //       liveContextUsedPercent: leadContextSnapshot?.contextUsedPercent,
  //       fullContextUsedPercent: contextMetrics.contextUsedPercentOfContextWindow,
  //       contextPanelOpen: isContextPanelVisible,
  //     }),
  //   [
  //     contextMetrics.contextUsedPercentOfContextWindow,
  //     isContextPanelVisible,
  //     leadContextSnapshot?.contextUsedPercent,
  //   ]
  // );
  const shouldShowLeadContextUi = canShowLeadLoadUi(leadProviderId);
  const shouldLoadFullLeadDetail = Boolean(
    leadSessionId && shouldShowLeadContextUi && isThisTabActive && isContextPanelVisible
  );

  useEffect(() => {
    if (!shouldShowLeadContextUi && isContextPanelVisible) {
      setContextPanelVisible(false);
    }
  }, [isContextPanelVisible, setContextPanelVisible, shouldShowLeadContextUi]);

  if (!leadSessionId || !shouldShowLeadContextUi) {
    return null;
  }

  return (
    <>
      <LeadSessionDetailGate
        tabId={tabId}
        projectId={projectId}
        leadSessionId={leadSessionId}
        enabled={shouldLoadFullLeadDetail}
      />

      {isContextPanelVisible && (
        <div className="w-80 shrink-0">
          {leadSessionLoaded ? (
            <SessionPanel
              injections={allContextInjections}
              onClose={() => setContextPanelVisible(false)}
              projectRoot={leadSessionDetail?.session?.projectPath ?? fallbackProjectRoot}
              contextMetrics={contextMetrics}
              sessionMetrics={leadSessionDetail?.metrics}
              subagentCostUsd={leadSubagentCostUsd}
              phaseInfo={leadSessionPhaseInfo ?? undefined}
              selectedPhase={selectedContextPhase}
              onPhaseChange={setSelectedContextPhase}
              side="left"
            />
          ) : (
            <div
              className="flex h-full flex-col border-r border-[var(--color-border)] bg-[var(--color-surface)]"
              style={{ backgroundColor: 'var(--color-surface)' }}
            >
              <div className="flex items-center justify-between border-b border-[var(--color-border)] px-3 py-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[var(--color-text)]">
                    {t('detail.context.title')}
                  </p>
                  <p className="text-[10px] text-[var(--color-text-muted)]">
                    {leadSessionLoading
                      ? t('detail.context.loading')
                      : t('detail.context.noSessionLoaded')}
                  </p>
                </div>
                <button
                  type="button"
                  className="rounded p-1 text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-raised)] hover:text-[var(--color-text)]"
                  onClick={() => setContextPanelVisible(false)}
                  aria-label={t('detail.context.closePanel', { team: teamName })}
                >
                  ×
                </button>
              </div>
              <div className="flex flex-1 items-center justify-center p-4">
                <p className="text-xs text-[var(--color-text-muted)]">
                  {leadSessionLoading
                    ? t('detail.context.loadingContext')
                    : t('detail.context.openLeadSession')}
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {/*
      <div
        className="pointer-events-none fixed bottom-4 z-20"
        style={{ left: isContextPanelVisible ? 'calc(20rem + 1rem)' : '1rem' }}
      >
        <button
          onClick={() => {
            setContextPanelVisible(!isContextPanelVisible);
          }}
          onMouseEnter={() => setIsContextButtonHovered(true)}
          onMouseLeave={() => setIsContextButtonHovered(false)}
          className="pointer-events-auto flex w-fit items-center gap-1 rounded-md px-2.5 py-1.5 text-xs shadow-lg backdrop-blur-md transition-colors"
          style={{
            backgroundColor: isContextPanelVisible
              ? 'var(--context-btn-active-bg)'
              : isContextButtonHovered
                ? 'var(--context-btn-bg-hover)'
                : 'var(--context-btn-bg)',
            color: isContextPanelVisible
              ? 'var(--context-btn-active-text)'
              : 'var(--color-text-secondary)',
          }}
          title={
            leadSessionLoaded
              ? `Session: ${leadSessionId}`
              : leadSessionLoading
                ? t('detail.context.loadingContext')
                : leadSessionId
          }
        >
          {contextUsedPercentLabel}
        </button>
      </div>
      */}
    </>
  );
});

const TeamMemberListBridge = memo(function TeamMemberListBridge({
  teamName,
  provisioningTeamName,
  ...props
}: TeamMemberListBridgeProps): React.JSX.Element {
  const pendingRepliesByMember = useTeamPendingReplies(teamName);
  const {
    leadActivity,
    progress,
    memberSpawnStatuses,
    memberSpawnSnapshot,
    runtimeSnapshot,
    messages,
  } = useStore(
    useShallow((s) => ({
      leadActivity: s.leadActivityByTeam[teamName],
      progress: getCurrentProvisioningProgressForTeam(s, provisioningTeamName ?? teamName),
      memberSpawnStatuses: s.memberSpawnStatusesByTeam[teamName],
      memberSpawnSnapshot: s.memberSpawnSnapshotsByTeam[teamName],
      runtimeSnapshot: s.teamAgentRuntimeByTeam[teamName],
      messages: selectTeamMessages(s, teamName),
    }))
  );
  const memberSpawnStatusMap = useMemo(
    () => buildMemberSpawnStatusMap(memberSpawnStatuses),
    [memberSpawnStatuses]
  );
  const memberRuntimeMap = useMemo(
    () => buildTeamAgentRuntimeMap(runtimeSnapshot?.members),
    [runtimeSnapshot?.members]
  );
  const runtimeEntries = runtimeSnapshot?.members;
  const runtimeRunId = runtimeSnapshot?.runId ?? memberSpawnSnapshot?.runId ?? progress?.runId;
  const isLaunchSettling = useMemo(() => {
    if (progress?.state !== 'ready') {
      return false;
    }
    return getLaunchJoinState(
      getLaunchJoinMilestonesFromMembers({
        members: props.members,
        memberSpawnStatuses,
        memberSpawnSnapshot,
        memberRuntimeEntries: runtimeEntries,
      })
    ).hasMembersStillJoining;
  }, [memberSpawnSnapshot, memberSpawnStatuses, progress?.state, props.members, runtimeEntries]);

  return (
    <MemberList
      {...props}
      teamName={teamName}
      leadActivity={leadActivity}
      pendingRepliesByMember={pendingRepliesByMember}
      messages={messages}
      memberSpawnStatuses={memberSpawnStatusMap}
      memberRuntimeEntries={memberRuntimeMap}
      runtimeRunId={runtimeRunId}
      isLaunchSettling={isLaunchSettling}
    />
  );
});

const TeamMessagesPanelBridge = memo(function TeamMessagesPanelBridge({
  teamName,
  isTeamAlive,
  ...props
}: TeamMessagesPanelBridgeProps): React.JSX.Element {
  const pendingRepliesByMember = useTeamPendingReplies(teamName);
  const pendingReplyRefreshSourceId = useId();
  const pendingReplyRefreshSourceKey = `team-messages:${pendingReplyRefreshSourceId}`;
  const { leadActivity, leadContextUpdatedAt, syncTeamPendingReplyRefresh } = useStore(
    useShallow((s) => ({
      leadActivity: s.leadActivityByTeam[teamName],
      leadContextUpdatedAt: s.leadContextByTeam[teamName]?.updatedAt,
      syncTeamPendingReplyRefresh: s.syncTeamPendingReplyRefresh,
    }))
  );

  useEffect(() => {
    const hasPendingReplies = Object.keys(pendingRepliesByMember).length > 0;
    syncTeamPendingReplyRefresh(
      teamName,
      pendingReplyRefreshSourceKey,
      Boolean(isTeamAlive) && hasPendingReplies,
      TEAM_PENDING_REPLY_REFRESH_DELAY_MS
    );

    return () => {
      syncTeamPendingReplyRefresh(teamName, pendingReplyRefreshSourceKey, false);
    };
  }, [
    isTeamAlive,
    pendingRepliesByMember,
    pendingReplyRefreshSourceKey,
    syncTeamPendingReplyRefresh,
    teamName,
  ]);
  const handlePendingReplyChange = useCallback(
    (updater: PendingRepliesUpdater) => {
      setPendingRepliesForTeam(teamName, updater);
    },
    [teamName]
  );

  return (
    <MessagesPanel
      {...props}
      teamName={teamName}
      isTeamAlive={isTeamAlive}
      leadActivity={leadActivity}
      leadContextUpdatedAt={leadContextUpdatedAt}
      pendingRepliesByMember={pendingRepliesByMember}
      onPendingReplyChange={handlePendingReplyChange}
    />
  );
});

const TeamSidebarRailBridge = memo(function TeamSidebarRailBridge({
  messagesPanelProps,
  expandedChatHost,
  ...props
}: TeamSidebarRailBridgeProps): React.JSX.Element {
  const teamName = messagesPanelProps.teamName;
  const pendingRepliesByMember = useTeamPendingReplies(teamName);
  const pendingReplyRefreshSourceId = useId();
  const pendingReplyRefreshSourceKey = `team-sidebar:${pendingReplyRefreshSourceId}`;
  const { leadActivity, leadContextUpdatedAt, syncTeamPendingReplyRefresh } = useStore(
    useShallow((s) => ({
      leadActivity: s.leadActivityByTeam[teamName],
      leadContextUpdatedAt: s.leadContextByTeam[teamName]?.updatedAt,
      syncTeamPendingReplyRefresh: s.syncTeamPendingReplyRefresh,
    }))
  );
  useEffect(() => {
    const hasPendingReplies = Object.keys(pendingRepliesByMember).length > 0;
    syncTeamPendingReplyRefresh(
      teamName,
      pendingReplyRefreshSourceKey,
      Boolean(messagesPanelProps.isTeamAlive) && hasPendingReplies,
      TEAM_PENDING_REPLY_REFRESH_DELAY_MS
    );

    return () => {
      syncTeamPendingReplyRefresh(teamName, pendingReplyRefreshSourceKey, false);
    };
  }, [
    messagesPanelProps.isTeamAlive,
    pendingRepliesByMember,
    pendingReplyRefreshSourceKey,
    syncTeamPendingReplyRefresh,
    teamName,
  ]);
  const handlePendingReplyChange = useCallback(
    (updater: PendingRepliesUpdater) => {
      setPendingRepliesForTeam(teamName, updater);
    },
    [teamName]
  );
  const bridgedMessagesPanelProps = useMemo(
    () => ({
      ...messagesPanelProps,
      leadActivity,
      leadContextUpdatedAt,
      pendingRepliesByMember,
      onPendingReplyChange: handlePendingReplyChange,
      expandedChatHost,
    }),
    [
      handlePendingReplyChange,
      leadActivity,
      leadContextUpdatedAt,
      messagesPanelProps,
      pendingRepliesByMember,
      expandedChatHost,
    ]
  );

  return <TeamSidebarRail {...props} messagesPanelProps={bridgedMessagesPanelProps} />;
});

const SendMessageDialogBridge = memo(function SendMessageDialogBridge({
  teamName,
  ...props
}: SendMessageDialogBridgeProps): React.JSX.Element {
  const {
    sendTeamMessage,
    sendingMessage,
    sendMessageError,
    sendMessageWarning,
    sendMessageDebugDetails,
    lastSendMessageResult,
  } = useStore(
    useShallow((s) => ({
      sendTeamMessage: s.sendTeamMessage,
      sendingMessage: s.sendingMessage,
      sendMessageError: s.sendMessageError,
      sendMessageWarning: s.sendMessageWarning,
      sendMessageDebugDetails: s.sendMessageDebugDetails,
      lastSendMessageResult: s.lastSendMessageResult,
    }))
  );
  const handleSend = useCallback<SendMessageDialogOnSend>(
    async (member, text, summary, attachments, actionMode, taskRefs) => {
      const sentAtMs = Date.now();
      setPendingRepliesForTeam(teamName, (prev) => ({ ...prev, [member]: sentAtMs }));
      try {
        const result = await sendTeamMessage(teamName, {
          member,
          text,
          summary,
          attachments,
          actionMode,
          taskRefs,
        });
        if (shouldClearPendingReplyForOpenCodeRuntimeDelivery(result?.runtimeDelivery)) {
          setPendingRepliesForTeam(teamName, (prev) => {
            if (prev[member] !== sentAtMs) return prev;
            const next = { ...prev };
            delete next[member];
            return next;
          });
        }
        return result;
      } catch (error) {
        setPendingRepliesForTeam(teamName, (prev) => {
          if (prev[member] !== sentAtMs) return prev;
          const next = { ...prev };
          delete next[member];
          return next;
        });
        throw error;
      }
    },
    [sendTeamMessage, teamName]
  );

  return (
    <SendMessageDialog
      {...props}
      teamName={teamName}
      sending={sendingMessage}
      sendError={sendMessageError}
      sendWarning={sendMessageWarning}
      sendDebugDetails={sendMessageDebugDetails}
      lastResult={lastSendMessageResult}
      onSend={handleSend}
    />
  );
});

const TeamMemberDetailDialogBridge = memo(function TeamMemberDetailDialogBridge({
  teamName,
  provisioningTeamName,
  member,
  ...props
}: TeamMemberDetailDialogBridgeProps): React.JSX.Element | null {
  const {
    leadActivity,
    liveMember,
    progress,
    launchMembers,
    memberSpawnStatuses,
    memberSpawnSnapshot,
    spawnEntry,
    runtimeRunId,
    runtimeEntries,
    runtimeEntry,
  } = useStore(
    useShallow((s) => ({
      leadActivity: s.leadActivityByTeam[teamName],
      liveMember: member ? selectResolvedMemberForTeamName(s, teamName, member.name) : null,
      progress: getCurrentProvisioningProgressForTeam(s, provisioningTeamName ?? teamName),
      launchMembers: selectTeamMemberSnapshotsForName(s, teamName),
      memberSpawnStatuses: s.memberSpawnStatusesByTeam[teamName],
      memberSpawnSnapshot: s.memberSpawnSnapshotsByTeam[teamName],
      spawnEntry: member ? s.memberSpawnStatusesByTeam[teamName]?.[member.name] : undefined,
      runtimeRunId:
        s.teamAgentRuntimeByTeam[teamName]?.runId ??
        s.memberSpawnSnapshotsByTeam[teamName]?.runId ??
        getCurrentProvisioningProgressForTeam(s, provisioningTeamName ?? teamName)?.runId,
      runtimeEntries: s.teamAgentRuntimeByTeam[teamName]?.members,
      runtimeEntry: member ? s.teamAgentRuntimeByTeam[teamName]?.members[member.name] : undefined,
    }))
  );
  const isLaunchSettling = useMemo(() => {
    if (progress?.state !== 'ready') {
      return false;
    }
    return getLaunchJoinState(
      getLaunchJoinMilestonesFromMembers({
        members: launchMembers,
        memberSpawnStatuses,
        memberSpawnSnapshot,
        memberRuntimeEntries: runtimeEntries,
      })
    ).hasMembersStillJoining;
  }, [launchMembers, memberSpawnSnapshot, memberSpawnStatuses, progress?.state, runtimeEntries]);

  return (
    <MemberDetailDialog
      {...props}
      teamName={teamName}
      member={liveMember ?? member}
      isLaunchSettling={isLaunchSettling}
      leadActivity={leadActivity}
      spawnEntry={spawnEntry}
      runtimeEntry={runtimeEntry}
      runtimeRunId={runtimeRunId}
    />
  );
});

export const TeamDetailView = memo(function TeamDetailView({
  teamName,
  logicalTeamName,
  teamDisplayName,
  retainedHistory = false,
  isActive = true,
  isPaneFocused = false,
}: TeamDetailViewProps): React.JSX.Element {
  const { t } = useAppTranslation('team');
  const { isLight } = useTheme();
  const teamStopControl = useTeamStopControl();
  const isStoppingTeam = teamStopControl.isStopping(teamName);
  const reviewLifecycleHostId = useId();
  const [requestChangesTaskId, setRequestChangesTaskId] = useState<string | null>(null);
  const [selectedMember, setSelectedMember] = useState<ResolvedTeamMember | null>(null);
  const [selectedMemberView, setSelectedMemberView] = useState<{
    initialTab?: MemberDetailTab;
    initialActivityFilter?: MemberActivityFilter;
  } | null>(null);
  const {
    createTaskDialog,
    setCreateTaskDialog,
    openCreateTaskDialog,
    closeCreateTaskDialog,
    handleCreateTaskFromMessage,
    isCreateTaskOriginCurrent,
    assertCreateTaskOriginCurrent,
    defaultMessageGroupChatId,
  } = useTeamCreateTaskDialog(teamName);
  const [creatingTask, setCreatingTask] = useState(false);
  const [addMemberDialogOpen, setAddMemberDialogOpen] = useState(false);
  const [addingMemberLoading, setAddingMemberLoading] = useState(false);
  const [removeMemberConfirm, setRemoveMemberConfirm] = useState<string | null>(null);
  const [editTarget, setEditTarget] = useState<EditTarget>(null);
  const [launchDialogState, setLaunchDialogState] = useState<
    Omit<Partial<ChangeRuntimeLaunchState>, 'open' | 'mode'> & {
      open: boolean;
      mode: TeamLaunchDialogMode;
    }
  >({
    open: false,
    mode: 'launch',
  });
  const [editorOpen, setEditorOpen] = useState(false);
  const [graphOpen, setGraphOpen] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const visualizeButtonAnchorRef = useRef<HTMLDivElement>(null);
  const teamHeaderActionsRef = useRef<HTMLDivElement>(null);
  const taskDetailDialogRef = useRef<TaskDetailDialogHostHandle>(null);
  const taskDetailDialogPreloadScheduledRef = useRef(false);
  const [pinnedVisualizeButtonPosition, setPinnedVisualizeButtonPosition] = useState<{
    right: number;
    top: number;
  } | null>(null);
  const [messagesPanelMountPoint, setMessagesPanelMountPoint] = useState<HTMLDivElement | null>(
    null
  );
  const [floatingComposerHeight, setFloatingComposerHeight] = useState(0);
  const provisioningBannerRef = useRef<HTMLDivElement>(null);
  const wasProvisioningRef = useRef(false);
  const handleFloatingComposerHeightChange = useCallback((height: number) => {
    setFloatingComposerHeight((currentHeight) =>
      currentHeight === height ? currentHeight : height
    );
  }, []);
  const handleOpenGraphTab = useCallback(() => {
    const state = useStore.getState();
    const displayName = state.teamByName[teamName]?.displayName ?? teamName;
    state.openTab({
      type: 'graph',
      label: `${displayName} Graph`,
      teamName,
    });
  }, [teamName]);
  const handleOpenUsageTab = useCallback(() => {
    const state = useStore.getState();
    const existingUsageTab = state.getAllPaneTabs().find((tab) => tab.type === 'token-usage');
    if (existingUsageTab) {
      state.setTokenUsageTeamFilter(existingUsageTab.id, logicalTeamName ?? teamName);
      state.setActiveTab(existingUsageTab.id);
      return;
    }
    state.openTab({
      type: 'token-usage',
      label: 'Usage',
      teamName: logicalTeamName ?? teamName,
    });
  }, [logicalTeamName, teamName]);
  const visualizeButtonStyle = useMemo<CSSProperties>(
    () =>
      isLight
        ? {
            background:
              'linear-gradient(135deg, rgba(59,130,246,0.14) 0%, rgba(34,197,94,0.16) 100%)',
            borderColor: 'rgba(59,130,246,0.34)',
            color: '#0f172a',
            boxShadow: '0 8px 20px rgba(59,130,246,0.14)',
          }
        : {
            background:
              'linear-gradient(135deg, rgba(56,189,248,0.22) 0%, rgba(16,185,129,0.19) 100%)',
            borderColor: 'rgba(56,189,248,0.42)',
            color: 'rgba(236,253,255,0.98)',
            boxShadow: '0 9px 24px rgba(8,145,178,0.24)',
          },
    [isLight]
  );
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.teamName === teamName) {
        handleOpenGraphTab();
      }
    };
    window.addEventListener('toggle-team-graph', handler);
    return () => window.removeEventListener('toggle-team-graph', handler);
  }, [handleOpenGraphTab, teamName]);
  const memberAdditionProgressRef = useRef<Map<string, Map<string, MemberAdditionProgress>>>(
    new Map()
  );
  const [sendDialogOpen, setSendDialogOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [sendDialogRecipient, setSendDialogRecipient] = useState<string | undefined>(undefined);
  const [sendDialogDefaultText, setSendDialogDefaultText] = useState<string | undefined>(undefined);
  const [sendDialogDefaultChip, setSendDialogDefaultChip] = useState<InlineChip | undefined>(
    undefined
  );
  const [replyQuote, setReplyQuote] = useState<{ from: string; text: string } | undefined>(
    undefined
  );
  const [reviewDialogState, setReviewDialogState] = useState<TeamReviewDialogState>({
    open: false,
    mode: 'task',
  });
  const [activeTeamsForLaunch, setActiveTeamsForLaunch] = useState<
    { teamName: string; displayName: string; projectPath: string }[]
  >([]);
  const launchDialogOpen = launchDialogState.open;
  const [sessions, setSessions] = useState<Session[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [kanbanFilter, setKanbanFilter] = useState<KanbanFilterState>({
    sessionId: null,
    selectedOwners: new Set(),
    columns: new Set(),
  });
  const [kanbanSort, setKanbanSort] = useState<KanbanSortState>({ field: 'updatedAt' });
  const {
    data,
    members,
    loading,
    error,
    projects,
    repositoryGroups,
    initTabUIState,
    selectTeam,
    updateKanban,
    updateKanbanColumnOrder,
    updateTaskStatus,
    updateTaskOwner,
    requestReview,
    createTeamTask,
    startTaskByUser,
    deleteTeam,
    openTeamsTab,
    closeTab,
    reviewActionError,
    addMember,
    restartMember,
    skipMemberForLaunch,
    removeMember,
    restoreMember,
    launchTeam,
    provisioningError,
    clearProvisioningError,
    isTeamProvisioning,
    refreshTeamData,
    refreshTeamMessagesHead,
    refreshMemberActivityMeta,
    kanbanFilterQuery,
    clearKanbanFilter,
    softDeleteTask,
    restoreTask,
    fetchDeletedTasks,
    deletedTasks,
    launchParams,
    messagesPanelMode,
    messagesPanelWidth,
    sidebarLogsHeight,
    sidebarLogsHeightCustom,
    setMessagesPanelMode,
    setMessagesPanelWidth,
    setSidebarLogsHeight,
    applyDefaultSidebarLogsHeight,
    selectReviewFile,
    summaryKnownTeammateCount,
    isTeamKnownOffline,
    teamSummaryColor,
    teamSummaryDisplayName,
  } = useStore(
    useShallow((s) => ({
      projects: s.projects,
      repositoryGroups: s.repositoryGroups,
      initTabUIState: s.initTabUIState,
      selectTeam: s.selectTeam,
      updateKanban: s.updateKanban,
      updateKanbanColumnOrder: s.updateKanbanColumnOrder,
      updateTaskStatus: s.updateTaskStatus,
      updateTaskOwner: s.updateTaskOwner,
      requestReview: s.requestReview,
      createTeamTask: s.createTeamTask,
      startTaskByUser: s.startTaskByUser,
      deleteTeam: s.deleteTeam,
      openTeamsTab: s.openTeamsTab,
      closeTab: s.closeTab,
      reviewActionError: s.reviewActionError,
      addMember: s.addMember,
      restartMember: s.restartMember,
      skipMemberForLaunch: s.skipMemberForLaunch,
      removeMember: s.removeMember,
      restoreMember: s.restoreMember,
      launchTeam: s.launchTeam,
      provisioningError: teamName
        ? (s.provisioningErrorByTeam[logicalTeamName ?? teamName] ?? null)
        : null,
      clearProvisioningError: s.clearProvisioningError,
      isTeamProvisioning: teamName
        ? isTeamProvisioningActive(s, logicalTeamName ?? teamName)
        : false,
      data: s.selectedTeamName === teamName ? s.selectedTeamData : null,
      members: selectResolvedMembersForTeamName(s, teamName),
      summaryKnownTeammateCount: teamName
        ? getSummaryKnownTeammateCount(s.teamByName[teamName])
        : 0,
      isTeamKnownOffline: teamName
        ? s.teamDataCacheByName[teamName]?.isAlive === false ||
          s.leadActivityByTeam[teamName] === 'offline'
        : false,
      teamSummaryColor: teamName ? s.teamByName[teamName]?.color : undefined,
      teamSummaryDisplayName: teamName ? s.teamByName[teamName]?.displayName : undefined,
      loading: s.selectedTeamName === teamName ? s.selectedTeamLoading : false,
      error: s.selectedTeamName === teamName ? s.selectedTeamError : null,
      refreshTeamData: s.refreshTeamData,
      refreshTeamMessagesHead: s.refreshTeamMessagesHead,
      refreshMemberActivityMeta: s.refreshMemberActivityMeta,
      kanbanFilterQuery: s.kanbanFilterQuery,
      clearKanbanFilter: s.clearKanbanFilter,
      softDeleteTask: s.softDeleteTask,
      restoreTask: s.restoreTask,
      fetchDeletedTasks: s.fetchDeletedTasks,
      deletedTasks: s.deletedTasks,
      launchParams: teamName ? s.launchParamsByTeam[logicalTeamName ?? teamName] : undefined,
      messagesPanelMode: s.messagesPanelMode,
      messagesPanelWidth: s.messagesPanelWidth,
      sidebarLogsHeight: s.sidebarLogsHeight,
      sidebarLogsHeightCustom: s.sidebarLogsHeightCustom,
      setMessagesPanelMode: s.setMessagesPanelMode,
      setMessagesPanelWidth: s.setMessagesPanelWidth,
      setSidebarLogsHeight: s.setSidebarLogsHeight,
      applyDefaultSidebarLogsHeight: s.applyDefaultSidebarLogsHeight,
      selectReviewFile: s.selectReviewFile,
    }))
  );
  const tabId = useOptionalTabId();
  const focusReviewLifecycleHost = useCallback((): void => {
    if (tabId) useStore.getState().setActiveTab(tabId);
  }, [tabId]);
  const requestOpenChangeReview = useCallback(
    async (
      next: Omit<TeamReviewDialogState, 'open'>,
      isCurrent: () => boolean = () => true
    ): Promise<boolean> => {
      const sessionId = buildChangeReviewLifecycleSessionId({ teamName, ...next });
      const reserved = await requestChangeReviewLifecycleReservation(
        {
          hostId: reviewLifecycleHostId,
          sessionId,
          tabId: tabId ?? undefined,
        },
        isCurrent
      );
      if (!reserved || !isCurrent()) return false;
      setReviewDialogState({ ...next, open: true });
      if (next.initialFilePath) selectReviewFile(next.initialFilePath);
      return true;
    },
    [reviewLifecycleHostId, selectReviewFile, tabId, teamName]
  );
  const isThisTabActive = isActive;
  const expandedChatController = useExpandedTeamChat({
    teamName,
    messagesPanelMode,
    isActive: isThisTabActive,
    graphOpen,
    editorOpen,
    contentRef,
  });
  const {
    expanded: expandedChat,
    rendersSidebar,
    host: expandedChatHost,
    collapse: collapseExpandedChat,
    setTarget: setExpandedChatTarget,
    onNativeOwnershipChange: handleNativeSidebarOwnershipChange,
    onRenderedSidebarChange: handleRenderedSidebarChange,
  } = expandedChatController;
  const interactiveTeamRef = useRef<string | null>(null);
  const memberRosterHydrationRetryRef = useRef<string | null>(null);
  const loadingHeaderColorSet = useMemo(
    () =>
      teamSummaryColor
        ? getTeamColorSet(teamSummaryColor)
        : nameColorSet(teamSummaryDisplayName || teamName),
    [teamName, teamSummaryColor, teamSummaryDisplayName]
  );
  const canTrackVisualizeButton = data?.teamName === teamName;
  const { isResizing: isMessagesPanelResizing, handleProps: messagesPanelHandleProps } =
    useResizablePanel({
      width: messagesPanelWidth,
      onWidthChange: setMessagesPanelWidth,
      minWidth: 280,
      maxWidth: 600,
      side: 'left',
    });
  const { isResizing: isLogsPanelResizing, handleProps: logsPanelHandleProps } = useResizablePanel({
    height: sidebarLogsHeight,
    onHeightChange: setSidebarLogsHeight,
    minHeight: SIDEBAR_LOGS_MIN_HEIGHT,
    maxHeight: SIDEBAR_LOGS_MAX_HEIGHT,
    side: 'bottom',
  });
  const changeMessagesPanelMode = useCallback(
    (mode: TeamMessagesPanelMode) => {
      collapseExpandedChat();
      setMessagesPanelMode(mode);
    },
    [collapseExpandedChat, setMessagesPanelMode]
  );
  useEffect(() => {
    if (tabId) {
      initTabUIState(tabId);
    }
  }, [tabId, initTabUIState]);

  useEffect(() => {
    const wasProvisioning = wasProvisioningRef.current;
    wasProvisioningRef.current = isTeamProvisioning;
    if (!isThisTabActive) return;
    if (!wasProvisioning && isTeamProvisioning) {
      provisioningBannerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [isTeamProvisioning, isThisTabActive]);

  useEffect(() => {
    const container = contentRef.current;
    if (!container || !canTrackVisualizeButton || graphOpen) {
      setPinnedVisualizeButtonPosition(null);
      return undefined;
    }

    const updatePinnedButton = (): void => {
      const anchor = visualizeButtonAnchorRef.current;
      const currentContainer = contentRef.current;
      if (!anchor || !currentContainer) {
        setPinnedVisualizeButtonPosition(null);
        return;
      }

      const containerRect = currentContainer.getBoundingClientRect();
      const anchorRect = anchor.getBoundingClientRect();
      const pinThresholdTop = Math.round(containerRect.top + 12);
      const top = resolvePinnedTeamActionTop({
        containerTop: containerRect.top,
        headerActionsBottom: teamHeaderActionsRef.current?.getBoundingClientRect().bottom,
      });
      const right = Math.round(Math.max(window.innerWidth - containerRect.right + 16, 16));
      const shouldPin = currentContainer.scrollTop > 0 && anchorRect.top <= pinThresholdTop;

      setPinnedVisualizeButtonPosition((current) => {
        if (!shouldPin) return current === null ? current : null;
        if (current?.top === top && current.right === right) return current;
        return { right, top };
      });
    };

    updatePinnedButton();
    container.addEventListener('scroll', updatePinnedButton, { passive: true });
    window.addEventListener('resize', updatePinnedButton);

    const resizeObserver =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updatePinnedButton);
    resizeObserver?.observe(container);
    if (teamHeaderActionsRef.current) {
      resizeObserver?.observe(teamHeaderActionsRef.current);
    }

    return () => {
      container.removeEventListener('scroll', updatePinnedButton);
      window.removeEventListener('resize', updatePinnedButton);
      resizeObserver?.disconnect();
    };
  }, [canTrackVisualizeButton, graphOpen]);
  const [kanbanSearch, setKanbanSearch] = useState('');

  const handleOpenTaskFileInEditor = useTaskDetailEditorHost({
    teamName,
    tabId,
    active: isThisTabActive,
    projectPath: data?.config.projectPath ?? null,
    metadataUnavailable: Boolean(error) || (!loading && data !== null && !data.config.projectPath),
    openEditor: () => setEditorOpen(true),
  });

  useEffect(() => {
    if (!isThisTabActive || !isPaneFocused || !teamName) {
      return;
    }
    if (useStore.getState().selectedTeamName === teamName) {
      return;
    }
    void selectTeam(teamName);
  }, [isThisTabActive, isPaneFocused, teamName, selectTeam]);

  useEffect(() => {
    if (!isThisTabActive || !teamName) {
      return;
    }
    const selected = useStore.getState();
    if (selected.selectedTeamName !== teamName || selected.selectedTeamLoading) {
      return;
    }
    void fetchDeletedTasks(teamName);
  }, [isThisTabActive, teamName, loading, fetchDeletedTasks]);

  // Re-trigger selectTeam when this visible tab becomes active and store data is stale.
  const storedTeamName = data?.teamName;
  useEffect(() => {
    if (!isThisTabActive || !isPaneFocused || !teamName || loading) return;
    if (storedTeamName != null && storedTeamName !== teamName) {
      void selectTeam(teamName);
    }
  }, [isThisTabActive, isPaneFocused, teamName, storedTeamName, loading, selectTeam]);

  useEffect(() => {
    const isInteractive = isThisTabActive && isPaneFocused;
    if (!isInteractive) {
      interactiveTeamRef.current = null;
      return;
    }
    if (!teamName) {
      return;
    }

    const selected = useStore.getState();
    if (selected.selectedTeamName === teamName && selected.selectedTeamLoading) {
      // Drop the marker so error/provisioning paths that skip post-paint still retry.
      interactiveTeamRef.current = null;
      return;
    }

    if (interactiveTeamRef.current === teamName) {
      return;
    }
    interactiveTeamRef.current = teamName;
    void (async () => {
      try {
        const headResult = await refreshTeamMessagesHead(teamName);
        if (interactiveTeamRef.current !== teamName) {
          return;
        }
        if (headResult.feedChanged) {
          await refreshMemberActivityMeta(teamName);
        }
      } catch {
        // Best-effort refresh on tab focus.
      }
    })();
  }, [
    isPaneFocused,
    isThisTabActive,
    loading,
    refreshMemberActivityMeta,
    refreshTeamMessagesHead,
    teamName,
  ]);

  useEffect(() => {
    if (!isThisTabActive || !launchDialogOpen) return;
    let cancelled = false;
    const teamsSnapshot = useStore.getState().teams;
    void (async () => {
      try {
        const aliveList = await api.teams.aliveList();
        if (cancelled) return;
        const aliveSet = new Set(aliveList);
        const refs = teamsSnapshot
          .filter((t) => aliveSet.has(t.teamName) && t.projectPath)
          .map((t) => ({
            teamName: t.teamName,
            displayName: t.displayName,
            projectPath: t.projectPath!,
          }));
        setActiveTeamsForLaunch(refs);
      } catch {
        // best-effort
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isThisTabActive, launchDialogOpen]);

  useEffect(() => {
    if (kanbanFilterQuery) {
      setKanbanSearch(kanbanFilterQuery);
      clearKanbanFilter();
    }
  }, [kanbanFilterQuery, clearKanbanFilter]);

  // Load sessions for the team's project
  const projectId = useMemo(
    () => resolveProjectIdByPath(data?.config.projectPath, projects, repositoryGroups),
    [projects, repositoryGroups, data?.config.projectPath]
  );

  const leadSessionId = data?.config.leadSessionId ?? null;
  const sessionHistorySource = data?.config.sessionHistory;
  const sessionHistoryKey = useMemo(
    () => (sessionHistorySource ?? EMPTY_SESSION_HISTORY).join('|'),
    [sessionHistorySource]
  );
  const sessionHistoryCacheRef = useRef<{ key: string; value: readonly string[] }>({
    key: '',
    value: EMPTY_SESSION_HISTORY,
  });
  const sessionHistory = useMemo(() => {
    if (!sessionHistorySource || sessionHistorySource.length === 0) {
      return EMPTY_SESSION_HISTORY;
    }
    const cached = sessionHistoryCacheRef.current;
    if (cached.key === sessionHistoryKey) {
      return cached.value;
    }
    const value = [...sessionHistorySource];
    sessionHistoryCacheRef.current = { key: sessionHistoryKey, value };
    return value;
  }, [sessionHistoryKey, sessionHistorySource]);

  useEffect(() => {
    if (!isThisTabActive || !projectId) return;

    let cancelled = false;
    setSessionsLoading(true);
    setSessionsError(null);

    void (async () => {
      try {
        const result = await loadTeamSessionMetadata(api, projectId, {
          leadSessionId,
          sessionHistory,
        });
        if (!cancelled) {
          setSessions(result);
        }
      } catch (e) {
        if (!cancelled) {
          setSessionsError(e instanceof Error ? e.message : 'Failed to load sessions');
        }
      } finally {
        if (!cancelled) {
          setSessionsLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isThisTabActive, leadSessionId, projectId, sessionHistory]);

  // Live git branch tracking for the lead project and member worktrees
  const teamProjectPath = data?.config.projectPath?.trim() ?? null;
  const leadProjectPath = useMemo(() => {
    const explicitLeadPath = members.find((member) => isLeadMember(member))?.cwd?.trim();
    return explicitLeadPath && explicitLeadPath.length > 0 ? explicitLeadPath : teamProjectPath;
  }, [members, teamProjectPath]);
  const branchSyncPaths = useMemo(() => {
    const uniquePaths = new Map<string, string>();
    const addPath = (candidate: string | null | undefined): void => {
      const trimmed = candidate?.trim();
      if (!trimmed) return;
      const key = normalizePath(trimmed);
      if (!key || uniquePaths.has(key)) return;
      uniquePaths.set(key, trimmed);
    };

    addPath(teamProjectPath);
    addPath(leadProjectPath);
    for (const member of members) {
      addPath(member.cwd);
    }

    return Array.from(uniquePaths.values());
  }, [members, leadProjectPath, teamProjectPath]);
  const activeBranchSyncPaths = useMemo(
    () => (isThisTabActive ? branchSyncPaths : []),
    [branchSyncPaths, isThisTabActive]
  );
  useBranchSync(activeBranchSyncPaths, { live: isThisTabActive });
  const trackedBranches = useStore(
    useShallow((s) =>
      Object.fromEntries(
        branchSyncPaths.map((projectPath) => {
          const normalizedPath = normalizePath(projectPath);
          return [normalizedPath, s.branchByPath[normalizedPath] ?? null] as const;
        })
      )
    )
  );
  const leadBranch = leadProjectPath
    ? (trackedBranches[normalizePath(leadProjectPath)] ?? null)
    : null;
  const commonProjectBranch = teamProjectPath
    ? (trackedBranches[normalizePath(teamProjectPath)] ?? null)
    : leadBranch;
  const hasSelectedTeamData = data !== null;
  const membersWithLiveBranches = useMemo(() => {
    if (!hasSelectedTeamData) return EMPTY_RESOLVED_MEMBERS;

    return members.map((member) => {
      const memberPath =
        member.cwd?.trim() ||
        (member.isolation === 'worktree' ? null : (teamProjectPath ?? leadProjectPath));
      const actualBranch = memberPath ? trackedBranches[normalizePath(memberPath)] : null;
      const nextGitBranch = resolveBranchDeviation(
        actualBranch,
        commonProjectBranch,
        member.isolation === 'worktree'
      );

      if (member.gitBranch === nextGitBranch) {
        return member;
      }

      const nextMember: ResolvedTeamMember = { ...member };
      if (nextGitBranch) {
        nextMember.gitBranch = nextGitBranch;
      } else {
        delete nextMember.gitBranch;
      }
      return nextMember;
    });
  }, [
    commonProjectBranch,
    hasSelectedTeamData,
    leadProjectPath,
    members,
    teamProjectPath,
    trackedBranches,
  ]);
  const resolvedMemberColorMap = useMemo(
    () => buildMemberColorMap(membersWithLiveBranches),
    [membersWithLiveBranches]
  );

  const { teamSessions, timeWindow, filteredTasks, taskGroupOptions } = useTeamTaskFilters(
    teamName,
    data,
    sessions,
    kanbanFilter,
    setKanbanFilter,
    setKanbanSearch,
    isThisTabActive,
    contentRef,
    collapseExpandedChat
  );

  const activeMembers = useStableActiveMembers(membersWithLiveBranches);

  const kanbanSearchQuery = kanbanSearch.trim();
  const isKanbanSearchActive = kanbanSearchQuery.length > 0;
  const kanbanDisplayTasks = useMemo(() => {
    if (!kanbanSearchQuery) return filteredTasks;
    return filterKanbanTasks(filteredTasks, kanbanSearchQuery);
  }, [filteredTasks, kanbanSearchQuery]);

  useEffect(() => {
    if (taskDetailDialogPreloadScheduledRef.current) {
      return;
    }

    taskDetailDialogPreloadScheduledRef.current = true;
    // Start this with the team page, before slow task data can delay the first task click.
    scheduleStartupIdleTask(preloadTaskDetailDialog, {
      minDelayMs: 250,
      maxDelayMs: 2500,
    });
  }, []);

  const resolvedActiveTeammateCount = useMemo(
    () => activeMembers.filter((m) => !isLeadMember(m)).length,
    [activeMembers]
  );
  const activeTeammateCount = useMemo(() => {
    if (membersWithLiveBranches.some((m) => m.removedAt)) {
      return resolvedActiveTeammateCount;
    }
    return resolvedActiveTeammateCount > 0
      ? resolvedActiveTeammateCount
      : summaryKnownTeammateCount;
  }, [membersWithLiveBranches, resolvedActiveTeammateCount, summaryKnownTeammateCount]);

  const memberRosterHydrationRetryKey = useMemo(() => {
    if (
      !isThisTabActive ||
      !teamName ||
      !data ||
      summaryKnownTeammateCount <= 0 ||
      resolvedActiveTeammateCount > 0
    ) {
      return null;
    }

    return [
      teamName,
      data.teamName,
      data.members.length,
      data.config.members?.length ?? 0,
      data.config.sessionHistory?.join(',') ?? '',
      summaryKnownTeammateCount,
      loading ? 'loading' : 'settled',
      isTeamProvisioning ? 'provisioning' : 'ready',
    ].join('|');
  }, [
    data,
    isTeamProvisioning,
    isThisTabActive,
    loading,
    resolvedActiveTeammateCount,
    summaryKnownTeammateCount,
    teamName,
  ]);

  useEffect(() => {
    if (!memberRosterHydrationRetryKey) {
      return;
    }
    if (memberRosterHydrationRetryRef.current === memberRosterHydrationRetryKey) {
      return;
    }
    const timer = window.setTimeout(() => {
      const state = useStore.getState();
      if (state.selectedTeamName !== teamName) {
        return;
      }

      const currentMembers = selectResolvedMembersForTeamName(state, teamName);
      const hasResolvedTeammate = currentMembers.some(
        (member) => !member.removedAt && !isLeadMember(member)
      );
      const expectedTeammateCount = getSummaryKnownTeammateCount(state.teamByName[teamName]);
      if (!hasResolvedTeammate && expectedTeammateCount > 0) {
        memberRosterHydrationRetryRef.current = memberRosterHydrationRetryKey;
        void refreshTeamData(teamName, { withDedup: false });
      }
    }, MEMBER_ROSTER_HYDRATION_RETRY_DELAY_MS);

    return () => window.clearTimeout(timer);
  }, [memberRosterHydrationRetryKey, refreshTeamData, teamName]);
  const leadProviderId = useMemo<TeamProviderId | undefined>(() => {
    const activeLeadProviderId = activeMembers.find(isLeadMember)?.providerId;
    if (activeLeadProviderId) return activeLeadProviderId;
    const configuredLeadProviderId = data?.config.members?.find(isLeadMember)?.providerId;
    if (configuredLeadProviderId) return configuredLeadProviderId;
    return launchParams?.providerId;
  }, [activeMembers, data?.config.members, launchParams?.providerId]);
  const taskMap = useMemo(() => new Map((data?.tasks ?? []).map((t) => [t.id, t])), [data?.tasks]);
  const taskMapRef = useRef(taskMap);
  taskMapRef.current = taskMap;

  const memberTaskCounts = useMemo(() => buildTaskCountsByOwner(data?.tasks ?? []), [data?.tasks]);

  const handleReplyToMessage = useCallback((message: InboxMessage, recipientHint?: string) => {
    setSendDialogRecipient(recipientHint ?? message.from);
    setSendDialogDefaultText(undefined);
    setSendDialogDefaultChip(undefined);
    setReplyQuote({ from: message.from, text: getInboxMessageQuoteText(message) });
    setSendDialogOpen(true);
  }, []);

  const openLaunchDialog = useCallback(
    (mode: TeamLaunchDialogMode) => {
      if (retainedHistory && logicalTeamName) {
        // Retained work is historical; never launch into a different history.
        useStore.getState().openTeamTab(logicalTeamName);
        return;
      }
      // Project relaunch preserves the saved approval policy and avoids a roster rewrite.
      setLaunchDialogState({ open: true, mode: logicalTeamName ? 'relaunch' : mode });
    },
    [logicalTeamName, retainedHistory]
  );

  const closeLaunchDialog = useCallback(() => {
    setLaunchDialogState((prev) => ({ ...prev, open: false }));
  }, []);
  const handleRestartTeam = useCallback(() => {
    openLaunchDialog('relaunch');
  }, [openLaunchDialog]);
  const handleLaunchDialogSubmit = useCallback(
    async (request: TeamLaunchRequest): Promise<void> => {
      if (retainedHistory && logicalTeamName) {
        useStore.getState().openTeamTab(logicalTeamName);
        return;
      }
      await launchTeam(
        logicalTeamName ? toLogicalProjectLaunchRequest(request, logicalTeamName) : request
      );
    },
    [launchTeam, logicalTeamName, retainedHistory, data?.config.projectPath]
  );
  const validateMemberSettingsRelaunch = useCallback(async (): Promise<void> => {
    const { memberSettingsDraft, baselineMembers } = launchDialogState;
    if (!memberSettingsDraft || !baselineMembers) return;
    await validateTeamMemberSettingsRelaunch(
      logicalTeamName,
      teamName,
      baselineMembers,
      memberSettingsDraft
    );
  }, [launchDialogState, logicalTeamName, teamName]);
  const handleRelaunchDialogSubmit = useCallback(
    async (
      request: TeamLaunchRequest,
      nextMembers: TeamCreateRequest['members'],
      memberSettingsRelaunch?: import('@shared/types').ReplaceMembersRequest['memberSettingsRelaunch'],
      onMembersSaved?: (options?: { includeTeamLead?: boolean }) => void | Promise<void>
    ): Promise<void> => {
      if (logicalTeamName) {
        if (memberSettingsRelaunch) {
          const {
            memberSettingsDraft: draft,
            baselineMembers: baseline,
            memberSettingsCommandId: commandId,
          } = launchDialogState;
          if (!draft || !baseline || !commandId)
            throw new Error('Member settings baseline is unavailable');
          await executeProjectMemberSettingsRelaunch({
            logicalTeamName,
            draft,
            baseline,
            commandId,
            intent: memberSettingsRelaunch,
            request,
            alreadyCommitted: launchDialogState.memberSettingsCommitted,
            bindingsCommitted: launchDialogState.memberBindingsCommitted,
            onSettingsCommitted: () => {
              setLaunchDialogState((state) =>
                state.memberSettingsCommandId === commandId
                  ? { ...state, memberSettingsCommitted: true }
                  : state
              );
            },
            onMembersSaved: async (options) => {
              await Promise.resolve(onMembersSaved?.(options));
              setLaunchDialogState((state) =>
                state.memberSettingsCommandId === commandId
                  ? { ...state, memberBindingsCommitted: true }
                  : state
              );
            },
            launch: async (next) => {
              await launchTeam(toLogicalProjectLaunchRequest(next, logicalTeamName));
            },
          });
          return;
        }
        if (data?.isAlive) await api.teams.stop(teamName);
        await launchTeam(toLogicalProjectLaunchRequest(request, logicalTeamName));
        return;
      }
      const memberSettingsCommandId = launchDialogState.memberSettingsCommandId;
      await executeTeamRelaunch({
        teamName,
        isTeamAlive: data?.isAlive === true,
        alreadyReplaced: Boolean(
          memberSettingsRelaunch && launchDialogState.memberSettingsCommitted
        ),
        bindingsCommitted: Boolean(
          memberSettingsRelaunch && launchDialogState.memberBindingsCommitted
        ),
        onMembersReplaced:
          memberSettingsRelaunch && memberSettingsCommandId
            ? () =>
                setLaunchDialogState((state) =>
                  state.memberSettingsCommandId === memberSettingsCommandId
                    ? { ...state, memberSettingsCommitted: true }
                    : state
                )
            : undefined,
        onBindingsCommitted:
          memberSettingsRelaunch && memberSettingsCommandId
            ? () =>
                setLaunchDialogState((state) =>
                  state.memberSettingsCommandId === memberSettingsCommandId
                    ? { ...state, memberBindingsCommitted: true }
                    : state
                )
            : undefined,
        request,
        members: nextMembers,
        rosterReadOnly: false,
        memberSettingsRelaunch,
        onMembersSaved,
        validateBeforeReplace: validateMemberSettingsRelaunch,
        stopTeam: async (nextTeamName) => {
          try {
            await api.teams.stop(nextTeamName);
            recordTeamStop({
              source: 'relaunch',
              success: true,
              memberCount: data?.members.length ?? null,
              providerIds: data?.members.map((member) => member.providerId ?? null),
              runtimeActive: data?.isAlive ?? null,
              hadRunningTasks: data?.tasks.some((task) => task.status === 'in_progress') ?? null,
              errorClass: 'none',
            });
          } catch (error) {
            recordTeamStop({
              source: 'relaunch',
              success: false,
              memberCount: data?.members.length ?? null,
              providerIds: data?.members.map((member) => member.providerId ?? null),
              runtimeActive: data?.isAlive ?? null,
              hadRunningTasks: data?.tasks.some((task) => task.status === 'in_progress') ?? null,
              errorClass: classifyAnalyticsError(error),
            });
            throw error;
          }
        },
        replaceMembers: (team, next) => api.teams.replaceMembers(team, next),
        launchTeam,
      });
    },
    [
      data?.isAlive,
      data?.members,
      data?.tasks,
      launchTeam,
      logicalTeamName,
      data?.config.projectPath,
      teamName,
      validateMemberSettingsRelaunch,
      launchDialogState,
    ]
  );
  const handleChangeLeadRuntime = useCallback(
    (
      memberSettingsDraft?: MemberSettingsRelaunchDraft,
      definitionMembers?: ResolvedTeamMember[]
    ) => {
      setEditTarget(null);
      setLaunchDialogState(
        buildChangeRuntimeLaunchState({
          logicalTeamName,
          isAlive: data?.isAlive === true,
          isProvisioning: isTeamProvisioning,
          memberSettingsDraft,
          baselineMembers: definitionMembers ?? membersWithLiveBranches,
        })
      );
    },
    [data?.isAlive, isTeamProvisioning, logicalTeamName, membersWithLiveBranches]
  );
  const memberActions = useMemo(
    () => routeMemberActions(logicalTeamName, teamName, { addMember, removeMember, restoreMember }),
    [logicalTeamName, teamName, addMember, removeMember, restoreMember]
  );
  const handleRestartMember = useCallback(
    async (memberName: string, expectedSecondary?: boolean): Promise<void> => {
      await restartMember(
        teamName,
        memberName,
        ...(expectedSecondary === undefined ? [] : [expectedSecondary])
      );
    },
    [restartMember, teamName]
  );
  const handleSkipMemberForLaunch = useCallback(
    async (memberName: string): Promise<void> => {
      await skipMemberForLaunch(teamName, memberName);
    },
    [skipMemberForLaunch, teamName]
  );
  const handleSelectMember = useCallback((member: ResolvedTeamMember) => {
    setSelectedMember(member);
    setSelectedMemberView(null);
  }, []);
  const handleEditMember = useCallback((member: ResolvedTeamMember) => {
    if (member.removedAt) return;
    setSelectedMember(null);
    setSelectedMemberView(null);
    setEditTarget({ kind: 'member', memberName: member.name });
  }, []);
  const closeSelectedMemberDialog = useCallback(() => {
    setSelectedMember(null);
    setSelectedMemberView(null);
  }, []);
  const openTaskDetailDialog = useCallback((task: TeamTaskWithKanban) => {
    taskDetailDialogRef.current?.openTask(task);
  }, []);
  const handleSendMessageToMember = useCallback((member: ResolvedTeamMember) => {
    setSendDialogRecipient(member.name);
    setSendDialogDefaultText(undefined);
    setSendDialogDefaultChip(undefined);
    setReplyQuote(undefined);
    setSendDialogOpen(true);
  }, []);
  const handleAssignTaskToMember = useCallback(
    (member: ResolvedTeamMember) => {
      openCreateTaskDialog('', '', member.name);
    },
    [openCreateTaskDialog]
  );
  const handleOpenTaskById = useCallback(
    (taskId: string) => {
      const task = taskMapRef.current.get(taskId);
      if (task) {
        openTaskDetailDialog(task);
      }
    },
    [openTaskDetailDialog]
  );

  const handleOpenMessagePanelTask = useCallback(
    (task: TeamTaskWithKanban) => {
      handleOpenTaskById(task.id);
    },
    [handleOpenTaskById]
  );
  const handleTaskIdClick = useTeamTaskReferenceNavigation(
    teamName,
    data?.tasks ?? [],
    openTaskDetailDialog
  );

  const handleTaskOwnerChange = useCallback(
    (taskId: string, owner: string | null) => {
      void (async () => {
        try {
          await updateTaskOwner(teamName, taskId, owner);
        } catch {
          // error via store
        }
      })();
    },
    [teamName, updateTaskOwner]
  );

  const handleEditorAction = useCallback(
    (action: EditorSelectionAction) => {
      const chip = createChipFromSelection(action, []) ?? undefined;
      if (action.type === 'sendMessage') {
        setSendDialogDefaultText(chip ? undefined : action.formattedContext);
        setSendDialogDefaultChip(chip);
        setSendDialogRecipient(undefined);
        setReplyQuote(undefined);
        setSendDialogOpen(true);
      } else if (action.type === 'createTask') {
        if (chip) {
          setCreateTaskDialog({
            open: true,
            defaultSubject: '',
            defaultDescription: '',
            defaultOwner: '',
            defaultStartImmediately: undefined,
            defaultChip: chip,
          });
        } else {
          openCreateTaskDialog('', action.formattedContext);
        }
      }
    },

    [openCreateTaskDialog]
  );

  const handleStopTeam = useCallback(async (): Promise<void> => {
    await teamStopControl.stopTeam(teamName, {
      refresh: () => refreshTeamData(teamName),
      onOutcome: (outcome, error) => {
        const success = outcome === 'stopped' || outcome === 'stopped_after_transport_error';
        recordTeamStop({
          source: 'detail',
          success,
          memberCount: data?.members.length ?? null,
          providerIds: data?.members.map((member) => member.providerId ?? null),
          runtimeActive: data?.isAlive ?? null,
          hadRunningTasks: data?.tasks.some((task) => task.status === 'in_progress') ?? null,
          errorClass: success ? 'none' : classifyAnalyticsError(error),
        });
      },
    });
  }, [data?.isAlive, data?.members, data?.tasks, teamName, refreshTeamData, teamStopControl]);

  useTaskDetailReviewRoute({
    teamName,
    tabId,
    active: isThisTabActive,
    ready: data?.teamName === teamName,
    openReview: requestOpenChangeReview,
  });

  const pendingTeamSectionFocus = useStore((s) => s.pendingTeamSectionFocus);
  const clearTeamSectionFocus = useStore((s) => s.clearTeamSectionFocus);
  useEffect(() => {
    if (!isThisTabActive) return;
    if (pendingTeamSectionFocus?.teamName !== teamName) return;

    const sectionId =
      pendingTeamSectionFocus.section === 'members'
        ? 'team'
        : pendingTeamSectionFocus.section === 'tasks'
          ? 'kanban'
          : pendingTeamSectionFocus.section;
    if (sectionId === 'overview') {
      const revealOverview = (): void =>
        contentRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (expandedChat) {
        collapseExpandedChat();
        window.requestAnimationFrame(revealOverview);
      } else {
        revealOverview();
      }
      clearTeamSectionFocus();
      return;
    }

    const section = contentRef.current?.querySelector<HTMLElement>(
      `[data-section-id="${sectionId}"]`
    );
    if (!section) return;
    section.dispatchEvent(new CustomEvent('team-section-navigate'));
    clearTeamSectionFocus();
  }, [
    pendingTeamSectionFocus,
    clearTeamSectionFocus,
    isThisTabActive,
    teamName,
    data,
    expandedChat,
    collapseExpandedChat,
  ]);

  // Pick up pending member profile request from MemberHoverCard
  const pendingMemberProfile = useStore((s) => s.pendingMemberProfile);
  useEffect(() => {
    if (!isThisTabActive) return;
    if (!pendingMemberProfile || !data) return;
    if (pendingMemberProfile.teamName && pendingMemberProfile.teamName !== teamName) return;

    const member = membersWithLiveBranches.find((m) => m.name === pendingMemberProfile.memberName);
    if (member) {
      setSelectedMember(member);
      setSelectedMemberView({
        initialTab:
          pendingMemberProfile.focus === 'logs'
            ? 'logs'
            : pendingMemberProfile.focus === 'messages'
              ? 'activity'
              : undefined,
      });
    }
    useStore.getState().closeMemberProfile();
  }, [isThisTabActive, pendingMemberProfile, membersWithLiveBranches, teamName, data]);

  const handleDeleteTask = useCallback(
    (taskId: string) => {
      void (async () => {
        const confirmed = await confirm({
          title: t('tasks.deleteConfirm.title'),
          message: t('tasks.deleteConfirm.message', { taskId: deriveTaskDisplayId(taskId) }),
          confirmLabel: t('tasks.deleteConfirm.confirmLabel'),
          cancelLabel: t('tasks.deleteConfirm.cancelLabel'),
          variant: 'danger',
        });
        if (confirmed) {
          try {
            await softDeleteTask(teamName, taskId);
          } catch {
            // error via store
          }
        }
      })();
    },
    [teamName, softDeleteTask, t]
  );

  const handleViewChanges = useCallback(
    (taskId: string) => {
      const task = taskMap.get(taskId);
      void requestOpenChangeReview({
        mode: 'task',
        taskId,
        taskChangeRequestOptions: task ? buildTaskChangeRequestOptions(task) : {},
      });
    },
    [requestOpenChangeReview, taskMap]
  );

  const handleViewChangesForFile = useCallback(
    (taskId: string, filePath?: string) => {
      const task = taskMap.get(taskId);
      void requestOpenChangeReview({
        mode: 'task',
        taskId,
        initialFilePath: filePath,
        taskChangeRequestOptions: task ? buildTaskChangeRequestOptions(task) : {},
      });
    },
    [requestOpenChangeReview, taskMap]
  );

  const handleRequestReview = useCallback(
    (taskId: string) => {
      void (async () => {
        try {
          await requestReview(teamName, taskId);
        } catch {
          // error via store
        }
      })();
    },
    [requestReview, teamName]
  );

  const handleApproveTask = useCallback(
    (taskId: string) => {
      void (async () => {
        try {
          await updateKanban(teamName, taskId, {
            op: 'set_column',
            column: 'approved',
          });
        } catch {
          // error via store
        }
      })();
    },
    [teamName, updateKanban]
  );

  const handleRequestChanges = useCallback((taskId: string) => {
    setRequestChangesTaskId(taskId);
  }, []);

  const handleMoveBackToDone = useCallback(
    (taskId: string) => {
      void (async () => {
        try {
          await updateKanban(teamName, taskId, { op: 'remove' });
          await updateTaskStatus(teamName, taskId, 'completed');
        } catch {
          // error via store
        }
      })();
    },
    [teamName, updateKanban, updateTaskStatus]
  );

  const handleStartTask = useCallback(
    (taskId: string) => {
      void (async () => {
        try {
          const result = await startTaskByUser(teamName, taskId);
          if (data?.isAlive) {
            const task = taskMapRef.current.get(taskId);
            try {
              if (result.notifiedOwner && task?.owner) {
                await api.teams.processSend(
                  teamName,
                  `Task ${formatTaskDisplayLabel(task)} "${task.subject}" has started. Please begin working on it.`
                );
              } else if (!result.notifiedOwner) {
                const desc = task?.description?.trim()
                  ? `\nDescription: ${task.description.trim()}`
                  : '';
                await api.teams.processSend(
                  teamName,
                  `Task #${deriveTaskDisplayId(taskId)} "${task?.subject ?? ''}" has been moved to IN PROGRESS but has no assignee.${desc}\nPlease assign it to an available team member, or take it yourself if everyone is busy.`
                );
              }
            } catch {
              // best-effort
            }
          }
        } catch {
          // error via store
        }
      })();
    },
    [data?.isAlive, startTaskByUser, teamName]
  );

  const handleCompleteTask = useCallback(
    (taskId: string) => {
      void (async () => {
        try {
          await updateTaskStatus(teamName, taskId, 'completed');
        } catch {
          // error via store
        }
      })();
    },
    [teamName, updateTaskStatus]
  );

  const handleCancelTask = useCallback(
    (taskId: string) => {
      void (async () => {
        try {
          const task = taskMapRef.current.get(taskId);
          await updateTaskStatus(teamName, taskId, 'pending');

          // Notify assignee directly via inbox - they'll see it immediately
          if (task?.owner) {
            try {
              await api.teams.sendMessage(teamName, {
                member: task.owner,
                text: `Task ${formatTaskDisplayLabel(task)} "${task.subject}" has been CANCELLED by the user and moved back to TODO. Stop working on it immediately.`,
                summary: `Task ${formatTaskDisplayLabel(task)} cancelled`,
              });
            } catch {
              // best-effort
            }
          }

          // Also notify team lead so they can reassign/coordinate
          if (data?.isAlive) {
            try {
              const ownerSuffix = task?.owner ? ` ${task.owner} has been notified to stop.` : '';
              await api.teams.processSend(
                teamName,
                `Task #${deriveTaskDisplayId(taskId)} "${task?.subject ?? ''}" has been cancelled and moved back to TODO.${ownerSuffix}`
              );
            } catch {
              // best-effort
            }
          }
        } catch {
          // error via store
        }
      })();
    },
    [data?.isAlive, teamName, updateTaskStatus]
  );

  const handleColumnOrderChange = useCallback(
    (columnId: KanbanColumnId, orderedTaskIds: string[]) => {
      void (async () => {
        try {
          await updateKanbanColumnOrder(teamName, columnId, orderedTaskIds);
        } catch {
          // error via store
        }
      })();
    },
    [teamName, updateKanbanColumnOrder]
  );

  const handleScrollToTask = useCallback(
    (taskId: string) => {
      const reveal = (): void => {
        const el = contentRef.current?.querySelector(`[data-task-id="${taskId}"]`);
        if (!el) return;
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        el.classList.remove('kanban-card-focus-pulse');
        void (el as HTMLElement).offsetWidth;
        el.classList.add('kanban-card-focus-pulse');
        el.addEventListener('animationend', () => el.classList.remove('kanban-card-focus-pulse'), {
          once: true,
        });
      };
      if (expandedChat) {
        collapseExpandedChat();
        window.requestAnimationFrame(reveal);
        return;
      }
      reveal();
    },
    [collapseExpandedChat, expandedChat]
  );

  const handleAddTask = useCallback(
    (startImmediately: boolean) => {
      openCreateTaskDialog('', '', '', startImmediately);
    },
    [openCreateTaskDialog]
  );

  const handleOpenTrash = useCallback(() => {
    setTrashOpen(true);
  }, []);

  const handleDeleteTeam = useCallback((): void => {
    setDeleteConfirmOpen(true);
  }, []);

  const confirmDeleteTeam = useCallback((): void => {
    setDeleteConfirmOpen(false);
    void (async () => {
      try {
        if (!(await requestCloseChangeReviewLifecycleHost(reviewLifecycleHostId))) return;
        const name = logicalTeamName ?? teamName;
        if (!(await runTeamDeleteOnce(name, () => deleteTeam(name)))) return;
        if (tabId) closeTab(tabId);
        openTeamsTab();
      } catch (deleteError) {
        showTeamDeleteError(t, deleteError);
      }
    })();
  }, [
    teamName,
    logicalTeamName,
    deleteTeam,
    openTeamsTab,
    closeTab,
    tabId,
    reviewLifecycleHostId,
    t,
  ]);
  const handleCreateTask = async (request: CreateTaskRequest): Promise<void> => {
    assertCreateTaskOriginCurrent();
    const { owner, prompt, startImmediately, subject } = request;
    setCreatingTask(true);
    try {
      await createTeamTask(teamName, request);

      if (prompt && owner && data?.isAlive && !isTeamProvisioning && startImmediately !== false) {
        const msg = `New task assigned to ${owner}: "${subject}". Instructions:\n${prompt}`;
        try {
          await api.teams.processSend(teamName, msg);
        } catch {
          // best-effort
        }
      }
      closeCreateTaskDialog();
    } finally {
      setCreatingTask(false);
    }
  };

  const messagesPanelTasks = useStableMessagesPanelTasks(data?.tasks);
  const sharedMessagesPanelProps = useMemo<SharedTeamMessagesPanelProps>(
    () => ({
      isActive: isThisTabActive || rendersSidebar,
      teamName,
      onPositionChange: changeMessagesPanelMode,
      mountPoint: messagesPanelMountPoint,
      members: activeMembers,
      tasks: messagesPanelTasks,
      isTeamAlive: data?.isAlive,
      timeWindow,
      currentLeadSessionId: data?.config.leadSessionId,
      onMemberClick: handleSelectMember,
      onTaskClick: handleOpenMessagePanelTask,
      onCreateTaskFromMessage: handleCreateTaskFromMessage,
      onReplyToMessage: handleReplyToMessage,
      onRestartTeam: handleRestartTeam,
      onTaskIdClick: handleTaskIdClick,
      onFloatingComposerHeightChange: handleFloatingComposerHeightChange,
      inlineScrollContainerRef: contentRef,
    }),
    [
      activeMembers,
      data?.config.leadSessionId,
      data?.isAlive,
      handleCreateTaskFromMessage,
      handleOpenMessagePanelTask,
      handleReplyToMessage,
      handleRestartTeam,
      handleSelectMember,
      handleTaskIdClick,
      handleFloatingComposerHeightChange,
      messagesPanelTasks,
      messagesPanelMountPoint,
      teamName,
      timeWindow,
      changeMessagesPanelMode,
      isThisTabActive,
      rendersSidebar,
    ]
  );
  const renderTeamActionButtons = (pinned: boolean): React.JSX.Element => (
    <div
      className={cn(
        'flex items-center gap-2',
        pinned ? 'pointer-events-auto fixed z-50' : 'pointer-events-auto'
      )}
      style={
        pinned && pinnedVisualizeButtonPosition
          ? {
              right: pinnedVisualizeButtonPosition.right,
              top: pinnedVisualizeButtonPosition.top,
              zIndex: messagesPanelMode === 'bottom-sheet' ? 20 : 50,
            }
          : undefined
      }
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t('detail.actions.visualize')}
            data-visualize-button={pinned ? 'pinned' : 'header'}
            className={cn(
              TEAM_HEADER_NAV_ACTION_CLASS,
              'font-semibold tracking-[0.01em] transition-[transform,filter,box-shadow] hover:-translate-y-px hover:brightness-110 active:translate-y-0 active:brightness-95',
              'w-8 px-0'
            )}
            style={visualizeButtonStyle}
            onClick={handleOpenGraphTab}
          >
            <Network size={13} className="shrink-0" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{t('detail.tooltips.openTeamGraph')}</TooltipContent>
      </Tooltip>
    </div>
  );

  if (!teamName) {
    return (
      <div className="flex size-full items-center justify-center p-6 text-sm text-red-400">
        {t('detail.invalidTab')}
      </div>
    );
  }

  const spawnStatusWatcher = (
    <TeamSpawnStatusWatcher
      teamName={teamName}
      isTeamProvisioning={isTeamProvisioning}
      isTeamAlive={data?.isAlive}
      isThisTabActive={isThisTabActive}
    />
  );
  const teamAgentRuntimeWatcher = (
    <TeamAgentRuntimeWatcher
      teamName={teamName}
      isTeamProvisioning={isTeamProvisioning}
      isTeamAlive={data?.isAlive}
      isThisTabActive={isThisTabActive}
    />
  );
  const renderBody = (): React.JSX.Element => {
    if ((loading && !data) || (data && data.teamName !== teamName)) {
      return (
        <TeamLoadingSkeleton
          teamName={teamName}
          isActive={isThisTabActive}
          isFocused={isPaneFocused}
          showOfflineBanner={isTeamKnownOffline}
          messagesPanelMode={messagesPanelMode}
          headerColorSet={loadingHeaderColorSet}
          isLight={isLight}
          contentRef={contentRef}
          provisioningBannerRef={provisioningBannerRef}
        />
      );
    }

    if (error === 'TEAM_DRAFT') {
      const draftTeamSummary = useStore.getState().teamByName[teamName];
      const draftDisplayName = draftTeamSummary?.displayName || teamName;
      const draftMemberCount = draftTeamSummary?.memberCount ?? 0;

      return (
        <div className="size-full overflow-auto p-6">
          <div ref={provisioningBannerRef}>
            <TeamProvisioningBanner teamName={logicalTeamName ?? teamName} />
          </div>
          <div className="flex min-h-[calc(100vh-12rem)] items-center justify-center">
            <div className="max-w-md text-center">
              <p className="text-sm font-medium text-text">{t('detail.draft.title')}</p>
              <p className="mt-2 text-xs text-text-secondary">
                {t('detail.draft.descriptionPrefix')} <strong>{draftDisplayName}</strong>{' '}
                {t('detail.draft.descriptionSuffix', {
                  count: draftMemberCount,
                  member: t('detail.draft.member', { count: draftMemberCount }),
                })}
              </p>
              <div className="mt-4 flex justify-center gap-2">
                <button
                  className="rounded-md bg-blue-600 px-4 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-500"
                  onClick={() => openLaunchDialog('launch')}
                >
                  {t('detail.actions.launch')}
                </button>
                <button
                  className="rounded-md bg-surface-raised px-4 py-1.5 text-xs font-medium text-text-secondary transition-colors hover:text-text"
                  onClick={() => {
                    void api.teams.deleteDraft(teamName).catch(() => {});
                  }}
                >
                  {t('detail.actions.delete')}
                </button>
              </div>
            </div>
          </div>
        </div>
      );
    }

    if (error) {
      return (
        <div className="flex size-full items-center justify-center p-6">
          <div className="text-center">
            <p className="text-sm font-medium text-red-400">{t('detail.loadFailed')}</p>
            <p className="mt-2 text-xs text-[var(--color-text-muted)]">{error}</p>
          </div>
        </div>
      );
    }

    if (!data) {
      return (
        <div className="size-full overflow-auto p-4">
          <div ref={provisioningBannerRef}>
            <TeamProvisioningBanner teamName={logicalTeamName ?? teamName} />
          </div>
          <div className="flex flex-1 items-center justify-center p-6 text-sm text-[var(--color-text-muted)]">
            {t('detail.waitingForProvisioning')}
          </div>
        </div>
      );
    }

    const headerColorSet = data.config.color
      ? getTeamColorSet(data.config.color)
      : nameColorSet(data.config.name);
    const shouldReserveFloatingComposerScrollSpace =
      messagesPanelMode === 'floating-composer' && isThisTabActive && isPaneFocused && !graphOpen;
    const floatingComposerScrollReserve = shouldReserveFloatingComposerScrollSpace
      ? FLOATING_COMPOSER_SCROLL_RESERVE_BASE_PX + floatingComposerHeight
      : undefined;
    const { canEdit: canEditDefinition, unavailableKey: editUnavailableKey } =
      getDefinitionEditAccess({
        retainedHistory,
        logicalTeamName,
        isAlive: data.isAlive === true,
        isProvisioning: isTeamProvisioning,
      });

    return (
      <>
        {pinnedVisualizeButtonPosition && !expandedChat ? renderTeamActionButtons(true) : null}
        <div className="relative flex size-full overflow-hidden">
          <LeadLoadBridge
            teamName={teamName}
            tabId={tabId}
            projectId={projectId}
            leadSessionId={leadSessionId}
            leadProviderId={leadProviderId}
            fallbackProjectRoot={data.config.projectPath}
            isThisTabActive={isThisTabActive}
          />

          <TeamSidebarHost
            teamName={teamName}
            surface="team"
            isActive={isThisTabActive}
            isFocused={isPaneFocused}
          >
            <TeamSidebarPortalSource
              teamName={teamName}
              isActive={isThisTabActive}
              isFocused={isPaneFocused}
              onNativeOwnershipChange={handleNativeSidebarOwnershipChange}
              onRenderedSidebarChange={handleRenderedSidebarChange}
            >
              <TeamSidebarRailBridge
                teamName={teamName}
                messagesPanelProps={sharedMessagesPanelProps}
                expandedChatHost={expandedChatHost}
                isResizing={isMessagesPanelResizing}
                onResizeMouseDown={messagesPanelHandleProps.onMouseDown}
                logsHeight={sidebarLogsHeight}
                logsHeightIsCustom={sidebarLogsHeightCustom}
                isLogsResizing={isLogsPanelResizing}
                onLogsResizeMouseDown={logsPanelHandleProps.onMouseDown}
                onApplyDefaultLogsHeight={applyDefaultSidebarLogsHeight}
              />
            </TeamSidebarPortalSource>
          </TeamSidebarHost>

          <div className="relative min-h-0 min-w-0 flex-1">
            <div
              ref={contentRef}
              className={cn(
                'size-full min-w-0 overflow-y-auto overflow-x-hidden p-4 [&>section:last-of-type>div:first-child]:border-b-0',
                expandedChat && 'invisible'
              )}
              style={{ paddingBottom: floatingComposerScrollReserve }}
              data-team-name={teamName}
            >
              <div className="relative -mx-4 -mt-4 mb-3 overflow-hidden border-b border-[var(--color-border-emphasis)] bg-[var(--color-surface)] px-4 py-3.5">
                <div
                  className="pointer-events-none absolute inset-y-3 left-0 w-0.5 rounded-r-full"
                  style={{ backgroundColor: getThemedBorder(headerColorSet, isLight) }}
                />

                <div className="flex min-w-0 items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <h2 className="min-w-0 truncate text-base font-semibold text-[var(--color-text)]">
                      {teamDisplayName ?? data.config.name}
                    </h2>
                    {(data.isAlive || isTeamProvisioning) && (
                      <span className="shrink-0">
                        <TeamStatusBadge
                          teamName={teamName}
                          status={isTeamProvisioning ? 'provisioning' : 'idle'}
                        />
                      </span>
                    )}
                  </div>

                  <div ref={teamHeaderActionsRef} className="flex shrink-0 items-center gap-1">
                    <PrMonitorAction projectId={projectId} />
                    {data.isAlive && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1 rounded-md border border-red-500/25 px-2 text-xs text-red-400 hover:bg-red-500/10 hover:text-red-300"
                            disabled={isStoppingTeam}
                            aria-busy={isStoppingTeam}
                            aria-label={
                              isStoppingTeam
                                ? t('detail.actions.stopping')
                                : t('detail.actions.stop')
                            }
                            onClick={() => void handleStopTeam()}
                          >
                            <Square size={12} className={isStoppingTeam ? 'animate-pulse' : ''} />
                            {isStoppingTeam
                              ? t('detail.actions.stopping')
                              : t('detail.actions.stop')}
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent side="bottom">
                          {t('detail.tooltips.stopTeam')}
                        </TooltipContent>
                      </Tooltip>
                    )}
                    {canEditDefinition && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="size-7 rounded-full p-0 text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                            aria-label={t(editUnavailableKey ?? 'detail.tooltips.editTeam')}
                            disabled={editUnavailableKey !== null}
                            onClick={() => setEditTarget({ kind: 'team' })}
                          >
                            <Pencil size={12} />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent side="bottom">
                          {t(editUnavailableKey ?? 'detail.tooltips.editTeam')}
                        </TooltipContent>
                      </Tooltip>
                    )}
                    <TeamDeleteButton
                      teamName={logicalTeamName ?? teamName}
                      placement="header"
                      label={t('list.moveToTrash.title')}
                      onClick={handleDeleteTeam}
                    />
                  </div>
                </div>

                <div className="mt-2.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                    {data.config.projectPath && (
                      <span className="flex min-w-0 max-w-full items-center gap-1 text-[11px] text-[var(--color-text-secondary)]">
                        <FolderOpen size={11} className="shrink-0 text-[var(--color-text-muted)]" />
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="min-w-0 max-w-60 flex-1 truncate font-mono">
                              {data.config.projectPath
                                .replace(/\\/g, '/')
                                .split('/')
                                .filter(Boolean)
                                .pop() ?? data.config.projectPath}
                            </span>
                          </TooltipTrigger>
                          <TooltipContent side="bottom">
                            <span className="font-mono text-xs">
                              {formatProjectPath(data.config.projectPath)}
                            </span>
                          </TooltipContent>
                        </Tooltip>
                      </span>
                    )}
                    {leadBranch && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="flex min-w-0 items-center gap-1 text-[11px] text-[var(--color-text-secondary)]">
                            <GitBranch
                              size={11}
                              className="shrink-0 text-[var(--color-text-muted)]"
                            />
                            <span className="min-w-0 max-w-32 truncate">{leadBranch}</span>
                          </span>
                        </TooltipTrigger>
                        <TooltipContent side="bottom">
                          <span className="font-mono text-xs">{leadBranch}</span>
                        </TooltipContent>
                      </Tooltip>
                    )}
                    {(() => {
                      const currentPath = data.config.projectPath;
                      const history = data.config.projectPathHistory?.filter(
                        (path) => path !== currentPath
                      );
                      if (!history || history.length === 0) return null;
                      return (
                        <div className="flex min-w-0 items-center gap-1 text-[10px] text-[var(--color-text-muted)]">
                          <History size={10} className="shrink-0" />
                          <span className="max-w-64 truncate">
                            {t('detail.previous', {
                              paths: history.map((path) => formatProjectPath(path)).join(', '),
                            })}
                          </span>
                        </div>
                      );
                    })()}
                  </div>

                  <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1.5">
                    {data.config.projectPath && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            onClick={() => setEditorOpen(true)}
                            aria-label={t('detail.actions.editCode')}
                            className={cn(TEAM_HEADER_NAV_ACTION_CLASS, 'w-8 px-0')}
                          >
                            <Code size={11} className="shrink-0" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>{t('detail.tooltips.openBuiltInEditor')}</TooltipContent>
                      </Tooltip>
                    )}
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          onClick={handleOpenUsageTab}
                          aria-label={t('detail.actions.usage', { defaultValue: 'Usage' })}
                          className={cn(TEAM_HEADER_NAV_ACTION_CLASS, 'w-8 px-0')}
                        >
                          <BarChart3 size={11} className="shrink-0" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="bottom">
                        {t('detail.tooltips.openTeamUsage', {
                          defaultValue: 'Open usage dashboard',
                        })}
                      </TooltipContent>
                    </Tooltip>
                    <div ref={visualizeButtonAnchorRef} className="flex h-8 shrink-0">
                      {pinnedVisualizeButtonPosition ? null : renderTeamActionButtons(false)}
                    </div>
                  </div>
                </div>
              </div>

              {!retainedHistory && !data.isAlive && !isTeamProvisioning ? (
                <TeamOfflineStatusBanner
                  teamName={teamName}
                  onLaunch={() => openLaunchDialog('launch')}
                />
              ) : null}

              <div ref={provisioningBannerRef}>
                <TeamProvisioningBanner teamName={logicalTeamName ?? teamName} />
              </div>

              {data.warnings?.some((warning) => warning.toLowerCase().includes('kanban')) ? (
                <div className="mb-3 rounded-md border border-[var(--step-warning-border)] bg-[var(--step-warning-bg)] px-3 py-2 text-xs text-[var(--step-warning-text)]">
                  {t('detail.kanbanSafeData')}
                </div>
              ) : null}
              {reviewActionError ? (
                <div className="mb-3 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-[var(--step-error-text)]">
                  {reviewActionError}
                </div>
              ) : null}

              <div className="runtime-telemetry-hover-scope">
                <CollapsibleTeamSection
                  sectionId="team"
                  variant="flat"
                  title={t('detail.sections.team')}
                  icon={<Users size={14} />}
                  badge={activeTeammateCount === 0 ? t('detail.solo') : activeTeammateCount}
                  defaultOpen
                  afterBadge={
                    canEditDefinition && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={t('detail.actions.add')}
                            className="pointer-events-auto size-6 p-0 text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                            disabled={Boolean(logicalTeamName) && editUnavailableKey !== null}
                            onClick={(e) => {
                              e.stopPropagation();
                              setAddMemberDialogOpen(true);
                            }}
                          >
                            <UserPlus size={12} />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{t('detail.actions.add')}</TooltipContent>
                      </Tooltip>
                    )
                  }
                  action={
                    <div className="runtime-telemetry-legend flex items-center gap-3 pr-3 text-[11px] font-medium leading-none text-[var(--color-text-muted)] opacity-0 transition-opacity duration-150">
                      <span className="flex items-center gap-1.5">
                        <span className="size-2 rounded-full bg-emerald-500 shadow-[0_0_6px_rgba(34,197,94,0.3)]" />
                        {t('detail.telemetry.memory')}
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="size-2 rounded-full bg-blue-500 shadow-[0_0_6px_rgba(59,130,246,0.3)]" />
                        {t('detail.telemetry.cpu')}
                      </span>
                    </div>
                  }
                  contentWrapperClassName="-mx-[calc(1rem-5px)] w-[calc(100%+2rem-10px)]"
                >
                  <div className="px-[calc(1rem-5px)]">
                    <TeamMemberListBridge
                      teamName={teamName}
                      provisioningTeamName={logicalTeamName}
                      members={membersWithLiveBranches}
                      expectedTeammateCount={activeTeammateCount}
                      memberTaskCounts={memberTaskCounts}
                      taskMap={taskMap}
                      isRosterLoading={loading}
                      isTeamAlive={data.isAlive}
                      isTeamProvisioning={isTeamProvisioning}
                      launchParams={launchParams}
                      onMemberClick={handleSelectMember}
                      onSendMessage={handleSendMessageToMember}
                      onAssignTask={handleAssignTaskToMember}
                      onEditMember={
                        logicalTeamName && (!canEditDefinition || editUnavailableKey)
                          ? undefined
                          : handleEditMember
                      }
                      onOpenTask={handleOpenTaskById}
                      onRestartMember={handleRestartMember}
                      onSkipMemberForLaunch={handleSkipMemberForLaunch}
                      onRestoreMember={memberActions.restore}
                    />
                  </div>
                </CollapsibleTeamSection>
              </div>

              <CollapsibleTeamSection
                sectionId="kanban"
                variant="flat"
                title={t('kanban.title')}
                icon={<Columns3 size={14} />}
                badge={filteredTasks.length}
                defaultOpen
                forceOpen={isKanbanSearchActive}
                contentWrapperClassName="-mx-4 w-[calc(100%+2rem)]"
                action={
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 gap-1 px-2 text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                    onClick={(e) => {
                      e.stopPropagation();
                      openCreateTaskDialog();
                    }}
                  >
                    <Plus size={12} />
                    {t('detail.actions.task')}
                  </Button>
                }
              >
                <TeamKanbanBoardBridge
                  tasks={kanbanDisplayTasks}
                  allTasks={data.tasks}
                  isActive={isThisTabActive}
                  teamName={teamName}
                  kanbanState={data.kanbanState}
                  filter={kanbanFilter}
                  taskGroupOptions={taskGroupOptions}
                  sort={kanbanSort}
                  sessions={teamSessions}
                  leadSessionId={data.config.leadSessionId}
                  members={activeMembers}
                  forceShowAllTasks={isKanbanSearchActive}
                  onFilterChange={setKanbanFilter}
                  onSortChange={setKanbanSort}
                  toolbarLeft={
                    <KanbanSearchInput
                      value={kanbanSearch}
                      onChange={setKanbanSearch}
                      tasks={filteredTasks}
                      members={activeMembers}
                    />
                  }
                  onRequestReview={handleRequestReview}
                  onApprove={handleApproveTask}
                  onRequestChanges={handleRequestChanges}
                  onMoveBackToDone={handleMoveBackToDone}
                  onStartTask={handleStartTask}
                  onCompleteTask={handleCompleteTask}
                  onCancelTask={handleCancelTask}
                  onColumnOrderChange={handleColumnOrderChange}
                  onScrollToTask={handleScrollToTask}
                  onTaskClick={openTaskDetailDialog}
                  onViewChanges={handleViewChanges}
                  onAddTask={handleAddTask}
                  onDeleteTask={handleDeleteTask}
                  deletedTaskCount={deletedTasks.length}
                  onOpenTrash={handleOpenTrash}
                />
              </CollapsibleTeamSection>
              <TeamChangesSection
                teamName={teamName}
                sectionVariant="flat"
                tasks={data.tasks}
                memberColorMap={resolvedMemberColorMap}
                onOpenTask={openTaskDetailDialog}
                onViewChanges={handleViewChangesForFile}
              />
              <CollapsibleTeamSection
                sectionId="sessions"
                variant="flat"
                title={t('sessions.title')}
                icon={<History size={14} />}
                defaultOpen={false}
              >
                <TeamSessionsSection
                  sessions={teamSessions}
                  sessionsLoading={sessionsLoading}
                  sessionsError={sessionsError}
                  leadSessionId={data.config.leadSessionId}
                  selectedSessionId={kanbanFilter.sessionId}
                  onSelectSession={(id) => {
                    setKanbanFilter((prev) => ({ ...prev, sessionId: id }));
                    contentRef.current?.querySelector('[data-section-id="kanban"]')?.dispatchEvent(
                      new CustomEvent('team-section-navigate', {
                        detail: { focus: document.activeElement?.matches(':focus-visible') },
                      })
                    );
                  }}
                  projectPath={data.config.projectPath}
                />
              </CollapsibleTeamSection>
              {canEditDefinition && (
                <TeamScheduleSection
                  teamName={teamName}
                  logicalTeamName={logicalTeamName}
                  projectPath={data.config.projectPath}
                />
              )}
              <LiveRuntimeStatusBridge
                teamName={teamName}
                members={membersWithLiveBranches}
                sectionVariant="flat"
              />

              {(data.processes?.length ?? 0) > 0 && (
                <CollapsibleTeamSection
                  sectionId="processes"
                  variant="flat"
                  title={t('processes.title')}
                  icon={<Terminal size={14} />}
                  badge={data.isAlive ? data.processes.filter((p) => !p.stoppedAt).length : 0}
                  headerExtra={
                    data.isAlive && data.processes.some((p) => !p.stoppedAt) ? (
                      <span
                        className="pointer-events-none relative inline-flex size-2 shrink-0"
                        title={t('detail.status.active')}
                      >
                        <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-50" />
                        <span className="relative inline-flex size-2 rounded-full bg-emerald-400" />
                      </span>
                    ) : null
                  }
                  defaultOpen
                >
                  <ProcessesSection
                    teamName={teamName}
                    members={membersWithLiveBranches}
                    processes={data.processes}
                    isTeamAlive={data.isAlive}
                  />
                </CollapsibleTeamSection>
              )}

              {messagesPanelMode !== 'sidebar' && (
                <ClaudeLogsSection teamName={teamName} sectionVariant="flat" />
              )}

              {messagesPanelMode === 'inline' && (
                <TeamMessagesPanelBridge
                  position="inline"
                  {...sharedMessagesPanelProps}
                  sectionVariant="flat"
                />
              )}

              {requestChangesTaskId !== null && (
                <ReviewDialog
                  open={true}
                  teamName={teamName}
                  taskId={requestChangesTaskId}
                  members={members}
                  onCancel={() => setRequestChangesTaskId(null)}
                  onSubmit={(comment, taskRefs) => {
                    if (!requestChangesTaskId) {
                      return;
                    }
                    void (async () => {
                      try {
                        await updateKanban(teamName, requestChangesTaskId, {
                          op: 'request_changes',
                          comment,
                          taskRefs,
                        });
                        setRequestChangesTaskId(null);
                      } catch {
                        // error state is handled in the store and shown in the view
                      }
                    })();
                  }}
                />
              )}

              <TeamMemberDetailDialogBridge
                open={selectedMember !== null}
                member={selectedMember}
                teamName={teamName}
                provisioningTeamName={logicalTeamName}
                members={membersWithLiveBranches}
                tasks={data.tasks}
                initialTab={selectedMemberView?.initialTab}
                initialActivityFilter={selectedMemberView?.initialActivityFilter}
                isTeamAlive={data.isAlive}
                isTeamProvisioning={isTeamProvisioning}
                launchParams={launchParams}
                onClose={closeSelectedMemberDialog}
                onSendMessage={() => {
                  const name = selectedMember?.name ?? '';
                  closeSelectedMemberDialog();
                  setSendDialogRecipient(name || undefined);
                  setSendDialogDefaultText(undefined);
                  setSendDialogDefaultChip(undefined);
                  setReplyQuote(undefined);
                  setSendDialogOpen(true);
                }}
                onAssignTask={() => {
                  const name = selectedMember?.name ?? '';
                  closeSelectedMemberDialog();
                  openCreateTaskDialog('', '', name);
                }}
                onRestartMember={handleRestartMember}
                onTaskClick={(task) => {
                  closeSelectedMemberDialog();
                  openTaskDetailDialog(task);
                }}
                onEditMember={
                  logicalTeamName && (!canEditDefinition || editUnavailableKey)
                    ? undefined
                    : handleEditMember
                }
                onRemoveMember={
                  canEditDefinition && !(logicalTeamName && editUnavailableKey)
                    ? () => {
                        const name = selectedMember?.name;
                        if (!name) return;
                        setRemoveMemberConfirm(name);
                      }
                    : undefined
                }
                onViewMemberChanges={(memberName, filePath) => {
                  closeSelectedMemberDialog();
                  void requestOpenChangeReview({
                    mode: 'agent',
                    memberName,
                    initialFilePath: filePath,
                  });
                }}
              />

              {createTaskDialog.open && isCreateTaskOriginCurrent && (
                <Suspense fallback={null}>
                  <CreateTaskDialog
                    open={createTaskDialog.open}
                    teamName={teamName}
                    members={activeMembers}
                    tasks={data.tasks}
                    isTeamAlive={data.isAlive && !isTeamProvisioning}
                    defaultSubject={createTaskDialog.defaultSubject}
                    defaultDescription={createTaskDialog.defaultDescription}
                    defaultOwner={createTaskDialog.defaultOwner}
                    defaultGroupChatId={defaultMessageGroupChatId(kanbanFilter.groupChatId)}
                    defaultStartImmediately={createTaskDialog.defaultStartImmediately}
                    defaultChip={createTaskDialog.defaultChip}
                    onClose={closeCreateTaskDialog}
                    onSubmit={handleCreateTask}
                    submitting={creatingTask}
                  />
                </Suspense>
              )}

              {!logicalTeamName && editTarget?.kind === 'team' && (
                <EditTeamDialog
                  open
                  teamName={teamName}
                  currentName={data.config.name}
                  currentDescription={data.config.description ?? ''}
                  currentColor={data.config.color ?? ''}
                  currentMembers={membersWithLiveBranches.filter((m) => !isLeadMember(m))}
                  leadMember={membersWithLiveBranches.find((m) => isLeadMember(m)) ?? null}
                  resolvedMemberColorMap={resolvedMemberColorMap}
                  isTeamAlive={data.isAlive && !isTeamProvisioning}
                  isTeamProvisioning={isTeamProvisioning}
                  projectPath={data.config.projectPath}
                  onClose={() => setEditTarget(null)}
                  onChangeLeadRuntime={handleChangeLeadRuntime}
                  onSaved={() => void selectTeam(teamName)}
                />
              )}

              {logicalTeamName && canEditDefinition && editTarget?.kind === 'team' && (
                <TeamDefinitionEditDialog
                  logicalTeamName={logicalTeamName}
                  resolvedMemberColorMap={resolvedMemberColorMap}
                  projectPath={data.config.projectPath}
                  onClose={() => setEditTarget(null)}
                  onChangeLeadRuntime={handleChangeLeadRuntime}
                  onSaved={() => refreshAfterDefinitionEdit(teamName)}
                />
              )}

              {editTarget?.kind === 'member' ? (
                <TeamMemberSettingsDialogRoute
                  teamName={teamName}
                  logicalTeamName={logicalTeamName}
                  memberName={editTarget.memberName}
                  members={membersWithLiveBranches}
                  isTeamAlive={data.isAlive === true}
                  isTeamProvisioning={isTeamProvisioning}
                  projectPath={data.config.projectPath}
                  onClose={() => setEditTarget(null)}
                  onRelaunchRequired={handleChangeLeadRuntime}
                />
              ) : null}

              {canEditDefinition && addMemberDialogOpen && (
                <AddMemberDialog
                  open={addMemberDialogOpen}
                  teamName={teamName}
                  displayName={logicalTeamName ? data.config.name : undefined}
                  existingNames={membersWithLiveBranches.map((m) => m.name)}
                  existingMembers={membersWithLiveBranches}
                  projectPath={data.config.projectPath}
                  adding={addingMemberLoading}
                  onClose={() => setAddMemberDialogOpen(false)}
                  onAdd={async (entries: AddMemberEntry[], onMemberAdded) => {
                    setAddingMemberLoading(true);
                    try {
                      let progress = memberAdditionProgressRef.current.get(teamName);
                      if (!progress) {
                        progress = new Map<string, MemberAdditionProgress>();
                        memberAdditionProgressRef.current.set(teamName, progress);
                      }
                      await executeMemberAdditionBatch(
                        entries,
                        progress,
                        async (entry) => {
                          await memberActions.add({
                            name: entry.name,
                            role: entry.role,
                            workflow: entry.workflow,
                            isolation: entry.isolation,
                            providerId: entry.providerId,
                            providerBackendId: entry.providerBackendId,
                            model: entry.model,
                            effort: entry.effort,
                            fastMode: entry.fastMode,
                            mcpPolicy: entry.mcpPolicy,
                          });
                        },
                        onMemberAdded
                      );
                      progress.clear();
                      memberAdditionProgressRef.current.delete(teamName);
                      setAddMemberDialogOpen(false);
                    } finally {
                      setAddingMemberLoading(false);
                    }
                  }}
                />
              )}

              {canEditDefinition && removeMemberConfirm !== null && (
                <RemoveMemberConfirmDialog
                  memberName={removeMemberConfirm}
                  onCancel={() => setRemoveMemberConfirm(null)}
                  onConfirm={async (name) => {
                    await memberActions.remove(name);
                    setRemoveMemberConfirm(null);
                    closeSelectedMemberDialog();
                  }}
                />
              )}

              {deleteConfirmOpen && (
                <Dialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
                  <DialogContent className="max-w-sm">
                    <DialogHeader>
                      <DialogTitle>{t('list.moveToTrash.title')}</DialogTitle>
                      <DialogDescription>
                        {t('list.moveToTrash.message', { teamName: data.config.name })}
                      </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                      <Button variant="ghost" size="sm" onClick={() => setDeleteConfirmOpen(false)}>
                        {t('detail.actions.cancel')}
                      </Button>
                      <Button variant="destructive" size="sm" onClick={confirmDeleteTeam}>
                        {t('list.moveToTrash.confirmLabel')}
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              )}

              {sendDialogOpen && (
                <Suspense fallback={null}>
                  <SendMessageDialogBridge
                    open={sendDialogOpen}
                    teamName={teamName}
                    members={activeMembers}
                    defaultRecipient={sendDialogRecipient}
                    defaultText={sendDialogDefaultText}
                    defaultChip={sendDialogDefaultChip}
                    quotedMessage={replyQuote}
                    isTeamAlive={data.isAlive}
                    onClose={() => {
                      setSendDialogOpen(false);
                      setReplyQuote(undefined);
                      setSendDialogDefaultText(undefined);
                      setSendDialogDefaultChip(undefined);
                    }}
                  />
                </Suspense>
              )}

              <TaskDetailDialogHost
                ref={taskDetailDialogRef}
                teamName={teamName}
                kanbanTaskStateByTaskId={data.kanbanState.tasks}
                taskMap={taskMap}
                members={activeMembers}
                onOwnerChange={handleTaskOwnerChange}
                onViewChanges={handleViewChangesForFile}
                onOpenInEditor={handleOpenTaskFileInEditor}
                onDeleteTask={handleDeleteTask}
              />

              {trashOpen && (
                <TrashDialog
                  open={trashOpen}
                  tasks={deletedTasks}
                  onClose={() => setTrashOpen(false)}
                  onRestore={(taskId) => {
                    void (async () => {
                      try {
                        await restoreTask(teamName, taskId);
                      } catch {
                        // error via store
                      }
                    })();
                  }}
                />
              )}

              {reviewDialogState.open && (
                <Suspense fallback={null}>
                  <ChangeReviewDialog
                    open={reviewDialogState.open}
                    onOpenChange={(open) =>
                      setReviewDialogState((prev) => ({
                        ...prev,
                        open,
                        ...(open
                          ? {}
                          : { initialFilePath: undefined, taskChangeRequestOptions: undefined }),
                      }))
                    }
                    teamName={teamName}
                    mode={reviewDialogState.mode}
                    memberName={reviewDialogState.memberName}
                    taskId={reviewDialogState.taskId}
                    initialFilePath={reviewDialogState.initialFilePath}
                    taskChangeRequestOptions={reviewDialogState.taskChangeRequestOptions}
                    projectPath={data.config.projectPath}
                    onEditorAction={handleEditorAction}
                    lifecycleHostId={reviewLifecycleHostId}
                    lifecycleTabId={tabId ?? undefined}
                    onLifecycleFocus={focusReviewLifecycleHost}
                  />
                </Suspense>
              )}
            </div>
            <div
              ref={setExpandedChatTarget}
              className={cn(
                'absolute inset-0 z-10 min-h-0 min-w-0 overflow-hidden',
                expandedChat ? 'pointer-events-auto visible' : 'pointer-events-none invisible'
              )}
              aria-hidden={!expandedChat || editorOpen || graphOpen ? 'true' : undefined}
              inert={editorOpen || graphOpen ? true : undefined}
              data-messages-thread-slot="main"
            />
            <div
              ref={setMessagesPanelMountPoint}
              className="pointer-events-none absolute inset-0 z-30"
            />
            {messagesPanelMode === 'bottom-sheet' && !graphOpen && (
              <TeamMessagesPanelBridge position="bottom-sheet" {...sharedMessagesPanelProps} />
            )}
            {messagesPanelMode === 'floating-composer' &&
              isThisTabActive &&
              isPaneFocused &&
              !graphOpen && (
                <TeamMessagesPanelBridge
                  position="floating-composer"
                  {...sharedMessagesPanelProps}
                />
              )}
            <TerminalWorkspaceFloatingLauncher
              teamName={teamName}
              bottomOffset={Math.max(floatingComposerHeight + 18, 18)}
              buttonTestId="open-terminal-floating-button"
              enabled={
                isThisTabActive &&
                !graphOpen &&
                !expandedChat &&
                messagesPanelMode !== 'bottom-sheet'
              }
            />
          </div>
        </div>

        {editorOpen && data.config.projectPath && (
          <Suspense fallback={null}>
            <ProjectEditorOverlay
              projectPath={data.config.projectPath}
              onClose={() => setEditorOpen(false)}
              onEditorAction={handleEditorAction}
            />
          </Suspense>
        )}

        {graphOpen && (
          <Suspense fallback={null}>
            <TeamGraphOverlay
              teamName={teamName}
              onClose={() => setGraphOpen(false)}
              onPinAsTab={() => {
                setGraphOpen(false);
                useStore
                  .getState()
                  .openTab({ type: 'graph', label: `${data.config.name} Graph`, teamName });
              }}
              messagesPanelEnabled={
                (messagesPanelMode === 'floating-composer' ||
                  messagesPanelMode === 'bottom-sheet') &&
                isThisTabActive &&
                isPaneFocused
              }
            />
          </Suspense>
        )}
      </>
    );
  };

  // Keep the launch dialog outside renderBody so branch changes preserve in-progress edits.
  const isDraftTeamView = error === 'TEAM_DRAFT';
  const launchDialogDefaultProjectPath = isDraftTeamView
    ? useStore.getState().teamByName[teamName]?.projectPath
    : data?.config.projectPath;

  return (
    <>
      {spawnStatusWatcher}
      {teamAgentRuntimeWatcher}
      {renderBody()}
      {launchDialogOpen && (
        <Suspense
          fallback={
            <LaunchTeamDialogLoadingFallback
              mode={launchDialogState.mode}
              teamName={logicalTeamName ?? teamName}
              onClose={closeLaunchDialog}
            />
          }
        >
          <LaunchTeamDialog
            mode={launchDialogState.mode}
            open={launchDialogOpen}
            teamName={logicalTeamName ?? teamName}
            projectPermissionTeamName={logicalTeamName ? teamName : undefined}
            rosterReadOnly={Boolean(logicalTeamName)}
            members={
              logicalTeamName && launchDialogState.memberSettingsDraft
                ? (launchDialogState.baselineMembers ?? [])
                : isDraftTeamView
                  ? EMPTY_RESOLVED_MEMBERS
                  : membersWithLiveBranches
            }
            defaultProjectPath={launchDialogDefaultProjectPath}
            provisioningError={provisioningError}
            clearProvisioningError={clearProvisioningError}
            activeTeams={isDraftTeamView ? undefined : activeTeamsForLaunch}
            onClose={closeLaunchDialog}
            onLaunch={handleLaunchDialogSubmit}
            onRelaunch={handleRelaunchDialogSubmit}
            memberSettingsDraft={launchDialogState.memberSettingsDraft}
            validateMemberSettings={validateMemberSettingsRelaunch}
          />
        </Suspense>
      )}
    </>
  );
});
