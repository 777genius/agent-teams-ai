import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createDesktopScheduleHistoryObservation,
  createDesktopStandaloneScheduleHistoryObservation,
  projectDesktopStandaloneScheduleHistoryFailure,
} from './desktop-schedule-history-observation.ts';

type Row = Record<string, unknown>;
const schedule = Object.freeze({ id: 'TEST-schedule', status: 'active', cronExpression: '10 9 * * * *',
  timezone: 'UTC', nextRunAt: '2026-11-20T09:00:10.000Z', launchConfig: { prompt: 'TEST private prompt' } });

test('keeps automatic failed/skipped history after manual success without replacing the original read', () => {
  const proof: Row = {}, observer = createDesktopScheduleHistoryObservation(proof, schedule, 'TEST-manual');
  const manual = Object.freeze({ id: 'TEST-manual', scheduleId: schedule.id, status: 'dispatched',
    linkedTaskId: 'TEST-task', unknown: { secret: 'TEST omitted' } });
  const before = Object.freeze([manual]);
  assert.equal(observer.observe(before), before);
  const automatic = { id: 'TEST-automatic', scheduleId: schedule.id, status: 'skipped',
    summary: 'Previous task is still active', linkedTaskId: 'TEST-task' };
  const after = Object.freeze([automatic, manual]);
  assert.equal(observer.observe(after), after);
  const evidence = proof.automaticScheduleObservation as Row;
  assert.equal(evidence.armedAt, observer.armedAt);
  assert.ok(Number.isFinite(Date.parse(observer.armedAt)));
  assert.equal(evidence.reads, 2);
  assert.equal(evidence.totalRuns, 2);
  assert.equal(evidence.captureFailed, false);
  assert.deepEqual(evidence.schedule, { id: schedule.id, status: 'active', cronExpression: schedule.cronExpression,
    timezone: 'UTC', nextRunAt: schedule.nextRunAt });
  assert.deepEqual(evidence.original, { id: 'TEST-manual' });
  assert.deepEqual(evidence.runs, [automatic, { id: manual.id, scheduleId: schedule.id,
    status: 'dispatched', linkedTaskId: 'TEST-task' }]);
  automatic.summary = 'TEST later mutation';
  assert.equal((evidence.runs as Row[])[0]!.summary, 'Previous task is still active');
  assert.equal(JSON.stringify(evidence).includes('TEST private prompt'), false);
  assert.equal(JSON.stringify(evidence).includes('TEST omitted'), false);
});

test('bounds the last history snapshot and marks truncation without altering the returned rows', () => {
  const proof: Row = {}, observer = createDesktopScheduleHistoryObservation(proof, schedule, 'TEST-manual');
  const runs = Array.from({ length: 50 }, (_, index) => Object.freeze({ id: `TEST-run-${index}`,
    status: 'failed', error: 'x'.repeat(4096), summary: 'TEST summary', unselected: 'y'.repeat(100_000) }));
  assert.equal(observer.observe(Object.freeze(runs)), runs);
  const evidence = proof.automaticScheduleObservation as Row, captured = evidence.runs as Row[];
  assert.equal(evidence.totalRuns, 50);
  assert.equal(evidence.overflow, true);
  assert.equal(captured.length, evidence.limit);
  assert.equal(captured.length, 8);
  assert.equal(String(captured[0]!.error).length, 512);
  assert.deepEqual(captured[0]!.truncatedFields, ['error']);
  assert.equal(runs[0]!.error.length, 4096);
  assert.equal(JSON.stringify(evidence).includes('yyy'), false);
  observer.observe([]);
  assert.equal(evidence.reads, 2);
  assert.equal(evidence.totalRuns, 0);
  assert.equal(evidence.overflow, false);
  assert.deepEqual(evidence.runs, []);
});

test('preserves the original result if diagnostic projection itself fails', () => {
  const proof: Row = {}, observer = createDesktopScheduleHistoryObservation(proof, schedule, 'TEST-manual');
  const runs = [Object.defineProperty({}, 'id', { get() { throw new Error('TEST unreadable diagnostic'); } })];
  assert.equal(observer.observe(runs), runs);
  const evidence = proof.automaticScheduleObservation as Row;
  assert.equal(evidence.captureFailed, true);
  assert.equal(evidence.totalRuns, null);
  assert.equal(evidence.lastReadAt, null);
});

