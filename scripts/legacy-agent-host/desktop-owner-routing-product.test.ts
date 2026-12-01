import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import { captureDesktopOwnerRoutingProduct } from './desktop-owner-routing-product-census.ts';
import { waitForDesktopOwnerBackupStartup } from './desktop-owner-routing-fixture.ts';

import type { TestContext } from 'node:test';

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'TEST-owner-product-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'hoststore');
  const destination = join(root, 'snapshot');
  const owner = join(source, 'teams/test-team/.host-owner');
  await mkdir(join(owner, 'commands'), { recursive: true });
  await writeFile(join(owner, 'state.json'), '{"ready":true}');
  await writeFile(join(owner, 'commands/original.json'), '{"commandId":"TEST-original"}');
  return { source, destination, owner };
}

async function removeAfterEnumeration<T>(source: string, path: string, run: () => Promise<T>) {
  const original = fs.promises.readdir;
  let removed = false;
  const mocked = test.mock.method(
    fs.promises,
    'readdir',
    async (directory: string, options: { recursive?: boolean; withFileTypes: true }) => {
      const entries = await original(directory, options);
      const observedParent = options.recursive ? source : dirname(path);
      if (directory === observedParent && !removed) {
        removed = true;
        await rm(path, { recursive: true });
      }
      return entries;
    }
  );
  syncBuiltinESMExports();
  try {
    const result = await run();
    assert.equal(removed, true, 'original namespace changed after physical enumeration');
    return result;
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
}

test('owner product census prunes exact transient authority sidecars before descent', async (t) => {
  const f = await fixture(t);
  const token = '10000000-0000-4000-8000-000000000001';
  for (const name of ['authority.lock', 'authority.lock.candidate-123-' + token])
    await writeFile(join(f.owner, name), '123\n1\n' + token + '\n');
  const malformed = 'authority.lock.candidate-123-' + 'f'.repeat(36);
  await writeFile(join(f.owner, malformed), 'ordinary malformed lookalike retained');
  const gate = join(f.owner, 'authority.lock-transition-v2');
  for (const path of [gate, gate + '.candidate-123-' + token]) {
    await mkdir(path);
    await writeFile(
      join(path, 'owner-123-' + token),
      'file-lock-transition-v2\n123\n' + token + '\n'
    );
  }
  await writeFile(join(f.source, 'authority.lock'), 'ordinary product with same basename');
  const files = await removeAfterEnumeration(f.source, gate, () =>
    captureDesktopOwnerRoutingProduct(f.source, f.destination)
  );
  assert.deepEqual(files.map((file) => file.path).sort(), [
    'authority.lock',
    'teams/test-team/.host-owner/' + malformed,
    'teams/test-team/.host-owner/commands/original.json',
    'teams/test-team/.host-owner/state.json',
  ]);
  for (const file of files)
    assert.deepEqual(
      await readFile(join(f.destination, file.path)),
      await readFile(join(f.source, file.path))
    );
});

test('owner product census excludes exact board locks even when they disappear after enumeration', async (t) => {
  const f = await fixture(t);
  const boardDir = dirname(f.owner);
  const token = '10000000-0000-4000-8000-000000000001';
  const lock = join(boardDir, 'board-state.lock');
  await writeFile(lock, '123\n1\n' + token + '\n');
  await writeFile(lock + '.candidate-123-' + token, '123\n1\n' + token + '\n');
  const gate = join(boardDir, 'board-state.lock-transition-v2');
  for (const name of [gate, gate + '.candidate-123-' + token]) {
    await mkdir(name);
    await writeFile(join(name, 'owner-123-' + token), 'file-lock-transition-v2\n');
  }
  const malformed = 'board-state.lock.candidate-123-' + 'f'.repeat(36);
  await writeFile(join(boardDir, malformed), 'ordinary lookalike');
  const files = await removeAfterEnumeration(f.source, lock, () =>
    captureDesktopOwnerRoutingProduct(f.source, f.destination)
  );
  assert.deepEqual(files.map((file) => file.path), [
    'teams/test-team/' + malformed,
    'teams/test-team/.host-owner/commands/original.json',
    'teams/test-team/.host-owner/state.json',
  ].sort());
});

test('owner product census rejects a directory masquerading as a board lock', async (t) => {
  const f = await fixture(t);
  await mkdir(join(dirname(f.owner), 'board-state.lock'));
  await assert.rejects(captureDesktopOwnerRoutingProduct(f.source, f.destination));
});

for (const disappearing of ['member.lock.candidate', 'member.lock-transition-v2.candidate'])
  test(`owner product census excludes exact transient Runtime ${disappearing}`, async (t) => {
    const f = await fixture(t);
    const runtimeRelative = 'runtime-sessions/' + 'a'.repeat(64);
    const runtime = join(f.source, runtimeRelative);
    const token = '10000000-0000-4000-8000-000000000001';
    const candidateSuffix = '-123-' + token;
    await mkdir(runtime, { recursive: true });
    await writeFile(join(runtime, 'original.json'), '{"custody":"owned"}');
    for (const name of ['member.lock', 'member.lock.candidate' + candidateSuffix])
      await writeFile(join(runtime, name), '123\n1\n' + token + '\n');
    for (const name of ['member.lock-transition-v2', 'member.lock-transition-v2.candidate' + candidateSuffix]) {
      await mkdir(join(runtime, name));
      await writeFile(join(runtime, name, 'owner-123-' + token), 'file-lock-transition-v2\n');
    }
    const malformed = 'member.lock.candidate-123-' + 'f'.repeat(36);
    await writeFile(join(runtime, malformed), 'ordinary malformed lookalike retained');
    for (const directory of [f.source, join(f.source, 'runtime-sessions/not-a-member-digest')]) {
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, 'member.lock'), 'ordinary product with same basename');
    }
    const files = await removeAfterEnumeration(
      f.source,
      join(runtime, disappearing + candidateSuffix),
      () => captureDesktopOwnerRoutingProduct(f.source, f.destination)
    );
    assert.deepEqual(files.map((file) => file.path), [
      'member.lock',
      runtimeRelative + '/' + malformed,
      runtimeRelative + '/original.json',
      'runtime-sessions/not-a-member-digest/member.lock',
      'teams/test-team/.host-owner/commands/original.json',
      'teams/test-team/.host-owner/state.json',
    ].sort());
    for (const file of files)
      assert.deepEqual(
        await readFile(join(f.destination, file.path)),
        await readFile(join(f.source, file.path))
      );
  });

