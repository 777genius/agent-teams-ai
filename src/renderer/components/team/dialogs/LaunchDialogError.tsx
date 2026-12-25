import { useAppTranslation } from '@features/localization/renderer';
import { Button } from '@renderer/components/ui/button';
import { useStore } from '@renderer/store';
import {
  describeMemberLaunchFailureReason,
  TEAM_LAUNCH_UNCONFIRMED_MESSAGE,
} from '@renderer/utils/memberLaunchFailureReasonText';
import { AlertTriangle } from 'lucide-react';

import { HOST_LAUNCH_PENDING } from './useHostTeamResume';

interface LaunchDialogErrorProps {
  error: string;
  teamName: string | undefined;
  cwd: string | undefined;
  onClose: () => void;
}

/** The launch error of the dialog; an unconfirmed start also offers the team page to check it. */
export const LaunchDialogError = ({
  error,
  teamName,
  cwd,
  onClose,
}: LaunchDialogErrorProps): React.JSX.Element => {
  const { t } = useAppTranslation('team');
  const openTeamTab = useStore((s) => s.openTeamTab);
  const unconfirmed =
    error === TEAM_LAUNCH_UNCONFIRMED_MESSAGE || error === t(HOST_LAUNCH_PENDING.starting);
  return (
    <div className="flex items-start gap-2 rounded border border-red-500/40 bg-red-500/10 p-2 text-xs text-red-300">
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
      <span className="flex-1">{describeMemberLaunchFailureReason(error, t)}</span>
      {unconfirmed && teamName ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            // A launch whose start is not confirmed may be running already.
            openTeamTab(teamName, cwd);
            onClose();
          }}
        >
          {t('launch.errors.openTeam')}
        </Button>
      ) : null}
    </div>
  );
};
