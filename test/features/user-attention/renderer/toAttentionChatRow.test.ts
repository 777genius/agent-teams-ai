import { describe, expect, it } from 'vitest';

import { toAttentionChatRow } from '../../../../src/features/user-attention/renderer/view-models/toAttentionChatRow';

import type { AttentionChat } from '../../../../src/features/user-attention/core/domain/buildAttention';

describe('attention chat preview', () => {
  it('retains the bounded message for CSS truncation while keeping sender attribution', () => {
    const text = 'Please review: ' + 'long message '.repeat(30);
    const chat: AttentionChat = {
      teamName: 'test-team',
      teamDisplayName: 'Test team',
      scope: { kind: 'group', groupChatId: 'group-1' },
      name: 'Group',
      unreadCount: 1,
      latestUnread: {
        from: 'alice',
        to: 'user',
        text,
        timestamp: '2026-11-30T12:00:00Z',
        read: false,
      },
    };
    const row = toAttentionChatRow(chat);
    expect(row.previewText).toBe(text.trim());
    expect(row.previewText.length).toBeGreaterThan(88);
    expect(row.previewFrom).toBe('alice');
  });
});
