import { ManagementCommandError, storedManagementCommandSchema } from './commandRecords.js';
import { managementDigest, managementValuesEqual } from './identity.js';
import type { ManagementCommandStore, ManagementTarget, StoredManagementCommand } from './commandRecords.js';
import type { ProviderManagementProfile } from './profile.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { SecretFingerprintKdf } from './secretFingerprint.js';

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

/** Checking-only facts. Neither check supplies current material or a mutation target. */
export interface OriginalManagementRead {
  assertOriginal(): void;
  assertNamespace(): void;
}
export type CaptureManagementCommandRead = (
  input: Pick<ManagementTarget, 'profileId' | 'configRevision'>,
  original?: StoredManagementCommand
) => OriginalManagementRead;
export interface OriginalManagementIdentity {
  observeExistingHeader(descriptor: Readonly<SecretFingerprintKdf>): CapturedHostFingerprintIdentity;
  captureOriginal(saved: StoredManagementCommand): CapturedHostFingerprintIdentity;
}
export interface ManagementNamespaceObservation {
  readonly resourceId: string;
  assertCurrent(): void;
}

const held = (): never => { throw new ManagementCommandError('held'); };
const checkReadGuard = (result: unknown): void => {
  if (result !== undefined) {
    void Promise.resolve(result).catch(() => {});
    held();
  }
};

/** The same captured profile and physical namespace, without deriving its material identity. */
export function observeManagementNamespace(
  profile: ProviderManagementProfile,
  captureCoordinates: () => { resourceId: string; directories: unknown },
  assertCurrent: () => void
): ManagementNamespaceObservation {
  checkReadGuard(assertCurrent());
  const original = structuredClone(profile), coordinates = structuredClone(captureCoordinates());
  let lost = false;
  const current = () => {
    if (lost) held();
    try {
      checkReadGuard(assertCurrent());
      if (!managementValuesEqual(profile, original) ||
          !managementValuesEqual(captureCoordinates(), coordinates)) held();
      checkReadGuard(assertCurrent());
    } catch (error) { lost = true; throw error; }
  };
  current();
  return Object.freeze({ resourceId: coordinates.resourceId, assertCurrent: current });
}

/** A saved receipt remains its own read authority; its digest never becomes a fresh target. */
export function captureOriginalManagementRead(options: {
  input: Pick<ManagementTarget, 'profileId' | 'configRevision'>;
  original?: StoredManagementCommand;
  namespace: ManagementNamespaceObservation;
  store: ManagementCommandStore;
  identity?: OriginalManagementIdentity;
  assertCurrent(): void;
}): OriginalManagementRead {
  const original = options.original === undefined ? undefined :
    storedManagementCommandSchema.parse(structuredClone(options.original));
  if (original && (original.profileId !== options.input.profileId ||
      original.configRevision !== options.input.configRevision || original.resourceId !== options.namespace.resourceId))
    throw new ManagementCommandError('conflict');
  checkReadGuard(options.assertCurrent());
  checkReadGuard(options.namespace.assertCurrent());
  const header = original?.selectionFingerprintKdf === undefined ? undefined :
    (options.identity ?? held()).observeExistingHeader(original.selectionFingerprintKdf);
  const receipt = original?.selectionFingerprintKdf === undefined ? undefined :
    (options.identity ?? held()).captureOriginal(original);
  if (header && header.value !== receipt?.value) held();
  let lost = false;
  const assertNamespace = () => {
    if (lost) held();
    try {
      checkReadGuard(options.assertCurrent());
      checkReadGuard(options.namespace.assertCurrent());
      if (header) checkReadGuard(header.assertCurrent());
      if (original && options.namespace.resourceId !== original.resourceId) held();
    } catch (error) { lost = true; throw error; }
  };
  const assertOriginal = () => {
    assertNamespace();
    try {
      if (original) {
        const current = options.store.read(original.commandId);
        if (!current || !managementValuesEqual(options.original, original) ||
            !managementValuesEqual(current, original)) held();
        if (receipt) checkReadGuard(receipt.assertCurrent());
      }
      assertNamespace();
    } catch (error) { lost = true; throw error; }
  };
  assertOriginal();
  return Object.freeze({ assertOriginal, assertNamespace });
}
