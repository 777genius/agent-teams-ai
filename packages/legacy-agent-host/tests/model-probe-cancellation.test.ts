import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtempSync, realpathSync, rmSync, readdirSync, unlinkSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { ModelProbeOwner } from '../dist/management/ModelProbeOwner.js';
import { ManagementResourceFence } from '../dist/management/ManagementResourceFence.js';
import { ManagementCommandError } from '../dist/management/commandRecords.js';

const context = '1'.repeat(64);
const request = {
  commandId: 'TEST-unstarted-probe',
  profileId: 'TEST-profile',
  configRevision: 'TEST-revision',
  providerId: 'TEST-provider',
  modelId: 'TEST-model',
  context,
};
function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-unstarted-probe-')));
  const store = new FileManagementCommandStore(root);
  let runs = 0;
  const completion = Promise.withResolvers<boolean>();
  const owner = new ModelProbeOwner({
    store,
    fence: new ManagementResourceFence(store.list()),
    assertWriter() {},
    select: () => ({
      profileId: request.profileId,
      configRevision: request.configRevision,
      selectionDigest: '2'.repeat(64),
      resourceId: '3'.repeat(64),
    }),
    prepare: () => ({
      timeoutMs: 30_000,
      run: async () => {
        runs++;
        return completion.promise;
      },
      close: async () => {
        completion.resolve(false);
        return true;
      },
    }),
  });
  t.after(async () => {
    completion.resolve(false);
    await owner.close().catch(() => {});
    rmSync(root, { recursive: true, force: true });
  });
  return { root, store, owner, runs: () => runs };
}

test('absence is not cancellation; original cancellation fences late preparation and cold replay', async (t) => {
  const f = fixture(t),
    entered = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  assert.equal(f.owner.isPreparationCancelled(request.commandId, context), false);
  assert.deepEqual([...f.store.list()], []);
  const pending = f.owner.prepareContextual(
    request.commandId,
    context,
    request,
    async (current) => {
      entered.resolve();
      await release.promise;
      if (!current()) throw new ManagementCommandError('held');
      return f.owner.start(request, current);
    }
  );
  const rejected = assert.rejects(pending, { code: 'held' });
  await entered.promise;
  assert.throws(() => f.owner.cancelUnstartedPreparation(request.commandId, '9'.repeat(64)), {
    code: 'conflict',
  });
  f.owner.cancelUnstartedPreparation(request.commandId, context);
  release.resolve();
  await rejected;
  const coldStore = new FileManagementCommandStore(f.root);
  const cold = new ModelProbeOwner({
    store: coldStore,
    fence: new ManagementResourceFence(coldStore.list()),
    assertWriter() {},
    select: () => assert.fail('No new target after cancellation'),
    prepare: () => assert.fail('No new native preparation'),
  });
  t.after(() => cold.close());
  assert.equal(cold.isPreparationCancelled(request.commandId, context), true);
  assert.throws(() => cold.isPreparationCancelled(request.commandId, '9'.repeat(64)), {
    code: 'conflict',
  });
  assert.throws(() => cold.start(request), { code: 'conflict' });
  await assert.rejects(
    cold.prepareContextual(request.commandId, context, request, async () =>
      assert.fail('No replay')
    ),
    { code: 'conflict' }
  );
  cold.cancelUnstartedPreparation(request.commandId, context);
  assert.equal(f.runs(), 0);
});

test('a missing row cannot turn an active native probe into an unstarted cancellation', (t) => {
  const f = fixture(t);
  assert.equal(f.owner.start(request).phase, 'running');
  const directory = join(f.root, 'management-commands');
  for (const name of readdirSync(directory)) unlinkSync(join(directory, name));
  assert.throws(() => f.owner.cancelUnstartedPreparation(request.commandId, context), {
    code: 'held',
  });
  assert.equal(f.store.readCancellation(request.commandId), undefined);
  assert.equal(f.runs(), 1);
});

for (const published of [false, true])
  test(`cancellation write failure ${published ? 'after' : 'before'} publication never acknowledges missing evidence`, (t) => {
    const f = fixture(t),
      write = f.store.writeCancellation.bind(f.store);
    const stub = t.mock.method(f.store, 'writeCancellation', (row: Parameters<typeof write>[0]) => {
      if (published) write(row);
      throw new Error('TEST cancellation write failed');
    });
    assert.throws(
      () => f.owner.cancelUnstartedPreparation(request.commandId, context),
      /write failed/
    );
    assert.equal(f.owner.isPreparationCancelled(request.commandId, context), published);
    stub.mock.restore();
    f.owner.cancelUnstartedPreparation(request.commandId, context);
    assert.equal(f.owner.isPreparationCancelled(request.commandId, context), true);
    assert.equal(f.runs(), 0);
  });

for (const failedResource of ['file', 'directory'] as const)
  test(
    `a real ${failedResource}-fsync failure after cancellation rename stays held until durability recovers`,
    { skip: failedResource === 'directory' && process.platform === 'win32' },
    (t) => {
      const f = fixture(t),
        sync = fs.fsyncSync;
      const directory = join(f.root, 'management-commands');
      let unavailable = true,
        failedFlushes = 0;
      const stub = t.mock.method(fs, 'fsyncSync', (fd: Parameters<typeof sync>[0]) => {
        const directoryHandle = fs.fstatSync(fd).isDirectory();
        const markerPublished = readdirSync(directory).some((name) => name.endsWith('.json'));
        if (
          unavailable &&
          markerPublished &&
          directoryHandle === (failedResource === 'directory')
        ) {
          failedFlushes++;
          throw Object.assign(new Error('TEST cancellation flush unavailable'), { code: 'EIO' });
        }
        return sync(fd);
      });
      syncBuiltinESMExports();
      try {
        assert.throws(
          () => f.owner.cancelUnstartedPreparation(request.commandId, context),
          (error: unknown) =>
            error instanceof Error &&
            'code' in error &&
            (error.code === 'EIO' || error.code === 'held')
        );
        assert.equal(readdirSync(directory).filter((name) => name.endsWith('.json')).length, 1);
        assert.throws(() => f.owner.isPreparationCancelled(request.commandId, context), {
          code: 'held',
        });
        const coldStore = new FileManagementCommandStore(f.root);
        assert.throws(() => coldStore.readCancellation(request.commandId), { code: 'held' });
        assert.throws(() => f.owner.cancelUnstartedPreparation(request.commandId, context), {
          code: 'held',
        });
        assert.ok(failedFlushes >= 4);
        unavailable = false;
        assert.equal(coldStore.readCancellation(request.commandId)?.preparationContext, context);
        assert.equal(f.owner.isPreparationCancelled(request.commandId, context), true);
        assert.equal(f.runs(), 0);
      } finally {
        stub.mock.restore();
        syncBuiltinESMExports();
      }
    }
  );
