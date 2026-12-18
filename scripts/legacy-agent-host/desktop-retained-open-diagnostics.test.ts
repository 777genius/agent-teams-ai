import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { link, mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { LEGACY_EMPTY_WORK_SYNC_FAILURE_STAGES } from '../../src/features/agent-backend/main/infrastructure/stopped-import/legacyStoppedSourceDiagnosticContract.ts';
import {
  projectHistoryImportDiagnostics,
  projectHistoryImportOutput,
  readHistoryImportDiagnostic,
  type HistoryImportDiagnosticFiles,
} from './desktop-retained-open-diagnostics.ts';

const envelope = (message: string, overrides: Record<string, unknown> = {}) => JSON.stringify({
  v: 1, t: '2026-11-18T10:00:00.000Z', level: 'diagnostic', process: 'main',
  namespace: 'RetainedLegacyOpen', appVersion: 'TEST-version', platform: 'linux', message, ...overrides,
}) + '\n';
const ordinary = envelope('TEST-private-path-token-never-projected', { namespace: 'App', level: 'warn' });

const historyWindow = { startedAtMs: Date.parse('2026-11-18T09:59:59.000Z'),
  failedAtMs: Date.parse('2026-11-18T10:00:01.000Z'), platform: 'linux' as const };
const historyFacts = { launchAbsent: true, nativeIdentityEmpty: true,
  originalReleasePresent: false, firstBlockingArtifact: 'work-sync' };
const historyPayload = { source: 'application', phase: 'prepare', category: 'native-custody-unverified',
  outcome: 'not-dispatched', prepareBoundary: 'source-describe', nativeCustody: historyFacts };
const historyLine = (fields: Record<string, unknown> = {}, outer: Record<string, unknown> = {}) =>
  envelope('Stopped Team import refusal ' + JSON.stringify({ ...historyPayload, ...fields }),
    { namespace: 'StoppedTeamImport', ...outer });
const historyObserved = { status: 'observed', phase: 'prepare', category: 'native-custody-unverified',
  outcome: 'not-dispatched', prepareBoundary: 'source-describe', nativeCustody: historyFacts };

async function privateLogs(t: TestContext, main: string) {
  const root = await mkdtemp(join(tmpdir(), 'TEST-history-import-diagnostic-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, 'userData', 'logs');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, 'app-errors.ndjson');
  await writeFile(file, main, { mode: 0o600, flag: 'wx' });
  return { root, directory, file };
}

type Identity = Awaited<ReturnType<HistoryImportDiagnosticFiles['named']>>;
type Fault = 'none' | 'open-replaced' | 'read-mutated' | 'short-read' | 'between-files' |
  'late-rotation' | 'parent-replaced' | 'read-error' | 'close-error';
function finiteFiles(fault: Fault = 'none') {
  const root = '/TEST-private', directories = [root, root + '/user-data', root + '/user-data/logs'];
  const main = directories[2] + '/app-errors.ndjson';
  const rotated = directories[2] + '/app-errors.1.ndjson';
  const content = new Map<string, Buffer>([[main, Buffer.from(historyLine())]]);
  if (fault === 'between-files') content.set(rotated, Buffer.from(ordinary));
  const calls: string[] = [];
  let changed = false, parentChanged = false, closes = 0, reads = 0;
  const identity = (path: string, opened = false): Identity => {
    const directory = directories.includes(path), bytes = content.get(path);
    if (!directory && !bytes) throw Object.assign(new Error('TEST private missing'), { code: 'ENOENT' });
    return {
      dev: 1n, ino: BigInt(directory ? directories.indexOf(path) + 1 : path === main ? 11 : 12) +
        (opened && fault === 'open-replaced' ? 100n : 0n) + (directory && parentChanged ? 100n : 0n),
      mode: directory ? 0o40700n : 0o100600n, nlink: directory ? 2n : 1n, uid: 1000n,
      size: BigInt(directory ? 64 : bytes!.length), mtimeNs: changed && (fault === 'read-mutated' || path === rotated) ? 2n : 1n,
      ctimeNs: 1n, isFile: () => !directory, isDirectory: () => directory, isSymbolicLink: () => false,
    };
  };
  const io: HistoryImportDiagnosticFiles = {
    owner: () => 1000,
    canonical: async path => { calls.push('canonical'); return path; },
    named: async path => { calls.push('named'); return identity(path); },
    async open(path) {
      calls.push('open');
      return {
        stat: async () => identity(path, true),
        async read(buffer) {
          reads++; calls.push('read');
          if (fault === 'read-error') throw new Error('TEST-private-read-error');
          const bytes = content.get(path)!;
          bytes.copy(buffer);
          if (fault === 'read-mutated' || (fault === 'between-files' && path === main)) changed = true;
          if (fault === 'parent-replaced') parentChanged = true;
          if (fault === 'late-rotation') content.set(rotated, Buffer.from(ordinary));
          return fault === 'short-read' ? bytes.length - 1 : bytes.length;
        },
        async close() { closes++; calls.push('close'); if (fault === 'close-error') throw new Error('TEST-private-close-error'); },
      };
    },
  };
  return { root, io, calls, reads: () => reads, closes: () => closes };
}

test('History actual reader closes its bounded original handles and does not read without correlation', async () => {
  const fixture = finiteFiles();
  // The injected finite ports exercise the same reader, without any runtime/process substitution.
  assert.deepEqual(await readHistoryImportDiagnostic({ root: fixture.root, window: historyWindow }, fixture.io),
    historyObserved);
  assert.equal(fixture.reads(), 1); assert.equal(fixture.closes(), 1);
  const unused = finiteFiles();
  assert.deepEqual(await readHistoryImportDiagnostic({ root: unused.root, window: undefined }, unused.io),
    { status: 'diagnostic-unknown', reason: 'not-correlated' });
  assert.deepEqual(unused.calls, []);
});

for (const fault of [
  'open-replaced', 'read-mutated', 'short-read', 'between-files', 'late-rotation', 'parent-replaced',
  'read-error', 'close-error',
] as const) test('History actual reader preserves uncertainty for ' + fault, async () => {
  const fixture = finiteFiles(fault);
  const result = await readHistoryImportDiagnostic({ root: fixture.root, window: historyWindow }, fixture.io);
  assert.equal(result.status, 'diagnostic-unknown');
  assert.equal(JSON.stringify(result).includes('TEST-private'), false);
  assert.equal(fixture.closes(), fault === 'between-files' ? 2 : 1);
  assert.ok(fixture.reads() <= (fault === 'between-files' ? 2 : 1));
  assert.equal(fixture.calls.filter(value => value === 'open').length, fixture.closes());
});

test('History projects one original-window native refusal and finite guard facts without raw log data', () => {
  assert.deepEqual(projectHistoryImportDiagnostics({ main: ordinary + historyLine(), rotated: ordinary }, historyWindow),
    historyObserved);
  for (const nativeCustody of [
    ...LEGACY_EMPTY_WORK_SYNC_FAILURE_STAGES.map(emptyWorkSyncStage => ({ ...historyFacts, emptyWorkSyncStage })),
    { ...historyFacts, firstBlockingArtifact: 'other-native' },
    { ...historyFacts, nativeIdentityEmpty: false, firstBlockingArtifact: 'not-read' },
    { ...historyFacts, launchAbsent: false, originalReleasePresent: true, firstBlockingArtifact: 'not-read' },
  ]) {
    const projected = projectHistoryImportDiagnostics({ main: historyLine({ nativeCustody }) }, historyWindow);
    assert.deepEqual(projected, { ...historyObserved, nativeCustody });
    assert.ok(Buffer.byteLength(JSON.stringify(projected)) < 512);
  }
  const result = JSON.stringify(projectHistoryImportDiagnostics({ main: ordinary + historyLine() }, historyWindow));
  assert.equal(result.includes('TEST-private'), false);
  assert.equal(result.includes('2026'), false);
  assert.ok(Buffer.byteLength(result) < 512);
});

test('History missing stale duplicate malformed and unrelated records remain unknown', () => {
  const cases: [string, string, string?][] = [
    [ordinary, 'record-absent'],
    [historyLine({}, { t: '2026-11-18T09:59:58.999Z' }), 'record-absent'],
    [historyLine() + historyLine(), 'duplicate-record'],
    [historyLine(), 'duplicate-record', historyLine()],
    [historyLine({ source: 'desktop' }), 'record-absent'],
    [historyLine({}, { process: 'renderer' }), 'foreign-record'],
    [historyLine({}, { platform: 'darwin' }), 'foreign-record'],
    [historyLine({}, { t: '2026-02-30T10:00:00.000Z' }), 'invalid-log'],
    [historyLine({ nativeCustody: { ...historyFacts, launchAbsent: 'PRIVATE' } }), 'invalid-log'],
    [historyLine({ nativeCustody: { ...historyFacts, firstBlockingArtifact: 'PRIVATE' } }), 'invalid-log'],
    [historyLine({ nativeCustody: { ...historyFacts, PRIVATE: 'secret' } }), 'invalid-log'],
    [historyLine({ nativeCustody: { ...historyFacts, emptyWorkSyncStage: 'TEST-private' } }), 'invalid-log'],
    [historyLine({ nativeCustody: { ...historyFacts, emptyWorkSyncStage: 'work-sync-root-stat/PRIVATE' } }), 'invalid-log'],
    [historyLine({ nativeCustody: { ...historyFacts, emptyWorkSyncStage: { stage: 'work-sync-root' } } }), 'invalid-log'],
    [historyLine({ nativeCustody: { ...historyFacts, firstBlockingArtifact: 'other-native', emptyWorkSyncStage: 'work-sync-root' } }), 'invalid-log'],
    [historyLine({ nativeCustody: undefined }), 'invalid-log'],
    [historyLine({ outcome: 'unknown' }), 'invalid-log'],
    [historyLine({ prepareBoundary: 'PRIVATE' }), 'invalid-log'],
    [historyLine({ PRIVATE: 'path' }), 'invalid-log'],
    [historyLine().trimEnd(), 'invalid-log'],
  ];
  for (const [main, reason, rotated] of cases)
    assert.deepEqual(projectHistoryImportDiagnostics({ main, rotated }, historyWindow),
      { status: 'diagnostic-unknown', reason });
  let accessed = 0;
  const getterWindow = Object.defineProperty({ ...historyWindow }, 'startedAtMs', { get() { accessed++; return 0; } });
  assert.deepEqual(projectHistoryImportDiagnostics({ main: historyLine() }, getterWindow),
    { status: 'diagnostic-unknown', reason: 'not-correlated' });
  assert.equal(accessed, 0);
});

const historyStreamLine = (fields: Record<string, unknown> = {}, outer: Record<string, unknown> = {}) =>
  '\nTEST_STOPPED_IMPORT_NATIVE_CUSTODY ' + JSON.stringify({ schemaVersion: 1,
    atMs: Date.parse('2026-11-18T10:00:00.000Z'), observation: { ...historyPayload, ...fields }, ...outer }) + '\n';

test('History projects only the two original delivery refusal boundaries without promoting them to authority', () => {
  for (const sourceBoundary of ['notification-facts', 'delivery-outbox'] as const) {
    const fields = { category: 'delivery-unknown', nativeCustody: undefined, sourceBoundary };
    const expected = { status: 'observed', phase: 'prepare', category: 'delivery-unknown',
      outcome: 'not-dispatched', prepareBoundary: 'source-describe', sourceBoundary };
    assert.deepEqual(projectHistoryImportDiagnostics({ main: historyLine(fields) }, historyWindow), expected);
    for (const platform of ['linux', 'darwin', 'win32'] as const) {
      const projected = projectHistoryImportOutput({ text: 'PRIVATE-output\n' + historyStreamLine(fields),
        overflow: false }, { ...historyWindow, platform });
      assert.deepEqual(projected, expected);
      assert.ok(Object.isFrozen(projected));
      assert.doesNotMatch(JSON.stringify(projected), /PRIVATE|TEST-private|2026|1763460000000/);
    }
  }
});

test('History delivery projection retains unknown for absent foreign mixed stale and duplicate evidence', () => {
  const delivery = { category: 'delivery-unknown', nativeCustody: undefined, sourceBoundary: 'delivery-outbox' };
  for (const fields of [
    { ...delivery, sourceBoundary: undefined },
    { ...delivery, sourceBoundary: 'command-facts' },
    { ...delivery, sourceBoundary: 'delivery-outbox/PRIVATE' },
    { ...delivery, sourceBoundary: { boundary: 'delivery-outbox' } },
    { ...delivery, nativeCustody: historyFacts },
    { ...delivery, category: 'held' },
    { ...delivery, outcome: 'unknown' },
    { ...delivery, PRIVATE: 'token' },
    { sourceBoundary: 'delivery-outbox' },
  ]) {
    assert.deepEqual(projectHistoryImportDiagnostics({ main: historyLine(fields) }, historyWindow),
      { status: 'diagnostic-unknown', reason: 'invalid-log' });
    assert.deepEqual(projectHistoryImportOutput({ text: historyStreamLine(fields), overflow: false }, historyWindow),
      { status: 'diagnostic-unknown', reason: 'invalid-log' });
  }
  for (const text of [historyStreamLine(delivery) + historyStreamLine(),
    historyStreamLine() + historyStreamLine(delivery),
    historyStreamLine(delivery) + historyStreamLine({ ...delivery, sourceBoundary: 'notification-facts' })])
    assert.deepEqual(projectHistoryImportOutput({ text, overflow: false }, historyWindow),
      { status: 'diagnostic-unknown', reason: 'duplicate-record' });
  assert.deepEqual(projectHistoryImportOutput({ text: historyStreamLine(delivery,
    { atMs: historyWindow.startedAtMs - 1 }), overflow: false }, historyWindow),
    { status: 'diagnostic-unknown', reason: 'record-absent' });
  assert.deepEqual(projectHistoryImportOutput({ text: historyStreamLine(delivery), overflow: true }, historyWindow),
    { status: 'diagnostic-unknown', reason: 'log-limit' });
});

test('History accepts one finite original stderr observation on Windows without reading or accepting a Windows file', () => {
  for (const emptyWorkSyncStage of LEGACY_EMPTY_WORK_SYNC_FAILURE_STAGES) {
    const text = 'PRIVATE-output-before\n' + historyStreamLine({ nativeCustody: { ...historyFacts, emptyWorkSyncStage } });
    for (const platform of ['linux', 'darwin', 'win32'] as const) {
      const output = projectHistoryImportOutput({ text, overflow: false }, { ...historyWindow, platform });
      assert.deepEqual(output, { ...historyObserved, nativeCustody: { ...historyFacts, emptyWorkSyncStage } });
      assert.ok(Object.isFrozen(output));
      assert.ok(Object.isFrozen('nativeCustody' in output && output.nativeCustody));
      assert.doesNotMatch(JSON.stringify(output), /PRIVATE|TEST-private|2026|1763460000000/);
    }
  }
  assert.deepEqual(projectHistoryImportDiagnostics({ main: historyLine({}, { platform: 'win32' }) },
    { ...historyWindow, platform: 'win32' }), { status: 'diagnostic-unknown', reason: 'unsafe-log' });
});

test('History stderr projection refuses clipped duplicate malformed overflow or uncorrelated observations', () => {
  const truncated = '\nTEST_STOPPED_IMPORT_NATIVE_CUSTODY ' + JSON.stringify({ schemaVersion: 1,
    atMs: Date.parse('2026-11-18T10:00:00.000Z'), truncated: true }) + '\n';
  const cases: [string, string, boolean?][] = [
    ['PRIVATE-output\n', 'record-absent'],
    [historyStreamLine({}, { atMs: historyWindow.startedAtMs - 1 }), 'record-absent'],
    [historyStreamLine() + historyStreamLine(), 'duplicate-record'],
    [historyStreamLine().trimEnd(), 'invalid-log'],
    [historyStreamLine({ source: 'desktop' }), 'foreign-record'],
    [historyStreamLine({ outcome: 'unknown' }), 'invalid-log'],
    [historyStreamLine({ PRIVATE: 'token' }), 'invalid-log'],
    [historyStreamLine({ nativeCustody: { ...historyFacts, firstBlockingArtifact: 'PRIVATE' } }), 'invalid-log'],
    [historyStreamLine({ nativeCustody: { ...historyFacts, PRIVATE: 'path' } }), 'invalid-log'],
    [historyStreamLine({ nativeCustody: { ...historyFacts, emptyWorkSyncStage: 'work-sync-root-shape/PRIVATE' } }), 'invalid-log'],
    [historyStreamLine({}, { PRIVATE: 'path' }), 'invalid-log'],
    [historyStreamLine({}, { schemaVersion: 2 }), 'invalid-log'],
    [historyStreamLine({}, { atMs: 'PRIVATE' }), 'invalid-log'],
    [truncated, 'log-limit'],
    [historyStreamLine() + truncated, 'log-limit'],
    [historyStreamLine({}, { atMs: historyWindow.startedAtMs - 1 }).repeat(34), 'log-limit'],
    [historyStreamLine(), 'log-limit', true],
    ['x'.repeat(2 * 1024 * 1024 + 1), 'log-limit'],
    ['TEST_STOPPED_IMPORT_NATIVE_CUSTODY ' + 'x'.repeat(1025) + '\n', 'log-limit'],
  ];
  for (const [text, reason, overflow = false] of cases)
    assert.deepEqual(projectHistoryImportOutput({ text, overflow }, { ...historyWindow, platform: 'win32' }),
      { status: 'diagnostic-unknown', reason });
  assert.deepEqual(projectHistoryImportOutput({ text: historyStreamLine(), overflow: false }, undefined),
    { status: 'diagnostic-unknown', reason: 'not-correlated' });
  let reads = 0;
  const hostile = Object.defineProperty({ overflow: false }, 'text', { get() { reads++; return historyStreamLine(); } });
  assert.deepEqual(projectHistoryImportOutput(hostile as { text: string; overflow: boolean }, historyWindow),
    { status: 'diagnostic-unknown', reason: 'invalid-log' });
  assert.equal(reads, 0);
});

test('History reads only the original user-data logs under unchanged private POSIX file policy', {
  skip: process.platform !== 'linux' && process.platform !== 'darwin',
}, async t => {
  const fixture = await privateLogs(t, historyLine({}, { platform: process.platform }));
  await rename(join(fixture.root, 'userData'), join(fixture.root, 'user-data'));
  const root = await realpath(fixture.root), directory = join(root, 'user-data', 'logs');
  const file = join(directory, 'app-errors.ndjson'), window = { ...historyWindow, platform: process.platform };
  assert.deepEqual(await readHistoryImportDiagnostic({ root, window }), historyObserved);
  await writeFile(join(directory, 'app-errors.1.ndjson'), historyLine({}, { platform: process.platform }));
  assert.deepEqual(await readHistoryImportDiagnostic({ root, window }),
    { status: 'diagnostic-unknown', reason: 'duplicate-record' });
  await rm(join(directory, 'app-errors.1.ndjson'));
  await writeFile(file, historyLine().trimEnd());
  assert.deepEqual(await readHistoryImportDiagnostic({ root, window }),
    { status: 'diagnostic-unknown', reason: 'invalid-log' });
  await writeFile(file, Buffer.alloc(2 * 1024 * 1024 + 1));
  assert.deepEqual(await readHistoryImportDiagnostic({ root, window }),
    { status: 'diagnostic-unknown', reason: 'log-limit' });
  await rm(file);
  const foreign = join(root, 'TEST-private-foreign');
  await writeFile(foreign, historyLine({}, { platform: process.platform }), { mode: 0o600 });
  await link(foreign, file);
  assert.deepEqual(await readHistoryImportDiagnostic({ root, window }),
    { status: 'diagnostic-unknown', reason: 'unsafe-log' });
  await rm(file);
  await symlink(foreign, file);
  assert.deepEqual(await readHistoryImportDiagnostic({ root, window }),
    { status: 'diagnostic-unknown', reason: 'unsafe-log' });
});

test('History does no file IO without its interval or on Windows or without an original POSIX owner', async () => {
  const fixture = finiteFiles();
  assert.deepEqual(await readHistoryImportDiagnostic({ root: fixture.root, window: undefined }, fixture.io),
    { status: 'diagnostic-unknown', reason: 'not-correlated' });
  assert.deepEqual(await readHistoryImportDiagnostic({
    root: fixture.root, window: { ...historyWindow, platform: 'win32' },
  }, fixture.io), { status: 'diagnostic-unknown', reason: 'unsafe-log' });
  assert.deepEqual(await readHistoryImportDiagnostic({
    root: fixture.root, window: historyWindow,
  }, { ...fixture.io, owner: () => undefined }), { status: 'diagnostic-unknown', reason: 'unsafe-log' });
  assert.deepEqual(fixture.calls, []);
});
