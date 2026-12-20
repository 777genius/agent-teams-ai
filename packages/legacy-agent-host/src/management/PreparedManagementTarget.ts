import { PreparedRuntimeTransport } from './runtimeTransport.js';
import { ManagementCommandError } from './commandRecords.js';
import { managementValuesEqual } from './identity.js';
import { secretFingerprintKdfSchema } from './secretFingerprint.js';
import { deriveProtectedMaterialFingerprint } from './deriveProtectedMaterialFingerprint.js';
import type { ManagementTarget } from './commandRecords.js';
import type { ProviderManagementProfile } from './profile.js';
import type { SecretFingerprint, SecretFingerprintKdf } from './secretFingerprint.js';
import { passCheck } from '../adapters/fs/verificationPass.js';
import type { PreparedRuntimeSourceManagement } from '../composition/runtimeSourceContracts.js';

type Coordinates = { resourceId: string; directories: unknown };

/** A private, original profile proof. Reading it never derives a new identity or grants an effect. */
export class PreparedManagementTarget {
  readonly target: Readonly<ManagementTarget>;
  readonly fingerprintKdf: Readonly<SecretFingerprintKdf>;
  readonly mechanismDigest: string;
  readonly #profile: ProviderManagementProfile;
  readonly #assertOriginal: () => void;
  readonly #runtimeTransport: PreparedRuntimeTransport | undefined;
  #sourceOriginal: PreparedRuntimeSourceManagement | undefined;
  #lost = false;
  #observing = 0;
  /** passGuard key of the current check; a newly retained source original starts a new one. */
  #check: object = {};

  private constructor(
    profile: ProviderManagementProfile,
    coordinates: Coordinates,
    proof: SecretFingerprint,
    mechanismDigest: string,
    assertOriginal: () => void,
    runtimeTransport?: PreparedRuntimeTransport
  ) {
    this.#profile = profile;
    this.#runtimeTransport = runtimeTransport;
    this.mechanismDigest = mechanismDigest;
    this.#assertOriginal = assertOriginal;
    this.fingerprintKdf = Object.freeze({ ...proof.fingerprintKdf });
    this.target = Object.freeze({
      profileId: profile.profileId,
      configRevision: profile.configRevision,
      selectionDigest: proof.fingerprint,
      selectionFingerprintKdf: this.fingerprintKdf,
      resourceId: coordinates.resourceId,
    });
    this.assertCurrent();
    Object.freeze(this);
  }

  /** The retained callback guards profile lifetime; command deadlines stay with their owner. */
  static async create(
    profile: ProviderManagementProfile,
    coordinates: Coordinates,
    original: SecretFingerprintKdf,
    assertOriginal: () => void,
    assertPreparationCurrent: () => void = () => {},
    runtimeTransport?: PreparedRuntimeTransport
  ): Promise<PreparedManagementTarget> {
    assertOriginal();
    const capturedProfile = structuredClone(profile);
    const capturedCoordinates = structuredClone(coordinates);
    const descriptor = secretFingerprintKdfSchema.parse(original);
    let lost = false;
    const check = () => {
      if (lost) throw new ManagementCommandError('held');
      try {
        assertOriginal();
        if (capturedProfile.runtimeTransport) {
          if (!(runtimeTransport instanceof PreparedRuntimeTransport) ||
              !runtimeTransport.matches(capturedProfile.runtimeTransport))
            throw new ManagementCommandError('held');
          runtimeTransport.assertProvider(capturedProfile.provider);
        } else if (runtimeTransport !== undefined) throw new ManagementCommandError('conflict');
        if (
          !managementValuesEqual(profile, capturedProfile) ||
          !managementValuesEqual(coordinates, capturedCoordinates) ||
          !managementValuesEqual(original, descriptor)
        )
          throw new ManagementCommandError('held');
      } catch (error) {
        lost = true;
        throw error;
      }
    };
    const checkPreparation = () => {
      check();
      assertPreparationCurrent();
    };
    checkPreparation();
    let proof: SecretFingerprint;
    try {
      proof = await deriveProtectedMaterialFingerprint(
        {
          domain: 'agent-teams/management-target/v2',
          profile: capturedProfile,
          directories: capturedCoordinates.directories,
        },
        descriptor,
        checkPreparation
      );
    } finally {
      checkPreparation();
    }
    const {
      profileId: _profileId,
      configRevision: _configRevision,
      ...mechanism
    } = capturedProfile;
    const mechanismProof = await deriveProtectedMaterialFingerprint(
      {
        domain: 'agent-teams/model-readiness-mechanism/v2',
        mechanism,
      },
      descriptor,
      checkPreparation
    );
    checkPreparation();
    return new PreparedManagementTarget(
      capturedProfile,
      capturedCoordinates,
      proof,
      mechanismProof.fingerprint,
      check,
      runtimeTransport
    );
  }

  captureRuntimeTransport(): PreparedRuntimeTransport | undefined {
    this.assertCurrent();
    const original = this.#runtimeTransport;
    this.assertCurrent();
    return original;
  }

  assertCurrent(): void {
    if (this.#lost) throw new ManagementCommandError('held');
    if (this.#observing) return;
    try {
      // One verdict per verification pass; every other check observes the originals again.
      passCheck(this.#check, () => {
        this.#assertOriginal();
        this.#sourceOriginal?.assertCurrent();
      });
    } catch (error) {
      this.#lost = true;
      throw error;
    }
  }

  /** The actual selected-source result is retained once, including on an already warm target. */
  retainSourceOriginal(source: PreparedRuntimeSourceManagement): void {
    try {
      this.assertMatches(source.profile);
      source.assertCurrent();
      if (!this.#sourceOriginal) {
        this.#sourceOriginal = source;
        this.#check = {};
      }
      this.assertCurrent();
      source.assertCurrent();
    } catch (error) {
      this.#lost = true;
      throw error;
    }
  }

  /** One synchronous readonly observation. Native/effect authority must be checked again outside it. */
  observeCurrent(profile: Readonly<ProviderManagementProfile>, read: () => boolean): boolean {
    this.assertCurrent();
    if (!managementValuesEqual(profile, this.#profile))
      throw new ManagementCommandError('conflict');
    this.#observing++;
    try {
      const result = read();
      if (typeof result !== 'boolean') throw new ManagementCommandError('held');
      return result;
    } finally {
      this.#observing--;
    }
  }

  assertMatches(profile: Readonly<ProviderManagementProfile>): void {
    this.assertCurrent();
    if (!managementValuesEqual(profile, this.#profile))
      throw new ManagementCommandError('conflict');
    this.assertCurrent();
  }
}
