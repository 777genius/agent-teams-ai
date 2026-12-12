import assert from 'node:assert/strict';
import test from 'node:test';
import './opencode-peer-host-fixture.test.mjs';

import { createPeerModelFixture } from './opencode-peer-model-fixture.ts';

const teamName = 'TEST-peer-retry-team';
const nonce = '57d2b81b-c0c0-4921-be92-968a2d0b7739';
const messageId = '4c46bedc-6f40-4c6b-8506-d47a379660f4';

function body(input) {
  const candidates = new Map([[nonce, {
    from: 'alice',
    to: 'bob',
    ...(input.candidateSeedMessageId ? { seedMessageId: input.candidateSeedMessageId } : {}),
  }]]);
  const actions = new Map();
  if (input.challengeStarted || input.challengeCompleted) {
    actions.set('challenge:' + nonce, {
      kind: 'challenge',
      from: 'alice',
      to: 'bob',
      nonce,
      text: 'CHALLENGE:' + nonce,
      completedToolResult: input.challengeCompleted === true,
      callId: 'call_' + nonce.replaceAll('-', '') + '_challenge',
      messageId: input.challengeCompleted ? 'committed-challenge-message' : 'uncertain-message-id',
    });
  }
  const seedReports = new Map();
  const model = createPeerModelFixture({ teamName, candidates, actions, seedReports });
  const relay = input.relayOfMessageId ?? messageId;
  const command = 'PEER_SEED:alice:bob:' + nonce;
  const inbound = input.retry
    ? '<opencode_delivery_retry>\n' +
      'Retry attempt 2/3 for inbound app messageId "' + messageId + '".\n' +
      'Send a concrete reply using message_send with relayOfMessageId="' + relay + '".\n' +
      '</opencode_delivery_retry>\n\n' + command
    : command;
  const envelope = JSON.stringify({
    teamName,
    to: 'user',
    from: 'alice',
    source: 'runtime_delivery',
    relayOfMessageId: relay,
  });
  const messages = [{
    role: 'user',
    content: '<opencode_app_message_delivery>' + envelope +
      '</opencode_app_message_delivery>\n<opencode_inbound_app_message>' +
      inbound + '</opencode_inbound_app_message>',
  }];
  if (input.challengeContinuation) {
    const callId = 'call_' + nonce.replaceAll('-', '') + '_challenge';
    const sentId = 'committed-challenge-message';
    const challengeInput = {
      teamName,
      from: 'alice',
      to: 'bob',
      text: 'CHALLENGE:' + nonce,
    };
    messages.push({
      role: 'assistant',
      tool_calls: [{
        id: callId,
        type: 'function',
        function: { name: 'agent-teams_message_send', arguments: JSON.stringify(challengeInput) },
      }],
    });
    messages.push({
      role: 'tool',
      tool_call_id: callId,
      content: JSON.stringify({
        deliveredToInbox: true,
        messageId: sentId,
        message: { ...challengeInput, messageId: sentId },
      }),
    });
  }
  const tools = [{
    type: 'function',
    function: { name: 'agent-teams_message_send' },
  }];
  const decision = model({ messages, tools });
  return { decision, candidate: candidates.get(nonce), actions, seedReports, model, messages, tools };
}

function peerBody(kind, omitAction, waitForChallengeReceipt = false, deferDecision = false) {
  const candidates = new Map([[
    nonce,
    { from: 'alice', to: 'bob', seedMessageId: messageId },
  ]]);
  const actions = new Map();
  const challengeMessageId = 'committed-challenge-message';
  const ackMessageId = 'committed-ack-message';
  const challengeCallId = 'call_' + nonce.replaceAll('-', '') + '_challenge';
  const ackCallId = 'call_' + nonce.replaceAll('-', '') + '_ack';
  if (omitAction !== 'challenge') actions.set('challenge:' + nonce, {
    kind: 'challenge',
    from: 'alice',
    to: 'bob',
    nonce,
    text: 'CHALLENGE:' + nonce,
    completedToolResult: true,
    callId: challengeCallId,
    messageId: challengeMessageId,
  });
  if (kind === 'ack' && omitAction !== 'ack') {
    actions.set('ack:' + nonce, {
      kind: 'ack',
      from: 'bob',
      to: 'alice',
      nonce,
      text: 'ACK:' + nonce,
      completedToolResult: true,
      callId: ackCallId,
      messageId: ackMessageId,
    });
  }
  const from = kind === 'challenge' ? 'bob' : 'alice';
  const relayOfMessageId = kind === 'challenge' ? challengeMessageId : ackMessageId;
  const command = kind === 'challenge' ? 'CHALLENGE:' + nonce : 'ACK:' + nonce;
  const envelope = JSON.stringify({
    teamName,
    // Match OpenCodeRuntimeMessageText's replyRecipient for each peer direction.
    to: kind === 'challenge' ? 'alice' : 'bob',
    from,
    source: 'runtime_delivery',
    relayOfMessageId,
  });
  const model = createPeerModelFixture({
    teamName,
    candidates,
    actions,
    seedReports: new Map(),
    waitForChallengeReceipt,
  });
  const messages = [{
    role: 'user',
    content: '<opencode_app_message_delivery>' + envelope +
      '</opencode_app_message_delivery>\n<opencode_inbound_app_message>' +
      command + '</opencode_inbound_app_message>',
  }];
  const tools = [{
    type: 'function',
    function: { name: 'agent-teams_message_send' },
  }];
  const decision = deferDecision ? undefined : model({ messages, tools });
  return { decision, actions, model, messages, tools, challengeMessageId, relayOfMessageId };

}

