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

export function getTokWithdrawalMessage(needsAction?: boolean): string {
  if (needsAction === undefined)
    return 'A previous Agent Teams AI subscription disconnect is pending. Its secure credential is being checked.';
  return needsAction
    ? 'A previous Agent Teams AI subscription disconnect needs your help. Unlock your system keychain and retry. If the credential cannot be recovered, sign in to the same Agent Teams AI account or revoke this installation in Agent Teams AI.'
    : 'The previous Agent Teams AI account is still disconnecting. Its saved history is retained; cleanup will retry automatically.';
}

export async function reconcileGetTokRevocations(
  deps: Dependencies,
  serialize: <T>(action: () => Promise<T>) => Promise<T>,
  publish: (update: Partial<GetTokSnapshot>) => void,
  hasAttempt: () => boolean,
  reportCustody: (needsAction: boolean) => void
): Promise<void> {
  const local = await deps.store.read();
  const confirmedCustody = new Map<string, { accountId: string; revision: number }>();
  if (Object.values(local.connections).some((connection) => connection.revoked)) {
    try {
      await serialize(() =>
        deps.withCredentialLock(async () => {
          const state = await deps.store.read();
          const revoked = Object.entries(state.connections)
            .filter(([, connection]) => connection.revoked)
            .map(([grantId]) => grantId);
          await deps.credentials.clearMany(revoked);
        })
      );
    } catch {
      // Retained revoked receipts retry credential deletion in the next pass.
    }
  }
  for (const [grantId, candidate] of Object.entries(local.connections)) {
    if (candidate.revoked || !candidate.revocationPending) continue;
    try {
      const token = await serialize(() =>
        deps.withCredentialLock(async () => {
          const state = await deps.store.read();
          const current = state.connections[grantId];
          if (current?.revoked || !current?.revocationPending) return;
          const credential = await deps.credentials.read(grantId);
          if (
            !credential ||
            credential.connection.grantId !== grantId ||
            credential.connection.accountId !== current.accountId ||
            credential.connection.revision !== current.revision ||
            credential.connection.installationId !== state.installationId
          )
            return;
          confirmedCustody.set(grantId, {
            accountId: current.accountId,
            revision: current.revision,
          });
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
              if (
                stored.enrollment?.issuedGrantId === grantId &&
                stored.enrollment.phase === 'unknown'
              )
                delete stored.enrollment;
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
  const pending = Object.entries(latest.connections).filter(([, item]) => item.revocationPending);
  const needsAction = pending.some(([grantId, item]) => {
    const confirmed = confirmedCustody.get(grantId);
    return (
      !confirmed || confirmed.accountId !== item.accountId || confirmed.revision !== item.revision
    );
  });
  reportCustody(needsAction);
  if (!hasAttempt() && latest.currentGrantId && needsAction)
    publish({ message: getTokWithdrawalMessage(true) });
  if (!hasAttempt() && !latest.currentGrantId && pending.length)
    publish({
      phase: 'revocation_pending',
      accountId: undefined,
      status: null,
      models: [],
      stale: true,
      refreshing: false,
      message: getTokWithdrawalMessage(needsAction),
    });
  if (!hasAttempt() && !latest.currentGrantId && latest.enrollment)
    publish({
      phase: 'reauth_required',
      accountId: undefined,
      status: null,
      models: [],
      stale: true,
      refreshing: false,
      message: needsAction
        ? getTokWithdrawalMessage(true)
        : 'An earlier sign-in result is unknown. Sign in again to recover it, or revoke this installation in Agent Teams AI.',
    });
  if (!hasAttempt() && !latest.currentGrantId && !latest.enrollment && !pending.length)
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
