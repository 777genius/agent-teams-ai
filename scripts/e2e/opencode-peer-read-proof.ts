import type { PeerCandidate } from './opencode-peer-model-fixture.ts';
import { isDeepStrictEqual } from 'node:util';

type Row = Record<string, unknown>;
function row(value: unknown): Row | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Row)
    : undefined;
}
function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Internal command attribution never appears in the public tool receipt compared here. */
function publicCommandReceipt(value: unknown): unknown {
  const receipt = row(value);
  if (!receipt) return value;
  const {
    hostCommand: _hostCommand,
    workSyncNudge: _workSyncNudge,
    nativeInputSource: _nativeInputSource,
    recoverySource: _recoverySource,
    ...projected
  } = receipt;
  return projected;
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

/** Host delivery proof uses its original command/outbox/native input, never a legacy ledger projection. */
export function hasCommittedHostPeerRead(input: {
  original: unknown;
  session: unknown;
  message: unknown;
  command: unknown;
  delivery: unknown;
  observation: unknown;
  candidate: PeerCandidate | undefined;
  nonce: string;
  senderAction?: unknown;
  replyAction?: unknown;
  replies?: readonly unknown[];
  replyCommand?: unknown;
}): boolean {
  const original = row(input.original), session = row(input.session), message = row(input.message),
    command = row(input.command), delivery = row(input.delivery), observation = row(input.observation),
    candidate = input.candidate, binding = row(original?.binding), current = row(session?.binding);
  const sameBinding = (value: unknown) => {
    const actual = row(value);
    return !!binding && !!actual && ['backendId', 'teamId', 'runId', 'memberId', 'generation']
      .every(key => nonempty(binding[key]) && actual[key] === binding[key]);
  };
  if (!candidate || candidate.from === candidate.to || !original || !session || !binding || !message || !command || !delivery ||
      !nonempty(message.messageId) || row(command.binding)?.teamId !== binding.teamId || row(command.binding)?.backendId !== binding.backendId ||
      !sameBinding(current) || !nonempty(original?.sessionRef) || session?.sessionRef !== original.sessionRef ||
      !sameBinding(delivery.binding) || !sameBinding(command.deliveryBinding) ||
      command.schemaVersion !== 1 || command.phase !== 'completed' || !nonempty(command.commandId)) return false;
  const { from, to, seedMessageId } = candidate, { nonce } = input;
  const kind = message.from === 'user' && message.to === from && message.messageId === seedMessageId &&
    message.text === `PEER_SEED:${from}:${to}:${nonce}` ? 'seed' :
    message.from === from && message.to === to && message.text === 'CHALLENGE:' + nonce ? 'challenge' :
    message.from === to && message.to === from && message.text === 'ACK:' + nonce ? 'ack' : undefined;
  if (!kind || observation?.kind !== kind || observation.actor !== message.to ||
      observation.nonce !== nonce || observation.messageId !== message.messageId) return false;
  const request = row(command.command), payload = row(request?.payload), effects = row(command.effects),
    result = row(command.result), saved = row(result?.message), receipt = row(delivery.runtimeReceipt);
  if (!request || !payload || !effects || !result || !saved || !receipt || request.operation !== 'message.send' || request.commandId !== command.commandId ||
      payload.to !== message.to || payload.text !== message.text ||
      effects.messageId !== message.messageId || result.messageId !== message.messageId ||
      !isDeepStrictEqual({ ...message, read: false }, { ...saved, read: false }) ||
      delivery.schemaVersion !== 1 || delivery.phase !== 'admitted' || delivery.commandId !== command.commandId ||
      delivery.messageId !== message.messageId || delivery.deliveryId !== effects.deliveryId ||
      delivery.inputId !== delivery.deliveryId || !nonempty(delivery.inputId) || !nonempty(delivery.content) ||
      !sameBinding(receipt?.binding) || receipt?.schemaVersion !== 1 || receipt.inputId !== delivery.inputId ||
      !nonempty(receipt.operationRef) || !nonempty(receipt.fingerprint) ||
      !['admitted', 'claimed', 'consumed', 'terminal', 'unknown', 'not-sent'].includes(String(receipt.phase))) return false;
  const inputs = Array.isArray(session?.inputs) ? session.inputs.map(row).filter(value => row(value?.intent)?.inputId === delivery.inputId) : [];
  const accepted = inputs[0], intent = row(accepted?.intent);
  if (inputs.length !== 1 || !intent || accepted?.phase !== 'terminal' || accepted.terminal !== 'succeeded' ||
      accepted.operationRef !== receipt.operationRef || accepted.fingerprint !== receipt.fingerprint ||
      !sameBinding(intent?.binding) || intent?.deliveryId !== delivery.deliveryId ||
      intent.messageId !== message.messageId || intent.content !== delivery.content) return false;
  const sender = row(input.senderAction);
  if (kind !== 'seed' && (!sender || sender.completedToolResult !== true || sender.kind !== kind ||
      sender.nonce !== nonce || sender.commandId !== command.commandId || sender.messageId !== message.messageId ||
      sender.from !== message.from || sender.to !== message.to || sender.text !== message.text ||
      !isDeepStrictEqual(sender.receipt, publicCommandReceipt(command)))) return false;
  if (kind === 'ack') return true; // Silent peer ACK still owes actual native terminal success above.
  const action = row(input.replyAction), reply = input.replies?.length === 1 ? row(input.replies[0]) : undefined,
    replyCommand = row(input.replyCommand), replyRequest = row(replyCommand?.command),
    replyPayload = row(replyRequest?.payload), replyResult = row(replyCommand?.result);
  const replyText = kind === 'seed' ? `Sent the requested peer challenge CHALLENGE:${nonce} to ${to}.` : 'ACK:' + nonce;
  return !!action && !!reply && !!replyPayload && !!replyResult && action.completedToolResult === true && action.nonce === nonce &&
    action.kind === (kind === 'seed' ? 'seed-report' : 'ack') && action.sourceMessageId === message.messageId &&
    action.from === message.to && action.to === message.from && action.text === replyText &&
    reply.messageId === action.messageId && reply.from === action.from && reply.to === action.to && reply.text === replyText &&
    replyCommand?.phase === 'completed' && replyCommand.commandId === action.commandId &&
    replyRequest?.operation === 'message.send' && replyPayload?.to === reply.to && replyPayload.text === reply.text &&
    row(replyCommand.effects)?.messageId === reply.messageId && replyResult?.messageId === reply.messageId &&
    isDeepStrictEqual({ ...reply, read: false }, { ...row(replyResult.message), read: false }) &&
    isDeepStrictEqual(action.receipt, publicCommandReceipt(replyCommand));
}
