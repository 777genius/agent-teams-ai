import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync,
  readSync, realpathSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

import { selectOpenCodeV2ConfigurationKey } from '../../composition/openCodeSelectedProviderConfiguration.js';
import { selectOpenCodeV2CapturedConfiguration } from './OpenCodeV2ConfigurationSelection.js';
import { ManagementCommandError, storedCredentialCommandSchema, storedModelProbeSchema } from '../../management/commandRecords.js';
import type { StoredCredentialCommand, StoredModelProbe } from '../../management/commandRecords.js';
import { managementDigest, managementValuesEqual } from '../../management/identity.js';
import { deriveSecretFingerprint, secretFingerprintsEqual } from '../../management/secretFingerprint.js';
import type { SecretFingerprint, SecretFingerprintKdf } from '../../management/secretFingerprint.js';
import type { PreparedOpenCodeV2Credential } from './PreparedOpenCodeV2Credential.js';
import { AcceptedOpenCodeV2FileKey, DeferredOpenCodeV2FileKey, isOpenCodeV2ManagedFileSpelling } from './OpenCodeV2SelectedFileKey.js';
import type { CapturedOpenCodeAccount } from './PreparedOpenCodeAccount.js';
import type { OpenCodeManagementProfile } from '../../management/profile.js';
import type { OpenCodeMemberProfile } from '../../composition/runtimeProfile.js';
import type { BigIntStats } from 'node:fs';
import type { captureOpenCodeConfigurationSource, OpenCodeConfigurationKeyOrigin } from './OpenCodeConfigurationSource.js';

type Identity = { dev: number; ino: number };
type AuthStore = Record<string, unknown>;
const maximum = 2 * 1024 * 1024;
function held(): never { throw new ManagementCommandError('held'); }
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Historical auth witnesses predate credentialSource in their material formula. */
function legacyCredentialMaterial(value: unknown): Record<string, unknown> {
  if (!record(value)) return held();
  const { credentialSource: _credentialSource, ...legacy } = value;
  return legacy;
}
function keyValue(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim() || Buffer.byteLength(value) > 64 * 1024) return false;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code < 32 || code === 127) return false;
  }
  return true;
}

export interface CapturedOpenCodeV2Key {
  /** A private raw-source capture, never an authentication/model proof. */
  readonly present: boolean;
  isCurrent(): boolean;
  readKey(): string | undefined;
}

type KeyProfile = Pick<OpenCodeManagementProfile, 'environment' | 'accountBinding'>;
interface RetainedInitialAccount {
  /** The caller validates the complete initial schema and rereads its actual original. */
  original: unknown;
  memberId: string;
  profile: OpenCodeMemberProfile;
  source?: ReturnType<typeof captureOpenCodeConfigurationSource>;
  assertOriginal(): void;
}
const namespace = (profile: KeyProfile, providerId: string) => managementDigest({
  accountBinding: profile.accountBinding, providerId,
  home: profile.environment.HOME, data: profile.environment.XDG_DATA_HOME,
});

