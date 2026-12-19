import { isDeepStrictEqual, types as nodeUtilTypes } from 'node:util';
import { readOpenCodeV2CheckpointSessionId } from '@agent-teams/provider-implementations/opencode';

import { managementValuesEqual } from '../../management/identity.js';
import { secretFingerprintKdfSchema } from '../../management/secretFingerprint.js';
import { PreparedOpenCodeV2Credential } from './PreparedOpenCodeV2Credential.js';
import { PreparedOpenCodeAccount } from './PreparedOpenCodeAccount.js';
import { AcceptedOpenCodeV2FileKey, DeferredOpenCodeV2FileKey } from './OpenCodeV2SelectedFileKey.js';
import { PreparedOpenCodeV2MemberBinding } from './PreparedOpenCodeV2MemberBinding.js';
import type { OpenCodeV2SelectionBinding } from './PreparedOpenCodeV2MemberBinding.js';
import type { SecretFingerprintKdf } from '../../management/secretFingerprint.js';
import type { MemberProvider, MemberProviderContext } from './MemberProvider.js';

type CheckpointResult = ReturnType<NonNullable<MemberProvider['checkpointBeforeClose']>>;
export type FileKeyOriginal = AcceptedOpenCodeV2FileKey | Readonly<{ kind: 'legacy-checkpoint' }>;
type CredentialWitness = Readonly<{ digest: string; fingerprintKdf: Readonly<SecretFingerprintKdf> }>;
function unavailable(): never { throw new Error('OpenCode V2 embedded session unavailable'); }

function nativeCheckpoint(value: unknown) {
  const nativeSessionId = readOpenCodeV2CheckpointSessionId(value);
  const compatibility: unknown = Object.getOwnPropertyDescriptor(value, 'compatibility')?.value;
  if (typeof compatibility !== 'string') return unavailable();
  return { version: 1 as const, engine: 'opencode-v2' as const, nativeSessionId, compatibility };
}

function fieldsOf(value: unknown): Record<string, PropertyDescriptor> {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || nodeUtilTypes.isProxy(value))
    return unavailable();
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return unavailable();
  if (Reflect.ownKeys(value).some(key => typeof key !== 'string')) return unavailable();
  return Object.getOwnPropertyDescriptors(value);
}

function exactFields(fields: Record<string, PropertyDescriptor>, names: readonly string[]): void {
  if (Object.keys(fields).length !== names.length ||
      names.some(name => !fields[name]?.enumerable || !Object.hasOwn(fields[name]!, 'value')))
    unavailable();
}

export interface ParsedOpenCodeV2EmbeddedCheckpoint {
  readonly kind: 'legacy' | 'file' | 'credential';
  readonly checkpoint: ReturnType<typeof nativeCheckpoint>;
  readonly nativeFileKeyWitness?: string;
  readonly fileIdentityVersion?: 1 | 2;
  readonly credential?: CredentialWitness;
  readonly selectionBinding?: OpenCodeV2SelectionBinding;
}

function selectionBinding(value: unknown): OpenCodeV2SelectionBinding {
  const fields = fieldsOf(value);
  exactFields(fields, ['version', 'fingerprint', 'fingerprintKdf']);
  const fingerprint: unknown = fields.fingerprint?.value;
  if (fields.version?.value !== 1 || typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/u.test(fingerprint))
    return unavailable();
  const kdf = fieldsOf(fields.fingerprintKdf?.value);
  exactFields(kdf, ['version', 'salt']);
  const parsed = secretFingerprintKdfSchema.safeParse({ version: kdf.version?.value, salt: kdf.salt?.value });
  if (!parsed.success) return unavailable();
  return Object.freeze({ version: 1, fingerprint, fingerprintKdf: Object.freeze(parsed.data) });
}

