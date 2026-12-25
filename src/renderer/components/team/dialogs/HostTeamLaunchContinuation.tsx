import { useId } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { Checkbox } from '@renderer/components/ui/checkbox';
import { Label } from '@renderer/components/ui/label';

import type { HostLaunchNotice, HostTeamLaunchPlan } from './useHostTeamResume';

interface HostTeamLaunchContinuationProps {
  plan: HostTeamLaunchPlan;
  notice: HostLaunchNotice | null;
  /** There is a previous conversation the user may leave behind. */
  continuable: boolean;
  startFresh: boolean;
  onStartFreshChange: (value: boolean) => void;
}

/** What Launch does with the previous conversation of a stopped Host team, and the one way to drop it. */
export const HostTeamLaunchContinuation = ({
  plan,
  notice,
  continuable,
  startFresh,
  onStartFreshChange,
}: HostTeamLaunchContinuationProps): React.JSX.Element | null => {
  const { t } = useAppTranslation('team');
  const id = useId();
  if (!notice && !continuable && plan !== 'resume') return null;
  return (
    <div className="space-y-1.5 text-xs text-[var(--color-text-muted)]">
      {plan === 'resume' ? <p role="status">{t('launch.hostResume.continuing')}</p> : null}
      {notice ? <p role="status">{t(notice)}</p> : null}
      {continuable ? (
        <div className="flex items-center gap-2">
          <Checkbox
            id={id}
            checked={startFresh}
            onCheckedChange={(value) => onStartFreshChange(value === true)}
          />
          <Label htmlFor={id} className="cursor-pointer text-xs font-normal text-text-secondary">
            {t('launch.hostResume.startFresh')}
          </Label>
        </div>
      ) : null}
    </div>
  );
};