/** In-memory provenance only. A JSON/object copy cannot manufacture a selected-key handoff. */
class CapturedKey implements CapturedOpenCodeV2Key {
  readonly #namespace: string;
  readonly #configurationOwner: (() => boolean) | undefined;
  readonly #material: unknown;
  readonly isCurrent: () => boolean;
  readonly readKey: () => string | undefined;
  constructor(authority: string, readonly present: boolean,
    current: () => boolean, read: () => string | undefined, material: unknown,
    configurationOwner?: () => boolean) {
    this.#namespace = authority;
    this.#material = structuredClone(material);
    this.#configurationOwner = configurationOwner;
    this.isCurrent = current;
    this.readKey = () => { if (!current()) held(); return read(); };
    Object.freeze(this);
  }
  static bind(value: CapturedOpenCodeV2Key, owner: () => boolean): CapturedOpenCodeV2Key {
    if (!(value instanceof CapturedKey) || !(#namespace in value)) held();
    return new CapturedKey(value.#namespace, value.present, owner, value.readKey, value.#material, owner);
  }
  static sameMaterial(left: unknown, right: unknown): boolean {
    return left instanceof CapturedKey && right instanceof CapturedKey &&
      #material in left && #material in right && left.#namespace === right.#namespace &&
      managementValuesEqual(left.#material, right.#material);
  }
  static sameSelection(value: unknown, authority: string, material: unknown): boolean {
    return value instanceof CapturedKey && #material in value && value.#namespace === authority &&
      managementValuesEqual(value.#material, material);
  }
  static configured(auth: CapturedOpenCodeV2Key, authority: string,
    input: { configuration: string; origin: unknown; file?: unknown; key: string },
    current: () => boolean): CapturedOpenCodeV2Key {
    if (!(auth instanceof CapturedKey) || !(#material in auth)) held();
    const key = input.key;
    return new CapturedKey(authority, true, current, () => key,
      { kind: 'selected-config-key-v1', auth: auth.#material, ...input });
  }
  static async derive(value: CapturedOpenCodeV2Key, original: SecretFingerprintKdf | undefined,
    assertOriginal: () => void): Promise<SecretFingerprint> {
    if (!(value instanceof CapturedKey) || !(#material in value)) held();
    const check = () => { assertOriginal(); if (!value.isCurrent()) held(); value.readKey(); };
    check();
    try {
      return await deriveSecretFingerprint({
        domain: 'agent-teams/opencode-ordinary-credential/v1', material: value.#material,
      }, original);
    } finally { check(); }
  }
  /** Only the restore-only selected-file transport may request this private historical identity. */
  static legacyFileAuthDigest(value: CapturedOpenCodeV2Key): string {
    if (!(value instanceof CapturedKey) || !(#material in value) || !record(value.#material) ||
        Object.hasOwn(value.#material, 'kind') || !value.isCurrent()) return held();
    value.readKey();
    const result = managementDigest(legacyCredentialMaterial(value.#material));
    if (!value.isCurrent()) return held();
    return result;
  }
  /** Historical comparison only: the old fast digest never leaves this private call. */
  static async matchesLegacyAuth(value: CapturedOpenCodeV2Key,
    original: Readonly<StoredCredentialCommand>, assertOriginal: () => void): Promise<boolean> {
    assertOriginal();
    const parsed = storedCredentialCommandSchema.safeParse(original);
    if (!parsed.success || !(value instanceof CapturedKey) || !(#material in value)) return false;
    const expected = parsed.data, progress = expected.openCodeV2;
    if (expected.kind !== 'credential.set' || expected.resourceHeld ||
        expected.finishedAtMs === undefined || progress?.phase !== 'probe-completed' ||
        progress.authWitnessVersion !== undefined || progress.authDigest === undefined ||
        expected.selectionFingerprintKdf !== undefined ||
        !(expected.phase === 'completed' && progress.verification?.ok === true ||
          expected.phase === 'held' && expected.terminalRejection === true && progress.verification?.ok === false) ||
        !record(value.#material) || value.#material.providerId !== expected.providerId ||
        Object.hasOwn(value.#material, 'kind')) return false;
    const check = () => {
      assertOriginal();
      if (!managementValuesEqual(original, expected) || !value.isCurrent()) held();
      value.readKey();
    };
    check();
    const historical = managementDigest(legacyCredentialMaterial(value.#material));
    let witness = historical;
    if (progress.authWitnessKdf !== undefined) {
      try {
        witness = (await deriveSecretFingerprint(
          { kind: 'opencode-v2-auth-witness-v1', digest: historical }, progress.authWitnessKdf
        )).fingerprint;
      } finally { check(); }
    }
    check();
    return secretFingerprintsEqual(progress.authDigest, witness);
  }
  /** Private historical formula, used only while comparing a complete retained record. */
  private static historicalDigest(value: CapturedOpenCodeV2Key): string {
    if (!(value instanceof CapturedKey) || !(#material in value) || !record(value.#material)) held();
    const material = value.#material;
    if (!Object.hasOwn(material, 'kind')) return managementDigest(legacyCredentialMaterial(material));
    if (material.kind !== 'selected-config-key-v1' || !record(material.auth)) held();
    const { auth, file, ...selected } = material;
    let historicalFile: string | undefined;
    if (file !== undefined) {
      if (!record(file) || typeof file.identity !== 'string' || typeof file.bytes !== 'string' ||
          !/^(?:[a-f0-9]{2})*$/u.test(file.bytes)) held();
      historicalFile = managementDigest({ identity: file.identity,
        bytes: createHash('sha256').update(Buffer.from(file.bytes, 'hex')).digest('hex') });
    }
    return managementDigest({ ...selected, auth: managementDigest(legacyCredentialMaterial(auth)),
      ...(historicalFile === undefined ? {} : { file: historicalFile }) });
  }

  /** No old digest/proof escapes this INITIAL-only, full-original comparison. */
  static matchesInitial(options: RetainedInitialAccount): boolean {
    const { original, memberId, source, assertOriginal } = options;
    assertOriginal();
    if (!record(original) || Object.hasOwn(original, 'sourceFingerprintKdf') ||
        original.schemaVersion !== 1 || typeof original.captureDigest !== 'string') return false;
    const targets = original.targets;
    if (!Array.isArray(targets) || !targets.every(record) || targets.length < 1 || targets.length > 256 ||
        targets.some(target => typeof target.memberId !== 'string') ||
        new Set(targets.map(target => target.memberId)).size !== targets.length) return false;
    const saved = structuredClone(original), savedTargets = structuredClone(targets),
      profile = structuredClone(options.profile);
    const { captureDigest, ...body } = saved;
    if (managementDigest(body) !== captureDigest || Buffer.byteLength(JSON.stringify(saved)) > 256 * 1024 ||
        memberId !== profile.memberId) return false;
    const target = savedTargets.find(row => row.memberId === memberId);
    const sourceRequired = profile.nativeGeneration !== 'v2' || profile.embedded?.configurationSource !== undefined;
    if (!target || typeof target.accountDigest !== 'string' || !/^[a-f0-9]{64}$/u.test(target.accountDigest) ||
        target.recipeDigest !== managementDigest(profile) || Boolean(source) !== sourceRequired ||
        target.sourceDigest !== (source?.digest ?? managementDigest(profile.embedded?.providerConfiguration ?? null)))
      return false;
    const check = () => {
      assertOriginal();
      if (!managementValuesEqual(original, saved) || !managementValuesEqual(options.profile, profile) ||
          source && !source.isCurrent()) held();
    };
    check();
    let key: CapturedOpenCodeV2Key | undefined, deferred: DeferredOpenCodeV2FileKey | undefined;
    if (profile.nativeGeneration === 'v2') {
      const owner = () => { check(); return true; };
      const selected = selectOpenCodeV2CapturedConfiguration(profile,
        { providerId: profile.nativeOptions.providerId, modelId: profile.model }, source?.read());
      const scope = new OpenCodeV2CredentialScope(profile, profile.nativeOptions.providerId, owner);
      const origin = source?.selectedKeyOrigin(profile.nativeOptions.providerId);
      if ((selected.apiKey !== undefined || selected.apiKeyFile !== undefined) && (!source || !origin)) held();
      if (source && origin && selected?.apiKeyFile !== undefined &&
          !isOpenCodeV2ManagedFileSpelling(selected.apiKeyFile, profile.environment.HOME!)) {
        const auth = scope.capture();
        const home = process.platform === 'win32' ? profile.environment.USERPROFILE : profile.environment.HOME;
        if (!home || !isAbsolute(home)) held();
        deferred = DeferredOpenCodeV2FileKey.capture({
          sourceDigest: source.digest, namespaceDigest: namespace(profile, profile.nativeOptions.providerId),
          authDigest: this.historicalDigest(auth), origin, providerId: profile.nativeOptions.providerId,
          modelId: profile.model, cwd: profile.cwd, home, environment: profile.environment,
          isCurrent: () => { check(); return auth.isCurrent(); },
        });
      } else {
        key = source && (selected?.apiKey !== undefined || selected?.apiKeyFile !== undefined)
          ? scope.captureConfiguration(source) : scope.capture();
      }
    }
    if (key && !key.isCurrent() || deferred && !deferred.isCurrent()) held();
    const observed = managementDigest({
      binding: profile.accountBinding, providerId: profile.nativeOptions.providerId,
      home: profile.environment.HOME, data: profile.environment.XDG_DATA_HOME,
      key: key ? this.historicalDigest(key) : null, deferred: deferred?.descriptor.digest ?? null,
    });
    check();
    if (key && !key.isCurrent() || deferred && !deferred.isCurrent()) held();
    check();
    return secretFingerprintsEqual(target.accountDigest, observed);
  }

  /** The result belongs only to this actual released legacy probe, never a fresh key capture. */
  static retainedAccount(profile: OpenCodeManagementProfile, original: Readonly<StoredModelProbe>,
    source: CapturedOpenCodeAccount): string {
    if (source.key && source.fileProof) held();
    if (source.key && (!(source.key instanceof CapturedKey) ||
        source.key.#namespace !== namespace(profile, original.providerId))) held();
    if (source.fileProof && (!source.configuration?.selectedFile ||
        !AcceptedOpenCodeV2FileKey.matches(source.fileProof, source.configuration.selectedFile) ||
        source.fileProof.encoded !== original.nativeFileKeyWitness)) held();
    const expected = [original.readiness?.evidence.accountDigest, original.readinessScope?.accountDigest]
      .filter((value): value is string => value !== undefined);
    if (new Set(expected).size > 1 || !expected.length && !source.fileProof) held();
    const observed = managementDigest({ binding: profile.accountBinding,
      key: source.fileProof?.scopeDigest ?? (source.key ? this.historicalDigest(source.key) : null),
      configuredKey: typeof source.configuredKey === 'string' ? source.configuredKey : null });
    if (expected.length && !secretFingerprintsEqual(expected[0]!, observed)) held();
    // Deferred native-file originals can contain only their accepted witness. Its scope is
    // already retained; this branch never hashes an ordinary raw credential.
    return expected[0] ?? observed;
  }

  static retainedFile(auth: CapturedOpenCodeV2Key,
    input: Omit<Parameters<typeof DeferredOpenCodeV2FileKey.capture>[0], 'authDigest' | 'legacyAuthDigest'>,
    assertOriginal: () => void): DeferredOpenCodeV2FileKey {
    const source = DeferredOpenCodeV2FileKey.capture({ ...input,
      authDigest: this.historicalDigest(auth),
      legacyAuthDigest: () => this.historicalDigest(auth) });
    return DeferredOpenCodeV2FileKey.forRetainedCheckpoint(source, assertOriginal);
  }

  static accepts(value: unknown, profile: KeyProfile, providerId: string, owner: () => boolean): boolean {
    return value instanceof CapturedKey && #namespace in value &&
      value.#namespace === namespace(profile, providerId) && value.#configurationOwner === owner;
  }
}

/** Nominal captured values only; no raw credential material crosses this boundary. */
export const capturedOpenCodeV2KeysEqual = (left: unknown, right: unknown): boolean =>
  CapturedKey.sameMaterial(left, right);
export const deriveCapturedOpenCodeV2Credential = (
  key: CapturedOpenCodeV2Key, original: SecretFingerprintKdf | undefined, assertOriginal: () => void,
): Promise<SecretFingerprint> => CapturedKey.derive(key, original, assertOriginal);

/** Validated actual INITIAL originals only; never an authoring or fresh-admission API. */
export const matchesRetainedOpenCodeInitialAccount = (options: RetainedInitialAccount): boolean =>
  CapturedKey.matchesInitial(options);

/** Full retained credential rows only; no legacy proof, key or digest is returned. */
export const matchesRetainedOpenCodeV2LegacyAuth = (key: CapturedOpenCodeV2Key,
  original: Readonly<StoredCredentialCommand>, assertOriginal: () => void): Promise<boolean> =>
  CapturedKey.matchesLegacyAuth(key, original, assertOriginal);

export const bindOpenCodeV2ConfigurationKey = (key: CapturedOpenCodeV2Key, owner: () => boolean) =>
  CapturedKey.bind(key, owner);
export const isOpenCodeV2ConfigurationKey = (
  key: unknown, profile: KeyProfile, providerId: string, owner: () => boolean,
) => CapturedKey.accepts(key, profile, providerId, owner);
export const isOpenCodeV2DeferredConfigurationKey = (
  key: unknown, profile: KeyProfile, providerId: string, owner: () => boolean,
) => DeferredOpenCodeV2FileKey.accepts(key, namespace(profile, providerId), owner);

const statIdentity = (stat: BigIntStats) => [stat.dev, stat.ino, stat.mode, stat.uid, stat.nlink,
  stat.size, stat.mtimeNs, stat.ctimeNs].map(value => value.toString());

/** The existing native auth.json in an already captured account namespace, not a new key store. */
export class OpenCodeV2CredentialScope {
  private readonly roots = new Map<string, Identity>();
  private readonly dataRoot: string;
  private readonly home: string;
  private readonly alternative: string;

  constructor(
    private readonly profile: Pick<OpenCodeManagementProfile, 'environment' | 'accountBinding' | 'credentialSource'>,
    private readonly providerId: string,
    private readonly isCurrent: () => boolean,
  ) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(providerId)) held();
    const data = profile.environment.XDG_DATA_HOME, home = profile.environment.HOME;
    if (!data || !home) held();
    this.dataRoot = data;
    this.home = home;
    this.alternative = join(home, '.local', 'share', 'opencode', 'auth.json');
    for (const root of [data, home]) {
      const stat = lstatSync(root);
      if (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync(root) !== root) held();
      this.roots.set(root, { dev: stat.dev, ino: stat.ino });
    }
    this.check();
  }

  private check(): void {
    if (!this.isCurrent()) held();
    this.checkRoots();
  }

  private checkRoots(): void {
    for (const [root, identity] of this.roots) {
      const stat = lstatSync(root);
      if (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync(root) !== root ||
          stat.dev !== identity.dev || stat.ino !== identity.ino) held();
    }
  }

  private read(root: string, parts: readonly string[]): { store: AuthStore; directories: Identity[] } {
    this.checkRoots();
    let directory = root;
    const directories: Identity[] = [];
    for (const part of parts.slice(0, -1)) {
      directory = join(directory, part);
      let stat;
      try { stat = lstatSync(directory); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { store: {}, directories };
        throw error;
      }
      if (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync(directory) !== directory) held();
      directories.push({ dev: stat.dev, ino: stat.ino });
    }
    const path = join(root, ...parts);
    let fd: number | undefined, observed = false;
    try {
      const entry = lstatSync(path);
      observed = true;
      if (!entry.isFile() || entry.isSymbolicLink()) held();
      fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      const before = fstatSync(fd);
      if (!before.isFile() || before.dev !== entry.dev || before.ino !== entry.ino || before.size > maximum ||
          process.platform !== 'win32' && (before.uid !== process.getuid?.() || (before.mode & 0o077) !== 0)) held();
      // Read the captured length plus one growth sentinel, rather than
      // allocating the 2 MiB limit for each fresh credential observation.
      const bytes = Buffer.alloc(before.size + 1);
      let length = 0;
      while (length < bytes.length) {
        const count = readSync(fd, bytes, length, bytes.length - length, null);
        if (!count) break;
        length += count;
      }
      const after = fstatSync(fd), current = lstatSync(path);
      if (length > maximum || before.size !== length || before.size !== after.size ||
          before.mtimeMs !== after.mtimeMs || current.dev !== before.dev || current.ino !== before.ino ||
          current.isSymbolicLink()) held();
      const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)));
      if (!record(value) || Object.keys(value).length > 4096) held();
      this.checkRoots();
      return { store: value, directories };
    } catch (error) {
      if (!observed && fd === undefined && (error as NodeJS.ErrnoException).code === 'ENOENT')
        return { store: {}, directories };
      throw new ManagementCommandError('held');
    } finally { if (fd !== undefined) closeSync(fd); }
  }

  private selected() {
    this.check();
    const primary = this.read(this.dataRoot, ['opencode', 'auth.json']);
    const value = Object.hasOwn(primary.store, this.providerId) ? primary.store[this.providerId] : null;
    // The old V1 native source is a conflict input, never a V2 publication destination.
    if (this.profile.credentialSource !== 'app-managed' && this.alternative !== join(this.dataRoot, 'opencode', 'auth.json')) {
      const foreign = this.read(this.home, ['.local', 'share', 'opencode', 'auth.json']);
      if (Object.hasOwn(foreign.store, this.providerId)) held();
    }
    if (value !== null && (!record(value) || value.type !== 'api' || !keyValue(value.key) ||
        Object.keys(value).some(key => key !== 'type' && key !== 'key'))) held();
    const key = value === null ? undefined : (value as { key: string }).key;
    const material = {
      accountBinding: this.profile.accountBinding, providerId: this.providerId,
      credentialSource: this.profile.credentialSource,
      namespace: [...this.roots], directories: primary.directories, value,
    };
    const selected = { ...primary, key, material };
    this.check();
    return selected;
  }

  capture(): CapturedOpenCodeV2Key {
    const original = this.selected();
    const isCurrent = () => {
      try { return managementValuesEqual(this.selected().material, original.material); }
      catch { return false; }
    };
    return new CapturedKey(namespace(this.profile, this.providerId),
      original.key !== undefined, isCurrent, () => original.key, original.material);
  }

  /** Manual files are resolved by the same native owner later, never by this parent capture. */
  captureDeferredConfiguration(source: ReturnType<typeof captureOpenCodeConfigurationSource>,
    modelId: string, cwd: string, preparedAuth?: PreparedOpenCodeV2Credential,
    retained?: RetainedOpenCodeProbeOriginal): DeferredOpenCodeV2FileKey | undefined {
    if (!source.isCurrent()) held();
    const origin = source.selectedKeyOrigin(this.providerId);
    if (!origin || typeof origin.value !== 'string' || !origin.value.includes('{file:') ||
        isOpenCodeV2ManagedFileSpelling(origin.value, this.home)) return undefined;
    const auth = this.capture();
    if (retained) {
      if (!RetainedOpenCodeProbeOriginal.is(retained) || preparedAuth) held();
      retained.assertScope(this.profile, this.providerId, modelId, cwd);
      const home = process.platform === 'win32' ? this.profile.environment.USERPROFILE : this.home;
      if (!home || !isAbsolute(home) || !source.isCurrent()) held();
      return CapturedKey.retainedFile(auth, { sourceDigest: source.digest,
        namespaceDigest: namespace(this.profile, this.providerId),
        origin, providerId: this.providerId, modelId, cwd, home, environment: this.profile.environment,
        isCurrent: auth.isCurrent }, () => retained.assertCurrent());
    }
    if (!preparedAuth) held();
    preparedAuth.assertBinding(auth);
    const home = process.platform === 'win32' ? this.profile.environment.USERPROFILE : this.home;
    if (!home || !isAbsolute(home) || !source.isCurrent()) held();
    return DeferredOpenCodeV2FileKey.capture({ sourceDigest: source.digest,
      namespaceDigest: namespace(this.profile, this.providerId), authDigest: preparedAuth.digest,
      origin, providerId: this.providerId, modelId, cwd, home, environment: this.profile.environment,
      legacyAuthDigest: () => CapturedKey.legacyFileAuthDigest(auth),
      isCurrent: () => {
        try { preparedAuth.assertBinding(auth); return auth.isCurrent(); }
        catch { return false; }
      } });
  }

  /** Exact selected config key, without publishing or replacing any auth.json entry. */
  captureConfiguration(source: ReturnType<typeof captureOpenCodeConfigurationSource>): CapturedOpenCodeV2Key {
    if (!source.isCurrent()) held();
    const origin = source.selectedKeyOrigin(this.providerId);
    if (!origin) held();
    const selected = selectOpenCodeV2ConfigurationKey(origin.value, this.profile.environment);
    if (selected.apiKey === undefined && selected.apiKeyFile === undefined) held();
    const auth = this.capture();
    if (selected.apiKey !== undefined && auth.present && auth.readKey() === selected.apiKey) {
      if (!source.isCurrent()) held();
      return auth; // Matching native and configured keys retain the same original raw capture.
    }
    const file = selected.apiKeyFile === undefined ? undefined : this.managedFile(origin, selected.apiKeyFile);
    const key = file?.key ?? selected.apiKey;
    if (!keyValue(key)) held();
    const { value: _rawValue, ...sourceOrigin } = origin;
    if (!source.isCurrent() || !auth.isCurrent()) held();
    const isCurrent = () => {
      try {
        if (!auth.isCurrent()) return false;
        // No intervening file observation: the same captured auth source is
        // already fresh. Recheck it after the separate file read only.
        if (!file) return true;
        if (selected.apiKeyFile === undefined ||
            !managementValuesEqual(this.managedFile(origin, selected.apiKeyFile).material, file.material)) return false;
        return auth.isCurrent();
      } catch { return false; }
    };
    return CapturedKey.configured(auth, namespace(this.profile, this.providerId),
      { configuration: source.digest, origin: sourceOrigin, ...(file ? { file: file.material } : {}), key }, isCurrent);
  }

  private managedFile(origin: OpenCodeConfigurationKeyOrigin, reference: string) {
    this.check();
    if (origin.kind !== 'file' || origin.value !== reference || !isAbsolute(origin.path)) held();
    const directory = join(this.home, '.config', 'opencode', 'agent-teams-credentials');
    const legacy = '{file:~/.config/opencode/agent-teams-credentials/';
    const legacyName = reference.startsWith(legacy) ? reference.slice(legacy.length, -1) : undefined;
    if (legacyName !== undefined && (!/^[a-z0-9][a-z0-9._-]{0,190}\.key$/iu.test(legacyName) ||
        basename(legacyName) !== legacyName)) held();
    const raw = reference.startsWith(legacy)
      ? join(directory, legacyName!)
      : reference.slice('{file:'.length, -1);
    if (!reference.endsWith('}') || !isAbsolute(raw) || raw !== resolve(raw) || dirname(raw) !== directory) held();
    const scope = this.providerId + '-' + createHash('sha256').update(resolve(origin.path)).digest('hex').slice(0, 16);
    const filename = basename(raw), prefix = scope + '-';
    if (!/^[a-z0-9][a-z0-9._-]{0,190}\.key$/iu.test(filename)) held();
    const rotated = filename.startsWith(prefix) && filename.endsWith('.key')
      ? filename.slice(prefix.length, -4) : '';
    if (filename !== scope + '.key' &&
        !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iu.test(rotated)) held();
    const locate = () => {
      this.checkRoots();
      let path = this.home;
      const directories: string[][] = [];
      for (const part of ['.config', 'opencode', 'agent-teams-credentials']) {
        path = join(path, part);
        const stat = lstatSync(path, { bigint: true });
        if (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync(path) !== path) held();
        if (path === directory && process.platform !== 'win32' &&
            (Number(stat.uid) !== process.getuid?.() || (Number(stat.mode) & 0o077) !== 0)) held();
        directories.push([path, stat.dev.toString(), stat.ino.toString(), stat.mode.toString(), stat.uid.toString()]);
      }
      const stat = lstatSync(raw, { bigint: true });
      if (!stat.isFile() || stat.isSymbolicLink() || realpathSync(raw) !== raw || stat.nlink !== 1n ||
          stat.size > 64n * 1024n || process.platform !== 'win32' &&
          (Number(stat.uid) !== process.getuid?.() || (Number(stat.mode) & 0o077) !== 0)) held();
      return { directories, stat, identity: managementDigest({ directories, path: raw, file: statIdentity(stat) }) };
    };
    let fd: number | undefined;
    try {
      const original = locate();
      fd = openSync(raw, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      const before = fstatSync(fd, { bigint: true });
      if (!before.isFile() || managementDigest(statIdentity(before)) !== managementDigest(statIdentity(original.stat))) held();
      const bytes = Buffer.alloc(64 * 1024 + 1);
      let length = 0;
      while (length < bytes.length) {
        const count = readSync(fd, bytes, length, bytes.length - length, length);
        if (!count) break;
        length += count;
      }
      const after = fstatSync(fd, { bigint: true }), current = locate();
      if (length > 64 * 1024 || BigInt(length) !== before.size ||
          managementDigest(statIdentity(before)) !== managementDigest(statIdentity(after)) ||
          current.identity !== original.identity) held();
      const data = bytes.subarray(0, length), key = new TextDecoder('utf-8', { fatal: true }).decode(data).trim();
      if (!keyValue(key)) held();
      this.check();
      return { key, material: { identity: original.identity, bytes: data.toString('hex') } };
    } catch { return held(); }
    finally { if (fd !== undefined) closeSync(fd); }
  }

  /** Inventory of existing plain-key sources only; neither key bytes nor connection evidence. */
  providerIds(): readonly string[] {
    this.check();
    const ids = Object.entries(this.read(this.dataRoot, ['opencode', 'auth.json']).store)
      .filter(([id, value]) => /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(id) &&
        record(value) && value.type === 'api' && keyValue(value.key) &&
        Object.keys(value).every(key => key === 'type' || key === 'key'))
      .map(([id]) => id);
    this.check();
    return ids;
  }

  /** A different key requires the Host's own verified rejected-publication capture. */
  prepare(key: string, replaceAuth?: CapturedOpenCodeV2Key): { before: CapturedOpenCodeV2Key; publish(): CapturedOpenCodeV2Key } {
    if (!keyValue(key)) throw new ManagementCommandError('invalid');
    const before = this.capture(), previous = before.readKey();
    if (previous !== undefined && previous !== key) {
      if (!CapturedKey.sameMaterial(before, replaceAuth)) held();
      replaceAuth!.readKey();
    }
    let attempted = false;
    return {
      before,
      publish: () => {
        if (attempted || !before.isCurrent()) held();
        attempted = true;
        if (previous !== key) this.write(key, before);
        const after = this.capture();
        if (after.readKey() !== key) held();
        return after;
      },
    };
  }

  /** Used only with the native client's owned rollback, never exposed as the V2 Forget action. */
  rollbackPublished(key: string, published: CapturedOpenCodeV2Key, before: CapturedOpenCodeV2Key): void {
    if (before.present) return;
    if (!published.isCurrent() || published.readKey() !== key) held();
    this.write(undefined, published);
  }

  private write(key: string | undefined, expected: CapturedOpenCodeV2Key): void {
    let selected = this.selected();
    if (!expected.isCurrent() || !CapturedKey.sameSelection(expected,
        namespace(this.profile, this.providerId), selected.material)) held();
    const directory = join(this.dataRoot, 'opencode');
    if (!selected.directories.length) {
      mkdirSync(directory, { mode: 0o700 });
      // This operation alone created the absent native directory. Re-capture it before publication.
      selected = this.selected();
      if (selected.key !== undefined) held();
    }
    const path = join(directory, 'auth.json'), temporary = join(directory, '.tmp-' + randomUUID());
    const next = { ...selected.store };
    if (key === undefined) delete next[this.providerId];
    else next[this.providerId] = { type: 'api', key };
    const content = JSON.stringify(next);
    if (Buffer.byteLength(content) > maximum) held();
    let fd: number | undefined;
    try {
      fd = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
      writeFileSync(fd, content); fsyncSync(fd); closeSync(fd); fd = undefined;
      const latest = this.selected();
      // Compare immediately before publication under the Host writer lease. This is not a
      // cross-process CAS against an external CLI that does not participate in that lease.
      if (!managementValuesEqual(latest.material, selected.material) ||
          !managementValuesEqual(latest.store, selected.store)) held();
      renameSync(temporary, path);
      if (process.platform !== 'win32') {
        fd = openSync(directory, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
        fsyncSync(fd); closeSync(fd); fd = undefined;
      }
      this.check();
    } finally {
      if (fd !== undefined) closeSync(fd);
      try { unlinkSync(temporary); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') held(); }
    }
  }
}

/** An actual released probe. This capability is accepted only by readonly inspection. */
export class RetainedOpenCodeProbeOriginal {
  readonly #profile: OpenCodeManagementProfile;
  readonly #original: Readonly<StoredModelProbe>;
  readonly #current: () => void;
  readonly #matchesOriginal: (original: Readonly<StoredModelProbe>, observe: boolean) => boolean;
  #lost = false;

  private constructor(profile: OpenCodeManagementProfile, original: Readonly<StoredModelProbe>,
    current: () => void, matchesOriginal = (value: Readonly<StoredModelProbe>, _observe: boolean) =>
      managementValuesEqual(value, original)) {
    this.#profile = structuredClone(profile);
    this.#original = structuredClone(original);
    this.#current = current;
    this.#matchesOriginal = matchesOriginal;
    Object.freeze(this);
  }

  static capture(profile: OpenCodeManagementProfile, original: Readonly<StoredModelProbe>,
    readOriginal: () => Readonly<StoredModelProbe>, isCurrent: () => boolean): RetainedOpenCodeProbeOriginal {
    const saved = storedModelProbeSchema.parse(original), captured = structuredClone(profile);
    if (saved.selectionFingerprintKdf !== undefined || saved.phase !== 'completed' ||
        !saved.ok || saved.resourceHeld || saved.readinessRetired || !saved.context ||
        saved.profileId !== profile.profileId || saved.configRevision !== profile.configRevision) held();
    const current = () => {
      if (!isCurrent() || !managementValuesEqual(saved, original) ||
          !managementValuesEqual(saved, readOriginal()) || !managementValuesEqual(captured, profile)) held();
    };
    current();
    const result = new RetainedOpenCodeProbeOriginal(captured, saved, current);
    result.assertCurrent();
    return result;
  }

  /** A captured native Restart may retain facts after retirement; it cannot renew allocation readiness. */
  static captureHistorical(profile: OpenCodeManagementProfile, original: Readonly<StoredModelProbe>,
    readOriginal: () => Readonly<StoredModelProbe>, isCurrent: () => boolean): RetainedOpenCodeProbeOriginal {
    const saved = storedModelProbeSchema.parse(original), captured = structuredClone(profile);
    if (saved.phase !== 'completed' || !saved.ok || saved.resourceHeld || !saved.context ||
        saved.profileId !== profile.profileId || saved.configRevision !== profile.configRevision) held();
    let retired = saved.readinessRetired === true;
    const matches = (value: Readonly<StoredModelProbe>, observe: boolean) => {
      if (observe && retired && value.readinessRetired !== true ||
          value.readinessRetired !== saved.readinessRetired && value.readinessRetired !== true ||
          !managementValuesEqual(saved, { ...value, readinessRetired: saved.readinessRetired })) return false;
      if (observe && value.readinessRetired === true) retired = true;
      return true;
    };
    const current = () => {
      if (!isCurrent() || !managementValuesEqual(saved, original) ||
          !matches(readOriginal(), true) || !managementValuesEqual(captured, profile)) held();
    };
    const result = new RetainedOpenCodeProbeOriginal(captured, saved, current, matches);
    result.assertCurrent();
    return result;
  }

  static is(value: unknown): value is RetainedOpenCodeProbeOriginal {
    return value instanceof RetainedOpenCodeProbeOriginal && #original in value;
  }

  assertCurrent(readOriginal?: () => Readonly<StoredModelProbe>): void {
    if (this.#lost) held();
    try {
      this.#current();
      if (readOriginal) {
        if (!this.#matchesOriginal(readOriginal(), true)) held();
        this.#current();
      }
    } catch (error) { this.#lost = true; throw error; }
  }

  /** Pure join after the caller's original source/account observation, without another file read. */
  assertIdentity(profile: OpenCodeManagementProfile, original: Readonly<StoredModelProbe>): void {
    if (this.#lost || !managementValuesEqual(profile, this.#profile) || !this.#matchesOriginal(original, false)) held();
  }

  assertScope(profile: KeyProfile, providerId: string, modelId: string, cwd: string): void {
    if (this.#lost || this.#original.selectionFingerprintKdf !== undefined ||
        this.#profile.nativeGeneration !== 'v2' || providerId !== this.#original.providerId ||
        modelId !== this.#original.modelId || cwd !== this.#profile.cwd ||
        profile.accountBinding !== this.#profile.accountBinding ||
        !managementValuesEqual(profile.environment, this.#profile.environment)) held();
  }

  accountDigest(source: CapturedOpenCodeAccount): string {
    if (this.#lost || this.#original.selectionFingerprintKdf !== undefined) held();
    const modelId = this.#profile.nativeGeneration === 'v2' ? this.#original.modelId
      : this.#original.modelId.startsWith(this.#original.providerId + '/')
        ? this.#original.modelId.slice(this.#original.providerId.length + 1) : this.#original.modelId;
    if (source.selection.providerId !== this.#original.providerId || source.selection.modelId !== modelId) held();
    return CapturedKey.retainedAccount(this.#profile, this.#original, source);
  }
}
