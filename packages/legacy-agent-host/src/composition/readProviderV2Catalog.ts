import { passCheck } from '../adapters/fs/verificationPass.js';
import { OpenCodeManagementError } from '../adapters/providers/OpenCodeManagementHost.js';
import { OpenCodeV2ManagementHost } from '../adapters/providers/OpenCodeV2ManagementHost.js';
import { ManagementCommandError, assertManagementTarget } from '../management/commandRecords.js';

import type { ProviderManagementOperationPorts } from './createHostProviderManagementComposition.js';
import type { createOpenCodeCatalogDiagnostic } from '../adapters/providers/createClaudeCloseDiagnostic.js';
import type { ProviderManagementCatalog } from '../management/contracts.js';
import type { OpenCodeManagementProfile } from '../management/profile.js';

/** The OpenCode V2 catalog owner: one retained management host per selected profile. */
export async function readProviderV2Catalog(
  ports: ProviderManagementOperationPorts,
  profile: OpenCodeManagementProfile,
  input: {
    profileId: string;
    configRevision: string;
    providerId?: string | undefined;
    includeModels?: boolean | undefined;
  },
  deadline: number,
  observe?: ReturnType<typeof createOpenCodeCatalogDiagnostic>
): Promise<ProviderManagementCatalog> {
  if (ports.replacing.has(profile.profileId)) throw new OpenCodeManagementError('held');
  const target = ports.credentialTarget(profile);
  const selectedProvider =
    input.providerId ?? (input.includeModels ? profile.nativeModel?.providerId : undefined);
  let host = ports.v2Hosts.get(profile.profileId);
  if (host && !host.matchesCatalog(selectedProvider)) {
    ports.replacing.add(profile.profileId);
    const clean = await host.close().catch(() => false);
    if (!clean) throw new OpenCodeManagementError('held');
    if (ports.v2Hosts.get(profile.profileId) === host) ports.v2Hosts.delete(profile.profileId);
    ports.replacing.delete(profile.profileId);
    host = undefined;
  }
  if (!host) {
    assertManagementTarget(
      target,
      ports.credentialTarget(ports.select(input.profileId, input.configRevision))
    );
    if (Date.now() >= deadline) throw new OpenCodeManagementError('held');
    const preparedTarget = ports.targets.current(profile);
    // One owner verdict per verification pass: every nested V2 guard calls it.
    const current = (): boolean => {
      try {
        passCheck(current, () => {
          ports.assertCurrent();
          preparedTarget.assertMatches(ports.select(input.profileId, input.configRevision));
        });
        return true;
      } catch {
        return false;
      }
    };
    const account = await ports.prepareAccount({
      profile,
      input: {
        providerId: selectedProvider ?? profile.nativeModel!.providerId,
        modelId: profile.nativeModel!.modelId,
      },
      target: preparedTarget,
      isCurrent: current,
      configurationPurpose: 'catalog',
      assertOperationOriginal: () => {
        if (!current() || Date.now() >= deadline) throw new ManagementCommandError('held');
      },
    });
    if (!current() || Date.now() >= deadline) throw new ManagementCommandError('held');
    host = new OpenCodeV2ManagementHost(profile, current, ports.processCustody, {
      target: preparedTarget,
      account,
      ...(selectedProvider ? { catalogProviderId: selectedProvider } : {}),
      connected: (providerId, source) =>
        ports.credentialHistory.connection(profile, providerId, source),
    });
    ports.v2Hosts.set(profile.profileId, host);
  }
  try {
    const result = await host.catalog(input.providerId, input.includeModels, deadline, observe);
    ports.assertCurrent();
    return result;
  } catch (error) {
    // Failed catalog reads seal their original child. Retire that exact
    // owner only after cleanup; an unknown child keeps the profile held.
    const clean = await host.close().catch(() => false);
    if (clean && ports.v2Hosts.get(profile.profileId) === host)
      ports.v2Hosts.delete(profile.profileId);
    throw error;
  }
}
