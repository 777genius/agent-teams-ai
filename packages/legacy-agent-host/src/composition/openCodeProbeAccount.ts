import { PreparedOpenCodeReadinessOrigin } from '../adapters/providers/PreparedOpenCodeReadinessOrigin.js';
import { captureOpenCodeConfigurationSource, prepareOpenCodeConfigurationSource } from '../adapters/providers/OpenCodeConfigurationSource.js';
import type { PreparedOpenCodeConfigurationSource } from '../adapters/providers/OpenCodeConfigurationSource.js';
import { prepareProviderProbeFileKey } from './createProviderManagementMethods.js';
import { captureOpenCodeReadinessOrigin } from '../adapters/providers/OpenCodeReadinessOrigin.js';
import { captureOpenCodeV2Configuration } from '../adapters/providers/OpenCodeV2CapturedConfiguration.js';
import {
  OpenCodeV2CredentialScope,
  RetainedOpenCodeProbeOriginal,
} from '../adapters/providers/OpenCodeV2CredentialScope.js';
import { AcceptedOpenCodeV2FileKey, isOpenCodeV2ManagedFileSpelling } from '../adapters/providers/OpenCodeV2SelectedFileKey.js';
import type { DeferredOpenCodeV2FileKey } from '../adapters/providers/OpenCodeV2SelectedFileKey.js';
import {
  assertManagementTarget,
  ManagementCommandError,
  storedModelProbeSchema,
} from '../management/commandRecords.js';
import { nativeLocalReadinessPurpose } from '../management/ModelProbeOwner.js';
import { managementValuesEqual } from '../management/identity.js';
import { withVerificationPass } from '../adapters/fs/verificationPass.js';
import { PreparedManagementTarget } from '../management/PreparedManagementTarget.js';
import { PreparedOpenCodeV2Credential } from '../adapters/providers/PreparedOpenCodeV2Credential.js';
import { PreparedOpenCodeAccount } from '../adapters/providers/PreparedOpenCodeAccount.js';
import { RetainedOpenCodeAccount } from '../adapters/providers/RetainedOpenCodeAccount.js';
import { secretFingerprintsEqual } from '../management/secretFingerprint.js';
import type { CapturedOpenCodeAccount } from '../adapters/providers/PreparedOpenCodeAccount.js';
import { capturedOpenCodeV2KeysEqual } from '../adapters/providers/OpenCodeV2CredentialScope.js';
import { resolveOpenCodeEnvironment } from '../adapters/providers/resolveOpenCodeEnvironment.js';
import {
  assertOpenCodeV2NativeModel,
  selectOpenCodeV2ManagementModel,
} from './openCodeV2ModelSelection.js';
import type { ModelProbeInput } from '../management/ModelProbeOwner.js';
import type { StoredModelProbe } from '../management/commandRecords.js';
import type { OpenCodeManagementProfile } from '../management/profile.js';
import type { ProviderManagementCoordinator } from './ProviderManagementCoordinator.js';

export type PreparedOpenCodeProbeAccount = PreparedOpenCodeAccount | RetainedOpenCodeAccount;
export type CaptureOpenCodeProbeAccountMaterial = typeof captureOpenCodeProbeAccountMaterial;

export interface PreparedModelFileKey {
  readonly commandId: string;
  readonly context: string;
  readonly proof: AcceptedOpenCodeV2FileKey;
}
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
function held(): never {
  throw new ManagementCommandError('held');
}

function openCodeModelId(providerId: string, modelId: string): string {
  return modelId.startsWith(providerId + '/') ? modelId.slice(providerId.length + 1) : modelId;
}

/** The original URL classifier's loopback branch only; no DNS, metadata or network observation. */
function loopback(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return false;
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    return false;
  let hostname = url.hostname.toLowerCase().replace(/(?:^\[|\]$)/g, '');
  if (hostname.includes(':')) {
    const mapped = /^\[::ffff:([a-f0-9]+):([a-f0-9]+)\]$/.exec(
      new URL('https://[' + hostname + ']').hostname
    );
    if (mapped) {
      const high = Number.parseInt(mapped[1]!, 16),
        low = Number.parseInt(mapped[2]!, 16);
      hostname = [high >>> 8, high & 255, low >>> 8, low & 255].join('.');
    }
  }
  const octets = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/
    .exec(hostname)
    ?.slice(1)
    .map(Number);
  return (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === '::1' ||
    (!!octets?.every((value) => value <= 255) && octets[0] === 127)
  );
}

