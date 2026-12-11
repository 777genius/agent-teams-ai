import { sameProfileDigestPair, validProfileDigestPairs } from '../management/commandIdentity.js';
import { runtimeDigest } from '../runtime/identity.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import type { MemberProfilePairs } from './MemberEntry.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';

const hash = /^[a-f0-9]{64}$/u;
const held = (): never => {
  throw new TeamLaunchError('hold', 'runtime-profile-original');
};

/** Pure original metadata normalization; this never supplies a missing material proof. */
export function normalizeMemberProfilePairs(value: MemberProfilePairs): MemberProfilePairs {
  if (
    !value ||
    !validProfileDigestPairs(value) ||
    typeof value.configurationDigest !== 'string' ||
    typeof value.baseConfigurationDigest !== 'string' ||
    !hash.test(value.configurationDigest) ||
    !hash.test(value.baseConfigurationDigest)
  )
    held();
  return structuredClone({
    configurationDigest: value.configurationDigest,
    ...(Object.hasOwn(value, 'configurationIdentity')
      ? { configurationIdentity: value.configurationIdentity! }
      : {}),
    baseConfigurationDigest: value.baseConfigurationDigest,
    ...(Object.hasOwn(value, 'baseConfigurationIdentity')
      ? { baseConfigurationIdentity: value.baseConfigurationIdentity! }
      : {}),
  });
}

/** The caller obtains fresh digests from the actual nominal profile identities. */
export function assertMemberProfilePairsMatch(
  entry: { baseProfile: RuntimeMemberProfile; profile: RuntimeMemberProfile },
  selected: MemberProfilePairs,
  fresh: MemberProfilePairs
): void {
  const stored = normalizeMemberProfilePairs(selected);
  if (
    !sameProfileDigestPair(
      stored.baseConfigurationDigest,
      stored.baseConfigurationIdentity,
      stored.baseConfigurationIdentity === undefined
        ? runtimeDigest(entry.baseProfile)
        : fresh.baseConfigurationDigest,
      stored.baseConfigurationIdentity === undefined ? undefined : fresh.baseConfigurationIdentity
    ) ||
    !sameProfileDigestPair(
      stored.configurationDigest,
      stored.configurationIdentity,
      stored.configurationIdentity === undefined
        ? runtimeDigest(entry.profile)
        : fresh.configurationDigest,
      stored.configurationIdentity === undefined ? undefined : fresh.configurationIdentity
    )
  )
    held();
}
