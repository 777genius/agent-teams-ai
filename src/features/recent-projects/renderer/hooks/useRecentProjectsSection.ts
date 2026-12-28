import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { countProjectsTasks, indexProjectTasks } from '@features/project-workspace/renderer';
import { type DashboardRecentProject } from '@features/recent-projects/contracts';
import { api, isElectronMode } from '@renderer/api';
import { useStore } from '@renderer/store';
import {
  getCurrentProvisioningProgressForTeam,
  isTeamProvisioningActive,
} from '@renderer/store/slices/teamSlice';
import {
  captureContextScopedRequestEpoch,
  isContextScopedRequestEpochCurrent,
} from '@renderer/store/utils/contextScopedRequestEpoch';
import { getReadyProgressExpiry } from '@renderer/utils/teamListStatus';
import { useShallow } from 'zustand/react/shallow';

import { browserRecentProjectsPreferencesRepository } from '../adapters/browserRecentProjectsPreferencesRepository';
import { buildActiveTeamsByProject } from '../utils/activeProjectTeams';
import {
  sortRecentProjectsByDisplayPriority,
  subscribeRecentProjectOpenHistory,
} from '../utils/recentProjectOpenHistory';
import {
  getRecentProjectsClientSnapshot,
  loadRecentProjectsWithClientCache,
} from '../utils/recentProjectsClientCache';
import { buildRecentProjectsSectionViewModel } from '../view-models/recentProjectsSectionViewModel';

import { useOpenRecentProject } from './useOpenRecentProject';

import type { RecentProjectCardModel } from '../view-models/recentProjectsSectionViewModel';

const INITIAL_RECENT_PROJECTS = 11;
const LOAD_MORE_STEP = 8;
const DEGRADED_RECENT_PROJECTS_FAST_RETRY_DELAY_MS = 30_000;
const DEGRADED_RECENT_PROJECTS_STEADY_RETRY_DELAY_MS = 120_000;
const DEGRADED_RECENT_PROJECTS_FAST_RETRY_LIMIT = 3;

function matchesSearch(project: DashboardRecentProject, query: string): boolean {
  if (!query) {
    return true;
  }

  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) {
    return true;
  }

  return (
    project.name.toLowerCase().includes(normalizedQuery) ||
    project.primaryPath.toLowerCase().includes(normalizedQuery) ||
    project.associatedPaths.some((projectPath) =>
      projectPath.toLowerCase().includes(normalizedQuery)
    ) ||
    project.primaryBranch?.toLowerCase().includes(normalizedQuery) === true
  );
}

