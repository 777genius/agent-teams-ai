import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { Button } from '@renderer/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip';
import { useStore } from '@renderer/store';
import { formatNextRun, getCronDescription } from '@renderer/utils/scheduleFormatters';
import {
  ChevronDown,
  ChevronRight,
  Folder,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  Trash2,
  Zap,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import { LaunchTeamDialogLoadingFallback } from '../dialogs/LaunchTeamDialogLoadingFallback';
import {
  showStoppedTeamLaunchHold,
  stoppedTeamScheduleSelection,
} from '../dialogs/stoppedTeamLaunch';

import { ScheduleAssignmentSummary } from './ScheduleAssignmentSummary';
import { ScheduleEmptyState } from './ScheduleEmptyState';
import { ScheduleRunLogDialog } from './ScheduleRunLogDialog';
import { ScheduleRunRow } from './ScheduleRunRow';
import { ScheduleStatusBadge } from './ScheduleStatusBadge';
import { useScheduleActions } from './useScheduleActions';

const LaunchTeamDialog = lazy(() =>
  import('../dialogs/LaunchTeamDialog').then((m) => ({ default: m.LaunchTeamDialog }))
);

import type { Schedule, ScheduleRun } from '@shared/types';

// =============================================================================
// Props
// =============================================================================

const projectFolderName = (path: string): string =>
  path
    .replace(/[\\/]+$/, '')
    .split(/[\\/]/)
    .pop() || path;

interface ScheduleSectionProps {
  teamName: string;
  /** A team with separate history per project: each schedule names its project. */
  projectScope?: { projectPath?: string };
}

// =============================================================================
// ScheduleRow
// =============================================================================

interface ScheduleRowProps {
  schedule: Schedule;
  /** Show the project of the schedule (teams with separate history per project). */
  showProject?: boolean;
  onEdit: (schedule: Schedule) => void;
  onDelete: (id: string) => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onTriggerNow: (id: string) => void;
}

const ScheduleRow = ({
  schedule,
  showProject = false,
  onEdit,
  onDelete,
  onPause,
  onResume,
  onTriggerNow,
}: ScheduleRowProps): React.JSX.Element => {
  const { t, resolvedLanguage } = useAppTranslation('team');
  const { t: tCommon } = useAppTranslation('common');
  const [expanded, setExpanded] = useState(false);
  const [selectedRun, setSelectedRun] = useState<ScheduleRun | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const runs = useStore(useShallow((s) => s.scheduleRuns[schedule.id] ?? []));
  const runsLoading = useStore((s) => s.scheduleRunsLoading[schedule.id] ?? false);
  const fetchRunHistory = useStore((s) => s.fetchRunHistory);

  const handleExpand = useCallback(() => {
    const next = !expanded;
    setExpanded(next);
    if (next && runs.length === 0 && !runsLoading) {
      void fetchRunHistory(schedule.id);
    }
  }, [expanded, runs.length, runsLoading, fetchRunHistory, schedule.id]);

  return (
    <div className="rounded-md border border-[var(--color-border)] bg-[var(--color-surface)]">
      {/* Header row */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2">
        {/* Expand toggle */}
        <button
          type="button"
          className="shrink-0 text-[var(--color-text-muted)] hover:text-[var(--color-text-secondary)]"
          onClick={handleExpand}
          aria-expanded={expanded}
          aria-label={
            schedule.label || getCronDescription(schedule.cronExpression, resolvedLanguage)
          }
        >
          {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </button>

        {/* Info */}
        <div className="min-w-0 flex-[1_1_12rem]">
          <div className="flex items-center gap-2">
            <span className="truncate text-xs font-medium text-[var(--color-text)]">
              {schedule.label || getCronDescription(schedule.cronExpression, resolvedLanguage)}
            </span>
            <ScheduleStatusBadge status={schedule.status} />
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--color-text-muted)]">
            {schedule.label ? (
              <span>{getCronDescription(schedule.cronExpression, resolvedLanguage)}</span>
            ) : null}
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="cursor-default">
                  {t('schedule.nextRun', {
                    next: formatNextRun(schedule.nextRunAt, resolvedLanguage),
                  })}
                </span>
              </TooltipTrigger>
              {schedule.nextRunAt ? (
                <TooltipContent side="top" className="text-xs">
                  {new Date(schedule.nextRunAt).toLocaleString(resolvedLanguage)}
                </TooltipContent>
              ) : null}
            </Tooltip>
            <span>{schedule.timezone}</span>
            {showProject ? (
              <span className="inline-flex items-center gap-1" title={schedule.launchConfig.cwd}>
                <Folder className="size-3" aria-hidden="true" />
                {projectFolderName(schedule.launchConfig.cwd)}
              </span>
            ) : null}
          </div>
          <ScheduleAssignmentSummary schedule={schedule} />
        </div>

        {/* Actions */}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="size-7 p-0"
                onClick={() => onTriggerNow(schedule.id)}
                aria-label={t('schedule.actions.runNow')}
                disabled={schedule.status !== 'active'}
              >
                <Zap className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">{t('schedule.actions.runNow')}</TooltipContent>
          </Tooltip>

          <Popover open={menuOpen} onOpenChange={setMenuOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="size-7 p-0"
                aria-label={tCommon('actions.moreActions')}
              >
                <MoreHorizontal className="size-3.5" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-40 p-1">
              <button
                type="button"
                className="flex w-full items-center rounded-sm px-2 py-1.5 text-xs text-[var(--color-text)] hover:bg-[var(--color-surface-raised)] disabled:cursor-not-allowed disabled:opacity-50"
                onClick={() => {
                  setMenuOpen(false);
                  onEdit(schedule);
                }}
              >
                <Pencil className="mr-2 size-3.5" />
                {t('schedule.actions.edit')}
              </button>
              {schedule.status === 'active' ? (
                <button
                  type="button"
                  className="flex w-full items-center rounded-sm px-2 py-1.5 text-xs text-[var(--color-text)] hover:bg-[var(--color-surface-raised)]"
                  onClick={() => {
                    setMenuOpen(false);
                    onPause(schedule.id);
                  }}
                >
                  <Pause className="mr-2 size-3.5" />
                  {t('schedule.actions.pause')}
                </button>
              ) : (
                <button
                  type="button"
                  className="flex w-full items-center rounded-sm px-2 py-1.5 text-xs text-[var(--color-text)] hover:bg-[var(--color-surface-raised)] disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={() => {
                    setMenuOpen(false);
                    onResume(schedule.id);
                  }}
                >
                  <Play className="mr-2 size-3.5" />
                  {t('schedule.actions.resume')}
                </button>
              )}
              <button
                type="button"
                className="flex w-full items-center rounded-sm px-2 py-1.5 text-xs text-red-400 hover:bg-[var(--color-surface-raised)]"
                onClick={() => {
                  setMenuOpen(false);
                  onDelete(schedule.id);
                }}
              >
                <Trash2 className="mr-2 size-3.5" />
                {t('schedule.actions.delete')}
              </button>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      {/* Expanded: Run history */}
      {expanded ? (
        <div className="border-t border-[var(--color-border)]">
          {runsLoading ? (
            <div className="flex items-center justify-center py-3 text-[11px] text-[var(--color-text-muted)]">
              {t('schedule.runHistory.loading')}
            </div>
          ) : runs.length === 0 ? (
            <div className="flex items-center justify-center py-3 text-[11px] text-[var(--color-text-muted)]">
              {t('schedule.runHistory.empty')}
            </div>
          ) : (
            <div className="max-h-[200px] overflow-y-auto">
              {runs.slice(0, 10).map((run) => (
                <ScheduleRunRow key={run.id} run={run} onClick={setSelectedRun} />
              ))}
            </div>
          )}
        </div>
      ) : null}

      {/* Run Log Dialog */}
      <ScheduleRunLogDialog
        open={selectedRun != null}
        run={selectedRun}
        scheduleId={schedule.id}
        onClose={() => setSelectedRun(null)}
      />
    </div>
  );
};

