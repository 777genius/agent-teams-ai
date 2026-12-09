import { useAppTranslation } from '@features/localization/renderer';
import { Tabs, TabsList, TabsTrigger } from '@renderer/components/ui/tabs';

import { validateTokenUsageSourceFilter } from '../../contracts';

import type { TokenUsageSourceFilter } from '../../contracts';

export function UsageSourceFilter({
  value,
  onChange,
}: Readonly<{
  value: TokenUsageSourceFilter;
  onChange(value: TokenUsageSourceFilter): void;
}>) {
  const { t } = useAppTranslation('dashboard');
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Tabs value={value} onValueChange={(next) => onChange(validateTokenUsageSourceFilter(next)!)}>
        <TabsList aria-label={t('tokenUsage.sourceFilter.label')}>
          <TabsTrigger value="all">{t('tokenUsage.sourceFilter.all')}</TabsTrigger>
          <TabsTrigger value="gettok">GetTok</TabsTrigger>
          <TabsTrigger value="other">{t('tokenUsage.sourceFilter.other')}</TabsTrigger>
        </TabsList>
      </Tabs>
      {value === 'gettok' && (
        <p className="text-xs text-text-muted">{t('tokenUsage.sourceFilter.getTokHistory')}</p>
      )}
    </div>
  );
}
