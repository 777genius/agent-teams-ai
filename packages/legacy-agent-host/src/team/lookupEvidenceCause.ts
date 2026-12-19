import { TeamOwnerError } from './contracts.js';
import { readProductCommand } from './commandEntries.js';
import { deliveryIdentity, memberBinding } from './DeliveryRecovery.js';
import { digest, safeSegment } from './identity.js';
import { deliveryFingerprint } from '../runtime/identity.js';
import { formatTeamMessage } from './formatTeamMessage.js';
import type { TaskRecovery } from './TaskRecovery.js';
import type { TaskStartCause } from './TaskStartCause.js';
import type { DeliveryIntent, ImmutableDelivery, RuntimeMemberBinding } from './contracts.js';
import type { GoalInputSource } from './goalContracts.js';
import type { TeamPolicyPort, TeamStore } from './ports.js';

export interface MessageInputCause {
  readonly messageCommandId: string;
  readonly messageId: string;
  readonly deliveryId: string;
  readonly inputId: string;
  readonly binding: Readonly<RuntimeMemberBinding>;
}
/** Canonical task-notification evidence, without granting a new TaskStart/DO capability. */
export type GoalTaskInputCause = Omit<MessageInputCause, 'messageCommandId'> & {
  readonly goalTaskCommandId: string;
  readonly goalTaskId: string;
};
export type ToolInputCause = TaskStartCause | MessageInputCause | GoalTaskInputCause;

/** Called under the Team read fence; original notification/message proof grants no execution authority. */
export function lookupHistoricalGoalInputTaskScope(
  store: TeamStore, recovery: TaskRecovery, policy: Pick<TeamPolicyPort, 'readInbox'>,
  intent: DeliveryIntent, goalId: string, revision: number, source?: GoalInputSource
): string | undefined {
  const receipt = readProductCommand(store, intent.commandId);
  if (!receipt || receipt.phase !== 'completed' || receipt.commandId !== intent.commandId ||
      receipt.principalId !== intent.principalId || receipt.binding.backendId !== intent.binding.backendId ||
      receipt.binding.teamId !== intent.binding.teamId || receipt.goal?.goalId !== goalId ||
      receipt.goal.revision !== revision || intent.phase === 'not_admitted' ||
      (source && (intent.inputId !== source.inputId ||
        digest(memberBinding(intent.binding)) !== digest(memberBinding(source.binding)) ||
        deliveryFingerprint(intent) !== source.inputFingerprint)))
    throw new TeamOwnerError('hold');
  if (receipt.command.operation === 'message.send') {
    if (receipt.effects.messageId !== intent.messageId || receipt.effects.deliveryId !== intent.deliveryId ||
        !receipt.deliveryBinding ||
        digest(memberBinding(receipt.deliveryBinding)) !== digest(memberBinding(intent.binding)) ||
        receipt.authorityRevision !== intent.authorityRevision ||
        digest(receipt.command.payload.attachments ?? []) !== digest(intent.attachments ?? []))
      throw new TeamOwnerError('hold');
    const message = receipt.group || receipt.crossTeam ? undefined :
      policy.readInbox(receipt.command.payload.to).find(value =>
        value !== null && typeof value === 'object' && !Array.isArray(value) &&
        value.messageId === intent.messageId);
    const actor = message && typeof message === 'object' && !Array.isArray(message) &&
      typeof message.from === 'string' ? message.from : receipt.principalId;
    if ((!receipt.group && !receipt.crossTeam &&
        (!message || typeof message !== 'object' || Array.isArray(message) ||
          typeof message.from !== 'string' || message.to !== receipt.command.payload.to ||
          message.text !== receipt.command.payload.text || message.timestamp !== receipt.createdAt)) ||
        formatTeamMessage(receipt.command.payload, actor, intent.messageId, receipt.messageRecipientRole,
          receipt.crossTeam, receipt.group, receipt.leadRoster) !== intent.content)
      throw new TeamOwnerError('hold');
  } else if (!receipt.command.operation.startsWith('task.')) {
    throw new TeamOwnerError('hold');
  }
  const taskId = recovery.goalTaskScope(intent, receipt);
  if (receipt.command.operation.startsWith('task.') && !taskId) throw new TeamOwnerError('hold');
  return taskId;
}

/** Runs under the existing Team fence; current outbox authority is checked before provenance. */
export function lookupEvidenceCause(options: {
  store: TeamStore;
  recovery: TaskRecovery;
  raw: ImmutableDelivery;
  purpose?: 'evidence';
  authorize(): void;
  deliveryAuthorized(intent: DeliveryIntent): boolean;
}): ToolInputCause | null {
  const { raw, store, recovery } = options;
  options.authorize();
  safeSegment(raw.deliveryId);
  const intent = store.read<DeliveryIntent>(`outbox/${raw.deliveryId}.json`);
  if (!intent) return null;
  if (
    intent.phase === 'not_admitted' ||
    recovery.retracting(raw, options.purpose ?? 'delivery') ||
    digest(deliveryIdentity(raw)) !== digest(deliveryIdentity(intent)) ||
    !options.deliveryAuthorized(intent)
  )
    throw new TeamOwnerError('forbidden');
  const receipt = readProductCommand(store, intent.commandId);
  if (!receipt) throw new TeamOwnerError('hold');
  if (receipt.command.operation !== 'message.send')
    return recovery.lookupTaskStartCause(intent, receipt) ?? recovery.lookupGoalTaskCause(intent, receipt);
  // deliveryAuthorized has proved canonical message bytes, actor grant revision and captured recipient.
  if (
    receipt.phase !== 'completed' ||
    receipt.effects.messageId !== intent.messageId ||
    receipt.effects.deliveryId !== intent.deliveryId ||
    receipt.principalId !== intent.principalId
  )
    throw new TeamOwnerError('hold');
  const input = {
    messageId: intent.messageId,
    deliveryId: intent.deliveryId,
    inputId: intent.inputId,
    binding: Object.freeze(memberBinding(intent.binding)),
  };
  const taskId = options.purpose === 'evidence' && receipt.goal?.kind === 'continuation' &&
    receipt.goal.continuation?.obligationKey.startsWith('task:')
    ? recovery.goalTaskScope(intent, receipt) : undefined;
  return Object.freeze(taskId ? { goalTaskCommandId: receipt.commandId, goalTaskId: taskId, ...input }
    : { messageCommandId: receipt.commandId, ...input });
}
