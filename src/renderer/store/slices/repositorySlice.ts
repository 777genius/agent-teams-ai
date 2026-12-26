/**
 * Repository slice - manages repository grouping state (worktree support).
 */

import { api } from '@renderer/api';
import { normalizePath } from '@renderer/utils/pathNormalize';
import { createLogger } from '@shared/utils/logger';

import {
  captureContextScopedRequestEpoch,
  isContextScopedRequestEpochCurrent,
} from '../utils/contextScopedRequestEpoch';
import {
  captureProjectNavigationRevision,
  supersedeProjectNavigation,
} from '../utils/projectNavigationRevision';
import { getSessionResetState, getWorktreeNavigationState } from '../utils/stateResetHelpers';

import type { AppState } from '../types';
import type { RepositoryGroup } from '@renderer/types/data';
import type { StateCreator } from 'zustand';

const logger = createLogger('Store:repository');
const FETCH_REPOSITORY_GROUPS_TIMEOUT_MS = 30_000;

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<T>((_resolve, reject) => {
    timeoutId = setTimeout(
      () => reject(new Error(`${label} timed out after ${timeoutMs}ms`)),
      timeoutMs
    );
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

/**
 * Resolve the currently bound project to its filesystem path using the active
 * selection ids. Flat projects and grouped worktrees use different id spaces,
 * so a path is the stable key for re-binding across a view-mode toggle.
 */
function resolveSelectedProjectPath(state: AppState): string | null {
  const selectionId =
    state.selectedProjectId ?? state.selectedWorktreeId ?? state.activeProjectId ?? null;
  if (!selectionId) return null;
  const project = state.projects.find((candidate) => candidate.id === selectionId);
  if (project) return project.path;
  for (const group of state.repositoryGroups) {
    const worktree = group.worktrees.find((candidate) => candidate.id === selectionId);
    if (worktree) return worktree.path;
  }
  return null;
}

// =============================================================================
// Slice Interface
// =============================================================================

export interface RepositorySlice {
  // State
  repositoryGroups: RepositoryGroup[];
  selectedRepositoryId: string | null;
  selectedWorktreeId: string | null;
  repositoryGroupsLoading: boolean;
  repositoryGroupsInitialized: boolean;
  repositoryGroupsError: string | null;
  viewMode: 'flat' | 'grouped';

  // Actions
  fetchRepositoryGroups: () => Promise<void>;
  selectRepository: (repositoryId: string) => void;
  selectWorktree: (worktreeId: string) => void;
  setViewMode: (mode: 'flat' | 'grouped') => void;
}

// =============================================================================
// Slice Creator
// =============================================================================

export const createRepositorySlice: StateCreator<AppState, [], [], RepositorySlice> = (
  set,
  get
) => {
  let inFlight: Promise<void> | null = null;
  let viewModeRevision = 0;
  return {
    // Initial state
    repositoryGroups: [],
    selectedRepositoryId: null,
    selectedWorktreeId: null,
    repositoryGroupsLoading: false,
    repositoryGroupsInitialized: false,
    repositoryGroupsError: null,
    viewMode: 'grouped', // Default to grouped view

    // Fetch all repository groups (projects grouped by git repo)
    fetchRepositoryGroups: () => {
      // Join a running catalog read so callers wait for its committed selection data.
      if (get().repositoryGroupsLoading && inFlight) return inFlight;
      const request = (async () => {
        const requestContextId = get().activeContextId;
        const requestContextEpoch = captureContextScopedRequestEpoch();
        const startedAt = Date.now();
        set({ repositoryGroupsLoading: true, repositoryGroupsError: null });
        try {
          const groups = await withTimeout(
            api.getRepositoryGroups(),
            FETCH_REPOSITORY_GROUPS_TIMEOUT_MS,
            'get-repository-groups'
          );
          if (
            get().activeContextId !== requestContextId ||
            !isContextScopedRequestEpochCurrent(requestContextEpoch)
          ) {
            return;
          }
          // Already sorted by most recent session in the scanner
          set({
            repositoryGroups: groups,
            repositoryGroupsLoading: false,
            repositoryGroupsInitialized: true,
          });
          // A logical team tab opened against a cold catalog may be waiting to bind
          // its physical worktree; resolve it now that the grouped list is available.
          get().resolveTeamTabProjectNavigationIntent();
          const ms = Date.now() - startedAt;
          if (ms >= 2000) {
            logger.warn(`fetchRepositoryGroups slow ms=${ms} count=${groups.length}`);
          }
        } catch (error) {
          if (
            get().activeContextId !== requestContextId ||
            !isContextScopedRequestEpochCurrent(requestContextEpoch)
          ) {
            return;
          }
          const ms = Date.now() - startedAt;
          logger.warn(
            `fetchRepositoryGroups failed ms=${ms}: ${error instanceof Error ? error.message : String(error)}`
          );
          set({
            repositoryGroupsError:
              error instanceof Error ? error.message : 'Failed to fetch repository groups',
            repositoryGroupsLoading: false,
          });
        }
      })();
      inFlight = request;
      void request.finally(() => {
        if (inFlight === request) inFlight = null;
      });
      return request;
    },

    // Select a repository group and auto-select a worktree
    selectRepository: (repositoryId: string) => {
      const { repositoryGroups } = get();
      const repo = repositoryGroups.find((r) => r.id === repositoryId);

      if (!repo) {
        logger.warn('Repository not found:', repositoryId);
        return;
      }

      // Auto-select worktree:
      // 1. Prefer the "Default" worktree (isMainWorktree = true)
      // 2. Otherwise, select the first worktree (already sorted by most recent)
      const defaultWorktree = repo.worktrees.find((w) => w.isMainWorktree);
      const worktreeToSelect = defaultWorktree ?? repo.worktrees[0];
      viewModeRevision++;

      if (worktreeToSelect) {
        set({
          ...supersedeProjectNavigation(get),
          selectedRepositoryId: repositoryId,
          selectedWorktreeId: worktreeToSelect.id,
          selectedProjectId: worktreeToSelect.id,
          activeProjectId: worktreeToSelect.id,
          ...getSessionResetState(),
        });
        // Fetch sessions for this worktree
        void get().fetchSessionsInitial(worktreeToSelect.id);
      } else {
        // No worktrees available (shouldn't happen normally)
        set({
          ...supersedeProjectNavigation(get),
          selectedRepositoryId: repositoryId,
          selectedWorktreeId: null,
          ...getSessionResetState(),
        });
      }
    },

    // Select a worktree within a repository group
    selectWorktree: (worktreeId: string) => {
      viewModeRevision++;
      set({
        ...supersedeProjectNavigation(get),
        selectedWorktreeId: worktreeId,
        selectedProjectId: worktreeId,
        activeProjectId: worktreeId,
        ...getSessionResetState(),
      });

      // Fetch sessions for this worktree
      void get().fetchSessionsInitial(worktreeId);
    },

    // Toggle between flat and grouped view modes
    setViewMode: (mode: 'flat' | 'grouped') => {
      // Capture the currently bound project path before clearing the selection so
      // the toggle can re-bind the same project in the new mode instead of
      // silently dropping the context (the IDs differ between flat and grouped).
      const revision = ++viewModeRevision;
      const navigationRevision = captureProjectNavigationRevision(get);
      const requestContextEpoch = captureContextScopedRequestEpoch();
      const previousState = get();
      const previousProjectPath = resolveSelectedProjectPath(previousState);

      set({
        viewMode: mode,
        selectedRepositoryId: null,
        selectedWorktreeId: null,
        selectedProjectId: null,
        ...getSessionResetState(),
      });

      // A pending teamTabProjectNavigationIntent must survive the toggle; it is
      // not cleared above and is re-resolved once the new mode's catalog loads.
      const rebindAfterFetch = (): void => {
        const state = get();
        // Catalog resolution and explicit navigation take priority over restoration.
        if (
          revision !== viewModeRevision ||
          captureProjectNavigationRevision(get) !== navigationRevision ||
          state.viewMode !== mode ||
          state.activeContextId !== previousState.activeContextId ||
          !isContextScopedRequestEpochCurrent(requestContextEpoch) ||
          state.selectedProjectId !== null ||
          state.selectedWorktreeId !== null ||
          state.selectedRepositoryId !== null ||
          previousState.teamTabProjectNavigationIntent ||
          state.teamTabProjectNavigationIntent
        )
          return;
        if (previousProjectPath) {
          const normalizedPrevious = normalizePath(previousProjectPath);
          if (mode === 'grouped') {
            for (const group of state.repositoryGroups) {
              const worktree = group.worktrees.find(
                (candidate) => normalizePath(candidate.path) === normalizedPrevious
              );
              if (worktree) {
                set(getWorktreeNavigationState(group.id, worktree.id));
                void get().fetchSessionsInitial(worktree.id);
                break;
              }
            }
          } else {
            const project = state.projects.find(
              (candidate) => normalizePath(candidate.path) === normalizedPrevious
            );
            if (project) {
              state.selectProject(project.id);
            }
          }
        }
        get().resolveTeamTabProjectNavigationIntent();
      };

      // Fetch the appropriate data for the new mode, then re-bind the context.
      if (mode === 'grouped') {
        void get().fetchRepositoryGroups().then(rebindAfterFetch);
      } else {
        void get().fetchProjects().then(rebindAfterFetch);
      }
    },
  };
};
