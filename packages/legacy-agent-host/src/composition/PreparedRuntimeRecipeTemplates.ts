import { isDeepStrictEqual, types } from 'node:util';
import type { RuntimeAccountTemplateView } from './runtimeAccountTemplateView.js';
import { z } from 'zod';
import { managementDigest, managementValuesEqual } from '../management/identity.js';
import { deriveProtectedMaterialFingerprint } from '../management/deriveProtectedMaterialFingerprint.js';
import { secretFingerprintKdfSchema } from '../management/secretFingerprint.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { runtimeMemberProfileSchema } from './runtimeProfile.js';
import { assertRuntimeSourcePlainData } from './runtimeSourcePlainData.js';
import {
  originalWriteEpoch,
  verificationBarrier,
  verificationFence,
  withVerificationPass,
} from '../adapters/fs/verificationPass.js';
import {
  assertMemberProfilePairsMatch,
  normalizeMemberProfilePairs,
} from './memberProfilePairChecks.js';
import type { MemberEntry, MemberProfilePairs } from './MemberEntry.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { ProfileDigestIdentity } from '../management/commandIdentity.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';

/** Same template owner; an original descriptor selects observation, never Header creation. */
export type PrepareRuntimeRecipeTemplates = (
  providers: readonly RuntimeMemberProfile['provider'][],
  assertPreparationCurrent: () => void,
  originalDescriptor?: Readonly<SecretFingerprintKdf>,
  accountView?: RuntimeAccountTemplateView
) => Promise<PreparedRuntimeRecipeTemplates | undefined>;

const held = (): never => {
  throw new TeamLaunchError('hold', 'runtime-template-original');
};
const provider = (value: RuntimeMemberProfile) => value.provider;
const templateIdentityIssuer = Symbol('runtime-template-identity');
const checkTemplateGuard = (result: unknown): void => {
  if (result !== undefined) {
    void Promise.resolve(result).catch(() => {});
    held();
  }
};

/** At most three original raw proofs, prepared once by the Host before synchronous recipe selection. */
export class PreparedRuntimeRecipeTemplates {
  readonly fingerprintKdf: Readonly<SecretFingerprintKdf>;
  readonly #templates: readonly RuntimeMemberProfile[];
  readonly #fingerprints: ReadonlyMap<RuntimeMemberProfile['provider'], string>;
  readonly #current: () => void;
  readonly #rawTemplates: readonly RuntimeMemberProfile[];
  readonly #header: CapturedHostFingerprintIdentity;

  private constructor(
    issuer: typeof templateIdentityIssuer,
    templates: readonly RuntimeMemberProfile[],
    fingerprints: ReadonlyMap<RuntimeMemberProfile['provider'], string>,
    rawTemplates: readonly RuntimeMemberProfile[],
    header: CapturedHostFingerprintIdentity,
    current: () => void
  ) {
    if (issuer !== templateIdentityIssuer) held();
    current();
    this.#templates = templates;
    this.#fingerprints = fingerprints;
    this.#rawTemplates = rawTemplates;
    this.#header = header;
    this.fingerprintKdf = Object.freeze({ ...header.value.fingerprintKdf });
    this.#current = current;
    Object.freeze(this);
  }

  static is(value: unknown): value is PreparedRuntimeRecipeTemplates {
    return value instanceof PreparedRuntimeRecipeTemplates && #templates in value;
  }

