import { FileHostFingerprintIdentity } from '../../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { RuntimeSourceIndex } from '../../dist/composition/RuntimeSourceIndex.js';
import type { TeamHostProfile } from '../../dist/composition/TeamHost.js';

/** Real original namespace for direct source fixtures; no mocked digest or alternate authority. */
export function createTestRuntimeSourceIndex(
  profile: TeamHostProfile,
  assertWriter: () => void,
  options: NonNullable<ConstructorParameters<typeof RuntimeSourceIndex>[2]> = {}
): RuntimeSourceIndex {
  const header = new FileHostFingerprintIdentity(profile.owner.storageRoot,
    { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId }, assertWriter);
  const index: RuntimeSourceIndex = new RuntimeSourceIndex(profile, assertWriter, {
    ...options,
    captureFingerprintIdentity: () => header.readExisting() ??
      header.createInitial(() => index.assertFingerprintIdentityCreationEligible()),
  });
  return index;
}
