import { testRepairPhase } from './testRepairPhases';
/**
 * CLI Installer slice — manages CLI installation status and install/update progress.
 */
import {
  type AnalyticsErrorClass,
  type AnalyticsProviderCheckReason,
  type AnalyticsProviderReadinessState,
  classifyAnalyticsError,
  elapsedMsSince,
  recordProviderReadinessStateObserved,
  recordRuntimeInstallEnd,
} from '@renderer/analytics/productAnalytics';
import { api } from '@renderer/api';
import { isGeminiUiFrozen } from '@renderer/utils/geminiUiFreeze';
import { isTeamProviderModelCatalogFresh } from '@renderer/utils/teamModelAvailability';
import { CLI_PROVIDER_STATUS_DEFERRED_MESSAGE } from '@shared/types/cliInstaller';
import { createLogger } from '@shared/utils/logger';
import { createDefaultCliExtensionCapabilities } from '@shared/utils/providerExtensionCapabilities';

import {
  getProviderDisplayName,
  isMultimodelCliStatus,
  reconcileCliProviderSnapshot,
  revokeProviderLaunchAuthority,
  settleCliProviderStatusLoading,
  settleOpenCodePartialStatus,
  shouldRetryCliProviderStatusCheck,
} from './cliInstallerStatusReconciliation';
import {
  applyCliProviderAuthState,
  type CliProviderStatusRead,
  createCliProviderStatusOwnership,
  getCliProviderStatusScopeKey,
  invalidateCliProviderScopeReads,
  setBoundedScopedProviderStatus,
} from './cliProviderStatusScope';
import { createCodexRuntimeStatusActions } from './codexRuntimeStatusActions';
import { captureOpenCodeMetadataRead } from './openCodeMetadataPublication';
import { createOpenCodeRuntimeActions } from './openCodeRuntimeActions';

import type { AppState } from '../types';
import type { CodexRuntimeStatus } from '@features/codex-runtime-installer/contracts';
import type {
  CliInstallationStatus,
  CliProviderId,
  CliProviderStatus,
  CliProviderStatusCheckErrorCode,
  OpenCodeRuntimeInstallOptions,
  OpenCodeRuntimeStatus,
} from '@shared/types';
import type { StateCreator } from 'zustand';

export {
  CLI_PROVIDER_STATUS_SCOPE_CACHE_LIMIT,
  getCliProviderStatusScopeKey,
} from './cliProviderStatusScope';

const logger = createLogger('Store:cliInstaller');

const OPENCODE_PROVIDER_INSTALL_REFRESH_ATTEMPTS = 3;
const OPENCODE_PROVIDER_INSTALL_REFRESH_RETRY_DELAY_MS = 700;
const CODEX_PROVIDER_INSTALL_REFRESH_ATTEMPTS = 3;
const CODEX_PROVIDER_INSTALL_REFRESH_RETRY_DELAY_MS = 700;
const CODEX_CATALOG_LOADING_REFRESH_ATTEMPTS = 6;
const CODEX_CATALOG_LOADING_REFRESH_RETRY_DELAY_MS = 5_000;

export const MULTIMODEL_PROVIDER_IDS: CliProviderId[] = isGeminiUiFrozen()
  ? ['anthropic', 'codex', 'opencode']
  : ['anthropic', 'codex', 'gemini', 'opencode'];
const MULTIMODEL_PROVIDER_ID_SET = new Set<CliProviderId>(MULTIMODEL_PROVIDER_IDS);

export interface CliProviderStatusFetchOptions {
  silent?: boolean;
  epoch?: number;
  verifyModels?: boolean;
  requireModelList?: boolean;
  checkReason?: AnalyticsProviderCheckReason;
  projectPath?: string | null;
}

function isActiveMultimodelProviderId(providerId: CliProviderId): boolean {
  return MULTIMODEL_PROVIDER_ID_SET.has(providerId);
}

export function createLoadingMultimodelCliStatus(): CliInstallationStatus {
  const providers: CliProviderStatus[] = MULTIMODEL_PROVIDER_IDS.map((providerId) => ({
    providerId,
    displayName: getProviderDisplayName(providerId),
    supported: false,
    authenticated: false,
    authMethod: null,
    verificationState: 'unknown' as const,
    statusCheckOutcome: 'pending' as const,
    modelVerificationState: 'idle' as const,
    modelCatalogRefreshState: 'idle' as const,
    statusMessage: 'Checking...',
    models: [],
    modelAvailability: [],
    canLoginFromUi: providerId !== 'opencode',
    capabilities: {
      teamLaunch: false,
      oneShot: false,
      extensions: createDefaultCliExtensionCapabilities(),
    },
    backend: null,
  }));

  return {
    flavor: 'agent_teams_orchestrator',
    displayName: 'Multimodel runtime',
    supportsSelfUpdate: false,
    showVersionDetails: false,
    showBinaryPath: false,
    installed: true,
    installedVersion: null,
    binaryPath: null,
    launchError: null,
    latestVersion: null,
    updateAvailable: false,
    authLoggedIn: false,
    authStatusChecking: true,
    authMethod: null,
    providers,
  };
}

function isModelOnlyFallbackProviderStatus(provider: CliProviderStatus | undefined): boolean {
  if (!provider) {
    return false;
  }

  if (provider.statusCheckOutcome === 'model_only') return true;

  return (
    provider.supported === false &&
    provider.authenticated === false &&
    provider.authMethod === null &&
    provider.verificationState === 'unknown' &&
    provider.models.length > 0 &&
    provider.backend == null &&
    (provider.availableBackends?.length ?? 0) === 0 &&
    provider.capabilities.teamLaunch === false
  );
}

function isOpenCodeSummaryOnlyCatalogStatus(provider: CliProviderStatus | undefined): boolean {
  return (
    provider?.providerId === 'opencode' &&
    provider.modelCatalog?.providerId !== 'opencode' &&
    provider.modelCatalogRefreshState !== 'error' &&
    provider.runtimeCapabilities?.modelCatalog?.dynamic === true
  );
}

function isDeferredMultimodelProviderStatus(provider: CliProviderStatus | undefined): boolean {
  if (provider?.statusCheckOutcome === 'pending') return true;

  return (
    provider?.supported === false &&
    provider.authenticated === false &&
    provider.authMethod === null &&
    provider.verificationState === 'unknown' &&
    (provider.statusMessage === CLI_PROVIDER_STATUS_DEFERRED_MESSAGE ||
      provider.statusMessage === 'Checking...')
  );
}

