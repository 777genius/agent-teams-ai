import {
  attachmentReferencesSchema,
  attachmentReferenceSchema,
  messageAttachmentReferencesSchema,
} from '../attachments/uploadContracts.js';
import { isGroupUuid } from '../group-chats/model.js';
import { TeamOwnerError } from './contracts.js';
import { validateExpectedTaskRecipient } from './expectedTaskRecipient.js';
import { parseNativeSessionCommand } from './nativeSessionCommand.js';
import { validateGoalOptions } from './validateGoal.js';
import { safeSegment, stableJson } from './identity.js';
import type { TeamCommand, TaskRef } from './contracts.js';

export function validateTeamText(value: unknown, empty = false): asserts value is string {
  if (typeof value !== 'string' || value.includes('\0') || (!empty && !value.trim()) || value.length > 1_000_000)
    throw new TeamOwnerError('invalid');
}

function validateRefs(value: TaskRef[] | undefined): void {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.length > 1000) throw new TeamOwnerError('invalid');
  for (const ref of value) {
    if (!ref || typeof ref !== 'object') throw new TeamOwnerError('invalid');
    safeSegment(ref.taskId);
    if (typeof ref.teamName !== 'string') throw new TeamOwnerError('invalid');
    // Opaque same-owner reference metadata is never passed to a filesystem adapter as a Team path.
    if (!/^host-ref:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(ref.teamName))
      safeSegment(ref.teamName);
    validateTeamText(ref.displayId);
    if (
      ref.displayId.length > 128 ||
      ref.displayId.trim() !== ref.displayId ||
      Object.keys(ref).some((key) => !['taskId', 'teamName', 'displayId'].includes(key))
    )
      throw new TeamOwnerError('invalid');
  }
}

