import assert from 'node:assert/strict';
import test from 'node:test';
import { devNull } from 'node:os';

import { startGroupChatModelServer } from '../../scripts/e2e/group-chat-model-server.ts';

import {
  assertLiveManagedRequests,
  assertLivePeerContinuity,
  cleanupLiveMembership,
  createLiveClaudeOracle,
  liveClaudeModel,
  liveClaudeTokens,
  liveManagedToken,
  liveOrdinaryPeer,
  observeLiveClaudeModelOption,
} from '../../scripts/e2e/gettok-native/liveMembership.mts';
import { observeNativeAddDialog } from '../../scripts/e2e/gettok-native/teamFlow.mts';
import { assertFinalNativeUpstreamObservation } from '../../scripts/e2e/gettok-native/runtimeProof.mts';
import { assertNativeClaudeCapturedPins } from '../../scripts/e2e/gettok-native/support.mts';
import { hasHostRuntimeOutput as hasLiveClaudeOutput } from '../../scripts/e2e/gettok-native/hostOutputProof.mts';

import type { Json } from '../../scripts/e2e/group-chat-model-server.ts';
import type { MockUpstreamCall } from '../../scripts/e2e/gateway-provider/mockUpstream.ts';
import type {
  BackendActivitySnapshot,
  BackendCommandReceipt,
  BackendRuntimeSnapshot,
} from '../../src/features/agent-backend/contracts/operations.ts';
import type { TeamAgentRuntimeSnapshot } from '../../src/shared/types/team.ts';
import type { DesktopFixture } from '../../scripts/e2e/gettok-native/support.mts';

const request = (prompt: string): Json => ({
  model: liveClaudeModel,
  messages: [{ role: 'user', content: prompt }],
  tools: [],
});
const probe = 'Reply only OK. Do not use tools, access files or run commands.';

await test('native Claude qualification rejects another PATH binary in execution or model admission', () => {
  const selected = {
    executable: '/owned/sdk/claude',
    binarySha256: 'a'.repeat(64),
    version: 'qualified',
  };
  const original = {
    provider: 'claude',
    executable: { path: selected.executable, sha256: selected.binarySha256 },
  };
  assertNativeClaudeCapturedPins(selected, [original], [original]);
  for (const other of [
    { ...original, executable: { ...original.executable, path: '/usr/local/bin/claude' } },
    { ...original, executable: { ...original.executable, sha256: 'b'.repeat(64) } },
  ]) {
    assert.throws(() => assertNativeClaudeCapturedPins(selected, [other], [original]));
    assert.throws(() => assertNativeClaudeCapturedPins(selected, [original], [other]));
  }
  assert.throws(() => assertNativeClaudeCapturedPins(selected, [], [original]));
  assert.throws(() => assertNativeClaudeCapturedPins(selected, [original], []));
});

await test('Claude option readiness observes absence without waiting and requires one enabled exact model', async () => {
  const options = '[data-testid="team-model-selector-model-option"]';
  const target = `${options}[data-model-id="${liveClaudeModel}"]`;
  for (const [targetCount, enabledTargetCount, ready] of [
    [0, 0, false],
    [1, 0, false],
    [1, 1, true],
    [2, 1, false],
  ] as const) {
    const counts = new Map([
      [options, 3],
      [target, targetCount],
      [`${target}[aria-disabled="false"]`, enabledTargetCount],
    ]);
    assert.deepEqual(
      await observeLiveClaudeModelOption(async (selector) => {
        assert(counts.has(selector), 'Only exact model option counts may be read');
        return counts.get(selector)!;
      }),
      { optionCount: 3, targetCount, enabledTargetCount, ready }
    );
  }
});

await test('Claude live fixture advertises the same exact model as its business oracle', async () => {
  const oracle = createLiveClaudeOracle();
  const server = await startGroupChatModelServer(devNull, oracle.respond, liveClaudeModel);
  try {
    assert.equal(server.catalogRequestCount(), 0);
    const response = await fetch(`${server.baseUrl}/v1/models`, {
      signal: AbortSignal.timeout(5_000),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      data: [
        {
          id: liveClaudeModel,
          type: 'model',
          display_name: liveClaudeModel,
          created_at: '2026-01-01T00:00:00Z',
        },
      ],
      has_more: false,
      first_id: liveClaudeModel,
      last_id: liveClaudeModel,
    });
    assert.deepEqual(oracle.observations, []);
    assert.equal(server.catalogRequestCount(), 1);
  } finally {
    await server.close();
  }
});

