import { describe, expect, it, vi } from 'vitest';

import { getOpenCodeForegroundBypassMessageIds } from '../TeamProvisioningOpenCodeForegroundBypass';

describe('OpenCode recovery foreground bypass', () => {
  it('bypasses only the exact member and lane with a terminal session error', async () => {
    const list = vi.fn().mockResolvedValue([
      {
        inboxMessageId: 'matched',
        laneId: 'primary',
        memberName: 'alice',
        status: 'failed_terminal',
        responseState: 'session_error',
      },
      {
        inboxMessageId: 'other-member',
        laneId: 'primary',
        memberName: 'bob',
        status: 'failed_terminal',
        responseState: 'session_error',
      },
      {
        inboxMessageId: 'other-lane',
        laneId: 'secondary',
        memberName: 'alice',
        status: 'failed_terminal',
        responseState: 'session_error',
      },
      {
        inboxMessageId: 'pending',
        laneId: 'primary',
        memberName: 'alice',
        status: 'accepted',
        responseState: 'session_error',
      },
      {
        inboxMessageId: 'group',
        laneId: 'primary',
        memberName: 'alice',
        status: 'failed_terminal',
        responseState: 'session_error',
        groupChatId: 'g',
      },
    ]);
    const result = await getOpenCodeForegroundBypassMessageIds(
      {
        teamName: 'team',
        memberName: 'Alice',
        canonicalMemberName: 'Alice',
        laneId: 'primary',
        foregroundMessages: [],
      },
      {
        getOpenCodeAgendaSyncRecoveryBypassMessageIds: async () => new Set<string>(),
        createOpenCodePromptDeliveryLedger: (() => ({ list })) as never,
      }
    );
    expect([...result]).toEqual(['matched']);
  });
});
