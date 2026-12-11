import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';

import { recentRealpathSync } from '../dist/adapters/fs/recentRealpath.js';

test('recent realpath matches realpath, reuses a fresh result and then re-resolves', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-recent-realpath-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const real = join(root, 'real');
  const other = join(root, 'other');
  const link = join(root, 'link');
  mkdirSync(real);
  mkdirSync(other);
  symlinkSync(real, link);

  assert.equal(recentRealpathSync(real), real);
  assert.equal(recentRealpathSync(link), real);
  // The result is reused only for a very short window, so a retargeted link is seen afterwards.
  rmSync(link);
  symlinkSync(other, link);
  assert.equal(recentRealpathSync(link), real);
  await delay(300);
  assert.equal(recentRealpathSync(link), other);
});

test('recent realpath never caches a failure', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-recent-realpath-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const missing = join(root, 'missing');
  assert.throws(() => recentRealpathSync(missing), { code: 'ENOENT' });
  mkdirSync(missing);
  assert.equal(recentRealpathSync(missing), missing);
});