/** Existing synchronous inspection compares a nominal preclaim proof; it never derives one. */
export function captureOpenCodeProbeAccount(
  profile: OpenCodeManagementProfile,
  input: Pick<ModelProbeInput, 'providerId' | 'modelId'>,
  ownerCurrent: () => boolean,
  original?: Readonly<StoredModelProbe>,
  capturedOrigin = original?.localModelReadinessOrigin,
  preparedFileKey?: PreparedModelFileKey,
  preparedAccount?: PreparedOpenCodeProbeAccount
):
  | {
      digest: string;
      isCurrent(): boolean;
      nativeCredentialScopeDigest?: string;
      assertPreparedCredential?(credential: PreparedOpenCodeV2Credential | undefined): void;
    }
  | undefined {
  return captureOpenCodeProbeAccountInspection(
    profile,
    input,
    ownerCurrent,
    original,
    capturedOrigin,
    undefined,
    preparedFileKey,
    undefined,
    preparedAccount
  )?.account;
}

export function captureOpenCodeProbeAccountInspection(
  profile: OpenCodeManagementProfile,
  input: Pick<ModelProbeInput, 'providerId' | 'modelId'>,
  ownerCurrent: () => boolean,
  original?: Readonly<StoredModelProbe>,
  capturedOrigin = original?.localModelReadinessOrigin,
  memberTarget?: () => ReturnType<ProviderManagementCoordinator['readinessTarget']>,
  preparedFileKey?: PreparedModelFileKey,
  prepareFile?: (source: DeferredOpenCodeV2FileKey, assertOriginal: () => void) => void,
  preparedAccount?: PreparedOpenCodeProbeAccount
):
  | {
      account: NonNullable<ReturnType<typeof captureOpenCodeProbeAccount>>;
      origin: ReturnType<typeof captureOpenCodeReadinessOrigin> | undefined;
      memberReference?: {
        target: ReturnType<ProviderManagementCoordinator['readinessTarget']>;
        originCurrent: boolean;
        accountDigest: string;
      };
    }
  | undefined {
  if (
    !(preparedAccount instanceof PreparedOpenCodeAccount) &&
    !(preparedAccount instanceof RetainedOpenCodeAccount)
  )
    held();
  const retained =
    preparedAccount instanceof RetainedOpenCodeAccount
      ? preparedAccount.originalSource(profile, original ?? held())
      : undefined;
  const captured = captureOpenCodeProbeAccountMaterial(
    profile,
    input,
    ownerCurrent,
    original,
    capturedOrigin,
    memberTarget,
    preparedFileKey,
    prepareFile,
    preparedAccount.authCredential,
    'model',
    retained,
    preparedAccount.configurationSource?.prepared,
    preparedAccount.readinessOrigin
  );
  if (!captured) return undefined;
  preparedAccount.assertCapturedIdentity(profile, captured.source);
  if (!preparedAccount.hasAccount() || preparedAccount.digest === undefined) return undefined;
  const account = {
    digest: preparedAccount.digest,
    isCurrent: () => {
      try {
        preparedAccount.assertIdentity();
        return captured.source.isCurrent();
      } catch {
        return false;
      }
    },
    ...(preparedAccount.nativeCredentialScopeDigest === undefined
      ? {}
      : {
          nativeCredentialScopeDigest: preparedAccount.nativeCredentialScopeDigest,
        }),
    ...(preparedAccount instanceof RetainedOpenCodeAccount &&
    preparedAccount.needsPreparedCredential()
      ? {
          assertPreparedCredential: (credential: PreparedOpenCodeV2Credential | undefined) =>
            preparedAccount.assertPreparedCredential(credential),
        }
      : {}),
  };
  return {
    account,
    origin: captured.origin,
    ...(captured.memberReference
      ? {
          memberReference: { ...captured.memberReference, accountDigest: account.digest },
        }
      : {}),
  };
}

