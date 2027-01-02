import {
  AUTONOMOUS_GOAL_MAX_ATTEMPTS,
  AUTONOMOUS_GOAL_MAX_HOURS,
} from '@features/agent-backend/contracts';

import type {
  AutonomousGoalControl,
  AutonomousGoalOptions,
  AutonomousGoalStatus,
} from '@features/agent-backend/contracts';

const HOUR_MS = 3_600_000;

/** Shared bounds formatted for the reader's language, e.g. "1,000" in English. */
export function goalLimitBounds(language?: string): { maxHours: string; maxAttempts: string } {
  const format = new Intl.NumberFormat(language);
  return {
    maxHours: format.format(AUTONOMOUS_GOAL_MAX_HOURS),
    maxAttempts: format.format(AUTONOMOUS_GOAL_MAX_ATTEMPTS),
  };
}

/** Extension defaults: the current limit plus one sensible step, within the shared bounds. */
export const GOAL_EXTEND_HOURS_STEP = 4;
export const GOAL_EXTEND_ATTEMPTS_STEP = 100;

export type GoalStateKey =
  | 'active'
  | 'finalizing'
  | 'publishing'
  | 'stopped'
  | 'completed'
  | 'timeUp'
  | 'attemptsUsedUp';

export type GoalReasonKey =
  | 'deadlineReached'
  | 'attemptLimitReached'
  | 'stoppedByUser'
  | 'runtimeStopped'
  | 'verificationChanged'
  | 'verificationWaiting'
  | 'waitingForInputSettlement'
  | 'other';

const REASON_KEYS: Readonly<Record<string, GoalReasonKey>> = {
  'deadline-reached': 'deadlineReached',
  'attempt-limit-reached': 'attemptLimitReached',
  'stopped-by-user': 'stoppedByUser',
  'runtime-stopped': 'runtimeStopped',
  'verification-changed': 'verificationChanged',
  'verification-waiting': 'verificationWaiting',
  'waiting-for-input-settlement': 'waitingForInputSettlement',
};

export interface GoalView {
  state: GoalStateKey;
  reason: GoalReasonKey | null;
  /** The Host's concrete wait/attention sentence when it is not one of the fixed codes. */
  detail: string | null;
  canStop: boolean;
  canResume: boolean;
  canExtend: boolean;
  canClose: boolean;
}

/**
 * One display state per goal. The Host keeps an exhausted goal `active` with a limit reason;
 * the user sees the limit, not "Continuing work". Close mirrors the Host rule: only a goal
 * that no longer works on its own, never an active one with budget left.
 */
export function describeGoal(goal: AutonomousGoalStatus): GoalView {
  const mapped = goal.reason ? REASON_KEYS[goal.reason] : undefined;
  const reason = goal.reason ? (mapped ?? 'other') : null;
  // Internal kebab codes stay behind the plain-language fallback; only a host sentence is shown.
  const detail = goal.reason && !mapped && /\s/.test(goal.reason) ? goal.reason : null;
  const exhausted =
    goal.disposition === 'active' &&
    (reason === 'deadlineReached' || reason === 'attemptLimitReached');
  const completed = goal.disposition === 'accepted' && goal.published === true;
  const state: GoalStateKey = exhausted
    ? reason === 'deadlineReached'
      ? 'timeUp'
      : 'attemptsUsedUp'
    : completed
      ? 'completed'
      : goal.disposition === 'accepted'
        ? 'publishing'
        : goal.disposition;
  return {
    state,
    reason: goal.disposition === 'accepted' ? null : reason,
    detail: goal.disposition === 'accepted' ? null : detail,
    canStop: (goal.disposition === 'active' && !exhausted) || goal.disposition === 'finalizing',
    canResume: goal.canResume === true,
    canExtend: goal.disposition !== 'accepted',
    canClose: exhausted || completed || goal.disposition === 'stopped',
  };
}

function remainingHours(goal: AutonomousGoalStatus, now: number): number {
  return Math.max(0, Math.ceil((Date.parse(goal.deadlineAt) - now) / HOUR_MS));
}

/** Fresh defaults from the displayed goal, so a reopened form never shows stale limits. */
export function defaultGoalExtension(
  goal: AutonomousGoalStatus,
  now = Date.now()
): AutonomousGoalOptions {
  return {
    durationHours: Math.min(
      AUTONOMOUS_GOAL_MAX_HOURS,
      Math.max(1, remainingHours(goal, now) + GOAL_EXTEND_HOURS_STEP)
    ),
    maxAttempts: Math.min(
      AUTONOMOUS_GOAL_MAX_ATTEMPTS,
      goal.attemptLimit + GOAL_EXTEND_ATTEMPTS_STEP
    ),
  };
}

/** The extension request, or null when the chosen values would not raise any limit. */
export function goalExtensionRequest(
  goal: AutonomousGoalStatus,
  limits: AutonomousGoalOptions,
  now = Date.now()
): AutonomousGoalControl | null {
  const currentDeadline = Date.parse(goal.deadlineAt);
  const requestedDeadline = now + limits.durationHours * HOUR_MS;
  const laterDeadline = requestedDeadline > currentDeadline;
  const moreAttempts = limits.maxAttempts > goal.attemptLimit;
  if (!laterDeadline && !moreAttempts) return null;
  return {
    goalId: goal.goalId,
    expectedRevision: goal.revision,
    action: 'extend',
    ...(laterDeadline ? { deadlineAt: new Date(requestedDeadline).toISOString() } : {}),
    ...(moreAttempts ? { attemptLimit: limits.maxAttempts } : {}),
  };
}
