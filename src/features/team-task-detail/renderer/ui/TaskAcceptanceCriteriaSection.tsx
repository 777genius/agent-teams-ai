import { useAppTranslation } from '@features/localization/renderer';

import { buildAcceptanceCriteriaView } from '../../core/domain/taskAcceptanceCriteria';

import type { TaskCriterionVerificationStatus } from '@shared/types/acceptanceCriteria';

const STATUS_LABEL_KEYS = {
  not_assessed: 'taskDetail.acceptanceCriteria.status.not_assessed',
  verified: 'taskDetail.acceptanceCriteria.status.verified',
  violated: 'taskDetail.acceptanceCriteria.status.violated',
  needs_evidence: 'taskDetail.acceptanceCriteria.status.needs_evidence',
} as const satisfies Record<TaskCriterionVerificationStatus, string>;

export interface TaskAcceptanceCriteriaSectionProps {
  /** Raw recorded criteria from the task (tolerated defensively). */
  criteria: unknown;
}

/**
 * Read-only list of recorded acceptance criteria (R1–R3).
 *
 * Deliberately static: no editing affordance, no status inference, and no
 * colour-only state encoding — every state also carries its written label.
 * A task without recorded criteria renders nothing (R4). All wording comes
 * from `taskDetail.acceptanceCriteria.*` catalog keys; the domain view only
 * supplies structured fields.
 */
export const TaskAcceptanceCriteriaSection = ({
  criteria,
}: TaskAcceptanceCriteriaSectionProps): React.JSX.Element | null => {
  const { t } = useAppTranslation('team');
  const rows = buildAcceptanceCriteriaView(criteria);
  if (rows.length === 0) return null;

  return (
    <ul className="space-y-2" data-acceptance-criteria>
      {rows.map((row) => (
        <li
          key={row.viewKey}
          data-criterion-id={row.id}
          data-criterion-status={row.status}
          data-criterion-id-conflict={row.idConflict ? 'true' : undefined}
          className="rounded-md border border-[var(--color-border-subtle)] px-2.5 py-2"
        >
          <div className="flex items-start justify-between gap-2">
            <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-xs text-[var(--color-text)]">
              {row.text}
            </p>
            <span className="shrink-0 rounded-full border border-[var(--color-border-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--color-text-secondary)]">
              {t(STATUS_LABEL_KEYS[row.status])}
            </span>
          </div>
          {row.idConflict ? (
            <p className="mt-1 text-[10px] font-medium text-[var(--color-text-secondary)]">
              {t('taskDetail.acceptanceCriteria.idConflict')}
            </p>
          ) : null}
          <div className="mt-1 space-y-0.5 break-words text-[10px] text-[var(--color-text-muted)]">
            <p>
              <span className="font-mono">{row.id}</span>
              {' · '}
              {row.recordedBy
                ? t('taskDetail.acceptanceCriteria.recordedBy', { recordedBy: row.recordedBy })
                : t('taskDetail.acceptanceCriteria.provenanceMissing')}
              {row.recordedAt ? ` · ${row.recordedAt}` : ''}
            </p>
            <p>
              {row.evidenceReference
                ? t('taskDetail.acceptanceCriteria.evidence', {
                    evidenceReference: row.evidenceReference,
                  })
                : t('taskDetail.acceptanceCriteria.evidenceMissing')}
            </p>
            <p className="italic">{t('taskDetail.acceptanceCriteria.claimNotice')}</p>
          </div>
        </li>
      ))}
    </ul>
  );
};
