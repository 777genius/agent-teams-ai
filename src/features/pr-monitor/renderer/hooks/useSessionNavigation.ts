import { useLayoutEffect, useMemo, useState } from 'react';

import { api, isElectronMode } from '@renderer/api';
import { useStore } from '@renderer/store';
import { captureContextScopedRequestEpoch } from '@renderer/store/utils/contextScopedRequestEpoch';

import { createSessionNavigation } from '../adapters/sessionNavigation';

import { capturePrMonitorAuthorityEpoch } from './authorityEpoch';

import type { RepositoryBoardSnapshot } from '@pr-monitor/core';

export function useSessionNavigation(
  board: RepositoryBoardSnapshot | null,
  contextId: string,
  projectId: string,
  enabled: boolean
) {
  const [error, setError] = useState<string | null>(null);
  const navigation = useMemo(() => {
    const controller = new AbortController();
    const contextEpoch = captureContextScopedRequestEpoch();
    const authorityEpoch = capturePrMonitorAuthorityEpoch();
    const current = (): boolean =>
      enabled &&
      isElectronMode() &&
      !controller.signal.aborted &&
      useStore.getState().activeContextId === contextId &&
      contextEpoch === captureContextScopedRequestEpoch() &&
      authorityEpoch === capturePrMonitorAuthorityEpoch();
    const actions = board
      ? createSessionNavigation(board, {
          current,
          authorize: async () => {
            const result = await api.prMonitor.describe({ contextId, projectId });
            return current() && result.ok && result.value.connected;
          },
          list: async (worktreeId) =>
            (await api.getSessionsPaginated(worktreeId, null, 4)).sessions,
          open: (worktreeId, sessionId) =>
            useStore.getState().navigateToSession(worktreeId, sessionId),
        })
      : null;
    return { actions, controller };
  }, [board, contextId, projectId, enabled]);
  useLayoutEffect(() => {
    setError(null);
    return () => navigation.controller.abort();
  }, [navigation]);
  const actions = navigation.actions;
  return {
    error,
    actions: actions
      ? {
          canOpen: actions.canOpen,
          open: (key: string): void => {
            setError(null);
            void actions
              .open(key)
              .then((opened) => {
                if (!opened && !navigation.controller.signal.aborted)
                  setError(
                    'This session is no longer available in this project. Refresh the board and try again.'
                  );
              })
              .catch(() => {
                if (!navigation.controller.signal.aborted)
                  setError('Could not open this session. Refresh the board and try again.');
              });
          },
        }
      : undefined,
  };
}
