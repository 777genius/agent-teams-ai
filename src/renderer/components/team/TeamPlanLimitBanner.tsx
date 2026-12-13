import { memo } from 'react';

import { GetTokPlanLimitBanner } from '@features/gateway-provider/renderer';
import { useStore } from '@renderer/store';
import { selectTeamMemberSnapshotsForName } from '@renderer/store/slices/teamSlice';

interface TeamPlanLimitBannerProps {
  teamName: string;
}

/** App-shell adapter: feeds the team's member advisories into the GetTok plan-limit notice. */
export const TeamPlanLimitBanner = memo(function TeamPlanLimitBanner({
  teamName,
}: TeamPlanLimitBannerProps): React.JSX.Element | null {
  const members = useStore((state) => selectTeamMemberSnapshotsForName(state, teamName));
  if (!members.some((member) => member.runtimeAdvisory?.planLimit)) {
    return null;
  }
  return <GetTokPlanLimitBanner members={members} />;
});
