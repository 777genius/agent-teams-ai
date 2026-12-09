import type { GetTokSnapshot } from '../../contracts';
import type { GetTokCredentialStore } from '../infrastructure/getTokCredentialStore';
import type { JsonGetTokConnectionStore } from '../infrastructure/JsonGetTokConnectionStore';
import type { createNativeClient } from '@get-tok/native-client';

type Dependencies = Pick<
  {
    client: ReturnType<typeof createNativeClient>;
    store: JsonGetTokConnectionStore;
    credentials: GetTokCredentialStore;
    withCredentialLock<T>(work: () => Promise<T>): Promise<T>;
  },
  'client' | 'store' | 'credentials' | 'withCredentialLock'
>;

export async function reconcileGetTokRevocations(
  deps: Dependencies,
  serialize: <T>(action: () => Promise<T>) => Promise<T>,
  publish: (update: Partial<GetTokSnapshot>) => void,
  hasAttempt: () => boolean
): Promise<void> {
  const local = await deps.store.read();
  for (const [grantId, candidate] of Object.entries(local.connections)) {
    if (!candidate.revoked && !candidate.revocationPending) continue;
    try {
      const token = await serialize(() =>
        deps.withCredentialLock(async () => {
          const current = (await deps.store.read()).connections[grantId];
          if (current?.revoked) {
            await deps.credentials.clear(grantId);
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
          if (current.revocationQueuedForSwitch)
            await deps.store.mutate(
              (stored) => {
                delete stored.connections[grantId].revocationQueuedForSwitch;
              },
              { terminal: true }
            );
          return credential;
        })
      );
      if (!token) continue;
      await deps.client.revoke(token.accessToken);
      await serialize(() =>
        deps.withCredentialLock(async () => {
          await deps.store.mutate(
            (stored) => {
              const current = stored.connections[grantId];
              if (!current) return;
              current.revoked = true;
              current.revocationPending = false;
              delete current.revocationQueuedForSwitch;
              if (stored.currentGrantId === grantId) delete stored.currentGrantId;
              for (const recipient of Object.values(stored.recipients))
                if (recipient.grantId === grantId) recipient.phase = 'revoked';
            },
            { terminal: true }
          );
          await deps.credentials.clear(grantId);
        })
      );
    } catch {
      // Durable obligation survives network loss and restart.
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
      accountId: undefined,
      status: null,
      models: [],
      stale: true,
      refreshing: false,
      message:
        'GetTok disconnect is pending. Retry after reconnecting, or sign in to the same GetTok account to recover secure custody and finish the disconnect.',
    });
  if (!hasAttempt() && !latest.currentGrantId && latest.enrollment)
    publish({
      phase: 'reauth_required',
      accountId: undefined,
      status: null,
      models: [],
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
      status: null,
      models: [],
      stale: true,
      refreshing: false,
      message: null,
    });
}
