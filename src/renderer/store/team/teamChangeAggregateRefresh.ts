import { isHostTeamSelectionKey } from '@features/agent-backend/contracts';

import {
  noteTeamRefreshFanout,
  type TeamRefreshFanoutOperation,
} from '../teamRefreshFanoutDiagnostics';

import { selectTeamDataForName } from './teamDataSelectors';
import { projectTeamSnapshotOntoSummaryIndexes } from './teamSummaryProjection';
import { getVisibleTeamNamesInAnyPane } from './teamViewVisibility';

import type { AppState } from '../types';
import type { GlobalTask, TeamTaskWithKanban, TeamViewSnapshot } from '@shared/types';
import type { StoreApi } from 'zustand';

export const TEAM_LIST_REFRESH_THROTTLE_MS = 2000;
export const GLOBAL_TASKS_REFRESH_THROTTLE_MS = 500;
export const GLOBAL_TASKS_REFRESH_DURING_LAUNCH_THROTTLE_MS = 5000;
/**
 * Reconciliation cadence, not a deadline: a visible Host Team's own detail refresh already
 * projects its board, known global tasks and summary, so its invalidations only queue the aggregate
 * list and global task reads at this trailing interval. Any ordinary change, or a board task the
 * global list lacks, pulls them forward.
 */
export const HOST_AGGREGATE_RECONCILE_MS = 12_000;
const HOST_RECONCILE_REASON_SUFFIX = ':host-reconcile';
const HOST_UNLISTED_TASK_REASON_SUFFIX = ':host-unlisted-task';
const MAX_PENDING_DIAGNOSTIC_TEAMS = 1000;

/** One trailing aggregate read; every request is drained exactly once into its execution. */
class AggregateRefreshSlot {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private deferred = false;
  private readonly pending = new Map<string, Set<string>>();

  constructor(
    private readonly operation: TeamRefreshFanoutOperation,
    private readonly run: () => void
  ) {}

  request(
    teamName: string | null | undefined,
    reason: string,
    delayMs: number,
    deferred: boolean
  ): void {
    // A pending ordinary read covers a deferred request; an ordinary request pulls a deferred one forward.
    const joined = this.timer !== null && (deferred || !this.deferred);
    if (teamName) {
      this.addPending(teamName, reason);
      noteTeamRefreshFanout({
        teamName,
        surface: 'team-change-listener',
        phase: joined ? 'coalesced' : deferred ? 'deferred' : 'scheduled',
        reason,
        operation: this.operation,
      });
    }
    if (joined) return;
    if (this.timer !== null) clearTimeout(this.timer);
    this.deferred = deferred;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.deferred = false;
      this.drain();
      this.run();
    }, delayMs);
  }

  get isDeferred(): boolean {
    return this.deferred;
  }

  dispose(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.deferred = false;
    this.pending.clear();
  }

  private addPending(teamName: string, reason: string): void {
    const reasons = this.pending.get(teamName) ?? new Set<string>();
    reasons.add(reason);
    this.pending.set(teamName, reasons);
    // Cap the diagnostic map to prevent unbounded growth.
    if (this.pending.size > MAX_PENDING_DIAGNOSTIC_TEAMS) {
      const entries = Array.from(this.pending.entries()).sort(([, a], [, b]) => a.size - b.size);
      this.pending.clear();
      for (const [name, reasonSet] of entries.slice(-MAX_PENDING_DIAGNOSTIC_TEAMS / 2)) {
        this.pending.set(name, reasonSet);
      }
    }
  }

  private drain(): void {
    const entries = Array.from(this.pending.entries());
    this.pending.clear();
    for (const [teamName, reasons] of entries) {
      for (const reason of reasons) {
        noteTeamRefreshFanout({
          teamName,
          surface: 'team-change-listener',
          phase: 'executed',
          reason,
          operation: this.operation,
        });
      }
    }
  }
}

const globalTasksDelay = (duringLaunch: boolean): number =>
  duringLaunch ? GLOBAL_TASKS_REFRESH_DURING_LAUNCH_THROTTLE_MS : GLOBAL_TASKS_REFRESH_THROTTLE_MS;

