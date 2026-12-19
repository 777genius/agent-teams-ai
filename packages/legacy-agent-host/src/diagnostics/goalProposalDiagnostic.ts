import { writeHostDiagnosticLine } from './writeHostDiagnosticLine.js';
import type { GoalProposalHoldReason } from '../team/goalProposalHold.js';

/**
 * One closed line per held proposal; never text, paths, arguments or identifiers.
 * A hold from shared Team state (for example a fence overlap) has no proposal reason.
 */
export function reportGoalProposalHold(reason: GoalProposalHoldReason | undefined,
  write: (line: string) => unknown = writeHostDiagnosticLine): void {
  try {
    write(`legacy-agent-host: goal-proposal ${JSON.stringify({ outcome: 'hold', ...(reason ? { reason } : {}) })}\n`);
  } catch { /* A diagnostic sink failure never changes the original refusal. */ }
}
