/** TEST finite cold checkpoint Resume followed by one independent fresh source-B Launch. */
import assert from 'node:assert/strict';
import { lstatSync, readFileSync } from 'node:fs';

import type { RuntimeSourceSummary } from '@agent-teams/legacy-agent-host/runtime-sources';
import type { Job } from './nativeEmulatedSourceScenario';

type Row = Record<string, unknown>;
interface ColdLaunch {
  launchId: string;
  generation: string;
  job: Job;
  entry: Row;
  captureDigest: string;
}
interface ColdJourney {
  cold: {
    rpc(team: number, method: string, commandId: string, payload: unknown): Promise<Row>;
    jobs: Job[];
    sources: { current(): Promise<RuntimeSourceSummary> };
  };
  teamA: Pick<ColdLaunch, 'launchId' | 'generation' | 'entry'>;
  sourceA: RuntimeSourceSummary;
  sourceB: RuntimeSourceSummary;
  teamId: string;
  checkpoint: Row;
  stoppedCheckpoint: Row;
  beforeColdInputs: Row[];
  inputA: string;
  entries(): Row[];
  effects(): Row[];
  inputs(): Row[];
  jobEntry(job: Job, event: 'peer'): Row;
  assertSourceJobs(
    jobs: Job[],
    source: RuntimeSourceSummary,
    image: 'A' | 'B',
    kind: 'management' | 'runtime',
    teamId?: string
  ): void;
  boot(commandId: string, generation: string): Promise<string>;
  launchFresh(): Promise<ColdLaunch>;
  stage(value: string): void;
  evidence: Row;
}

