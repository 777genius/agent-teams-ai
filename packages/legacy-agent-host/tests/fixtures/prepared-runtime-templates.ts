import assert from 'node:assert/strict';
import {
  PreparedRuntimeProfileIdentity,
  PreparedRuntimeRecipeTemplates,
} from '../../dist/composition/PreparedRuntimeRecipeTemplates.js';
import { managementValuesEqual } from '../../dist/management/identity.js';
import { TeamLaunchError } from '../../dist/team-launch/contracts.js';
import type { CapturedHostFingerprintIdentity } from '../../dist/adapters/profile/FileHostFingerprintIdentity.js';
import type { TeamHostProfile } from '../../dist/composition/TeamHost.js';
import type { RuntimeMemberProfile } from '../../dist/composition/runtimeProfile.js';

/** Real template proofs, prepared before the fixture's measured operation or controlled native boundary. */
export async function prepareRuntimeTemplateFixture(
  profile: TeamHostProfile,
  captureIdentity: () => CapturedHostFingerprintIdentity,
  assertCurrent: () => void = () => {}
) {
  const templates = profile.runtime?.providerTemplates ?? [];
  if (!templates.length) return undefined;
  const original = structuredClone(templates);
  return PreparedRuntimeRecipeTemplates.prepare({
    templates, identity: captureIdentity(),
    assertCurrent() {
      assertCurrent();
      if (!managementValuesEqual(profile.runtime?.providerTemplates ?? [], original))
        throw new TeamLaunchError('hold', 'TEST-template-original-changed');
    },
  });
}

/** Prepare the real private recipe proofs before the synchronous capture/compile boundary. */
export async function prepareRuntimeProfileFixture(
  recipes: readonly RuntimeMemberProfile[],
  captureIdentity: () => CapturedHostFingerprintIdentity
) {
  const header = captureIdentity();
  const proofs = await Promise.all(recipes.map(async (profile) => ({
    profile: structuredClone(profile),
    identity: await PreparedRuntimeProfileIdentity.prepare({
      profile,
      identity: header,
      assertCurrent: header.assertCurrent,
      assertPreparationCurrent: header.assertCurrent,
    }),
  })));
  return {
    profileIdentity(profile: RuntimeMemberProfile): PreparedRuntimeProfileIdentity {
      const proof = proofs.find((row) => row.profile.memberId === profile.memberId &&
        row.profile.provider === profile.provider);
      assert.ok(proof, 'TEST must prepare the actual selected member recipe before capture');
      proof.identity.assertCurrent();
      return proof.identity;
    },
  };
}
