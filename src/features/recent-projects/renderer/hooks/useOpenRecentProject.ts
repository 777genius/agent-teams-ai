import { useCallback } from 'react';

import { openProjectOverview } from '@features/project-workspace/renderer';
import {
  type DashboardRecentProject,
  type DashboardRecentProjectOpenTarget,
} from '@features/recent-projects/contracts';
import { api } from '@renderer/api';
import { useStore } from '@renderer/store';
import { getWorktreeNavigationState } from '@renderer/store/utils/stateResetHelpers';
import { getBaseName } from '@renderer/utils/pathUtils';
import { isEphemeralProjectPath } from '@shared/utils/ephemeralProjectPath';
import { createLogger } from '@shared/utils/logger';
import { useShallow } from 'zustand/react/shallow';

import {
  buildSyntheticRepositoryGroup,
  encodeProjectPathForNavigation,
  findMatchingWorktree,
  type WorktreeMatch,
} from '../utils/navigation';
import { recordRecentProjectOpenPaths } from '../utils/recentProjectOpenHistory';

import type { ProjectOverviewTarget } from '@renderer/types/tabs';

const logger = createLogger('Feature:RecentProjects:open');

export function useOpenRecentProject(): {
  openRecentProject: (project: DashboardRecentProject) => Promise<void>;
  openProjectPath: (projectPath: string) => Promise<void>;
  selectProjectFolder: () => Promise<void>;
} {
  const { repositoryGroups, fetchRepositoryGroups } = useStore(
    useShallow((state) => ({
      repositoryGroups: state.repositoryGroups,
      fetchRepositoryGroups: state.fetchRepositoryGroups,
    }))
  );

  const navigateToMatch = useCallback(
    (match: WorktreeMatch, project: ProjectOverviewTarget): void => {
      useStore.setState(getWorktreeNavigationState(match.repoId, match.worktreeId));
      void useStore.getState().fetchSessionsInitial(match.worktreeId);
      openProjectOverview(project);
    },
    []
  );

  const openSyntheticPath = useCallback(
    async (path: string, project: ProjectOverviewTarget): Promise<void> => {
      const candidatePaths = [path, ...project.associatedPaths];
      const selectableCandidatePaths = candidatePaths.filter(
        (candidatePath) => !isEphemeralProjectPath(candidatePath)
      );

      if (selectableCandidatePaths.length === 0) {
        logger.warn('Skipped ephemeral recent project path', { path });
        return;
      }

      const initialMatch = findMatchingWorktree(repositoryGroups, selectableCandidatePaths);
      if (initialMatch) {
        navigateToMatch(initialMatch, project);
        return;
      }

      await fetchRepositoryGroups();
      const refreshedGroups = useStore.getState().repositoryGroups;
      const refreshedMatch = findMatchingWorktree(refreshedGroups, selectableCandidatePaths);
      if (refreshedMatch) {
        navigateToMatch(refreshedMatch, project);
        return;
      }

      if (isEphemeralProjectPath(path)) {
        logger.warn('Skipped adding ephemeral recent project path', { path });
        return;
      }

      await api.config.addCustomProjectPath(path);

      useStore.setState((state) => ({
        repositoryGroups: [buildSyntheticRepositoryGroup(path), ...state.repositoryGroups],
      }));

      const encodedId = encodeProjectPathForNavigation(path);
      navigateToMatch({ repoId: encodedId, worktreeId: encodedId }, project);
    },
    [fetchRepositoryGroups, navigateToMatch, repositoryGroups]
  );

  const openTarget = useCallback(
    async (
      target: DashboardRecentProjectOpenTarget,
      project: ProjectOverviewTarget
    ): Promise<void> => {
      if (target.type === 'existing-worktree') {
        navigateToMatch(
          {
            repoId: target.repositoryId,
            worktreeId: target.worktreeId,
          },
          project
        );
        return;
      }

      await openSyntheticPath(target.path, project);
    },
    [navigateToMatch, openSyntheticPath]
  );

  const openRecentProject = useCallback(
    async (project: DashboardRecentProject): Promise<void> => {
      if (project.filesystemState === 'deleted') {
        logger.warn('Skipped deleted recent project path', { path: project.primaryPath });
        return;
      }

      try {
        await openTarget(project.openTarget, {
          name: project.name,
          primaryPath: project.primaryPath,
          associatedPaths: project.associatedPaths,
          branch: project.primaryBranch,
        });
        recordRecentProjectOpenPaths([project.primaryPath, ...project.associatedPaths]);
      } catch (error) {
        logger.error('Failed to open recent project', error);
      }
    },
    [openTarget]
  );

  const openProjectPath = useCallback(async (projectPath: string): Promise<void> => {
    try {
      await api.openPath(projectPath, projectPath);
    } catch (error) {
      logger.error('Failed to open project path', error);
    }
  }, []);

  const selectProjectFolder = useCallback(async (): Promise<void> => {
    try {
      const selectedPaths = await api.config.selectFolders();
      const selectedPath = selectedPaths[0];
      if (!selectedPath) {
        return;
      }

      await openSyntheticPath(selectedPath, {
        name: getBaseName(selectedPath) || selectedPath,
        primaryPath: selectedPath,
        associatedPaths: [selectedPath],
      });
      recordRecentProjectOpenPaths([selectedPath]);
    } catch (error) {
      logger.error('Failed to select project folder', error);
    }
  }, [openSyntheticPath]);

  return { openRecentProject, openProjectPath, selectProjectFolder };
}
