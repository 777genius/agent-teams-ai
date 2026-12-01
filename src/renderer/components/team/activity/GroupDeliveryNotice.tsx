import { useEffect, useState } from 'react';

import { isHostTeamSelectionKey } from '@features/agent-backend/contracts';
import { useAppTranslation } from '@features/localization/renderer';
import { api } from '@renderer/api';

import type { InboxMessage } from '@shared/types';

const HOST_DELIVERY_READ_CONCURRENCY = 8;
let activeHostDeliveryReads = 0;
const queuedHostDeliveryReads: (() => void)[] = [];
async function withHostDeliveryReadSlot<T>(
  read: () => Promise<T>,
  active: () => boolean
): Promise<T> {
  if (!active()) throw new Error('Host delivery observer disposed');
  if (activeHostDeliveryReads >= HOST_DELIVERY_READ_CONCURRENCY)
    await new Promise<void>((resolve) => queuedHostDeliveryReads.push(resolve));
  if (!active()) {
    queuedHostDeliveryReads.shift()?.();
    throw new Error('Host delivery observer disposed');
  }
  activeHostDeliveryReads += 1;
  try {
    return await read();
  } finally {
    activeHostDeliveryReads -= 1;
    queuedHostDeliveryReads.shift()?.();
  }
}

export const GroupDeliveryNotice = ({
  teamName,
  message,
}: {
  teamName: string;
  message: InboxMessage;
}) => {
  const { t } = useAppTranslation('team');
  const recipients = message.groupChatId ? message.groupDeliverySummary?.recipients : undefined;
  const recordedAt = message.groupDeliverySummary?.recordedAt;
  const [unconfirmed, setUnconfirmed] = useState<string[]>([]);

  useEffect(() => {
    setUnconfirmed([]);
    if (!recipients || !recordedAt) return;
    const pending = recipients.filter(({ status }) => status === 'queued' || status === 'unknown');
    if (!pending.length) return;
    const remaining = new Map(
      pending.map((recipient) => [recipient.physicalMessageId, recipient] as const)
    );
    const unconfirmedByMessage = new Map<string, string>();
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = Date.parse(recordedAt) + 120_000;
    const host = isHostTeamSelectionKey(teamName);

    async function refresh(): Promise<void> {
      const batch = [...remaining.values()];
      const statuses = await Promise.allSettled(
        batch.map(async (recipient) => {
          if (host) {
            const read = api.teams.getHostMessageDeliveryStatus;
            if (!read) throw new Error('Host delivery observation unavailable');
            const status = await withHostDeliveryReadSlot(
              () => read(teamName, recipient.physicalMessageId),
              () => active
            );
            if (
              status.source !== 'captured-host' ||
              status.messageId !== recipient.physicalMessageId
            )
              throw new Error('Host delivery identity changed');
            return {
              recipient,
              unconfirmed: status.confirmation === 'unconfirmed',
              responsePending: status.responsePending,
            };
          }
          const status = await api.teams.getOpenCodeRuntimeDeliveryStatus(
            teamName,
            recipient.physicalMessageId
          );
          return {
            recipient,
            unconfirmed:
              status?.ledgerStatus === 'failed_terminal' &&
              status.reason === 'group_delivery_unconfirmed',
            responsePending: status?.responsePending,
          };
        })
      );
      if (!active) return;
      const expired = Date.now() >= deadline;
      statuses.forEach((result, index) => {
        const recipient = batch[index];
        if (result.status === 'rejected') {
          if (host && expired)
            unconfirmedByMessage.set(recipient.physicalMessageId, recipient.memberName);
          return;
        }
        if (
          result.value.unconfirmed ||
          (host && expired && result.value.responsePending !== false)
        )
          unconfirmedByMessage.set(recipient.physicalMessageId, recipient.memberName);
        else unconfirmedByMessage.delete(recipient.physicalMessageId);
        if (result.value.responsePending === false)
          remaining.delete(recipient.physicalMessageId);
      });
      setUnconfirmed([...unconfirmedByMessage.values()]);
      if (Date.now() < deadline && remaining.size > 0)
        timer = setTimeout(() => void refresh(), 15_000);
    }

    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [teamName, recipients, recordedAt]);

  return unconfirmed.length ? (
    <p role="status" className="px-3 py-1 text-xs text-amber-400">
      {t('messages.groups.deliveryUnconfirmed', { names: unconfirmed.join(', ') })}
    </p>
  ) : null;
};
