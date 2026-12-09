import type { PreparedRuntimeSourceSeeds } from './PreparedRuntimeSourceSeeds.js';
export { PreparedRuntimeSourceSeeds } from './PreparedRuntimeSourceSeeds.js';

import {
  ManagementCommandError,
  storedRuntimeSourceCommandSchema,
} from '../management/commandRecords.js';
import type { StoredRuntimeSourceCommand } from '../management/commandRecords.js';
import { isDeepStrictEqual, types } from 'node:util';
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

function held(): never {
  throw new ManagementCommandError('held');
}
const seedToken = Symbol('prepared-runtime-source-seed');
const candidateToken = Symbol('prepared-runtime-source-candidate');
const baseToken = Symbol('prepared-runtime-source-base');
const originalReadToken = Symbol('prepared-runtime-source-original-read');

/** Issued only for one pure identity tuple read; never passed to an original/user callback. */
class OriginalProofRead {
  #live = true;
  constructor(readonly parents: ReadonlySet<() => void>) {}
  static includes(read: OriginalProofRead | undefined, parent: () => void): boolean {
    return this.live(read) && read.parents.has(parent);
  }
  static live(read: OriginalProofRead | undefined): read is OriginalProofRead {
    return typeof read === 'object' && read !== null && #live in read && read.#live;
  }
  /** Raw aliases may change in a parent guard. A pure read must not invoke their accessors. */
  static assertData(...values: unknown[]): void {
    const pending = [...values], seen = new Set<object>();
    while (pending.length) {
      const value = pending.pop();
      if (value === null || typeof value !== 'object') {
        if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') held();
        continue;
      }
      if (types.isProxy(value)) held();
      if (seen.has(value)) continue;
      const prototype: unknown = Object.getPrototypeOf(value);
      if (Array.isArray(value) ? prototype !== Array.prototype :
          prototype !== Object.prototype && prototype !== null) held();
      seen.add(value);
      for (const key of Reflect.ownKeys(value)) {
        if (typeof key !== 'string') held();
        const field = Object.getOwnPropertyDescriptor(value, key);
        if (!field || !Object.hasOwn(field, 'value')) held();
        pending.push(field.value);
      }
    }
  }
  close(): void { this.#live = false; }
}
function checkOriginal(parent: () => void, read?: OriginalProofRead): void {
  if (read !== undefined) {
    if (!OriginalProofRead.includes(read, parent)) held();
  } else checkVoid(parent);
}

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
  readonly #assertOriginal: (read?: OriginalProofRead) => void;
  readonly #parentOriginal: () => void;
  private constructor(
    token: symbol,
    seed: ProviderManagementProfile,
    proof: SecretFingerprint,
    assertOriginal: (read?: OriginalProofRead) => void,
    parentOriginal: () => void
  ) {
    if (token !== seedToken) held();
    this.#seed = seed;
    this.#proof = proof;
    this.#assertOriginal = assertOriginal;
    this.#parentOriginal = parentOriginal;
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
    const lifetimeCurrent = (read?: OriginalProofRead) => {
      checkOriginal(assertOriginal, read);
      if (read !== undefined) OriginalProofRead.assertData(seed, descriptor);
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
      lifetimeCurrent,
      assertOriginal
    );
  }

  get fingerprintKdf(): Readonly<SecretFingerprintKdf> {
    return this.#proof.fingerprintKdf;
  }

