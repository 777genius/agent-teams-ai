import assert from 'node:assert/strict';

import { invoke, nativeSnapshot, poll, type DesktopFixture } from './support.mts';

import type { GetTokSnapshot } from '../../../src/features/gateway-provider/contracts/getTok.ts';
import type { ElectronAPI } from '../../../src/shared/types/api.ts';
import type { OpenCodeRuntimeDeliveryStatus, SendMessageResult } from '../../../src/shared/types/team.ts';

const allowanceRefusals = [
  { code: 'USAGE_LIMIT_EXCEEDED', message: 'monthly usage limit exceeded' },
  {
    code: 'NATIVE_ALLOWANCE_UNAVAILABLE',
    message: 'The paid allowance or accepted-request capacity is unavailable.',
  },
] as const;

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

/** Match only the two explicit, owner-defined native allowance refusal contracts. */
function matchedAllowanceRefusal(
  delivery: NonNullable<SendMessageResult['runtimeDelivery']> | undefined
) {
  if (!delivery) return undefined;
  const messages = [
    delivery.reason,
    delivery.userVisibleImpact?.message,
    ...(delivery.diagnostics ?? []),
  ];
  return allowanceRefusals.find((known) =>
    messages.some(
      (message) => message?.includes(known.code) || message?.includes(known.message)
    )
  );
}

/** Exact current-message runtime evidence is required; silence or a generic error never passes. */
export async function expectAllowanceRefusal(
  desktop: DesktopFixture,
  team: string,
  upstreamCallCount: () => number
): Promise<{ callsBefore: number; callsAfter: number }> {
  const callsBefore = upstreamCallCount();
  const sent = await invoke<SendMessageResult>(desktop.page, 'teams', 'sendMessage', team, {
    member: 'team-lead',
    text: 'Output only this exact token: STRICT_LAUNCH_NATIVE_MUST_BE_REFUSED',
    from: 'user',
  });
  assert(sent.messageId, 'The refused turn must have its own runtime delivery identity');
  const immediate = matchedAllowanceRefusal(sent.runtimeDelivery);
  // Persist only allowlisted classification and state. Never retain raw diagnostics or prompt data.
  await desktop.evidence('native-exhaustion-send-result.json', {
    messageId: sent.messageId,
    deliveredToInbox: sent.deliveredToInbox,
    deliveredViaStdin: sent.deliveredViaStdin === true,
    runtimeDelivery: sent.runtimeDelivery
      ? {
          attempted: sent.runtimeDelivery.attempted,
          delivered: sent.runtimeDelivery.delivered,
          accepted: sent.runtimeDelivery.accepted,
          responseState: sent.runtimeDelivery.responseState,
          ledgerStatus: sent.runtimeDelivery.ledgerStatus,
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
  const lastDelivery: { current: OpenCodeRuntimeDeliveryStatus | null } = { current: null };
  let refusal: { code: string; message: string; messageId: string; responseState?: string; ledgerStatus?: string };
  try {
    refusal = await poll(
      'current lead turn receives the native allowance refusal',
      async () => {
        assert.equal(
          upstreamCallCount(),
          callsBefore,
          'Exhausted native inference must not dispatch upstream or fall back to ordinary funding'
        );
        const delivery = await invoke<OpenCodeRuntimeDeliveryStatus | null>(
          desktop.page,
          'teams',
          'getOpenCodeRuntimeDeliveryStatus',
          team,
          sent.messageId
        );
        if (!delivery) return false;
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
      }
    );
  } catch (error) {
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
    observedAt: new Date().toISOString(),
  });
  return { callsBefore, callsAfter };
}
