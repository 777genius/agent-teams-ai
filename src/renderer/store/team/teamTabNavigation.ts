import { isOrdinaryTeamTab } from '@renderer/types/tabs';
import { normalizePath } from '@renderer/utils/pathNormalize';

import { getWorktreeNavigationState } from '../utils/stateResetHelpers';

import type { AppState } from '../types';

type SetState = (state: Partial<AppState>) => void;
type GetState = () => AppState;

function selectProjectForPath(set: SetState, get: GetState, path: string): boolean {
  const state = get();
  const normalizedPath = normalizePath(path);
  const project = (state.projects ?? []).find(
    (item) => normalizePath(item.path) === normalizedPath
  );
  if (project) {
    if (state.selectedProjectId !== project.id) state.selectProject(project.id);
    return true;
  }

  for (const group of state.repositoryGroups ?? []) {
    const worktree = group.worktrees.find((item) => normalizePath(item.path) === normalizedPath);
    if (!worktree) continue;
    if (
      state.selectedRepositoryId !== group.id ||
      state.selectedWorktreeId !== worktree.id ||
      state.selectedProjectId !== worktree.id
    ) {
      set(getWorktreeNavigationState(group.id, worktree.id));
      void get().fetchSessionsInitial(worktree.id);
    }
    return true;
  }
  return false;
}

export function createTeamTabNavigationActions(
  set: SetState,
  get: GetState
): Pick<AppState, 'openTeamTab' | 'resolveTeamTabProjectNavigationIntent'> {
  return {
    openTeamTab: (teamName, projectPath) => {
      if (!teamName.trim()) return;

      const path = projectPath?.trim();
      if (path) {
        const resolved = selectProjectForPath(set, get, path);
        // Bind the view to the requested path while the sidebar catalog loads.
        set({ teamTabProjectNavigationIntent: resolved ? null : { teamName, projectPath: path } });
      }

      const state = get();
      const summary = state.teamByName[teamName];
      const selectedName =
        state.selectedTeamName === teamName ? state.selectedTeamData?.config.name : undefined;
      const label = summary?.displayName || selectedName || teamName;
      const existing = state
        .getAllPaneTabs()
        .find((tab) => isOrdinaryTeamTab(tab) && tab.teamName === teamName);
      if (existing) {
        state.setActiveTab(existing.id);
        if (existing.label !== label) state.updateTabLabel(existing.id, label);
      } else {
        state.openTab({ type: 'team', label, teamName });
      }
    },

    resolveTeamTabProjectNavigationIntent: () => {
      const intent = get().teamTabProjectNavigationIntent;
      if (intent && selectProjectForPath(set, get, intent.projectPath)) {
        set({ teamTabProjectNavigationIntent: null });
      }
    },
  };
}
