import {
  ManagementCommandError,
  storedRuntimeSourceCommandSchema,
} from '../management/commandRecords.js';
import type { StoredRuntimeSourceCommand } from '../management/commandRecords.js';
import { isDeepStrictEqual } from 'node:util';
import { deriveProtectedMaterialFingerprint } from '../management/deriveProtectedMaterialFingerprint.js';
import { managementValuesEqual } from '../management/identity.js';
import { secretFingerprintKdfSchema } from '../management/secretFingerprint.js';
import { runtimeDigest } from '../runtime/identity.js';
import {
  protectedRuntimeSourceGrantSchema,
  runtimeSourceCandidateSchema,
  runtimeSourceIdentitySchema,
  protectedRuntimeSourceInputSchema,
} from './runtimeSourceContracts.js';
import { runtimeSourceRecipeMaterial } from './runtimeSourceProcessOrigin.js';
import type { SourceRecipeIdentity } from './runtimeSourceProcessOrigin.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type { SecretFingerprint, SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type {
  RuntimeSourceGrant,
  ProtectedRuntimeSourceGrant,
  RuntimeSourceCandidate,
  RuntimeSourceIdentity,
  ProtectedRuntimeSourceInput,
} from './runtimeSourceContracts.js';

const held = (): never => {
  throw new ManagementCommandError('held');
};
const seedToken = Symbol('prepared-runtime-source-seed');
const candidateToken = Symbol('prepared-runtime-source-candidate');
const baseToken = Symbol('prepared-runtime-source-base');

function checkVoid(check: () => void): void {
  const result: unknown = check();
  if (result !== undefined) {
    void Promise.resolve(result).catch(() => {});
    held();
  }
}

/** Narrow OpenCode BASE proof, retained by the existing selected original holder. */
export class PreparedRuntimeSourceBase {
  readonly #raw: SourceRecipeIdentity;
  readonly #header: CapturedHostFingerprintIdentity;
  readonly #proof: SecretFingerprint;
  readonly #current: () => void;
  #lost = false;

  private constructor(
    token: symbol,
    raw: SourceRecipeIdentity,
    header: CapturedHostFingerprintIdentity,
    proof: SecretFingerprint,
    current: () => void
  ) {
    if (token !== baseToken) held();
    this.#raw = raw;
    this.#header = header;
    this.#proof = proof;
    this.#current = current;
    Object.freeze(this);
  }

  static async create(
    raw: SourceRecipeIdentity,
    header: CapturedHostFingerprintIdentity,
    assertOriginal: () => void,
    assertPreparing: () => void
  ): Promise<PreparedRuntimeSourceBase> {
    if (raw.provider !== 'opencode') return held();
    const original = structuredClone(raw);
    const stable = () => {
      checkVoid(assertOriginal);
      header.assertCurrent();
      if (!isDeepStrictEqual(raw, original)) held();
      checkVoid(assertOriginal);
    };
    const current = () => {
      stable();
      try {
        checkVoid(assertPreparing);
      } finally {
        stable();
      }
    };
    current();
    const proof = await deriveProtectedMaterialFingerprint(
      {
        domain: 'agent-teams/runtime-source-base/v3',
        ...runtimeSourceRecipeMaterial(original),
      },
      header.value.fingerprintKdf,
      current
    );
    current();
    if (!isDeepStrictEqual(proof.fingerprintKdf, header.value.fingerprintKdf)) held();
    return new PreparedRuntimeSourceBase(baseToken, original, header, proof, stable);
  }

