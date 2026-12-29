import { performance } from 'node:perf_hooks';
import { CapturedHostClient } from '../../src/features/agent-backend/main/infrastructure/CapturedHostClient';
import { captureProviderManagement } from '../../src/features/agent-backend/main/infrastructure/CapturedProviderManagement';
import { captureRuntimeSources } from '../../src/features/agent-backend/main/infrastructure/CapturedRuntimeSources';
import { captureMainWindowsCustody } from '../../src/features/agent-backend/main/infrastructure/CapturedWindowsCustody';
import {
  prepareMainWindowsRuntimeSource,
  prepareMainWindowsRuntimeSourceRecovery,
  prepareMainWindowsRuntimeConfiguration,
} from '../../src/features/agent-backend/main/infrastructure/capturedWindowsRuntimeSourceOwners';
import { capturedRuntimeSourceGrant } from '../../src/features/agent-backend/main/infrastructure/capturedRuntimeSourceGrant';
import { sameOwner } from '@agent-teams/legacy-agent-host/owned-process';
import { runtimeSourceManagementTargetId } from '@agent-teams/legacy-agent-host/runtime-sources';
import type {
  HostCustodyOwner,
  ProcessOwner,
  RuntimeSourceProcessOrigin,
  TreeReceipt,
} from '@agent-teams/legacy-agent-host/owned-process';
import type { RuntimeSourceSummary } from '@agent-teams/legacy-agent-host/runtime-sources';
import type { JsonValue } from '../../packages/legacy-agent-host/dist/contracts.js';
import type { loadDesktopBackendDescriptor, RetainedDesktopBackendDescriptor } from '../../src/features/agent-backend/main/infrastructure/loadDesktopBackendDescriptor';
import { captureDesktopHostSourceInstallation } from '../../src/features/agent-backend/main/infrastructure/loadDesktopBackendDescriptor';
import type { NativeGateEvents } from './nativeGateEvents';
import type {
  prepareEmulatedSourceProfile,
  EmulatedSourceProvider,
} from './nativeEmulatedSourceProfile';
import type {
  EmulatedSourceCustodyTiming as CustodyTiming,
  unwrapEmulatedSourceResult,
} from './nativeEmulatedSourceReadiness';

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { CapturedProcess } from '../../packages/legacy-agent-host/dist/adapters/providers/CapturedProcess.js';
import { capturedQueryableWitness, capturedWitness, timeout, waitFor } from './nativeGateContext';
import { createFixtureOutputCollector } from './nativeGateOutput';

import type { ChildProcess } from 'node:child_process';
import type { CapturedProcessProfile } from '../../packages/legacy-agent-host/dist/adapters/providers/CapturedProcess.js';
import type { GateContext } from './nativeGateContext';