/** Direct raw preparation is outside synchronous account-authority and durable admission. */
export async function prepareOpenCodeProbeAccount(options: {
  profile: OpenCodeManagementProfile;
  input: Parameters<typeof selectOpenCodeV2ManagementModel>[1];
  inputMode?: 'probe';
  configurationPurpose?: 'catalog';
  target: PreparedManagementTarget;
  isCurrent(): boolean;
  assertOperationOriginal(): void;
  /** Owner bracket (Runtime `observe`, V1 observeOpenCodeV1Account) around one synchronous read: it
   * refuses a thenable, checks owner authority before and physically after `read` (never the opening
   * verdict) and propagates a refusal; nested checks see in-memory inputs; crypto and awaits outside. */
  withAccountRead?: <T>(read: () => T) => T;
  original?: Readonly<StoredModelProbe>;
  capturedOrigin?: StoredModelProbe['localModelReadinessOrigin'];
  /** Exact completed V1 receipt source; not a substitute for the new account or its authority. */
  retainedReadinessOrigin?: PreparedOpenCodeReadinessOrigin;
  preparedFileKey?: PreparedModelFileKey;
  preparedAuth?: PreparedOpenCodeV2Credential;
  originalAccount?: unknown;
}): Promise<PreparedOpenCodeAccount> {
  const {
    profile,
    input,
    target,
    isCurrent,
    assertOperationOriginal,
    original,
    capturedOrigin,
    preparedFileKey,
    originalAccount,
  } = options;
  if (options.inputMode && options.configurationPurpose) held();
  const withAccountRead = options.withAccountRead;
  let readingAccount = false;
  const readAccount = <T>(read: () => T): T => {
    if (!withAccountRead || readingAccount) return read();
    return withAccountRead(() => {
      readingAccount = true;
      try {
        return read();
      } finally {
        readingAccount = false;
      }
    });
  };
  const capturedInput = structuredClone(input);
  // Public probe aliases are decoded by the same existing selector; private account reads stay native.
  const captureProfile =
    options.inputMode === 'probe' && profile.nativeGeneration === 'v2'
      ? selectOpenCodeV2ManagementModel(profile, capturedInput)
      : profile;
  const nativeInput =
    captureProfile !== profile && captureProfile.nativeModel
      ? captureProfile.nativeModel
      : capturedInput;
  const capturedOriginal = original && structuredClone(original);
  const suppliedOrigin = capturedOrigin ?? original?.localModelReadinessOrigin;
  const origin = suppliedOrigin === undefined ? undefined : structuredClone(suppliedOrigin);
  const retainedReadinessOrigin = options.retainedReadinessOrigin;
  if (retainedReadinessOrigin !== undefined && (!origin || profile.nativeGeneration === 'v2')) held();
  let preparationOrigin: ReturnType<typeof captureOpenCodeReadinessOrigin> | undefined = undefined;
  const check = () => withVerificationPass(() => {
    assertOperationOriginal();
    const currentOrigin = preparationOrigin;
    const inspect = () => {
      target.assertMatches(profile);
      if (
        !isCurrent() ||
        !managementValuesEqual(input, capturedInput) ||
        !managementValuesEqual(suppliedOrigin ?? null, origin ?? null) ||
        (currentOrigin && !currentOrigin.isCurrent()) ||
        (original &&
          (original.selectionFingerprintKdf === undefined ||
            !managementValuesEqual(original.selectionFingerprintKdf, target.fingerprintKdf) ||
            !managementValuesEqual(original, capturedOriginal)))
      )
        held();
    };
    // The original policy read already requires a full observation. Keep the other
    // synchronous source checks inside that same bracket, without grouping admission.
    if (currentOrigin) readAccount(inspect);
    else inspect();
  });
  const lifetime = () => {
    target.assertMatches(profile);
    if (!isCurrent()) held();
  };
  check();
  if (captureProfile.nativeGeneration === 'v2' && options.configurationPurpose !== 'catalog')
    assertOpenCodeV2NativeModel(captureProfile, nativeInput);
  // Original policy refusal precedes auth capture; this extra bracket is preparation-only.
  const preparedOrigin = origin
    ? await PreparedOpenCodeReadinessOrigin.prepare(
        origin, captureProfile, nativeInput.providerId, isCurrent, check, retainedReadinessOrigin
      )
    : undefined;
  check();
  preparationOrigin = origin
    ? readAccount(() =>
        captureOpenCodeReadinessOrigin(origin, captureProfile, nativeInput.providerId, isCurrent, preparedOrigin)
      )
    : undefined;
  check();
  let auth = options.preparedAuth;
  if (profile.nativeGeneration === 'v2') {
    const raw = new OpenCodeV2CredentialScope(profile, input.providerId, isCurrent).capture();
    if (auth) {
      if (
        !PreparedOpenCodeV2Credential.is(auth) ||
        !managementValuesEqual(auth.fingerprintKdf, target.fingerprintKdf)
      )
        held();
      auth.assertMatches(raw);
    } else {
      try {
        auth = await PreparedOpenCodeV2Credential.fresh(raw, lifetime, {
          ...target.fingerprintKdf,
        });
      } finally {
        check();
      }
    }
  } else if (auth) held();
  const configurationSource = captureProfile.embedded?.configurationSource
    ? await prepareOpenCodeConfigurationSource(captureProfile, captureProfile.embedded.configurationSource, isCurrent, check)
    : undefined;
  check();
  // The material capture only reads its original sources; crypto and admission stay outside.
  const captured = readAccount(() =>
    captureOpenCodeProbeAccountMaterial(
      captureProfile,
      nativeInput,
      isCurrent,
      original,
      origin,
      undefined,
      preparedFileKey,
      undefined,
      auth,
      options.configurationPurpose ?? 'model',
      undefined,
      configurationSource?.prepared,
      preparedOrigin
    )
  );
  if (!captured) held();
  // A later standalone read gets a fresh bracket. Inside a composite read, every
  // raw source check still executes; only its enclosing authority bracket is shared.
  const originalSource = captured.source;
  const source: CapturedOpenCodeAccount = withAccountRead
    ? {
        ...originalSource,
        isCurrent: () => {
          try {
            return readAccount(originalSource.isCurrent);
          } catch {
            return false;
          }
        },
      }
    : originalSource;
  let selected: PreparedOpenCodeV2Credential | undefined;
  if (captured.source.key) {
    if (auth && capturedOpenCodeV2KeysEqual(captured.source.key, captured.source.authKey))
      selected = auth;
    else {
      try {
        selected = await PreparedOpenCodeV2Credential.fresh(captured.source.key, lifetime, {
          ...target.fingerprintKdf,
        });
      } finally {
        check();
      }
    }
  }
  const credentials = { ...(auth ? { auth } : {}), ...(selected ? { selected } : {}) };
  let prepared: PreparedOpenCodeAccount;
  try {
    prepared =
      originalAccount === undefined
        ? await PreparedOpenCodeAccount.fresh(profile, source, target, credentials, check)
        : await PreparedOpenCodeAccount.retained(
            profile,
            source,
            target,
            credentials,
            originalAccount,
            check
          );
  } finally {
    check();
  }
  // assertMatches reads both the retained and supplied original source. Neither
  // read is an effect or KDF; share only their enclosing synchronous observation.
  readAccount(() => prepared.assertMatches(profile, source));
  check();
  return prepared;
}

