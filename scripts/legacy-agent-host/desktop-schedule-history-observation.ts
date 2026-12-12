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
const unknownStandaloneHistory = () => ({ cardinality: 'unknown', runStatus: 'unknown' });
function standaloneHistoryOwn(value: unknown, key: string): unknown {
  if (value === null || typeof value !== 'object') return undefined;
  const field = Object.getOwnPropertyDescriptor(value, key);
  return field && 'value' in field ? field.value : undefined;
}

/** Same original completion-poll read; no clock, I/O, raw row retention or authority. */
export function createDesktopStandaloneScheduleHistoryObservation(proof: Row) {
  const save = (value: { cardinality: string; runStatus: string }) => {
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
          const status = length === 1 ? standaloneHistoryOwn(standaloneHistoryOwn(runs, '0'), 'status') : undefined;
          snapshot = { cardinality: length === 0 ? 'empty' : length === 1 ? 'single' : 'multiple',
            runStatus: length === 1 ? standaloneRunStatuses.find(value => value === status) ?? 'unknown' : 'unknown' };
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
    const result = { ...fixed, cardinality, runStatus };
    return JSON.stringify(result).length <= 512 ? result : unavailable;
  } catch { return unavailable; }
}
