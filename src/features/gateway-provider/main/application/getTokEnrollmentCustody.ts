import type { GetTokCredentialStore } from '../infrastructure/getTokCredentialStore';
import type { JsonGetTokConnectionStore } from '../infrastructure/JsonGetTokConnectionStore';
import type { createNativeClient, NativeTokenResult } from '@get-tok/native-client';

/** Called under the existing enrollment and credential locks, including after cancellation. */
export async function saveGetTokEnrollmentCredentials(
  deps: {
    credentials: GetTokCredentialStore;
    store: JsonGetTokConnectionStore;
    client: Pick<ReturnType<typeof createNativeClient>, 'revoke'>;
  },
  token: NativeTokenResult,
  enrollmentId: string
): Promise<'stored' | 'revoked'> {
  try {
    await deps.credentials.save(token);
    return 'stored';
  } catch {
    // A strict write can fail after rename. Confirm visible custody before
    // withdrawing a token that may already have been durably stored.
    const { grantId, accountId, revision, installationId } = token.connection;
    const stored = await deps.credentials.read(grantId).catch(() => undefined);
    const sameOwner =
      stored?.connection.grantId === grantId &&
      stored.connection.accountId === accountId &&
      stored.connection.installationId === installationId;
    if (
      sameOwner &&
      stored.connection.revision === revision &&
      stored.accessToken === token.accessToken &&
      stored.refreshToken === token.refreshToken &&
      stored.expiresAt === token.expiresAt
    )
      return 'stored';

    // A confirmed absence or strictly older same-owner credential proves that
    // the just-issued replacement lacks custody. Unknown or successor custody
    // must remain untouched: withdrawing that grant could revoke a newer login.
    if (stored !== null && !(sameOwner && stored.connection.revision < revision)) {
      await deps.store
        .mutate((state) => {
          if (state.enrollment?.attemptId === enrollmentId) state.enrollment.phase = 'unknown';
        })
        .catch(() => undefined);
      throw new Error('Secure Agent Teams AI subscription credential custody is uncertain.');
    }
    await deps.store
      .mutate((state) => {
        const existing = state.connections[grantId];
        if (!existing || (existing.accountId === accountId && existing.revision < revision))
          state.connections[grantId] = { accountId, revision, revocationPending: true };
        const pending = state.connections[grantId];
        if (
          state.enrollment?.attemptId === enrollmentId &&
          pending?.accountId === accountId &&
          pending.revision === revision &&
          pending.revocationPending
        )
          state.enrollment.issuedGrantId = grantId;
      })
      .catch(() => undefined);
    let withdrawalConfirmed = false;
    try {
      await deps.client.revoke(token.accessToken);
      withdrawalConfirmed = true;
      const recorded = await deps.store.mutate(
        (state) => {
          const existing = state.connections[grantId];
          if (existing && (existing.accountId !== accountId || existing.revision > revision))
            return false;
          // The pending write may have failed. The confirmed remote result still
          // needs a terminal receipt so restart cannot resurrect the old selection.
          state.connections[grantId] = {
            accountId,
            revision,
            revocationPending: false,
            revoked: true,
          };
          if (state.currentGrantId === grantId) delete state.currentGrantId;
          for (const recipient of Object.values(state.recipients))
            if (recipient.grantId === grantId) recipient.phase = 'revoked';
          if (state.enrollment?.attemptId === enrollmentId) delete state.enrollment;
          return true;
        },
        { terminal: true }
      );
      if (recorded) {
        // A failed local delete remains recoverable from the terminal receipt.
        await deps.credentials.clear(grantId).catch(() => undefined);
        return 'revoked';
      }
    } catch {
      // Preserve the enrollment/withdrawal obligation when remote custody or
      // local durability cannot be confirmed. Never retry the exchange code.
      if (!withdrawalConfirmed) {
        try {
          const pending = (await deps.store.read()).connections[grantId];
          const latest = await deps.credentials.read(grantId);
          if (
            pending?.revocationPending &&
            pending.accountId === accountId &&
            pending.revision === revision &&
            (latest === null ||
              (latest.connection.grantId === grantId &&
                latest.connection.accountId === accountId &&
                latest.connection.installationId === installationId &&
                latest.connection.revision < revision))
          )
            // One bounded secure-store retry can retain withdrawal custody.
            // A possibly dispatched revoke never becomes a successful sign-in.
            await deps.credentials.save(token);
        } catch {
          // The existing pending receipt is the restart-visible user-action obligation.
        }
      }
    }
    throw new Error('Secure Agent Teams AI subscription credential storage failed.');
  }
}