/** Readonly parsing includes historical values. It never grants a new native allocation. */
export function readOpenCodeV2EmbeddedCheckpoint(value: unknown): ParsedOpenCodeV2EmbeddedCheckpoint {
  const fields = fieldsOf(value);
  if (!Object.hasOwn(fields, 'kind')) return { kind: 'legacy', checkpoint: nativeCheckpoint(value) };
  const marked = Object.hasOwn(fields, 'selectionBinding');
  if (marked && (!fields.selectionBinding?.enumerable || !Object.hasOwn(fields.selectionBinding, 'value')))
    return unavailable();
  const marker = marked ? { selectionBinding: selectionBinding(fields.selectionBinding!.value) } : {};
  if (fields.kind?.value === 'opencode-v2-file-checkpoint') {
    exactFields(fields, ['kind', 'version', 'checkpoint', 'nativeFileKeyWitness', ...(marked ? ['selectionBinding'] : [])]);
    const nativeFileKeyWitness: unknown = fields.nativeFileKeyWitness?.value;
    const version = fields.version?.value;
    if (version !== 1 && version !== 2 || typeof nativeFileKeyWitness !== 'string' || marked && version === 1)
      return unavailable();
    return { kind: 'file', checkpoint: nativeCheckpoint(fields.checkpoint?.value), nativeFileKeyWitness,
      fileIdentityVersion: version, ...marker };
  }
  exactFields(fields, ['kind', 'version', 'checkpoint', 'credential', ...(marked ? ['selectionBinding'] : [])]);
  if (fields.kind?.value !== 'opencode-v2-credential-checkpoint' || fields.version?.value !== 1)
    return unavailable();
  const credential = fieldsOf(fields.credential?.value);
  exactFields(credential, ['digest', 'fingerprintKdf']);
  const digest: unknown = credential.digest?.value;
  if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/u.test(digest)) return unavailable();
  const kdf = fieldsOf(credential.fingerprintKdf?.value);
  exactFields(kdf, ['version', 'salt']);
  const parsed = secretFingerprintKdfSchema.safeParse({ version: kdf.version?.value, salt: kdf.salt?.value });
  if (!parsed.success) return unavailable();
  return { kind: 'credential', checkpoint: nativeCheckpoint(fields.checkpoint?.value),
    credential: Object.freeze({ digest, fingerprintKdf: Object.freeze(parsed.data) }), ...marker };
}

/** Same original evidence for live and already-sealed closing capture; no new derivation. */
export function captureOpenCodeV2EmbeddedCheckpoint(options: {
  result: CheckpointResult;
  source?: DeferredOpenCodeV2FileKey;
  proof?: AcceptedOpenCodeV2FileKey;
  credential?: PreparedOpenCodeV2Credential;
  nativeSessionId?: string;
  scopeDigest?: string;
  binding?: PreparedOpenCodeV2MemberBinding;
}): CheckpointResult {
  const { result, source, proof, credential } = options;
  if (!result.ok) return result;
  try {
    if (!PreparedOpenCodeV2MemberBinding.is(options.binding)) return { ok: false, code: 'unavailable' };
    const originalBinding = options.binding.checkpointMarker();
    const marker = originalBinding ? { selectionBinding: originalBinding } : {};
    const checkpoint = nativeCheckpoint(result.value);
    if (checkpoint.nativeSessionId !== options.nativeSessionId) return { ok: false, code: 'unavailable' };
    if (!source) {
      if (!PreparedOpenCodeV2Credential.is(credential) || proof ||
          (credential.present ? credential.digest : undefined) !== options.scopeDigest)
        return { ok: false, code: 'unavailable' };
      return { ...result, value: { kind: 'opencode-v2-credential-checkpoint', version: 1, checkpoint,
        credential: { digest: credential.digest, fingerprintKdf: { ...credential.fingerprintKdf } }, ...marker } };
    }
    if (credential || !proof || !AcceptedOpenCodeV2FileKey.matches(proof, source) ||
        proof.scopeDigest !== options.scopeDigest) return { ok: false, code: 'unavailable' };
    if (proof.originalPolicy().kind === 'legacy')
      return originalBinding ? { ok: false, code: 'unavailable' } : result;
    if (originalBinding && DeferredOpenCodeV2FileKey.isLegacyRestore(source))
      return { ok: false, code: 'unavailable' };
    return { ...result, value: { kind: 'opencode-v2-file-checkpoint',
      version: DeferredOpenCodeV2FileKey.isLegacyRestore(source) ? 1 : 2, checkpoint,
      nativeFileKeyWitness: proof.encoded, ...marker } };
  } catch { return { ok: false, code: 'unavailable' }; }
}

