import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';

import {
  expectHostOutput,
  hasHostRuntimeOutput,
} from '../../scripts/e2e/gettok-native/hostOutputProof.mts';
import { hostTeamSelectionKey } from '../../src/features/agent-backend/contracts/teamSelection.ts';
import { hostTeamRunId } from '../../src/features/agent-backend/contracts/teamRunSelection.ts';

import {
  HOST_RUNTIME_POLL_PAUSE_MS,
  POLL_TIMEOUT_MS,
  type DesktopFixture,
} from '../../scripts/e2e/gettok-native/support.mts';
import type {
  BackendActivitySnapshot,
  BackendCommandReceipt,
  BackendOperationRequest,
  BackendRuntimeSnapshot,
} from '../../src/features/agent-backend/contracts/operations.ts';
import type { TeamAgentRuntimeSnapshot } from '../../src/shared/types/team.ts';
import type { HostRuntimeReadTimingObserver } from '../../scripts/e2e/gettok-native/runtimeReadDiagnostics.mts';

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

interface FixtureOptions {
  beforeSnapshot?: (snapshot: number) => void | Promise<void>;
  beforeRuntimeRead?: () => void;
  beforeLookup?: (lookup: number) => void | Promise<void>;
  pendingAttempts?: number;
  pendingInputReads?: number;
  provider?: 'opencode' | 'anthropic';
  beforeEvidence?: (snapshot: TeamAgentRuntimeSnapshot) => void;
  afterActivity?: (snapshot: TeamAgentRuntimeSnapshot) => void;
  changeReceipt?: boolean;
  changeRuntime?: boolean;
  notReadyReads?: number;
  missingReceipts?: number;
  undeliveredReceipts?: number;
}

/** The receipt for the given lookup: missing, then admitted without a delivery, then delivered. */
function lookupReceipt(options: FixtureOptions, lookup: number): unknown {
  const missing = options.missingReceipts ?? 0;
  if (lookup <= missing) return null;
  if (lookup <= missing + (options.undeliveredReceipts ?? 0))
    return {
      commandId: receipt.commandId,
      messageId: receipt.messageId,
      operation: receipt.operation,
      phase: 'applying',
    };
  return {
    ...structuredClone(receipt),
    ...(options.changeReceipt && lookup > 1 ? { phase: 'held' } : {}),
  };
}

/** A runtime change seen after the receipt but before evidence, or after the activity read. */
function runtimeChange(options: FixtureOptions, lookups: number, activities: number) {
  if (activities > 0) return options.afterActivity;
  return lookups > 0 ? options.beforeEvidence : undefined;
}

function runtimeValue(options: FixtureOptions, reads: number): BackendRuntimeSnapshot {
  const value = structuredClone(runtime);
  if (reads <= (options.pendingInputReads ?? 0))
    value.inputs = [{ inputId: 'original-input', phase: 'consumed' }];
  if (reads <= (options.notReadyReads ?? 0))
    Object.assign(value, { nativeReady: false, diagnostic: 'readiness-unavailable' });
  if (options.changeRuntime && reads > 2)
    Object.assign(value, { attached: false, custody: 'released', sealed: true });
  return value;
}

