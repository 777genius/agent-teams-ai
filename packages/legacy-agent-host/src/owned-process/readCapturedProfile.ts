import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { z } from 'zod';
import { deriveSecretFingerprint } from '../management/secretFingerprint.js';
import { hostLauncherPairSchema } from './retainedServiceContracts.js';

import type { BigIntStats } from 'node:fs';
import type { HostReviewTransportProfile } from '../contracts.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { HostLauncherPair } from './retainedServiceContracts.js';

/** The existing Main owner retains this actual job; the helper selects no Header or source. */
export async function deriveHostLauncherIdentity(
  originalLauncherSource: unknown,
  identity: CapturedHostFingerprintIdentity,
  assertOriginal: () => void
): Promise<HostLauncherPair> {
  assertOriginal();
  identity.assertCurrent();
  const value = await deriveSecretFingerprint(
    {
      domain: 'agent-teams/main-host-launcher/v1',
      owner: { ownerId: identity.value.ownerId, profileId: identity.value.profileId },
      launcher: originalLauncherSource,
    },
    identity.value.fingerprintKdf
  );
  assertOriginal();
  identity.assertCurrent();
  return hostLauncherPairSchema.parse({
    digest: value.fingerprint,
    identity: { version: 1, fingerprintKdf: value.fingerprintKdf },
  });
}

/** Closed structural/physical failure; private values never enter the diagnostic. */
class CapturedProfileError extends Error {
  constructor() {
    super('Invalid host profile');
    this.name = 'CapturedProfileError';
  }
}

const hostId = z.string().min(1).max(256);
const hostHash = z.string().regex(/^[a-f0-9]{64}$/);
export const hostOwnerSchema = z
  .object({
    ownerId: hostId,
    revision: hostId,
    storageRoot: hostId,
    profileId: hostId,
    protocolVersion: z.literal(1),
    buildId: hostId,
    nodeSha256: hostHash,
    hostEntrySha256: hostHash,
  })
  .strict();
export type CapturedHostOwner = z.infer<typeof hostOwnerSchema>;

export interface CapturedProviderPreferencePaths {
  readonly projectRoot: string | null;
  readonly globalRoot: string;
}

export interface BackendOwnerRef {
  readonly ownerId: string;
  readonly revision: string;
}

export interface BackendScope {
  readonly projectId: string;
  readonly workspaceId: string;
  readonly teamId: string;
  readonly runId: string;
  readonly memberId: string | null;
  readonly generation: string | number | null;
}

/** Trusted composition input. Never populate this from renderer/tool arguments. */
export interface SelectedHostProfile {
  readonly profileId: string;
  readonly reviewTransport?: HostReviewTransportProfile;
  readonly nodeExecutable: string;
  readonly nodeVersion: string;
  readonly nodeSha256: string;
  readonly hostEntry: string;
  readonly hostEntrySha256: string;
  readonly expectedBuildId: string;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly startupTimeoutMs: number;
  readonly requestTimeoutMs: number;
  readonly writeTimeoutMs: number;
  readonly shutdownTimeoutMs: number;
}

/** The packaged Host runtime is Node 24.21; the workspace toolchain may run the same Host on Node 26.15.1. */
const supportedHostNodeVersion = (version: string): boolean => {
  const match = /^v(\d+)\.(\d+)\.(\d+)$/u.exec(version);
  if (!match) return false;
  const [major, minor, patch] = match.slice(1).map(Number) as [number, number, number];
  return major === 24 ? minor >= 21 : major === 26 ? minor > 15 || (minor === 15 && patch >= 1) : false;
};

