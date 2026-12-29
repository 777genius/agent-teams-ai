import {
  hasAuthoritativeProviderLaunchEvidence,
  hasAuthoritativeProviderStatusEvidence,
  hasProviderCatalogRefreshLaunchSupport,
  isProviderModelCatalogExactReady,
  selectProviderModelDisplayPair,
} from '@shared/utils/providerStatusAuthority';

import type {
  CliInstallationStatus,
  CliProviderId,
  CliProviderStatus,
  CliProviderStatusRequestOptions,
} from '@shared/types';

export function getProviderDisplayName(providerId: CliProviderId): string {
  switch (providerId) {
    case 'anthropic':
      return 'Anthropic';
    case 'codex':
      return 'Codex';
    case 'gemini':
      return 'Gemini';
    case 'opencode':
      return 'OpenCode (200+ providers)';
  }
}

export function isMultimodelCliStatus(
  status: CliInstallationStatus | null | undefined
): status is CliInstallationStatus & { flavor: 'agent_teams_orchestrator' } {
  return status?.flavor === 'agent_teams_orchestrator';
}

export function settleCliProviderStatusLoading(
  currentLoading: Partial<Record<CliProviderId, boolean>>,
  providerId: CliProviderId,
  options: { visible: boolean; pending: boolean }
): Partial<Record<CliProviderId, boolean>> {
  return !options.visible
    ? currentLoading
    : {
        ...currentLoading,
        [providerId]: options.pending,
      };
}

/**
 * An Anthropic-compatible endpoint verifies its catalog and runtime default before any model test
 * grants launch. That fresh catalog is display evidence for the inherited Default; launch stays
 * withheld. Other providers keep revoking the catalog together with launch authority.
 */
function hasFreshAnthropicStatusCatalog(provider: CliProviderStatus): boolean {
  return (
    provider.providerId === 'anthropic' &&
    hasAuthoritativeProviderStatusEvidence(provider) &&
    isProviderModelCatalogExactReady(provider)
  );
}

