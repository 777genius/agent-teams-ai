import { type JSX, useEffect, useMemo, useRef, useState } from 'react';

import { isRecognizedOpenCodeRuntimeVersion } from '@features/opencode-compatibility';
import {
  loadProjectPathProjects,
  type ProjectPathProject,
} from '@renderer/components/team/dialogs/projectPathProjects';
import { useStore } from '@renderer/store';
import { useShallow } from 'zustand/react/shallow';

import {
  getOpenCodeGeneration,
  inferOpenCodeProviderAuthMethod,
  isCapturedOpenCodeV1Runtime,
  isOpenCodeProviderConnectionBlocked,
} from '../core/domain';

import { maskRuntimeProviderStateForScope } from './hooks/maskRuntimeProviderStateForScope';
import { RuntimeProviderAccountContext } from './hooks/runtimeProviderAccountContext';
import { useAccountOpenCodeRuntimeStatus } from './hooks/useAccountOpenCodeRuntimeStatus';
import { useRuntimeProviderAccounts } from './hooks/useRuntimeProviderAccounts';
import {
  type RuntimeProviderChangeKind,
  useRuntimeProviderManagement,
} from './hooks/useRuntimeProviderManagement';
import { OpenCodeProviderCompatibilityScope } from './ui/OpenCodeProviderCompatibilityStatus';
import { RuntimeProviderAccountSelectionNotice } from './ui/RuntimeProviderAccountSelect';
import { RuntimeProviderManagementPanelView } from './ui/RuntimeProviderManagementPanelView';
import { resolveRuntimeProviderProjectContext } from './ui/runtimeProviderProjectContext';

import type { RuntimeProviderManagementRuntimeId } from '@features/runtime-provider-management/contracts';

interface RuntimeProviderManagementPanelProps {
  readonly runtimeId: RuntimeProviderManagementRuntimeId;
  readonly open: boolean;
  readonly projectPath?: string | null;
  readonly initialProviderId?: string | null;
  readonly initialProviderAction?: 'connect' | 'reconnect' | 'select' | null;
  readonly disabled?: boolean;
  readonly onProviderChanged?: (
    changeKind: RuntimeProviderChangeKind
  ) => Promise<boolean | void> | boolean | void;
  readonly onBlockingOperationChange?: (blocking: boolean) => void;
}

