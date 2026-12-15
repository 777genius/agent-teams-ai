import { ManagementCommandError, storedCredentialCommandSchema } from './commandRecords.js';
import type { StoredCredentialCommand } from './commandRecords.js';
import { managementValuesEqual } from './identity.js';
import { SecretFingerprintError, secretFingerprintsEqual } from './secretFingerprint.js';
import { deriveCapturedOpenCodeV2Credential, matchesRetainedOpenCodeV2LegacyAuth } from '../adapters/providers/OpenCodeV2CredentialScope.js';
import type { CapturedOpenCodeV2Key } from '../adapters/providers/OpenCodeV2CredentialScope.js';
import type { SecretFingerprint, SecretFingerprintKdf } from './secretFingerprint.js';

/** Version 2 binds the selected raw native source directly, under the original Host descriptor. */
export async function deriveOpenCodeV2AuthWitness(
  captured: CapturedOpenCodeV2Key,
  original: SecretFingerprintKdf,
  assertOriginal: () => void,
): Promise<SecretFingerprint> {
  try {
    return await deriveCapturedOpenCodeV2Credential(captured, original, assertOriginal);
  } catch (error) {
    if (error instanceof SecretFingerprintError)
      throw new ManagementCommandError(error.code === 'failed' ? 'held' : error.code);
    throw error;
  }
}

/** Readonly full-row comparison. Historical values never become a new prepared credential. */
export async function matchesOpenCodeV2AuthWitness(
  captured: CapturedOpenCodeV2Key,
  original: Readonly<StoredCredentialCommand>,
  assertOriginal: () => void,
): Promise<boolean> {
  assertOriginal();
  const parsed = storedCredentialCommandSchema.safeParse(original);
  if (!parsed.success) return false;
  const expected = parsed.data, progress = expected.openCodeV2;
  if (expected.kind !== 'credential.set' || expected.resourceHeld ||
      expected.finishedAtMs === undefined || progress?.phase !== 'probe-completed' ||
      !(expected.phase === 'completed' && progress.verification?.ok === true ||
        expected.phase === 'held' && expected.terminalRejection === true && progress.verification?.ok === false))
    return false;
  const check = () => {
    assertOriginal();
    if (!managementValuesEqual(original, expected)) throw new ManagementCommandError('held');
  };
  check();
  if (progress.authWitnessVersion === undefined) {
    if (expected.selectionFingerprintKdf !== undefined) return false;
    try { return await matchesRetainedOpenCodeV2LegacyAuth(captured, expected, check); }
    catch (error) {
      if (error instanceof SecretFingerprintError)
        throw new ManagementCommandError(error.code === 'failed' ? 'held' : error.code);
      throw error;
    } finally { check(); }
  }
  if (progress.authWitnessVersion !== 2 || progress.authDigest === undefined ||
      progress.authWitnessKdf === undefined) return false;
  const witness = await deriveOpenCodeV2AuthWitness(captured, progress.authWitnessKdf, check);
  check();
  return secretFingerprintsEqual(progress.authDigest, witness.fingerprint);
}
