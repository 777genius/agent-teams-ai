import { FileHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import { managementValuesEqual } from '../management/identity.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { ManagementCommandStore } from '../management/commandRecords.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';

/** A salt descriptor for existing identities, never a new account or allocation authority. */
export class ManagementFingerprintIdentity {
  private file: FileHostFingerprintIdentity | undefined;
  private lost = false;
  private historyChecked = false;

  constructor(
    private readonly storageRoot: string,
    private readonly owner: { ownerId: string; profileId: string },
    private readonly assertWriter: () => void,
    private readonly commands: ManagementCommandStore,
    private readonly assertCreationEligible: () => void = () => {},
    private readonly assertRuntimeHistory: (descriptor?: Readonly<SecretFingerprintKdf>) => void = () => {}
  ) {}

  /** Initialize alongside the existing management store so later metadata reads stay read-only. */
  initialize(deferHistory: () => boolean = () => false): void {
    try {
      if (deferHistory()) {
        this.assertWriter();
        this.file ??= new FileHostFingerprintIdentity(this.storageRoot, this.owner, this.assertWriter);
        this.file.readExisting();
      } else this.capture();
    } catch {
      this.lost = true;
      // Read-only original receipts and physical cleanup do not require a new secret identity.
      // Protected work calls capture again and receives the retained failure.
    }
  }

  capture(): CapturedHostFingerprintIdentity {
    if (this.lost) throw new ManagementCommandError('held');
    try {
      this.assertWriter();
      this.file ??= new FileHostFingerprintIdentity(this.storageRoot, this.owner, this.assertWriter);
      const existing = this.file.readExisting();
      if (existing) {
        for (const row of this.commands.list()) {
          if (row.selectionFingerprintKdf !== undefined &&
              !managementValuesEqual(row.selectionFingerprintKdf, existing.value.fingerprintKdf))
            throw new ManagementCommandError('held');
        }
        this.checkHistory(existing.value.fingerprintKdf);
        existing.assertCurrent();
        return existing;
      }
      return this.file.createInitial(() => {
        this.assertWriter();
        this.assertCreationEligible();
        // The strict command store is already an admitted, bounded-record namespace.
        // Never replace a descriptor referenced by a protected management/source original.
        for (const row of this.commands.list()) {
          if (row.selectionFingerprintKdf !== undefined ||
              row.kind === 'credential.set' && row.openCodeV2?.authWitnessVersion === 2)
            throw new ManagementCommandError('held');
        }
        this.checkHistory();
      });
    } catch (error) {
      this.lost = true;
      throw error;
    }
  }

  private checkHistory(descriptor?: Readonly<SecretFingerprintKdf>): void {
    if (this.historyChecked) return;
    this.assertWriter();
    this.assertRuntimeHistory(descriptor);
    this.assertWriter();
    this.historyChecked = true;
  }
}
