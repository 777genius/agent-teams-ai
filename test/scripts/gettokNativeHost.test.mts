import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import {
  currentHostTurnFailure,
  readNativeDenialWitness,
} from '../../scripts/e2e/gettok-native/exhaustionProof.mts';
import { readCurrentNativeDenialRequestId } from '../../scripts/e2e/gettok-native/nativeDenialProof.mts';
import { captureNativeLaunchDiagnostics } from '../../scripts/e2e/gettok-native/launchDiagnostics.mts';
import {
  assertManagedNativeRestartRequests,
  assertNativeRestartPreserved,
  assertQualifiedRequests,
} from '../../scripts/e2e/gettok-native/runtimeProof.mts';
import {
  accountingDays,
  nextPaidCharge,
  expectBucket,
  expectOrdinaryRun,
} from '../../scripts/e2e/gettok-native/usageProof.mts';
import { hostTeamRunId } from '../../src/features/agent-backend/contracts/teamRunSelection.ts';
import { hostTeamSelectionKey } from '../../src/features/agent-backend/contracts/teamSelection.ts';
import type { TokenUsageEventDto } from '../../src/features/token-usage/contracts/dto.ts';
import type { DesktopFixture } from '../../scripts/e2e/gettok-native/support.mts';
import type {
  BackendCommandReceipt,
  BackendRuntimeSnapshot,
} from '../../src/features/agent-backend/contracts/operations.ts';

/**
 * gettokNativeHost.test.mts checks the joined fixture's current Host and funding
 * evidence against controlled observations. The cases keep participant, input,
 * credential and paid-period identities distinct, so an unrelated error or an
 * older response cannot satisfy native qualification.
 */

await test('managed request qualification rejects missing and foreign upstream credentials', () => {
  const expected = { authFingerprint: 'synthetic-managed-fingerprint' };
  const call = {
    requestId: 'request',
    at: '2026-12-01T00:00:00.000Z',
    path: '/v1/chat/completions',
    model: 'gpt-5.1',
    authFingerprint: expected.authFingerprint,
    inputTokens: 1,
    outputTokens: 1,
    requestBytes: 100,
    requestedMaxOutputTokens: 32_000,
    outputTokenControls: ['max_completion_tokens' as const],
    bootstrapProof: false,
  };
  assert.doesNotThrow(() => assertQualifiedRequests([call], expected));
  for (const authFingerprint of ['e3b0c44298fc', 'foreign-fingerprint'])
    assert.throws(
      () => assertQualifiedRequests([{ ...call, authFingerprint }], expected),
      /expected upstream credential/
    );
});

await test('native managed restart rejects an ordinary credential on only the continuation', () => {
  const managedFingerprint = 'synthetic-managed-fingerprint';
  const first = {
    requestId: 'restart-tool-call',
    at: '2026-12-01T00:00:00.000Z',
    path: '/v1/chat/completions',
    model: 'gpt-5.1',
    authFingerprint: managedFingerprint,
    inputTokens: 0,
    outputTokens: 0,
    requestBytes: 100,
    requestedMaxOutputTokens: 32_000,
    outputTokenControls: ['max_completion_tokens' as const],
    bootstrapProof: false,
  };
  const continuation = { ...first, requestId: 'restart-tool-result' };
  assert.doesNotThrow(() =>
    assertManagedNativeRestartRequests([first, continuation], managedFingerprint)
  );
  assert.throws(
    () =>
      assertManagedNativeRestartRequests(
        [first, { ...continuation, authFingerprint: 'ordinary-fixture-fingerprint' }],
        managedFingerprint
      ),
    /expected upstream credential/
  );
});

const messageId = '12345678-1234-1234-1234-123456789abc';
const delivery = { memberId: 'lead', generation: 'generation-2', inputId: 'input-2' };
const receipt: BackendCommandReceipt = {
  commandId: messageId,
  operation: 'message.send',
  phase: 'completed',
  messageId,
  deliveryId: delivery.inputId,
  messageDelivery: delivery,
};
const runtime: BackendRuntimeSnapshot = {
  memberId: delivery.memberId,
  generation: delivery.generation,
  phase: 'ready',
  sealed: false,
  custody: 'owned',
  nativeReady: true,
  attached: true,
  interactions: [],
  inputs: [{ inputId: delivery.inputId, phase: 'terminal', terminal: 'failed' }],
};

