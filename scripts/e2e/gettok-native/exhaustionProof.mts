import assert from 'node:assert/strict';

import { invoke, nativeSnapshot, poll, type DesktopFixture } from './support.mts';
import { INBOX_RELAY_IN_FLIGHT_LEASE_MS } from '../../../src/shared/constants/openCodeRelayTiming.ts';

import type { GetTokSnapshot } from '../../../src/features/gateway-provider/contracts/getTok.ts';
import type { ElectronAPI } from '../../../src/shared/types/api.ts';
import type { OpenCodeRuntimeDeliveryStatus, SendMessageResult } from '../../../src/shared/types/team.ts';

/**
 * Owner-defined native allowance refusals. GetTok answers an exhausted paid
 * allowance with HTTP 402 `native_subscription_allowance_exhausted`; servers
 * before that contract used `USAGE_LIMIT_EXCEEDED`. Both keep the lowercase
 * window phrase, so a message match alone cannot tell which code was sent.
 */
const allowanceRefusals = [
  { code: 'native_subscription_allowance_exhausted', message: 'monthly usage limit exceeded' },
  { code: 'USAGE_LIMIT_EXCEEDED', message: 'monthly usage limit exceeded' },
  {
    code: 'NATIVE_ALLOWANCE_UNAVAILABLE',
    message: 'The paid allowance or accepted-request capacity is unavailable.',
  },
] as const;

type AllowanceRefusal = (typeof allowanceRefusals)[number];

export interface MatchedAllowanceRefusal {
  /** Code present in the runtime text; null when only the refusal message survived. */
  code: AllowanceRefusal['code'] | null;
  message: AllowanceRefusal['message'];
}

type RefusalText = Pick<
  NonNullable<SendMessageResult['runtimeDelivery']>,
  'reason' | 'diagnostics' | 'userVisibleImpact'
>;

/** Fresh owner status must prove exhaustion of the original purchased interval. */
export async function expectExhaustedPeriod(
  desktop: DesktopFixture,
  original: GetTokSnapshot
): Promise<GetTokSnapshot> {
  const originalPeriod = original.status?.windows.find((window) => window.kind === 'paid_period');
  const originalSubscription = original.status?.subscription;
  assert(originalPeriod && originalSubscription);
  assert.equal(Number(originalPeriod.limit), 10);
  return poll('original native paid period is exhausted', async () => {
    await desktop.page.evaluate(() =>
      (
        window as unknown as { electronAPI: ElectronAPI }
      ).electronAPI.gatewayProvider!.nativeGetTok!.refresh()
    );
    const snapshot = await nativeSnapshot(desktop.page);
    if (
      snapshot.phase !== 'connected' ||
      snapshot.stale ||
      snapshot.refreshing ||
      snapshot.status?.freshness !== 'current'
    )
      return false;
    assert.equal(snapshot.accountId, original.accountId);
    assert.equal(snapshot.status.subscription?.id, originalSubscription.id);
    const period = snapshot.status.windows.find((window) => window.kind === 'paid_period');
    assert(period && !period.unlimited);
    assert.equal(period.startsAt, originalPeriod.startsAt);
    assert.equal(period.endsAt, originalPeriod.endsAt);
    assert.equal(period.limit, originalPeriod.limit);
    if (period.used === null || Number(period.used) !== 10) return false;
    assert.notEqual(period.remaining, null);
    assert.equal(Number(period.remaining), 0);
    assert.equal(snapshot.status.available, false);
    return snapshot;
  });
}

/**
 * Match only the explicit, owner-defined native allowance refusal contracts.
 * A code that is present wins and is recorded as observed; a message-only match
 * records no code instead of attributing one the runtime never showed.
 */
export function matchedAllowanceRefusal(
  delivery: RefusalText | undefined
): MatchedAllowanceRefusal | undefined {
  if (!delivery) return undefined;
  const messages = [
    delivery.reason,
    delivery.userVisibleImpact?.message,
    ...(delivery.diagnostics ?? []),
  ];
  const byCode = allowanceRefusals.find((known) =>
    messages.some((message) => message?.includes(known.code))
  );
  if (byCode) return { code: byCode.code, message: byCode.message };
  const byMessage = allowanceRefusals.find((known) =>
    messages.some((message) => message?.includes(known.message))
  );
  return byMessage ? { code: null, message: byMessage.message } : undefined;
}

/** Resolve the status owner used by the UI when this turn is queued behind another one. */
export function getOpenCodeRuntimeDeliveryStatusMessageId(
  messageId: string,
  queuedBehindMessageId?: string | null
): string {
  return queuedBehindMessageId?.trim() || messageId;
}

/**
 * A queued relay may retain ownership for one additional caller timeout before
 * it is considered hung. A queued message must therefore outlive that lease
 * before the E2E concludes that its own delivery status was lost.
 */
export function getOpenCodeRuntimeDeliveryPollTimeoutMs(
  queuedBehindMessageId?: string | null
): number {
  return queuedBehindMessageId?.trim()
    ? INBOX_RELAY_IN_FLIGHT_LEASE_MS + 30_000
    : 120_000;
}

