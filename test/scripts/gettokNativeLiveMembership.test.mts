import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import test from 'node:test';
import { devNull, tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { crossTeamTeamResourceRef } from '@agent-teams/legacy-agent-host/cross-team';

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
import {
  captureNativeAddFailure,
  observeNativeAddDialog,
  waitForNativeAddDialogResult,
} from '../../scripts/e2e/gettok-native/teamFlow.mts';
import {
  captureNativeAddIntentBaseline,
  observeNativeAddIntent,
} from '../../scripts/e2e/gettok-native/gatewayDraftProof.mts';
import { stableJsonStringify } from '../../src/features/application-command-ledger/core/domain/stableJson.ts';
import { hostTeamRunId } from '../../src/features/agent-backend/contracts/teamRunSelection.ts';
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
import type { NativeAddOwner } from '../../scripts/e2e/gettok-native/gatewayDraftProof.mts';
import type { GatewayMemberBindingDto } from '../../src/features/gateway-provider/contracts/index.ts';
import type { GatewayProviderState } from '../../src/features/gateway-provider/core/domain/index.ts';
import type { BackendConnectionSnapshot } from '../../src/features/agent-backend/contracts/connections.ts';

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
  const documentFor = (fieldErrors: string[], marker: [string, string][] = []) => {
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
        if (selector === '[data-host-code]')
          return marker.map(([code, outcome]) => ({
            getAttribute: (name: string) => (name === 'data-host-code' ? code : outcome),
          }));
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
        documentFor(['Translated refusal text'], [[code, outcome]])
      );
      assert.equal(value.fieldError, 'backend');
      assert.equal(value.backendCode, code);
      assert.equal(value.backendOutcome, outcome);
    }
  }
  for (const [fields, markers] of [
    [[privateValue], []],
    [[privateValue], [[privateValue, 'unknown']]],
    [[privateValue], [['hold', privateValue]]],
    [
      [privateValue],
      [
        ['hold', 'unknown'],
        ['hold', 'unknown'],
      ],
    ],
    [['Translated refusal text', privateValue], [['hold', 'unknown']]],
    [[privateValue.repeat(20)], []],
  ] as [string[], [string, string][]][]) {
    const value = observeNativeAddDialog(documentFor(fields, markers));
    assert.equal(value.fieldError, 'unknown');
    assert.equal(value.backendCode, 'unknown');
    assert.equal(value.backendOutcome, 'unknown');
    assert(!JSON.stringify(value).includes(privateValue));
  }
});

await test('native Add reports settled refusal once, preserves pending uncertainty and bounds stalled reads', async () => {
  const refused = {
    visible: true,
    submitDisabled: false,
    cancelDisabled: false,
    spinner: false,
    fieldError: 'backend',
    backendCode: 'hold',
    backendOutcome: 'rejected',
  };
  let reads = 0;
  await assert.rejects(
    waitForNativeAddDialogResult(async () => {
      reads++;
      return refused;
    }, true),
    /^Error: Native Add refused: hold \(rejected\)$/
  );
  assert.equal(reads, 1);
  reads = 0;
  await assert.rejects(
    waitForNativeAddDialogResult(
      async () =>
        ++reads === 1
          ? {
              ...refused,
              fieldError: 'none',
              spinner: true,
              submitDisabled: true,
              cancelDisabled: true,
            }
          : refused,
      true
    ),
    /Native Add refused/
  );
  assert.equal(reads, 2);
  await waitForNativeAddDialogResult(async () => ({ ...refused, visible: false }), true);
  for (const change of [
    { spinner: true },
    { submitDisabled: true },
    { cancelDisabled: true },
    { visible: 'unknown' as const },
    { fieldError: 'unknown' },
    { backendOutcome: 'unknown' },
    { backendCode: 'PRIVATE_REFUSAL_SENTINEL' },
  ])
    await assert.rejects(
      waitForNativeAddDialogResult(async () => ({ ...refused, ...change }), true, 5),
      /Timed out/
    );
  await assert.rejects(
    waitForNativeAddDialogResult(async () => refused, false, 5),
    /Timed out/
  );
  await assert.rejects(
    waitForNativeAddDialogResult(() => new Promise(() => undefined), true, 5),
    /Timed out/
  );
});

