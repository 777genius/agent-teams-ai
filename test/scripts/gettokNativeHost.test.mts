import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  currentHostTurnFailure,
  readNativeDenialWitness,
} from '../../scripts/e2e/gettok-native/exhaustionProof.mts';
import { captureNativeLaunchDiagnostics } from '../../scripts/e2e/gettok-native/launchDiagnostics.mts';
import {
  assertManagedNativeRestartRequests,
  assertNativeRestartPreserved,
  assertQualifiedRequests,
} from '../../scripts/e2e/gettok-native/runtimeProof.mts';
import { expectBucket, expectOrdinaryRun } from '../../scripts/e2e/gettok-native/usageProof.mts';
import { hostTeamRunId } from '../../src/features/agent-backend/contracts/teamRunSelection.ts';
import { hostTeamSelectionKey } from '../../src/features/agent-backend/contracts/teamSelection.ts';
import type { DesktopFixture } from '../../scripts/e2e/gettok-native/support.mts';
import type {
  BackendCommandReceipt,
  BackendRuntimeSnapshot,
} from '../../src/features/agent-backend/contracts/operations.ts';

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

await test('server witness requires the current public tag, actual 402 and the exact native paid-limit code', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'native-denial-proof-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = path.join(directory, 'denial.json');
  const since = Date.now();
  const valid = {
    messageId,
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
  await publish({ ...valid, messageId: 'older-message' });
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
