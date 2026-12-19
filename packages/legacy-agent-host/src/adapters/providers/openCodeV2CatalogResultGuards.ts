import type { ProviderManagementCatalog } from '../../management/contracts.js';
import { OpenCodeManagementError } from './OpenCodeManagementHost.js';

const guards = new WeakMap<ProviderManagementCatalog, () => void>();

/** Binds the owner and credential-proof checks of the read that produced this exact result. */
export function retainOpenCodeV2CatalogResultGuard(
  result: ProviderManagementCatalog,
  guard: () => void
): void {
  guards.set(result, guard);
}

/**
 * Re-runs those checks for one recipient of the read. A result without a bound guard
 * has unproven owner and credentials, so it is refused rather than delivered.
 */
export function assertOpenCodeV2CatalogResultCurrent(result: ProviderManagementCatalog): void {
  const guard = guards.get(result);
  if (!guard) throw new OpenCodeManagementError('held');
  guard();
}
