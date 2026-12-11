import {
  isLoopbackHostname,
  isPrivateNetworkHostname,
  isUnusableNetworkHostname,
} from '@shared/utils/networkHost';

import type { GetTokManagedBinding } from '../../contracts';

export class GatewayValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GatewayValidationError';
  }
}

export interface GatewayProfile {
  id: string;
  displayName: string;
  baseUrl: string;
  allowPrivateNetwork: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface GatewayBindingSnapshot {
  /** Original saved-roster selection; never inferred from a colliding team name. */
  ownershipSelection?: string;
  profileId: string;
  apiKeyRef: string;
  gatewayUsageRef: string;
  boundAt: string;
  model?: string;
  draftOwner?: string;
}

export interface GatewayBindingDraftChange {
  kind: 'replacement' | 'detach';
  previous?: GatewayBindingSnapshot;
}

/** A later decrease in OS uptime proves this exact legacy receipt outlived its writer's boot. */
export interface GatewayLegacyDraftObservation {
  ownerId: string;
  gatewayUsageRef: string;
  receiptAt: string;
  systemUptimeSeconds: number;
}

export function readGatewayLegacyDraftObservation(
  value: unknown,
  ownerId: string | undefined,
  gatewayUsageRef: string,
  receiptAt: string
): GatewayLegacyDraftObservation | undefined {
  if (!ownerId || !value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Partial<GatewayLegacyDraftObservation>;
  if (
    record.ownerId !== ownerId ||
    record.gatewayUsageRef !== gatewayUsageRef ||
    record.receiptAt !== receiptAt ||
    typeof record.systemUptimeSeconds !== 'number' ||
    !Number.isFinite(record.systemUptimeSeconds) ||
    record.systemUptimeSeconds < 0
  )
    return undefined;
  return { ownerId, gatewayUsageRef, receiptAt, systemUptimeSeconds: record.systemUptimeSeconds };
}

export interface MemberGatewayBinding {
  /** Original saved-roster selection; never inferred from a colliding team name. */
  ownershipSelection?: string;
  teamName: string;
  memberName: string;
  profileId: string;
  apiKeyRef: string;
  gatewayUsageRef: string;
  boundAt: string;
  /** Provisional allocation owned by an Electron renderer document. */
  draftOwner?: string;
  legacyDraftObservation?: GatewayLegacyDraftObservation;
  /** Main-owned rollback evidence for an uncommitted provider/model choice. */
  draftChange?: GatewayBindingDraftChange;
}

/** Persisted per-record derivation parameters for a gateway secret fingerprint. */
export interface SecretFingerprintKdf {
  version: 1;
  salt: string;
}

/** Exact save-only Host intent captured before dispatch while this funding receipt is owned. */
export interface GatewayHostCreationReceipt {
  ownerResourceRef: string;
  contextId: string;
  commandId: string;
  payloadJson: string;
  teamName: string;
  memberName: string;
  gatewayUsageRef: string;
  boundAt: string;
}

export function readGatewayHostCreationReceipt(value: unknown): GatewayHostCreationReceipt {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid Host gateway creation receipt.');
  const record = value as Record<string, unknown>;
  const keys = [
    'ownerResourceRef',
    'contextId',
    'commandId',
    'payloadJson',
    'teamName',
    'memberName',
    'gatewayUsageRef',
    'boundAt',
  ] as const;
  for (const key of keys)
    if (typeof record[key] !== 'string' || !record[key].trim() || record[key].includes('\0'))
      throw new Error('Invalid Host gateway creation receipt.');
  return Object.fromEntries(
    keys.map((key) => [key, record[key]])
  ) as unknown as GatewayHostCreationReceipt;
}

export interface GatewayUsageSource {
  /** Original saved-roster selection; never inferred from a colliding team name. */
  ownershipSelection?: string;
  hostCreation?: GatewayHostCreationReceipt;
  fundingSource?: 'gettok' | 'other';
  managed?: GetTokManagedBinding;
  gatewayUsageRef: string;
  canonicalEndpoint: string;
  allowPrivateNetwork: boolean;
  keyFingerprint: string;
  /** Versioned per-record KDF; absent only on legacy records awaiting explicit re-entry. */
  keyFingerprintKdf?: SecretFingerprintKdf;
  secretStorageRef: string;
  teamName: string;
  memberName: string;
  agentId?: string;
  firstUsageDay: string;
  createdAt: string;
  lastBoundAt: string;
  /** Exact issued receipt watermark, independent of the wall-clock observation. */
  lastIssuedBoundAt?: string;
  lastUnboundAt?: string;
  /** No saved roster or launch has consumed this newly allocated source yet. */
  draftOnly?: boolean;
  draftOwner?: string;
  legacyDraftObservation?: GatewayLegacyDraftObservation;
  hasActiveBinding: boolean;
  hasRuntimeArtifact: boolean;
  runtimeArtifactRetiredAt?: string;
}

export interface GatewayPurgeRetirementIntent {
  commandId: string;
  teamName: string;
  expectedRevision: string;
  ownerResourceRef: string;
  contextId: string;
  handleId: string;
  receipts: Pick<MemberGatewayBinding, 'memberName' | 'gatewayUsageRef' | 'boundAt'>[];
}

export interface GatewayProviderState {
  schemaVersion: 1 | 2;
  profiles: GatewayProfile[];
  bindings: MemberGatewayBinding[];
  sources: GatewayUsageSource[];
  /** Last issued binding timestamp retained after provisional source deletion. */
  bindingWatermarks?: Record<string, string>;
  /** Exact, durable cleanup intents for confirmed logical-team purges. */
  pendingTeamRetirements?: GatewayPurgeRetirementIntent[];
}

export interface GatewayConnectionSpec {
  profileId: string;
  baseUrl: string;
  allowPrivateNetwork: boolean;
  credentialRef: string;
  model?: string;
}

export interface NormalizeGatewayBaseUrlInput {
  baseUrl: string;
  allowPrivateNetwork?: boolean;
}

const MAX_BASE_URL_LENGTH = 2_048;

/** Canonicalizes a gateway root: no credentials/query/hash, no trailing slash and at most one `/v1`. */
export function normalizeGatewayBaseUrl(input: NormalizeGatewayBaseUrlInput): string {
  const raw = input.baseUrl.trim();
  if (!raw) {
    throw new GatewayValidationError('Enter a gateway URL.');
  }
  if (raw.length > MAX_BASE_URL_LENGTH) {
    throw new GatewayValidationError('Gateway URL is too long.');
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new GatewayValidationError('Enter a valid gateway URL.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new GatewayValidationError('Gateway URL must use HTTP or HTTPS.');
  }
  if (url.username || url.password) {
    throw new GatewayValidationError('Credentials are not allowed in the gateway URL.');
  }
  if (url.search || url.hash) {
    throw new GatewayValidationError('Gateway URL cannot include query parameters or a fragment.');
  }
  if (isUnusableNetworkHostname(url.hostname)) {
    throw new GatewayValidationError('Gateway URL must use a reachable host.');
  }

  const loopback = isLoopbackHostname(url.hostname);
  const privateNetwork = !loopback && isPrivateNetworkHostname(url.hostname);
  if (privateNetwork && !input.allowPrivateNetwork) {
    throw new GatewayValidationError(
      'This address is on your local network. Enable local network access to use it.'
    );
  }
  if (!loopback && url.protocol !== 'https:') {
    throw new GatewayValidationError(
      'Remote gateway URLs must use HTTPS to protect model requests and API keys.'
    );
  }

  let pathname = url.pathname.replace(/\/+$/, '');
  if (pathname.endsWith('/v1')) {
    pathname = pathname.slice(0, -3).replace(/\/+$/, '');
  }
  if (pathname === '/') {
    pathname = '';
  }
  if (pathname && !pathname.startsWith('/')) {
    throw new GatewayValidationError('Enter a valid gateway URL.');
  }
  return `${url.origin}${pathname}`;
}

export function isGatewayPrivateNetworkUrl(canonicalBaseUrl: string): boolean {
  try {
    const url = new URL(canonicalBaseUrl);
    return !isLoopbackHostname(url.hostname) && isPrivateNetworkHostname(url.hostname);
  } catch {
    return false;
  }
}

export function gatewayBindingKey(teamName: string, memberName: string): string {
  return JSON.stringify([teamName, memberName]);
}

export function gatewayUsageRefInput(canonicalEndpoint: string, keyFingerprint: string): string {
  return `${canonicalEndpoint}\n${keyFingerprint}`;
}

export function utcDayAt(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function resolveGatewayConnectionSpec(input: {
  profile: Pick<GatewayProfile, 'id' | 'baseUrl' | 'allowPrivateNetwork'>;
  credentialRef: string;
  model?: string;
}): GatewayConnectionSpec {
  return {
    profileId: input.profile.id,
    baseUrl: input.profile.baseUrl,
    allowPrivateNetwork: input.profile.allowPrivateNetwork,
    credentialRef: input.credentialRef,
    ...(input.model ? { model: input.model } : {}),
  };
}

const NAME_MAX_LENGTH = 120;

export function requireGatewayName(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > NAME_MAX_LENGTH) {
    throw new GatewayValidationError(`${label} is required.`);
  }
  return trimmed;
}
