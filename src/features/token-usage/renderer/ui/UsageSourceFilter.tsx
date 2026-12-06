import { Tabs, TabsList, TabsTrigger } from '@renderer/components/ui/tabs';

import { validateTokenUsageSourceFilter } from '../../contracts';

import type { TokenUsageSourceFilter } from '../../contracts';

export function UsageSourceFilter({
  value,
  onChange,
}: {
  value: TokenUsageSourceFilter;
  onChange(value: TokenUsageSourceFilter): void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Tabs value={value} onValueChange={(next) => onChange(validateTokenUsageSourceFilter(next)!)}>
        <TabsList aria-label="Usage source">
          <TabsTrigger value="all">All</TabsTrigger>
          <TabsTrigger value="gettok">GetTok</TabsTrigger>
          <TabsTrigger value="other">Other</TabsTrigger>
        </TabsList>
      </Tabs>
      {value === 'gettok' && (
        <p className="text-xs text-text-muted">
          GetTok history can change after delayed settlement. Subscription allowance is shown in the
          GetTok card.
        </p>
      )}
    </div>
  );
}
