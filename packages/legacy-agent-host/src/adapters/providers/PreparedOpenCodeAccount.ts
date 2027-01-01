import type { PreparedOpenCodeReadinessOrigin } from './PreparedOpenCodeReadinessOrigin.js';
import { z } from 'zod';

import { ManagementCommandError } from '../../management/commandRecords.js';
import { managementValuesEqual } from '../../management/identity.js';
import { withVerificationPass } from '../fs/verificationPass.js';
import { PreparedManagementTarget } from '../../management/PreparedManagementTarget.js';
import {
  deriveSecretFingerprint, secretFingerprintKdfSchema, secretFingerprintsEqual,
} from '../../management/secretFingerprint.js';
import { PreparedOpenCodeV2Credential } from './PreparedOpenCodeV2Credential.js';
import { PreparedOpenCodeV2EmbeddedCheckpoint } from './OpenCodeV2EmbeddedCheckpoint.js';
import type { CapturedOpenCodeV2Key } from './OpenCodeV2CredentialScope.js';
import { isCapturedV1ManagedFile } from './OpenCodeV2CredentialScope.js';
import { AcceptedOpenCodeV2FileKey } from './OpenCodeV2SelectedFileKey.js';
import type { captureOpenCodeV2Configuration } from './OpenCodeV2CapturedConfiguration.js';
import type { OpenCodeManagementProfile } from '../../management/profile.js';
import type { SecretFingerprint, SecretFingerprintKdf } from '../../management/secretFingerprint.js';

export interface CapturedOpenCodeAccount {
  readonly readinessOrigin?: PreparedOpenCodeReadinessOrigin;
  readonly selection: Readonly<{ providerId: string; modelId: string }>;
  readonly configuration?: ReturnType<typeof captureOpenCodeV2Configuration>;
  readonly configuredKey: unknown;
  readonly key?: CapturedOpenCodeV2Key;
  readonly authKey?: CapturedOpenCodeV2Key;
  readonly fileProof?: AcceptedOpenCodeV2FileKey;
  isCurrent(): boolean;
}
export interface PreparedOpenCodeAccountCredentials {
  readonly selected?: PreparedOpenCodeV2Credential;
  readonly auth?: PreparedOpenCodeV2Credential;
}
const retainedSchema = z.object({
  digest: z.string().regex(/^[a-f0-9]{64}$/u),
  fingerprintKdf: secretFingerprintKdfSchema,
}).strict();
function held(): never { throw new ManagementCommandError('held'); }

/** A private prepared account value; the command owner still authorizes every native allocation. */
export class PreparedOpenCodeAccount {
  readonly readinessOrigin: PreparedOpenCodeReadinessOrigin | undefined;
  readonly digest: string | undefined;
  readonly selection: Readonly<{ providerId: string; modelId: string }>;
  readonly configuration: ReturnType<typeof captureOpenCodeV2Configuration> | undefined;
  readonly configurationSource: ReturnType<typeof captureOpenCodeV2Configuration>['source'];
  readonly fingerprintKdf: Readonly<SecretFingerprintKdf>;
  readonly credential: PreparedOpenCodeV2Credential | undefined;
  readonly authCredential: PreparedOpenCodeV2Credential | undefined;
  readonly nativeCredentialScopeDigest: string | undefined;
  readonly #target: PreparedManagementTarget;
  readonly #source: CapturedOpenCodeAccount;
  readonly #configuredKey: string | null;
  readonly #configurationSnapshot: unknown;
  readonly #retainedCurrent: () => void;
  readonly #fileCheckpoint: PreparedOpenCodeV2EmbeddedCheckpoint | undefined;

