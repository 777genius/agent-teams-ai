import type { TeamModelRuntimeProviderStatus } from './teamModelAvailability';

export function hasAnthropicCompatibleRuntimeCatalog(
  providerStatus?: TeamModelRuntimeProviderStatus | null
): boolean {
  return (
    providerStatus?.modelCatalog?.providerId === 'anthropic' &&
    providerStatus.modelCatalog.source === 'anthropic-compatible-api'
  );
}

export function hasAnthropicFirstPartyRuntimeCatalog(
  providerStatus?: TeamModelRuntimeProviderStatus | null
): boolean {
  return (
    providerStatus?.modelCatalog?.providerId === 'anthropic' &&
    providerStatus.modelCatalog.source === 'anthropic-models-api' &&
    providerStatus.modelCatalog.status !== 'unavailable'
  );
}

export function isAnthropicCompatibleRuntime(
  providerStatus?: TeamModelRuntimeProviderStatus | null
): boolean {
  return (
    hasAnthropicCompatibleRuntimeCatalog(providerStatus) ||
    providerStatus?.runtimeCapabilities?.modelCatalog?.source === 'anthropic-compatible-api' ||
    providerStatus?.connection?.compatibleEndpoint?.enabled === true
  );
}

function hasVisibleAnthropicCompatibleCatalogModels(
  providerStatus?: TeamModelRuntimeProviderStatus | null
): boolean {
  const catalog = hasAnthropicCompatibleRuntimeCatalog(providerStatus)
    ? providerStatus?.modelCatalog
    : null;
  return Boolean(
    catalog?.models.some((model) => {
      const launchModel = model.launchModel.trim() || model.id.trim();
      return !model.hidden && launchModel.length > 0;
    })
  );
}

export function canUseCustomAnthropicCompatibleModel(
  providerStatus?: TeamModelRuntimeProviderStatus | null
): boolean {
  if (!isAnthropicCompatibleRuntime(providerStatus)) {
    return false;
  }

  const catalog = providerStatus?.modelCatalog;
  if (!catalog || catalog.providerId !== 'anthropic') {
    return true;
  }

  if (catalog.source !== 'anthropic-compatible-api') {
    return true;
  }

  return catalog.status !== 'ready' || !hasVisibleAnthropicCompatibleCatalogModels(providerStatus);
}

export function canUseCustomAnthropicModel(
  providerStatus?: TeamModelRuntimeProviderStatus | null
): boolean {
  if (isAnthropicCompatibleRuntime(providerStatus)) {
    return canUseCustomAnthropicCompatibleModel(providerStatus);
  }

  const catalog = providerStatus?.modelCatalog;
  if (!catalog || catalog.providerId !== 'anthropic') {
    return true;
  }

  return catalog.source === 'anthropic-models-api' || catalog.status === 'unavailable';
}
