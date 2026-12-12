import { memo } from 'react';

import { TeamPlanLimitBanner } from './TeamPlanLimitBanner';
import { TeamProvisioningPanel } from './TeamProvisioningPanel';

interface TeamProvisioningBannerProps {
  /** Team whose members run (the execution team for per-project views). */
  teamName: string;
  /** Per-project views track launch progress under the logical team name. */
  logicalTeamName?: string;
}

/** Team-level runtime notices: launch progress and deduplicated plan-limit callouts. */
export const TeamProvisioningBanner = memo(function TeamProvisioningBanner({
  teamName,
  logicalTeamName,
}: TeamProvisioningBannerProps): React.JSX.Element | null {
  return (
    <>
      <TeamProvisioningPanel
        teamName={logicalTeamName ?? teamName}
        surface="flat"
        dismissible
        className="mb-3"
      />
      <TeamPlanLimitBanner teamName={teamName} />
    </>
  );
});
