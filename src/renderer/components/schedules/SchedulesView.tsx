import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { Button } from '@renderer/components/ui/button';
import { Input } from '@renderer/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip';
import { getTeamColorSet } from '@renderer/constants/teamColors';
import { useStore } from '@renderer/store';
import { nameColorSet } from '@renderer/utils/projectColor';
import { formatNextRun, getCronDescription } from '@renderer/utils/scheduleFormatters';
import {
  Calendar,
  ChevronDown,
  ChevronRight,
  Filter,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  Search,
  Trash2,
  Zap,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import { LaunchTeamDialogLoadingFallback } from '../team/dialogs/LaunchTeamDialogLoadingFallback';
import { ScheduleAssignmentSummary } from '../team/schedule/ScheduleAssignmentSummary';
import { ScheduleRunLogDialog } from '../team/schedule/ScheduleRunLogDialog';
import { ScheduleRunRow } from '../team/schedule/ScheduleRunRow';
import { ScheduleStatusBadge } from '../team/schedule/ScheduleStatusBadge';
import { useScheduleActions } from '../team/schedule/useScheduleActions';

import type { Schedule, ScheduleRun, ScheduleStatus } from '@shared/types';

const LaunchTeamDialog = lazy(() =>
  import('@renderer/components/team/dialogs/LaunchTeamDialog').then((m) => ({
    default: m.LaunchTeamDialog,
  }))
);

// =============================================================================
// Constants
// =============================================================================

const STATUS_OPTIONS: { value: ScheduleStatus | 'all' }[] = [
  { value: 'all' },
  { value: 'active' },
  { value: 'paused' },
  { value: 'disabled' },
];

// =============================================================================
// ScheduleListItem
// =============================================================================

interface ScheduleListItemProps {
  schedule: Schedule;
  onEdit: (schedule: Schedule) => void;
  onDelete: (id: string) => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onTriggerNow: (id: string) => void;
  onTeamClick: (teamName: string) => void;
  teamColor: string;
  teamLabel: string;
}

const ScheduleListItem = ({
  schedule,
  onEdit,
  onDelete,
  onPause,
  onResume,
  onTriggerNow,
  onTeamClick,
  teamColor,
  teamLabel,
}: ScheduleListItemProps): React.JSX.Element => {
  const { t, resolvedLanguage } = useAppTranslation('common');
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
    <div
      data-testid="schedule-list-item"
      className="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)]"
    >
      {/* Main row */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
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
          {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
        </button>

        {/* Status badge */}
        <ScheduleStatusBadge status={schedule.status} />

        {/* Label & cron description */}
        <div className="min-w-0 flex-[1_1_15rem]">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-medium text-[var(--color-text)]">
              {schedule.label || getCronDescription(schedule.cronExpression, resolvedLanguage)}
            </span>
          </div>
          {schedule.label ? (
            <span className="text-xs text-[var(--color-text-muted)]">
              {getCronDescription(schedule.cronExpression, resolvedLanguage)}
            </span>
          ) : null}
          <ScheduleAssignmentSummary schedule={schedule} />
        </div>

        {/* Team badge */}
        <button
          type="button"
          className="flex min-w-0 max-w-full flex-[0_1_14rem] items-center gap-1.5 rounded-md border border-[var(--color-border)] px-2 py-0.5 text-xs text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-border-emphasis)] hover:text-[var(--color-text)]"
          onClick={() => onTeamClick(schedule.teamName)}
        >
          <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: teamColor }} />
          <span className="min-w-0 truncate">{teamLabel}</span>
        </button>

        {/* Next run */}
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="shrink-0 text-xs text-[var(--color-text-muted)]">
              {t('schedules.item.nextRun', {
                value: formatNextRun(schedule.nextRunAt, resolvedLanguage),
              })}
            </span>
          </TooltipTrigger>
          {schedule.nextRunAt ? (
            <TooltipContent side="top" className="text-xs">
              {new Date(schedule.nextRunAt).toLocaleString(resolvedLanguage)}
            </TooltipContent>
          ) : null}
        </Tooltip>

        {/* Timezone */}
        <span className="hidden shrink-0 text-xs text-[var(--color-text-muted)] lg:inline">
          {schedule.timezone}
        </span>

        {/* Actions */}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="size-7 p-0"
                onClick={() => onTriggerNow(schedule.id)}
                aria-label={t('schedules.actions.runNow')}
                disabled={schedule.status !== 'active'}
              >
                <Zap className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">{t('schedules.actions.runNow')}</TooltipContent>
          </Tooltip>

          <Popover open={menuOpen} onOpenChange={setMenuOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="size-7 p-0"
                aria-label={t('actions.moreActions')}
              >
                <MoreHorizontal className="size-3.5" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-40 p-1">
              <button
                type="button"
                className="flex w-full items-center rounded-sm px-2 py-1.5 text-xs text-[var(--color-text)] hover:bg-[var(--color-surface-raised)]"
                onClick={() => {
                  setMenuOpen(false);
                  onEdit(schedule);
                }}
              >
                <Pencil className="mr-2 size-3.5" />
                {t('schedules.actions.edit')}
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
                  {t('schedules.actions.pause')}
                </button>
              ) : (
                <button
                  type="button"
                  className="flex w-full items-center rounded-sm px-2 py-1.5 text-xs text-[var(--color-text)] hover:bg-[var(--color-surface-raised)]"
                  onClick={() => {
                    setMenuOpen(false);
                    onResume(schedule.id);
                  }}
                >
                  <Play className="mr-2 size-3.5" />
                  {t('schedules.actions.resume')}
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
                {t('schedules.actions.delete')}
              </button>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      {/* Expanded: Run history */}
      {expanded ? (
        <div className="border-t border-[var(--color-border)]">
          {runsLoading ? (
            <div className="flex items-center justify-center py-4 text-xs text-[var(--color-text-muted)]">
              {t('schedules.item.loadingRunHistory')}
            </div>
          ) : runs.length === 0 ? (
            <div className="flex items-center justify-center py-4 text-xs text-[var(--color-text-muted)]">
              {t('schedules.item.noRunsYet')}
            </div>
          ) : (
            <div className="max-h-[240px] overflow-y-auto">
              {runs.slice(0, 15).map((run) => (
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
// SchedulesView
// =============================================================================

export const SchedulesView = (): React.JSX.Element => {
  const { t, resolvedLanguage } = useAppTranslation('common');
  const { schedules, schedulesLoading, fetchSchedules, openTeamTab, teamByName } = useStore(
    useShallow((s) => ({
      schedules: s.schedules,
      schedulesLoading: s.schedulesLoading,
      fetchSchedules: s.fetchSchedules,
      openTeamTab: s.openTeamTab,
      teamByName: s.teamByName,
    }))
  );

  /** Resolve team color dot style for a given team name */
  const getTeamColor = useCallback(
    (teamName: string): string => {
      const team = teamByName[teamName];
      if (team?.color) return getTeamColorSet(team.color).text;
      return nameColorSet(team?.displayName || teamName).text;
    },
    [teamByName]
  );

  const getTeamLabel = useCallback(
    (teamName: string): string => teamByName[teamName]?.displayName || teamName,
    [teamByName]
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<ScheduleStatus | 'all'>('all');
  const [teamFilter, setTeamFilter] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingSchedule, setEditingSchedule] = useState<Schedule | null>(null);
  const { feedback, act: actOnSchedule } = useScheduleActions();

  // Fetch schedules on mount
  useEffect(() => {
    void fetchSchedules();
  }, [fetchSchedules]);

  // Derive unique team names
  const teamNames = useMemo(
    () => [...new Set(schedules.map((s) => s.teamName))].sort(),
    [schedules]
  );

  // Filter and sort schedules
  const filteredSchedules = useMemo(() => {
    let result = schedules;

    // Filter by status
    if (statusFilter !== 'all') {
      result = result.filter((s) => s.status === statusFilter);
    }

    // Filter by team
    if (teamFilter) {
      result = result.filter((s) => s.teamName === teamFilter);
    }

    // Filter by search query
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      result = result.filter(
        (s) =>
          (s.label ?? '').toLowerCase().includes(query) ||
          s.teamName.toLowerCase().includes(query) ||
          getTeamLabel(s.teamName).toLowerCase().includes(query) ||
          s.launchConfig.prompt.toLowerCase().includes(query) ||
          getCronDescription(s.cronExpression, resolvedLanguage).toLowerCase().includes(query)
      );
    }

    // Sort: active first, then by next run ascending
    return [...result].sort((a, b) => {
      // Active schedules first
      const statusOrder = { active: 0, paused: 1, disabled: 2 };
      const statusDiff = statusOrder[a.status] - statusOrder[b.status];
      if (statusDiff !== 0) return statusDiff;

      // Then by next run (soonest first)
      if (a.nextRunAt && b.nextRunAt) {
        return new Date(a.nextRunAt).getTime() - new Date(b.nextRunAt).getTime();
      }
      if (a.nextRunAt) return -1;
      if (b.nextRunAt) return 1;
      return 0;
    });
  }, [schedules, statusFilter, teamFilter, searchQuery, resolvedLanguage, getTeamLabel]);

  // Counts per status
  const statusCounts = useMemo(() => {
    const counts = { all: schedules.length, active: 0, paused: 0, disabled: 0 };
    for (const s of schedules) {
      counts[s.status]++;
    }
    return counts;
  }, [schedules]);

  const handleEdit = useCallback((schedule: Schedule) => {
    setEditingSchedule(schedule);
    setDialogOpen(true);
  }, []);

  const handleCreate = useCallback(() => {
    setEditingSchedule(null);
    setDialogOpen(true);
  }, []);

  const handleClose = useCallback(() => {
    setDialogOpen(false);
    setEditingSchedule(null);
  }, []);

  const handleTeamClick = useCallback(
    (teamName: string) => {
      openTeamTab(teamName);
    },
    [openTeamTab]
  );
  const getStatusLabel = useCallback(
    (status: ScheduleStatus | 'all'): string => {
      switch (status) {
        case 'active':
          return t('schedules.status.active');
        case 'paused':
          return t('schedules.status.paused');
        case 'disabled':
          return t('schedules.status.disabled');
        case 'all':
        default:
          return t('schedules.status.all');
      }
    },
    [t]
  );

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--color-surface)]">
      {/* Header */}
      <div className="shrink-0 border-b border-[var(--color-border)] px-6 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <Calendar className="size-5 text-[var(--color-text-muted)]" />
            <h1 className="text-lg font-semibold text-[var(--color-text)]">
              {t('schedules.title')}
            </h1>
            {schedules.length > 0 && (
              <span className="rounded-full bg-[var(--color-surface-raised)] px-2 py-0.5 text-xs text-[var(--color-text-muted)]">
                {schedules.length}
              </span>
            )}
          </div>
          <Button size="sm" className="gap-1.5" onClick={handleCreate}>
            <Plus className="size-3.5" />
            {t('schedules.actions.addSchedule')}
          </Button>
        </div>

        {/* Filters row */}
        {schedules.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            {/* Search */}
            <div className="relative min-w-[12rem] max-w-xs flex-1">
              <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[var(--color-text-muted)]" />
              <Input
                placeholder={t('schedules.searchPlaceholder')}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-8 pl-8 text-xs"
              />
            </div>

            {/* Status filter chips */}
            <div className="flex flex-wrap items-center gap-1">
              {STATUS_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`rounded-md px-2.5 py-1 text-xs transition-colors ${
                    statusFilter === opt.value
                      ? 'bg-[var(--color-surface-raised)] font-medium text-[var(--color-text)]'
                      : 'text-[var(--color-text-muted)] hover:text-[var(--color-text-secondary)]'
                  }`}
                  onClick={() => setStatusFilter(opt.value)}
                >
                  {getStatusLabel(opt.value)}
                  {statusCounts[opt.value] > 0 && (
                    <span className="ml-1 text-[10px] opacity-60">{statusCounts[opt.value]}</span>
                  )}
                </button>
              ))}
            </div>

            {/* Team filter */}
            {teamNames.length > 1 && (
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs">
                    <Filter className="size-3" />
                    {teamFilter ? (
                      <>
                        <span
                          className="size-2 shrink-0 rounded-full"
                          style={{ backgroundColor: getTeamColor(teamFilter) }}
                        />
                        {getTeamLabel(teamFilter)}
                      </>
                    ) : (
                      t('schedules.filters.allTeams')
                    )}
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-48 p-1">
                  <button
                    type="button"
                    className={`flex w-full items-center rounded-sm px-2 py-1.5 text-xs ${
                      !teamFilter
                        ? 'font-medium text-[var(--color-text)]'
                        : 'text-[var(--color-text-secondary)]'
                    } hover:bg-[var(--color-surface-raised)]`}
                    onClick={() => setTeamFilter(null)}
                  >
                    {t('schedules.filters.allTeams')}
                  </button>
                  {teamNames.map((name) => (
                    <button
                      key={name}
                      type="button"
                      className={`flex w-full items-center gap-1.5 rounded-sm px-2 py-1.5 text-xs ${
                        teamFilter === name
                          ? 'font-medium text-[var(--color-text)]'
                          : 'text-[var(--color-text-secondary)]'
                      } hover:bg-[var(--color-surface-raised)]`}
                      onClick={() => setTeamFilter(name)}
                    >
                      <span
                        className="size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: getTeamColor(name) }}
                      />
                      {getTeamLabel(name)}
                    </button>
                  ))}
                </PopoverContent>
              </Popover>
            )}
          </div>
        )}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto px-6 py-4">
        {feedback ? (
          <p
            role={feedback.kind === 'error' ? 'alert' : 'status'}
            className={`mb-3 rounded border px-3 py-2 text-xs ${feedback.kind === 'error' ? 'border-red-500/30 text-red-400' : 'border-[var(--color-border)] text-[var(--color-text-secondary)]'}`}
          >
            {feedback.message}
          </p>
        ) : null}
        {schedulesLoading && schedules.length === 0 ? (
          <div className="flex items-center justify-center py-12 text-sm text-[var(--color-text-muted)]">
            {t('schedules.loading')}
          </div>
        ) : schedules.length === 0 ? (
          /* Global empty state */
          <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
            <Calendar className="size-12 text-[var(--color-text-muted)]" />
            <div className="space-y-1.5">
              <p className="text-sm font-medium text-[var(--color-text-secondary)]">
                {t('schedules.empty.title')}
              </p>
              <p className="max-w-sm text-xs text-[var(--color-text-muted)]">
                {t('schedules.empty.description')}
              </p>
            </div>
            <Button size="sm" variant="outline" className="mt-2 gap-1.5" onClick={handleCreate}>
              <Plus className="size-3.5" />
              {t('schedules.actions.createSchedule')}
            </Button>
          </div>
        ) : filteredSchedules.length === 0 ? (
          /* No results for current filters */
          <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
            <Search className="size-8 text-[var(--color-text-muted)]" />
            <p className="text-sm text-[var(--color-text-muted)]">
              {t('schedules.empty.noMatches')}
            </p>
            <button
              type="button"
              className="text-xs text-[var(--color-text-secondary)] underline hover:text-[var(--color-text)]"
              onClick={() => {
                setSearchQuery('');
                setStatusFilter('all');
                setTeamFilter(null);
              }}
            >
              {t('schedules.actions.clearFilters')}
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            {filteredSchedules.map((schedule) => (
              <ScheduleListItem
                key={schedule.id}
                schedule={schedule}
                onEdit={handleEdit}
                onDelete={(id) => void actOnSchedule('delete', id)}
                onPause={(id) => void actOnSchedule('pause', id)}
                onResume={(id) => void actOnSchedule('resume', id)}
                onTriggerNow={(id) => void actOnSchedule('run', id)}
                onTeamClick={handleTeamClick}
                teamColor={getTeamColor(schedule.teamName)}
                teamLabel={getTeamLabel(schedule.teamName)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Create/Edit Dialog */}
      {dialogOpen && (
        <Suspense
          fallback={
            <LaunchTeamDialogLoadingFallback
              mode="schedule"
              teamName={editingSchedule?.teamName}
              isEditingSchedule={Boolean(editingSchedule)}
              onClose={handleClose}
            />
          }
        >
          <LaunchTeamDialog
            mode="schedule"
            open={dialogOpen}
            teamName={editingSchedule?.teamName}
            schedule={editingSchedule}
            onClose={handleClose}
          />
        </Suspense>
      )}
    </div>
  );
};
