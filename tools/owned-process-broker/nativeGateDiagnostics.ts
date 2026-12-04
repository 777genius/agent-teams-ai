import { lstatSync, readFileSync } from 'node:fs';
import type { Job, EmulatedSourceEpoch } from './nativeCapturedScenario';
import type {
  prepareEmulatedSourceProfile,
  EmulatedSourceProvider,
} from './nativeEmulatedSourceProfile';
import type {
  validateEmulatedSourceRefusal,
  joinEmulatedSourceRefusalObservations as JoinEmulatedSourceRefusalObservations,
  readEmulatedCodexReadinessObservation as ReadEmulatedCodexReadinessObservation,
} from './nativeEmulatedSourceReadiness';

import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

import type { ChildProcess } from 'node:child_process';
import type { PendingOwnedProcess } from '../../src/main/utils/ownedProcess/contract';
import type { NativeGateEvents } from './nativeGateEvents';

type GateScenario =
  | 'bootstrap'
  | 'sentinel'
  | 'pre-resume-cancel'
  | 'facade-stdio'
  | 'facade-cancel'
  | 'capture-claude'
  | 'capture-codex'
  | 'capture-opencode'
  | 'capture-root-first'
  | 'debug-service-cancel'
  | 'debug-service'
  | 'debug-service-root-first'
  | 'debug-service-admission-race'
  | 'debug-service-wow64-root'
  | 'debug-service-i386-root'
  | 'tree'
  | 'root-first'
  | 'flood'
  | 'breakaway'
  | 'birth-failure'
  | 'accounting-failure'
  | 'release'
  | 'release-delay'
  | 'release-contention'
  | 'terminal-race'
  | 'owner-eof'
  | 'broker-crash'
  | 'wrong-generation'
  | 'lost-prepared'
  | 'malformed'
  | 'truncated'
  | 'write-pending-complete'
  | 'write-pending-deadline'
  | 'cleanup';
export type GatePhase =
  | 'start'
  | 'complete'
  | 'sentinel-ready'
  | 'prepare'
  | 'capture-root'
  | 'resume'
  | 'child-lines'
  | 'capture-descendants'
  | 'service-capture'
  | 'service-query-lifetime'
  | 'service-effect-retirement'
  | 'expired-service-stop'
  | 'root-exit'
  | 'nonce-progress'
  | 'stop'
  | 'reconcile'
  | 'witness-exits'
  | 'target-drain'
  | 'release-ack'
  | 'broker-exit'
  | 'loss-dispatch'
  | 'abandon-control'
  | 'helper-exits';
export type HelperRole = 'sentinel' | 'witness' | 'raw-broker' | 'write-fixture';
type CleanupObservation = 'before-private-abandon' | 'after-helper-wait';
interface HelperFacts {
  slot: number;
  role: HelperRole;
  scenario: GateScenario;
  exit?: { code: number | null; signal: NodeJS.Signals | null };
  errorObserved: boolean;
  closed: boolean;
  cleanupRequested: boolean;
}
interface NativeGateDiagnostics {
  readonly phase: (phase: GatePhase) => void;
  readonly selectScenario: (scenario: GateScenario) => void;
  readonly runScenario: (scenario: GateScenario, work: () => Promise<void>) => Promise<void>;
  readonly track: (child: ChildProcess, role?: HelperRole) => void;
  readonly retain: (pending: PendingOwnedProcess) => void;
  readonly beginCleanup: () => void;
  readonly observeHelperCleanup: (wait: () => Promise<unknown>) => Promise<void>;
  readonly cleanupRequested: (child: ChildProcess) => void;
  readonly failure: () => void;
}

