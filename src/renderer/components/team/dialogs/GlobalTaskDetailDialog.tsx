import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { taskDetailKey, useTaskDetailSession } from '@features/team-task-detail/renderer';
import { api } from '@renderer/api';
import { useStore } from '@renderer/store';
import {
  selectResolvedMembersForTeamName,
  selectTeamDataForName,
} from '@renderer/store/slices/teamSlice';
import { buildTaskChangeRequestOptions } from '@renderer/utils/taskChangeRequest';
import { createLogger } from '@shared/utils/logger';
import { ExternalLink } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import { resolveVerifiedProjectTaskNavigation } from '../teamProjectSelection';

import {
  hasSelectedTargetTeamData,
  shouldKeepGlobalTaskDialogLoading,
} from './globalTaskDetailDialogLoading';
import { readOpenTeamDestination } from './globalTaskOpenTeam';
import { TaskDetailDialog } from './TaskDetailDialog';

import type { TaskDetailIdentity } from '@features/team-task-detail/renderer';
import type { ResolvedTeamMember, TeamTaskWithKanban } from '@shared/types';

const logger = createLogger('Renderer:GlobalTaskDetailDialog');
const EMPTY_TARGET_MEMBERS: readonly ResolvedTeamMember[] = [];

/**
 * Global wrapper around TaskDetailDialog.
 * Mounted at layout level so it can be opened from anywhere (e.g. sidebar)
 * without navigating to the team page first.
 */