export function captureHostProfile(profile: SelectedHostProfile): SelectedHostProfile {
  const paths = [profile.nodeExecutable, profile.hostEntry, profile.cwd, profile.env.HOME];
  const budgets = [
    profile.startupTimeoutMs,
    profile.requestTimeoutMs,
    profile.writeTimeoutMs,
    profile.shutdownTimeoutMs,
  ];
  if (
    !profile.profileId ||
    (profile.reviewTransport !== undefined && profile.reviewTransport !== 'review-v1') ||
    !profile.expectedBuildId ||
    !supportedHostNodeVersion(profile.nodeVersion) ||
    paths.some((path) => !path || !isAbsolute(path)) ||
    [profile.nodeSha256, profile.hostEntrySha256].some(
      (digest) => !/^[a-f0-9]{64}$/.test(digest)
    ) ||
    budgets.some((value) => !Number.isSafeInteger(value) || value <= 0 || value > 300_000) ||
    Object.entries(profile.env).some(
      ([key, value]) => !key || /[=\0]/.test(key) || value.includes('\0')
    )
  ) {
    throw new CapturedProfileError();
  }
  return Object.freeze({ ...profile, env: Object.freeze({ ...profile.env }) });
}

function assertScopeIdentity(value: unknown): asserts value is string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > 512 ||
    value.includes('\0')
  ) {
    throw new CapturedProfileError();
  }
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new CapturedProfileError();
  }
  return value as Record<string, unknown>;
}

export function captureScope(value: unknown): BackendScope {
  const scope = record(value);
  for (const key of ['projectId', 'workspaceId', 'teamId', 'runId'])
    assertScopeIdentity(scope[key]);
  if (scope.memberId !== null) assertScopeIdentity(scope.memberId);
  if (
    scope.generation !== null &&
    typeof scope.generation !== 'string' &&
    !(Number.isSafeInteger(scope.generation) && Number(scope.generation) >= 0)
  ) {
    throw new CapturedProfileError();
  }
  if (typeof scope.generation === 'string') assertScopeIdentity(scope.generation);
  return Object.freeze({
    projectId: scope.projectId as string,
    workspaceId: scope.workspaceId as string,
    teamId: scope.teamId as string,
    runId: scope.runId as string,
    memberId: scope.memberId,
    generation: scope.generation as string | number | null,
  });
}

function ownerKey(owner: BackendOwnerRef): string {
  assertScopeIdentity(owner.ownerId);
  assertScopeIdentity(owner.revision);
  return JSON.stringify([owner.ownerId, owner.revision]);
}

export interface DesktopBackendDescriptorSelection {
  readonly path: string;
  readonly sha256: string;
}
export interface DesktopBackendDescriptor {
  readonly schemaVersion: 1;
  readonly defaultOwner: BackendOwnerRef;
  readonly owners: readonly (BackendOwnerRef & {
    readonly storageRoot: string;
    readonly profile: SelectedHostProfile;
  })[];
  readonly handles: readonly {
    readonly handleId: string;
    readonly owner: BackendOwnerRef;
    readonly contextId: string;
    readonly label: string;
    readonly projectContextMode?: 'shared' | 'per_project';
    readonly projectContext?: {
      readonly logicalHandleId: string;
      readonly projectPath: string;
      readonly workContextId: string;
    };
    readonly importedFrom?: { readonly sourceOwnerId: string; readonly teamName: string };
    readonly members: readonly { readonly memberId: string; readonly label: string }[];
    readonly scope: BackendScope;
  }[];
  /** Trusted unbound-create admission; no renderer may choose an owner/context. */
  readonly creation?: {
    readonly owner: BackendOwnerRef;
    readonly contextIds: readonly string[];
    /** Explicit private Host principal; never inferred from executable arguments/environment. */
    readonly importAuthority?: { readonly principalId: string };
  };
  /** Private provider bindings; they are never part of renderer connection discovery. */
  readonly management?: readonly {
    readonly runtimeId: 'opencode' | 'codex' | 'claude';
    readonly owner: BackendOwnerRef;
    readonly contextId: string;
    readonly projectPath: string | null;
    readonly profileId: string;
    readonly configRevision: string;
    /** Private source-family coordinate. Omission preserves the historical native family. */
    readonly accountScoped?: true;
    readonly accountLabel?: string;
    readonly hasSavedConnections?: boolean;
    readonly preferences?: CapturedProviderPreferencePaths;
  }[];
}

