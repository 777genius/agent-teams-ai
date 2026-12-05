import assert from 'node:assert/strict';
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
