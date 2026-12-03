// @vitest-environment node
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { compileFunction } from 'node:vm';
import { gunzipSync, gzipSync } from 'node:zlib';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const requireFromTest = createRequire(import.meta.url);
const builderRequire = createRequire(requireFromTest.resolve('electron-builder/package.json'));
const rebuildRequire = createRequire(requireFromTest.resolve('@electron/rebuild'));
const viteRequire = createRequire(requireFromTest.resolve('electron-vite'));
const nftRequire = createRequire(viteRequire.resolve('@vercel/nft'));
const parents = {
  builder: builderRequire.resolve('app-builder-lib/package.json'),
  nodeGyp: rebuildRequire.resolve('node-gyp/package.json'),
  nodePreGyp: nftRequire.resolve('@mapbox/node-pre-gyp/package.json'),
};
type Consumer = keyof typeof parents;

interface TarApi {
  create(options: Record<string, unknown>, files: string[]): Promise<void>;
  extract(options: Record<string, unknown>): Promise<void>;
}

interface PreGypState {
  opts: Record<string, unknown>;
  todo: unknown[];
  package_json: {
    name: string;
    version: string;
    main: string;
    binary: {
      module_name: string;
      module_path: string;
      host: string;
      remote_path: string;
      package_name: string;
    };
  };
}
type PreGypCommand = (
  state: PreGypState,
  args: string[],
  callback: (error?: Error | null) => void
) => void;
interface PackageFixture {
  state: PreGypState;
  dir: string;
  destination: string;
  archive: string;
  bytes: Buffer;
  name: string;
}
interface HeaderState {
  opts: Record<string, unknown>;
  devDir: string;
  package: { installVersion: number };
  todo: unknown[];
  commands: { remove: (versions: string[]) => Promise<void> };
}
interface HeaderFixture {
  archive: string;
  bytes: Buffer;
  state: HeaderState;
  devDir: string;
  rollbacks: () => number;
}

const moduleName = 'TEST_native_fixture';
const nativePayload = 'TEST harmless native-install payload; no executable code\n';
const libraryPayload = Buffer.from('TEST harmless Windows header-cache library\n');
const silentLog = new Proxy({}, { get: () => () => undefined });
const originalCwd = process.cwd();
let root: string;

function tarFor(consumer: Consumer): TarApi {
  return createRequire(parents[consumer])('tar') as TarApi;
}

/** Run installed consumer source; only external I/O and native loading are substituted. */
function loadConsumer<T>(
  consumer: Consumer,
  relative: string,
  boundaries: Record<string, unknown> = {},
  globals: Record<string, unknown> = {}
): T {
  const filename = path.join(path.dirname(parents[consumer]), relative);
  const actualRequire = createRequire(filename);
  const localRequire = (name: string): unknown =>
    Object.hasOwn(boundaries, name) ? boundaries[name] : actualRequire(name);
  const module: { exports: unknown } = { exports: {} };
  compileFunction(
    readFileSync(filename, 'utf8'),
    ['require', 'module', 'exports', '__filename', '__dirname', ...Object.keys(globals)],
    { filename }
  )(
    localRequire,
    module,
    module.exports,
    filename,
    path.dirname(filename),
    ...Object.values(globals)
  );
  return module.exports as T;
}

async function callbackCommand(command: PreGypCommand, state: PreGypState): Promise<void> {
  let calls = 0;
  try {
    await new Promise<void>((resolve, reject) => {
      command(state, [], (error) => {
        calls += 1;
        if (error) reject(error);
        else resolve();
      });
    });
  } finally {
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(calls).toBe(1);
  }
}

