import { isOrdinaryTeamTab } from '@renderer/types/tabs';
import { getProjectWorkspacePathKey } from '@renderer/utils/pathNormalize';

import { getWorktreeNavigationState } from '../utils/stateResetHelpers';

import type { AppState } from '../types';
import type { Tab } from '@renderer/types/tabs';

type SetState = (state: Partial<AppState>) => void;
type GetState = () => AppState;

export function selectProjectForPath(set: SetState, get: GetState, path: string): boolean {
  const state = get();
  const normalizedPath = getProjectWorkspacePathKey(path);
  const project = (state.projects ?? []).find(
    (item) => getProjectWorkspacePathKey(item.path) === normalizedPath
  );
  if (project) {
    if (state.selectedProjectId !== project.id) state.selectProject(project.id);
    return true;
  }

  for (const group of state.repositoryGroups ?? []) {
    const worktree = group.worktrees.find(
      (item) => getProjectWorkspacePathKey(item.path) === normalizedPath
    );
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

export function syncActiveTeamTab(tab: Tab, set: SetState, get: GetState): void {
  const { teamName, teamProjectPath } = tab;
  if (!teamName || (!isOrdinaryTeamTab(tab) && tab.type !== 'graph')) return;
  if (teamProjectPath) {
    const resolved = selectProjectForPath(set, get, teamProjectPath);
    set({
      teamTabProjectNavigationIntent: resolved ? null : { teamName, projectPath: teamProjectPath },
    });
    return;
  }
  const state = get();
  if (state.selectedTeamName !== teamName) {
    void state.selectTeam(teamName);
    return;
  }
  const path = state.selectedTeamData?.config.projectPath;
  if (path) selectProjectForPath(set, get, path);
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
      const scopedPath = summary && summary.projectContextMode !== 'per_project' ? undefined : path;
      const selectedName =
        state.selectedTeamName === teamName ? state.selectedTeamData?.config.name : undefined;
      const label = summary?.displayName || selectedName || teamName;
      const existing = state
        .getAllPaneTabs()
        .find(
          (tab) =>
            isOrdinaryTeamTab(tab) &&
            tab.teamName === teamName &&
            (tab.teamProjectPath && getProjectWorkspacePathKey(tab.teamProjectPath)) ===
              (scopedPath && getProjectWorkspacePathKey(scopedPath))
        );
      if (existing) {
        state.setActiveTab(existing.id);
        if (existing.label !== label) state.updateTabLabel(existing.id, label);
      } else {
        state.openTab({
          type: 'team',
          label,
          teamName,
          ...(scopedPath ? { teamProjectPath: scopedPath } : {}),
        });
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