  read(raw: SourceRecipeIdentity, header: CapturedHostFingerprintIdentity) {
    if (
      !(#raw in this) ||
      !isDeepStrictEqual(raw, this.#raw) ||
      header.value !== this.#header.value
    )
      held();
    if (this.#lost) held();
    try {
      this.#current();
      header.assertCurrent();
      this.#header.assertCurrent();
      return {
        recipeIdentity: this.#proof.fingerprint,
        baseIdentity: {
          version: 1 as const,
          fingerprintKdf: structuredClone(this.#proof.fingerprintKdf),
        },
      };
    } catch (error) {
      this.#lost = true;
      throw error;
    }
  }
}

/** Strong private seed proof; only the original raw profile and descriptor may reuse it. */
export class PreparedRuntimeSourceSeed {
  #lost = false;
  readonly #seed: ProviderManagementProfile;
  readonly #proof: SecretFingerprint;
  readonly #assertOriginal: () => void;
  private constructor(
    token: symbol,
    seed: ProviderManagementProfile,
    proof: SecretFingerprint,
    assertOriginal: () => void
  ) {
    if (token !== seedToken) held();
    this.#seed = seed;
    this.#proof = proof;
    this.#assertOriginal = assertOriginal;
    Object.freeze(this);
  }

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
      if (
        !managementValuesEqual(seed, originalSeed) ||
        !managementValuesEqual(descriptor, originalDescriptor)
      )
        held();
    };
    const preparationCurrent = () => {
      lifetimeCurrent();
      assertPreparationCurrent();
    };
    preparationCurrent();
    const proof = await deriveProtectedMaterialFingerprint(
      {
        domain: 'agent-teams/runtime-source-seed/v2',
        seed: originalSeed,
      },
      originalDescriptor,
      preparationCurrent
    );
    preparationCurrent();
    return new PreparedRuntimeSourceSeed(
      seedToken,
      originalSeed,
      {
        fingerprint: proof.fingerprint,
        fingerprintKdf: Object.freeze({ ...proof.fingerprintKdf }),
      },
      lifetimeCurrent
    );
  }

  get fingerprintKdf(): Readonly<SecretFingerprintKdf> {
    return this.#proof.fingerprintKdf;
  }

  assertCurrent(): void {
    if (!(#seed in this) || this.#lost) held();
    try {
      this.#assertOriginal();
    } catch (error) {
      this.#lost = true;
      throw error;
    }
  }

  assertMatches(seed: ProviderManagementProfile, descriptor: SecretFingerprintKdf): void {
    this.assertCurrent();
    if (
      !managementValuesEqual(seed, this.#seed) ||
      !managementValuesEqual(descriptor, this.#proof.fingerprintKdf)
    )
      held();
  }

  selectionDigest(grant: RuntimeSourceGrant): string {
    this.assertCurrent();
    if (
      grant.profileId !== this.#seed.profileId ||
      grant.configRevision !== this.#seed.configRevision ||
      grant.runtimeId !== this.#seed.provider
    )
      held();
    return runtimeDigest({
      domain: 'agent-teams/runtime-source-selection/v2',
      grant,
      seed: this.#proof,
    });
  }

  /** One actual candidate job under this seed's original Header; no publication is admitted. */
  async prepareCandidate(
    grant: ProtectedRuntimeSourceGrant,
    candidate: RuntimeSourceCandidate,
    assertOriginal: () => void,
    assertOperationCurrent: () => void
  ): Promise<PreparedRuntimeSourceCandidate> {
    if (!(#seed in this)) held();
    const rawGrant = structuredClone(grant),
      rawCandidate = structuredClone(candidate);
    protectedRuntimeSourceGrantSchema.parse(rawGrant);
    runtimeSourceCandidateSchema.parse(rawCandidate);
    // Historical D serializes the original grant in its actual property order.
    const grantJson = JSON.stringify(rawGrant);
    const seed = this.#seed;
    if (seed.provider !== 'opencode') return held();
    const stable = () => {
      this.assertCurrent();
      checkVoid(assertOriginal);
      this.assertCurrent();
      if (
        !isDeepStrictEqual(grant, rawGrant) ||
        JSON.stringify(grant) !== grantJson ||
        !isDeepStrictEqual(candidate, rawCandidate)
      )
        held();
    };
    const current = () => {
      stable();
      try {
        checkVoid(assertOperationCurrent);
      } finally {
        stable();
      }
    };
    current();
    const selectionDigest = this.selectionDigest(rawGrant);
    const seedMetadata = {
      nativeGeneration: seed.nativeGeneration ?? 'v1',
      engineVersion: seed.embedded?.version ?? null,
    };
    const proof = await deriveProtectedMaterialFingerprint(
      {
        domain: 'agent-teams/runtime-source-candidate/v3',
        grant: rawGrant,
        candidate: rawCandidate,
        seedMetadata,
      },
      this.#proof.fingerprintKdf,
      current
    );
    current();
    if (!isDeepStrictEqual(proof.fingerprintKdf, this.#proof.fingerprintKdf)) held();
    const identity = runtimeSourceIdentitySchema.parse({
      version: 1,
      selectionDigest,
      fingerprintKdf: this.#proof.fingerprintKdf,
      candidateFingerprint: proof.fingerprint,
      seedMetadata,
    });
    return new PreparedRuntimeSourceCandidate(
      candidateToken,
      this,
      rawGrant,
      rawCandidate,
      identity,
      stable
    );
  }

  candidateIdentity(
    proof: PreparedRuntimeSourceCandidate,
    grant: ProtectedRuntimeSourceGrant,
    candidate: RuntimeSourceCandidate
  ): RuntimeSourceIdentity {
    if (!(#seed in this)) held();
    return readActualCandidateIdentity(this, proof, grant, candidate);
  }
}

/** Private completed material only. Copied companions cannot recreate this original. */
export class PreparedRuntimeSourceCandidate {
  readonly #purpose: 'fresh' | 'predecessor';
  readonly #seed: PreparedRuntimeSourceSeed | undefined;
  readonly #grant: ProtectedRuntimeSourceGrant;
  readonly #candidate: RuntimeSourceCandidate;
  readonly #identity: RuntimeSourceIdentity;
  readonly #current: () => void;
  readonly #original:
    | Readonly<{
        input: ProtectedRuntimeSourceInput;
        header: CapturedHostFingerprintIdentity;
      }>
    | undefined;
  #lost = false;

  constructor(
    token: symbol,
    seed: PreparedRuntimeSourceSeed | undefined,
    grant: ProtectedRuntimeSourceGrant,
    candidate: RuntimeSourceCandidate,
    identity: RuntimeSourceIdentity,
    current: () => void,
    original?: Readonly<{
      input: ProtectedRuntimeSourceInput;
      header: CapturedHostFingerprintIdentity;
    }>
  ) {
    if (token !== candidateToken || (original === undefined && seed === undefined)) held();
    this.#purpose = original === undefined ? 'fresh' : 'predecessor';
    this.#seed = seed;
    this.#grant = grant;
    this.#candidate = candidate;
    this.#identity = identity;
    this.#current = current;
    this.#original = original;
    Object.freeze(this);
  }

  /** Historical C only: the saved D is metadata, never a proof of a currently usable seed. */
  static async prepareOriginalPredecessor(
    input: ProtectedRuntimeSourceInput,
    header: CapturedHostFingerprintIdentity,
    assertOriginal: () => void,
    assertPreparing: () => void
  ): Promise<PreparedRuntimeSourceCandidate> {
    const original = structuredClone(input),
      bytes = JSON.stringify(input);
    protectedRuntimeSourceInputSchema.parse(original);
    const stable = () => {
      checkVoid(assertOriginal);
      header.assertCurrent();
      if (
        !isDeepStrictEqual(input, original) ||
        JSON.stringify(input) !== bytes ||
        !isDeepStrictEqual(original.sourceIdentity.fingerprintKdf, header.value.fingerprintKdf)
      )
        held();
      checkVoid(assertOriginal);
      header.assertCurrent();
    };
    const current = () => {
      stable();
      try {
        checkVoid(assertPreparing);
      } finally {
        stable();
      }
    };
    current();
    const proof = await deriveProtectedMaterialFingerprint(
      {
        domain: 'agent-teams/runtime-source-candidate/v3',
        grant: original.grant,
        candidate: original.candidate,
        seedMetadata: original.sourceIdentity.seedMetadata,
      },
      header.value.fingerprintKdf,
      current
    );
    current();
    if (
      proof.fingerprint !== original.sourceIdentity.candidateFingerprint ||
      !isDeepStrictEqual(proof.fingerprintKdf, original.sourceIdentity.fingerprintKdf)
    )
      held();
    return new PreparedRuntimeSourceCandidate(
      candidateToken,
      undefined,
      original.grant,
      original.candidate,
      original.sourceIdentity,
      stable,
      { input: original, header }
    );
  }

  /** Checking-only original reader; it cannot return D, C, a descriptor or runnable authority. */
  static assertOriginalPredecessor(
    proof: PreparedRuntimeSourceCandidate,
    input: ProtectedRuntimeSourceInput,
    header: CapturedHostFingerprintIdentity
  ): void {
    if (
      typeof proof !== 'object' ||
      proof === null ||
      !(#purpose in proof) ||
      proof.#purpose !== 'predecessor' ||
      !proof.#original ||
      proof.#original.header.value !== header.value ||
      !isDeepStrictEqual(proof.#original.input, input) ||
      JSON.stringify(proof.#original.input) !== JSON.stringify(input)
    )
      held();
    if (proof.#lost) held();
    try {
      proof.#current();
      header.assertCurrent();
      proof.#original.header.assertCurrent();
      proof.#current();
    } catch (error) {
      proof.#lost = true;
      throw error;
    }
  }

  static identityFor(
    seed: PreparedRuntimeSourceSeed,
    proof: PreparedRuntimeSourceCandidate,
    grant: ProtectedRuntimeSourceGrant,
    candidate: RuntimeSourceCandidate
  ): RuntimeSourceIdentity {
    // Caller mismatch is outside the shared sticky original-loss boundary.
    if (
      typeof proof !== 'object' ||
      proof === null ||
      !(#seed in proof) ||
      proof.#purpose !== 'fresh' ||
      proof.#seed !== seed ||
      !isDeepStrictEqual(proof.#grant, grant) ||
      JSON.stringify(proof.#grant) !== JSON.stringify(grant) ||
      !isDeepStrictEqual(proof.#candidate, candidate)
    )
      held();
    if (proof.#lost) held();
    try {
      proof.#current();
      if (
        seed.selectionDigest(proof.#grant) !== proof.#identity.selectionDigest ||
        !isDeepStrictEqual(seed.fingerprintKdf, proof.#identity.fingerprintKdf)
      )
        held();
      proof.#current();
      return structuredClone(proof.#identity);
    } catch (error) {
      proof.#lost = true;
      throw error;
    }
  }
}

const readActualCandidateIdentity = PreparedRuntimeSourceCandidate.identityFor;
export const assertOriginalRuntimeSourcePredecessor =
  PreparedRuntimeSourceCandidate.assertOriginalPredecessor;

/** Material closure retained by one actual original row; it cannot select or publish a source. */
export function captureOriginalRuntimeSourceMaterial(options: {
  receipt: StoredRuntimeSourceCommand;
  grant: RuntimeSourceGrant;
  candidate: RuntimeSourceCandidate;
  seed: ProviderManagementProfile;
  proofs: PreparedRuntimeSourceSeeds;
  assertOriginal(): void;
}) {
  const receipt = storedRuntimeSourceCommandSchema.parse(options.receipt);
  const grant = structuredClone(options.grant),
    candidate = structuredClone(options.candidate);
  const seed = structuredClone(options.seed);
  let seedProof: PreparedRuntimeSourceSeed | undefined;
  let candidateProof: PreparedRuntimeSourceCandidate | undefined;
  let candidateFlight: Promise<PreparedRuntimeSourceCandidate> | undefined;
  const waiters = new Set<() => void>();
  const stable = () => {
    checkVoid(options.assertOriginal);
    if (
      !isDeepStrictEqual(options.receipt, receipt) ||
      !isDeepStrictEqual(options.grant, grant) ||
      JSON.stringify(options.grant) !== JSON.stringify(grant) ||
      !isDeepStrictEqual(options.candidate, candidate) ||
      !isDeepStrictEqual(options.seed, seed)
    )
      held();
    checkVoid(options.assertOriginal);
  };
  const assertCurrent = () => {
    stable();
    const selected =
      receipt.selectionFingerprintKdf === undefined
        ? runtimeDigest({ grant, seed })
        : (seedProof ?? held()).selectionDigest(grant);
    if (selected !== receipt.selectionDigest) held();
    if (
      'sourceIdentity' in receipt &&
      !isDeepStrictEqual(
        (seedProof ?? held()).candidateIdentity(
          candidateProof ?? held(),
          protectedRuntimeSourceGrantSchema.parse(grant),
          candidate
        ),
        receipt.sourceIdentity
      )
    )
      held();
    stable();
  };
  const preparing = () => {
    stable();
    let live = false;
    for (const waiter of waiters) {
      try {
        waiter();
        live = true;
      } catch {
        waiters.delete(waiter);
      }
    }
    if (!live) held();
    stable();
  };
  return Object.freeze({
    assertCurrent,
    async prepare(assertOperation: () => void) {
      let lost = false;
      const waiter = () => {
        if (lost) held();
        try {
          checkVoid(assertOperation);
        } catch (error) {
          lost = true;
          throw error;
        }
      };
      waiters.add(waiter);
      try {
        preparing();
        if (receipt.selectionFingerprintKdf !== undefined)
          seedProof = await options.proofs.prepare(
            options.seed,
            receipt.selectionFingerprintKdf,
            stable,
            preparing
          );
        preparing();
        if ('sourceIdentity' in receipt) {
          if (!candidateFlight) {
            const flight = (seedProof ?? held()).prepareCandidate(
              protectedRuntimeSourceGrantSchema.parse(grant),
              candidate,
              stable,
              preparing
            );
            candidateFlight = flight;
            void flight.catch(() => {
              if (candidateFlight === flight) candidateFlight = undefined;
            });
          }
          candidateProof = await candidateFlight;
        }
        waiter();
        assertCurrent();
      } finally {
        waiters.delete(waiter);
      }
    },
  });
}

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
  private sealed = false;

  sealPreparations(): void {
    this.sealed = true;
  }

  async settlePreparations(): Promise<void> {
    while (this.pending.size > 0)
      await Promise.all([...this.pending.values()].map((value) => value.settled));
  }

  current(
    seed: ProviderManagementProfile,
    descriptor: SecretFingerprintKdf
  ): PreparedRuntimeSourceSeed {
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
    if (this.sealed) held();
    const waiter = captureWaiter(assertOperationCurrent);
    waiter.assertCurrent();
    assertOriginal();
    if (this.sealed) held();
    const originalDescriptor = secretFingerprintKdfSchema.parse(descriptor);
    const key = seedKey(seed, originalDescriptor);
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
