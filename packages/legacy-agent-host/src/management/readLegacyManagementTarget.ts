import { ManagementCommandError } from './commandRecords.js';
import { managementDigest } from './identity.js';
import type { ManagementTarget } from './commandRecords.js';
import type { ProviderManagementProfile } from './profile.js';

/** Comparison with a retained original only; new admissions never select this identity version. */
export function readLegacyManagementTarget(
  profile: ProviderManagementProfile,
  coordinates: { resourceId: string; directories: unknown },
  original: ManagementTarget,
  directoryField: 'roots' | 'directories'
): ManagementTarget {
  if (original.selectionFingerprintKdf !== undefined ||
      original.profileId !== profile.profileId || original.configRevision !== profile.configRevision)
    throw new ManagementCommandError('conflict');
  return {
    profileId: profile.profileId,
    configRevision: profile.configRevision,
    selectionDigest: managementDigest({ profile, [directoryField]: coordinates.directories }),
    resourceId: coordinates.resourceId,
  };
}
