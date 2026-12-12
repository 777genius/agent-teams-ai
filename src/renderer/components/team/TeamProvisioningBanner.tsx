import { memo } from 'react';

import { TeamPlanLimitBanner } from './TeamPlanLimitBanner';
import { TeamProvisioningPanel } from './TeamProvisioningPanel';

interface TeamProvisioningBannerProps {
  teamName: string;
}

/** Team-level runtime notices: launch progress and deduplicated plan-limit callouts. */
export const TeamProvisioningBanner = memo(function TeamProvisioningBanner({
  teamName,
}: TeamProvisioningBannerProps): React.JSX.Element | null {
  return (
    <>
      <TeamProvisioningPanel teamName={teamName} surface="flat" dismissible className="mb-3" />
      <TeamPlanLimitBanner teamName={teamName} />
    </>
  );
});