function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw new CapturedProfileError();
  return value as Record<string, unknown>;
}
function id(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 256 || value.includes('\0'))
    throw new CapturedProfileError();
  return value;
}
function list<T>(
  value: unknown,
  max: number,
  parse: (entry: unknown) => T,
  allowEmpty = false
): T[] {
  if (!Array.isArray(value) || (!allowEmpty && !value.length) || value.length > max)
    throw new CapturedProfileError();
  return value.map(parse);
}
function ref(value: unknown): BackendOwnerRef {
  const owner = object(value, ['ownerId', 'revision']);
  return Object.freeze({ ownerId: id(owner.ownerId), revision: id(owner.revision) });
}
export function decodeDesktopBackendDescriptor(value: unknown): DesktopBackendDescriptor {
  const input = object(value, [
    'schemaVersion',
    'defaultOwner',
    'owners',
    'handles',
    'management',
    'creation',
  ]);
  if (input.schemaVersion !== 1) throw new CapturedProfileError();
  const owners = list(input.owners, 16, (entry) => {
    const owner = object(entry, ['ownerId', 'revision', 'storageRoot', 'profile']);
    if (typeof owner.storageRoot !== 'string' || !isAbsolute(owner.storageRoot))
      throw new CapturedProfileError();
    const rawProfile = object(owner.profile, [
      'profileId',
      'nodeExecutable',
      'nodeVersion',
      'nodeSha256',
      'hostEntry',
      'hostEntrySha256',
      'expectedBuildId',
      'cwd',
      'env',
      'startupTimeoutMs',
      'requestTimeoutMs',
      'writeTimeoutMs',
      'shutdownTimeoutMs',
      'reviewTransport',
    ]);
    if (
      !rawProfile.env ||
      typeof rawProfile.env !== 'object' ||
      Array.isArray(rawProfile.env) ||
      Object.values(rawProfile.env).some((entry) => typeof entry !== 'string')
    )
      throw new CapturedProfileError();
    const profile = captureHostProfile(rawProfile as unknown as SelectedHostProfile);
    return Object.freeze({
      ownerId: id(owner.ownerId),
      revision: id(owner.revision),
      storageRoot: owner.storageRoot,
      profile,
    });
  });
  const ownerKeys = new Set(owners.map(ownerKey));
  const defaultOwner = ref(input.defaultOwner);
  if (ownerKeys.size !== owners.length || !ownerKeys.has(ownerKey(defaultOwner)))
    throw new CapturedProfileError();
  let creation: DesktopBackendDescriptor['creation'];
  if (input.creation !== undefined) {
    const selected = object(input.creation, ['owner', 'contextIds', 'importAuthority']);
    const owner = ref(selected.owner),
      contextIds = list(selected.contextIds, 64, id);
    if (!ownerKeys.has(ownerKey(owner)) || new Set(contextIds).size !== contextIds.length)
      throw new CapturedProfileError();
    const authority =
      selected.importAuthority === undefined
        ? undefined
        : object(selected.importAuthority, ['principalId']);
    creation = Object.freeze({
      owner,
      contextIds: Object.freeze(contextIds),
      ...(authority
        ? { importAuthority: Object.freeze({ principalId: id(authority.principalId) }) }
        : {}),
    });
  }
  const handles = list(
    input.handles,
    512,
    (entry) => {
      const handle = object(entry, [
        'handleId',
        'owner',
        'contextId',
        'label',
        'members',
        'scope',
        'projectContextMode',
      ]);
      const projectContextMode = handle.projectContextMode;
      if (
        projectContextMode !== undefined &&
        projectContextMode !== 'shared' &&
        projectContextMode !== 'per_project'
      )
        throw new CapturedProfileError();
      const owner = ref(handle.owner);
      if (!ownerKeys.has(ownerKey(owner))) throw new CapturedProfileError();
      const members = list(handle.members, 256, (entry) => {
        const member = object(entry, ['memberId', 'label']);
        return Object.freeze({ memberId: id(member.memberId), label: id(member.label) });
      });
      if (new Set(members.map((member) => member.memberId)).size !== members.length)
        throw new CapturedProfileError();
      return Object.freeze({
        handleId: id(handle.handleId),
        owner,
        contextId: id(handle.contextId),
        label: id(handle.label),
        ...(projectContextMode === undefined ? {} : { projectContextMode }),
        members: Object.freeze(members),
        scope: captureScope(handle.scope),
      });
    },
    true
  );
  if (new Set(handles.map((handle) => handle.handleId)).size !== handles.length)
    throw new CapturedProfileError();
  const management =
    input.management === undefined
      ? undefined
      : list(
          input.management,
          64,
          (raw) => {
            const entry = object(raw, [
              'runtimeId',
              'owner',
              'contextId',
              'projectPath',
              'profileId',
              'configRevision',
              'accountScoped',
              'accountLabel',
              'hasSavedConnections',
              'preferences',
            ]);
            const owner = ref(entry.owner);
            if (
              !['opencode', 'codex', 'claude'].includes(String(entry.runtimeId)) ||
              !ownerKeys.has(ownerKey(owner)) ||
              (entry.projectPath !== null &&
                (typeof entry.projectPath !== 'string' ||
                  entry.projectPath.length > 8192 ||
                  entry.projectPath.includes('\0') ||
                  !isAbsolute(entry.projectPath) ||
                  resolve(entry.projectPath) !== entry.projectPath))
            )
              throw new CapturedProfileError();
            if (entry.accountScoped !== undefined && (entry.accountScoped !== true || entry.runtimeId !== 'opencode')) throw new CapturedProfileError();
            if (entry.accountLabel !== undefined && (typeof entry.accountLabel !== 'string' || entry.accountLabel.length > 256)) throw new CapturedProfileError();
            if (entry.hasSavedConnections !== undefined && typeof entry.hasSavedConnections !== 'boolean') throw new CapturedProfileError();
            let preferences: CapturedProviderPreferencePaths | undefined;
            if (entry.preferences !== undefined) {
              const paths = object(entry.preferences, ['projectRoot', 'globalRoot']);
              for (const path of [paths.projectRoot, paths.globalRoot]) {
                if (path === null) continue;
                if (
                  typeof path !== 'string' ||
                  path.length > 8192 ||
                  path.includes('\0') ||
                  !isAbsolute(path) ||
                  resolve(path) !== path
                )
                  throw new CapturedProfileError();
              }
              if (
                typeof paths.globalRoot !== 'string' ||
                (entry.projectPath === null && paths.projectRoot !== null)
              )
                throw new CapturedProfileError();
              preferences = Object.freeze({
                projectRoot: paths.projectRoot as string | null,
                globalRoot: paths.globalRoot,
              });
            }
            return Object.freeze({
              runtimeId: entry.runtimeId as 'opencode' | 'codex' | 'claude',
              owner,
              contextId: id(entry.contextId),
              projectPath: entry.projectPath,
              profileId: id(entry.profileId),
              configRevision: id(entry.configRevision),
              ...(entry.accountScoped === true ? { accountScoped: true as const } : {}),
              ...(entry.accountLabel === undefined ? {} : { accountLabel: entry.accountLabel as string }),
              ...(entry.hasSavedConnections === undefined ? {} : { hasSavedConnections: entry.hasSavedConnections as boolean }),
              ...(preferences ? { preferences } : {}),
            });
          },
          true
        );
  if (
    management &&
    new Set(
      management.map((entry) =>
        JSON.stringify([entry.runtimeId, entry.contextId, entry.projectPath, entry.profileId])
      )
    ).size !== management.length
  )
    throw new CapturedProfileError();
  const legacyManagement = management?.filter((entry) => !entry.accountScoped);
  if (legacyManagement && new Set(legacyManagement.map((entry) =>
    JSON.stringify([entry.runtimeId, entry.contextId, entry.projectPath])
  )).size !== legacyManagement.length) throw new CapturedProfileError();
  return Object.freeze({
    schemaVersion: 1,
    owners: Object.freeze(owners),
    defaultOwner,
    handles: Object.freeze(handles),
    ...(creation === undefined ? {} : { creation }),
    ...(management === undefined ? {} : { management: Object.freeze(management) }),
  });
}

