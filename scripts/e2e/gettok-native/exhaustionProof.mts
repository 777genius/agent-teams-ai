import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';

import { nativeRequestIdPattern, readCurrentNativeDenialRequestId } from './nativeDenialProof.mts';
import { sendTurn } from './runtimeProof.mts';
import { invoke, invokeBounded, nativeSnapshot, poll, type DesktopFixture } from './support.mts';
import { parseHostTeamSelectionKey } from '../../../src/features/agent-backend/contracts/teamSelection.ts';

import type {
  BackendCommandReceipt,
  BackendOperationResult,
  BackendRuntimeSnapshot,
} from '../../../src/features/agent-backend/contracts/operations.ts';
import type { GetTokSnapshot } from '../../../src/features/gateway-provider/contracts/getTok.ts';
import type { ElectronAPI } from '../../../src/shared/types/api.ts';
import type { OpenCodeRuntimeDeliveryStatus } from '../../../src/shared/types/team.ts';
import { INBOX_RELAY_IN_FLIGHT_LEASE_MS } from '../../../src/shared/constants/openCodeRelayTiming.ts';

/**
 * exhaustionProof.mts qualifies paid-period exhaustion through the current Host
 * input and the original GetTok server's refusal observation. The message
 * receipt fixes the participant, generation and input identity, while the server
 * file supplies the exact committed response UUID, terminal HTTP status and native
 * allowance code. Prior messages and nearby failures cannot establish that
 * this attempted input was refused by its purchased native allowance.
 *
 * Owner status independently checks the same account, subscription and paid
 * interval, including positive remaining limits in other windows. Successful
 * turns must commit their durable delivery before the next input is attempted.
 * Refusal qualification also checks that no new upstream inference arrived, so
 * the proof retains both the rejected attempt and its original funding route.
 */

/**
 * readNativeDenialWitness qualifies the bounded private observation for one
 * current refused message. Callers join the original native APIError response UUID to
 * the original server witness within the attempted turn's time window; an absent or older file
 * remains unavailable evidence. The complete record must contain only its four
 * public fields, HTTP 402 and the pinned native-subscription exhaustion code.
 * Generic billing failures and retryable capacity errors cannot establish the
 * purchased-period refusal even when they occur near the same Host input.
 */
