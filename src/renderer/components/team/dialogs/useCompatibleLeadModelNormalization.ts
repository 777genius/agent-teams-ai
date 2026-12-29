import { useEffect } from 'react';

import {
  isAnthropicCompatibleRuntime,
  isTeamModelAvailableForUi,
} from '@renderer/utils/teamModelAvailability';

import type { CliProviderStatus, TeamProviderId } from '@shared/types';

/**
 * A ready Anthropic-compatible catalog that does not list the explicit lead model makes that
 * choice unlaunchable; the lead inherits the runtime default instead, as the model selector does.
 */
export function shouldInheritCompatibleLeadDefault(input: {
  providerId: TeamProviderId;
  selectedModel: string;
  providerStatus: CliProviderStatus | null | undefined;
  managedRoute: boolean;
}): boolean {
  const { providerStatus } = input;
  const catalog = providerStatus?.modelCatalog;
  // A stale catalog withholds launch authority, but its listing still shows the endpoint does not
  // offer the model; Default then lets the runtime use its own configured default.
  if (
    !providerStatus ||
    !catalog ||
    catalog.providerId !== 'anthropic' ||
    (catalog.status !== 'ready' && catalog.status !== 'stale') ||
    catalog.models.length === 0
  )
    return false;
  const listed: CliProviderStatus = {
    ...providerStatus,
    modelCatalog: { ...catalog, status: 'ready' },
    modelCatalogRefreshState: 'ready',
  };
  return (
    input.providerId === 'anthropic' &&
    !input.managedRoute &&
    Boolean(input.selectedModel.trim()) &&
    isAnthropicCompatibleRuntime(providerStatus) &&
    providerStatus.modelCatalogRefreshState !== 'loading' &&
    !isTeamModelAvailableForUi('anthropic', input.selectedModel, listed)
  );
}

/** The lead selector normalizes only while expanded; apply the same rule to a collapsed lead row. */
export function useCompatibleLeadModelNormalization(input: {
  open: boolean;
  providerId: TeamProviderId;
  selectedModel: string;
  providerStatus: CliProviderStatus | null | undefined;
  managedRoute: boolean;
  setSelectedModel(model: string): void;
}): void {
  const { open, providerId, selectedModel, providerStatus, managedRoute, setSelectedModel } = input;
  useEffect(() => {
    if (!open) return;
    if (
      shouldInheritCompatibleLeadDefault({
        providerId,
        selectedModel,
        providerStatus,
        managedRoute,
      })
    )
      setSelectedModel('');
  }, [open, providerId, selectedModel, providerStatus, managedRoute, setSelectedModel]);
}
