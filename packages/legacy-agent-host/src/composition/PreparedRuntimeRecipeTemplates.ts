import { isDeepStrictEqual } from 'node:util';
import type { RuntimeAccountTemplateView } from './runtimeAccountTemplateView.js';
import { z } from 'zod';
import { managementDigest, managementValuesEqual } from '../management/identity.js';
import { deriveProtectedMaterialFingerprint } from '../management/deriveProtectedMaterialFingerprint.js';
import { secretFingerprintKdfSchema } from '../management/secretFingerprint.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { runtimeMemberProfileSchema } from './runtimeProfile.js';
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
const profileHeld = (): never => {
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
  readonly #current: () => void;

  private constructor(
    issuer: typeof profileIdentityIssuer,
    header: CapturedHostFingerprintIdentity,
    material: ReturnType<typeof profileMaterial>,
    fingerprint: string,
    current: () => void
  ) {
    if (issuer !== profileIdentityIssuer) profileHeld();
    current();
    this.#header = header;
    this.#material = material;
    this.#fingerprint = fingerprint;
    this.#current = current;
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

  static async #capture(
    options: ProfilePreparation,
    header: CapturedHostFingerprintIdentity,
    previous?: PreparedRuntimeProfileIdentity
  ): Promise<PreparedRuntimeProfileIdentity> {
    const original = runtimeMemberProfileSchema.parse(options.profile);
    const owner = profileOwnerSchema.parse({
      ownerId: header.value.ownerId,
      profileId: header.value.profileId,
    });
    const material = profileMaterial(original, owner);
    let lost = false;
    const current = () => {
      if (lost) profileHeld();
      try {
        header.assertCurrent();
        options.assertCurrent();
        if (!sameProfileMaterial(options.profile, original)) profileHeld();
      } catch (error) {
        lost = true;
        throw error;
      }
    };
    const preparing = () => {
      current();
      options.assertPreparationCurrent();
    };
    preparing();
    const fingerprint =
      previous && sameProfileMaterial(material, previous.#material)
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
      current
    );
    preparing();
    return result;
  }

  assertCurrent(): void {
    if (!PreparedRuntimeProfileIdentity.is(this)) profileHeld();
    this.#current();
  }

  /** A copied descriptor cannot transfer a proof to another physical Header owner. */
  assertHeader(identity: CapturedHostFingerprintIdentity): void {
    this.assertCurrent();
    identity.assertCurrent();
    if (identity.value !== this.#header.value) profileHeld();
    this.assertCurrent();
    identity.assertCurrent();
  }

  digest(profile: RuntimeMemberProfile): string {
    if (!PreparedRuntimeProfileIdentity.is(this)) profileHeld();
    this.assertCurrent();
    const value = runtimeMemberProfileSchema.parse(profile);
    const material = profileMaterial(value, profileOwnerSchema.parse(this.#material.owner));
    if (!sameProfileMaterial(material, this.#material)) profileHeld();
    const result = profileDigest(value, this.identity.fingerprintKdf, this.#fingerprint);
    this.assertCurrent();
    return result;
  }
}

function profileError(): TeamLaunchError {
  return new TeamLaunchError('hold', 'runtime-profile-original');
}
