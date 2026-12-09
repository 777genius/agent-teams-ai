import { NativeClientError } from '@get-tok/native-client';

import type { GetTokSnapshot } from '../../contracts';
import type { JsonGetTokConnectionStore } from '../infrastructure/JsonGetTokConnectionStore';
import type { createNativeClient, NativeTokenResult } from '@get-tok/native-client';
interface ObservedRefresh {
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
  snapshot(): GetTokSnapshot;
  getGeneration(): number;
  getPollingGeneration(): number;
  getRecipientCleanup(): Promise<void> | undefined;
  setRecipientCleanup(value: Promise<void> | undefined): void;
  getObservedRefresh(): ObservedRefresh | undefined;
  setObservedRefresh(value: ObservedRefresh | undefined): void;
}

function retireUnusedInBackground(context: RefreshContext, generation: number): void {
  const retireUnused = context.deps.onRefresh;
  if (!retireUnused || context.getRecipientCleanup()) return;
  const pollingGeneration = context.getPollingGeneration();
  const accountId = context.snapshot().accountId;
  const current = () =>
    generation === context.getGeneration() &&
    pollingGeneration === context.getPollingGeneration() &&
    !context.hasAttempt() &&
    context.snapshot().phase === 'connected' &&
    context.snapshot().accountId === accountId;
  const cleanup = Promise.resolve()
    .then(() => {
      if (current()) return retireUnused();
    })
    .catch(() => {
      if (current())
        context.publish({ message: 'GetTok participant cleanup is pending and will be retried.' });
    })
    .finally(() => {
      if (context.getRecipientCleanup() === cleanup) context.setRecipientCleanup(undefined);
    });
  context.setRecipientCleanup(cleanup);
  void cleanup.catch(() => undefined);
}

export async function refreshGetTokConnection(context: RefreshContext): Promise<void> {
  await context.reconcileRevocation();
  const local = await context.deps.store.read();
  const grantId = local.currentGrantId;
  const current = grantId ? local.connections[grantId] : undefined;
  if (local.enrollment && !context.hasAttempt()) {
    // A peer can cancel an enrollment before exchange. Preserve the recovery
    // observation only for a previously connected, healthy selection; a
    // pre-existing server denial must not become a temporary hold.
    if (
      grantId &&
      current &&
      !current.revoked &&
      !current.revocationPending &&
      !current.refreshUnknown &&
      context.snapshot().phase === 'connected' &&
      context.snapshot().accountId === current.accountId
    )
      context.setObservedRefresh({
        grantId,
        accountId: current.accountId,
        revision: current.revision,
      });
    context.publish({ phase: 'reauth_required', stale: true });
    return;
  }
  if (
    current &&
    context.snapshot().accountId !== undefined &&
    context.snapshot().accountId !== current.accountId &&
    context.snapshot().phase !== 'authorizing'
  )
    context.publish({
      phase: local.enrollment ? 'reauth_required' : 'disconnected',
      accountId: undefined,
      status: null,
      models: [],
      stale: true,
    });
  if (
    grantId &&
    current?.refreshUnknown &&
    !context.hasTokenRefresh(grantId) &&
    !context.hasAttempt()
  ) {
    // A different Desktop owner may still be rotating its one-use token.
    // Remember only this temporary refusal, not a server-required sign-in.
    if (
      !local.enrollment &&
      !current.revoked &&
      !current.revocationPending &&
      (context.snapshot().phase === 'connected' ||
        context.snapshot().phase === 'disconnected' ||
        context.getObservedRefresh()?.grantId === grantId)
    )
      context.setObservedRefresh({
        grantId,
        accountId: current.accountId,
        revision: current.revision,
      });
    context.publish({ phase: 'reauth_required', stale: true });
    return;
  }
  const observed = context.getObservedRefresh();
  const recovered =
    observed &&
    grantId === observed.grantId &&
    current &&
    current.accountId === observed.accountId &&
    current.revision >= observed.revision &&
    !current.refreshUnknown &&
    !current.revoked &&
    !current.revocationPending &&
    !local.enrollment;
  if (
    !grantId ||
    context.snapshot().phase === 'authorizing' ||
    (context.snapshot().phase === 'reauth_required' && !recovered)
  )
    return;
  // Keep the refusal published until token() confirms exact durable custody
  // and the server confirms the same grant. Never replay an uncertain token.
  const generation = context.getGeneration();
  context.publish({ refreshing: true });
  try {
    const token = await context.token(grantId);
    const [status, models] = await Promise.all([
      context.deps.client.status(token.accessToken),
      context.deps.client.models(token.accessToken),
    ]);
    await context.assertCurrent(grantId, generation);
    if (status.accountId !== token.connection.accountId || status.grantId !== grantId)
      throw new Error('GetTok status ownership changed.');
    context.setObservedRefresh(undefined);
    context.publish({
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
        .map((model) => {
          // Match the model ID bounds enforced by IPC and durable recipient receipts.
          const supported =
            model.id.trim().length > 0 && model.id.length <= 256 && !/[\x00-\x1f]/.test(model.id);
          return {
            id: model.id,
            displayName: model.displayName,
            groupId: model.groupId,
            subscriptionId: model.subscriptionId,
            runtimeId: 'opencode',
            available: model.available && supported,
            reason: supported ? model.reason : 'This model is not supported in Desktop.',
          };
        }),
    });
    retireUnusedInBackground(context, generation);
  } catch (error) {
    if (generation === context.getGeneration()) {
      const denied =
        error instanceof NativeClientError && (error.status === 401 || error.status === 403);
      if (denied) context.setObservedRefresh(undefined);
      context.publish({
        ...(denied ? { phase: 'reauth_required' as const } : {}),
        stale: true,
        message: context.snapshot().status
          ? 'Could not update GetTok. The last known status is shown.'
          : 'Could not load GetTok status. Refresh to retry.',
      });
    }
  } finally {
    if (generation === context.getGeneration()) context.publish({ refreshing: false });
  }
}
