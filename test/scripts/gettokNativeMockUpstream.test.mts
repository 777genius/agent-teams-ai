import assert from 'node:assert/strict';
import test from 'node:test';

import {
  nativeManagedRestartMarker,
  nativeManagedRestartRefusal,
  startMockUpstream,
} from '../../scripts/e2e/gateway-provider/mockUpstream.ts';

await test('native mock rejects tool results with changed arguments or reversed transcript order', async () => {
  const upstream = await startMockUpstream({
    host: '127.0.0.1',
    nativeReadOnlyToolPath: '/synthetic-native-read-only-fixture',
  });
  try {
    const input = {
      action: 'restart',
      commandId: 'TEST-command',
      expectedGeneration: 'generation-1',
      launchId: 'TEST-launch',
      memberId: 'alice',
      rosterRevision: 'a'.repeat(64),
    };
    const prompt = `${nativeManagedRestartMarker} ${JSON.stringify(input)}`;
    const tools = [
      {
        type: 'function',
        function: {
          name: 'team_member_action_prepare',
          description: 'TEST managed restart preparation',
          parameters: { type: 'object', properties: {} },
        },
      },
    ];
    const initial = await fetch(upstream.baseUrl + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-5.1',
        messages: [{ role: 'user', content: prompt }],
        tools,
      }),
    });
    assert.equal(initial.status, 200);
    const initialBody = (await initial.json()) as {
      choices: { message: { tool_calls: { id: string; function: { name: string; arguments: string } }[] } }[];
    };
    const issued = initialBody.choices[0]?.message.tool_calls?.[0];
    assert(issued);

    const result = { error: nativeManagedRestartRefusal };
    const continuation = (argumentsValue: unknown) => ({
      model: 'gpt-5.1',
      messages: [
        { role: 'user', content: prompt },
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              ...issued,
              function: { ...issued.function, arguments: JSON.stringify(argumentsValue) },
            },
          ],
        },
        { role: 'tool', tool_call_id: issued.id, content: JSON.stringify(result) },
      ],
      tools,
    });
    const mutated = await fetch(upstream.baseUrl + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(continuation({ ...input, memberId: 'bob' })),
    });
    assert.equal(mutated.status, 400);
    assert.equal(upstream.events.filter((event) => event.kind === 'tool_result').length, 0);

    const reversed = continuation(input);
    const [userMessage, assistantMessage, toolMessage] = reversed.messages;
    assert(userMessage && assistantMessage && toolMessage);
    reversed.messages = [userMessage, toolMessage, assistantMessage];
    const outOfOrder = await fetch(upstream.baseUrl + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(reversed),
    });
    assert.equal(outOfOrder.status, 400);
    assert.equal(upstream.events.filter((event) => event.kind === 'tool_result').length, 0);

    const duplicate = continuation(input);
    const duplicateAssistant = duplicate.messages[1];
    assert(duplicateAssistant?.tool_calls);
    duplicateAssistant.tool_calls.push({
      ...issued,
      function: { ...issued.function, arguments: JSON.stringify({ ...input, memberId: 'bob' }) },
    });
    const duplicateResponse = await fetch(upstream.baseUrl + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(duplicate),
    });
    assert.equal(duplicateResponse.status, 400);
    assert.equal(upstream.events.filter((event) => event.kind === 'tool_result').length, 0);

    const exact = await fetch(upstream.baseUrl + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(continuation(input)),
    });
    assert.equal(exact.status, 200);
    assert.equal(upstream.events.filter((event) => event.kind === 'tool_result').length, 1);
  } finally {
    await upstream.close();
  }
});
