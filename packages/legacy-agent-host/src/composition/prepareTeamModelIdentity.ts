import { canonicalManagementValue, managementValuesEqual } from '../management/identity.js';
import { deriveProtectedMaterialFingerprint } from '../management/deriveProtectedMaterialFingerprint.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { JsonValue } from '../contracts.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';

type Purpose = 'team-model-profile-v2' | 'saved-team-source-v2' | 'team-model-context-v2' | 'create-team-draft-v2';
type RawMaterial = { version: 1; roots: number[]; nodes: JsonValue[] };

/** Lossless JSON interning: shared raw recipes occur once, without a credential prehash. */
export function teamModelIdentityMaterial(documents: readonly unknown[]): RawMaterial {
  const nodes: JsonValue[] = [];
  const indices = new Map<string, number>();
  const retain = (node: JsonValue): number => {
    const key = JSON.stringify(node), existing = indices.get(key);
    if (existing !== undefined) return existing;
    const index = nodes.length;
    nodes.push(node);
    indices.set(key, index);
    return index;
  };
  const visit = (value: JsonValue): number => {
    if (value === null) return retain(['null']);
    if (typeof value === 'string') return retain(['string', value]);
    if (typeof value === 'number') return retain(['number', value]);
    if (typeof value === 'boolean') return retain(['boolean', value]);
    if (Array.isArray(value)) return retain(['array', value.map(visit)]);
    return retain(['object', Object.entries(value)
      .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
      .map(([key, item]) => [key, visit(item)])]);
  };
  // Normalize one source at a time; never serialize 256 expanded copies together.
  const roots = documents.map(value => visit(JSON.parse(canonicalManagementValue(value)) as JsonValue));
  return { version: 1, roots, nodes };
}

const held = (): never => { throw new TeamLaunchError('hold', 'model-identity-original'); };

/** An original raw Runtime proof, including fields omitted by the management projection. */
export class PreparedTeamModelIdentity {
  readonly fingerprint: string;
  readonly fingerprintKdf: Readonly<SecretFingerprintKdf>;
  readonly #purpose: Purpose;
  readonly #material: RawMaterial;
  readonly #current: () => void;

  private constructor(
    purpose: Purpose,
    material: RawMaterial,
    fingerprint: string,
    fingerprintKdf: SecretFingerprintKdf,
    current: () => void
  ) {
    current();
    this.#purpose = purpose;
    this.#material = material;
    this.#current = current;
    this.fingerprint = fingerprint;
    this.fingerprintKdf = Object.freeze({ ...fingerprintKdf });
    Object.freeze(this);
  }

  static async prepare(options: {
    purpose: Purpose;
    profiles: readonly RuntimeMemberProfile[];
    context: unknown;
    identity: CapturedHostFingerprintIdentity;
    assertCurrent(): void;
    assertPreparationCurrent?: (() => void) | undefined;
  }): Promise<PreparedTeamModelIdentity> {
    const { identity, purpose, profiles, context, assertCurrent, assertPreparationCurrent } = options;
    identity.assertCurrent();
    assertCurrent();
    assertPreparationCurrent?.();
    const material = teamModelIdentityMaterial([context, ...profiles]);
    let lost = false;
    const current = () => {
      if (lost) held();
      try {
        identity.assertCurrent();
        assertCurrent();
        if (!managementValuesEqual(material,
          teamModelIdentityMaterial([context, ...profiles]))) held();
      } catch (error) {
        lost = true;
        throw error;
      }
    };
    const preparationCurrent = () => { current(); assertPreparationCurrent?.(); };
    preparationCurrent();
    const proof = await deriveProtectedMaterialFingerprint({
      domain: 'agent-teams/' + purpose,
      ownerId: identity.value.ownerId,
      profileId: identity.value.profileId,
      material,
    }, { ...identity.value.fingerprintKdf }, preparationCurrent);
    preparationCurrent();
    const prepared = new PreparedTeamModelIdentity(
      purpose, material, proof.fingerprint, proof.fingerprintKdf, current
    );
    preparationCurrent();
    return prepared;
  }

  assertCurrent(): void { this.#current(); }

  assertMatches(purpose: Purpose, profiles: readonly RuntimeMemberProfile[], context: unknown): void {
    this.assertCurrent();
    if (this.#purpose !== purpose || !managementValuesEqual(this.#material,
      teamModelIdentityMaterial([context, ...profiles]))) held();
    this.assertCurrent();
  }

  token(prefix: string): string {
    this.assertCurrent();
    return prefix + 'v2-' + this.fingerprintKdf.salt + '-' + this.fingerprint;
  }
}
