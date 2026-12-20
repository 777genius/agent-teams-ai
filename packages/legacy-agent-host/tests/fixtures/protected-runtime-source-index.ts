import { FileManagementCommandStore } from '../../dist/adapters/providers/FileManagementCommandStore.js';
import { ManagementFingerprintIdentity } from '../../dist/composition/ManagementFingerprintIdentity.js';
import { RuntimeSourceIndex } from '../../dist/composition/RuntimeSourceIndex.js';
import type { TeamHostProfile } from '../../dist/composition/TeamHost.js';

/** Real original namespace for direct source fixtures; no mocked digest or alternate authority. */
export function createTestRuntimeSourceIndex(
  profile: TeamHostProfile,
  assertWriter: () => void,
  options: NonNullable<ConstructorParameters<typeof RuntimeSourceIndex>[2]> = {}
): RuntimeSourceIndex {
  const identity = new ManagementFingerprintIdentity(
    profile.owner.storageRoot,
    { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId },
    assertWriter,
    new FileManagementCommandStore(profile.owner.storageRoot),
    () => index.assertFingerprintIdentityCreationEligible()
  );
  const index: RuntimeSourceIndex = new RuntimeSourceIndex(profile, assertWriter, {
    captureFingerprintIdentity: () => identity.capture(),
    captureOriginalFingerprintIdentity: (saved) => identity.captureOriginal(saved),
    ...options,
  });
  return index;
}
