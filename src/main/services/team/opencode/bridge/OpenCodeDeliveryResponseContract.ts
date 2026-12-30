export type OpenCodeDeliveryResponseState =
  | 'not_observed'
  | 'pending'
  | 'prompt_not_indexed'
  | 'responded_tool_call'
  | 'responded_visible_message'
  | 'responded_non_visible_tool'
  | 'responded_plain_text'
  | 'permission_blocked'
  | 'tool_error'
  | 'empty_assistant_turn'
  | 'prompt_delivered_no_assistant_message'
  | 'session_stale'
  | 'session_error'
  | 'reconcile_failed';

export type OpenCodeDeliveryVisibleReplyCorrelation =
  | 'relayOfMessageId'
  | 'direct_child_message_send'
  | 'plain_assistant_text';

/** The turn used a tool, then stopped before finishing. Absent on older runtimes. */
export interface OpenCodeDeliveryTurnInterruption {
  kind: 'output_limit' | 'error';
  assistantMessageId: string;
  reason: string;
}

export interface OpenCodeDeliveryResponseObservation {
  state: OpenCodeDeliveryResponseState;
  deliveredUserMessageId: string | null;
  assistantMessageId: string | null;
  toolCallNames: string[];
  visibleMessageToolCallId: string | null;
  visibleReplyMessageId: string | null;
  visibleReplyCorrelation: OpenCodeDeliveryVisibleReplyCorrelation | null;
  visibleReplyMissingRelayOfMessageId?: boolean;
  latestAssistantPreview: string | null;
  needsFullHistory?: boolean;
  turnInterruption?: OpenCodeDeliveryTurnInterruption;
  reason: string | null;
}
