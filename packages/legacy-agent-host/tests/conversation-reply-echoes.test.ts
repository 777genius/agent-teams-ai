import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dropReplyEchoes } from '../dist/team/dedupeConversationReplies.js';

const row = (from: string, text: string, timestamp: string, messageId: string) =>
  ({ from, to: 'user', text, timestamp, messageId });

test('hides the session echo of an inbox reply but keeps session-only replies', () => {
    const inbox = [row('alice', 'Done  it', '2026-01-01T00:00:10Z', 'uuid-1')];
    const session = [
      row('alice', 'Done it', '2026-01-01T00:00:12Z', 'host-reply-a'),
      row('bob', 'Only in session', '2026-01-01T00:00:13Z', 'host-reply-b'),
      row('alice', 'Done it', '2026-01-01T00:20:00Z', 'host-reply-c'),
    ];
    assert.deepEqual(dropReplyEchoes(inbox, session).map(m => (m as { messageId: string }).messageId),
      ['host-reply-b', 'host-reply-c']);
});
test('lets one inbox message hide only one echo', () => {
    const inbox = [row('alice', 'OK', '2026-01-01T00:00:00Z', 'u1')];
    const session = [row('alice', 'OK', '2026-01-01T00:00:01Z', 'h1'), row('alice', 'OK', '2026-01-01T00:00:02Z', 'h2')];
    assert.equal(dropReplyEchoes(inbox, session).length, 1);
});
