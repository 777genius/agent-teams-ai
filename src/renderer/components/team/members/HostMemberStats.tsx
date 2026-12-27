import { useAppTranslation } from '@features/localization/renderer';
import { formatCostUsd } from '@shared/utils/costFormatting';
import { formatTokensCompact } from '@shared/utils/tokenFormatting';

import { PartialHistoryStatus } from '../HostPartialHistoryStatus';

import type { HostMemberActivityStats } from '@shared/types/teamActivity';

const UNAVAILABLE = '—';

/** Summary cards for Host member stats; unknown values stay visibly unavailable instead of zero. */
export const HostMemberStats = ({ stats }: { stats: HostMemberActivityStats }) => {
  const { t } = useAppTranslation('team');
  const toolCalls = Object.values(stats.toolUsage).reduce((sum, count) => sum + count, 0);
  const cards: [key: string, label: string, raw: number | null, display: string][] = [
    [
      'inputTokens',
      t('members.stats.tokensIn'),
      stats.inputTokens,
      stats.inputTokens === null ? UNAVAILABLE : formatTokensCompact(stats.inputTokens),
    ],
    [
      'outputTokens',
      t('members.stats.tokensOut'),
      stats.outputTokens,
      stats.outputTokens === null ? UNAVAILABLE : formatTokensCompact(stats.outputTokens),
    ],
    [
      'costUsd',
      t('members.stats.cost'),
      stats.costUsd,
      stats.costUsd === null ? UNAVAILABLE : formatCostUsd(stats.costUsd),
    ],
    [
      'observedMessages',
      t('members.stats.messages'),
      stats.observedMessages,
      stats.observedMessages.toLocaleString(),
    ],
    ['toolCalls', t('members.stats.toolCalls'), toolCalls, toolCalls.toLocaleString()],
  ];
  return (
    <div className="space-y-3">
      {stats.gaps.length > 0 && (
        <PartialHistoryStatus gaps={stats.gaps} className="text-xs text-amber-500" />
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {cards.map(([key, label, raw, display]) => (
          <div
            key={key}
            data-host-stat={key}
            data-host-stat-value={raw === null ? undefined : String(raw)}
            className="rounded-md border border-[var(--color-border)] bg-[var(--color-surface-raised)] px-3 py-2"
          >
            <p className="text-lg font-semibold text-[var(--color-text)]">{display}</p>
            <p className="text-[11px] text-[var(--color-text-muted)]">{label}</p>
          </div>
        ))}
      </div>
    </div>
  );
};
