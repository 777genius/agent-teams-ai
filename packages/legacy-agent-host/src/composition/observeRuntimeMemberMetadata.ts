import { managementValuesEqual } from '../management/identity.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { normalizeBinding } from '../runtime/identity.js';
import { sameMetadataOriginal } from './createMemberEntry.js';
import { savedModelProjectPathSchema } from './savedTeamModelProject.js';
import { runtimeSourceReferenceSchema } from './runtimeSourceContracts.js';
import type { RuntimeSourceReference } from './runtimeSourceContracts.js';
import type { HostedTeam, MemberProfileOriginal, RuntimeMemberObservation, RuntimeMemberProfileMetadata } from './MemberEntry.js';
import type { DeliveryBinding } from '../team/contracts.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';

/** Cold original metadata is a custody view; it neither hashes private material nor grants execution. */
export function observeRuntimeMemberMetadata(options: {
  ownerId: string;
  team: HostedTeam;
  profile: RuntimeMemberProfileMetadata;
  configuration?: RuntimeMemberObservation['configuration'];
  delivery: DeliveryBinding;
  observedOriginal?: MemberProfileOriginal;
  readOriginal(): MemberProfileOriginal;
  assertOriginal(): void;
  captureFingerprintIdentity(
    descriptor?: Readonly<SecretFingerprintKdf>
  ): CapturedHostFingerprintIdentity;
}): RuntimeMemberObservation {
  options.assertOriginal();
  const original = options.observedOriginal ?? options.readOriginal(),
    team = options.team;
  const profile = structuredClone(options.profile),
    delivery = structuredClone(options.delivery);
  const configuration = structuredClone(options.configuration);
  const binding = normalizeBinding(delivery),
    scope = structuredClone(team.definition.scope);
  const config: RuntimeMemberObservation['config'] = {
    tenantId: options.ownerId,
    projectId: scope.projectId,
    sessionId: profile.sessionId,
    generation: profile.generation,
    configRevision: profile.configRevision,
    requiredCapabilities:
      profile.provider === 'claude' ? ['session.conversation'] : ['text', 'tools'],
  };
  let lost = false;
  const observation: RuntimeMemberObservation = {
    profile: structuredClone(profile),
    ...(configuration ? { configuration: structuredClone(configuration) } : {}),
    profilePairs: structuredClone(original.pairs),
    team,
    delivery: structuredClone(delivery),
    binding: structuredClone(binding),
    config: structuredClone(config),
    ...(original.selection ? { selection: structuredClone(original.selection) } : {}),
    assertOriginal() {
      if (lost) throw new RuntimeOwnerError('hold');
      try {
        options.assertOriginal();
        if (
          observation.team !== team ||
          !sameMetadataOriginal(team.definition.scope, scope, original, () => options.readOriginal()) ||
          !managementValuesEqual(observation.profile, profile) ||
          !managementValuesEqual({ configuration: observation.configuration }, { configuration }) ||
          !managementValuesEqual(observation.delivery, delivery) ||
          !managementValuesEqual(observation.binding, binding) ||
          !managementValuesEqual(observation.config, config) ||
          !managementValuesEqual({ pairs: observation.profilePairs }, { pairs: original.pairs }) ||
          !managementValuesEqual(
            { selection: observation.selection },
            { selection: original.selection }
          )
        )
          throw new RuntimeOwnerError('hold');
      } catch (error) {
        lost = true;
        throw error;
      }
    },
    assertProfileIdentity() {
      observation.assertOriginal();
      for (const descriptor of [
        original.pairs?.configurationIdentity,
        original.pairs?.baseConfigurationIdentity,
      ]) {
        if (!descriptor) continue;
        const identity = options.captureFingerprintIdentity(descriptor.fingerprintKdf);
        identity.assertCurrent();
        if (
          identity.value.ownerId !== options.ownerId ||
          !managementValuesEqual(identity.value.fingerprintKdf, descriptor.fingerprintKdf)
        )
          throw new RuntimeOwnerError('hold');
        observation.assertOriginal();
        identity.assertCurrent();
      }
    },
  };
  observation.assertOriginal();
  return observation;
}

/** The existing original reader supplies source metadata before any selected material preparation. */
export function attachRuntimeSourceOriginal(
  observation: RuntimeMemberObservation,
  read: () => { reference: RuntimeSourceReference | undefined; projectPath: string | null }
): RuntimeMemberObservation {
  let lost = false;
  observation.readSourceOriginal = () => {
    if (lost) throw new RuntimeOwnerError('hold');
    try {
      observation.assertOriginal();
      const selected = read();
      const reference = selected.reference === undefined ? undefined :
        runtimeSourceReferenceSchema.parse(structuredClone(selected.reference));
      const projectPath = selected.projectPath === null ? null : savedModelProjectPathSchema.parse(selected.projectPath);
      if (reference && projectPath === null) throw new RuntimeOwnerError('hold');
      observation.assertOriginal();
      return { reference, projectPath };
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  return observation;
}