export interface CapturedProfileSelection {
  readonly path: string;
  readonly sha256: string;
  readonly role: 'host-profile' | 'desktop-descriptor';
}

interface PhysicalObservation {
  readonly file: BigIntStats;
  readonly parent: BigIntStats;
  readonly bytes: Buffer;
}

function maximumProfileBytes(role: CapturedProfileSelection['role']): number {
  return role === 'host-profile' ? 64 * 1024 * 1024 : 256 * 1024;
}
const originalToken = Symbol('captured-profile-original');
const openFlags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);

function captureSelection(input: CapturedProfileSelection): CapturedProfileSelection {
  const { path, sha256, role } = input;
  if (
    typeof path !== 'string' ||
    !isAbsolute(path) ||
    typeof sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(sha256) ||
    (role !== 'host-profile' && role !== 'desktop-descriptor')
  )
    throw new CapturedProfileError();
  return Object.freeze({ path, sha256, role });
}

function assertFile(stats: BigIntStats, selection: CapturedProfileSelection): void {
  if (
    !stats.isFile() ||
    stats.size > BigInt(maximumProfileBytes(selection.role)) ||
    (selection.role === 'desktop-descriptor' &&
      process.platform !== 'win32' &&
      (stats.mode & 0o077n) !== 0n)
  )
    throw new CapturedProfileError();
}