  private constructor(profile: OpenCodeManagementProfile, source: CapturedOpenCodeAccount,
    target: PreparedManagementTarget, credentials: PreparedOpenCodeAccountCredentials,
    proof: SecretFingerprint | undefined, retainedCurrent: () => void,
    snapshot: { selection: CapturedOpenCodeAccount['selection']; configuration: unknown },
    fileCheckpoint?: PreparedOpenCodeV2EmbeddedCheckpoint) {
    if (!(target instanceof PreparedManagementTarget)) held();
    target.assertMatches(profile);
    this.#target = target;
    this.#source = { ...source };
    this.readinessOrigin = source.readinessOrigin;
    this.selection = Object.freeze({ ...snapshot.selection });
    this.#configuredKey = typeof source.configuredKey === 'string' ? source.configuredKey : null;
    this.configuration = source.configuration;
    this.configurationSource = source.configuration?.source;
    this.#configurationSnapshot = snapshot.configuration;
    this.#retainedCurrent = retainedCurrent;
    this.#fileCheckpoint = fileCheckpoint;
    this.credential = credentials.selected;
    this.authCredential = credentials.auth;
    this.digest = proof?.fingerprint;
    this.fingerprintKdf = Object.freeze({ ...(proof?.fingerprintKdf ?? target.fingerprintKdf) });
    this.nativeCredentialScopeDigest = profile.nativeGeneration === 'v2'
      ? source.fileProof?.scopeDigest ?? (source.key?.present ? credentials.selected?.digest : undefined)
      : undefined;
    this.assertMatches(profile, source);
    Object.freeze(this);
  }

  static fresh(profile: OpenCodeManagementProfile, source: CapturedOpenCodeAccount,
    target: PreparedManagementTarget, credentials: PreparedOpenCodeAccountCredentials,
    assertOperationOriginal: () => void): Promise<PreparedOpenCodeAccount> {
    return this.prepare(profile, source, target, credentials, assertOperationOriginal);
  }

  static retained(profile: OpenCodeManagementProfile, source: CapturedOpenCodeAccount,
    target: PreparedManagementTarget, credentials: PreparedOpenCodeAccountCredentials,
    original: unknown, assertOperationOriginal: () => void): Promise<PreparedOpenCodeAccount> {
    if (!(target instanceof PreparedManagementTarget)) return Promise.reject(new ManagementCommandError('held'));
    const parsed = retainedSchema.safeParse(original);
    if (!parsed.success) return Promise.reject(new ManagementCommandError('held'));
    const expected = parsed.data;
    if (!managementValuesEqual(expected.fingerprintKdf, target.fingerprintKdf))
      return Promise.reject(new ManagementCommandError('held'));
    const retainedCurrent = () => {
      const next = retainedSchema.safeParse(original);
      if (!next.success || !managementValuesEqual(next.data, expected)) held();
    };
    return this.prepare(profile, source, target, credentials, assertOperationOriginal,
      retainedCurrent, expected.digest);
  }