/** Exercise the product custody path with genuine Windows argv/env and original Job cleanup. */
export async function nativeCapturedScenario(
  context: GateContext,
  provider: 'claude' | 'codex' | 'opencode',
  rootFirst: boolean,
  sentinel: ChildProcess
): Promise<void> {
  const { marker, events, phase, fixture, track } = context;
  const start = marker();
  const directory = join(dirname(start.path), `TEST ${provider} Я ${rootFirst ? 'tree' : 'stdio'}`);
  mkdirSync(directory);
  const cwd = realpathSync(directory),
    executable = join(cwd, 'TEST provider.exe');
  copyFileSync(fixture, executable);
  const digest = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
  const broker = realpathSync(context.broker);
  const profile: CapturedProcessProfile = {
    provider,
    cwd,
    executable: { path: realpathSync(executable), sha256: digest(executable) },
    environment: {
      HOME: cwd,
      PATH: cwd,
      CODEX_HOME: cwd,
      CLAUDE_CONFIG_DIR: cwd,
      TEST_CAPTURED_CWD: cwd,
      TEST_CAPTURED_VALUE: 'space quote " slash\\ end\\ Я日',
    },
    windowsBroker: {
      path: broker,
      sha256: digest(broker),
      arch: process.arch === 'arm64' ? 'arm64' : 'x64',
      protocol: 1,
    },
  };
  const previous = process.env.TEST_UNCAPTURED_PARENT;
  process.env.TEST_UNCAPTURED_PARENT = 'TEST ambient value must not reach target';
  const custody = new CapturedProcess(profile);
  try {
    phase('prepare');
    const child = custody.launch({
      command: profile.executable.path,
      cwd,
      args: [
        rootFirst ? 'root-first-gated' : 'selection',
        start.path,
        start.nonce,
        ...(rootFirst ? [] : ['', 'space quote " slash\\ end\\', 'Я日']),
      ],
    });
    const closed = new Promise<number | null>((resolve, reject) => {
      child.once('close', resolve);
      child.once('error', reject);
    });
    void closed.catch(() => undefined);
    const exited = new Promise<number | null>((resolve) => child.once('exit', resolve));
    assert.equal(custody.isRunning(), true, 'Pending native allocation is still owned and running');
    if (rootFirst) {
      const output = createFixtureOutputCollector();
      child.stdout.on('data', events.guard(output.push));
      phase('child-lines');
      await waitFor(() => output.children.length === 4 && output.root !== undefined, 10000, events);
      assert.equal(output.root!.pid, child.pid, 'SDK PID belongs to the target, not its broker');
      phase('capture-descendants');
      const witnesses = await events.wait(
        Promise.all(
          [output.root!, ...output.children].map((value) =>
            capturedWitness(fixture, value.pid, value.birth, track, events)
          )
        )
      );
      child.stdin.write('1'); // Release fixture root only after its original HANDLE witness exists.
      phase('root-exit');
      assert.equal(await timeout(events.wait(exited)), 0);
      assert.equal(custody.observeStopped(), false, 'Exited root leaves its descendant Job owned');
      assert.ok(output.hasFinal());
      phase('stop');
      assert.deepEqual(
        await events.wait(Promise.all([custody.confirmStopped(), custody.confirmStopped()])),
        [true, true]
      );
      phase('witness-exits');
      assert.deepEqual(
        await timeout(events.wait(Promise.all(witnesses.map((value) => value.exit)))),
        [0, 0, 0, 0, 0]
      );
      assert.equal(await timeout(events.wait(closed)), 0);
    } else {
      const output: Buffer[] = [],
        errors: Buffer[] = [];
      child.stdout.on(
        'data',
        events.guard((chunk: Buffer) => {
          assert.ok(output.reduce((size, value) => size + value.length, chunk.length) <= 256);
          output.push(chunk);
        })
      );
      child.stderr.on(
        'data',
        events.guard((chunk: Buffer) => {
          assert.ok(errors.reduce((size, value) => size + value.length, chunk.length) <= 128);
          errors.push(chunk);
        })
      );
      child.stdin.end('TEST private binary\0input');
      phase('root-exit');
      assert.equal(
        await timeout(events.wait(closed)),
        7,
        'Native argv/env/cwd assertions and private stdin complete'
      );
      assert.equal(
        Buffer.concat(output).toString(),
        'TEST private binary\0inputTEST native stdout tail\n'
      );
      assert.equal(Buffer.concat(errors).toString(), 'TEST native stderr tail\n');
      assert.equal(custody.observeStopped(), false, 'SDK exit is never cleanup proof');
      phase('stop');
      assert.equal(await events.wait(custody.confirmStopped()), true);
    }
    assert.equal(
      custody.observeStopped(),
      true,
      'Only original native receipt and release settle custody'
    );
    assert.equal(custody.isRunning(), false);
    assert.equal(sentinel.exitCode, null, 'Unrelated process survives provider Job cleanup');
    assert.throws(
      () => custody.launch({ command: profile.executable.path, cwd, args: [] }),
      /unavailable/
    );
  } finally {
    if (previous === undefined) delete process.env.TEST_UNCAPTURED_PARENT;
    else process.env.TEST_UNCAPTURED_PARENT = previous;
    assert.equal(
      await custody.confirmStopped(),
      true,
      'Fixture custody must settle before returning'
    );
  }
}

type Witness = Awaited<ReturnType<typeof capturedQueryableWitness>>;
type CustodyPhase = 'allocate' | 'prepare' | 'resume' | 'stop' | 'drain' | 'release';
type StagingPhase = 'launch-chunk' | 'launch-commit';
const custodyTiming = (): CustodyTiming => ({
  calls: 0,
  settled: 0,
  returned: 0,
  totalMs: 0,
  firstStartMs: null,
  lastEndMs: null,
});
const custodyTimings = (): Record<CustodyPhase, CustodyTiming> => ({
  allocate: custodyTiming(),
  prepare: custodyTiming(),
  resume: custodyTiming(),
  stop: custodyTiming(),
  drain: custodyTiming(),
  release: custodyTiming(),
});
const stagingTimings = (): Record<StagingPhase, CustodyTiming> => ({
  'launch-chunk': custodyTiming(),
  'launch-commit': custodyTiming(),
});
export interface Job {
  capability: string;
  allocatedOwner?: ProcessOwner;
  noDispatchStops: Map<string, { receipt: TreeReceipt; attemptRef: string; drained: boolean }>;
  noDispatchRelease?: { receiptRef: string; receipt: TreeReceipt; attemptRef: string };
  cleanupEvidence?: Record<string, unknown>;
  timings: Record<CustodyPhase, CustodyTiming>;
  stagingTimings: Record<StagingPhase, CustodyTiming>;
  origin?: RuntimeSourceProcessOrigin;
  root?: { pid: number; birth: string };
  witness?: Witness;
  entryStart?: number;
  entryEnd?: number;
  resumed: boolean;
  stopped: boolean;
  drained: boolean;
  released: boolean;
  handleAbsent: boolean;
  threadEphemeral: boolean[];
  wire: string;
}

