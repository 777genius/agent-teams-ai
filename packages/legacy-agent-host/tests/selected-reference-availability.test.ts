import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectedReferenceAvailability } from '../dist/composition/selectedReferenceAvailability.js';

const reference = { sourceId: 'a'.repeat(64), revision: 'b'.repeat(64) };
const scope = { teamId: 'TEST-team', projectId: 'TEST-project', workspaceId: 'TEST-workspace' };
const cwd = '/TEST/project';
const lead = { memberId: 'lead', name: 'lead', role: 'lead' as const, settings: {} };

function fixture(overrides: { stable?: () => void } = {}) {
  const calls = { held: 0, stable: 0 };
  const check = selectedReferenceAvailability({
    sources: { assertReferenceAvailable() {} } as never,
    selected: [{ member: lead as never, original: { reference } }],
    scope,
    savedSettings: { cwd } as never,
    held: () => {
      calls.held += 1;
      throw new Error('TEST-held');
    },
    stable: overrides.stable ?? (() => void (calls.stable += 1)),
  });
  return { check: check!, calls };
}

test('a prepared reference in its own scope and cwd is available and re-proves the original', () => {
  const { check, calls } = fixture();
  check(reference, scope, cwd);
  assert.equal(calls.held, 0);
  assert.equal(calls.stable, 1);
});

test('a reference the selection never prepared is held', () => {
  const { check } = fixture();
  assert.throws(() => check({ ...reference, sourceId: 'c'.repeat(64) }, scope, cwd), /TEST-held/);
  assert.throws(() => check({ ...reference, revision: 'c'.repeat(64) }, scope, cwd), /TEST-held/);
});

test('a foreign team, project, workspace or cwd is held', () => {
  const { check } = fixture();
  for (const foreign of [
    { ...scope, teamId: 'TEST-other' },
    { ...scope, projectId: 'TEST-other' },
    { ...scope, workspaceId: 'TEST-other' },
  ])
    assert.throws(() => check(reference, foreign, cwd), /TEST-held/);
  assert.throws(() => check(reference, scope, '/TEST/elsewhere'), /TEST-held/);
});

test('losing the original after preparation fails the check', () => {
  const { check } = fixture({
    stable: () => {
      throw new Error('TEST-lost');
    },
  });
  assert.throws(() => check(reference, scope, cwd), /TEST-lost/);
});

test('a selection with no original reference holds every reference', () => {
  const check = selectedReferenceAvailability({
    sources: { assertReferenceAvailable() {} } as never,
    selected: [{ member: lead as never }],
    scope,
    savedSettings: { cwd } as never,
    held: () => {
      throw new Error('TEST-held');
    },
    stable() {},
  });
  assert.throws(() => check(reference, scope, cwd), /TEST-held/);
});