await test('Claude live oracle admits bounded native probes and each owned before/after turn', () => {
  const oracle = createLiveClaudeOracle();
  assert.throws(() => oracle.assertCompleted());
  assert.equal(oracle.respond(request(probe)).text, 'OK');
  for (const token of liveClaudeTokens)
    assert.equal(oracle.respond(request(`Output only this exact token: ${token}`)).text, token);
  oracle.assertCompleted();
  assert.throws(
    () => oracle.respond(request(`Output only this exact token: ${liveClaudeTokens[0]}`)),
    /One physical response/
  );
  assert.equal(oracle.observations.length, 5);
});

await test('Claude live oracle cannot borrow a prior, tool-result, or foreign model request', () => {
  const oracle = createLiveClaudeOracle();
  const old = `Output only this exact token: ${liveClaudeTokens[0]}`;
  for (const body of [
    { ...request(old), model: 'foreign-model' },
    { ...request(old), model: 'claude-opus-4-6' },
    { ...request(probe), tools: [{ name: 'write' }] },
    {
      model: liveClaudeModel,
      messages: [
        { role: 'assistant', content: old },
        { role: 'user', content: 'Unplanned turn' },
      ],
    },
    {
      model: liveClaudeModel,
      messages: [{ role: 'user', content: [{ type: 'tool_result', content: old }] }],
    },
    {
      model: liveClaudeModel,
      messages: [
        { role: 'assistant', content: 'Earlier turn' },
        { role: 'user', content: probe },
      ],
    },
    request('Output only this exact token: NATIVE_GETTOK_UNPLANNED'),
  ])
    assert.throws(() => oracle.respond(body));
  assert.deepEqual(oracle.observations, []);
});

await test('Claude admission probe retries have a finite budget', () => {
  const oracle = createLiveClaudeOracle();
  for (let i = 0; i < 8; i++) oracle.respond(request(probe));
  assert.throws(() => oracle.respond(request(probe)));
  assert.equal(oracle.observations.length, 8);
});

const initial: TeamAgentRuntimeSnapshot = {
  teamName: 'owned-execution',
  runId: 'original-run',
  updatedAt: '2026-12-09T00:00:00Z',
  members: Object.fromEntries(
    ['team-lead', liveOrdinaryPeer].map((name) => [
      name,
      {
        memberName: name,
        alive: true,
        restartable: false,
        providerId: 'anthropic' as const,
        runtimeGeneration: `${name}-generation`,
        runtimeModel: liveClaudeModel,
        updatedAt: '2026-12-09T00:00:00Z',
      },
    ])
  ),
};

await test('live membership preserves both peer generations despite an additional runtime', () => {
  const after = structuredClone(initial);
  after.members['live-managed'] = {
    memberName: 'live-managed',
    alive: true,
    restartable: false,
    providerId: 'opencode',
    runtimeGeneration: 'managed-generation',
    updatedAt: initial.updatedAt,
  };
  assertLivePeerContinuity(initial, after);
  for (const member of ['team-lead', liveOrdinaryPeer]) {
    for (const changes of [
      { alive: false },
      { runtimeGeneration: `${member}-successor` },
      { providerId: 'opencode' as const },
      { runtimeModel: 'other-model' },
    ]) {
      const changed = structuredClone(after);
      Object.assign(changed.members[member]!, changes);
      assert.throws(() => assertLivePeerContinuity(initial, changed));
    }
  }
  assert.throws(() => assertLivePeerContinuity(initial, { ...after, runId: 'successor-run' }));
  assert.throws(() => assertLivePeerContinuity(initial, { ...after, teamName: 'foreign-team' }));
});

const turn = {
  messageId: 'original-message',
  memberId: 'original-lead',
  generation: 'generation-1',
  token: liveClaudeTokens[0],
};
const receipt: BackendCommandReceipt = {
  commandId: turn.messageId,
  messageId: turn.messageId,
  operation: 'message.send',
  phase: 'completed',
  deliveryId: 'original-input',
  messageDelivery: {
    memberId: turn.memberId,
    generation: turn.generation,
    inputId: 'original-input',
  },
};
const runtime: BackendRuntimeSnapshot = {
  memberId: turn.memberId,
  generation: turn.generation,
  phase: 'ready',
  attached: true,
  nativeReady: true,
  custody: 'owned',
  sealed: false,
  interactions: [],
  inputs: [{ inputId: 'original-input', phase: 'terminal', terminal: 'succeeded' }],
};
const activity: BackendActivitySnapshot = {
  memberId: turn.memberId,
  cursor: 'original-cursor',
  retainedFrom: 0,
  hasMore: false,
  state: null,
  events: [
    {
      sequence: 1,
      eventId: 'original-output',
      inputId: 'original-input',
      data: {
        kind: 'text',
        messageRef: 'original-assistant',
        block: 0,
        phase: 'complete',
        text: turn.token,
      },
    },
  ],
  latest: { text: [], tools: [], usage: [], compaction: null, interactions: [] },
};

