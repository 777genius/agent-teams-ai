import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';

import { captureDesktopOwnerRoutingProduct } from './desktop-owner-routing-product-census.ts';
import {
  prepareDesktopOwnerRoutingContinuation,
  prepareDesktopOwnerRoutingSource,
  waitForDesktopOwnerBackupStartup,
} from './desktop-owner-routing-fixture.ts';
import { digest, prepareDesktopBackendFixture } from './desktop-backend-fixture.ts';
import { prepareDesktopCrossTeamUiFixture } from './desktop-cross-team-ui-smoke.ts';
import { desktopClaudeSha256, readDesktopTaskBoardFixture } from './desktop-claude-native-selection.ts';
import { prepareDesktopOversizedCommentUiFixture } from './desktop-oversized-comment-ui-smoke.ts';
import { acquireProfileWriterLease, ProfileWriterUnavailable } from '../../packages/legacy-agent-host/dist/adapters/profile/ProfileWriterLease.js';
import { teamCommandPath } from '../../packages/legacy-agent-host/dist/team/commandEntries.js';
import { createTeamHost } from '../../packages/legacy-agent-host/dist/composition/TeamHost.js';
import { readTeamHostProfile } from '../../packages/legacy-agent-host/dist/composition/readProfile.js';
import { captureProfileOriginalAsync } from '../../packages/legacy-agent-host/dist/owned-process/readCapturedProfile.js';

import type { TestContext } from 'node:test';

async function originalBoardFixture(t: TestContext) {
  const repo = await realpath(join(import.meta.dirname, '../..'));
  const f = await prepareDesktopBackendFixture(repo, {
    seedUiTask: true,
    pnpmEntry: process.env.LEGACY_DESKTOP_PNPM_PATH ??
      join(dirname(process.execPath), '../lib/node_modules/corepack/dist/pnpm.js'),
  });
  const originalRoot = f.root;
  t.after(() => rm(originalRoot, { recursive: true, force: true }));
  return f;
}

