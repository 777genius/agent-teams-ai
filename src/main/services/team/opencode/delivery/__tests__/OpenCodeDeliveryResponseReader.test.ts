import { describe, expect, it } from 'vitest';

import { readOpenCodeDeliveryResponse } from '../OpenCodeDeliveryResponseReader';

describe('interrupted turn', () => {
  const observation = {
    state: 'responded_non_visible_tool' as const,
    deliveredUserMessageId: 'prompt',
    assistantMessageId: 'worked',
    toolCallNames: ['task_start'],
    visibleMessageToolCallId: null,
    visibleReplyMessageId: null,
    visibleReplyCorrelation: null,
    latestAssistantPreview: null,
    turnInterruption: {
      kind: 'output_limit' as const,
      assistantMessageId: 'last',
      reason: 'cut',
    },
    reason: null,
  };
  const open = { inboxReadCommittedAt: null };

  it('is a session error of the message that ended the turn', () => {
    expect(readOpenCodeDeliveryResponse({ responseObservation: observation }, open)).toMatchObject({
      state: 'session_error',
      assistantMessageId: 'last',
      reason: 'cut',
      toolCallNames: ['task_start'],
    });
  });

  it.each([
    ['a group delivery', { ...open, groupChatId: 'group-1' }],
    ['a delivery whose read is already committed', { ...open, inboxReadCommittedAt: '2026-01-01' }],
    ['a delivery without a ledger record', undefined],
  ])('keeps the runtime state for %s', (_label, record) => {
    expect(readOpenCodeDeliveryResponse({ responseObservation: observation }, record)).toBe(
      observation
    );
  });

  it('keeps the runtime state when the turn was not interrupted', () => {
    const { turnInterruption: _turnInterruption, ...finished } = observation;
    expect(readOpenCodeDeliveryResponse({ responseObservation: finished }, open)).toBe(finished);
  });
});
