const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { writeJsonFileSync } = require('./atomicFile.js');
const { assertValidGroupInboxRows } = require('./groupEnvelope.js');
const { withFileLock, withFileLockSync } = require('./fileLock.js');
const { looksLikeIdleAckOnlyText } = require('./idleAckText.js');
const runtimeHelpers = require('./runtimeHelpers.js');
const taskStore = require('./taskStore.js');
const { isTaskOpen } = require('./taskLifecycle.js');
const {
  RUNTIME_DELIVERY_DUPLICATE_NOTICE,
  REPEATED_MESSAGE_WINDOW_MS,
  REPEATED_MESSAGE_NOTICE,
  RELAY_SCOPED_RESTATEMENT_NOTICE,
  normalizeComparableParticipant,
  parseRowTimeMs,
  isUserParticipant,
  getRuntimeDeliveryDuplicate,
  getRepeatedMessageDuplicate,
  getRelayScopedUserRestatement,
} = require('./messageDeduplication.js');

function nowIso() {
  return new Date().toISOString();
}

// This module exclusively stores sentMessages.json and inboxes/*.json arrays.
// Config/task JSON uses its own stores and does not pass this boundary.
function readMessageRows(filePath) {
  try {
    const raw = fs.readFileSync(filePath);
    const rows = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw));
    assertValidGroupInboxRows(rows);
    return rows;
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
}

function writeMessageRows(filePath, rows, newGroupMessage = false) {
  assertValidGroupInboxRows(rows);
  if (
    newGroupMessage &&
    Buffer.byteLength(JSON.stringify(rows, null, 2), 'utf8') > 10 * 1024 * 1024
  ) {
    throw new Error('Inbox storage unavailable: size limit exceeded');
  }
  writeJsonFileSync(filePath, rows);
}

function getInboxPath(paths, memberName) {
  const safeMemberName = runtimeHelpers.assertSafeMemberFileSegment('member name', memberName);
  return path.join(paths.teamDir, 'inboxes', `${safeMemberName}.json`);
}

function getSentMessagesPath(paths) {
  return path.join(paths.teamDir, 'sentMessages.json');
}

function normalizeAttachments(attachments) {
  if (!Array.isArray(attachments) || attachments.length === 0) {
    return undefined;
  }

  const normalized = attachments
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      id: String(item.id || '').trim(),
      filename: String(item.filename || '').trim(),
      mimeType: String(item.mimeType || '').trim(),
      size: Number(item.size || 0),
      ...(typeof item.artifactId === 'string' ? { artifactId: item.artifactId } : {}),
      ...(typeof item.addedAt === 'string' ? { addedAt: item.addedAt } : {}),
      ...(typeof item.sha256 === 'string' ? { sha256: item.sha256 } : {}),
      ...(Number.isSafeInteger(item.order) && item.order >= 0 ? { order: item.order } : {}),
      ...(typeof item.filePath === 'string' && item.filePath.trim()
        ? { filePath: item.filePath.trim() }
        : {}),
    }))
    .filter((item) => item.id && item.filename && item.mimeType && Number.isFinite(item.size));

  return normalized.length > 0 ? normalized : undefined;
}

function normalizeTaskRefs(taskRefs) {
  if (!Array.isArray(taskRefs) || taskRefs.length === 0) {
    return undefined;
  }

  const normalized = taskRefs
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      taskId: String(item.taskId || '').trim(),
      displayId: String(item.displayId || '').trim(),
      teamName: String(item.teamName || '').trim(),
    }))
    .filter((item) => item.taskId && item.displayId && item.teamName);

  return normalized.length > 0 ? normalized : undefined;
}

function normalizeMessageKind(messageKind) {
  return messageKind === 'default' ||
    messageKind === 'slash_command' ||
    messageKind === 'slash_command_result' ||
    messageKind === 'task_comment_notification' ||
    messageKind === 'member_work_sync_nudge'
    ? messageKind
    : undefined;
}

function normalizeWorkSyncIntent(workSyncIntent) {
  return workSyncIntent === 'agenda_sync' || workSyncIntent === 'review_pickup'
    ? workSyncIntent
    : undefined;
}