/** Capture the original raw source and policy without computing a credential fingerprint. */
function captureOpenCodeProbeAccountMaterial(
  profile: OpenCodeManagementProfile,
  input: Pick<ModelProbeInput, 'providerId' | 'modelId'>,
  ownerCurrent: () => boolean,
  original?: Readonly<StoredModelProbe>,
  capturedOrigin = original?.localModelReadinessOrigin,
  memberTarget?: () => ReturnType<ProviderManagementCoordinator['readinessTarget']>,
  preparedFileKey?: PreparedModelFileKey,
  prepareFile?: (source: DeferredOpenCodeV2FileKey, assertOriginal: () => void) => void,
  preparedAuth?: PreparedOpenCodeV2Credential,
  purpose: 'model' | 'catalog' = 'model',
  retained?: RetainedOpenCodeProbeOriginal,
  preparedConfiguration?: PreparedOpenCodeConfigurationSource,
  preparedOrigin?: PreparedOpenCodeReadinessOrigin
):
  | {
      source: CapturedOpenCodeAccount;
      origin: ReturnType<typeof captureOpenCodeReadinessOrigin> | undefined;
      memberReference?: {
        target: ReturnType<ProviderManagementCoordinator['readinessTarget']>;
        originCurrent: boolean;
      };
    }
  | undefined {
  if (retained) {
    if (
      !original ||
      !RetainedOpenCodeProbeOriginal.is(retained) ||
      preparedAuth ||
      purpose !== 'model'
    )
      held();
    retained.assertIdentity(profile, original);
  }
  if (profile.nativeGeneration === 'v2' && purpose === 'model')
    assertOpenCodeV2NativeModel(profile, input);
  // The original declaration is only a hint; the complete source observation below
  // must confirm it before grouping this private, synchronous, read-only inspection.
  const workspace =
    memberTarget && capturedOrigin?.workspaces.find((row) => row.path === profile.cwd);
  const declared =
    workspace &&
    ((!workspace.project.invalid &&
      workspace.project.providers.find((row) => row.providerId === input.providerId)) ||
      (!('notConsulted' in workspace.global) &&
        workspace.global.providers.find((row) => row.providerId === input.providerId)));
  const bracket =
    memberTarget !== undefined &&
    profile.nativeGeneration !== 'v2' &&
    original !== undefined &&
    original.nativeFileKeyWitness === undefined &&
    !!declared &&
    declared.hasConfiguredApiKey === true;
  const before =
    bracket && capturedOrigin
      ? captureOpenCodeReadinessOrigin(capturedOrigin, profile, input.providerId, ownerCurrent, preparedOrigin)
      : undefined;
  if (bracket && before?.policy?.hasConfiguredApiKey !== true) held();
  const resolve = (value: unknown): unknown =>
    resolveOpenCodeEnvironment(value, profile.environment, 256 * 1024, held);
  let capturedConfig: Record<string, unknown> | undefined, capturedConfiguredKey: unknown;
  const source = captureOpenCodeConfigurationSource(
    profile,
    profile.nativeGeneration === 'v2' ? profile.embedded?.configurationSource : undefined,
    ownerCurrent,
    undefined,
    bracket
      ? (value) => {
          capturedConfig = value;
          const provider = object(value.provider) ? value.provider[input.providerId] : undefined;
          const apiKey =
            object(provider) && object(provider.options) ? provider.options.apiKey : undefined;
          capturedConfiguredKey =
            typeof apiKey === 'string' && apiKey.includes('{file:') ? apiKey : resolve(apiKey);
        }
      : undefined,
    preparedConfiguration
  );
  const policy =
    before ??
    (capturedOrigin
      ? captureOpenCodeReadinessOrigin(capturedOrigin, profile, input.providerId, ownerCurrent, preparedOrigin)
      : undefined);
  const raw = bracket ? (capturedConfig ?? held()) : source.read();
  const provider = object(raw.provider) ? raw.provider[input.providerId] : undefined;
  const options = object(provider) && object(provider.options) ? provider.options : {};
  // V1's initial native bootstrap has no model-check receipt yet. Only the
  // selected Desktop-owned file source can be bound through the existing key
  // owner; arbitrary file expressions remain refused by that owner.
  const managedV1File = profile.nativeGeneration !== 'v2' && typeof options.apiKey === 'string' &&
    typeof profile.environment.HOME === 'string' &&
    isOpenCodeV2ManagedFileSpelling(options.apiKey, profile.environment.HOME);
  const initialV1File = !bracket && !policy && profile.nativeGeneration !== 'v2' &&
    typeof options.apiKey === 'string' && /^\{file:[^{}]+\}$/u.test(options.apiKey);
  const configuredKey = bracket
    ? capturedConfiguredKey
    : (policy || profile.nativeGeneration === 'v2' || initialV1File) &&
        typeof options.apiKey === 'string' &&
        options.apiKey.includes('{file:')
      ? options.apiKey
      : resolve(options.apiKey);
  const selectedUrl = policy
    ? policy.policy?.baseUrl
    : object(provider) && provider.npm === '@ai-sdk/openai-compatible'
      ? resolve(options.baseURL)
      : undefined;
  const configured =
    policy?.policy?.hasConfiguredApiKey ??
    (typeof configuredKey === 'string' && Boolean(configuredKey.trim()));
  const modelId =
    profile.nativeGeneration === 'v2'
      ? input.modelId
      : openCodeModelId(input.providerId, input.modelId);
  const configuration =
    profile.nativeGeneration === 'v2' && (!retained || profile.embedded?.configurationSource)
      ? captureOpenCodeV2Configuration(
          profile,
          { providerId: input.providerId, modelId },
          ownerCurrent,
          purpose,
          profile.embedded?.configurationSource ? { source, config: raw } : undefined,
          preparedAuth,
          retained
        )
      : undefined;
  const authKey =
    profile.nativeGeneration === 'v2' && !retained
      ? new OpenCodeV2CredentialScope(profile, input.providerId, source.isCurrent).capture()
      : undefined;
  if (authKey) {
    if (!preparedAuth) held();
    preparedAuth.assertBinding(authKey);
  }
  const needsKey =
    !configuration?.selectedFile &&
    (profile.nativeGeneration === 'v2' || (loopback(selectedUrl) && !configured));
  const fallbackKey =
    needsKey && !configuration?.key
      ? (authKey ??
        new OpenCodeV2CredentialScope(profile, input.providerId, source.isCurrent).capture())
      : undefined;
  const initialV1Key = (initialV1File || managedV1File)
    ? new OpenCodeV2CredentialScope(profile, input.providerId, source.isCurrent).captureV1ConfigurationFile(source)
    : undefined;
  const key = initialV1Key ?? (needsKey ? (configuration?.key ?? fallbackKey) : undefined);
  const v2Fallback = profile.nativeGeneration === 'v2' ? fallbackKey : undefined;
  let fileProof: AcceptedOpenCodeV2FileKey | undefined;
  const nativeCurrent = () => {
    try {
      // This locally captured fallback brackets every auth read with the exact
      // source's fresh config and owner checks, including absent source files.
      if (v2Fallback !== undefined)
        return v2Fallback.isCurrent() && (fileProof?.filesCurrent() ?? true);
      // The private V1 bracket enters the same full owner check in source.isCurrent().
      if (!bracket && !ownerCurrent()) return false;
      // A nominal configuration key carries configuration.isCurrent itself.
      // Only a separate fallback key needs another check after that same callback.
      return (
        source.isCurrent() &&
        (configuration?.isCurrent() ?? true) &&
        (key === configuration?.key || (key?.isCurrent() ?? true)) &&
        (fileProof?.filesCurrent() ?? true)
      );
    } catch {
      return false;
    }
  };
  const current = () => withVerificationPass(() => {
    try {
      return nativeCurrent() && (policy?.isCurrent() ?? true);
    } catch {
      return false;
    }
  });
  if (!bracket && !current()) held();
  const captured = (): CapturedOpenCodeAccount => ({
    selection: { providerId: input.providerId, modelId },
    ...(preparedOrigin ? { readinessOrigin: preparedOrigin } : {}),
    configuredKey,
    isCurrent: current,
    ...(configuration ? { configuration } : {}),
    ...(key ? { key } : {}),
    ...(authKey ? { authKey } : {}),
    ...(fileProof ? { fileProof } : {}),
  });
  if (configuration?.selectedFile) {
    // Initial scope commits the original source/selection but cannot invent its future native key.
    if (!original) return { source: captured(), origin: policy };
    const assertOriginal = () => {
      if (
        !current() ||
        original.phase !== 'completed' ||
        !original.ok ||
        original.resourceHeld ||
        !original.context ||
        original.profileId !== profile.profileId ||
        original.configRevision !== profile.configRevision ||
        original.providerId !== input.providerId ||
        (profile.nativeGeneration === 'v2'
          ? original.modelId !== input.modelId
          : original.modelId !== input.modelId &&
            `${input.providerId}/${original.modelId}` !== input.modelId) ||
        (original.purpose === undefined
          ? original.readinessScope?.kind !== 'native'
          : original.purpose !== nativeLocalReadinessPurpose ||
            !original.readiness ||
            original.readiness.context !== original.context ||
            original.readiness.selectionDigest !== original.selectionDigest ||
            original.readiness.evidence.ordinary !== 'confirmed' ||
            original.readiness.evidence.decision !== 'allow')
      )
        held();
    };
    assertOriginal();
    if (!original.nativeFileKeyWitness) held();
    if (prepareFile) {
      prepareFile(configuration.selectedFile, assertOriginal);
      return undefined;
    }
    if (
      !preparedFileKey ||
      preparedFileKey.commandId !== original.commandId ||
      preparedFileKey.context !== original.context ||
      !AcceptedOpenCodeV2FileKey.matches(preparedFileKey.proof, configuration.selectedFile) ||
      preparedFileKey.proof.encoded !== original.nativeFileKeyWitness ||
      !preparedFileKey.proof.filesCurrent()
    )
      held();
    fileProof = preparedFileKey.proof;
  } else if (preparedFileKey) held();
  if (original?.nativeFileKeyWitness !== undefined && !fileProof) held();
  if (bracket) {
    // The pure configured-key read is inside source capture's closing freshness check.
    // No source effect/await intervenes; future account checks still use nativeCurrent.
    if (configuration || key || fileProof) held();
    const target = memberTarget!();
    return {
      source: captured(),
      origin: policy,
      memberReference: {
        target,
        originCurrent: policy!.isCurrent(),
      },
    };
  }
  return { source: captured(), origin: policy };
}

