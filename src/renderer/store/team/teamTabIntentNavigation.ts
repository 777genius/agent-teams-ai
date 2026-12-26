import { isOrdinaryTeamTab } from '@renderer/types/tabs';
import { getProjectWorkspacePathKey } from '@renderer/utils/pathNormalize';

import type { AppState } from '../types';
import type { TabInput } from '@renderer/types/tabs';

export function teamNavigationIntentAfterTabActivation(
  state: AppState,
  tab: TabInput
): Partial<AppState> {
  const intent = state.teamTabProjectNavigationIntent;
  const matchingSharedTeam =
    intent &&
    !tab.teamProjectPath &&
    isOrdinaryTeamTab(tab) &&
    tab.teamName === intent.teamName &&
    state.teamByName[intent.teamName]?.projectContextMode !== 'per_project';
  if (
    intent &&
    !matchingSharedTeam &&
    (tab.teamName !== intent.teamName ||
      !tab.teamProjectPath ||
      getProjectWorkspacePathKey(tab.teamProjectPath) !==
        getProjectWorkspacePathKey(intent.projectPath))
  ) {
    return { teamTabProjectNavigationIntent: null };
  }
  return {};
}
