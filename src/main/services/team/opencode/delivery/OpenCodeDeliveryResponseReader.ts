import type { OpenCodeDeliveryResponseObservation } from '../bridge/OpenCodeDeliveryResponseContract';
import type { OpenCodePromptDeliveryLedgerRecord } from './OpenCodePromptDeliveryLedger';

/** The response a bridge result proves for this delivery, or nothing when it carries none. */
export function readOpenCodeDeliveryResponse(
  result: { responseObservation?: OpenCodeDeliveryResponseObservation },
  record?: Pick<OpenCodePromptDeliveryLedgerRecord, 'groupChatId' | 'inboxReadCommittedAt'> | null
): OpenCodeDeliveryResponseObservation | undefined {
  const observation = result.responseObservation;
  const interruption = observation?.turnInterruption;
  if (
    observation?.state === 'responded_non_visible_tool' &&
    interruption?.assistantMessageId?.trim() &&
    record &&
    !record.groupChatId &&
    !record.inboxReadCommittedAt
  ) {
    // A useful tool call proves the turn started, not that it finished. Reporting
    // it as answered would leave the member stopped in the middle of its work.
    return {
      ...observation,
      state: 'session_error',
      assistantMessageId: interruption.assistantMessageId,
      reason: interruption.reason,
    };
  }
  if (
    observation?.state !== 'empty_assistant_turn' ||
    !observation.deliveredUserMessageId ||
    observation.assistantMessageId ||
    observation.latestAssistantPreview?.trim() ||
    observation.toolCallNames.length > 0 ||
    observation.visibleMessageToolCallId ||
    observation.visibleReplyMessageId
  ) {
    return observation;
  }

  return {
    ...observation,
    state: 'prompt_delivered_no_assistant_message',
    reason: 'prompt_delivered_no_assistant_message',
  };
}
