/**
 * Recorded acceptance-criteria contract shared by main, renderer, and the
 * task store. A criterion status is a recorded claim with provenance — never
 * independent proof of verification (see `TaskAcceptanceCriterion`).
 */

/** Recorded verification state of one acceptance criterion. Independent of task workflow status. */
export type TaskCriterionVerificationStatus =
  | 'not_assessed'
  | 'verified'
  | 'violated'
  | 'needs_evidence';

/** Stable machine-readable identifiers for the four criterion states. */
export const TASK_CRITERION_STATUS_VALUES = [
  'not_assessed',
  'verified',
  'violated',
  'needs_evidence',
] as const satisfies readonly TaskCriterionVerificationStatus[];

export function isTaskCriterionVerificationStatus(
  value: unknown
): value is TaskCriterionVerificationStatus {
  return (
    typeof value === 'string' && (TASK_CRITERION_STATUS_VALUES as readonly string[]).includes(value)
  );
}

/** Who or what recorded a criterion status claim, plus an optional evidence reference. */
export interface TaskCriterionStatusProvenance {
  recordedBy?: string;
  recordedAt?: string;
  evidenceReference?: string;
}

/** One recorded acceptance criterion. A recorded status is a claim, never independent proof. */
export interface TaskAcceptanceCriterion {
  id: string;
  text: string;
  status: TaskCriterionVerificationStatus;
  provenance?: TaskCriterionStatusProvenance;
}
