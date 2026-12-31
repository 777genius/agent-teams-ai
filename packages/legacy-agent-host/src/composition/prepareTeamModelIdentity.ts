import type { ProviderManagementProfile } from '../management/profile.js';
import { canonicalManagementValue, managementValuesEqual } from '../management/identity.js';
import { deriveProtectedMaterialFingerprint } from '../management/deriveProtectedMaterialFingerprint.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { withOpenCodeSelectedProvider } from './withOpenCodeSelectedProvider.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { JsonValue } from '../contracts.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import { withCheckBracket } from '../adapters/fs/verificationPass.js';

type Purpose =
  | 'team-model-profile-v2'
  | 'saved-team-source-v2'
  | 'team-model-context-v2'
  | 'create-team-draft-v2';
type RawMaterial = { version: 1; roots: number[]; nodes: JsonValue[] };

/** Lossless JSON interning: shared raw recipes occur once, without a credential prehash. */
export function teamModelIdentityMaterial(documents: readonly unknown[]): RawMaterial {
  const nodes: JsonValue[] = [];
  const indices = new Map<string, number>();
  const retain = (node: JsonValue): number => {
    const key = JSON.stringify(node),
      existing = indices.get(key);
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
    return retain([
      'object',
      Object.entries(value)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, item]) => [key, visit(item)]),
    ]);
  };
  // Normalize one source at a time; never serialize 256 expanded copies together.
  const roots = documents.map((value) =>
    visit(JSON.parse(canonicalManagementValue(value)) as JsonValue)
  );
  return { version: 1, roots, nodes };
}

const held = (): never => {
  throw new TeamLaunchError('hold', 'model-identity-original');
};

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
    const { identity, purpose, profiles, context, assertCurrent, assertPreparationCurrent } =
      options;
    // The first check is the KDF's own opening preparationCurrent(); only this pure projection
    // runs before it, and that check re-derives and compares it.
    const material = teamModelIdentityMaterial([context, ...profiles]);
    let lost = false;
    const current = () => {
      if (lost) held();
      try {
        identity.assertCurrent();
        assertCurrent();
        if (!managementValuesEqual(material, teamModelIdentityMaterial([context, ...profiles])))
          held();
      } catch (error) {
        lost = true;
        throw error;
      }
    };
    // One check bracket for the identity and the caller's preparation guards.
    const preparationCurrent = () =>
      withCheckBracket(() => {
        current();
        assertPreparationCurrent?.();
      });
    const proof = await deriveProtectedMaterialFingerprint(
      {
        domain: 'agent-teams/' + purpose,
        ownerId: identity.value.ownerId,
        profileId: identity.value.profileId,
        material,
      },
      { ...identity.value.fingerprintKdf },
      preparationCurrent
    );
    preparationCurrent();
    return new PreparedTeamModelIdentity(
      purpose,
      material,
      proof.fingerprint,
      proof.fingerprintKdf,
      current
    );
  }

  assertCurrent(): void {
    this.#current();
  }

  assertMatches(
    purpose: Purpose,
    profiles: readonly RuntimeMemberProfile[],
    context: unknown
  ): void {
    this.assertCurrent();
    if (
      this.#purpose !== purpose ||
      !managementValuesEqual(this.#material, teamModelIdentityMaterial([context, ...profiles]))
    )
      held();
    this.assertCurrent();
  }

  token(prefix: string): string {
    this.assertCurrent();
    return prefix + 'v2-' + this.fingerprintKdf.salt + '-' + this.fingerprint;
  }
}

/** Only affected private V1 profiles change identity; old ambiguous execution proofs remain held. */
export const V1_NATIVE_MODEL_PROBE_PREFIX = 'team-probe-v1-native-model-';
export function hasV1NativeModelProbeIdentity(profile: ProviderManagementProfile): boolean {
  return (
    profile.provider === 'opencode' &&
    profile.nativeGeneration !== 'v2' &&
    profile.profileId === profile.configRevision &&
    profile.profileId.startsWith(V1_NATIVE_MODEL_PROBE_PREFIX) &&
    /^(?:[a-f0-9]{64}|v2-[a-f0-9]{32}-[a-f0-9]{64})$/u.test(
      profile.profileId.slice(V1_NATIVE_MODEL_PROBE_PREFIX.length)
    )
  );
}

/** Native mechanism config is derived from the exact private Runtime selection, never a global default. */
type TeamModelProbeMechanism<T = ProviderManagementProfile> = T extends ProviderManagementProfile
  ? Omit<T, 'profileId' | 'configRevision'>
  : never;

