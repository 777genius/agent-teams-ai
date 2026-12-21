import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { desktopDevEnvironment, desktopDevNode } from './desktop-dev-node.ts';

test('dev Node is explicit and exactly pinned, and takes precedence in app PATH', () => {
  if (process.versions.node === '26.15.1') assert.equal(desktopDevNode(undefined), process.execPath);
  else assert.throws(() => desktopDevNode(undefined), /absolute Desktop dev Node/);
  assert.throws(() => desktopDevNode('relative/node'));
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-desktop-dev-node-')));
  try {
    const wrong = join(dir, 'node');
    writeFileSync(wrong, '#!/bin/sh\necho v24.21.0\n', { mode: 0o700 });
    assert.throws(() => desktopDevNode(wrong), /exactly 26\.15\.1/);
    writeFileSync(wrong, '#!/bin/sh\necho v26.15.1\n', { mode: 0o700 });
    const selected = desktopDevNode(wrong);
    assert.equal(desktopDevEnvironment({ PATH: '/host/bin:/usr/bin', HOME: dir }, dir, selected, '/TEST/pnpm.js').PATH,
      `${dir}/dev-bin:${dir}/bin:${dirname(selected)}:/host/bin:/usr/bin`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