await test('allowance proof requires the exact failed Host delivery, never nearby runtime failure', () => {
  assert.deepEqual(currentHostTurnFailure(messageId, receipt, runtime, 'lead'), delivery);
  assert.equal(
    currentHostTurnFailure(messageId, { ...receipt, phase: 'applying' }, runtime, 'lead'),
    null
  );
  assert.equal(
    currentHostTurnFailure(
      messageId,
      receipt,
      { ...runtime, inputs: [{ inputId: 'older-input', phase: 'terminal', terminal: 'failed' }] },
      'lead'
    ),
    null
  );
  for (const changed of [
    { ...runtime, memberId: 'other-member' },
    { ...runtime, generation: 'older-generation' },
    {
      ...runtime,
      inputs: [{ inputId: delivery.inputId, phase: 'terminal', terminal: 'succeeded' as const }],
    },
    { ...runtime, inputs: [...runtime.inputs, ...runtime.inputs] },
  ])
    assert.throws(() => currentHostTurnFailure(messageId, receipt, changed, 'lead'));
  assert.throws(() => currentHostTurnFailure('another-message', receipt, runtime, 'lead'));
  assert.throws(() =>
    currentHostTurnFailure(messageId, { ...receipt, deliveryId: 'another-input' }, runtime, 'lead')
  );
});

// The original committed response UUID ties the native allowance code to the current input.
// Generic billing, retryable capacity and unrelated errors remain insufficient.
await test('server witness requires the original response UUID, actual 402 and the exact native paid-limit code', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'native-denial-proof-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = path.join(directory, 'denial.json');
  const since = Date.now();
  const valid = {
    requestId: messageId,
    status: 402,
    code: 'native_subscription_allowance_exhausted',
    observedAt: new Date(since).toISOString(),
  };
  const publish = (value: unknown) => writeFile(filename, JSON.stringify(value), { mode: 0o600 });
  assert.equal(await readNativeDenialWitness(filename, messageId, since), null);
  await publish(valid);
  assert.deepEqual(await readNativeDenialWitness(filename, messageId, since), valid);
  assert.equal(
    (await readNativeDenialWitness(filename, messageId, since))?.code,
    'native_subscription_allowance_exhausted'
  );
  await publish({ ...valid, requestId: '22345678-1234-1234-1234-123456789abc' });
  assert.equal(await readNativeDenialWitness(filename, messageId, since), null);
  await publish({ ...valid, observedAt: new Date(since - 1).toISOString() });
  assert.equal(await readNativeDenialWitness(filename, messageId, since), null);
  await writeFile(filename, '{', { mode: 0o600 });
  assert.equal(await readNativeDenialWitness(filename, messageId, since), null);
  for (const value of [
    { ...valid, status: 200 },
    { ...valid, status: 429 },
    { ...valid, status: 429, code: 'NATIVE_ALLOWANCE_UNAVAILABLE' },
    { ...valid, code: 'USAGE_LIMIT_EXCEEDED' },
    { ...valid, code: 'provider-failure' },
    { ...valid, code: 'NATIVE_ALLOWANCE_UNAVAILABLE' },
    { ...valid, code: 'RATE_LIMIT' },
    { ...valid, observedAt: 'invalid' },
    { ...valid, requestId: 'invalid' },
    { ...valid, requestId: messageId.toUpperCase() },
    { ...valid, prompt: 'PRIVATE_PROMPT_MUST_NOT_REACH_EVIDENCE' },
  ]) {
    await publish(value);
    await assert.rejects(() => readNativeDenialWitness(filename, messageId, since));
  }
  await writeFile(filename, 'x'.repeat(2049), { mode: 0o600 });
  await assert.rejects(() => readNativeDenialWitness(filename, messageId, since));
  if (process.platform !== 'win32') {
    await publish(valid);
    await chmod(filename, 0o644);
    await assert.rejects(() => readNativeDenialWitness(filename, messageId, since));
  }
});

