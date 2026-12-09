import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { api } from '@renderer/api';
import { PROVIDER_UI_TIMEOUT_MS } from '@shared/constants/runtimeLoading';

import {
  getRuntimeProviderConnectTimeoutMs as connectTimeoutMs,
  selectRuntimeProviderSetupAuthOptionId,
  supportsScopedDefaultModelInheritance,
} from '../../core/domain';
import { saveOpenCodeModelForNewTeams } from '../adapters/createTeamDefaultModelWriter';
import {
  projectBaseDefaultMutation,
  projectClearedDefaultMutation,
} from '../view-models/openCodeDefaultModelInheritance';
import { runtimeProviderDirectoryInteraction } from '../view-models/runtimeProviderDirectoryInteraction';

import { maskRuntimeProviderStateForScope } from './maskRuntimeProviderStateForScope';
import { refreshRuntimeProviderConnection } from './refreshRuntimeProviderConnection';
import * as connectionForm from './runtimeProviderConnectInput';
import * as connectionTelemetry from './runtimeProviderConnectionTelemetry';
import {
  canConnectCompletedProvider,
  canVerifyCompletedProvider,
  completedOriginalConnectionNotice,
  createProviderConnectionFormReset,
  createProviderCredentialPageActions,
  decodeCompletedProviderConnection,
  getProviderConnectErrorDiagnostics,
  presentCompletedConnection,
  providerConnectionScope,
} from './runtimeProviderConnectionUi';
import {
  commitDirectoryPageLoad,
  DEFAULT_DIRECTORY_FILTER,
  EMPTY_FULL_CATALOG_WARNING,
  getCachedDirectoryForInitialPaint,
  observeDirectoryRevision,
  readDirectoryToken,
  retireDirectoryRead,
  shouldKeepVisibleDirectoryRows,
} from './runtimeProviderDirectoryCatalogPolicy';
import {
  createOAuthOperationId,
  mergeModelPages,
  normalizeProjectContextPath,
  resolveEffectiveDefaultModel,
  withUiTimeout,
} from './runtimeProviderManagementInternals';
import {
  formatCredentialRemovedMessage,
  formatPostOperationRefreshWarning,
  formatProviderConnectCancellation,
  formatProviderConnectError,
  formatProviderConnectSuccess,
  presentDirectoryEntry,
  presentManagementView,
  presentOAuthProgress,
  presentProviderConnection,
  presentSetupForm,
  replaceDirectoryProvider,
  replaceProvider,
} from './runtimeProviderManagementPresentation';
import {
  applyModelTestResultToModels,
  applyModelTestResultToView,
  buildFailedModelTestResult,
  refreshAfterModelTest,
  startModelTest,
} from './runtimeProviderModelTestState';
import { refreshRuntimeProviderView } from './runtimeProviderViewRefresh';
import { useModelTestStop, withoutModelTestStart } from './useModelTestStop';
import { useRuntimeProviderProjectContext } from './useRuntimeProviderProjectContext';

import type { RuntimeProviderConnectionIntent } from '../../core/domain';
import type {
  RuntimeProviderCompletedConnection,
  RuntimeProviderConnectOutcome,
  RuntimeProviderManagementActions,
  RuntimeProviderManagementState,
  RuntimeProviderModelPickerMode,
  UseRuntimeProviderManagementOptions,
} from './runtimeProviderManagementTypes';
import type {
  RuntimeProviderConnectionDto,
  RuntimeProviderDefaultScopeDto,
  RuntimeProviderDirectoryEntryDto,
  RuntimeProviderDirectoryFilterDto,
  RuntimeProviderManagementErrorDiagnosticsDto,
  RuntimeProviderManagementViewDto,
  RuntimeProviderModelDto,
  RuntimeProviderModelTestResultDto,
  RuntimeProviderOAuthProgressDto,
  RuntimeProviderSetupFormDto,
} from '@features/runtime-provider-management/contracts';

