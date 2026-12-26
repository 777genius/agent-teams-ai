import { createHash } from 'node:crypto';

import { canonicalManagementValue } from './identity.js';
import { deriveSecretFingerprint, secretFingerprintKdfSchema } from './secretFingerprint.js';
import type { SecretFingerprint, SecretFingerprintKdf } from './secretFingerprint.js';

const directBytes = 4 * 1024 * 1024;
const chunkCodeUnits = 1024 * 1024;

/** Direct raw-material KDF, retaining the existing queue budget for large private profiles too. */
export async function deriveProtectedMaterialFingerprint(
  value: unknown,
  original: SecretFingerprintKdf,
  assertCurrent: () => void
): Promise<SecretFingerprint> {
  assertCurrent();
  const descriptor = secretFingerprintKdfSchema.parse(original);
  const canonical = canonicalManagementValue(value);
  assertCurrent();
  if (Buffer.byteLength(canonical) <= directBytes) {
    try {
      return await deriveSecretFingerprint(value, descriptor);
    } finally {
      assertCurrent();
    }
  }

  // Only strong derived values enter this fast combiner. The complete raw canonical input
  // enters scrypt in bounded pieces; it is never replaced by a fast raw-secret prehash.
  const count = Math.ceil(canonical.length / chunkCodeUnits);
  const combined = createHash('sha256');
  combined.update('agent-teams/chunked-secret-material/v1\0');
  combined.update(String(canonical.length) + ':' + String(count) + ':');
  const derived = new Map<string, string>();
  for (let index = 0; index < count; index++) {
    assertCurrent();
    const chunk = canonical.slice(index * chunkCodeUnits, (index + 1) * chunkCodeUnits);
    let fingerprint = derived.get(chunk);
    if (fingerprint === undefined) {
      try {
        fingerprint = (await deriveSecretFingerprint({
          domain: 'agent-teams/secret-material-chunk/v1',
          chunk,
        }, descriptor)).fingerprint;
      } finally {
        assertCurrent();
      }
      derived.set(chunk, fingerprint);
    }
    // Fixed-length outputs preserve order and boundaries. Repeated raw pieces may share
    // their derivation only within this one original operation and descriptor.
    combined.update(fingerprint);
  }
  assertCurrent();
  return { fingerprint: combined.digest('hex'), fingerprintKdf: descriptor };
}