for (const kind of ['file', 'directory', 'symlink'] as const)
  test(`owner product census rejects wrong-type ${kind} Runtime sidecars`, async (t) => {
    const f = await fixture(t);
    const runtime = join(f.source, 'runtime-sessions', 'b'.repeat(64));
    await mkdir(runtime, { recursive: true });
    if (kind === 'file') await writeFile(join(runtime, 'member.lock-transition-v2'), 'not a gate');
    if (kind === 'directory') await mkdir(join(runtime, 'member.lock'));
    if (kind === 'symlink') await symlink(join(f.owner, 'state.json'), join(runtime, 'member.lock'));
    await assert.rejects(captureDesktopOwnerRoutingProduct(f.source, f.destination));
  });

test('owner product census refuses a missing canonical Runtime record after enumeration', async (t) => {
  const f = await fixture(t);
  const runtime = join(f.source, 'runtime-sessions', 'c'.repeat(64));
  await mkdir(runtime, { recursive: true });
  const record = join(runtime, 'd'.repeat(64) + '.json');
  await writeFile(record, '{"custody":"owned"}');
  await assert.rejects(
    removeAfterEnumeration(f.source, record, () =>
      captureDesktopOwnerRoutingProduct(f.source, f.destination)
    ),
    { code: 'ENOENT' }
  );
});

test('owner product census still refuses a missing ordinary product after enumeration', async (t) => {
  const f = await fixture(t);
  await assert.rejects(
    removeAfterEnumeration(f.source, join(f.owner, 'state.json'), () =>
      captureDesktopOwnerRoutingProduct(f.source, f.destination)
    ),
    { code: 'ENOENT' }
  );
});

for (const kind of ['file', 'directory', 'symlink'] as const)
  test(`owner product census rejects wrong-type ${kind} authority sidecars`, async (t) => {
    const f = await fixture(t);
    if (kind === 'file')
      await writeFile(join(f.owner, 'authority.lock-transition-v2'), 'not a gate');
    if (kind === 'directory') await mkdir(join(f.owner, 'authority.lock'));
    if (kind === 'symlink')
      await symlink(join(f.owner, 'state.json'), join(f.owner, 'authority.lock'));
    await assert.rejects(captureDesktopOwnerRoutingProduct(f.source, f.destination));
  });

