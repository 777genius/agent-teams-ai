/** TEST-only closed projection of the last successful scheduled-run file read. */
const statuses = new Set([
  'pending', 'warming_up', 'warm', 'running', 'completed', 'dispatched', 'skipped',
  'failed', 'failed_interrupted', 'cancelled',
]);

export function projectScheduleRunStatus(value: unknown, readObserved: boolean) {
  if (!readObserved) return { readObserved: false, count: null, countTruncated: false, firstStatus: 'unknown' };
  if (!Array.isArray(value)) return { readObserved: true, count: null, countTruncated: false, firstStatus: 'unknown' };
  const first = value[0];
  const status = first && typeof first === 'object' && !Array.isArray(first) ? first.status : undefined;
  return {
    readObserved: true,
    count: Math.min(value.length, 64),
    countTruncated: value.length > 64,
    firstStatus: typeof status === 'string' && statuses.has(status) ? status : 'unknown',
  };
}
