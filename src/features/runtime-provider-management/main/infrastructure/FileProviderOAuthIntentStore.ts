import { createHash } from 'node:crypto';
import { type BigIntStats, constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

import { canonicalManagementValue } from '@agent-teams/legacy-agent-host/management/secret-fingerprint';
import {
  type SecretFingerprintKdf,
  secretFingerprintKdfSchema,
} from '@agent-teams/legacy-agent-host/management/secret-fingerprint';
import { atomicCreateAsync } from '@main/utils/atomicWrite';

import {
  getCopyableOAuthAuthorizationUrl,
  isSafeOAuthAuthorizationUrl,
  sanitizeOAuthInstructions,
} from './runtimeProviderOAuthPresentation';

import type * as Dto from '../../contracts';
import type { ProviderOAuthSnapshot } from '@agent-teams/legacy-agent-host/management/contracts';
import type { CapturedProviderManagement } from '@features/agent-backend/main';

export interface ProviderOAuthIntent {
  schemaVersion: 1;
  runtimeId?: 'opencode' | 'claude';
  operationId: string;
  targetId: string;
  targetIdentity?: Readonly<{ version: 1; kind: 'source-family' }>;
  providerId: string;
  methodIndex: number;
  authOptionId: string;
  displayName: string;
  fingerprint: string;
  fingerprintKdf?: SecretFingerprintKdf;
}
export interface ProviderOAuthIntentStore {
  read(operationId: string): Promise<ProviderOAuthIntent | null>;
  create(intent: ProviderOAuthIntent): Promise<boolean>;
}
export const validOAuthOperationId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(value);
export function captureProviderOAuthIntent(value: unknown): ProviderOAuthIntent {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('OAuth intent unavailable');
  const record = value as Record<string, unknown>;
  if (
    record.schemaVersion !== 1 ||
    (record.runtimeId !== undefined &&
      record.runtimeId !== 'opencode' &&
      record.runtimeId !== 'claude') ||
    !validOAuthOperationId(record.operationId) ||
    ![record.targetId, record.fingerprint].every(
      (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
    ) ||
    ![record.providerId, record.authOptionId, record.displayName].every(
      (value) =>
        typeof value === 'string' &&
        value.length > 0 &&
        value.length <= 2048 &&
        !value.includes('\0')
    ) ||
    !Number.isSafeInteger(record.methodIndex) ||
    Number(record.methodIndex) < 0 ||
    Number(record.methodIndex) > 10000 ||
    Object.keys(record).some(
      (key) =>
        ![
          'schemaVersion',
          'runtimeId',
          'operationId',
          'targetId',
          'targetIdentity',
          'providerId',
          'methodIndex',
          'authOptionId',
          'displayName',
          'fingerprint',
          'fingerprintKdf',
        ].includes(key)
    )
  )
    throw new Error('OAuth intent unavailable');
  let fingerprintKdf: SecretFingerprintKdf | undefined;
  if (record.fingerprintKdf !== undefined) {
    const parsed = secretFingerprintKdfSchema.safeParse(record.fingerprintKdf);
    if (!parsed.success) throw new Error('OAuth intent unavailable');
    fingerprintKdf = Object.freeze(parsed.data);
  }
  let targetIdentity: ProviderOAuthIntent['targetIdentity'];
  if (Object.hasOwn(record, 'targetIdentity')) {
    const marker = record.targetIdentity;
    if (
      !marker ||
      typeof marker !== 'object' ||
      Array.isArray(marker) ||
      Reflect.ownKeys(marker).length !== 2 ||
      !Object.hasOwn(marker, 'version') ||
      !Object.hasOwn(marker, 'kind') ||
      Reflect.get(marker, 'version') !== 1 ||
      Reflect.get(marker, 'kind') !== 'source-family' ||
      record.runtimeId !== 'opencode' ||
      fingerprintKdf === undefined
    )
      throw new Error('OAuth intent unavailable');
    targetIdentity = Object.freeze({ version: 1, kind: 'source-family' });
  }
  return Object.freeze({
    ...record,
    ...(targetIdentity === undefined ? {} : { targetIdentity }),
    ...(fingerprintKdf === undefined ? {} : { fingerprintKdf }),
  }) as unknown as ProviderOAuthIntent;
}

// Atomic publication can unlink a temporary hardlink while this original is being read.
function sameIntentFile(original: BigIntStats, current: BigIntStats): boolean {
  return (
    current.isFile() &&
    !current.isSymbolicLink() &&
    current.dev === original.dev &&
    current.ino === original.ino &&
    current.size === original.size &&
    current.mtimeNs === original.mtimeNs &&
    (process.platform === 'win32' || (current.mode & 0o077n) === 0n)
  );
}

/** Immutable original routing only. Fields, codes, credentials and browser URLs are never stored. */
export class FileProviderOAuthIntentStore implements ProviderOAuthIntentStore {
  constructor(private readonly directory: string) {
    if (!isAbsolute(directory) || directory.includes('\0'))
      throw new Error('OAuth intent directory invalid');
  }
  private path(operationId: string): string {
    if (!validOAuthOperationId(operationId)) throw new Error('OAuth intent invalid');
    return join(this.directory, createHash('sha256').update(operationId).digest('hex') + '.json');
  }
  async read(operationId: string): Promise<ProviderOAuthIntent | null> {
    let observed = false;
    try {
      const path = this.path(operationId);
      const original = await lstat(path, { bigint: true });
      observed = true;
      if (
        !original.isFile() ||
        original.isSymbolicLink() ||
        original.size < 0n ||
        original.size > 16384n ||
        (process.platform !== 'win32' && (original.mode & 0o077n) !== 0n)
      )
        throw new Error('OAuth intent unavailable');
      const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        if (!sameIntentFile(original, await file.stat({ bigint: true })))
          throw new Error('OAuth intent unavailable');
        const bytes = Buffer.alloc(16385);
        let length = 0;
        while (length < bytes.length) {
          const read = await file.read(bytes, length, bytes.length - length, null);
          if (!read.bytesRead) break;
          length += read.bytesRead;
        }
        const after = await file.stat({ bigint: true });
        const named = await lstat(path, { bigint: true });
        if (
          length > 16384 ||
          BigInt(length) !== original.size ||
          !sameIntentFile(original, after) ||
          !sameIntentFile(original, named)
        )
          throw new Error('OAuth intent unavailable');
        const record = captureProviderOAuthIntent(
          JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)))
        );
        if (record.operationId !== operationId) throw new Error('OAuth intent unavailable');
        return record;
      } finally {
        await file.close();
      }
    } catch (error) {
      if (!observed && (error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw new Error('OAuth intent unavailable');
    }
  }
  async create(intent: ProviderOAuthIntent): Promise<boolean> {
    const record = captureProviderOAuthIntent(intent);
    const bytes = JSON.stringify(record) + '\n';
    if (Buffer.byteLength(bytes, 'utf8') > 16384) throw new Error('OAuth intent unavailable');
    try {
      await atomicCreateAsync(this.path(record.operationId), bytes, {
        mode: 0o600,
      });
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw new Error('OAuth intent unavailable');
    }
  }
}

