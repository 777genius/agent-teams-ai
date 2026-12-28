import { normalizePath } from './pathNormalize';

import type { LeadActivityState, TeamProvisioningProgress, TeamSummary } from '@shared/types';

export type TeamStatus =
  | 'active'
  | 'idle'
  | 'provisioning'
  | 'offline'
  | 'partial_failure'
  | 'partial_skipped'
  | 'partial_pending';

const ACTIVE_PROVISIONING_STATES = new Set<TeamProvisioningProgress['state']>([
  'validating',
  'spawning',
  'configuring',
  'assembling',
  'finalizing',
  'verifying',
]);

const READY_RUNNING_GRACE_MS = 45_000;

/** First millisecond at which ready progress no longer implies a running team. */
export function getReadyProgressExpiry(progress: TeamProvisioningProgress | null): number | null {
  if (progress?.state !== 'ready') return null;
  const updatedAt = Date.parse(progress.updatedAt);
  return Number.isFinite(updatedAt) ? updatedAt + READY_RUNNING_GRACE_MS + 1 : null;
}

const STOPPED_PROVISIONING_STATES = new Set<TeamProvisioningProgress['state']>([
  'cancelled',
  'disconnected',
]);

function isRecentReadyProgress(
  currentProgress: TeamProvisioningProgress | null,
  nowMs: number
): boolean {
  if (currentProgress?.state !== 'ready') {
    return false;
  }

  const updatedAtMs = Date.parse(currentProgress.updatedAt);
  return Number.isFinite(updatedAtMs) && nowMs - updatedAtMs <= READY_RUNNING_GRACE_MS;
}

export function resolveTeamStatus(
  team: TeamSummary,
  teamName: string,
  aliveTeams: readonly string[],
  currentProgress: TeamProvisioningProgress | null,
  leadActivityByTeam: Partial<Record<string, LeadActivityState>>,
  nowMs: number = Date.now()
): TeamStatus {
  const liveProject = findLiveTeamProject(team, aliveTeams);
  const belongsToLiveProject =
    !liveProject ||
    !currentProgress?.projectPath ||
    normalizePath(currentProgress.projectPath) === normalizePath(liveProject.projectPath);
  // Accepted current-run progress is newer than the async alive-list cache.
  if (currentProgress && ACTIVE_PROVISIONING_STATES.has(currentProgress.state)) {
    return 'provisioning';
  }

  const readyProjectPath = isRecentReadyProgress(currentProgress, nowMs)
    ? currentProgress?.projectPath
    : undefined;
  const activityProject =
    readyProjectPath && team.projectContextMode === 'per_project'
      ? team.projectHistoryContexts?.find(
          (context) => normalizePath(context.projectPath) === normalizePath(readyProjectPath)
        )
      : liveProject;
  const activityTeamName =
    activityProject?.executionTeamName ??
    (readyProjectPath && team.projectContextMode === 'per_project' ? undefined : teamName);
  const leadActivity = activityTeamName ? leadActivityByTeam[activityTeamName] : undefined;

  // The renderer keeps an async alive-list cache. After a stop/cancel event,
  // that cache can briefly still include the team, but terminal progress is
  // the fresher signal and should make in-progress UI static immediately.
  if (
    belongsToLiveProject &&
    currentProgress &&
    STOPPED_PROVISIONING_STATES.has(currentProgress.state)
  ) {
    return 'offline';
  }

  if (leadActivity !== 'offline' && (liveProject || aliveTeams.includes(teamName))) {
    return leadActivity === 'active' ? 'active' : 'idle';
  }
  if (leadActivity === 'offline') return 'offline';

  if (team.teamLaunchState === 'partial_pending') {
    return 'partial_pending';
  }
  if (team.teamLaunchState === 'partial_skipped') {
    return 'partial_skipped';
  }
  if (team.partialLaunchFailure || team.teamLaunchState === 'partial_failure') {
    return 'partial_failure';
  }

  // The alive-list API is refreshed asynchronously after terminal launch progress.
  // Keep a short optimistic running state to avoid a false Offline flicker between
  // progress=ready and the next authoritative alive-list response.
  if (isRecentReadyProgress(currentProgress, nowMs)) {
    return leadActivity === 'active' ? 'active' : 'idle';
  }

  return 'offline';
}

export function isTeamListStatusRunning(status: TeamStatus): boolean {
  return status !== 'offline' && status !== 'partial_failure' && status !== 'partial_pending';
}

function findLiveTeamProject(team: TeamSummary, aliveTeams: readonly string[]) {
  return team.projectContextMode === 'per_project'
    ? team.projectHistoryContexts?.find(({ executionTeamName }) =>
        aliveTeams.includes(executionTeamName)
      )
    : undefined;
}

/** A logical team's saved project is independent of where its runtime is alive. */
export function resolveTeamStatusProjectPath(
  team: TeamSummary,
  status: TeamStatus,
  aliveTeams: readonly string[],
  progress: TeamProvisioningProgress | null,
  nowMs: number = Date.now()
): string | undefined {
  if (status === 'provisioning' && progress?.projectPath) return progress.projectPath;
  if (
    isTeamListStatusRunning(status) &&
    isRecentReadyProgress(progress, nowMs) &&
    progress?.projectPath
  ) {
    return progress.projectPath;
  }
  if (team.projectContextMode !== 'per_project' || !isTeamListStatusRunning(status)) {
    return team.projectPath;
  }
  return (
    findLiveTeamProject(team, aliveTeams)?.projectPath ?? progress?.projectPath ?? team.projectPath
  );
}
