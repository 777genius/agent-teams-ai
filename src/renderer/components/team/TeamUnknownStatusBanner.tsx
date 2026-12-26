import { memo, useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { Button } from '@renderer/components/ui/button';
import { HelpCircle, RefreshCw } from 'lucide-react';

/** The Host could not prove whether the Team runs: no blind Launch or Stop, only a re-check. */
export const TeamUnknownStatusBanner = memo(function TeamUnknownStatusBanner({
  onRecheck,
}: {
  onRecheck: () => Promise<void>;
}): React.JSX.Element {
  const { t } = useAppTranslation('team');
  const [checking, setChecking] = useState(false);
  const recheck = (): void => {
    setChecking(true);
    void onRecheck().finally(() => setChecking(false));
  };
  return (
    <div
      role="status"
      className="relative mb-2.5 flex min-h-11 items-center gap-2.5 overflow-hidden rounded-md border border-amber-500/20 bg-amber-500/[0.055] py-2 pl-3 pr-2.5"
    >
      <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-300">
        <HelpCircle size={14} />
      </span>
      <span className="min-w-0 flex-1 text-xs font-medium text-[var(--color-text-secondary)]">
        {t('detail.offline.unknown')}
      </span>
      <Button
        variant="ghost"
        size="sm"
        className="h-7 shrink-0 gap-1.5 rounded-md border border-[var(--color-border-emphasis)] px-2.5 text-xs font-medium"
        disabled={checking}
        aria-busy={checking}
        onClick={recheck}
      >
        <RefreshCw size={12} className={checking ? 'animate-spin' : ''} />
        {t('detail.offline.recheck')}
      </Button>
    </div>
  );
});
