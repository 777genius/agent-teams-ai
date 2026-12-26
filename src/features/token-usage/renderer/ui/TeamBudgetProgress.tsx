import { useAppTranslation } from '@features/localization/renderer';

import { namedTeamId } from '../../contracts';

import type { TokenUsageBudgetStatusDto } from '../../contracts';
import type React from 'react';

interface TeamBudgetProgressProps {
  readonly teamName: string;
  /** Display identity from the captured Host summary, separate from its navigation key. */
  readonly budgetTeamName?: string;
  readonly status: TokenUsageBudgetStatusDto | null;
}

export function TeamBudgetProgress({
  teamName,
  budgetTeamName,
  status,
}: TeamBudgetProgressProps): React.JSX.Element | null {
  const { t } = useAppTranslation('dashboard');
  const target = status?.targets.find(
    (item) => item.scope === 'team' && item.id === namedTeamId(budgetTeamName ?? teamName)
  );
  if (!target?.metrics.length) return null;
  // A complete exceeded counter takes priority over an incomplete one, but
  // even a known partial subtotal above the limit is enough to block spending.
  const exceededMetrics = target.metrics.filter(
    (metric) => metric.value !== null && metric.value >= metric.limit
  );
  const completeExceeded = exceededMetrics.filter((metric) => !metric.incomplete);
  const candidates = completeExceeded.length
    ? completeExceeded
    : exceededMetrics.length
      ? exceededMetrics
      : target.metrics;
  const metric = candidates.reduce((best, current) =>
    (current.percent ?? -1) > (best.percent ?? -1) ? current : best
  );
  const reached = exceededMetrics.length > 0;
  const uncertain =
    !reached &&
    Boolean(
      status?.stale ||
      status?.degraded ||
      target.metrics.some((item) => item.incomplete || item.value === null)
    );
  const enforced = (target.onExceeded ?? 'notify') !== 'notify';
  const display = (amount: number | null): string => {
    if (amount === null) return '?';
    return metric.metric === 'apiEquivalentCostUsd'
      ? `$${amount.toFixed(2)}`
      : Intl.NumberFormat().format(Math.round(amount));
  };
  const value = `${display(metric.value)} / ${display(metric.limit)}`;
  const label = uncertain
    ? t('tokenUsage.budgets.teamCardUnknown')
    : reached && enforced
      ? t('tokenUsage.budgets.teamCardBlocked')
      : reached
        ? t('tokenUsage.budgets.critical')
        : t('tokenUsage.budgets.teamCardBudget');
  const barClass = uncertain ? 'bg-gray-500/50' : reached ? 'bg-red-400' : 'bg-emerald-500/70';

  return (
    <div className="mt-2 space-y-1" aria-label={`${label}: ${value}`}>
      <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--color-text-muted)]">
        <span className={reached ? 'text-red-400' : undefined}>{label}</span>
        <span className="tabular-nums">{value}</span>
      </div>
      <div className="h-1 overflow-hidden rounded bg-[var(--color-surface-raised)]">
        <div
          className={`h-full rounded ${barClass}`}
          style={{
            width: uncertain ? '0%' : `${Math.min(100, Math.max(0, metric.percent ?? 0))}%`,
          }}
        />
      </div>
    </div>
  );
}
