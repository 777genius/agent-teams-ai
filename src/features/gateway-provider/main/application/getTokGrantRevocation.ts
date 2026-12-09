import type { GetTokSnapshot } from '../../contracts';
import type { GetTokCredentialStore } from '../infrastructure/getTokCredentialStore';
import type { JsonGetTokConnectionStore } from '../infrastructure/JsonGetTokConnectionStore';
import type { createNativeClient } from '@get-tok/native-client';

interface RevocationContext {
  deps: {
    store: JsonGetTokConnectionStore;
    credentials: GetTokCredentialStore;
    client: Pick<ReturnType<typeof createNativeClient>, 'revoke'>;
  };
  serialize<T>(work: () => Promise<T>): Promise<T>;
  revokingGrants: Set<string>;
  hasAttempt(): boolean;
  publish(update: Partial<GetTokSnapshot>): void;
}

export async function reconcileGetTokRevocations({
  deps,
  serialize,
  revokingGrants,
  hasAttempt,
  publish,
}: RevocationContext): Promise<void> {
  const local = await deps.store.read();
  for (const [grantId, candidate] of Object.entries(local.connections)) {
    if (!candidate.revoked && !candidate.revocationPending) continue;
    try {
      // Claim only this grant alongside selection and custody commits. The
      // remote request runs outside the queue so unrelated accounts can proceed.
      const token = await serialize(async () => {
        const current = (await deps.store.read()).connections[grantId];
        if (current?.revoked) {
          await deps.credentials.clear(grantId);
          revokingGrants.delete(grantId);
          return;
        }
        if (!current?.revocationPending) return;
        const credential = await deps.credentials.read(grantId);
        if (
          !credential ||
          credential.connection.grantId !== grantId ||
          credential.connection.accountId !== current.accountId
        )
          return;
        revokingGrants.add(grantId);
        return credential;
      });
      if (!token) continue;
      await deps.client.revoke(token.accessToken);
      await serialize(async () => {
        await deps.store.mutate(
          (stored) => {
            const current = stored.connections[grantId];
            if (!current) return;
            current.revoked = true;
            current.revocationPending = false;
            if (stored.currentGrantId === grantId) delete stored.currentGrantId;
            for (const recipient of Object.values(stored.recipients))
              if (recipient.grantId === grantId) recipient.phase = 'revoked';
          },
          { terminal: true }
        );
        await deps.credentials.clear(grantId);
        revokingGrants.delete(grantId);
      });
    } catch {
      /* Durable obligation survives network loss and restart. */
    }
  }
  const latest = await deps.store.read();
  if (
    !hasAttempt() &&
    !latest.currentGrantId &&
    Object.values(latest.connections).some((item) => item.revocationPending)
  )
    publish({
      phase: 'revocation_pending',
      stale: true,
      refreshing: false,
      message:
        'GetTok disconnect is pending. Retry after reconnecting, or sign in to the same GetTok account to recover secure custody and finish the disconnect.',
    });
  if (!hasAttempt() && !latest.currentGrantId && latest.enrollment)
    publish({
      phase: 'reauth_required',
      accountId: undefined,
      stale: true,
      refreshing: false,
      message:
        'An earlier sign-in result is unknown. Sign in again to recover it, or revoke this installation in GetTok.',
    });
  if (
    !hasAttempt() &&
    !latest.currentGrantId &&
    !latest.enrollment &&
    !Object.values(latest.connections).some((item) => item.revocationPending)
  )
    publish({
      phase: 'disconnected',
      accountId: undefined,
      stale: true,
      refreshing: false,
      message: null,
    });
}