export const GlobalTaskDetailDialog = (): React.JSX.Element | null => {
  const { t } = useAppTranslation('team');
  const {
    globalTaskDetail,
    closeGlobalTaskDetail,
    targetTeamData,
    targetMembers,
    setTaskDetailSurfaceInterest,
    taskDetailEntry,
    ensureTaskDetail,
    openTeamTab,
    openTaskDetailReview,
  } = useStore(
    useShallow((s) => {
      const detail =
        s.globalTaskDetail?.contextId === s.activeContextId ? s.globalTaskDetail : null;
      return {
        globalTaskDetail: detail,
        closeGlobalTaskDetail: s.closeGlobalTaskDetail,
        ensureTaskDetail: s.ensureTaskDetail,
        targetTeamData: detail ? selectTeamDataForName(s, detail.teamName) : null,
        targetMembers: detail
          ? selectResolvedMembersForTeamName(s, detail.teamName)
          : EMPTY_TARGET_MEMBERS,
        setTaskDetailSurfaceInterest: s.setTaskDetailSurfaceInterest,
        taskDetailEntry: detail ? s.taskDetailById[taskDetailKey(detail)] : undefined,
        openTeamTab: s.openTeamTab,
        openTaskDetailReview: s.openTaskDetailReview,
      };
    })
  );

  const teamName = globalTaskDetail?.teamName ?? '';
  const taskId = globalTaskDetail?.taskId ?? '';
  const commentId = globalTaskDetail?.commentId;
  const identity = useMemo(
    () =>
      globalTaskDetail
        ? {
            contextId: globalTaskDetail.contextId,
            teamName: globalTaskDetail.teamName,
            taskId: globalTaskDetail.taskId,
          }
        : null,
    [globalTaskDetail]
  );
  const hasTargetTeamData = hasSelectedTargetTeamData(
    teamName,
    globalTaskDetail?.teamName ?? null,
    targetTeamData?.teamName ?? null
  );
  // Short refusal code of the last failed "Open team"; the dialog stays open and says so.
  const [openTeamError, setOpenTeamError] = useState<string | null>(null);
  useEffect(() => setOpenTeamError(null), [identity]);
  const fallbackIdentity = useMemo(() => ({ contextId: '', teamName: '', taskId: '' }), []);
  const surfaceIdRef = useRef(crypto.randomUUID());
  const sessionController = useTaskDetailSession({
    identity: identity ?? fallbackIdentity,
    surfaceId: surfaceIdRef.current,
    currentTask: taskDetailEntry?.full ?? null,
    enabled: Boolean(identity),
  });

  useEffect(() => {
    const surfaceId = surfaceIdRef.current;
    setTaskDetailSurfaceInterest(surfaceId, identity);
    return () => setTaskDetailSurfaceInterest(surfaceId, null);
  }, [identity, setTaskDetailSurfaceInterest]);

  const isFullTeamLoaded = hasTargetTeamData;

  const taskMap = useMemo(() => {
    const map = new Map<string, TeamTaskWithKanban>();
    if (!globalTaskDetail) return map;
    for (const preview of targetTeamData?.tasks ?? []) map.set(preview.id, preview);
    if (taskDetailEntry?.full) map.set(taskDetailEntry.full.id, taskDetailEntry.full);
    return map;
  }, [globalTaskDetail, targetTeamData?.tasks, taskDetailEntry?.full]);

  const activeMembers = useMemo(() => targetMembers.filter((m) => !m.removedAt), [targetMembers]);

  const handleOpenTeam = useCallback((): void => {
    if (!identity || identity.contextId !== useStore.getState().activeContextId) return;
    setOpenTeamError(null);
    void (async () => {
      const isCurrent = (): boolean => {
        const current = useStore.getState();
        return (
          current.activeContextId === identity.contextId &&
          current.globalTaskDetail?.teamName === identity.teamName &&
          current.globalTaskDetail?.taskId === identity.taskId
        );
      };
      const read = await readOpenTeamDestination(
        () => api.teams.getProjectContextView(identity.teamName),
        isCurrent
      );
      if (read.kind === 'stale') return;
      if (read.kind === 'failed') {
        logger.warn('Open team was refused', { code: read.code });
        setOpenTeamError(read.code);
        return;
      }
      const { destination } = read;
      const current = useStore.getState();
      closeGlobalTaskDetail();
      if (destination.state === 'redirect') {
        // The backend verified the physical alias. If its project disappeared
        // from discovery, keep that exact history rather than the sidebar's project.
        const target = resolveVerifiedProjectTaskNavigation(
          identity.teamName,
          destination,
          current.repositoryGroups,
          current.projects
        );
        openTeamTab(target.teamName, target.projectPath);
      } else {
        openTeamTab(identity.teamName);
      }
    })();
  }, [closeGlobalTaskDetail, identity, openTeamTab]);

  const handleOpenTaskTab = useCallback((): void => {
    if (sessionController.openInTaskTab()) closeGlobalTaskDetail();
  }, [closeGlobalTaskDetail, sessionController]);

  const retryTaskDetailRead = useCallback(
    (identity: TaskDetailIdentity) => {
      if (sessionController.isOriginCurrent()) void ensureTaskDetail(identity);
    },
    [ensureTaskDetail, sessionController]
  );

  const handleViewChanges = useCallback(
    (viewTaskId: string, filePath?: string) => {
      if (!identity || identity.contextId !== useStore.getState().activeContextId) return;
      const targetTask = taskMap.get(viewTaskId);
      if (!targetTask) return;
      if (
        openTaskDetailReview(
          { ...identity, taskId: viewTaskId },
          {
            filePath,
            requestOptions: buildTaskChangeRequestOptions(targetTask),
          }
        )
      )
        closeGlobalTaskDetail();
    },
    [closeGlobalTaskDetail, identity, openTaskDetailReview, taskMap]
  );

  if (!globalTaskDetail) return null;

  const task = taskDetailEntry?.full ?? null;
  const kanbanTaskState = targetTeamData?.kanbanState.tasks[taskId];
  const loading = shouldKeepGlobalTaskDialogLoading({
    identity,
    taskDetail: taskDetailEntry ?? null,
  });

  return (
    <TaskDetailDialog
      open
      variant={isFullTeamLoaded ? 'team' : 'global'}
      loading={loading}
      task={task}
      readPhase={taskDetailEntry?.phase}
      readError={taskDetailEntry?.error ?? null}
      teamName={teamName}
      projectPath={targetTeamData?.config.projectPath ?? null}
      sessionController={sessionController}
      kanbanTaskState={kanbanTaskState}
      taskMap={taskMap}
      members={activeMembers}
      onClose={closeGlobalTaskDetail}
      onOwnerChange={undefined}
      onViewChanges={isFullTeamLoaded ? handleViewChanges : undefined}
      onOpenInTaskTab={identity ? handleOpenTaskTab : undefined}
      onRetryRead={retryTaskDetailRead}
      focusCommentId={commentId}
      headerExtra={
        <>
          {openTeamError ? (
            <span role="alert" className="text-xs text-red-400">
              {t('dialogs.actions.openTeamFailed')}
            </span>
          ) : null}
          <button
            type="button"
            data-open-team-error={openTeamError ?? undefined}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--color-border)] px-3 py-1.5 text-xs text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-surface-raised)] hover:text-[var(--color-text)]"
            onClick={handleOpenTeam}
          >
            <ExternalLink size={12} />
            {t('dialogs.actions.openTeam')}
          </button>
        </>
      }
    />
  );
};