// Fixture registration and passive observations only; signals and cleanup authority stay in the gate.
export function createNativeGateDiagnostics(
  testChildren: Set<ChildProcess>,
  helperExits: Map<ChildProcess, Promise<void>>,
  pendingCapabilities: Set<PendingOwnedProcess>,
  events: NativeGateEvents
): NativeGateDiagnostics {
  const helperFacts = new Map<ChildProcess, HelperFacts>();
  const gateStarted = performance.now();
  let scenario: GateScenario = 'bootstrap';
  let currentPhase: GatePhase = 'start';
  const phase = (next: GatePhase): void => {
    currentPhase = next;
    console.log(
      JSON.stringify({
        nativePhase: {
          scenario,
          phase: next,
          elapsedMs: Math.round(performance.now() - gateStarted),
        },
      })
    );
  };
  const snapshots = (): object => ({
    helperCount: helperExits.size,
    retainedCount: pendingCapabilities.size,
    helpers: Array.from(helperFacts, ([child, facts]) => ({
      ...facts,
      stdoutEnded: child.stdout?.readableEnded,
      stderrEnded: child.stderr?.readableEnded,
      stdoutBuffered: child.stdout?.readableLength,
      stderrBuffered: child.stderr?.readableLength,
    })),
    retainedCapabilities: Array.from(pendingCapabilities, (pending, slot) => ({
      slot,
      diagnostics: pending.diagnostics(),
    })),
  });
  const observeHelper = (child: ChildProcess, role: HelperRole): void => {
    assert.ok(helperFacts.size < 66, 'Bounded fixture helper inventory');
    const facts: HelperFacts = {
      slot: helperFacts.size,
      role,
      scenario,
      errorObserved: false,
      closed: false,
      cleanupRequested: false,
    };
    helperFacts.set(child, facts);
    const observed = (event: 'exit' | 'helper-error' | 'close'): void => {
      console.log(
        JSON.stringify({
          nativeHelper: { ...facts, event, duringScenario: scenario, phase: currentPhase },
        })
      );
    };
    child.once(
      'exit',
      events.guard((code: number | null, signal: NodeJS.Signals | null) => {
        facts.exit = { code, signal };
        observed('exit');
      })
    );
    child.once(
      'error',
      events.guard(() => {
        facts.errorObserved = true;
        observed('helper-error');
      })
    );
    child.once(
      'close',
      events.guard(() => {
        facts.closed = true;
        observed('close');
      })
    );
  };
  const cleanupObservation = (stage: CleanupObservation): void => {
    console.log(JSON.stringify({ cleanupObservation: stage, ...snapshots() }));
  };
  return {
    phase,
    selectScenario: (next) => {
      scenario = next;
    },
    runScenario: async (name, work) => {
      scenario = name;
      phase('start');
      await work();
      phase('complete');
    },
    track: (child, role = 'witness') => {
      if (helperExits.has(child)) return;
      testChildren.add(child);
      helperExits.set(
        child,
        new Promise<void>((done) => {
          child.once('close', () => done());
          child.once('error', () => done());
        })
      );
      observeHelper(child, role);
    },
    retain: (pending) => {
      assert.ok(pendingCapabilities.size < 64, 'Bounded retained fixture capabilities');
      pendingCapabilities.add(pending);
    },
    beginCleanup: () => {
      scenario = 'cleanup';
      phase('abandon-control');
      cleanupObservation('before-private-abandon');
    },
    observeHelperCleanup: async (wait) => {
      events.guard(phase)('helper-exits');
      try {
        await wait();
      } finally {
        events.guard(cleanupObservation)('after-helper-wait');
      }
    },
    cleanupRequested: (child) => {
      const facts = helperFacts.get(child);
      if (facts) facts.cleanupRequested = true;
    },
    failure: () => {
      console.error(
        JSON.stringify({ gateFailure: { scenario, phase: currentPhase, ...snapshots() } })
      );
    },
  };
}

