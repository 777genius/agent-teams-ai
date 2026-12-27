import type { TeamLaunchAggregateState, TeamMemberMcpPolicy, TeamProjectContextMode } from './team';

export interface TeamSummaryMember {
  name: string;
  agentId?: string;
  role?: string;
  color?: string;
  mcpPolicy?: TeamMemberMcpPolicy;
}

export interface TeamSummary {
  teamName: string;
  /** Owner-observed logical name for budget display and Create name checks. Never launch authority. */
  readonly budgetTeamName?: string;
  /** Opaque captured owner identity for display and availability only. */
  ownerResourceRef?: string;
  /** Absent on old/foreign teams; never interpret as an isolated history. */
  projectContextMode?: TeamProjectContextMode;
  /** Verified, ready native histories folded into this logical row. For reads only, not authorization. */
  projectHistoryContexts?: readonly {
    executionTeamName: string;
    projectPath: string;
    /** Native teammate count, absent until the owned physical summary is available. */
    memberCount?: number;
    /** Native session associations, retained only for verified physical histories. */
    leadSessionId?: string;
    sessionHistory?: readonly string[];
  }[];
  displayName: string;
  description: string;
  color?: string;
  memberCount: number;
  members?: TeamSummaryMember[];
  leadName?: string;
  leadColor?: string;
  taskCount: number;
  lastActivity: string | null;
  projectPath?: string;
  projectPathHistory?: string[];
  leadSessionId?: string;
  sessionHistory?: string[];
  /** Propagated from config.deletedAt — set when the team has been soft-deleted. */
  deletedAt?: string;
  /** True when team.meta.json exists but config.json doesn't — provisioning failed before TeamCreate. */
  pendingCreate?: boolean;
  /** True when the last launch partially succeeded (e.g. lead started, but not all teammates joined). */
  partialLaunchFailure?: boolean;
  /** Planned teammate count for the last persisted partial launch marker. */
  expectedMemberCount?: number;
  /** Confirmed teammate count from runtime artifacts/config for the last partial launch marker. */
  confirmedMemberCount?: number;
  /** Missing teammate names from the last partial launch marker. */
  missingMembers?: string[];
  /** Teammates intentionally skipped for the last launch. */
  skippedMembers?: string[];
  /** Durable aggregate launch state derived from persisted launch-state evidence. */
  teamLaunchState?: TeamLaunchAggregateState;
  /** ISO timestamp of the last durable launch-state evaluation. */
  launchUpdatedAt?: string;
  /** Durable aggregate teammate counts from launch-state evidence. */
  confirmedCount?: number;
  pendingCount?: number;
  failedCount?: number;
  skippedCount?: number;
  runtimeAlivePendingCount?: number;
  shellOnlyPendingCount?: number;
  runtimeProcessPendingCount?: number;
  runtimeCandidatePendingCount?: number;
  noRuntimePendingCount?: number;
  permissionPendingCount?: number;
}