function normalizeStringList(value) {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const items = [...new Set(value.map((item) => String(item || '').trim()).filter(Boolean))];
  return items.length > 0 ? items : undefined;
}

function normalizeSlashCommand(slashCommand) {
  if (!slashCommand || typeof slashCommand !== 'object') {
    return undefined;
  }
  const name = String(slashCommand.name || '').trim();
  const command = String(slashCommand.command || '').trim();
  if (!name || !command) {
    return undefined;
  }
  return {
    name,
    command,
    ...(typeof slashCommand.args === 'string' ? { args: slashCommand.args } : {}),
    ...(typeof slashCommand.knownDescription === 'string'
      ? { knownDescription: slashCommand.knownDescription }
      : {}),
  };
}

function normalizeCommandOutput(commandOutput) {
  if (!commandOutput || typeof commandOutput !== 'object') {
    return undefined;
  }
  const stream =
    commandOutput.stream === 'stdout' || commandOutput.stream === 'stderr'
      ? commandOutput.stream
      : undefined;
  const commandLabel = String(commandOutput.commandLabel || '').trim();
  if (!stream || !commandLabel) {
    return undefined;
  }
  return { stream, commandLabel };
}

function buildMessage(flags, defaults) {
  const timestamp =
    typeof flags.timestamp === 'string' && flags.timestamp.trim()
      ? flags.timestamp.trim()
      : nowIso();
  const messageId =
    typeof flags.messageId === 'string' && flags.messageId.trim()
      ? flags.messageId.trim()
      : crypto.randomUUID();
  const attachments = normalizeAttachments(flags.attachments);
  const fileReferences = normalizeAttachments(flags.fileReferences);
  const taskRefs = normalizeTaskRefs(flags.taskRefs);
  const messageKind = normalizeMessageKind(flags.messageKind);
  const workSyncIntent = normalizeWorkSyncIntent(flags.workSyncIntent);
  const workSyncReviewRequestEventIds = normalizeStringList(flags.workSyncReviewRequestEventIds);
  const slashCommand = normalizeSlashCommand(flags.slashCommand);
  const commandOutput = normalizeCommandOutput(flags.commandOutput);

  return {
    from:
      typeof flags.from === 'string' && flags.from.trim()
        ? flags.from.trim()
        : defaults.from || 'user',
    ...(defaults.to ? { to: defaults.to } : {}),
    text: String(flags.text || ''),
    timestamp,
    read: defaults.read,
    ...(taskRefs ? { taskRefs } : {}),
    ...Object.fromEntries(
      [
        'groupChatId',
        'groupChatName',
        'groupMessageId',
        'groupChatProtocolVersion',
        'groupRunKey',
        'groupRecipientNames',
        'groupRecipientRunKeys',
        'groupDeliverySummary',
        'groupHandoffStartedAt',
      ]
        .filter((key) => flags[key] !== undefined)
        .map((key) => [key, flags[key]])
    ),
    ...(flags.actionMode === 'do' || flags.actionMode === 'ask' || flags.actionMode === 'delegate'
      ? { actionMode: flags.actionMode }
      : {}),
    ...(typeof flags.summary === 'string' && flags.summary.trim()
      ? { summary: flags.summary.trim() }
      : {}),
    ...(typeof flags.commentId === 'string' && flags.commentId.trim()
      ? { commentId: flags.commentId.trim() }
      : {}),
    ...(typeof flags.relayOfMessageId === 'string' && flags.relayOfMessageId.trim()
      ? { relayOfMessageId: flags.relayOfMessageId.trim() }
      : {}),
    ...(typeof flags.source === 'string' && flags.source.trim()
      ? { source: flags.source.trim() }
      : {}),
    ...(typeof flags.leadSessionId === 'string' && flags.leadSessionId.trim()
      ? { leadSessionId: flags.leadSessionId.trim() }
      : {}),
    ...(typeof flags.conversationId === 'string' && flags.conversationId.trim()
      ? { conversationId: flags.conversationId.trim() }
      : {}),
    ...(typeof flags.replyToConversationId === 'string' && flags.replyToConversationId.trim()
      ? { replyToConversationId: flags.replyToConversationId.trim() }
      : {}),
    ...(typeof flags.color === 'string' && flags.color.trim() ? { color: flags.color.trim() } : {}),
    ...(typeof flags.toolSummary === 'string' && flags.toolSummary.trim()
      ? { toolSummary: flags.toolSummary.trim() }
      : {}),
    ...(Array.isArray(flags.toolCalls) && flags.toolCalls.length > 0
      ? {
          toolCalls: flags.toolCalls
            .filter((item) => item && typeof item === 'object' && typeof item.name === 'string')
            .map((item) => ({
              name: item.name,
              ...(typeof item.preview === 'string' ? { preview: item.preview } : {}),
            })),
        }
      : {}),
    ...(messageKind ? { messageKind } : {}),
    ...(workSyncIntent ? { workSyncIntent } : {}),
    ...(typeof flags.workSyncIntentKey === 'string' && flags.workSyncIntentKey.trim()
      ? { workSyncIntentKey: flags.workSyncIntentKey.trim() }
      : {}),
    ...(workSyncReviewRequestEventIds ? { workSyncReviewRequestEventIds } : {}),
    ...(slashCommand ? { slashCommand } : {}),
    ...(commandOutput ? { commandOutput } : {}),
    ...(attachments ? { attachments } : {}),
    ...(fileReferences ? { fileReferences } : {}),
    messageId,
  };
}