async function backupStartupFixture(t: TestContext) {
  const f = await fixture(t);
  const baseline = join(dirname(f.source), 'previous-product');
  const binding = { backendId: 'TEST-owner-b', teamId: 'TEST-team-b', teamName: 'test-team' };
  const startedAtMs = Date.now();
  const old = new Date(startedAtMs - 1000).toISOString();
  const current = new Date(startedAtMs).toISOString();
  const manifest = {
    teamName: binding.teamName,
    identityId: binding.teamId,
    status: 'active',
    firstBackupAt: old,
    lastBackupAt: old,
    hostOwner: {
      binding,
      held: [],
      resources: {
        'config.json': { sha256: 'a'.repeat(64), ownerVersion: 'b'.repeat(64) },
      },
    },
  };
  const registry = {
    version: 1,
    teams: {
      [binding.teamName]: {
        teamName: binding.teamName,
        identityId: binding.teamId,
        status: 'active',
        lastBackupAt: old,
      },
    },
  };
  for (const root of [baseline, f.source]) {
    await mkdir(join(root, 'backups/teams/test-team'), { recursive: true });
    await writeFile(join(root, 'backups/teams/test-team/manifest.json'), JSON.stringify(manifest));
    await writeFile(join(root, 'backups/registry.json'), JSON.stringify(registry));
  }
  return {
    root: dirname(f.source),
    baseline,
    binding,
    startedAtMs,
    current,
    manifest,
    registry,
    manifestPath: join(f.source, 'backups/teams/test-team/manifest.json'),
    registryPath: join(f.source, 'backups/registry.json'),
  };
}

test('owner isolation waits for current-epoch manifest and matching final registry publication', async (t) => {
  const f = await backupStartupFixture(t);
  const original = fs.promises.readFile;
  let reads = 0;
  const mocked = test.mock.method(
    fs.promises,
    'readFile',
    async (...args: Parameters<typeof original>) => {
      if (args[0] === f.manifestPath) {
        reads++;
        if (reads === 2)
          await writeFile(
            f.manifestPath,
            JSON.stringify({ ...f.manifest, lastBackupAt: f.current })
          );
        if (reads === 3)
          await writeFile(
            f.registryPath,
            JSON.stringify({
              ...f.registry,
              teams: {
                [f.binding.teamName]: {
                  ...f.registry.teams[f.binding.teamName],
                  lastBackupAt: f.current,
                },
              },
            })
          );
      }
      return original(...args);
    }
  );
  syncBuiltinESMExports();
  try {
    let currentChecks = 0;
    const result = await waitForDesktopOwnerBackupStartup({
      ...f,
      deadline: Date.now() + 5000,
      assertCurrent: () => {
        currentChecks++;
      },
    });
    assert.equal(
      result.observations,
      3,
      'old epoch and manifest-only publication are not readiness'
    );
    assert.equal(currentChecks, 3);
    assert.equal(result.lastBackupAt, f.current);
    assert.deepEqual(result.binding, f.binding);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
});

for (const corruption of ['identity', 'held-resource', 'resource-version'] as const)
  test(`owner startup observer refuses ${corruption} drift instead of hiding it from the census`, async (t) => {
    const f = await backupStartupFixture(t);
    const manifest = structuredClone({ ...f.manifest, lastBackupAt: f.current });
    if (corruption === 'identity') manifest.hostOwner.binding.backendId = 'TEST-other-owner';
    if (corruption === 'held-resource') (manifest.hostOwner.held as string[]).push('config.json');
    if (corruption === 'resource-version')
      manifest.hostOwner.resources['config.json'].ownerVersion = 'c'.repeat(64);
    await writeFile(f.manifestPath, JSON.stringify(manifest));
    await assert.rejects(
      waitForDesktopOwnerBackupStartup({
        ...f,
        deadline: Date.now() + 5000,
        assertCurrent() {
          // No renderer exists in this isolated retained-file corruption check.
        },
      })
    );
  });
