import * as React from 'react';

import { useAppTranslation } from '@features/localization/renderer';

/** Default rotating hints for the message composer, followed by caller-provided extras. */
export function useComposerTips(extraTips: string[]): string[] {
  const { t } = useAppTranslation('common');
  return React.useMemo(
    () => [
      t('composerTips.mention'),
      t('composerTips.task'),
      t('composerTips.delegate'),
      ...extraTips,
    ],
    [extraTips, t]
  );
}