/** One original released receipt; crypto never runs while holding an account authority token. */
export async function prepareOpenCodeProbeFileKey(options: {
  profile: OpenCodeManagementProfile;
  original: Readonly<StoredModelProbe>;
  readOriginal(): Readonly<StoredModelProbe>;
  isCurrent(): boolean;
  withAccountRead?: <T>(read: () => T) => T;
  preparedAuth?: PreparedOpenCodeV2Credential;
  preparedConfiguration?: PreparedOpenCodeConfigurationSource;
  retained?: RetainedOpenCodeProbeOriginal;
  provenance?: RetainedOpenCodeProbeOriginal;
  assertOperationOriginal?(): void;
}): Promise<PreparedModelFileKey | undefined> {
  if (options.original.nativeFileKeyWitness === undefined || options.preparedConfiguration ||
      !options.profile.embedded?.configurationSource)
    return prepareProviderProbeFileKey(captureOpenCodeProbeAccountMaterial, options);
  const profile = structuredClone(options.profile), original = structuredClone(options.original);
  const stable = () => {
    if (!options.isCurrent() || !managementValuesEqual(options.profile, profile) ||
        !managementValuesEqual(options.original, original) ||
        !managementValuesEqual(options.readOriginal(), original)) held();
  };
  const source = await prepareOpenCodeConfigurationSource(options.profile,
    options.profile.embedded.configurationSource,
    () => { try { stable(); return true; } catch { return false; } },
    () => { options.assertOperationOriginal?.(); stable(); });
  stable();
  return prepareProviderProbeFileKey(captureOpenCodeProbeAccountMaterial,
    { ...options, ...(source.prepared ? { preparedConfiguration: source.prepared } : {}) });
}