  /** Equal descriptor bytes cannot transfer templates to a different physical Header owner. */
  assertHeader(identity: CapturedHostFingerprintIdentity): void {
    this.assertCurrent();
    identity.assertCurrent();
    if (identity.value !== this.#header.value) held();
    this.assertCurrent();
    identity.assertCurrent();
  }

  static async prepare(options: {
    templates: readonly RuntimeMemberProfile[];
    identity: CapturedHostFingerprintIdentity;
    assertCurrent(): void;
    assertPreparationCurrent?(): void;
  }): Promise<PreparedRuntimeRecipeTemplates> {
    return PreparedRuntimeRecipeTemplates.prepareSelected({
      ...options,
      providers: options.templates.map(provider),
      assertPreparationCurrent: options.assertPreparationCurrent ?? (() => {}),
      publish: (build) => build(undefined),
    });
  }

  /** The caller publishes synchronously against its latest actual proof, never a stale async result. */
  static async prepareSelected(options: {
    templates: readonly RuntimeMemberProfile[];
    providers: readonly RuntimeMemberProfile['provider'][];
    identity: CapturedHostFingerprintIdentity;
    previous?: PreparedRuntimeRecipeTemplates;
    assertCurrent(): void;
    assertPreparationCurrent(): void;
    publish(
      build: (latest: PreparedRuntimeRecipeTemplates | undefined) => PreparedRuntimeRecipeTemplates
    ): PreparedRuntimeRecipeTemplates;
  }): Promise<PreparedRuntimeRecipeTemplates> {
    const { templates, identity, assertCurrent, assertPreparationCurrent } = options;
    const providers = [...options.providers];
    if (
      templates.length > 3 ||
      new Set(templates.map(provider)).size !== templates.length ||
      templates.some((value) => !['claude', 'codex', 'opencode'].includes(value.provider)) ||
      providers.length > 3 ||
      new Set(providers).size !== providers.length ||
      (templates.length > 0 && providers.length === 0) ||
      providers.some((selected) => !templates.some((template) => template.provider === selected))
    )
      held();
    checkTemplateGuard(identity.assertCurrent());
    checkTemplateGuard(assertCurrent());
    checkTemplateGuard(assertPreparationCurrent());
    const original = structuredClone(templates);
    const adopt = (value: PreparedRuntimeRecipeTemplates | undefined) => {
      if (value === undefined) return undefined;
      if (
        !PreparedRuntimeRecipeTemplates.is(value) ||
        value.#rawTemplates !== templates ||
        value.#header.value !== identity.value ||
        !managementValuesEqual(value.#templates, original)
      )
        held();
      value.assertCurrent();
      return value;
    };
    const previous = adopt(options.previous);
    const fingerprints = new Map(previous ? previous.#fingerprints : undefined);
    let lost = false;
    const current = () => {
      if (lost) held();
      try {
        checkTemplateGuard(identity.assertCurrent());
        checkTemplateGuard(assertCurrent());
        if (!managementValuesEqual(templates, original)) held();
        previous?.assertCurrent();
      } catch (error) {
        lost = true;
        throw error;
      }
    };
    const preparing = () => {
      current();
      checkTemplateGuard(assertPreparationCurrent());
    };
    for (const selected of providers) {
      preparing();
      if (fingerprints.has(selected)) continue;
      const template = original.find((value) => value.provider === selected) ?? held();
      const proof = await deriveProtectedMaterialFingerprint(
        {
          domain: 'agent-teams/runtime-template/v2',
          ownerId: identity.value.ownerId,
          profileId: identity.value.profileId,
          template,
        },
        { ...identity.value.fingerprintKdf },
        preparing
      );
      preparing();
      fingerprints.set(template.provider, proof.fingerprint);
    }
    preparing();
    let publishing = true,
      issued: PreparedRuntimeRecipeTemplates | undefined;
    let result: PreparedRuntimeRecipeTemplates;
    try {
      result = options.publish((latest) => {
        if (!publishing || issued) held();
        preparing();
        const originalLatest = adopt(latest),
          combined = new Map(originalLatest ? originalLatest.#fingerprints : undefined);
        if (
          previous &&
          (!originalLatest ||
            [...previous.#fingerprints].some(
              ([selected, fingerprint]) => combined.get(selected) !== fingerprint
            ))
        )
          held();
        for (const [selected, fingerprint] of fingerprints) {
          const retained = combined.get(selected);
          if (retained !== undefined && retained !== fingerprint) held();
          combined.set(selected, fingerprint);
        }
        preparing();
        originalLatest?.assertCurrent();
        if (originalLatest && combined.size === originalLatest.#fingerprints.size) {
          issued = originalLatest;
        } else {
          const publishedCurrent = () => {
            current();
            if (originalLatest !== previous) originalLatest?.assertCurrent();
          };
          issued = new PreparedRuntimeRecipeTemplates(
            templateIdentityIssuer,
            original,
            combined,
            templates,
            identity,
            publishedCurrent
          );
        }
        preparing();
        return issued;
      });
    } finally {
      publishing = false;
    }
    const completed = issued;
    if (!completed || result !== completed) {
      void Promise.resolve(result).catch(() => {});
      return held();
    }
    preparing();
    completed.assertCurrent();
    return completed;
  }

  assertCurrent(): void {
    this.#current();
  }

  fingerprint(template: RuntimeMemberProfile): string {
    this.assertCurrent();
    const original = this.#templates.find((value) => value.provider === template.provider);
    if (!original || !managementValuesEqual(original, template)) held();
    const value = this.#fingerprints.get(template.provider) ?? held();
    this.assertCurrent();
    return value;
  }
}

const profileLabels = [
  'teamId',
  'memberId',
  'principalId',
  'sessionId',
  'generation',
  'configRevision',
] as const;
const profileOwnerSchema = z
  .object({
    ownerId: z.string().min(1).max(256),
    profileId: z.string().min(1).max(256),
  })
  .strict();
type ProfileOwner = z.infer<typeof profileOwnerSchema>;
const profileHeld: () => never = () => {
  throw profileError();
};
const profileIdentityIssuer = Symbol('runtime-profile-identity');

/** The right side is a parsed private original; retain canonical optional-undefined semantics. */
function sameProfileMaterial(value: unknown, original: unknown): boolean {
  return isDeepStrictEqual(value, original) || managementValuesEqual(value, original);
}

function profileMaterial(profile: RuntimeMemberProfile, owner: ProfileOwner) {
  return {
    domain: 'agent-teams/runtime-profile-material/v1',
    owner,
    material: Object.fromEntries(
      Object.entries(profile).filter(([key]) => !profileLabels.some((label) => label === key))
    ),
  };
}

/** Pure preimage only; no Header read, material derivation or identity authority. */
export function runtimeProfileMaterialRecipe(profile: RuntimeMemberProfile, owner: ProfileOwner) {
  return profileMaterial(
    runtimeMemberProfileSchema.parse(profile),
    profileOwnerSchema.parse(owner)
  );
}

/** Pure public-label projection. Only a completed private material proof may authorize its use. */
export function runtimeProfileDigestFromMaterial(
  profile: RuntimeMemberProfile,
  descriptor: Readonly<SecretFingerprintKdf>,
  materialFingerprint: string
): string {
  return profileDigest(runtimeMemberProfileSchema.parse(profile), descriptor, materialFingerprint);
}

/** The caller supplies its local parsed snapshot; descriptor/fingerprint validation stays here. */
function profileDigest(
  value: RuntimeMemberProfile,
  descriptor: Readonly<SecretFingerprintKdf>,
  materialFingerprint: string
): string {
  const fingerprintKdf = secretFingerprintKdfSchema.parse(descriptor);
  if (!/^[a-f0-9]{64}$/u.test(materialFingerprint)) profileHeld();
  return managementDigest({
    domain: 'agent-teams/runtime-profile/v1',
    fingerprintKdf,
    materialFingerprint,
    labels: Object.fromEntries(profileLabels.map((key) => [key, value[key]])),
  });
}

type ProfilePreparation = {
  profile: RuntimeMemberProfile;
  /** Stable actual raw/source original, not this operation's cutoff or a retiring predecessor entry. */
  assertCurrent(): void;
  assertPreparationCurrent(): void;
};

/** Private selected material proof. The companion is metadata, never a replacement for this brand. */
export class PreparedRuntimeProfileIdentity {
  readonly identity: Readonly<ProfileDigestIdentity>;
  readonly #header: CapturedHostFingerprintIdentity;
  readonly #material: ReturnType<typeof profileMaterial>;
  readonly #fingerprint: string;
  readonly #current: (observation?: ProfileObservation) => void;
  readonly #original: PreparedRuntimeProfileIdentity | undefined;

  private constructor(
    issuer: typeof profileIdentityIssuer,
    header: CapturedHostFingerprintIdentity,
    material: ReturnType<typeof profileMaterial>,
    fingerprint: string,
    current: (observation?: ProfileObservation) => void,
    original?: PreparedRuntimeProfileIdentity
  ) {
    if (issuer !== profileIdentityIssuer) profileHeld();
    current();
    this.#header = header;
    this.#material = material;
    this.#fingerprint = fingerprint;
    this.#current = current;
    this.#original = original;
    this.identity = Object.freeze({
      version: 1,
      fingerprintKdf: Object.freeze({ ...header.value.fingerprintKdf }),
    });
    Object.freeze(this);
  }

  static is(value: unknown): value is PreparedRuntimeProfileIdentity {
    return value instanceof PreparedRuntimeProfileIdentity && #material in value;
  }

  static prepare(
    options: ProfilePreparation & { identity: CapturedHostFingerprintIdentity }
  ): Promise<PreparedRuntimeProfileIdentity> {
    return PreparedRuntimeProfileIdentity.#capture(options, options.identity);
  }

  /** The predecessor authorizes preparation only; the successor retains its own stable originals. */
  static prepareDerived(
    options: ProfilePreparation & { previous: PreparedRuntimeProfileIdentity }
  ): Promise<PreparedRuntimeProfileIdentity> {
    if (!PreparedRuntimeProfileIdentity.is(options.previous)) return Promise.reject(profileError());
    const previous = options.previous;
    return PreparedRuntimeProfileIdentity.#capture(
      {
        ...options,
        assertPreparationCurrent() {
          previous.assertCurrent();
          options.assertPreparationCurrent();
        },
      },
      previous.#header,
      previous
    );
  }

  /** The actual retained base authorizes this profile; a predecessor only authorizes preparation. */
  static prepareForOriginal(
    options: Omit<ProfilePreparation, 'assertCurrent'> & {
      previous: PreparedRuntimeProfileIdentity;
      original: PreparedRuntimeProfileIdentity;
    }
  ): Promise<PreparedRuntimeProfileIdentity> {
    const { previous, original } = options;
    if (
      !PreparedRuntimeProfileIdentity.is(previous) ||
      !PreparedRuntimeProfileIdentity.is(original) ||
      previous.#header.value !== original.#header.value
    )
      return Promise.reject(profileError());
    return PreparedRuntimeProfileIdentity.#capture(
      {
        ...options,
        assertCurrent: () => original.assertCurrent(),
        assertPreparationCurrent() {
          previous.assertCurrent();
          options.assertPreparationCurrent();
        },
      },
      previous.#header,
      previous,
      original
    );
  }

  /** Fixed synchronous projection. No observation token reaches the original metadata callback. */
  static readMemberPairs(
    entry: Pick<MemberEntry, 'baseProfile' | 'profile' | 'baseProfileIdentity' | 'profileIdentity'>,
    readMetadata: () => MemberProfilePairs
  ): MemberProfilePairs {
    // Public reads and original callbacks cannot borrow another read's active observations; only
    // an enclosing withCurrent owner's own boundary reads of the base proof cover its guard.
    return verificationFence(() =>
      withVerificationPass(() => PreparedRuntimeProfileIdentity.#readPairs(entry, readMetadata))
    );
  }

  /**
   * The owner of `guard` reads it once before and once after `inspect`. Inside, a digest of a proof
   * issued for exactly this guard does not read it a third time; any other proof runs its complete
   * original. The token is local to this call and dead once it returns. A failed closing read loses
   * every proof it covered, exactly as that proof's own failed read would. `guard` is called without
   * a receiver, so it must be a closure that does not depend on `this` (the Team guard is one).
   */
  static withGuard<T>(
    guard: () => void,
    inspect: (
      digest: (proof: PreparedRuntimeProfileIdentity, profile: RuntimeMemberProfile) => string
    ) => T
  ): T {
    return verificationFence(() =>
      withVerificationPass(() => {
        verificationFence(() => checkTemplateGuard(guard()));
        const observation = new ProfileGuardObservation(guard);
        let result: T;
        try {
          result = inspect((proof, profile) => {
            if (!PreparedRuntimeProfileIdentity.is(proof)) profileHeld();
            return proof.#digest(profile, observation);
          });
        } finally {
          observation.close();
        }
        try {
          verificationFence(() => checkTemplateGuard(guard()));
        } catch (error) {
          for (const lose of observation.covered) lose();
          throw error;
        }
        return result;
      })
    );
  }

  /**
   * One synchronous read-only check whose owner reads `proof` completely right before and right
   * after `check`. Inside, a read of this proof (directly, through a proof derived from it or
   * through a member pair read) skips only its original guard, which both boundary reads run
   * themselves; raw aliases, nominal digests, the Header and metadata are still read every time.
   * This is a bracket, not an observation memo: it spans nested fences because its boundary reads
   * are outside all of them, and a failed closing read loses `proof` like its own read would. An
   * original write inside the scope ends the cover for every later read. A nested scope, and a read
   * of any other proof, read completely. Nothing outlives the synchronous call.
   */
  static withCurrent<T>(proof: PreparedRuntimeProfileIdentity, check: () => T): T {
    if (!PreparedRuntimeProfileIdentity.is(proof)) profileHeld();
    if (ProfileCurrentCover.open()) return check();
    proof.assertCurrent();
    const cover = ProfileCurrentCover.start(proof);
    let result: T;
    try {
      result = check();
    } finally {
      cover.close();
    }
    proof.assertCurrent();
    return result;
  }

  static #readPairs(
    entry: Pick<MemberEntry, 'baseProfile' | 'profile' | 'baseProfileIdentity' | 'profileIdentity'>,
    readMetadata: () => MemberProfilePairs
  ): MemberProfilePairs {
    const base = entry.baseProfileIdentity,
      profile = entry.profileIdentity;
    if (!PreparedRuntimeProfileIdentity.is(base) || !PreparedRuntimeProfileIdentity.is(profile))
      profileHeld();
    const digests = (
      raw: { baseProfile: RuntimeMemberProfile; profile: RuntimeMemberProfile },
      observation?: ProfilePairObservation
    ): MemberProfilePairs => ({
      baseConfigurationDigest: base.#digest(raw.baseProfile, observation),
      baseConfigurationIdentity: structuredClone(base.identity),
      configurationDigest: profile.#digest(raw.profile, observation),
      configurationIdentity: structuredClone(profile.identity),
    });
    if (profile.#original !== base || base.#original !== undefined) {
      digests(entry);
      const selected = normalizeMemberProfilePairs(verificationFence(readMetadata));
      if (entry.baseProfileIdentity !== base || entry.profileIdentity !== profile) profileHeld();
      assertMemberProfilePairsMatch(entry, selected, digests(entry));
      return selected;
    }
    const raw = () => {
      if (types.isProxy(entry)) profileHeld();
      const fields = Object.getOwnPropertyDescriptors(entry);
      for (const name of ['baseProfile', 'profile', 'baseProfileIdentity', 'profileIdentity'])
        if (!fields[name] || !Object.hasOwn(fields[name], 'value')) profileHeld();
      if (fields.baseProfileIdentity!.value !== base || fields.profileIdentity!.value !== profile)
        profileHeld();
      const value = {
        baseProfile: fields.baseProfile!.value as RuntimeMemberProfile,
        profile: fields.profile!.value as RuntimeMemberProfile,
      };
      try {
        assertRuntimeSourcePlainData(value);
      } catch {
        profileHeld();
      }
      return value;
    };
    const inspect = (observation: ProfilePairObservation) => {
      const value = raw(),
        before = structuredClone(value),
        fresh = digests(value, observation);
      if (!isDeepStrictEqual(raw(), before)) profileHeld();
      return { raw: before, fresh };
    };
    base.#current();
    const observation = new ProfilePairObservation(base);
    let selected: MemberProfilePairs | undefined, failure: { error: unknown } | undefined;
    try {
      inspect(observation);
      selected = normalizeMemberProfilePairs(verificationFence(readMetadata));
      const current = inspect(observation);
      assertMemberProfilePairsMatch(current.raw, selected, current.fresh);
    } catch (error) {
      failure = { error };
    } finally {
      observation.close();
      try {
        base.#current();
      } catch (error) {
        failure ??= { error };
      }
    }
    if (failure) throw failure.error;
    if (!selected) profileHeld();
    // The closing owner may reenter a public read. It receives no scoped token;
    // recheck every raw alias and nominal after that callback has returned.
    const finalObservation = new ProfilePairObservation(base);
    try {
      const current = inspect(finalObservation);
      assertMemberProfilePairsMatch(current.raw, selected, current.fresh);
    } finally {
      finalObservation.close();
    }
    return selected;
  }

  static async #capture(
    options: ProfilePreparation,
    header: CapturedHostFingerprintIdentity,
    previous?: PreparedRuntimeProfileIdentity,
    original?: PreparedRuntimeProfileIdentity
  ): Promise<PreparedRuntimeProfileIdentity> {
    const captured = runtimeMemberProfileSchema.parse(options.profile);
    const originalCurrent = options.assertCurrent;
    const owner = profileOwnerSchema.parse({
      ownerId: header.value.ownerId,
      profileId: header.value.profileId,
    });
    const material = profileMaterial(captured, owner);
    const assertParent = () => {
      if (types.isProxy(options)) profileHeld();
      const parent = Object.getOwnPropertyDescriptor(options, 'assertCurrent');
      if (!parent || !Object.hasOwn(parent, 'value') || parent.value !== originalCurrent)
        profileHeld();
    };
    const rawProfile = (pure: boolean): RuntimeMemberProfile => {
      if (!pure) return options.profile;
      const field = Object.getOwnPropertyDescriptor(options, 'profile');
      if (!field || !Object.hasOwn(field, 'value')) profileHeld();
      try {
        assertRuntimeSourcePlainData(field.value);
      } catch {
        profileHeld();
      }
      return field.value as RuntimeMemberProfile;
    };
    let lost = false;
    let issued: PreparedRuntimeProfileIdentity | undefined = undefined;
    const current = (observation?: ProfileObservation) => {
      if (lost) profileHeld();
      try {
        assertParent();
        const raw = rawProfile(observation !== undefined);
        header.assertCurrent();
        if (original !== undefined) {
          if (observation === undefined) original.assertCurrent();
          else original.#current(observation);
        } else if (ProfileGuardObservation.covers(observation, originalCurrent)) {
          observation.covered.add(() => {
            lost = true;
          });
        } else if (
          !ProfilePairObservation.includes(observation, issued) &&
          !ProfileCurrentCover.covers(issued)
        ) {
          verificationFence(() => checkTemplateGuard(originalCurrent.call(options)));
          verificationBarrier('opaque-check');
        }
        assertParent();
        if (
          lost ||
          !sameProfileMaterial(raw, captured) ||
          !sameProfileMaterial(rawProfile(observation !== undefined), captured)
        )
          profileHeld();
      } catch (error) {
        lost = true;
        throw error;
      }
    };
    const preparing = () => {
      current();
      options.assertPreparationCurrent();
    };
    // The derivation observes preparing() itself first, in this same synchronous step, and a
    // reused fingerprint has no work to bracket: the check below is the next observation.
    const reused = previous && sameProfileMaterial(material, previous.#material);
    const fingerprint = reused
      ? previous.#fingerprint
      : (
          await deriveProtectedMaterialFingerprint(
            material,
            header.value.fingerprintKdf,
            preparing
          )
        ).fingerprint;
    preparing();
    const result = new PreparedRuntimeProfileIdentity(
      profileIdentityIssuer,
      header,
      material,
      fingerprint,
      current,
      original
    );
    issued = result;
    preparing();
    return result;
  }

  assertCurrent(): void {
    if (!PreparedRuntimeProfileIdentity.is(this)) profileHeld();
    verificationFence(() => withVerificationPass(() => this.#current()));
  }

  /** A copied descriptor cannot transfer a proof to another physical Header owner. */
  assertHeader(identity: CapturedHostFingerprintIdentity): void {
    verificationFence(() =>
      withVerificationPass(() => {
        this.assertCurrent();
        identity.assertCurrent();
        if (identity.value !== this.#header.value) profileHeld();
        this.assertCurrent();
        identity.assertCurrent();
      })
    );
  }

  digest(profile: RuntimeMemberProfile): string {
    if (!PreparedRuntimeProfileIdentity.is(this)) profileHeld();
    return verificationFence(() => withVerificationPass(() => this.#digest(profile)));
  }

  #digest(profile: RuntimeMemberProfile, observation?: ProfileObservation): string {
    const check = () =>
      observation === undefined ? this.assertCurrent() : this.#current(observation);
    check();
    const value = runtimeMemberProfileSchema.parse(profile);
    const material = profileMaterial(value, profileOwnerSchema.parse(this.#material.owner));
    if (!sameProfileMaterial(material, this.#material)) profileHeld();
    const result = profileDigest(value, this.identity.fingerprintKdf, this.#fingerprint);
    check();
    return result;
  }
}

/** Local to one fixed pair read; never ambient, passed to caller code, or retained across an await. */
class ProfilePairObservation {
  #live = true;
  constructor(readonly original: PreparedRuntimeProfileIdentity) {}
  static includes(
    value: ProfileObservation | undefined,
    original: PreparedRuntimeProfileIdentity | undefined
  ): boolean {
    return value !== undefined && #live in value && value.#live && value.original === original;
  }
  close(): void {
    this.#live = false;
  }
}

/** Local to one withGuard call whose owner reads `guard` itself right before and after it. */
class ProfileGuardObservation {
  #live = true;
  readonly covered = new Set<() => void>();
  constructor(readonly guard: () => void) {}
  static covers(
    value: ProfileObservation | undefined,
    guard: () => void
  ): value is ProfileGuardObservation {
    return value !== undefined && #live in value && value.#live && value.guard === guard;
  }
  close(): void {
    this.#live = false;
  }
}

type ProfileObservation = ProfilePairObservation | ProfileGuardObservation;

/** The single live withCurrent bracket; never passed to caller code or retained across an await. */
class ProfileCurrentCover {
  static #live: ProfileCurrentCover | undefined;
  readonly #epoch = originalWriteEpoch();
  private constructor(readonly proof: PreparedRuntimeProfileIdentity) {}
  static open(): boolean {
    return ProfileCurrentCover.#live !== undefined;
  }
  static start(proof: PreparedRuntimeProfileIdentity): ProfileCurrentCover {
    return (ProfileCurrentCover.#live = new ProfileCurrentCover(proof));
  }
  static covers(proof: PreparedRuntimeProfileIdentity | undefined): boolean {
    const cover = ProfileCurrentCover.#live;
    return (
      cover !== undefined &&
      proof !== undefined &&
      cover.proof === proof &&
      cover.#epoch === originalWriteEpoch()
    );
  }
  close(): void {
    if (ProfileCurrentCover.#live === this) ProfileCurrentCover.#live = undefined;
  }
}

function profileError(): TeamLaunchError {
  return new TeamLaunchError('hold', 'runtime-profile-original');
}
