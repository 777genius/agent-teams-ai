import assert from 'node:assert/strict';
import { test } from 'node:test';

import { correlatedPeerReply } from './opencode-peer-receipt.mjs';

test('early peer receipt must match the accepted attempt and exact physical reply', () => {
  const message = { from: 'alice', to: 'bob', text: 'CHALLENGE:nonce', messageId: 'inbound' };
  const reply = { from: 'bob', to: 'alice', text: 'ACK:nonce', messageId: 'reply',
    source: 'runtime_delivery', relayOfMessageId: 'inbound' };
  const receipt = { visibleReplyCorrelation: 'relayOfMessageId', visibleReplyMessageId: 'reply',
    lastDeliveryAttemptIdWithAcceptedPrompt: 'accepted-attempt' };
  assert.equal(correlatedPeerReply(message, [message, reply], receipt), true);
  for (const patch of [
    { from: 'mallory' }, { to: 'mallory' }, { text: 'ACK:other' },
    { source: 'ordinary' }, { relayOfMessageId: 'other' }, { messageId: 'other' },
  ]) assert.equal(correlatedPeerReply(message, [message, { ...reply, ...patch }], receipt), false);
  for (const patch of [
    { visibleReplyCorrelation: 'unrelated' }, { visibleReplyMessageId: 'other' },
    { lastDeliveryAttemptIdWithAcceptedPrompt: null },
  ]) assert.equal(correlatedPeerReply(message, [message, reply], { ...receipt, ...patch }), false);
  assert.equal(correlatedPeerReply({ ...message, text: 'ACK:nonce' }, [message, reply], receipt), false);
});
