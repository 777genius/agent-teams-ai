import type { ProviderManagementCatalog } from '../../management/contracts.js';

const guards = new WeakMap<ProviderManagementCatalog, () => void>();

/** Binds the owner and credential-proof checks of the read that produced this exact result. */
export function retainOpenCodeV2CatalogResultGuard(
  result: ProviderManagementCatalog,
  guard: () => void
): void {
  guards.set(result, guard);
}

/** Re-runs those checks for one more recipient of the same read. */
export function assertOpenCodeV2CatalogResultCurrent(result: ProviderManagementCatalog): void {
  guards.get(result)?.();
}