export const RuntimeProviderManagementPanel = ({
  runtimeId,
  open,
  projectPath = null,
  initialProviderId = null,
  initialProviderAction = null,
  disabled = false,
  onProviderChanged,
  onBlockingOperationChange,
}: RuntimeProviderManagementPanelProps): JSX.Element => {
  const repositoryGroups = useStore(useShallow((state) => state.repositoryGroups));
  const storedOpenCodeStatus = useStore((state) => state.openCodeRuntimeStatus);
  const fetchOpenCodeRuntimeStatus = useStore((state) => state.fetchOpenCodeRuntimeStatus);
  const invalidateOpenCodeRuntimeStatus = useStore(
    (state) => state.invalidateOpenCodeRuntimeStatus
  );
  const initialProjectPath = useMemo(() => projectPath?.trim() || null, [projectPath]);
  const [activeProjectPath, setActiveProjectPath] = useState<string | null>(initialProjectPath);
  const [projectContextProjects, setProjectContextProjects] = useState<ProjectPathProject[]>([]);
  const [projectContextLoading, setProjectContextLoading] = useState(false);
  const [projectContextError, setProjectContextError] = useState<string | null>(null);
  const projectContextRequestKey = activeProjectPath ?? initialProjectPath ?? '';
  const [resolvedProjectContext, setResolvedProjectContext] = useState<{
    readonly requestKey: string;
    readonly initialProjectPath: string | null;
    readonly repositoryGroups: typeof repositoryGroups;
  } | null>(null);
  const backgroundHydrationKeyRef = useRef<string | null>(null);
  const searchInitialProviderDirectly =
    initialProviderId === 'openrouter' || initialProviderId === 'vercel';
  const projectContextResolved =
    resolvedProjectContext?.requestKey === projectContextRequestKey &&
    resolvedProjectContext.initialProjectPath === initialProjectPath &&
    resolvedProjectContext.repositoryGroups === repositoryGroups;
  // A global directory read has no project credentials and must not wait for discovery.
  const providerContextReady =
    projectContextResolved || (activeProjectPath === null && initialProjectPath === null);
  const effectiveProjectPath = useMemo(
    () =>
      projectContextResolved
        ? resolveRuntimeProviderProjectContext(activeProjectPath, projectContextProjects).path
        : null,
    [activeProjectPath, projectContextProjects, projectContextResolved]
  );

  useEffect(() => {
    if (!open) return;
    setActiveProjectPath(initialProjectPath);
  }, [initialProjectPath, open]);

  useEffect(() => {
    if (!open) {
      setResolvedProjectContext(null);
      return;
    }
    let cancelled = false;
    setResolvedProjectContext(null);
    setProjectContextLoading(true);
    setProjectContextError(null);
    void loadProjectPathProjects({
      defaultProjectPath: activeProjectPath ?? initialProjectPath,
      repositoryGroups,
    })
      .then((projects) => {
        if (cancelled) return;
        setProjectContextProjects(projects);
      })
      .catch((error) => {
        if (cancelled) return;
        setProjectContextProjects([]);
        setProjectContextError(
          error instanceof Error ? error.message : 'Failed to load project contexts'
        );
      })
      .finally(() => {
        if (!cancelled) {
          setResolvedProjectContext({
            requestKey: projectContextRequestKey,
            initialProjectPath,
            repositoryGroups,
          });
          setProjectContextLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeProjectPath, initialProjectPath, open, projectContextRequestKey, repositoryGroups]);

  const accounts = useRuntimeProviderAccounts({
    enabled: runtimeId === 'opencode' && open && providerContextReady,
    projectPath: effectiveProjectPath,
  });
  const accountRuntime = useAccountOpenCodeRuntimeStatus({
    projectPath: effectiveProjectPath,
    connectionContextToken: accounts.connectionContextToken,
    enabled: open && runtimeId === 'opencode',
  });
  const nativeOpenCodeStatus = accountRuntime.scoped ? accountRuntime.status : storedOpenCodeStatus;
  const runtimeRevision =
    nativeOpenCodeStatus?.state === 'ready' && nativeOpenCodeStatus.installed
      ? JSON.stringify([
          'ready',
          nativeOpenCodeStatus.version ?? null,
          nativeOpenCodeStatus.binaryPath ?? null,
          ...(nativeOpenCodeStatus.sourceRevision ? [nativeOpenCodeStatus.sourceRevision] : []),
          ...(nativeOpenCodeStatus.nativeGeneration ? [nativeOpenCodeStatus.nativeGeneration] : []),
        ])
      : nativeOpenCodeStatus &&
          !nativeOpenCodeStatus.installed &&
          nativeOpenCodeStatus.state !== 'checking' &&
          nativeOpenCodeStatus.state !== 'downloading' &&
          nativeOpenCodeStatus.state !== 'installing'
        ? 'unavailable'
        : null;
  const openCodeGeneration = isCapturedOpenCodeV1Runtime(nativeOpenCodeStatus)
    ? 'v1'
    : nativeOpenCodeStatus?.installed &&
        nativeOpenCodeStatus.version &&
        isRecognizedOpenCodeRuntimeVersion(nativeOpenCodeStatus.version)
      ? getOpenCodeGeneration(nativeOpenCodeStatus.version)
      : null;
  useEffect(() => {
    if (!open || accountRuntime.scoped) return;
    let active = true;
    // A replaced native binary must not reuse the previous generation's cached status.
    void invalidateOpenCodeRuntimeStatus('cache-only')
      .catch(() => undefined)
      .then(() => {
        if (active) return fetchOpenCodeRuntimeStatus();
      });
    return () => {
      active = false;
    };
  }, [fetchOpenCodeRuntimeStatus, invalidateOpenCodeRuntimeStatus, open, accountRuntime.scoped]);
  const accountReady =
    runtimeId !== 'opencode' ||
    (!accounts.loading &&
      !accounts.requiresSelection &&
      !accounts.error &&
      !accountRuntime.loading &&
      !accountRuntime.error);
  const managementScopeReady = providerContextReady && accountReady;
  const [state, actions] = useRuntimeProviderManagement({
    runtimeId,
    enabled: open && managementScopeReady,
    // Paint the curated summary immediately (no live OpenCode host), then fill
    // the complete catalog in the background. OpenRouter/Vercel deep-links skip
    // this because they search the live directory by provider id.
    directoryPageSize: initialProviderId ? 100 : 250,
    directorySummaryOnEnable: !searchInitialProviderDirectly,
    reuseCachedFullDirectory: !searchInitialProviderDirectly,
    runtimeRevision: accounts.connectionContextToken
      ? JSON.stringify([runtimeRevision, accounts.connectionContextToken])
      : runtimeRevision,
    connectionContextToken: accounts.connectionContextToken,
    loadViewOnEnable: false,
    // Keep only the requested Models view through both project and account resolution.
    // The management hook still clears every previous-scope value while disabled.
    preserveViewRequestOnDisable: open && !managementScopeReady,
    searchDirectoryOnQueryChange: searchInitialProviderDirectly,
    projectPath: effectiveProjectPath,
    initialProviderId,
    initialProviderAction:
      initialProviderId &&
      isOpenCodeProviderConnectionBlocked(initialProviderId, openCodeGeneration)
        ? null
        : initialProviderAction,
    onProviderChanged,
  });
  const activeAuthOption = state.setupForm?.authOptions?.find(
    (option) => option.id === state.selectedAuthOptionId
  );
  const activeSetupMethod = activeAuthOption?.method ?? state.setupForm?.method ?? null;
  const guardedActions = useMemo(() => {
    const blocked = (providerId: string, method?: string | null): boolean =>
      isOpenCodeProviderConnectionBlocked(providerId, openCodeGeneration, method);
    const authMethodsFor = (providerId: string): readonly string[] =>
      state.directoryEntries?.find((provider) => provider.providerId === providerId)?.authMethods ??
      [];
    const offeredMethodFor = (providerId: string): string | null =>
      inferOpenCodeProviderAuthMethod(authMethodsFor(providerId));
    const connectedMethodFor = (providerId: string): string | null =>
      state.providers?.find((provider) => provider.providerId === providerId)?.connectedAuthHint ??
      state.directoryEntries?.find((provider) => provider.providerId === providerId)
        ?.connectedAuthHint ??
      offeredMethodFor(providerId);
    return {
      ...actions,
      startConnect: (providerId: string): void => {
        if (!blocked(providerId, offeredMethodFor(providerId))) actions.startConnect(providerId);
      },
      startReconnect: (providerId: string): void => {
        if (!blocked(providerId, connectedMethodFor(providerId)))
          actions.startReconnect(providerId);
      },
      submitConnect: (providerId: string) =>
        blocked(providerId, activeSetupMethod)
          ? Promise.resolve(null)
          : actions.submitConnect(providerId),
      submitOAuthCode: (): Promise<void> =>
        state.activeFormProviderId && blocked(state.activeFormProviderId, 'oauth')
          ? Promise.resolve()
          : actions.submitOAuthCode(),
    };
  }, [
    actions,
    activeSetupMethod,
    openCodeGeneration,
    state.activeFormProviderId,
    state.directoryEntries,
    state.providers,
  ]);
  const blockingCredentialWrite = Boolean(
    state.savingProviderId && activeSetupMethod && activeSetupMethod !== 'oauth'
  );
  const hydrateDirectory = actions.hydrateDirectory;

  useEffect(() => {
    onBlockingOperationChange?.(blockingCredentialWrite);
    return () => onBlockingOperationChange?.(false);
  }, [blockingCredentialWrite, onBlockingOperationChange]);

  useEffect(() => {
    if (!open) {
      backgroundHydrationKeyRef.current = null;
      return;
    }
    if (
      searchInitialProviderDirectly ||
      !state.directoryLoaded ||
      !state.directorySummary ||
      state.directoryLoading ||
      state.directoryRefreshing ||
      state.directoryError
    ) {
      return;
    }
    const hydrationKey = `${effectiveProjectPath ?? ''}:${runtimeRevision ?? 'pending'}:full-catalog`;
    if (backgroundHydrationKeyRef.current === hydrationKey) {
      return;
    }
    const timeout = window.setTimeout(() => {
      backgroundHydrationKeyRef.current = hydrationKey;
      void hydrateDirectory().then((hydrated) => {
        if (!hydrated) {
          backgroundHydrationKeyRef.current = null;
        }
      });
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [
    effectiveProjectPath,
    runtimeRevision,
    hydrateDirectory,
    open,
    searchInitialProviderDirectly,
    state.directoryError,
    state.directoryLoaded,
    state.directoryLoading,
    state.directoryRefreshing,
    state.directorySummary,
  ]);

  const cancelConnectRef = useRef(actions.cancelConnect);
  useEffect(() => {
    cancelConnectRef.current = actions.cancelConnect;
  }, [actions.cancelConnect]);
  useEffect(
    () => () => {
      cancelConnectRef.current();
    },
    []
  );

  return (
    <OpenCodeProviderCompatibilityScope generation={openCodeGeneration}>
      <RuntimeProviderAccountSelectionNotice
        accounts={{
          ...accounts,
          loading: accounts.loading || accountRuntime.loading,
          error: accounts.error ?? accountRuntime.error,
          refresh: accountRuntime.error ? accountRuntime.refresh : accounts.refresh,
        }}
        disabled={disabled || blockingCredentialWrite}
      />
      <RuntimeProviderAccountContext.Provider value={accounts.connectionContextToken}>
        <RuntimeProviderManagementPanelView
          state={managementScopeReady ? state : maskRuntimeProviderStateForScope(state)}
          actions={guardedActions}
          disabled={disabled || !managementScopeReady}
          projectPath={effectiveProjectPath}
          projectContextProjects={projectContextProjects}
          projectContextLoading={projectContextLoading || !projectContextResolved}
          projectContextError={projectContextError}
          onProjectContextChange={setActiveProjectPath}
        />
      </RuntimeProviderAccountContext.Provider>
    </OpenCodeProviderCompatibilityScope>
  );
};
