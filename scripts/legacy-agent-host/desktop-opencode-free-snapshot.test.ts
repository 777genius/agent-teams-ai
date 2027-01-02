import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { test } from 'node:test';

import { readFreeSnapshotModel } from './desktop-opencode-free-snapshot.ts';

test('only the pinned snapshot with explicit zero pricing proves the test model', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-opencode-snapshot-')));
  try {
    const server = join(root, 'server.js');
    const core = join(root, 'node_modules/@opencode/core');
    const chunk = join(core, 'dist/chunks/location-akfw3dm8.js');
    await mkdir(join(core, 'dist/chunks'), { recursive: true });
    await writeFile(server, '');
    await writeFile(join(core, 'package.json'), JSON.stringify({ name: '@opencode/core', version: '2.1.4',
      exports: { './*': { import: './dist/*.js', types: './dist/types/*.d.ts' } } }));
    await writeFile(join(core, 'dist/models-dev.js'), '');
    const price = { input: 0, output: 0, cache_read: 0, cache_write: 0 };
    const stage = async (cost: unknown) => {
      const snapshot = { opencode: { models: { 'TEST-model': { cost } } } };
      const data = Buffer.from(`var snapshot_default = ${JSON.stringify(JSON.stringify(snapshot))};`);
      await writeFile(chunk, data);
      const manifest = Buffer.from(JSON.stringify({ files: [{
        path: relative(root, chunk), bytes: data.length, sha256: createHash('sha256').update(data).digest('hex'),
      }] }));
      await writeFile(join(root, 'opencode-v2-engine-manifest.json'), manifest);
      return createHash('sha256').update(manifest).digest('hex');
    };
    let manifestSha = await stage(price);
    assert.equal((await readFreeSnapshotModel(root, server, 'TEST-model', manifestSha)).modelId, 'TEST-model');
    manifestSha = await stage({ ...price, output: 1 });
    await assert.rejects(readFreeSnapshotModel(root, server, 'TEST-model', manifestSha));
    manifestSha = await stage({ input: 0, output: 0 });
    await assert.rejects(readFreeSnapshotModel(root, server, 'TEST-model', manifestSha));
    manifestSha = await stage(price);
    await writeFile(chunk, 'var snapshot_default = "{}";');
    await assert.rejects(readFreeSnapshotModel(root, server, 'TEST-model', manifestSha));
  } finally { await rm(root, { recursive: true, force: true }); }
});