async function fixturePackage(name: string): Promise<PackageFixture> {
  const dir = path.join(root, name);
  const destination = path.join(dir, 'module');
  await mkdir(destination, { recursive: true });
  await writeFile(path.join(destination, `${moduleName}.node`), nativePayload);
  await writeFile(path.join(destination, 'payload.js'), 'module.exports = { answer: 42 };\n');
  await writeFile(path.join(destination, 'payload.txt'), `owned ${name} payload\n`);
  await writeFile(path.join(destination, '.excluded'), 'not packaged');
  const state: PreGypState = {
    opts: {},
    todo: [],
    package_json: {
      name: `TEST-${name}`,
      version: '1.0.0',
      main: 'index.js',
      binary: {
        module_name: moduleName,
        module_path: destination,
        host: 'https://TEST.invalid/',
        remote_path: name,
        package_name: 'native.tgz',
      },
    },
  };
  const packageCommand = loadConsumer<PreGypCommand>('nodePreGyp', 'lib/package.js', {
    './util/log.js': silentLog,
  });
  await callbackCommand(packageCommand, state);
  const archive = path.join(root, 'build/stage', name, 'native.tgz');
  expect((await stat(archive)).size).toBeGreaterThan(0);
  return { state, dir, destination, archive, bytes: await readFile(archive), name };
}

async function assertInstalled(fixture: PackageFixture): Promise<void> {
  expect(await readFile(path.join(fixture.destination, `${moduleName}.node`), 'utf8')).toBe(
    nativePayload
  );
  expect(await readFile(path.join(fixture.destination, 'payload.txt'), 'utf8')).toBe(
    `owned ${fixture.name} payload\n`
  );
  expect(requireFromTest(path.join(fixture.destination, 'payload.js'))).toEqual({ answer: 42 });
  expect(existsSync(path.join(fixture.destination, '.excluded'))).toBe(false);
  expect(fixture.state.todo).toEqual([]);
}

function delayedBody(bytes: Buffer): Readable {
  return Readable.from(
    (async function* () {
      yield bytes.subarray(0, 64);
      await new Promise<void>((resolve) => setImmediate(resolve));
      yield bytes.subarray(64);
    })()
  );
}

function delayedCompletion(bytes: Buffer, lateError?: string) {
  let ended = false;
  const body = Readable.from(
    (async function* () {
      yield lateError ? bytes : bytes.subarray(0, -8);
      await new Promise<void>((resolve) => setTimeout(resolve, 15));
      if (lateError) throw new Error(lateError);
      yield bytes.subarray(-8);
      ended = true;
    })()
  );
  return { body, ended: () => ended };
}

async function headersFixture(name: string): Promise<HeaderFixture> {
  const source = path.join(root, name, 'source');
  const top = path.join(source, 'node-v26.12.1');
  await mkdir(path.join(top, 'include/node'), { recursive: true });
  await writeFile(path.join(top, 'include/node/node.h'), '/* TEST header */\n');
  await writeFile(path.join(top, 'include/node/config.gypi'), '{ "target_defaults": {} }\n');
  await writeFile(path.join(top, 'README.md'), 'excluded by the actual node-gyp filter');
  const archive = path.join(root, name, 'node-v26.12.1-headers.tar.gz');
  await tarFor('nodeGyp').create({ file: archive, gzip: true, cwd: source }, ['node-v26.12.1']);
  const devDir = path.join(root, name, 'cache');
  let rollbacks = 0;
  const state: HeaderState = {
    opts: { target: '26.12.1', 'dist-url': 'https://TEST.invalid/node' },
    devDir,
    package: { installVersion: 11 },
    todo: [],
    commands: {
      remove: async ([version]) => {
        assert(version);
        rollbacks += 1;
        await rm(path.join(devDir, version), { recursive: true, force: true });
      },
    },
  };
  return { archive, bytes: await readFile(archive), state, devDir, rollbacks: () => rollbacks };
}

function headerDownload(
  fixture: HeaderFixture,
  requested: string[],
  checksum = createHash('sha256').update(fixture.bytes).digest('hex'),
  headerBody = () => delayedBody(fixture.bytes)
) {
  return async (_state: HeaderState, url: string) => {
    expect(new URL(url).hostname).toBe('test.invalid');
    requested.push(url);
    if (url.endsWith('SHASUMS256.txt')) {
      const libraryChecksum = createHash('sha256').update(libraryPayload).digest('hex');
      return {
        status: 200,
        text: async () =>
          [
            `${checksum}  node-v26.12.1-headers.tar.gz`,
            ...['x86', 'x64', 'arm64'].map((arch) => `${libraryChecksum}  win-${arch}/node.lib`),
          ].join('\n'),
      };
    }
    if (url.endsWith('/node.lib')) return { status: 200, body: delayedBody(libraryPayload) };
    expect(url.endsWith('node-v26.12.1-headers.tar.gz')).toBe(true);
    return { status: 200, body: headerBody() };
  };
}

