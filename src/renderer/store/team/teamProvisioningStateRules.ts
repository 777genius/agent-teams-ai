import { isHostTeamRunId } from '@features/agent-backend/contracts';

import type { TeamProvisioningProgress } from '@shared/types';

type TeamProvisioningProgressState = TeamProvisioningProgress['state'];

const ACTIVE_PROVISIONING_STATES: ReadonlySet<TeamProvisioningProgressState> = new Set([
  'validating',
  'spawning',
  'configuring',
  'assembling',
  'finalizing',
  'verifying',
]);

const TERMINAL_PROVISIONING_STATES: ReadonlySet<TeamProvisioningProgressState> = new Set([
  'ready',
  'failed',
  'disconnected',
  'cancelled',
]);

export function isActiveProvisioningState(state: TeamProvisioningProgressState): boolean {
  return ACTIVE_PROVISIONING_STATES.has(state);
}

export function isTerminalProvisioningState(state: TeamProvisioningProgressState): boolean {
  return TERMINAL_PROVISIONING_STATES.has(state);
}

export function shouldIgnoreProvisioningProgressRegression(
  currentState: TeamProvisioningProgressState,
  nextState: TeamProvisioningProgressState
): boolean {
  if (currentState === 'ready') {
    return nextState !== 'ready' && nextState !== 'disconnected';
  }
  if (
    currentState === 'failed' ||
    currentState === 'cancelled' ||
    currentState === 'disconnected'
  ) {
    return nextState !== currentState;
  }
  return false;
}

/**
 * A Host run keeps its id while a member is retried, so a failed run can legitimately become ready
 * or assemble again, and so can one that finished with member errors. Only progress observed
 * strictly later may do that; an older one never can.
 */
export function shouldIgnoreProgressRegression(
  existing: TeamProvisioningProgress,
  next: TeamProvisioningProgress
): boolean {
  if (
    (existing.state === 'failed' ||
      existing.state === 'disconnected' ||
      (existing.state === 'ready' && existing.messageSeverity === 'warning')) &&
    next.state !== existing.state &&
    isHostTeamRunId(next.runId) &&
    Date.parse(next.updatedAt) > Date.parse(existing.updatedAt)
  ) {
    return false;
  }
  return shouldIgnoreProvisioningProgressRegression(existing.state, next.state);
}

/** A terminal cleanup disconnect carries a visible error; an ordinary Stop does not. */
export function getProvisioningProgressError(progress: TeamProvisioningProgress): string | null {
  if (
    progress.state === 'failed' ||
    ((progress.state === 'disconnected' || progress.state === 'cancelled') &&
      progress.messageSeverity === 'error')
  ) {
    return progress.error?.trim() ? progress.error : progress.message;
  }
  return null;
}
