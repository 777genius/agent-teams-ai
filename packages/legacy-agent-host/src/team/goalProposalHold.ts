import { TeamOwnerError } from './contracts.js';

/**
 * Closed reason for a refused goal proposal. It names what must settle first and never
 * carries text, paths, arguments or identifiers, so it is safe for the model, the MCP
 * result and Host diagnostics alike.
 */
export const GOAL_PROPOSAL_HOLD_REASONS = Object.freeze([
  'goal-not-active',
  'proposal-capacity',
  'verification-waiting',
  'tasks-incomplete',
  'inputs-unsettled',
  'inputs-changed',
  'workspace-isolation',
  'workspace-shared-writer',
  'evidence-unavailable',
  'evidence-unqualified-effect',
  'evidence-changed',
] as const);
export type GoalProposalHoldReason = (typeof GOAL_PROPOSAL_HOLD_REASONS)[number];

/** Still a Team `hold`: every existing caller keeps its semantics; only the reason is added. */
export class GoalProposalHold extends TeamOwnerError {
  constructor(readonly reason: GoalProposalHoldReason) {
    super('hold');
  }
}

/** Evidence read refusal that keeps its diagnostic message and adds the closed proposal reason. */
export class GoalEvidenceError extends Error {
  constructor(readonly reason: GoalProposalHoldReason, message: string) {
    super(message);
  }
}
