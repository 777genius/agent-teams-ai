import assert from 'node:assert/strict';
import test from 'node:test';
import { projectScheduleRunStatus } from './project-history-schedule-status.ts';

test('schedule read projection admits only declared statuses and no payload', () => {
  for (const status of ['pending', 'warming_up', 'warm', 'running', 'completed', 'dispatched',
    'skipped', 'failed', 'failed_interrupted', 'cancelled']) {
    const result = projectScheduleRunStatus([{ status, id: 'TEST-secret', prompt: 'TEST-secret' }], true);
    assert.deepEqual(result, { readObserved: true, count: 1, countTruncated: false, firstStatus: status });
    assert(!JSON.stringify(result).includes('TEST-secret'));
  }
});

test('schedule read projection refuses foreign, malformed and missing status', () => {
  for (const status of ['foreign', 'RUNNING', 'running TEST-secret', '', null, 0, {}, ['running']]) {
    assert.equal(projectScheduleRunStatus([{ status }], true).firstStatus, 'unknown');
  }
  for (const value of [null, {}, 'pending', [], [null], [{}]])
    assert.equal(projectScheduleRunStatus(value, true).firstStatus, 'unknown');
  assert.deepEqual(projectScheduleRunStatus([{ status: 'running' }], false),
    { readObserved: false, count: null, countTruncated: false, firstStatus: 'unknown' });
  assert.deepEqual(projectScheduleRunStatus(Array(65).fill({ status: 'pending' }), true),
    { readObserved: true, count: 64, countTruncated: true, firstStatus: 'pending' });
});
