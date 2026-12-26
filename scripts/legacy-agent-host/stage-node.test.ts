import assert from 'node:assert/strict';
import childProcess, { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { zipFixture } from '../lib/runtime-zip.test-fixture.mts';
import { extractNodeArchiveMember } from './stage-node.ts';
import { assertCrossArchitectureClaudeSdk } from './stage-host.ts';
import { stageWindowsBroker } from './stage-windows-broker.ts';

test('Node staging extracts only the selected member from a real local archive without a PATH ZIP fallback', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "TEST Node archive [x] 'тест'-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const windows = process.platform === 'win32';
  const directory = join(root, windows ? 'drive-colon' : 'TEST:colon');
  const prefix = windows ? 'node-vTEST-win-x64' : 'node-vTEST-unix';
  const member = `${prefix}/${windows ? 'node.exe' : 'bin/node'}`;
  const selected = 'TEST selected binary bytes; never executed';
  const archiveName = windows ? 'node.zip' : 'node.tar.gz';
  const archive = join(directory, archiveName), destination = join(root, 'selected');
  await mkdir(directory); await mkdir(destination);
  if (windows) {
    await writeFile(archive, zipFixture([
      { name: member, data: selected, deflate: true },
      { name: `${prefix}/unselected.txt`, data: 'TEST unselected bytes' },
    ]));
  } else {
    const payload = join(root, 'payload');
    await mkdir(join(payload, prefix, 'bin'), { recursive: true });
    await writeFile(join(payload, member), selected);
    await writeFile(join(payload, prefix, 'unselected.txt'), 'TEST unselected bytes');
    execFileSync('tar', ['-czf', archiveName, '-C', payload, prefix], {
      cwd: directory, timeout: 5000, stdio: 'pipe',
    });
  }
  const extract = (target: string, chosen: string) => {
    if (!windows) return extractNodeArchiveMember(archive, target, chosen);
    // Use the real inbox ZIP reader while no archive tool is available on PATH.
    // The controlled archive is extraction evidence, never a native Node proof.
    execFileSync(process.execPath, ['--input-type=module', '-e',
      `import { extractNodeArchiveMember } from ${JSON.stringify(new URL('./stage-node.ts', import.meta.url).href)}; extractNodeArchiveMember(...process.argv.slice(1));`,
      archive, target, chosen,
    ], { env: { ...process.env, PATH: join(root, 'TEST-no-path-tools') }, timeout: 5000, stdio: 'pipe' });
  };
  extract(destination, member);
  assert.equal(await readFile(join(destination, member), 'utf8'), selected);
  await assert.rejects(readFile(join(destination, prefix, 'unselected.txt')), { code: 'ENOENT' });
  const refused = join(root, 'missing-member');
  await mkdir(refused);
  assert.throws(() => extract(refused, `${prefix}/missing`));
  assert.deepEqual(await readdir(refused), [], 'a missing member cannot fall back to extracting the tree');
});

