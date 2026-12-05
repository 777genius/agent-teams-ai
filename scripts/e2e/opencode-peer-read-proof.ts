import type { PeerCandidate } from './opencode-peer-model-fixture.ts';

type Row = Record<string, unknown>;
function row(value: unknown): Row | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Row)
    : undefined;
}
function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Count every physical reply linked to the original input before validating its content. */
export function selectCorrelatedPeerReplies(
  inbox: readonly unknown[],
  messageId: unknown
): readonly Row[] {
  if (!nonempty(messageId)) return [];
  return inbox.filter((message): message is Row => row(message)?.relayOfMessageId === messageId);
}

/** A receipt is already scoped to the original team/run/lane/session by receiptFor. */
export function hasCommittedPeerRead(input: {
  receipt: unknown;
  message: unknown;
  candidate: PeerCandidate | undefined;
  nonce: string;
  replyAction?: unknown;
  replies?: readonly unknown[];
}): boolean {
  const receipt = row(input.receipt),
    message = row(input.message),
    candidate = input.candidate;
  const promptId = receipt?.lastRuntimePromptMessageId ?? receipt?.runtimePromptMessageId;
  if (
    !receipt ||
    !message ||
    !candidate ||
    candidate.from === candidate.to ||
    !nonempty(message.messageId) ||
    receipt.inboxMessageId !== message.messageId ||
    message.read !== true ||
    receipt.acceptanceUnknown !== false ||
    !nonempty(receipt.acceptedAt) ||
    !nonempty(promptId) ||
    !nonempty(receipt.inboxReadCommittedAt) ||
    receipt.inboxReadCommitError !== null ||
    receipt.cancelledAt
  )
    return false;

  const { from, to, seedMessageId } = candidate,
    { nonce } = input;
  const seed =
    message.from === 'user' &&
    message.to === from &&
    message.messageId === seedMessageId &&
    message.text === 'PEER_SEED:' + from + ':' + to + ':' + nonce;
  const challenge =
    message.from === from && message.to === to && message.text === 'CHALLENGE:' + nonce;
  const ack = message.from === to && message.to === from && message.text === 'ACK:' + nonce;

  if (ack) {
    // An intentionally silent ACK still owes the exact accepted native child.
    return (
      receipt.status === 'unanswered' &&
      receipt.responseState === 'empty_assistant_turn' &&
      receipt.deliveredUserMessageId === promptId &&
      nonempty(receipt.observedAssistantMessageId)
    );
  }
  if (
    (!seed && !challenge) ||
    receipt.status !== 'responded' ||
    receipt.responseState !== 'responded_visible_message' ||
    !Array.isArray(input.replies) ||
    input.replies.length !== 1
  )
    return false;

  const reply = row(input.replies[0]),
    action = row(input.replyAction);
  const text = seed
    ? 'Sent the requested peer challenge CHALLENGE:' + nonce + ' to ' + to + '.'
    : 'ACK:' + nonce;
  if (
    !reply ||
    !action ||
    action.completedToolResult !== true ||
    action.nonce !== nonce ||
    action.kind !== (seed ? 'seed-report' : 'ack') ||
    !nonempty(action.messageId) ||
    action.from !== message.to ||
    action.to !== message.from ||
    action.text !== text ||
    reply.messageId !== action.messageId ||
    reply.from !== action.from ||
    reply.to !== action.to ||
    reply.text !== action.text ||
    reply.source !== 'runtime_delivery' ||
    reply.relayOfMessageId !== message.messageId ||
    (seed && !nonempty(reply.summary))
  )
    return false;

  // A physically persisted correlated reply is its own terminal proof channel;
  // native transcript observation may not have run before its read commit.
  return (
    receipt.visibleReplyMessageId === reply.messageId &&
    receipt.visibleReplyInbox === reply.to &&
    receipt.visibleReplyCorrelation === 'relayOfMessageId'
  );
}
