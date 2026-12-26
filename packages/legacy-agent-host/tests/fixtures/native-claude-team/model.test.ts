import assert from 'node:assert/strict';
import { request } from 'node:http';
import { test } from 'node:test';
import { nativeToolReceipt } from './model.ts';

test('native structured MCP receipt survives appended SDK reminders and JSON punctuation in strings', () => {
  const receipt = {
    schemaVersion: 1,
    phase: 'completed',
    principalId: 'alice-session',
    effects: { taskId: 'native-created-id' },
    result: { task: { id: 'native-created-id' } },
    subject: 'A { brace } and \\"quoted\\" text',
  };
  const text =
    JSON.stringify({ result: receipt }) +
    '\n\n<system-reminder>Keep tool-call identity.</system-reminder>';
  assert.deepEqual(nativeToolReceipt([{ type: 'text', text }]), receipt);
  assert.deepEqual(nativeToolReceipt(text), receipt);
  assert.deepEqual(nativeToolReceipt(JSON.stringify(receipt)), receipt);
  assert.throws(() => nativeToolReceipt('{"result":'), /missing or incomplete/);
});

// These exercise the local oracle's admission boundary; native execution is proved separately.
test('model probe admission is opt-in, exact, tool-free, and independently bounded', async () => {
  const { startNativeTeamModel } = await import('./model.ts');
  const probePrompt = 'Reply only OK. Do not use tools, access files or run commands.';
  const request = (url: string, content: unknown, tools: unknown[] = []) =>
    fetch(`${url}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'claude-opus-4-6',
        output_config: { effort: 'medium' },
        messages: [{ role: 'user', content }],
        tools,
      }),
    });
  const disabled = await startNativeTeamModel();
  try {
    assert.equal((await request(disabled.url, probePrompt)).status, 400);
  } finally {
    await disabled.close();
  }
  for (const [content, tools] of [
    ['Reply only OK.', []],
    [probePrompt + ' extra', []],
    [probePrompt, [{ name: 'Bash' }]],
  ] as const) {
    const rejected = await startNativeTeamModel({ allowModelProbes: true });
    try {
      assert.equal((await request(rejected.url, content, [...tools])).status, 400);
    } finally {
      await rejected.close();
    }
  }
  const enabled = await startNativeTeamModel({ allowModelProbes: true });
  try {
    for (let count = 0; count < 8; count++) {
      const response = await request(
        enabled.url,
        count % 2
          ? [
              { type: 'text', text: '<system-reminder>TEST SDK reminder</system-reminder>' },
              { type: 'text', text: probePrompt },
            ]
          : probePrompt
      );
      assert.equal(response.status, 200);
      assert.match(await response.text(), /"text":"OK"/);
    }
    assert.equal(enabled.observations.length, 0);
    assert.deepEqual(
      enabled.probes,
      Array.from({ length: 8 }, () => ({
        requestedModel: 'claude-opus-4-6',
        requestedEffort: 'medium',
      }))
    );
    assert.equal((await request(enabled.url, probePrompt)).status, 400);
    assert.match(enabled.failures[0]!, /probe request budget/);
  } finally {
    await enabled.close();
  }
});

test('current legacy source has one text turn and closes before ordinary Host probes', async () => {
  const { startNativeTeamModel } = await import('./model.ts');
  const source = {
    teamName: 'test-legacy',
    prompt: 'TEST_CURRENT_LEGACY_SOURCE',
    reply: 'TEST_SOURCE_REPLY',
  };
  const model = await startNativeTeamModel({ allowModelProbes: true, currentLegacySource: source });
  const preconnect = () => fetch(model.url, { method: 'HEAD' });
  const catalog = (query = '') => fetch(model.url + '/v1/models' + query, {
    headers: { 'x-api-key': 'TEST-current-legacy-only-key' },
  });
  const post = (content: string, tools: unknown[] = []) =>
    fetch(model.url + '/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'claude-sonnet-4-6',
        messages: [{ role: 'user', content }],
        tools,
      }),
    });
  const prompt =
    'You are "team-lead", the team lead.\n- Your team is "test-legacy".\n\nUser instructions:\n' +
    source.prompt;
  try {
    assert.equal(model.currentLegacyCatalogRequests, 0);
    const warmed = await preconnect();
    assert.equal(warmed.status, 204);
    assert.equal(await warmed.text(), '');
    const listed = await catalog();
    assert.equal(listed.status, 200);
    assert.equal(model.currentLegacyCatalogRequests, 1);
    const listing = await listed.json() as { data: { id: string }[]; has_more: boolean };
    assert.deepEqual(listing.data.map(row => row.id), ['claude-sonnet-4-6', 'claude-opus-4-6']);
    assert.equal(listing.has_more, false);
    assert.equal((await catalog('?limit=1000')).status, 200);
    assert.equal(model.currentLegacyCatalogRequests, 2);
    assert.equal((await post('Output only the single word PONG.', [{ name: 'Bash' }])).status, 200);
    assert.equal(
      (await post('Reply only OK. Do not use tools, access files or run commands.')).status,
      200
    );
    assert.equal(model.currentLegacyHostProbes!.length, 1, 'a Host model check inside the source epoch');
    const response = await post(prompt, [{ name: 'Bash' }]);
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.ok(text.includes(source.reply));
    assert.equal(text.includes('tool_use'), false);
    assert.deepEqual(model.observations, []);
    assert.deepEqual(model.probes, []);
    const frozen = await model.finishCurrentLegacySource!();
    assert.equal(frozen.turns.length, 1);
    assert.equal(frozen.probes.length, 1);
    assert.equal(frozen.catalogRequests, 2);
    assert.equal(frozen.preconnectRequests, 1);
    assert.equal(
      (await post('Reply only OK. Do not use tools, access files or run commands.')).status,
      200
    );
    assert.equal(model.probes.length, 1);
    await assert.rejects(model.finishCurrentLegacySource!(), /once/);
    assert.equal(
      (await post(prompt)).status,
      400,
      'the old source cannot submit after the consumer boundary'
    );
    assert.equal((await catalog()).status, 400, 'closed/failed source never reopens for a catalog read');
    assert.equal(model.currentLegacyCatalogRequests, 2);
    assert.deepEqual(model.currentLegacyTurns, frozen.turns);
  } finally {
    await model.close();
  }
  const capped = await startNativeTeamModel({ currentLegacySource: source });
  try {
    assert.equal(capped.currentLegacyCatalogRequests, 0);
    const readCatalog = () => fetch(capped.url + '/v1/models?limit=1000', {
      headers: { 'x-api-key': 'TEST-current-legacy-only-key' },
    });
    for (let count = 1; count <= 8; count++) {
      const accepted = await readCatalog();
      assert.equal(accepted.status, 200);
      await accepted.text();
      assert.equal(capped.currentLegacyCatalogRequests, count);
    }
    assert.deepEqual(capped.failures, []);
    const ninth = await readCatalog();
    assert.equal(ninth.status, 400); await ninth.text();
    assert.equal(capped.currentLegacyCatalogRequests, 9);
    assert.deepEqual(capped.failures, ['bounded original legacy catalog reads']);
    const sealed = await readCatalog();
    assert.equal(sealed.status, 400); await sealed.text();
    assert.equal(capped.currentLegacyCatalogRequests, 9, 'sealed reads never increment the original counter');
    assert.equal(capped.failures.length, 2);
    assert.equal(capped.failures[0], 'bounded original legacy catalog reads');
    assert.match(capped.failures[1]!, /oracle is sealed after its first protocol failure/);
    assert.deepEqual(capped.observations, []); assert.deepEqual(capped.probes, []);
    assert.deepEqual(capped.currentLegacyTurns, []); assert.deepEqual(capped.currentLegacyProbes, []);
  } finally { await capped.close(); }
  for (const mode of ['path', 'body', 'auth', 'overflow', 'ordinary', 'closed-donor', 'closed'] as const) {
    const refused = await startNativeTeamModel(mode === 'ordinary' ? {}
      : mode === 'closed-donor' ? { donorSavedProbes: true } : { currentLegacySource: source });
    try {
      if (mode === 'ordinary' || mode === 'closed-donor')
        assert.equal(Object.hasOwn(refused, 'currentLegacyCatalogRequests'), false);
      if (mode === 'closed-donor') assert.deepEqual(await refused.finishDonorSavedProbes!(), []);
      if (mode === 'closed') {
        const original = await fetch(refused.url + '/v1/messages', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: 'claude-sonnet-4-6', messages: [{ role: 'user', content: prompt }], tools: [] }),
        });
        assert.equal(original.status, 200); assert.ok((await original.text()).includes(source.reply));
        const finished = await refused.finishCurrentLegacySource!();
        assert.equal(finished.turns.length, 1); assert.equal(finished.preconnectRequests, 0);
      }
      if (mode === 'overflow')
        for (let count = 0; count < 32; count++)
          assert.equal((await fetch(refused.url, { method: 'HEAD' })).status, 204);
      const status = mode === 'body' ? await new Promise<number | undefined>((resolve, reject) => {
        const outgoing = request(refused.url, { method: 'HEAD', headers: { 'content-length': '1' } }, response => {
          response.resume(); response.once('end', () => resolve(response.statusCode));
        });
        outgoing.once('error', reject); outgoing.end('x');
      }) : (await fetch(refused.url + (mode === 'path' ? '/v1/models' : ''), {
        method: 'HEAD', ...(mode === 'auth' ? { headers: { 'x-api-key': 'TEST-current-legacy-only-key' } } : {}),
      })).status;
      assert.equal(status, 400, mode + ' HEAD is refused without consumer input');
      assert.equal(refused.failures.length, 1);
      assert.deepEqual(refused.observations, []); assert.deepEqual(refused.probes, []);
      assert.equal(refused.currentLegacyTurns?.length ?? 0, mode === 'closed' ? 1 : 0);
    } finally { await refused.close(); }
  }
});

// Current native Opus adds a system-role transport message beside the one authorized SDK input.
test('model probe accepts the SDK system envelope while rejecting additional input and nontext wrappers', async () => {
  const { startNativeTeamModel } = await import('./model.ts');
  const prompt = 'Reply only OK. Do not use tools, access files or run commands.';
  const user = { role: 'user', content: prompt };
  const system = { role: 'system', content: [{ type: 'text', text: 'TEST SDK system wrapper' }] };
  const cases: [unknown[], unknown[], number][] = [
    [[user, system], [], 200],
    [[system, user], [], 200],
    [[user, system, { role: 'user', content: prompt }], [], 400],
    [[user, { role: 'assistant', content: 'TEST extra assistant' }], [], 400],
    [[user, { role: 'tool', content: 'TEST extra tool result' }], [], 400],
    [[user, { role: 'system', content: [{ type: 'tool_result', content: 'TEST' }] }], [], 400],
    [[{ role: 'user', content: prompt + ' extra' }, system], [], 400],
    [[user, system], [{ name: 'Bash' }], 400],
  ];
  for (const [messages, tools, status] of cases) {
    const fixture = await startNativeTeamModel({ allowModelProbes: true });
    try {
      const response = await fetch(`${fixture.url}/v1/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'claude-opus-5-5', messages, tools }),
      });
      assert.equal(response.status, status);
      assert.equal(fixture.probes.length, status === 200 ? 1 : 0);
    } finally {
      await fixture.close();
    }
  }
});

