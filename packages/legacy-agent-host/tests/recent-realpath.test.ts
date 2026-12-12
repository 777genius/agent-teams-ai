import assert from 'node:assert/strict';
import fs, { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { recentRealpathSync } from '../dist/adapters/fs/recentRealpath.js';

test('canonical path reads observe each result and failure without a freshness window', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-recent-realpath-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const real = join(root, 'real');
  const other = join(root, 'other');
  mkdirSync(real);
  mkdirSync(other);
  const original = fs.realpathSync;
  const originalNative = fs.realpathSync.native;
  let observation: string | undefined = real;
  const observed =
    (resolve: typeof originalNative) =>
    (...args: Parameters<typeof originalNative>) => {
      if (args[0] !== real) return resolve(...args);
      if (observation === undefined)
        throw Object.assign(new Error('TEST canonical path unavailable'), { code: 'ENOENT' });
      return observation;
    };
  // Mock native first: mocking realpathSync wraps the same function object.
  t.mock.method(fs.realpathSync, 'native', observed(originalNative));
  t.mock.method(fs, 'realpathSync', observed(original));
  t.mock.method(process.hrtime, 'bigint', () => 1_000_000_000n);
  syncBuiltinESMExports();
  try {
    assert.equal(recentRealpathSync(real), real);
    observation = other;
    assert.equal(recentRealpathSync(real), other);
    observation = undefined;
    assert.throws(() => recentRealpathSync(real), { code: 'ENOENT' });
    observation = real;
    assert.equal(recentRealpathSync(real), real);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test('recent realpath never caches a failure', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-recent-realpath-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const missing = join(root, 'missing');
  assert.throws(() => recentRealpathSync(missing), { code: 'ENOENT' });
  mkdirSync(missing);
  assert.equal(recentRealpathSync(missing), missing);
});
