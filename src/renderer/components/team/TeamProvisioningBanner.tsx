import { memo } from 'react';

import { TeamPlanLimitBanner } from './TeamPlanLimitBanner';
import { TeamProvisioningPanel } from './TeamProvisioningPanel';

interface TeamProvisioningBannerProps {
  /** Team whose members run (the execution team for per-project views). */
  teamName: string;
  /** Per-project views track launch progress under the logical team name. */
  logicalTeamName?: string;
  runtimeTeamName?: string;
}

/** Team-level runtime notices: launch progress and deduplicated plan-limit callouts. */
export const TeamProvisioningBanner = memo(function TeamProvisioningBanner({
  teamName,
  logicalTeamName,
  runtimeTeamName,
}: TeamProvisioningBannerProps): React.JSX.Element | null {
  return (
    <>
      <TeamProvisioningPanel
        teamName={logicalTeamName ?? teamName}
        runtimeTeamName={runtimeTeamName}
        surface="flat"
        dismissible
        className="mb-3"
      />
      <TeamPlanLimitBanner teamName={teamName} />
    </>
  );
});
