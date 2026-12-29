/** Safe transport status; native paths, payloads and credentials stay main-owned. */
export type HostClientFailureCode =
  | 'invalid-profile'
  | 'profile-mismatch'
  | 'protocol-error'
  | 'transport-closed'
  | 'request-timeout'
  | 'capacity-exceeded'
  | 'shutting-down'
  | 'remote-error'
  | 'remote-rejected';

export type HostRequestOutcome = 'not-dispatched' | 'unknown' | 'rejected';

export interface HostClientFailure {
  code: HostClientFailureCode;
  outcome: HostRequestOutcome;
}

/** Opaque owner-qualified lookup key. No filesystem, provider or native identity. */
export interface BackendHandle {
  readonly handleId: string;
}

export * from './attachments';
export * from './autonomousGoal';
export * from './connections';
export * from './creation';
export type * from './launch';
export { HOST_LAUNCH_MEMBER_REASONS } from './launch';
export { HOST_LAUNCH_PROGRESS_MESSAGES } from './launchProgressMessages';
export { readMemberActionView } from './memberActions';
export * from './operations';
export type { ProcessStopSelection } from './processes';
export type * from './review';
export * from './reviewWatch';
export type * from './roster';
export type * from './sessionHistory';
export * from './stoppedImport';
export { HostTaskSubmissionRefusal, HostTeamOperationError } from './taskSubmission';
export { HOST_TEAM_CHANGE_DETAILS, isHostTeamChangeInvalidation } from './teamChanges';
export {
  HOST_TEAM_RUN_ID_MAX_LENGTH,
  hostLaunchRunId,
  hostTeamRunId,
  isHostTeamRunId,
  matchesHostTeamRun,
  parseHostTeamRunId,
} from './teamRunSelection';
export {
  hostTeamSelectionKey,
  isHostTeamSelectionKey,
  parseHostTeamSelectionKey,
} from './teamSelection';
export type * from './teamSnapshot';