function fixture(options: FixtureOptions = {}) {
  const evidence: { name: string; value: Record<string, unknown> }[] = [];
  const reads: { read: string; at: number }[] = [];
  let activityReads = 0,
    lookupReads = 0,
    runtimeReads = 0,
    snapshotReads = 0;
  const desktop = {
    page: {
      evaluate: async (
        _fn: unknown,
        input: { section: string; method: string; args: unknown[] }
      ) => {
        if (input.section === 'teams') {
          assert.equal(input.method, 'getTeamAgentRuntime');
          assert.deepEqual(input.args, [team]);
          reads.push({ read: 'snapshot', at: Date.now() });
          await options.beforeSnapshot?.(++snapshotReads);
          const value = structuredClone(initial);
          value.members['team-lead'].providerId = options.provider ?? 'opencode';
          runtimeChange(options, lookupReads, activityReads)?.(value);
          // These are canonical Host snapshots: there is no native session/lane locator.
          assert(!Object.hasOwn(value.members['team-lead'], 'runtimeSessionId'));
          assert(!Object.hasOwn(value.members['team-lead'], 'laneId'));
          return value;
        }
        assert.equal(input.section, 'agentBackend', 'No legacy logs can prove Host output');
        assert.equal(input.method, 'invoke');
        const request = input.args[0] as BackendOperationRequest;
        assert.deepEqual(request.handle, { handleId });
        reads.push({ read: request.operation, at: Date.now() });
        let value: unknown;
        if (request.operation === 'team.roster.read') {
          value = {
            members: [{ name: 'team-lead', memberId: expected.memberId }],
            removedMembers: [],
          };
        } else if (request.operation === 'command.lookup') {
          assert.equal(request.commandId, expected.messageId);
          await options.beforeLookup?.(lookupReads + 1);
          value = lookupReceipt(options, ++lookupReads);
        } else {
          assert.deepEqual(request.payload, {
            memberId: expected.memberId,
            expectedGeneration: expected.generation,
          });
          if (request.operation === 'runtime.read') {
            runtimeReads++;
            options.beforeRuntimeRead?.();
            value = runtimeValue(options, runtimeReads);
          } else {
            assert.equal(request.operation, 'runtime.activity.snapshot');
            activityReads++;
            value = structuredClone(activity);
            if (activityReads <= (options.pendingAttempts ?? 0))
              (value as BackendActivitySnapshot).events[0].inputId = 'earlier-input';
          }
        }
        return { ok: true, value };
      },
    },
    evidence: (name: string, value: Record<string, unknown>) => {
      evidence.push({ name, value });
      return Promise.resolve();
    },
  } as unknown as DesktopFixture;
  return {
    desktop,
    evidence,
    reads: () => reads,
    activityReads: () => activityReads,
    runtimeReads: () => runtimeReads,
  };
}

/** Opaque browser handles exercise observer lifetime without creating another backend request. */
function observationHandles(
  f: ReturnType<typeof fixture>,
  beforeInstall?: (attempt: number) => void | Promise<void>,
  failCleanup = false,
  beforeStop?: (attempt: number) => void | Promise<void>
) {
  let attempts = 0, stopped = 0, released = 0, backendCalls = 0;
  const backend = {
    getConnections: () => { backendCalls++; return Promise.resolve(null); },
    invoke: () => { backendCalls++; return Promise.resolve(null); },
  };
  const original = { ...backend };
  Object.assign(f.desktop.page, {
    evaluateHandle: async () => {
      attempts++;
      await beforeInstall?.(attempts);
      return {
        evaluateHandle: async (
          install: (source: unknown) => HostRuntimeReadTimingObserver | Promise<HostRuntimeReadTimingObserver>
        ) => {
          const observer = await install(backend);
          return {
            evaluate: async <T,>(read: (value: HostRuntimeReadTimingObserver) => T) => {
              stopped++;
              await beforeStop?.(stopped);
              const value = await read(observer);
              if (failCleanup) throw new Error('TEST private diagnostic cleanup failure');
              return value;
            },
            dispose: () => {
              released++;
              if (failCleanup) throw new Error('TEST private handle disposal failure');
              return Promise.resolve();
            },
          };
        },
        dispose: () => { released++; return Promise.resolve(); },
      };
    },
  });
  return { backend, original, counts: () => ({ attempts, stopped, released, backendCalls }) };
}
// The targeted terminal candidate is not proof; the full original bracket still owns acceptance.
const provedAttempt = [
  'command.lookup',
  'runtime.read',
  'snapshot',
  'runtime.read',
  'runtime.activity.snapshot',
  'command.lookup',
  'runtime.read',
  'snapshot',
];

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
    assert.equal(final.diagnosticOnly, true);
    assert.equal(final.qualification, 'requires-passed-journey');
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