export async function readNativeDenialWitness(
  filename: string,
  requestId: string,
  since: number
): Promise<{ requestId: string; status: 402; code: string; observedAt: string } | null> {
  assert(nativeRequestIdPattern.test(requestId));
  let raw: string;
  try {
    const metadata = await lstat(filename);
    assert(metadata.isFile() && metadata.size <= 2048, 'Invalid bounded denial witness');
    if (process.platform !== 'win32') assert.equal(metadata.mode & 0o077, 0);
    raw = await readFile(filename, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  let observed: Record<string, unknown>;
  try {
    observed = JSON.parse(raw) as Record<string, unknown>;
  } catch (error) {
    // The original server publishes after the response; an in-progress write
    // is unavailable evidence and must never satisfy the current turn.
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  assert(observed && typeof observed === 'object' && !Array.isArray(observed));
  assert.deepEqual(Object.keys(observed).sort(), ['code', 'observedAt', 'requestId', 'status']);
  assert(typeof observed.requestId === 'string' && nativeRequestIdPattern.test(observed.requestId));
  if (observed.requestId !== requestId) return null;
  assert.equal(
    observed.status,
    402,
    'Only the actual terminal payment refusal can witness exhaustion'
  );
  assert.equal(
    observed.code,
    'native_subscription_allowance_exhausted',
    'Only the pinned native subscription refusal can witness the paid-period rejection'
  );
  assert(
    typeof observed.observedAt === 'string' && Number.isFinite(Date.parse(observed.observedAt))
  );
  if (Date.parse(observed.observedAt) < since) return null;
  return { requestId, status: 402, code: observed.code, observedAt: observed.observedAt };
}

/** A nearby session error or an older failed turn cannot witness this dispatch. */
export function currentHostTurnFailure(
  messageId: string,
  receipt: BackendCommandReceipt,
  runtime: BackendRuntimeSnapshot,
  expectedMemberId: string
): NonNullable<BackendCommandReceipt['messageDelivery']> | null {
  assert.equal(receipt.commandId, messageId);
  assert.equal(receipt.operation, 'message.send');
  if (receipt.phase !== 'completed' || !receipt.messageDelivery) return null;
  assert.equal(receipt.messageId, messageId);
  const selected = receipt.messageDelivery;
  assert.equal(selected.inputId, receipt.deliveryId);
  assert.equal(
    selected.memberId,
    expectedMemberId,
    'The refused delivery must belong to the independently read participant'
  );
  assert.equal(runtime.memberId, selected.memberId);
  assert.equal(runtime.generation, selected.generation);
  const inputs = runtime.inputs.filter((input) => input.inputId === selected.inputId);
  assert(inputs.length <= 1, 'The original Host input must remain unique');
  assert.notEqual(inputs[0]?.terminal, 'succeeded', 'An exhausted turn cannot succeed');
  return inputs[0]?.terminal === 'failed' ? selected : null;
}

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
    for (const window of snapshot.status.windows) {
      if (window.kind === 'paid_period' || window.unlimited) continue;
      assert.notEqual(window.remaining, null, `${window.kind} remaining allowance must be known`);
      assert(Number(window.remaining) > 0, `${window.kind} must not be the exhausted limit`);
    }
    assert.equal(snapshot.status.available, false);
    return snapshot;
  });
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
  return queuedBehindMessageId?.trim() ? INBOX_RELAY_IN_FLIGHT_LEASE_MS + 30_000 : 120_000;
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
  status: Pick<OpenCodeRuntimeDeliveryStatus, 'accepted' | 'ledgerStatus' | 'responsePending'>
): boolean {
  return (
    status.accepted === true &&
    status.ledgerStatus === 'responded' &&
    status.responsePending === false
  );
}

/** The Host input must settle under its original receipt before the next turn. */
export async function expectCompletedDelivery(
  desktop: DesktopFixture,
  team: string,
  messageId: string
): Promise<void> {
  assert(messageId.trim(), 'A completed delivery requires the original message identity');
  const handle = { handleId: parseHostTeamSelectionKey(team) };
  const delivery = await poll('previous Host turn commits before the next turn', async () => {
    const result = await invokeBounded<BackendOperationResult>(
      desktop.page,
      'agentBackend',
      'invoke',
      {
        handle,
        commandId: messageId,
        operation: 'command.lookup',
        payload: {},
      }
    );
    assert(result.ok, 'The original Host command must remain readable');
    if (!result.value) return false;
    assert('operation' in result.value && 'phase' in result.value);
    const receipt = result.value as BackendCommandReceipt;
    assert.equal(receipt.commandId, messageId);
    assert.equal(receipt.operation, 'message.send');
    if (receipt.phase !== 'completed' || !receipt.messageDelivery) return false;
    assert.equal(receipt.messageId, messageId);
    const selected = receipt.messageDelivery;
    assert.equal(selected.inputId, receipt.deliveryId);
    const runtime = await invokeBounded<BackendOperationResult>(
      desktop.page,
      'agentBackend',
      'invoke',
      {
        handle,
        commandId: randomUUID(),
        operation: 'runtime.read',
        payload: { memberId: selected.memberId, expectedGeneration: selected.generation },
      }
    );
    assert(runtime.ok && runtime.value && 'inputs' in runtime.value);
    assert.equal(runtime.value.memberId, selected.memberId);
    assert.equal(runtime.value.generation, selected.generation);
    const inputs = runtime.value.inputs.filter((input) => input.inputId === selected.inputId);
    assert(inputs.length <= 1, 'The original Host input must remain unique');
    assert.notEqual(inputs[0]?.terminal, 'failed', 'The observed successful turn cannot fail');
    return inputs[0]?.terminal === 'succeeded' ? selected : false;
  });
  await desktop.evidence('native-prior-turn-delivery-settled.json', {
    messageId,
    ...delivery,
    terminal: 'succeeded',
    owner: 'host',
  });
}

