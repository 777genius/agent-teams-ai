import type { TeamProvisioningProgress } from '@shared/types';

interface PendingRunState {
  provisioningRuns: Record<string, TeamProvisioningProgress>;
  currentProvisioningRunIdByTeam: Record<string, string | null>;
}

export function isPendingProvisioningRunId(runId: string): boolean {
  return runId.startsWith('pending:');
}

/** The card shown from the click until the owner reports the real run for the team. */
export function addPendingProvisioningRun(
  state: PendingRunState,
  teamName: string,
  pendingRunId: string,
  startedAt: string
): PendingRunState {
  return {
    provisioningRuns: {
      ...state.provisioningRuns,
      [pendingRunId]: {
        runId: pendingRunId,
        teamName,
        state: 'spawning',
        message: 'Starting agent runtime process...',
        startedAt,
        updatedAt: startedAt,
      },
    },
    currentProvisioningRunIdByTeam: {
      ...state.currentProvisioningRunIdByTeam,
      [teamName]: pendingRunId,
    },
  };
}

/** Drops the card only while it is still the team's current one; a real run has replaced it otherwise. */
export function removePendingProvisioningRun(
  state: PendingRunState,
  teamName: string,
  pendingRunId: string
): Partial<PendingRunState> {
  if (state.currentProvisioningRunIdByTeam[teamName] !== pendingRunId) return {};
  const provisioningRuns = { ...state.provisioningRuns };
  delete provisioningRuns[pendingRunId];
  const currentProvisioningRunIdByTeam = { ...state.currentProvisioningRunIdByTeam };
  delete currentProvisioningRunIdByTeam[teamName];
  return { provisioningRuns, currentProvisioningRunIdByTeam };
}

/**
 * A Host resume restores its members one after another, so the owner's record reads as a failed
 * launch until the last one is back. Failures reported meanwhile are held and applied only if the
 * resume ends with them still standing.
 */
const resumeHolds = new Map<string, { held?: TeamProvisioningProgress }>();

export function beginHostResumeHold(teamName: string): void {
  resumeHolds.set(teamName, {});
}

/** True when the progress is a failure held back for a resume in flight; any other progress supersedes it. */
export function holdFailedResumeProgress(progress: TeamProvisioningProgress): boolean {
  const hold = resumeHolds.get(progress.teamName);
  if (!hold) return false;
  if (progress.state !== 'failed') {
    hold.held = undefined;
    return false;
  }
  hold.held = progress;
  return true;
}

export function endHostResumeHold(teamName: string): TeamProvisioningProgress | undefined {
  const held = resumeHolds.get(teamName)?.held;
  resumeHolds.delete(teamName);
  return held;
}