function appendRow(filePath, row) {
  return withFileLockSync(filePath, () => {
    const current = readMessageRows(filePath);
    const list = Array.isArray(current) ? current : [];
    list.push(row);
    writeMessageRows(filePath, list, !!row.groupChatId);
    return row;
  });
}

const BOARD_EPOCH_EVENT_TYPES = new Set([
  'task_created',
  'status_changed',
  'owner_changed',
  'review_approved',
  'review_completed',
  'human_approved',
]);
const POST_COMPLETION_MESSAGE_NOTICE_PREFIX =
  'Duplicate message ignored. Final message already delivered: the board was already complete when you messaged the user at ';
const POST_COMPLETION_MESSAGE_NOTICE_SUFFIX =
  ', and no task has been created, started, completed, reopened, reassigned, reviewed, or approved since. This restatement was not delivered. Send the user another message only after a task changes state or after the user writes to you again.';

/**
 * Structural board-completion epoch: the newest task_created / status_changed /
 * owner_changed / terminal review event across a board with no open task left.
 * AI review completion and human acceptance are real lifecycle changes even
 * though they do not change task.status. In-progress reviews remain open.
 * Comments and attachments bump `updatedAt` but are not board events, so they
 * must not move the epoch (a memoryless lead would otherwise talk its way
 * around the guard by commenting first). Returns null unless the board is
 * complete and non-empty.
 *
 * "Open" is `isTaskOpen`, the predicate `notifyLeadWhenBoardCompleted` in
 * tasks.js also uses, so a task that is completed but still in review or
 * waiting for a fix keeps the board open here too and the team may still
 * message the user.
 */
function readBoardCompletionEpoch(paths) {
  let tasks;
  try {
    tasks = taskStore.listTasks(paths);
  } catch {
    return null;
  }
  if (!Array.isArray(tasks) || tasks.length === 0) return null;
  if (!tasks.every((task) => task && !isTaskOpen(task))) return null;
  let lastBoardEventMs = 0;
  for (const task of tasks) {
    const events = Array.isArray(task.historyEvents) ? task.historyEvents : [];
    let sawEvent = false;
    for (const event of events) {
      if (!event || !BOARD_EPOCH_EVENT_TYPES.has(event.type)) continue;
      const ms = Date.parse(event.timestamp);
      if (Number.isFinite(ms)) {
        sawEvent = true;
        if (ms > lastBoardEventMs) lastBoardEventMs = ms;
      }
    }
    for (const raw of [task.createdAt, sawEvent ? undefined : task.updatedAt]) {
      const ms = Date.parse(raw);
      if (Number.isFinite(ms) && ms > lastBoardEventMs) lastBoardEventMs = ms;
    }
  }
  return lastBoardEventMs > 0 ? { lastBoardEventMs } : null;
}

