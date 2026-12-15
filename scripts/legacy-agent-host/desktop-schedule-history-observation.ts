type Row = Record<string, unknown>;

const MAX_RUNS = 8;
const MAX_TEXT = 512;
const runFields = ['id', 'scheduleId', 'status', 'scheduledFor', 'startedAt', 'completedAt',
  'linkedTaskId', 'pendingTaskCommandId', 'summary', 'error'] as const;

function boundedFields(value: Row, fields: readonly string[]): Row {
  const result: Row = {}, truncatedFields: string[] = [];
  for (const field of fields) {
    const text = value[field];
    if (typeof text !== 'string') continue;
    result[field] = text.slice(0, MAX_TEXT);
    if (text.length > MAX_TEXT) truncatedFields.push(field);
  }
  if (truncatedFields.length) result.truncatedFields = truncatedFields;
  return result;
}

/** Retain the existing history reads; this observer never reads, polls or schedules work. */
export function createDesktopScheduleHistoryObservation(proof: Row, schedule: Row, originalRunId: unknown) {
  const armedAt = new Date().toISOString();
  const evidence = {
    schemaVersion: 1,
    source: 'existing-automatic-schedule-history-reads',
    armedAt,
    schedule: boundedFields(schedule, ['id', 'status', 'cronExpression', 'timezone', 'nextRunAt']),
    original: boundedFields({ id: originalRunId }, ['id']),
    limit: MAX_RUNS,
    reads: 0,
    lastReadAt: null as string | null,
    totalRuns: null as number | null,
    overflow: false,
    captureFailed: false,
    runs: [] as Row[],
  };
  proof.automaticScheduleObservation = evidence;
  return {
    armedAt,
    observe<T extends readonly Row[]>(runs: T): T {
      try {
        const captured = runs.slice(0, MAX_RUNS).map(run => boundedFields(run, runFields));
        evidence.reads++;
        evidence.lastReadAt = new Date().toISOString();
        evidence.totalRuns = runs.length;
        evidence.overflow = runs.length > MAX_RUNS;
        evidence.runs = captured;
      } catch {
        // A diagnostic failure cannot replace the original wait or its result.
        evidence.captureFailed = true;
      }
      return runs;
    },
  };
}

const standaloneRunStatuses = [
  'pending', 'warming_up', 'warm', 'running', 'completed', 'dispatched',
  'skipped', 'failed', 'failed_interrupted', 'cancelled',
] as const;
const standaloneCardinalities = ['unknown', 'empty', 'single', 'multiple'] as const;
// Exact public messages from BackendRoutingError and the existing Main schedule owners.
// The stored message is observation only: it does not establish the original throw site.
const standaloneRoutingCodes = ['invalid-binding', 'binding-conflict', 'budget-blocked',
  'unavailable', 'hold', 'shutting-down', 'forbidden'] as const;
const standaloneOwnerErrors = [
  ['dispatcher-unavailable', 'Smart schedule dispatcher is unavailable'],
  ['context-unavailable', 'Captured Host schedule context unavailable'],
  ['context-changed', 'Captured Host schedule context changed'],
  ['scheduler-unavailable', 'Captured Host scheduler is unavailable'],
  ['standalone-owner-unavailable', 'Host standalone schedule owner is unavailable'],
  ['occurrence-already-admitted', 'Scheduled occurrence is already admitted'],
  ['roster-unavailable', 'Scheduled roster is unavailable'],
  ['roster-changed', 'Scheduled team settings changed during the occurrence'],
  ['cancelled-before-start', 'Schedule was cancelled before standalone execution'],
  ['original-run-unavailable', 'Original scheduled run is unavailable; it was not restarted'],
  ['cleanup-unconfirmed', 'Original scheduled run requires cleanup confirmation; it was not restarted'],
] as const;
const standaloneFailureReasons = ['unknown', ...standaloneRoutingCodes.map(code => `routing-${code}`),
  ...standaloneOwnerErrors.map(([reason]) => reason)];