/** Epoch creation, physical ownership and final cleanup stay with the original scenario. */
export async function nativeEmulatedSourceCold({
  cold,
  teamA,
  sourceA,
  sourceB,
  teamId,
  checkpoint,
  stoppedCheckpoint,
  beforeColdInputs,
  inputA,
  entries,
  effects,
  inputs,
  jobEntry,
  assertSourceJobs,
  boot,
  launchFresh,
  stage,
  evidence,
}: ColdJourney): Promise<void> {
  evidence.stoppedCheckpoint = stoppedCheckpoint;
  stage('cold-Claude-restore-A');
  const restoreInput = {
    memberId: 'alice-id',
    reference: checkpoint.reference,
    expectedGeneration: teamA.generation,
  };
  const restored = await cold.rpc(0, 'runtime.restore', 'TEST-restore-A', restoreInput);
  assert.equal(cold.jobs.length, 1);
  evidence.restoredJobCount = cold.jobs.length;
  assert.equal(restored.nativeReady, true);
  const generation = restored.generation;
  assert.ok(typeof generation === 'string');
  assert.notEqual(generation, teamA.generation);
  assertSourceJobs(cold.jobs, sourceA, 'A', 'runtime', teamId);
  const original = effects().find(
    (value) => value.event === 'initialized' && value.pid === teamA.entry.pid
  );
  assert.ok(original);
  const restoredJob = cold.jobs.filter((job) => !job.released);
  assert.equal(restoredJob.length, 1);
  const restoredEntry = jobEntry(restoredJob[0]!, 'peer');
  const initialized = effects().filter(
    (value) => value.event === 'initialized' && value.pid === restoredEntry.pid
  );
  assert.equal(initialized.length, 1);
  assert.equal(initialized[0]!.restored, true);
  assert.equal(initialized[0]!.sessionId, original.sessionId);
  assert.deepEqual(inputs(), beforeColdInputs);
  const warmInputs = beforeColdInputs.filter(
    (value) => value.pid === teamA.entry.pid && value.marker === 'TEST_UI_BOOT'
  );
  assert.equal(warmInputs.length, 1);
  const warmNativeInputId = warmInputs[0]!.inputId;
  assert.ok(typeof warmNativeInputId === 'string' && warmNativeInputId.length > 0);
  const started = effects().filter(
    (value) =>
      value.event === 'started' &&
      value.pid === restoredEntry.pid &&
      value.sessionId === initialized[0]!.sessionId &&
      value.restored === true
  );
  assert.equal(started.length, 1);
  const resumedHistory = started[0]!.resumedHistory;
  assert.ok(
    resumedHistory !== null && typeof resumedHistory === 'object' && !Array.isArray(resumedHistory)
  );
  const history = resumedHistory as Row;
  assert.equal(history.bootRetained, true);
  assert.ok(Array.isArray(history.userIds));
  const originalInputRetained = history.userIds.includes(warmNativeInputId);
  assert.equal(originalInputRetained, true);
  evidence.retainedNativeHistory = {
    warmNativeInputId,
    restoredPid: restoredEntry.pid,
    sessionId: initialized[0]!.sessionId,
    restored: started[0]!.restored,
    bootRetained: history.bootRetained,
    originalInputRetained,
  };
  const restoredJobs = cold.jobs.length,
    restoredEntries = entries();
  assert.deepEqual(await cold.sources.current(), sourceB);
  assert.deepEqual(await cold.rpc(0, 'runtime.restore', 'TEST-restore-A', restoreInput), restored);
  assert.equal(cold.jobs.length, restoredJobs);
  assert.deepEqual(entries(), restoredEntries);
  assert.deepEqual(inputs(), beforeColdInputs);
  const restoredInput = await boot('TEST-restored-A-new-input', generation);
  assert.equal(inputs().length, beforeColdInputs.length + 1);
  const stopped = await cold.rpc(0, 'runtime.stop', 'TEST-stop-restored-A', {
    memberId: 'alice-id',
    expectedGeneration: generation,
  });
  assert.equal(stopped.phase, 'closed');
  assert.equal(stopped.custody, 'released');
  Object.assign(evidence, {
    sdkPeerCheckpointRestored: true,
    originalNativeSessionRetained: true,
    restoredGeneration: generation,
    newInputId: restoredInput,
    source: { sourceId: sourceA.sourceId, revision: sourceA.revision },
  });

  const beforeFreshInputs = inputs(),
    beforeFreshEffects = effects().length,
    beforeFreshJobs = cold.jobs.length;
  stage('cold-Claude-fresh-B');
  const fresh = await launchFresh();
  assert.equal(cold.jobs.length, 2);
  evidence.freshJobCount = cold.jobs.length;
  assert.notEqual(fresh.launchId, teamA.launchId);
  assert.notEqual(fresh.job.capability, restoredJob[0]!.capability);
  assert.equal(cold.jobs.length, beforeFreshJobs + 1);
  assert.equal(cold.jobs[beforeFreshJobs], fresh.job);
  const freshInitialized = effects()
    .slice(beforeFreshEffects)
    .filter((value) => value.event === 'initialized' && value.pid === fresh.entry.pid);
  assert.equal(freshInitialized.length, 1);
  assert.equal(freshInitialized[0]!.restored, false);
  const sessionId = freshInitialized[0]!.sessionId;
  assert.ok(typeof sessionId === 'string' && sessionId.length > 0);
  assert.notEqual(sessionId, original.sessionId);
  assert.deepEqual(inputs(), beforeFreshInputs);
  const freshInput = await boot('TEST-fresh-B-new-input', fresh.generation);
  assert.notEqual(freshInput, inputA);
  assert.notEqual(freshInput, restoredInput);
  const afterFreshInputs = inputs();
  assert.equal(afterFreshInputs.length, beforeFreshInputs.length + 1);
  assert.deepEqual(afterFreshInputs.slice(0, beforeFreshInputs.length), beforeFreshInputs);
  const delivered = afterFreshInputs[beforeFreshInputs.length]!;
  assert.equal(delivered.pid, fresh.entry.pid);
  assert.equal(delivered.sessionId, sessionId);
  assert.equal(delivered.marker, 'TEST_UI_BOOT');
  assert.ok(typeof delivered.inputId === 'string' && delivered.inputId.length > 0);
  assert.equal(
    beforeFreshInputs.some((value) => value.inputId === delivered.inputId),
    false
  );
  const freshStopped = await cold.rpc(0, 'runtime.stop', 'TEST-stop-fresh-B', {
    memberId: 'alice-id',
    expectedGeneration: fresh.generation,
  });
  assert.equal(freshStopped.phase, 'closed');
  assert.equal(freshStopped.custody, 'released');
  evidence.freshLaunch = {
    launchId: fresh.launchId,
    generation: fresh.generation,
    captureDigest: fresh.captureDigest,
    source: { sourceId: sourceB.sourceId, revision: sourceB.revision },
    inputId: freshInput,
    nativeReady: true,
    independentNativeSession: true,
    originalInputsReplayed: false,
    stopped: { phase: freshStopped.phase, custody: freshStopped.custody },
  };
}

