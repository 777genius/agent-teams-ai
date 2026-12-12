import { describe, expect, it } from 'vitest';

import {
  buildOpenCodeRuntimeDeliveryUserVisibleImpact,
  decideOpenCodeRuntimeDeliveryAdvisory,
  OPENCODE_RUNTIME_DELIVERY_GENERIC_PROOF_GRACE_MS,
  toOpenCodeRuntimeDeliveryStatus,
} from '../../../../src/main/services/team/opencode/delivery/OpenCodeRuntimeDeliveryAdvisoryPolicy';
import { withRuntimePlanLimit } from '../../../../src/main/services/team/runtime/RuntimePlanLimitAdvisory';

import type { OpenCodePromptDeliveryLedgerRecord } from '../../../../src/main/services/team/opencode/delivery/OpenCodePromptDeliveryLedger';

function makeRecord(
  overrides: Partial<OpenCodePromptDeliveryLedgerRecord>
): OpenCodePromptDeliveryLedgerRecord {
  const now = '2026-05-09T12:00:00.000Z';
  return {
    id: 'opencode-prompt:test',
    teamName: 'team',
    memberName: 'jack',
    laneId: 'secondary:opencode:jack',
    runId: 'run-1',
    runtimeSessionId: 'session-1',
    inboxMessageId: 'msg-1',
    inboxTimestamp: now,
    source: 'ui-send',
    messageKind: null,
    replyRecipient: 'user',
    actionMode: null,
    taskRefs: [],
    payloadHash: 'sha256:test',
    status: 'failed_terminal',
    responseState: 'empty_assistant_turn',
    attempts: 3,
    maxAttempts: 3,
    acceptanceUnknown: false,
    nextAttemptAt: null,
    lastAttemptAt: now,
    lastObservedAt: now,
    acceptedAt: now,
    respondedAt: now,
    failedAt: now,
    inboxReadCommittedAt: null,
    inboxReadCommitError: null,
    prePromptCursor: null,
    postPromptCursor: null,
    deliveredUserMessageId: 'delivered-1',
    observedAssistantMessageId: null,
    observedAssistantPreview: null,
    observedToolCallNames: [],
    observedVisibleMessageId: null,
    visibleReplyMessageId: null,
    visibleReplyInbox: null,
    visibleReplyCorrelation: null,
    lastReason: 'empty_assistant_turn',
    diagnostics: ['empty_assistant_turn'],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('OpenCodeRuntimeDeliveryAdvisoryPolicy', () => {
  it('defers fresh generic terminal failures for proof observation', () => {
    const record = makeRecord({});

    const decision = decideOpenCodeRuntimeDeliveryAdvisory({
      record,
      now: Date.parse(record.failedAt!) + 1_000,
    });

    expect(decision).toMatchObject({
      action: 'defer',
      reasonCode: 'backend_error',
      nextReviewAt: new Date(
        Date.parse(record.failedAt!) + OPENCODE_RUNTIME_DELIVERY_GENERIC_PROOF_GRACE_MS
      ).toISOString(),
    });
  });

  it('surfaces action-required failures immediately', () => {
    const record = makeRecord({
      responseState: 'permission_blocked',
      lastReason: 'authentication_failed',
      diagnostics: ['authentication_failed'],
    });

    expect(
      decideOpenCodeRuntimeDeliveryAdvisory({
        record,
        now: Date.parse(record.failedAt!) + 1_000,
      })
    ).toMatchObject({
      action: 'surface',
      severity: 'error',
      reasonCode: 'auth_error',
    });
  });

  it('ages a surfaced advisory with the last observation, not with the frozen failure stamp', () => {
    const failedAt = '2026-05-09T12:00:00.000Z';
    const reObservedAt = '2026-05-09T12:20:00.000Z';
    const record = makeRecord({
      responseState: 'permission_blocked',
      lastReason: 'authentication_failed',
      diagnostics: ['authentication_failed'],
      failedAt,
      respondedAt: null,
      lastObservedAt: reObservedAt,
      lastAttemptAt: failedAt,
      updatedAt: reObservedAt,
    });

    // `markFailedTerminal` stamps `failedAt` once, so an observe loop that keeps
    // re-confirming the same failure would otherwise report a 20-minute-old
    // advisory as brand new evidence forever.
    expect(
      decideOpenCodeRuntimeDeliveryAdvisory({ record, now: Date.parse(reObservedAt) + 1_000 })
    ).toMatchObject({ action: 'surface', observedAt: reObservedAt });
  });

  it('surfaces disk-full delivery failures immediately', () => {
    const record = makeRecord({
      responseState: 'empty_assistant_turn',
      lastReason: 'empty_assistant_turn',
      diagnostics: [
        "OpenCode message bridge failed: ENOSPC: no space left on device, open '/tmp/.auth.json.tmp'",
        'Latest assistant message msg_1 failed with MessageAbortedError - Aborted',
        'empty_assistant_turn',
      ],
    });

    expect(
      decideOpenCodeRuntimeDeliveryAdvisory({
        record,
        now: Date.parse(record.failedAt!) + 1_000,
      })
    ).toMatchObject({
      action: 'surface',
      severity: 'error',
      reasonCode: 'filesystem_error',
      reason: 'Local disk is full (ENOSPC). Free disk space and retry OpenCode delivery.',
    });
  });

  it('suppresses generic retryable tool errors before terminal failure', () => {
    const record = makeRecord({
      status: 'failed_retryable',
      responseState: 'tool_error',
      failedAt: null,
      nextAttemptAt: '2026-05-09T12:00:30.000Z',
      lastReason: 'opencode bridge command timed out',
      diagnostics: ['opencode bridge command timed out'],
    });

    expect(
      decideOpenCodeRuntimeDeliveryAdvisory({
        record,
        now: Date.parse(record.updatedAt) + 1_000,
      })
    ).toMatchObject({ action: 'suppress' });
  });

  it('surfaces permission-blocked retryable failures before terminal failure', () => {
    const record = makeRecord({
      status: 'failed_retryable',
      responseState: 'permission_blocked',
      failedAt: null,
      nextAttemptAt: '2026-05-09T12:00:30.000Z',
      lastReason: 'authentication_failed',
      diagnostics: ['authentication_failed'],
    });

    expect(
      decideOpenCodeRuntimeDeliveryAdvisory({
        record,
        now: Date.parse(record.updatedAt) + 1_000,
      })
    ).toMatchObject({
      action: 'surface',
      severity: 'error',
      reasonCode: 'auth_error',
    });
  });

  it('keeps GetTok plan-limit facts, including the upgrade link, through delivery diagnostics', () => {
    const upgradeUrl = 'https://gettok.example/subscriptions?intent=upgrade';
    const body = JSON.stringify({
      error: {
        message: `Your Lite plan reached its limit: monthly usage limit exceeded. It resets at 2027-01-12 10:00 UTC. Upgrade your plan to keep working now: ${upgradeUrl}`,
        type: 'insufficient_quota',
        code: 'native_subscription_allowance_exhausted',
        gettok: {
          reason: 'monthly',
          resets_at: '2027-01-12T10:00:00Z',
          plan: { id: '12', name: 'Lite' },
          upgrade_url: upgradeUrl,
        },
      },
    });
    const failure = `Latest assistant message msg_1 failed with APIError - Payment Required: ${body}`;
    const record = makeRecord({
      lastReason: failure,
      diagnostics: [failure],
    });

    const decision = decideOpenCodeRuntimeDeliveryAdvisory({
      record,
      now: Date.parse(record.failedAt!) + OPENCODE_RUNTIME_DELIVERY_GENERIC_PROOF_GRACE_MS + 1,
    });
    expect(decision).toMatchObject({ action: 'surface', reasonCode: 'quota_exhausted' });
    const advisory = withRuntimePlanLimit({
      kind: 'api_error',
      observedAt: record.updatedAt,
      reasonCode: 'quota_exhausted',
      message: decision.action === 'surface' ? decision.reason : '',
    });
    expect(advisory.message).not.toContain('{');
    expect(advisory.planLimit).toEqual({
      source: 'gettok',
      window: 'monthly',
      resetsAt: '2027-01-12T10:00:00.000Z',
      planName: 'Lite',
      upgradeUrl,
    });
  });

  it('suppresses terminal failures when visible proof already exists', () => {
    const record = makeRecord({});

    expect(
      decideOpenCodeRuntimeDeliveryAdvisory({
        record,
        proof: {
          visibleReplyAt: Date.parse(record.failedAt!) + 1_000,
          visibleReplyMessageId: 'reply-1',
          visibleReplyInbox: 'user',
        },
        now: Date.parse(record.failedAt!) + OPENCODE_RUNTIME_DELIVERY_GENERIC_PROOF_GRACE_MS + 1,
      })
    ).toMatchObject({ action: 'suppress' });
  });

  it('does not suppress terminal failures with stale visible proof before the prompt window', () => {
    const record = makeRecord({});

    expect(
      decideOpenCodeRuntimeDeliveryAdvisory({
        record,
        proof: {
          visibleReplyAt: Date.parse(record.inboxTimestamp) - 6_000,
          visibleReplyMessageId: 'old-reply',
          visibleReplyInbox: 'user',
        },
        now: Date.parse(record.failedAt!) + OPENCODE_RUNTIME_DELIVERY_GENERIC_PROOF_GRACE_MS + 1,
      })
    ).toMatchObject({
      action: 'surface',
      severity: 'error',
    });
  });

  it('does not suppress terminal failures with only unrelated later delivery success', () => {
    const record = makeRecord({});

    expect(
      decideOpenCodeRuntimeDeliveryAdvisory({
        record,
        proof: {
          latestSuccessAt: Date.parse(record.failedAt!) + 60_000,
        },
        now: Date.parse(record.failedAt!) + OPENCODE_RUNTIME_DELIVERY_GENERIC_PROOF_GRACE_MS + 1,
      })
    ).toMatchObject({
      action: 'surface',
      severity: 'error',
    });
  });

  it('suppresses force-stop cancellations instead of surfacing an API error', () => {
    const record = makeRecord({
      responseState: 'pending',
      lastReason: 'force_stop_requested: pending delivery cancelled by user force stop',
      diagnostics: [
        'OpenCode app MCP is connected for message delivery.',
        'force_stop_requested: pending delivery cancelled by user force stop',
      ],
    });

    expect(
      decideOpenCodeRuntimeDeliveryAdvisory({
        record,
        now: Date.parse(record.failedAt!) + 1_000,
      })
    ).toEqual({ action: 'suppress' });
  });

  it('accepts visible proof inside the prompt timestamp skew window', () => {
    const record = makeRecord({});

    expect(
      decideOpenCodeRuntimeDeliveryAdvisory({
        record,
        proof: {
          visibleReplyAt: Date.parse(record.inboxTimestamp) - 4_000,
          visibleReplyMessageId: 'nearby-reply',
          visibleReplyInbox: 'user',
        },
        now: Date.parse(record.failedAt!) + OPENCODE_RUNTIME_DELIVERY_GENERIC_PROOF_GRACE_MS + 1,
      })
    ).toMatchObject({ action: 'suppress' });
  });

  it('turns attachment preparation failures into user-visible delivery messages', () => {
    expect(
      buildOpenCodeRuntimeDeliveryUserVisibleImpact({
        delivered: false,
        reason: 'attachment_model_unsupported',
      })
    ).toMatchObject({
      state: 'error',
      message:
        'This OpenCode model is not verified for image attachments. Choose a vision-capable model or remove the image.',
    });
  });

  it('treats policy none as authoritative over raw failed delivery facts', () => {
    expect(
      buildOpenCodeRuntimeDeliveryUserVisibleImpact({
        delivered: false,
        responsePending: false,
        ledgerStatus: 'failed_terminal',
        reason: 'empty_assistant_turn',
        diagnostics: ['empty_assistant_turn'],
        policyImpact: { state: 'none' },
      })
    ).toEqual({ state: 'none' });
  });

  it('does not expose raw attachment preparation diagnostics to users', () => {
    expect(
      buildOpenCodeRuntimeDeliveryUserVisibleImpact({
        delivered: false,
        reason: 'opencode_attachment_delivery_prepare_failed',
        diagnostics: [
          'opencode_attachment_delivery_prepare_failed: ENOENT /Users/example/private.png',
        ],
      })
    ).toMatchObject({
      state: 'error',
      message:
        'OpenCode could not prepare the attachment for live delivery. Remove the attachment or try again.',
    });
  });

  it('maps attachment diagnostic codes without surfacing the diagnostic payload', () => {
    expect(
      buildOpenCodeRuntimeDeliveryUserVisibleImpact({
        delivered: false,
        diagnostics: ['opencode_attachment_delivery_prepare_failed: attachment_too_large'],
      })
    ).toMatchObject({
      state: 'error',
      message:
        'The attachment is too large for live OpenCode delivery. Use a smaller file or remove the attachment.',
    });
  });

  it('maps prompt delivery records to runtime delivery status with advisory impact', () => {
    const record = makeRecord({
      status: 'responded',
      responseState: 'responded_visible_message',
      inboxReadCommittedAt: '2026-05-09T12:01:00.000Z',
      visibleReplyMessageId: 'reply-1',
      visibleReplyCorrelation: 'relayOfMessageId',
      lastReason: null,
      diagnostics: [],
    });

    expect(toOpenCodeRuntimeDeliveryStatus({ record })).toMatchObject({
      messageId: 'msg-1',
      providerId: 'opencode',
      delivered: true,
      accepted: true,
      responsePending: false,
      responseState: 'responded_visible_message',
      ledgerStatus: 'responded',
      ledgerRecordId: 'opencode-prompt:test',
      laneId: 'secondary:opencode:jack',
      visibleReplyMessageId: 'reply-1',
      userVisibleImpact: { state: 'none' },
    });
  });
});
