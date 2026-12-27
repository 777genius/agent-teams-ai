import assert from 'node:assert/strict';
import { existsSync, promises as fsPromises } from 'node:fs';
import { lstat, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { atomicCreateAsync } from '../dist/review/io/atomicCreate.js';
import type { TestContext } from 'node:test';

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'TEST-atomic-create-staging-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, target: join(root, 'credential.txt') };
}

test('custom staging publishes the same completed file and retires its temporary link', async (t) => {
  const { root, target } = await fixture(t);
  const bytes = Buffer.from('TEST-only\0binary\ncredential-данные', 'utf8');
  const entered = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  let stagingIdentity: { dev: number; ino: number } | undefined;
  let publishedIdentity: { dev: number; ino: number } | undefined;
  const pending = atomicCreateAsync(target, bytes, {
    async writeStaging(temporaryPath, received) {
      assert.equal(dirname(temporaryPath), root);
      assert.match(basename(temporaryPath), /^\.review-create\.[a-f0-9-]+\.tmp$/u);
      assert.equal(received, bytes);
      await writeFile(temporaryPath, received, { flag: 'wx', mode: 0o600 });
      const stat = await lstat(temporaryPath);
      stagingIdentity = { dev: stat.dev, ino: stat.ino };
      entered.resolve();
      await gate.promise;
    },
    onPublished(identity) {
      publishedIdentity = identity;
    },
  });
  // Handle the original operation before awaiting the worker's entry signal.
  const settled = pending.then(
    (identity) => ({ ok: true as const, identity }),
    (error: unknown) => ({ ok: false as const, error })
  );
  try {
    const first = await Promise.race([
      entered.promise.then(() => 'staged' as const),
      settled.then(() => 'settled' as const),
    ]);
    assert.equal(first, 'staged');
    assert.equal(existsSync(target), false);
    assert.equal(publishedIdentity, undefined);
  } finally {
    gate.resolve();
    await settled;
  }
  const result = await pending;
  assert.deepEqual(result, stagingIdentity);
  assert.deepEqual(publishedIdentity, stagingIdentity);
  const published = await lstat(target);
  assert.deepEqual({ dev: published.dev, ino: published.ino }, stagingIdentity);
  assert.equal(published.nlink, 1);
  assert.deepEqual(await readFile(target), bytes);
  assert.deepEqual(await readdir(root), ['credential.txt']);
});

test('custom staging keeps no-replace publication and cleans up after a target collision', async (t) => {
  const { root, target } = await fixture(t);
  await writeFile(target, 'TEST original credential', { flag: 'wx', mode: 0o600 });
  await assert.rejects(
    atomicCreateAsync(target, 'TEST replacement credential', {
      async writeStaging(temporaryPath, data) {
        await writeFile(temporaryPath, data, { flag: 'wx', mode: 0o600 });
      },
    }),
    { code: 'EEXIST' }
  );
  assert.equal(await readFile(target, 'utf8'), 'TEST original credential');
  assert.deepEqual(await readdir(root), ['credential.txt']);
});

test('custom staging failure removes its incomplete file without publishing', async (t) => {
  const { root, target } = await fixture(t);
  const failure = new Error('TEST staging write failed');
  await assert.rejects(
    atomicCreateAsync(target, 'TEST credential', {
      async writeStaging(temporaryPath) {
        await writeFile(temporaryPath, 'TEST incomplete', { flag: 'wx', mode: 0o600 });
        throw failure;
      },
    }),
    (error: unknown) => error === failure
  );
  assert.equal(existsSync(target), false);
  assert.deepEqual(await readdir(root), []);
});

test('custom staging cannot bypass a mutation guard, including through an untyped caller', async (t) => {
  const { root } = await fixture(t);
  const mkdir = t.mock.method(fsPromises, 'mkdir');
  const unlink = t.mock.method(fsPromises, 'unlink');
  let guardCalls = 0;
  let writerCalls = 0;
  const invalid = {
    assertCurrent() {
      guardCalls += 1;
    },
    async writeStaging() {
      writerCalls += 1;
    },
  };
  await assert.rejects(
    // @ts-expect-error JavaScript callers can bypass the mutually exclusive options.
    atomicCreateAsync(join(root, 'uncreated', 'credential.txt'), 'TEST credential', invalid),
    /cannot replace guarded file creation/u
  );
  assert.equal(guardCalls, 0);
  assert.equal(writerCalls, 0);
  assert.equal(mkdir.mock.callCount(), 0);
  assert.equal(unlink.mock.callCount(), 0);
  assert.equal(existsSync(join(root, 'uncreated')), false);
});