await test('native refusal joins one fresh USER part to its own same-session APIError', async (t) => {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'native-denial-store-')));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const dataRoot = path.join(directory, 'data');
  await mkdir(path.join(dataRoot, 'opencode'), { recursive: true });
  const marker = path.join(directory, '.gettok-native-e2e-owner');
  await writeFile(marker, directory, { mode: 0o600 });
  const file = path.join(dataRoot, 'opencode', 'opencode.db');
  const database = new DatabaseSync(file);
  t.after(() => database.close());
  database.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, data TEXT);
    CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, data TEXT);`);
  const since = Date.now();
  const requestId = '22345678-1234-1234-1234-123456789abc';
  const tag = `HOST_GETTOK_DENIAL_${messageId}`;
  const fresh = () => {
    const user = {
      id: 'msg_user',
      session_id: 'ses_current',
      time_created: since,
      data: { role: 'user', time: { created: since }, system: `PRIVATE_SYSTEM ${tag}` },
    };
    const api = {
      statusCode: 402,
      isRetryable: false,
      responseHeaders: {
        'X-TokenRouter-Request-ID': requestId,
        'set-cookie': 'PRIVATE_COOKIE',
      } as Record<string, string>,
      responseBody: JSON.stringify({
        error: {
          type: 'insufficient_quota',
          code: 'native_subscription_allowance_exhausted',
          message: 'PRIVATE_ERROR',
        },
      }),
      message: 'PRIVATE_PROMPT',
    };
    const assistant = {
      id: 'msg_assistant',
      session_id: 'ses_current',
      time_created: since + 1,
      data: {
        role: 'assistant',
        parentID: user.id,
        time: { created: since + 1 },
        error: { name: 'APIError', data: api },
      },
    };
    const part = {
      id: 'prt_user',
      message_id: user.id,
      session_id: user.session_id,
      data: {
        type: 'text',
        text: `Output only this exact token: ${tag}`,
        synthetic: false,
        ignored: false,
      },
    };
    return { user, assistant, api, part, messages: [user, assistant], parts: [part] };
  };
  const seed = (state: ReturnType<typeof fresh>) => {
    database.exec('DELETE FROM part; DELETE FROM message;');
    for (const row of state.messages)
      database
        .prepare('INSERT INTO message VALUES (?, ?, ?, ?)')
        .run(row.id, row.session_id, row.time_created, JSON.stringify(row.data));
    for (const row of state.parts)
      database
        .prepare('INSERT INTO part VALUES (?, ?, ?, ?)')
        .run(row.id, row.message_id, row.session_id, JSON.stringify(row.data));
  };
  const read = () => readCurrentNativeDenialRequestId(dataRoot, messageId, since);
  seed(fresh());
  const version = database.prepare('PRAGMA data_version').get();
  const observed = await read();
  assert.equal(observed, requestId);
  assert(!JSON.stringify(observed).includes('PRIVATE_'));
  assert.deepEqual(database.prepare('PRAGMA data_version').get(), version);
  const witness = path.join(directory, 'denial.json');
  await writeFile(
    witness,
    JSON.stringify({
      requestId,
      status: 402,
      code: 'native_subscription_allowance_exhausted',
      observedAt: new Date(since).toISOString(),
    }),
    { mode: 0o600 }
  );
  assert.equal((await readNativeDenialWitness(witness, observed!, since))?.requestId, requestId);
  assert.equal(await readNativeDenialWitness(witness, messageId, since), null);
  await t.test('a real SQLite lock withholds evidence until the original row is readable', async () => {
    seed(fresh());
    // Deliberately use a rollback journal to reproduce SQLITE_BUSY deterministically.
    // The pinned native store normally uses WAL; do not change its configuration.
    database.exec('PRAGMA journal_mode = DELETE; BEGIN EXCLUSIVE');
    try {
      assert.equal(await read(), null);
    } finally {
      database.exec('ROLLBACK; PRAGMA journal_mode = WAL');
    }
    assert.equal(await read(), requestId);
  });
  await t.test('non-lock SQLite errors remain hard failures', async () => {
    seed(fresh());
    database.exec('ALTER TABLE part RENAME TO test_missing_part');
    try {
      await assert.rejects(read, { code: 'ERR_SQLITE_ERROR', errcode: 1 });
    } finally {
      database.exec('ALTER TABLE test_missing_part RENAME TO part');
    }
    assert.equal(await read(), requestId);
  });
  await t.test('valid error envelope at the response byte limit', async () => {
    const state = fresh();
    state.api.responseBody = state.api.responseBody.padEnd(8192, ' ');
    assert.equal(Buffer.byteLength(state.api.responseBody), 8192);
    seed(state);
    assert.equal(await read(), requestId);
  });
  for (const variant of [
    'same-session',
    'other-session',
    'unknown-role',
    'mismatched-session',
    'empty-session',
  ] as const) {
    await t.test(`oversized assistant tool part: ${variant}`, async () => {
      const state = fresh();
      const otherSession =
        variant === 'same-session'
          ? state.user.session_id
          : variant === 'empty-session'
            ? ''
            : 'ses_other';
      const otherUser = {
        ...state.user,
        id: 'msg_other_user',
        session_id: otherSession,
        data: { ...state.user.data, system: 'Unrelated fixture request' },
      };
      const otherAssistant = {
        ...state.assistant,
        id: 'msg_other_assistant',
        session_id: otherSession,
        data: {
          ...state.assistant.data,
          parentID: otherUser.id,
          role: variant === 'unknown-role' ? 'unknown' : 'assistant',
          error: {
            name: 'APIError',
            data: {
              ...state.api,
              statusCode: 500,
              responseHeaders: {
                'X-TokenRouter-Request-ID': '32345678-1234-1234-1234-123456789abc',
              },
              responseBody: JSON.stringify({ error: { message: 'Unrelated failure' } }),
            },
          },
        },
      };
      state.messages.push(otherUser, otherAssistant);
      state.parts.push({
        ...state.part,
        id: 'prt_other_user',
        message_id: otherUser.id,
        session_id: otherSession,
        data: { ...state.part.data, text: 'Unrelated fixture request' },
      });
      seed(state);
      database.prepare('INSERT INTO part VALUES (?, ?, ?, ?)').run(
        'prt_other_tool',
        otherAssistant.id,
        variant === 'mismatched-session' ? 'ses_mismatch' : otherSession,
        JSON.stringify({
          type: 'tool',
          tool: 'read',
          callID: 'call_other',
          state: {
            status: 'completed',
            input: {},
            output: 'x'.repeat(65537),
            title: 'Other fixture output',
            metadata: {},
            time: { start: since, end: since + 1 },
          },
        })
      );
      if (variant === 'same-session' || variant === 'other-session')
        assert.equal(await read(), requestId);
      else await assert.rejects(read, /field limit/);
    });
  }
  const negatives: [string, (state: ReturnType<typeof fresh>) => void][] = [
    [
      'system field alone',
      (s) => {
        s.part.data.text = 'unrelated current user';
      },
    ],
    [
      'system role',
      (s) => {
        s.user.data.role = 'system';
      },
    ],
    [
      'assistant part',
      (s) => {
        s.part.message_id = s.assistant.id;
      },
    ],
    [
      'reasoning part',
      (s) => {
        s.part.data.type = 'reasoning';
      },
    ],
    [
      'synthetic part',
      (s) => {
        s.part.data.synthetic = true;
      },
    ],
    [
      'ignored part',
      (s) => {
        s.part.data.ignored = true;
      },
    ],
    [
      'historical user',
      (s) => {
        s.user.time_created = since - 1;
        s.user.data.time.created = since - 1;
      },
    ],
    [
      'historical error',
      (s) => {
        s.assistant.data.time.created = since - 1;
      },
    ],
    [
      'another parent',
      (s) => {
        s.assistant.data.parentID = 'msg_older';
      },
    ],
    [
      'another error session',
      (s) => {
        s.assistant.session_id = 'ses_other';
      },
    ],
    [
      'another part session',
      (s) => {
        s.part.session_id = 'ses_other';
      },
    ],
    [
      'tag prefix',
      (s) => {
        s.part.data.text += 'Z';
      },
    ],
    [
      'tag trailing separator',
      (s) => {
        s.part.data.text += '-';
      },
    ],
    [
      'repeated tag',
      (s) => {
        s.part.data.text += ` ${tag}`;
      },
    ],
    [
      'bounded assistant repeated tag stays ambiguous',
      (s) => {
        s.parts.push({
          ...s.part,
          id: 'prt_assistant',
          message_id: s.assistant.id,
          data: { ...s.part.data, text: `${tag} ${tag}` },
        });
      },
    ],
    [
      'two current user parts',
      (s) => {
        s.parts.push({ ...s.part, id: 'prt_second' });
      },
    ],
    [
      'two current parents',
      (s) => {
        s.messages.push({ ...s.user, id: 'msg_other' });
        s.parts.push({ ...s.part, id: 'prt_other', message_id: 'msg_other' });
      },
    ],
    [
      'conflicting errors',
      (s) => {
        s.messages.push({ ...s.assistant, id: 'msg_other_error' });
      },
    ],
    [
      'UUID from another error',
      (s) => {
        s.messages.push({
          ...s.assistant,
          id: 'msg_other_error',
          data: {
            ...s.assistant.data,
            parentID: 'msg_older',
            error: { name: 'APIError', data: { ...s.api } },
          },
        });
        s.api.responseHeaders = {};
      },
    ],
    [
      'non-API error',
      (s) => {
        s.assistant.data.error.name = 'UnknownError';
      },
    ],
    [
      'nonterminal retry',
      (s) => {
        s.api.isRetryable = true;
      },
    ],
    [
      'nearby status',
      (s) => {
        s.api.statusCode = 429;
      },
    ],
    [
      'old ordinary code',
      (s) => {
        s.api.responseBody = s.api.responseBody.replace(
          'native_subscription_allowance_exhausted',
          'USAGE_LIMIT_EXCEEDED'
        );
      },
    ],
    [
      'wrong error type',
      (s) => {
        s.api.responseBody = s.api.responseBody.replace('insufficient_quota', 'rate_limit');
      },
    ],
    [
      'malformed response',
      (s) => {
        s.api.responseBody = '{';
      },
    ],
    [
      'missing response UUID',
      (s) => {
        s.api.responseHeaders = {};
      },
    ],
    [
      'malformed response UUID',
      (s) => {
        s.api.responseHeaders['X-TokenRouter-Request-ID'] = 'not-a-uuid';
      },
    ],
    [
      'noncanonical response UUID',
      (s) => {
        s.api.responseHeaders['X-TokenRouter-Request-ID'] = requestId.toUpperCase();
      },
    ],
    [
      'conflicting duplicate header',
      (s) => {
        s.api.responseHeaders['x-tokenrouter-request-id'] = messageId;
      },
    ],
    [
      'oversized error envelope',
      (s) => {
        s.api.responseBody = s.api.responseBody.padEnd(8193, ' ');
        assert.equal(Buffer.byteLength(s.api.responseBody), 8193);
      },
    ],
  ];
  for (const [name, mutate] of negatives)
    await t.test(name, async () => {
      const state = fresh();
      mutate(state);
      seed(state);
      assert.equal(await read(), null);
    });
  seed(fresh());
  database
    .prepare('UPDATE message SET data = ? WHERE id = ?')
    .run('PRIVATE_BROKEN_JSON', 'msg_user');
  await assert.rejects(read, { message: 'Invalid native denial JSON' });
  seed(fresh());
  database.prepare('UPDATE part SET data = ?').run('x'.repeat(65537));
  await assert.rejects(read, /field limit/);
  seed(fresh());
  const insert = database.prepare('INSERT INTO message VALUES (?, ?, ?, ?)');
  for (let index = 0; index < 255; index++) insert.run(`msg_${index}`, 'ses_other', since, '{}');
  await assert.rejects(read, /row limit/);
  await rm(marker);
  await assert.rejects(read, /owner_unverified/);
});

await test('Host Usage queries the opaque selection while retained paid and ordinary ownership stays canonical', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'native-host-usage-proof-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const team = {
    authoredName: 'native-authored-name',
    selection: hostTeamSelectionKey('logical-owner'),
  };
  const calls: unknown[] = [];
  const desktop = {
    dirs: { 'user-data': root },
    page: {
      evaluate: async (
        _fn: unknown,
        value: { section: string; method: string; args: unknown[] }
      ) => {
        assert.equal(value.section, 'tokenUsage');
        assert.equal(value.method, 'refreshSnapshot');
        calls.push(value.args);
      },
    },
  } as unknown as DesktopFixture;
  const paid = {
    appRunId: 'paid-run',
    teamName: team.authoredName,
    agentName: 'paid-member',
    gatewayUsageRef: 'paid-source',
    fundingSource: 'gettok',
    runtimeKind: 'opencode',
    sources: [
      {
        id: 'paid-run:binding',
        appRunId: 'paid-run',
        sourceType: 'runtime_trace',
        discoveredAt: new Date().toISOString(),
      },
    ],
  };
  const ordinary = {
    appRunId: 'ordinary-run',
    teamName: team.authoredName,
    agentName: 'ordinary',
    runtimeKind: 'opencode',
    startedAt: new Date().toISOString(),
    sources: [{ id: 'host-owned', sourceType: 'runtime_trace' }],
  };
  const event = {
    id: 'bucket',
    teamName: team.authoredName,
    agentName: 'paid-member',
    gatewayUsageRef: 'paid-source',
    fundingSource: 'gettok',
    model: 'model',
    gatewayDay: '2026-12-06',
    usageSourceKind: 'gateway_exact',
    cost: { billableUsd: 5 },
  };
  const filename = path.join(root, 'data/token-usage/ledger.json');
  await mkdir(path.dirname(filename), { recursive: true });
  const publish = () =>
    writeFile(filename, JSON.stringify({ runs: { paid, ordinary }, events: { bucket: event } }));
  await publish();
  assert.equal(
    (await expectBucket(desktop, team, 'paid-source', 'model', 5, '2026-12-06', 'paid-member')).id,
    'bucket'
  );
  assert.equal((await expectOrdinaryRun(desktop, team, 'ordinary', 0)).appRunId, 'ordinary-run');
  assert.deepEqual(calls, [[{ teamName: team.selection }], [{ teamName: team.selection }]]);
  const provenance = paid.sources.pop()!;
  await publish();
  await assert.rejects(
    () => expectBucket(desktop, team, 'paid-source', 'model', 5, '2026-12-06', 'paid-member'),
    /actual OpenCode run/
  );
  paid.sources.push(provenance);
  event.agentName = 'other-member';
  await publish();
  await assert.rejects(() =>
    expectBucket(desktop, team, 'paid-source', 'model', 5, '2026-12-06', 'paid-member')
  );
  event.agentName = 'paid-member';
  for (const wrongOwner of [
    { teamName: 'other-team', agentName: 'paid-member' },
    { teamName: team.authoredName, agentName: 'other-member' },
  ]) {
    Object.assign(paid, wrongOwner);
    await publish();
    await assert.rejects(() =>
      expectBucket(desktop, team, 'paid-source', 'model', 5, '2026-12-06', 'paid-member')
    );
  }
  Object.assign(paid, { teamName: team.authoredName, agentName: 'paid-member' });
  event.teamName = team.selection;
  await publish();
  await assert.rejects(() =>
    expectBucket(desktop, team, 'paid-source', 'model', 5, '2026-12-06', 'paid-member')
  );
});

await test('Host launch diagnostics require the original public owner and run without legacy artifact inference', async () => {
  const teamName = hostTeamSelectionKey('logical-owner');
  const runId = hostTeamRunId('project-owner', 'launch', 'roster');
  const evidence: unknown[] = [];
  const bundle = { teamName, runId, source: 'captured-host', observations: [], files: [] };
  const desktop = {
    page: {
      evaluate: async (_fn: unknown, value: { args: unknown[] }) => {
        assert.deepEqual(value.args, [teamName, runId]);
        return bundle;
      },
    },
    evidence: async (_name: string, value: unknown) => {
      evidence.push(value);
    },
  } as unknown as DesktopFixture;
  await captureNativeLaunchDiagnostics(desktop, teamName, runId);
  assert.deepEqual(evidence, [bundle]);
  bundle.source = 'legacy';
  await assert.rejects(() => captureNativeLaunchDiagnostics(desktop, teamName, runId));
  assert.equal(evidence.length, 1);
});

await test('native hold proof rejects changed roster, funding or runtime generation and a stopped original member', () => {
  const before: Parameters<typeof assertNativeRestartPreserved>[0] = {
    roster: {
      revision: 'original-roster',
      removedMembers: [],
      members: [{ memberId: 'paid', name: 'metered', role: 'member', settings: {} }],
    },
    launch: {
      launchId: 'launch',
      rosterRevision: 'original-roster',
      status: 'ready',
      ready: 1,
      expected: 1,
      retryCapability: 'same-binding-no-allocation-only',
      members: [
        {
          memberId: 'paid',
          generation: 'original-generation',
          attemptId: 'attempt',
          status: 'ready',
          nativeReady: true,
          usable: true,
          controlAvailable: true,
          noAllocation: false,
          reason: 'context-applied',
        },
      ],
    },
    bindings: [
      {
        teamName: 'logical',
        memberName: 'metered',
        profileId: 'connection',
        profileDisplayName: 'GetTok',
        gatewayUsageRef: 'original-source',
        boundAt: 'original-binding',
        credentialStatus: 'ready',
        managedModelRoute: 'gateway-managed/model',
      },
    ],
    runtime: { ...runtime, memberId: 'paid', generation: 'original-generation', inputs: [] },
  };
  assertNativeRestartPreserved(before, structuredClone(before));
  const continued = structuredClone(before);
  continued.runtime.inputs.push({
    inputId: 'later-original-member-turn',
    phase: 'terminal',
    terminal: 'succeeded',
  });
  assertNativeRestartPreserved(before, continued);
  const changes: ((state: typeof before) => void)[] = [
    (state) => {
      state.roster.members.push({ memberId: 'new', name: 'new', role: 'member', settings: {} });
    },
    (state) => {
      state.roster.revision = 'another-roster';
    },
    (state) => {
      state.bindings[0]!.gatewayUsageRef = 'another-source';
    },
    (state) => {
      state.bindings[0]!.boundAt = 'another-binding';
    },
    (state) => {
      state.launch.members[0]!.generation = 'new-generation';
    },
    (state) => {
      state.launch.members[0]!.attemptId = 'new-attempt';
    },
    (state) => {
      state.runtime.memberId = 'another-member';
    },
    (state) => {
      state.runtime.generation = 'new-generation';
    },
    (state) => {
      state.runtime.attached = false;
    },
    (state) => {
      state.runtime.sealed = true;
    },
    (state) => {
      state.runtime.nativeReady = false;
    },
    (state) => {
      state.runtime.custody = 'unknown';
    },
  ];
  for (const change of changes) {
    const after = structuredClone(before);
    change(after);
    assert.throws(() => assertNativeRestartPreserved(before, after));
  }
});

/** Charges use their own accounting windows even when startup was on the prior UTC day. */
await test('native accounting retains exact daily charges across UTC midnight', () => {
  const bucket = (id: string, day: string, cost: number): TokenUsageEventDto =>
    ({
      id,
      gatewayUsageRef: 'paid-source',
      model: 'model',
      gatewayDay: day,
      usageSourceKind: 'gateway_exact',
      cost: { billableUsd: cost },
    }) as TokenUsageEventDto;
  const before = Date.parse('2026-12-13T23:59:59.999Z');
  const after = Date.parse('2026-12-14T00:00:00.001Z');
  const days = accountingDays(before, after);
  assert.deepEqual(days, ['2026-12-13', '2026-12-14']);
  const first = bucket('old-day', days[0], 3);
  const next = bucket('new-day', days[1], 2);
  assert.equal(nextPaidCharge([next, first], [first], 'paid-source', 'model', days, 2), next);
  const replaced = bucket(first.id, first.gatewayDay!, 5);
  assert.equal(nextPaidCharge([replaced], [first], 'paid-source', 'model', [days[0]], 2), replaced);
  const initial = bucket('new-day-first', days[1], 3);
  assert.equal(nextPaidCharge([initial], [], 'paid-source', 'model', [days[1]], 3), initial);
  assert.equal(nextPaidCharge([initial], [], 'paid-source', 'model', [days[0]], 3), false);
  assert.equal(
    nextPaidCharge(
      [{ ...initial, gatewayUsageRef: 'foreign' }],
      [],
      'paid-source',
      'model',
      days,
      3
    ),
    false
  );
  assert.equal(
    nextPaidCharge([{ ...initial, model: 'foreign' }], [], 'paid-source', 'model', days, 3),
    false
  );
  assert.equal(
    nextPaidCharge(
      [next, { ...first, cost: { ...first.cost, billableUsd: 4 } }],
      [first],
      'paid-source',
      'model',
      days,
      2
    ),
    false
  );
  assert.equal(nextPaidCharge([next], [first], 'paid-source', 'model', days, 2), false);
  assert.throws(() =>
    nextPaidCharge([next, { ...next, id: 'duplicate' }], [first], 'paid-source', 'model', days, 2)
  );
  assert.throws(() => accountingDays(after, before));
});
