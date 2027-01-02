import {
  isTaskCriterionVerificationStatus,
  type TaskCriterionStatusProvenance,
  type TaskCriterionVerificationStatus,
} from '@shared/types/acceptanceCriteria';

/**
 * Structured display row for one recorded criterion. This core-domain view is
 * locale-free: it carries machine-readable fields only, and the renderer
 * composes translated labels from them (status text, claim notice, provenance
 * and evidence wording all live in `taskDetail.acceptanceCriteria.*` catalog
 * keys). A recorded status is a claim by whoever recorded it — never
 * independent proof of verification — and missing provenance/evidence stays
 * explicitly absent (`null`) instead of being rendered as verified.
 */
export interface AcceptanceCriterionView {
  /** Authoritative identifier as recorded; never rewritten to disambiguate. */
  id: string;
  /** Display-only list key that distinguishes duplicate ids. Never an authoritative id. */
  viewKey: string;
  /** True when another recorded criterion carries the same identifier. */
  idConflict: boolean;
  text: string;
  /** Recorded verification state; unknown values degrade to `not_assessed`. */
  status: TaskCriterionVerificationStatus;
  /** Who recorded the status claim, or `null` when none was recorded. */
  recordedBy: string | null;
  recordedAt: string | null;
  /** Evidence reference recorded with the claim, or `null` when none was recorded. */
  evidenceReference: string | null;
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

interface ParsedCriterion {
  id: string;
  text: string;
  record: Record<string, unknown>;
}

/**
 * Builds the display rows for recorded criteria.
 *
 * Tolerant by design: a task with no criteria yields `[]` (legacy tasks render
 * nothing), malformed entries are skipped instead of crashing the view, and an
 * unknown status degrades to `not_assessed` — never to `verified`. Order is the
 * recorded order, so repeated renders are stable.
 *
 * Duplicate identifiers are not deduplicated: every recorded entry keeps its own
 * row so no recorded requirement disappears (R1.1 / N7). Both rows keep their
 * recorded id and are marked with an explicit identity conflict; a display-only
 * `viewKey` keeps the two rows distinguishable without inventing a new id.
 */
export function buildAcceptanceCriteriaView(criteria: unknown): AcceptanceCriterionView[] {
  if (!Array.isArray(criteria)) return [];

  const parsed: ParsedCriterion[] = [];
  const idCounts = new Map<string, number>();
  for (const entry of criteria) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const id = typeof record.id === 'string' ? record.id.trim() : '';
    const text = typeof record.text === 'string' ? record.text : '';
    if (!id || !text.trim()) continue;
    parsed.push({ id, text, record });
    idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
  }

  const seenOccurrences = new Map<string, number>();
  const rows: AcceptanceCriterionView[] = [];
  for (const { id, text, record } of parsed) {
    const occurrence = seenOccurrences.get(id) ?? 0;
    seenOccurrences.set(id, occurrence + 1);
    const status: TaskCriterionVerificationStatus = isTaskCriterionVerificationStatus(record.status)
      ? record.status
      : 'not_assessed';
    const provenance = readProvenance(record.provenance);
    rows.push({
      id,
      viewKey: `${id}#${occurrence}`,
      idConflict: (idCounts.get(id) ?? 0) > 1,
      text,
      status,
      recordedBy: provenance?.recordedBy ?? null,
      recordedAt: provenance?.recordedAt ?? null,
      evidenceReference: provenance?.evidenceReference ?? null,
      hasProvenance: Boolean(provenance),
    });
  }
  return rows;
}
