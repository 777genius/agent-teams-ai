import { migrateProviderBackendId } from '@shared/utils/providerBackend';

import type { TeamProviderId } from '@shared/types';

const PROVIDERS: ReadonlySet<string> = new Set(['anthropic', 'codex', 'opencode', 'gemini']);

/**
 * Reads a saved legacy runtime selection the way the legacy runtime did: the backend is migrated
 * (`migrateProviderBackendId`, so an old codex `adapter`/`api` means `codex-native` and an unusable
 * value is absent), and OpenCode has no fast mode, so a saved one is no selection. The Host takes
 * only current values, so the import hands it the same meaning the legacy runtime would have used.
 */
export function normalizeLegacyRuntimeSettings(
  settings: Record<string, unknown>,
  inheritedProvider?: unknown
): Record<string, unknown> {
  const own = typeof settings.providerId === 'string' ? settings.providerId : inheritedProvider;
  const provider =
    typeof own === 'string' && PROVIDERS.has(own) ? (own as TeamProviderId) : undefined;
  const result = { ...settings };
  if ('providerBackendId' in result) {
    const backend = migrateProviderBackendId(
      provider,
      typeof result.providerBackendId === 'string' ? result.providerBackendId : undefined
    );
    if (backend === undefined) delete result.providerBackendId;
    // OpenCode has one runtime backend; an older `adapter` selection launched through it.
    else
      result.providerBackendId =
        provider === 'opencode' && backend === 'adapter' ? 'opencode-cli' : backend;
  }
  // The legacy runtime read an empty fast mode as none, and OpenCode has no fast mode at all.
  if (provider === 'opencode' || result.fastMode === '') delete result.fastMode;
  return result;
}
