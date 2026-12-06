import assert from 'node:assert/strict';
import { test } from 'node:test';

import { PreparedManagementTarget } from '../dist/management/PreparedManagementTarget.js';
import type { OpenCodeManagementProfile } from '../dist/management/profile.js';

const options = { timeout: 15_000 };
const profile = (): OpenCodeManagementProfile => ({
  provider: 'opencode', profileId: 'TEST-profile', configRevision: 'TEST-revision',
  accountBinding: 'TEST-account', cwd: '/TEST/workspace',
  executable: { path: '/TEST/opencode', sha256: 'a'.repeat(64) },
  environment: { HOME: '/TEST/home', XDG_DATA_HOME: '/TEST/data', TEST_KEY: 'TEST-original-key' },
  endpoint: 'http://127.0.0.1:12345', timeoutMs: 1000,
});
const prepare = (selected: OpenCodeManagementProfile, current: () => void) =>
  PreparedManagementTarget.create(selected,
    { resourceId: 'b'.repeat(64), directories: { home: '/TEST/home', data: '/TEST/data' } },
    { version: 1, salt: '77'.repeat(16) }, current);

test('one synchronous observation reuses only its same nominal target and always checks raw equality', options, async () => {
  const selected = profile();
  let checks = 0;
  const target = await prepare(selected, () => { checks++; });
  checks = 0;
  assert.equal(target.observeCurrent(selected, () => {
    target.assertCurrent();
    target.assertMatches(structuredClone(selected));
    const foreign = structuredClone(selected);
    foreign.environment.TEST_KEY = 'TEST-foreign-key';
    assert.throws(() => target.assertMatches(foreign), { code: 'conflict' });
    return target.observeCurrent(selected, () => {
      target.assertMatches(selected);
      return true;
    });
  }), true);
  assert.equal(checks, 1);
  target.assertCurrent();
  assert.equal(checks, 2, 'the readonly scope expires before any later effect authority check');
});

test('another nominal target and a later check never inherit a thrown observation', options, async () => {
  const selected = profile();
  let firstChecks = 0, secondChecks = 0, current = true;
  const first = await prepare(selected, () => {
    firstChecks++;
    if (!current) throw new Error('TEST original writer lost');
  });
  const second = await prepare(structuredClone(selected), () => { secondChecks++; });
  firstChecks = 0; secondChecks = 0;
  const failure = new Error('TEST readonly observation failed');
  assert.throws(() => first.observeCurrent(selected, () => {
    first.assertCurrent();
    second.assertCurrent();
    throw failure;
  }), error => error === failure);
  assert.equal(firstChecks, 1);
  assert.equal(secondChecks, 1, 'the second capability performs its own full original check');
  current = false;
  assert.throws(() => first.assertCurrent(), /TEST original writer lost/u);
  assert.equal(firstChecks, 2);
  current = true;
  assert.throws(() => first.assertCurrent(), { code: 'held' });
});

test('a successful boolean cannot extend its observation across a later microtask', options, async () => {
  const selected = profile();
  let current = true, checks = 0;
  const target = await prepare(selected, () => {
    checks++;
    if (!current) throw new Error('TEST original writer lost');
  });
  checks = 0;
  assert.equal(target.observeCurrent(selected, () => {
    target.assertMatches(selected);
    return true;
  }), true);
  assert.equal(checks, 1);
  await Promise.resolve();
  current = false;
  assert.throws(() => target.assertCurrent(), /TEST original writer lost/u);
  assert.equal(checks, 2);
});
