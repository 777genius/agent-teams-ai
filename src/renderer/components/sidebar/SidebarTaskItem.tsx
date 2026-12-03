import { memo, useEffect, useMemo, useRef, useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { TaskDragHandle, useTaskFolderMode } from '@features/task-folders/renderer';
import { Slot } from '@radix-ui/react-slot';
import { preloadGlobalTaskDetailDialog } from '@renderer/components/layout/GlobalTaskDetailDialogSlot';
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip';
import { getTeamColorSet } from '@renderer/constants/teamColors';
import { useRelativeTimeClock } from '@renderer/hooks/useRelativeTimeClock';
import { useTheme } from '@renderer/hooks/useTheme';
import { useUnreadCommentCount } from '@renderer/hooks/useUnreadCommentCount';
import { cn } from '@renderer/lib/utils';
import { clearTaskManualUnread } from '@renderer/services/commentReadStorage';
import { useStore } from '@renderer/store';
import { isImeComposing } from '@renderer/utils/imeComposition';
import { buildMemberColorMap, REVIEW_STATE_DISPLAY } from '@renderer/utils/memberHelpers';
import { nameColorSet } from '@renderer/utils/projectColor';
import { projectColor } from '@renderer/utils/projectColor';
import { projectLabelFromPath } from '@renderer/utils/taskGrouping';
import {
  getTeamTaskWorkflowColumn,
  isTeamTaskNeedsFixActionable,
} from '@shared/utils/teamTaskState';
import { Archive, CheckCircle2, Circle, Eye, Loader2, ShieldCheck, Trash2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import {
  formatExactTaskDateTime,
  formatTaskUpdatedRelativeTime,
  getMeaningfulTaskUpdatedAt,
} from './sidebarTaskTime';

import type { GlobalTask, TeamTaskStatus } from '@shared/types';
import type { LucideIcon } from 'lucide-react';

const statusConfig: Record<TeamTaskStatus, { icon: LucideIcon; color: string; key: string }> = {
  pending: { icon: Circle, color: 'text-amber-400', key: 'pending' },
  in_progress: { icon: Loader2, color: 'text-blue-400', key: 'in_progress' },
  completed: { icon: CheckCircle2, color: 'text-emerald-400', key: 'completed' },
  deleted: { icon: Circle, color: 'text-zinc-500', key: 'deleted' },
};

type SidebarTaskItemInjectedProps = Omit<
  React.ComponentProps<'div'>,
  'children' | 'className' | 'style' | 'ref'
>;

interface SidebarTaskItemProps extends SidebarTaskItemInjectedProps {
  task: GlobalTask;
  contextId: string;
  ref?: React.Ref<HTMLDivElement>;
  cardScope?: 'sidebar' | 'tree';
  hideTeamName?: boolean;
  hideProjectName?: boolean;
  showTeamName?: boolean;
  revealTeamNameOnTaskHover?: boolean;
  /** Optional theme value from list parents to avoid one theme subscription per row. */
  isLight?: boolean;
  /** Pauses the in-progress spinner when the parent team is offline. */
  teamOffline?: boolean;
  /** The composite key "teamName:taskId" of the task being renamed, or null */
  renamingKey?: string | null;
  /** Called when rename is completed with Enter or blur */
  onRenameComplete?: (teamName: string, taskId: string, newSubject: string) => void;
  /** Called when rename is cancelled with Escape */
  onRenameCancel?: () => void;
  /** Returns a custom display subject if the task was renamed locally */
  getDisplaySubject?: (task: GlobalTask) => string | undefined;
  /** Precomputed custom display subject from list parents. */
  displaySubjectOverride?: string;
  ownerColorName?: string | null;
  isArchived?: boolean;
  /** Tree integration keeps Headless Tree/native props on the shared presentation root. */
  containerProps?: React.ComponentProps<'div'>;
  /** Injects the tree's real sibling drag Button without copying row presentation JSX. */
  renderDragHandle?: (defaultHandle: React.ReactNode) => React.ReactNode;
  menuSlot?: React.ReactNode;
  onOpenDetail?: (teamName: string, taskId: string) => void;
}

const SidebarTaskItemContent = ({
  task,
  contextId,
  cardScope,
  hideTeamName,
  hideProjectName,
  showTeamName,
  revealTeamNameOnTaskHover,
  isLight,
  teamOffline = false,
  renamingKey,
  onRenameComplete,
  onRenameCancel,
  getDisplaySubject,
  displaySubjectOverride,
  ownerColorName,
  isArchived = false,
  containerProps,
  renderDragHandle,
  menuSlot,
  onOpenDetail,
  ref: forwardedRef,
  ...triggerProps
}: SidebarTaskItemProps & { isLight: boolean }): React.JSX.Element => {
  const { t } = useAppTranslation('team');
  const { t: tCommon, resolvedLanguage } = useAppTranslation('common');
  const openGlobalTaskDetail = useStore((s) => s.openGlobalTaskDetail);
  const shouldResolveOwnerColorFromStore = ownerColorName === undefined;
  const teamMembers = useStore(
    useShallow((s) =>
      shouldResolveOwnerColorFromStore ? s.teamByName[task.teamName]?.members : undefined
    )
  );
  const unreadCount = useUnreadCommentCount(
    { contextId, teamName: task.teamName, taskId: task.id },
    task.comments
  );

  const isRenaming = renamingKey === `${task.teamName}:${task.id}`;
  const displaySubject = displaySubjectOverride ?? getDisplaySubject?.(task) ?? task.subject;
  const [editValue, setEditValue] = useState(displaySubject);
  const inputRef = useRef<HTMLInputElement>(null);
  // Focus input when rename starts
  useEffect(() => {
    if (!isRenaming) return;
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => cancelAnimationFrame(raf);
  }, [isRenaming]);

  // Reset edit value when renaming starts
  useEffect(() => {
    if (isRenaming) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional sync on prop change
      setEditValue(displaySubject);
    }
  }, [isRenaming, displaySubject]);

  const reviewColumn = getTeamTaskWorkflowColumn(task);
  const needsFix = isTeamTaskNeedsFixActionable(task);
  const cfg =
    reviewColumn === 'approved'
      ? ({ icon: ShieldCheck, color: 'text-teal-400', key: 'approved' } as const)
      : reviewColumn === 'review'
        ? ({ icon: Eye, color: 'text-orange-400', key: 'review' } as const)
        : (statusConfig[task.status] ?? statusConfig.pending);
  const StatusIcon = cfg.icon;
  const shouldAnimateStatusIcon = cfg.key === 'in_progress' && !teamOffline;
  const statusIconClassName = cn(
    'size-3 shrink-0',
    cfg.color,
    shouldAnimateStatusIcon && 'animate-spin'
  );
  const meaningfulUpdatedAt = getMeaningfulTaskUpdatedAt(task);
  const createdAt = task.createdAt ? new Date(task.createdAt) : null;
  const timestamp =
    meaningfulUpdatedAt ?? (createdAt && !Number.isNaN(createdAt.getTime()) ? createdAt : null);
  const relativeTimeNowMs = useRelativeTimeClock(timestamp !== null);
  const dateLabel = timestamp
    ? formatTaskUpdatedRelativeTime(timestamp, resolvedLanguage, relativeTimeNowMs)
    : null;
  const exactDateLabel = timestamp ? formatExactTaskDateTime(timestamp, resolvedLanguage) : null;

  const resolvedOwnerColorName = useMemo(() => {
    if (!task.owner) return null;
    if (!shouldResolveOwnerColorFromStore) return ownerColorName;
    if (!teamMembers) return null;
    return buildMemberColorMap(teamMembers).get(task.owner) ?? null;
  }, [ownerColorName, shouldResolveOwnerColorFromStore, task.owner, teamMembers]);

  const ownerColorSet = useMemo(() => {
    const colorName = resolvedOwnerColorName;
    return colorName ? getTeamColorSet(colorName) : null;
  }, [resolvedOwnerColorName]);

  const ownerTextColor = useMemo(() => {
    if (!ownerColorSet) return undefined;
    return isLight && ownerColorSet.textLight ? ownerColorSet.textLight : ownerColorSet.text;
  }, [ownerColorSet, isLight]);

  const projectLabel = useMemo(() => {
    if (hideProjectName) return null;
    if (!task.projectPath?.trim()) return null;
    return projectLabelFromPath(task.projectPath);
  }, [hideProjectName, task.projectPath]);

  const projectColorSet = useMemo(
    () => (projectLabel ? projectColor(projectLabel, isLight) : null),
    [projectLabel, isLight]
  );

  const teamColor = useMemo(
    () => (showTeamName ? nameColorSet(task.teamDisplayName, isLight) : null),
    [showTeamName, task.teamDisplayName, isLight]
  );

  const showTeamRow = showTeamName && !hideTeamName;
  const treeCard = cardScope === 'tree';
  const folderMode = useTaskFolderMode();
  const unreadBackgroundClass =
    unreadCount > 0 ? (isLight ? 'bg-blue-500/[0.015]' : 'bg-blue-500/[0.025]') : '';
  const defaultDragHandle = (
    <TaskDragHandle
      identity={{ teamName: task.teamName, taskId: task.id }}
      subject={displaySubject}
      className="absolute left-[22px] top-1.5 z-10"
      onFocus={preloadGlobalTaskDetailDialog}
    />
  );

  const { ref: containerRef, ...nativeContainerProps } = containerProps ?? {};
  return (
    <Slot {...triggerProps} ref={forwardedRef}>
      <div
        {...nativeContainerProps}
        ref={containerRef}
        data-task-key={JSON.stringify([task.teamName, task.id])}
        data-task-card-scope={cardScope ?? 'sidebar'}
        data-testid={`${cardScope ?? 'sidebar'}-task-card`}
        className={cn(
          'group/task-row sidebar-task-item relative flex w-full flex-col justify-center border-b px-2 py-1.5 text-left transition-colors hover:bg-surface-raised',
          treeCard && 'grid grid-cols-[20px_minmax(0,1fr)_20px] items-start gap-x-1',
          unreadBackgroundClass,
          task.teamDeleted && 'opacity-50',
          isArchived && 'text-text-muted opacity-60',
          task.status === 'deleted' && 'text-text-muted opacity-60',
          containerProps?.className
        )}
        style={{ borderColor: 'var(--color-border)', ...containerProps?.style }}
        onPointerEnter={(event) => {
          preloadGlobalTaskDetailDialog();
          containerProps?.onPointerEnter?.(event);
        }}
      >
        {isRenaming ? (
          <div className="flex w-full items-start gap-1.5">
            <StatusIcon className={cn('mt-0.5', statusIconClassName)} />
            <input
              ref={inputRef}
              type="text"
              value={editValue}
              onChange={(e) => setEditValue(e.target.value)}
              onKeyDown={(e) => {
                if (!isImeComposing(e) && e.key === 'Enter') {
                  e.preventDefault();
                  const trimmed = editValue.trim();
                  if (trimmed && trimmed !== task.subject) {
                    onRenameComplete?.(task.teamName, task.id, trimmed);
                  } else {
                    onRenameCancel?.();
                  }
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  onRenameCancel?.();
                }
              }}
              onBlur={() => {
                const trimmed = editValue.trim();
                if (trimmed && trimmed !== task.subject) {
                  onRenameComplete?.(task.teamName, task.id, trimmed);
                } else {
                  onRenameCancel?.();
                }
              }}
              className="min-w-0 flex-1 border-none bg-[var(--color-form-control-bg)] p-0 text-[calc(13px*var(--appearance-text-scale,1))] font-medium leading-tight focus:outline-none"
              style={{ color: 'var(--color-text-muted)' }}
              onClick={(e) => e.stopPropagation()}
              onFocus={preloadGlobalTaskDetailDialog}
            />
          </div>
        ) : (
          <>
            <button
              type="button"
              data-testid="sidebar-task-detail"
              className={cn(
                'flex w-full min-w-0 cursor-pointer flex-col justify-center overflow-hidden text-left',
                treeCard && 'col-start-2 row-start-1'
              )}
              onFocus={preloadGlobalTaskDetailDialog}
              onClick={(event) => {
                event.stopPropagation();
                if (onOpenDetail) {
                  onOpenDetail(task.teamName, task.id);
                } else {
                  clearTaskManualUnread({ contextId, teamName: task.teamName, taskId: task.id });
                  openGlobalTaskDetail(task.teamName, task.id);
                }
              }}
            >
              {/* Row 1: status + subject */}
              <div className="w-full overflow-hidden">
                <span
                  className={cn(
                    'text-[calc(13px*var(--appearance-text-scale,1))] font-medium leading-tight',
                    treeCard ? 'block' : 'line-clamp-2 break-words'
                  )}
                  style={{ color: 'var(--color-text-muted)' }}
                >
                  <span className={treeCard ? 'flex items-start gap-1.5' : undefined}>
                    <StatusIcon
                      data-task-card-field="status"
                      data-task-card-value={cfg.key}
                      aria-label={cfg.key}
                      className={cn(
                        treeCard ? 'mt-0.5' : 'mr-1.5 inline-block align-[-1px]',
                        statusIconClassName
                      )}
                    />
                    {isArchived && (
                      <Archive
                        aria-label={tCommon('taskFolders.archived')}
                        className="mr-1 inline-block size-3 align-[-1px]"
                      />
                    )}
                    {!treeCard && folderMode && (
                      <span aria-hidden className="mr-1 inline-block size-3 align-middle" />
                    )}
                    {unreadCount > 0 &&
                      (unreadCount === 1 ? (
                        <span
                          data-task-card-field="unread"
                          className="mr-1 inline-block size-1.5 rounded-full bg-blue-400 align-middle"
                        />
                      ) : (
                        <span
                          data-task-card-field="unread"
                          className="mr-1 inline-flex size-3.5 items-center justify-center rounded-full bg-blue-500 align-middle text-[8px] font-bold leading-none text-white"
                        >
                          {unreadCount > 9 ? '9+' : unreadCount}
                        </span>
                      ))}
                    <span
                      data-task-card-field="subject"
                      className={treeCard ? 'line-clamp-2 min-w-0 flex-1 break-words' : undefined}
                    >
                      {displaySubject}
                    </span>
                  </span>
                  {needsFix && (
                    <span
                      data-task-card-field="needsFix"
                      data-task-card-value="needsFix"
                      className={cn(
                        'inline-block rounded-full px-1.5 py-0.5 align-middle text-[10px] font-medium leading-none',
                        treeCard
                          ? 'ml-[18px] mt-0.5 max-w-[calc(100%-18px)] break-words'
                          : 'ml-1.5',
                        REVIEW_STATE_DISPLAY.needsFix.bg,
                        REVIEW_STATE_DISPLAY.needsFix.text
                      )}
                    >
                      {tCommon('tasks.reviewState.needsFix')}
                    </span>
                  )}
                </span>
              </div>

              {/* Row 2: project + owner (when no team row) + date */}
              <div
                className="mt-0.5 flex w-full items-center gap-1.5 text-[10px] leading-tight"
                style={{ color: 'var(--color-text-muted)' }}
              >
                {task.teamDeleted && <Trash2 className="size-2.5 shrink-0 text-zinc-500" />}
                {projectLabel && (
                  <span
                    data-task-card-field="project"
                    className="min-w-0 truncate"
                    style={projectColorSet ? { color: projectColorSet.text } : undefined}
                  >
                    {projectLabel}
                  </span>
                )}
                {!showTeamRow && (
                  <>
                    {projectLabel && (
                      <span className="hidden opacity-100 group-hover/task-row:inline dark:opacity-40">
                        ·
                      </span>
                    )}
                    <span
                      data-task-card-field="owner"
                      className="hidden min-w-0 shrink truncate opacity-100 group-hover/task-row:inline dark:opacity-60"
                      style={ownerTextColor ? { color: ownerTextColor } : undefined}
                    >
                      {task.owner ?? t('tasks.unassigned')}
                    </span>
                  </>
                )}
                {dateLabel && exactDateLabel ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span
                        data-task-card-field="updated"
                        data-testid="sidebar-task-relative-time"
                        dir="auto"
                        className="ml-auto max-w-[55%] shrink-0 truncate italic opacity-100 dark:opacity-70"
                      >
                        {dateLabel}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent side="top" className="whitespace-nowrap">
                      {exactDateLabel}
                    </TooltipContent>
                  </Tooltip>
                ) : null}
              </div>

              {/* Row 3: Team: name · owner */}
              {showTeamRow && (
                <div
                  className={cn(
                    'mt-0.5 w-full items-center gap-1.5 text-[10px] leading-tight',
                    revealTeamNameOnTaskHover ? 'hidden group-hover/task-row:flex' : 'flex'
                  )}
                  style={{ color: 'var(--color-text-muted)' }}
                >
                  <span className="shrink-0 opacity-100 dark:opacity-50">
                    {t('tasks.teamPrefix')}
                  </span>
                  <span
                    data-task-card-field="team"
                    className="min-w-0 shrink truncate"
                    style={teamColor ? { color: teamColor.text } : undefined}
                  >
                    {task.teamDisplayName}
                  </span>
                  <span className="opacity-100 dark:opacity-40">·</span>
                  <span
                    data-task-card-field="owner"
                    className="min-w-0 shrink truncate opacity-100 dark:opacity-60"
                    style={ownerTextColor ? { color: ownerTextColor } : undefined}
                  >
                    {task.owner ?? t('tasks.unassigned')}
                  </span>
                </div>
              )}
            </button>
            {renderDragHandle ? renderDragHandle(defaultDragHandle) : defaultDragHandle}
          </>
        )}
        {menuSlot}
      </div>
    </Slot>
  );
};

const ThemedSidebarTaskItem = (props: SidebarTaskItemProps): React.JSX.Element => {
  const { isLight } = useTheme();
  return <SidebarTaskItemContent {...props} isLight={isLight} />;
};

export const SidebarTaskItem = memo(function SidebarTaskItem(
  props: SidebarTaskItemProps
): React.JSX.Element {
  if (typeof props.isLight === 'boolean') {
    return <SidebarTaskItemContent {...props} isLight={props.isLight} />;
  }
  return <ThemedSidebarTaskItem {...props} />;
});