export type OAuthPresentation = Pick<
  Dto.RuntimeProviderOAuthProgressDto,
  'authorizationUrl' | 'instructions'
>;

export interface OAuthConnectInput {
  operationId: string;
  runtimeId?: Dto.RuntimeProviderManagementRuntimeId;
  providerId: string;
  methodIndex: number;
  displayName: string;
  authOptionId: string;
  fields?: Record<string, string>;
}
export interface PreparedOAuth {
  target: CapturedProviderManagement;
  input: OAuthConnectInput;
  assertCurrent?(): void;
}
export type PreparedOAuthOutcome = { value: PreparedOAuth | null } | { error: unknown };
interface PendingOAuthBase {
  operationId: string;
  identity: string;
  cancelled: boolean;
  original: Promise<ProviderOAuthIntent | null>;
  target?: CapturedProviderManagement;
  input?: OAuthConnectInput;
  assertContext?: () => void;
  candidate?: ProviderOAuthIntent;
  creation?: Promise<boolean>;
  createAttempted: boolean;
  startAttempted: boolean;
  cleanupProgress?: {
    sequence: number;
    publicPhase: 'cancelled' | 'completing' | 'failed';
    completionMethod: ProviderOAuthSnapshot['completionMethod'];
  };
}

export interface CapturedOAuthSelectedRoute {
  assertCurrent(): void;
  capture(): Promise<CapturedProviderManagement>;
  restore(intent: ProviderOAuthIntent): Promise<CapturedProviderManagement>;
}
export interface CapturedOAuthRequestScope {
  assertCurrent(): void;
  identify(): Promise<CapturedOAuthSelectedRoute>;
}
export interface LegacyPendingOAuth extends PendingOAuthBase {
  mode: 'legacy';
  result: Promise<CapturedProviderManagement | null>;
  directResult?: Promise<void>;
}
export interface CapturedPendingOAuth extends PendingOAuthBase {
  mode: 'captured';
  request: Dto.RuntimeProviderManagementConnectInput;
  result: Promise<Dto.RuntimeProviderManagementConnectResponse>;
  scope?: CapturedOAuthRequestScope;
  route?: CapturedOAuthSelectedRoute;
  completion?: Dto.RuntimeProviderManagementConnectResponse;
  originalLost?: true;
}
export type PendingOAuth = LegacyPendingOAuth | CapturedPendingOAuth;

