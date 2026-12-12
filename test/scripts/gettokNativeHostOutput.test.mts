import assert from 'node:assert/strict';
import test from 'node:test';

import {
  expectHostOutput,
  hasHostRuntimeOutput,
} from '../../scripts/e2e/gettok-native/hostOutputProof.mts';
import { hostTeamSelectionKey } from '../../src/features/agent-backend/contracts/teamSelection.ts';
import { hostTeamRunId } from '../../src/features/agent-backend/contracts/teamRunSelection.ts';

import type { DesktopFixture } from '../../scripts/e2e/gettok-native/support.mts';
import type {
  BackendActivitySnapshot,
  BackendCommandReceipt,
  BackendOperationRequest,
  BackendRuntimeSnapshot,
} from '../../src/features/agent-backend/contracts/operations.ts';
import type { TeamAgentRuntimeSnapshot } from '../../src/shared/types/team.ts';

const handleId = 'original-handle';
const team = hostTeamSelectionKey(handleId);
const expected = {
  messageId: 'original-message',
  memberId: 'original-member',
  generation: 'original-generation',
  token: 'NATIVE_ORIGINAL_RESPONSE',
};
const receipt: BackendCommandReceipt = {
  commandId: expected.messageId,
  messageId: expected.messageId,
  operation: 'message.send',
  phase: 'completed',
  deliveryId: 'original-input',
  messageDelivery: {
    memberId: expected.memberId,
    generation: expected.generation,
    inputId: 'original-input',
  },
};
const runtime: BackendRuntimeSnapshot = {
  memberId: expected.memberId,
  generation: expected.generation,
  phase: 'ready',
  attached: true,
  nativeReady: true,
  custody: 'owned',
  sealed: false,
  interactions: [],
  inputs: [{ inputId: 'original-input', phase: 'terminal', terminal: 'succeeded' }],
};
const activity: BackendActivitySnapshot = {
  memberId: expected.memberId,
  cursor: 'original-cursor',
  retainedFrom: 0,
  hasMore: false,
  state: null,
  events: [
    {
      sequence: 1,
      eventId: 'native-output',
      inputId: 'original-input',
      data: {
        kind: 'text',
        messageRef: 'native-assistant',
        block: 0,
        phase: 'complete',
        text: expected.token,
      },
    },
  ],
  latest: { text: [], tools: [], usage: [], compaction: null, interactions: [] },
};
const initial: TeamAgentRuntimeSnapshot = {
  teamName: team,
  runId: hostTeamRunId(handleId, 'original-launch', 'original-roster'),
  updatedAt: '2026-12-09T00:00:00Z',
  members: {
    'team-lead': {
      memberName: 'team-lead',
      alive: true,
      restartable: true,
      providerId: 'opencode',
      runtimeGeneration: expected.generation,
      runtimeModel: 'owned-provider/owned-model',
      updatedAt: '2026-12-09T00:00:00Z',
    },
  },
};

