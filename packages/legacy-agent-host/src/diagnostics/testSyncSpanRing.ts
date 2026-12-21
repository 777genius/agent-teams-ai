import { AsyncLocalStorage } from 'node:async_hooks';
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
type RefreshStats = { passes: number; count: number; totalUs: number; maxUs: number; startedNs: bigint; aggregates: Map<string, Aggregate>; physical: Map<string, Aggregate>; fences: Map<string, Aggregate>; fenceDepthAtStart: number; fenceInvalid: boolean };
const refreshWindows = new Set<RefreshStats>();
export function openTestRefreshWindow(): () => RefreshStats {
  const stats: RefreshStats = { passes: 0, count: 0, totalUs: 0, maxUs: 0, startedNs: process.hrtime.bigint(), aggregates: new Map(), physical: new Map(), fences: new Map(), fenceDepthAtStart: testFenceDepth, fenceInvalid: false };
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

// TEST-only fixed RPC provenance: sync prefix and inherited async are not equivalent.
const testCategories: Record<string, number> = {
  'team.registry.list': 0, 'team.lifecycle.retired.read': 1, 'team.messages.page': 2,
  'team.launch.capture': 3, 'team.launch.configuration.read': 4, 'team.snapshot': 5,
  'team.changes.read': 6, 'team.roster.read': 7, 'team.identity.read': 8, 'runtime.read': 9,
};
type TestScope = { category: number; synchronous: boolean };
const testScope = new AsyncLocalStorage<TestScope>();
export function testWithRpcScope<T>(method: string, run: () => T): T {
  const scope = { category: Object.hasOwn(testCategories, method) ? testCategories[method]! : 10, synchronous: true };
  return testScope.run(scope, () => { try { return run(); } finally { scope.synchronous = false; } });
}
export function testPhysicalStart(): bigint | undefined {
  return refreshWindows.size ? process.hrtime.bigint() : undefined;
}
export function testPhysicalEnd(kind: 'n' | 'c', start: bigint | undefined): void {
  if (start === undefined) return;
  try {
    const end = process.hrtime.bigint(), scope = testScope.getStore();
    const key = `${kind}${scope?.category ?? 11}${scope ? scope.synchronous ? 's' : 'a' : 'u'}`;
    for (const stats of refreshWindows) {
      let row = stats.physical.get(key);
      if (!row) { row = { count: 0, totalUs: 0, maxUs: 0, crossing: 0 }; stats.physical.set(key, row); }
      if (start < stats.startedNs) { row.crossing++; continue; }
      const us = Number((end - start) / 1000n);
      row.count++; row.totalUs += us; row.maxUs = Math.max(row.maxUs, us);
    }
  } catch { /* Diagnostic cannot change the physical check. */ }
}
export function encodeTestPhysicalSummary(rows: Map<string, Aggregate>): string {
  if (rows.size > 46) return 'error';
  const entries: string[] = [];
  for (const [key, row] of [...rows].sort(([a], [b]) => a.localeCompare(b))) {
    const values = [row.count, row.totalUs, row.maxUs, row.crossing];
    if (!/^[nc](?:[0-9]|10)[sa]$|^[nc]11u$/.test(key) ||
        !values.every(v => Number.isSafeInteger(v) && v >= 0 && v <= 999999999999)) return 'error';
    entries.push(`${key}.${values.join('.')}`);
  }
  return entries.length ? entries.join('_') : 'none';
}

// TEST-only exclusive accounting for fixed direct fence-owner categories.
export type TestFenceCategory = 'r' | 'm' | 'g' | 'o' | 't' | 'u' | 'x' | 'z';
type TestFenceFrame = { label: TestFenceCategory; start: bigint; child: bigint };
let testFenceDepth = 0;
const testFenceStack: TestFenceFrame[] = [];
export function testFenceBegin(label: TestFenceCategory): TestFenceFrame | undefined {
  testFenceDepth++;
  if (!refreshWindows.size && !testFenceStack.length) return undefined;
  try {
    const frame = { label, start: process.hrtime.bigint(), child: 0n };
    testFenceStack.push(frame);
    return frame;
  } catch { for (const window of refreshWindows) window.fenceInvalid = true; return undefined; }
}
export function testFenceEnd(frame: TestFenceFrame | undefined): void {
  testFenceDepth--;
  if (!frame) return;
  try {
    const end = process.hrtime.bigint(), elapsed = end - frame.start;
    if (testFenceStack.pop() !== frame || elapsed < frame.child) {
      for (const window of refreshWindows) window.fenceInvalid = true;
      return;
    }
    const parent = testFenceStack.at(-1);
    if (parent) parent.child += elapsed;
    const exclusiveUs = Number((elapsed - frame.child) / 1000n);
    for (const window of refreshWindows) {
      let row = window.fences.get(frame.label);
      if (!row) { row = { count: 0, totalUs: 0, maxUs: 0, crossing: 0 }; window.fences.set(frame.label, row); }
      if (frame.start < window.startedNs) { row.crossing++; continue; }
      row.count++; row.totalUs += exclusiveUs; row.maxUs = Math.max(row.maxUs, exclusiveUs);
    }
  } catch { for (const window of refreshWindows) window.fenceInvalid = true; }
}
export function encodeTestFenceSummary(window: RefreshStats): string {
  if (window.fenceInvalid || window.fences.size > 8 || !Number.isSafeInteger(window.fenceDepthAtStart) || window.fenceDepthAtStart < 0 || window.fenceDepthAtStart > 999999) return 'error';
  const parts: string[] = [];
  for (const [key, row] of [...window.fences].sort(([a], [b]) => a.localeCompare(b))) {
    const values = [row.count, row.totalUs, row.maxUs, row.crossing];
    if (!/^[rmgotuxz]$/.test(key) || !values.every(v => Number.isSafeInteger(v) && v >= 0 && v <= 999999999999)) return 'error';
    parts.push(`${key}.${values.join('.')}`);
  }
  return `${window.fenceDepthAtStart}-${parts.length ? parts.join('_') : 'none'}`;
}