/** Visits the time of each private message from the human user; stops when visit returns true. */
function someUserMessageTime(paths, visit) {
  const inboxDir = path.join(paths.teamDir, 'inboxes');
  let entries;
  try {
    entries = fs.readdirSync(inboxDir);
  } catch {
    return false;
  }
  for (const entry of entries) {
    if (!entry.endsWith('.json')) continue;
    let rows;
    try {
      rows = readMessageRows(path.join(inboxDir, entry));
    } catch {
      continue;
    }
    if (!Array.isArray(rows)) continue;
    for (let index = rows.length - 1; index >= 0; index -= 1) {
      const candidate = rows[index];
      if (!candidate || candidate.groupChatId || !isUserParticipant(candidate.from)) continue;
      const ms = parseRowTimeMs(candidate);
      if (ms !== null && visit(ms)) return true;
    }
  }
  return false;
}

/** True when any inbox holds a message from the human user newer than sinceMs. */
function hasUserMessageSince(paths, sinceMs) {
  return someUserMessageTime(paths, (ms) => ms > sinceMs);
}

/** Time of the earliest message from the human user newer than sinceMs, or null. */
function firstUserMessageSince(paths, sinceMs) {
  let first = null;
  someUserMessageTime(paths, (ms) => {
    if (ms > sinceMs && (first === null || ms < first)) first = ms;
    return false;
  });
  return first;
}

/**
 * The message a row relays: its relayOfMessageId must resolve to exactly one
 * private message that is not a system notification, was addressed to the
 * row's sender, and is not newer than the row. Returns null otherwise.
 */
function findRelayedRequest(paths, row) {
  if (row.groupChatId) return null;
  const relayId = String(row.relayOfMessageId || '').trim();
  if (!relayId) return null;
  try {
    const { message, store } = lookupMessage(paths, relayId);
    const sender = normalizeComparableParticipant(row.from);
    const recipient = normalizeComparableParticipant(message.to);
    const addressedToSender =
      store === 'sent'
        ? recipient === sender
        : normalizeComparableParticipant(store) === `inbox:${sender}` &&
          (!recipient || recipient === sender);
    const requestTime = parseRowTimeMs(message);
    const replyTime = parseRowTimeMs(row);
    const relayed =
      !message.groupChatId &&
      message.source !== 'system_notification' &&
      addressedToSender &&
      requestTime !== null &&
      replyTime !== null &&
      requestTime <= replyTime;
    return relayed ? message : null;
  } catch {
    // Unknown or ambiguous relay IDs cannot bypass completed-board deduplication.
    return null;
  }
}

function isReplyToHumanMessage(paths, row) {
  const request = findRelayedRequest(paths, row);
  return Boolean(request) && isUserParticipant(request.from);
}

/**
 * True when the candidate is a teammate's answer to a message the sender wrote
 * at or after followUpMs, the user's first message since the board completed.
 * Status reports without a relay, notifications, replies to task notifications,
 * and replies to messages the sender wrote unprompted are not such answers.
 */
function isFollowUpAnswer(paths, senderKey, candidate, followUpMs) {
  if (
    !candidate ||
    candidate.source === 'system_notification' ||
    isUserParticipant(candidate.from) ||
    normalizeComparableParticipant(candidate.from) === senderKey ||
    !(parseRowTimeMs(candidate) >= followUpMs)
  ) {
    return false;
  }
  const request = findRelayedRequest(paths, candidate);
  return (
    Boolean(request) &&
    normalizeComparableParticipant(request.from) === senderKey &&
    parseRowTimeMs(request) >= followUpMs
  );
}

/**
 * True when the row passes such an answer on, which is new information rather
 * than a restated final. A row that cites the answer is checked exactly and
 * must not repeat an earlier relay of it. Leads do not always cite what they
 * relay, so any other row passes when an answer arrived after finalMs.
 */