test('a concurrent Node staging winner must match the binary from the pinned archive', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-node-publish-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const windows = process.platform === 'win32';
  const platform = windows ? 'win32-TEST' : 'linux-TEST';
  const version = '0.0.0';
  const executable = windows ? 'node.exe' : 'node';
  const prefix = 'node-vTEST';
  const member = `${prefix}/${windows ? executable : 'bin/node'}`;
  const archiveName = `${prefix}.${windows ? 'zip' : 'tar.gz'}`;
  const scripts = join(root, 'scripts', 'legacy-agent-host');
  const cache = join(root, 'cache');
  const archive = join(cache, archiveName);
  const selected = 'TEST archive binary';
  const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
  await mkdir(scripts, { recursive: true });
  await mkdir(cache);
  // Use the actual staging implementation with a test-local lock and archive;
  // the deliberately non-native tuple never executes the synthetic binary.
  const modulePath = join(scripts, 'stage-node.ts');
  await fs.copyFile(new URL('./stage-node.ts', import.meta.url), modulePath);
  if (windows) {
    await writeFile(archive, zipFixture([{ name: member, data: selected }]));
  } else {
    const payload = join(root, 'payload');
    await mkdir(join(payload, prefix, 'bin'), { recursive: true });
    await writeFile(join(payload, member), selected);
    execFileSync('tar', ['-czf', archive, '-C', payload, prefix], {
      timeout: 5000,
      stdio: 'pipe',
    });
  }
  const archiveSha256 = digest(await readFile(archive));
  await writeFile(
    join(root, 'legacy-host.lock.json'),
    JSON.stringify({
      schemaVersion: 1,
      nodeVersion: version,
      platforms: { [platform]: { archive: archiveName, sha256: archiveSha256 } },
    })
  );
  const { stageNode } = (await import(pathToFileURL(modulePath).href)) as typeof import('./stage-node.ts');
  const originalRename = fs.rename;
  for (const winner of [selected, 'TEST different binary']) {
    const resources = join(root, digest(winner));
    const destination = join(resources, 'node', `v${version}`, platform);
    const collision = t.mock.method(fs, 'rename', async (from: Parameters<typeof fs.rename>[0], to: Parameters<typeof fs.rename>[1]) => {
      if (to !== destination) return originalRename(from, to);
      await mkdir(destination);
      await writeFile(join(destination, executable), winner);
      await writeFile(
        join(destination, 'manifest.json'),
        JSON.stringify({
          schemaVersion: 1,
          platform,
          version,
          archiveSha256,
          binarySha256: digest(winner),
          executable,
          source: 'TEST concurrent publication',
        })
      );
      throw Object.assign(new Error('TEST concurrent publication'), { code: 'EEXIST' });
    });
    syncBuiltinESMExports();
    try {
      if (winner === selected) {
        assert.equal((await stageNode(platform, resources, cache)).binarySha256, digest(selected));
      } else {
        await assert.rejects(stageNode(platform, resources, cache), /differs from selected profile/);
      }
      assert.equal(await readFile(join(destination, executable), 'utf8'), winner);
      assert.deepEqual(await readdir(join(resources, 'node', `v${version}`)), [platform]);
    } finally {
      collision.mock.restore();
      syncBuiltinESMExports();
    }
  }
});

test('cross-architecture macOS Host staging requires the target Claude SDK payload', () => {
  const nativeName = '@anthropic-ai/claude-agent-sdk-darwin-x64';
  const sdk = {
    name: '@anthropic-ai/claude-agent-sdk', version: '0.3.305', path: 'packages/0001',
    files: [], dependencies: {}, missingOptional: [nativeName],
  };
  assert.throws(
    () => assertCrossArchitectureClaudeSdk([sdk], 'darwin-x64', 'darwin', 'arm64'),
    /missing @anthropic-ai\/claude-agent-sdk-darwin-x64/u
  );
  const native = { name: nativeName, version: '0.3.305', path: 'packages/0002',
    files: [], dependencies: {}, missingOptional: [] };
  assert.throws(
    () => assertCrossArchitectureClaudeSdk([sdk, native], 'darwin-x64', 'darwin', 'arm64'),
    /missing @anthropic-ai\/claude-agent-sdk-darwin-x64/u
  );
  assert.doesNotThrow(() => assertCrossArchitectureClaudeSdk([
    { ...sdk, dependencies: { [nativeName]: '0002' }, missingOptional: [] }, native,
  ], 'darwin-x64', 'darwin', 'arm64'));
  assert.doesNotThrow(() => assertCrossArchitectureClaudeSdk(
    [sdk], 'darwin-arm64', 'darwin', 'arm64'
  ));
});