function fixture(
  options: {
    pendingAttempts?: number;
    provider?: 'opencode' | 'anthropic';
    afterActivity?: (snapshot: TeamAgentRuntimeSnapshot) => void;
    changeReceipt?: boolean;
    changeRuntime?: boolean;
  } = {}
) {
  const evidence: { name: string; value: Record<string, unknown> }[] = [];
  let activityReads = 0,
    lookupReads = 0,
    runtimeReads = 0;
  const desktop = {
    page: {
      evaluate: async (
        _fn: unknown,
        input: { section: string; method: string; args: unknown[] }
      ) => {
        if (input.section === 'teams') {
          assert.equal(input.method, 'getTeamAgentRuntime');
          assert.deepEqual(input.args, [team]);
          const value = structuredClone(initial);
          value.members['team-lead']!.providerId = options.provider ?? 'opencode';
          if (activityReads > 0) options.afterActivity?.(value);
          // These are canonical Host snapshots: there is no native session/lane locator.
          assert(!Object.hasOwn(value.members['team-lead']!, 'runtimeSessionId'));
          assert(!Object.hasOwn(value.members['team-lead']!, 'laneId'));
          return value;
        }
        assert.equal(input.section, 'agentBackend', 'No legacy logs can prove Host output');
        assert.equal(input.method, 'invoke');
        const request = input.args[0] as BackendOperationRequest;
        assert.deepEqual(request.handle, { handleId });
        let value: unknown;
        if (request.operation === 'team.roster.read') {
          value = {
            members: [{ name: 'team-lead', memberId: expected.memberId }],
            removedMembers: [],
          };
        } else if (request.operation === 'command.lookup') {
          assert.equal(request.commandId, expected.messageId);
          lookupReads++;
          value = {
            ...structuredClone(receipt),
            ...(options.changeReceipt && lookupReads > 1 ? { phase: 'held' } : {}),
          };
        } else {
          assert.deepEqual(request.payload, {
            memberId: expected.memberId,
            expectedGeneration: expected.generation,
          });
          if (request.operation === 'runtime.read') {
            runtimeReads++;
            value = structuredClone(runtime);
            if (options.changeRuntime && runtimeReads > 1)
              Object.assign(value as object, {
                attached: false,
                custody: 'released',
                sealed: true,
              });
          } else {
            assert.equal(request.operation, 'runtime.activity.snapshot');
            activityReads++;
            value = structuredClone(activity);
            if (activityReads <= (options.pendingAttempts ?? 0))
              (value as BackendActivitySnapshot).events[0]!.inputId = 'earlier-input';
          }
        }
        return { ok: true, value };
      },
    },
    evidence: async (name: string, value: Record<string, unknown>) => {
      evidence.push({ name, value });
    },
  } as unknown as DesktopFixture;
  return { desktop, evidence, activityReads: () => activityReads };
}

for (const provider of ['opencode', 'anthropic'] as const) {
  await test(`Host output qualifies original ${provider} activity without legacy session or lane IDs`, async () => {
    const f = fixture({ provider, pendingAttempts: 1 });
    await expectHostOutput(f.desktop, team, 'team-lead', expected.token, expected.messageId);
    assert.equal(f.activityReads(), 2, 'An earlier input cannot satisfy this message');
    const final = f.evidence.at(-1)!.value;
    assert.equal(final.surface, 'host-runtime-activity');
    assert.equal(final.messageId, expected.messageId);
    assert.equal(final.memberId, expected.memberId);
    assert.equal(final.generation, expected.generation);
    assert.equal(final.inputId, 'original-input');
    assert.equal(final.terminal, 'succeeded');
    assert.equal(final.providerId, provider);
    assert.equal(final.observed, true);
  });
}

await test('Host output refuses a legacy team key and missing original message identity before reads', async () => {
  const f = fixture();
  await assert.rejects(
    expectHostOutput(f.desktop, 'legacy-team', 'team-lead', expected.token, expected.messageId),
    /Invalid Host team/
  );
  await assert.rejects(
    expectHostOutput(f.desktop, team, 'team-lead', expected.token, ''),
    /assert/iu
  );
  assert.equal(f.activityReads(), 0);
  assert.deepEqual(f.evidence, []);
});

for (const [name, mutate] of [
  [
    'run',
    (value: TeamAgentRuntimeSnapshot) => {
      value.runId = hostTeamRunId(handleId, 'successor', 'roster');
    },
  ],
  [
    'generation',
    (value: TeamAgentRuntimeSnapshot) => {
      value.members['team-lead']!.runtimeGeneration = 'successor';
    },
  ],
  [
    'provider',
    (value: TeamAgentRuntimeSnapshot) => {
      value.members['team-lead']!.providerId = 'anthropic';
    },
  ],
  [
    'model',
    (value: TeamAgentRuntimeSnapshot) => {
      value.members['team-lead']!.runtimeModel = 'other/model';
    },
  ],
  [
    'team',
    (value: TeamAgentRuntimeSnapshot) => {
      value.teamName = hostTeamSelectionKey('foreign-handle');
    },
  ],
] as const) {
  await test(`Host output refuses changed ${name} after an exact native response was read`, async () => {
    const f = fixture({ afterActivity: mutate });
    await assert.rejects(
      expectHostOutput(f.desktop, team, 'team-lead', expected.token, expected.messageId)
    );
    assert.equal(f.activityReads(), 1);
    assert(!f.evidence.some((entry) => entry.value.observed === true));
    assert.equal(f.evidence.at(-1)!.value.stage, 'failed');
  });
}