export function validateTeamCommand(command: TeamCommand): void {
  if (!command || typeof command !== 'object') throw new TeamOwnerError('invalid');
  validateTeamText(command.commandId);
  if (command.commandId.length > 256) throw new TeamOwnerError('invalid');
  const payload = command.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload))
    throw new TeamOwnerError('invalid');
  if ((command.operation === 'task.create' || command.operation === 'task.start') &&
    command.payload.expectedRecipient !== undefined)
    validateExpectedTaskRecipient(command.payload.expectedRecipient);
  switch (command.operation) {
    case 'task.create':
      if (command.payload.notifyOwner !== undefined && command.payload.notifyOwner !== false)
        throw new TeamOwnerError('invalid');
      if (command.payload.groupChatId !== undefined && !isGroupUuid(command.payload.groupChatId))
        throw new TeamOwnerError('invalid');
      validateRefs(command.payload.descriptionTaskRefs);
      validateRefs(command.payload.promptTaskRefs);
      if (command.payload.prompt !== undefined) validateTeamText(command.payload.prompt, true);
      if (
        command.payload.startImmediately !== undefined &&
        typeof command.payload.startImmediately !== 'boolean'
      )
        throw new TeamOwnerError('invalid');
      validateTeamText(command.payload.subject);
      if (command.payload.description !== undefined)
        validateTeamText(command.payload.description, true);
      if (command.payload.owner !== undefined) validateTeamText(command.payload.owner);
      for (const key of ['blockedBy', 'related'] as const) {
        const ids = command.payload[key];
        if (ids !== undefined) {
          if (!Array.isArray(ids) || ids.length > 1000) throw new TeamOwnerError('invalid');
          ids.forEach((id) => safeSegment(id));
        }
      }
      break;
    case 'task.update':
      safeSegment(command.payload.taskId);
      if (
        command.payload.subject === undefined &&
        command.payload.description === undefined &&
        command.payload.groupChatId === undefined
      )
        throw new TeamOwnerError('invalid');
      if (
        command.payload.groupChatId !== undefined &&
        command.payload.groupChatId !== null &&
        !isGroupUuid(command.payload.groupChatId)
      )
        throw new TeamOwnerError('invalid');
      if (command.payload.subject !== undefined) validateTeamText(command.payload.subject);
      if (command.payload.description !== undefined)
        validateTeamText(command.payload.description, true);
      break;
    case 'task.attachment.add':
      safeSegment(command.payload.taskId);
      attachmentReferenceSchema.parse(command.payload.attachment);
      break;
    case 'task.attachment.remove':
      safeSegment(command.payload.taskId);
      safeSegment(command.payload.attachmentId);
      break;
    case 'task.board.clear':
      safeSegment(command.payload.taskId);
      break;
    case 'task.board.order': {
      const { columnId, orderedTaskIds } = command.payload;
      if (
        !['todo', 'in_progress', 'done', 'review', 'approved'].includes(columnId) ||
        !Array.isArray(orderedTaskIds) ||
        new Set(orderedTaskIds).size !== orderedTaskIds.length
      )
        throw new TeamOwnerError('invalid');
      for (const id of orderedTaskIds) safeSegment(id);
      break;
    }
    case 'task.board.review-flow': {
      const settings = command.payload.settings;
      if (settings !== null) {
        if (!settings || typeof settings !== 'object' || Array.isArray(settings) ||
            Object.keys(settings).some((key) => !['reviewFlow', 'reviewFlowPrompt'].includes(key)) ||
            !['agent_approval', 'human_approval', 'lead_then_human'].includes(settings.reviewFlow))
          throw new TeamOwnerError('invalid');
        validateTeamText(settings.reviewFlowPrompt, true);
        if (settings.reviewFlowPrompt.trim().length > 1000) throw new TeamOwnerError('invalid');
      }
      break;
    }
    case 'task.relationship':
      safeSegment(command.payload.taskId);
      safeSegment(command.payload.targetId);
      if (
        !['blockedBy', 'blocks', 'related'].includes(command.payload.type) ||
        !['add', 'remove'].includes(command.payload.action)
      )
        throw new TeamOwnerError('invalid');
      break;
    case 'task.clarification':
      safeSegment(command.payload.taskId);
      if (command.payload.value !== null && !['lead', 'user'].includes(command.payload.value))
        throw new TeamOwnerError('invalid');
      break;
    case 'task.assign':
      safeSegment(command.payload.taskId);
      if (command.payload.owner !== null) validateTeamText(command.payload.owner);
      break;
    case 'task.start':
      safeSegment(command.payload.taskId);
      if (!['legacy', 'user'].includes(command.payload.notification))
        throw new TeamOwnerError('invalid');
      break;
    case 'task.lifecycle':
      safeSegment(command.payload.taskId);
      if (!['start', 'complete', 'delete', 'restore', 'pending'].includes(command.payload.action))
        throw new TeamOwnerError('invalid');
      break;
    case 'task.review': {
      const review = command.payload;
      safeSegment(review.taskId);
      if (!['request', 'start', 'approve', 'disapprove', 'complete', 'request_changes'].includes(review.action))
        throw new TeamOwnerError('invalid');
      const fields =
        review.action === 'request'
          ? ['reviewer']
          : review.action === 'approve'
            ? ['note', 'notifyOwner', 'suppressTaskComment']
            : review.action === 'complete'
              ? ['note', 'expectedReviewRequestId']
            : review.action === 'request_changes'
              ? ['comment', 'taskRefs', 'expectedReviewRequestId']
              : [];
      if (Object.keys(review).some((key) => !['taskId', 'action', ...fields].includes(key)))
        throw new TeamOwnerError('invalid');
      if (review.action === 'request' && review.reviewer !== undefined)
        safeSegment(review.reviewer);
      if (review.action === 'approve') {
        if (review.note !== undefined) validateTeamText(review.note, true);
        for (const key of ['notifyOwner', 'suppressTaskComment'] as const)
          if (review[key] !== undefined && typeof review[key] !== 'boolean')
            throw new TeamOwnerError('invalid');
      }
      if (review.action === 'complete') {
        validateTeamText(review.expectedReviewRequestId);
        if (review.note !== undefined) validateTeamText(review.note, true);
      }
      if (review.action === 'request_changes') {
        if (review.expectedReviewRequestId !== undefined) validateTeamText(review.expectedReviewRequestId);
        validateTeamText(review.comment);
        validateRefs(review.taskRefs);
      }
      break;
    }
    case 'task.comment':
      if (command.payload.answerClarificationRequestId !== undefined &&
          !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(command.payload.answerClarificationRequestId))
        throw new TeamOwnerError('invalid');
      if (command.payload.attachments !== undefined)
        attachmentReferencesSchema.parse(command.payload.attachments);
      validateRefs(command.payload.taskRefs);
      safeSegment(command.payload.taskId);
      validateTeamText(command.payload.text);
      break;
    case 'message.send':
      if (command.payload.autonomousGoal !== undefined) {
        validateGoalOptions(command.payload.autonomousGoal);
        if (command.payload.actionMode !== 'do' && command.payload.actionMode !== 'delegate') throw new TeamOwnerError('invalid');
      }
      if (command.payload.attachments !== undefined)
        messageAttachmentReferencesSchema.parse(command.payload.attachments);
      validateRefs(command.payload.taskRefs);
      safeSegment(command.payload.to);
      validateTeamText(command.payload.text);
      if (command.payload.nativeCommand !== undefined &&
        (command.payload.nativeCommand !== true || !parseNativeSessionCommand(command.payload.text) ||
          command.payload.attachments?.length))
        throw new TeamOwnerError('invalid');
      if (command.payload.messageId !== undefined) {
        validateTeamText(command.payload.messageId);
        if (
          command.payload.messageId !== command.commandId ||
          command.payload.messageId.includes('\0')
        )
          throw new TeamOwnerError('invalid');
      }
      if (command.payload.summary !== undefined) {
        validateTeamText(command.payload.summary, true);
        if (command.payload.summary.length > 200_000) throw new TeamOwnerError('invalid');
      }
      if (
        command.payload.actionMode !== undefined &&
        !['do', 'ask', 'delegate'].includes(command.payload.actionMode)
      )
        throw new TeamOwnerError('invalid');
      break;
    default:
      throw new TeamOwnerError('invalid');
  }
  const allowed: Record<TeamCommand['operation'], string[]> = {
    'task.create': [
      'subject',
      'groupChatId',
      'description',
      'owner',
      'blockedBy',
      'related',
      'prompt',
      'promptTaskRefs',
      'startImmediately',
      'notifyOwner',
      'expectedRecipient',
      'descriptionTaskRefs',
    ],
    'task.update': ['taskId', 'subject', 'description', 'groupChatId'],
    'task.attachment.add': ['taskId', 'attachment'],
    'task.attachment.remove': ['taskId', 'attachmentId'],
    'task.board.clear': ['taskId'],
    'task.board.order': ['columnId', 'orderedTaskIds'],
    'task.board.review-flow': ['settings'],
    'task.relationship': ['taskId', 'targetId', 'type', 'action'],
    'task.clarification': ['taskId', 'value'],
    'task.assign': ['taskId', 'owner'],
    'task.lifecycle': ['taskId', 'action'],
    'task.start': ['taskId', 'notification', 'expectedRecipient'],
    'task.comment': ['taskId', 'text', 'taskRefs', 'attachments', 'answerClarificationRequestId'],
    'task.review': [
      'taskId',
      'action',
      'reviewer',
      'note',
      'notifyOwner',
      'suppressTaskComment',
      'expectedReviewRequestId',
      'comment',
      'taskRefs',
    ],
    'message.send': ['to', 'text', 'taskRefs', 'messageId', 'summary', 'actionMode', 'nativeCommand', 'attachments', 'autonomousGoal'],
  };
  if (
    Object.keys(command).some((key) => !['commandId', 'operation', 'payload'].includes(key)) ||
    Object.keys(payload).some((key) => !allowed[command.operation].includes(key))
  )
    throw new TeamOwnerError('invalid');
  // Reject non-JSON values, unsupported objects and conflicting identity overrides.
  stableJson(command);
  for (const key of ['from', 'actor', 'createdBy', 'id', 'creationCommand'])
    if (Object.hasOwn(payload, key)) throw new TeamOwnerError('invalid');
}
