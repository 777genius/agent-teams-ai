/** Resolve immutable TEST inputs for one Host OpenCode source-selection Desktop proof; no session is launched. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { assertNativeV1Source } from '../../packages/legacy-agent-host/tests/opencode-v1-version-source.ts';
import { DEFAULT_HOST_OPENCODE_V1_INSTALL_VERSION } from '../../src/features/opencode-runtime-installer/core/domain/hostBootstrapVersion.ts';
import { assertOpenCodeNpmLatestCurrent, assertOpenCodeV2NextCli, OPENCODE_V2_ORIGINAL_CLI } from './opencode-v2-next-cli.ts';

const repo = resolve(import.meta.dirname, '../..');
assert.equal(process.platform, 'linux'); assert.equal(process.arch, 'x64');
assert.equal(process.version, 'v24.21.0');
const sourceHead = process.env.OPENCODE_V2_TEST_SOURCE_HEAD!;
assertNativeV1Source(repo, sourceHead);
const readJson = async (file: string) => JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
const DEFAULT_PIN_MAX_BYTES = 256 * 1024 * 1024;
const V2_NATIVE_EXECUTABLE_MAX_BYTES = 512 * 1024 * 1024;

async function pin(file: string, maxBytes = DEFAULT_PIN_MAX_BYTES) {
  const path = await realpath(file), stat = await lstat(path);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size > 0 && stat.size <= maxBytes,
    `Source-selection input must be a nonempty file up to ${maxBytes} bytes (observed ${stat.size})`);
  const digest = createHash('sha256');
  let bytesRead = 0;
  for await (const chunk of createReadStream(path, { end: stat.size - 1 })) {
    bytesRead += chunk.length;
    digest.update(chunk);
  }
  const after = await lstat(path);
  assert.ok(bytesRead === stat.size && after.dev === stat.dev && after.ino === stat.ino &&
    after.size === stat.size && after.mtimeMs === stat.mtimeMs && after.ctimeMs === stat.ctimeMs,
    'Source-selection input changed while hashing');
  return { path, sha256: digest.digest('hex') };
}

async function boundedRegistryBytes(url: string, limit: number) {
  const parsed = new URL(url);
  assert.equal(parsed.protocol, 'https:'); assert.equal(parsed.hostname, 'registry.npmjs.org');
  const response = await fetch(parsed, { redirect: 'error', signal: AbortSignal.timeout(60000) });
  assert.ok(response.ok && response.body, 'npm registry read failed');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const bytes of response.body) {
    size += bytes.byteLength; assert.ok(size <= limit, 'bounded npm registry read');
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

/** The current npm latest V1 native package, with its verified executable digest. */
async function latestV1(pinned: { version: string; integrity: string; executableSha256: string }) {
  const tags = JSON.parse((await boundedRegistryBytes('https://registry.npmjs.org/-/package/opencode-ai/dist-tags',
    1024 * 1024)).toString('utf8')) as { latest?: unknown };
  const version = tags.latest;
  assert.ok(typeof version === 'string' && /^1\.\d+\.\d+$/.test(version), 'npm latest OpenCode is a stable V1');
  if (version === pinned.version)
    return { version, integrity: pinned.integrity, executableSha256: pinned.executableSha256 };
  const metadata = JSON.parse((await boundedRegistryBytes('https://registry.npmjs.org/opencode-linux-x64/' +
    encodeURIComponent(version), 1024 * 1024)).toString('utf8')) as { version?: string; dist?: { integrity?: string; tarball?: string } };
  assert.equal(metadata.version, version);
  const integrity = metadata.dist?.integrity ?? '';
  assert.match(integrity, /^sha512-[A-Za-z0-9+/]+={0,2}$/);
  const tarball = await boundedRegistryBytes(metadata.dist?.tarball ?? '', 256 * 1024 * 1024);
  assert.equal('sha512-' + createHash('sha512').update(tarball).digest('base64'), integrity, 'latest V1 tarball integrity');
  const executable = createHash('sha256');
  await new Promise<void>((done, fail) => {
    const tar = spawn('tar', ['-xzOf', '-', 'package/bin/opencode'], { stdio: ['pipe', 'pipe', 'inherit'] });
    tar.stdout.on('data', (bytes: Buffer) => executable.update(bytes));
    tar.on('error', fail);
    tar.on('close', code => code === 0 ? done() : fail(new Error('latest V1 executable extraction failed')));
    tar.stdin.end(tarball);
  });
  return { version, integrity, executableSha256: executable.digest('hex') };
}

