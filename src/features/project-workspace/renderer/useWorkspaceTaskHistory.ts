import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { api } from '@renderer/api';
import {
  captureContextScopedRequestEpoch,
  isContextScopedRequestEpochCurrent,
  subscribeContextScopedRequestEpoch,
} from '@renderer/store/utils/contextScopedRequestEpoch';

import type { GlobalTask } from '@shared/types';

interface TaskHistory {
  contextId: string;
  epoch: number;
  tasks: GlobalTask[] | null;
  error: string | null;
}

const EMPTY_TASKS: GlobalTask[] = [];

/** Keep complete history local to the workspace, separate from the bounded dashboard feed. */
export function useWorkspaceTaskHistory(
  contextId: string,
  isActive: boolean,
  globalTasks: readonly GlobalTask[]
) {
  const epoch = useSyncExternalStore(
    subscribeContextScopedRequestEpoch,
    captureContextScopedRequestEpoch
  );
  const [history, setHistory] = useState<TaskHistory | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [retry, setRetry] = useState(0);
  const refreshTasks = useCallback(() => setRetry((value) => value + 1), []);

  useEffect(() => {
    if (!isActive) return;
    let current = true;
    setRefreshing(true);
    const acceptsResult = () => current && isContextScopedRequestEpochCurrent(epoch);
    void api.teams
      .getAllTasks({ includeHistory: true })
      .then(
        (tasks) => {
          if (acceptsResult()) setHistory({ contextId, epoch, tasks, error: null });
        },
        () => {
          if (!acceptsResult()) return;
          setHistory((previous) => {
            // A failed background refresh must not hide already usable history.
            if (previous?.contextId === contextId && previous.epoch === epoch && previous.tasks) {
              return previous;
            }
            return { contextId, epoch, tasks: null, error: 'Failed to load task history' };
          });
        }
      )
      .finally(() => {
        if (acceptsResult()) setRefreshing(false);
      });
    return () => {
      current = false;
    };
  }, [contextId, epoch, isActive, globalTasks, retry]);

  const current = history?.contextId === contextId && history.epoch === epoch ? history : null;
  return {
    tasks: current?.tasks ?? EMPTY_TASKS,
    loading: !current || (current.tasks === null && refreshing),
    error: current?.error ?? null,
    refreshTasks,
  };
}