const standaloneExitCodeKinds = ['unknown', 'none', 'zero', 'nonzero'] as const;
interface StandaloneHistory {
  cardinality: string;
  runStatus: string;
  failure?: Readonly<{ exitCodeKind: string; reason: string }>;
}
const unknownStandaloneHistory = (): StandaloneHistory => ({ cardinality: 'unknown', runStatus: 'unknown' });
function standaloneHistoryOwn(value: unknown, key: string): unknown {
  if (value === null || typeof value !== 'object') return undefined;
  const field = Object.getOwnPropertyDescriptor(value, key);
  return field && 'value' in field ? field.value : undefined;
}
function standaloneFailure(row: unknown) {
  const error = standaloneHistoryOwn(row, 'error'), exitCode = standaloneHistoryOwn(row, 'exitCode');
  const routing = standaloneRoutingCodes.find(code => error === `Backend routing: ${code}`);
  return Object.freeze({
    exitCodeKind: exitCode === null ? 'none' : typeof exitCode === 'number' && Number.isSafeInteger(exitCode)
      ? exitCode === 0 ? 'zero' : 'nonzero' : 'unknown',
    reason: routing ? `routing-${routing}` : standaloneOwnerErrors.find(([, message]) => error === message)?.[0] ?? 'unknown',
  });
}

/** Same original completion-poll read; no clock, I/O, raw row retention or authority. */
export function createDesktopStandaloneScheduleHistoryObservation(proof: Row) {
  const save = (value: StandaloneHistory) => {
    try { proof.standaloneScheduleHistory = Object.freeze(value); } catch { }
  };
  const clear = () => save(unknownStandaloneHistory());
  clear();
  return {
    clear,
    observe<T>(runs: T): T {
      let snapshot = unknownStandaloneHistory();
      try {
        const length = Array.isArray(runs) ? standaloneHistoryOwn(runs, 'length') : undefined;
        if (typeof length === 'number' && Number.isSafeInteger(length) && length >= 0 && length <= 0xffffffff) {
          const row = length === 1 ? standaloneHistoryOwn(runs, '0') : undefined;
          const status = standaloneHistoryOwn(row, 'status');
          snapshot = { cardinality: length === 0 ? 'empty' : length === 1 ? 'single' : 'multiple',
            runStatus: length === 1 ? standaloneRunStatuses.find(value => value === status) ?? 'unknown' : 'unknown' };
          if (length === 1 && status === 'failed')
            snapshot.failure = standaloneFailure(row);
        }
      } catch { }
      save(snapshot);
      return runs;
    },
  };
}

/** Revalidate a copied closed snapshot; a mutated proof slot cannot expose arbitrary values. */
export function projectDesktopStandaloneScheduleHistoryFailure(value: unknown) {
  const fixed = { schemaVersion: 1, source: 'existing-standalone-schedule-history-poll',
    atomicWithFailure: false, establishesCauseOrEffects: false };
  const unavailable = { ...fixed, ...unknownStandaloneHistory() };
  try {
    const proof = standaloneHistoryOwn(value, 'emulatedRuntimeUiProof');
    const retained = standaloneHistoryOwn(proof, 'standaloneScheduleHistory');
    const rawCardinality = standaloneHistoryOwn(retained, 'cardinality');
    const rawStatus = standaloneHistoryOwn(retained, 'runStatus');
    const cardinality = standaloneCardinalities.find(value => value === rawCardinality);
    const runStatus = rawStatus === 'unknown' ? 'unknown' : standaloneRunStatuses.find(value => value === rawStatus);
    if (!cardinality || !runStatus || (cardinality !== 'single' && runStatus !== 'unknown')) return unavailable;
    const retainedFailure = standaloneHistoryOwn(retained, 'failure');
    let failure: StandaloneHistory['failure'];
    if (retainedFailure !== undefined) {
      if (cardinality !== 'single' || runStatus !== 'failed') return unavailable;
      const rawReason = standaloneHistoryOwn(retainedFailure, 'reason');
      const rawExitCodeKind = standaloneHistoryOwn(retainedFailure, 'exitCodeKind');
      const reason = standaloneFailureReasons.find(value => value === rawReason);
      const exitCodeKind = standaloneExitCodeKinds.find(value => value === rawExitCodeKind);
      if (!reason || !exitCodeKind) return unavailable;
      failure = { reason, exitCodeKind };
    }
    const result = { ...fixed, cardinality, runStatus, ...(failure ? { failure } : {}) };
    return JSON.stringify(result).length <= 512 ? result : unavailable;
  } catch { return unavailable; }
}
