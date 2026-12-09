import { captureOpenCodeConfigurationSource, prepareOpenCodeConfigurationSource } from '../adapters/providers/OpenCodeConfigurationSource.js';
import { captureOpenCodeV2Configuration } from '../adapters/providers/OpenCodeV2CapturedConfiguration.js';
import {
  capturedOpenCodeV2KeysEqual,
  OpenCodeV2CredentialScope,
} from '../adapters/providers/OpenCodeV2CredentialScope.js';
import { PreparedOpenCodeV2Credential } from '../adapters/providers/PreparedOpenCodeV2Credential.js';
import { deriveProtectedMaterialFingerprint } from '../management/deriveProtectedMaterialFingerprint.js';
import { managementDigest, managementValuesEqual } from '../management/identity.js';
import { secretFingerprintKdfSchema } from '../management/secretFingerprint.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { normalizeBinding, runtimeDigest } from '../runtime/identity.js';
import { matchesRetainedOpenCodeInitialAccount } from '../adapters/providers/OpenCodeV2CredentialScope.js';
import type { ModelReadinessProbeScope } from '../management/commandRecords.js';
import type { InitialRuntimeModelAdmission } from './initialRuntimeModelAdmission.js';
import {
  runtimeProfileDigestFromMaterial,
  runtimeProfileMaterialRecipe,
} from './PreparedRuntimeRecipeTemplates.js';

import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { OpenCodeMemberProfile, RuntimeMemberProfile } from './runtimeProfile.js';
import type { TeamHostProfile } from './TeamHost.js';

function held(): never {
  throw new RuntimeOwnerError('hold');
}

/** Exact V2 aggregate input. Completed admissions are guarded by their parent owner, not recursively hashed. */
export function initialRuntimeProfileMaterial(profile: TeamHostProfile, teamId: string) {
  const team = profile.teams.find((row) => row.binding.teamId === teamId);
  if (!team || team.scope.teamId !== teamId || team.binding.backendId !== profile.owner.ownerId)
    held();
  return {
    domain: 'agent-teams/initial-runtime-profile/v2',
    owner: profile.owner,
    principalId: profile.principalId,
    team,
    members: profile.runtime?.members.filter((member) => member.teamId === teamId),
    providerTemplates: profile.runtime?.providerTemplates ?? null,
    management: profile.management ?? null,
  };
}

/** Each original initial preparation derives its aggregate once with its existing inline descriptor. */
export async function prepareInitialRuntimeProfileFingerprint(
  profile: TeamHostProfile,
  teamId: string,
  fingerprintKdf: SecretFingerprintKdf,
  assertOriginal: () => void,
  assertPreparationCurrent: () => void
): Promise<string> {
  const material = structuredClone(initialRuntimeProfileMaterial(profile, teamId));
  const descriptor = secretFingerprintKdfSchema.parse(fingerprintKdf);
  const check = () => {
    assertOriginal();
    assertPreparationCurrent();
    if (
      !managementValuesEqual(initialRuntimeProfileMaterial(profile, teamId), material) ||
      !managementValuesEqual(fingerprintKdf, descriptor)
    )
      held();
  };
  check();
  const result = await deriveProtectedMaterialFingerprint(material, descriptor, check);
  check();
  return result.fingerprint;
}

/** Initial private recipes share the material/label algorithm without inventing a Host Header proof. */
export async function prepareInitialRuntimeRecipeFingerprint(
  profile: RuntimeMemberProfile,
  owner: Pick<TeamHostProfile['owner'], 'ownerId' | 'profileId'>,
  fingerprintKdf: SecretFingerprintKdf,
  assertOriginal: () => void,
  assertPreparationCurrent: () => void
): Promise<string> {
  const original = structuredClone(profile),
    originalOwner = structuredClone(owner);
  const descriptor = secretFingerprintKdfSchema.parse(fingerprintKdf);
  const check = () => {
    assertOriginal();
    assertPreparationCurrent();
    if (
      !managementValuesEqual(profile, original) ||
      !managementValuesEqual(owner, originalOwner) ||
      !managementValuesEqual(fingerprintKdf, descriptor)
    )
      held();
  };
  check();
  const material = await deriveProtectedMaterialFingerprint(
    runtimeProfileMaterialRecipe(original, originalOwner),
    descriptor,
    check
  );
  check();
  return runtimeProfileDigestFromMaterial(original, descriptor, material.fingerprint);
}

