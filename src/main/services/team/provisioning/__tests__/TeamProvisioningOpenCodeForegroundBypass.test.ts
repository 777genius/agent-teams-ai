import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { upsertOpenCodeRuntimeLaneIndexEntry } from '../../opencode/store/OpenCodeRuntimeManifestEvidenceReader';
import {
  getOpenCodeMemberDeliveryBusyStatus,
  type OpenCodeMemberDeliveryBusyStatusPorts,
} from '../TeamProvisioningOpenCodeRuntimeDelivery';

const LANE = 'secondary:opencode:alice';

describe('busy status after a delivery ended on a session error', () => {
  let teamsBasePath: string;

  beforeEach(async () => {
    teamsBasePath = await mkdtemp(path.join(tmpdir(), 'opencode-foreground-bypass-'));
    await upsertOpenCodeRuntimeLaneIndexEntry({
      teamsBasePath,
      teamName: 'team',
      laneId: LANE,
      state: 'active',
    });
  });

  afterEach(async () => {
    await rm(teamsBasePath, { recursive: true, force: true });
  });

  function readBusyStatus(record: Record<string, unknown>, extraUnreadId?: string) {
    const scheduleWake = vi.fn();
    const ledger = {
      list: async () => [
        { inboxMessageId: 'message-1', laneId: LANE, memberName: 'alice', ...record },
      ],
      getActiveForMember: async () => null,
    };
    const ports = {
      teamsBasePath,
      isOpenCodeRuntimeRecipient: async () => true,
      resolveOpenCodeMemberDeliveryIdentity: async () => ({
        ok: true,
        canonicalMemberName: 'alice',
        laneId: LANE,
      }),
      inboxReader: {
        getMessagesFor: async () =>
          ['message-1', ...(extraUnreadId ? [extraUnreadId] : [])].map((messageId) => ({
            from: 'user',
            text: 'Do the work',
            timestamp: '2026-01-01T10:00:00.000Z',
            read: false,
            messageId,
          })),
      },
      getOpenCodeAgendaSyncRecoveryBypassMessageIds: async () => new Set<string>(),
      tryGetActiveOpenCodePromptDeliveryRecord: async () => null,
      createOpenCodePromptDeliveryLedger: () => ledger,
      scheduleOpenCodeMemberInboxDeliveryWake: scheduleWake,
    } as unknown as OpenCodeMemberDeliveryBusyStatusPorts;
    return getOpenCodeMemberDeliveryBusyStatus(
      { teamName: 'team', memberName: 'alice', nowIso: '2026-01-01T10:05:00.000Z' },
      ports
    ).then((status) => ({ status, scheduleWake }));
  }

  it('lets runtime recovery start although the failed message is still unread', async () => {
    const { status, scheduleWake } = await readBusyStatus({
      status: 'failed_terminal',
      responseState: 'session_error',
    });
    expect(status).toEqual({ busy: false });
    expect(scheduleWake).not.toHaveBeenCalled();
  });

  it.each([
    { status: 'accepted', responseState: 'session_error' },
    { status: 'failed_terminal', responseState: 'pending' },
    { status: 'failed_terminal', responseState: 'session_error', groupChatId: 'group-1' },
  ])('stays busy for $status with $responseState (group: $groupChatId)', async (record) => {
    const { status } = await readBusyStatus(record);
    expect(status).toMatchObject({ busy: true, reason: 'opencode_foreground_inbox_unread' });
  });

  it('stays busy while another message waits', async () => {
    const { status } = await readBusyStatus(
      { status: 'failed_terminal', responseState: 'session_error' },
      'message-2'
    );
    expect(status).toMatchObject({ busy: true, activeMessageId: 'message-2' });
  });
});
