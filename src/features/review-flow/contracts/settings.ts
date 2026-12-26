/**
 * Who gives final acceptance after AI review.
 * - agent_approval: the reviewer approves; the task goes to Approved.
 * - human_approval: the reviewer completes review (Done, reviewed); only the user approves.
 * - lead_then_human: like human_approval, but the team lead must sign off after the reviewer
 *   (a second review cycle on the same task) before the task reaches Done; only the user approves.
 */
export type ReviewFlow = 'agent_approval' | 'human_approval' | 'lead_then_human';

/** One complete review-flow configuration. It is always saved and overridden as a unit. */
export interface ReviewFlowSettings {
  reviewFlow: ReviewFlow;
  /** Free-text owner instructions for agents. Advisory only; an empty string means none. */
  reviewFlowPrompt: string;
}

/** Where the effective settings of a team come from. */
export type ReviewFlowSource = 'team' | 'default';

/** Effective settings of one team after applying its optional override on top of the default. */
export interface ReviewFlowPolicy extends ReviewFlowSettings {
  source: ReviewFlowSource;
}
