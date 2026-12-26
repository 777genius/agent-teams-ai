import { FileManagementCommandStore } from '../../dist/adapters/providers/FileManagementCommandStore.js';
import { ManagementFingerprintIdentity } from '../../dist/composition/ManagementFingerprintIdentity.js';
import { RuntimeSourceIndex } from '../../dist/composition/RuntimeSourceIndex.js';
import type { TeamHostProfile } from '../../dist/composition/TeamHost.js';

const cleanupWriters = new WeakMap<object, () => void>();

/**
 * The writer pair of the production Host (TeamHost.ts): a gated wrapper for admission, and the
 * acquired lease's own check as the cleanup writer that the index and the Header identity use.
 */
export function productionWriter(lease: { assertCurrent: () => void }): () => void {
  const writer = () => lease.assertCurrent();
  cleanupWriters.set(writer, lease.assertCurrent);
  return writer;
}

/** Real original namespace for direct source fixtures; no mocked digest or alternate authority. */
export function createTestRuntimeSourceIndex(
  profile: TeamHostProfile,
  assertWriter: () => void,
  options: NonNullable<ConstructorParameters<typeof RuntimeSourceIndex>[2]> = {}
): RuntimeSourceIndex {
  const cleanupWriter = options.assertCleanupWriter ?? cleanupWriters.get(assertWriter) ?? assertWriter;
  const identity = new ManagementFingerprintIdentity(
    profile.owner.storageRoot,
    { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId },
    cleanupWriter,
    new FileManagementCommandStore(profile.owner.storageRoot),
    () => index.assertFingerprintIdentityCreationEligible()
  );
  const index: RuntimeSourceIndex = new RuntimeSourceIndex(profile, assertWriter, {
    assertCleanupWriter: cleanupWriter,
    captureFingerprintIdentity: () => identity.capture(),
    captureOriginalFingerprintIdentity: (saved) => identity.captureOriginal(saved),
    ...options,
  });
  return index;
}
