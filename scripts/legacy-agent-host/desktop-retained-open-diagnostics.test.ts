import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { link, mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import {
  LEGACY_EMPTY_WORK_SYNC_FAILURE_STAGES,
  LEGACY_STOPPED_SOURCE_DIAGNOSTIC_BOUNDARIES,
  LEGACY_STOPPED_OWNER_FACT_NAMES,
} from '../../src/features/agent-backend/main/infrastructure/stopped-import/retainedLegacyOpenDiagnosticContract.ts';
import {
  projectHistoryImportDiagnostics,
  projectHistoryImportOutput,
  projectRetainedOpenDiagnostics,
  readHistoryImportDiagnostic,
  readRetainedOpenDiagnostic,
  readRetainedStartupDiagnostic,
  type RetainedOpenDiagnosticBinding,
  type RetainedOpenDiagnosticFiles,
} from './desktop-retained-open-diagnostics.ts';
import { retainedOpenCodeLaunchExpression, RETAINED_OPENCODE_LAUNCH_TIMEOUT_MS } from './desktop-retained-opencode-launch.ts';

const binding: RetainedOpenDiagnosticBinding = {
  mainPid: 321, teamName: 'test-retained-opencode-v1', intentId: 'TEST-coexist-retained-original-once',
};
const operationHash = (value = binding) =>
  createHash('sha256').update(JSON.stringify(['open', value.teamName, value.intentId])).digest('hex');
const payload = (overrides: Record<string, unknown> = {}) => ({
  v: 1, mainPid: binding.mainPid, operationHash: operationHash(),
  phase: 'source-capture', category: 'unavailable', outcome: 'not-dispatched', ...overrides,
});
const envelope = (message: string, overrides: Record<string, unknown> = {}) => JSON.stringify({
  v: 1, t: '2026-11-18T10:00:00.000Z', level: 'diagnostic', process: 'main',
  namespace: 'RetainedLegacyOpen', appVersion: 'TEST-version', platform: 'linux', message, ...overrides,
}) + '\n';
const line = (overrides: Record<string, unknown> = {}) => envelope(JSON.stringify(payload(overrides)));
const observed = { status: 'observed', phase: 'source-capture', category: 'unavailable', outcome: 'not-dispatched' };
const ordinary = envelope('TEST-private-path-token-never-projected', { namespace: 'App', level: 'warn' });

test('retained open projection binds exact original Main and intent and emits only closed result fields', () => {
  const result = projectRetainedOpenDiagnostics({ main: ordinary + line(), rotated: ordinary }, binding);
  assert.deepEqual(result, observed);
  assert.deepEqual(Object.keys(result).sort(), ['category', 'outcome', 'phase', 'status']);
  assert.equal(JSON.stringify(result).includes('TEST-private'), false);
  assert.equal(JSON.stringify(result).includes(String(binding.mainPid)), false);
  assert.equal(JSON.stringify(result).includes(operationHash()), false);
});

test('retained open projection preserves the two distinct original call identities', () => {
  const second = { ...binding, intentId: 'TEST-coexist-retained-after-stop-once' };
  assert.notEqual(operationHash(second), operationHash());
  assert.deepEqual(projectRetainedOpenDiagnostics({ main: line({ operationHash: operationHash(second) }) }, second), observed);
  assert.deepEqual(projectRetainedOpenDiagnostics({ main: line() }, second),
    { status: 'diagnostic-unknown', reason: 'foreign-record' });
});

test('retained owner evidence survives the closed log projection with finite counts only', () => {
  const original = { phase: 'coordinator-admission', category: 'owner-active' };
  for (const count of [1, Number.MAX_SAFE_INTEGER, 'invalid']) {
    const ownerFacts = LEGACY_STOPPED_OWNER_FACT_NAMES.map(name => ({ name, count }));
    assert.deepEqual(projectRetainedOpenDiagnostics({ main: line({ ...original, ownerFacts }) }, binding),
      { status: 'observed', ...original, outcome: 'not-dispatched', ownerFacts });
  }
  assert.deepEqual(projectRetainedOpenDiagnostics({ main: line(original) }, binding),
    { status: 'observed', ...original, outcome: 'not-dispatched' });
});

test('retained owner evidence rejects malformed counters names duplicates and unrelated phases', () => {
  const original = { phase: 'coordinator-admission', category: 'owner-active' };
  const valid = { name: 'runtime.provisioning', count: 1 };
  const owners: unknown[] = [
    null, {}, [], [valid, valid], Array.from({ length: 35 }, () => valid),
    [{ ...valid, name: 'PRIVATE-team' }], [{ ...valid, extra: 'PRIVATE-token' }],
    ...[0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '1', 'PRIVATE-count', null, true]
      .map(count => [{ ...valid, count }]),
  ];
  for (const ownerFacts of owners)
    assert.deepEqual(projectRetainedOpenDiagnostics({ main: line({ ...original, ownerFacts }) }, binding),
      { status: 'diagnostic-unknown', reason: 'invalid-log' });
  for (const invalid of [{ phase: 'runtime-capture' }, { category: 'source-unreadable' }])
    assert.deepEqual(projectRetainedOpenDiagnostics({
      main: line({ ...original, ...invalid, ownerFacts: [valid] }),
    }, binding), { status: 'diagnostic-unknown', reason: 'invalid-log' });
});

test('retained owner evidence is read from the original durable log after cleanup', async (t) => {
  const ownerFacts = [{ name: 'lifecycle.pendingTimers', count: 2 },
    { name: 'background.initialization', count: 1 }];
  const original = { phase: 'coordinator-admission', category: 'owner-active', ownerFacts };
  const logs = await privateLogs(t, line(original));
  assert.deepEqual(await readRetainedOpenDiagnostic({ root: logs.root, binding }),
    { status: 'observed', ...original, outcome: 'not-dispatched' });
});

test('retained source boundary is finite and restricted to the original unreadable admission', () => {
  const original = { phase: 'coordinator-admission', category: 'source-unreadable' };
  for (const sourceBoundary of LEGACY_STOPPED_SOURCE_DIAGNOSTIC_BOUNDARIES) {
    assert.deepEqual(projectRetainedOpenDiagnostics({ main: line({ ...original, sourceBoundary }) }, binding),
      { status: 'observed', ...original, outcome: 'not-dispatched', sourceBoundary });
  }
  for (const value of [
    { ...original, sourceBoundary: 'TEST-private-path' },
    { ...original, sourceBoundary: null }, { ...original, sourceBoundary: 1 },
    { ...original, sourceBoundary: 'config-read', phase: 'runtime-capture' },
    { ...original, sourceBoundary: 'config-read', category: 'native-custody-unverified' },
    { ...original, sourceBoundary: 'config-read', rawError: 'TEST-private' },
  ]) {
    const result = projectRetainedOpenDiagnostics({ main: line(value) }, binding);
    assert.deepEqual(result, { status: 'diagnostic-unknown', reason: 'invalid-log' });
    assert.equal(JSON.stringify(result).includes('TEST-private'), false);
  }
});

test('retained open projection refuses foreign process hash envelope or platform instead of choosing a record', () => {
  for (const value of [
    line({ mainPid: 320 }), line({ operationHash: 'b'.repeat(64) }),
    envelope(JSON.stringify(payload()), { process: 'renderer' }),
    envelope(JSON.stringify(payload()), { platform: 'darwin' }),
    envelope(JSON.stringify(payload()), { level: 'error' }),
  ]) {
    assert.deepEqual(projectRetainedOpenDiagnostics({ main: value }, binding),
      { status: 'diagnostic-unknown', reason: 'foreign-record' });
    assert.equal(projectRetainedOpenDiagnostics({ main: value + line() }, binding).status, 'diagnostic-unknown');
  }
});

test('retained open projection refuses duplicates in one file or across rotation', () => {
  for (const input of [{ main: line() + line() }, { main: line(), rotated: line() }])
    assert.deepEqual(projectRetainedOpenDiagnostics(input, binding),
      { status: 'diagnostic-unknown', reason: 'duplicate-record' });
});

test('retained open payload is closed and cannot project raw error fields or future enum values', () => {
  const values = [
    payload({ phase: 'not-closed' }), payload({ category: 'TEST-private-token' }),
    payload({ outcome: 'published' }), payload({ mainPid: '321' }),
    payload({ operationHash: 'A'.repeat(64) }), payload({ v: 2 }),
    payload({ message: 'TEST-private-path' }), payload({ reason: 'TEST-secret' }),
    { v: 1, mainPid: 321, operationHash: operationHash(), category: 'unavailable', outcome: 'unknown' },
  ];
  for (const value of values) {
    const result = projectRetainedOpenDiagnostics({ main: envelope(JSON.stringify(value)) }, binding);
    assert.deepEqual(result, { status: 'diagnostic-unknown', reason: 'invalid-log' });
    assert.equal(JSON.stringify(result).includes('TEST-'), false);
  }
});

test('retained open projection refuses partial malformed and duplicate-key JSON without exposing bytes', () => {
  const duplicates = JSON.stringify(payload()).replace('{"v":1,', '{"v":1,"v":1,');
  for (const main of [
    line().trimEnd(), '\n', '{"TEST-private":\n', envelope('{"TEST-private":'),
    envelope(duplicates), line().replace('{"v":1,', '{"v":1,"v":1,'),
    envelope(JSON.stringify(payload()), { rawPath: 'TEST-private' }),
  ]) assert.deepEqual(projectRetainedOpenDiagnostics({ main }, binding),
    { status: 'diagnostic-unknown', reason: 'invalid-log' });
});

test('retained open log byte line and combined record limits never trim into a qualifying suffix', () => {
  const compact = envelope('', { namespace: 'App' });
  for (const input of [
    { main: 'x'.repeat(2 * 1024 * 1024 + 1) },
    { main: compact.repeat(4096), rotated: compact.repeat(4097) },
  ]) assert.deepEqual(projectRetainedOpenDiagnostics(input, binding),
    { status: 'diagnostic-unknown', reason: 'log-limit' });
  assert.deepEqual(projectRetainedOpenDiagnostics({
    main: envelope('x'.repeat(64 * 1024), { namespace: 'App' }) + line(),
  }, binding), { status: 'diagnostic-unknown', reason: 'invalid-log' });
});

test('retained open absent records and invalid bindings stay unknown with no getter or coercion calls', () => {
  let accessed = 0;
  const bad = Object.defineProperty({ ...binding }, 'intentId', { get() { accessed++; return binding.intentId; } });
  assert.deepEqual(projectRetainedOpenDiagnostics({ main: line() }, bad),
    { status: 'diagnostic-unknown', reason: 'not-correlated' });
  const coercion = { ...binding, intentId: { toString() { accessed++; return binding.intentId; } } };
  assert.deepEqual(projectRetainedOpenDiagnostics({ main: line() }, coercion as unknown as RetainedOpenDiagnosticBinding),
    { status: 'diagnostic-unknown', reason: 'not-correlated' });
  const logs = Object.defineProperty({}, 'main', { get() { accessed++; return line(); } });
  assert.deepEqual(projectRetainedOpenDiagnostics(logs as { main: string }, binding),
    { status: 'diagnostic-unknown', reason: 'invalid-log' });
  assert.equal(accessed, 0);
  assert.deepEqual(projectRetainedOpenDiagnostics({ main: ordinary }, binding),
    { status: 'diagnostic-unknown', reason: 'record-absent' });
});

async function privateLogs(t: TestContext, main: string = line()) {
  const root = await mkdtemp(join(tmpdir(), 'TEST-retained-open-diagnostic-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, 'userData', 'logs');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, 'app-errors.ndjson');
  await writeFile(file, main, { mode: 0o600, flag: 'wx' });
  return { root, directory, file };
}

test('retained open reader uses actual fresh private regular files and optional original rotation', {
  skip: process.platform !== 'linux',
}, async t => {
  const fixture = await privateLogs(t);
  assert.deepEqual(await readRetainedOpenDiagnostic({ root: fixture.root, binding }), observed);
  await writeFile(join(fixture.directory, 'app-errors.1.ndjson'), ordinary, { mode: 0o600, flag: 'wx' });
  assert.deepEqual(await readRetainedOpenDiagnostic({ root: fixture.root, binding }), observed);
  await writeFile(join(fixture.directory, 'app-errors.1.ndjson'), line(), { mode: 0o600 });
  assert.deepEqual(await readRetainedOpenDiagnostic({ root: fixture.root, binding }),
    { status: 'diagnostic-unknown', reason: 'duplicate-record' });
});

test('retained open reader refuses actual symlink and hardlink files without adopting their contents', {
  skip: process.platform !== 'linux',
}, async t => {
  for (const kind of ['symlink', 'hardlink'] as const) {
    const fixture = await privateLogs(t), target = join(fixture.root, 'TEST-other.ndjson');
    await writeFile(target, line(), { mode: 0o600, flag: 'wx' });
    await rm(fixture.file);
    if (kind === 'symlink') await symlink(target, fixture.file);
    else await link(target, fixture.file);
    assert.deepEqual(await readRetainedOpenDiagnostic({ root: fixture.root, binding }),
      { status: 'diagnostic-unknown', reason: 'unsafe-log' });
  }
});

test('retained open reader refuses an actual symlink directory and missing main log', {
  skip: process.platform !== 'linux',
}, async t => {
  const fixture = await privateLogs(t);
  await rm(fixture.file);
  assert.deepEqual(await readRetainedOpenDiagnostic({ root: fixture.root, binding }),
    { status: 'diagnostic-unknown', reason: 'missing-log' });
  const target = join(fixture.root, 'TEST-other-logs');
  await mkdir(target, { mode: 0o700 });
  await writeFile(join(target, 'app-errors.ndjson'), line(), { mode: 0o600, flag: 'wx' });
  await rm(fixture.directory, { recursive: true });
  await symlink(target, fixture.directory);
  assert.deepEqual(await readRetainedOpenDiagnostic({ root: fixture.root, binding }),
    { status: 'diagnostic-unknown', reason: 'unsafe-log' });
});

test('retained open reader rejects actual partial and oversized private files', {
  skip: process.platform !== 'linux',
}, async t => {
  const fixture = await privateLogs(t, line().trimEnd());
  assert.deepEqual(await readRetainedOpenDiagnostic({ root: fixture.root, binding }),
    { status: 'diagnostic-unknown', reason: 'invalid-log' });
  await writeFile(fixture.file, Buffer.alloc(2 * 1024 * 1024 + 1), { mode: 0o600 });
  assert.deepEqual(await readRetainedOpenDiagnostic({ root: fixture.root, binding }),
    { status: 'diagnostic-unknown', reason: 'log-limit' });
  await writeFile(fixture.file, Buffer.from([0xff]), { mode: 0o600 });
  assert.deepEqual(await readRetainedOpenDiagnostic({ root: fixture.root, binding }),
    { status: 'diagnostic-unknown', reason: 'unreadable-log' });
});

type Identity = Awaited<ReturnType<RetainedOpenDiagnosticFiles['named']>>;
type Fault = 'none' | 'open-replaced' | 'read-mutated' | 'short-read' | 'between-files' |
  'late-rotation' | 'parent-replaced' | 'read-error' | 'close-error';
function finiteFiles(fault: Fault = 'none', startup?: Buffer) {
  const root = '/TEST-private', directories = [root, root + '/userData', root + '/userData/logs'];
  const main = startup === undefined ? directories[2] + '/app-errors.ndjson' : root + '/coexistence-app-0.log';
  const rotated = directories[2] + '/app-errors.1.ndjson';
  const content = new Map<string, Buffer>([[main, startup ?? Buffer.from(line())]]);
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
  const io: RetainedOpenDiagnosticFiles = {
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

test('retained open actual reader closes its bounded original handles and does not read without correlation', async () => {
  const fixture = finiteFiles();
  // The injected finite ports exercise the same reader, without any runtime/process substitution.
  assert.deepEqual(await readRetainedOpenDiagnostic({ root: fixture.root, binding }, fixture.io), observed);
  assert.equal(fixture.reads(), 1); assert.equal(fixture.closes(), 1);
  const unused = finiteFiles();
  assert.deepEqual(await readRetainedOpenDiagnostic({ root: unused.root, binding: undefined }, unused.io),
    { status: 'diagnostic-unknown', reason: 'not-correlated' });
  assert.deepEqual(unused.calls, []);
});

for (const fault of [
  'open-replaced', 'read-mutated', 'short-read', 'between-files', 'late-rotation', 'parent-replaced',
  'read-error', 'close-error',
] as const) test('retained open actual reader preserves uncertainty for ' + fault, async () => {
  const fixture = finiteFiles(fault);
  const result = await readRetainedOpenDiagnostic({ root: fixture.root, binding }, fixture.io);
  assert.equal(result.status, 'diagnostic-unknown');
  assert.equal(JSON.stringify(result).includes('TEST-private'), false);
  assert.equal(fixture.closes(), fault === 'between-files' ? 2 : 1);
  assert.ok(fixture.reads() <= (fault === 'between-files' ? 2 : 1));
  assert.equal(fixture.calls.filter(value => value === 'open').length, fixture.closes());
});

const caller = readFileSync(new URL('./desktop-retained-opencode-coexistence.native.ts', import.meta.url), 'utf8');
const finalStart = caller.indexOf('  finally {\n    if (app && legacySubmitted && !legacyStopped)');
const finalEnd = caller.indexOf('\n});', finalStart);
assert.ok(finalStart > 0 && finalEnd > finalStart, 'unique actual original cleanup boundary');
const finalBody = caller.slice(finalStart, finalEnd);

function finalCaller(options: { failure?: Error; cleanupError?: Error; diagnosticError?: boolean;
  consoleError?: boolean; saveError?: Error; correlated?: boolean; nativeDebt?: boolean } = {}) {
  const calls: string[] = [], cleanupErrors: unknown[] = [], proof: Record<string, unknown> = {};
  const primary = options.failure, lines: unknown[][] = [];
  const ports = {
    assert, app: {
      async call() { calls.push('stop'); return null; },
      async cleanup() { calls.push('app-cleanup'); return true; },
    },
    legacySubmitted: true, legacyStopped: false, legacyTeam: binding.teamName, literal: JSON.stringify,
    model: { async close() { calls.push('model-close'); if (options.cleanupError) throw options.cleanupError; } },
    natives: [{ pid: 42 }], originalLinuxProcessPresent(identity: unknown) {
      calls.push('native-absence'); assert.deepEqual(identity, { pid: 42 }); return options.nativeDebt === true;
    },
    fixture: { root: '/TEST-private' }, processBaseline: [],
    async testNamespaceLinuxProcesses() { calls.push('namespace'); return []; },
    cleanupErrors, proof, passed: !primary, failure: primary,
    retainedOpenAttempt: options.correlated === false ? undefined : binding,
    async readRetainedOpenDiagnostic(input: { root: string; binding: RetainedOpenDiagnosticBinding | undefined }) {
      calls.push('diagnostic');
      assert.equal(input.binding, options.correlated === false ? undefined : binding);
      if (options.diagnosticError) throw new Error('TEST-private-diagnostic-error');
      return input.binding ? observed : { status: 'diagnostic-unknown', reason: 'not-correlated' };
    },
    console: { error(...args: unknown[]) { calls.push('report'); lines.push(args); if (options.consoleError) throw new Error('TEST-private-sink'); } },
    async save() { calls.push('save'); if (options.saveError) throw options.saveError; },
  };
  const run = () => new Function(...Object.keys(ports),
    'return (async()=>{ let cleanup=false; try {} ' + finalBody + '\n})()')(...Object.values(ports)) as Promise<void>;
  return { run, calls, cleanupErrors, proof, lines };
}

test('actual retained final block observes only after all original cleanup and rethrows the same primary failure', async () => {
  const error = new Error('TEST-original-open-failure'), fixture = finalCaller({ failure: error });
  await assert.rejects(fixture.run(), value => value === error);
  assert.deepEqual(fixture.calls, ['stop', 'app-cleanup', 'model-close', 'native-absence', 'namespace', 'diagnostic', 'report', 'save']);
  assert.deepEqual(fixture.proof.retainedOpenDiagnostic, observed);
  assert.equal(fixture.proof.status, 'FAIL');
  assert.equal(JSON.stringify(fixture.lines).includes('operationHash'), false);
});

test('actual retained final block preserves primary plus cleanup AggregateError and original save precedence', async () => {
  const error = new Error('TEST-original'), cleanup = new Error('TEST-cleanup'), save = new Error('TEST-save');
  const combined = finalCaller({ failure: error, cleanupError: cleanup });
  await assert.rejects(combined.run(), value => value instanceof AggregateError &&
    value.message === 'coexistence and cleanup failed' && value.errors[0] === error && value.errors[1] === cleanup);
  assert.deepEqual(combined.cleanupErrors, [cleanup]);
  assert.equal(combined.proof.status, 'FAIL');
  const saved = finalCaller({ failure: error, cleanupError: cleanup, saveError: save });
  await assert.rejects(saved.run(), value => value === save);
  assert.deepEqual(saved.calls, ['stop', 'app-cleanup', 'model-close', 'native-absence', 'namespace', 'diagnostic', 'report', 'save']);
});

test('actual retained final block cannot let a closed diagnostic erase original native cleanup debt', async () => {
  const error = new Error('TEST-original'), fixture = finalCaller({ failure: error, nativeDebt: true });
  await assert.rejects(fixture.run(), value => value instanceof AggregateError &&
    value.errors[0] === error && value.errors[1] === fixture.cleanupErrors[0]);
  assert.equal(fixture.cleanupErrors.length, 1);
  assert.equal(fixture.proof.status, 'FAIL');
  assert.deepEqual(fixture.proof.retainedOpenDiagnostic, observed);
  assert.deepEqual(fixture.calls, ['stop', 'app-cleanup', 'model-close', 'native-absence', 'namespace', 'diagnostic', 'report', 'save']);
});

test('actual retained final block cannot replace original failures with reader or output exceptions', async () => {
  for (const option of [{ diagnosticError: true }, { consoleError: true }]) {
    const error = new Error('TEST-original'), fixture = finalCaller({ failure: error, ...option });
    await assert.rejects(fixture.run(), value => value === error);
    assert.deepEqual(fixture.cleanupErrors, []);
    assert.equal(fixture.calls.at(-1), 'save');
  }
});

test('actual retained final block does not diagnose success or borrow a binding for an unrelated later failure', async () => {
  const success = finalCaller();
  await success.run();
  assert.deepEqual(success.calls, ['stop', 'app-cleanup', 'model-close', 'native-absence', 'namespace', 'save']);
  assert.equal(success.proof.retainedOpenDiagnostic, undefined);
  const error = new Error('TEST-later-failure'), later = finalCaller({ failure: error, correlated: false });
  await assert.rejects(later.run(), value => value === error);
  assert.deepEqual(later.proof.retainedOpenDiagnostic, { status: 'diagnostic-unknown', reason: 'not-correlated' });
});

test('both actual retained callsites keep one original expression and clear binding only on successful await', async () => {
  for (const [intentId, name] of [
    ['TEST-coexist-retained-original-once', 'retainedLaunch'],
    ['TEST-coexist-retained-after-stop-once', 'relaunched'],
  ]) {
    const marker = "    retainedOpenAttempt = { mainPid: app.electron.pid, teamName: legacyTeam, intentId: '" + intentId + "' };";
    const start = caller.indexOf(marker), end = caller.indexOf('    assert.equal(typeof ' + name + '.runId', start);
    assert.ok(start > 0 && end > start && caller.indexOf(marker, start + 1) === -1);
    const body = caller.slice(start, end), error = new Error('TEST-original-call');
    for (const rejected of [false, true]) {
      const calls: [string, number][] = [];
      const app = { electron: { pid: 321 }, async call(expression: string, timeout: number) {
        calls.push([expression, timeout]); if (rejected) throw error; return { runId: 'TEST-run' };
      } };
      const run = new Function('app', 'legacyTeam', 'legacyProject', 'retainedOpenCodeLaunchExpression',
        'RETAINED_OPENCODE_LAUNCH_TIMEOUT_MS',
        'return (async()=>{let retainedOpenAttempt;try{' + body +
        '}catch(error){return {binding:retainedOpenAttempt,error}}return {binding:retainedOpenAttempt}})()');
      const result = await run(app, binding.teamName, '/TEST-project', retainedOpenCodeLaunchExpression,
        RETAINED_OPENCODE_LAUNCH_TIMEOUT_MS) as { binding?: RetainedOpenDiagnosticBinding; error?: unknown };
      assert.equal(calls.length, 1);
      assert.deepEqual(calls[0], [retainedOpenCodeLaunchExpression({ intentId: intentId!, request: {
        teamName: binding.teamName, cwd: '/TEST-project', providerId: 'opencode', model: 'test-legacy/TEST-model',
        skipPermissions: true, runtimeSelectionVersion: 1,
      } }), 240_000]);
      assert.deepEqual(result.binding, rejected ? { ...binding, intentId } : undefined);
      assert.equal(result.error, rejected ? error : undefined);
    }
  }
});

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

test('first startup snapshot projects only closed classes from the original merged log', async () => {
  const text = '\x1b[31mFATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\x1b[0m\r\n' +
    'Error [ERR_MODULE_NOT_FOUND]: PRIVATE-module\nerror during build: PRIVATE-build\n' +
    'SyntaxError: PRIVATE-syntax\nTypeError: PRIVATE-type\nPRIVATE-path /PRIVATE/token\n';
  const f = finiteFiles('none', Buffer.from(text));
  const output = await readRetainedStartupDiagnostic(f.root, f.io);
  assert.deepEqual(output, { source: 'original-epoch0-merged-stdout-stderr', window: 'post-first-start-rejection',
    atomicWithFailure: false, establishesCauseOrEffects: false, status: 'observed',
    reportedKinds: ['heap-limit', 'module-resolution', 'build-error', 'syntax-error', 'type-error'] });
  assert.ok(Object.isFrozen(output)); assert.ok(Object.isFrozen('reportedKinds' in output && output.reportedKinds));
  assert.equal(f.reads(), 1); assert.equal(f.closes(), 1);
  assert.doesNotMatch(JSON.stringify(output), /PRIVATE|TEST-private/);
  assert.ok(Buffer.byteLength('TEST retained startup diagnostic ' + JSON.stringify(output)) <= 1024);
});

test('startup whole-file and complete-line boundaries never truncate into a reported class', async () => {
  for (const [bytes, expected] of [
    [Buffer.from(('x'.repeat(63) + '\n').repeat(4096)), 'record-absent'],
    [Buffer.alloc(256 * 1024 + 1), 'log-limit'],
    [Buffer.from('TypeError:' + 'x'.repeat(4086) + '\n'), 'observed'],
    [Buffer.from('TypeError:' + 'x'.repeat(4087) + '\n'), 'log-limit'],
    [Buffer.from('\n'.repeat(4097)), 'log-limit'],
    [Buffer.from('TypeError: PRIVATE-without-newline'), 'invalid-log'],
    [Buffer.from([0xff, 0x0a]), 'unreadable-log'],
  ] as const) {
    const f = finiteFiles('none', bytes), result = await readRetainedStartupDiagnostic(f.root, f.io);
    assert.equal('reason' in result ? result.reason : result.status, expected);
    assert.ok(f.reads() <= 1); assert.equal(f.closes(), f.reads());
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE|TEST-private/);
  }
});

for (const fault of ['open-replaced', 'read-mutated', 'short-read', 'parent-replaced',
  'read-error', 'close-error'] as const)
  test('startup snapshot preserves unknown on original file fault: ' + fault, async () => {
    const f = finiteFiles(fault, Buffer.from('TypeError: PRIVATE\n'));
    const result = await readRetainedStartupDiagnostic(f.root, f.io);
    assert.equal(result.status, 'diagnostic-unknown'); assert.equal(f.closes(), 1);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE|TEST-private/);
  });

test('startup snapshot cannot read without private original root and file ownership', async () => {
  for (const field of ['root', 'owner', 'mode', 'uid', 'nlink', 'canonical'] as const) {
    const f = finiteFiles('none', Buffer.from('TypeError: PRIVATE\n')), named = f.io.named;
    if (field === 'owner') f.io.owner = () => undefined;
    if (field === 'canonical') f.io.canonical = async () => '/PRIVATE-foreign';
    f.io.named = async path => {
      const row = await named(path); if (row.isDirectory()) return row;
      return { ...row, ...(field === 'mode' ? { mode: 0o100644n } : {}),
        ...(field === 'uid' ? { uid: 1001n } : {}), ...(field === 'nlink' ? { nlink: 2n } : {}) };
    };
    const result = await readRetainedStartupDiagnostic(field === 'root' ? undefined : f.root, f.io);
    assert.equal(result.status, 'diagnostic-unknown'); assert.equal(f.reads(), 0);
    assert.equal(f.calls.includes('open'), false);
  }
});

test('startup snapshot uses one actual private fixed file and refuses its links or absence', {
  skip: process.platform !== 'linux',
}, async t => {
  const f = await privateLogs(t), path = join(f.root, 'coexistence-app-0.log');
  assert.equal((await readRetainedStartupDiagnostic(f.root)).status, 'diagnostic-unknown');
  await writeFile(path, 'TypeError: PRIVATE\n', { mode: 0o600, flag: 'wx' });
  assert.equal((await readRetainedStartupDiagnostic(f.root)).status, 'observed');
  const original = join(f.root, 'PRIVATE-original.log'); await rename(path, original);
  for (const kind of ['hardlink', 'symlink'] as const) {
    if (kind === 'hardlink') await link(original, path); else await symlink(original, path);
    assert.equal((await readRetainedStartupDiagnostic(f.root)).status, 'diagnostic-unknown');
    await rm(path);
  }
});

test('actual first-start catch retains success and exact original rejection despite observer faults', async () => {
  const start = caller.indexOf('    app = await start(0, legacyEnvironment).catch(');
  const end = caller.indexOf('\n    const hostKey', start);
  assert.ok(start > 0 && end > start && caller.indexOf('    app = await start(0, legacyEnvironment).catch(', start + 1) === -1);
  const body = caller.slice(start, end);
  for (const mode of ['success', 'refusal', 'reader-error', 'sink-error'] as const) {
    const original = new Error('PRIVATE-original'), env = {}, value = Object.freeze({ original: true });
    let starts = 0, reads = 0, writes = 0;
    const run = () => new Function('start', 'legacyEnvironment', 'root', 'readRetainedStartupDiagnostic', 'console',
      'return (async () => { let app;\n' + body + '\nreturn app; })();')(
      async (epoch: number, actual: unknown) => { starts++; assert.equal(epoch, 0); assert.equal(actual, env);
        if (mode !== 'success') throw original; return value; }, env, '/TEST-private',
      async () => { reads++; if (mode === 'reader-error') throw new Error('PRIVATE-reader'); return { status: 'diagnostic-unknown' }; },
      { error: () => { writes++; if (mode === 'sink-error') throw new Error('PRIVATE-sink'); } }
    ) as Promise<unknown>;
    if (mode === 'success') assert.equal(await run(), value);
    else await assert.rejects(run(), error => error === original);
    assert.equal(starts, 1); assert.equal(reads, mode === 'success' ? 0 : 1);
    assert.equal(writes, mode === 'success' || mode === 'reader-error' ? 0 : 1);
  }
});