await test('Host output reads only the receipt until the original delivery is recorded', async () => {
  const f = fixture({ missingReceipts: 1, undeliveredReceipts: 1 });
  await expectHostOutput(f.desktop, team, 'team-lead', expected.token, expected.messageId);
  assert.deepEqual(
    f.reads().map((entry) => entry.read),
    ['snapshot', 'team.roster.read', 'command.lookup', 'command.lookup', ...provedAttempt],
    'An attempt without a delivered receipt must not read a runtime snapshot'
  );
  const [first, second] = f.reads().filter((entry) => entry.read === 'command.lookup');
  // The runtime proof keeps its raised Host pause floor while the receipt is pending.
  assert(second.at - first.at >= HOST_RUNTIME_POLL_PAUSE_MS - 20);
  assert.equal(f.evidence.at(-1)!.value.observed, true);
});

await test('Host output keeps the accepted evidence inside the original whole-run snapshot bracket', async () => {
  const f = fixture();
  await expectHostOutput(f.desktop, team, 'team-lead', expected.token, expected.messageId);
  assert.deepEqual(
    f.reads().map((entry) => entry.read),
    ['snapshot', 'team.roster.read', ...provedAttempt]
  );
});

for (const [index, phase] of ['initial-snapshot', 'opening-snapshot', 'closing-snapshot'].entries()) {
  await test(`Host output retains the exact failed ${phase} without replacing its error`, async () => {
    const original = new Error('TEST private original read failure');
    const f = fixture({ beforeSnapshot: (snapshot) => {
      if (snapshot === index + 1) throw original;
    } });
    await assert.rejects(
      expectHostOutput(f.desktop, team, 'team-lead', expected.token, expected.messageId),
      (error: unknown) => error === original
    );
    const diagnostic = f.evidence.find((row) => row.name === 'runtime-snapshot-failed-team-lead.json');
    assert.equal(diagnostic?.value.phase, phase);
    assert.equal(diagnostic?.value.diagnosticOnly, true);
    assert.equal(diagnostic?.value.observation, null, 'A missing browser observer is never fabricated');
    assert.equal(diagnostic?.value.scope, 'backend-calls-during-snapshot-including-ui');
    assert(!JSON.stringify(f.evidence).includes(original.message));
    assert(!f.evidence.some((row) => row.value.observed === true));
    if (index > 0) assert.equal(f.evidence.at(-1)?.value.proofPhase, phase);
  });
}

await test('Host output opens and releases passive observation separately for all three snapshots', async () => {
  const f = fixture();
  const observed = observationHandles(f);
  await expectHostOutput(f.desktop, team, 'team-lead', expected.token, expected.messageId);
  assert.deepEqual(observed.counts(), { attempts: 3, stopped: 3, released: 6, backendCalls: 0 });
  assert.equal(observed.backend.invoke, observed.original.invoke);
  assert.equal(observed.backend.getConnections, observed.original.getConnections);
  assert.deepEqual(f.reads().map((row) => row.read), ['snapshot', 'team.roster.read', ...provedAttempt]);
});

await test('unavailable passive setup cannot replace a successful original output proof', async () => {
  const f = fixture();
  observationHandles(f, () => { throw new Error('TEST private observer installation failure'); });
  await expectHostOutput(f.desktop, team, 'team-lead', expected.token, expected.messageId);
  assert.equal(f.evidence.at(-1)?.value.observed, true);
  assert.deepEqual(f.reads().map((row) => row.read), ['snapshot', 'team.roster.read', ...provedAttempt]);
  assert(!JSON.stringify(f.evidence).includes('private observer'));
});

await test('passive cleanup failures cannot replace the original snapshot refusal', async () => {
  const original = new Error('TEST original snapshot refusal');
  const f = fixture({ beforeSnapshot: (snapshot) => { if (snapshot === 2) throw original; } });
  const observed = observationHandles(f, undefined, true);
  await assert.rejects(
    expectHostOutput(f.desktop, team, 'team-lead', expected.token, expected.messageId),
    (error: unknown) => error === original
  );
  assert.equal(observed.backend.invoke, observed.original.invoke);
  assert.equal(observed.backend.getConnections, observed.original.getConnections);
  assert.equal(f.evidence.at(-1)?.value.proofPhase, 'opening-snapshot');
  assert(!JSON.stringify(f.evidence).includes('private diagnostic'));
  assert(!JSON.stringify(f.evidence).includes('private handle'));
});