async function assertHeaders(fixture: HeaderFixture): Promise<void> {
  const target = path.join(fixture.devDir, '26.12.1');
  expect(await readFile(path.join(target, 'include/node/node.h'), 'utf8')).toBe(
    '/* TEST header */\n'
  );
  expect(await readFile(path.join(target, 'include/node/config.gypi'), 'utf8')).toBe(
    '{ "target_defaults": {} }\n'
  );
  expect(await readFile(path.join(target, 'installVersion'), 'utf8')).toBe('11\n');
  expect(existsSync(path.join(target, 'README.md'))).toBe(false);
  if (process.platform === 'win32') {
    expect(await readFile(path.join(target, process.arch, 'node.lib'))).toEqual(libraryPayload);
  }
}

type HeaderInstall = (state: HeaderState, args: string[]) => Promise<void>;

describe.sequential('installed tar8 parent compatibility', () => {
  beforeAll(async () => {
    for (const consumer of Object.keys(parents) as Consumer[]) {
      const metadata = createRequire(parents[consumer])('tar/package.json') as { version: string };
      expect(metadata.version).toBe('8.0.2');
    }
    root = await mkdtemp(path.join(os.tmpdir(), 'tar8-consumer-TEST-'));
    // node-pre-gyp stages its archive relative to cwd; keep every write in the owned fixture.
    process.chdir(root);
  });

  afterAll(async () => {
    process.chdir(originalCwd);
    if (root) await rm(root, { recursive: true, force: true });
  });

  it('retains the unchanged onentry observer alias in the installed tar package', async () => {
    const fixture = await fixturePackage('observer');
    const observed: string[] = [];
    const destination = path.join(fixture.dir, 'observed');
    await mkdir(destination);
    await tarFor('nodePreGyp').extract({
      file: fixture.archive,
      cwd: destination,
      strip: 1,
      onentry: (entry: { path: string }) => observed.push(entry.path),
    });
    expect(observed.some((name) => name.endsWith(`${moduleName}.node`))).toBe(true);
    expect(await readFile(path.join(destination, `${moduleName}.node`), 'utf8')).toBe(
      nativePayload
    );
  });

  it('completes package and unchanged testpackage only after extracting the owned payload', async () => {
    const fixture = await fixturePackage('roundtrip');
    await rm(fixture.destination, { recursive: true });
    let loaded = 0;
    const testpackage = loadConsumer<PreGypCommand>('nodePreGyp', 'lib/testpackage.js', {
      './util/log.js': silentLog,
      './testbinary.js': (
        _state: PreGypState,
        _args: string[],
        callback: (error?: Error) => void
      ) => {
        loaded += 1;
        void assertInstalled(fixture).then(() => callback(), callback);
      },
    });
    await callbackCommand(testpackage, fixture.state);
    expect(loaded).toBe(1);
    await assertInstalled(fixture);
  });

  it('completes local prebuilt installation after its archive writes', async () => {
    const fixture = await fixturePackage('local');
    // The consumer's legacy file mirror strips file://, leaving this portable owned relative path.
    fixture.state.package_json.binary.host = 'file://./build/stage/';
    await rm(fixture.destination, { recursive: true });
    const install = loadConsumer<PreGypCommand>('nodePreGyp', 'lib/install.js', {
      './util/log.js': silentLog,
      'node-fetch': () => {
        throw new Error('Local archive attempted network access');
      },
    });
    await callbackCommand(install, fixture.state);
    await assertInstalled(fixture);
  });

  it('awaits a delayed HTTP body and complete file writes before reporting installation success', async () => {
    const fixture = await fixturePackage('http');
    await rm(fixture.destination, { recursive: true });
    let fetched = 0;
    const install = loadConsumer<PreGypCommand>('nodePreGyp', 'lib/install.js', {
      './util/log.js': silentLog,
      'node-fetch': async (url: string) => {
        expect(url).toBe('https://test.invalid/http/native.tgz');
        fetched += 1;
        return { ok: true, body: delayedBody(fixture.bytes) };
      },
    });
    await callbackCommand(install, fixture.state);
    expect(fetched).toBe(1);
    await assertInstalled(fixture);
  });

  it('extracts the authenticated-body branch with fixture credentials and a local SDK boundary', async () => {
    const fixture = await fixturePackage('authenticated');
    await rm(fixture.destination, { recursive: true });
    let downloaded = 0;
    const install = loadConsumer<PreGypCommand>(
      'nodePreGyp',
      'lib/install.js',
      {
        './util/log.js': silentLog,
        'node-fetch': async () => ({ ok: false, status: 403 }),
        './util/s3_setup.js': {
          detect: () => ({ prefix: '', bucket: 'TEST-owned-fixture' }),
          get_s3: () => ({
            getObject: (
              _options: unknown,
              callback: (error: null, data: { Body: Buffer }) => void
            ) => {
              downloaded += 1;
              callback(null, { Body: fixture.bytes });
            },
          }),
        },
      },
      {
        process: {
          ...process,
          env: { AWS_ACCESS_KEY_ID: 'TEST_ONLY_KEY', AWS_SECRET_ACCESS_KEY: 'TEST_ONLY_SECRET' },
        },
      }
    );
    await callbackCommand(install, fixture.state);
    expect(downloaded).toBe(1);
    await assertInstalled(fixture);
  });

  it('reports an interrupted HTTP source once without a later success callback', async () => {
    const fixture = await fixturePackage('http-error');
    await rm(fixture.destination, { recursive: true });
    const source = Readable.from(
      (async function* () {
        yield fixture.bytes.subarray(0, 64);
        throw new Error('TEST native download interrupted');
      })()
    );
    const install = loadConsumer<PreGypCommand>('nodePreGyp', 'lib/install.js', {
      './util/log.js': silentLog,
      'node-fetch': async () => ({ ok: true, body: source }),
    });
    let calls = 0;
    await expect(
      new Promise<void>((resolve, reject) =>
        install(fixture.state, [], (error) => {
          calls += 1;
          if (error) reject(error);
          else resolve();
        })
      )
    ).rejects.toThrow('TEST native download interrupted');
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(calls).toBe(1);
    expect(source.destroyed).toBe(true);
    expect(fixture.state.todo).toEqual([]);
  });

  it('preserves the local-file node-gyp header filter and install receipt', async () => {
    const fixture = await headersFixture('gyp-local');
    fixture.state.opts.tarball = fixture.archive;
    const requested: string[] = [];
    const install = loadConsumer<HeaderInstall>('nodeGyp', 'lib/install.js', {
      './log': silentLog,
      './download': { download: headerDownload(fixture, requested) },
    });
    await install(fixture.state, []);
    await assertHeaders(fixture);
    expect(requested.some((url) => url.endsWith('.tar.gz'))).toBe(false);
    expect(fixture.rollbacks()).toBe(0);
  });

  it('preserves the streaming node-gyp checksum and filtered header installation', async () => {
    const fixture = await headersFixture('gyp-stream');
    const requested: string[] = [];
    const install = loadConsumer<HeaderInstall>('nodeGyp', 'lib/install.js', {
      './log': silentLog,
      './download': { download: headerDownload(fixture, requested) },
    });
    await install(fixture.state, []);
    await assertHeaders(fixture);
    expect(requested.filter((url) => url.endsWith('.tar.gz'))).toHaveLength(1);
    expect(requested.filter((url) => url.endsWith('SHASUMS256.txt'))).toHaveLength(1);
    expect(fixture.rollbacks()).toBe(0);
  });

  it('propagates node-gyp source failure through pipeline and retains rollback', async () => {
    const fixture = await headersFixture('gyp-error');
    const body = Readable.from(
      (async function* () {
        yield fixture.bytes.subarray(0, 64);
        throw new Error('TEST owned source interrupted');
      })()
    );
    const install = loadConsumer<HeaderInstall>('nodeGyp', 'lib/install.js', {
      './log': silentLog,
      './download': { download: async () => ({ status: 200, body }) },
    });
    await expect(install(fixture.state, [])).rejects.toThrow('TEST owned source interrupted');
    expect(fixture.rollbacks()).toBe(1);
    expect(existsSync(path.join(fixture.devDir, '26.12.1'))).toBe(false);
    expect(body.destroyed).toBe(true);
  });

  it('rejects a mismatched node-gyp checksum and removes the incomplete installation', async () => {
    const fixture = await headersFixture('gyp-checksum');
    const install = loadConsumer<HeaderInstall>('nodeGyp', 'lib/install.js', {
      './log': silentLog,
      './download': { download: headerDownload(fixture, [], '0'.repeat(64)) },
    });
    await expect(install(fixture.state, [])).rejects.toThrow(/local checksum .* not match remote/);
    expect(fixture.rollbacks()).toBe(1);
    expect(existsSync(path.join(fixture.devDir, '26.12.1'))).toBe(false);
  });

  it('waits for a delayed gzip trailer and actual HTTP EOF before prebuilt success', async () => {
    const fixture = await fixturePackage('http-footer');
    await rm(fixture.destination, { recursive: true });
    const source = delayedCompletion(fixture.bytes);
    const install = loadConsumer<PreGypCommand>('nodePreGyp', 'lib/install.js', {
      './util/log.js': silentLog,
      'node-fetch': async () => ({ ok: true, body: source.body }),
    });
    await callbackCommand(install, fixture.state);
    expect(source.ended()).toBe(true);
    expect(source.body.readableEnded).toBe(true);
    await assertInstalled(fixture);
  });

  it('rejects a prebuilt source error after receiving complete archive entries', async () => {
    const fixture = await fixturePackage('http-late-error');
    await rm(fixture.destination, { recursive: true });
    const source = delayedCompletion(fixture.bytes, 'TEST late download failure');
    const install = loadConsumer<PreGypCommand>('nodePreGyp', 'lib/install.js', {
      './util/log.js': silentLog,
      'node-fetch': async () => ({ ok: true, body: source.body }),
    });
    await expect(callbackCommand(install, fixture.state)).rejects.toThrow(
      'TEST late download failure'
    );
    expect(source.body.destroyed).toBe(true);
  });

  it('waits for the delayed gzip trailer before validating header checksums', async () => {
    const fixture = await headersFixture('gyp-footer');
    const source = delayedCompletion(fixture.bytes);
    const install = loadConsumer<HeaderInstall>('nodeGyp', 'lib/install.js', {
      './log': silentLog,
      './download': { download: headerDownload(fixture, [], undefined, () => source.body) },
    });
    await install(fixture.state, []);
    expect(source.ended()).toBe(true);
    expect(source.body.readableEnded).toBe(true);
    await assertHeaders(fixture);
  });

  it('rejects a late header source error after the TAR terminator and rolls back', async () => {
    const fixture = await headersFixture('gyp-late-error');
    const source = delayedCompletion(fixture.bytes, 'TEST late header transport failure');
    const install = loadConsumer<HeaderInstall>('nodeGyp', 'lib/install.js', {
      './log': silentLog,
      './download': { download: headerDownload(fixture, [], undefined, () => source.body) },
    });
    await expect(install(fixture.state, [])).rejects.toThrow('TEST late header transport failure');
    expect(fixture.rollbacks()).toBe(1);
    expect(existsSync(path.join(fixture.devDir, '26.12.1'))).toBe(false);
  });

  it('keeps errors observed while tar returns its iterator before filesystem completion', async () => {
    const fixture = await fixturePackage('http-handoff');
    await rm(fixture.destination, { recursive: true });
    let sent = false;
    let returned = false;
    const body = new Readable({
      read() {
        if (!sent) {
          sent = true;
          this.push(gunzipSync(fixture.bytes));
        }
      },
    });
    // Instrument only the download producer. Actual tar parsing and filesystem jobs are unchanged.
    const nativeIterator = body.iterator.bind(body);
    body.iterator = (options) => {
      const iterator = nativeIterator(options);
      const nativeReturn = iterator.return?.bind(iterator);
      assert(nativeReturn);
      iterator.return = async (value) => {
        const result = await nativeReturn(value);
        returned = true;
        queueMicrotask(() => body.destroy(new Error('TEST failure during tar completion')));
        return result;
      };
      return iterator;
    };
    const install = loadConsumer<PreGypCommand>('nodePreGyp', 'lib/install.js', {
      './util/log.js': silentLog,
      'node-fetch': async () => ({ ok: true, body }),
    });
    await expect(callbackCommand(install, fixture.state)).rejects.toThrow(
      'TEST failure during tar completion'
    );
    expect(returned).toBe(true);
    expect(body.destroyed).toBe(true);
  });

  it('drains normal TAR padding beyond the byte-stream high water mark before verifying its checksum', async () => {
    const fixture = await headersFixture('gyp-padding');
    const raw = gunzipSync(fixture.bytes);
    const padding = Buffer.alloc(256 * 1024);
    const checksum = createHash('sha256').update(raw).update(padding).digest('hex');
    let ended = false;
    const body = Readable.from(
      (async function* () {
        yield raw;
        for (let offset = 0; offset < padding.length; offset += 4096) {
          await new Promise<void>((resolve) => setImmediate(resolve));
          yield padding.subarray(offset, offset + 4096);
        }
        ended = true;
      })()
    );
    const install = loadConsumer<HeaderInstall>('nodeGyp', 'lib/install.js', {
      './log': silentLog,
      './download': { download: headerDownload(fixture, [], checksum, () => body) },
    });
    await install(fixture.state, []);
    expect(ended).toBe(true);
    expect(body.readableEnded).toBe(true);
    await assertHeaders(fixture);
  });

  it('roundtrips unchanged app-builder TAR creation and locked extraction', async () => {
    const dir = path.join(root, 'builder', 'source');
    await mkdir(path.join(dir, 'nested'), { recursive: true });
    await writeFile(path.join(dir, 'nested', 'payload.txt'), 'TEST packaged payload\n');
    const outFile = path.join(root, 'builder', 'TEST-product.tar.gz');
    const rawTar = path.join(root, 'builder', 'TEST-product.tar');
    const originalUtil = createRequire(parents.builder)('builder-util') as Record<string, unknown>;
    let compressions = 0;
    const archive = loadConsumer<{ tar: (options: Record<string, unknown>) => Promise<void> }>(
      'builder',
      'out/targets/archive.js',
      {
        'builder-util': {
          ...originalUtil,
          exec: async (_tool: string, args: string[]) => {
            compressions += 1;
            const destination = args.at(-2);
            const source = args.at(-1);
            assert(destination && source);
            // 7zip is outside this migration; compress the actual TAR output with node:zlib.
            await writeFile(destination, gzipSync(await readFile(source)));
          },
        },
        '../toolsets/7zip': { getPath7za: async () => 'TEST-owned-compressor' },
      }
    );
    await archive.tar({
      compression: 'normal',
      format: 'tar.gz',
      outFile,
      dirToArchive: dir,
      isMacApp: false,
      tempDirManager: { getTempFile: async () => rawTar },
    });
    expect(compressions).toBe(1);
    const target = path.join(root, 'builder', 'extracted');
    const extractor = loadConsumer<{
      extractArchive: (file: string, directory: string) => Promise<void>;
    }>('builder', 'out/util/electronGet.js');
    await extractor.extractArchive(outFile, target);
    expect(await readFile(path.join(target, 'nested', 'payload.txt'), 'utf8')).toBe(
      'TEST packaged payload\n'
    );
    expect(existsSync(`${target}.tmp`)).toBe(false);
  });
});
