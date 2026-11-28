import type { ProviderManagementProfile } from '../management/profile.js';
import type { ProviderManagementCoordinator } from './ProviderManagementCoordinator.js';

/** Only affected private V1 profiles change identity; old ambiguous execution proofs remain held. */
export const V1_NATIVE_MODEL_PROBE_PREFIX = 'team-probe-v1-native-model-';
export function hasV1NativeModelProbeIdentity(profile: ProviderManagementProfile): boolean {
  return profile.provider === 'opencode' && profile.nativeGeneration !== 'v2' &&
    profile.profileId === profile.configRevision &&
    profile.profileId.startsWith(V1_NATIVE_MODEL_PROBE_PREFIX) &&
    /^(?:[a-f0-9]{64}|v2-[a-f0-9]{32}-[a-f0-9]{64})$/u.test(
      profile.profileId.slice(V1_NATIVE_MODEL_PROBE_PREFIX.length));
}

export type TeamProbeManagement = Pick<ProviderManagementCoordinator,
  'probes' | 'prepareProfileTarget' | 'prepareTeamProbeAdmission' | 'readinessMechanismDigest' |
  'captureFingerprintIdentity' | 'admitTeamProbeProfile' | 'prepareSelection'>;
