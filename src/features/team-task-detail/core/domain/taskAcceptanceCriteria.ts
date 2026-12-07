import {
  isTaskCriterionVerificationStatus,
  type TaskCriterionStatusProvenance,
  type TaskCriterionVerificationStatus,
} from '@shared/types/team';

/**
 * Frozen display labels for the four criterion states (R2).
 * The machine-readable identifiers live in `TASK_CRITERION_STATUS_VALUES`.
 */
export const TASK_CRITERION_STATUS_LABELS: Record<TaskCriterionVerificationStatus, string> = {
  not_assessed: 'Not assessed',
  verified: 'Verified',
  violated: 'Violated',
  needs_evidence: 'Needs more evidence',
};

/**
 * Every recorded status is a claim by whoever recorded it. This surface never
 * asserts independent verification (R3).
 */
export const CRITERION_CLAIM_NOTICE = 'Recorded claim — not independently verified';

/** Explicit absence marker: missing provenance is never rendered as verification (R3.4). */
export const CRITERION_PROVENANCE_MISSING_LABEL = 'Recording source not recorded';

/** Explicit absence marker for a missing evidence reference. */
export const CRITERION_EVIDENCE_MISSING_LABEL = 'No evidence reference recorded';

export interface AcceptanceCriterionView {
  id: string;
  text: string;
  status: TaskCriterionVerificationStatus;
  statusLabel: string;
  /** e.g. "Recorded by qa" or the explicit missing marker. */
  recordedByLabel: string;
  recordedAt: string | null;
  evidenceReference: string | null;
  evidenceLabel: string;
  claimNotice: string;
  hasProvenance: boolean;
}

function readProvenance(value: unknown): TaskCriterionStatusProvenance | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const row = value as Record<string, unknown>;
  const provenance: TaskCriterionStatusProvenance = {};
  if (typeof row.recordedBy === 'string' && row.recordedBy.trim()) {
    provenance.recordedBy = row.recordedBy.trim();
  }
  if (typeof row.recordedAt === 'string' && row.recordedAt.trim()) {
    provenance.recordedAt = row.recordedAt.trim();
  }
  if (typeof row.evidenceReference === 'string' && row.evidenceReference.trim()) {
    provenance.evidenceReference = row.evidenceReference.trim();
  }
  return Object.keys(provenance).length > 0 ? provenance : undefined;
}

/**
 * Builds the display rows for recorded criteria.
 *
 * Tolerant by design: a task with no criteria yields `[]` (legacy tasks render
 * nothing), malformed entries are skipped instead of crashing the view, and an
 * unknown status degrades to `not_assessed` — never to `verified`. Order is the
 * recorded order, so repeated renders are stable.
 */
export function buildAcceptanceCriteriaView(criteria: unknown): AcceptanceCriterionView[] {
  if (!Array.isArray(criteria)) return [];
  const rows: AcceptanceCriterionView[] = [];
  const seenIds = new Set<string>();
  for (const entry of criteria) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const id = typeof record.id === 'string' ? record.id.trim() : '';
    const text = typeof record.text === 'string' ? record.text : '';
    if (!id || !text.trim() || seenIds.has(id)) continue;
    seenIds.add(id);
    const status: TaskCriterionVerificationStatus = isTaskCriterionVerificationStatus(record.status)
      ? record.status
      : 'not_assessed';
    const provenance = readProvenance(record.provenance);
    rows.push({
      id,
      text,
      status,
      statusLabel: TASK_CRITERION_STATUS_LABELS[status],
      recordedByLabel: provenance?.recordedBy
        ? `Recorded by ${provenance.recordedBy}`
        : CRITERION_PROVENANCE_MISSING_LABEL,
      recordedAt: provenance?.recordedAt ?? null,
      evidenceReference: provenance?.evidenceReference ?? null,
      evidenceLabel: provenance?.evidenceReference
        ? `Evidence: ${provenance.evidenceReference}`
        : CRITERION_EVIDENCE_MISSING_LABEL,
      claimNotice: CRITERION_CLAIM_NOTICE,
      hasProvenance: Boolean(provenance),
    });
  }
  return rows;
}
