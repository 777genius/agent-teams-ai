import { useStore } from '@renderer/store';
import { getProjectWorkspacePathKey } from '@renderer/utils/pathNormalize';
import { getBaseName } from '@renderer/utils/pathUtils';

import { uniqueProjectPaths } from './workspaceModel';

import type { ProjectOverviewTarget } from '@renderer/types/tabs';

export function openProjectOverview(project: ProjectOverviewTarget): void {
  const primaryPath = project.primaryPath.trim();
  if (!primaryPath) return;
  const key = getProjectWorkspacePathKey(primaryPath);
  const target = {
    ...project,
    primaryPath,
    associatedPaths: uniqueProjectPaths([primaryPath, ...project.associatedPaths]),
  };
  const state = useStore.getState();
  const existing = state
    .getAllPaneTabs()
    .find(
      (tab) =>
        tab.type === 'project-overview' &&
        tab.projectOverview &&
        getProjectWorkspacePathKey(tab.projectOverview.primaryPath) === key
    );
  if (existing) {
    state.updateProjectOverview(existing.id, target);
    state.setActiveTab(existing.id);
    return;
  }
  state.openTab({
    type: 'project-overview',
    label: project.name,
    projectOverview: target,
  });
}

export function openProjectOverviewForPath(path: string): void {
  const key = getProjectWorkspacePathKey(path);
  const state = useStore.getState();
  const existing = state
    .getAllPaneTabs()
    .find(
      (tab) =>
        tab.type === 'project-overview' &&
        tab.projectOverview?.associatedPaths.some(
          (projectPath) => getProjectWorkspacePathKey(projectPath) === key
        )
    );
  if (existing) state.setActiveTab(existing.id);
  else
    openProjectOverview({
      name: getBaseName(path) || path,
      primaryPath: path,
      associatedPaths: [path],
    });
}

export function openTeamProfile(teamName: string): void {
  const state = useStore.getState();
  const existing = state
    .getAllPaneTabs()
    .find((tab) => tab.type === 'team-profile' && tab.teamName === teamName);
  const label = state.teamByName[teamName]?.displayName ?? teamName;
  if (existing) {
    if (existing.label !== label) state.updateTabLabel(existing.id, label);
    state.setActiveTab(existing.id);
  } else {
    state.openTab({ type: 'team-profile', label, teamName });
  }
}
