import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { link, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { verifyOpenCodeV2EmbeddedGraph } from '../dist/adapters/providers/OpenCodeV2EmbeddedGraph.js';

import type { TestContext } from 'node:test';
import type { OpenCodeV2EmbeddedSelection } from '../dist/adapters/providers/OpenCodeV2EmbeddedGraph.js';

const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const server = 'local-cli/node_modules/@opencode/server-v2.1.4';
const effect = 'local-cli/node_modules/effect';
const nativeTuple =
  (process.platform === 'linux' && process.arch === 'x64') ||
  (['darwin', 'win32'].includes(process.platform) && ['arm64', 'x64'].includes(process.arch));
const tupleOptions = { skip: !nativeTuple };
const requiredBunVersion =
  process.platform === 'darwin' ? '1.4.4' : process.platform === 'win32' ? '1.4.3' : '1.4.2';
const progressPhases = ['graph-manifest-verified', 'graph-inventory-indexed', 'graph-census-returned',
  'graph-files-quarter', 'graph-files-half', 'graph-files-three-quarters', 'graph-files-returned'];

async function fixture(t: TestContext) {
  const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'TEST-embedded-delivery-')));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const bindingPackage = `@yuuang/ffi-rs-win32-${process.arch}-msvc`;
  const bindingFile = `local-cli/node_modules/${bindingPackage}/ffi-rs.win32-${process.arch}-msvc.node`;
  const files: Record<string, string> = {
    [`${server}/package.json`]: JSON.stringify({
      name: '@opencode/server',
      version: '2.1.4',
      dependencies: { effect: '4.0.1' },
    }),
    [`${server}/dist/process.js`]: 'export const start = () => {};\n',
    [`${effect}/package.json`]: JSON.stringify({
      name: 'effect',
      version: '4.0.1',
      exports: './dist/index.js',
    }),
    [`${effect}/dist/index.js`]: 'export const TEST = true;\n',
    ...(process.platform === 'win32' ? {
      [`local-cli/node_modules/${bindingPackage}/package.json`]: JSON.stringify({ name: bindingPackage, version: '1.3.7' }),
      [bindingFile]: 'TEST native binding bytes; never execute',
    } : {}),
  };
  for (const [name, bytes] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(directory, name)), { recursive: true });
    await writeFile(path.join(directory, name), bytes, { mode: 0o600 });
  }
  const manifest = JSON.stringify({
    schemaVersion: 1,
    platform: process.platform,
    arch: process.arch,
    requiredBunVersion,
    engineVersions: ['2.1.4'],
    files: Object.entries(files).map(([name, bytes]) => ({
      path: name,
      bytes: Buffer.byteLength(bytes),
      sha256: hash(bytes),
      executable: false,
    })),
  });
  await writeFile(path.join(directory, 'opencode-v2-engine-manifest.json'), manifest);
  const selection: OpenCodeV2EmbeddedSelection = {
    directory,
    manifestSha256: hash(manifest),
    version: '2.1.4',
    platform: process.platform,
    arch: process.arch,
  };
  return { directory, selection, files, bindingFile };
}

test(
  'delivery byte validation resolves the server and its own Effect within the verified graph',
  tupleOptions,
  async (t) => {
    const { directory, selection, files, bindingFile } = await fixture(t);
    const graph = await verifyOpenCodeV2EmbeddedGraph(selection);
    assert.equal(graph.modulePath, path.join(directory, server, 'dist/process.js'));
    assert.equal(graph.effectPath, path.join(directory, effect, 'dist/index.js'));
    assert.equal(graph.requiredBunVersion, requiredBunVersion);
    assert.deepEqual(graph.windowsJobBinding, process.platform === 'win32'
      ? { path: path.join(directory, bindingFile), sha256: hash(files[bindingFile]!) } : undefined);
  }
);

test('graph progress is ordered and throwing observers cannot replace the original result', tupleOptions, async t => {
  const { selection } = await fixture(t);
  const expected = await verifyOpenCodeV2EmbeddedGraph(selection);
  const phases: string[] = [];
  const actual = await verifyOpenCodeV2EmbeddedGraph(selection, undefined, phase => {
    phases.push(phase);
    throw new Error('TEST observer failure');
  });
  assert.deepEqual(actual, expected);
  assert.deepEqual(phases, progressPhases);
});