const MODEL_PAGE_SIZE = 250;
const MODEL_SEARCH_DEBOUNCE_MS = 300;
const OAUTH_UI_TIMEOUT_MS = 18 * 60_000;
export function useRuntimeProviderManagement(
  options: UseRuntimeProviderManagementOptions
): [RuntimeProviderManagementState, RuntimeProviderManagementActions] {
  const { t } = useAppTranslation('settings');
  const onProviderChanged = options.onProviderChanged;
  const [view, setView] = useState<RuntimeProviderManagementViewDto | null>(null);
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(null);
  const [providerQuery, setProviderQuery] = useState('');
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const [directoryRefreshing, setDirectoryRefreshing] = useState(false);
  const [directoryError, setDirectoryError] = useState<string | null>(null);
  const [directoryErrorDiagnostics, setDirectoryErrorDiagnostics] =
    useState<RuntimeProviderManagementErrorDiagnosticsDto | null>(null);
  const [directoryEntries, setDirectoryEntries] = useState<
    readonly RuntimeProviderDirectoryEntryDto[]
  >([]);
  const [directoryTotalCount, setDirectoryTotalCount] = useState<number | null>(null);
  const [directoryNextCursor, setDirectoryNextCursor] = useState<string | null>(null);
  const [directoryQuery, setDirectoryQuery] = useState('');
  const [directoryLoaded, setDirectoryLoaded] = useState(false);
  const [directorySummary, setDirectorySummary] = useState(
    options.directorySummaryOnEnable === true
  );
  const [directorySelectedProviderId, setDirectorySelectedProviderId] = useState<string | null>(
    null
  );
  const [directorySupported, setDirectorySupported] = useState(true);
  const [activeFormProviderId, setActiveFormProviderId] = useState<string | null>(null);
  const [connectionIntent, setConnectionIntent] = useState<RuntimeProviderConnectionIntent | null>(
    null
  );
  const [setupForm, setSetupForm] = useState<RuntimeProviderSetupFormDto | null>(null);
  const [setupFormLoading, setSetupFormLoading] = useState(false);
  const [setupFormError, setSetupFormError] = useState<string | null>(null);
  const [setupFormErrorDiagnostics, setSetupFormErrorDiagnostics] =
    useState<RuntimeProviderManagementErrorDiagnosticsDto | null>(null);
  const [setupSubmitError, setSetupSubmitError] = useState<string | null>(null);
  const [setupSubmitErrorDiagnostics, setSetupSubmitErrorDiagnostics] =
    useState<RuntimeProviderManagementErrorDiagnosticsDto | null>(null);
  const [setupMetadata, setSetupMetadata] = useState<Record<string, string>>({});
  const [apiKeyValue, setApiKeyValue] = useState('');
  const [selectedAuthOptionId, setSelectedAuthOptionId] = useState<string | null>(null);
  const [oauthProgress, setOAuthProgress] = useState<RuntimeProviderOAuthProgressDto | null>(null);
  const [oauthCodeValue, setOAuthCodeValue] = useState('');
  const resetConnectionForm = useMemo(
    () =>
      createProviderConnectionFormReset({
        setActiveFormProviderId,
        setConnectionIntent,
        setApiKeyValue,
        setSelectedAuthOptionId,
        setOAuthProgress,
        setOAuthCodeValue,
        setSetupMetadata,
        setSetupForm,
        setSetupFormLoading,
        setSetupFormError,
        setSetupFormErrorDiagnostics,
        setSetupSubmitError,
        setSetupSubmitErrorDiagnostics,
      }),
    []
  );
  const [modelPickerProviderId, setModelPickerProviderId] = useState<string | null>(null);
  const [modelPickerMode, setModelPickerMode] = useState<RuntimeProviderModelPickerMode | null>(
    null
  );
  const [modelQuery, setModelQuery] = useState('');
  const [debouncedModelQuery, setDebouncedModelQuery] = useState('');
  const [models, setModels] = useState<readonly RuntimeProviderModelDto[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsLoadingMore, setModelsLoadingMore] = useState(false);
  const [modelsTotalCount, setModelsTotalCount] = useState<number | null>(null);
  const [modelsNextCursor, setModelsNextCursor] = useState<string | null>(null);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [modelsErrorDiagnostics, setModelsErrorDiagnostics] =
    useState<RuntimeProviderManagementErrorDiagnosticsDto | null>(null);
  const [selectedModelId, setSelectedModelId] = useState<string | null>(null);
  const [modelTestStartedAt, setModelTestStartedAt] = useState<Readonly<Record<string, number>>>(
    {}
  );
  const [testingModelIds, setTestingModelIds] = useState<readonly string[]>([]);
  const [savingDefaultModelId, setSavingDefaultModelId] = useState<string | null>(null);
  const [clearingProjectDefault, setClearingProjectDefault] = useState(false);
  const [modelResults, setModelResults] = useState<
    Record<string, RuntimeProviderModelTestResultDto>
  >({});
  const [loading, setLoading] = useState(false);
  const [savingProviderId, setSavingProviderId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorDiagnostics, setErrorDiagnostics] =
    useState<RuntimeProviderManagementErrorDiagnosticsDto | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [warningMessage, setWarningMessage] = useState<string | null>(null);
  const [completedConnection, setCompletedConnection] =
    useState<RuntimeProviderCompletedConnection | null>(null);
  const completedConnectionRef = useRef(completedConnection);
  const completedFrameRef = useRef(-1);
  completedConnectionRef.current = completedConnection;
  const updateCompletedConnection = useCallback(
    (value: RuntimeProviderCompletedConnection | null) => {
      if (value === null) completedFrameRef.current = -1;
      completedConnectionRef.current = value;
      setCompletedConnection(value);
    },
    []
  );
  const connectAttemptRef = useRef(0);
  const viewLoadRequestSeq = useRef(0);
  const viewRequestedRef = useRef(false);
  const directoryRequestSeq = useRef(0);
  const setupFormRequestSeq = useRef(0);
  const modelLoadRequestSeq = useRef(0);
  const modelProbeGenerationRef = useRef(0);
  const modelTestRequestSeqRef = useRef(0);
  const pendingModelStopsRef = useRef(new Map<string, Promise<boolean>>());
  const activeModelTestRequestGroupsRef = useRef(new Map<string, number>());
  const activeModelPickerProviderRef = useRef<string | null>(null);
  const appliedInitialProviderRef = useRef<string | null>(null);
  const activeOAuthOperationRef = useRef<string | null>(null);
  const activeOAuthAttemptRef = useRef(0);
  const defaultMutationInFlightRef = useRef(false);
  const activeOAuthPhaseRef = useRef<RuntimeProviderOAuthProgressDto['phase'] | null>(null);
  const cancelledOAuthOperationIdsRef = useRef(new Set<string>());
  const providerViewRef = useRef(view);
  const directoryEntriesRef = useRef(directoryEntries);
  providerViewRef.current = view;
  directoryEntriesRef.current = directoryEntries;
  const cancelActiveOAuthBestEffort = useCallback((): Promise<void> | null => {
    // Once a credential has been received, let the bounded backend verification
    // finish. Terminating here can leave a saved but unverified credential.
    if (activeOAuthPhaseRef.current === 'completing') {
      return null;
    }
    const operationId = activeOAuthOperationRef.current;
    activeOAuthOperationRef.current = null;
    activeOAuthPhaseRef.current = null;
    if (!operationId) {
      return null;
    }
    cancelledOAuthOperationIdsRef.current.add(operationId);
    const cancelOAuth = api.runtimeProviderManagement.cancelOAuth;
    if (!cancelOAuth) {
      return Promise.resolve();
    }
    return cancelOAuth({ operationId })
      .then(() => undefined)
      .catch(() => undefined);
  }, []);
  const currentProjectPath = normalizeProjectContextPath(options.projectPath);
  const [renderedProjectPath, setRenderedProjectPath] = useState(currentProjectPath);
  const [settledRuntimeRevision, setSettledRuntimeRevision] = useState(
    options.runtimeRevision ?? null
  );
  const [renderedRuntimeRevision, setRenderedRuntimeRevision] = useState(settledRuntimeRevision);
  if (options.runtimeRevision && options.runtimeRevision !== settledRuntimeRevision)
    setSettledRuntimeRevision(options.runtimeRevision);
  const currentRuntimeRevision = useRef(settledRuntimeRevision);
  currentRuntimeRevision.current = settledRuntimeRevision;
  const connectFrameKey = providerConnectionScope(
    options,
    currentProjectPath,
    settledRuntimeRevision
  );
  const connectFrameRef = useRef({ key: connectFrameKey, epoch: 0 });
  if (connectFrameRef.current.key !== connectFrameKey)
    connectFrameRef.current = { key: connectFrameKey, epoch: connectFrameRef.current.epoch + 1 };
  useEffect(() => {
    updateCompletedConnection(null);
    setWarningMessage(null);
    connectAttemptRef.current += 1;
  }, [
    options.enabled,
    options.connectionContextToken,
    options.connectionUiScope,
    updateCompletedConnection,
  ]);
  const cancelModelTestBestEffort = useCallback((): void => {
    const requestGroupIds = [...activeModelTestRequestGroupsRef.current.entries()];
    if (requestGroupIds.length === 0) return;
    activeModelTestRequestGroupsRef.current.clear();
    const cancelModelTest = api.runtimeProviderManagement.cancelModelTest;
    if (!cancelModelTest) return;
    for (const [group, token] of requestGroupIds) {
      void cancelModelTest({ requestGroupId: `${group}:${token}` }).catch(() => undefined);
    }
  }, []);
  const { getProjectContextSnapshot, isProjectContextCurrent } = useRuntimeProviderProjectContext(
    currentProjectPath,
    options.runtimeId,
    settledRuntimeRevision,
    options.connectionContextToken
  );
  const resetModelPickerFields = useCallback(() => {
    setModelQuery('');
    setDebouncedModelQuery('');
    setModels([]);
    setModelsLoading(false);
    setModelsLoadingMore(false);
    setModelsTotalCount(null);
    setModelsNextCursor(null);
    setModelsError(null);
    setModelsErrorDiagnostics(null);
    setSelectedModelId(null);
    setModelResults({});
    setTestingModelIds([]);
    setModelTestStartedAt({});
  }, []);
  const openModelPickerState = useCallback(
    (providerId: string, mode: RuntimeProviderModelPickerMode): void => {
      if (completedConnectionRef.current?.completion.providerId === providerId) return;
      cancelModelTestBestEffort();
      modelLoadRequestSeq.current += 1;
      modelProbeGenerationRef.current += 1;
      activeModelPickerProviderRef.current = providerId;
      setModelPickerProviderId(providerId);
      setModelPickerMode(mode);
      resetModelPickerFields();
    },
    [cancelModelTestBestEffort, resetModelPickerFields]
  );
  const closeModelPickerState = useCallback((): void => {
    cancelModelTestBestEffort();
    modelLoadRequestSeq.current += 1;
    modelProbeGenerationRef.current += 1;
    activeModelPickerProviderRef.current = null;
    setModelPickerProviderId(null);
    setModelPickerMode(null);
    resetModelPickerFields();
  }, [cancelModelTestBestEffort, resetModelPickerFields]);
  useEffect(() => {
    observeDirectoryRevision(
      options.runtimeId,
      settledRuntimeRevision,
      options.connectionContextToken
    );
    setRenderedProjectPath(currentProjectPath);
    setRenderedRuntimeRevision(settledRuntimeRevision);
    cancelModelTestBestEffort();
    retireDirectoryRead(directoryRequestSeq, setDirectoryLoading, setDirectoryRefreshing);
    setupFormRequestSeq.current += 1;
    connectAttemptRef.current += 1;
    updateCompletedConnection(null);
    modelLoadRequestSeq.current += 1;
    modelProbeGenerationRef.current += 1;
    setDirectoryEntries([]);
    setDirectoryTotalCount(null);
    setDirectoryNextCursor(null);
    setDirectoryError(null);
    setDirectoryErrorDiagnostics(null);
    setDirectorySelectedProviderId(null);
    appliedInitialProviderRef.current = null;
    setDirectoryLoaded(false);
    setDirectorySupported(true);
    setDirectorySummary(options.directorySummaryOnEnable === true);
    resetConnectionForm();
    void cancelActiveOAuthBestEffort();
    setModels([]);
    setModelsLoading(false);
    setModelsLoadingMore(false);
    setModelsTotalCount(null);
    setModelsNextCursor(null);
    setModelsError(null);
    setModelsErrorDiagnostics(null);
    setSelectedModelId(null);
    setTestingModelIds([]);
    setModelTestStartedAt({});
    setSavingProviderId(null);
    setView(null);
    setModelResults({});
    setSuccessMessage(null);
    setWarningMessage(null);
  }, [
    cancelActiveOAuthBestEffort,
    cancelModelTestBestEffort,
    currentProjectPath,
    options.directorySummaryOnEnable,
    options.runtimeId,
    settledRuntimeRevision,
    resetConnectionForm,
    updateCompletedConnection,
  ]);
  const refresh = useCallback(
    (
      input: {
        silent?: boolean;
        onReplacement?(providers: readonly RuntimeProviderConnectionDto[]): void;
      } = {}
    ): Promise<boolean> =>
      refreshRuntimeProviderView(
        {
          enabled: options.enabled,
          runtimeId: options.runtimeId,
          connectionContextToken: options.connectionContextToken,
          getProjectContextSnapshot,
          isProjectContextCurrent,
          viewRequestedRef,
          viewLoadRequestSeq,
          setLoading,
          setError,
          setErrorDiagnostics,
          setView: (next) => {
            setView(next);
            if (next && typeof next !== 'function') input.onReplacement?.(next.providers);
          },
          setSelectedModelId,
          setSelectedProviderId,
        },
        input
      ),
    [
      getProjectContextSnapshot,
      isProjectContextCurrent,
      options.enabled,
      options.runtimeId,
      options.connectionContextToken,
    ]
  );
  const loadDirectoryPage = useCallback(
    async (
      input: {
        append?: boolean;
        refresh?: boolean;
        query?: string;
        filter?: RuntimeProviderDirectoryFilterDto;
        cursor?: string | null;
        summary?: boolean;
        onReplacement?(entries: readonly RuntimeProviderDirectoryEntryDto[]): void;
      } = {}
    ): Promise<boolean> => {
      if (!options.enabled || !directorySupported) {
        return true;
      }
      const append = input.append === true;
      const refreshDirectoryData = input.refresh === true;
      const query = input.query ?? directoryQuery;
      const filter = input.filter ?? DEFAULT_DIRECTORY_FILTER;
      const cursor = input.cursor ?? null;
      const summary = input.summary ?? directorySummary;
      const keepVisibleRows = shouldKeepVisibleDirectoryRows({
        append,
        directorySummary,
        requestedSummary: summary,
        refreshDirectoryData,
        visibleEntryCount: directoryEntriesRef.current.length,
      });
      const projectContext = getProjectContextSnapshot();
      const readToken = readDirectoryToken(options.runtimeId, projectContext.path);
      const requestSeq = directoryRequestSeq.current + 1;
      directoryRequestSeq.current = requestSeq;
      const requestIsCurrent = (): boolean =>
        directoryRequestSeq.current === requestSeq &&
        currentRuntimeRevision.current === settledRuntimeRevision &&
        isProjectContextCurrent(projectContext);
      if (keepVisibleRows) {
        setDirectoryRefreshing(true);
      } else {
        setDirectoryLoading(true);
      }
      setDirectoryError(null);
      setDirectoryErrorDiagnostics(null);
      try {
        const response = await api.runtimeProviderManagement.loadProviderDirectory({
          ...connectionForm.runtimeProviderContext(
            options.runtimeId,
            projectContext.path,
            options.connectionContextToken
          ),
          ...(summary ? { summary: true } : {}),
          query: query.trim() || null,
          filter,
          limit: options.directoryPageSize ?? 50,
          cursor,
          refresh: refreshDirectoryData,
        });
        // A credential mutation can invalidate this read without changing the
        // request sequence. Never paint its pre-mutation directory into local state.
        if (
          !requestIsCurrent() ||
          readDirectoryToken(options.runtimeId, projectContext.path) !== readToken
        ) {
          return false;
        }
        if (response.error) {
          setDirectoryError(response.error.message);
          setDirectoryErrorDiagnostics(response.error.diagnostics ?? null);
          if (
            response.error.code === 'unsupported-action' ||
            response.error.message.toLowerCase().includes('unknown command')
          ) {
            setDirectorySupported(false);
          }
          return false;
        }
        const directory = response.directory;
        if (!directory) {
          setDirectoryError('Provider directory response was empty');
          setDirectoryErrorDiagnostics(null);
          return false;
        }
        const commit = commitDirectoryPageLoad({
          ...options,
          append,
          summary,
          query,
          filter,
          cursor,
          projectPath: projectContext.path,
          visibleEntryCount: directoryEntriesRef.current.length,
          directory,
          presentEntry: presentDirectoryEntry,
          runtimeRevision: settledRuntimeRevision,
          ...(readToken === undefined ? {} : { readToken }),
        });
        if (commit.action === 'retain') {
          if (!completedConnectionRef.current) setWarningMessage(EMPTY_FULL_CATALOG_WARNING);
          return true;
        }
        setDirectoryLoaded(true);
        setDirectorySummary(commit.summary);
        setDirectoryTotalCount(commit.totalCount);
        setDirectoryNextCursor(commit.nextCursor);
        setDirectoryEntries((current) =>
          append ? [...current, ...commit.nextEntries] : commit.nextEntries
        );
        if (!append && refreshDirectoryData && !summary) input.onReplacement?.(commit.nextEntries);
        return true;
      } catch (loadError) {
        if (
          requestIsCurrent() &&
          readDirectoryToken(options.runtimeId, projectContext.path) === readToken
        ) {
          setDirectoryError(
            loadError instanceof Error ? loadError.message : 'Failed to load provider directory'
          );
          setDirectoryErrorDiagnostics(null);
        }
        return false;
      } finally {
        if (requestIsCurrent()) {
          setDirectoryLoading(false);
          setDirectoryRefreshing(false);
        }
      }
    },
    [
      directoryQuery,
      directorySummary,
      directorySupported,
      getProjectContextSnapshot,
      isProjectContextCurrent,
      options.enabled,
      options.directoryPageSize,
      options.runtimeId,
      settledRuntimeRevision,
      options.connectionContextToken,
    ]
  );
  const loadDirectoryPageRef = useRef(loadDirectoryPage);
  useEffect(() => {
    loadDirectoryPageRef.current = loadDirectoryPage;
  }, [loadDirectoryPage]);

  useEffect(() => {
    if (!options.enabled) {
      if (!options.preserveViewRequestOnDisable) viewRequestedRef.current = false;
      viewLoadRequestSeq.current += 1;
      retireDirectoryRead(directoryRequestSeq, setDirectoryLoading, setDirectoryRefreshing);
      setupFormRequestSeq.current += 1;
      appliedInitialProviderRef.current = null;
      setView(null);
      setSelectedProviderId(null);
      setProviderQuery('');
      setLoading(false);
      setSavingProviderId(null);
      setSavingDefaultModelId(null);
      setError(null);
      setErrorDiagnostics(null);
      setSuccessMessage(null);
      setWarningMessage(null);
      setDirectoryError(null);
      setDirectoryErrorDiagnostics(null);
      setDirectoryEntries([]);
      setDirectoryTotalCount(null);
      setDirectoryNextCursor(null);
      setDirectoryQuery('');
      setDirectoryLoaded(false);
      setDirectorySummary(options.directorySummaryOnEnable === true);
      setDirectorySelectedProviderId(null);
      setDirectorySupported(true);
      resetConnectionForm({ intent: true });
      void cancelActiveOAuthBestEffort();
      closeModelPickerState();
      return;
    }
    if (options.loadViewOnEnable !== false || viewRequestedRef.current) {
      void refresh();
    }
  }, [
    closeModelPickerState,
    cancelModelTestBestEffort,
    cancelActiveOAuthBestEffort,
    currentProjectPath,
    options.enabled,
    options.directorySummaryOnEnable,
    options.loadViewOnEnable,
    options.preserveViewRequestOnDisable,
    refresh,
    resetConnectionForm,
    settledRuntimeRevision,
  ]);
  useEffect(() => {
    if (!options.enabled) return;
    return api.runtimeProviderManagement.onOAuthProgress?.((event) => {
      if (
        event.operationId !== activeOAuthOperationRef.current ||
        activeOAuthAttemptRef.current !== connectAttemptRef.current
      ) {
        return;
      }
      activeOAuthPhaseRef.current = event.phase;
      setOAuthProgress(presentOAuthProgress(event));
      if (event.phase === 'failed') {
        setSetupSubmitError(event.message ?? 'Browser authorization failed');
      }
    });
  }, [options.enabled]);
  useEffect(() => {
    if (!options.enabled || !directorySupported) {
      return;
    }
    const cached = getCachedDirectoryForInitialPaint({
      ...options,
      reuseCachedFullDirectory: options.reuseCachedFullDirectory,
      directoryQuery,
      projectPath: currentProjectPath,
      runtimeRevision: settledRuntimeRevision,
    });
    if (cached) {
      directoryEntriesRef.current = cached.entries.map(presentDirectoryEntry);
      setDirectoryEntries(directoryEntriesRef.current);
      setDirectoryLoaded(true);
      setDirectorySummary(!cached.authoritative);
      setDirectoryTotalCount(cached.totalCount ?? cached.entries.length);
      setDirectoryNextCursor(cached.nextCursor ?? null);
      setDirectoryError(null);
      setDirectoryErrorDiagnostics(null);
      void loadDirectoryPageRef.current({
        summary: !cached.authoritative,
        refresh: false,
        cursor: null,
      });
      return;
    }
    const timeout = window.setTimeout(
      () => {
        void loadDirectoryPageRef.current({
          append: false,
          query: directoryQuery,
          filter: DEFAULT_DIRECTORY_FILTER,
          cursor: null,
        });
      },
      directoryQuery ? 250 : 0
    );

    return () => window.clearTimeout(timeout);
  }, [
    currentProjectPath,
    directoryQuery,
    directorySupported,
    options.enabled,
    options.reuseCachedFullDirectory,
    options.runtimeId,
    settledRuntimeRevision,
  ]);

  useEffect(() => {
    if (!options.enabled || !modelPickerProviderId) {
      return;
    }
    const normalizedQuery = modelQuery.trim();
    if (normalizedQuery === debouncedModelQuery) {
      return;
    }
    const timeout = window.setTimeout(
      () => setDebouncedModelQuery(normalizedQuery),
      normalizedQuery ? MODEL_SEARCH_DEBOUNCE_MS : 0
    );
    return () => window.clearTimeout(timeout);
  }, [debouncedModelQuery, modelPickerProviderId, modelQuery, options.enabled]);
  const loadModelsPage = useCallback(
    async (input: { append?: boolean; cursor?: string | null } = {}): Promise<void> => {
      if (!options.enabled || !modelPickerProviderId) {
        return;
      }
      const append = input.append === true;
      const providerId = modelPickerProviderId;
      const projectContext = getProjectContextSnapshot();
      const requestSeq = modelLoadRequestSeq.current + 1;
      modelLoadRequestSeq.current = requestSeq;
      const requestIsCurrent = (): boolean =>
        modelLoadRequestSeq.current === requestSeq &&
        activeModelPickerProviderRef.current === providerId &&
        isProjectContextCurrent(projectContext);

      if (append) {
        setModelsLoadingMore(true);
      } else {
        setModelsLoading(true);
      }
      setModelsError(null);
      setModelsErrorDiagnostics(null);

      try {
        const response = await withUiTimeout(
          api.runtimeProviderManagement.loadModels({
            ...connectionForm.runtimeProviderRequestContext(options.runtimeId, projectContext),
            providerId,
            query: debouncedModelQuery || null,
            limit: MODEL_PAGE_SIZE,
            cursor: input.cursor ?? null,
            requestGroupId: `provider-model-picker:${options.runtimeId}:${projectContext.path ?? ''}:${providerId}`,
          }),
          'Provider models load timed out'
        );
        if (!requestIsCurrent()) {
          return;
        }
        if (response.error) {
          if (!append) {
            setModels([]);
            setModelsTotalCount(null);
            setModelsNextCursor(null);
          }
          setModelsError(response.error.message);
          setModelsErrorDiagnostics(response.error.diagnostics ?? null);
          return;
        }
        const modelPage = response.models;
        const nextModels = modelPage?.models ?? [];
        setModels((current) => (append ? mergeModelPages(current, nextModels) : nextModels));
        setModelsTotalCount(
          (current) => modelPage?.totalCount ?? (append ? current : nextModels.length)
        );
        setModelsNextCursor(modelPage?.nextCursor ?? null);
        setSelectedModelId((current) => {
          if (append) {
            return current ?? resolveEffectiveDefaultModel(nextModels);
          }
          if (current && nextModels.some((model) => model.modelId === current)) {
            return current;
          }
          return resolveEffectiveDefaultModel(nextModels);
        });
      } catch (modelsLoadError) {
        if (requestIsCurrent()) {
          if (!append) {
            setModels([]);
            setModelsTotalCount(null);
            setModelsNextCursor(null);
          }
          setModelsError(
            modelsLoadError instanceof Error
              ? modelsLoadError.message
              : 'Failed to load provider models'
          );
          setModelsErrorDiagnostics(null);
        }
      } finally {
        if (requestIsCurrent()) {
          if (append) {
            setModelsLoadingMore(false);
          } else {
            setModelsLoading(false);
          }
        }
      }
    },
    [
      debouncedModelQuery,
      getProjectContextSnapshot,
      isProjectContextCurrent,
      modelPickerProviderId,
      options.enabled,
      options.runtimeId,
    ]
  );
  const loadModelsPageRef = useRef(loadModelsPage);
  useEffect(() => {
    loadModelsPageRef.current = loadModelsPage;
  }, [loadModelsPage]);

  useEffect(() => {
    if (!options.enabled || !modelPickerProviderId) {
      modelLoadRequestSeq.current += 1;
      setModelsLoading(false);
      setModelsLoadingMore(false);
      setModelsErrorDiagnostics(null);
      return;
    }
    void loadModelsPageRef.current();
  }, [currentProjectPath, debouncedModelQuery, modelPickerProviderId, options.enabled]);

  useEffect(() => {
    if (!options.enabled || activeFormProviderId) {
      return;
    }

    const selectedProvider = view?.providers.find(
      (provider) => provider.providerId === selectedProviderId
    );
    const selectedDirectoryProvider = directoryEntries.find(
      (provider) => provider.providerId === selectedProviderId
    );
    if (
      runtimeProviderDirectoryInteraction(selectedProvider).canSelectModels ||
      runtimeProviderDirectoryInteraction(selectedDirectoryProvider).canSelectModels
    ) {
      const providerId = selectedProvider?.providerId ?? selectedDirectoryProvider!.providerId;
      if (modelPickerProviderId !== providerId) {
        openModelPickerState(providerId, 'use');
      }
      return;
    }

    if (modelPickerProviderId) {
      closeModelPickerState();
    }
  }, [
    activeFormProviderId,
    closeModelPickerState,
    directoryEntries,
    modelPickerProviderId,
    openModelPickerState,
    options.enabled,
    selectedProviderId,
    view,
  ]);
  const loadMoreDirectory = useCallback(async (): Promise<void> => {
    if (!directoryNextCursor || directoryLoading || directoryRefreshing) {
      return;
    }
    await loadDirectoryPage({
      append: true,
      cursor: directoryNextCursor,
    });
  }, [directoryLoading, directoryNextCursor, directoryRefreshing, loadDirectoryPage]);
  const loadMoreModels = useCallback(async (): Promise<void> => {
    if (!modelsNextCursor || modelsLoading || modelsLoadingMore) {
      return;
    }
    await loadModelsPage({
      append: true,
      cursor: modelsNextCursor,
    });
  }, [loadModelsPage, modelsLoading, modelsLoadingMore, modelsNextCursor]);
  const refreshDirectory = useCallback(async (): Promise<void> => {
    setSuccessMessage(null);
    const original = completedConnectionRef.current;
    if (!original) setWarningMessage(null);
    const projectContext = getProjectContextSnapshot(),
      epoch = connectFrameRef.current.epoch;
    const onReplacement = (rows: readonly { providerId: string }[]) => {
      if (
        !original ||
        completedConnectionRef.current !== original ||
        epoch !== connectFrameRef.current.epoch ||
        !isProjectContextCurrent(projectContext) ||
        !rows.some((row) => row.providerId === original.completion.providerId)
      )
        return;
      updateCompletedConnection({ ...original, needsRefresh: false });
    };
    await Promise.all([
      viewRequestedRef.current ? refresh({ silent: true, onReplacement }) : Promise.resolve(),
      loadDirectoryPage({
        summary: false,
        refresh: true,
        cursor: null,
        onReplacement,
      }),
    ]);
    const completedId = completedConnectionRef.current?.completion.providerId;
    if (modelPickerProviderId && modelPickerProviderId !== completedId) await loadModelsPage();
  }, [
    loadDirectoryPage,
    loadModelsPage,
    modelPickerProviderId,
    refresh,
    getProjectContextSnapshot,
    isProjectContextCurrent,
    updateCompletedConnection,
  ]);
  const acknowledgeCompletedConnection = useCallback(
    (providerId: string): boolean => {
      const original = completedConnectionRef.current;
      if (!original) return true;
      const provider =
        directoryEntriesRef.current.find((row) => row.providerId === providerId) ??
        providerViewRef.current?.providers.find((row) => row.providerId === providerId);
      if (
        !canVerifyCompletedProvider(options.enabled, original, providerId, provider) ||
        completedFrameRef.current !== connectFrameRef.current.epoch
      )
        return false;
      updateCompletedConnection(null);
      setWarningMessage(null);
      return true;
    },
    [options.enabled, updateCompletedConnection]
  );
  const hydrateDirectory = useCallback(async (): Promise<boolean> => {
    if (!options.enabled || !directorySupported || !directorySummary) {
      return false;
    }
    return loadDirectoryPage({
      summary: false,
      refresh: false,
      cursor: null,
    });
  }, [directorySummary, directorySupported, loadDirectoryPage, options.enabled]);
  const selectDirectoryProvider = useCallback(
    (providerId: string): void => {
      setupFormRequestSeq.current += 1;
      connectAttemptRef.current += 1;
      setSavingProviderId(null);
      setDirectorySelectedProviderId(providerId);
      setSelectedProviderId(providerId);
      resetConnectionForm({ intent: true, loading: true });
      void cancelActiveOAuthBestEffort();

      const compactProvider = view?.providers.find(
        (provider) => provider.providerId === providerId
      );
      const directoryProvider = directoryEntries.find(
        (provider) => provider.providerId === providerId
      );
      if (
        runtimeProviderDirectoryInteraction(compactProvider).canSelectModels ||
        runtimeProviderDirectoryInteraction(directoryProvider).canSelectModels
      ) {
        openModelPickerState(providerId, 'use');
      } else {
        closeModelPickerState();
      }
    },
    [
      cancelActiveOAuthBestEffort,
      closeModelPickerState,
      resetConnectionForm,
      directoryEntries,
      openModelPickerState,
      view,
    ]
  );
  const searchAllProviders = useCallback((query: string): void => {
    setDirectorySummary(false);
    setDirectoryQuery(query);
    setDirectoryError(null);
    setDirectoryErrorDiagnostics(null);
    setDirectoryNextCursor(null);
  }, []);
  const startConnection = useCallback(
    (providerId: string, intent: RuntimeProviderConnectionIntent): void => {
      const original = completedConnectionRef.current;
      if (original?.completion.providerId === providerId) {
        const provider =
          directoryEntriesRef.current.find((row) => row.providerId === providerId) ??
          providerViewRef.current?.providers.find((row) => row.providerId === providerId);
        if (!canConnectCompletedProvider(options.enabled, provider)) return;
      }
      connectAttemptRef.current += 1;
      updateCompletedConnection(null);
      setSavingProviderId(null);
      setSelectedProviderId(providerId);
      setActiveFormProviderId(providerId);
      setConnectionIntent(intent);
      closeModelPickerState();
      resetConnectionForm({ provider: true, intent: true, loading: true });
      void cancelActiveOAuthBestEffort();
      setSetupFormLoading(true);
      setError(null);
      setErrorDiagnostics(null);
      setSuccessMessage(null);
      setWarningMessage(null);
      const connectedAuthHint = connectionForm.runtimeProviderConnectedAuthHint(
        providerId,
        providerViewRef.current,
        directoryEntriesRef.current
      );
      const projectContext = getProjectContextSnapshot();
      const requestSeq = setupFormRequestSeq.current + 1;
      setupFormRequestSeq.current = requestSeq;
      const requestIsCurrent = (): boolean =>
        setupFormRequestSeq.current === requestSeq && isProjectContextCurrent(projectContext);

      void withUiTimeout(
        api.runtimeProviderManagement.loadSetupForm({
          ...connectionForm.runtimeProviderContext(
            options.runtimeId,
            projectContext.path,
            options.connectionContextToken
          ),
          providerId,
        }),
        'Provider setup form load timed out'
      )
        .then((response) => {
          if (!requestIsCurrent()) {
            return;
          }
          if (response.error) {
            setSetupFormError(response.error.message);
            setSetupFormErrorDiagnostics(response.error.diagnostics ?? null);
            return;
          }
          const setupForm = presentSetupForm(response.setupForm ?? null);
          setSetupForm(setupForm);
          setSelectedAuthOptionId(
            setupForm
              ? selectRuntimeProviderSetupAuthOptionId({
                  form: setupForm,
                  intent,
                  connectedAuthHint,
                })
              : null
          );
          if (!setupForm) {
            setSetupFormError('Provider setup form response was empty');
            setSetupFormErrorDiagnostics(null);
          }
        })
        .catch((setupError) => {
          if (!requestIsCurrent()) {
            return;
          }
          setSetupFormError(
            setupError instanceof Error ? setupError.message : 'Failed to load provider setup form'
          );
          setSetupFormErrorDiagnostics(null);
        })
        .finally(() => {
          if (requestIsCurrent()) {
            setSetupFormLoading(false);
          }
        });
    },
    [
      options.enabled,
      updateCompletedConnection,
      resetConnectionForm,
      cancelActiveOAuthBestEffort,
      closeModelPickerState,
      getProjectContextSnapshot,
      isProjectContextCurrent,
      options.runtimeId,
      options.connectionContextToken,
    ]
  );
  const startConnect = useCallback(
    (providerId: string): void => startConnection(providerId, 'connect'),
    [startConnection]
  );
  const startReconnect = useCallback(
    (providerId: string): void => startConnection(providerId, 'reconnect'),
    [startConnection]
  );
  const updateProviderQuery = useCallback(
    (value: string): void => {
      setProviderQuery(value);
      if (!directorySupported) {
        return;
      }
      if (options.searchDirectoryOnQueryChange === false) {
        if (!value.trim() && directoryQuery) {
          setDirectoryQuery('');
          setDirectoryNextCursor(null);
        }
        return;
      }
      setDirectoryQuery(value);
      setDirectoryNextCursor(null);
    },
    [directoryQuery, directorySupported, options.searchDirectoryOnQueryChange]
  );
  const updateModelQuery = useCallback((value: string): void => {
    modelLoadRequestSeq.current += 1;
    setModelQuery(value);
    setModelsLoading(false);
    setModelsLoadingMore(false);
    setModelsNextCursor(null);
  }, []);
  const cancelConnect = useCallback((): void => {
    const cancellation = cancelActiveOAuthBestEffort();
    setupFormRequestSeq.current += 1;
    connectAttemptRef.current += 1;
    setSavingProviderId(null);
    resetConnectionForm();
    setError(null);
    setErrorDiagnostics(null);
    if (cancellation) {
      void cancellation.then(() => onProviderChanged?.('oauth_cancelled')).catch(() => undefined);
    }
  }, [cancelActiveOAuthBestEffort, onProviderChanged, resetConnectionForm]);
  const updateApiKeyValue = useCallback((value: string): void => {
    setApiKeyValue(value);
    setSetupSubmitError(null);
    setSetupSubmitErrorDiagnostics(null);
  }, []);
  const setAuthOption = useCallback((authOptionId: string): void => {
    connectAttemptRef.current += 1;
    setSavingProviderId(null);
    setSelectedAuthOptionId(authOptionId);
    setApiKeyValue('');
    setSetupMetadata({});
    setOAuthProgress(null);
    setOAuthCodeValue('');
    setSetupSubmitError(null);
    setSetupSubmitErrorDiagnostics(null);
  }, []);
  const submitOAuthCode = useCallback(async (): Promise<void> => {
    const operationId = activeOAuthOperationRef.current;
    const code = oauthCodeValue.trim();
    if (!operationId || !code) {
      setSetupSubmitError('Authorization code is required');
      return;
    }
    const result = await api.runtimeProviderManagement.submitOAuthCode({ operationId, code });
    if (!result.ok) {
      setSetupSubmitError(result.error ?? 'Could not submit the authorization code');
      return;
    }
    setOAuthCodeValue('');
  }, [oauthCodeValue]);
  const setSetupMetadataValue = useCallback((key: string, value: string): void => {
    setSetupMetadata((current) => ({
      ...current,
      [key]: value,
    }));
    setSetupSubmitError(null);
    setSetupSubmitErrorDiagnostics(null);
  }, []);
  const submitConnect = useCallback(
    async (providerId: string): Promise<RuntimeProviderConnectOutcome | null> => {
      const {
        form,
        authOption,
        apiKey,
        error: formError,
        diagnostics,
      } = connectionForm.validateRuntimeProviderConnectForm(
        setupForm,
        selectedAuthOptionId,
        apiKeyValue,
        setupFormError,
        setupFormErrorDiagnostics
      );
      if (!form || formError) {
        setSetupSubmitError(formError);
        setSetupSubmitErrorDiagnostics(diagnostics);
        return null;
      }
      if (form.providerId !== providerId) return null;
      const attempt = ++connectAttemptRef.current;
      const formEpoch = setupFormRequestSeq.current,
        frameEpoch = connectFrameRef.current.epoch;
      setSavingProviderId(providerId);
      setError(null);
      setErrorDiagnostics(null);
      setSetupSubmitError(null);
      setSetupSubmitErrorDiagnostics(null);
      setSuccessMessage(null);
      setWarningMessage(null);
      const projectContext = getProjectContextSnapshot();
      const requestIsCurrent = () =>
        connectAttemptRef.current === attempt &&
        setupFormRequestSeq.current === formEpoch &&
        connectFrameRef.current.epoch === frameEpoch &&
        isProjectContextCurrent(projectContext);
      const method = authOption?.method ?? form.method;
      const connectionStartedAtMs = Date.now();
      const connectionAttemptIntent = connectionIntent ?? 'unknown';
      const oauthOperationId = method === 'oauth' ? createOAuthOperationId() : null;
      const {
        recordUnsuccessfulConnection,
        recordOriginalCancellation,
        recordSuccessfulConnection,
      } = connectionTelemetry.createRuntimeProviderConnectRecorder({
        runtime: options.runtimeId,
        provider: providerId,
        method,
        oauthOperationId,
        cancelledOperationIds: cancelledOAuthOperationIdsRef.current,
        intent: connectionAttemptIntent,
        startedAtMs: connectionStartedAtMs,
        isScopeCurrent: () =>
          connectFrameRef.current.epoch === frameEpoch && isProjectContextCurrent(projectContext),
      });
      activeOAuthOperationRef.current = oauthOperationId;
      activeOAuthAttemptRef.current = attempt;
      activeOAuthPhaseRef.current = null;
      setOAuthProgress(null);
      const request = connectionForm.runtimeProviderConnectInput({
        ...connectionForm.runtimeProviderContext(
          options.runtimeId,
          projectContext.path,
          options.connectionContextToken ?? form.connectionContextToken
        ),
        providerId,
        method,
        apiKey: apiKey || null,
        metadata: setupMetadata,
        authOption,
        ...(oauthOperationId ? { oauthOperationId } : {}),
      });
      try {
        const response = await withUiTimeout(
          api.runtimeProviderManagement.connectProvider(request),
          'Provider connect timed out',
          method === 'oauth' ? OAUTH_UI_TIMEOUT_MS : connectTimeoutMs(options.runtimeId) + 10_000
        );
        if (!requestIsCurrent()) {
          if (!Object.hasOwn(response, 'completion')) recordOriginalCancellation(response.error);
          return null;
        }
        const completion = decodeCompletedProviderConnection(response, request);
        if (completion) {
          if (!options.enabled) return null;
          completedFrameRef.current = frameEpoch;
          updateCompletedConnection({ completion, needsRefresh: true });
          resetConnectionForm();
          activeOAuthOperationRef.current = null;
          activeOAuthPhaseRef.current = null;
          setSuccessMessage(null);
          setWarningMessage(completedOriginalConnectionNotice);
          return { status: 'completed-needs-refresh', verifiedModelId: null };
        }
        if (response.error) {
          const cancelled = recordUnsuccessfulConnection(response.error);
          if (!requestIsCurrent()) {
            return null;
          }
          setSetupSubmitError(
            cancelled
              ? formatProviderConnectCancellation(form.displayName)
              : formatProviderConnectError(form.displayName, response.error)
          );
          setSetupSubmitErrorDiagnostics(
            cancelled ? null : getProviderConnectErrorDiagnostics(response.error)
          );
          return cancelled ? { status: 'cancelled', verifiedModelId: null } : null;
        }
        const connectedProvider =
          response.provider?.state === 'connected'
            ? presentProviderConnection(response.provider)
            : null;
        if (!connectedProvider) {
          const cancelled = recordUnsuccessfulConnection(null);
          if (!requestIsCurrent()) {
            return null;
          }
          setSetupSubmitError(
            cancelled
              ? formatProviderConnectCancellation(form.displayName)
              : `${form.displayName} did not confirm the connection. Your current credential was not changed. Try again or refresh provider status.`
          );
          setSetupSubmitErrorDiagnostics(null);
          return cancelled ? { status: 'cancelled', verifiedModelId: null } : null;
        }
        recordSuccessfulConnection(connectedProvider.verifiedModelId);
        if (!requestIsCurrent()) {
          return null;
        }
        setView((current) => replaceProvider(current, connectedProvider));
        setDirectoryEntries((current) =>
          replaceDirectoryProvider(current, connectedProvider, method === 'manual' ? null : method)
        );
        retireDirectoryRead(directoryRequestSeq, setDirectoryLoading, setDirectoryRefreshing);
        resetConnectionForm({ loading: true });
        activeOAuthOperationRef.current = null;
        activeOAuthPhaseRef.current = null;
        const success = formatProviderConnectSuccess(connectedProvider);
        const refreshOutcome = await refreshRuntimeProviderConnection({
          runtimeId: options.runtimeId,
          projectPath: projectContext.path,
          runtimeRevision: settledRuntimeRevision,
          directorySupported,
          isContextCurrent: requestIsCurrent,
          isRuntimeRevisionCurrent: () => currentRuntimeRevision.current === settledRuntimeRevision,
          refreshExternal: () => options.onProviderChanged?.('connection'),
          refreshView: () => !viewRequestedRef.current || refresh({ silent: true }),
          refreshDirectory: () => loadDirectoryPage({ refresh: true, cursor: null }),
        });
        if (refreshOutcome === 'stale' || !requestIsCurrent()) return null;
        if (refreshOutcome === 'warning') {
          setError(null);
          setErrorDiagnostics(null);
          setDirectoryError(null);
          setDirectoryErrorDiagnostics(null);
          setSuccessMessage(null);
          setWarningMessage(formatPostOperationRefreshWarning(success));
        } else {
          setWarningMessage(null);
          setSuccessMessage(success);
        }
        return {
          status: 'connected',
          verifiedModelId: connectedProvider.verifiedModelId ?? null,
        };
      } catch (connectError) {
        if (!requestIsCurrent()) {
          recordOriginalCancellation(connectError);
          return null;
        }
        const cancelled = recordUnsuccessfulConnection(connectError);
        if (!requestIsCurrent()) {
          return null;
        }
        setSetupSubmitError(
          cancelled
            ? formatProviderConnectCancellation(form.displayName)
            : connectError instanceof Error
              ? connectError.message
              : 'Failed to connect provider'
        );
        setSetupSubmitErrorDiagnostics(null);
        return cancelled ? { status: 'cancelled', verifiedModelId: null } : null;
      } finally {
        if (oauthOperationId) {
          cancelledOAuthOperationIdsRef.current.delete(oauthOperationId);
        }
        if (
          connectAttemptRef.current === attempt &&
          activeOAuthOperationRef.current === oauthOperationId
        ) {
          activeOAuthOperationRef.current = null;
          activeOAuthPhaseRef.current = null;
        }
        if (
          connectAttemptRef.current === attempt &&
          connectFrameRef.current.epoch === frameEpoch &&
          isProjectContextCurrent(projectContext)
        ) {
          setSavingProviderId(null);
        }
      }
    },
    [
      apiKeyValue,
      connectionIntent,
      directorySupported,
      getProjectContextSnapshot,
      isProjectContextCurrent,
      loadDirectoryPage,
      options,
      refresh,
      setupForm,
      setupFormError,
      setupFormErrorDiagnostics,
      setupMetadata,
      selectedAuthOptionId,
      settledRuntimeRevision,
      updateCompletedConnection,
      resetConnectionForm,
    ]
  );
  const forgetProvider = useCallback(
    async (providerId: string): Promise<void> => {
      setSavingProviderId(providerId);
      setError(null);
      setErrorDiagnostics(null);
      setSuccessMessage(null);
      setWarningMessage(null);
      const projectContext = getProjectContextSnapshot();
      try {
        const response = await withUiTimeout(
          api.runtimeProviderManagement.forgetCredential({
            ...connectionForm.runtimeProviderContext(
              options.runtimeId,
              projectContext.path,
              options.connectionContextToken
            ),
            providerId,
          }),
          'Provider forget timed out'
        );
        if (!isProjectContextCurrent(projectContext)) {
          return;
        }
        if (response.error) {
          setError(response.error.message);
          setErrorDiagnostics(response.error.diagnostics ?? null);
          return;
        }
        if (response.provider) {
          setView((current) => replaceProvider(current, response.provider!));
        }
        retireDirectoryRead(directoryRequestSeq, setDirectoryLoading, setDirectoryRefreshing);
        const success = formatCredentialRemovedMessage(response.provider ?? null);
        const refreshOutcome = await refreshRuntimeProviderConnection({
          runtimeId: options.runtimeId,
          projectPath: projectContext.path,
          runtimeRevision: settledRuntimeRevision,
          directorySupported,
          isContextCurrent: () => isProjectContextCurrent(projectContext),
          isRuntimeRevisionCurrent: () => currentRuntimeRevision.current === settledRuntimeRevision,
          refreshExternal: () => options.onProviderChanged?.('credential_removed'),
          refreshView: () => !viewRequestedRef.current || refresh({ silent: true }),
          refreshDirectory: () => loadDirectoryPage({ refresh: true, cursor: null }),
        });
        if (refreshOutcome === 'stale' || !isProjectContextCurrent(projectContext)) return;
        if (refreshOutcome === 'warning') {
          setError(null);
          setErrorDiagnostics(null);
          setDirectoryError(null);
          setDirectoryErrorDiagnostics(null);
          setSuccessMessage(null);
          setWarningMessage(formatPostOperationRefreshWarning(success));
        } else {
          setWarningMessage(null);
          setSuccessMessage(success);
        }
      } catch (forgetError) {
        if (!isProjectContextCurrent(projectContext)) {
          return;
        }
        setError(
          forgetError instanceof Error ? forgetError.message : 'Failed to forget credential'
        );
        setErrorDiagnostics(null);
      } finally {
        if (isProjectContextCurrent(projectContext)) {
          setSavingProviderId(null);
        }
      }
    },
    [
      directorySupported,
      getProjectContextSnapshot,
      isProjectContextCurrent,
      loadDirectoryPage,
      options,
      refresh,
      settledRuntimeRevision,
    ]
  );
  const openModelPicker = useCallback(
    (providerId: string, mode: RuntimeProviderModelPickerMode): void => {
      if (completedConnectionRef.current && !acknowledgeCompletedConnection(providerId)) return;
      setSelectedProviderId(providerId);
      setActiveFormProviderId(null);
      setConnectionIntent(null);
      openModelPickerState(providerId, mode);
      setError(null);
      setErrorDiagnostics(null);
      setSuccessMessage(null);
      setWarningMessage(null);
    },
    [openModelPickerState, acknowledgeCompletedConnection]
  );
  const { openProviderCredentialPage, openOAuthAuthorizationUrl } = useMemo(
    () => createProviderCredentialPageActions((value) => api.openExternal(value)),
    []
  );
  const useModelForNewTeams = useCallback((modelId: string): void => {
    saveOpenCodeModelForNewTeams(modelId);
    setSelectedModelId(modelId);
    setSuccessMessage(null);
    setWarningMessage(null);
    setError(null);
    setErrorDiagnostics(null);
  }, []);

  const [stopModelTest, cancelledModelTestIds] = useModelTestStop(
    options.runtimeId,
    modelProbeGenerationRef.current,
    modelTestStartedAt,
    activeModelTestRequestGroupsRef,
    pendingModelStopsRef,
    setTestingModelIds,
    setError,
    withUiTimeout
  );
  const testModel = useCallback(
    async (providerId: string, modelId: string): Promise<RuntimeProviderModelTestResultDto> => {
      const probeGeneration = modelProbeGenerationRef.current;
      const activeProviderAtStart = activeModelPickerProviderRef.current;
      const projectContext = getProjectContextSnapshot();
      const requestGroupId = `runtime-provider-management:${options.runtimeId}:model-test:${providerId}:${modelId}`;
      const requestToken = ++modelTestRequestSeqRef.current;
      activeModelTestRequestGroupsRef.current.set(requestGroupId, requestToken);
      const shouldRecordProbeResult = (): boolean =>
        activeModelTestRequestGroupsRef.current.get(requestGroupId) === requestToken &&
        modelProbeGenerationRef.current === probeGeneration &&
        (activeProviderAtStart === null || activeModelPickerProviderRef.current === providerId) &&
        isProjectContextCurrent(projectContext);
      const recordProbeResult = (result: RuntimeProviderModelTestResultDto): void => {
        if (isProjectContextCurrent(projectContext))
          void refreshAfterModelTest(() => onProviderChanged?.('model_tested'));
        if (!shouldRecordProbeResult()) return;
        setModelResults((current) => ({ ...current, [modelId]: result }));
        setModels((current) => applyModelTestResultToModels(current, result));
        setView((current) => applyModelTestResultToView(current, result));
      };
      setModelTestStartedAt((current) => startModelTest(current, modelId));
      setTestingModelIds((ids) => (ids.includes(modelId) ? ids : [...ids, modelId]));
      setError(null);
      setErrorDiagnostics(null);
      setSuccessMessage(null);
      setWarningMessage(null);
      try {
        const response = await withUiTimeout(
          api.runtimeProviderManagement.testModel({
            ...connectionForm.runtimeProviderRequestContext(options.runtimeId, projectContext),
            providerId,
            modelId,
            requestGroupId: `${requestGroupId}:${requestToken}`,
          }),
          'Model test timed out',
          250_000
        );
        await pendingModelStopsRef.current.get(`${requestGroupId}:${requestToken}`);
        if (response.error) {
          const result = buildFailedModelTestResult(providerId, modelId, response.error.message);
          if (response.error.diagnostics && shouldRecordProbeResult()) {
            setError(response.error.message);
            setErrorDiagnostics(response.error.diagnostics);
          }
          recordProbeResult(result);
          return result;
        }
        const result =
          response.result ??
          buildFailedModelTestResult(providerId, modelId, 'Model test response was empty');
        recordProbeResult(result);
        return result;
      } catch (testError) {
        await pendingModelStopsRef.current.get(`${requestGroupId}:${requestToken}`);
        const result = buildFailedModelTestResult(
          providerId,
          modelId,
          testError instanceof Error ? testError.message : 'Failed to test model'
        );
        recordProbeResult(result);
        return result;
      } finally {
        if (shouldRecordProbeResult()) {
          setTestingModelIds((current) => current.filter((entry) => entry !== modelId));
          setModelTestStartedAt((current) => withoutModelTestStart(current, modelId));
        }
        if (activeModelTestRequestGroupsRef.current.get(requestGroupId) === requestToken) {
          activeModelTestRequestGroupsRef.current.delete(requestGroupId);
        }
      }
    },
    [getProjectContextSnapshot, isProjectContextCurrent, onProviderChanged, options.runtimeId]
  );

  const setDefaultModel = useCallback(
    async (
      providerId: string,
      modelId: string,
      scope: RuntimeProviderDefaultScopeDto = 'project',
      intendedProjectPath?: string | null
    ): Promise<boolean> => {
      if (defaultMutationInFlightRef.current) return false;
      defaultMutationInFlightRef.current = true;
      setSavingDefaultModelId(modelId);
      setError(null);
      setErrorDiagnostics(null);
      setSuccessMessage(null);
      setWarningMessage(null);
      const projectContext = getProjectContextSnapshot();
      const isGlobal = scope === 'all_projects';
      const isCurrent = () =>
        isProjectContextCurrent(projectContext, isGlobal ? 'runtime' : 'project');
      if (
        intendedProjectPath !== undefined &&
        normalizeProjectContextPath(intendedProjectPath) !== projectContext.path
      ) {
        defaultMutationInFlightRef.current = false;
        setSavingDefaultModelId(null);
        return false;
      }
      if (!isGlobal && !projectContext.path) {
        defaultMutationInFlightRef.current = false;
        setSavingDefaultModelId(null);
        return false;
      }
      try {
        const response = await withUiTimeout(
          api.runtimeProviderManagement.setDefaultModel({
            ...connectionForm.runtimeProviderRequestContext(options.runtimeId, projectContext),
            providerId,
            modelId,
            probe: false,
            scope,
          }),
          'Set default model timed out',
          250_000
        );
        if (!isCurrent()) return false;
        if (response.error) {
          setError(response.error.message);
          setErrorDiagnostics(response.error.diagnostics ?? null);
          return false;
        }
        const effectiveDefaultModelId = isGlobal
          ? (providerViewRef.current?.projectDefaultModel ?? modelId)
          : (response.view?.defaultModel ?? modelId);
        if (isGlobal || response.view) {
          viewLoadRequestSeq.current += 1;
          setLoading(false);
        }
        if (isGlobal) setView((current) => projectBaseDefaultMutation(current, modelId));
        else if (response.view) setView(response.view);
        setSelectedModelId(effectiveDefaultModelId);
        setModels((current) =>
          current.map((model) => ({
            ...model,
            default: model.modelId === effectiveDefaultModelId,
          }))
        );
        const success = `${t(
          isGlobal ? 'runtimeProvider.defaults.allProjects' : 'runtimeProvider.defaults.thisProject'
        )}: ${modelId}`;
        let refreshed = true;
        try {
          refreshed = (await onProviderChanged?.('configuration')) !== false;
        } catch {
          refreshed = false;
        }
        if (!isCurrent()) return false;
        if (isGlobal) {
          const refreshContext = getProjectContextSnapshot();
          let viewRefreshed = await refresh({ silent: true });
          if (!isCurrent()) return false;
          if (!viewRefreshed && !isProjectContextCurrent(refreshContext)) {
            viewRefreshed = await refresh({ silent: true });
          }
          refreshed = refreshed && viewRefreshed;
        }
        if (!isCurrent()) return false;
        if (refreshed) {
          setSuccessMessage(success);
        } else {
          setError(null);
          setErrorDiagnostics(null);
          setWarningMessage(formatPostOperationRefreshWarning(success));
        }
        return true;
      } catch (defaultError) {
        if (!isCurrent()) return false;
        setError(
          defaultError instanceof Error ? defaultError.message : 'Failed to set OpenCode default'
        );
        setErrorDiagnostics(null);
        return false;
      } finally {
        defaultMutationInFlightRef.current = false;
        setSavingDefaultModelId(null);
      }
    },
    [
      getProjectContextSnapshot,
      isProjectContextCurrent,
      onProviderChanged,
      options.runtimeId,
      refresh,
      t,
    ]
  );

  const clearProjectDefault = useCallback(
    async (intendedProjectPath: string): Promise<void> => {
      if (defaultMutationInFlightRef.current) return;
      const supportsScopedDefaults = supportsScopedDefaultModelInheritance(
        providerViewRef.current,
        options.bundledRuntimeVersion
      );
      if (!supportsScopedDefaults) return;
      const projectContext = getProjectContextSnapshot();
      const normalizedIntendedProjectPath = normalizeProjectContextPath(intendedProjectPath);
      if (
        !normalizedIntendedProjectPath ||
        normalizedIntendedProjectPath !== projectContext.path ||
        normalizeProjectContextPath(providerViewRef.current?.projectPath) !==
          normalizedIntendedProjectPath
      ) {
        return;
      }
      defaultMutationInFlightRef.current = true;
      setClearingProjectDefault(true);
      setError(null);
      setErrorDiagnostics(null);
      setSuccessMessage(null);
      setWarningMessage(null);
      try {
        const response = await withUiTimeout(
          api.runtimeProviderManagement.clearProjectDefaultModel({
            ...connectionForm.runtimeProviderRequestContext(options.runtimeId, projectContext),
            projectPath: normalizedIntendedProjectPath,
          }),
          'Clear project default timed out',
          PROVIDER_UI_TIMEOUT_MS
        );
        if (!isProjectContextCurrent(projectContext)) return;
        if (response.error) {
          setError(response.error.message);
          setErrorDiagnostics(response.error.diagnostics ?? null);
          return;
        }
        const nextView = presentManagementView(
          response.view ?? projectClearedDefaultMutation(providerViewRef.current)
        );
        viewLoadRequestSeq.current += 1;
        setLoading(false);
        setView(nextView);
        setSelectedModelId(nextView?.defaultModel ?? null);
        setModels((current) =>
          current.map((model) => ({ ...model, default: model.modelId === nextView?.defaultModel }))
        );
        const translatedOpenCodeDefault = t('runtimeProvider.summary.defaultModel', { model: '' })
          .trim()
          .replace(/[:：]\s*$/u, '');
        const success = `${t('runtimeProvider.defaults.thisProject')}: ${t(
          'runtimeProvider.defaults.inherits'
        )} ${nextView?.defaultModel ?? translatedOpenCodeDefault}`;
        let refreshed = true;
        try {
          refreshed = (await onProviderChanged?.('configuration')) !== false;
        } catch {
          refreshed = false;
        }
        if (!isProjectContextCurrent(projectContext)) return;
        if (refreshed) setSuccessMessage(success);
        else setWarningMessage(formatPostOperationRefreshWarning(success));
      } catch (clearError) {
        if (!isProjectContextCurrent(projectContext)) return;
        setError(
          clearError instanceof Error ? clearError.message : 'Failed to clear project default'
        );
      } finally {
        defaultMutationInFlightRef.current = false;
        setClearingProjectDefault(false);
      }
    },
    [
      getProjectContextSnapshot,
      isProjectContextCurrent,
      onProviderChanged,
      options.bundledRuntimeVersion,
      options.runtimeId,
      t,
    ]
  );

  const selectProvider = useCallback(
    (providerId: string): void => {
      setupFormRequestSeq.current += 1;
      connectAttemptRef.current += 1;
      setSavingProviderId(null);
      setSelectedProviderId(providerId);
      resetConnectionForm({ loading: true });
      void cancelActiveOAuthBestEffort();
      if (activeModelPickerProviderRef.current !== providerId) {
        closeModelPickerState();
      }
    },
    [cancelActiveOAuthBestEffort, closeModelPickerState, resetConnectionForm]
  );

  useEffect(() => {
    if (!options.enabled) {
      return;
    }

    const initialProviderId = options.initialProviderId?.trim();
    if (!initialProviderId) {
      return;
    }

    const initialAction = options.initialProviderAction ?? 'select';
    updateProviderQuery(initialProviderId);
    if (
      (initialAction === 'connect' || initialAction === 'reconnect') &&
      directorySupported &&
      !directoryLoaded &&
      !directoryError
    ) {
      return;
    }
    const initialKey = `${initialProviderId}:${initialAction}`;
    if (appliedInitialProviderRef.current === initialKey) {
      return;
    }

    appliedInitialProviderRef.current = initialKey;

    if (initialAction === 'connect' || initialAction === 'reconnect') {
      startConnection(initialProviderId, initialAction);
      return;
    }

    selectProvider(initialProviderId);
  }, [
    directoryError,
    directoryLoaded,
    directorySupported,
    options.enabled,
    options.initialProviderAction,
    options.initialProviderId,
    selectProvider,
    startConnection,
    updateProviderQuery,
  ]);
  const currentCompletion = completedFrameRef.current === connectFrameRef.current.epoch;
  const state = useMemo<RuntimeProviderManagementState>(
    () => ({
      view,
      providers: view?.providers ?? [],
      selectedProviderId,
      providerQuery,
      directoryLoading,
      directoryRefreshing,
      directoryError,
      directoryErrorDiagnostics,
      directoryEntries,
      directoryTotalCount,
      directoryNextCursor,
      directoryLoaded,
      directorySummary,
      directorySelectedProviderId,
      directorySupported,
      activeFormProviderId,
      connectionIntent,
      setupForm,
      setupFormLoading,
      setupFormError,
      setupFormErrorDiagnostics,
      setupSubmitError,
      setupSubmitErrorDiagnostics,
      setupMetadata,
      apiKeyValue,
      selectedAuthOptionId,
      oauthProgress,
      oauthCodeValue,
      modelPickerProviderId,
      modelPickerMode,
      modelQuery,
      models,
      modelsLoading,
      modelsLoadingMore,
      modelsTotalCount,
      modelsNextCursor,
      modelsError,
      modelsErrorDiagnostics,
      selectedModelId,
      testingModelIds,
      cancelledModelTestIds,
      modelTestStartedAt,
      savingDefaultModelId,
      clearingProjectDefault,
      modelResults,
      loading,
      savingProviderId,
      error,
      errorDiagnostics,
      successMessage,
      ...presentCompletedConnection(completedConnection, warningMessage, currentCompletion),
    }),
    [
      activeFormProviderId,
      connectionIntent,
      clearingProjectDefault,
      apiKeyValue,
      selectedAuthOptionId,
      oauthProgress,
      oauthCodeValue,
      setupForm,
      setupFormErrorDiagnostics,
      setupFormError,
      setupFormLoading,
      setupSubmitErrorDiagnostics,
      setupSubmitError,
      setupMetadata,
      directoryEntries,
      directoryError,
      directoryErrorDiagnostics,
      directoryLoaded,
      directorySummary,
      directoryLoading,
      directoryNextCursor,
      directoryRefreshing,
      directorySelectedProviderId,
      directorySupported,
      directoryTotalCount,
      error,
      errorDiagnostics,
      loading,
      modelPickerMode,
      modelPickerProviderId,
      modelQuery,
      modelResults,
      models,
      modelsErrorDiagnostics,
      modelsError,
      modelsLoading,
      modelsLoadingMore,
      modelsNextCursor,
      modelsTotalCount,
      providerQuery,
      savingDefaultModelId,
      savingProviderId,
      selectedModelId,
      selectedProviderId,
      successMessage,
      warningMessage,
      completedConnection,
      currentCompletion,
      testingModelIds,
      cancelledModelTestIds,
      modelTestStartedAt,
      view,
    ]
  );
  const actions = useMemo<RuntimeProviderManagementActions>(
    () => ({
      refresh,
      selectProvider,
      setProviderQuery: updateProviderQuery,
      loadMoreDirectory,
      refreshDirectory,
      acknowledgeCompletedConnection,
      hydrateDirectory,
      selectDirectoryProvider,
      searchAllProviders,
      startConnect,
      startReconnect,
      cancelConnect,
      setApiKeyValue: updateApiKeyValue,
      setAuthOption,
      setSetupMetadataValue,
      setOAuthCodeValue,
      submitOAuthCode,
      submitConnect,
      forgetProvider,
      openProviderCredentialPage,
      openOAuthAuthorizationUrl,
      openModelPicker,
      closeModelPicker: closeModelPickerState,
      setModelQuery: updateModelQuery,
      loadMoreModels,
      selectModel: setSelectedModelId,
      useModelForNewTeams,
      testModel,
      stopModelTest,
      setDefaultModel,
      clearProjectDefault,
    }),
    [
      cancelConnect,
      closeModelPickerState,
      forgetProvider,
      hydrateDirectory,
      loadMoreDirectory,
      loadMoreModels,
      openProviderCredentialPage,
      openOAuthAuthorizationUrl,
      openModelPicker,
      refresh,
      refreshDirectory,
      acknowledgeCompletedConnection,
      searchAllProviders,
      selectDirectoryProvider,
      selectProvider,
      setDefaultModel,
      clearProjectDefault,
      setSetupMetadataValue,
      setAuthOption,
      startConnect,
      startReconnect,
      submitConnect,
      submitOAuthCode,
      testModel,
      stopModelTest,
      updateApiKeyValue,
      updateModelQuery,
      updateProviderQuery,
      useModelForNewTeams,
    ]
  );

  return [
    renderedProjectPath === currentProjectPath && renderedRuntimeRevision === settledRuntimeRevision
      ? state
      : maskRuntimeProviderStateForScope(state),
    actions,
  ];
}

export type {
  RuntimeProviderChangeKind,
  RuntimeProviderConnectOutcome,
  RuntimeProviderManagementActions,
  RuntimeProviderManagementState,
  RuntimeProviderModelPickerMode,
} from './runtimeProviderManagementTypes';
