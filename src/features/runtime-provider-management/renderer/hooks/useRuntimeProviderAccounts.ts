import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { api } from '@renderer/api';
import {
  captureContextScopedRequestEpoch,
  subscribeContextScopedRequestEpoch,
} from '@renderer/store/utils/contextScopedRequestEpoch';

import type {
  RuntimeProviderAccountChoiceDto,
  RuntimeProviderManagementViewDto,
} from '../../contracts';

interface AccountSnapshot {
  scope: string;
  choices: readonly RuntimeProviderAccountChoiceDto[];
  selectedToken?: string;
  selectionRequired?: boolean;
  error: string | null;
  view?: RuntimeProviderManagementViewDto;
  requestToken?: string;
}

/** Account selection lives only as long as the original project and connection context. */
export function useRuntimeProviderAccounts(input: {
  enabled: boolean;
  projectPath?: string | null;
  refreshKey?: unknown;
}) {
  const contextEpoch = useSyncExternalStore(
    subscribeContextScopedRequestEpoch,
    captureContextScopedRequestEpoch,
    captureContextScopedRequestEpoch
  );
  const projectPath = input.projectPath?.trim() || null;
  const scope = JSON.stringify([input.enabled, projectPath, contextEpoch]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const [snapshot, setSnapshot] = useState<AccountSnapshot | null>(null);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(input.enabled);
  const refresh = useCallback(() => {
    setSnapshot((current) => (current ? { ...current, error: null } : current));
    setRevision((value) => value + 1);
  }, [scope]);
  const selectedToken = snapshot?.scope === scope ? snapshot.selectedToken : undefined;
  useEffect(() => {
    if (!input.enabled) {
      setSnapshot(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void Promise.resolve()
      .then(() =>
        api.runtimeProviderManagement.loadView({
          runtimeId: 'opencode',
          projectPath,
          ...(selectedToken ? { connectionContextToken: selectedToken } : {}),
        })
      )
      .then((response) => {
        if (cancelled || currentScope.current !== scope) return;
        setSnapshot((previous) => {
          const choices =
            response.view?.accountChoices ?? (previous?.scope === scope ? previous.choices : []);
          const available = choices.filter((choice) => !choice.unavailable);
          const selected =
            previous?.scope === scope
              ? available.find((choice) => choice.connectionContextToken === previous.selectedToken)
              : undefined;
          const connected = available.filter((choice) => choice.connected);
          const automatic =
            connected.length === 1
              ? connected[0]
              : available.length === 1
                ? available[0]
                : (connected.length ? connected : available).find((choice) => choice.preferred);
          // The account choice is not shown, so a vanished account falls back to Main's default
          // account. Only a real ambiguity without such a default still requires a selection.
          const selectionRequired =
            previous?.scope === scope &&
            !automatic &&
            (previous.selectionRequired ||
              (!response.error &&
                Boolean(previous.selectedToken) &&
                !available.some(
                  (choice) => choice.connectionContextToken === previous.selectedToken
                )));
          return {
            scope,
            choices,
            view: response.view,
            requestToken: selectedToken,
            selectionRequired,
            selectedToken: response.error
              ? selectedToken
              : selectionRequired
                ? undefined
                : (selected?.connectionContextToken ?? automatic?.connectionContextToken),
            error: response.error?.message ?? null,
          };
        });
      })
      .catch((error: unknown) => {
        if (!cancelled && currentScope.current === scope)
          setSnapshot((previous) => ({
            scope,
            choices: previous?.scope === scope ? previous.choices : [],
            selectionRequired: previous?.scope === scope ? previous.selectionRequired : undefined,
            selectedToken,
            requestToken: selectedToken,
            error: error instanceof Error ? error.message : 'Failed to load OpenCode accounts.',
          }));
      })
      .finally(() => {
        if (!cancelled && currentScope.current === scope) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [input.enabled, input.refreshKey, projectPath, revision, scope, selectedToken]);
  const current = snapshot?.scope === scope ? snapshot : null;
  const choices = current?.choices ?? [];
  const select = useCallback(
    (token: string) => {
      setSnapshot((previous) =>
        previous?.scope === scope &&
        previous.choices.some(
          (choice) => choice.connectionContextToken === token && !choice.unavailable
        )
          ? { ...previous, selectedToken: token, selectionRequired: false }
          : previous
      );
    },
    [scope]
  );
  return {
    choices,
    connectionContextToken: current?.selectedToken,
    view: current?.requestToken === current?.selectedToken ? current?.view : undefined,
    loading:
      input.enabled && (!current || loading || current.requestToken !== current.selectedToken),
    error: current?.error ?? null,
    requiresSelection:
      input.enabled &&
      !current?.selectedToken &&
      (Boolean(current?.selectionRequired) ||
        choices.length > 1 ||
        (choices.length > 0 && choices.every((choice) => choice.unavailable))),
    select,
    refresh,
  };
}