/** Exact current-message runtime evidence is required; silence or a generic error never passes. */
export async function expectAllowanceRefusal(
  desktop: DesktopFixture,
  team: string,
  upstreamCallCount: () => number,
  denialWitness: string,
  memberName = 'team-lead'
): Promise<{ callsBefore: number; callsAfter: number }> {
  const callsBefore = upstreamCallCount();
  const handle = { handleId: parseHostTeamSelectionKey(team) };
  const rosterResult = await invokeBounded<BackendOperationResult>(
    desktop.page,
    'agentBackend',
    'invoke',
    { handle, commandId: randomUUID(), operation: 'team.roster.read', payload: {} }
  );
  assert(rosterResult.ok && rosterResult.value && 'members' in rosterResult.value);
  const roster = rosterResult.value as { members: Array<{ name: string; memberId: string }> };
  const members = roster.members.filter((member) => member.name === memberName);
  assert.equal(
    members.length,
    1,
    'The original roster must identify exactly one funded participant'
  );
  const expectedMemberId = members[0]!.memberId;
  const messageId = randomUUID();
  const startedAt = Date.now();
  const sent = await sendTurn(
    desktop,
    team,
    memberName,
    `Output only this exact token: HOST_GETTOK_DENIAL_${messageId}`,
    messageId
  );
  assert(sent.messageId, 'The refused turn must have its own runtime delivery identity');
  const refusal = await poll(
    'current Host participant input and original server prove the native allowance refusal',
    async () => {
      assert.equal(
        upstreamCallCount(),
        callsBefore,
        'Exhausted native inference must not dispatch upstream or fall back to ordinary funding'
      );
      const original = await invoke<BackendOperationResult>(
        desktop.page,
        'agentBackend',
        'invoke',
        { handle, commandId: sent.messageId, operation: 'command.lookup', payload: {} }
      );
      assert(original.ok, 'The original Host command must remain readable');
      if (!original.value) return false;
      assert('operation' in original.value && 'phase' in original.value);
      const receipt = original.value as BackendCommandReceipt;
      if (!receipt.messageDelivery) return false;
      const selected = receipt.messageDelivery;
      const observed = await invoke<BackendOperationResult>(
        desktop.page,
        'agentBackend',
        'invoke',
        {
          handle,
          commandId: randomUUID(),
          operation: 'runtime.read',
          payload: { memberId: selected.memberId, expectedGeneration: selected.generation },
        }
      );
      assert(observed.ok && observed.value && 'inputs' in observed.value);
      const failure = currentHostTurnFailure(
        sent.messageId!,
        receipt,
        observed.value,
        expectedMemberId
      );
      if (!failure) return false;
      const requestId = await readCurrentNativeDenialRequestId(
        desktop.dirs.data,
        messageId,
        startedAt
      );
      if (!requestId) return false;
      const matched = await readNativeDenialWitness(denialWitness, requestId, startedAt);
      if (!matched) return false;
      // Persist only the allowlisted owner refusal, never raw runtime diagnostics.
      return {
        ...matched,
        messageId: sent.messageId,
        ...failure,
        terminal: 'failed',
      };
    }
  );
  const callsAfter = upstreamCallCount();
  assert.equal(callsAfter, callsBefore);
  await desktop.evidence('native-exhaustion-refusal.json', {
    refusal,
    callsBefore,
    callsAfter,
    observedAt: new Date().toISOString(),
  });
  return { callsBefore, callsAfter };
}
