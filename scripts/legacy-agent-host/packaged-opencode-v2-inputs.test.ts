import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { chmod, copyFile, mkdir, mkdtemp, readFile, readlink, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { candidateDigest } from './candidate-closure.ts';
import { packagedOpenCodeV2Scenario, preservePackagedOpenCodeV2DependencyLinks, PACKAGED_BUNDLE_RENAME_RETRY, readPackagedOpenCodeV2, renameCapturedPackagedBundle } from './packaged-opencode-v2-inputs.ts';
import type { PackagedOpenCodeV2Manifest } from './packaged-opencode-v2-inputs.ts';
import type { TestContext } from 'node:test';

const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const { validateNativeBinaries } = createRequire(import.meta.url)('../electron-builder/afterPack.cjs')._internal;

// Header-only controlled payloads are never loadable native evidence.
function peHeader(arch: 'ia32' | 'x64' | 'arm64'): Buffer {
  const bytes = Buffer.alloc(128);
  bytes.write('MZ'); bytes.writeUInt32LE(64, 0x3c); bytes.write('PE\0\0', 64);
  bytes.writeUInt16LE(arch === 'ia32' ? 0x14c : arch === 'x64' ? 0x8664 : 0xaa64, 68);
  return bytes;
}

/** Unrunnable TEST Node/Bun/CLI; only the real captured graph validator is imported. */
async function fixture(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST packaged V2 capture ')));
  // Windows may briefly retain the copied TEST executable after the child has exited.
  t.after(() => rm(root, { recursive: true, force: true,
    maxRetries: process.platform === 'win32' ? 3 : 0, retryDelay: 100 }));
  const resourcesRoot = join(root, 'App Bundle', 'resources', 'legacy-agent-host');
  const hostPackage = 'host/packages/0000';
  const platform = `${process.platform}-${process.arch}`;
  const executable = process.platform === 'win32' ? 'node.exe' : 'node';
  const bunName = process.platform === 'win32' ? 'bun.exe' : 'bun';
  const bunVersion = process.platform === 'darwin' ? '1.4.4' : process.platform === 'win32' ? '1.4.3' : '1.3.11';
  async function put(name: string, bytes: string | Buffer, executable = false) {
    const file = join(resourcesRoot, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, bytes); await chmod(file, executable ? 0o755 : 0o644);
    return { path: name, sha256: hash(bytes), executable };
  }
  const files = [];
  for (const [name, bytes] of [
    ['package.json', JSON.stringify({ name: '@agent-teams/legacy-agent-host', type: 'module' })],
    ['dist/cli.js', 'throw new Error("TEST-only unrunnable CLI");'],
    ...await Promise.all(['adapters/providers/OpenCodeV2EmbeddedGraph.js',
      'process/readPackagedProcessArtifact.js', 'process/qualifiedDarwinBuild.js'].map(async name =>
      [`dist/${name}`, await readFile(new URL(`../../packages/legacy-agent-host/dist/${name}`, import.meta.url))] as const)),
  ] as const) {
    const file = await put(`${hostPackage}/${name}`, bytes);
    files.push({ ...file, path: name });
  }
  const nodeExecutable = `node/v24.21.0/${platform}/${executable}`;
  const nodeFile = await put(nodeExecutable, 'TEST-node-never-executed', true);
  const node = { schemaVersion: 1 as const, platform, version: '24.21.0', executable,
    binarySha256: nodeFile.sha256, archiveSha256: 'a'.repeat(64), source: 'TEST-pinned-archive' };
  await put(`node/v24.21.0/${platform}/manifest.json`, JSON.stringify(node));
  const bun = await put(`native/opencode-v2/${bunName}`, 'TEST-bun-never-executed', true);
  const engineDirectory = 'native/opencode-v2/engine';
  const server = 'local-cli/node_modules/@opencode/server-v2.1.4';
  const effect = 'local-cli/node_modules/effect';
  const engineFiles = [];
  for (const [path, bytes] of [
    [`${server}/package.json`, JSON.stringify({ name: '@opencode/server', version: '2.1.4', dependencies: { effect: '4.0.1' } })],
    [`${server}/dist/process.js`, 'throw new Error("TEST-only graph, never executed");'],
    [`${effect}/package.json`, JSON.stringify({ name: 'effect', version: '4.0.1', exports: './dist/index.js' })],
    [`${effect}/dist/index.js`, 'export const TEST = true;'],
    ['local-cli/node_modules/node-gyp/node_modules/undici/lib/llhttp/.gitkeep', ''],
    ['local-cli/node_modules/tr46/lib/.gitkeep', ''],
  ]) {
    const file = await put(`${engineDirectory}/${path}`, bytes!);
    engineFiles.push({ ...file, path, bytes: Buffer.byteLength(bytes!) });
  }
  if (process.platform === 'win32') {
    const name = `@yuuang/ffi-rs-win32-${process.arch}-msvc`;
    for (const [path, bytes] of [
      [`local-cli/node_modules/${name}/package.json`, JSON.stringify({ name, version: '1.3.7',
        main: `ffi-rs.win32-${process.arch}-msvc.node`, os: ['win32'], cpu: [process.arch] })],
      [`local-cli/node_modules/${name}/ffi-rs.win32-${process.arch}-msvc.node`, peHeader(process.arch as 'x64' | 'arm64')],
      ...(process.arch === 'x64' ? [
        ['local-cli/node_modules/ffi-rs/package.json', JSON.stringify({ name: 'ffi-rs', version: '1.3.7',
          optionalDependencies: { [name]: '1.3.7', '@yuuang/ffi-rs-win32-ia32-msvc': '1.3.7' } })],
        ['local-cli/node_modules/@yuuang/ffi-rs-win32-ia32-msvc/package.json', JSON.stringify({
          name: '@yuuang/ffi-rs-win32-ia32-msvc', version: '1.3.7', main: 'ffi-rs.win32-ia32-msvc.node',
          os: ['win32'], cpu: ['x64', 'ia32'] })],
        ['local-cli/node_modules/@yuuang/ffi-rs-win32-ia32-msvc/ffi-rs.win32-ia32-msvc.node', peHeader('ia32')],
      ] as const : []),
    ] as const) {
      const file = await put(`${engineDirectory}/${path}`, bytes);
      engineFiles.push({ ...file, path, bytes: Buffer.byteLength(bytes) });
    }
  }
  const engine = await put(`${engineDirectory}/opencode-v2-engine-manifest.json`, JSON.stringify({
    schemaVersion: 1, platform: process.platform, arch: process.arch,
    requiredBunVersion: bunVersion, engineVersions: ['2.1.4'], files: engineFiles,
  }));
  let processCustody: PackagedOpenCodeV2Manifest['processCustody'];
  if (process.platform === 'darwin') {
    const bridge = await put('process-custody/registered-process.node', 'TEST-addon-never-loaded');
    const manifest = await put('process-custody/manifest.json', JSON.stringify({
      schemaVersion: 1, abi: 'napi-8', platform: 'darwin', architecture: process.arch,
      osBuild: '24G90', library: 'registered-process.node', binarySha256: bridge.sha256,
    }));
    processCustody = { directory: 'process-custody', manifestSha256: manifest.sha256, binarySha256: bridge.sha256 };
  }
  const harness = join(root, 'TEST-harness.mjs');
  await writeFile(harness, 'TEST-harness-never-executed');
  const appAsar = join(dirname(resourcesRoot), 'app.asar');
  await writeFile(appAsar, 'TEST-ASAR-never-executed');
  const manifest: PackagedOpenCodeV2Manifest = {
    schemaVersion: 1, kind: 'TEST_PACKAGED_OPENCODE_V2_INPUTS', platform,
    sourceHead: '1'.repeat(40), hostSourceDigest: 'b'.repeat(64), harnessSha256: await candidateDigest(harness),
    node, nodeExecutable, hostPackage, hostEntry: `${hostPackage}/dist/cli.js`,
    hostEntrySha256: files.find(file => file.path === 'dist/cli.js')!.sha256,
    packages: [{ name: '@agent-teams/legacy-agent-host', version: 'TEST', path: 'packages/0000',
      files, dependencies: {}, missingOptional: [] }],
    artifacts: ['@agent-teams/provider-implementations', '@agent-teams/provider-session-contracts']
      .map(name => ({ name, sha256: 'c'.repeat(64) })),
    bun: { path: bun.path, sha256: bun.sha256, version: bunVersion },
    engine: { directory: engineDirectory, manifestSha256: engine.sha256, version: '2.1.4' },
    ...(processCustody ? { processCustody } : {}),
  };
  const capture = { resourcesRoot, manifestSha256: '', appAsar, appAsarSha256: await candidateDigest(appAsar) };
  const save = async () => {
    await put('opencode-v2-candidate.json', JSON.stringify(manifest));
    capture.manifestSha256 = await candidateDigest(join(resourcesRoot, 'opencode-v2-candidate.json'));
  };
  await save();
  return { root, manifest, capture, save, put, harness };
}

test('packaged capture measures actual Host files, its real graph validator and paths containing spaces', async t => {
  const f = await fixture(t), selected = await readPackagedOpenCodeV2(f.capture);
  assert.equal(selected.entry, join(f.capture.resourcesRoot, f.manifest.hostEntry));
  assert.equal(selected.node, join(f.capture.resourcesRoot, f.manifest.nodeExecutable));
  assert.equal(selected.manifest.sourceHead, f.manifest.sourceHead);
});

test('original builder file mappings preserve the two graph entries skipped by its directory walker', async t => {
  const f = await fixture(t), project = dirname(dirname(f.capture.resourcesRoot));
  const destination = join(f.root, 'Actual builder copy', 'resources');
  const config = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
  const mappings = config.build.extraResources.filter((row: { from: string }) =>
    row.from === 'resources/legacy-agent-host' ||
    row.from.startsWith('resources/legacy-agent-host/') && row.from.endsWith('/.gitkeep')) as { from: string; to: string }[];
  assert.equal(mappings.length, 3);
  const builderRequire = createRequire(createRequire(import.meta.url).resolve('electron-builder/package.json'));
  const { FileMatcher, copyFiles } = builderRequire('app-builder-lib/out/fileMatcher.js');
  const matchers = mappings.map(row => new FileMatcher(resolve(project, row.from),
    resolve(destination, row.to), (value: string) => value));
  await copyFiles(matchers.slice(0, 1), undefined, false);
  const capture = { ...f.capture, resourcesRoot: join(destination, 'legacy-agent-host'), appAsar: join(destination, 'app.asar') };
  await copyFile(f.capture.appAsar, capture.appAsar);
  await assert.rejects(readPackagedOpenCodeV2(capture), /embedded graph unavailable/);
  await copyFiles(matchers.slice(1), undefined, false);
  assert.deepEqual((await readPackagedOpenCodeV2(capture)).manifest, f.manifest);
  for (const mapping of mappings.slice(1)) {
    assert.deepEqual(await readFile(resolve(destination, mapping.to)), await readFile(resolve(project, mapping.from)));
    assert.equal((await readFile(resolve(destination, mapping.to))).length, 0);
  }
});

test('embedded ia32 optional FFI cannot be admitted by its pathname alone', async t => {
  const f = await fixture(t);
  await f.put('native/opencode-v2/engine/local-cli/node_modules/@yuuang/ffi-rs-win32-ia32-msvc/ffi-rs.win32-ia32-msvc.node', peHeader('ia32'));
  await assert.rejects(validateNativeBinaries(dirname(dirname(f.capture.resourcesRoot)), 'win32', 'x64'));
});

test('Windows builder preserves only the fully attested unused ia32 FFI with its real x64 target',
  { skip: process.platform !== 'win32' || process.arch !== 'x64' }, async t => {
    const f = await fixture(t), app = dirname(dirname(f.capture.resourcesRoot));
    for (const [key, value] of Object.entries({ OPENCODE_V2_PACKAGED_MANIFEST_SHA256: f.capture.manifestSha256,
      OPENCODE_V2_TEST_SOURCE_HEAD: f.manifest.sourceHead })) {
      const prior = process.env[key]; process.env[key] = value;
      t.after(() => { if (prior === undefined) delete process.env[key]; else process.env[key] = prior; });
    }
    const graph = f.manifest.engine.directory;
    const foreign = `${graph}/local-cli/node_modules/@yuuang/ffi-rs-win32-ia32-msvc/ffi-rs.win32-ia32-msvc.node`;
    const original = await readFile(join(f.capture.resourcesRoot, foreign));
    await assert.doesNotReject(readPackagedOpenCodeV2(f.capture));
    assert.deepEqual(await validateNativeBinaries(app, 'win32', 'x64'), []);
    assert.deepEqual(await readFile(join(f.capture.resourcesRoot, foreign)), original);
    assert.deepEqual((await readPackagedOpenCodeV2(f.capture)).manifest, f.manifest);
    await f.put(foreign, Buffer.concat([original, Buffer.from('changed')]));
    await assert.rejects(validateNativeBinaries(app, 'win32', 'x64'));
    await f.put(foreign, original);
    process.env.OPENCODE_V2_TEST_SOURCE_HEAD = '2'.repeat(40);
    await assert.rejects(validateNativeBinaries(app, 'win32', 'x64'));
    process.env.OPENCODE_V2_TEST_SOURCE_HEAD = f.manifest.sourceHead;
    // Even a newly declared TEST manifest cannot make a wrong target header valid.
    const enginePath = `${graph}/opencode-v2-engine-manifest.json`;
    const engine = JSON.parse(await readFile(join(f.capture.resourcesRoot, enginePath), 'utf8'));
    const target = 'local-cli/node_modules/@yuuang/ffi-rs-win32-x64-msvc/ffi-rs.win32-x64-msvc.node';
    const replacement = peHeader('ia32'); await f.put(`${graph}/${target}`, replacement);
    const row = engine.files.find((file: { path: string }) => file.path === target);
    assert.ok(row); row.sha256 = hash(replacement); row.bytes = replacement.length;
    f.manifest.engine.manifestSha256 = (await f.put(enginePath, JSON.stringify(engine))).sha256;
    await f.save(); process.env.OPENCODE_V2_PACKAGED_MANIFEST_SHA256 = f.capture.manifestSha256;
    assert.equal((await validateNativeBinaries(app, 'win32', 'x64')).length, 2);
  });

async function absoluteDependency(f: Awaited<ReturnType<typeof fixture>>, foreign = false) {
  const name = 'TEST-dependency', payload = JSON.stringify({ name, version: 'TEST' });
  await f.put('host/packages/0001/package.json', payload);
  f.manifest.packages[0]!.dependencies[name] = '0001';
  f.manifest.packages.push({ name, version: 'TEST', path: 'packages/0001',
    files: [{ path: 'package.json', sha256: hash(payload), executable: false }],
    dependencies: {}, missingOptional: [] });
  const link = join(f.capture.resourcesRoot, 'host/packages/0000/node_modules', name);
  await mkdir(dirname(link));
  await symlink(foreign ? f.root : join(f.capture.resourcesRoot, 'host/packages/0001'), link,
    process.platform === 'win32' ? 'junction' : 'dir');
  await f.save();
  return link;
}

test('builder junction conversion preserves only attested dependency links across actual bundle relocation', async t => {
  const f = await fixture(t), link = await absoluteDependency(f);
  assert.equal(isAbsolute(await readlink(link)), true);
  const bytes = await readFile(join(f.capture.resourcesRoot, 'opencode-v2-candidate.json'));
  await preservePackagedOpenCodeV2DependencyLinks(f.capture.resourcesRoot,
    { manifestSha256: f.capture.manifestSha256, sourceHead: f.manifest.sourceHead });
  assert.equal(isAbsolute(await readlink(link)), false);
  assert.deepEqual(await readFile(join(f.capture.resourcesRoot, 'opencode-v2-candidate.json')), bytes);
  const oldBundle = dirname(dirname(f.capture.resourcesRoot)), movedBundle = join(f.root, 'Relocated App');
  await rename(oldBundle, movedBundle);
  const capture = { ...f.capture,
    resourcesRoot: join(movedBundle, 'resources/legacy-agent-host'),
    appAsar: join(movedBundle, 'resources/app.asar') };
  await assert.rejects(realpath(f.capture.resourcesRoot), { code: 'ENOENT' });
  assert.deepEqual((await readPackagedOpenCodeV2(capture)).manifest, f.manifest);
});

test('builder link normalization refuses a foreign junction before mutating the candidate', async t => {
  const f = await fixture(t), link = await absoluteDependency(f, true), target = await readlink(link);
  await assert.rejects(preservePackagedOpenCodeV2DependencyLinks(f.capture.resourcesRoot,
    { manifestSha256: f.capture.manifestSha256, sourceHead: f.manifest.sourceHead }),
    /packaged dependency must remain in its captured closure/);
  assert.equal(await readlink(link), target);
});

test('packaged capture refuses changed Host bytes and unlisted resolution payloads', async t => {
  const f = await fixture(t);
  await f.put('host/packages/0000/dist/foreign.js', 'TEST-unlisted');
  await assert.rejects(readPackagedOpenCodeV2(f.capture), /unlisted packaged payload/);
  await rm(join(f.capture.resourcesRoot, 'host/packages/0000/dist/foreign.js'));
  await f.put(f.manifest.hostEntry, 'TEST-replaced');
  await assert.rejects(readPackagedOpenCodeV2(f.capture), /digest changed/);
});

test('packaged capture refuses an ambient dependency link and node path rebinding', async t => {
  const f = await fixture(t);
  await mkdir(join(f.capture.resourcesRoot, 'host/packages/0000/node_modules'));
  await symlink(f.root, join(f.capture.resourcesRoot, 'host/packages/0000/node_modules/foreign'), 'dir');
  await assert.rejects(readPackagedOpenCodeV2(f.capture), /unlisted packaged directory/);
  await rm(join(f.capture.resourcesRoot, 'host/packages/0000/node_modules'), { recursive: true });
  f.manifest.nodeExecutable = '../system-node'; await f.save();
  await assert.rejects(readPackagedOpenCodeV2(f.capture));
});

test('packaged capture binds ASAR and every graph file to the selected hashes', async t => {
  const f = await fixture(t);
  await writeFile(f.capture.appAsar, 'TEST-other-ASAR');
  await assert.rejects(readPackagedOpenCodeV2(f.capture));
  f.capture.appAsarSha256 = await candidateDigest(f.capture.appAsar);
  await f.put(`${f.manifest.engine.directory}/local-cli/foreign.js`, 'TEST-unlisted-graph');
  await assert.rejects(readPackagedOpenCodeV2(f.capture), /embedded graph unavailable/);
});

test('packaged scenario rejects an available source checkout and an ambient Node', async t => {
  const f = await fixture(t);
  await assert.rejects(packagedOpenCodeV2Scenario(f.capture, f.root, f.harness));
  await assert.rejects(packagedOpenCodeV2Scenario(f.capture, join(f.root, 'missing-source'), f.harness),
    /system Node cannot qualify the candidate/);
});

test('initial packaged relocation retries only the same directory into its empty private destination', async t => {
  for (const disposition of ['transient', 'persistent', 'permanent', 'cross-device',
    'source-rebound', 'parent-rebound', 'destination-occupied'] as const) await t.test(disposition, async t => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST packaged relocation ')));
    t.after(() => rm(root, { recursive: true, force: true }));
    const source = join(root, 'тест candidate'), parent = join(root, 'TEST-private'), destination = join(parent, 'candidate');
    await mkdir(source); await mkdir(parent); await writeFile(join(source, 'payload'), 'TEST-original-bytes');
    const before = await fs.lstat(source, { bigint: true });
    const originalRename = fs.rename;
    const failure = Object.assign(new Error(`TEST ${disposition} relocation refusal`),
      { code: disposition === 'permanent' ? 'EIO' : disposition === 'cross-device' ? 'EXDEV' : 'EPERM' });
    let attempts = 0;
    t.mock.method(fs, 'rename', async (from: Parameters<typeof fs.rename>[0], to: Parameters<typeof fs.rename>[1]) => {
      assert.equal(from, source); assert.equal(to, destination); attempts++;
      if (disposition === 'transient' && attempts > 1) return originalRename(from, to);
      if (disposition === 'source-rebound') {
        await originalRename(source, `${source}-original`); await mkdir(source);
        await writeFile(join(source, 'payload'), 'TEST-replacement-bytes');
      } else if (disposition === 'parent-rebound') {
        await originalRename(parent, `${parent}-original`); await mkdir(parent);
      } else if (disposition === 'destination-occupied') {
        await mkdir(destination); await writeFile(join(destination, 'payload'), 'TEST-foreign-bytes');
      }
      throw failure;
    });
    try {
      if (disposition === 'transient') await renameCapturedPackagedBundle(source, destination);
      else if (['persistent', 'permanent', 'cross-device'].includes(disposition))
        await assert.rejects(renameCapturedPackagedBundle(source, destination), error => error === failure);
      else await assert.rejects(renameCapturedPackagedBundle(source, destination), /relocation binding changed/);
    } finally { t.mock.restoreAll(); }
    assert.equal(attempts, disposition === 'transient' ? 2 : disposition === 'persistent' ? PACKAGED_BUNDLE_RENAME_RETRY.maxAttempts : 1);
    if (disposition === 'transient') {
      await assert.rejects(fs.lstat(source), { code: 'ENOENT' });
      const after = await fs.lstat(destination, { bigint: true });
      for (const key of ['dev', 'ino', 'birthtimeNs'] as const) assert.equal(after[key], before[key]);
      assert.equal(await readFile(join(destination, 'payload'), 'utf8'), 'TEST-original-bytes');
    } else {
      assert.equal(await readFile(join(source, 'payload'), 'utf8'),
        disposition === 'source-rebound' ? 'TEST-replacement-bytes' : 'TEST-original-bytes');
      if (disposition === 'source-rebound')
        assert.equal(await readFile(join(`${source}-original`, 'payload'), 'utf8'), 'TEST-original-bytes');
      if (disposition === 'destination-occupied')
        assert.equal(await readFile(join(destination, 'payload'), 'utf8'), 'TEST-foreign-bytes');
      else await assert.rejects(fs.lstat(destination), { code: 'ENOENT' });
    }
  });
});

