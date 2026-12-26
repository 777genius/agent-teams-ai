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
      choices: {
        message: { tool_calls: { id: string; function: { name: string; arguments: string } }[] };
      }[];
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

    for (const sameMessage of [true, false]) {
      const duplicated = continuation(input);
      const changed = {
        ...issued,
        function: { ...issued.function, arguments: JSON.stringify({ ...input, memberId: 'bob' }) },
      };
      if (sameMessage) {
        duplicated.messages[1]!.tool_calls!.push(changed);
      } else {
        duplicated.messages.splice(2, 0, {
          role: 'assistant',
          content: null,
          tool_calls: [changed],
        });
      }
      const repeated = await fetch(upstream.baseUrl + '/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(duplicated),
      });
      assert.equal(repeated.status, 400);
      await repeated.arrayBuffer();
      assert.equal(upstream.events.filter((event) => event.kind === 'tool_result').length, 0);
    }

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

const readPath = '/synthetic/README.md';
const fixtureHeading = '# Disposable native GetTok Desktop fixture';
const readEnvelope = [
  `<path>${readPath}</path>`,
  '<type>file</type>',
  '<content>',
  `1: ${fixtureHeading}`,
  '',
  '(End of file - total 1 lines)',
  '</content>',
].join('\n');

async function readFixture() {
  const upstream = await startMockUpstream({ host: '127.0.0.1', nativeReadOnlyToolPath: readPath });
  const user = { role: 'user', content: 'NATIVE_GETTOK_TOOL_READ' };
  const request = (messages: unknown[]) =>
    fetch(upstream.baseUrl + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-5.1',
        messages,
        tools: [{ type: 'function', function: { name: 'read', parameters: { type: 'object' } } }],
      }),
    });
  const issued = await request([user]);
  assert.equal(issued.status, 200);
  const body = (await issued.json()) as {
    choices: { message: { tool_calls: { id: string }[] } }[];
  };
  const assistant = body.choices[0]!.message;
  const result = (content: string) => ({
    role: 'tool',
    tool_call_id: assistant.tool_calls[0]!.id,
    content,
  });
  return { upstream, user, assistant, result, request };
}

await test('native read witness accepts the actual numbered file envelope and rejects quoted errors', async () => {
  const f = await readFixture();
  try {
    for (const invalid of [
      `Error reading fixture: ${fixtureHeading}`,
      `Read failed: ${readEnvelope}`,
      readEnvelope.replace(readPath, '/synthetic/foreign.md'),
      readEnvelope.replace('<type>file</type>', '<type>directory</type>'),
      readEnvelope.replace(`1: ${fixtureHeading}`, `1: Error: ${fixtureHeading}`),
    ]) {
      const response = await f.request([f.user, f.assistant, f.result(invalid)]);
      assert.equal(response.status, 400);
      await response.arrayBuffer();
      assert.equal(f.upstream.events.filter((event) => event.kind === 'tool_result').length, 0);
    }
    const exact = await f.request([f.user, f.assistant, f.result(readEnvelope)]);
    assert.equal(exact.status, 200);
    assert.match(await exact.text(), /NATIVE_TOOL_RESULT_OK/);
    assert.equal(f.upstream.events.filter((event) => event.kind === 'tool_result').length, 1);
  } finally {
    await f.upstream.close();
  }
});

await test('native read witness rejects duplicate results before consuming its original call', async () => {
  const f = await readFixture();
  try {
    for (const content of [fixtureHeading, readEnvelope]) {
      const duplicate = await f.request([
        f.user,
        f.assistant,
        f.result(content),
        f.result('Error: conflicting result'),
      ]);
      assert.equal(duplicate.status, 400);
      await duplicate.arrayBuffer();
      assert.equal(f.upstream.events.filter((event) => event.kind === 'tool_result').length, 0);
    }
    const exact = await f.request([f.user, f.assistant, f.result(readEnvelope)]);
    assert.equal(exact.status, 200);
    await exact.arrayBuffer();
    assert.equal(f.upstream.events.filter((event) => event.kind === 'tool_result').length, 1);
  } finally {
    await f.upstream.close();
  }
});
