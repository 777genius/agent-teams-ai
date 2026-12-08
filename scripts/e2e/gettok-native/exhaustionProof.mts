import assert from 'node:assert/strict';

import { sendTurn } from './runtimeProof.mts';
import { invoke, nativeSnapshot, poll, type DesktopFixture } from './support.mts';

import type { GetTokSnapshot } from '../../../src/features/gateway-provider/contracts/getTok.ts';
import type { ElectronAPI } from '../../../src/shared/types/api.ts';
import type { OpenCodeRuntimeDeliveryStatus } from '../../../src/shared/types/team.ts';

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

/** Exact current-message runtime evidence is required; silence or a generic error never passes. */
export async function expectAllowanceRefusal(
  desktop: DesktopFixture,
  team: string,
  member: string,
  upstreamCallCount: () => number
): Promise<{ callsBefore: number; callsAfter: number }> {
  const callsBefore = upstreamCallCount();
  const sent = await sendTurn(
    desktop,
    team,
    member,
    'Output only this exact token: STRICT_LAUNCH_NATIVE_MUST_BE_REFUSED'
  );
  assert(sent.messageId, 'The refused turn must have its own runtime delivery identity');
  const refusal = await poll(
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
      assert.equal(delivery.messageId, sent.messageId);
      assert.notEqual(delivery.ledgerStatus, 'responded', 'An exhausted turn cannot succeed');
      const failed =
        delivery.responseState === 'session_error' ||
        delivery.ledgerStatus === 'failed_terminal' ||
        delivery.ledgerStatus === 'failed_retryable' ||
        delivery.userVisibleImpact?.state === 'error';
      if (!failed) return false;
      const messages = [
        delivery.reason,
        delivery.userVisibleImpact?.message,
        ...(delivery.diagnostics ?? []),
      ];
      const matched = allowanceRefusals.find((known) =>
        messages.some(
          (message) => message?.includes(known.code) || message?.includes(known.message)
        )
      );
      if (!matched) return false;
      // Persist only the allowlisted owner refusal, never raw runtime diagnostics.
      return {
        ...matched,
        messageId: sent.messageId,
        responseState: delivery.responseState,
        ledgerStatus: delivery.ledgerStatus,
      };
    }
  );
  const callsAfter = upstreamCallCount();
  assert.equal(callsAfter, callsBefore);
  await desktop.evidence('native-exhaustion-refusal.json', {
    member,
    refusal,
    callsBefore,
    callsAfter,
    observedAt: new Date().toISOString(),
  });
  return { callsBefore, callsAfter };
}
