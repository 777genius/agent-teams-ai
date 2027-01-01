/** Bind an early visible-reply receipt to the exact physical peer reply. */
export function correlatedPeerReply(message, messages, receipt) {
  if (!message.text.startsWith('CHALLENGE:')) return false;
  const promptId = receipt?.lastRuntimePromptMessageId ?? receipt?.runtimePromptMessageId;
  // Early destination proof is unambiguous only for the first, unrefreshed
  // dispatch and its one accepted prompt. Later attempts need observation.
  if (receipt?.attempts !== 1 || (receipt.sessionRefreshAttempts ?? 0) !== 0 ||
      typeof receipt.id !== 'string' || !receipt.id ||
      typeof receipt.payloadHash !== 'string' || !receipt.payloadHash ||
      !promptId || !Array.isArray(receipt.runtimePromptMessageIds) ||
      receipt.runtimePromptMessageIds.length !== 1 || receipt.runtimePromptMessageIds[0] !== promptId ||
      receipt.lastDeliveryAttemptIdWithAcceptedPrompt !== `${receipt.id}:1:${receipt.payloadHash.slice(0, 12)}` ||
      receipt.visibleReplyInbox !== message.from) return false;
  const reply = messages.find(other =>
    other.from === message.to && other.to === message.from &&
    other.text === 'ACK:' + message.text.slice('CHALLENGE:'.length) &&
    other.source === 'runtime_delivery' && other.relayOfMessageId === message.messageId);
  return Boolean(reply && receipt?.visibleReplyCorrelation === 'relayOfMessageId' &&
    receipt?.visibleReplyMessageId === reply.messageId);
}

export function expectedPeerOutcome(message, receipt) {
  if (message.text.startsWith('ACK:'))
    return receipt?.status === 'unanswered' && receipt.responseState === 'empty_assistant_turn';
  return message.text.startsWith('CHALLENGE:') && receipt?.status === 'responded';
}