interface PrepareCheckpointOptions {
  request: MemberProviderContext['request'];
  readCheckpoint: MemberProviderContext['readCheckpoint'];
  source?: DeferredOpenCodeV2FileKey;
  credential?: PreparedOpenCodeV2Credential;
  /** Lifetime authority only. The reader must retain its full original across any prior KDF. */
  assertCurrent(): void;
  /** Original operation/deadline during preclaim preparation, never stored in the returned capability. */
  assertPreparationCurrent?(): void;
}

/** One preclaim original. Adapter open may use it, but cannot reconstruct or upgrade it. */
export class PreparedOpenCodeV2EmbeddedCheckpoint {
  readonly nativeSessionId: string;
  readonly readCheckpoint: MemberProviderContext['readCheckpoint'];
  readonly fileKeyOriginal: FileKeyOriginal | undefined;
  readonly selectedFile: DeferredOpenCodeV2FileKey | undefined;
  readonly selectionBinding: OpenCodeV2SelectionBinding | undefined;
  readonly #source: DeferredOpenCodeV2FileKey | undefined;
  readonly #request: MemberProviderContext['request'];
  readonly #credential: PreparedOpenCodeV2Credential | undefined;
  readonly #current: () => void;

  private constructor(request: MemberProviderContext['request'], nativeSessionId: string,
    read: MemberProviderContext['readCheckpoint'], proof: FileKeyOriginal | undefined,
    credential: PreparedOpenCodeV2Credential | undefined, source: DeferredOpenCodeV2FileKey | undefined,
    selectedFile: DeferredOpenCodeV2FileKey | undefined, current: () => void,
    binding: OpenCodeV2SelectionBinding | undefined) {
    current();
    this.#request = structuredClone(request);
    this.nativeSessionId = nativeSessionId;
    this.readCheckpoint = read;
    this.fileKeyOriginal = proof;
    this.#source = source;
    this.selectedFile = selectedFile;
    this.selectionBinding = binding;
    this.#credential = credential;
    this.#current = current;
    Object.freeze(this);
  }

  static is(value: unknown): value is PreparedOpenCodeV2EmbeddedCheckpoint {
    return value instanceof PreparedOpenCodeV2EmbeddedCheckpoint && #request in value;
  }

  static async prepare(options: PrepareCheckpointOptions): Promise<PreparedOpenCodeV2EmbeddedCheckpoint> {
    const originalRequest = options.request, request = structuredClone(originalRequest), reference = request.checkpointRef;
    if (!reference) return unavailable();
    const { readCheckpoint, source, credential, assertCurrent, assertPreparationCurrent } = options;
    let proof: AcceptedOpenCodeV2FileKey | undefined;
    let selectedFile = source;
    const current = () => {
      assertCurrent();
      if (!isDeepStrictEqual(originalRequest, request) || proof && !proof.filesCurrent() ||
          credential && (!PreparedOpenCodeV2Credential.is(credential) || !credential.isCurrent())) unavailable();
    };
    const preparationCurrent = () => { current(); assertPreparationCurrent?.(); };
    const readOriginal = async (ref: string, input: MemberProviderContext['request']) => {
      current();
      if (ref !== reference || !isDeepStrictEqual(input, request)) return unavailable();
      const value = await readCheckpoint(ref, input);
      current();
      if (!isDeepStrictEqual(input, request)) return unavailable();
      return value;
    };
    preparationCurrent();
    const original = await readOriginal(reference, originalRequest);
    preparationCurrent();
    const parsed = readOpenCodeV2EmbeddedCheckpoint(original), snapshot = structuredClone(original);
    if (parsed.kind === 'legacy') {
      if (!source || credential) return unavailable();
      selectedFile = DeferredOpenCodeV2FileKey.forRetainedCheckpoint(source, current);
    } else if (parsed.kind === 'credential') {
      if (source || !PreparedOpenCodeV2Credential.is(credential) || !parsed.credential ||
          !managementValuesEqual(parsed.credential, { digest: credential.digest,
            fingerprintKdf: credential.fingerprintKdf })) return unavailable();
    } else {
      if (!source || credential || parsed.nativeFileKeyWitness === undefined) return unavailable();
      selectedFile = parsed.fileIdentityVersion === 1
        ? DeferredOpenCodeV2FileKey.forRetainedCheckpoint(source, current) : source;
      proof = await AcceptedOpenCodeV2FileKey.retained(selectedFile, parsed.nativeFileKeyWitness, preparationCurrent);
      preparationCurrent();
      if (proof.originalPolicy().kind !== 'protected' || !AcceptedOpenCodeV2FileKey.matches(proof, selectedFile))
        return unavailable();
    }
    const read: MemberProviderContext['readCheckpoint'] = async (ref, input) => {
      const value = await readOriginal(ref, input);
      readOpenCodeV2EmbeddedCheckpoint(value);
      if (!isDeepStrictEqual(value, snapshot)) return unavailable();
      return { ...parsed.checkpoint };
    };
    await read(reference, originalRequest);
    preparationCurrent();
    const fileKeyOriginal = proof ?? (parsed.kind === 'legacy'
      ? Object.freeze({ kind: 'legacy-checkpoint' as const }) : undefined);
    const prepared = new PreparedOpenCodeV2EmbeddedCheckpoint(request, parsed.checkpoint.nativeSessionId,
      read, fileKeyOriginal, credential, source, selectedFile, current, parsed.selectionBinding);
    preparationCurrent();
    return prepared;
  }