/** A queued turn can be checked only after its active blocker stops checking. */
export function isOpenCodeRuntimeDeliveryBlockerStillChecking(
  delivery: Pick<OpenCodeRuntimeDeliveryStatus, 'responsePending' | 'userVisibleImpact'>
): boolean {
  const state = delivery.userVisibleImpact?.state;
  return state !== undefined ? state === 'checking' : delivery.responsePending === true;
}

/**
 * A stream witness is not the durable delivery commit. The next turn must wait
 * until the previous message's own ledger record is terminal.
 */
export function isCompletedOpenCodeRuntimeDeliveryStatus(
  status: Pick<
    OpenCodeRuntimeDeliveryStatus,
    'accepted' | 'ledgerStatus' | 'responsePending'
  >
): boolean {
  return (
    status.accepted === true &&
    status.ledgerStatus === 'responded' &&
    status.responsePending === false
  );
}

/**
 * The previous lead turn must have committed its own delivery before the next
 * user turn is sent. Stream output can appear before the relay/read-commit pass
 * releases the lane; sending immediately after the output witness can otherwise
 * queue the allowance-refusal turn behind a still-active delivery.
 */
export async function expectCompletedDelivery(
  desktop: DesktopFixture,
  team: string,
  messageId: string
): Promise<OpenCodeRuntimeDeliveryStatus> {
  assert(messageId.trim(), 'A completed delivery requires the original message identity');
  const delivery = await poll(
    'previous lead turn commits its delivery before the next turn',
    async () => {
      const status = await invoke<OpenCodeRuntimeDeliveryStatus | null>(
        desktop.page,
        'teams',
        'getOpenCodeRuntimeDeliveryStatus',
        team,
        messageId
      );
      if (
        !status ||
        status.messageId !== messageId ||
        !isCompletedOpenCodeRuntimeDeliveryStatus(status)
      ) {
        return false;
      }
      return status;
    }
  );
  await desktop.evidence('native-prior-turn-delivery-settled.json', {
    messageId: delivery.messageId,
    laneId: delivery.laneId ?? null,
    accepted: delivery.accepted,
    responseState: delivery.responseState ?? null,
    ledgerStatus: delivery.ledgerStatus,
    responsePending: delivery.responsePending,
    visibleReplyMessageId: delivery.visibleReplyMessageId ?? null,
  });
  return delivery;
}