function sameParent(left: BigIntStats, right: BigIntStats): boolean {
  return (
    left.isDirectory() &&
    right.isDirectory() &&
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.birthtimeNs === right.birthtimeNs
  );
}

function sameFile(left: BigIntStats, right: BigIntStats): boolean {
  return (
    left.isFile() &&
    right.isFile() &&
    (['dev', 'ino', 'birthtimeNs', 'mode', 'size', 'mtimeNs', 'ctimeNs'] as const).every(
      (key) => left[key] === right[key]
    )
  );
}

function assertObservation(
  selection: CapturedProfileSelection,
  before: PhysicalObservation,
  fileAfter: BigIntStats,
  namedAfter: BigIntStats,
  parentAfter: BigIntStats
): void {
  assertFile(fileAfter, selection);
  assertFile(namedAfter, selection);
  if (
    !sameFile(before.file, fileAfter) ||
    !sameFile(before.file, namedAfter) ||
    !sameParent(before.parent, parentAfter) ||
    before.bytes.length > maximumProfileBytes(selection.role) ||
    createHash('sha256').update(before.bytes).digest('hex') !== selection.sha256
  )
    throw new CapturedProfileError();
}

function observeSync(selection: CapturedProfileSelection): PhysicalObservation {
  const parentPath = dirname(selection.path);
  if (realpathSync(selection.path) !== selection.path || realpathSync(parentPath) !== parentPath)
    throw new CapturedProfileError();
  const parent = lstatSync(parentPath, { bigint: true });
  const named = lstatSync(selection.path, { bigint: true });
  assertFile(named, selection);
  if (!parent.isDirectory()) throw new CapturedProfileError();
  const fd = openSync(selection.path, openFlags);
  try {
    const file = fstatSync(fd, { bigint: true });
    assertFile(file, selection);
    if (!sameFile(named, file)) throw new CapturedProfileError();
    const buffer = Buffer.alloc(Number(file.size) + 1);
    let length = 0;
    while (length < buffer.length) {
      const bytesRead = readSync(fd, buffer, length, buffer.length - length, null);
      if (!bytesRead) break;
      length += bytesRead;
    }
    const observation = { file, parent, bytes: buffer.subarray(0, length) };
    const fileAfter = fstatSync(fd, { bigint: true });
    if (realpathSync(selection.path) !== selection.path || realpathSync(parentPath) !== parentPath)
      throw new CapturedProfileError();
    assertObservation(
      selection,
      observation,
      fileAfter,
      lstatSync(selection.path, { bigint: true }),
      lstatSync(parentPath, { bigint: true })
    );
    return observation;
  } finally {
    closeSync(fd);
  }
}