const v1SourceSelection = process.env.OPENCODE_V1_UI_SOURCE_SELECTION_GO === '1';
const v2SourceSelection = process.env.OPENCODE_V2_UI_SOURCE_SELECTION_GO === '1';
assert.ok(v1SourceSelection !== v2SourceSelection, 'exactly one original source-selection mode');
const packages = await realpath(process.env.OPENCODE_SOURCE_SELECTION_PACKAGES!);
const inputsReceipt = (v2SourceSelection
  ? process.env.OPENCODE_V2_UI_SOURCE_INPUTS_RECEIPT : process.env.OPENCODE_V1_UI_SOURCE_INPUTS_RECEIPT)!;
assert.ok(inputsReceipt && isAbsolute(inputsReceipt));
const evidence: Record<string, unknown> = {
  kind: v2SourceSelection ? 'TEST_DESKTOP_V2_SOURCE_INPUTS' : 'TEST_DESKTOP_V1_SOURCE_INPUTS',
  sourceHead, status: 'HOLD', releaseQualified: false };
await writeFile(inputsReceipt, JSON.stringify(evidence), { mode: 0o600, flag: 'wx' });
let failure: { error: unknown } | undefined;
try {
  if (v2SourceSelection) {
    const { parse } = await import('yaml');
    const { loadNativeV1InstallSelector } = await import('../../packages/legacy-agent-host/tests/fixtures/native-opencode-install-selection.ts');
    const stage = async (directory: string, version: string) => {
      const root = await realpath(join(directory, 'node_modules/@opencode/cli'));
      const native = await realpath(join(directory, 'node_modules/@opencode/cli-linux-x64'));
      assert.ok(root.startsWith(directory + '/') && native.startsWith(directory + '/'));
      const rootMetadata = await readJson(join(root, 'package.json'));
      const nativeMetadata = await readJson(join(native, 'package.json'));
      assert.equal(rootMetadata.name, '@opencode/cli'); assert.equal(rootMetadata.version, version);
      assert.equal(nativeMetadata.name, '@opencode/cli-linux-x64'); assert.equal(nativeMetadata.version, version);
      assert.deepEqual(rootMetadata.bin, { opencode: './bin/opencode.exe', opencode2: './bin/opencode.exe' });
      assert.equal((rootMetadata.optionalDependencies as Record<string, unknown>)?.['@opencode/cli-linux-x64'], version);
      // Published root stubs are unexecuted evidence. Only the separate native input is put on PATH.
      const rootLauncher = await pin(join(root, 'bin/opencode.exe'));
      const binary = await pin(join(native, 'bin/opencode'), V2_NATIVE_EXECUTABLE_MAX_BYTES);
      assert.equal(rootLauncher.path, join(root, 'bin/opencode.exe'));
      assert.equal(binary.path, join(native, 'bin/opencode'));
      const packageLock = await pin(join(directory, 'pnpm-lock.yaml'));
      const locked = parse(await readFile(packageLock.path, 'utf8')) as {
        packages?: Record<string, { resolution?: { integrity?: string } }>;
      };
      const rootIntegrity = locked.packages?.['@opencode/cli@' + version]?.resolution?.integrity;
      const nativeIntegrity = locked.packages?.['@opencode/cli-linux-x64@' + version]?.resolution?.integrity;
      assert.match(nativeIntegrity ?? '', /^sha512-[A-Za-z0-9+/]+={0,2}$/);
      // A is a fixed historical release; B follows npm latest and is checked against registry metadata below.
      if (version === OPENCODE_V2_ORIGINAL_CLI)
        assert.equal(rootIntegrity, 'sha512-hXFVQlNX+usWsYR5xYxDl1pYyG525V7p0kAGI0Q/mhrLg/2FpyJwuw0bMVJ+fc4PxHKHPC0tsIwAG/8i3lusKg==');
      else assert.match(rootIntegrity ?? '', /^sha512-[A-Za-z0-9+/]+={0,2}$/);
      return { version, ...binary, packageDirectory: directory, rootIntegrity, nativeIntegrity,
        rootManifest: await pin(join(root, 'package.json')), rootLauncher,
        nativeManifest: await pin(join(native, 'package.json')), packageLock };
    };
    const original = await stage(packages, OPENCODE_V2_ORIGINAL_CLI);
    const nextDirectory = await realpath(process.env.OPENCODE_V2_UI_NEXT_PACKAGES!);
    assert.notEqual(nextDirectory, packages);
    const nextVersion = assertOpenCodeV2NextCli(process.env.OPENCODE_V2_UI_NEXT_VERSION);
    const next = await stage(nextDirectory, nextVersion);
    const corepackMetadata = await readJson(join(packages, 'node_modules/corepack/package.json'));
    assert.equal(corepackMetadata.name, 'corepack'); assert.equal(corepackMetadata.version, '0.36.0');
    const corepack = await pin(join(packages, 'node_modules/corepack/dist/pnpm.js'));
    const selector = await loadNativeV1InstallSelector(repo, sourceHead);
    const requests: { name: string; version: string | null; sha256: string }[] = [];
    const rootRecords: { version?: unknown; integrity?: unknown }[] = [];
    const selected = await selector.select('v2', '2.1.4', [{ packageName: 'opencode-linux-x64' }],
      async (name, version = 'latest') => {
        assert.ok(['@opencode/cli', '@opencode/cli-linux-x64'].includes(name));
        assert.ok(requests.length < 8, 'finite original package-selector metadata reads');
        const url = 'https://registry.npmjs.org/' + encodeURIComponent(name) +
          (version === null ? '' : '/' + encodeURIComponent(version));
        const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw Object.assign(new Error('Original npm metadata lookup failed'), { status: response.status });
        assert.ok(response.body);
        let size = 0;
        const chunks: Uint8Array[] = [];
        for await (const bytes of response.body) {
          size += bytes.byteLength; assert.ok(size <= 16 * 1024 * 1024, 'bounded public metadata');
          chunks.push(bytes);
        }
        const bytes = Buffer.concat(chunks);
        requests.push({ name, version, sha256: createHash('sha256').update(bytes).digest('hex') });
        const metadata = JSON.parse(bytes.toString('utf8'));
        if (name === '@opencode/cli' && version !== null)
          rootRecords.push({ version: metadata?.version, integrity: metadata?.dist?.integrity });
        return metadata;
      });
    assert.equal(selected.generation, 'v2');
    if (selected.metadata.version !== nextVersion) await assertOpenCodeNpmLatestCurrent('@opencode/cli', nextVersion);
    assert.equal(selected.packageName, '@opencode/cli-linux-x64');
    assert.equal(selected.metadata.version, nextVersion, `only the staged CLI A${OPENCODE_V2_ORIGINAL_CLI} to B${nextVersion} transition`);
    assert.equal(selected.metadata.dist?.integrity, next.nativeIntegrity);
    assert.deepEqual(rootRecords, [{ version: nextVersion, integrity: next.rootIntegrity }],
      'staged B root package bytes are the registry release the selector resolved');
    const tarball = new URL(selected.metadata.dist!.tarball!);
    assert.equal(tarball.protocol, 'https:'); assert.equal(tarball.hostname, 'registry.npmjs.org');
    await selector.assertUnchanged(); assertNativeV1Source(repo, sourceHead);
    const bun = await pin(process.env.OPENCODE_V2_EMBEDDED_BUN!);
    assert.equal(bun.sha256, process.env.OPENCODE_V2_EMBEDDED_BUN_SHA256);
    const directory = await realpath(process.env.OPENCODE_V2_EMBEDDED_GRAPH!);
    const manifest = await pin(join(directory, 'opencode-v2-engine-manifest.json'));
    assert.equal(manifest.sha256, process.env.OPENCODE_V2_EMBEDDED_MANIFEST_SHA256);
    evidence.v2 = original;
    evidence.next = { ...next, packageName: selected.packageName, integrity: next.nativeIntegrity,
      tarball: tarball.href, executableSha256: next.sha256,
      selectorSourceSha256: selector.sourceSha256, selectorBundleSha256: selector.bundleSha256, requests };
    evidence.engine = { version: '2.1.4', bun, directory, manifest, manifestSha256: manifest.sha256 };
    evidence.corepack = { version: '0.36.0', ...corepack };
  } else {
    for (const [name, version] of [['opencode-ai', '1.19.4'], ['opencode-linux-x64', '1.19.4'], ['corepack', '0.36.0']]) {
      const metadata = await readJson(join(packages, 'node_modules', name!, 'package.json'));
      assert.equal(metadata.name, name); assert.equal(metadata.version, version);
    }
    const binary = await pin(join(packages, 'node_modules/opencode-linux-x64/bin/opencode'));
    assert.equal(binary.sha256, '538fcb1b6408c8d4608822acee19f7ff5b3a3eb3383c0633c4f06170857312a7');
    const corepack = await pin(join(packages, 'node_modules/corepack/dist/pnpm.js'));
    const rootPackage = await realpath(join(packages, 'node_modules/opencode-ai'));
    const rootMetadata = await readJson(join(rootPackage, 'package.json'));
    assert.equal(rootMetadata.name, 'opencode-ai');
    assert.equal(rootMetadata.version, '1.19.4');
    const bins = rootMetadata.bin;
    assert.ok(bins && typeof bins === 'object' && !Array.isArray(bins), 'original published bin map');
    const rootBin = (bins as Record<string, unknown>).opencode;
    assert.ok(Object.keys(bins).length === 1 && Object.hasOwn(bins, 'opencode') &&
      rootBin === './bin/opencode.exe', 'exact original published opencode bin');
    // Unexecuted package-layout evidence; the platform executable remains the original A input.
    const rootLauncher = await pin(join(rootPackage, rootBin));
    assert.equal(rootLauncher.path, join(rootPackage, rootBin), 'original bin stays in its canonical package');
    const { parse } = await import('yaml');
    const { loadNativeV1InstallSelector } = await import('../../packages/legacy-agent-host/tests/fixtures/native-opencode-install-selection.ts');
    const lockPin = await pin(join(packages, 'pnpm-lock.yaml'));
    const locked = parse(await readFile(lockPin.path, 'utf8')) as {
      packages?: Record<string, { resolution?: { integrity?: string } }>;
    };
    const nativeIntegrity = locked.packages?.['opencode-linux-x64@1.19.4']?.resolution?.integrity;
    const rootIntegrity = locked.packages?.['opencode-ai@1.19.4']?.resolution?.integrity;
    assert.match(nativeIntegrity ?? '', /^sha512-[A-Za-z0-9+/]+={0,2}$/);
    assert.match(rootIntegrity ?? '', /^sha512-[A-Za-z0-9+/]+={0,2}$/);
    const selector = await loadNativeV1InstallSelector(repo, sourceHead);
    const requests: { name: string; version: string | null; sha256: string }[] = [];
    // Desktop Install/Update resolves the exact bootstrap pin, never the moving npm latest tag.
    assert.equal(DEFAULT_HOST_OPENCODE_V1_INSTALL_VERSION, '1.19.5', 'qualified Desktop V1 bootstrap pin');
    const selected = await selector.select('v1', null, [{ packageName: 'opencode-linux-x64' }], async (name, version) => {
      assert.ok(['opencode-ai', 'opencode-linux-x64'].includes(name));
      assert.equal(version, DEFAULT_HOST_OPENCODE_V1_INSTALL_VERSION, 'only exact pinned V1 metadata reads');
      assert.ok(requests.length < 8, 'finite original package-selector metadata reads');
      const url = 'https://registry.npmjs.org/' + encodeURIComponent(name) + '/' + encodeURIComponent(version);
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw Object.assign(new Error('Original npm metadata lookup failed'), { status: response.status });
      assert.ok(response.body);
      let size = 0;
      const chunks: Uint8Array[] = [];
      for await (const bytes of response.body) {
        size += bytes.byteLength; assert.ok(size <= 16 * 1024 * 1024, 'bounded public metadata');
        chunks.push(bytes);
      }
      const bytes = Buffer.concat(chunks);
      requests.push({ name, version, sha256: createHash('sha256').update(bytes).digest('hex') });
      return JSON.parse(bytes.toString('utf8'));
    }, DEFAULT_HOST_OPENCODE_V1_INSTALL_VERSION);
    assert.equal(selected.generation, 'v1');
    assert.equal(selected.packageName, 'opencode-linux-x64');
    assert.equal(selected.metadata.version, '1.19.5', 'only the qualified A1.19.4 to B1.19.5 transition');
    assert.match(selected.metadata.dist?.integrity ?? '', /^sha512-[A-Za-z0-9+/]+={0,2}$/);
    const tarball = new URL(selected.metadata.dist!.tarball!);
    assert.equal(tarball.protocol, 'https:'); assert.equal(tarball.hostname, 'registry.npmjs.org');
    await selector.assertUnchanged(); assertNativeV1Source(repo, sourceHead);
    evidence.v1 = { version: '1.19.4', ...binary, packageDirectory: packages,
      nativeIntegrity, rootIntegrity,
      rootManifest: await pin(join(packages, 'node_modules/opencode-ai/package.json')),
      rootLauncher,
      nativeManifest: await pin(join(packages, 'node_modules/opencode-linux-x64/package.json')) };
    evidence.packageLock = lockPin;
    evidence.corepack = { version: '0.36.0', ...corepack };
    evidence.next = { version: selected.metadata.version, packageName: selected.packageName,
      integrity: selected.metadata.dist!.integrity, tarball: tarball.href,
      executableSha256: '7df4e4136301f16589b0f30bf91a61380fca5f8ef22dd36570f5ebe1d4ec802c',
      selectorSourceSha256: selector.sourceSha256, selectorBundleSha256: selector.bundleSha256, requests };
    // Install uses the pin above; Update of the PATH CLI follows npm latest like main, recorded here once per run.
    evidence.latest = await latestV1(evidence.next as { version: string; integrity: string; executableSha256: string });
  }
  evidence.status = 'READY';
} catch (error) {
  failure = { error };
  evidence.failure = error instanceof Error ? error.message : String(error);
} finally {
  try { await writeFile(inputsReceipt, JSON.stringify(evidence, null, 2), { mode: 0o600 }); }
  catch (error) { failure ??= { error }; }
}
if (failure) throw failure.error;