export const captureOAuthIntent = (
  value: ProviderOAuthIntent | null
): ProviderOAuthIntent | null => (value === null ? null : captureProviderOAuthIntent(value));
export const sameOAuthIntent = (
  left: ProviderOAuthIntent | null,
  right: ProviderOAuthIntent
): boolean => left !== null && canonicalManagementValue(left) === canonicalManagementValue(right);
export const captureOAuthConnectInput = (input: OAuthConnectInput): OAuthConnectInput => {
  const captured = { ...input, ...(input.fields ? { fields: { ...input.fields } } : {}) };
  if (
    !validOAuthOperationId(captured.operationId) ||
    !Number.isSafeInteger(captured.methodIndex) ||
    captured.methodIndex < 0
  )
    throw new Error('OAuth intent invalid');
  return captured;
};
export const matchesOAuthRoute = (
  intent: ProviderOAuthIntent,
  targetId: string,
  input: OAuthConnectInput,
  targetIdentity?: ProviderOAuthIntent['targetIdentity']
): boolean =>
  intent.operationId === input.operationId &&
  intent.targetId === targetId &&
  canonicalManagementValue(intent.targetIdentity ?? null) ===
    canonicalManagementValue(targetIdentity ?? null) &&
  (intent.runtimeId ?? 'opencode') === (input.runtimeId ?? 'opencode') &&
  intent.providerId === input.providerId &&
  intent.methodIndex === input.methodIndex &&
  intent.authOptionId === input.authOptionId;

export const failedOAuthControl = () => ({
  ok: false,
  error: 'Unable to confirm the original sign-in operation.',
});
export const oauthObject = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('OAuth state unavailable');
  return value as Record<string, unknown>;
};

export function oauthIntentValues(
  targetId: string,
  input: OAuthConnectInput,
  targetIdentity?: ProviderOAuthIntent['targetIdentity']
): unknown {
  const values = [
    ...(input.runtimeId === 'claude' ? ['claude'] : []),
    targetId,
    input.providerId,
    input.methodIndex,
    input.authOptionId,
    Object.entries(input.fields ?? {}).sort(([a], [b]) => a.localeCompare(b)),
  ];
  return targetIdentity
    ? { domain: 'agent-teams/main-oauth-target/source-family/v1', targetIdentity, values }
    : values;
}

export function decodeOAuthSnapshot(
  value: unknown,
  intent: ProviderOAuthIntent,
  target: CapturedProviderManagement,
  completedOnly = false
): ProviderOAuthSnapshot {
  const snapshot = oauthObject(value);
  if (
    snapshot.operationId !== intent.operationId ||
    snapshot.providerId !== intent.providerId ||
    snapshot.profileId !== target.profileId ||
    snapshot.configRevision !== target.configRevision ||
    snapshot.methodIndex !== intent.methodIndex ||
    ![
      'authorizing',
      'waiting-for-code',
      'waiting-for-browser',
      'completing',
      'cancelling',
      'completed',
      'cancelled',
      'failed',
      'held',
    ].includes(String(snapshot.phase)) ||
    ![null, 'code', 'auto'].includes(snapshot.completionMethod as string | null) ||
    !Number.isSafeInteger(snapshot.sequence) ||
    Number(snapshot.sequence) < 1 ||
    !Number.isSafeInteger(snapshot.expiresAt) ||
    Number(snapshot.expiresAt) <= 0
  )
    throw new Error('OAuth state unavailable');
  if (
    completedOnly &&
    (![
      'operationId',
      'profileId',
      'configRevision',
      'providerId',
      'methodIndex',
      'phase',
      'completionMethod',
      'sequence',
      'expiresAt',
    ].every((key) => Object.hasOwn(snapshot, key)) ||
      snapshot.phase !== 'completed' ||
      !['auto', 'code'].includes(String(snapshot.completionMethod)) ||
      Reflect.ownKeys(snapshot).some(
        (key) =>
          typeof key !== 'string' ||
          ![
            'operationId',
            'profileId',
            'configRevision',
            'providerId',
            'methodIndex',
            'phase',
            'completionMethod',
            'sequence',
            'expiresAt',
            'reason',
          ].includes(key)
      ) ||
      (Object.hasOwn(snapshot, 'reason') &&
        ![
          'cancelled',
          'expired',
          'native-rejected',
          'native-outcome-unknown',
          'owner-changed',
        ].includes(String(snapshot.reason))))
  )
    throw new Error('OAuth original completion unavailable');
  return snapshot as unknown as ProviderOAuthSnapshot;
}

