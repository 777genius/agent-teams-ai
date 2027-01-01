/** Bind an early visible-reply receipt to the exact physical peer reply. */
export function correlatedPeerReply(message, messages, receipt) {
  if (!message.text.startsWith('CHALLENGE:')) return false;
  const reply = messages.find(other =>
    other.from === message.to && other.to === message.from &&
    other.text === 'ACK:' + message.text.slice('CHALLENGE:'.length) &&
    other.source === 'runtime_delivery' && other.relayOfMessageId === message.messageId);
  return Boolean(reply && receipt?.visibleReplyCorrelation === 'relayOfMessageId' &&
    receipt?.visibleReplyMessageId === reply.messageId && receipt?.lastDeliveryAttemptIdWithAcceptedPrompt);
}
