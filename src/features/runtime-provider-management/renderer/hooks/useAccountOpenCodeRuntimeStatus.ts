import { useCallback, useContext, useEffect, useRef, useSyncExternalStore } from 'react';

import { api } from '@renderer/api';
import {
  captureContextScopedRequestEpoch,
  subscribeContextScopedRequestEpoch,
} from '@renderer/store/utils/contextScopedRequestEpoch';

import { RuntimeProviderAccountContext } from './runtimeProviderAccountContext';

import type {
  OpenCodeRuntimeStatus,
  OpenCodeRuntimeStatusRequestOptions,
} from '@shared/types/cliInstaller';

// Share only an in-flight read for an exact account/project/context. Results stay hook-local.
const statusReads = new Map<
  string,
  { startedAt: number; promise: Promise<OpenCodeRuntimeStatus> }
>();
function readAccountStatus(scope: string, options: OpenCodeRuntimeStatusRequestOptions) {
  const current = statusReads.get(scope);
  if (current && Date.now() - current.startedAt < 30_000) return current.promise;
  const promise = Promise.resolve().then(() => api.openCodeRuntime.getStatus(options));
  if (statusReads.size < 64 || current) {
    statusReads.set(scope, { startedAt: Date.now(), promise });
    const clear = () => {
      if (statusReads.get(scope)?.promise === promise) statusReads.delete(scope);
    };
    void promise.then(clear, clear);
  }
  return promise;
}

interface AccountRuntimeSnapshot {
  scope: string;
  status: OpenCodeRuntimeStatus | null;
  loading: boolean;
  error: string | null;
}

const statusSnapshots = new Map<string, AccountRuntimeSnapshot>();
const statusListeners = new Map<string, Set<() => void>>();
function subscribeStatus(scope: string, listener: () => void): () => void {
  const listeners = statusListeners.get(scope) ?? new Set<() => void>();
  listeners.add(listener);
  statusListeners.set(scope, listeners);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) statusListeners.delete(scope);
  };
}
function getStatusSnapshot(scope: string): AccountRuntimeSnapshot | null {
  return statusSnapshots.get(scope) ?? null;
}
function publishStatus(scope: string, snapshot: AccountRuntimeSnapshot): void {
  statusSnapshots.delete(scope);
  statusSnapshots.set(scope, snapshot);
  while (statusSnapshots.size > 64) {
    const oldest = statusSnapshots.keys().next().value;
    if (oldest === undefined) break;
    statusSnapshots.delete(oldest);
    statusListeners.get(oldest)?.forEach((listener) => listener());
  }
  statusListeners.get(scope)?.forEach((listener) => listener());
}

/** A selected account never borrows or publishes the global installation snapshot. */
export function useAccountOpenCodeRuntimeStatus(input: {
  projectPath?: string | null;
  connectionContextToken?: string;
  enabled?: boolean;
}) {
  const inheritedToken = useContext(RuntimeProviderAccountContext);
  const connectionContextToken = input.connectionContextToken ?? inheritedToken;
  const scoped = Boolean(connectionContextToken);
  const enabled = scoped && input.enabled !== false;
  const projectPath = input.projectPath?.trim() || null;
  const contextEpoch = useSyncExternalStore(
    subscribeContextScopedRequestEpoch,
    captureContextScopedRequestEpoch,
    captureContextScopedRequestEpoch
  );
  const scope = JSON.stringify([enabled, connectionContextToken, projectPath, contextEpoch]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const sequence = useRef(0);
  const subscribe = useCallback(
    (listener: () => void) => subscribeStatus(scope, listener),
    [scope]
  );
  const getSnapshot = useCallback(() => getStatusSnapshot(scope), [scope]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const refresh = useCallback(async (): Promise<void> => {
    if (!enabled || !connectionContextToken || currentScope.current !== scope) return;
    const request = ++sequence.current;
    const current = () => currentScope.current === scope && sequence.current === request;
    const previous = getStatusSnapshot(scope);
    publishStatus(scope, {
      scope,
      status: previous?.status ?? null,
      loading: true,
      error: null,
    });
    try {
      const status = await readAccountStatus(scope, { projectPath, connectionContextToken });
      if (current())
        publishStatus(scope, { scope, status, loading: false, error: status.error ?? null });
    } catch (error) {
      if (current()) {
        const message =
          error instanceof Error ? error.message : 'Failed to check the selected OpenCode account.';
        publishStatus(scope, {
          scope,
          status: { installed: false, source: 'missing', state: 'failed', error: message },
          loading: false,
          error: message,
        });
      }
    }
  }, [connectionContextToken, enabled, projectPath, scope]);
  useEffect(() => {
    void refresh();
    return () => {
      sequence.current += 1;
    };
  }, [refresh]);
  const current = snapshot?.scope === scope ? snapshot : null;
  return {
    scoped,
    status: enabled ? (current?.status ?? null) : null,
    loading: enabled && (current?.loading ?? true),
    error: enabled ? (current?.error ?? null) : null,
    refresh,
  };
}
