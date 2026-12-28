import { api } from '@renderer/api';

import { captureSessionRequestGuard, supersedeSessionRequests } from './sessionRequestScope';

import type { AppState } from '../types';

type SetState = (state: Partial<AppState>) => void;
type GetState = () => AppState;

export function createInitialSessionLoadAction(set: SetState, get: GetState) {
  return async (projectId: string): Promise<void> => {
    supersedeSessionRequests(get);
    const isCurrent = captureSessionRequestGuard(get);
    const { connectionMode } = get();
    set({
      sessionsLoading: true,
      sessionsLoadingMore: false,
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
