import { useAppTranslation } from '@features/localization/renderer';

/** One short user-facing partial notice; raw gap reasons stay in the model and a hidden data attribute. */
export const PartialHistoryStatus = ({
  gaps,
  className = 'text-amber-500',
}: {
  gaps: readonly string[];
  className?: string;
}) => {
  const { t } = useAppTranslation('team');
  return (
    <p role="status" className={className} data-host-gaps={gaps.join('; ')}>
      {t('hostActivity.partial')}
    </p>
  );
};
