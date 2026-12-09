import { randomUUID } from 'node:crypto';

import { assertToken } from './getTokConnectionState';

import type { GetTokCredentialStore } from '../infrastructure/getTokCredentialStore';
import type { JsonGetTokConnectionStore } from '../infrastructure/JsonGetTokConnectionStore';
import type { createNativeClient, NativeTokenResult } from '@get-tok/native-client';

interface RefreshDependencies {
  client: Pick<ReturnType<typeof createNativeClient>, 'refresh'>;
  store: JsonGetTokConnectionStore;
  credentials: GetTokCredentialStore;
  withCredentialLock<T>(work: () => Promise<T>): Promise<T>;
}

/** Rotate one-use custody inside the connection controller's existing serialized operation. */
export async function refreshGetTokToken(
  deps: RefreshDependencies,
  grantId: string,
  current: NativeTokenResult,
  now: () => number,
  onReauthRequired: (attemptId: string) => void | Promise<void>
): Promise<NativeTokenResult> {
  const attemptId = randomUUID();
  let mayHaveDispatched = false;
  let intentWriteApplied = false;
  let intentRevision: number | undefined;
  let latest: NativeTokenResult | null = null;
  let rotated: NativeTokenResult | undefined;
  try {
    latest = await deps.credentials.read(grantId);
    const state = await deps.store.read();
    const receipt = state.connections[grantId];
    if (
      !latest ||
      !receipt ||
      receipt.accountId !== latest.connection.accountId ||
      receipt.revision !== latest.connection.revision ||
      receipt.refreshUnknown ||
      receipt.revocationPending ||
      receipt.revoked
    )
      throw new Error('GetTok connection changed during refresh.');
    if (Date.parse(latest.expiresAt) > now() + 30_000) return latest;
    // A restart cannot know whether this one-use refresh reached the server.
    // Persist that uncertainty before dispatch; only completed rotated custody clears it.
    await deps.store.mutate((stored) => {
      const pending = stored.connections[grantId];
      if (
        !pending ||
        pending.accountId !== latest!.connection.accountId ||
        pending.revision !== latest!.connection.revision ||
        pending.revoked ||
        pending.revocationPending ||
        pending.refreshUnknown
      )
        throw new Error('GetTok connection changed during refresh.');
      intentRevision = pending.revision;
      pending.refreshUnknown = true;
      pending.refreshAttemptId = attemptId;
      intentWriteApplied = true;
    });
    mayHaveDispatched = true;
    const next = await deps.client.refresh(latest.refreshToken);
    assertToken(next, latest.connection.installationId);
    if (
      next.connection.grantId !== grantId ||
      next.connection.accountId !== current.connection.accountId
    )
      throw new Error('GetTok refresh changed account.');
    rotated = next;
    // An exchange in another Desktop owner may have replaced this grant
    // while the one-use refresh was in flight. Share its custody fence.
    return await deps.withCredentialLock(async () => {
      const receipt = (await deps.store.read()).connections[grantId];
      if (
        !receipt ||
        receipt.accountId !== next.connection.accountId ||
        receipt.revoked ||
        receipt.revocationPending ||
        receipt.refreshAttemptId !== attemptId
      )
        throw new Error('GetTok connection changed during refresh.');
      if (receipt.revision !== intentRevision) {
        const confirmed = await deps.credentials.read(grantId);
        if (
          intentRevision !== undefined &&
          receipt.revision > intentRevision &&
          !receipt.refreshUnknown &&
          confirmed?.connection.accountId === receipt.accountId &&
          confirmed.connection.revision === receipt.revision &&
          Date.parse(confirmed.expiresAt) > now() + 30_000
        )
          return confirmed;
        throw new Error('GetTok connection changed during refresh.');
      }
      if (!receipt.refreshUnknown || next.connection.revision < receipt.revision)
        throw new Error('GetTok connection changed during refresh.');
      // Keep rotated custody even if account selection changed while waiting.
      await deps.credentials.save(next);
      await deps.store.mutate((stored) => {
        const pending = stored.connections[grantId];
        if (
          !pending ||
          pending.accountId !== receipt.accountId ||
          pending.revision !== receipt.revision ||
          !pending.refreshUnknown ||
          pending.refreshAttemptId !== attemptId ||
          pending.revoked ||
          pending.revocationPending
        )
          throw new Error('GetTok connection changed during refresh.');
        delete pending.refreshUnknown;
        delete pending.refreshAttemptId;
        pending.revision = next.connection.revision;
      });
      return next;
    });
  } catch {
    // A queued secure-store read can fail before any one-use token was
    // dispatched. Keep it retryable; never manufacture consumption.
    if (!mayHaveDispatched) {
      // atomic rename may publish the intent before a directory-sync error
      // rejects the write. We did not dispatch the one-use token; confirm a
      // durable rollback before allowing another attempt to use it.
      if (intentWriteApplied) {
        try {
          const rolledBack = await deps.store.mutate((stored) => {
            const pending = stored.connections[grantId];
            if (!pending || pending.accountId !== latest?.connection.accountId) return false;
            if (!pending.refreshUnknown) return true;
            if (pending.revision !== intentRevision || pending.refreshAttemptId !== attemptId)
              return false;
            delete pending.refreshUnknown;
            delete pending.refreshAttemptId;
            return true;
          });
          if (!rolledBack) throw new Error('GetTok connection changed during refresh.');
        } catch {
          await onReauthRequired(attemptId);
          throw new Error('GetTok sign-in is required.');
        }
      }
      throw new Error('GetTok refresh could not start. Retry the connection.');
    }
    // A newer Desktop owner may have completed an exchange while this one-use
    // refresh was in flight. Prefer that confirmed, unexpired custody over forcing
    // reauthentication; only mark the old revision unknown when no newer receipt won.
    try {
      const confirmed = await deps.withCredentialLock(async () => {
        const receipt = (await deps.store.read()).connections[grantId];
        if (
          !receipt ||
          intentRevision === undefined ||
          receipt.revision < intentRevision ||
          receipt.refreshAttemptId !== undefined ||
          receipt.refreshUnknown ||
          receipt.revoked ||
          receipt.revocationPending
        )
          return null;
        const credential = await deps.credentials.read(grantId);
        if (
          credential?.connection.accountId !== receipt.accountId ||
          credential.connection.revision !== receipt.revision ||
          Date.parse(credential.expiresAt) <= now() + 30_000
        )
          return null;
        // A rotation may retain its revision and publish the final receipt before
        // directory sync rejects. Only recover the exact response under custody.
        if (
          receipt.revision === intentRevision &&
          (!rotated ||
            credential.accessToken !== rotated.accessToken ||
            credential.refreshToken !== rotated.refreshToken ||
            credential.expiresAt !== rotated.expiresAt ||
            credential.connection.grantId !== rotated.connection.grantId ||
            credential.connection.installationId !== rotated.connection.installationId ||
            credential.connection.accountId !== rotated.connection.accountId ||
            credential.connection.revision !== rotated.connection.revision)
        )
          return null;
        return credential;
      });
      if (confirmed) return confirmed;
    } catch {
      // Keep the original uncertainty path below if the newer custody cannot be confirmed.
    }
    const markedUnknown = await deps.store.mutate((stored) => {
      const pending = stored.connections[grantId];
      if (
        pending &&
        stored.currentGrantId === grantId &&
        pending.accountId === latest?.connection.accountId &&
        pending.revision === intentRevision &&
        pending.refreshAttemptId === attemptId
      ) {
        pending.refreshUnknown = true;
        return true;
      }
      return false;
    });
    if (markedUnknown) await onReauthRequired(attemptId);
    throw new Error('GetTok sign-in is required.');
  }
}
