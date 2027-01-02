import {
  isTaskCriterionVerificationStatus,
  type TaskAcceptanceCriterion,
  type TaskCriterionStatusProvenance,
} from '@shared/types/acceptanceCriteria';

function readCriterionProvenance(value: unknown): TaskCriterionStatusProvenance | undefined {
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
 * Tolerant read of persisted acceptance criteria. Unknown or malformed status values
 * degrade to 'not_assessed' — never to a verified state — and malformed entries are
 * dropped instead of failing the whole task read. Reading never rewrites the file.
 *
 * Entries sharing an identifier are all preserved: the IPC write path rejects
 * duplicate ids, so a duplicate can only arrive from another writer or a
 * hand-edited file, and silently keeping just the first would hide a recorded
 * requirement. Stored ids and texts are never rewritten here; the display layer
 * surfaces the identity conflict.
 */
export function normalizeAcceptanceCriteria(value: unknown): TaskAcceptanceCriterion[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const criteria: TaskAcceptanceCriterion[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;
    const id = typeof row.id === 'string' ? row.id.trim() : '';
    const text = typeof row.text === 'string' ? row.text : '';
    if (!id || !text.trim()) continue;
    const provenance = readCriterionProvenance(row.provenance);
    criteria.push({
      id,
      text,
      status: isTaskCriterionVerificationStatus(row.status) ? row.status : 'not_assessed',
      ...(provenance ? { provenance } : {}),
    });
  }
  return criteria.length > 0 ? criteria : undefined;
}