  /** Pure nominal join: the original account configuration is never replaced by a legacy transport. */
  assertAccountFileBinding(source: DeferredOpenCodeV2FileKey | undefined,
    proof: AcceptedOpenCodeV2FileKey): DeferredOpenCodeV2FileKey {
    if (!source || source !== this.#source || this.#credential || proof !== this.fileKeyOriginal ||
        !this.selectedFile || !AcceptedOpenCodeV2FileKey.matches(proof, this.selectedFile)) unavailable();
    return this.selectedFile;
  }

  assertAccountFileCurrent(source: DeferredOpenCodeV2FileKey | undefined,
    proof: AcceptedOpenCodeV2FileKey): DeferredOpenCodeV2FileKey {
    this.#current();
    const selected = this.assertAccountFileBinding(source, proof);
    if (!selected.isCurrent() || !proof.filesCurrent()) unavailable();
    this.#current();
    return selected;
  }

  /** Read the same complete opaque original around account preparation, before any Runtime claim. */
  async rereadAccountFileOriginal(source: DeferredOpenCodeV2FileKey | undefined,
    proof: AcceptedOpenCodeV2FileKey): Promise<void> {
    this.assertAccountFileCurrent(source, proof);
    await this.readCheckpoint(this.#request.checkpointRef!, this.#request);
    this.assertAccountFileCurrent(source, proof);
  }

  assertMatches(request: MemberProviderContext['request'], account: PreparedOpenCodeAccount): void {
    this.#current();
    if (!(account instanceof PreparedOpenCodeAccount) || !isDeepStrictEqual(request, this.#request))
      unavailable();
    account.assertCurrent();
    const source = account.configuration?.selectedFile;
    if (this.fileKeyOriginal) {
      if (!source || source !== this.#source || !this.selectedFile || !this.selectedFile.isCurrent() ||
          account.credential) unavailable();
      if (this.fileKeyOriginal instanceof AcceptedOpenCodeV2FileKey &&
          (!AcceptedOpenCodeV2FileKey.matches(this.fileKeyOriginal, this.selectedFile) ||
            !this.fileKeyOriginal.filesCurrent())) unavailable();
    } else if (source || !this.#credential || !PreparedOpenCodeV2Credential.is(account.credential) ||
        this.#credential.digest !== account.credential.digest ||
        this.#credential.present !== account.credential.present ||
        !managementValuesEqual(this.#credential.fingerprintKdf, account.credential.fingerprintKdf)) unavailable();
    this.#current();
  }
}

/** Must run in the existing Runtime preclaim preparation window, before allocation. */
export const prepareOpenCodeV2EmbeddedCheckpoint = (options: PrepareCheckpointOptions) =>
  PreparedOpenCodeV2EmbeddedCheckpoint.prepare(options);