/** Projection only updates tasks the global list already has, so a new board task needs its read. */
function hasUnlistedTask(
  globalTasks: readonly GlobalTask[],
  teamName: string,
  tasks: readonly TeamTaskWithKanban[]
): boolean {
  if (tasks.length === 0) return false;
  const listed = new Set<string>();
  for (const task of globalTasks) if (task.teamName === teamName) listed.add(task.id);
  return tasks.some((task) => !listed.has(task.id));
}

export interface TeamChangeAggregateRefresh {
  schedule(
    teamName: string | null | undefined,
    reason: string,
    options: { globalTasks: boolean; duringLaunch: boolean; hostDetailOwnsSummary: boolean }
  ): void;
  /**
   * Reconciles a visible Host Team's completed detail refresh while its aggregate reads are
   * deferred: projects the listed summary, and pulls the global task read forward to the ordinary
   * cadence when the board has a task the global list lacks (new tasks drive notifications).
   * `previous` is the detail before the refresh: a refresh that accepted no new snapshot (queued
   * behind a thin read, failed or stale) never projects the older detail over the listed summary.
   */
  afterHostDetailRefresh(
    teamName: string,
    options: { previous: TeamViewSnapshot | null; duringLaunch: boolean }
  ): void;
  dispose(): void;
}

/** Throttled team list and global task reads shared by every team change listener event. */
export function createTeamChangeAggregateRefresh(
  store: Pick<StoreApi<AppState>, 'getState' | 'setState' | 'subscribe'>,
  duringLaunch: (teamName: string) => boolean
): TeamChangeAggregateRefresh {
  const teams = new AggregateRefreshSlot('fetchTeams', () => void store.getState().fetchTeams());
  const tasks = new AggregateRefreshSlot(
    'fetchAllTasks',
    () => void store.getState().fetchAllTasks({ afterChange: true })
  );
  // A joined detail read can finish before a queued full read publishes the new task.
  const unsubscribe = store.subscribe((state, previous) => {
    if (!tasks.isDeferred || state.teamDataCacheByName === previous.teamDataCacheByName) return;
    for (const teamName of getVisibleTeamNamesInAnyPane(state)) {
      if (!isHostTeamSelectionKey(teamName)) continue;
      const board = state.teamDataCacheByName[teamName]?.tasks;
      if (board && board !== previous.teamDataCacheByName[teamName]?.tasks) {
        afterHostTasksChanged(teamName, board, duringLaunch(teamName));
      }
    }
  });
  function afterHostTasksChanged(
    teamName: string,
    board: readonly TeamTaskWithKanban[],
    duringLaunch: boolean
  ): void {
    if (tasks.isDeferred && hasUnlistedTask(store.getState().globalTasks, teamName, board)) {
      tasks.request(
        teamName,
        'event:config' + HOST_UNLISTED_TASK_REASON_SUFFIX,
        globalTasksDelay(duringLaunch),
        false
      );
    }
  }

  return {
    schedule(teamName, reason, { globalTasks, duringLaunch, hostDetailOwnsSummary }) {
      if (hostDetailOwnsSummary) {
        const deferredReason = reason + HOST_RECONCILE_REASON_SUFFIX;
        teams.request(teamName, deferredReason, HOST_AGGREGATE_RECONCILE_MS, true);
        if (globalTasks) tasks.request(teamName, deferredReason, HOST_AGGREGATE_RECONCILE_MS, true);
        return;
      }
      teams.request(teamName, reason, TEAM_LIST_REFRESH_THROTTLE_MS, false);
      if (globalTasks) tasks.request(teamName, reason, globalTasksDelay(duringLaunch), false);
    },
    afterHostDetailRefresh(teamName, { previous, duringLaunch }) {
      const state = store.getState();
      const data = selectTeamDataForName(state, teamName);
      if (!data) return;
      if (data !== previous) {
        const patch = projectTeamSnapshotOntoSummaryIndexes(state, teamName, data);
        if (Object.keys(patch).length > 0) store.setState(patch);
      }
      afterHostTasksChanged(teamName, data.tasks, duringLaunch);
    },
    dispose() {
      unsubscribe();
      teams.dispose();
      tasks.dispose();
    },
  };
}
