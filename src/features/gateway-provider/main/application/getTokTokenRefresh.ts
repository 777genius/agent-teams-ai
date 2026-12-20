import { randomUUID } from 'node:crypto';

import { assertToken } from './getTokConnectionState';

import type { GetTokCredentialStore } from '../infrastructure/getTokCredentialStore';
import type {
  GetTokLocalState,
  JsonGetTokConnectionStore,
} from '../infrastructure/JsonGetTokConnectionStore';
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
  onReauthRequired: () => Promise<void> | void
): Promise<NativeTokenResult> {
  const attemptId = randomUUID();
  let mayHaveDispatched = false;
  let intentWriteApplied = false;
  let intentRevision: number | undefined;
  let latest: NativeTokenResult | null = null;
  let rotated: NativeTokenResult | undefined;
  // Call only under the shared credential fence: a newer durable receipt and
  // matching secure token together prove that an older failure is superseded.
  const newerConfirmed = async (
    receipt: GetTokLocalState['connections'][string] | undefined
  ): Promise<NativeTokenResult | null> => {
    if (
      !receipt ||
      intentRevision === undefined ||
      receipt.revision <= intentRevision ||
      receipt.refreshAttemptId !== undefined ||
      receipt.accountId !== latest?.connection.accountId ||
      receipt.refreshUnknown ||
      receipt.revoked ||
      receipt.revocationPending
    )
      return null;
    const confirmed = await deps.credentials.read(grantId);
    if (
      !confirmed ||
      confirmed.connection.grantId !== grantId ||
      confirmed.connection.accountId !== receipt.accountId ||
      confirmed.connection.revision !== receipt.revision ||
      confirmed.connection.installationId !== latest?.connection.installationId
    )
      return null;
    const expiry = Date.parse(confirmed.expiresAt);
    if (!Number.isFinite(expiry) || expiry <= now() + 30_000) return null;
    return confirmed;
  };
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
      throw new Error('Agent Teams AI subscription connection changed during refresh.');
    if (Date.parse(latest.expiresAt) > now() + 30_000) return latest;
    // A restart cannot know whether this one-use refresh reached the server.
    // Persist that uncertainty before dispatch; only completed rotated custody clears it.
    const candidate = latest;
    await deps.withCredentialLock(async () => {
      // Grant revision can remain unchanged after a successful token rotation.
      // Compare secure custody under the same fence that publishes its successor.
      const confirmed = await deps.credentials.read(grantId);
      if (
        !confirmed ||
        confirmed.refreshToken !== candidate.refreshToken ||
        confirmed.connection.accountId !== candidate.connection.accountId ||
        confirmed.connection.revision !== candidate.connection.revision ||
        confirmed.connection.installationId !== candidate.connection.installationId
      )
        throw new Error('Agent Teams AI subscription connection changed during refresh.');
      await deps.store.mutate(
        (stored) => {
          const pending = stored.connections[grantId];
          if (
            !pending ||
            pending.accountId !== candidate.connection.accountId ||
            pending.revision !== candidate.connection.revision ||
            pending.revoked ||
            pending.revocationPending ||
            pending.refreshUnknown
          )
            throw new Error('Agent Teams AI subscription connection changed during refresh.');
          intentRevision = pending.revision;
          pending.refreshUnknown = true;
          pending.refreshAttemptId = attemptId;
          intentWriteApplied = true;
        },
        { refreshIntent: true }
      );
    });
    mayHaveDispatched = true;
    const next = await deps.client.refresh(latest.refreshToken);
    rotated = next;
    assertToken(next, latest.connection.installationId);
    if (
      next.connection.grantId !== grantId ||
      next.connection.accountId !== current.connection.accountId
    )
      throw new Error('Agent Teams AI subscription refresh changed account.');
    // An exchange in another Desktop owner may have replaced this grant
    // while the one-use refresh was in flight. Share its custody fence.
    return await deps.withCredentialLock(async () => {
      const receipt = (await deps.store.read()).connections[grantId];
      if (
        !receipt ||
        receipt.accountId !== next.connection.accountId ||
        receipt.revoked ||
        receipt.revocationPending
      )
        throw new Error('Agent Teams AI subscription connection changed during refresh.');
      if (receipt.revision !== intentRevision) {
        const confirmed = await newerConfirmed(receipt);
        if (confirmed) return confirmed;
        throw new Error('Agent Teams AI subscription connection changed during refresh.');
      }
      if (
        !receipt.refreshUnknown ||
        receipt.refreshAttemptId !== attemptId ||
        next.connection.revision < receipt.revision
      )
        throw new Error('Agent Teams AI subscription connection changed during refresh.');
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
          throw new Error('Agent Teams AI subscription connection changed during refresh.');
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
            // A failed pre-rename write may never have published our marker.
            // Never clear another worker's intent, even for the same revision.
            if (!pending || pending.refreshAttemptId !== attemptId) return true;
            if (
              pending.accountId !== latest?.connection.accountId ||
              pending.revision !== intentRevision
            )
              return false;
            delete pending.refreshUnknown;
            delete pending.refreshAttemptId;
            return true;
          });
          if (!rolledBack)
            throw new Error('Agent Teams AI subscription connection changed during refresh.');
        } catch {
          // A rollback can remove our marker and then report a post-rename
          // directory-sync failure. Re-read both durable authorities before
          // requiring sign-in; only the same clean grant/revision is retryable.
          const clean = await deps
            .withCredentialLock(async () => {
              const durable = await deps.store.read();
              const receipt = durable.connections[grantId];
              if (
                !receipt ||
                !latest ||
                receipt.accountId !== latest.connection.accountId ||
                receipt.revision !== intentRevision ||
                receipt.refreshUnknown ||
                receipt.refreshAttemptId ||
                receipt.revoked ||
                receipt.revocationPending
              )
                return false;
              const token = await deps.credentials.read(grantId);
              return Boolean(
                token &&
                token.connection.grantId === grantId &&
                token.connection.accountId === receipt.accountId &&
                token.connection.revision === receipt.revision &&
                token.refreshToken === latest.refreshToken
              );
            })
            .catch(() => false);
          if (!clean) {
            await onReauthRequired();
            throw new Error('Agent Teams AI sign-in is required.');
          }
        }
      }
      throw new Error('Agent Teams AI subscription refresh could not start. Retry the connection.');
    }
    // A receipt rename may have committed and then reported a directory-sync
    // error. This is already durable custody even when the grant revision stayed
    // unchanged; confirm the exact token and cleared attempt marker before retrying.
    if (rotated && latest && intentRevision !== undefined) {
      const alreadyCommitted = await deps
        .withCredentialLock(async () => {
          const receipt = (await deps.store.read()).connections[grantId];
          if (
            !receipt ||
            receipt.accountId !== latest!.connection.accountId ||
            receipt.revision !== rotated!.connection.revision ||
            receipt.refreshUnknown ||
            receipt.refreshAttemptId ||
            receipt.revoked ||
            receipt.revocationPending
          )
            return null;
          const stored = await deps.credentials.read(grantId);
          return stored &&
            stored.connection.grantId === grantId &&
            stored.connection.accountId === receipt.accountId &&
            stored.connection.installationId === rotated!.connection.installationId &&
            stored.connection.revision === rotated!.connection.revision &&
            stored.accessToken === rotated!.accessToken &&
            stored.refreshToken === rotated!.refreshToken &&
            stored.expiresAt === rotated!.expiresAt &&
            Date.parse(stored.expiresAt) > now() + 30_000
            ? stored
            : null;
        })
        .catch(() => null);
      if (alreadyCommitted) return alreadyCommitted;
    }
    // GetTok may already have consumed the one-use token and returned its
    // successor. If the custody lock or receipt write failed afterwards, keep
    // that exact in-memory successor and retry its commit under the same fence.
    if (rotated && latest && intentRevision !== undefined) {
      const committed = await deps
        .withCredentialLock(async () => {
          const durable = await deps.store.read();
          const receipt = durable.connections[grantId];
          if (
            !receipt ||
            receipt.accountId !== latest!.connection.accountId ||
            receipt.revision !== intentRevision ||
            receipt.refreshAttemptId !== attemptId ||
            !receipt.refreshUnknown ||
            receipt.revoked ||
            receipt.revocationPending ||
            rotated!.connection.grantId !== grantId ||
            rotated!.connection.accountId !== receipt.accountId ||
            rotated!.connection.installationId !== latest!.connection.installationId ||
            rotated!.connection.revision < receipt.revision
          )
            return null;
          const stored = await deps.credentials.read(grantId);
          if (
            stored &&
            stored.connection.grantId === grantId &&
            stored.connection.accountId === receipt.accountId &&
            stored.connection.installationId === rotated!.connection.installationId &&
            stored.connection.revision === rotated!.connection.revision &&
            stored.refreshToken === rotated!.refreshToken
          ) {
            // The vault write succeeded and only its receipt publication failed.
          } else if (
            stored &&
            stored.connection.accountId === receipt.accountId &&
            stored.connection.installationId === rotated!.connection.installationId &&
            stored.connection.revision === intentRevision &&
            stored.refreshToken === latest!.refreshToken
          ) {
            await deps.credentials.save(rotated!);
          } else {
            return null;
          }
          await deps.store.mutate((state) => {
            const pending = state.connections[grantId];
            if (
              !pending ||
              pending.accountId !== receipt.accountId ||
              pending.revision !== intentRevision ||
              pending.refreshAttemptId !== attemptId ||
              !pending.refreshUnknown ||
              pending.revoked ||
              pending.revocationPending
            )
              throw new Error(
                'Agent Teams AI subscription refresh custody changed during recovery.'
              );
            pending.revision = rotated!.connection.revision;
            delete pending.refreshUnknown;
            delete pending.refreshAttemptId;
          });
          return rotated!;
        })
        .catch(() => null);
      if (committed) return committed;
    }
    // The original intent was durable before dispatch. A failure cannot
    // manufacture a marker for a successor or invalidate newer confirmed custody.
    const replacement = await deps
      .withCredentialLock(async () =>
        newerConfirmed((await deps.store.read()).connections[grantId])
      )
      .catch(() => null);
    if (replacement) return replacement;
    await onReauthRequired();
    throw new Error('Agent Teams AI sign-in is required.');
  }
}