export function projectOAuthProgress(
  intent: ProviderOAuthIntent,
  snapshot: ProviderOAuthSnapshot,
  presentation: OAuthPresentation | undefined
): Dto.RuntimeProviderOAuthProgressDto {
  const phase: Dto.RuntimeProviderOAuthProgressPhaseDto =
    snapshot.phase === 'held'
      ? 'failed'
      : snapshot.phase === 'cancelling' || snapshot.phase === 'cancelled'
        ? 'cancelled'
        : snapshot.phase === 'completed'
          ? 'completing'
          : snapshot.phase === 'completing' &&
              snapshot.completionMethod === 'auto' &&
              intent.runtimeId !== 'claude'
            ? 'waiting-for-browser'
            : snapshot.phase;
  const waiting = phase === 'waiting-for-code' || phase === 'waiting-for-browser';
  return {
    operationId: intent.operationId,
    runtimeId: intent.runtimeId ?? 'opencode',
    providerId: intent.providerId,
    displayName: intent.displayName,
    authOptionId: intent.authOptionId,
    methodIndex: intent.methodIndex,
    phase,
    completionMethod: snapshot.completionMethod,
    ...(waiting && presentation?.authorizationUrl
      ? { authorizationUrl: presentation.authorizationUrl }
      : {}),
    instructions: waiting
      ? (presentation?.instructions ??
        (snapshot.phase === 'waiting-for-code'
          ? 'Complete sign-in in your browser and enter the returned code.'
          : null))
      : null,
    message: null,
  };
}

export function decodeOAuthAuthorization(
  privateReply: unknown,
  presentNativeInstructions: boolean
): { authorization: Record<string, unknown> & { authorizationUrl: string }; url: URL } {
  const authorization = oauthObject(privateReply);
  if (
    typeof authorization.authorizationUrl !== 'string' ||
    authorization.authorizationUrl.length > 16384
  )
    throw new Error('OAuth authorization unavailable');
  const url = new URL(authorization.authorizationUrl);
  if (
    url.username ||
    url.password ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    )
  )
    throw new Error('OAuth authorization unavailable');
  if (
    presentNativeInstructions &&
    (typeof authorization.instructions !== 'string' || authorization.instructions.length > 16384)
  )
    throw new Error('OAuth authorization unavailable');
  return {
    authorization: authorization as Record<string, unknown> & { authorizationUrl: string },
    url,
  };
}

export function createOAuthIntent(
  target: CapturedProviderManagement,
  input: OAuthConnectInput,
  captured: boolean,
  derived: { fingerprint: string; fingerprintKdf: SecretFingerprintKdf }
): ProviderOAuthIntent {
  const targetId = target.targetId;
  return Object.freeze({
    schemaVersion: 1,
    ...(captured
      ? { runtimeId: 'opencode' as const }
      : input.runtimeId === 'claude'
        ? { runtimeId: 'claude' as const }
        : {}),
    operationId: input.operationId,
    targetId,
    ...(captured ? { targetIdentity: Object.freeze({ ...target.targetIdentity! }) } : {}),
    providerId: input.providerId,
    methodIndex: input.methodIndex,
    authOptionId: input.authOptionId,
    displayName: input.displayName,
    fingerprint: derived.fingerprint,
    fingerprintKdf: Object.freeze({ ...derived.fingerprintKdf }),
  });
}

export function captureOAuthManagementInput(input: Dto.RuntimeProviderManagementConnectInput): {
  request: Dto.RuntimeProviderManagementConnectInput;
  operationId: string;
} {
  const request = { ...input, ...(input.metadata ? { metadata: { ...input.metadata } } : {}) };
  if (
    request.runtimeId !== 'opencode' ||
    request.method !== 'oauth' ||
    !validOAuthOperationId(request.oauthOperationId) ||
    !Number.isSafeInteger(request.authMethodIndex) ||
    typeof request.authMethodIndex !== 'number' ||
    request.authMethodIndex < 0 ||
    request.authMethodIndex > 10000
  )
    throw new Error('OAuth intent invalid');
  return { request, operationId: request.oauthOperationId };
}

export const oauthCleanupPhases = new Set<ProviderOAuthSnapshot['phase']>([
  'cancelled',
  'completed',
  'held',
  'failed',
  'cancelling',
]);

export function presentOAuthAuthorization(
  providerId: string,
  authorization: Record<string, unknown> & { authorizationUrl: string }
): OAuthPresentation {
  return {
    instructions: sanitizeOAuthInstructions(authorization.instructions as string),
    authorizationUrl: isSafeOAuthAuthorizationUrl(authorization.authorizationUrl)
      ? getCopyableOAuthAuthorizationUrl(providerId, authorization.authorizationUrl)
      : null,
  };
}
