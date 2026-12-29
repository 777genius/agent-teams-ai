import type { TeamModelRuntimeProviderStatus } from './teamModelAvailability';
import type { CliProviderId, TeamProviderId } from '@shared/types';

export function isTeamProviderModelCatalogFresh(
  providerId: CliProviderId | TeamProviderId | undefined,
  providerStatus?: TeamModelRuntimeProviderStatus | null,
  nowMs = Date.now()
): boolean {
  const catalog = providerStatus?.modelCatalog;
  if (
    !providerId ||
    catalog?.providerId !== providerId ||
    catalog.status !== 'ready' ||
    providerStatus?.modelCatalogRefreshState !== 'ready'
  ) {
    return false;
  }

  const staleAtMs = Date.parse(catalog.staleAt);
  return Number.isFinite(staleAtMs) && staleAtMs > nowMs;
}
