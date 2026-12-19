import { NativeClientError } from '@get-tok/native-client';

import { getTokWithdrawalMessage } from './reconcileGetTokRevocations';

import type { GetTokSnapshot } from '../../contracts';
import type { JsonGetTokConnectionStore } from '../infrastructure/JsonGetTokConnectionStore';
import type { createNativeClient, NativeTokenResult } from '@get-tok/native-client';
interface ObservedRefresh {
  grantId: string;
  accountId: string;
  revision: number;
}
export interface GetTokRefreshState {
  observedRefresh?: ObservedRefresh;
  enrollmentHeld?: boolean;
  deniedGrant?: ObservedRefresh;
  withdrawalNeedsAction?: boolean;
}
interface RefreshContext {
  state: GetTokRefreshState;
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
      if (current() && !context.state.withdrawalNeedsAction)
        context.publish({
          message:
            'Agent Teams AI subscription participant cleanup is pending and will be retried.',
        });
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
  if (local.enrollment && !context.hasAttempt()) {
    context.state.enrollmentHeld = true;
    context.publish({ phase: 'reauth_required', stale: true });
    return;
  }
  const grantId = local.currentGrantId;
  const current = grantId ? local.connections[grantId] : undefined;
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
    if (!local.enrollment && !current.revoked && !current.revocationPending)
      context.state.observedRefresh = {
        grantId,
        accountId: current.accountId,
        revision: current.revision,
      };
    context.publish({ phase: 'reauth_required', stale: true });
    return;
  }
  const observed = context.state.observedRefresh;
  const denied = context.state.deniedGrant;
  const stillDenied =
    denied &&
    grantId === denied.grantId &&
    current?.accountId === denied.accountId &&
    current.revision <= denied.revision;
  const recovered =
    current &&
    !current.refreshUnknown &&
    !current.revoked &&
    !current.revocationPending &&
    !local.enrollment &&
    !stillDenied &&
    (context.state.enrollmentHeld ||
      denied ||
      (observed &&
        (grantId !== observed.grantId ||
          current.accountId !== observed.accountId ||
          current.revision >= observed.revision)));
  if (stillDenied && !context.hasAttempt()) {
    context.publish({ phase: 'reauth_required', stale: true });
    return;
  }
  if (
    !grantId ||
    context.snapshot().phase === 'authorizing' ||
    (context.snapshot().phase === 'reauth_required' && !recovered)
  )
    return;
  // Keep the refusal published until token() confirms exact durable custody
  // and the server confirms the same grant. Never replay an uncertain token.
  const generation = context.getGeneration();
  let requestedGrant: ObservedRefresh | undefined;
  context.publish({ refreshing: true });
  try {
    const token = await context.token(grantId);
    requestedGrant = {
      grantId,
      accountId: token.connection.accountId,
      revision: token.connection.revision,
    };
    const [status, models] = await Promise.all([
      context.deps.client.status(token.accessToken),
      context.deps.client.models(token.accessToken),
    ]);
    await context.assertCurrent(grantId, generation);
    if (status.accountId !== token.connection.accountId || status.grantId !== grantId)
      throw new Error('Agent Teams AI subscription status ownership changed.');
    context.state.observedRefresh = undefined;
    context.state.enrollmentHeld = false;
    context.state.deniedGrant = undefined;
    context.publish({
      phase: 'connected',
      accountId: status.accountId,
      stale: false,
      message: Object.values(local.connections).some((item) => item.revocationPending)
        ? getTokWithdrawalMessage(context.state.withdrawalNeedsAction)
        : null,
      status: {
        observedAt: status.observedAt,
        available: status.available,
        reason: status.reason,
        subscription: status.subscription
          ? {
              id: status.subscription.id,
              planId: status.subscription.planId,
              planName: status.subscription.planName,
              status: status.subscription.status,
              startsAt: status.subscription.startsAt,
              endsAt: status.subscription.endsAt,
              renewalStatus: status.subscription.renewalStatus,
              cancellationEffectiveAt: status.subscription.cancellationEffectiveAt,
            }
          : null,
        windows: status.windows.map((window) => ({
          kind: window.kind,
          unit: window.unit,
          startsAt: window.startsAt,
          endsAt: window.endsAt,
          limit: window.limit,
          used: window.used,
          remaining: window.remaining,
          unlimited: window.unlimited,
        })),
        freshness: status.freshness,
      },
      models: models.models
        .filter((model) => model.runtimeId === 'opencode' && model.protocol === 'openai-chat')
        .map((model) => {
          // Match the model ID bounds enforced by IPC and durable recipient receipts.
          const supported =
            model.id.trim().length > 0 && model.id.length <= 256 && !/[\x00-\x1f]/.test(model.id);
          // Older GetTok servers may omit the optional profile label.
          const groupName = model.groupName;
          return {
            id: model.id,
            displayName: model.displayName,
            groupId: model.groupId,
            groupName:
              typeof groupName === 'string' &&
              groupName.trim().length > 0 &&
              groupName.trim().length <= 120 &&
              !/[\x00-\x1f]/.test(groupName)
                ? groupName.trim()
                : undefined,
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
      if (denied && requestedGrant) {
        context.state.deniedGrant = requestedGrant;
        context.state.observedRefresh = undefined;
      }
      context.publish({
        ...(denied ? { phase: 'reauth_required' as const } : {}),
        stale: true,
        message: context.state.withdrawalNeedsAction
          ? getTokWithdrawalMessage(true)
          : context.snapshot().status
            ? 'Could not update Agent Teams AI subscription. The last known status is shown.'
            : 'Could not load Agent Teams AI subscription status. Refresh to retry.',
      });
    }
  } finally {
    if (generation === context.getGeneration()) context.publish({ refreshing: false });
  }
}
