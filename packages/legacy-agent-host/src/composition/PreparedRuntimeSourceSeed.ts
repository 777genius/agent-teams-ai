import { ManagementCommandError } from '../management/commandRecords.js';
import { deriveProtectedMaterialFingerprint } from '../management/deriveProtectedMaterialFingerprint.js';
import { managementValuesEqual } from '../management/identity.js';
import { secretFingerprintKdfSchema } from '../management/secretFingerprint.js';
import { runtimeDigest } from '../runtime/identity.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type { SecretFingerprint, SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { RuntimeSourceGrant } from './runtimeSourceContracts.js';

const held = (): never => { throw new ManagementCommandError('held'); };

/** Strong private seed proof; only the original raw profile and descriptor may reuse it. */
export class PreparedRuntimeSourceSeed {
  private lost = false;
  private constructor(
    private readonly seed: ProviderManagementProfile,
    private readonly proof: SecretFingerprint,
    private readonly assertOriginal: () => void
  ) {}

  static async create(
    seed: ProviderManagementProfile,
    descriptor: SecretFingerprintKdf,
    assertOriginal: () => void,
    assertPreparationCurrent: () => void
  ): Promise<PreparedRuntimeSourceSeed> {
    const originalSeed = structuredClone(seed);
    const originalDescriptor = secretFingerprintKdfSchema.parse(descriptor);
    const lifetimeCurrent = () => {
      assertOriginal();
      if (!managementValuesEqual(seed, originalSeed) ||
          !managementValuesEqual(descriptor, originalDescriptor)) held();
    };
    const preparationCurrent = () => { lifetimeCurrent(); assertPreparationCurrent(); };
    preparationCurrent();
    const proof = await deriveProtectedMaterialFingerprint({
      domain: 'agent-teams/runtime-source-seed/v2', seed: originalSeed,
    }, originalDescriptor, preparationCurrent);
    preparationCurrent();
    return new PreparedRuntimeSourceSeed(originalSeed, {
      fingerprint: proof.fingerprint, fingerprintKdf: Object.freeze({ ...proof.fingerprintKdf }),
    }, lifetimeCurrent);
  }

  get fingerprintKdf(): Readonly<SecretFingerprintKdf> { return this.proof.fingerprintKdf; }

  assertCurrent(): void {
    if (this.lost) held();
    try { this.assertOriginal(); } catch (error) { this.lost = true; throw error; }
  }

  assertMatches(seed: ProviderManagementProfile, descriptor: SecretFingerprintKdf): void {
    this.assertCurrent();
    if (!managementValuesEqual(seed, this.seed) ||
        !managementValuesEqual(descriptor, this.proof.fingerprintKdf)) held();
  }

  selectionDigest(grant: RuntimeSourceGrant): string {
    this.assertCurrent();
    if (grant.profileId !== this.seed.profileId || grant.configRevision !== this.seed.configRevision ||
        grant.runtimeId !== this.seed.provider) held();
    return runtimeDigest({
      domain: 'agent-teams/runtime-source-selection/v2', grant, seed: this.proof,
    });
  }
}

type Waiter = { assertCurrent(): void };
function captureWaiter(check: () => void): Waiter {
  let lost = false;
  return { assertCurrent() {
    if (lost) held();
    try { check(); } catch (error) { lost = true; throw error; }
  } };
}

type Pending = {
  seed: ProviderManagementProfile;
  result: Promise<PreparedRuntimeSourceSeed>;
  waiters: Set<Waiter>;
};

function seedKey(seed: ProviderManagementProfile, descriptor: SecretFingerprintKdf): string {
  return JSON.stringify([seed.provider, seed.profileId, seed.configRevision,
    descriptor.version, descriptor.salt]);
}

/** Keys come only from admitted private seeds and strict original receipts, never request IDs. */
export class PreparedRuntimeSourceSeeds {
  private readonly prepared = new Map<string, PreparedRuntimeSourceSeed>();
  private readonly pending = new Map<string, Pending>();

  current(seed: ProviderManagementProfile, descriptor: SecretFingerprintKdf): PreparedRuntimeSourceSeed {
    const original = this.prepared.get(seedKey(seed, descriptor)) ?? held();
    original.assertMatches(seed, descriptor);
    return original;
  }

  async prepare(
    seed: ProviderManagementProfile,
    descriptor: SecretFingerprintKdf,
    assertOriginal: () => void,
    assertOperationCurrent: () => void
  ): Promise<PreparedRuntimeSourceSeed> {
    const waiter = captureWaiter(assertOperationCurrent);
    waiter.assertCurrent();
    assertOriginal();
    const originalDescriptor = secretFingerprintKdfSchema.parse(descriptor);
    const key = seedKey(seed, originalDescriptor);
    const ready = this.prepared.get(key);
    if (ready) {
      ready.assertMatches(seed, originalDescriptor);
      waiter.assertCurrent();
      return ready;
    }
    let pending = this.pending.get(key);
    if (pending && !managementValuesEqual(pending.seed, seed)) held();
    if (!pending) {
      const originalSeed = structuredClone(seed);
      const waiters = new Set([waiter]);
      const preparationCurrent = () => {
        let live = false;
        for (const candidate of waiters) {
          try { candidate.assertCurrent(); live = true; } catch { waiters.delete(candidate); }
        }
        if (!live) held();
      };
      const completion = Promise.withResolvers<PreparedRuntimeSourceSeed>();
      pending = { seed: originalSeed, result: completion.promise, waiters };
      this.pending.set(key, pending);
      const originalPending = pending;
      // Publish the pending slot before a caller guard can reenter preparation.
      void PreparedRuntimeSourceSeed.create(seed, originalDescriptor, assertOriginal,
        preparationCurrent).then(value => {
        value.assertMatches(seed, originalDescriptor);
        preparationCurrent();
        if (this.pending.get(key) === originalPending) this.prepared.set(key, value);
        completion.resolve(value);
      }).catch(error => { completion.reject(error); }).finally(() => {
        if (this.pending.get(key) === originalPending) this.pending.delete(key);
      });
    } else pending.waiters.add(waiter);
    try {
      const value = await pending.result;
      waiter.assertCurrent();
      assertOriginal();
      value.assertMatches(seed, originalDescriptor);
      return value;
    } finally {
      pending.waiters.delete(waiter);
    }
  }
}