export function useRecentProjectsSection(
  searchQuery: string,
  maxProjects = INITIAL_RECENT_PROJECTS
): {
  cards: RecentProjectCardModel[];
  showDeleted: boolean;
  setShowDeleted: (value: boolean) => void;
  loading: boolean;
  error: string | null;
  canLoadMore: boolean;
  isElectron: boolean;
  loadMore: () => void;
  reload: () => Promise<void>;
  openRecentProject: (project: DashboardRecentProject) => Promise<void>;
  openProjectPath: (projectPath: string) => Promise<void>;
  selectProjectFolder: () => Promise<void>;
} {
  const {
    globalTasks,
    globalTasksLoading,
    teams,
    activeContextId,
    provisioningRuns,
    currentProvisioningRunIdByTeam,
    provisioningSnapshotByTeam,
  } = useStore(
    useShallow((state) => ({
      globalTasks: state.globalTasks,
      globalTasksLoading: state.globalTasksLoading,
      teams: state.teams,
      activeContextId: state.activeContextId,
      provisioningRuns: state.provisioningRuns,
      currentProvisioningRunIdByTeam: state.currentProvisioningRunIdByTeam,
      provisioningSnapshotByTeam: state.provisioningSnapshotByTeam,
    }))
  );
  const initialSnapshot = useMemo(
    () => getRecentProjectsClientSnapshot(activeContextId),
    [activeContextId]
  );
  const { openRecentProject, openProjectPath, selectProjectFolder } = useOpenRecentProject();
  const [recentProjects, setRecentProjects] = useState<DashboardRecentProject[]>(
    initialSnapshot?.payload.projects ?? []
  );
  const [recentProjectsDegraded, setRecentProjectsDegraded] = useState(
    initialSnapshot?.payload.degraded ?? false
  );
  const [degradedRefreshCount, setDegradedRefreshCount] = useState(
    initialSnapshot?.payload.degraded ? 1 : 0
  );
  const [loading, setLoading] = useState(initialSnapshot == null);
  const [error, setError] = useState<string | null>(null);
  const [visibleProjects, setVisibleProjects] = useState(maxProjects);
  const [showDeleted, setShowDeletedState] = useState(() =>
    browserRecentProjectsPreferencesRepository.loadShowDeleted()
  );
  const [aliveTeams, setAliveTeams] = useState<string[]>([]);
  const [openHistoryVersion, setOpenHistoryVersion] = useState(0);
  const [readyExpiryVersion, setReadyExpiryVersion] = useState(0);
  const recentProjectsRef = useRef<DashboardRecentProject[]>(
    initialSnapshot?.payload.projects ?? []
  );
  const activeContextIdRef = useRef(activeContextId);
  activeContextIdRef.current = activeContextId;
  const provisioningState = useMemo(
    () => ({ currentProvisioningRunIdByTeam, provisioningRuns }),
    [currentProvisioningRunIdByTeam, provisioningRuns]
  );
  const provisioningTeamNames = useMemo(
    () =>
      Object.keys(currentProvisioningRunIdByTeam).filter((teamName) =>
        isTeamProvisioningActive(provisioningState, teamName)
      ),
    [currentProvisioningRunIdByTeam, provisioningState]
  );
  const provisioningTeamNamesKey = useMemo(
    () => [...provisioningTeamNames].sort().join('\u0000'),
    [provisioningTeamNames]
  );

  useEffect(() => {
    recentProjectsRef.current = recentProjects;
  }, [recentProjects]);

  const reload = useCallback(
    async (options?: { force?: boolean }): Promise<void> => {
      const requestContextId = activeContextId;
      const requestContextEpoch = captureContextScopedRequestEpoch();
      const hasVisibleProjects =
        recentProjectsRef.current.length > 0 ||
        getRecentProjectsClientSnapshot(requestContextId) != null;

      if (!hasVisibleProjects) {
        setLoading(true);
      }
      setError(null);
      try {
        const payload = await loadRecentProjectsWithClientCache(
          requestContextId,
          () => api.getDashboardRecentProjects(),
          options
        );
        if (
          activeContextIdRef.current !== requestContextId ||
          !isContextScopedRequestEpochCurrent(requestContextEpoch)
        ) {
          return;
        }
        setRecentProjects(payload.projects);
        setRecentProjectsDegraded(payload.degraded);
        setDegradedRefreshCount((current) => (payload.degraded ? current + 1 : 0));
      } catch (nextError) {
        if (
          activeContextIdRef.current !== requestContextId ||
          !isContextScopedRequestEpochCurrent(requestContextEpoch)
        ) {
          return;
        }
        setError(nextError instanceof Error ? nextError.message : 'Failed to load recent projects');
      } finally {
        if (
          activeContextIdRef.current === requestContextId &&
          isContextScopedRequestEpochCurrent(requestContextEpoch)
        ) {
          setLoading(false);
        }
      }
    },
    [activeContextId]
  );

  useEffect(() => {
    const snapshot = getRecentProjectsClientSnapshot(activeContextId);
    if (snapshot) {
      setRecentProjects(snapshot.payload.projects);
      setRecentProjectsDegraded(snapshot.payload.degraded);
      setDegradedRefreshCount(snapshot.payload.degraded ? 1 : 0);
      setLoading(false);
    } else {
      setRecentProjects([]);
      setRecentProjectsDegraded(false);
      setDegradedRefreshCount(0);
      setLoading(true);
    }

    if (snapshot && !snapshot.isStale) {
      return;
    }

    void reload({ force: snapshot != null });
  }, [activeContextId, reload]);

  useEffect(() => {
    if (!recentProjectsDegraded) {
      return;
    }

    const delayMs =
      degradedRefreshCount <= DEGRADED_RECENT_PROJECTS_FAST_RETRY_LIMIT
        ? DEGRADED_RECENT_PROJECTS_FAST_RETRY_DELAY_MS
        : DEGRADED_RECENT_PROJECTS_STEADY_RETRY_DELAY_MS;

    const timer = window.setTimeout(() => {
      void reload({ force: true });
    }, delayMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [degradedRefreshCount, recentProjectsDegraded, reload]);

  useEffect(() => {
    let cancelled = false;
    const requestContextId = activeContextId;
    const requestContextEpoch = captureContextScopedRequestEpoch();

    void api.teams
      .aliveList()
      .then((teamNames) => {
        if (
          !cancelled &&
          activeContextIdRef.current === requestContextId &&
          isContextScopedRequestEpochCurrent(requestContextEpoch)
        ) {
          setAliveTeams(teamNames);
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [activeContextId, provisioningTeamNamesKey, teams]);

  useEffect(() => {
    if (!searchQuery.trim()) {
      setVisibleProjects(maxProjects);
    }
  }, [maxProjects, searchQuery]);

  useEffect(
    () => subscribeRecentProjectOpenHistory(() => setOpenHistoryVersion((current) => current + 1)),
    []
  );

  const taskCountsByProject = useMemo(
    () => countProjectsTasks(indexProjectTasks(globalTasks, teams)),
    [globalTasks, teams]
  );

  useEffect(() => {
    const now = Date.now();
    const expiries = teams
      .map((team) => getReadyProgressExpiry(getCurrentProvisioningProgressForTeam(provisioningState, team.teamName)))
      .filter((expiry): expiry is number => expiry !== null && expiry > now);
    if (!expiries.length) return;
    const delay = Math.min(Math.min(...expiries) - now, 2_147_483_647);
    const timer = window.setTimeout(() => setReadyExpiryVersion((current) => current + 1), delay);
    return () => window.clearTimeout(timer);
  }, [teams, provisioningState, readyExpiryVersion]);

  const activeTeamsByProject = useMemo(() => {
    void readyExpiryVersion;
    return buildActiveTeamsByProject({
      teams,
      aliveTeamNames: aliveTeams,
      provisioningTeamNames,
      provisioningSnapshotByTeam,
      provisioningProgressForTeam: (name) =>
        getCurrentProvisioningProgressForTeam(provisioningState, name),
    });
  }, [aliveTeams, provisioningSnapshotByTeam, provisioningState, provisioningTeamNames, readyExpiryVersion, teams]);

  const decoratedCards = useMemo(() => {
    void openHistoryVersion;
    return buildRecentProjectsSectionViewModel({
      projects: sortRecentProjectsByDisplayPriority(recentProjects),
      taskCountsByProject,
      activeTeamsByProject,
      tasksLoading: globalTasksLoading,
    });
  }, [
    activeTeamsByProject,
    globalTasksLoading,
    openHistoryVersion,
    recentProjects,
    taskCountsByProject,
  ]);

  const filteredCards = useMemo(
    () =>
      decoratedCards.filter(
        (card) =>
          (showDeleted || card.filesystemState !== 'deleted') &&
          matchesSearch(card.project, searchQuery)
      ),
    [decoratedCards, searchQuery, showDeleted]
  );

  const cards = useMemo(() => {
    if (searchQuery.trim()) {
      return filteredCards;
    }

    return filteredCards.slice(0, visibleProjects);
  }, [filteredCards, searchQuery, visibleProjects]);

  return {
    cards,
    showDeleted,
    setShowDeleted: (value) => {
      setShowDeletedState(value);
      browserRecentProjectsPreferencesRepository.saveShowDeleted(value);
    },
    loading,
    error,
    canLoadMore: !searchQuery.trim() && filteredCards.length > visibleProjects,
    isElectron: isElectronMode(),
    loadMore: () => setVisibleProjects((current) => current + LOAD_MORE_STEP),
    reload,
    openRecentProject,
    openProjectPath,
    selectProjectFolder,
  };
}