test('Windows Host staging retains explicit CMake qualification without rediscovery', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST Host CMake ')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const selected = join(root, 'cmake.exe'), other = join(root, 'other.exe');
  await writeFile(selected, 'TEST selected path; never executed');
  await writeFile(other, 'TEST different executable; never executed');
  const directory = join(root, 'directory', 'cmake.exe');
  await mkdir(directory, { recursive: true });
  const repository = await realpath(new URL('../../', import.meta.url));
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  const path = process.env.PATH;
  const discovery = t.mock.method(childProcess, 'execFileSync', () => { throw new Error('TEST no discovery process'); });
  const diagnostic = t.mock.method(console, 'error', () => {});
  const configure = t.mock.method(childProcess, 'spawnSync', (): ReturnType<typeof childProcess.spawnSync> => ({
    pid: 0, status: 1, signal: null, output: [null, Buffer.alloc(0), Buffer.alloc(0)],
    stdout: Buffer.alloc(0), stderr: Buffer.alloc(0),
  }));
  Object.defineProperty(process, 'platform', { value: 'win32' });
  // Relative, missing and directory-only entries never select a cmake.exe; the first file in PATH order does.
  process.env.PATH = ['TEST-relative', join(root, 'missing'), join(root, 'directory'), `"${root}"`,
    join(root, 'later')].join(win32.delimiter);
  syncBuiltinESMExports();
  try {
    for (const value of ['', 'cmake.exe'])
      await assert.rejects(stageWindowsBroker('win32-x64', value), /Installed cmake.exe unavailable/);
    for (const value of [other, directory])
      await assert.rejects(stageWindowsBroker('win32-x64', value), /absolute installed cmake.exe path/);
    await assert.rejects(stageWindowsBroker('win32-x64', join(root, 'missing', 'cmake.exe')), { code: 'ENOENT' });
    await assert.rejects(stageWindowsBroker('win32-x64', selected + String.fromCharCode(0)), /null bytes/);
    assert.equal(discovery.mock.callCount(), 0);
    assert.equal(configure.mock.callCount(), 0);
    assert.equal(diagnostic.mock.callCount(), 0);

    // The actual builder validates the file, then its original configuration refusal must survive.
    await assert.rejects(stageWindowsBroker('win32-x64', selected), /^Error: Native build failed$/);
    assert.equal(discovery.mock.callCount(), 0);
    assert.equal(configure.mock.callCount(), 1);
    assert.deepEqual(configure.mock.calls[0]!.arguments, [selected, [
      '-S', join(repository, 'tools/owned-process-broker'),
      '-B', join(repository, '.legacy-host-download', 'windows-broker-build', 'x64'), '-A', 'x64',
    ], { stdio: 'inherit', timeout: 120000 }]);

    await assert.rejects(stageWindowsBroker('win32-x64'), /^Error: Native build failed$/);
    assert.equal(discovery.mock.callCount(), 0);
    assert.equal(configure.mock.callCount(), 2);
    assert.deepEqual(configure.mock.calls[1]!.arguments, configure.mock.calls[0]!.arguments);
    assert.equal(diagnostic.mock.callCount(), 2);
    assert.deepEqual(diagnostic.mock.calls.map(call => JSON.parse(String(call.arguments[0])
      .slice('HOST_NATIVE_BROKER_BUILD_FAILURE '.length))), [0, 1].map(() => ({
      phase: 'configure', status: 1, signal: null, errorCode: null,
    })));
    const refused = configure.mock.calls[0]!.result!;
    let stages = 0;
    configure.mock.mockImplementation(() => ++stages === 1 ? { ...refused, status: 0 } : {
      ...refused, status: null, signal: 'SIGTERM' as const,
      error: Object.assign(new Error('TEST-private-error-message-and-path'), { code: 'ETIMEDOUT' }),
    });
    await assert.rejects(stageWindowsBroker('win32-x64', selected), /^Error: Native build failed$/);
    assert.equal(stages, 2);
    assert.deepEqual(configure.mock.calls[2]!.arguments, configure.mock.calls[0]!.arguments);
    assert.deepEqual(configure.mock.calls[3]!.arguments, [selected,
      ['--build', join(repository, '.legacy-host-download', 'windows-broker-build', 'x64'), '--config', 'Release'],
      { stdio: 'inherit', timeout: 120000 }]);
    assert.deepEqual(JSON.parse(String(diagnostic.mock.calls[2]!.arguments[0])
      .slice('HOST_NATIVE_BROKER_BUILD_FAILURE '.length)), {
      phase: 'build', status: null, signal: 'SIGTERM', errorCode: 'ETIMEDOUT',
    });
    assert(!JSON.stringify(diagnostic.mock.calls.map(call => call.arguments)).includes('TEST-private'));
    configure.mock.mockImplementation(() => refused);
    diagnostic.mock.mockImplementation(() => { throw new Error('TEST diagnostic sink failed'); });
    await assert.rejects(stageWindowsBroker('win32-x64', selected), /^Error: Native build failed$/);
  } finally {
    discovery.mock.restore(); configure.mock.restore(); diagnostic.mock.restore();
    Object.defineProperty(process, 'platform', platform);
    if (path === undefined) delete process.env.PATH;
    else process.env.PATH = path;
    syncBuiltinESMExports();
  }
});