export function createEmulatedSourceJobObservations(options: {
  entries(): Record<string, unknown>[];
  effects(): Record<string, unknown>[];
  evidence: Record<string, unknown>;
}) {
  const { entries, effects, evidence } = options;
  const jobEntry = (job: Job, event: 'peer' | 'version') => {
    assert.ok(
      job.root &&
        job.witness &&
        job.entryStart !== undefined &&
        !job.handleAbsent &&
        (!job.released || job.entryEnd !== undefined)
    );
    const all = entries(),
      start = job.entryStart,
      end = job.entryEnd ?? all.length;
    assert.ok(
      Number.isSafeInteger(start) &&
        Number.isSafeInteger(end) &&
        0 <= start &&
        start <= end &&
        end <= all.length
    );
    const values = all
      .slice(start, end)
      .filter(
        (value) =>
          value.event === event &&
          (value.pid === job.root!.pid || value.parentPid === job.root!.pid)
      );
    if (values.length !== 1 && evidence.entryMatchFailure === undefined) {
      const processId = (value: unknown) =>
        typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
      evidence.entryMatchFailure = {
        event,
        root: { pid: job.root.pid, birth: job.root.birth },
        entryStart: job.entryStart ?? null,
        entryEnd: job.entryEnd ?? null,
        matchCount: values.length,
        matches: values.slice(0, 8).map((value) => ({
          event,
          source: value.source === 'A' || value.source === 'B' ? value.source : null,
          role: value.role === 'runtime' || value.role === 'management' ? value.role : null,
          pid: processId(value.pid),
          parentPid: processId(value.parentPid),
        })),
        truncated: values.length > 8,
      };
    }
    assert.equal(values.length, 1, 'One pinned entry belongs to this original Job root');
    return values[0]!;
  };
  const noTeamConnection = (jobs: Job[]) => {
    const pids = jobs.map((job) => jobEntry(job, 'peer').pid);
    assert.equal(
      effects().some(
        (value) =>
          pids.includes(value.pid) &&
          (value.event === 'connected' || value.event === 'mcp-connected')
      ),
      false
    );
  };
  const quiescent = (jobs: Job[]) =>
    jobs.every((job) => job.stopped && job.drained && job.released);
  return { jobEntry, noTeamConnection, quiescent };
}