for (const [phase, snapshotIndex, runtimeIndex, delayed] of [
  ['opening-snapshot', 2, 1, 'stop'],
  ['closing-snapshot', 3, 3, 'evidence'],
] as const) {
  await test(`an original ${phase} refusal survives ${delayed} crossing the parent deadline`, async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
    const original = new Error('TEST private original Host refusal before deadline');
    let runtimeReads = 0;
    const f = fixture({
      beforeRuntimeRead: () => {
        if (++runtimeReads === runtimeIndex) t.mock.timers.tick(POLL_TIMEOUT_MS - 1000);
      },
      beforeSnapshot: (snapshot) => { if (snapshot === snapshotIndex) throw original; },
    });
    const entered = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const observed = observationHandles(f, undefined, false, async (stop) => {
      if (delayed === 'stop' && stop === snapshotIndex) {
        entered.resolve();
        await gate.promise;
      }
    });
    const persist = f.desktop.evidence;
    f.desktop.evidence = async (name, value, deadline, signal, elapsedDeadline) => {
      if (delayed === 'evidence' && name === 'runtime-snapshot-failed-team-lead.json') {
        entered.resolve();
        await gate.promise;
      }
      return persist(name, value, deadline, signal, elapsedDeadline);
    };
    const pending = expectHostOutput(f.desktop, team, 'team-lead', expected.token, expected.messageId)
      .then(() => ({ error: undefined }), (error: unknown) => ({ error }));
    try {
      await Promise.race([
        entered.promise,
        pending.then(() => assert.fail('The failed-snapshot diagnostic did not start')),
      ]);
      // Let the original rejection reach poll before its deadline; only diagnostics remain pending.
      await flush();
      const readsBeforeExpiry = [...f.reads()];
      t.mock.timers.tick(1000);
      await flush();
      gate.resolve();
      const outcome = await pending;
      await flush();
      assert.equal(outcome.error, original);
      assert.deepEqual(f.reads(), readsBeforeExpiry, 'Diagnostics cannot dispatch another proof read');
      assert.equal(f.evidence.at(-1)?.value.stage, 'failed');
      assert.equal(f.evidence.at(-1)?.value.proofPhase, phase);
      assert.equal(f.evidence.find(row => row.name === 'runtime-snapshot-failed-team-lead.json')?.value.phase, phase);
      assert.equal(observed.backend.invoke, observed.original.invoke);
      assert.equal(observed.backend.getConnections, observed.original.getConnections);
      assert.equal(observed.counts().backendCalls, 0);
      assert(!f.evidence.some(row => row.value.observed === true));
      assert(!JSON.stringify(f.evidence).includes(original.message));
    } finally {
      gate.resolve();
      await pending;
    }
  });
}

await test('a Host refusal arriving after the parent timeout cannot replace it or start another proof read', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const late = new Error('TEST private late Host refusal');
  const entered = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  let advanced = false;
  const f = fixture({
    beforeRuntimeRead: () => {
      if (!advanced) { advanced = true; t.mock.timers.tick(POLL_TIMEOUT_MS - 1000); }
    },
    beforeSnapshot: async (snapshot) => {
      if (snapshot === 2) { entered.resolve(); await gate.promise; throw late; }
    },
  });
  const observed = observationHandles(f);
  const pending = expectHostOutput(f.desktop, team, 'team-lead', expected.token, expected.messageId)
    .then(() => ({ error: undefined }), (error: unknown) => ({ error }));
  try {
    await Promise.race([
      entered.promise,
      pending.then(() => assert.fail('The opening Host read did not start')),
    ]);
    await flush();
    t.mock.timers.tick(1000);
    const outcome = await pending;
    assert.match(String(outcome.error), /Timed out: actual team-lead Host response fidelity/);
    assert.notEqual(outcome.error, late);
    const readsAtTimeout = [...f.reads()];
    const failure = f.evidence.find(row => row.name === 'runtime-output-witness-team-lead.json' && row.value.stage === 'failed');
    assert(failure);
    const retainedFailure = structuredClone(failure.value);
    gate.resolve();
    await flush();
    assert.deepEqual(f.reads(), readsAtTimeout);
    assert.deepEqual(failure.value, retainedFailure, 'A late read cannot rewrite the selected failure');
    assert.equal(observed.backend.invoke, observed.original.invoke);
    assert.equal(observed.backend.getConnections, observed.original.getConnections);
    assert(!f.evidence.some(row => row.value.observed === true));
    assert(!JSON.stringify(f.evidence).includes(late.message));
  } finally {
    gate.resolve();
    await pending;
  }
});

