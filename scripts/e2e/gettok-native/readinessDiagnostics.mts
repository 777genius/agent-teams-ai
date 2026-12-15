export type NativeReadinessPhase = 'ui-progress-read' | 'fresh-host-status' | 'closing-ui-progress';

type ReadResult = 'returned' | 'rejected';
export interface NativeReadinessPhaseObservation {
  readonly phase: NativeReadinessPhase;
  readonly calls: number;
  readonly returned: number;
  readonly rejected: number;
  readonly pending: number;
  readonly lastOrdinal: number | null;
  readonly lastStartedMs: number | null;
  readonly lastEndedMs: number | null;
  readonly lastDurationMs: number | null;
  readonly lastResult: ReadResult | 'pending' | null;
}

export interface NativeReadinessObservation {
  readonly diagnosticOnly: true;
  readonly elapsedMs: number | null;
  readonly clockUnavailable: boolean;
  readonly staleStatusReads: number;
  readonly phases: readonly NativeReadinessPhaseObservation[];
}

/** Observe only the existing awaits. No Promise, payload, timer or read is retained. */
export function createNativeReadinessObserver(now: () => number = () => performance.now()): {
  begin: (phase: NativeReadinessPhase) => (result: ReadResult) => void;
  noteStaleStatus: () => void;
  stop: () => NativeReadinessObservation;
} {
  const phases = (['ui-progress-read', 'fresh-host-status', 'closing-ui-progress'] as const).map(
    (phase) => ({
      phase,
      calls: 0,
      returned: 0,
      rejected: 0,
      pending: 0,
      lastOrdinal: null as number | null,
      lastStartedMs: null as number | null,
      lastEndedMs: null as number | null,
      lastDurationMs: null as number | null,
      lastResult: null as ReadResult | 'pending' | null,
    })
  );
  let stopped = false;
  let snapshot: NativeReadinessObservation | undefined;
  let clockUnavailable = false;
  let origin: number | undefined;
  let lastClock: number | undefined;
  let ordinal = 0;
  let staleStatusReads = 0;
  const increment = (value: number) => Math.min(Number.MAX_SAFE_INTEGER, value + 1);
  const elapsed = (): number | null => {
    try {
      const value = now();
      if (!Number.isFinite(value) || (lastClock !== undefined && value < lastClock)) {
        clockUnavailable = true;
        return null;
      }
      origin ??= value;
      lastClock = value;
      const duration = value - origin;
      if (Number.isFinite(duration)) return duration;
    } catch {
      // Diagnostic clock failures never replace the original read outcome.
    }
    clockUnavailable = true;
    return null;
  };
  elapsed();
  return {
    begin(phase) {
      if (stopped) return () => undefined;
      const row = phases.find((value) => value.phase === phase);
      if (!row) return () => undefined;
      ordinal = increment(ordinal);
      const currentOrdinal = ordinal;
      const started = elapsed();
      row.calls = increment(row.calls);
      row.pending = increment(row.pending);
      row.lastOrdinal = currentOrdinal;
      row.lastStartedMs = started;
      row.lastEndedMs = null;
      row.lastDurationMs = null;
      row.lastResult = 'pending';
      let completed = false;
      return (result) => {
        if (stopped || completed) return;
        completed = true;
        row.pending = Math.max(0, row.pending - 1);
        row[result] = increment(row[result]);
        if (row.lastOrdinal !== currentOrdinal) return;
        const ended = elapsed();
        row.lastEndedMs = ended;
        row.lastDurationMs = started === null || ended === null ? null : ended - started;
        row.lastResult = result;
      };
    },
    noteStaleStatus() {
      if (!stopped) staleStatusReads = increment(staleStatusReads);
    },
    stop() {
      if (snapshot) return snapshot;
      stopped = true;
      const elapsedMs = elapsed();
      snapshot = Object.freeze({
        diagnosticOnly: true,
        elapsedMs,
        clockUnavailable,
        staleStatusReads,
        phases: Object.freeze(phases.map((row) => Object.freeze({ ...row }))),
      });
      return snapshot;
    },
  };
}