function relaysFollowUpAnswer(paths, list, row, finalMs, boardEventMs) {
  const followUpMs = firstUserMessageSince(paths, boardEventMs);
  if (followUpMs === null) return false;
  const senderKey = normalizeComparableParticipant(row.from);
  const cited = findRelayedRequest(paths, row);
  if (cited && isFollowUpAnswer(paths, senderKey, cited, followUpMs)) {
    return !list.some(
      (candidate) =>
        candidate &&
        normalizeComparableParticipant(candidate.from) === senderKey &&
        String(candidate.relayOfMessageId || '').trim() === cited.messageId
    );
  }
  let rows;
  try {
    rows = readMessageRows(getInboxPath(paths, row.from));
  } catch {
    return false;
  }
  return rows.some(
    (candidate) =>
      parseRowTimeMs(candidate) > finalMs &&
      isFollowUpAnswer(paths, senderKey, candidate, followUpMs)
  );
}

/**
 * Once the board is complete and this sender already messaged the user after the
 * last board event, further agent->user messages inside the repeat window are
 * rephrased "ALL DONE" recaps from memoryless turns. Returns the final row they
 * duplicate, or null when the message must be delivered: board not complete,
 * this IS the final message, the board moved again, the user wrote again, it
 * passes on a teammate's answer to the user's follow-up, or the window expired.
 */
function getPostCompletionFinalMessage(list, row, resolveBoardCompletion) {
  if (row.groupChatId) return null;
  if (typeof resolveBoardCompletion !== 'function') return null;
  if (!isUserParticipant(row.to) || isUserParticipant(row.from)) return null;
  if (!normalizeComparableParticipant(row.from)) return null;
  const rowTime = parseRowTimeMs(row);
  if (rowTime === null) return null;
  const board = resolveBoardCompletion();
  if (!board || !Number.isFinite(board.lastBoardEventMs)) return null;
  // Another member's final reply cannot satisfy this sender's delivery obligation.
  let finalRow = null;
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const candidate = list[index];
    if (
      !candidate ||
      candidate.groupChatId ||
      !isUserParticipant(candidate.to) ||
      isUserParticipant(candidate.from)
    )
      continue;
    if (normalizeComparableParticipant(candidate.from) !== normalizeComparableParticipant(row.from))
      continue;
    const candidateTime = parseRowTimeMs(candidate);
    if (candidateTime === null || candidateTime < board.lastBoardEventMs) continue;
    finalRow = candidate;
    break;
  }
  if (!finalRow) return null;
  if (
    String(row.relayOfMessageId || '').trim() !== String(finalRow.relayOfMessageId || '').trim() &&
    typeof board.isReplyToHumanMessage === 'function' &&
    board.isReplyToHumanMessage(row)
  ) {
    return null;
  }
  const finalMs = parseRowTimeMs(finalRow);
  if (rowTime - finalMs > REPEATED_MESSAGE_WINDOW_MS) return null;
  if (typeof board.hasUserMessageSince === 'function' && board.hasUserMessageSince(finalMs)) {
    return null;
  }
  if (
    typeof board.relaysFollowUpAnswer === 'function' &&
    board.relaysFollowUpAnswer(list, row, finalMs)
  ) {
    return null;
  }
  return finalRow;
}

function buildPostCompletionNotice(finalRow) {
  return `${POST_COMPLETION_MESSAGE_NOTICE_PREFIX}${finalRow.timestamp}${POST_COMPLETION_MESSAGE_NOTICE_SUFFIX}`;
}

const DUPLICATE_MESSAGE_ID_NOTICE =
  'Duplicate messageId ignored. This inbox already holds a message with this messageId; it was delivered then. A new message needs a new messageId.';

/**
 * A caller-supplied messageId is an identity, not a label. lookupMessage()
 * refuses to resolve an id that appears twice, so a second row carrying an id
 * the inbox already holds does not just duplicate a message - it makes the
 * first one unresolvable for task_create_from_message provenance.
 *
 * Rows the store ids itself carry a UUID and never collide, so this guard only
 * ever fires on a caller that deliberately reused an id: a replayed app write,
 * or a notice whose id is derived from the board event it reports.
 */
function getMessageIdDuplicate(list, row) {
  const messageId = typeof row.messageId === 'string' ? row.messageId.trim() : '';
  if (!messageId) {
    return null;
  }
  return list.find((candidate) => candidate && candidate.messageId === messageId) || null;
}

