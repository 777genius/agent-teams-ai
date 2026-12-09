import React from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { AlertTriangle } from 'lucide-react';

export const TeamRelaunchNotice = (): React.JSX.Element => {
  const { t } = useAppTranslation('team');
  return (
    <div
      className="rounded-md border p-3 text-xs"
      style={{
        backgroundColor: 'var(--warning-bg)',
        borderColor: 'var(--warning-border)',
        color: 'var(--warning-text)',
      }}
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-medium">{t('launch.relaunchWarning.title')}</p>
          <p className="opacity-80">{t('launch.relaunchWarning.description')}</p>
        </div>
      </div>
    </div>
  );
};