  private static async prepare(profile: OpenCodeManagementProfile, input: CapturedOpenCodeAccount,
    target: PreparedManagementTarget, originalCredentials: PreparedOpenCodeAccountCredentials,
    assertOperationOriginal: () => void, retainedCurrent: () => void = () => {},
    expectedDigest?: string, fileCheckpoint?: PreparedOpenCodeV2EmbeddedCheckpoint): Promise<PreparedOpenCodeAccount> {
    const source = { ...input }, credentials = Object.freeze({ ...originalCredentials });
    const configuredKey = typeof source.configuredKey === 'string' ? source.configuredKey : null;
    const snapshot = { selection: structuredClone(source.selection),
      configuration: structuredClone(source.configuration?.configuration ?? null) };
    const check = () => withVerificationPass(() => {
      assertOperationOriginal();
      retainedCurrent();
      if (!(target instanceof PreparedManagementTarget)) held();
      target.assertMatches(profile);
      if (!source.isCurrent() || source.key && source.fileProof ||
          !managementValuesEqual(source.selection, snapshot.selection) ||
          !managementValuesEqual(source.configuration?.configuration ?? null, snapshot.configuration)) held();
      const credential = credentials.selected, auth = credentials.auth;
      if (source.authKey) {
        if (!PreparedOpenCodeV2Credential.is(auth) || !managementValuesEqual(auth.fingerprintKdf, target.fingerprintKdf)) held();
        auth.assertMatches(source.authKey);
      } else if (auth) held();
      if (source.key) {
        if (!PreparedOpenCodeV2Credential.is(credential) || !managementValuesEqual(credential.fingerprintKdf, target.fingerprintKdf)) held();
        credential.assertMatches(source.key);
      } else if (credential) held();
      const fileSource = fileCheckpoint && source.fileProof
        ? fileCheckpoint.assertAccountFileCurrent(source.configuration?.selectedFile, source.fileProof)
        : source.configuration?.selectedFile;
      if (fileCheckpoint && !source.fileProof || source.fileProof && (!source.fileProof.filesCurrent() ||
          !fileSource || !AcceptedOpenCodeV2FileKey.matches(source.fileProof, fileSource))) held();
    });
    check();
    if (source.configuration?.selectedFile && !source.fileProof) {
      if (expectedDigest !== undefined || !credentials.auth) held();
      return new PreparedOpenCodeAccount(profile, source, target, credentials, undefined, retainedCurrent, snapshot);
    }
    let proof: SecretFingerprint;
    try {
      proof = await deriveSecretFingerprint({
        domain: 'agent-teams/opencode-account/v2',
        binding: profile.accountBinding,
        key: source.fileProof?.scopeDigest ?? credentials.selected?.digest ?? null,
        configuredKey,
      }, { ...target.fingerprintKdf });
    } finally { check(); }
    if (expectedDigest !== undefined && !secretFingerprintsEqual(proof.fingerprint, expectedDigest)) held();
    assertOperationOriginal();
    return new PreparedOpenCodeAccount(profile, source, target, credentials, proof, retainedCurrent, snapshot, fileCheckpoint);
  }

