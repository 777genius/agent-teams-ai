import assert from 'node:assert/strict';
import { test } from 'node:test';

import { correlatedPeerReply, expectedPeerOutcome } from './opencode-peer-receipt.mjs';

test('early peer receipt must match the accepted attempt and exact physical reply', () => {
  const message = { from: 'alice', to: 'bob', text: 'CHALLENGE:nonce', messageId: 'inbound' };
  const reply = { from: 'bob', to: 'alice', text: 'ACK:nonce', messageId: 'reply',
    source: 'runtime_delivery', relayOfMessageId: 'inbound' };
  const receipt = { id: 'delivery', attempts: 1, payloadHash: 'sha256:abcdef012345',
    sessionRefreshAttempts: 0, runtimePromptMessageIds: ['prompt'], lastRuntimePromptMessageId: 'prompt',
    visibleReplyInbox: 'alice', visibleReplyCorrelation: 'relayOfMessageId', visibleReplyMessageId: 'reply',
    lastDeliveryAttemptIdWithAcceptedPrompt: 'delivery:1:sha256:abcde' };
  assert.equal(correlatedPeerReply(message, [message, reply], receipt), true);
  for (const patch of [
    { from: 'mallory' }, { to: 'mallory' }, { text: 'ACK:other' },
    { source: 'ordinary' }, { relayOfMessageId: 'other' }, { messageId: 'other' },
  ]) assert.equal(correlatedPeerReply(message, [message, { ...reply, ...patch }], receipt), false);
  for (const patch of [
    { visibleReplyCorrelation: 'unrelated' }, { visibleReplyMessageId: 'other' },
    { lastDeliveryAttemptIdWithAcceptedPrompt: null }, { attempts: 2 }, { sessionRefreshAttempts: 1 },
    { visibleReplyInbox: 'mallory' }, { runtimePromptMessageIds: ['other'] },
    { runtimePromptMessageIds: ['prompt', 'other'] }, { lastRuntimePromptMessageId: 'other' },
  ]) assert.equal(correlatedPeerReply(message, [message, reply], { ...receipt, ...patch }), false);
  assert.equal(correlatedPeerReply({ ...message, text: 'ACK:nonce' }, [message, reply], receipt), false);
});

test('a silent ACK cannot pass as a responded or unobserved turn', () => {
  const ack = { text: 'ACK:nonce' };
  assert.equal(expectedPeerOutcome(ack, { status: 'unanswered', responseState: 'empty_assistant_turn' }), true);
  assert.equal(expectedPeerOutcome(ack, { status: 'responded', responseState: 'responded_visible_message' }), false);
  assert.equal(expectedPeerOutcome(ack, { status: 'unanswered', responseState: 'not_observed' }), false);
  assert.equal(expectedPeerOutcome({ text: 'unrelated' }, { status: 'responded' }), false);
});