async function observeAsync(selection: CapturedProfileSelection): Promise<PhysicalObservation> {
  const parentPath = dirname(selection.path);
  if (
    (await realpath(selection.path)) !== selection.path ||
    (await realpath(parentPath)) !== parentPath
  )
    throw new CapturedProfileError();
  const parent = await lstat(parentPath, { bigint: true });
  const named = await lstat(selection.path, { bigint: true });
  assertFile(named, selection);
  if (!parent.isDirectory()) throw new CapturedProfileError();
  const fd = await open(selection.path, openFlags);
  try {
    const file = await fd.stat({ bigint: true });
    assertFile(file, selection);
    if (!sameFile(named, file)) throw new CapturedProfileError();
    const buffer = Buffer.alloc(maximumProfileBytes(selection.role) + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await fd.read(buffer, length, buffer.length - length, null);
      if (!bytesRead) break;
      length += bytesRead;
    }
    const observation = { file, parent, bytes: buffer.subarray(0, length) };
    const fileAfter = await fd.stat({ bigint: true });
    if (
      (await realpath(selection.path)) !== selection.path ||
      (await realpath(parentPath)) !== parentPath
    )
      throw new CapturedProfileError();
    assertObservation(
      selection,
      observation,
      fileAfter,
      await lstat(selection.path, { bigint: true }),
      await lstat(parentPath, { bigint: true })
    );
    return observation;
  } finally {
    await fd.close();
  }
}

/** An actual file lifetime, never a source issuer or a caller's active-selection guard. */
export class CapturedProfileOriginal {
  readonly #selection: CapturedProfileSelection;
  readonly #physical: PhysicalObservation;
  readonly #text: string;
  #lost = false;

  constructor(token: symbol, selection: CapturedProfileSelection, physical: PhysicalObservation) {
    if (token !== originalToken) throw new CapturedProfileError();
    this.#selection = selection;
    this.#physical = physical;
    this.#text =
      selection.role === 'desktop-descriptor'
        ? new TextDecoder('utf-8', { fatal: true }).decode(physical.bytes)
        : physical.bytes.toString('utf8');
    JSON.parse(this.#text);
    Object.freeze(this);
  }

  get selection(): CapturedProfileSelection {
    return this.#selection;
  }

  /** Every consumer receives a detached DTO; the original bytes remain private. */
  get value(): unknown {
    return JSON.parse(this.#text) as unknown;
  }

  assertCurrent(): void {
    if (this.#lost) throw new CapturedProfileError();
    try {
      const current = observeSync(this.#selection);
      if (
        !sameFile(this.#physical.file, current.file) ||
        !sameParent(this.#physical.parent, current.parent) ||
        !this.#physical.bytes.equals(current.bytes)
      )
        throw new CapturedProfileError();
    } catch {
      this.#lost = true;
      throw new CapturedProfileError();
    }
  }
}

export function captureProfileOriginal(input: CapturedProfileSelection): CapturedProfileOriginal {
  try {
    const selection = captureSelection(input);
    return new CapturedProfileOriginal(originalToken, selection, observeSync(selection));
  } catch {
    throw new CapturedProfileError();
  }
}

export async function captureProfileOriginalAsync(
  input: CapturedProfileSelection
): Promise<CapturedProfileOriginal> {
  try {
    const selection = captureSelection(input);
    return new CapturedProfileOriginal(originalToken, selection, await observeAsync(selection));
  } catch {
    throw new CapturedProfileError();
  }
}

/** The same private file/digest captured by Desktop and its original Host; no SDK imports. */
export function readCapturedProfile(path: string, sha256: string): unknown {
  return captureProfileOriginal({ path, sha256, role: 'host-profile' }).value;
}