/** TEST-only completed-exit observation; never substitutes for Runtime readiness or custody. */
export function readEmulatedCodexReadinessObservation(options: Record<string, unknown>) {
  const unavailable = {
    status: 'unknown',
    reason: 'missing-invalid-overflow-conflicting-or-unjoined',
  };
  try {
    const object = (value: unknown) => {
      assert.ok(value && typeof value === 'object' && !Array.isArray(value));
      assert.ok(
        [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
          Object.getOwnPropertySymbols(value).length === 0
      );
      const descriptors = Object.getOwnPropertyDescriptors(value);
      assert.ok(Object.values(descriptors).every((row) => 'value' in row));
      return Object.fromEntries(Object.entries(descriptors).map(([key, row]) => [key, row.value]));
    };
    const input = object(options),
      projection = object(input.runtimeProjection),
      launch = object(input.lastLaunchReadiness);
    assert.equal(input.provider, 'codex');
    assert.equal(typeof input.ledgerPath, 'string');
    assert.ok(input.ledgerPath.length > 0);
    assert.ok(Array.isArray(input.epochs) && input.epochs.length === 1);
    const epoch = object(input.epochs[0]),
      source = object(launch.source),
      last = object(launch.lastRuntimeRead);
    assert.equal(epoch.projectionHostExit, 'confirmed');
    for (const id of [epoch.mainEpoch, launch.launchId])
      assert.ok(typeof id === 'string' && id.length >= 1 && id.length <= 256 && !id.includes('\0'));
    for (const digest of [source.sourceId, source.revision, input.lastRuntimeViewDigest])
      assert.ok(typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest));
    assert.equal(Object.keys(source).sort().join(' '), 'revision sourceId');
    assert.equal(
      Object.keys(projection).sort().join(' '),
      'atomicWithFailure bindingMatches nativeReady ownerCurrent providerReady recordReady status viewDigest'
    );
    assert.equal(projection.status, 'observed');
    assert.equal(projection.atomicWithFailure, false);
    assert.equal(projection.viewDigest, input.lastRuntimeViewDigest);
    assert.equal(last.viewDigest, input.lastRuntimeViewDigest);
    const readiness = [
      projection.bindingMatches,
      projection.recordReady,
      projection.providerReady,
      projection.ownerCurrent,
      projection.nativeReady,
    ];
    assert.equal(typeof readiness[0], 'boolean');
    assert.equal(typeof readiness[4], 'boolean');
    for (let index = 1; index <= 3; index++)
      assert.ok(
        readiness.slice(0, index).every((value) => value === true)
          ? typeof readiness[index] === 'boolean'
          : readiness[index] === null
      );
    assert.equal(
      readiness[4],
      readiness.slice(0, 4).every((value) => value === true)
    );
    assert.equal(readiness[0], true);
    assert.ok(Array.isArray(input.diagnosticLaunches));
    const launches = input.diagnosticLaunches
      .map(object)
      .filter((row) => row.launchId === launch.launchId);
    assert.equal(launches.length, 1);
    const selected = launches[0];
    assert.ok(selected);
    const selectedSource = object(selected.source);
    assert.deepEqual(selectedSource, source);
    assert.ok(Array.isArray(selected.bindingDigests) && selected.bindingDigests.length > 0);
    assert.ok(
      selected.bindingDigests.every(
        (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
      )
    );
    assert.equal(new Set(selected.bindingDigests).size, selected.bindingDigests.length);
    const stat = lstatSync(input.ledgerPath);
    assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size >= 0 && stat.size <= 8192);
    const raw = readFileSync(input.ledgerPath, 'utf8');
    assert.ok(Buffer.byteLength(raw) <= 8192);
    const ledger = object(JSON.parse(raw));
    assert.equal(
      Object.keys(ledger).sort().join(' '),
      'contexts events schemaVersion status views'
    );
    assert.ok(ledger.schemaVersion === 1 || ledger.schemaVersion === 2);
    assert.equal(ledger.status, 'observed');
    assert.ok(Array.isArray(ledger.contexts) && ledger.contexts.length <= 4);
    assert.ok(Array.isArray(ledger.events) && ledger.events.length <= 64);
    assert.ok(Array.isArray(ledger.views) && ledger.views.length <= 4);
    const identities = new Set();
    const contexts = ledger.contexts.map((tuple) => {
      assert.ok(Array.isArray(tuple) && tuple.length === 3);
      assert.ok(tuple.every((value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)));
      const key = tuple.join(':');
      assert.equal(identities.has(key), false);
      identities.add(key);
      return [tuple[0], tuple[1], tuple[2]];
    });
    const states = contexts.map(() => ({
      sequence: 0,
      invocations: new Map(),
      timed: false,
      timing: Array.of(0, 0, 0, 0, 0, 0, 0, 0, 0, 0),
    }));
    const events = ledger.events.map((tuple) => {
      assert.ok(
        Array.isArray(tuple) &&
          (tuple.length === 6 || (ledger.schemaVersion === 2 && tuple.length === 7))
      );
      const [contextIndex, sequence, invocation, operation, phase, result, timing] = tuple;
      assert.ok(
        Number.isInteger(contextIndex) && contextIndex >= 0 && contextIndex < contexts.length
      );
      assert.ok(
        Number.isInteger(sequence) &&
          sequence >= 1 &&
          sequence <= 64 &&
          Number.isInteger(invocation) &&
          invocation >= 1 &&
          invocation <= 16
      );
      assert.ok(
        ['open', 'catalog', 'readiness'].includes(operation) &&
          ['before-await', 'after-await', 'returned', 'threw'].includes(phase)
      );
      assert.ok(
        phase === 'returned' ? operation !== 'open' && typeof result === 'boolean' : result === null
      );
      const state = states[contextIndex];
      assert.ok(state);
      assert.equal(sequence, state.sequence + 1);
      const timed = tuple.length === 7;
      if (state.sequence) assert.equal(timed, state.timed);
      if (timed) {
        assert.ok(Array.isArray(timing) && timing.length === 10);
        assert.ok(
          timing.every((number) => Number.isSafeInteger(number) && number >= 0 && number <= 999999)
        );
        for (const index of [1, 4, 7]) {
          assert.ok(timing[index] <= 4096 && timing[index + 2] <= timing[index + 1]);
          if (timing[index] === 0) assert.ok(timing[index + 1] === 0 && timing[index + 2] === 0);
          if (state.sequence && timing[index] === state.timing[index])
            assert.ok(
              timing[index + 1] === state.timing[index + 1] &&
                timing[index + 2] === state.timing[index + 2]
            );
        }
        assert.ok(timing.every((number, index) => number >= Number(state.timing[index])));
        state.timing = timing;
      }
      state.timed = timed;
      const prior = state.invocations.get(invocation);
      if (phase === 'before-await') {
        assert.equal(prior, undefined);
        assert.equal(invocation, state.invocations.size + 1);
      } else {
        assert.ok(prior && prior[0] === operation);
        assert.ok(
          phase === 'after-await'
            ? prior[1] === 'before-await'
            : phase === 'returned'
              ? prior[1] === 'after-await'
              : prior[1] === 'before-await' || prior[1] === 'after-await'
        );
      }
      state.sequence = sequence;
      state.invocations.set(invocation, [operation, phase]);
      return [
        contextIndex,
        sequence,
        invocation,
        operation,
        phase,
        result,
        ...(timed ? [timing] : []),
      ];
    });
    assert.equal(
      ledger.schemaVersion === 2,
      states.some((state) => state.timed)
    );
    assert.ok(states.every((state) => state.sequence > 0));
    const digests = new Set();
    const views = ledger.views.map((tuple) => {
      assert.ok(Array.isArray(tuple) && tuple.length === 2);
      assert.ok(typeof tuple[0] === 'string' && /^[a-f0-9]{64}$/.test(tuple[0]));
      assert.ok(Number.isInteger(tuple[1]) && tuple[1] >= 0 && tuple[1] <= events.length);
      assert.equal(digests.has(tuple[0]), false);
      digests.add(tuple[0]);
      return [tuple[0], tuple[1]];
    });
    const matches = contexts
      .map((tuple, index) => ({ tuple, index }))
      .filter(
        ({ tuple }) =>
          selected.bindingDigests.includes(tuple[0]) &&
          tuple[1] === source.sourceId &&
          tuple[2] === source.revision
      );
    assert.equal(matches.length, 1);
    const context = matches[0];
    assert.ok(context);
    const matchingViews = views.filter((tuple) => tuple[0] === input.lastRuntimeViewDigest);
    assert.equal(matchingViews.length, 1);
    const view = matchingViews[0];
    assert.ok(view);
    const observedEventCount = view[1];
    const selectedEvents = events
      .slice(0, observedEventCount)
      .filter((tuple) => tuple[0] === context.index);
    const lastEvent = selectedEvents.at(-1),
      timing = lastEvent?.[6];
    const result = {
      schemaVersion: ledger.schemaVersion,
      status: 'observed',
      atomicWithFailure: false,
      samplePoint: 'last-original-projection-with-matching-view-digest',
      source: { sourceId: source.sourceId, revision: source.revision },
      bindingDigest: context.tuple[0],
      viewDigest: view[0],
      mainEpoch: epoch.mainEpoch,
      launchId: launch.launchId,
      observedEventCount,
      events: selectedEvents.map((tuple) => tuple.slice(1, 6)),
      // Guard tuples are [count, totalDeciMs, maxDeciMs]. Preserve legacy phase rows.
      // Only the last original phase supplies cumulative guard costs;
      // this is not an atomic deadline sample, including when a later catalogue is still pending.
      ...(lastEvent && timing
        ? {
            timing: {
              samplePoint: 'last-original-codex-phase-event',
              sequence: lastEvent[1],
              elapsedDeciMs: selectedEvents.map((tuple) => tuple[6][0]),
              isCurrent: timing.slice(1, 4),
              canAllocate: timing.slice(4, 7),
              mcpSourceCurrent: timing.slice(7, 10),
            },
          }
        : {}),
    };
    assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 8192);
    return result;
  } catch {
    return unavailable;
  }
}