  /** Identity only: never inserts an auth/file read into the caller's policy/source bracket. */
  assertIdentity(): void {
    this.#retainedCurrent();
    this.#target.assertCurrent();
    if (this.#fileCheckpoint) {
      if (!this.#source.fileProof) held();
      this.#fileCheckpoint.assertAccountFileBinding(this.configuration?.selectedFile, this.#source.fileProof);
    }
    if (!managementValuesEqual(this.#source.selection, this.selection) ||
        !managementValuesEqual(this.configuration?.configuration ?? null, this.#configurationSnapshot)) held();
    if (this.authCredential) {
      if (!this.#source.authKey) held();
      this.authCredential.assertBinding(this.#source.authKey);
    } else if (this.#source.authKey) held();
    if (this.credential) {
      if (!this.#source.key) held();
      this.credential.assertBinding(this.#source.key);
    } else if (this.#source.key) held();
  }

  isCurrent(): boolean {
    return withVerificationPass(() => this.#isCurrent());
  }

  #isCurrent(): boolean {
    try {
      this.#retainedCurrent();
      this.#target.assertCurrent();
      this.assertCheckpointCurrent();
      return this.#source.isCurrent() && managementValuesEqual(this.#source.selection, this.selection) &&
        managementValuesEqual(this.configuration?.configuration ?? null, this.#configurationSnapshot) &&
        (this.credential?.isCurrent() ?? true) &&
        (this.authCredential?.isCurrent() ?? true) &&
        (this.#source.fileProof?.filesCurrent() ?? true);
    } catch { return false; }
  }

  /** A bound native child retains the same private configuration after a later Save. */
  runtimeCurrent(): boolean {
    try {
      this.#retainedCurrent();
      this.#target.assertCurrent();
      this.assertCheckpointCurrent();
      return managementValuesEqual(this.#source.selection, this.selection) &&
        (this.configuration?.isCurrent() ?? true) &&
        managementValuesEqual(this.configuration?.configuration ?? null, this.#configurationSnapshot) &&
        (this.credential?.isCurrent() ?? true) &&
        (this.authCredential?.isCurrent() ?? true) &&
        (this.#source.fileProof?.filesCurrent() ?? true);
    } catch { return false; }
  }

  private assertCheckpointCurrent(): void {
    if (!this.#fileCheckpoint) return;
    if (!this.#source.fileProof) held();
    this.#fileCheckpoint.assertAccountFileCurrent(this.configuration?.selectedFile, this.#source.fileProof);
  }

  assertCurrent(): void { if (!this.isCurrent()) held(); }

  hasAccount(): this is this & { readonly digest: string } { return this.digest !== undefined; }

  /** Only an actual accepted native file witness can finish the deferred account value. */
  async withFileKey(profile: OpenCodeManagementProfile, proof: AcceptedOpenCodeV2FileKey,
    assertOperationOriginal: () => void,
    checkpoint?: PreparedOpenCodeV2EmbeddedCheckpoint): Promise<PreparedOpenCodeAccount> {
    if (checkpoint !== undefined && !PreparedOpenCodeV2EmbeddedCheckpoint.is(checkpoint) ||
        this.#fileCheckpoint && checkpoint && this.#fileCheckpoint !== checkpoint) held();
    const original = checkpoint ?? this.#fileCheckpoint;
    const check = () => {
      assertOperationOriginal();
      this.assertCurrent();
      if (original) original.assertAccountFileCurrent(this.configuration?.selectedFile, proof);
    };
    check();
    const fileSource = original
      ? original.assertAccountFileBinding(this.configuration?.selectedFile, proof) : this.configuration?.selectedFile;
    if (!fileSource || this.credential || !AcceptedOpenCodeV2FileKey.matches(proof, fileSource) ||
        !proof.filesCurrent()) held();
    if (original) {
      await original.rereadAccountFileOriginal(this.configuration?.selectedFile, proof);
      check();
    }
    const source = { ...this.#source, fileProof: proof };
    const prepared = await PreparedOpenCodeAccount.prepare(profile, source, this.#target,
      { ...(this.authCredential ? { auth: this.authCredential } : {}) },
      check, this.#retainedCurrent, undefined, original);
    check();
    if (original) {
      await original.rereadAccountFileOriginal(this.configuration?.selectedFile, proof);
      check();
    }
    prepared.assertCurrent();
    return prepared;
  }

  assertConfiguredKey(value: unknown): void {
    this.assertCurrent();
    if ((typeof value === 'string' ? value : null) !== this.#configuredKey) held();
  }

  /** Qualify a file reference through the original private V1 selected-key capture. */
  assertManagedV1FileReference(reference: string): void {
    this.assertConfiguredKey(reference);
    if (!this.#source.key || !this.credential || !isCapturedV1ManagedFile(this.#source.key, reference)) held();
    this.credential.assertMatches(this.#source.key);
    this.assertCurrent();
  }

  assertTarget(target: PreparedManagementTarget): void {
    if (!(target instanceof PreparedManagementTarget)) held();
    target.assertCurrent();
    this.assertCurrent();
    if (!managementValuesEqual(target.target, this.#target.target)) held();
  }

  assertSelection(selection: Readonly<{ providerId: string; modelId: string }>): void {
    this.assertCurrent();
    if (!managementValuesEqual(selection, this.selection)) held();
  }

  assertMatches(profile: Readonly<OpenCodeManagementProfile>, source: CapturedOpenCodeAccount): void {
    withVerificationPass(() => {
      if (!this.isCurrent() || !source.isCurrent()) held();
      this.assertCapturedIdentity(profile, source);
    });
  }

  /** Join a just-observed raw capture without making a second source observation. */
  assertCapturedIdentity(profile: Readonly<OpenCodeManagementProfile>, source: CapturedOpenCodeAccount): void {
    this.assertIdentity();
    this.#target.assertMatches(profile);
    if (
        !managementValuesEqual(source.selection, this.selection) ||
        (typeof source.configuredKey === 'string' ? source.configuredKey : null) !== this.#configuredKey ||
        source.fileProof?.scopeDigest !== this.#source.fileProof?.scopeDigest ||
        !managementValuesEqual(source.configuration?.configuration ?? null, this.#configurationSnapshot)) held();
    if (this.authCredential) {
      if (!source.authKey) held();
      this.authCredential.assertBinding(source.authKey);
    } else if (source.authKey) held();
    if (this.credential) {
      if (!source.key) held();
      this.credential.assertBinding(source.key);
    } else if (source.key) held();
  }
}
