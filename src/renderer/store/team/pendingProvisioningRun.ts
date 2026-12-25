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
  // A failed run of the same id would otherwise reject every later state of the resumed team.
  const replaced = state.currentProvisioningRunIdByTeam[teamName];
  const provisioningRuns = { ...state.provisioningRuns };
  if (replaced && provisioningRuns[replaced]?.state === 'failed') delete provisioningRuns[replaced];
  return {
    provisioningRuns: {
      ...provisioningRuns,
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
const resumeHolds = new Map<string, { held?: TeamProvisioningProgress; runId?: string }>();

export function beginHostResumeHold(teamName: string, previousRunId?: string): void {
  resumeHolds.set(teamName, previousRunId ? { runId: previousRunId } : {});
}

/** True when the progress is a failure held back for a resume in flight; any other progress supersedes it. */
export function holdFailedResumeProgress(progress: TeamProvisioningProgress): boolean {
  const hold = resumeHolds.get(progress.teamName);
  if (!hold) return false;
  hold.runId = progress.runId;
  if (progress.state !== 'failed') {
    hold.held = undefined;
    return false;
  }
  hold.held = progress;
  return true;
}

/**
 * The failure still standing, or else the run the owner last reported: the caller re-reads it,
 * because the owner does not repeat a state it has already sent.
 */
export function endHostResumeHold(teamName: string): {
  held?: TeamProvisioningProgress;
  runId?: string;
} {
  const hold = resumeHolds.get(teamName) ?? {};
  resumeHolds.delete(teamName);
  return hold;
}