await test('Claude output proof requires the exact successful native input and complete text', () => {
  assert.equal(hasLiveClaudeOutput(turn, receipt, runtime, activity), true);
  assert.equal(
    hasLiveClaudeOutput(turn, { ...receipt, phase: 'applying' }, runtime, activity),
    false
  );
  assert.equal(hasLiveClaudeOutput(turn, receipt, { ...runtime, inputs: [] }, activity), false);
  assert.equal(
    hasLiveClaudeOutput(turn, receipt, runtime, { ...activity, gap: { reason: 'retention' } }),
    false
  );
  const event = activity.events[0]!;
  for (const altered of [
    { ...event, inputId: 'earlier-input' },
    {
      ...event,
      data: {
        kind: 'text' as const,
        messageRef: 'output',
        block: 0,
        phase: 'snapshot' as const,
        text: turn.token,
      },
    },
    {
      ...event,
      data: {
        kind: 'thinking' as const,
        messageRef: 'output',
        block: 0,
        phase: 'complete' as const,
        text: turn.token,
      },
    },
    {
      ...event,
      data: {
        kind: 'text' as const,
        messageRef: 'output',
        block: 0,
        phase: 'complete' as const,
        text: `Quoted ${turn.token}`,
      },
    },
  ])
    assert.equal(
      hasLiveClaudeOutput(turn, receipt, runtime, { ...activity, events: [altered] }),
      false
    );
});

await test('Claude output rejects changed delivery, generation, participant and closed custody', () => {
  assert.throws(() =>
    hasLiveClaudeOutput(turn, { ...receipt, commandId: 'foreign-message' }, runtime, activity)
  );
  assert.throws(() =>
    hasLiveClaudeOutput(
      turn,
      {
        ...receipt,
        messageDelivery: { ...receipt.messageDelivery!, generation: 'successor' },
      },
      runtime,
      activity
    )
  );
  for (const changed of [
    { ...runtime, generation: 'successor' },
    { ...runtime, memberId: 'foreign-member' },
    { ...runtime, custody: 'released' as const, attached: false },
    {
      ...runtime,
      inputs: [{ inputId: 'original-input', phase: 'terminal', terminal: 'failed' as const }],
    },
  ])
    assert.throws(() => hasLiveClaudeOutput(turn, receipt, changed, activity));
});

const managed: MockUpstreamCall = {
  requestId: 'managed-live-input',
  at: '2026-12-09T00:00:00Z',
  path: '/v1/chat/completions',
  model: 'fixture-model',
  authFingerprint: 'managed-key',
  inputTokens: 0,
  outputTokens: 0,
  requestBytes: 100,
  requestedMaxOutputTokens: 32_000,
  outputTokenControls: ['max_completion_tokens'],
  expectedResponse: liveManagedToken,
  bootstrapProof: false,
};

await test('zero-cost live requests remain fully qualified by the final financial upstream oracle', () => {
  assertLiveManagedRequests([managed], 'managed-key');
  const observation = {
    upstreamObservation: 'after-upstream-close' as const,
    upstreamArrivalCount: 1,
    actualUpstreamCalls: [managed],
    actualRuntimeEvents: [],
    activeHeldRequestIds: [],
  };
  const expected = {
    model: 'fixture-model',
    arrivalCount: 1,
    ordinaryFingerprint: 'ordinary-key',
    managedFingerprint: 'managed-key',
    cancelledRequestIds: [],
  };
  assertFinalNativeUpstreamObservation(observation, expected);
  assert.throws(
    () =>
      assertFinalNativeUpstreamObservation(
        { ...observation, actualUpstreamCalls: [{ ...managed, authFingerprint: 'ordinary-key' }] },
        expected
      ),
    /expected upstream credential/
  );
  for (const changed of [
    { ...managed, inputTokens: 1 },
    { ...managed, outputTokens: 1 },
    { ...managed, authFingerprint: 'ordinary-key' },
    { ...managed, requestedMaxOutputTokens: 50_000 },
  ])
    assert.throws(() => assertLiveManagedRequests([changed], 'managed-key'));
  assert.throws(() =>
    assertLiveManagedRequests(
      Array.from({ length: 33 }, () => managed),
      'managed-key'
    )
  );
});

