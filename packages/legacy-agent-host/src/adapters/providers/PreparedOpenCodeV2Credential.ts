import { z } from 'zod';

import { ManagementCommandError } from '../../management/commandRecords.js';
import { managementValuesEqual } from '../../management/identity.js';
import { withVerificationPass } from '../fs/verificationPass.js';
import { secretFingerprintKdfSchema, secretFingerprintsEqual } from '../../management/secretFingerprint.js';
import { capturedOpenCodeV2KeysEqual, deriveCapturedOpenCodeV2Credential } from './OpenCodeV2CredentialScope.js';
import type { CapturedOpenCodeV2Key } from './OpenCodeV2CredentialScope.js';
import type { SecretFingerprint, SecretFingerprintKdf } from '../../management/secretFingerprint.js';

const witnessSchema = z.object({
  digest: z.string().regex(/^[a-f0-9]{64}$/u),
  fingerprintKdf: secretFingerprintKdfSchema,
}).strict();
const held = (): never => { throw new ManagementCommandError('held'); };

/** One original raw capture and direct KDF; neither a native credential nor an allocation grant. */
export class PreparedOpenCodeV2Credential {
  readonly digest: string;
  readonly present: boolean;
  readonly fingerprintKdf: Readonly<SecretFingerprintKdf>;
  readonly #capture: CapturedOpenCodeV2Key;
  readonly #assertOriginal: () => void;
  #lost = false;

  private constructor(capture: CapturedOpenCodeV2Key, proof: SecretFingerprint, assertOriginal: () => void) {
    assertOriginal();
    if (!capturedOpenCodeV2KeysEqual(capture, capture)) held();
    capture.readKey();
    this.#capture = capture;
    this.present = capture.present;
    this.#assertOriginal = assertOriginal;
    this.digest = proof.fingerprint;
    this.fingerprintKdf = Object.freeze({ ...proof.fingerprintKdf });
    Object.freeze(this);
  }

  static is(value: unknown): value is PreparedOpenCodeV2Credential {
    return value instanceof PreparedOpenCodeV2Credential && #capture in value;
  }

  static async fresh(capture: CapturedOpenCodeV2Key,
    assertOriginal: () => void, fingerprintKdf?: SecretFingerprintKdf): Promise<PreparedOpenCodeV2Credential> {
    const proof = await deriveCapturedOpenCodeV2Credential(capture, fingerprintKdf, assertOriginal);
    return new PreparedOpenCodeV2Credential(capture, proof, assertOriginal);
  }

  static async retained(capture: CapturedOpenCodeV2Key, original: unknown,
    assertOriginal: () => void): Promise<PreparedOpenCodeV2Credential> {
    const parsed = witnessSchema.safeParse(original);
    if (!parsed.success) return held();
    const expected = parsed.data;
    const check = () => {
      assertOriginal();
      const current = witnessSchema.safeParse(original);
      if (!current.success || !managementValuesEqual(current.data, expected)) held();
    };
    const proof = await deriveCapturedOpenCodeV2Credential(capture, expected.fingerprintKdf, check);
    if (!secretFingerprintsEqual(proof.fingerprint, expected.digest)) return held();
    return new PreparedOpenCodeV2Credential(capture, proof, check);
  }

  isCurrent(): boolean {
    return withVerificationPass(() => this.#isCurrent());
  }

  #isCurrent(): boolean {
    if (this.#lost) return false;
    try {
      this.assertOriginal();
      // The nominal read checks its bound owner and original raw source before returning.
      this.#capture.readKey();
      return true;
    } catch { this.#lost = true; return false; }
  }

  readKey(): string | undefined {
    if (!this.isCurrent()) return held();
    try { return this.#capture.readKey(); }
    catch (error) { this.#lost = true; throw error; }
  }

  private assertOriginal(): void {
    if (this.#lost) held();
    try { this.#assertOriginal(); }
    catch (error) { this.#lost = true; throw error; }
  }

  /** Nominal material/original metadata only; the caller owns its existing raw freshness bracket. */
  assertBinding(capture: CapturedOpenCodeV2Key): void {
    this.assertOriginal();
    if (!capturedOpenCodeV2KeysEqual(this.#capture, capture)) held();
  }

  assertMatches(capture: CapturedOpenCodeV2Key): void {
    withVerificationPass(() => {
      if (!this.isCurrent() || !capturedOpenCodeV2KeysEqual(this.#capture, capture))
        return held();
      capture.readKey();
      if (!this.isCurrent()) return held();
    });
  }
}
