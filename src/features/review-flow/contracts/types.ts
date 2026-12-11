import type { TeamReadUnavailable } from '@shared/types/team';

import type { ReviewFlowSettings } from './settings';

export type {
  ReviewFlow,
  ReviewFlowPolicy,
  ReviewFlowSettings,
  ReviewFlowSource,
} from './settings';

/** Teams that carry their own settings instead of following the default, keyed by team name. */
export type TeamReviewFlowOverrides = Record<string, ReviewFlowSettings>;

/**
 * A team with separate history per project has one review flow, saved with the team and copied to
 * the board of each of its projects (agents read the board of their own project).
 */
export interface ProjectTeamReviewFlow {
  /** The team saved its setting. Before that each project keeps what it had. */
  saved: boolean;
  /** The saved setting: its own, or `null` when it follows the default (also `null` while not saved). */
  settings: ReviewFlowSettings | null;
  /** What the team saved cannot be read: its launches are refused until a save repairs it. */
  unreadable?: true;
  /** Its projects cannot be listed (a damaged contexts index), so nothing can be saved for it. */
  projectsError?: string;
  /** Its project copies. Their boards are listed in `overrides` and `unreadableTeams` by copy name. */
  projects: { executionTeamName: string; projectPath: string }[];
}

export interface ReviewFlowOverview {
  /** The saved default, or the built-in one when the saved file cannot be read (see `defaultsError`). */
  defaults: ReviewFlowSettings;
  /** Present when the saved default is unreadable. It can still be replaced by saving a new one. */
  defaultsError?: string;
  overrides: TeamReviewFlowOverrides;
  /** Teams whose saved review-flow settings are invalid. Resetting them to the default repairs them. */
  unreadableTeams: string[];
  /** Captured owners/teams whose settings could not be observed; never imply inheritance. */
  unavailable?: TeamReadUnavailable[];
  /** Every team with separate history per project, keyed by team name. */
  projectTeams: Record<string, ProjectTeamReviewFlow>;
}