test('packaged cancellation restores inputs only after original native cleanup is attested',
  { skip: process.version !== 'v24.21.0', timeout: 60_000 }, async t => {
  const cases = [false, true].flatMap(nested =>
    (['clean-error', 'timeout-clean', 'unknown'] as const).map(disposition => ({ nested, disposition })));
  for (const { nested, disposition } of cases) await t.test(`${nested ? 'nested' : 'root'}-${disposition}`, async t => {
    const f = await fixture(t), workspace = join(f.root, 'TEST-workspace');
    const repo = nested ? join(workspace, 'packaged-source') : workspace;
    await mkdir(repo, { recursive: true });
    // This tiny tracked TEST checkout contains only the runner's immutable inputs.
    // It never starts Host, Bun, a provider or an Electron application.
    for (const name of ['scripts/legacy-agent-host/run-packaged-opencode-v2.ts',
      'scripts/legacy-agent-host/packaged-opencode-v2-inputs.ts', 'scripts/legacy-agent-host/candidate-closure.ts',
      'packages/task-change-ledger/src/review/io/transientFsRetry.ts',
      'packages/legacy-agent-host/tests/fixtures/native-host.ts',
      'packages/legacy-agent-host/tests/opencode-v1-version-source.ts', 'packages/legacy-agent-host/src/contracts.ts']) {
      await mkdir(dirname(join(repo, name)), { recursive: true });
      await copyFile(new URL(`../../${name}`, import.meta.url), join(repo, name));
    }
    if (disposition === 'timeout-clean') {
      const runner = join(repo, 'scripts/legacy-agent-host/run-packaged-opencode-v2.ts');
      // Only this disposable, tracked TEST source shortens its deadline. The
      // shipped runner has no environment or CLI override for its finite bound.
      await writeFile(runner, (await readFile(runner, 'utf8')).replace('waitExit(480_000)', 'waitExit(100)'));
    }
    await writeFile(join(repo, 'package.json'), '{"type":"module"}');
    const git = (args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', timeout: 5000, stdio: 'pipe' }).trim();
    git(['init']); git(['add', '.']);
    git(['-c', 'user.name=TEST', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'TEST restoration fixture']);
    f.manifest.sourceHead = git(['rev-parse', 'HEAD']);
    const selectedNode = join(f.capture.resourcesRoot, f.manifest.nodeExecutable);
    await copyFile(process.execPath, selectedNode); await chmod(selectedNode, 0o755);
    f.manifest.node.binarySha256 = await candidateDigest(selectedNode);
    await f.put(`node/v24.21.0/${f.manifest.platform}/manifest.json`, JSON.stringify(f.manifest.node));
    const harness = join(f.root, 'TEST-packaged-v2-host-failure.mjs');
    await writeFile(harness, `import assert from 'node:assert/strict';
import { lstat, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
await assert.rejects(lstat(process.env.OPENCODE_V2_PACKAGED_SOURCE_ROOT), {code:'ENOENT'});
await writeFile(new URL('./TEST-observed-source-absence', import.meta.url), 'TEST');
${disposition === 'timeout-clean' ? `await new Promise(done => { process.stdin.once('end', done); process.stdin.resume(); });
await writeFile(new URL('./TEST-observed-cancellation', import.meta.url), 'EOF');` : ''}
${disposition !== 'unknown' ? `const capture = JSON.parse(process.env.OPENCODE_V2_PACKAGED_CAPTURE);
const manifest = JSON.parse(await readFile(join(capture.resourcesRoot, 'opencode-v2-candidate.json'), 'utf8'));
await writeFile(process.env.OPENCODE_V2_EMBEDDED_HOST_RECEIPT, JSON.stringify({
  kind: 'TEST_PACKAGED_NATIVE_V2_HOST', status: 'INCOMPLETE', cleanup: true,
  sourceHead: process.env.OPENCODE_V2_TEST_SOURCE_HEAD, platform: process.platform + '-' + process.arch,
  hosts: [], packaged: { appAsarSha256: capture.appAsarSha256,
    candidateManifestSha256: capture.manifestSha256, harnessSha256: manifest.harnessSha256 }
}));` : ''}
throw new Error('TEST-injected-harness-failure');`);
    f.manifest.harnessSha256 = await candidateDigest(harness); await f.save();
    const originalBundle = join(repo, 'release/TEST-App');
    await mkdir(dirname(originalBundle));
    await rename(join(f.root, 'App Bundle'), originalBundle);
    // The fixture reader is platform-neutral; the runner uses the actual builder layout.
    if (process.platform === 'darwin') {
      await mkdir(join(originalBundle, 'Contents'));
      await rename(join(originalBundle, 'resources'), join(originalBundle, 'Contents/Resources'));
    }
    const resources = join(originalBundle, process.platform === 'darwin' ? 'Contents/Resources' : 'resources');
    await mkdir(join(resources, 'runtime'));
    await writeFile(join(resources, 'runtime/TEST-retained'), 'TEST-legacy-preserved');
    const receiptPath = join(f.root, 'TEST-restoration.json');
    const result = spawnSync(process.execPath, [join(repo, 'scripts/legacy-agent-host/run-packaged-opencode-v2.ts'),
      'release/TEST-App', f.manifest.platform], { cwd: f.root, encoding: 'utf8', timeout: 25_000,
      env: { ...process.env, GITHUB_ACTIONS: 'true', GITHUB_WORKSPACE: workspace, RUNNER_TEMP: f.root,
        OPENCODE_V2_TEST_SOURCE_HEAD: f.manifest.sourceHead, OPENCODE_V2_PACKAGED_HARNESS: harness,
        OPENCODE_V2_PACKAGED_MANIFEST_SHA256: f.capture.manifestSha256,
        OPENCODE_V2_PACKAGED_RECEIPT: receiptPath } });
    assert.equal(result.error, undefined); assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /TEST-injected-harness-failure/);
    assert.equal(await readFile(join(f.root, 'TEST-observed-source-absence'), 'utf8'), 'TEST');
    const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
    assert.equal(receipt.status, 'INCOMPLETE');
    // Never dump the captured runner stderr or its receipt's private paths on an assertion failure.
    const stages = new Set(['preparation', 'original-exit', 'receipt-read', 'receipt-binding',
      'native-cleanup', 'scenario-checks', 'source-restore', 'legacy-restore', 'bundle-restore',
      'source-verify', 'temporary-cleanup']);
    const codes = new Set(['EPERM', 'EACCES', 'EBUSY', 'ENOENT', 'ENOTEMPTY',
      'EEXIST', 'EXDEV', 'ERR_ASSERTION', 'unknown']);
    const flag = (value: unknown) => typeof value === 'boolean' ? value : 'unknown';
    const failure = (value: unknown) => {
      if (value === null) return null;
      const fields: Record<string, unknown> = typeof value === 'object' ? value as Record<string, unknown> : {};
      return { stage: typeof fields.stage === 'string' && stages.has(fields.stage) ? fields.stage : 'unknown',
        code: typeof fields.code === 'string' && codes.has(fields.code) ? fields.code : 'unknown' };
    };
    const observed = receipt.cleanupObservation ?? {};
    const cleanupDiagnostic = JSON.stringify({
      originalExitObserved: flag(observed.originalExitObserved),
      nativeReceiptParsed: flag(observed.nativeReceiptParsed),
      nativeReceiptBound: flag(observed.nativeReceiptBound),
      nativeCleanupConfirmed: flag(observed.nativeCleanupConfirmed),
      firstFailure: failure(observed.firstFailure),
      firstRestorationFailure: failure(observed.firstRestorationFailure),
      sourceRestored: flag(receipt.sourceRestored), bundleRestored: flag(receipt.bundleRestored),
      legacyRuntimeRestored: flag(receipt.legacyRuntimeRestored),
    });
    if (disposition === 'unknown') {
      assert.equal(receipt.cleanup, false, cleanupDiagnostic);
      assert.equal(receipt.sourceRestored, false); assert.equal(receipt.bundleRestored, false);
      assert.equal(receipt.legacyRuntimeRestored, false);
      await assert.rejects(realpath(repo), { code: 'ENOENT' });
      if (nested) assert.equal(await realpath(workspace), workspace,
        'Actions working directory remains available while original source stays hidden');
      await assert.rejects(realpath(originalBundle), { code: 'ENOENT' });
      assert.equal(await readFile(join(receipt.retainedInputs.root, 'TEST-retained-legacy-runtime/TEST-retained'), 'utf8'), 'TEST-legacy-preserved');
      assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: receipt.retainedInputs.hiddenSource, encoding: 'utf8' }).trim(), f.manifest.sourceHead);
    } else {
      assert.equal(receipt.cleanup, true, cleanupDiagnostic);
      assert.equal(receipt.sourceRestored, true); assert.equal(receipt.bundleRestored, true);
      assert.equal(receipt.legacyRuntimeRestored, true);
      assert.equal(git(['rev-parse', 'HEAD']), f.manifest.sourceHead);
      assert.equal(await readFile(join(resources, 'runtime/TEST-retained'), 'utf8'), 'TEST-legacy-preserved');
      if (disposition === 'timeout-clean') {
        assert.equal(receipt.timedOut, true);
        assert.equal(await readFile(join(f.root, 'TEST-observed-cancellation'), 'utf8'), 'EOF');
      }
    }
    assert.equal(isDeepStrictEqual(receipt.cleanupObservation, {
      originalExitObserved: true, nativeReceiptParsed: disposition !== 'unknown',
      nativeReceiptBound: disposition !== 'unknown', nativeCleanupConfirmed: disposition !== 'unknown',
      firstFailure: { stage: disposition === 'unknown' ? 'receipt-read' : 'scenario-checks',
        code: disposition === 'unknown' ? 'ENOENT' : 'ERR_ASSERTION' },
      firstRestorationFailure: null,
    }), true, cleanupDiagnostic);
    assert.equal(cleanupDiagnostic.includes(f.root), false);
    assert.equal(cleanupDiagnostic.includes('TEST-injected-harness-failure'), false);
  });
  });
