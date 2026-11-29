import { managementValuesEqual } from '../management/identity.js';
import { deriveProtectedMaterialFingerprint } from '../management/deriveProtectedMaterialFingerprint.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';

const held = (): never => { throw new TeamLaunchError('hold', 'runtime-template-original'); };
const provider = (value: RuntimeMemberProfile) => value.provider;

/** At most three original raw proofs, prepared once by the Host before synchronous recipe selection. */
export class PreparedRuntimeRecipeTemplates {
  readonly fingerprintKdf: Readonly<SecretFingerprintKdf>;
  readonly #templates: readonly RuntimeMemberProfile[];
  readonly #fingerprints: ReadonlyMap<RuntimeMemberProfile['provider'], string>;
  readonly #current: () => void;

  private constructor(templates: readonly RuntimeMemberProfile[],
    fingerprints: ReadonlyMap<RuntimeMemberProfile['provider'], string>,
    fingerprintKdf: Readonly<SecretFingerprintKdf>, current: () => void) {
    current();
    this.#templates = templates;
    this.#fingerprints = fingerprints;
    this.fingerprintKdf = Object.freeze({ ...fingerprintKdf });
    this.#current = current;
    Object.freeze(this);
  }

  static is(value: unknown): value is PreparedRuntimeRecipeTemplates {
    return value instanceof PreparedRuntimeRecipeTemplates && #templates in value;
  }

  static async prepare(options: {
    templates: readonly RuntimeMemberProfile[];
    identity: CapturedHostFingerprintIdentity;
    assertCurrent(): void;
    assertPreparationCurrent?(): void;
  }): Promise<PreparedRuntimeRecipeTemplates> {
    const { templates, identity, assertCurrent, assertPreparationCurrent } = options;
    if (templates.length > 3 || new Set(templates.map(provider)).size !== templates.length ||
        templates.some(value => !['claude', 'codex', 'opencode'].includes(value.provider))) held();
    identity.assertCurrent();
    assertCurrent();
    assertPreparationCurrent?.();
    const original = structuredClone(templates), fingerprints = new Map<RuntimeMemberProfile['provider'], string>();
    let lost = false;
    const current = () => {
      if (lost) held();
      try {
        identity.assertCurrent();
        assertCurrent();
        if (!managementValuesEqual(templates, original)) held();
      } catch (error) { lost = true; throw error; }
    };
    const preparing = () => { current(); assertPreparationCurrent?.(); };
    for (const template of original) {
      preparing();
      const proof = await deriveProtectedMaterialFingerprint({
        domain: 'agent-teams/runtime-template/v2',
        ownerId: identity.value.ownerId, profileId: identity.value.profileId, template,
      }, { ...identity.value.fingerprintKdf }, preparing);
      preparing();
      fingerprints.set(template.provider, proof.fingerprint);
    }
    preparing();
    const result = new PreparedRuntimeRecipeTemplates(original, fingerprints, identity.value.fingerprintKdf, current);
    preparing();
    return result;
  }

  assertCurrent(): void { this.#current(); }

  fingerprint(template: RuntimeMemberProfile): string {
    this.assertCurrent();
    const original = this.#templates.find(value => value.provider === template.provider);
    if (!original || !managementValuesEqual(original, template)) held();
    const value = this.#fingerprints.get(template.provider) ?? held();
    this.assertCurrent();
    return value;
  }
}