/** Passive diagnostics run only at the original post-cleanup position. */
export function observeEmulatedSourceFailure(options: {
  fixture: Awaited<ReturnType<typeof prepareEmulatedSourceProfile>>;
  provider: EmulatedSourceProvider;
  epochs: readonly EmulatedSourceEpoch[];
  evidence: Record<string, unknown>;
  readonly failure: unknown;
  readonly lastRuntimeViewDigest: string | undefined;
  diagnosticLaunches: {
    actionDigest: string;
    bindingDigests: string[];
    launchId: string;
    source: { sourceId: string; revision: string };
  }[];
  object(raw: unknown): Record<string, unknown>;
  text(raw: unknown): string;
  validateSourceRefusal: typeof validateEmulatedSourceRefusal;
  joinEmulatedSourceRefusalObservations: typeof JoinEmulatedSourceRefusalObservations;
  readEmulatedCodexReadinessObservation: typeof ReadEmulatedCodexReadinessObservation;
}) {
  const {
    fixture,
    provider,
    epochs,
    evidence,
    diagnosticLaunches,
    object,
    text,
    validateSourceRefusal,
    joinEmulatedSourceRefusalObservations,
    readEmulatedCodexReadinessObservation,
  } = options;
  // TEST_RUNTIME_PROJECTION_READER_BEGIN
  if (options.failure) {
    let projectionBoundary = 'epoch-count';
    try {
      assert.equal(epochs.length, 1);
      projectionBoundary = 'host-exit';
      assert.equal(epochs[0]?.projectionHostExit, 'confirmed');
      projectionBoundary = 'ledger-stat';
      const stat = lstatSync(fixture.runtimeProjectionLedger);
      assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 512);
      projectionBoundary = 'ledger-read';
      const raw = readFileSync(fixture.runtimeProjectionLedger, 'utf8');
      assert.ok(Buffer.byteLength(raw) <= 512);
      const ledger = object(JSON.parse(raw));
      projectionBoundary =
        ledger.status === 'unknown' &&
        Object.keys(ledger).sort().join(' ') === 'reason status' &&
        typeof ledger.reason === 'string' &&
        ['invalid', 'conflict', 'capacity', 'byte-budget'].includes(ledger.reason)
          ? 'receiver-' + ledger.reason
          : 'ledger-format';
      assert.deepEqual(Object.keys(ledger).sort(), ['rows', 'status']);
      assert.equal(ledger.status, 'observed');
      assert.ok(Array.isArray(ledger.rows) && ledger.rows.length <= 4);
      projectionBoundary = 'ledger-rows';
      const digests = new Set<string>();
      const records = ledger.rows.map((tuple: unknown) => {
        assert.ok(Array.isArray(tuple) && tuple.length === 6);
        const digest = text(tuple[0]);
        assert.match(digest, /^[a-f0-9]{64}$/);
        assert.equal(digests.has(digest), false);
        digests.add(digest);
        assert.equal(typeof tuple[1], 'boolean');
        assert.equal(typeof tuple[5], 'boolean');
        for (let index = 2; index <= 4; index++)
          assert.ok(
            tuple.slice(1, index).every((value) => value === true)
              ? typeof tuple[index] === 'boolean'
              : tuple[index] === null
          );
        assert.equal(
          tuple[5],
          tuple.slice(1, 5).every((value) => value === true)
        );
        return {
          viewDigest: digest,
          bindingMatches: tuple[1],
          recordReady: tuple[2],
          providerReady: tuple[3],
          ownerCurrent: tuple[4],
          nativeReady: tuple[5],
        };
      });
      projectionBoundary = 'view-match';
      const matches = records.filter((row) => row.viewDigest === options.lastRuntimeViewDigest);
      assert.equal(matches.length, 1);
      evidence.runtimeProjection = { status: 'observed', atomicWithFailure: false, ...matches[0] };
    } catch {
      evidence.runtimeProjection = { status: 'unknown', reason: projectionBoundary };
    }
  }
  // TEST_RUNTIME_PROJECTION_READER_END
  if (options.failure)
    try {
      evidence.codexReadinessObservation = readEmulatedCodexReadinessObservation({
        provider,
        ledgerPath: fixture.runtimeProjectionLedger + '.codex-readiness',
        epochs: epochs.map((epoch) => ({
          mainEpoch: epoch.physical.mainEpoch,
          projectionHostExit: epoch.projectionHostExit,
        })),
        runtimeProjection: evidence.runtimeProjection,
        lastRuntimeViewDigest: options.lastRuntimeViewDigest,
        lastLaunchReadiness: evidence.lastLaunchReadiness,
        diagnosticLaunches,
      });
    } catch {
      /* Preserve the original failure if separate diagnostic publication is unavailable. */
    }
  if (options.failure)
    try {
      const stat = lstatSync(fixture.refusals);
      assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 65536);
      const raw = readFileSync(fixture.refusals, 'utf8');
      assert.ok(raw === '' || raw.endsWith('\n'));
      assert.ok(
        Buffer.byteLength(raw) +
          Buffer.byteLength(JSON.stringify({ kind: 'limit', ordinal: 65 }) + '\n') <=
          65536
      );
      const records =
        raw === ''
          ? []
          : raw
              .slice(0, -1)
              .split('\n')
              .map((line) => object(JSON.parse(line)));
      assert.ok(records.length <= 65);
      const references = new Set<string>();
      for (const [index, row] of records.entries()) {
        validateSourceRefusal(row, true);
        assert.equal(row.ordinal, index + 1);
        assert.ok(index < 64);
        assert.notEqual(row.kind, 'limit');
        if (row.kind === 'reference') {
          const pair = text(row.commandDigest) + ':' + text(row.contextDigest);
          assert.equal(references.has(pair), false);
          references.add(pair);
        }
      }
      const observations = joinEmulatedSourceRefusalObservations(
        records,
        diagnosticLaunches,
        epochs
      );
      evidence.firstRefusal = records.length
        ? { status: 'observed', observations }
        : { status: 'unknown', reason: 'empty' };
    } catch {
      evidence.firstRefusal = {
        status: 'unknown',
        reason: 'unreadable-invalid-overflow-or-unjoined',
      };
    }
  if (options.failure)
    try {
      const diagnostic = JSON.stringify({
        kind: 'TEST_SOURCE_FIRST_REFUSAL',
        provider,
        diagnostic: evidence.firstRefusal,
      });
      console.log(
        Buffer.byteLength(diagnostic) <= 65536
          ? diagnostic
          : JSON.stringify({
              kind: 'TEST_SOURCE_FIRST_REFUSAL',
              provider,
              diagnostic: { status: 'unknown', reason: 'projection-limit' },
            })
      );
    } catch {
      /* Preserve the original failure even if its bounded diagnostic cannot be written. */
    }
  if (options.failure)
    try {
      const diagnostic = JSON.stringify({
        kind: 'TEST_SOURCE_READINESS_OBSERVATIONS',
        provider,
        runtimeProjection: evidence.runtimeProjection ?? null,
        codexReadinessObservation: evidence.codexReadinessObservation ?? null,
      });
      if (Buffer.byteLength(diagnostic) <= 16384) console.log(diagnostic);
    } catch {
      /* Preserve the original failure if its captured observations cannot be written. */
    }
}
