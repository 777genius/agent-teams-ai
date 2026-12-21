import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeTestPhysicalSummary, openTestRefreshWindow, testPhysicalStart, testPhysicalEnd, testWithRpcScope, testFenceBegin, testFenceEnd, encodeTestFenceSummary } from '../../../packages/legacy-agent-host/src/diagnostics/testSyncSpanRing.ts';

test('fixed provenance distinguishes synchronous, inherited async, and unattributed observations', async () => {
  const finish = openTestRefreshWindow();
  await testWithRpcScope('team.snapshot', async () => {
    testPhysicalEnd('n', testPhysicalStart());
    await Promise.resolve();
    testPhysicalEnd('c', testPhysicalStart());
  });
  testPhysicalEnd('n', testPhysicalStart());
  const rows = finish().physical;
  assert.equal(rows.get('n5s')?.count, 1);
  assert.equal(rows.get('c5a')?.count, 1);
  assert.equal(rows.get('n11u')?.count, 1);
  assert.equal(rows.size, 3);
  assert.match(encodeTestPhysicalSummary(rows), /^c5a\.[0-9.]+_n11u\.[0-9.]+_n5s\.[0-9.]+$/);
});

test('unknown methods collapse to one category; crossing windows and malformed or excessive summaries are explicit', () => {
  const before = testPhysicalStart();
  const outer = openTestRefreshWindow();
  const start = testPhysicalStart();
  const inner = openTestRefreshWindow();
  testWithRpcScope('not-an-allowlisted-name', () => testPhysicalEnd('n', start));
  testPhysicalEnd('n', before);
  const second = inner().physical;
  assert.equal(second.get('n10s')?.crossing, 1);
  assert.equal(outer().physical.get('n10s')?.count, 1);
  assert.equal(encodeTestPhysicalSummary(new Map([['private-data', {count: 1, totalUs: 1, maxUs: 1, crossing: 0}]])), 'error');
  assert.equal(encodeTestPhysicalSummary(new Map(Array.from({length: 47}, (_, i) => [`x${i}`, {count: 1, totalUs: 1, maxUs: 1, crossing: 0}]))), 'error');
});

test('bounded complete summary survives the real decoder and rejects untrusted labels', async () => {
  const { decodeWindowsPreallocationTiming } = await import('../../../src/features/agent-backend/main/infrastructure/decodeWindowsLaunchRefusal.ts');
  const rows = new Map<string, {count: number; totalUs: number; maxUs: number; crossing: number}>();
  for (const kind of ['n', 'c']) {
    for (let category = 0; category <= 10; category++) for (const mode of ['s', 'a'])
      rows.set(`${kind}${category}${mode}`, {count: 999999999999, totalUs: 999999999999, maxUs: 999999999999, crossing: 999999999999});
    rows.set(`${kind}11u`, {count: 1, totalUs: 1, maxUs: 1, crossing: 0});
  }
  const summary = encodeTestPhysicalSummary(rows);
  const prefix = 'legacy-agent-host: windows-preallocation ';
  const line = prefix + JSON.stringify({phase: `probe-1-attr-${summary}`, elapsedMs: 1000});
  assert.ok(line.length < 4096);
  assert.ok(decodeWindowsPreallocationTiming(line));
  assert.equal(decodeWindowsPreallocationTiming(prefix + JSON.stringify({phase: 'probe-1-attr-n5s.1.2.3.0_SECRET', elapsedMs: 1000})), undefined);
});

test('bounded summary survives TEST collector without disclosing unknown data', async () => {
  const { mkdtemp, mkdir, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { readCreateCheckDiagnostics } = await import('../opencode-diagnostics/real-runtime-diagnostics.mjs');
  const root = await mkdtemp(join(tmpdir(), 'TEST-oc-'));
  try {
    const data = join(root, 'user-data'), logs = join(data, 'logs');
    await mkdir(logs, { recursive: true });
    const phase = 'probe-1-attr-c5a.1.23.23.0_n11u.2.50.30.0';
    await writeFile(join(logs, 'app-errors.ndjson'), JSON.stringify({v:1, process:'main', level:'diagnostic', namespace:'Host:WindowsLaunch', message: `Windows preallocation timing ${JSON.stringify({phase, elapsedMs: 1000})}`}) + '\n');
    const result = await readCreateCheckDiagnostics(data);
    assert.deepEqual(result.windowsPreallocationTimings, [{phase, elapsedMs: 1000}]);
  } finally { await rm(root, {recursive: true, force: true}); }
});


test('fixed fence categories count nested spans exclusively and mark pre-existing coverage', () => {
  const outside = testFenceBegin('r');
  const closePartial = openTestRefreshWindow();
  testFenceEnd(outside);
  assert.equal(encodeTestFenceSummary(closePartial()), '1-none');
  const close = openTestRefreshWindow();
  const outer = testFenceBegin('r');
  const child = testFenceBegin('t');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2);
  testFenceEnd(child);
  testFenceEnd(outer);
  const report = close();
  assert.equal(report.fences.get('r')?.count, 1);
  assert.equal(report.fences.get('t')?.count, 1);
  assert.ok((report.fences.get('t')?.totalUs ?? 0) >= 1000);
  assert.ok((report.fences.get('r')?.totalUs ?? 0) < (report.fences.get('t')?.totalUs ?? 0));
  assert.match(encodeTestFenceSummary(report), /^0-r\.1\.[0-9]+\.[0-9]+\.0_t\.1\.[0-9]+\.[0-9]+\.0$/);
});

test('closed fence category summary passes the decoder, while extra labels are rejected', async () => {
  const { decodeWindowsPreallocationTiming } = await import('../../../src/features/agent-backend/main/infrastructure/decodeWindowsLaunchRefusal.ts');
  const prefix = 'legacy-agent-host: windows-preallocation ';
  const encode = (phase: string) => prefix + JSON.stringify({phase, elapsedMs: 1000});
  assert.ok(decodeWindowsPreallocationTiming(encode('probe-3-fencat-0-m.20.300.80.0_r.2.120.100.0_t.5.24.10.0')));
  assert.ok(decodeWindowsPreallocationTiming(encode('probe-3-fencat-1-none')));
  assert.equal(decodeWindowsPreallocationTiming(encode('probe-3-fencat-0-private.20.300.80.0')), undefined);
});