/** Prepare only the exact released original; no descriptor is minted or copied into its journal. */
export async function prepareRetainedOpenCodeProbeAccount(options: {
  profile: OpenCodeManagementProfile;
  input: StoredModelProbe;
  original: Readonly<StoredModelProbe>;
  readOriginal(): Readonly<StoredModelProbe>;
  target?: PreparedManagementTarget;
  provenance?: RetainedOpenCodeProbeOriginal;
  isCurrent(): boolean;
  assertOperationOriginal(): void;
  withAccountRead?: <T>(read: () => T) => T;
}): Promise<{ account: PreparedOpenCodeProbeAccount | undefined; fileKey?: PreparedModelFileKey }> {
  const original = storedModelProbeSchema.parse(options.original),
    profile = options.profile;
  const snapshot = structuredClone(profile),
    provenance = options.provenance;
  if (provenance) {
    if (!RetainedOpenCodeProbeOriginal.is(provenance)) held();
    provenance.assertIdentity(profile, original);
    provenance.assertCurrent(options.readOriginal);
  }
  if (
    !original.context ||
    original.phase !== 'completed' ||
    !original.ok ||
    original.resourceHeld ||
    (original.readinessRetired && !provenance) ||
    original.profileId !== profile.profileId ||
    original.configRevision !== profile.configRevision
  )
    held();
  let lost = false;
  const lifetime = () => {
    if (lost) held();
    try {
      if (
        !options.isCurrent() ||
        !managementValuesEqual(original, options.original) ||
        !managementValuesEqual(original, options.input) ||
        !managementValuesEqual(profile, snapshot)
      )
        held();
      if (provenance) provenance.assertCurrent(options.readOriginal);
      else if (!managementValuesEqual(original, options.readOriginal())) held();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  const current = () => {
    try {
      lifetime();
      return true;
    } catch {
      return false;
    }
  };
  const check = () => {
    options.assertOperationOriginal();
    lifetime();
  };
  check();
  const expected = [
    original.readiness?.evidence.accountDigest,
    original.readinessScope?.accountDigest,
  ].filter((value): value is string => value !== undefined);
  if (new Set(expected).size > 1) held();
  if (!expected.length && original.nativeFileKeyWitness === undefined) {
    // Only markerless historical metadata may omit both original account proofs.
    if (original.selectionFingerprintKdf !== undefined) held();
    return { account: undefined };
  }
  let fileKey: PreparedModelFileKey | undefined, account: PreparedOpenCodeProbeAccount;
  if (original.selectionFingerprintKdf !== undefined) {
    const target = options.target;
    if (
      !(target instanceof PreparedManagementTarget) ||
      !managementValuesEqual(original.selectionFingerprintKdf, target.fingerprintKdf)
    )
      held();
    target.assertMatches(profile);
    assertManagementTarget(original, target.target);
    let prepared = await prepareOpenCodeProbeAccount({
      profile,
      input: original,
      target,
      isCurrent: current,
      assertOperationOriginal: check,
      ...(original.localModelReadinessOrigin
        ? { capturedOrigin: original.localModelReadinessOrigin }
        : {}),
    });
    check();
    fileKey = await prepareOpenCodeProbeFileKey({
      profile,
      original,
      readOriginal: options.readOriginal,
      isCurrent: current,
      ...(provenance ? { provenance } : {}),
      ...(options.withAccountRead ? { withAccountRead: options.withAccountRead } : {}),
      ...(prepared.authCredential ? { preparedAuth: prepared.authCredential } : {}),
      ...(prepared.configurationSource?.prepared ? { preparedConfiguration: prepared.configurationSource.prepared } : {}),
      ...(prepared.readinessOrigin ? { preparedOrigin: prepared.readinessOrigin } : {}),
      assertOperationOriginal: check,
    });
    check();
    if (fileKey) {
      prepared = await prepared.withFileKey(profile, fileKey.proof, check);
      check();
    }
    if (!prepared.hasAccount()) held();
    const digest = prepared.digest;
    if (expected.some((value) => !secretFingerprintsEqual(value, digest))) held();
    account = prepared;
  } else {
    // An old account proof cannot authorize fresh file, credential or native preparation.
    held();
  }
  check();
  const result = Object.freeze({ account, ...(fileKey ? { fileKey } : {}) });
  check();
  return result;
}