  assertCurrent(): void {
    if (!(#seed in this)) held();
    this.#assertProofCurrent();
  }

  #assertProofCurrent(read?: OriginalProofRead): void {
    if (!(#seed in this) || this.#lost) held();
    try {
      this.#assertOriginal(read);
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
    if (!(#seed in this)) held();
    return this.#readSelectionDigest(grant);
  }

  /** The opaque read cannot be obtained by callers or inherited by a reentrant public read. */
  selectionDigestInOriginalRead(grant: RuntimeSourceGrant, read: OriginalProofRead): string {
    if (!(#seed in this) || !OriginalProofRead.live(read)) held();
    return this.#readSelectionDigest(grant, read);
  }

  #readSelectionDigest(grant: RuntimeSourceGrant, read?: OriginalProofRead): string {
    if (read !== undefined) OriginalProofRead.assertData(grant);
    this.#assertProofCurrent(read);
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
    const stable = (read?: OriginalProofRead) => {
      if (read !== undefined) OriginalProofRead.assertData(grant, candidate);
      this.#assertProofCurrent(read);
      checkOriginal(assertOriginal, read);
      this.#assertProofCurrent(read);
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
      stable,
      undefined,
      assertOriginal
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

  originalMaterialIdentity(
    proof: PreparedRuntimeSourceCandidate,
    grant: ProtectedRuntimeSourceGrant,
    candidate: RuntimeSourceCandidate,
    assertOuterOriginal: () => void
  ): Readonly<{ selectionDigest: string; sourceIdentity: RuntimeSourceIdentity }> {
    if (typeof this !== 'object' || this === null || !(#seed in this) || this.#lost) held();
    return readActualMaterialIdentity(originalReadToken, this, proof, grant, candidate,
      assertOuterOriginal, this.#parentOriginal, () => { this.#lost = true; });
  }
}

/** Private completed material only. Copied companions cannot recreate this original. */
export class PreparedRuntimeSourceCandidate {
  readonly #purpose: 'fresh' | 'predecessor';
  readonly #seed: PreparedRuntimeSourceSeed | undefined;
  readonly #grant: ProtectedRuntimeSourceGrant;
  readonly #candidate: RuntimeSourceCandidate;
  readonly #identity: RuntimeSourceIdentity;
  readonly #current: (read?: OriginalProofRead) => void;
  readonly #parentOriginal: (() => void) | undefined;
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
    current: (read?: OriginalProofRead) => void,
    original?: Readonly<{
      input: ProtectedRuntimeSourceInput;
      header: CapturedHostFingerprintIdentity;
    }>,
    parentOriginal?: () => void
  ) {
    if (token !== candidateToken || (original === undefined && seed === undefined)) held();
    this.#purpose = original === undefined ? 'fresh' : 'predecessor';
    this.#seed = seed;
    this.#grant = grant;
    this.#candidate = candidate;
    this.#identity = identity;
    this.#current = current;
    this.#parentOriginal = parentOriginal;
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
    candidate: RuntimeSourceCandidate,
    read?: OriginalProofRead
  ): RuntimeSourceIdentity {
    if (read !== undefined && !OriginalProofRead.live(read)) held();
    if (read !== undefined) OriginalProofRead.assertData(grant, candidate);
    PreparedRuntimeSourceCandidate.#assertMatches(seed, proof, grant, candidate);
    if (proof.#lost) held();
    try {
      proof.#current(read);
      const selected = read === undefined ? seed.selectionDigest(proof.#grant)
        : readActualSeedSelection.call(seed, proof.#grant, read);
      if (
        selected !== proof.#identity.selectionDigest ||
        !isDeepStrictEqual(seed.fingerprintKdf, proof.#identity.fingerprintKdf)
      )
        held();
      proof.#current(read);
      return structuredClone(proof.#identity);
    } catch (error) {
      proof.#lost = true;
      throw error;
    }
  }

  static #assertMatches(
    seed: PreparedRuntimeSourceSeed,
    proof: PreparedRuntimeSourceCandidate,
    grant: ProtectedRuntimeSourceGrant,
    candidate: RuntimeSourceCandidate
  ): void {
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
  }

  /** No consumer callback: only this private branded tuple computation runs between the fences. */
  static originalMaterialIdentityFor(
    token: symbol,
    seed: PreparedRuntimeSourceSeed,
    proof: PreparedRuntimeSourceCandidate,
    grant: ProtectedRuntimeSourceGrant,
    candidate: RuntimeSourceCandidate,
    outerOriginal: () => void,
    seedOriginal: () => void,
    loseSeed: () => void
  ): Readonly<{ selectionDigest: string; sourceIdentity: RuntimeSourceIdentity }> {
    if (token !== originalReadToken) held();
    OriginalProofRead.assertData(grant, candidate);
    PreparedRuntimeSourceCandidate.#assertMatches(seed, proof, grant, candidate);
    if (proof.#lost || !proof.#parentOriginal) held();
    const owners = new Map<() => void, Set<() => void>>();
    const enlist = (parent: () => void, lose?: () => void) => {
      const losses = owners.get(parent) ?? new Set<() => void>();
      if (lose) losses.add(lose);
      owners.set(parent, losses);
    };
    enlist(outerOriginal);
    enlist(seedOriginal, loseSeed);
    enlist(proof.#parentOriginal, () => { proof.#lost = true; });
    const verify = (reverse = false) => {
      const entries = [...owners];
      for (const [parent, losses] of reverse ? entries.reverse() : entries) {
        try { checkVoid(parent); }
        catch (error) { for (const lose of losses) lose(); throw error; }
      }
    };
    verify();
    const read = new OriginalProofRead(new Set(owners.keys()));
    let result: Readonly<{ selectionDigest: string; sourceIdentity: RuntimeSourceIdentity }>;
    try {
      const sourceIdentity = readActualCandidateIdentity(seed, proof, grant, candidate, read);
      result = { selectionDigest: readActualSeedSelection.call(seed, grant, read), sourceIdentity };
    } finally {
      read.close();
      verify(true);
    }
    // A post guard may reenter a public read and observe a loss before restoring its aliases.
    // Check private sticky/local state again after those callbacks, with no parent callback left.
    const finalRead = new OriginalProofRead(new Set(owners.keys()));
    try {
      if (proof.#lost) held();
      proof.#current(finalRead);
    } catch (error) { proof.#lost = true; throw error; }
    finally { finalRead.close(); }
    // A distinct caller DTO may have changed during the post guards. Refuse it
    // without poisoning a still-current original proof.
    OriginalProofRead.assertData(grant, candidate);
    PreparedRuntimeSourceCandidate.#assertMatches(seed, proof, grant, candidate);
    return result;
  }
}

const readActualCandidateIdentity = PreparedRuntimeSourceCandidate.identityFor;
const readActualMaterialIdentity = PreparedRuntimeSourceCandidate.originalMaterialIdentityFor;
const readActualSeedMaterialIdentity = PreparedRuntimeSourceSeed.prototype.originalMaterialIdentity;
const readActualSeedSelection = PreparedRuntimeSourceSeed.prototype.selectionDigestInOriginalRead;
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
  const assertCapturedInputs = () => {
    if (
      !isDeepStrictEqual(options.receipt, receipt) ||
      !isDeepStrictEqual(options.grant, grant) ||
      JSON.stringify(options.grant) !== JSON.stringify(grant) ||
      !isDeepStrictEqual(options.candidate, candidate) ||
      !isDeepStrictEqual(options.seed, seed)
    )
      held();
  };
  const stable = () => {
    checkVoid(options.assertOriginal);
    assertCapturedInputs();
    checkVoid(options.assertOriginal);
    // The final owner callback is allowed to reenter; recheck raw inputs after it returns.
    assertCapturedInputs();
  };
  const assertCurrent = () => {
    if ('sourceIdentity' in receipt) {
      const actual = readActualSeedMaterialIdentity.call(seedProof ?? held(), candidateProof ?? held(),
        protectedRuntimeSourceGrantSchema.parse(grant), candidate, stable);
      if (actual.selectionDigest !== receipt.selectionDigest ||
          !isDeepStrictEqual(actual.sourceIdentity, receipt.sourceIdentity)) held();
      return;
    }
    stable();
    const selected =
      receipt.selectionFingerprintKdf === undefined
        ? runtimeDigest({ grant, seed })
        : (seedProof ?? held()).selectionDigest(grant);
    if (selected !== receipt.selectionDigest) held();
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
