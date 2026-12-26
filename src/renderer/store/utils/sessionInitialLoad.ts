import { api } from '@renderer/api';

import {
  captureContextScopedRequestEpoch,
  isContextScopedRequestEpochCurrent,
} from './contextScopedRequestEpoch';

import type { AppState } from '../types';

type SetState = (state: Partial<AppState>) => void;
type GetState = () => AppState;

export function createInitialSessionLoadAction(set: SetState, get: GetState) {
  let latestRequest = 0;
  return async (projectId: string): Promise<void> => {
    const request = ++latestRequest;
    const { activeContextId, selectedProjectId, connectionMode } = get();
    const contextEpoch = captureContextScopedRequestEpoch();
    const isCurrent = () =>
      request === latestRequest &&
      get().activeContextId === activeContextId &&
      get().selectedProjectId === selectedProjectId &&
      isContextScopedRequestEpochCurrent(contextEpoch);
    set({
      sessionsLoading: true,
      sessionsError: null,
      sessions: [],
      sessionsCursor: null,
      sessionsHasMore: false,
      sessionsTotalCount: 0,
    });
    try {
      const result = await api.getSessionsPaginated(projectId, null, 20, {
        includeTotalCount: false,
        prefilterAll: false,
        metadataLevel: connectionMode === 'ssh' ? 'light' : 'deep',
      });
      if (!isCurrent()) return;
      set({
        sessions: result.sessions,
        sessionsCursor: result.nextCursor,
        sessionsHasMore: result.hasMore,
        sessionsTotalCount: result.totalCount,
        sessionsLoading: false,
      });
      void get().loadPinnedSessions();
      void get().loadHiddenSessions();
    } catch (error) {
      if (!isCurrent()) return;
      set({
        sessionsError: error instanceof Error ? error.message : 'Failed to fetch sessions',
        sessionsLoading: false,
      });
    }
  };
}