async function originalRoutingFixture(t: TestContext) {
  const f = await originalBoardFixture(t);
  const repo = await realpath(join(import.meta.dirname, '../..'));
  const nativePackage = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}`;
  const overlay = await prepareDesktopCrossTeamUiFixture(f.root, {
    node: f.node,
    executable: {
      path: await realpath(join(repo, 'node_modules/.pnpm',
        `${nativePackage.replace('/', '+')}@0.3.305`, 'node_modules', nativePackage, 'claude')),
      sha256: desktopClaudeSha256(),
    },
  }, f.pins);
  Object.assign(f.pins, overlay.pins);
  Object.assign(f.appEnvironment, overlay.appEnvironment);
  return prepareDesktopOwnerRoutingSource(f);
}

test('owner continuation retains original scalar pins before the first asynchronous read', async (t) => {
  const f = await originalRoutingFixture(t);
  const original = { root: f.root, profile: f.profilePath, descriptor: f.descriptorPath,
    environment: { ...f.appEnvironment }, pins: { ...f.pins } };
  const preparing = prepareDesktopOwnerRoutingContinuation(f);
  f.root = join(original.root, 'TEST-retargeted');
  f.profilePath = join(f.root, 'wrong-profile.json');
  f.descriptorPath = join(f.root, 'wrong-descriptor.json');
  f.pins.profileSha256 = '0'.repeat(64);
  f.pins.descriptorSha256 = '1'.repeat(64);
  f.appEnvironment.HOME = join(original.root, 'wrong-home');
  const prepared = await preparing;
  t.after(() => rm(prepared.bRoot, { recursive: true, force: true }));
  assert.equal(digest(prepared.originalProfileBytes), original.pins.profileSha256);
  assert.equal(digest(prepared.originalDescriptorBytes), original.pins.descriptorSha256);
  assert.deepEqual(prepared.observeUnopenedRuntime(), prepared.unopenedRuntimeBeforeContinuation);
  const writer = prepared.holdOriginalWriter();
  writer.assertCurrent();
  writer.release();
  const installed = await prepared.install('default-b', prepared.switched);
  assert.deepEqual(installed.environment, {
    ...original.environment, AGENT_TEAMS_BACKEND_DESCRIPTOR_SHA256: installed.sha256,
  });
  assert.equal(digest(await readFile(original.descriptor)), installed.sha256);
  assert.equal(fs.existsSync(f.descriptorPath), false);
  // Restore only the fixture's cleanup coordinate; the observer keeps its captured original.
  f.root = original.root;
});

test('exposed continuation buffers cannot redefine the original physical profile identity', async (t) => {
  const f = await originalRoutingFixture(t);
  const prepared = await prepareDesktopOwnerRoutingContinuation(f);
  t.after(() => rm(prepared.bRoot, { recursive: true, force: true }));
  const original = await readFile(f.profilePath);
  prepared.originalProfileBytes.fill(0);
  prepared.originalDescriptorBytes.fill(0);
  assert.deepEqual(prepared.observeUnopenedRuntime(), prepared.unopenedRuntimeBeforeContinuation);
  assert.deepEqual(await readFile(f.profilePath), original);
  await writeFile(f.profilePath, Buffer.from(original.toString('utf8').replace('TEST-human', 'TEST-other')));
  assert.throws(() => prepared.observeUnopenedRuntime());
  assert.throws(() => prepared.holdOriginalWriter());
});

test('original owner outage retains both physical profiles and refuses only A writer startup', async (t) => {
  const f = await originalRoutingFixture(t);
  const prepared = await prepareDesktopOwnerRoutingContinuation(f);
  t.after(() => rm(prepared.bRoot, { recursive: true, force: true }));
  const installed = await prepared.install('unavailable-a', prepared.switched);
  const descriptor = await captureProfileOriginalAsync({
    path: f.descriptorPath, sha256: installed.sha256, role: 'desktop-descriptor',
  });
  const a = await captureProfileOriginalAsync({
    path: f.profilePath, sha256: f.pins.profileSha256, role: 'host-profile',
  });
  const b = await captureProfileOriginalAsync({
    path: prepared.bProfilePath, sha256: prepared.bProfileSha256, role: 'host-profile',
  });
  const aProfile = readTeamHostProfile(f.profilePath, f.pins.profileSha256);
  const bProfile = readTeamHostProfile(prepared.bProfilePath, prepared.bProfileSha256);
  const originalA = await readFile(f.profilePath), originalB = await readFile(prepared.bProfilePath);
  const beforeA = await captureDesktopOwnerRoutingProduct(aProfile.owner.storageRoot,
    join(prepared.proofRoot, 'TEST-before-owner-outage'));
  const writer = prepared.holdOriginalWriter();
  const inputA = new PassThrough(), outputA = new PassThrough();
  const inputB = new PassThrough(), outputB = new PassThrough();
  let hostB: ReturnType<typeof createTeamHost> | undefined;
  try {
    assert.throws(() => createTeamHost(aProfile, { input: inputA, output: outputA }),
      ProfileWriterUnavailable, 'actual original A Host startup refuses its held writer');
    assert.deepEqual(await captureDesktopOwnerRoutingProduct(aProfile.owner.storageRoot,
      join(prepared.proofRoot, 'TEST-during-owner-outage')), beforeA,
    'existing product census excludes only original transient writer metadata');
    descriptor.assertCurrent(); a.assertCurrent(); b.assertCurrent(); writer.assertCurrent();
    hostB = createTeamHost(bProfile, { input: inputB, output: outputB });
    assert.equal(hostB.handshake.buildId, bProfile.owner.buildId);
    assert.throws(() => acquireProfileWriterLease(bProfile.owner.storageRoot), ProfileWriterUnavailable,
      'B independently holds its own real Host writer');
    writer.assertCurrent(); descriptor.assertCurrent(); a.assertCurrent(); b.assertCurrent();
    assert.deepEqual(await readFile(f.profilePath), originalA);
    assert.deepEqual(await readFile(prepared.bProfilePath), originalB);
    assert.deepEqual(prepared.observeUnopenedRuntime(), prepared.unopenedRuntimeBeforeContinuation);
    await hostB.dispose();
    const releasedB = acquireProfileWriterLease(bProfile.owner.storageRoot);
    releasedB.release();
    writer.release();
    assert.throws(() => writer.assertCurrent(), ProfileWriterUnavailable);
    const releasedA = acquireProfileWriterLease(aProfile.owner.storageRoot);
    releasedA.release();
    descriptor.assertCurrent(); a.assertCurrent(); b.assertCurrent();
  } finally {
    try { await hostB?.dispose(); }
    finally {
      writer.release();
      inputA.destroy(); outputA.destroy(); inputB.destroy(); outputB.destroy();
    }
  }
});

function largeCommentReceipt(root: string): string {
  return join(root, 'hoststore/teams/test-desktop-backend/.host-owner',
    teamCommandPath('TEST-large-accepted-task-comment'));
}

test('large comment seeding retains the two original unopened policies and captured task across awaits', async (t) => {
  const f = await originalRoutingFixture(t), seed = { ...f.uiSeed! };
  const original = { root: f.root, pins: { ...f.pins }, taskId: seed.taskId };
  const before = await readDesktopTaskBoardFixture(f.root, {
    pins: original.pins, paths: { node: f.node },
  }, true);
  const preparing = prepareDesktopOversizedCommentUiFixture(f, seed);
  f.root = join(original.root, 'TEST-retargeted');
  f.pins.profileSha256 = '0'.repeat(64);
  f.pins.descriptorSha256 = '1'.repeat(64);
  seed.taskId = 'TEST-other-task';
  seed.subject = 'TEST different task';
  const proof = await preparing;
  assert.equal(proof.textBytes, 600_000);
  const receipt = JSON.parse(await readFile(largeCommentReceipt(original.root), 'utf8'));
  assert.equal(receipt.phase, 'completed');
  assert.equal(receipt.command.payload.taskId, original.taskId);
  const after = await readDesktopTaskBoardFixture(original.root, {
    pins: original.pins, paths: { node: f.node },
  }, true);
  assert.deepEqual(after.unopenedRuntime, before.unopenedRuntime);
  const lease = acquireProfileWriterLease(join(original.root, 'hoststore'));
  lease.release();
});

test('ordinary large comment seeding cannot silently omit the required two Cross-Team policies', async (t) => {
  const f = await originalBoardFixture(t);
  await assert.rejects(prepareDesktopOversizedCommentUiFixture(f, f.uiSeed!),
    /the original two target policies are required/);
  assert.equal(fs.existsSync(largeCommentReceipt(f.root)), false);
  assert.equal(fs.existsSync(join(f.root, 'large-comment-seed-proof.json')), false);
});

test('only the exact runtime-free diagnostic build may seed without Cross-Team policies', async (t) => {
  const f: Awaited<ReturnType<typeof originalBoardFixture>> & { hostBuildId?: string } =
    await originalBoardFixture(t);
  const profile = JSON.parse(await readFile(f.profilePath, 'utf8'));
  const descriptor = JSON.parse(await readFile(f.descriptorPath, 'utf8'));
  profile.owner.buildId = 'TEST-desktop-diagnostic-host';
  const profileBytes = JSON.stringify(profile);
  descriptor.owners[0].profile.expectedBuildId = profile.owner.buildId;
  descriptor.owners[0].profile.env.LEGACY_AGENT_HOST_PROFILE_SHA256 = digest(profileBytes);
  const descriptorBytes = JSON.stringify(descriptor);
  await writeFile(f.profilePath, profileBytes, { mode: 0o600 });
  await writeFile(f.descriptorPath, descriptorBytes, { mode: 0o600 });
  f.pins.profileSha256 = digest(profileBytes);
  f.pins.descriptorSha256 = digest(descriptorBytes);
  for (const claimed of [undefined, 'TEST-other-host', 'TEST-desktop-real-host']) {
    f.hostBuildId = claimed;
    await assert.rejects(prepareDesktopOversizedCommentUiFixture(f, f.uiSeed!));
    assert.equal(fs.existsSync(largeCommentReceipt(f.root)), false);
  }
  f.hostBuildId = 'TEST-desktop-diagnostic-host';
  const proof = await prepareDesktopOversizedCommentUiFixture(f, f.uiSeed!);
  assert.equal(proof.textBytes, 600_000);
  assert.equal(fs.existsSync(join(f.root, 'hoststore/runtime-sessions')), false);
});

test('post-command physical replacement refuses proof without pretending the original comment rolled back', async (t) => {
  const f = await originalRoutingFixture(t);
  const profileBytes = await readFile(f.profilePath, 'utf8');
  const write = fs.promises.writeFile;
  let replaced = false;
  const mocked = t.mock.method(fs.promises, 'writeFile', async (...args: Parameters<typeof write>) => {
    await write(...args);
    if (args[0] === join(f.root, 'large-comment-seed-proof.json')) {
      assert.equal(replaced, false);
      replaced = true;
      await write(f.profilePath, profileBytes.replace('TEST-human', 'TEST-other'));
    }
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(prepareDesktopOversizedCommentUiFixture(f, f.uiSeed!));
    assert.equal(replaced, true, 'fault follows the real canonical command and proof write');
    const receipt = JSON.parse(await readFile(largeCommentReceipt(f.root), 'utf8'));
    assert.equal(receipt.phase, 'completed');
    const task = JSON.parse(await readFile(join(f.root, 'hoststore/tasks/test-desktop-backend',
      f.uiSeed!.taskId + '.json'), 'utf8'));
    assert.equal(task.comments.filter((comment: { text: string }) => Buffer.byteLength(comment.text) === 600_000).length, 1);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
  const lease = acquireProfileWriterLease(join(f.root, 'hoststore'));
  lease.release();
});

test('physical profile replacement after asynchronous validation refuses before the original comment command', async (t) => {
  const f = await originalRoutingFixture(t);
  const profileBytes = await readFile(f.profilePath, 'utf8');
  const open = fs.promises.open;
  let replaced = false;
  const mocked = t.mock.method(fs.promises, 'open', async (...args: Parameters<typeof open>) => {
    const handle = await open(...args);
    if (args[0] === f.profilePath && !replaced) {
      const close = handle.close.bind(handle);
      handle.close = async () => {
        await close();
        assert.equal(replaced, false);
        replaced = true;
        await writeFile(f.profilePath, profileBytes.replace('TEST-human', 'TEST-other'));
      };
    }
    return handle;
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(prepareDesktopOversizedCommentUiFixture(f, f.uiSeed!));
    assert.equal(replaced, true, 'the original physical hash read completed before replacement');
    assert.equal(fs.existsSync(largeCommentReceipt(f.root)), false);
    assert.equal(fs.existsSync(join(f.root, 'large-comment-seed-proof.json')), false);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
  const lease = acquireProfileWriterLease(join(f.root, 'hoststore'));
  lease.release();
});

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