for (const boundary of ['receipt', 'runtime'] as const) {
  await test(`Host output rereads original ${boundary} after activity before accepting success`, async () => {
    const f = fixture({
      changeReceipt: boundary === 'receipt',
      changeRuntime: boundary === 'runtime',
    });
    await assert.rejects(
      expectHostOutput(f.desktop, team, 'team-lead', expected.token, expected.messageId)
    );
    assert.equal(f.activityReads(), 1);
    assert(!f.evidence.some((entry) => entry.value.observed === true));
  });
}

await test('Host output requires a unique terminal native input, complete text and retained activity', () => {
  assert.equal(hasHostRuntimeOutput(expected, receipt, runtime, activity), true);
  for (const changed of [
    { ...runtime, inputs: [] },
    {
      ...runtime,
      inputs: [{ inputId: 'earlier-input', phase: 'terminal', terminal: 'succeeded' as const }],
    },
    {
      ...runtime,
      inputs: [{ inputId: 'original-input', phase: 'consumed', terminal: 'succeeded' as const }],
    },
    { ...runtime, inputs: [{ inputId: 'original-input', phase: 'consumed' }] },
  ])
    assert.equal(hasHostRuntimeOutput(expected, receipt, changed, activity), false);
  assert.throws(() =>
    hasHostRuntimeOutput(
      expected,
      receipt,
      { ...runtime, inputs: [...runtime.inputs, ...runtime.inputs] },
      activity
    )
  );
  for (const changed of [
    { ...activity, gap: { reason: 'retention' as const } },
    { ...activity, events: [] },
    { ...activity, events: [{ ...activity.events[0]!, inputId: 'earlier-input' }] },
    {
      ...activity,
      events: [
        {
          ...activity.events[0]!,
          data: {
            kind: 'text' as const,
            messageRef: 'native-assistant',
            block: 0,
            phase: 'snapshot' as const,
            text: expected.token,
          },
        },
      ],
    },
    {
      ...activity,
      events: [
        {
          ...activity.events[0]!,
          data: {
            kind: 'thinking' as const,
            messageRef: 'native-assistant',
            block: 0,
            phase: 'complete' as const,
            text: expected.token,
          },
        },
      ],
    },
    {
      ...activity,
      events: [
        {
          ...activity.events[0]!,
          data: {
            kind: 'text' as const,
            messageRef: 'native-assistant',
            block: 0,
            phase: 'complete' as const,
            text: `Quoted ${expected.token}`,
          },
        },
      ],
    },
  ])
    assert.equal(hasHostRuntimeOutput(expected, receipt, runtime, changed), false);
});

await test('Host output rejects mismatched original command, delivery, custody and failed input', () => {
  for (const changed of [
    { ...receipt, commandId: 'foreign-message' },
    { ...receipt, messageId: 'foreign-message' },
    { ...receipt, phase: 'held' as const },
    { ...receipt, phase: 'rejected' as const },
    { ...receipt, deliveryId: 'foreign-input' },
    { ...receipt, messageDelivery: { ...receipt.messageDelivery!, memberId: 'foreign-member' } },
    { ...receipt, messageDelivery: { ...receipt.messageDelivery!, generation: 'successor' } },
    {
      ...receipt,
      deliveryId: undefined,
      messageDelivery: { ...receipt.messageDelivery!, inputId: undefined },
    },
  ])
    assert.throws(() =>
      hasHostRuntimeOutput(expected, changed as BackendCommandReceipt, runtime, activity)
    );
  for (const changed of [
    { ...runtime, memberId: 'foreign-member' },
    { ...runtime, generation: 'successor' },
    { ...runtime, attached: false },
    { ...runtime, nativeReady: false },
    { ...runtime, custody: 'unknown' as const },
    { ...runtime, sealed: true },
    {
      ...runtime,
      inputs: [{ inputId: 'original-input', phase: 'terminal', terminal: 'failed' as const }],
    },
    {
      ...runtime,
      inputs: [{ inputId: 'original-input', phase: 'terminal', terminal: 'cancelled' as const }],
    },
  ])
    assert.throws(() => hasHostRuntimeOutput(expected, receipt, changed, activity));
});
