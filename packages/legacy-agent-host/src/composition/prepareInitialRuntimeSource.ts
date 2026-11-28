import { captureOpenCodeConfigurationSource } from '../adapters/providers/OpenCodeConfigurationSource.js';
import { captureOpenCodeV2Configuration } from '../adapters/providers/OpenCodeV2CapturedConfiguration.js';
import { capturedOpenCodeV2KeysEqual, OpenCodeV2CredentialScope } from '../adapters/providers/OpenCodeV2CredentialScope.js';
import { PreparedOpenCodeV2Credential } from '../adapters/providers/PreparedOpenCodeV2Credential.js';
import { deriveProtectedMaterialFingerprint } from '../management/deriveProtectedMaterialFingerprint.js';
import { managementValuesEqual } from '../management/identity.js';
import { secretFingerprintKdfSchema } from '../management/secretFingerprint.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';

import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { OpenCodeMemberProfile } from './runtimeProfile.js';

const held = (): never => { throw new RuntimeOwnerError('hold'); };

/** Private initial provenance only; a descriptor or copied result grants no Runtime authority. */
export async function prepareInitialRuntimeSource(
  profile: OpenCodeMemberProfile,
  fingerprintKdf: SecretFingerprintKdf,
  assertOriginal: () => void,
  assertPreparationCurrent: () => void
) {
  const original = structuredClone(profile), descriptor = secretFingerprintKdfSchema.parse(fingerprintKdf);
  let lost = false;
  const owner = () => {
    try {
      if (lost) held();
      assertOriginal();
      if (!managementValuesEqual(profile, original) || !managementValuesEqual(fingerprintKdf, descriptor)) held();
    } catch (error) { lost = true; throw error; }
  };
  const ownerCurrent = () => { try { owner(); return true; } catch { return false; } };
  owner();
  assertPreparationCurrent();
  const source = original.nativeGeneration !== 'v2' || original.embedded?.configurationSource
    ? captureOpenCodeConfigurationSource(original, original.embedded?.configurationSource, ownerCurrent) : undefined;
  const config = source?.read();
  const auth = original.nativeGeneration === 'v2'
    ? new OpenCodeV2CredentialScope(original, original.nativeOptions.providerId, ownerCurrent).capture() : undefined;
  let configuration: ReturnType<typeof captureOpenCodeV2Configuration> | undefined;
  let preparedAuth: PreparedOpenCodeV2Credential | undefined, key: PreparedOpenCodeV2Credential | undefined;
  const assertCurrent = () => {
    try {
      owner();
      if (!(source?.isCurrent() ?? true) || !(auth?.isCurrent() ?? true) ||
          !(configuration?.isCurrent() ?? true) || !(key?.isCurrent() ?? true)) held();
    } catch (error) { lost = true; throw error; }
  };
  const check = () => { assertCurrent(); assertPreparationCurrent(); };
  check();
  if (auth) {
    try { preparedAuth = await PreparedOpenCodeV2Credential.fresh(auth, owner, descriptor); }
    finally { check(); }
    configuration = captureOpenCodeV2Configuration(original,
      { providerId: original.nativeOptions.providerId, modelId: original.model }, ownerCurrent, 'model',
      source && config ? { source, config } : undefined, preparedAuth);
    check();
    if (!configuration.selectedFile) {
      const captured = configuration.key ?? auth;
      if (capturedOpenCodeV2KeysEqual(captured, auth)) {
        preparedAuth.assertMatches(captured);
        key = preparedAuth;
      } else {
        try { key = await PreparedOpenCodeV2Credential.fresh(captured, owner, descriptor); }
        finally { check(); }
      }
    }
  }
  const sourceDigest = (await deriveProtectedMaterialFingerprint({
    domain: 'agent-teams/initial-runtime-source/v2',
    nativeGeneration: original.nativeGeneration ?? 'v1',
    source: source?.reference ?? null, configuration: config ?? null,
    baseline: original.embedded?.providerConfiguration ?? null, environment: original.environment,
  }, descriptor, check)).fingerprint;
  check();
  const accountDigest = (await deriveProtectedMaterialFingerprint({
    domain: 'agent-teams/initial-runtime-account/v2',
    binding: original.accountBinding, providerId: original.nativeOptions.providerId,
    home: original.environment.HOME, data: original.environment.XDG_DATA_HOME,
    key: key?.digest ?? null, deferred: configuration?.selectedFile?.descriptor ?? null,
  }, descriptor, check)).fingerprint;
  check();
  // The operation's cutoff/cancellation guard is deliberately not retained after issuance.
  return Object.freeze({ sourceDigest, accountDigest, assertCurrent });
}
