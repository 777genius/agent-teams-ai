import { isOrdinaryTeamTab } from '@renderer/types/tabs';

import type { Tab } from '@renderer/types/tabs';

/**
 * A launch that moved a team to a new Host identity opens that team's tab. The tab under the old name
 * is the same team, so it is closed instead of leaving two tabs. Returns the tab id to close, if any.
 */
export function findSupersededTeamTab(
  tabs: readonly Tab[],
  oldTeamName: string,
  newTeamName: string
): string | undefined {
  if (oldTeamName === newTeamName) return undefined;
  const ordinary = tabs.filter(isOrdinaryTeamTab);
  if (!ordinary.some((tab) => tab.teamName === newTeamName)) return undefined;
  return ordinary.find((tab) => tab.teamName === oldTeamName)?.id;
}
