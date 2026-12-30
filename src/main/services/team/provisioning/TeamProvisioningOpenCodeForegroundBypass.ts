import type { OpenCodeMemberDeliveryBusyStatusPorts } from './TeamProvisioningOpenCodeRuntimeDelivery';
import type { InboxMessage, TaskRef } from '@shared/types';

/**
 * Unread foreground messages that must not keep a member busy.
 *
 * A message whose turn ended on a session error stays unread, but its delivery
 * is over and will not be sent again. Counting it as pending work would defer
 * the runtime recovery that is meant to resume it, forever.
 */
export async function getOpenCodeForegroundBypassMessageIds(
  input: {
    teamName: string;
    memberName: string;
    canonicalMemberName: string;
    laneId: string;
    workSyncIntent?: 'agenda_sync' | 'review_pickup';
    taskRefs?: TaskRef[];
    foregroundMessages: InboxMessage[];
  },
  ports: Pick<
    OpenCodeMemberDeliveryBusyStatusPorts,
    'getOpenCodeAgendaSyncRecoveryBypassMessageIds' | 'createOpenCodePromptDeliveryLedger'
  >
): Promise<Set<string>> {
  const { teamName, memberName, workSyncIntent, taskRefs, foregroundMessages } = input;
  const messageIds = new Set(
    await ports.getOpenCodeAgendaSyncRecoveryBypassMessageIds({
      teamName,
      memberName,
      workSyncIntent,
      taskRefs,
      foregroundMessages,
    })
  );
  try {
    const records = await ports.createOpenCodePromptDeliveryLedger(teamName, input.laneId).list();
    for (const record of records) {
      if (
        record.status === 'failed_terminal' &&
        record.responseState === 'session_error' &&
        !record.groupChatId &&
        record.laneId === input.laneId &&
        record.memberName.toLowerCase() === input.canonicalMemberName.toLowerCase()
      ) {
        messageIds.add(record.inboxMessageId);
      }
    }
  } catch {
    // Without ledger proof the message still counts as pending work.
  }
  return messageIds;
}
