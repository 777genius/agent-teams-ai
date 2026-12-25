import { applyLaunchConfiguration } from './launchConfiguration.js';
import { PreparedRuntimeProfileIdentity } from './PreparedRuntimeRecipeTemplates.js';
import { sameProfileDigestPair } from '../management/commandIdentity.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import type { MemberEntry } from './MemberEntry.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';

/**
 * The exact earlier profile of a Restore that selects another model or effort. It is derived from
 * the member's current captured base and the recorded launch options, and must reproduce the
 * digests recorded for that generation; nothing else may differ on resume.
 */
export async function prepareRestoredProfile(
  entry: MemberEntry,
  assertCurrent: () => void
): Promise<RuntimeMemberProfile | undefined> {
  const source = entry.selection?.restoreSource;
  if (!source) return undefined;
  const base = structuredClone(entry.baseProfile);
  const profile = {
    ...(source.configuration === undefined
      ? base
      : applyLaunchConfiguration(base, source.configuration)),
    generation: source.generation,
  };
  const identity = await PreparedRuntimeProfileIdentity.prepareForOriginal({
    profile,
    previous: entry.baseProfileIdentity,
    original: entry.baseProfileIdentity,
    assertPreparationCurrent: assertCurrent,
  });
  assertCurrent();
  if (
    profile.provider !== entry.profile.provider ||
    profile.configRevision !== source.configRevision ||
    !sameProfileDigestPair(
      source.configurationDigest,
      source.configurationIdentity,
      identity.digest(profile),
      identity.identity
    )
  )
    throw new RuntimeOwnerError('hold');
  return profile;
}
