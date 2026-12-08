import { ManagementCommandError } from '../management/commandRecords.js';
import { managementValuesEqual } from '../management/identity.js';
import { secretFingerprintKdfSchema } from '../management/secretFingerprint.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import { PreparedRuntimeSourceSeed } from './PreparedRuntimeSourceSeed.js';

function held(): never { throw new ManagementCommandError('held'); }

type Waiter = { assertCurrent(): void };
function captureWaiter(check: () => void): Waiter {
  let lost = false;
  return {
    assertCurrent() {
      if (lost) held();
      try {
        check();
      } catch (error) {
        lost = true;
        throw error;
      }
    },
  };
}

type Pending = {
  seed: ProviderManagementProfile;
  result: Promise<PreparedRuntimeSourceSeed>;
  settled: Promise<void>;
  waiters: Set<Waiter>;
};

function seedKey(seed: ProviderManagementProfile, descriptor: SecretFingerprintKdf): string {
  return JSON.stringify([
    seed.provider,
    seed.profileId,
    seed.configRevision,
    descriptor.version,
    descriptor.salt,
  ]);
}

/** Keys come only from admitted private seeds and strict original receipts, never request IDs. */
export class PreparedRuntimeSourceSeeds {
  private readonly prepared = new Map<string, PreparedRuntimeSourceSeed>();
  private readonly pending = new Map<string, Pending>();
  private readonly ownerIds = new WeakMap<() => void, number>();
  private nextOwnerId = 1;
  private sealed = false;

  private keyForOwner(
    seed: ProviderManagementProfile,
    descriptor: SecretFingerprintKdf,
    assertOriginal: () => void
  ): string {
    let ownerId = this.ownerIds.get(assertOriginal);
    if (ownerId === undefined) {
      ownerId = this.nextOwnerId++;
      this.ownerIds.set(assertOriginal, ownerId);
    }
    return `${seedKey(seed, descriptor)}:${ownerId}`;
  }

  sealPreparations(): void {
    this.sealed = true;
  }

  async settlePreparations(): Promise<void> {
    while (this.pending.size > 0)
      await Promise.all([...this.pending.values()].map((value) => value.settled));
  }

  current(
    seed: ProviderManagementProfile,
    descriptor: SecretFingerprintKdf,
    assertOriginal?: () => void
  ): PreparedRuntimeSourceSeed {
    if (assertOriginal) {
      assertOriginal();
      const original = this.prepared.get(this.keyForOwner(seed, descriptor, assertOriginal));
      if (!original) held();
      original.assertMatches(seed, descriptor);
      assertOriginal();
      return original;
    }
    const prefix = `${seedKey(seed, descriptor)}:`;
    const matches = [...this.prepared.entries()].filter(([key]) => key.startsWith(prefix));
    if (matches.length !== 1) held();
    const original = matches[0]![1];
    original.assertMatches(seed, descriptor);
    return original;
  }

  async prepare(
    seed: ProviderManagementProfile,
    descriptor: SecretFingerprintKdf,
    assertOriginal: () => void,
    assertOperationCurrent: () => void
  ): Promise<PreparedRuntimeSourceSeed> {
    if (this.sealed) held();
    const waiter = captureWaiter(assertOperationCurrent);
    waiter.assertCurrent();
    assertOriginal();
    if (this.sealed) held();
    const originalDescriptor = secretFingerprintKdfSchema.parse(descriptor);
    // A prepared seed is authority-bearing: never reuse one across distinct original owners.
    const key = this.keyForOwner(seed, originalDescriptor, assertOriginal);
    const ready = this.prepared.get(key);
    if (ready) {
      const finalizing = this.pending.get(key);
      if (finalizing) await finalizing.settled;
      ready.assertMatches(seed, originalDescriptor);
      assertOriginal();
      waiter.assertCurrent();
      if (this.sealed) held();
      return ready;
    }
    let pending = this.pending.get(key);
    if (pending && !managementValuesEqual(pending.seed, seed)) held();
    if (!pending) {
      const originalSeed = structuredClone(seed);
      const waiters = new Set([waiter]);
      const preparationCurrent = () => {
        if (this.sealed) held();
        let live = false;
        for (const candidate of waiters) {
          try {
            candidate.assertCurrent();
            live = true;
          } catch {
            waiters.delete(candidate);
          }
        }
        if (!live || this.sealed) held();
      };
      const completion = Promise.withResolvers<PreparedRuntimeSourceSeed>();
      const settlement = Promise.withResolvers<void>();
      pending = {
        seed: originalSeed,
        result: completion.promise,
        settled: settlement.promise,
        waiters,
      };
      void completion.promise.catch(() => {});
      this.pending.set(key, pending);
      const originalPending = pending;
      // Publish the pending slot before a caller guard can reenter preparation.
      // A synchronous throw must still settle the slot, or settlePreparations() waits forever.
      let creation: Promise<PreparedRuntimeSourceSeed>;
      try {
        creation = PreparedRuntimeSourceSeed.create(
          seed,
          originalDescriptor,
          assertOriginal,
          preparationCurrent
        );
      } catch (error) {
        creation = Promise.reject(error);
      }
      void creation
        .then((value) => {
          value.assertMatches(seed, originalDescriptor);
          preparationCurrent();
          if (this.pending.get(key) !== originalPending) held();
          this.prepared.set(key, value);
          completion.resolve(value);
        })
        .catch((error) => {
          completion.reject(error);
        })
        .finally(() => {
          if (this.pending.get(key) === originalPending) this.pending.delete(key);
          settlement.resolve();
        });
    } else pending.waiters.add(waiter);
    let value: PreparedRuntimeSourceSeed;
    try {
      value = await pending.result;
    } finally {
      pending.waiters.delete(waiter);
      await pending.settled;
    }
    waiter.assertCurrent();
    assertOriginal();
    value.assertMatches(seed, originalDescriptor);
    if (this.sealed) held();
    return value;
  }
}