function mergeProviderCatalogCache(
  incomingProvider: CliProviderStatus,
  currentProvider: CliProviderStatus
): CliProviderStatus {
  const retainedCatalog = incomingProvider.modelCatalog ?? currentProvider.modelCatalog ?? null;
  const catalogRetained =
    incomingProvider.modelCatalog == null && currentProvider.modelCatalog != null;
  const authoritativeCatalogReplacement =
    (hasAuthoritativeProviderLaunchEvidence(incomingProvider) &&
      isProviderModelCatalogExactReady(incomingProvider)) ||
    hasFreshAnthropicStatusCatalog(incomingProvider);
  const displayPair = selectProviderModelDisplayPair(
    incomingProvider,
    currentProvider,
    authoritativeCatalogReplacement
  );
  const displayPairRetained = displayPair.models === currentProvider.models;
  const hasAuthoritativeStatusEvidence = hasAuthoritativeProviderStatusEvidence(incomingProvider);
  const launchUnproved =
    !hasAuthoritativeProviderLaunchEvidence(incomingProvider) ||
    catalogRetained ||
    displayPairRetained;
  // Launch stays unproved, but a fresh incoming catalog is not stale for it.
  const catalogUnproved =
    launchUnproved &&
    !(authoritativeCatalogReplacement && !catalogRetained && !displayPairRetained);
  const modelCatalog =
    retainedCatalog && catalogUnproved
      ? { ...retainedCatalog, status: 'stale' as const }
      : retainedCatalog;
  // A partial response means the refresh is still in flight from the user's
  // perspective. Keep the retained catalog visibly loading instead of turning
  // that intermediate snapshot into a false error (notably on Anthropic).
  const catalogRefreshPending =
    incomingProvider.statusCheckOutcome !== 'transient_error' &&
    (incomingProvider.modelCatalogRefreshState === 'loading' ||
      incomingProvider.statusCheckOutcome === 'pending' ||
      incomingProvider.statusCheckErrorCode === 'partial_response');
  return {
    ...incomingProvider,
    effectiveDefaultModel:
      incomingProvider.effectiveDefaultModel === undefined
        ? undefined
        : hasAuthoritativeStatusEvidence
          ? incomingProvider.effectiveDefaultModel
          : null,
    teamLaunchAuthorityRestriction: hasProviderCatalogRefreshLaunchSupport(incomingProvider)
      ? incomingProvider.teamLaunchAuthorityRestriction
      : undefined,
    supported: incomingProvider.supported,
    authenticated: hasAuthoritativeStatusEvidence ? incomingProvider.authenticated : false,
    authMethod: hasAuthoritativeStatusEvidence ? incomingProvider.authMethod : null,
    canLoginFromUi: !hasAuthoritativeStatusEvidence
      ? currentProvider.canLoginFromUi
      : incomingProvider.canLoginFromUi,
    capabilities: launchUnproved
      ? { ...incomingProvider.capabilities, teamLaunch: false }
      : incomingProvider.capabilities,
    selectedBackendId: !hasAuthoritativeStatusEvidence
      ? currentProvider.selectedBackendId
      : incomingProvider.selectedBackendId,
    resolvedBackendId: !hasAuthoritativeStatusEvidence
      ? currentProvider.resolvedBackendId
      : incomingProvider.resolvedBackendId,
    ...displayPair,
    availableBackends:
      (incomingProvider.availableBackends?.length ?? 0) > 0
        ? incomingProvider.availableBackends
        : currentProvider.availableBackends,
    externalRuntimeDiagnostics:
      (incomingProvider.externalRuntimeDiagnostics?.length ?? 0) > 0
        ? incomingProvider.externalRuntimeDiagnostics
        : currentProvider.externalRuntimeDiagnostics,
    backend: incomingProvider.backend ?? currentProvider.backend,
    connection: incomingProvider.connection ?? currentProvider.connection,
    modelCatalog,
    modelCatalogRefreshState:
      modelCatalog && catalogUnproved
        ? catalogRefreshPending
          ? 'loading'
          : 'error'
        : (incomingProvider.modelCatalogRefreshState ?? currentProvider.modelCatalogRefreshState),
    runtimeCapabilities:
      incomingProvider.runtimeCapabilities ?? currentProvider.runtimeCapabilities ?? null,
    subscriptionRateLimits:
      incomingProvider.subscriptionRateLimits ?? currentProvider.subscriptionRateLimits ?? null,
  };
}

export function revokeProviderLaunchAuthority(provider: CliProviderStatus): CliProviderStatus {
  const hasAuthoritativeStatusEvidence = hasAuthoritativeProviderStatusEvidence(provider);
  return {
    ...provider,
    effectiveDefaultModel: provider.effectiveDefaultModel === undefined ? undefined : null,
    teamLaunchAuthorityRestriction: hasProviderCatalogRefreshLaunchSupport(provider)
      ? provider.teamLaunchAuthorityRestriction
      : undefined,
    authenticated: hasAuthoritativeStatusEvidence ? provider.authenticated : false,
    authMethod: hasAuthoritativeStatusEvidence ? provider.authMethod : null,
    capabilities: { ...provider.capabilities, teamLaunch: false },
    modelCatalog: provider.modelCatalog ? { ...provider.modelCatalog, status: 'stale' } : null,
    modelCatalogRefreshState: provider.modelCatalog
      ? provider.modelCatalogRefreshState === 'loading'
        ? 'loading'
        : 'error'
      : provider.modelCatalogRefreshState,
  };
}

/**
 * A fresh status without launch authority still reports an authoritative runtime default:
 * an Anthropic-compatible endpoint verifies its default before any model test enables launch.
 */
function revokeStatusLaunchAuthority(provider: CliProviderStatus): CliProviderStatus {
  const revoked = revokeProviderLaunchAuthority(provider);
  if (!hasAuthoritativeProviderStatusEvidence(provider)) return revoked;
  return {
    ...revoked,
    effectiveDefaultModel: provider.effectiveDefaultModel,
    // Its fresh catalog stays ready too; only launch authority is withheld.
    ...(hasFreshAnthropicStatusCatalog(provider)
      ? {
          modelCatalog: provider.modelCatalog,
          modelCatalogRefreshState: provider.modelCatalogRefreshState,
        }
      : {}),
  };
}