/** Private initial provenance only; a descriptor or copied result grants no Runtime authority. */
export async function prepareInitialRuntimeSource(
  profile: OpenCodeMemberProfile,
  fingerprintKdf: SecretFingerprintKdf,
  assertOriginal: () => void,
  assertPreparationCurrent: () => void
) {
  const original = structuredClone(profile),
    descriptor = secretFingerprintKdfSchema.parse(fingerprintKdf);
  let lost = false;
  const owner = () => {
    try {
      if (lost) held();
      assertOriginal();
      if (
        !managementValuesEqual(profile, original) ||
        !managementValuesEqual(fingerprintKdf, descriptor)
      )
        held();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  const ownerCurrent = () => {
    try {
      owner();
      return true;
    } catch {
      return false;
    }
  };
  owner();
  assertPreparationCurrent();
  const source =
    original.nativeGeneration !== 'v2' || original.embedded?.configurationSource
      ? await prepareOpenCodeConfigurationSource(
          original,
          original.embedded?.configurationSource,
          ownerCurrent,
          () => { owner(); assertPreparationCurrent(); owner(); }
        )
      : undefined;
  const config = source?.read();
  const auth =
    original.nativeGeneration === 'v2'
      ? new OpenCodeV2CredentialScope(
          original,
          original.nativeOptions.providerId,
          ownerCurrent
        ).capture()
      : undefined;
  let configuration: ReturnType<typeof captureOpenCodeV2Configuration> | undefined;
  let preparedAuth: PreparedOpenCodeV2Credential | undefined,
    key: PreparedOpenCodeV2Credential | undefined;
  const assertCurrent = () => {
    try {
      owner();
      if (
        !(source?.isCurrent() ?? true) ||
        !(auth?.isCurrent() ?? true) ||
        !(configuration?.isCurrent() ?? true) ||
        !(key?.isCurrent() ?? true)
      )
        held();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  const check = () => {
    assertCurrent();
    assertPreparationCurrent();
  };
  check();
  if (auth) {
    try {
      preparedAuth = await PreparedOpenCodeV2Credential.fresh(auth, owner, descriptor);
    } finally {
      check();
    }
    configuration = captureOpenCodeV2Configuration(
      original,
      { providerId: original.nativeOptions.providerId, modelId: original.model },
      ownerCurrent,
      'model',
      source && config ? { source, config } : undefined,
      preparedAuth
    );
    check();
    if (!configuration.selectedFile) {
      const captured = configuration.key ?? auth;
      if (capturedOpenCodeV2KeysEqual(captured, auth)) {
        preparedAuth.assertMatches(captured);
        key = preparedAuth;
      } else {
        try {
          key = await PreparedOpenCodeV2Credential.fresh(captured, owner, descriptor);
        } finally {
          check();
        }
      }
    }
  }
  const sourceDigest = (
    await deriveProtectedMaterialFingerprint(
      {
        domain: 'agent-teams/initial-runtime-source/v2',
        nativeGeneration: original.nativeGeneration ?? 'v1',
        source: source?.reference ?? null,
        configuration: config ?? null,
        baseline: original.embedded?.providerConfiguration ?? null,
        environment: original.environment,
      },
      descriptor,
      check
    )
  ).fingerprint;
  check();
  const accountDigest = (
    await deriveProtectedMaterialFingerprint(
      {
        domain: 'agent-teams/initial-runtime-account/v2',
        binding: original.accountBinding,
        providerId: original.nativeOptions.providerId,
        home: original.environment.HOME,
        data: original.environment.XDG_DATA_HOME,
        key: key?.digest ?? null,
        deferred: configuration?.selectedFile?.descriptor ?? null,
      },
      descriptor,
      check
    )
  ).fingerprint;
  check();
  // The operation's cutoff/cancellation guard is deliberately not retained after issuance.
  return Object.freeze({ sourceDigest, accountDigest, assertCurrent });
}

export function capturedInitialRuntimeTeam(profile: TeamHostProfile, teamId: string) {
  const team = profile.teams.find((row) => row.binding.teamId === teamId);
  if (!team || team.scope.teamId !== teamId || team.binding.backendId !== profile.owner.ownerId)
    held();
  return team;
}
function profileDigest(profile: TeamHostProfile, teamId: string): string {
  return managementDigest({
    owner: profile.owner,
    principalId: profile.principalId,
    team: capturedInitialRuntimeTeam(profile, teamId),
    members: profile.runtime?.members.filter((member) => member.teamId === teamId),
    providerTemplates: profile.runtime?.providerTemplates ?? null,
    management: profile.management ?? null,
  });
}

/** Historical source comparison only; no legacy key digest or new credential proof escapes. */
export function captureLegacyInitialRuntimeSource(
  profile: OpenCodeMemberProfile,
  original: InitialRuntimeModelAdmission,
  assertOriginal: () => void
) {
  let lost = false;
  const check = () => {
    try {
      if (lost) held();
      assertOriginal();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  const ownerCurrent = () => {
    try {
      check();
      return true;
    } catch {
      return false;
    }
  };
  const source =
    profile.nativeGeneration !== 'v2' || profile.embedded?.configurationSource
      ? captureOpenCodeConfigurationSource(
          profile,
          profile.embedded?.configurationSource,
          ownerCurrent
        )
      : undefined;
  const target = original.targets.find((row) => row.memberId === profile.memberId);
  const assertCurrent = () => {
    try {
      check();
      if (
        original.sourceFingerprintKdf !== undefined ||
        !target ||
        !(source?.isCurrent() ?? true) ||
        target.sourceDigest !==
          (source?.digest ?? managementDigest(profile.embedded?.providerConfiguration ?? null)) ||
        !matchesRetainedOpenCodeInitialAccount({
          original,
          memberId: profile.memberId,
          profile,
          ...(source ? { source } : {}),
          assertOriginal: check,
        })
      )
        held();
      check();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  assertCurrent();
  return Object.freeze({ assertCurrent });
}

export function assertInitialParent(
  profile: TeamHostProfile,
  admission: InitialRuntimeModelAdmission,
  member: OpenCodeMemberProfile
): void {
  const team = capturedInitialRuntimeTeam(profile, admission.action.teamId);
  const target = admission.targets.find((row) => row.memberId === member.memberId);
  const originalMember = profile.runtime?.members.find(
    (row) => row.teamId === team.binding.teamId && row.memberId === member.memberId
  );
  const delivery = team.members.find((row) => row.memberId === member.memberId)?.delivery;
  if (
    !target ||
    !originalMember ||
    !delivery ||
    !managementValuesEqual(originalMember, member) ||
    admission.ownerDigest !== managementDigest(profile.owner) ||
    admission.principalId !== profile.principalId ||
    admission.teamDigest !== managementDigest(team) ||
    admission.teamBindingDigest !==
      runtimeDigest({
        backendId: team.binding.backendId,
        teamId: team.binding.teamId,
        teamName: team.binding.teamName,
      }) ||
    managementDigest(target.binding) !== managementDigest(normalizeBinding(delivery)) ||
    (admission.schemaVersion === 1 &&
      (admission.profileDigest !== profileDigest(profile, team.binding.teamId) ||
        target.recipeDigest !== managementDigest(member)))
  )
    held();
}

export function initialRuntimeModelReadinessScope(
  admission: InitialRuntimeModelAdmission,
  member: OpenCodeMemberProfile,
  cutoff: number,
  mechanismDigest: string
): ModelReadinessProbeScope {
  const target = admission.targets.find((row) => row.memberId === member.memberId);
  if (!target || target.source.kind !== 'native-local-readiness') held();
  return {
    schemaVersion: 1,
    kind: 'native',
    teamBindingDigest: admission.teamBindingDigest,
    actionDigest: managementDigest(admission.action),
    selectionDigest: managementDigest(target),
    sourceRevision: admission.captureDigest,
    rosterRevision: admission.teamDigest,
    mechanismDigest,
    workspace: member.cwd,
    cutoff,
    destinationKeys: [runtimeDigest({ launchId: target.binding.runId, memberId: target.memberId })],
  };
}