function getSemanticInboxDuplicate(list, row, options) {
  const duplicate = getRuntimeDeliveryDuplicate(list, row, options);
  if (duplicate) return { row: duplicate, deduplicated: true };
  const relayScoped = getRelayScopedUserRestatement(list, row, options);
  if (relayScoped) return { row: relayScoped, deduplicated: true, relayScoped: true };
  const postCompletion = getPostCompletionFinalMessage(list, row, options.resolveBoardCompletion);
  if (postCompletion) return { row: postCompletion, deduplicated: true, postCompletion: true };
  const repeated = getRepeatedMessageDuplicate(list, row, options);
  if (repeated) return { row: repeated, deduplicated: true, repeated: true };
  return null;
}

function appendInboxRowUnlocked(filePath, row, options) {
  const current = readMessageRows(filePath);
  const list = Array.isArray(current) ? current : [];
  const sameMessageId = getMessageIdDuplicate(list, row);
  if (sameMessageId) {
    return { row: sameMessageId, deduplicated: true, messageIdMatch: true };
  }
  const semantic = options.exactIdentityOnly ? null : getSemanticInboxDuplicate(list, row, options);
  if (semantic) return semantic;

  list.push(row);
  writeMessageRows(filePath, list, !!row.groupChatId);
  return { row, deduplicated: false };
}

function appendInboxRow(filePath, row, options = {}) {
  return withFileLockSync(filePath, () => appendInboxRowUnlocked(filePath, row, options));
}

function appendInboxRowAsync(filePath, row, options = {}) {
  return withFileLock(filePath, () => appendInboxRowUnlocked(filePath, row, options));
}

function prepareInboxMessage(paths, flags) {
  const memberName =
    typeof flags.member === 'string' && flags.member.trim()
      ? flags.member.trim()
      : typeof flags.to === 'string' && flags.to.trim()
        ? flags.to.trim()
        : '';
  if (!memberName) {
    throw new Error('Missing recipient');
  }

  const payload = buildMessage(flags, {
    from: 'user',
    to: memberName,
    read: false,
  });
  // An owner-authored message with its own durable identity is never a restatement of agent text.
  if (flags.exactIdentityOnly === true) {
    return { filePath: getInboxPath(paths, memberName), payload, options: { exactIdentityOnly: true } };
  }
  return {
    filePath: getInboxPath(paths, memberName),
    payload,
    options: {
      resolveBoardCompletion: () => {
        const epoch = readBoardCompletionEpoch(paths);
        return epoch
          ? {
              ...epoch,
              hasUserMessageSince: (sinceMs) => hasUserMessageSince(paths, sinceMs),
              relaysFollowUpAnswer: (list, row, finalMs) =>
                relaysFollowUpAnswer(paths, list, row, finalMs, epoch.lastBoardEventMs),
              isReplyToHumanMessage: (row) => isReplyToHumanMessage(paths, row),
            }
          : null;
      },
      hasUserMessageSince: (sinceMs) => hasUserMessageSince(paths, sinceMs),
    },
  };
}

function inboxSendResult(appended) {
  return {
    deliveredToInbox: true,
    messageId: appended.row.messageId,
    message: appended.row,
    ...(appended.deduplicated
      ? {
          deduplicated: true,
          duplicateOfMessageId: appended.row.messageId,
          deduplicationNotice: appended.postCompletion
            ? buildPostCompletionNotice(appended.row)
            : appended.relayScoped
              ? RELAY_SCOPED_RESTATEMENT_NOTICE
              : appended.repeated
                ? REPEATED_MESSAGE_NOTICE
                : appended.messageIdMatch
                  ? DUPLICATE_MESSAGE_ID_NOTICE
                  : RUNTIME_DELIVERY_DUPLICATE_NOTICE,
        }
      : {}),
  };
}

function sendInboxMessage(paths, flags) {
  const { filePath, payload, options } = prepareInboxMessage(paths, flags);
  return inboxSendResult(appendInboxRow(filePath, payload, options));
}

async function sendInboxMessageAsync(paths, flags) {
  const { filePath, payload, options } = prepareInboxMessage(paths, flags);
  return inboxSendResult(await appendInboxRowAsync(filePath, payload, options));
}

