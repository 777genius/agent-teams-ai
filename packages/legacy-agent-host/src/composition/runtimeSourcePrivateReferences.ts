import { isDeepStrictEqual } from 'node:util';
import { ManagementCommandError } from '../management/commandRecords.js';
import { runtimeTransportMaterialSchema, withoutRuntimeTransportEnvironment } from '../management/runtimeTransport.js';
import type { RuntimeTransportReference } from '../management/runtimeTransport.js';
import type { RuntimeSourceCandidate } from './runtimeSourceContracts.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';

/** Pure private-reference projection; absence preserves historical fields and property order. */
export function runtimeSourcePrivateReferences(
  candidate: Pick<RuntimeSourceCandidate, 'claudeConnection' | 'runtimeTransport'> | undefined,
  provider?: ProviderManagementProfile['provider'],
  inheritedTransport?: RuntimeTransportReference,
) {
  const transport = candidate?.runtimeTransport ?? inheritedTransport;
  return {
    ...((provider === undefined || provider === 'claude') && candidate?.claudeConnection
      ? { claudeConnection: candidate.claudeConnection } : {}),
    ...(transport ? { runtimeTransport: transport } : {}),
  };
}

/** Original seeds stay immutable; newly referenced durable profiles contain no raw network values. */
export function runtimeSourcePrivateProfile(
  candidate: RuntimeSourceCandidate,
  profile: ProviderManagementProfile | RuntimeMemberProfile,
  seed: ProviderManagementProfile,
) {
  if (!candidate.runtimeTransport && profile.runtimeTransport &&
      !isDeepStrictEqual(profile.runtimeTransport, seed.runtimeTransport))
    throw new ManagementCommandError('held');
  const transport = candidate.runtimeTransport ?? profile.runtimeTransport;
  return {
    ...runtimeSourcePrivateReferences(candidate, profile.provider, profile.runtimeTransport),
    ...(transport ? { environment: withoutRuntimeTransportEnvironment(
      profile.environment, runtimeTransportMaterialSchema.shape.platform.parse(process.platform),
    ) } : {}),
  };
}
