import { ManagementCommandError } from '../../management/commandRecords.js';
import { managementValuesEqual } from '../../management/identity.js';
import { capturedOpenCodeV2KeysEqual, RetainedOpenCodeProbeOriginal } from './OpenCodeV2CredentialScope.js';
import { PreparedOpenCodeV2Credential } from './PreparedOpenCodeV2Credential.js';
import type { StoredModelProbe } from '../../management/commandRecords.js';
import type { OpenCodeManagementProfile } from '../../management/profile.js';
import type { CapturedOpenCodeAccount } from './PreparedOpenCodeAccount.js';

function held(): never { throw new ManagementCommandError('held'); }

/** Readonly compatibility evidence. Fresh native owners accept PreparedOpenCodeAccount instead. */
export class RetainedOpenCodeAccount {
  readonly readinessOrigin = undefined;
  readonly digest: string;
  readonly nativeCredentialScopeDigest: string | undefined;
  readonly authCredential = undefined;
  readonly configurationSource: NonNullable<CapturedOpenCodeAccount['configuration']>['source'];
  readonly #origin: RetainedOpenCodeProbeOriginal;
  readonly #original: Readonly<StoredModelProbe>;
  readonly #profile: OpenCodeManagementProfile;
  readonly #source: CapturedOpenCodeAccount;
  readonly #selection: CapturedOpenCodeAccount['selection'];
  readonly #configuration: unknown;
  readonly #configuredKey: string | null;

  private constructor(profile: OpenCodeManagementProfile, original: Readonly<StoredModelProbe>,
    source: CapturedOpenCodeAccount, origin: RetainedOpenCodeProbeOriginal) {
    this.#origin = origin;
    this.#original = structuredClone(original);
    this.#profile = structuredClone(profile);
    this.#source = { ...source };
    this.configurationSource = source.configuration?.source;
    this.#selection = structuredClone(source.selection);
    this.#configuration = structuredClone(source.configuration?.configuration ?? null);
    this.#configuredKey = typeof source.configuredKey === 'string' ? source.configuredKey : null;
    this.digest = origin.accountDigest(source);
    // A historical ordinary key digest is never returned as a new credential handoff.
    this.nativeCredentialScopeDigest = source.fileProof?.scopeDigest;
    this.assertIdentity();
    Object.freeze(this);
  }

  static capture(profile: OpenCodeManagementProfile, original: Readonly<StoredModelProbe>,
    source: CapturedOpenCodeAccount, origin: RetainedOpenCodeProbeOriginal): RetainedOpenCodeAccount {
    if (!RetainedOpenCodeProbeOriginal.is(origin)) held();
    origin.assertCurrent();
    origin.assertIdentity(profile, original);
    if (!source.isCurrent()) held();
    const result = new RetainedOpenCodeAccount(profile, original, source, origin);
    result.assertCurrent();
    return result;
  }

  originalSource(profile: OpenCodeManagementProfile, original: Readonly<StoredModelProbe>): RetainedOpenCodeProbeOriginal {
    this.assertIdentity();
    this.#origin.assertIdentity(profile, original);
    return this.#origin;
  }

  /** Pure identity joins preserve the existing synchronous policy/source observation order. */
  assertIdentity(): void {
    this.#origin.assertIdentity(this.#profile, this.#original);
    if (!managementValuesEqual(this.#source.selection, this.#selection) ||
        !managementValuesEqual(this.#source.configuration?.configuration ?? null, this.#configuration) ||
        (typeof this.#source.configuredKey === 'string' ? this.#source.configuredKey : null) !== this.#configuredKey)
      held();
  }

  assertCapturedIdentity(profile: OpenCodeManagementProfile, source: CapturedOpenCodeAccount): void {
    this.assertIdentity();
    this.#origin.assertIdentity(profile, this.#original);
    if (!managementValuesEqual(source.selection, this.#selection) ||
        !managementValuesEqual(source.configuration?.configuration ?? null, this.#configuration) ||
        (typeof source.configuredKey === 'string' ? source.configuredKey : null) !== this.#configuredKey ||
        source.fileProof?.scopeDigest !== this.#source.fileProof?.scopeDigest ||
        source.fileProof?.encoded !== this.#source.fileProof?.encoded ||
        Boolean(source.key) !== Boolean(this.#source.key) ||
        source.key && !capturedOpenCodeV2KeysEqual(source.key, this.#source.key) ||
        source.authKey !== undefined) held();
  }

  assertCurrent(): void {
    this.#origin.assertCurrent();
    this.assertIdentity();
    if (!this.#source.isCurrent()) held();
    this.#origin.assertCurrent();
  }

  hasAccount(): true { return true; }

  needsPreparedCredential(): boolean {
    return this.#profile.nativeGeneration === 'v2' && this.#source.key !== undefined;
  }

  /** Existing native handoff compares the SAME freshly prepared credential to this original raw key. */
  assertPreparedCredential(credential: PreparedOpenCodeV2Credential | undefined): void {
    this.assertCurrent();
    if (!this.#source.key || !PreparedOpenCodeV2Credential.is(credential)) held();
    credential.assertMatches(this.#source.key);
    this.assertCurrent();
  }
}
