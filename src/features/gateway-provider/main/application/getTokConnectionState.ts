import type { GetTokSnapshot } from '../../contracts';
import type { GetTokLocalState } from '../infrastructure/JsonGetTokConnectionStore';
import type { NativeTokenResult } from '@get-tok/native-client';

export function markGetTokGrantRevoked(
  state: GetTokLocalState,
  grantId: string,
  accountId: string,
  revision: number,
  enrollmentId: string
): void {
  state.connections[grantId] = {
    accountId,
    revision,
    revocationPending: false,
    revoked: true,
  };
  if (state.currentGrantId === grantId) delete state.currentGrantId;
  for (const recipient of Object.values(state.recipients)) {
    if (recipient.grantId === grantId) recipient.phase = 'revoked';
  }
  // Only this enrollment is resolved; another Desktop may already be exchanging.
  if (state.enrollment?.operationId === enrollmentId) delete state.enrollment;
}

export function markCurrentGetTokGrantRevocationPending(
  state: GetTokLocalState,
  expectedAccountId: string
): void {
  const grantId = state.currentGrantId;
  if (!grantId) return;
  const current = state.connections[grantId];
  if (!current || current.accountId !== expectedAccountId)
    throw new Error('GetTok account changed before disconnect. Refresh and retry.');
  current.revocationPending = true;
  delete state.currentGrantId;
}

const CAPABILITIES = ['subscription:read', 'models:read', 'usage:read', 'recipients:manage'];

/** Restore eligibility from durable custody, preserving an earlier server-required sign-in. */
export function restoredConnection(
  local: GetTokLocalState,
  tokenRefreshes: Pick<ReadonlyMap<string, unknown>, 'has'>,
  priorPhase?: GetTokSnapshot['phase'],
  priorGrantId?: string
): Pick<GetTokSnapshot, 'phase' | 'accountId'> {
  const current = local.currentGrantId ? local.connections[local.currentGrantId] : undefined;
  const usable = current && !current.revoked && !current.revocationPending;
  const refreshUnknown = current?.refreshUnknown && !tokenRefreshes.has(local.currentGrantId!);
  return {
    phase:
      local.enrollment ||
      (usable &&
        (refreshUnknown ||
          (priorPhase === 'reauth_required' && local.currentGrantId === priorGrantId)))
        ? 'reauth_required'
        : usable
          ? 'connected'
          : Object.values(local.connections).some((connection) => connection.revocationPending)
            ? 'revocation_pending'
            : 'disconnected',
    accountId: usable ? current.accountId : undefined,
  };
}
export function assertToken(token: NativeTokenResult, installationId: string) {
  if (
    token.contractVersion !== 1 ||
    !token.connection.accountId ||
    !token.connection.grantId ||
    token.connection.installationId !== installationId ||
    !CAPABILITIES.every((capability) => token.connection.capabilities.includes(capability)) ||
    !Number.isFinite(Date.parse(token.expiresAt))
  )
    throw new Error('GetTok client permissions are incompatible.');
}
