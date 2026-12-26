import { TeamOwnerError } from './contracts.js';
import { AUTONOMOUS_GOAL_MAX_HOURS } from './goalContracts.js';
import type { GoalControl, GoalRecord } from './goalContracts.js';

/** An observed expiry stays closed across wall-clock rollback until an explicit extension. */
export const goalExpired = (goal: GoalRecord): boolean =>
  goal.deadlineReached === true || Date.now() >= Date.parse(goal.deadlineAt);

const exhausted = (goal: GoalRecord): boolean =>
  goalExpired(goal) || Object.keys(goal.debits).length >= goal.attemptLimit;

/**
 * Apply one new user control to the fenced owner record. TeamGoals owns authorization,
 * replay receipts and publication; this only decides the record transition.
 */
export function applyGoalControl(goal: GoalRecord, control: GoalControl, ready: boolean): void {
  if (control.action === 'close') closeGoal(goal, ready);
  else if (control.action === 'stop') stopGoal(goal);
  else if (control.action === 'resume') resumeGoal(goal, ready);
  else extendGoal(goal, control);
}

function closeGoal(goal: GoalRecord, ready: boolean): void {
  // Close only dismisses a goal that no longer works on its own. An active one is stopped first.
  if (goal.disposition === 'finalizing' || (goal.disposition === 'accepted' && !goal.published))
    throw new TeamOwnerError('hold');
  if (goal.disposition === 'active' && !exhausted(goal)) throw new TeamOwnerError('invalid');
  // The original human request must reach Runtime's final state before a successor may start.
  if (!ready) throw new TeamOwnerError('hold');
  if (goal.disposition === 'active') {
    goal.reason = goalExpired(goal) ? 'deadline-reached' : 'attempt-limit-reached';
    goal.disposition = 'stopped';
  }
  goal.closed = true;
}

function stopGoal(goal: GoalRecord): void {
  if (goal.disposition === 'accepted') return;
  goal.disposition = 'stopped';
  goal.reason = 'stopped-by-user';
}

function resumeGoal(goal: GoalRecord, ready: boolean): void {
  if (!ready || goal.disposition !== 'stopped' || exhausted(goal)) throw new TeamOwnerError('hold');
  goal.disposition = 'active';
  delete goal.reason;
  delete goal.proposal;
}

function extendGoal(goal: GoalRecord, control: GoalControl): void {
  const deadline = control.deadlineAt === undefined ? undefined : Date.parse(control.deadlineAt);
  // Every refusal is decided before the record changes: an extension applies whole or not at all.
  if (
    goal.disposition === 'accepted' ||
    (deadline === undefined && control.attemptLimit === undefined) ||
    (deadline !== undefined &&
      (deadline < Date.parse(goal.deadlineAt) ||
        deadline > Date.now() + AUTONOMOUS_GOAL_MAX_HOURS * 3600000)) ||
    (control.attemptLimit !== undefined && control.attemptLimit < goal.attemptLimit)
  )
    throw new TeamOwnerError('invalid');
  if (deadline !== undefined) {
    if (deadline > Date.parse(goal.deadlineAt) && deadline > Date.now())
      delete goal.deadlineReached;
    goal.deadlineAt = control.deadlineAt!;
  }
  if (control.attemptLimit !== undefined) goal.attemptLimit = control.attemptLimit;
}