// =============================================================================
// ScheduleSection
// =============================================================================

export const ScheduleSection = ({
  teamName,
  projectScope,
}: ScheduleSectionProps): React.JSX.Element => {
  const { t } = useAppTranslation('team');
  const [imported, setImported] = useState<{ source: string; selection: string }>();
  const selectedTeam = imported?.source === teamName ? imported.selection : teamName;
  const pendingSelection = useRef<AbortController | null>(null);
  const [selecting, setSelecting] = useState(false);
  const { schedules, fetchSchedules } = useStore(
    useShallow((s) => ({
      schedules: s.schedules.filter(
        (sch) => sch.teamName === teamName || sch.teamName === selectedTeam
      ),
      fetchSchedules: s.fetchSchedules,
    }))
  );
  const { feedback, act: actOnSchedule } = useScheduleActions();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingSchedule, setEditingSchedule] = useState<Schedule | null>(null);

  // Fetch schedules on mount
  useEffect(() => {
    void fetchSchedules();
  }, [fetchSchedules]);
  useEffect(() => {
    pendingSelection.current?.abort();
    pendingSelection.current = null;
    setSelecting(false);
    const controller = new AbortController();
    void stoppedTeamScheduleSelection(teamName, 'lookup', controller.signal)
      .then((selection) => {
        if (selection && !controller.signal.aborted) setImported({ source: teamName, selection });
      })
      .catch(() => {
        /* A read never starts or retries an import. Create displays its actual refusal. */
      });
    return () => {
      controller.abort();
      pendingSelection.current?.abort();
    };
  }, [teamName]);

  const handleEdit = useCallback((schedule: Schedule) => {
    pendingSelection.current?.abort();
    pendingSelection.current = null;
    setSelecting(false);
    setEditingSchedule(schedule);
    setDialogOpen(true);
  }, []);

  const handleCreate = useCallback(async () => {
    if (pendingSelection.current) return;
    const controller = new AbortController();
    pendingSelection.current = controller;
    setSelecting(true);
    try {
      const selection = await stoppedTeamScheduleSelection(teamName, 'prepare', controller.signal);
      if (!selection || controller.signal.aborted) return;
      setImported({ source: teamName, selection });
      setEditingSchedule(null);
      setDialogOpen(true);
    } catch (error) {
      if (!controller.signal.aborted) showStoppedTeamLaunchHold(error);
    } finally {
      if (pendingSelection.current === controller) pendingSelection.current = null;
      if (!controller.signal.aborted) setSelecting(false);
    }
  }, [teamName]);

  const handleClose = useCallback(() => {
    pendingSelection.current?.abort();
    pendingSelection.current = null;
    setSelecting(false);
    setDialogOpen(false);
    setEditingSchedule(null);
  }, []);

  return (
    <div className="space-y-2 p-3">
      {/* Header with create button */}
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium text-[var(--color-text-muted)]">
          {schedules.length > 0 ? t('schedule.count', { count: schedules.length }) : ''}
        </span>
        <Button
          variant="outline"
          size="sm"
          className="h-6 gap-1 px-2 text-[11px]"
          onClick={() => void handleCreate()}
          disabled={selecting}
        >
          <Plus className="size-3" />
          {t('schedule.actions.addSchedule')}
        </Button>
      </div>

      {feedback ? (
        <p
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          className={`rounded border px-2 py-1.5 text-xs ${feedback.kind === 'error' ? 'border-red-500/30 text-red-400' : 'border-[var(--color-border)] text-[var(--color-text-secondary)]'}`}
        >
          {feedback.message}
        </p>
      ) : null}

      {/* Schedule list or empty state */}
      {schedules.length === 0 ? (
        <ScheduleEmptyState />
      ) : (
        <div className="space-y-2">
          {schedules.map((schedule) => (
            <ScheduleRow
              key={schedule.id}
              schedule={schedule}
              showProject={projectScope !== undefined}
              onEdit={handleEdit}
              onDelete={(id) => void actOnSchedule('delete', id)}
              onPause={(id) => void actOnSchedule('pause', id)}
              onResume={(id) => void actOnSchedule('resume', id)}
              onTriggerNow={(id) => void actOnSchedule('run', id)}
            />
          ))}
        </div>
      )}

      {/* Create/Edit Dialog */}
      {dialogOpen && (
        <Suspense
          fallback={
            <LaunchTeamDialogLoadingFallback
              mode="schedule"
              teamName={editingSchedule?.teamName ?? selectedTeam}
              isEditingSchedule={Boolean(editingSchedule)}
              onClose={handleClose}
            />
          }
        >
          <LaunchTeamDialog
            mode="schedule"
            open={dialogOpen}
            teamName={editingSchedule?.teamName ?? selectedTeam}
            schedule={editingSchedule}
            projectScope={projectScope}
            onClose={handleClose}
          />
        </Suspense>
      )}
    </div>
  );
};