await test('a diagnostic installation finishing after the proof deadline cannot start a new snapshot', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  let advanced = false;
  const f = fixture({ beforeRuntimeRead: () => {
    if (!advanced) {
      advanced = true;
      t.mock.timers.tick(POLL_TIMEOUT_MS - 10);
    }
  } });
  const entered = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const observed = observationHandles(f, async (attempt) => {
    if (attempt === 2) { entered.resolve(); await gate.promise; }
  });
  const pending = expectHostOutput(f.desktop, team, 'team-lead', expected.token, expected.messageId)
    .then(() => ({ error: undefined }), (error: unknown) => ({ error }));
  try {
    await Promise.race([
      entered.promise,
      pending.then(() => assert.fail('The proof finished before opening snapshot observation')),
    ]);
    t.mock.timers.tick(10);
    const outcome = await pending;
    assert.match(String(outcome.error), /Timed out/);
    gate.resolve();
    await flush();
    assert.deepEqual(f.reads().map((row) => row.read), [
      'snapshot', 'team.roster.read', 'command.lookup', 'runtime.read',
    ]);
    assert.equal(observed.counts().backendCalls, 0);
    assert.equal(observed.counts().stopped, 2);
    assert.equal(observed.backend.invoke, observed.original.invoke);
    assert.equal(observed.backend.getConnections, observed.original.getConnections);
    assert(!f.evidence.some((row) => row.value.observed === true));
  } finally { gate.resolve(); }
});

const runtimeChanges = [
  [
    'run',
    (value: TeamAgentRuntimeSnapshot) => {
      value.runId = hostTeamRunId(handleId, 'successor', 'roster');
    },
  ],
  [
    'generation',
    (value: TeamAgentRuntimeSnapshot) => {
      value.members['team-lead'].runtimeGeneration = 'successor';
    },
  ],
  [
    'provider',
    (value: TeamAgentRuntimeSnapshot) => {
      value.members['team-lead'].providerId = 'anthropic';
    },
  ],
  [
    'model',
    (value: TeamAgentRuntimeSnapshot) => {
      value.members['team-lead'].runtimeModel = 'other/model';
    },
  ],
  [
    'team',
    (value: TeamAgentRuntimeSnapshot) => {
      value.teamName = hostTeamSelectionKey('foreign-handle');
    },
  ],
] as const;

for (const [name, mutate] of runtimeChanges) {
  await test(`Host output refuses changed ${name} between the receipt and its evidence`, async () => {
    const f = fixture({ beforeEvidence: mutate });
    await assert.rejects(
      expectHostOutput(f.desktop, team, 'team-lead', expected.token, expected.messageId)
    );
    assert.equal(f.runtimeReads(), 1, 'Only the preliminary member read may precede the opening refusal');
    assert.equal(f.activityReads(), 0);
    assert.equal(f.evidence.at(-1)!.value.stage, 'failed');
  });
}

