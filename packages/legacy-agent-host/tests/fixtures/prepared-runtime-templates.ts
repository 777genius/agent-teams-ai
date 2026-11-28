import { PreparedRuntimeRecipeTemplates } from '../../dist/composition/PreparedRuntimeRecipeTemplates.js';
import { managementValuesEqual } from '../../dist/management/identity.js';
import { TeamLaunchError } from '../../dist/team-launch/contracts.js';
import type { CapturedHostFingerprintIdentity } from '../../dist/adapters/profile/FileHostFingerprintIdentity.js';
import type { TeamHostProfile } from '../../dist/composition/TeamHost.js';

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
