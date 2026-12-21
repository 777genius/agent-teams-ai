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