test('first observation of the original human seed is admitted on a delivery retry', () => {
  const result = body({ retry: true });
  assert.equal(result.candidate?.seedMessageId, messageId);
  assert.equal(result.decision?.name, 'agent-teams_message_send');
  assert.equal(result.decision?.input?.text, 'CHALLENGE:' + nonce);
  assert.equal(result.decision?.input?.from, 'alice');
  assert.equal(result.decision?.input?.to, 'bob');
});

test('a retry cannot repeat a challenge once its original send is uncertain', () => {
  const result = body({
    retry: true,
    candidateSeedMessageId: messageId,
    challengeStarted: true,
  });
  assert.equal(result.decision?.id, 'rejected_' + nonce);
  assert.equal(result.decision?.name, undefined);
});

test('a retry cannot claim a different original human message', () => {
  const result = body({ retry: true, relayOfMessageId: 'different-original-message' });
  assert.equal(result.decision?.id, 'rejected_retry');
  assert.equal(result.decision?.name, undefined);
});

test('an unwrapped original human seed keeps its existing admission path', () => {
  const result = body({ retry: false });
  assert.equal(result.candidate?.seedMessageId, messageId);
  assert.equal(result.decision?.name, 'agent-teams_message_send');
  assert.equal(result.decision?.input?.text, 'CHALLENGE:' + nonce);
});

test('a retry after a completed challenge continues the original report without resending it', () => {
  const result = body({
    retry: true,
    candidateSeedMessageId: messageId,
    challengeCompleted: true,
  });
  assert.equal(result.decision?.name, 'agent-teams_message_send');
  assert.equal(result.decision?.id, 'call_' + nonce.replaceAll('-', '') + '_seed-report');
  assert.equal(result.decision?.input?.from, 'alice');
  assert.equal(result.decision?.input?.to, 'user');
  assert.equal(
    result.decision?.input?.text,
    'Sent the requested peer challenge CHALLENGE:' + nonce + ' to bob.'
  );
  assert.equal(result.decision?.input?.relayOfMessageId, messageId);
});

test('the exact challenge tool receipt on a retry continuation is accepted before reporting', () => {
  const result = body({
    retry: true,
    candidateSeedMessageId: messageId,
    challengeContinuation: true,
  });
  assert.equal(
    result.actions.get('challenge:' + nonce)?.messageId,
    'committed-challenge-message'
  );
  assert.equal(result.decision?.name, 'agent-teams_message_send');
  assert.equal(result.decision?.id, 'call_' + nonce.replaceAll('-', '') + '_seed-report');
  assert.equal(result.decision?.input?.text,
    'Sent the requested peer challenge CHALLENGE:' + nonce + ' to bob.');
});

test('runtime-delivered peer challenge uses the runtime peer envelope and emits ACK', () => {
  const result = peerBody('challenge');
  assert.equal(result.decision?.name, 'agent-teams_message_send');
  assert.equal(result.decision?.input?.from, 'bob');
  assert.equal(result.decision?.input?.to, 'alice');
  assert.equal(result.decision?.input?.text, 'ACK:' + nonce);
  assert.equal(result.decision?.input?.relayOfMessageId, 'committed-challenge-message');
});

test('runtime-delivered peer ACK uses the runtime peer envelope and commits a silent read', () => {
  const result = peerBody('ack');
  assert.equal(result.decision?.id, 'silent_' + nonce.replaceAll('-', ''));
  assert.equal(result.decision?.text, '');
});