test('conversation MCP receipts require the current trusted capture principal', async () => {
  const { CONTEXT_MARKER, REQUIRED_TOOLS, startNativeTeamModel } = await import('./model.ts');
  let principal = 'agent:TEST-first';
  const model = await startNativeTeamModel({ principalId: () => principal });
  const messages: unknown[] = [{ role: 'user', content: 'NATIVE_TEAM_ONE' }];
  const post = () =>
    fetch(`${model.url}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        system: CONTEXT_MARKER,
        messages,
        tools: REQUIRED_TOOLS.map((name) => ({ name: `mcp__team__${name}` })),
      }),
    });
  try {
    assert.equal((await post()).status, 200);
    principal = 'agent:TEST-current';
    messages.push({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          content: JSON.stringify({
            phase: 'completed',
            principalId: principal,
            effects: { taskId: 'TEST-task' },
          }),
        },
      ],
    });
    assert.equal((await post()).status, 200);
    messages.push({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          content: JSON.stringify({ phase: 'completed', principalId: 'alice-session' }),
        },
      ],
    });
    assert.equal((await post()).status, 400);
    assert.equal(model.observations.length, 2);
    assert.equal(model.failures.length, 1);
  } finally {
    await model.close();
  }
});

// This admits only exact deliberate tokens and original native receipts, not fabricated native evidence.
test('additive member oracle keeps original lookup identity and rejects failed or foreign receipts', async () => {
  const { nativeMemberCreationScript, NATIVE_MEMBER } = await import('./member-creation.ts');
  const input = {
    commandId: NATIVE_MEMBER.commandId,
    expectedRosterRevision: 'a'.repeat(64),
    member: { name: NATIVE_MEMBER.name, providerId: 'anthropic' as const, model: 'TEST-model' },
  };
  const make = () =>
    nativeMemberCreationScript(
      {
        capture: () => ({ input, model: 'TEST-model', effort: 'medium' }),
        principalId: (name) => `agent:${name}`,
      },
      nativeToolReceipt
    );
  const tools = ['team_member_create', 'team_member_create_lookup', 'message_send'].map(
    (name) => `mcp__team__${name}`
  );
  const body = (content: unknown[] = []) => ({
    system: 'TEST_CAPTURED_ALICE_ROLE_CONTEXT_V1',
    messages: [
      { role: 'user', content: `${NATIVE_MEMBER.create}\nTURN ACTION MODE: DO` },
      ...(content.length ? [{ role: 'user', content }] : []),
    ],
  });
  const result = {
    commandId: input.commandId,
    memberId: 'TEST-new-member',
    name: NATIVE_MEMBER.name,
    revision: 'b'.repeat(64),
    phase: 'completed',
  };
  const observed = (step: number, value: unknown, is_error = false) => [
    {
      type: 'tool_result',
      tool_use_id: `native_member_${NATIVE_MEMBER.create}_${step}`,
      content: JSON.stringify(value),
      is_error,
    },
  ];
  const fixture = make();
  assert.equal(
    fixture.respond({ messages: [{ role: 'user', content: 'ordinary input' }] }, tools),
    undefined
  );
  assert.deepEqual(fixture.respond(body(), tools)?.input, input);
  assert.equal(
    fixture.respond(body(observed(0, result)), tools)?.name,
    'mcp__team__team_member_create_lookup'
  );
  assert.deepEqual(fixture.respond(body(observed(1, result)), tools)?.input, {
    commandId: 'TEST-native-new-peer-work',
    to: NATIVE_MEMBER.name,
    text: NATIVE_MEMBER.work,
  });
  assert.deepEqual(fixture.observations[2]?.originalLookup, result);
  const bad = make();
  bad.respond(body(), tools);
  assert.throws(() => bad.respond(body(observed(0, result, true)), tools));
  const mismatched = make();
  mismatched.respond(body(), tools);
  assert.throws(() =>
    mismatched.respond(body(observed(0, { ...result, commandId: 'other' })), tools)
  );
  const changed = make();
  changed.respond(body(), tools);
  changed.respond(body(observed(0, result)), tools);
  assert.throws(() =>
    changed.respond(body(observed(1, { ...result, memberId: 'replacement' })), tools)
  );
});

test('additive member oracle requires current roster once and retains exact actor and original input budgets', async () => {
  const { nativeMemberCreationScript, NATIVE_MEMBER } = await import('./member-creation.ts');
  const make = () =>
    nativeMemberCreationScript(
      {
        capture: () => ({
          input: {
            commandId: NATIVE_MEMBER.commandId,
            expectedRosterRevision: 'a'.repeat(64),
            member: { name: NATIVE_MEMBER.name, providerId: 'anthropic' },
          },
          model: 'TEST-model',
          effort: 'medium',
        }),
        principalId: (name) => `agent:${name}`,
      },
      nativeToolReceipt
    );
  const tools = ['mcp__team__message_send'];
  const body = (text: string, result?: unknown) => ({
    model: 'TEST-model',
    output_config: { effort: 'medium' },
    system: 'TEST_CAPTURED_ALICE_ROLE_CONTEXT_V1',
    messages: [
      { role: 'user', content: text },
      ...(result
        ? [
            {
              role: 'user',
              content: [
                {
                  type: 'tool_result',
                  tool_use_id: `native_member_${NATIVE_MEMBER.work}_0`,
                  content: JSON.stringify(result),
                },
              ],
            },
          ]
        : []),
    ],
  });
  assert.throws(() => make().respond(body(NATIVE_MEMBER.next), tools));
  const reminder = 'Internal standing context restored after provider context compaction.';
  assert.equal(
    make().respond(body(`${reminder} "name":"${NATIVE_MEMBER.name}" ${NATIVE_MEMBER.next}`), tools)
      ?.type,
    'tool_use'
  );
  assert.throws(() => make().respond(body(`${reminder} ${NATIVE_MEMBER.followup}`), tools));
  for (const effort of [undefined, 'high']) {
    const rejected = make();
    rejected.respond(body(`${NATIVE_MEMBER.create} TURN ACTION MODE: DO`), [
      'mcp__team__team_member_create',
    ]);
    assert.throws(() =>
      rejected.respond({ ...body(NATIVE_MEMBER.work), output_config: { effort } }, tools)
    );
  }
  const peer = make();
  peer.respond(body(`${NATIVE_MEMBER.create} TURN ACTION MODE: DO`), [
    'mcp__team__team_member_create',
  ]);
  peer.respond(body(NATIVE_MEMBER.work), tools);
  assert.throws(() =>
    peer.respond(
      body(NATIVE_MEMBER.work, { phase: 'completed', principalId: 'agent:team-lead' }),
      tools
    )
  );
});


test('saved donor catalogue and PONG stay inside the original producer epoch', async () => {
  const { startNativeTeamModel } = await import('./model.ts');
  const model = await startNativeTeamModel({ donorSavedProbes: true });
  const catalog = (query = '') => fetch(model.url + '/v1/models' + query, {
    headers: { 'x-api-key': 'TEST-donor-saved-only-key' },
  });
  try {
    const warmed = await fetch(model.url, { method: 'HEAD' });
    assert.equal(warmed.status, 204);
    assert.equal(await warmed.text(), '');
    assert.equal((await catalog()).status, 200);
    const listed = await catalog('?limit=1000');
    assert.equal(listed.status, 200);
    const listing = await listed.json() as { data: { id: string }[]; has_more: boolean };
    assert.deepEqual(listing.data.map(row => row.id), ['claude-sonnet-4-6', 'claude-opus-4-6']);
    assert.equal(listing.has_more, false);
    const probe = await fetch(model.url + '/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'claude-sonnet-4-6',
        messages: [{ role: 'user', content: 'Output only the single word PONG.' }],
        tools: [],
      }),
    });
    assert.equal(probe.status, 200);
    assert.equal((await model.finishDonorSavedProbes!()).length, 1);
    assert.deepEqual(model.observations, []);
    assert.deepEqual(model.probes, []);
    assert.equal((await catalog('?limit=1000')).status, 400);
    await assert.rejects(model.finishDonorSavedProbes!(), /once/);
  } finally {
    await model.close();
  }
  for (const mode of ['path', 'query', 'body', 'authorization', 'api-key', 'overflow', 'closed'] as const) {
    const refused = await startNativeTeamModel({ donorSavedProbes: true });
    const headers: Record<string, string> = {};
    if (mode === 'authorization') headers.authorization = 'Bearer TEST-donor';
    if (mode === 'api-key') headers['x-api-key'] = 'TEST-donor-saved-only-key';
    try {
      if (mode === 'closed') assert.deepEqual(await refused.finishDonorSavedProbes!(), []);
      if (mode === 'overflow')
        for (let count = 0; count < 32; count++)
          assert.equal((await fetch(refused.url, { method: 'HEAD' })).status, 204);
      const status = mode === 'body' ? await new Promise<number | undefined>((resolve, reject) => {
        const outgoing = request(refused.url, { method: 'HEAD', headers: { 'content-length': '1' } }, response => {
          response.resume(); response.once('end', () => resolve(response.statusCode));
        });
        outgoing.once('error', reject); outgoing.end('x');
      }) : (await fetch(refused.url + (mode === 'path' ? '/v1/models' : mode === 'query' ? '?probe=1' : ''), {
        method: 'HEAD', headers,
      })).status;
      assert.equal(status, 400, mode + ' donor HEAD is the first failure');
      assert.equal(refused.failures.length, 1);
      assert.deepEqual(refused.donorSavedProbes, []);
      assert.deepEqual(refused.observations, []);
      assert.deepEqual(refused.probes, []);
    } finally { await refused.close(); }
  }
});