export function shouldRetryCliProviderStatusCheck(
  providerId: CliProviderId,
  verifyModels: boolean,
  provider: CliProviderStatus | null,
  options: CliProviderStatusRequestOptions = {}
): boolean {
  if (verifyModels || !provider) return false;
  return (
    (providerId === 'opencode' &&
      provider.statusCheckErrorCode === 'partial_response' &&
      provider.statusCheckOutcome !== 'model_only') ||
    // Project-scoped OpenCode reads use the full loading budget. Retry only the
    // shorter global summary timeouts instead of immediately repeating a full read.
    ((providerId !== 'opencode' || !options.projectPath?.trim()) &&
      provider.statusCheckOutcome === 'transient_error' &&
      provider.statusCheckErrorCode === 'timeout')
  );
}

export function settleOpenCodePartialStatus(
  providerId: CliProviderId,
  provider: CliProviderStatus | null
): CliProviderStatus | null {
  if (
    providerId !== 'opencode' ||
    provider?.statusCheckOutcome !== 'pending' ||
    provider.statusCheckErrorCode !== 'partial_response'
  ) {
    return provider;
  }
  // The bounded request has ended, so a partial response is retryable failure.
  return revokeProviderLaunchAuthority({
    ...provider,
    verificationState: 'error',
    statusCheckOutcome: 'transient_error',
    modelCatalogRefreshState: 'error',
    statusMessage: 'OpenCode provider status could not be confirmed.',
    detailMessage:
      provider.detailMessage ?? 'OpenCode returned an incomplete provider status. Retry the check.',
  });
}

/** Retains same-provider display evidence without retaining uncertain launch authority. */
export function reconcileCliProviderSnapshot(
  currentProvider: CliProviderStatus | undefined,
  incomingProvider: CliProviderStatus
): CliProviderStatus {
  if (currentProvider && currentProvider.providerId !== incomingProvider.providerId) {
    return revokeProviderLaunchAuthority({
      ...currentProvider,
      teamLaunchAuthorityRestriction: undefined,
    });
  }
  if (
    incomingProvider.providerId === 'codex' &&
    incomingProvider.supported &&
    !incomingProvider.capabilities.teamLaunch &&
    incomingProvider.statusCheckErrorCode == null &&
    (incomingProvider.statusCheckOutcome === 'model_only' ||
      hasAuthoritativeProviderStatusEvidence(incomingProvider)) &&
    typeof incomingProvider.catalogScope === 'string' &&
    /^[a-f0-9]{64}$/.test(incomingProvider.catalogScope) &&
    incomingProvider.modelCatalog?.source === 'app-server' &&
    isProviderModelCatalogExactReady(incomingProvider)
  ) {
    // Fresh native metadata is display evidence independent of execution readiness.
    return {
      ...revokeProviderLaunchAuthority(incomingProvider),
      ...selectProviderModelDisplayPair(incomingProvider, undefined, true),
      modelCatalog: incomingProvider.modelCatalog,
      modelCatalogRefreshState: 'ready',
    };
  }
  if (
    currentProvider &&
    currentProvider.catalogScope !== incomingProvider.catalogScope &&
    (currentProvider.catalogScope || incomingProvider.catalogScope)
  ) {
    // Another scope's evidence must not merge into this one. A saved Anthropic connection changes
    // the captured Claude target, so its incoming status is a fresh read of its own scope:
    // reconcile it as that scope's first read. Other providers keep the revocation.
    return incomingProvider.providerId === 'anthropic'
      ? reconcileCliProviderSnapshot(undefined, incomingProvider)
      : revokeProviderLaunchAuthority(incomingProvider);
  }
  const mergedProvider = currentProvider
    ? mergeProviderCatalogCache(incomingProvider, currentProvider)
    : incomingProvider;
  if (
    hasAuthoritativeProviderLaunchEvidence(incomingProvider) &&
    (!currentProvider ||
      isProviderModelCatalogExactReady(incomingProvider) ||
      (currentProvider.modelCatalog == null && currentProvider.models.length === 0) ||
      (currentProvider.authenticated &&
        currentProvider.statusCheckOutcome === 'authoritative' &&
        currentProvider.verificationState === 'verified'))
  ) {
    return mergedProvider;
  }
  return revokeStatusLaunchAuthority(mergedProvider);
}