/** Exact current-message runtime evidence is required; silence or a generic error never passes. */
export async function expectAllowanceRefusal(
  desktop: DesktopFixture,
  team: string,
  member: string,
  upstreamCallCount: () => number
): Promise<{ callsBefore: number; callsAfter: number }> {
  const callsBefore = upstreamCallCount();
  const sent = await invoke<SendMessageResult>(desktop.page, 'teams', 'sendMessage', team, {
    member,
    text: 'Output only this exact token: STRICT_LAUNCH_NATIVE_MUST_BE_REFUSED',
    from: 'user',
  });
  assert(sent.messageId, 'The refused turn must have its own runtime delivery identity');
  const queuedBehindMessageId = sent.runtimeDelivery?.queuedBehindMessageId?.trim() || null;
  const statusMessageId = getOpenCodeRuntimeDeliveryStatusMessageId(
    sent.messageId,
    queuedBehindMessageId
  );
  // A queued result describes its active blocker, not the newly sent turn.
  const immediate = queuedBehindMessageId
    ? undefined
    : matchedAllowanceRefusal(sent.runtimeDelivery);
  const deliveryPollTimeoutMs = getOpenCodeRuntimeDeliveryPollTimeoutMs(queuedBehindMessageId);
  // Persist only allowlisted classification and state. Never retain raw diagnostics or prompt data.
  await desktop.evidence('native-exhaustion-send-result.json', {
    member,
    messageId: sent.messageId,
    queuedBehindMessageId,
    statusMessageId,
    deliveryPollTimeoutMs,
    deliveredToInbox: sent.deliveredToInbox,
    deliveredViaStdin: sent.deliveredViaStdin === true,
    runtimeDelivery: sent.runtimeDelivery
      ? {
          attempted: sent.runtimeDelivery.attempted,
          delivered: sent.runtimeDelivery.delivered,
          accepted: sent.runtimeDelivery.accepted,
          responseState: sent.runtimeDelivery.responseState,
          ledgerStatus: sent.runtimeDelivery.ledgerStatus,
          queuedBehindMessageId: sent.runtimeDelivery.queuedBehindMessageId ?? null,
          refusalCode: immediate?.code ?? null,
        }
      : null,
    upstreamCallsBefore: callsBefore,
    upstreamCallsAfter: upstreamCallCount(),
  });
  if (immediate) {
    const callsAfter = upstreamCallCount();
    assert.equal(
      callsAfter,
      callsBefore,
      'An immediate native allowance refusal must not dispatch upstream or fall back to ordinary funding'
    );
    assert.notEqual(sent.runtimeDelivery?.ledgerStatus, 'responded');
    await desktop.evidence('native-exhaustion-refusal.json', {
      refusal: {
        ...immediate,
        messageId: sent.messageId,
        responseState: sent.runtimeDelivery?.responseState,
        ledgerStatus: sent.runtimeDelivery?.ledgerStatus,
      },
      callsBefore,
      callsAfter,
      source: 'send-result',
      statusMessageId,
      queuedBehindMessageId,
      observedAt: new Date().toISOString(),
    });
    return { callsBefore, callsAfter };
  }
  assert(
    sent.deliveredToInbox || sent.deliveredViaStdin || sent.runtimeDelivery?.accepted,
    'The current turn must be accepted or carry an explicit allowlisted allowance refusal'
  );
  // A callback mutation is not visible to TypeScript's outer control-flow analysis.
  // Keep the last safe status in an explicit mutable holder for timeout evidence.
  const lastBlocker: { current: OpenCodeRuntimeDeliveryStatus | null } = { current: null };
  const lastDelivery: { current: OpenCodeRuntimeDeliveryStatus | null } = { current: null };
  let refusal: MatchedAllowanceRefusal & { messageId: string; responseState?: string; ledgerStatus?: string };
  try {
    refusal = await poll(
      `current ${member} turn receives the native allowance refusal`,
      async () => {
        assert.equal(
          upstreamCallCount(),
          callsBefore,
          'Exhausted native inference must not dispatch upstream or fall back to ordinary funding'
        );
        const status = await invoke<OpenCodeRuntimeDeliveryStatus | null>(
          desktop.page,
          'teams',
          'getOpenCodeRuntimeDeliveryStatus',
          team,
          statusMessageId
        );
        if (!status) return false;
        assert.equal(status.messageId, statusMessageId);
        let delivery = status;
        if (statusMessageId !== sent.messageId) {
          lastBlocker.current = status;
          if (isOpenCodeRuntimeDeliveryBlockerStillChecking(status)) return false;
          const current = await invoke<OpenCodeRuntimeDeliveryStatus | null>(
            desktop.page,
            'teams',
            'getOpenCodeRuntimeDeliveryStatus',
            team,
            sent.messageId
          );
          if (!current) return false;
          delivery = current;
        }
        lastDelivery.current = delivery;
        assert.equal(delivery.messageId, sent.messageId);
        assert.notEqual(delivery.ledgerStatus, 'responded', 'An exhausted turn cannot succeed');
        const failed =
          delivery.responseState === 'session_error' ||
          delivery.ledgerStatus === 'failed_terminal' ||
          delivery.ledgerStatus === 'failed_retryable' ||
          delivery.userVisibleImpact?.state === 'error';
        if (!failed) return false;
        const matched = matchedAllowanceRefusal(delivery);
        if (!matched) return false;
        return {
          ...matched,
          messageId: sent.messageId,
          responseState: delivery.responseState,
          ledgerStatus: delivery.ledgerStatus,
        };
      },
      deliveryPollTimeoutMs
    );
  } catch (error) {
    if (lastBlocker.current) {
      const blocker = lastBlocker.current;
      await desktop.evidence('native-exhaustion-blocker-delivery.json', {
        messageId: blocker.messageId,
        statusMessageId,
        responseState: blocker.responseState,
        ledgerStatus: blocker.ledgerStatus,
        responsePending: blocker.responsePending,
        accepted: blocker.accepted,
        queuedBehindMessageId: blocker.queuedBehindMessageId ?? null,
        userVisibleState: blocker.userVisibleImpact?.state ?? null,
        userVisibleReasonCode: blocker.userVisibleImpact?.reasonCode ?? null,
        refusalCode: matchedAllowanceRefusal(blocker)?.code ?? null,
        deliveryPollTimeoutMs,
        upstreamCallsBefore: callsBefore,
        upstreamCallsAfter: upstreamCallCount(),
      });
    }
    if (lastDelivery.current) {
      const delivery = lastDelivery.current;
      await desktop.evidence('native-exhaustion-last-delivery.json', {
        messageId: delivery.messageId,
        responseState: delivery.responseState,
        ledgerStatus: delivery.ledgerStatus,
        attempted: delivery.attempted,
        delivered: delivery.delivered,
        accepted: delivery.accepted,
        refusalCode: matchedAllowanceRefusal(delivery)?.code ?? null,
        deliveryPollTimeoutMs,
        upstreamCallsBefore: callsBefore,
        upstreamCallsAfter: upstreamCallCount(),
      });
    }
    throw error;
  }
  const callsAfter = upstreamCallCount();
  assert.equal(callsAfter, callsBefore);
  await desktop.evidence('native-exhaustion-refusal.json', {
    refusal,
    callsBefore,
    callsAfter,
    source: 'delivery-status',
    statusMessageId,
    queuedBehindMessageId,
    observedAt: new Date().toISOString(),
  });
  return { callsBefore, callsAfter };
}
