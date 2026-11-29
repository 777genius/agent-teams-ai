import { ManagementCommandError } from '../management/commandRecords.js';
import { managementValuesEqual } from '../management/identity.js';
import { modelReadinessMechanismDigest } from '../team-launch/launchReadiness.js';
import { teamModelProbeMechanism } from './teamLaunchModelProbe.js';
import { prepareRetainedOpenCodeProbeAccount } from './openCodeProbeAccount.js';
import type { ProviderManagementCoordinator } from './ProviderManagementCoordinator.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type { OpenCodeManagementProfile } from '../management/profile.js';
import type { StoredModelProbe } from '../management/commandRecords.js';
import type { PreparedManagementTarget } from '../management/PreparedManagementTarget.js';

export type ReadinessManagement = Pick<ProviderManagementCoordinator,
  'probes' | 'readinessTarget' | 'prepareProfileTarget' | 'captureFingerprintIdentity'>;

const prepared = new WeakMap<ReadinessManagement, Map<string, PreparedModelReadinessSource>>();
const held = (): never => { throw new ManagementCommandError('held'); };
const key = (saved: Readonly<StoredModelProbe>) => JSON.stringify([saved.commandId, saved.context]);
const candidate = (profile: RuntimeMemberProfile, saved: Readonly<StoredModelProbe>) => {
  const mechanism = teamModelProbeMechanism(profile);
  if (mechanism.provider !== 'opencode') return held();
  return { ...mechanism, profileId: saved.profileId, configRevision: saved.configRevision };
};

/** A completed probe's private source. Hot inspection only compares this same original. */
export class PreparedModelReadinessSource {
  readonly #original: Readonly<StoredModelProbe>;
  readonly profile: OpenCodeManagementProfile;
  readonly mechanismDigest: string;
  readonly account: Awaited<ReturnType<typeof prepareRetainedOpenCodeProbeAccount>>['account'];
  readonly fileKey: Awaited<ReturnType<typeof prepareRetainedOpenCodeProbeAccount>>['fileKey'];

  private constructor(original: Readonly<StoredModelProbe>, profile: OpenCodeManagementProfile,
    mechanismDigest: string, value: Awaited<ReturnType<typeof prepareRetainedOpenCodeProbeAccount>>) {
    this.#original = structuredClone(original);
    this.profile = structuredClone(profile);
    this.mechanismDigest = mechanismDigest;
    this.account = value.account;
    this.fileKey = value.fileKey;
    Object.freeze(this);
  }

  /** No fresh authority/source read is inserted into the existing synchronous account bracket. */
  assertMatches(profile: RuntimeMemberProfile, saved: Readonly<StoredModelProbe>): void {
    if (!managementValuesEqual(saved, this.#original) ||
        !managementValuesEqual(candidate(profile, saved), this.profile)) held();
  }

  static read(management: ReadinessManagement, profile: RuntimeMemberProfile,
    saved: Readonly<StoredModelProbe>): PreparedModelReadinessSource {
    const value = prepared.get(management)?.get(key(saved)) ?? held();
    value.assertMatches(profile, saved);
    return value;
  }

  /** Historical metadata alone needs no credential proof, header or asynchronous preparation. */
  static metadataOnly(saved: Readonly<StoredModelProbe>): boolean {
    return saved.selectionFingerprintKdf === undefined && saved.readiness === undefined &&
      saved.readinessScope?.accountDigest === undefined && saved.nativeFileKeyWitness === undefined;
  }

  static captureMetadata(management: ReadinessManagement, runtimeProfile: RuntimeMemberProfile,
    original: Readonly<StoredModelProbe>): PreparedModelReadinessSource {
    if (!this.metadataOnly(original)) held();
    const profile = candidate(runtimeProfile, original);
    const result = new PreparedModelReadinessSource(original, profile,
      modelReadinessMechanismDigest(profile), { account: undefined });
    let cache = prepared.get(management);
    if (!cache) { cache = new Map(); prepared.set(management, cache); }
    cache.set(key(original), result);
    return result;
  }

  static async prepare(options: {
    management: ReadinessManagement;
    profile: RuntimeMemberProfile;
    original: Readonly<StoredModelProbe>;
    assertCurrent(): void;
    withAccountRead?: <T>(read: () => T) => T;
  }): Promise<PreparedModelReadinessSource> {
    const { management } = options, original = structuredClone(options.original);
    const profile = candidate(options.profile, original);
    if (!original.context || original.phase !== 'completed' || original.ok !== true || original.resourceHeld) held();
    const readOriginal = () => management.probes.readRetainedProbe(original.commandId, original.context!);
    let lost = false;
    const assertOriginal = () => {
      if (lost) held();
      try {
        if (!managementValuesEqual(readOriginal(), original) ||
            !managementValuesEqual(candidate(options.profile, original), profile)) held();
      } catch (error) { lost = true; throw error; }
    };
    const current = () => { options.assertCurrent(); assertOriginal(); };
    current();
    let target: PreparedManagementTarget | undefined;
    if (original.selectionFingerprintKdf !== undefined) {
      target = await management.prepareProfileTarget(profile, current);
      current();
      if (!managementValuesEqual(target.fingerprintKdf, original.selectionFingerprintKdf)) held();
    }
    const selected = management.readinessTarget(profile, original);
    if (selected.selectionDigest !== original.selectionDigest) held();
    // A markerless original keeps its historical comparison; no fresh record uses this digest.
    const mechanismDigest = target?.mechanismDigest ?? modelReadinessMechanismDigest(profile);
    if (original.readinessScope && original.readinessScope.mechanismDigest !== mechanismDigest) held();
    const value = await prepareRetainedOpenCodeProbeAccount({
      profile, input: original, original, readOriginal,
      ...(target ? { target } : {}),
      isCurrent: () => { try { assertOriginal(); return true; } catch { return false; } },
      assertOperationOriginal: current,
      ...(options.withAccountRead ? { withAccountRead: options.withAccountRead } : {}),
    });
    current();
    if (original.selectionFingerprintKdf !== undefined && value.account === undefined) held();
    const result = new PreparedModelReadinessSource(original, profile, mechanismDigest, value);
    let cache = prepared.get(management);
    if (!cache) { cache = new Map(); prepared.set(management, cache); }
    cache.set(key(original), result);
    return result;
  }
}