test('runtime-delivered peer challenge without its completed send receipt is refused', () => {
  const result = peerBody('challenge', 'challenge');
  assert.equal(result.decision?.id, 'rejected_' + nonce);
  assert.equal(result.decision?.name, undefined);
});

test('runtime-delivered peer ACK without its completed send receipt is refused', () => {
  const result = peerBody('ack', 'ack');
  assert.equal(result.decision?.id, 'rejected_' + nonce);
  assert.equal(result.decision?.name, undefined);
});

test('ordinary duplicate challenge remains pending until the first ACK receipt', async () => {
  const result = peerBody('challenge');
  assert.equal(result.decision?.name, 'agent-teams_message_send');
  const repeated = result.model({ messages: result.messages, tools: result.tools });
  assert.ok(repeated instanceof Promise);
  let settled = false;
  const pending = repeated.then((decision) => {
    settled = true;
    return decision;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);

  const callId = 'call_' + nonce.replaceAll('-', '') + '_ack';
  const input = {
    teamName,
    from: 'bob',
    to: 'alice',
    text: 'ACK:' + nonce,
    source: 'runtime_delivery',
    relayOfMessageId: result.challengeMessageId,
  };
  const messages = [
    ...result.messages,
    {
      role: 'assistant',
      tool_calls: [{
        id: callId,
        type: 'function',
        function: { name: 'agent-teams_message_send', arguments: JSON.stringify(input) },
      }],
    },
    {
      role: 'tool',
      tool_call_id: callId,
      content: JSON.stringify({
        deliveredToInbox: true,
        messageId: 'committed-ack-message',
        message: { ...input, messageId: 'committed-ack-message' },
      }),
    },
  ];
  assert.equal(result.model({ messages, tools: result.tools })?.id, 'done_' + nonce);
  assert.equal((await pending)?.id, 'done_' + nonce);
  assert.equal(result.actions.get('ack:' + nonce)?.messageId, 'committed-ack-message');
});

test('ordinary challenge continuation records the exact ACK receipt and never resends', () => {
  const result = peerBody('challenge');
  const callId = 'call_' + nonce.replaceAll('-', '') + '_ack';
  const input = {
    teamName,
    from: 'bob',
    to: 'alice',
    text: 'ACK:' + nonce,
    source: 'runtime_delivery',
    relayOfMessageId: result.challengeMessageId,
  };
  const messages = [
    ...result.messages,
    {
      role: 'assistant',
      tool_calls: [{
        id: callId,
        type: 'function',
        function: { name: 'agent-teams_message_send', arguments: JSON.stringify(input) },
      }],
    },
    {
      role: 'tool',
      tool_call_id: callId,
      content: JSON.stringify({
        deliveredToInbox: true,
        messageId: 'committed-ack-message',
        message: { ...input, messageId: 'committed-ack-message' },
      }),
    },
  ];
  const completed = result.model({ messages, tools: result.tools });
  assert.equal(completed?.id, 'done_' + nonce);
  assert.equal(result.actions.get('ack:' + nonce)?.messageId, 'committed-ack-message');
  const duplicate = result.model({ messages: result.messages, tools: result.tools });
  assert.equal(duplicate?.id, 'done_' + nonce);
  assert.equal(duplicate?.name, undefined);
});

test('seed retry reconciles the original challenge receipt before the retry user frame', () => {
  const result = body({ retry: true });
  const callId = 'call_' + nonce.replaceAll('-', '') + '_challenge';
  const input = { teamName, from: 'alice', to: 'bob', text: 'CHALLENGE:' + nonce };
  const receipt = {
    deliveredToInbox: true,
    messageId: 'committed-challenge-before-retry',
    message: { ...input, messageId: 'committed-challenge-before-retry' },
  };
  const retryEnvelope = JSON.stringify({
    teamName,
    to: 'user',
    from: 'alice',
    source: 'runtime_delivery',
    relayOfMessageId: messageId,
  });
  const retryMessage = {
    role: 'user',
    content: '<opencode_app_message_delivery>' + retryEnvelope +
      '</opencode_app_message_delivery>\n<opencode_inbound_app_message>' +
      '<opencode_delivery_retry>\n' +
      'Retry attempt 2/3 for inbound app messageId "' + messageId + '".\n' +
      'Send a concrete reply using message_send with relayOfMessageId="' + messageId + '".\n' +
      '</opencode_delivery_retry>\n\nPEER_SEED:alice:bob:' + nonce +
      '</opencode_inbound_app_message>',
  };
  const resumed = result.model({
    messages: [
      ...result.messages,
      {
        role: 'assistant',
        tool_calls: [{
          id: callId,
          type: 'function',
          function: { name: 'agent-teams_message_send', arguments: JSON.stringify(input) },
        }],
      },
      { role: 'tool', tool_call_id: callId, content: JSON.stringify(receipt) },
      retryMessage,
    ],
    tools: result.tools,
  });
  assert.equal(result.actions.get('challenge:' + nonce)?.messageId, receipt.messageId);
  assert.equal(resumed?.id, 'call_' + nonce.replaceAll('-', '') + '_seed-report');
  assert.equal(resumed?.input?.to, 'user');
});

test('challenge retry reconciles the original ACK receipt before the retry user frame', () => {
  const result = peerBody('challenge');
  const callId = 'call_' + nonce.replaceAll('-', '') + '_ack';
  const input = {
    teamName,
    from: 'bob',
    to: 'alice',
    text: 'ACK:' + nonce,
    source: 'runtime_delivery',
    relayOfMessageId: result.challengeMessageId,
  };
  const ackId = 'committed-ack-before-retry';
  const retryEnvelope = JSON.stringify({
    teamName,
    to: 'alice',
    from: 'bob',
    source: 'runtime_delivery',
    relayOfMessageId: result.challengeMessageId,
  });
  const retryMessage = {
    role: 'user',
    content: '<opencode_app_message_delivery>' + retryEnvelope +
      '</opencode_app_message_delivery>\n<opencode_inbound_app_message>' +
      '<opencode_delivery_retry>\n' +
      'Retry attempt 2/3 for inbound app messageId "' + result.challengeMessageId + '".\n' +
      'Send a concrete reply using message_send with relayOfMessageId="' + result.challengeMessageId + '".\n' +
      '</opencode_delivery_retry>\n\nCHALLENGE:' + nonce +
      '</opencode_inbound_app_message>',
  };
  const resumed = result.model({
    messages: [
      ...result.messages,
      {
        role: 'assistant',
        tool_calls: [{
          id: callId,
          type: 'function',
          function: { name: 'agent-teams_message_send', arguments: JSON.stringify(input) },
        }],
      },
      {
        role: 'tool',
        tool_call_id: callId,
        content: JSON.stringify({
          deliveredToInbox: true,
          messageId: ackId,
          message: { ...input, messageId: ackId },
        }),
      },
      retryMessage,
    ],
    tools: result.tools,
  });
  assert.equal(result.actions.get('ack:' + nonce)?.messageId, ackId);
  assert.equal(resumed?.id, 'done_' + nonce);
});

test('ordinary duplicate seed cannot emit a second challenge before the first receipt', () => {
  const result = body({ retry: false });
  assert.equal(result.decision?.id, 'call_' + nonce.replaceAll('-', '') + '_challenge');
  const repeated = result.model({ messages: result.messages, tools: result.tools });
  assert.equal(repeated?.id, 'rejected_' + nonce);
  assert.equal(repeated?.name, undefined);
  assert.equal(result.actions.size, 0);
});

test('an ordinary seed cannot report a challenge without a completed send receipt', () => {
  const result = body({ retry: false, challengeStarted: true });
  assert.equal(result.decision?.id, 'rejected_' + nonce);
  assert.equal(result.decision?.name, undefined);
  assert.equal(result.seedReports.size, 0);
});

function committedSendMessages(decision, sentId) {
  assert.equal(decision?.name, 'agent-teams_message_send');
  return [
    {
      role: 'assistant',
      tool_calls: [{
        id: decision.id,
        type: 'function',
        function: { name: decision.name, arguments: JSON.stringify(decision.input) },
      }],
    },
    {
      role: 'tool',
      tool_call_id: decision.id,
      content: JSON.stringify({
        deliveredToInbox: true,
        messageId: sentId,
        message: { ...decision.input, messageId: sentId },
      }),
    },
  ];
}

for (const retry of [false, true]) {
  test(`seed report is emitted once until its exact receipt arrives (retry=${retry})`, () => {
    const result = body({ retry });
    const messages = [
      ...result.messages,
      ...committedSendMessages(result.decision, 'committed-challenge-message'),
    ];
    const report = result.model({ messages, tools: result.tools });
    assert.equal(report?.id, 'call_' + nonce.replaceAll('-', '') + '_seed-report');
    assert.equal(result.actions.get('challenge:' + nonce)?.messageId, 'committed-challenge-message');
    const duplicate = result.model({ messages, tools: result.tools });
    assert.equal(duplicate?.id, 'rejected_' + nonce);
    assert.equal(duplicate?.name, undefined);
    assert.equal(result.seedReports.size, 0);
    const completed = result.model({
      messages: [...messages, ...committedSendMessages(report, 'committed-report-message')],
      tools: result.tools,
    });
    assert.equal(completed?.id, 'done_' + nonce);
    assert.equal(result.seedReports.get('seed-report:' + nonce)?.messageId, 'committed-report-message');
    const repeated = result.model({ messages, tools: result.tools });
    assert.equal(repeated?.id, 'done_' + nonce);
    assert.equal(repeated?.name, undefined);
  });
}


test('early peer challenge stays pending only after its matching send has been issued', async () => {
  const result = peerBody('challenge', 'challenge', true, true);
  const seedEnvelope = JSON.stringify({
    teamName,
    to: 'user',
    from: 'alice',
    source: 'runtime_delivery',
    relayOfMessageId: messageId,
  });
  const challengeInput = {
    teamName,
    from: 'alice',
    to: 'bob',
    text: 'CHALLENGE:' + nonce,
  };
  const seedMessages = [{
    role: 'user',
    content: '<opencode_app_message_delivery>' + seedEnvelope +
      '</opencode_app_message_delivery>\n<opencode_inbound_app_message>PEER_SEED:alice:bob:' +
      nonce + '</opencode_inbound_app_message>',
  }];
  const issued = result.model({ messages: seedMessages, tools: result.tools });
  assert.equal(issued?.name, 'agent-teams_message_send');
  assert.equal(issued?.input?.text, 'CHALLENGE:' + nonce);

  let settled = false;
  const pending = result.model({ messages: result.messages, tools: result.tools }).then((decision) => {
    settled = true;
    return decision;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false, 'do not return a refusal that could commit the inbox read');

  const callId = 'call_' + nonce.replaceAll('-', '') + '_challenge';
  const senderContinuation = [
    {
      role: 'user',
      content: '<opencode_app_message_delivery>' + seedEnvelope +
        '</opencode_app_message_delivery>\n<opencode_inbound_app_message>PEER_SEED:alice:bob:' +
        nonce + '</opencode_inbound_app_message>',
    },
    {
      role: 'assistant',
      tool_calls: [{
        id: callId,
        type: 'function',
        function: { name: 'agent-teams_message_send', arguments: JSON.stringify(challengeInput) },
      }],
    },
    {
      role: 'tool',
      tool_call_id: callId,
      content: JSON.stringify({
        deliveredToInbox: true,
        messageId: result.challengeMessageId,
        message: { ...challengeInput, messageId: result.challengeMessageId },
      }),
    },
  ];
  result.model({ messages: senderContinuation, tools: result.tools });
  const decision = await pending;
  assert.equal(decision?.name, 'agent-teams_message_send');
  assert.equal(decision?.input?.text, 'ACK:' + nonce);
  assert.equal(decision?.input?.relayOfMessageId, result.challengeMessageId);
  assert.equal(result.actions.get('challenge:' + nonce)?.messageId, result.challengeMessageId);
});

test('unsolicited early peer challenge is refused instead of waiting without an issued send', () => {
  const result = peerBody('challenge', 'challenge', true);
  assert.equal(result.decision?.id, 'rejected_' + nonce);
  assert.equal(result.decision?.name, undefined);
  assert.equal(result.actions.has('challenge:' + nonce), false);
});


test('early peer ACK stays pending until the original ACK sender receipt is committed', async () => {
  const result = peerBody('challenge');
  assert.equal(result.decision?.name, 'agent-teams_message_send');
  let settled = false;
  const ackEnvelope = JSON.stringify({
    teamName,
    to: 'bob',
    from: 'alice',
    source: 'runtime_delivery',
    relayOfMessageId: 'committed-ack-message',
  });
  const pendingAck = result.model({
    messages: [{
      role: 'user',
      content: '<opencode_app_message_delivery>' + ackEnvelope +
        '</opencode_app_message_delivery>\n<opencode_inbound_app_message>ACK:' +
        nonce + '</opencode_inbound_app_message>',
    }],
    tools: result.tools,
  }).then((decision) => {
    settled = true;
    return decision;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false, 'do not consume an ACK before its send receipt exists');

  const ackInput = {
    teamName,
    from: 'bob',
    to: 'alice',
    text: 'ACK:' + nonce,
    source: 'runtime_delivery',
    relayOfMessageId: result.challengeMessageId,
  };
  const ackCallId = 'call_' + nonce.replaceAll('-', '') + '_ack';
  const senderContinuation = [
    ...result.messages,
    {
      role: 'assistant',
      tool_calls: [{
        id: ackCallId,
        type: 'function',
        function: { name: 'agent-teams_message_send', arguments: JSON.stringify(ackInput) },
      }],
    },
    {
      role: 'tool',
      tool_call_id: ackCallId,
      content: JSON.stringify({
        deliveredToInbox: true,
        messageId: 'committed-ack-message',
        message: { ...ackInput, messageId: 'committed-ack-message' },
      }),
    },
  ];
  result.model({ messages: senderContinuation, tools: result.tools });
  const decision = await pendingAck;
  assert.equal(decision?.id, 'silent_' + nonce.replaceAll('-', ''));
  assert.equal(decision?.text, '');
  assert.equal(result.actions.get('ack:' + nonce)?.messageId, 'committed-ack-message');
});


test('failed challenge receipt wakes an early peer delivery and refuses it', async () => {
  const result = peerBody('challenge', 'challenge', true, true);
  const seedEnvelope = JSON.stringify({
    teamName,
    to: 'user',
    from: 'alice',
    source: 'runtime_delivery',
    relayOfMessageId: messageId,
  });
  const seedMessages = [{
    role: 'user',
    content: '<opencode_app_message_delivery>' + seedEnvelope +
      '</opencode_app_message_delivery>\n<opencode_inbound_app_message>PEER_SEED:alice:bob:' +
      nonce + '</opencode_inbound_app_message>',
  }];
  const issued = result.model({ messages: seedMessages, tools: result.tools });
  assert.equal(issued?.name, 'agent-teams_message_send');

  const pending = result.model({ messages: result.messages, tools: result.tools });
  let settled = false;
  const observed = pending.then((decision) => {
    settled = true;
    return decision;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);

  const callId = 'call_' + nonce.replaceAll('-', '') + '_challenge';
  result.model({
    messages: [
      ...seedMessages,
      {
        role: 'assistant',
        tool_calls: [{
          id: callId,
          type: 'function',
          function: { name: 'agent-teams_message_send', arguments: JSON.stringify({
            teamName, from: 'alice', to: 'bob', text: 'CHALLENGE:' + nonce,
          }) },
        }],
      },
      { role: 'tool', tool_call_id: callId, is_error: true, content: 'send failed' },
    ],
    tools: result.tools,
  });
  const decision = await observed;
  assert.equal(decision?.name, undefined);
  assert.match(decision?.text ?? '', /Unowned or unconfirmed/);
  assert.equal(result.actions.has('challenge:' + nonce), false);
});

test('failed ACK receipt wakes an early ACK delivery and refuses it', async () => {
  const result = peerBody('challenge');
  assert.equal(result.decision?.name, 'agent-teams_message_send');
  const ackEnvelope = JSON.stringify({
    teamName,
    to: 'bob',
    from: 'alice',
    source: 'runtime_delivery',
    relayOfMessageId: 'failed-ack-message',
  });
  let settled = false;
  const pending = result.model({
    messages: [{
      role: 'user',
      content: '<opencode_app_message_delivery>' + ackEnvelope +
        '</opencode_app_message_delivery>\n<opencode_inbound_app_message>ACK:' +
        nonce + '</opencode_inbound_app_message>',
    }],
    tools: result.tools,
  }).then((decision) => {
    settled = true;
    return decision;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);

  const ackInput = {
    teamName,
    from: 'bob',
    to: 'alice',
    text: 'ACK:' + nonce,
    source: 'runtime_delivery',
    relayOfMessageId: result.challengeMessageId,
  };
  const ackCallId = 'call_' + nonce.replaceAll('-', '') + '_ack';
  result.model({
    messages: [
      ...result.messages,
      {
        role: 'assistant',
        tool_calls: [{
          id: ackCallId,
          type: 'function',
          function: { name: 'agent-teams_message_send', arguments: JSON.stringify(ackInput) },
        }],
      },
      { role: 'tool', tool_call_id: ackCallId, is_error: true, content: 'send failed' },
    ],
    tools: result.tools,
  });
  const decision = await pending;
  assert.equal(decision?.name, undefined);
  assert.match(decision?.text ?? '', /Unowned or unconfirmed/);
  assert.equal(result.actions.has('ack:' + nonce), false);
});