/** Pure mechanism projection; callers prepare its protected identity outside authority fences. */
export function teamModelProbeMechanism(base: RuntimeMemberProfile): TeamModelProbeMechanism {
  // Old externally supplied V2 sessions have no finite owned model-probe path.
  if (
    base.provider === 'opencode' &&
    base.nativeGeneration === 'v2' &&
    (base.protocolRevision !== '2.1.4' || !base.embedded)
  )
    throw new TeamLaunchError('invalid', 'probe-v2-unsupported');
  // A model check is valid for admission + this window, and the Host checks provider groups one after
  // another: the proof of a fast Claude or Codex group must still be current when a slower group (a cold
  // OpenCode start is ~75 s) ends. An OpenCode V2 proof must also outlive a live member's own embedded
  // start and readiness on a loaded host, which ran past 180 s, so it gets 270 s: still inside the live
  // roster budget and the purpose-bound ceiling. Each of its native requests keeps the 90 s ceiling.
  const openCodeV2 = base.provider === 'opencode' && base.nativeGeneration === 'v2';
  const modelProbeTimeoutMs = openCodeV2 ? 270000 : 180000;
  const timeoutMs = Math.min(base.limits.timeoutMs, openCodeV2 ? 90000 : 30000);
  const common = {
    cwd: base.cwd,
    executable: { ...base.executable },
    environment:
      base.provider === 'opencode' && !openCodeV2
        ? withOpenCodeSelectedProvider(base.environment, base.nativeOptions.providerId)
        : { ...base.environment },
    ...(base.windowsBroker ? { windowsBroker: { ...base.windowsBroker } } : {}),
    accountBinding: base.accountBinding,
    ...(base.runtimeTransport ? { runtimeTransport: structuredClone(base.runtimeTransport) } : {}),
    ...(base.provider === 'opencode' && base.credentialSource
      ? { credentialSource: base.credentialSource }
      : {}),
    timeoutMs,
    modelProbeTimeoutMs,
  };
  if (base.provider === 'codex')
    return {
      ...common,
      provider: 'codex',
      protocolRevision: base.protocolRevision,
      ...(base.nativeOptions.reasoningEffort === undefined
        ? {}
        : { reasoningEffort: base.nativeOptions.reasoningEffort }),
      ...(base.nativeOptions.fastMode === undefined
        ? {}
        : { fastMode: base.nativeOptions.fastMode }),
      ...(base.nativeOptions.modelProvider === undefined
        ? {}
        : { modelProvider: base.nativeOptions.modelProvider }),
    };
  if (base.provider === 'opencode')
    return {
      ...common,
      provider: 'opencode',
      endpoint: base.endpoint,
      ...(base.managedPreferences
        ? { managedPreferences: structuredClone(base.managedPreferences) }
        : {}),
      ...(base.nativeOptions.variant === undefined ? {} : { variant: base.nativeOptions.variant }),
      ...(base.nativeGeneration === 'v2'
        ? {
            nativeGeneration: 'v2' as const,
            protocolRevision: '2.1.4' as const,
            embedded: structuredClone(base.embedded!),
            nativeModel: { providerId: base.nativeOptions.providerId, modelId: base.model },
          }
        : {}),
    };
  return {
    ...common,
    provider: 'claude',
    sdkRevision: '0.3.305',
    ...(base.claudeConnection ? { claudeConnection: base.claudeConnection } : {}),
    configNamespace: base.configNamespace ?? 'custom-directory',
    ...(base.nativeOptions?.settingSources
      ? { settingSources: [...base.nativeOptions.settingSources] }
      : {}),
  };
}

/** Full original Runtime binding, including private fields absent from the mechanism projection. */
export async function prepareTeamModelProbeProfile(
  base: RuntimeMemberProfile,
  identity: CapturedHostFingerprintIdentity,
  assertCurrent: () => void,
  assertPreparationCurrent?: () => void
): Promise<{ profile: ProviderManagementProfile; proof: PreparedTeamModelIdentity }> {
  const original = structuredClone(base);
  const mechanism = teamModelProbeMechanism(original);
  const check = () => {
    assertCurrent();
    if (!managementValuesEqual(base, original)) throw new TeamLaunchError('hold', 'probe-profile');
  };
  // The proof's first check (its KDF opening) runs check() synchronously after this pure projection.
  const proof = await PreparedTeamModelIdentity.prepare({
    purpose: 'team-model-profile-v2',
    profiles: [original],
    context: { startupPolicy: mechanism.timeoutMs > 30000 ? 'opencode-v2-probe-budget-v1' : null },
    identity,
    assertCurrent: check,
    assertPreparationCurrent,
  });
  const prefix =
    original.provider === 'opencode' &&
    original.nativeGeneration !== 'v2' &&
    original.model.startsWith(original.nativeOptions.providerId + '/')
      ? V1_NATIVE_MODEL_PROBE_PREFIX
      : 'team-probe-';
  // token() runs the proof's current check, which includes check().
  const key = proof.token(prefix);
  assertPreparationCurrent?.();
  return { profile: { ...mechanism, profileId: key, configRevision: key }, proof };
}

export async function teamModelProbeProfile(
  base: RuntimeMemberProfile,
  identity: CapturedHostFingerprintIdentity,
  assertCurrent: () => void,
  assertPreparationCurrent?: () => void
): Promise<ProviderManagementProfile> {
  const prepared = await prepareTeamModelProbeProfile(
    base,
    identity,
    assertCurrent,
    assertPreparationCurrent
  );
  prepared.proof.assertCurrent();
  assertPreparationCurrent?.();
  return prepared.profile;
}
