import { lookupOwnedProductCommand } from './commandEntries.js';
import { validateTeamCommand } from './validateTeamCommand.js';
import { validateCommandAttachments } from './validateCommandAttachments.js';
import { teamCommandFingerprint } from './teamCommandFingerprint.js';
import { requiresHumanTaskActor } from './taskStartIntent.js';
import { digest } from './identity.js';
import type { TeamCommandExecution } from './executeTeamCommand.js';
import { TeamOwnerError } from './contracts.js';
import { isUserTaskStartIntent } from './taskStartIntent.js';
import { nativeCommandMessage } from './nativeSessionCommand.js';
import type { TeamMember, TeamCommand, CommandReceipt, TeamGrant, LeadRosterContext } from './contracts.js';
/** Names and short roles only; role instructions are bounded to one line. */
function captureLeadRoster(teamName: string, members: TeamMember[]): LeadRosterContext | undefined {
  const teammates = members
    .filter((member) => member.role === 'member')
    .map((member) => {
      const role = member.settings?.role?.replace(/\s+/gu, ' ').trim().slice(0, 120);
      return { name: member.name, ...(role ? { role } : {}) };
    });
  return teammates.length ? { teamName, teammates } : undefined;
}

/** Current role/binding and original task audience jointly determine receipt identity. */
export function captureCommandSelection(
  command: TeamCommand,
  receipt: CommandReceipt | undefined,
  members: TeamMember[],
  grant: TeamGrant,
  teamName: string
) {
  const messageRecipient =
    command.operation === 'message.send'
      ? members.find((member) => member.name === command.payload.to)
      : undefined;
  const native = nativeCommandMessage(command);
  if (native && (grant.memberName !== 'user' || messageRecipient?.role !== 'lead' ||
    (command.operation === 'message.send' && command.payload.attachments?.length)))
    throw new TeamOwnerError('forbidden');
  if (
    command.operation === 'message.send' &&
    grant.memberName === 'user' &&
    command.payload.actionMode === 'delegate' &&
    messageRecipient?.role !== 'lead'
  )
    throw new TeamOwnerError('forbidden');
  const messageRecipientRole = receipt
    ? receipt.messageRecipientRole
    : command.operation === 'message.send' &&
        (native !== undefined || command.payload.messageId !== undefined ||
          command.payload.summary !== undefined ||
          command.payload.actionMode !== undefined)
      ? messageRecipient?.role
      : undefined;
  const deliveryBinding =
    receipt?.deliveryBinding ??
    (command.operation === 'message.send'
      ? members.find((member) => member.name === command.payload.to)?.delivery
      : undefined);
  const taskRecipients = receipt
    ? receipt.taskRecipients
    : command.operation !== 'message.send'
      ? members.map(({ name, delivery }) => ({
          name,
          ...(delivery ? { delivery: structuredClone(delivery) } : {}),
        }))
      : undefined;
  if (taskRecipients && taskRecipients.length > 256) throw new TeamOwnerError('hold');
  const currentLead = members.find((member) => member.role === 'lead')?.name;
  const taskStartLeadName = receipt
    ? receipt.taskStartLeadName
    : isUserTaskStartIntent(command)
      ? currentLead
      : undefined;
  if (isUserTaskStartIntent(command) && taskStartLeadName !== currentLead)
    throw new TeamOwnerError('hold');
  const leadRoster = receipt
    ? receipt.leadRoster
    : grant.memberName === 'user' && messageRecipient?.role === 'lead' && !native
      ? captureLeadRoster(teamName, members)
      : undefined;
  return {
    messageRecipient,
    messageRecipientRole,
    leadRoster,
    deliveryBinding,
    taskRecipients,
    taskStartLeadName,
  };
}

/** Exact original lookup is read-only, even when the expected command is absent. */
export function lookupCapturedTeamCommand(
  options: Pick<TeamCommandExecution, 'store' | 'binding' | 'authorize' | 'state' | 'policy'>,
  principalId: string, commandId: string, expected?: TeamCommand
) {
  if (expected) validateTeamCommand(expected);
  return options.store.fenced(() => {
    options.authorize(principalId, 'read');
    const receipt = lookupOwnedProductCommand(options.store, principalId, commandId);
    if (receipt && digest(receipt.binding) !== digest(options.binding)) throw new TeamOwnerError('hold');
    if (!expected || !receipt) return receipt;
    const grant = options.authorize(principalId, expected.operation === 'message.send' ? 'message.write' : 'task.write');
    if (requiresHumanTaskActor(expected) && grant.memberName !== 'user') throw new TeamOwnerError('forbidden');
    if (expected.commandId !== commandId || digest(receipt.binding) !== digest(options.binding) ||
      digest(receipt.command) !== digest(expected)) throw new TeamOwnerError('conflict');
    if (teamCommandFingerprint(receipt) !== receipt.fingerprint) throw new TeamOwnerError('hold');
    const selection = captureCommandSelection(expected, receipt, options.state().members, grant,
      options.binding.teamName);
    if (teamCommandFingerprint({ binding: options.binding, principalId, command: expected,
      deliveryBinding: selection.deliveryBinding, taskRecipients: selection.taskRecipients,
      messageRecipientRole: selection.messageRecipientRole, taskStartLeadName: selection.taskStartLeadName,
      ...(receipt.crossTeam ? { crossTeam: receipt.crossTeam } : {}),
      ...(receipt.group ? { group: receipt.group } : {}),
      ...(receipt.goal ? { goal: receipt.goal } : {}),
      ...(receipt.hostCommand ? { hostCommand: receipt.hostCommand } : {}),
      ...(receipt.workSyncNudge ? { workSyncNudge: receipt.workSyncNudge } : {}),
      ...(receipt.nativeInputSource ? { nativeInputSource: receipt.nativeInputSource } : {}),
      ...(receipt.recoverySource ? { recoverySource: receipt.recoverySource } : {}),
      ...(selection.leadRoster ? { leadRoster: selection.leadRoster } : {}) }) !== receipt.fingerprint)
      throw new TeamOwnerError('conflict');
    if (receipt.messageRecipientRole !== undefined && receipt.messageRecipientRole !== selection.messageRecipient?.role)
      throw new TeamOwnerError('hold');
    // Exact recovery still requires the current original attachment and authority checks.
    validateCommandAttachments(expected, options.policy.attachments);
    return receipt;
  });
}

/** Original task recovery authority, called within the existing owner fence. */
export function capturedTaskAuthorityCurrent(
  options: Parameters<typeof lookupCapturedTeamCommand>[0], receipt: CommandReceipt
): boolean {
  try {
    const grant = options.authorize(receipt.principalId, 'task.write');
    const current = lookupCapturedTeamCommand(options, receipt.principalId, receipt.commandId, receipt.command);
    return (
      receipt.command.operation !== 'message.send' &&
      receipt.phase !== 'rejected' &&
      receipt.authorityRevision === (grant.revision ?? 1) &&
      !!current &&
      current.fingerprint === receipt.fingerprint &&
      current.authorityRevision === receipt.authorityRevision &&
      receipt.fingerprint === teamCommandFingerprint(receipt)
    );
  } catch {
    return false;
  }
}
