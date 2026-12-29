import type { GetTokSnapshot } from '../../contracts';
import type { GetTokLocalState } from '../infrastructure/JsonGetTokConnectionStore';
import type { NativeTokenResult } from '@get-tok/native-client';

const CAPABILITIES = ['subscription:read', 'models:read', 'usage:read', 'recipients:manage'];

/** Restore eligibility from durable custody, preserving an earlier server-required sign-in. */
export function restoredConnection(
  local: GetTokLocalState,
  tokenRefreshes: Pick<ReadonlyMap<string, unknown>, 'has'>,
  priorReauthGrantId?: string
): Pick<GetTokSnapshot, 'phase' | 'accountId'> {
  const current = local.currentGrantId ? local.connections[local.currentGrantId] : undefined;
  const usable = current && !current.revoked && !current.revocationPending;
  const refreshUnknown = current?.refreshUnknown && !tokenRefreshes.has(local.currentGrantId!);
  return {
    phase:
      local.enrollment ||
      (usable &&
        (refreshUnknown ||
          (priorReauthGrantId !== undefined && local.currentGrantId === priorReauthGrantId)))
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
    throw new Error('Agent Teams AI subscription client permissions are incompatible.');
}