/** Same original epoch owner; caller ports retain the actual fixture and late failure. */
export function createEmulatedSourceEpoch(options: {
  fixture: Awaited<ReturnType<typeof prepareEmulatedSourceProfile>>;
  descriptor: Awaited<ReturnType<typeof loadDesktopBackendDescriptor>>;
  /** As in Main: the retained descriptor installs the Host's fresh OpenCode source authority. */
  issuer?: RetainedDesktopBackendDescriptor;
  selected: Parameters<typeof capturedRuntimeSourceGrant>[1];
  grant: ReturnType<typeof capturedRuntimeSourceGrant>;
  provider: EmulatedSourceProvider;
  actor: string;
  track(child: ChildProcess): void;
  events: NativeGateEvents;
  entries(): Record<string, unknown>[];
  sourceRef(value: Pick<RuntimeSourceSummary, 'sourceId' | 'revision'>): {
    sourceId: string;
    revision: string;
  };
  object(raw: unknown): Record<string, unknown>;
  json(raw: unknown): JsonValue;
  unwrap: typeof unwrapEmulatedSourceResult;
  readFailure(): unknown;
}) {
  const {
    fixture,
    descriptor,
    selected,
    grant,
    provider,
    actor,
    track,
    events,
    entries,
    sourceRef,
    object,
    json,
    unwrap,
    readFailure,
  } = options;
  const open = () => {
    const physical = captureMainWindowsCustody(fixture.host, [grant]);
    assert.ok(physical);
    const jobs: Job[] = [],
      pending = { admitted: 0, revoked: 0 },
      counts = { service: 0 };
    const phaseClock = performance.now();
    let firstCloseEntryMs: number | null = null;
    let projectionHostExit: 'confirmed' | 'unknown' | null = null;
    let available = true,
      foreground = true,
      closed = false;
    const observed: HostCustodyOwner = {
      mainEpoch: physical.mainEpoch,
      attach(context) {
        const original = physical.attach(context);
        return {
          ...original,
          async handle(call, requestContext) {
            if (call.operation === 'qualify-launcher') return original.handle(call, requestContext);
            const allocatedOwner = (() => {
              try {
                return call.operation === 'allocate'
                  ? {
                      teamIncarnation: call.owner.teamIncarnation,
                      runId: call.owner.runId,
                      laneId: call.owner.laneId,
                      processGeneration: call.owner.processGeneration,
                    }
                  : undefined;
              } catch {
                return undefined;
              }
            })();
            const cleanupBefore = (() => {
              try {
                if (call.operation !== 'drain' && call.operation !== 'release') return undefined;
                const job = jobs.find((value) => value.capability === call.capability);
                if (call.operation === 'drain')
                  return { stops: [...(job?.noDispatchStops.values() ?? [])] };
                const retained = job?.noDispatchStops.get(call.receiptRef);
                return retained?.drained
                  ? { released: { ...retained, receiptRef: call.receiptRef } }
                  : undefined;
              } catch {
                return undefined;
              }
            })();
            const preparation =
              call.operation === 'prepare'
                ? { phase: 'owner' as 'owner' | 'witness' | 'complete', started: performance.now() }
                : undefined;
            const phase =
              call.operation === 'allocate' ||
              call.operation === 'prepare' ||
              call.operation === 'resume' ||
              call.operation === 'stop' ||
              call.operation === 'drain' ||
              call.operation === 'release'
                ? call.operation
                : undefined;
            const timings =
              phase === 'allocate'
                ? custodyTimings()
                : phase
                  ? jobs.find((job) => job.capability === call.capability)?.timings
                  : undefined;
            const stagingPhase =
              call.operation === 'launch-chunk' || call.operation === 'launch-commit'
                ? call.operation
                : undefined;
            const timing = phase
              ? timings?.[phase]
              : stagingPhase
                ? jobs.find((job) => job.capability === call.capability)?.stagingTimings[
                    stagingPhase
                  ]
                : undefined;
            const phaseStarted = timing ? performance.now() : undefined;
            if (timing && phaseStarted !== undefined) {
              timing.calls++;
              timing.firstStartMs ??= phaseStarted - phaseClock;
            }
            try {
              let result: Awaited<ReturnType<typeof original.handle>>;
              try {
                result = await original.handle(call, requestContext);
                if (timing) timing.returned++;
              } finally {
                if (timing && phaseStarted !== undefined) {
                  const ended = performance.now();
                  timing.settled++;
                  timing.totalMs += ended - phaseStarted;
                  timing.lastEndMs = ended - phaseClock;
                }
              }
              if (call.operation === 'allocate') {
                assert.ok(
                  jobs.length < 64 && !jobs.some((value) => value.capability === call.capability)
                );
                jobs.push({
                  capability: call.capability,
                  timings: timings!,
                  stagingTimings: stagingTimings(),
                  noDispatchStops: new Map(),
                  ...(result.operation === 'allocate' &&
                  result.state === 'allocated' &&
                  allocatedOwner
                    ? { allocatedOwner }
                    : {}),
                  ...(call.runtimeSourceOrigin
                    ? { origin: structuredClone(call.runtimeSourceOrigin) }
                    : {}),
                  resumed: false,
                  stopped: false,
                  drained: false,
                  released: false,
                  handleAbsent: false,
                  threadEphemeral: [],
                  wire: '',
                });
              }
              const job = jobs.find((value) => value.capability === call.capability);
              assert.ok(job);
              if (result.operation === 'prepare') {
                assert.equal(job.root, undefined);
                job.root = result.root;
                if (preparation) preparation.phase = 'witness';
                // Capture the original suspended root HANDLE before forwarding preparation to Host/resume.
                job.witness = await capturedQueryableWitness(
                  actor,
                  result.root.pid,
                  result.root.birth,
                  track,
                  events,
                  'query-wait-gated'
                );
                job.entryStart = entries().length;
                if (preparation) preparation.phase = 'complete';
              }
              if (result.operation === 'resume') job.resumed = true;
              if (result.operation === 'stop' && result.state === 'confirmed') job.stopped = true;
              if (result.operation === 'drain' && result.state === 'complete') job.drained = true;
              if (result.operation === 'release' && result.state === 'released') {
                job.released = true;
                if (job.root && job.witness && job.entryStart !== undefined && !job.handleAbsent)
                  job.entryEnd ??= entries().length;
              }
              try {
                if (
                  call.operation === 'stop' &&
                  result.operation === 'stop' &&
                  result.state === 'confirmed' &&
                  result.receiptRef &&
                  result.receipt &&
                  job.allocatedOwner &&
                  sameOwner(result.receipt.owner, job.allocatedOwner) &&
                  result.receipt.attemptId === call.attemptRef &&
                  result.receipt.coverage === 'no-local-dispatch' &&
                  result.receipt.rootExited === false &&
                  !job.noDispatchStops.has(result.receiptRef) &&
                  job.noDispatchStops.size < 64
                )
                  job.noDispatchStops.set(result.receiptRef, {
                    receipt: result.receipt,
                    attemptRef: call.attemptRef,
                    drained: false,
                  });
                if (
                  call.operation === 'drain' &&
                  result.operation === 'drain' &&
                  result.state === 'complete'
                )
                  for (const retained of cleanupBefore?.stops ?? []) retained.drained = true;
                if (
                  call.operation === 'release' &&
                  result.operation === 'release' &&
                  result.state === 'released'
                ) {
                  const retained = cleanupBefore?.released;
                  if (retained) job.noDispatchRelease = retained;
                }
              } catch {
                /* Observation failure cannot replace the original native result or receipt authority. */
              }
              if (call.operation.startsWith('service-')) counts.service++;
              if (provider === 'codex' && call.operation === 'write') {
                job.wire += Buffer.from(call.bytes, 'base64').toString('utf8');
                assert.ok(Buffer.byteLength(job.wire) <= 131072);
                for (let end = job.wire.indexOf('\n'); end >= 0; end = job.wire.indexOf('\n')) {
                  const line = job.wire.slice(0, end);
                  job.wire = job.wire.slice(end + 1);
                  const frame = object(JSON.parse(line));
                  // Only the original ephemeral boolean is retained, never stdin prompts/MCP credentials.
                  if (frame.method === 'thread/start') {
                    const ephemeral = object(frame.params).ephemeral;
                    assert.ok(ephemeral === undefined || typeof ephemeral === 'boolean');
                    job.threadEphemeral.push(ephemeral === true);
                  }
                }
              }
              return result;
            } finally {
              if (preparation) {
                const jobSlot = jobs.findIndex((job) => job.capability === call.capability),
                  job = jobs[jobSlot];
                console.log(
                  JSON.stringify({
                    kind: 'TEST_SOURCE_PREPARATION',
                    provider,
                    mainEpoch: physical.mainEpoch,
                    jobSlot,
                    phase: preparation.phase,
                    elapsedMs: performance.now() - preparation.started,
                    source: job?.origin ? sourceRef(job.origin) : null,
                    rootCaptured: job?.root !== undefined,
                    witnessCaptured: job?.witness !== undefined,
                  })
                );
              }
            }
          },
        };
      },
    };
    const client = new CapturedHostClient(fixture.host, observed, undefined,
      captureDesktopHostSourceInstallation(options.issuer, selected.owner));
    const current = () => available && foreground;
    const sources = captureRuntimeSources({
      grant,
      client,
      start: () => client.start(),
      ownerAvailable: () => available,
      foregroundCurrent: () => foreground,
      prepareNativePublication(input) {
        const release = prepareMainWindowsRuntimeSource(physical, grant, input, current);
        pending.admitted++;
        return () => {
          release();
          pending.revoked++;
        };
      },
      prepareNativeRecovery: () =>
        prepareMainWindowsRuntimeSourceRecovery(physical, grant, current),
      prepareNativeConfiguration: (input) =>
        prepareMainWindowsRuntimeConfiguration(physical, grant, input, current),
    });
    const rpc = async (
      team: number,
      method: string,
      commandId: string,
      payload: unknown,
      deadline?: number
    ) =>
      unwrap(
        await client.request(
          method,
          json({
            commandId,
            binding: {
              schemaVersion: 1,
              handleId: descriptor.handles[team]!.handleId,
              owner: fixture.profile.owner,
              scope: fixture.profile.teams[team]!.scope,
            },
            payload,
          }),
          {
            control:
              method === 'runtime.read' || method === 'runtime.stop' || method.endsWith('.read'),
            ...((provider === 'opencode' || (provider === 'codex' && method === 'runtime.read')) &&
            deadline !== undefined
              ? { remainingMs: () => deadline - performance.now() }
              : {}),
          }
        )
      );
    const management = (source: RuntimeSourceSummary) => {
      const base =
        source.profileId === selected.profileId && source.configRevision === selected.configRevision;
      if (provider === 'opencode' && !base) {
        assert.equal(source.profileId, `runtime-source:${source.revision}`);
        assert.equal(source.configRevision, source.profileId);
      }
      return captureProviderManagement({
        targetId:
          provider === 'opencode'
            ? runtimeSourceManagementTargetId(
                capturedRuntimeSourceGrant(descriptor, selected, options.issuer).targetId,
                base
                  ? { kind: 'base', profileId: selected.profileId, configRevision: selected.configRevision }
                  : {
                      kind: 'source',
                      sourceId: source.sourceId,
                      revision: source.revision,
                      profileId: source.profileId,
                      configRevision: source.configRevision,
                    }
              )
            : capturedRuntimeSourceGrant(descriptor, {
                ...selected,
                profileId: source.profileId,
                configRevision: source.configRevision,
              }).targetId,
        profileId: source.profileId,
        configRevision: source.configRevision,
        client,
        start: () => client.start(),
        ownerAvailable: () => available,
        foregroundCurrent: () => foreground,
      });
    };
    return {
      physical,
      client,
      jobs,
      pending,
      counts,
      sources,
      rpc,
      management,
      current,
      get firstCloseEntryMs() {
        return firstCloseEntryMs;
      },
      get projectionHostExit() {
        return projectionHostExit;
      },
      revokeForeground: () => {
        foreground = false;
      },
      async close() {
        firstCloseEntryMs ??= performance.now() - phaseClock;
        if (closed) return;
        const failures: unknown[] = [];
        try {
          projectionHostExit = (await client.shutdown()).childExit;
        } catch (error) {
          failures.push(error);
        }
        try {
          assert.equal(await physical.close(), true);
        } catch (error) {
          failures.push(error);
        }
        available = false;
        for (const [jobSlot, job] of jobs.entries()) {
          try {
            delete job.cleanupEvidence;
            try {
              const owner = job.allocatedOwner,
                released = job.noDispatchRelease,
                receipt = released?.receipt;
              if (
                owner &&
                released &&
                receipt &&
                sameOwner(owner, receipt.owner) &&
                receipt.coverage === 'no-local-dispatch' &&
                receipt.rootExited === false &&
                receipt.attemptId === released.attemptRef &&
                job.root === undefined &&
                job.witness === undefined &&
                job.entryStart === undefined &&
                job.entryEnd === undefined &&
                job.resumed === false &&
                job.handleAbsent === false &&
                job.stopped === true &&
                job.drained === true &&
                job.released === true &&
                [
                  job.timings.allocate.calls,
                  job.timings.allocate.settled,
                  job.timings.allocate.returned,
                ].every((value) => value === 1) &&
                [job.timings.prepare, job.timings.resume].every(
                  (value) => value.calls === 0 && value.settled === 0 && value.returned === 0
                ) &&
                [
                  physical.mainEpoch,
                  job.capability,
                  owner.teamIncarnation,
                  owner.runId,
                  owner.laneId,
                  released.attemptRef,
                  released.receiptRef,
                  receipt.attemptId,
                ].every(
                  (value) => typeof value === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(value)
                ) &&
                typeof owner.processGeneration === 'string' &&
                /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
                  owner.processGeneration
                ) &&
                typeof receipt.proofDigest === 'string' &&
                /^[0-9a-f]{64}$/.test(receipt.proofDigest)
              ) {
                const cleanupEvidence = {
                  kind: 'confirmed-no-local-dispatch',
                  mainEpoch: physical.mainEpoch,
                  capability: job.capability,
                  allocatedOwner: { ...owner },
                  stop: {
                    state: 'confirmed',
                    attemptRef: released.attemptRef,
                    receiptRef: released.receiptRef,
                    receipt: {
                      owner: { ...owner },
                      attemptId: receipt.attemptId,
                      coverage: receipt.coverage,
                      rootExited: receipt.rootExited,
                      proofDigest: receipt.proofDigest,
                    },
                  },
                  drain: { state: 'complete', afterStopReceiptRef: released.receiptRef },
                  release: { state: 'released', receiptRef: released.receiptRef },
                  observedCalls: {
                    allocate: { calls: 1, settled: 1, returned: 1 },
                    prepare: { calls: 0, settled: 0, returned: 0 },
                    resume: { calls: 0, settled: 0, returned: 0 },
                  },
                  witnessCaptured: false,
                };
                if (Buffer.byteLength(JSON.stringify(cleanupEvidence), 'utf8') <= 4096)
                  job.cleanupEvidence = cleanupEvidence;
              }
            } catch {
              /* Missing evidence keeps the original physical-or-unconfirmed cleanup assertion. */
            }
            console.log(
              JSON.stringify({
                kind: 'TEST_SOURCE_CLEANUP',
                provider,
                mainEpoch: physical.mainEpoch,
                jobSlot,
                source: job.origin ? sourceRef(job.origin) : null,
                rootCaptured: job.root !== undefined,
                witnessCaptured: job.witness !== undefined,
                resumed: job.resumed,
                stopped: job.stopped,
                drained: job.drained,
                released: job.released,
                originalHandleAbsent: job.handleAbsent,
                custodyTimings: job.timings,
                stagingTimings: job.stagingTimings,
                firstCloseEntryMs,
                ...(job.cleanupEvidence ? { cleanupEvidence: job.cleanupEvidence } : {}),
              })
            );
            if (job.cleanupEvidence) continue;
            assert.ok(
              job.root &&
                job.witness &&
                (job.resumed || readFailure() !== undefined) &&
                job.stopped &&
                job.drained &&
                job.released,
              'Every original physical Job retains confirmed Stop/drain/release'
            );
            assert.equal(await job.witness.wait(), 0);
            job.handleAbsent = true;
          } catch (error) {
            failures.push(error);
          }
        }
        assert.equal(
          counts.service,
          0,
          'Source metadata/probes/standalone do not register Team services'
        );
        if (failures.length)
          throw new AggregateError(failures, 'TEST original source epoch cleanup incomplete');
        closed = true;
      },
    };
  };
  return open;
}

export type EmulatedSourceEpoch = ReturnType<ReturnType<typeof createEmulatedSourceEpoch>>;
