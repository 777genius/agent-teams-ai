import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, openSync, realpathSync, rmSync, utimesSync, writeFileSync, writeSync, closeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { verifyRuntimeSourceExecutable } from '../dist/composition/runtimeSourceQualification.js';

import type { TestContext } from 'node:test';

const readBytes = 8 * 1024 * 1024;

function executable(t: TestContext, size: number) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-executable-digest-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'TEST-bun');
  const bytes = randomBytes(size);
  writeFileSync(path, bytes, { mode: 0o755 });
  // A later in-place write always moves mtime, even with a coarse file system clock.
  utimesSync(path, new Date(1_000_000_000_000), new Date(1_000_000_000_000));
  return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
}

test('the executable digest checks the owner once after every read, not before it again', async t => {
  const file = executable(t, 2 * readBytes + 1);
  let checks = 0;
  const verified = await verifyRuntimeSourceExecutable(file, () => { checks++; });
  // Entry, full opening check, one check after each of the 3 reads, full closing check. Before
  // this change every read was also preceded by a repeated check (1 MiB reads: 3 + 2 * 17 = 37).
  assert.equal(checks, 1 + 1 + 3 + 1);
  verified.assertCurrent();
  verified.close();
});

test('an owner lost at any check of the digest refuses it, including the check after the last read', async t => {
  const file = executable(t, 2 * readBytes + 1);
  for (let lostAt = 1; lostAt <= 6; lostAt++) {
    let checks = 0;
    await assert.rejects(verifyRuntimeSourceExecutable(file, () => {
      if (++checks === lostAt) throw new Error('TEST-owner-lost');
    }), /TEST-owner-lost/, `lost at check ${lostAt}`);
    assert.equal(checks, lostAt, 'no check runs after the refusal');
  }
});

test('bytes rewritten after they were read are refused by the closing check', async t => {
  const file = executable(t, 2 * readBytes + 1);
  let checks = 0;
  await assert.rejects(verifyRuntimeSourceExecutable(file, () => {
    // After the first read: rewrite bytes the digest already consumed, so only the closing
    // descriptor and path check can see the change.
    if (++checks === 3) {
      const fd = openSync(file.path, 'r+');
      try { writeSync(fd, randomBytes(16), 0, 16, 0); } finally { closeSync(fd); }
    }
  }), { code: 'held' });
  assert.equal(checks, 1 + 1 + 3 + 1, 'the remaining reads and the closing check still run');
});
