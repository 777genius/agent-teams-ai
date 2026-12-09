import { NativeClientError } from '@get-tok/native-client';

import type { GetTokSnapshot } from '../../contracts';
import type { JsonGetTokConnectionStore } from '../infrastructure/JsonGetTokConnectionStore';
import type { createNativeClient, NativeTokenResult } from '@get-tok/native-client';

interface ReauthGrant {
  grantId: string;
  accountId: string;
  revision: number;
}

interface RefreshContext {
  deps: {
    store: JsonGetTokConnectionStore;
    client: Pick<ReturnType<typeof createNativeClient>, 'status' | 'models'>;
    onRefresh?(): Promise<void>;
  };
  reconcileRevocation(): Promise<void>;
  token(grantId: string): Promise<NativeTokenResult>;
  assertCurrent(grantId: string, generation: number): Promise<unknown>;
  publish(update: Partial<GetTokSnapshot>): void;
  hasAttempt(): boolean;
  hasTokenRefresh(grantId: string): boolean;
  getPhase(): GetTokSnapshot['phase'];
  getStatus(): GetTokSnapshot['status'];
  getGeneration(): number;
  getReauthRequiredGrant(): ReauthGrant | undefined;
  setReauthRequiredGrant(grant: ReauthGrant | undefined): void;
}

export async function refreshGetTokConnection({
  deps,
  reconcileRevocation,
  token: readToken,
  assertCurrent,
  publish,
  hasAttempt,
  hasTokenRefresh,
  getPhase,
  getStatus,
  getGeneration,
  getReauthRequiredGrant,
  setReauthRequiredGrant,
}: RefreshContext): Promise<void> {
  await reconcileRevocation();
  const local = await deps.store.read();
  const grantId = local.currentGrantId;
  const connection = grantId ? local.connections[grantId] : undefined;
  if (local.enrollment && !hasAttempt()) return;
  if (grantId && connection?.refreshUnknown && !hasTokenRefresh(grantId) && !hasAttempt()) {
    setReauthRequiredGrant({
      grantId,
      accountId: connection.accountId,
      revision: connection.revision,
    });
    publish({ phase: 'reauth_required', stale: true });
    return;
  }
  if (!grantId || getPhase() === 'authorizing') return;
  if (getPhase() === 'reauth_required') {
    const previous = getReauthRequiredGrant();
    const unchanged =
      previous?.grantId === grantId &&
      previous.accountId === connection?.accountId &&
      previous.revision === connection?.revision;
    if (unchanged) return;
    // A different durable grant/revision may have been committed by another
    // Desktop process. Reconcile it instead of pinning this window to stale UI.
    setReauthRequiredGrant(undefined);
  }
  const generation = getGeneration();
  publish({ refreshing: true });
  try {
    const token = await readToken(grantId);
    const [status, models] = await Promise.all([
      deps.client.status(token.accessToken),
      deps.client.models(token.accessToken),
    ]);
    await assertCurrent(grantId, generation);
    if (status.accountId !== token.connection.accountId || status.grantId !== grantId)
      throw new Error('GetTok status ownership changed.');
    setReauthRequiredGrant(undefined);
    publish({
      phase: 'connected',
      accountId: status.accountId,
      stale: false,
      message: Object.values(local.connections).some((item) => item.revocationPending)
        ? 'The previous GetTok account is still disconnecting. Its saved history is retained; cleanup will retry automatically.'
        : null,
      status: {
        observedAt: status.observedAt,
        available: status.available,
        reason: status.reason,
        subscription: status.subscription,
        windows: status.windows,
        freshness: status.freshness,
      },
      models: models.models
        .filter((model) => model.runtimeId === 'opencode' && model.protocol === 'openai-chat')
        .map((model) => ({
          id: model.id,
          displayName: model.displayName,
          groupId: model.groupId,
          subscriptionId: model.subscriptionId,
          runtimeId: 'opencode',
          available: model.available,
          reason: model.reason,
        })),
    });
    await deps.onRefresh?.().catch(() => {
      if (generation === getGeneration())
        publish({ message: 'GetTok participant cleanup is pending and will be retried.' });
    });
  } catch (error) {
    if (generation === getGeneration()) {
      const requiresReauth =
        error instanceof NativeClientError && (error.status === 401 || error.status === 403);
      if (requiresReauth && connection)
        setReauthRequiredGrant({
          grantId,
          accountId: connection.accountId,
          revision: connection.revision,
        });
      publish({
        ...(requiresReauth ? { phase: 'reauth_required' as const } : {}),
        stale: true,
        message: getStatus()
          ? 'Could not update GetTok. The last known status is shown.'
          : 'Could not load GetTok status. Refresh to retry.',
      });
    }
  } finally {
    if (generation === getGeneration()) publish({ refreshing: false });
  }
}
