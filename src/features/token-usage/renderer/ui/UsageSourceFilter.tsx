import { useAppTranslation } from '@features/localization/renderer';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@renderer/components/ui/select';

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
      <Select
        value={value}
        onValueChange={(next) => onChange(validateTokenUsageSourceFilter(next)!)}
      >
        <SelectTrigger className="w-auto min-w-32" aria-label={t('tokenUsage.sourceFilter.label')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{t('tokenUsage.sourceFilter.all')}</SelectItem>
          <SelectItem value="gettok">Agent Teams AI</SelectItem>
          <SelectItem value="other">{t('tokenUsage.sourceFilter.other')}</SelectItem>
        </SelectContent>
      </Select>
      {value === 'gettok' && (
        <p className="text-xs text-text-muted">{t('tokenUsage.sourceFilter.getTokHistory')}</p>
      )}
    </div>
  );
}