for (const [name, mutate] of runtimeChanges) {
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

await test('Host output reads again while the attached original is not natively ready yet', async () => {
  // Both preliminary member reads report the attached, owned original as not ready.
  const f = fixture({ notReadyReads: 2 });
  await expectHostOutput(f.desktop, team, 'team-lead', expected.token, expected.messageId);
  assert.equal(f.activityReads(), 1, 'The settling attempts must not read activity');
  assert.equal(f.runtimeReads(), 5);
  assert.equal(f.evidence.at(-1)!.value.observed, true);
});

await test('Host output waits for the exact terminal input without competing full team reads', async () => {
  const f = fixture({ pendingInputReads: 2 });
  await expectHostOutput(f.desktop, team, 'team-lead', expected.token, expected.messageId);
  assert.deepEqual(f.reads().map((entry) => entry.read), [
    'snapshot', 'team.roster.read',
    'command.lookup', 'runtime.read',
    'command.lookup', 'runtime.read',
    ...provedAttempt,
  ]);
  assert.equal(f.activityReads(), 1);
  assert.equal(f.evidence.at(-1)!.value.observed, true);
});

await test('Host output records its attempts and the last original runtime state when it fails', async () => {
  const f = fixture({ changeRuntime: true });
  await assert.rejects(
    expectHostOutput(f.desktop, team, 'team-lead', expected.token, expected.messageId)
  );
  const failed = f.evidence.at(-1)!.value;
  assert.equal(failed.stage, 'failed');
  assert.equal(failed.attempts, 1);
  assert.deepEqual(failed.lastRuntime, {
    attached: false,
    nativeReady: true,
    custody: 'released',
    sealed: true,
  });
});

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
    { ...activity, events: [{ ...activity.events[0], inputId: 'earlier-input' }] },
    {
      ...activity,
      events: [
        {
          ...activity.events[0],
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
          ...activity.events[0],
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
          ...activity.events[0],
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
    { ...runtime, attached: false, nativeReady: false },
    { ...runtime, nativeReady: false, custody: 'unknown' as const },
    { ...runtime, nativeReady: false, sealed: true },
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
  // Only the attached, owned and unsealed original may still be settling its native readiness.
  assert.equal(
    hasHostRuntimeOutput(expected, receipt, { ...runtime, nativeReady: false }, activity),
    false
  );
});

await test('a late preliminary runtime response cannot start another full-run bracket or write activity', async (t) => {
  let clock = 1000;
  t.mock.method(Date, 'now', () => clock);
  const f = fixture({ beforeRuntimeRead: () => { clock += POLL_TIMEOUT_MS; } });
  await assert.rejects(
    expectHostOutput(f.desktop, team, 'team-lead', expected.token, expected.messageId),
    /Timed out/
  );
  assert.deepEqual(f.reads().map((entry) => entry.read), ['snapshot', 'team.roster.read', 'command.lookup', 'runtime.read']);
  assert.equal(f.activityReads(), 0);
  assert.equal(f.evidence.filter((entry) => entry.value.stage === 'activity').length, 0);
  assert.equal(f.evidence.at(-1)?.value.stage, 'failed');
});

await test('an in-flight activity witness cannot outlive the proof or replace failure evidence', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const f = fixture();
  const entered = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const written = new Map<string, unknown>();
  const started: string[] = [];
  let activitySignal: AbortSignal | undefined;
  let activityName: string | undefined;
  let settled = false;
  f.desktop.evidence = async (name, value, _deadline, signal) => {
    started.push(name);
    if ((value as { stage?: string }).stage === 'activity') {
      activitySignal = signal;
      activityName = name;
      entered.resolve();
      // Model a rename that was submitted before expiry and may still finish.
      await gate.promise;
    }
    written.set(name, value);
  };
  const pending = expectHostOutput(f.desktop, team, 'team-lead', expected.token, expected.messageId)
    .then(() => ({ error: undefined }), (error: unknown) => ({ error }))
    .then(outcome => { settled = true; return outcome; });
  try {
    await Promise.race([
      entered.promise,
      pending.then(() => assert.fail('The proof settled before its activity write started')),
    ]);
    t.mock.timers.tick(POLL_TIMEOUT_MS);
    await flush();
    assert.equal(settled, true, 'The original deadline releases the proof caller');
    assert.match(String((await pending).error), /Timed out/);
    assert.equal(activitySignal?.aborted, true);
    assert(activityName);
    const failureName = 'runtime-output-witness-team-lead.json';
    assert.notEqual(activityName, failureName);
    assert.equal((written.get(failureName) as { stage: string }).stage, 'failed');
    gate.resolve();
    await flush();
    assert.equal((written.get(activityName) as { stage: string }).stage, 'activity');
    assert.equal((written.get(failureName) as { stage: string }).stage, 'failed');
    assert(!started.some(name => name.startsWith('runtime-response-')));
  } finally {
    gate.resolve();
    await pending;
  }
});

await test('an activity write that settles after the wall-clock deadline cannot start response publication', async (t) => {
  let clock = 1000;
  t.mock.method(Date, 'now', () => clock);
  const f = fixture();
  const persist = f.desktop.evidence;
  f.desktop.evidence = async (name, value, deadline, signal, elapsedDeadline) => {
    if ((value as { stage?: string }).stage === 'activity') clock += POLL_TIMEOUT_MS;
    return persist(name, value, deadline, signal, elapsedDeadline);
  };
  await assert.rejects(
    expectHostOutput(f.desktop, team, 'team-lead', expected.token, expected.messageId),
    /Timed out/
  );
  assert(!f.evidence.some(entry => entry.name.startsWith('runtime-response-')));
  assert.equal(f.evidence.at(-1)?.value.stage, 'failed');
});

await test('Host output bounds a pending retry by the earlier monotonic deadline', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  let elapsed = 0;
  t.mock.method(performance, 'now', () => elapsed);
  const entered = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const f = fixture({
    missingReceipts: 1,
    beforeLookup: async lookup => {
      if (lookup !== 2) return;
      entered.resolve();
      await gate.promise;
    },
  });
  let settled = false;
  const pending = assert.rejects(
    expectHostOutput(f.desktop, team, 'team-lead', expected.token, expected.messageId),
    /Timed out/
  ).then(() => { settled = true; });
  try {
    await flush();
    elapsed = POLL_TIMEOUT_MS - 1000;
    // The wall clock still has almost five minutes left; the elapsed clock has one second.
    t.mock.timers.tick(HOST_RUNTIME_POLL_PAUSE_MS);
    await Promise.race([
      entered.promise,
      pending.then(() => assert.fail('The second lookup did not start')),
    ]);
    t.mock.timers.tick(999);
    await flush();
    assert.equal(settled, false);
    elapsed = POLL_TIMEOUT_MS;
    t.mock.timers.tick(1);
    await flush();
    assert.equal(settled, true);
    assert.equal(f.runtimeReads(), 0);
    gate.resolve();
    await flush();
    assert.equal(f.runtimeReads(), 0);
    assert(!f.evidence.some(entry => entry.value.observed === true));
  } finally {
    gate.resolve();
    await pending;
  }
});