function isHydratedMultimodelProviderStatus(provider: CliProviderStatus | undefined): boolean {
  if (!provider) {
    return false;
  }

  if (isDeferredMultimodelProviderStatus(provider)) {
    return false;
  }

  if (isModelOnlyFallbackProviderStatus(provider)) {
    return false;
  }

  if (isOpenCodeSummaryOnlyCatalogStatus(provider)) {
    return false;
  }

  return !(
    provider.supported === false &&
    provider.authenticated === false &&
    provider.authMethod === null &&
    provider.verificationState === 'unknown' &&
    provider.statusMessage === 'Checking...' &&
    provider.models.length === 0 &&
    provider.backend == null &&
    (provider.availableBackends?.length ?? 0) === 0
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getProviderStatus(
  status: CliInstallationStatus | null | undefined,
  providerId: CliProviderId
): CliProviderStatus | undefined {
  return status?.providers.find((provider) => provider.providerId === providerId);
}

function isCodexCatalogLoadingSnapshot(provider: CliProviderStatus | undefined): boolean {
  return (
    provider?.providerId === 'codex' &&
    provider.modelCatalog?.status !== 'ready' &&
    provider.modelCatalogRefreshState === 'loading' &&
    provider.runtimeCapabilities?.modelCatalog?.dynamic === true
  );
}

function hasOpenCodeModels(provider: CliProviderStatus | undefined): boolean {
  return (
    provider?.providerId === 'opencode' &&
    provider.statusCheckOutcome !== 'pending' &&
    provider.statusCheckOutcome !== 'transient_error' &&
    (provider.statusCheckErrorCode == null ||
      (provider.statusCheckOutcome === 'model_only' &&
        provider.statusCheckErrorCode === 'partial_response')) &&
    provider.models.length > 0 &&
    !isOpenCodeSummaryOnlyCatalogStatus(provider)
  );
}

function hasCodexRuntimeReady(provider: CliProviderStatus | undefined): boolean {
  return (
    provider?.providerId === 'codex' &&
    provider.availableBackends?.some((backend) => backend.id === 'codex-native') === true
  );
}

export function getIncompleteMultimodelProviderIds(
  status: CliInstallationStatus | null
): CliProviderId[] {
  if (status?.flavor !== 'agent_teams_orchestrator' || !status.installed) {
    return [];
  }

  return status.providers
    .filter(
      (provider) =>
        isActiveMultimodelProviderId(provider.providerId) &&
        !isHydratedMultimodelProviderStatus(provider)
    )
    .map((provider) => provider.providerId);
}

export function getModelOnlyFallbackProviderIds(
  status: CliInstallationStatus | null
): CliProviderId[] {
  if (status?.flavor !== 'agent_teams_orchestrator' || !status.installed) {
    return [];
  }

  return status.providers
    .filter(
      (provider) =>
        isActiveMultimodelProviderId(provider.providerId) &&
        isModelOnlyFallbackProviderStatus(provider)
    )
    .map((provider) => provider.providerId);
}

export function reconcileMultimodelProviderLoading(
  status: CliInstallationStatus | null,
  currentLoading: Partial<Record<CliProviderId, boolean>>
): Partial<Record<CliProviderId, boolean>> {
  if (status?.flavor !== 'agent_teams_orchestrator' || !status.installed) {
    return {};
  }

  const incompleteProviderIds = new Set(getIncompleteMultimodelProviderIds(status));
  const providersById = new Map(
    status.providers.map((provider) => [provider.providerId, provider])
  );
  return MULTIMODEL_PROVIDER_IDS.reduce<Partial<Record<CliProviderId, boolean>>>(
    (nextLoading, providerId) => {
      const provider = providersById.get(providerId);
      return {
        ...nextLoading,
        [providerId]: provider
          ? currentLoading[providerId] === true && incompleteProviderIds.has(providerId)
          : currentLoading[providerId] === true,
      };
    },
    {}
  );
}

function areArraysEqual<T>(
  a: readonly T[],
  b: readonly T[],
  isEqual: (left: T, right: T) => boolean
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (!isEqual(a[i], b[i])) return false;
  }
  return true;
}

/**
 * Content-level equality for cloned IPC DTO values. The provider snapshot is
 * serialised by `CliInstallerService.cloneCliInstallationStatus()` and
 * `publishStatusSnapshot()` before reaching the renderer, so every nested
 * array/object arrives as a fresh reference even when nothing changed. These
 * values are plain JSON-serialisable DTOs, so a stringify-based comparator is
 * acceptable: false negatives are fine (we just produce a new merged status
 * unnecessarily), but false positives are not (we must never preserve stale
 * data).
 */
function areDtoValuesEqual<T>(a: T | null | undefined, b: T | null | undefined): boolean {
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  return JSON.stringify(a) === JSON.stringify(b);
}

function areExtensionCapabilitiesEqual(
  a: CliProviderStatus['capabilities']['extensions']['plugins'],
  b: CliProviderStatus['capabilities']['extensions']['plugins']
): boolean {
  if (a === b) return true;
  return (
    a.status === b.status &&
    a.ownership === b.ownership &&
    (a.reason ?? null) === (b.reason ?? null)
  );
}

function areProviderCapabilitiesEqual(
  a: CliProviderStatus['capabilities'],
  b: CliProviderStatus['capabilities']
): boolean {
  if (a === b) return true;
  return (
    a.teamLaunch === b.teamLaunch &&
    a.oneShot === b.oneShot &&
    areExtensionCapabilitiesEqual(a.extensions.plugins, b.extensions.plugins) &&
    areExtensionCapabilitiesEqual(a.extensions.mcp, b.extensions.mcp) &&
    areExtensionCapabilitiesEqual(a.extensions.skills, b.extensions.skills) &&
    areExtensionCapabilitiesEqual(a.extensions.apiKeys, b.extensions.apiKeys)
  );
}

function areProviderBackendsEqual(
  a: CliProviderStatus['backend'],
  b: CliProviderStatus['backend']
): boolean {
  if (a === b) return true;
  if (a == null || b == null) return false;
  return (
    a.kind === b.kind &&
    a.label === b.label &&
    (a.endpointLabel ?? null) === (b.endpointLabel ?? null) &&
    (a.projectId ?? null) === (b.projectId ?? null) &&
    (a.authMethodDetail ?? null) === (b.authMethodDetail ?? null)
  );
}

/**
 * Content-level equality check for a single CliProviderStatus.
 *
 * Compares all scalar fields explicitly, the well-typed nested structures
 * (capabilities, backend) via dedicated comparators, and the cloned DTO
 * fields (modelCatalog, modelAvailability, runtimeCapabilities,
 * subscriptionRateLimits, connection, availableBackends,
 * externalRuntimeDiagnostics) by content. This is necessary because the
 * IPC path (`CliInstallerService.cloneCliInstallationStatus()` then
 * `publishStatusSnapshot()`) hands the renderer freshly-deserialised
 * provider objects on every tick — reference equality on those nested
 * fields would never hold even when the snapshot is structurally identical.
 */
function areProviderStatusContentEqual(a: CliProviderStatus, b: CliProviderStatus): boolean {
  if (a === b) return true;
  return (
    a.providerId === b.providerId &&
    a.displayName === b.displayName &&
    a.supported === b.supported &&
    a.authenticated === b.authenticated &&
    a.authMethod === b.authMethod &&
    a.effectiveDefaultModel === b.effectiveDefaultModel &&
    a.verificationState === b.verificationState &&
    (a.statusCheckOutcome ?? null) === (b.statusCheckOutcome ?? null) &&
    (a.statusCheckErrorCode ?? null) === (b.statusCheckErrorCode ?? null) &&
    a.teamLaunchAuthorityRestriction === b.teamLaunchAuthorityRestriction &&
    (a.modelVerificationState ?? null) === (b.modelVerificationState ?? null) &&
    (a.modelCatalogRefreshState ?? null) === (b.modelCatalogRefreshState ?? null) &&
    (a.statusMessage ?? null) === (b.statusMessage ?? null) &&
    (a.detailMessage ?? null) === (b.detailMessage ?? null) &&
    a.canLoginFromUi === b.canLoginFromUi &&
    (a.selectedBackendId ?? null) === (b.selectedBackendId ?? null) &&
    (a.resolvedBackendId ?? null) === (b.resolvedBackendId ?? null) &&
    areArraysEqual(a.models, b.models, (left, right) => left === right) &&
    areProviderCapabilitiesEqual(a.capabilities, b.capabilities) &&
    areProviderBackendsEqual(a.backend ?? null, b.backend ?? null) &&
    areDtoValuesEqual(a.modelCatalog ?? null, b.modelCatalog ?? null) &&
    areDtoValuesEqual(a.modelAvailability ?? [], b.modelAvailability ?? []) &&
    areDtoValuesEqual(a.runtimeCapabilities ?? null, b.runtimeCapabilities ?? null) &&
    areDtoValuesEqual(a.subscriptionRateLimits ?? null, b.subscriptionRateLimits ?? null) &&
    areDtoValuesEqual(a.connection ?? null, b.connection ?? null) &&
    areDtoValuesEqual(a.availableBackends ?? [], b.availableBackends ?? []) &&
    areDtoValuesEqual(a.externalRuntimeDiagnostics ?? [], b.externalRuntimeDiagnostics ?? [])
  );
}

function isCliInstallationStatusContentEqual(
  a: CliInstallationStatus,
  b: CliInstallationStatus
): boolean {
  return (
    a.flavor === b.flavor &&
    a.displayName === b.displayName &&
    a.supportsSelfUpdate === b.supportsSelfUpdate &&
    a.showVersionDetails === b.showVersionDetails &&
    a.showBinaryPath === b.showBinaryPath &&
    a.installed === b.installed &&
    a.installedVersion === b.installedVersion &&
    a.binaryPath === b.binaryPath &&
    (a.launchError ?? null) === (b.launchError ?? null) &&
    a.latestVersion === b.latestVersion &&
    a.updateAvailable === b.updateAvailable &&
    a.authLoggedIn === b.authLoggedIn &&
    a.authStatusChecking === b.authStatusChecking &&
    a.authMethod === b.authMethod &&
    areArraysEqual(a.providers, b.providers, Object.is)
  );
}

function reconcileCliInstallationStatus(
  current: CliInstallationStatus | null,
  incoming: CliInstallationStatus
): CliInstallationStatus {
  if (incoming.flavor !== 'agent_teams_orchestrator') {
    if (current && isCliInstallationStatusContentEqual(current, incoming)) {
      return current;
    }
    return incoming;
  }
  const currentProvidersById = new Map(
    current?.flavor === 'agent_teams_orchestrator'
      ? current.providers.map((provider) => [provider.providerId, provider])
      : []
  );
  const incomingProviderIds = new Set(incoming.providers.map((provider) => provider.providerId));
  const providers = incoming.providers.map((incomingProvider) => {
    const currentProvider = currentProvidersById.get(incomingProvider.providerId);
    const reconciledProvider = reconcileCliProviderSnapshot(currentProvider, incomingProvider);
    // Preserve the current reference when content is identical so the
    // providers array stays reference-stable across steady-state IPC polls.
    if (currentProvider && areProviderStatusContentEqual(currentProvider, reconciledProvider)) {
      return currentProvider;
    }
    return reconciledProvider;
  });

  for (const currentProvider of current?.flavor === 'agent_teams_orchestrator'
    ? current.providers
    : []) {
    if (
      !incomingProviderIds.has(currentProvider.providerId) &&
      isActiveMultimodelProviderId(currentProvider.providerId) &&
      isHydratedMultimodelProviderStatus(currentProvider)
    ) {
      providers.push(revokeProviderLaunchAuthority(currentProvider));
    }
  }

  const authenticatedProvider = getAuthenticatedProvider(providers);

  const mergedProviders =
    current?.flavor === 'agent_teams_orchestrator' &&
    areArraysEqual(providers, current.providers, Object.is)
      ? current.providers
      : providers;

  const merged: CliInstallationStatus = {
    ...incoming,
    providers: mergedProviders,
    authLoggedIn: mergedProviders.some(
      (provider) => isActiveMultimodelProviderId(provider.providerId) && provider.authenticated
    ),
    authMethod: authenticatedProvider?.authMethod ?? null,
  };

  if (current && isCliInstallationStatusContentEqual(current, merged)) {
    return current;
  }

  return merged;
}

export function reconcileCliStatus(
  current: CliInstallationStatus | null,
  incoming: CliInstallationStatus
): CliInstallationStatus;
export function reconcileCliStatus(
  current: CliProviderStatus | undefined,
  incoming: CliProviderStatus
): CliProviderStatus;
/** Reconciles global, scoped, and IPC provider snapshots through one policy. */
export function reconcileCliStatus(
  current: CliInstallationStatus | CliProviderStatus | null | undefined,
  incoming: CliInstallationStatus | CliProviderStatus
): CliInstallationStatus | CliProviderStatus {
  if ('providers' in incoming) {
    return reconcileCliInstallationStatus(
      current && 'providers' in current ? current : null,
      incoming
    );
  }
  return reconcileCliProviderSnapshot(
    current && !('providers' in current) ? current : undefined,
    incoming
  );
}

interface ProviderReadinessSnapshot {
  readinessState: AnalyticsProviderReadinessState;
  authenticated: boolean;
  authMethod: string | null;
  verificationState: CliProviderStatus['verificationState'];
  providerSupported: boolean;
  launchCapable: boolean;
  errorClass: AnalyticsErrorClass;
}

function getProviderStatusErrorClass(provider: CliProviderStatus | null): AnalyticsErrorClass {
  if (!provider) {
    return 'unknown';
  }
  if (provider.authenticated && provider.verificationState === 'verified') {
    return 'none';
  }
  const errorClass = classifyAnalyticsError(
    `${provider.statusMessage ?? ''} ${provider.detailMessage ?? ''}`
  );
  if (errorClass !== 'unknown') {
    return errorClass;
  }
  return provider.verificationState === 'error' || provider.verificationState === 'offline'
    ? 'unknown'
    : 'none';
}

function buildProviderReadinessSnapshot(
  provider: CliProviderStatus | null,
  errorClassOverride?: AnalyticsErrorClass
): ProviderReadinessSnapshot {
  const errorClass = errorClassOverride ?? getProviderStatusErrorClass(provider);
  const verificationState = provider?.verificationState ?? 'error';
  const authenticated = provider?.authenticated === true;
  const providerSupported = provider?.supported === true;
  const launchCapable = provider?.capabilities.teamLaunch === true;

  let readinessState: AnalyticsProviderReadinessState;
  if (errorClass === 'runtime_missing') {
    readinessState = 'runtime_missing';
  } else if (
    verificationState === 'offline' ||
    errorClass === 'network' ||
    errorClass === 'timeout'
  ) {
    readinessState = 'temporarily_unavailable';
  } else if (authenticated && providerSupported && launchCapable && verificationState !== 'error') {
    readinessState = 'ready';
  } else if (
    errorClass === 'auth' ||
    (providerSupported && !authenticated && verificationState !== 'error')
  ) {
    readinessState = 'authentication_required';
  } else if (provider && (!providerSupported || !launchCapable)) {
    readinessState = 'configuration_required';
  } else {
    readinessState = 'error';
  }

  return {
    readinessState,
    authenticated,
    authMethod: provider?.authMethod ?? null,
    verificationState,
    providerSupported,
    launchCapable,
    errorClass,
  };
}

function providerReadinessSnapshotsMatch(
  previousSnapshot: ProviderReadinessSnapshot,
  nextSnapshot: ProviderReadinessSnapshot
): boolean {
  return (
    previousSnapshot.readinessState === nextSnapshot.readinessState &&
    previousSnapshot.authenticated === nextSnapshot.authenticated &&
    previousSnapshot.authMethod === nextSnapshot.authMethod &&
    previousSnapshot.verificationState === nextSnapshot.verificationState &&
    previousSnapshot.providerSupported === nextSnapshot.providerSupported &&
    previousSnapshot.launchCapable === nextSnapshot.launchCapable &&
    previousSnapshot.errorClass === nextSnapshot.errorClass
  );
}

function getFailedProviderCheckReadinessState(
  errorClass: AnalyticsErrorClass
): AnalyticsProviderReadinessState {
  if (errorClass === 'runtime_missing') return 'runtime_missing';
  if (errorClass === 'auth') return 'authentication_required';
  if (errorClass === 'network' || errorClass === 'timeout') {
    return 'temporarily_unavailable';
  }
  return 'error';
}

function recordProviderReadinessObservation(input: {
  providerId: CliProviderId;
  previousProvider: CliProviderStatus | undefined;
  nextProvider: CliProviderStatus | null;
  checkReason: AnalyticsProviderCheckReason;
  checkOutcome: 'completed' | 'failed';
  durationMs: number | null;
  errorClassOverride?: AnalyticsErrorClass;
}): void {
  const observedSnapshot = buildProviderReadinessSnapshot(
    input.nextProvider,
    input.errorClassOverride
  );
  const nextSnapshot =
    input.checkOutcome === 'failed'
      ? {
          ...observedSnapshot,
          readinessState: getFailedProviderCheckReadinessState(observedSnapshot.errorClass),
        }
      : observedSnapshot;
  const previousSnapshot = isHydratedMultimodelProviderStatus(input.previousProvider)
    ? buildProviderReadinessSnapshot(input.previousProvider ?? null)
    : null;
  const observationKind = !previousSnapshot
    ? 'initial'
    : providerReadinessSnapshotsMatch(previousSnapshot, nextSnapshot)
      ? 'unchanged'
      : 'changed';

  recordProviderReadinessStateObserved({
    provider: input.nextProvider?.providerId ?? input.providerId,
    readinessState: nextSnapshot.readinessState,
    previousReadinessState: previousSnapshot?.readinessState ?? 'unknown',
    observationKind,
    checkReason: input.checkReason,
    checkOutcome: input.checkOutcome,
    authenticated: nextSnapshot.authenticated,
    authMethod: nextSnapshot.authMethod,
    verificationState: nextSnapshot.verificationState,
    providerSupported: nextSnapshot.providerSupported,
    launchCapable: nextSnapshot.launchCapable,
    errorClass: nextSnapshot.errorClass,
    durationMs: input.durationMs,
  });
}

export async function refreshOpenCodeProviderStatusAfterRuntimeInstall(
  get: () => Pick<CliInstallerSlice, 'cliStatus' | 'fetchCliProviderStatus'>
): Promise<void> {
  if (!api.cliInstaller) {
    return;
  }

  for (let attempt = 1; attempt <= OPENCODE_PROVIDER_INSTALL_REFRESH_ATTEMPTS; attempt += 1) {
    testRepairPhase('provider-invalidate-start');
    await api.cliInstaller.invalidateStatus();
    testRepairPhase('provider-invalidate-ok');
    clearCliProviderStatusInFlight('opencode');
    testRepairPhase('provider-fetch-start');
    const refreshed = await get().fetchCliProviderStatus('opencode', {
      silent: false,
      requireModelList: true,
      checkReason: 'runtime_install',
    });
    testRepairPhase('provider-fetch-ok');

    if (refreshed && hasOpenCodeModels(getProviderStatus(get().cliStatus, 'opencode'))) {
      return;
    }

    if (attempt < OPENCODE_PROVIDER_INSTALL_REFRESH_ATTEMPTS) {
      await sleep(OPENCODE_PROVIDER_INSTALL_REFRESH_RETRY_DELAY_MS);
    }
  }
}

export async function refreshCodexProviderStatusAfterRuntimeInstall(
  get: () => Pick<
    CliInstallerSlice,
    'cliStatus' | 'fetchCliProviderStatus' | 'invalidateCliStatus'
  >,
  refreshOwner?: { epoch?: number }
): Promise<void> {
  if (!api.cliInstaller) return;

  for (let attempt = 1; attempt <= CODEX_PROVIDER_INSTALL_REFRESH_ATTEMPTS; attempt += 1) {
    // Capture our synchronous invalidation epoch before subscribers can start a newer owner.
    const epoch = cliStatusEpoch + 1;
    const recover = cliProviderStatusOwnership.captureRecovery('codex', get);
    if (refreshOwner) refreshOwner.epoch = epoch;
    try {
      await get().invalidateCliStatus();
    } catch (error) {
      recover();
      throw error;
    }
    if (epoch !== cliStatusEpoch) return;
    await get().fetchCliProviderStatus('codex', {
      silent: false,
      epoch,
      checkReason: 'runtime_install',
    });
    if (epoch !== cliStatusEpoch) return;

    if (hasCodexRuntimeReady(getProviderStatus(get().cliStatus, 'codex'))) {
      return;
    }

    if (attempt < CODEX_PROVIDER_INSTALL_REFRESH_ATTEMPTS) {
      await sleep(CODEX_PROVIDER_INSTALL_REFRESH_RETRY_DELAY_MS);
      if (epoch !== cliStatusEpoch) return;
    }
  }
}

function hasActiveProviderStatusLoading(
  providerLoading: Partial<Record<CliProviderId, boolean>>
): boolean {
  return MULTIMODEL_PROVIDER_IDS.some((providerId) => providerLoading[providerId] === true);
}

function getAuthenticatedProvider(providers: CliProviderStatus[]): CliProviderStatus | null {
  return (
    providers.find(
      (provider) => isActiveMultimodelProviderId(provider.providerId) && provider.authenticated
    ) ?? null
  );
}

function buildMultimodelCliAuthState(params: {
  status: CliInstallationStatus;
  providers?: CliProviderStatus[];
  providerLoading?: Partial<Record<CliProviderId, boolean>>;
}): Pick<CliInstallationStatus, 'authLoggedIn' | 'authMethod' | 'authStatusChecking'> {
  const providers = params.providers ?? params.status.providers;
  const providerLoading = params.providerLoading ?? {};
  const authenticatedProvider = getAuthenticatedProvider(providers);

  return {
    authLoggedIn: providers.some(
      (provider) => isActiveMultimodelProviderId(provider.providerId) && provider.authenticated
    ),
    authMethod: authenticatedProvider?.authMethod ?? null,
    authStatusChecking: params.status.installed && hasActiveProviderStatusLoading(providerLoading),
  };
}

function buildCliProviderLoadingState(
  cliStatus: CliInstallationStatus | null,
  cliProviderStatusLoading: Partial<Record<CliProviderId, boolean>>
) {
  return {
    cliProviderStatusLoading,
    cliStatus: isMultimodelCliStatus(cliStatus)
      ? applyCliProviderAuthState(
          cliStatus,
          buildMultimodelCliAuthState({
            status: cliStatus,
            providerLoading: cliProviderStatusLoading,
          })
        )
      : cliStatus,
  };
}

function createProviderStatusErrorSnapshot(params: {
  providerId: CliProviderId;
  message: string;
  errorCode: CliProviderStatusCheckErrorCode;
}): CliProviderStatus {
  const currentProvider =
    createLoadingMultimodelCliStatus().providers.find(
      (provider) => provider.providerId === params.providerId
    ) ??
    ({
      providerId: params.providerId,
      displayName: getProviderDisplayName(params.providerId),
      supported: false,
      authenticated: false,
      authMethod: null,
      verificationState: 'unknown',
      modelVerificationState: 'idle',
      modelCatalogRefreshState: 'idle',
      statusMessage: 'Checking...',
      models: [],
      modelAvailability: [],
      canLoginFromUi: params.providerId !== 'opencode',
      capabilities: {
        teamLaunch: false,
        oneShot: false,
        extensions: createDefaultCliExtensionCapabilities(),
      },
      backend: null,
    } satisfies CliProviderStatus);

  const errorProvider: CliProviderStatus = {
    ...currentProvider,
    providerId: params.providerId,
    displayName: currentProvider.displayName ?? getProviderDisplayName(params.providerId),
    authenticated: false,
    authMethod: null,
    verificationState: 'error' as const,
    statusCheckOutcome: 'transient_error' as const,
    statusCheckErrorCode: params.errorCode,
    modelCatalogRefreshState: 'error' as const,
    statusMessage: params.message,
    detailMessage: null,
  };

  return errorProvider;
}

function getProviderStatusErrorCode(error: unknown): CliProviderStatusCheckErrorCode {
  switch (classifyAnalyticsError(error)) {
    case 'timeout':
      return 'timeout';
    default:
      return 'unavailable';
  }
}

// Slice Interface

export interface CliInstallerSlice {
  // State
  cliStatus: CliInstallationStatus | null;
  cliStatusLoading: boolean;
  cliProviderStatusLoading: Partial<Record<CliProviderId, boolean>>;
  codexStatusRecoveryPending: boolean;
  cliProviderStatusByScope: Readonly<Record<string, CliProviderStatus>>;
  cliProviderStatusScopeRevision: number;
  cliStatusError: string | null;
  cliInstallerState:
    | 'idle'
    | 'checking'
    | 'downloading'
    | 'verifying'
    | 'installing'
    | 'completed'
    | 'error';
  cliDownloadProgress: number;
  cliDownloadTransferred: number;
  cliDownloadTotal: number;
  cliInstallerError: string | null;
  cliInstallerDetail: string | null;
  cliInstallerLogs: string[];
  cliInstallerRawChunks: string[];
  cliCompletedVersion: string | null;
  openCodeRuntimeStatus: OpenCodeRuntimeStatus | null;
  openCodeRuntimeStatusLoading: boolean;
  openCodeRuntimeError: string | null;
  codexRuntimeStatus: CodexRuntimeStatus | null;
  codexRuntimeStatusLoading: boolean;
  codexRuntimeError: string | null;

  // Actions
  bootstrapCliStatus: (options?: {
    multimodelEnabled?: boolean;
    providerStatusMode?: 'full' | 'defer';
    isActive?: () => boolean;
  }) => Promise<void>;
  fetchCliStatus: () => Promise<void>;
  fetchCliProviderStatus: (
    providerId: CliProviderId,
    options?: CliProviderStatusFetchOptions
  ) => Promise<boolean>;
  invalidateCliProviderModelCatalog: (options?: { scopedOnly?: boolean }) => void;
  invalidateCliStatus: () => Promise<void>;
  installCli: () => void;
  fetchOpenCodeRuntimeStatus: () => Promise<void>;
  applyOpenCodeRuntimeProgress: (status: OpenCodeRuntimeStatus) => void;
  installOpenCodeRuntime: (options?: OpenCodeRuntimeInstallOptions) => Promise<void>;
  invalidateOpenCodeRuntimeStatus: (mode?: 'cache-only') => Promise<void>;
  fetchCodexRuntimeStatus: () => Promise<void>;
  installCodexRuntime: () => Promise<void>;
  invalidateCodexRuntimeStatus: () => Promise<void>;
}

let cliStatusInFlight: Promise<void> | null = null;
const cliProviderStatusInFlight = new Map<string, Promise<boolean>>();
const cliProviderStatusReads = new WeakMap<Promise<boolean>, CliProviderStatusRead>();
let cliStatusEpoch = 0;
let pendingCliStatusInvalidation: number | null = null;
let cliProviderStatusGeneration = 0;
const cliProviderStatusActiveRequestIds = new Map<string, number>();
const cliProviderStatusOwnership = createCliProviderStatusOwnership(
  cliProviderStatusInFlight,
  cliProviderStatusReads,
  cliProviderStatusActiveRequestIds,
  () => ({ epoch: cliStatusEpoch, generation: cliProviderStatusGeneration })
);
const clearCliProviderStatusInFlight = cliProviderStatusOwnership.clear;
const codexCatalogLoadingRefreshAttempts = new Map<CliProviderId, number>();
const codexCatalogLoadingRefreshTimers = new Map<CliProviderId, ReturnType<typeof setTimeout>>();
const codexCatalogLoadingRefreshActive = new Map<CliProviderId, (() => boolean) | undefined>();

function clearCodexCatalogLoadingRefresh(providerId: CliProviderId): void {
  const timer = codexCatalogLoadingRefreshTimers.get(providerId);
  if (timer) {
    clearTimeout(timer);
    codexCatalogLoadingRefreshTimers.delete(providerId);
  }
  codexCatalogLoadingRefreshAttempts.delete(providerId);
  codexCatalogLoadingRefreshActive.delete(providerId);
}

function scheduleCodexCatalogLoadingRefresh(
  get: () => Pick<CliInstallerSlice, 'cliStatus' | 'fetchCliProviderStatus'>,
  providerId: CliProviderId,
  isActive?: () => boolean
): void {
  if (isActive?.() === false) return;
  const provider = getProviderStatus(get().cliStatus, providerId);
  if (!isCodexCatalogLoadingSnapshot(provider)) {
    clearCodexCatalogLoadingRefresh(providerId);
    return;
  }

  // An active startup may take over a retry queued by an earlier disposed mount.
  codexCatalogLoadingRefreshActive.set(providerId, isActive);
  if (codexCatalogLoadingRefreshTimers.has(providerId)) {
    return;
  }

  const attempts = codexCatalogLoadingRefreshAttempts.get(providerId) ?? 0;
  if (attempts >= CODEX_CATALOG_LOADING_REFRESH_ATTEMPTS) {
    return;
  }

  codexCatalogLoadingRefreshAttempts.set(providerId, attempts + 1);
  const timer = setTimeout(() => {
    codexCatalogLoadingRefreshTimers.delete(providerId);
    const canRefresh = codexCatalogLoadingRefreshActive.get(providerId);
    codexCatalogLoadingRefreshActive.delete(providerId);
    if (canRefresh?.() === false) {
      codexCatalogLoadingRefreshAttempts.delete(providerId);
      return;
    }
    const latestProvider = getProviderStatus(get().cliStatus, providerId);
    if (!isCodexCatalogLoadingSnapshot(latestProvider)) {
      codexCatalogLoadingRefreshAttempts.delete(providerId);
      return;
    }

    void get().fetchCliProviderStatus(providerId, { silent: true });
  }, CODEX_CATALOG_LOADING_REFRESH_RETRY_DELAY_MS);
  (timer as ReturnType<typeof setTimeout> & { unref?: () => void }).unref?.();
  codexCatalogLoadingRefreshTimers.set(providerId, timer);
}

function scheduleCodexCatalogLoadingRefreshes(
  get: () => Pick<CliInstallerSlice, 'cliStatus' | 'fetchCliProviderStatus'>,
  isActive?: () => boolean
): void {
  scheduleCodexCatalogLoadingRefresh(get, 'codex', isActive);
}

// Slice Creator

export const createCliInstallerSlice: StateCreator<AppState, [], [], CliInstallerSlice> = (
  set,
  get
) => ({
  // Initial state
  cliStatus: null,
  cliStatusLoading: false,
  cliProviderStatusLoading: {},
  codexStatusRecoveryPending: false,
  cliProviderStatusByScope: {},
  cliProviderStatusScopeRevision: 0,
  cliStatusError: null,
  cliInstallerState: 'idle',
  cliDownloadProgress: 0,
  cliDownloadTransferred: 0,
  cliDownloadTotal: 0,
  cliInstallerError: null,
  cliInstallerDetail: null,
  cliInstallerLogs: [],
  cliInstallerRawChunks: [],
  cliCompletedVersion: null,
  openCodeRuntimeStatus: null,
  openCodeRuntimeStatusLoading: false,
  openCodeRuntimeError: null,
  codexRuntimeStatus: null,
  codexRuntimeStatusLoading: false,
  codexRuntimeError: null,

  bootstrapCliStatus: async (options) => {
    if (!api.cliInstaller) return;
    const multimodelEnabled = options?.multimodelEnabled ?? true;
    const providerStatusMode = options?.providerStatusMode ?? 'full';
    const hydrateProviders = providerStatusMode !== 'defer';
    if (!multimodelEnabled) {
      return get().fetchCliStatus();
    }

    const metadataRead = captureOpenCodeMetadataRead(get);
    const epoch = ++cliStatusEpoch;
    get().invalidateCliProviderModelCatalog({ scopedOnly: true });
    const currentStatus = get().cliStatus;
    const initialStatus =
      currentStatus?.flavor === 'agent_teams_orchestrator'
        ? currentStatus
        : createLoadingMultimodelCliStatus();
    const providerLoading = Object.fromEntries(
      MULTIMODEL_PROVIDER_IDS.map((providerId) => [
        providerId,
        hydrateProviders &&
          metadataRead.canHydrate(providerId) &&
          initialStatus.installed &&
          !isHydratedMultimodelProviderStatus(
            initialStatus.providers.find((provider) => provider.providerId === providerId)
          ),
      ])
    ) as Partial<Record<CliProviderId, boolean>>;

    set(
      currentStatus?.flavor === 'agent_teams_orchestrator'
        ? { cliStatusLoading: true, cliProviderStatusLoading: providerLoading }
        : {
            cliStatus: initialStatus,
            cliStatusLoading: true,
            cliProviderStatusLoading: providerLoading,
            cliStatusError: null,
          }
    );

    try {
      const metadata = metadataRead.protect(
        await api.cliInstaller.getStatus(
          providerStatusMode === 'defer' ? { providerStatusMode } : undefined
        )
      );
      if (metadata.flavor !== 'agent_teams_orchestrator') {
        set((state) => {
          if (epoch !== cliStatusEpoch) {
            return {};
          }

          const mergedMetadata = reconcileCliStatus(state.cliStatus, metadata);

          return {
            cliStatus: mergedMetadata,
            cliStatusLoading: false,
            cliProviderStatusLoading: {},
            cliStatusError: state.cliStatusError,
          };
        });
        return;
      }

      let pendingProviderIds: CliProviderId[] = [];

      set((state) => {
        if (epoch !== cliStatusEpoch || !state.cliStatus) {
          return {};
        }

        const nextCliStatus = reconcileCliStatus(state.cliStatus, metadata);
        const nextProviderLoading = Object.fromEntries(
          MULTIMODEL_PROVIDER_IDS.map((providerId) => [
            providerId,
            hydrateProviders &&
              metadataRead.canHydrate(providerId) &&
              !isHydratedMultimodelProviderStatus(
                nextCliStatus.providers.find((provider) => provider.providerId === providerId)
              ),
          ])
        ) as Partial<Record<CliProviderId, boolean>>;
        pendingProviderIds = MULTIMODEL_PROVIDER_IDS.filter(
          (providerId) => nextProviderLoading[providerId] === true
        );
        const nextAuthState = isMultimodelCliStatus(nextCliStatus)
          ? buildMultimodelCliAuthState({
              status: nextCliStatus,
              providerLoading: nextProviderLoading,
            })
          : null;

        return {
          cliStatus: nextAuthState
            ? {
                ...nextCliStatus,
                launchError: metadata.launchError ?? null,
                ...nextAuthState,
              }
            : nextCliStatus,
          cliStatusLoading: false,
          cliProviderStatusLoading: nextProviderLoading,
        };
      });

      if (epoch === cliStatusEpoch) scheduleCodexCatalogLoadingRefreshes(get, options?.isActive);

      if (!metadata.installed) {
        if (epoch === cliStatusEpoch) {
          set({
            cliProviderStatusLoading: {},
          });
        }
        return;
      }

      if (!hydrateProviders || pendingProviderIds.length === 0) {
        return;
      }

      await Promise.allSettled(
        pendingProviderIds.filter(metadataRead.canHydrate).map((providerId) =>
          get().fetchCliProviderStatus(providerId, {
            silent: false,
            epoch,
            checkReason: 'startup',
          })
        )
      );
      return;
    } catch (error) {
      logger.warn('Failed to hydrate CLI metadata during provider-first bootstrap:', error);
    }

    try {
      if (hydrateProviders) {
        await Promise.allSettled(
          MULTIMODEL_PROVIDER_IDS.filter(metadataRead.canHydrate).map((providerId) =>
            get().fetchCliProviderStatus(providerId, {
              silent: false,
              epoch,
              checkReason: 'startup',
            })
          )
        );
      }
    } finally {
      if (epoch === cliStatusEpoch) {
        set({ cliStatusLoading: false });
      }
    }
  },

  fetchCliStatus: async () => {
    if (!api.cliInstaller) return;
    if (cliStatusInFlight) return cliStatusInFlight;

    const metadataRead = captureOpenCodeMetadataRead(get);
    const epoch = ++cliStatusEpoch;
    get().invalidateCliProviderModelCatalog({ scopedOnly: true });
    // Assigned before the first awaited continuation and referenced by its own cleanup.
    let request!: Promise<void>;
    // eslint-disable-next-line prefer-const
    request = (async () => {
      set({ cliStatusLoading: true, cliStatusError: null });
      try {
        const status = metadataRead.protect(await api.cliInstaller.getStatus());
        if (epoch !== cliStatusEpoch) {
          return;
        }
        set((state) => {
          const nextCliStatus = reconcileCliStatus(state.cliStatus, status);
          return {
            cliStatus: isMultimodelCliStatus(nextCliStatus)
              ? {
                  ...nextCliStatus,
                  ...buildMultimodelCliAuthState({
                    status: nextCliStatus,
                    providerLoading: {},
                  }),
                }
              : nextCliStatus,
            cliProviderStatusLoading: {},
          };
        });
        scheduleCodexCatalogLoadingRefreshes(get);
        if (status.installed) {
          for (const provider of status.providers) {
            if (
              !isActiveMultimodelProviderId(provider.providerId) ||
              !metadataRead.canHydrate(provider.providerId)
            ) {
              continue;
            }
            void get().fetchCliProviderStatus(provider.providerId, {
              silent: true,
              epoch,
            });
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to check CLI status';
        logger.error('Failed to fetch CLI status:', error);
        if (epoch === cliStatusEpoch) {
          set({ cliStatusError: message });
        }
      } finally {
        if (epoch === cliStatusEpoch) {
          set({ cliStatusLoading: false });
        }
        if (cliStatusInFlight === request) {
          cliStatusInFlight = null;
        }
      }
    })();
    cliStatusInFlight = request;

    return request;
  },

  fetchCliProviderStatus: async (providerId, options) => {
    if (!api.cliInstaller || (get().cliStatus && !get().cliStatus?.installed)) return false;
    const requestEpoch = options?.epoch ?? cliStatusEpoch;
    if (requestEpoch !== cliStatusEpoch) return false;
    const verifyModels = options?.verifyModels === true && providerId !== 'opencode';
    const projectPath = options?.projectPath?.trim() || null;
    if (projectPath && pendingCliStatusInvalidation !== null) return false;
    const mode = verifyModels ? 'verify' : options?.requireModelList ? 'models' : 'status';
    const requestKey = `${providerId}:${mode}:${projectPath ?? ''}`;
    // A lighter status read can join the current model refresh, never retire it.
    if (providerId === 'opencode' && mode === 'status') {
      const models = cliProviderStatusInFlight.get(`opencode:models:${projectPath ?? ''}`);
      if (models && cliProviderStatusReads.get(models)?.epoch === requestEpoch) return models;
    }
    const scopeKey = getCliProviderStatusScopeKey(providerId, projectPath);
    const inFlight = cliProviderStatusInFlight.get(requestKey);
    if (inFlight && cliProviderStatusReads.get(inFlight)?.epoch === requestEpoch) return inFlight;
    const requestGeneration = cliProviderStatusGeneration;
    const silent = options?.silent === true;
    const requestStartedAtMs = Date.now();
    const previousProviderStatus = getProviderStatus(get().cliStatus, providerId);
    const { read, hasOtherVisibleRead, isCurrentRequest, visible } =
      cliProviderStatusOwnership.capture(providerId, options, {
        epoch: requestEpoch,
        generation: requestGeneration,
        scopeKey,
      });
    // Assigned before the first awaited continuation and referenced by its own cleanup.
    let request!: Promise<boolean>;
    // eslint-disable-next-line prefer-const
    request = (async () => {
      if (visible) {
        set((state) => {
          const nextLoading = {
            ...state.cliProviderStatusLoading,
            [providerId]: true,
          };
          return {
            ...buildCliProviderLoadingState(state.cliStatus, nextLoading),
            cliStatusError: null,
            cliProviderStatusByScope:
              projectPath && state.cliProviderStatusByScope[scopeKey]
                ? setBoundedScopedProviderStatus(
                    state.cliProviderStatusByScope,
                    scopeKey,
                    revokeProviderLaunchAuthority({
                      ...state.cliProviderStatusByScope[scopeKey],
                      verificationState: 'unknown',
                      statusCheckOutcome: 'pending',
                      statusCheckErrorCode: 'partial_response',
                      modelCatalogRefreshState: state.cliProviderStatusByScope[scopeKey]
                        .modelCatalog
                        ? 'loading'
                        : 'idle',
                    })
                  )
                : state.cliProviderStatusByScope,
          };
        });
      }
      try {
        if (!isCurrentRequest()) return false;
        const requestProviderStatus = async (): Promise<CliProviderStatus | null> =>
          verifyModels
            ? api.cliInstaller.verifyProviderModels(providerId)
            : projectPath
              ? api.cliInstaller.getProviderStatus(providerId, { projectPath })
              : api.cliInstaller.getProviderStatus(providerId);
        let responseProviderStatus = await requestProviderStatus();
        const shouldRetry = shouldRetryCliProviderStatusCheck(
          providerId,
          verifyModels,
          responseProviderStatus,
          { projectPath }
        );
        if (isCurrentRequest() && shouldRetry) {
          responseProviderStatus = await requestProviderStatus();
        }
        responseProviderStatus = settleOpenCodePartialStatus(providerId, responseProviderStatus);
        const responseMatchesProvider = responseProviderStatus?.providerId === providerId;
        const providerStatus =
          responseMatchesProvider && responseProviderStatus
            ? responseProviderStatus
            : createProviderStatusErrorSnapshot({
                providerId,
                message: responseProviderStatus
                  ? `Provider status response did not match requested provider ${providerId}`
                  : `Provider status unavailable for ${providerId}`,
                errorCode: responseProviderStatus ? 'partial_response' : 'unavailable',
              });
        const requestIsCurrent = isCurrentRequest();
        if (
          !silent &&
          !verifyModels &&
          requestIsCurrent &&
          isActiveMultimodelProviderId(providerId)
        ) {
          recordProviderReadinessObservation({
            providerId,
            previousProvider: previousProviderStatus,
            nextProvider: reconcileCliStatus(previousProviderStatus, providerStatus),
            checkReason: options?.checkReason ?? 'unknown',
            checkOutcome: responseProviderStatus ? 'completed' : 'failed',
            durationMs: elapsedMsSince(requestStartedAtMs),
          });
        }
        set((state) => {
          const currentCliStatus = state.cliStatus;
          const nextLoading = settleCliProviderStatusLoading(
            state.cliProviderStatusLoading,
            providerId,
            { visible: read.visible, pending: hasOtherVisibleRead() }
          );

          if (!isCurrentRequest()) return {};
          if (projectPath) {
            const previousScopedProvider = state.cliProviderStatusByScope[scopeKey];
            return {
              ...buildCliProviderLoadingState(currentCliStatus, nextLoading),
              cliProviderStatusByScope: setBoundedScopedProviderStatus(
                state.cliProviderStatusByScope,
                scopeKey,
                reconcileCliStatus(previousScopedProvider, providerStatus)
              ),
            };
          }

          const settledCliStatus = currentCliStatus ?? createLoadingMultimodelCliStatus();
          if (
            isMultimodelCliStatus(settledCliStatus) &&
            !isActiveMultimodelProviderId(providerId)
          ) {
            return buildCliProviderLoadingState(settledCliStatus, nextLoading);
          }

          const hasProvider = settledCliStatus.providers.some(
            (provider) => provider.providerId === providerId
          );
          const nextProviders = hasProvider
            ? settledCliStatus.providers.map((provider) =>
                provider.providerId === providerId
                  ? reconcileCliStatus(provider, providerStatus)
                  : provider
              )
            : [...settledCliStatus.providers, reconcileCliStatus(undefined, providerStatus)];
          const nextCliStatus = isMultimodelCliStatus(settledCliStatus)
            ? {
                ...settledCliStatus,
                providers: nextProviders,
                ...buildMultimodelCliAuthState({
                  status: settledCliStatus,
                  providers: nextProviders,
                  providerLoading: nextLoading,
                }),
              }
            : {
                ...settledCliStatus,
                providers: nextProviders,
                authLoggedIn: nextProviders.some((provider) => provider.authenticated),
                authMethod: getAuthenticatedProvider(nextProviders)?.authMethod ?? null,
              };

          return {
            cliStatus: nextCliStatus,
            cliProviderStatusLoading: nextLoading,
          };
        });
        if (requestIsCurrent) scheduleCodexCatalogLoadingRefresh(get, providerId);
        const settledProviderStatus = projectPath
          ? get().cliProviderStatusByScope[scopeKey]
          : providerStatus;
        return Boolean(
          requestIsCurrent &&
          settledProviderStatus &&
          (!options?.requireModelList || providerStatus.models.length > 0) &&
          (!projectPath || isTeamProviderModelCatalogFresh(providerId, settledProviderStatus))
        );
      } catch (error) {
        const message =
          error instanceof Error ? error.message : `Failed to refresh ${providerId} status`;
        const failedProviderStatus = createProviderStatusErrorSnapshot({
          providerId,
          message,
          errorCode: getProviderStatusErrorCode(error),
        });
        const requestIsCurrent = isCurrentRequest();
        if (
          !silent &&
          !verifyModels &&
          requestIsCurrent &&
          isActiveMultimodelProviderId(providerId)
        ) {
          recordProviderReadinessObservation({
            providerId,
            previousProvider: previousProviderStatus,
            nextProvider: reconcileCliStatus(previousProviderStatus, failedProviderStatus),
            checkReason: options?.checkReason ?? 'unknown',
            checkOutcome: 'failed',
            durationMs: elapsedMsSince(requestStartedAtMs),
            errorClassOverride: classifyAnalyticsError(error),
          });
        }
        logger.error(`Failed to fetch ${providerId} CLI status:`, error);
        set((state) => {
          const currentCliStatus = state.cliStatus;
          const nextLoading = settleCliProviderStatusLoading(
            state.cliProviderStatusLoading,
            providerId,
            { visible: read.visible, pending: hasOtherVisibleRead() }
          );

          if (!isCurrentRequest()) return {};

          if (projectPath) {
            const currentScopedProvider = state.cliProviderStatusByScope[scopeKey];
            return {
              ...buildCliProviderLoadingState(currentCliStatus, nextLoading),
              cliProviderStatusByScope: setBoundedScopedProviderStatus(
                state.cliProviderStatusByScope,
                scopeKey,
                reconcileCliStatus(currentScopedProvider, failedProviderStatus)
              ),
            };
          }

          const settledCliStatus = currentCliStatus ?? createLoadingMultimodelCliStatus();
          if (
            isMultimodelCliStatus(settledCliStatus) &&
            !isActiveMultimodelProviderId(providerId)
          ) {
            return buildCliProviderLoadingState(settledCliStatus, nextLoading);
          }

          const currentProvider =
            settledCliStatus.providers.find((provider) => provider.providerId === providerId) ??
            undefined;
          const nextProviders = settledCliStatus.providers.some(
            (provider) => provider.providerId === providerId
          )
            ? settledCliStatus.providers.map((provider) =>
                provider.providerId === providerId
                  ? reconcileCliStatus(provider, failedProviderStatus)
                  : provider
              )
            : [
                ...settledCliStatus.providers,
                reconcileCliStatus(currentProvider, failedProviderStatus),
              ];

          return {
            cliStatusError: message,
            cliProviderStatusLoading: nextLoading,
            cliStatus: isMultimodelCliStatus(settledCliStatus)
              ? {
                  ...settledCliStatus,
                  providers: nextProviders,
                  ...buildMultimodelCliAuthState({
                    status: settledCliStatus,
                    providers: nextProviders,
                    providerLoading: nextLoading,
                  }),
                }
              : {
                  ...settledCliStatus,
                  providers: nextProviders,
                  authLoggedIn: nextProviders.some((provider) => provider.authenticated),
                  authMethod: getAuthenticatedProvider(nextProviders)?.authMethod ?? null,
                },
          };
        });
        if (requestIsCurrent) {
          clearCodexCatalogLoadingRefresh(providerId);
        }
        return false;
      } finally {
        if (cliProviderStatusInFlight.get(requestKey) === request) {
          cliProviderStatusInFlight.delete(requestKey);
        }
        if (cliProviderStatusActiveRequestIds.get(scopeKey) === read.requestId) {
          cliProviderStatusActiveRequestIds.delete(scopeKey);
        }
      }
    })();
    if (isCurrentRequest()) {
      cliProviderStatusInFlight.set(requestKey, request);
      cliProviderStatusReads.set(request, read);
    }
    return request;
  },

  invalidateCliProviderModelCatalog: (options) => {
    const scopedOnly = options?.scopedOnly === true;
    if (!scopedOnly) cliProviderStatusGeneration += 1;
    const invalidated = invalidateCliProviderScopeReads(
      get(),
      cliProviderStatusInFlight,
      cliProviderStatusActiveRequestIds,
      scopedOnly,
      cliProviderStatusReads,
      { epoch: cliStatusEpoch, generation: cliProviderStatusGeneration }
    );
    set({
      ...invalidated,
      ...buildCliProviderLoadingState(get().cliStatus, invalidated.cliProviderStatusLoading),
    });
  },

  invalidateCliStatus: async () => {
    clearCodexCatalogLoadingRefresh('codex');
    const epoch = ++cliStatusEpoch;
    pendingCliStatusInvalidation = epoch;
    cliProviderStatusGeneration += 1;
    cliStatusInFlight = null;
    cliProviderStatusInFlight.clear();
    cliProviderStatusActiveRequestIds.clear();
    let acknowledged = false;
    try {
      set({
        cliProviderStatusByScope: {},
        cliStatusLoading: false,
        ...buildCliProviderLoadingState(get().cliStatus, {}),
      });
      await api.cliInstaller?.invalidateStatus();
      acknowledged = true;
      if (epoch === cliStatusEpoch) scheduleCodexCatalogLoadingRefreshes(get);
    } finally {
      // A successful Main invalidation still retires reads that may predate its effect.
      const current = pendingCliStatusInvalidation === epoch;
      if (current) pendingCliStatusInvalidation = null;
      if (current || acknowledged) get().invalidateCliProviderModelCatalog({ scopedOnly: true });
    }
  },
  installCli: () => {
    set({
      cliInstallerState: 'checking',
      cliInstallerError: null,
      cliInstallerDetail: null,
      cliInstallerLogs: [],
      cliInstallerRawChunks: [],
      cliDownloadProgress: 0,
      cliDownloadTransferred: 0,
      cliDownloadTotal: 0,
      cliCompletedVersion: null,
    });
    api.cliInstaller.install().catch((error) => {
      logger.error('Failed to install CLI:', error);
    });
  },

  ...createOpenCodeRuntimeActions(
    set,
    get,
    () => refreshOpenCodeProviderStatusAfterRuntimeInstall(get),
    () => clearCliProviderStatusInFlight('opencode')
  ),

  ...createCodexRuntimeStatusActions(set),

  installCodexRuntime: async () => {
    if (!api.codexRuntime) return;
    const installStartedAtMs = Date.now();
    set({
      codexRuntimeStatusLoading: true,
      codexRuntimeError: null,
      codexRuntimeStatus: {
        installed: false,
        latestVersion: null,
        updateAvailable: false,
        source: 'missing',
        state: 'checking',
        progress: {
          phase: 'checking',
          detail: 'Resolving latest Codex package...',
        },
      },
    });
    try {
      const status = await api.codexRuntime.install();
      set({ codexRuntimeStatus: status, codexRuntimeError: status.error ?? null });
      const completed = status.installed && status.state === 'ready';
      recordRuntimeInstallEnd({
        runtime: 'codex',
        success: completed,
        source: status.source,
        errorClass: completed ? 'none' : classifyAnalyticsError(status.error),
        durationMs: elapsedMsSince(installStartedAtMs),
      });
      if (!completed) return;
      const refreshOwner: { epoch?: number } = {};
      try {
        await api.codexRuntime.invalidateStatus();
        await refreshCodexProviderStatusAfterRuntimeInstall(get, refreshOwner);
      } catch (error) {
        if (refreshOwner.epoch !== undefined && refreshOwner.epoch !== cliStatusEpoch) return;
        logger.warn('Codex status refresh after installation failed:', error);
        set({
          codexRuntimeError:
            error instanceof Error ? error.message : 'Failed to check Codex runtime status',
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to install Codex runtime';
      logger.error('Failed to install Codex runtime:', error);
      set((state) => ({
        codexRuntimeError: message,
        codexRuntimeStatus: state.codexRuntimeStatus
          ? {
              ...state.codexRuntimeStatus,
              state: 'failed',
              error: message,
              progress: { phase: 'failed', detail: message },
            }
          : null,
      }));
      recordRuntimeInstallEnd({
        runtime: 'codex',
        success: false,
        source: 'unknown',
        errorClass: classifyAnalyticsError(error),
        durationMs: elapsedMsSince(installStartedAtMs),
      });
    } finally {
      set({ codexRuntimeStatusLoading: false });
    }
  },
});