function isRetractableTaskNotificationRow(row, taskId, displayToken) {
  if (!row || typeof row !== 'object') return false;
  if (row.source !== 'system_notification' || row.read !== false) return false;
  const taskRefs = Array.isArray(row.taskRefs) ? row.taskRefs : [];
  if (taskId && taskRefs.some((ref) => ref && String(ref.taskId || '').trim() === taskId)) {
    return true;
  }
  if (!displayToken) return false;
  return (
    (typeof row.summary === 'string' && row.summary.includes(displayToken)) ||
    (typeof row.text === 'string' && row.text.includes(displayToken))
  );
}

function retractUnreadTaskNotifications(paths, flags = {}) {
  const taskId = typeof flags.taskId === 'string' ? flags.taskId.trim() : '';
  const displayId = typeof flags.displayId === 'string' ? flags.displayId.trim() : '';
  if (!taskId && !displayId) {
    throw new Error('Missing taskId');
  }

  const inboxDir = path.join(paths.teamDir, 'inboxes');
  let inboxFiles = [];
  try {
    inboxFiles = fs.readdirSync(inboxDir).filter((file) => file.endsWith('.json'));
  } catch {
    return 0;
  }

  const displayToken = displayId ? `#${displayId}` : '';
  let retractedCount = 0;
  for (const file of inboxFiles) {
    const filePath = path.join(inboxDir, file);
    try {
      withFileLockSync(filePath, () => {
        const current = readMessageRows(filePath);
        const list = Array.isArray(current) ? current : [];
        const kept = list.filter(
          (row) => !isRetractableTaskNotificationRow(row, taskId, displayToken)
        );
        if (kept.length === list.length) return;
        retractedCount += list.length - kept.length;
        writeMessageRows(filePath, kept);
      });
    } catch {
      // Retraction is best-effort per inbox file; skip unreadable rows.
    }
  }
  return retractedCount;
}

function appendSentMessage(paths, flags) {
  const payload = buildMessage(flags, {
    from: 'team-lead',
    to: typeof flags.to === 'string' && flags.to.trim() ? flags.to.trim() : undefined,
    read: true,
  });
  appendRow(getSentMessagesPath(paths), payload);
  return payload;
}

/**
 * Exact readonly lookup by messageId across sent messages and all inbox files.
 *
 * Used by task_create_from_message to resolve provenance. Lookup is exact-messageId
 * only and must never resolve by relayOfMessageId, text matching, or active context.
 * Must reject ambiguous matches (same messageId in multiple stores) instead of guessing.
 *
 * Returns { message, store } or throws.
 */
function lookupMessage(paths, messageId) {
  const id = typeof messageId === 'string' ? messageId.trim() : '';
  if (!id) {
    throw new Error('Missing messageId');
  }

  let match = null;
  let matchCount = 0;

  // 1. Search sentMessages.json
  const sentRows = readMessageRows(getSentMessagesPath(paths));
  if (Array.isArray(sentRows)) {
    for (const row of sentRows) {
      if (row && row.messageId === id) {
        match = { message: row, store: 'sent' };
        matchCount++;
        if (matchCount > 1) {
          throw new Error(`Ambiguous messageId: ${id} found in multiple stores`);
        }
      }
    }
  }

  // 2. Search all inbox files (early-exit on ambiguity)
  const inboxDir = path.join(paths.teamDir, 'inboxes');
  let inboxFiles = [];
  try {
    inboxFiles = fs.readdirSync(inboxDir).filter((f) => f.endsWith('.json'));
  } catch {
    // No inboxes directory — that's fine.
  }

  for (const file of inboxFiles) {
    let rows;
    try {
      rows = readMessageRows(path.join(inboxDir, file));
    } catch {
      continue;
    }
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      if (row && row.messageId === id) {
        matchCount++;
        if (matchCount > 1) {
          throw new Error(`Ambiguous messageId: ${id} found in multiple stores`);
        }
        match = { message: row, store: `inbox:${file.replace('.json', '')}` };
      }
    }
  }

  if (matchCount === 0) {
    throw new Error(`Message not found: ${id}`);
  }

  return match;
}

module.exports = {
  appendSentMessage,
  readBoardCompletionEpoch,
  looksLikeIdleAckOnlyText,
  lookupMessage,
  retractUnreadTaskNotifications,
  sendInboxMessage,
  sendInboxMessageAsync,
};