await test('native Add dialog evidence projects only finite state and exact Host refusal enums', () => {
  const privateValue = 'PRIVATE_ADD_DIALOG_SENTINEL';
  const documentFor = (fieldErrors: string[]) => {
    const button = (textContent: string) => ({
      textContent,
      hasAttribute: (name: string) => name === 'disabled',
      getAttribute: () => null,
      querySelector: (selector: string) => (selector === 'svg.animate-spin' ? {} : null),
    });
    const submit = button('Add member'),
      cancel = button('Cancel');
    const dialog = {
      getAttribute: () => 'add-title',
      getClientRects: () => [{}],
      ownerDocument: { defaultView: { getComputedStyle: () => ({ visibility: 'visible' }) } },
      querySelectorAll: (selector: string) => {
        if (selector === '[data-testid="add-members-submit"]') return [submit];
        if (selector === 'button') return [submit, cancel];
        assert.equal(selector, 'p[style*="--field-error-text"]');
        return fieldErrors.map((textContent) => ({ textContent }));
      },
    };
    return {
      querySelectorAll: (selector: string) => {
        assert.equal(selector, '[role="dialog"]');
        return [dialog];
      },
      getElementById: (id: string) => {
        assert.equal(id, 'add-title');
        return { textContent: 'Add Members' };
      },
    } as unknown as Document;
  };
  assert.deepEqual(observeNativeAddDialog(documentFor([])), {
    visible: true,
    submitDisabled: true,
    cancelDisabled: true,
    spinner: true,
    fieldError: 'none',
    backendCode: 'unknown',
    backendOutcome: 'unknown',
  });
  for (const code of [
    'invalid',
    'conflict',
    'forbidden',
    'hold',
    'busy',
    'unavailable',
    'budget-blocked',
    'shutting-down',
  ]) {
    for (const outcome of ['not-dispatched', 'rejected', 'unknown']) {
      const value = observeNativeAddDialog(
        documentFor([`Host team operation ${code} (${outcome})`])
      );
      assert.equal(value.fieldError, 'backend');
      assert.equal(value.backendCode, code);
      assert.equal(value.backendOutcome, outcome);
    }
  }
  for (const fields of [
    [privateValue],
    [`Host team operation hold (unknown) ${privateValue}`],
    [`Host team operation ${privateValue} (unknown)`],
    [`Host team operation hold (${privateValue})`],
    ['Host team operation hold (unknown)', privateValue],
    [privateValue.repeat(20)],
  ]) {
    const value = observeNativeAddDialog(documentFor(fields));
    assert.equal(value.fieldError, 'unknown');
    assert.equal(value.backendCode, 'unknown');
    assert.equal(value.backendOutcome, 'unknown');
    assert(!JSON.stringify(value).includes(privateValue));
  }
});

await test('live membership cleanup retains primary failure and fails an otherwise successful journey', async () => {
  for (const primaryFailed of [false, true]) {
    for (const evidenceFails of [false, true]) {
      const stopError = new Error('PRIVATE_STOP_SENTINEL');
      let calls = 0;
      const receipts: unknown[] = [];
      const desktop = {
        page: {
          evaluate: async (_expression: unknown, input: unknown) => {
            calls++;
            assert.deepEqual(input, {
              section: 'teams',
              method: 'stop',
              args: ['owned-selection'],
            });
            throw stopError;
          },
        },
        evidence: async (name: string, value: unknown) => {
          assert.equal(name, 'live-membership-cleanup-failure.json');
          receipts.push(value);
          if (evidenceFails) throw new Error('PRIVATE_EVIDENCE_SENTINEL');
        },
      } as unknown as Pick<DesktopFixture, 'page' | 'evidence'>;
      if (primaryFailed) await cleanupLiveMembership(desktop, 'owned-selection', true);
      else
        await assert.rejects(
          cleanupLiveMembership(desktop, 'owned-selection', false),
          (error) => error === stopError
        );
      assert.equal(calls, 1);
      assert.deepEqual(receipts, [{ acknowledged: false, primaryFailurePreserved: primaryFailed }]);
      assert(!JSON.stringify(receipts).includes('PRIVATE_'));
    }
  }
});