await test('a late response rename retains only an observation, never a qualified success', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const f = fixture();
  const entered = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const written = new Map<string, unknown>();
  let responseName: string | undefined;
  let settled = false;
  f.desktop.evidence = async (name, value) => {
    if (name.startsWith('runtime-response-')) {
      responseName = name;
      entered.resolve();
      await gate.promise;
    }
    written.set(name, value);
  };
  const pending = assert.rejects(
    expectHostOutput(f.desktop, team, 'team-lead', expected.token, expected.messageId),
    /Timed out/
  ).then(() => { settled = true; });
  try {
    await Promise.race([
      entered.promise,
      pending.then(() => assert.fail('The response write did not start')),
    ]);
    t.mock.timers.tick(POLL_TIMEOUT_MS);
    await flush();
    assert.equal(settled, true);
    gate.resolve();
    await flush();
    assert.equal(responseName, 'runtime-response-observation-team-lead-' + expected.token + '.json');
    const observation = written.get(responseName) as { diagnosticOnly: boolean; qualification: string };
    assert.equal(observation.diagnosticOnly, true);
    assert.equal(observation.qualification, 'requires-passed-journey');
    assert(!written.has('runtime-response-team-lead-' + expected.token + '.json'));
    assert(!written.has('passed.json'));
    assert.equal((written.get('runtime-output-witness-team-lead.json') as { stage: string }).stage, 'failed');
  } finally {
    gate.resolve();
    await pending;
  }
});