test('graph progress does not await a diagnostic return value', { ...tupleOptions, timeout: 2000 }, async t => {
  const { selection } = await fixture(t);
  let calls = 0;
  const result = await verifyOpenCodeV2EmbeddedGraph(selection, undefined, () => {
    calls++;
    return new Promise<never>(() => {});
  });
  assert.equal(result.requiredBunVersion, requiredBunVersion);
  assert.equal(calls, progressPhases.length);
});

test('graph progress preserves the original cancellation reason at the next existing check', tupleOptions, async t => {
  const { selection } = await fixture(t);
  const controller = new AbortController(), original = new Error('TEST original cancellation');
  const phases: string[] = [];
  await assert.rejects(verifyOpenCodeV2EmbeddedGraph(selection, controller.signal, phase => {
    phases.push(phase);
    if (phase === 'graph-manifest-verified') controller.abort(original);
    throw new Error('TEST observer failure');
  }), error => error === original);
  assert.deepEqual(phases, progressPhases.slice(0, 2));
});

test('small graph milestones stay ordered and never qualify failed module resolution', tupleOptions, async t => {
  const { directory, selection, files } = await fixture(t);
  const retained = Object.keys(files)[0]!;
  for (const name of Object.keys(files)) if (name !== retained) await rm(path.join(directory, name));
  // Remove now-unlisted directories; retain exactly one real manifest entry.
  await rm(path.join(directory, 'local-cli/node_modules/effect'), { recursive: true });
  await rm(path.join(directory, server, 'dist'), { recursive: true });
  if (process.platform === 'win32')
    await rm(path.join(directory, `local-cli/node_modules/@yuuang`), { recursive: true });
  const manifestPath = path.join(directory, 'opencode-v2-engine-manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.files = manifest.files.filter((entry: { path: string }) => entry.path === retained);
  const bytes = JSON.stringify(manifest);
  await writeFile(manifestPath, bytes);
  const phases: string[] = [];
  await assert.rejects(verifyOpenCodeV2EmbeddedGraph({ ...selection, manifestSha256: hash(bytes) },
    undefined, phase => { phases.push(phase); }));
  assert.deepEqual(phases, progressPhases);
});

for (const mutation of [
  'file',
  'manifest',
  'unlisted-file',
  'unlisted-directory',
  'hardlink',
] as const) {
  test(
    `delivery byte validation rejects ${mutation} changes before engine import`,
    tupleOptions,
    async (t) => {
      const { directory, selection } = await fixture(t);
      const file = path.join(directory, effect, 'dist/index.js');
      if (mutation === 'file') await writeFile(file, 'export const TEST = false;\n');
      if (mutation === 'manifest')
        await writeFile(path.join(directory, 'opencode-v2-engine-manifest.json'), '{}');
      if (mutation === 'unlisted-file')
        await writeFile(path.join(directory, 'local-cli/foreign.js'), 'TEST');
      if (mutation === 'unlisted-directory') await mkdir(path.join(directory, 'foreign'));
      if (mutation === 'hardlink') {
        const target = path.join(directory, server, 'dist/process.js');
        await rm(target);
        await link(file, target);
      }
      await assert.rejects(verifyOpenCodeV2EmbeddedGraph(selection));
    }
  );
}

test('delivery validation rejects symlinked graph files', tupleOptions, async (t) => {
  const { directory, selection } = await fixture(t);
  const file = path.join(directory, effect, 'dist/index.js');
  const target = path.join(directory, server, 'dist/process.js');
  await rm(target);
  await symlink(file, target);
  await assert.rejects(verifyOpenCodeV2EmbeddedGraph(selection));
});

test('delivery inventory rejects a linked manifest directory', tupleOptions, async (t) => {
  const { directory, selection } = await fixture(t);
  const external = await mkdtemp(path.join(tmpdir(), 'TEST-embedded-external-'));
  t.after(() => rm(external, { recursive: true, force: true }));
  const selected = path.join(directory, effect, 'dist');
  const moved = path.join(external, 'dist');
  await rename(selected, moved);
  await symlink(moved, selected, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(verifyOpenCodeV2EmbeddedGraph(selection));
});

test('delivery inventory checks every branch of a wide manifest tree', tupleOptions, async (t) => {
  const { directory, selection } = await fixture(t);
  const manifestPath = path.join(directory, 'opencode-v2-engine-manifest.json');
  const original = JSON.parse(await readFile(manifestPath, 'utf8'));
  let last = '';
  for (let index = 0; index < 17; index++) {
    last = `local-cli/node_modules/TEST-branch-${String(index).padStart(2, '0')}/nested/index.js`;
    const bytes = 'export const TEST = true;\n';
    await mkdir(path.dirname(path.join(directory, last)), { recursive: true });
    await writeFile(path.join(directory, last), bytes, { mode: 0o600 });
    original.files.push({ path: last, bytes: Buffer.byteLength(bytes), sha256: hash(bytes), executable: false });
  }
  const manifest = JSON.stringify(original);
  await writeFile(manifestPath, manifest);
  const captured = { ...selection, manifestSha256: hash(manifest) };
  await verifyOpenCodeV2EmbeddedGraph(captured);
  const unexpected = path.join(path.dirname(path.join(directory, last)), 'foreign.js');
  await writeFile(unexpected, 'TEST unlisted graph file');
  await assert.rejects(verifyOpenCodeV2EmbeddedGraph(captured));
  await rm(unexpected);
  await rm(path.join(directory, last));
  await assert.rejects(verifyOpenCodeV2EmbeddedGraph(captured));
});

test(
  'delivery validation rejects a pinned manifest with unsafe or duplicated paths',
  tupleOptions,
  async (t) => {
    const { directory, selection } = await fixture(t);
    const manifestPath = path.join(directory, 'opencode-v2-engine-manifest.json');
    const original = JSON.parse(await readFile(manifestPath, 'utf8'));
    for (const name of [
      '../outside.js',
      'local-cli/../outside.js',
      'local-cli\\outside.js',
      original.files[0].path,
    ]) {
      const manifest = JSON.stringify({
        ...original,
        files: [
          ...original.files,
          {
            path: name,
            bytes: 0,
            sha256: hash(''),
            executable: false,
          },
        ],
      });
      await writeFile(manifestPath, manifest);
      await assert.rejects(
        verifyOpenCodeV2EmbeddedGraph({ ...selection, manifestSha256: hash(manifest) })
      );
    }
  }
);

test(
  'delivery validation refuses another tuple or cancellation without importing code',
  tupleOptions,
  async (t) => {
    const { selection } = await fixture(t);
    await assert.rejects(verifyOpenCodeV2EmbeddedGraph({ ...selection, arch: 'not-current' }));
    await assert.rejects(verifyOpenCodeV2EmbeddedGraph(selection, AbortSignal.abort()));
  }
);

test(
  'executor version remains pinned by the selected platform delivery, even with a valid manifest hash',
  tupleOptions,
  async (t) => {
    const { directory, selection } = await fixture(t);
    const manifestPath = path.join(directory, 'opencode-v2-engine-manifest.json');
    const original = JSON.parse(await readFile(manifestPath, 'utf8'));
    for (const otherVersion of ['0.0.1', '1.3.11', '1.4.2', '1.4.4', '1.4.3'].filter(
      (value) => value !== requiredBunVersion
    )) {
      const manifest = JSON.stringify({ ...original, requiredBunVersion: otherVersion });
      await writeFile(manifestPath, manifest);
      await assert.rejects(
        verifyOpenCodeV2EmbeddedGraph({ ...selection, manifestSha256: hash(manifest) })
      );
    }
  }
);

test('Linux x64 graph accepts Bun 1.4.2 and rejects the previous delivery pin', async (t) => {
  const { directory, selection } = await fixture(t);
  const manifestPath = path.join(directory, 'opencode-v2-engine-manifest.json');
  const original = JSON.parse(await readFile(manifestPath, 'utf8'));
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  const arch = Object.getOwnPropertyDescriptor(process, 'arch')!;
  try {
    Object.defineProperty(process, 'platform', { ...platform, value: 'linux' });
    Object.defineProperty(process, 'arch', { ...arch, value: 'x64' });
    const linuxSelection = { ...selection, platform: 'linux', arch: 'x64' };
    const accepted = JSON.stringify({ ...original, platform: 'linux', arch: 'x64', requiredBunVersion: '1.4.2' });
    await writeFile(manifestPath, accepted);
    assert.equal((await verifyOpenCodeV2EmbeddedGraph({ ...linuxSelection, manifestSha256: hash(accepted) })).requiredBunVersion, '1.4.2');
    const old = JSON.stringify({ ...original, platform: 'linux', arch: 'x64', requiredBunVersion: '1.3.11' });
    await writeFile(manifestPath, old);
    await assert.rejects(verifyOpenCodeV2EmbeddedGraph({ ...linuxSelection, manifestSha256: hash(old) }));
  } finally {
    Object.defineProperty(process, 'platform', platform);
    Object.defineProperty(process, 'arch', arch);
  }
});