test('classifies only the same original failed standalone row without retaining its error', () => {
  const proof: Row = {}, observer = createDesktopStandaloneScheduleHistoryObservation(proof);
  const project = () => projectDesktopStandaloneScheduleHistoryFailure({ emulatedRuntimeUiProof: proof });
  for (const code of ['invalid-binding', 'binding-conflict', 'budget-blocked', 'unavailable',
    'hold', 'shutting-down', 'forbidden']) {
    const runs = Object.freeze([Object.freeze({ status: 'failed', exitCode: null,
      error: `Backend routing: ${code}`, id: 'TEST-private-run', summary: 'TEST-private-summary' })]);
    assert.equal(observer.observe(runs), runs);
    assert.deepEqual(project().failure, { exitCodeKind: 'none', reason: `routing-${code}` });
    assert.equal(JSON.stringify(proof).includes('Backend routing:'), false);
    assert.equal(JSON.stringify(proof).includes('TEST-private'), false);
  }
  const run = { status: 'failed', exitCode: null,
    error: 'Original scheduled run requires cleanup confirmation; it was not restarted' };
  observer.observe([run]); run.error = 'TEST-private-later'; run.exitCode = null;
  assert.deepEqual(project().failure, { exitCodeKind: 'none', reason: 'cleanup-unconfirmed' });
  const retained = proof.standaloneScheduleHistory as Row;
  assert.equal(Object.isFrozen(retained.failure), true);
  observer.clear(); assert.equal(project().failure, undefined);
});

test('standalone error classification rejects unknown text, partial matches and unsafe exit codes', () => {
  const proof: Row = {}, observer = createDesktopStandaloneScheduleHistoryObservation(proof);
  const project = () => projectDesktopStandaloneScheduleHistoryFailure({ emulatedRuntimeUiProof: proof });
  for (const error of ['Backend routing: hold /TEST-private-path', ' Backend routing: hold',
    'Backend routing: hold\n', 'TEST-private-token'.repeat(4096), { toString() { assert.fail(); } }]) {
    observer.observe([{ status: 'failed', error, exitCode: 1 }]);
    assert.deepEqual(project().failure, { exitCodeKind: 'nonzero', reason: 'unknown' });
    assert.equal(JSON.stringify(proof).includes('TEST-private'), false);
    assert.ok(Buffer.byteLength(JSON.stringify(project())) <= 512);
  }
  for (const [exitCode, kind] of [[undefined, 'unknown'], [null, 'none'], [0, 'zero'],
    [-1, 'nonzero'], [Number.NaN, 'unknown'], [Number.POSITIVE_INFINITY, 'unknown'],
    [1.5, 'unknown'], [Number.MAX_SAFE_INTEGER + 1, 'unknown'], ['1', 'unknown']] as const) {
    observer.observe([{ status: 'failed', exitCode }]);
    assert.equal(project().failure?.exitCodeKind, kind);
  }
});

test('standalone failure fields do not invoke accessors, select multiple rows or survive other statuses', () => {
  const proof: Row = {}, observer = createDesktopStandaloneScheduleHistoryObservation(proof);
  const project = () => projectDesktopStandaloneScheduleHistoryFailure({ emulatedRuntimeUiProof: proof });
  let reads = 0;
  const row = Object.defineProperties({ status: 'failed' }, {
    error: { get() { reads++; throw new Error('TEST-private-error'); } },
    exitCode: { get() { reads++; throw new Error('TEST-private-exit'); } },
  });
  const original = [row]; assert.equal(observer.observe(original), original);
  assert.deepEqual(project().failure, { exitCodeKind: 'unknown', reason: 'unknown' });
  for (const status of ['running', 'completed', 'skipped', 'failed_interrupted']) {
    observer.observe([Object.create(row, { status: { value: status } })]);
    assert.equal(project().failure, undefined);
  }
  observer.observe([row, row]); assert.equal(project().failure, undefined);
  assert.equal(reads, 0);
});

test('standalone failure projection revalidates the closed reason and exit-code class', () => {
  const secret = 'TEST-private-mutated-reason', proof: Row = {};
  const project = () => projectDesktopStandaloneScheduleHistoryFailure({ emulatedRuntimeUiProof: proof });
  for (const failure of [{ reason: secret, exitCodeKind: 'none' },
    { reason: 'routing-hold', exitCodeKind: secret },
    Object.defineProperty({}, 'reason', { get() { assert.fail('No accessor invocation'); } })]) {
    proof.standaloneScheduleHistory = { cardinality: 'single', runStatus: 'failed', failure };
    assert.equal(project().cardinality, 'unknown');
    assert.equal(JSON.stringify(project()).includes(secret), false);
  }
  proof.standaloneScheduleHistory = { cardinality: 'single', runStatus: 'completed',
    failure: { reason: 'routing-hold', exitCodeKind: 'none' } };
  assert.equal(project().cardinality, 'unknown');
  proof.standaloneScheduleHistory = { cardinality: 'single', runStatus: 'failed' };
  assert.equal(project().runStatus, 'failed', 'Old snapshots without the optional projection still work');
});
