import { testPhysicalStart, testPhysicalEnd } from '../diagnostics/testSyncSpanRing.js';
import { FileHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import { isAcquiredProfileWriterCheck, observeAcquiredWriterRoot } from '../adapters/profile/ProfileWriterLease.js';
import { isGenuineManagementCommandStore } from '../adapters/providers/FileManagementCommandStore.js';
import { isRuntimeSourcePlainData } from './runtimeSourcePlainData.js';
import {
  canonicalManagementValue,
  managementValuesEqual,
  managementValuesEqualToProven,
} from '../management/identity.js';
import {
  bracketedCheck,
  passGuard,
  verificationBarrier,
  verificationFence as testOriginalVerificationFence,
} from '../adapters/fs/verificationPass.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import { secretFingerprintKdfSchema } from '../management/secretFingerprint.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { ManagementCommandStore, StoredManagementCommand } from '../management/commandRecords.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';

/** A salt descriptor for existing identities, never a new account or allocation authority. */
/** The full, never bracket-skipped check of each header observed here (captureOriginal). */
const fullHeaderChecks = new WeakMap<CapturedHostFingerprintIdentity, () => void>();

export class ManagementFingerprintIdentity {
  private file: FileHostFingerprintIdentity | undefined;
  private lost = false;
  private identityLost = false;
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
        this.fileOwner().readExisting();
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
      const file = this.fileOwner(), existing = file.readExisting();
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
      return file.createInitial(() => {
        this.assertIdentityCurrent();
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

  /** Checking-only observation on this same physical owner, independent of fresh history admission. */
  observeExistingHeader(descriptor: Readonly<SecretFingerprintKdf>): CapturedHostFingerprintIdentity {
    const expected = secretFingerprintKdfSchema.parse(descriptor);
    const existing = this.fileOwner().readExisting();
    if (!existing) {
      this.identityLost = true;
      throw new ManagementCommandError('held');
    }
    // A foreign caller's descriptor cannot retire another valid original in this namespace.
    if (!managementValuesEqual(existing.value.fingerprintKdf, expected))
      throw new ManagementCommandError('held');
    let lost = false;
    // Inside one check bracket an identical repeat is closed by the bracket (withCheckBracket).
    const owner = {};
    const assertCurrent = () => bracketedCheck(owner, check);
    const check = () => {
      if (lost) throw new ManagementCommandError('held');
      try {
        verificationFence(() => {
          this.assertIdentityCurrent();
          existing.assertCurrent();
        });
        if (!managementValuesEqualToProven(descriptor, expected))
          throw new ManagementCommandError('held');
      } catch (error) { lost = true; throw error; }
    };
    assertCurrent();
    const observed = Object.freeze({ value: existing.value, assertCurrent });
    fullHeaderChecks.set(observed, check);
    return observed;
  }

  /** Retain the actual original receipt; never census, derive or initialize while reading it. */
  captureOriginal(saved: StoredManagementCommand): CapturedHostFingerprintIdentity {
    const original = structuredClone(saved);
    if (original.selectionFingerprintKdf === undefined) throw new ManagementCommandError('held');
    const header = this.observeExistingHeader(original.selectionFingerprintKdf);
    const fullHeader = fullHeaderChecks.get(header)!;
    let lost = false;
    // The private original never changes; its canonical form is prepared once.
    const originalForm = canonicalManagementValue(original);
    const guard = {};
    // Inside one check bracket an identical repeat is closed by the bracket (withCheckBracket).
    const assertOriginal = () => bracketedCheck(guard, checkOriginal);
    const checkOriginal = () => {
      if (lost) throw new ManagementCommandError('held');
      try {
        // Nested guards of one synchronous pass ask for this same original many times. The first
        // check of a pass stays a full fenced observation; an identical repeat is shared only while
        // no write, boundary or failure happened since. An opaque check inside the fence is an
        // effect, so its verdict is never shared.
        passGuard(guard, () => verificationFence(() => {
          // Decided before any writer, store or caller value runs or is read. Only the Host's own
          // genuine store and an acquired lease's own writer check, over plain retained data, run
          // no caller code here; anything else (an injected writer that could have effects or turn
          // `saved` into an accessor, an injected store, caller accessors) stays opaque.
          const hostOwned =
            isGenuineManagementCommandStore(this.commands) &&
            isAcquiredProfileWriterCheck(this.assertWriter) &&
            isRuntimeSourcePlainData(saved);
          this.assertIdentityCurrent();
          header.assertCurrent();
          const testPhysical = process.platform === 'win32' ? testPhysicalStart() : undefined;
          let current: string | undefined;
          try { current = this.commands.readCanonical
            ? this.commands.readCanonical(original.commandId)
            : canonicalOf(this.commands.read(original.commandId)); }
          finally { testPhysicalEnd('c', testPhysical); }
          if (current !== originalForm || !managementValuesEqualToProven(saved, original))
            throw new ManagementCommandError('held');
          // Opaque store/caller work cannot be reused by an enclosing composite guard.
          if (!hostOwned) verificationBarrier('opaque-check');
          // Always in full, even inside a check bracket: this check closes the store read above
          // for every caller (PreparedManagementTargets assertOriginal and the legacy management
          // read), whatever ran between the bracket's opening and this read.
          fullHeader();
        }));
      } catch (error) {
        lost = true;
        // A receipt failure may be local, but observed physical namespace loss is not.
        fullHeader();
        throw error;
      }
    };
    assertOriginal();
    return Object.freeze({ value: header.value, assertCurrent: assertOriginal });
  }

  private checkHistory(descriptor?: Readonly<SecretFingerprintKdf>): void {
    if (this.historyChecked) return;
    this.assertIdentityCurrent();
    this.assertRuntimeHistory(descriptor);
    this.assertIdentityCurrent();
    this.historyChecked = true;
  }

  private assertIdentityCurrent(): void {
    if (this.identityLost) throw new ManagementCommandError('held');
    try { this.assertWriter(); }
    catch (error) { this.identityLost = true; throw error; }
  }

  /** assertIdentityCurrent whose acquired lease hands its fresh root observation to the Header. */
  private observeWriterRoot(): ReturnType<typeof observeAcquiredWriterRoot> {
    if (this.identityLost) throw new ManagementCommandError('held');
    try { return observeAcquiredWriterRoot(this.assertWriter, this.storageRoot); }
    catch (error) { this.identityLost = true; throw error; }
  }

  private fileOwner(): FileHostFingerprintIdentity {
    this.assertIdentityCurrent();
    if (!this.file) {
      try {
        this.file = new FileHostFingerprintIdentity(this.storageRoot, this.owner,
          () => this.assertIdentityCurrent(), () => this.observeWriterRoot());
      } catch (error) { this.identityLost = true; throw error; }
    }
    return this.file;
  }
}

function canonicalOf(value: unknown): string | undefined {
  return value === undefined ? undefined : canonicalManagementValue(value);
}

// TEST-only fixed category; identical original fence and checks.
function verificationFence<T>(run: () => T): T { return testOriginalVerificationFence(run, 'm'); }