await test('native Add passively joins the unique original logical intent in a live WAL with finite evidence', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'native-add-ledger-'));
  const gateway = path.join(directory, 'data', 'gateway-provider');
  await mkdir(gateway, { recursive: true });
  await mkdir(path.join(directory, 'storage'));
  const file = path.join(directory, 'storage', 'app.db');
  const writer = new DatabaseSync(file);
  writer.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE application_command_ledger(namespace TEXT, scope_key TEXT, operation TEXT,
    command_id TEXT, idempotency_key TEXT, payload_hash TEXT, metadata_json TEXT, status TEXT,
    result_hash TEXT, result_json TEXT, PRIMARY KEY(namespace,scope_key,command_id));`);
  const peer = {
    memberId: 'child-peer-id',
    name: 'live-peer',
    role: 'member' as const,
    settings: { providerId: 'anthropic' as const, model: liveClaudeModel },
  };
  const owner: NativeAddOwner = {
    authoredName: 'original-authored-team',
    selection: 'host-team:logical',
    executionTeam: 'host-team:child',
    runId: hostTeamRunId('child', 'original-launch', 'b'.repeat(64)),
    roster: {
      revision: 'b'.repeat(64),
      members: [{ ...peer, memberId: 'child-lead-id', name: 'team-lead', role: 'lead' }, peer],
      removedMembers: [],
    },
  };
  const nativeScope = {
    projectId: 'original-project',
    workspaceId: 'original-workspace',
    teamId: 'child-team-id',
    runId: 'original-registry-run',
    memberId: null,
    generation: null,
  };
  const childResourceRef = crossTeamTeamResourceRef('original-owner', nativeScope);
  assert.notEqual(childResourceRef, nativeScope.teamId);
  const catalog: BackendConnectionSnapshot = {
    state: 'ready',
    bindings: [
      {
        handle: { handleId: 'logical' },
        label: 'original',
        ownerResourceRef: 'original-owner',
        teamResourceRef: 'logical-team-id',
        members: [],
      },
      {
        handle: { handleId: 'child' },
        label: 'original child',
        ownerResourceRef: 'original-owner',
        teamResourceRef: childResourceRef,
        projectContext: {
          logicalHandleId: 'logical',
          projectPath: '/PRIVATE_PROJECT_SENTINEL',
          workContextId: 'project-context-not-backend-context',
        },
        members: [],
      },
    ],
  };
  const receipt: GatewayMemberBindingDto = {
    teamName: owner.selection,
    memberName: 'live-managed',
    profileId: 'profile',
    profileDisplayName: 'GetTok',
    gatewayUsageRef: 'original-source',
    boundAt: '2026-12-11T00:00:00.000Z',
    credentialStatus: 'ready',
    managedModelRoute: 'gateway-original/model',
    managed: {
      kind: 'gettok',
      accountId: 'account',
      grantId: 'grant',
      bindingId: 'binding',
      keyId: 'key',
      revision: 1,
      runtimeId: 'opencode',
      modelId: 'model',
    },
  };
  const state: GatewayProviderState = {
    schemaVersion: 2,
    profiles: [],
    bindings: [
      {
        teamName: owner.authoredName,
        memberName: receipt.memberName,
        ownershipSelection: owner.selection,
        profileId: receipt.profileId,
        apiKeyRef: 'PRIVATE_CUSTODY_SENTINEL',
        gatewayUsageRef: receipt.gatewayUsageRef,
        boundAt: receipt.boundAt,
      },
    ],
    sources: [
      {
        teamName: owner.authoredName,
        memberName: receipt.memberName,
        ownershipSelection: owner.selection,
        gatewayUsageRef: receipt.gatewayUsageRef,
        managed: receipt.managed,
        canonicalEndpoint: 'https://gettok.test',
        allowPrivateNetwork: false,
        keyFingerprint: 'PRIVATE_CUSTODY_SENTINEL',
        secretStorageRef: 'PRIVATE_CUSTODY_SENTINEL',
        firstUsageDay: '2026-12-11',
        createdAt: receipt.boundAt,
        lastBoundAt: receipt.boundAt,
        hasActiveBinding: true,
        hasRuntimeArtifact: false,
      },
    ],
  };
  const saveState = () => writeFile(path.join(gateway, 'store.json'), JSON.stringify(state));
  await saveState();
  const baseline = await captureNativeAddIntentBaseline(directory, owner, receipt, catalog);
  const hash = (text: string) => `sha256:${createHash('sha256').update(text).digest('hex')}`;
  const commandId = randomUUID();
  const request = {
    handle: { handleId: 'logical' },
    commandId,
    operation: 'team.roster.replace',
    payload: {
      expectedRevision: 'a'.repeat(64),
      members: [
        { ...peer.settings, name: peer.name },
        {
          name: receipt.memberName,
          providerId: 'opencode',
          model: receipt.managedModelRoute,
          role: 'PRIVATE_ROLE_SENTINEL',
        },
      ],
    },
  };
  const envelope = JSON.stringify(
    {
      __applicationCommandResultVersion: 1,
      kind: 'json',
      value: { rejected: { ok: false, code: 'hold', outcome: 'rejected' } },
    },
    null,
    2
  );
  const original = {
    namespace: 'captured-team-roster',
    scope_key: 'logical',
    operation: request.operation,
    command_id: commandId,
    idempotency_key: commandId,
    payload_hash: hash(stableJsonStringify(request)),
    metadata_json: JSON.stringify(request),
    status: 'completed',
    result_hash: hash(envelope),
    result_json: envelope,
  };
  const insert = (row = original) =>
    writer
      .prepare('INSERT INTO application_command_ledger VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(...Object.values(row));
  const observe = (connection = catalog) => observeNativeAddIntent(baseline, connection);
  try {
    assert.throws(
      () => baseline.database.exec('DELETE FROM application_command_ledger'),
      /readonly/i
    );
    assert.deepEqual(await observe(), { intent: 'unavailable' });
    insert();
    assert((await stat(file + '-wal')).size > 0);
    const result = await observe();
    assert.equal(result.intent, 'unique');
    assert.equal(result.commandId, commandId);
    assert.equal(result.logicalHandle, 'logical');
    assert.equal(result.executionHandle, 'child');
    assert.equal(result.launchId, 'original-launch');
    assert.deepEqual(result.result, { outcome: 'rejected', code: 'hold' });
    assert.deepEqual(result.gateway, { state: 'unavailable' });
    assert(!JSON.stringify(result).includes('PRIVATE_'));
    let releaseCatalog!: (value: BackendConnectionSnapshot) => void;
    const delayedCatalog = new Promise<BackendConnectionSnapshot>((resolve) => {
      releaseCatalog = resolve;
    });
    const failures: unknown[] = [];
    const desktop = {
      page: { evaluate: () => delayedCatalog },
      evidence: async (_name: string, value: unknown) => {
        failures.push(value);
      },
    } as unknown as DesktopFixture;
    const refusal = {
      visible: true,
      submitDisabled: false,
      cancelDisabled: false,
      spinner: false,
      fieldError: 'backend',
      backendCode: 'hold',
      backendOutcome: 'rejected',
    };
    await captureNativeAddFailure(desktop, 'submit', refusal, baseline, 5);
    assert.equal(failures.length, 1);
    assert.deepEqual((failures[0] as Record<string, unknown>).state, refusal);
    releaseCatalog(catalog);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(failures.length, 1, 'A late catalog read must not write after diagnostic timeout');
    desktop.evidence = async () => {
      throw new Error('PRIVATE_EVIDENCE_FAILURE');
    };
    await assert.doesNotReject(captureNativeAddFailure(desktop, 'submit', refusal, baseline, 5));
    const old = await captureNativeAddIntentBaseline(directory, owner, receipt, catalog);
    assert.deepEqual(await observeNativeAddIntent(old, catalog), { intent: 'unavailable' });
    old.database.close();
    for (const change of [
      (row: typeof original) => {
        row.result_hash = hash(stableJsonStringify(JSON.parse(envelope)));
      },
      (row: typeof original) => {
        row.idempotency_key = randomUUID();
      },
      (row: typeof original) => {
        row.payload_hash = hash('foreign');
      },
      (row: typeof original) => {
        row.metadata_json = 'PRIVATE_INVALID_JSON';
      },
      (row: typeof original) => {
        row.metadata_json = 'x'.repeat(65537);
      },
      (row: typeof original) => {
        row.result_json = 'x'.repeat(16385);
      },
      ...['member', 'model', 'provider', 'peer', 'scope', 'operation'].map(
        (field) => (row: typeof original) => {
          const changed = structuredClone(request);
          if (field === 'member') changed.payload.members[1]!.name = 'another-member';
          if (field === 'model') changed.payload.members[1]!.model = 'another-route';
          if (field === 'provider') changed.payload.members[1]!.providerId = 'anthropic';
          if (field === 'peer') changed.payload.members[0]!.name = 'another-peer';
          if (field === 'scope') changed.handle.handleId = 'child';
          if (field === 'operation') changed.operation = 'team.roster.lookup';
          row.metadata_json = JSON.stringify(changed);
          row.payload_hash = hash(stableJsonStringify(changed));
        }
      ),
    ]) {
      writer.exec('DELETE FROM application_command_ledger');
      const changed = { ...original };
      change(changed);
      insert(changed);
      assert.deepEqual(await observe(), { intent: 'unavailable' });
    }
    writer.exec('DELETE FROM application_command_ledger');
    insert();
    const secondId = randomUUID(),
      secondRequest = { ...request, commandId: secondId };
    insert({
      ...original,
      command_id: secondId,
      idempotency_key: secondId,
      metadata_json: JSON.stringify(secondRequest),
      payload_hash: hash(stableJsonStringify(secondRequest)),
    });
    assert.deepEqual(await observe(), { intent: 'ambiguous' });
    writer.exec('DELETE FROM application_command_ledger');
    insert();
    const foreign = structuredClone(catalog);
    foreign.bindings[1]!.ownerResourceRef = 'other-owner';
    assert.deepEqual(await observe(foreign), { intent: 'unavailable' });
    const changedScope = structuredClone(catalog);
    changedScope.bindings[1]!.teamResourceRef = crossTeamTeamResourceRef('original-owner', {
      ...nativeScope,
      workspaceId: 'other-workspace',
    });
    assert.deepEqual(await observe(changedScope), { intent: 'unavailable' });
    const snapshot = {
      teamName: owner.authoredName,
      memberName: receipt.memberName,
      providerId: 'opencode',
      gatewayUsageRef: receipt.gatewayUsageRef,
      runs: [],
      host: {
        ownerResourceRef: 'original-owner',
        contextId: 'local',
        commandId,
        operation: 'launch',
        original: {
          ownerResourceRef: 'original-owner',
          contextId: 'local',
          commandId,
          handle: request.handle,
          method: request.operation,
          payload: request.payload,
        },
      },
      hostHandleId: 'child',
      hostCapturedBinding: {
        backendId: 'backend',
        teamId: nativeScope.teamId,
        runId: 'original-launch',
        memberId: 'new-member-id',
        generation: 'captured-generation',
      },
    };
    const saveRuns = (value: unknown) =>
      writeFile(path.join(gateway, 'runs.json'), JSON.stringify(value));
    await saveRuns({ schemaVersion: 1, snapshots: [snapshot] });
    assert.deepEqual((await observe()).gateway, {
      state: 'matched',
      dispatchRecorded: false,
      captureRecorded: true,
      captureJoin: 'original-handle-and-launch-only',
      metadataRunRowsPresent: false,
      endedRecorded: false,
      noAllocationRecorded: false,
    });
    const previousCommand = randomUUID();
    const previous = {
      ...snapshot,
      host: {
        ...snapshot.host,
        commandId: previousCommand,
        original: { ...snapshot.host.original, commandId: previousCommand },
      },
    };
    await saveRuns({ schemaVersion: 1, snapshots: [previous, snapshot] });
    assert.equal(((await observe()).gateway as Record<string, unknown>).state, 'matched');
    await saveRuns({ schemaVersion: 1, snapshots: [previous] });
    assert.deepEqual((await observe()).gateway, { state: 'unavailable' });
    await saveRuns({ schemaVersion: 1, snapshots: [snapshot, snapshot] });
    assert.deepEqual((await observe()).gateway, { state: 'unavailable' });
    for (const changed of [
      { ...snapshot, host: { ...snapshot.host, commandId: randomUUID() } },
      { ...snapshot, gatewayUsageRef: 'foreign-source' },
      {
        ...snapshot,
        hostCapturedBinding: { ...snapshot.hostCapturedBinding, runId: 'foreign-launch' },
      },
      {
        ...snapshot,
        hostHandleId: 'foreign-child',
      },
      {
        ...snapshot,
        host: {
          ...snapshot.host,
          contextId: 'foreign',
          original: { ...snapshot.host.original, contextId: 'foreign' },
        },
      },
    ]) {
      await saveRuns({ schemaVersion: 1, snapshots: [changed] });
      const observed = await observe();
      assert.equal(observed.intent, 'unique');
      assert.deepEqual(observed.gateway, { state: 'unavailable' });
    }
    const withoutCapture = { ...snapshot, hostCapturedBinding: undefined };
    await saveRuns({ schemaVersion: 1, snapshots: [withoutCapture] });
    assert.equal(((await observe()).gateway as Record<string, unknown>).captureRecorded, false);
    assert.equal(((await observe()).gateway as Record<string, unknown>).captureJoin, 'unavailable');
    state.bindings[0]!.gatewayUsageRef = 'replacement-source';
    await saveState();
    const drifted = await observe();
    assert.equal(drifted.intent, 'unique');
    assert.equal(drifted.fundingCurrentness, 'changed');
    assert.deepEqual(drifted.gateway, { state: 'unavailable' });
    assert(!JSON.stringify(drifted).includes('PRIVATE_'));
  } finally {
    baseline.database.close();
    writer.close();
    await rm(directory, { recursive: true, force: true });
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
