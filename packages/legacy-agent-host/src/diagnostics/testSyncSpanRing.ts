// TEST-only bounded rolling evidence. No request data, paths or identifiers.
type Entry = { phase: string; elapsedMs: number };
const capacity = 128;
const ring: Entry[] = [];
let dropped = 0;
export function retainTestSyncSpan(phase: string, elapsedMs: number): void {
  if (process.platform !== 'win32') return;
  if (ring.length === capacity) { ring.shift(); dropped++; }
  ring.push({ phase, elapsedMs });
}
export function flushTestSyncSpans(): void {
  if (process.platform !== 'win32') return;
  const rows = ring.splice(0); const overflow = Math.min(dropped, 999999); dropped = 0;
  try {
    for (const row of rows) process.stderr.write('legacy-agent-host: windows-preallocation ' + JSON.stringify(row) + '\n', () => {});
    process.stderr.write('legacy-agent-host: windows-preallocation ' + JSON.stringify({ phase: `probe-ring-${rows.length}-${overflow}`, elapsedMs: Number(process.hrtime.bigint() / 1_000_000n) }) + '\n', () => {});
  } catch {}
}

type Aggregate = { count: number; totalUs: number; maxUs: number; crossing: number };
type RefreshStats = { passes: number; count: number; totalUs: number; maxUs: number; startedNs: bigint; aggregates: Map<string, Aggregate> };
const refreshWindows = new Set<RefreshStats>();
export function openTestRefreshWindow(): () => RefreshStats {
  const stats: RefreshStats = { passes: 0, count: 0, totalUs: 0, maxUs: 0, startedNs: process.hrtime.bigint(), aggregates: new Map() };
  refreshWindows.add(stats);
  return () => { refreshWindows.delete(stats); return stats; };
}
export function noteTestRefreshPass(): void {
  for (const stats of refreshWindows) stats.passes++;
}
export function noteTestRefresh(durationUs: number): void {
  for (const stats of refreshWindows) {
    stats.count++; stats.totalUs += durationUs; stats.maxUs = Math.max(stats.maxUs, durationUs);
  }
}

export function noteTestSync(kind: string, start: bigint, end: bigint): void {
  for (const stats of refreshWindows) {
    let row = stats.aggregates.get(kind);
    if (!row) { row = { count: 0, totalUs: 0, maxUs: 0, crossing: 0 }; stats.aggregates.set(kind, row); }
    if (start < stats.startedNs) { row.crossing++; continue; }
    const us = Number((end - start) / 1000n);
    row.count++; row.totalUs += us; row.maxUs = Math.max(row.maxUs, us);
  }
}
