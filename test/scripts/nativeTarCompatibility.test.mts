/** Exercises the installed tar consumers against isolated archive and HTTP fixtures. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { rootCertificates } from 'node:tls';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import test from 'node:test';

const require = createRequire(import.meta.url);
const execute = promisify(execFile);
const rebuildRequire = createRequire(require.resolve('@electron/rebuild'));
const gypPackage = rebuildRequire.resolve('node-gyp/package.json');
const gypRequire = createRequire(gypPackage);
const builderRequire = createRequire(require.resolve('electron-builder'));
const appBuilderRequire = createRequire(builderRequire.resolve('app-builder-lib'));
const landingRequire = createRequire(join(process.cwd(), 'landing/package.json'));
// Resolve framework metadata through the exported package.json paths.
const nuxtRequire = createRequire(landingRequire.resolve('nuxt/package.json'));
const nitroRequire = createRequire(nuxtRequire.resolve('nitropack/package.json'));
const nftRequire = createRequire(nitroRequire.resolve('@vercel/nft/package.json'));
const preGypPackage = nftRequire.resolve('@mapbox/node-pre-gyp/package.json');
const preGypRequire = createRequire(preGypPackage);

interface TarConsumer {
  create(
    options: { cwd: string; file: string; gzip?: boolean; prefix?: string; portable?: boolean },
    files: string[]
  ): Promise<void>;
  extract(options: { cwd: string; file: string; strip?: number }): Promise<void>;
}

/** Resolve the exact installed dependency edge, rather than a convenient root tar. */
function tarFor(consumer: ReturnType<typeof createRequire>): TarConsumer {
  assert.equal((consumer('tar/package.json') as { version: string }).version, '8.1.12');
  return consumer('tar') as TarConsumer;
}

/** Every fixture owns its directory and removes only that directory after completion. */
async function isolated(run: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'TEST-native-tar-'));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

type Completion = (error?: Error | null) => void;
interface PreGypInstallFixture {
  local(from: string, destination: string, done: Completion): void;
  network(uri: string, destination: string, options: object, done: Completion): void;
  authenticated(options: object, destination: string, done: Completion): void;
}

/** Expose installed consumers with synthetic AWS responses; no provider is contacted. */
async function preGypFixture(archive: Uint8Array): Promise<PreGypInstallFixture> {
  const source = await readFile(join(dirname(preGypPackage), 'lib/install.js'), 'utf8');
  const module = { exports: {} };
  const fixtureRequire = (name: string): unknown =>
    name === './util/s3_setup.js'
      ? {
          detect: () => ({ bucket: 'fixture', prefix: '' }),
          get_s3: () => ({
            getObject: (
              _options: object,
              done: (error: null, data: { Body: Uint8Array }) => void
            ) => done(null, { Body: archive }),
          }),
        }
      : preGypRequire(name.startsWith('.') ? join(dirname(preGypPackage), 'lib', name) : name);
  const load = new Function(
    'require',
    'module',
    'exports',
    'process',
    source +
      '\nmodule.exports = { local: extract_from_local, network: place_binary, authenticated: place_binary_authenticated };'
  );
  load(fixtureRequire, module, module.exports, {
    env: {
      AWS_ACCESS_KEY_ID: 'TEST-key',
      AWS_SECRET_ACCESS_KEY: 'TEST-secret',
    },
    version: process.version,
  });
  return module.exports as PreGypInstallFixture;
}

test('node-pre-gyp local, HTTP, S3 and package consumers complete with tar 8', async () => {
  await isolated(async (directory) => {
    const tar = tarFor(preGypRequire);
    const source = join(directory, 'binary');
    await mkdir(source);
    await writeFile(join(source, 'fixture.node'), 'TEST-binary');
    const archive = join(directory, 'binary.tgz');
    await tar.create({ cwd: directory, file: archive, gzip: true }, ['binary']);
    const bytes = await readFile(archive);
    const fixture = await preGypFixture(bytes);
    const server = createServer((_request, response) => response.end(bytes));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      for (const mode of ['local', 'HTTP', 'S3'] as const) {
        const destination = join(directory, mode);
        await mkdir(destination);
        await new Promise<void>((resolve, reject) => {
          const done: Completion = (error) => (error ? reject(error) : resolve());
          if (mode === 'local') fixture.local(archive, destination, done);
          else if (mode === 'HTTP')
            fixture.network(
              `http://127.0.0.1:${address.port}/binary.tgz`,
              destination,
              { proxy: '' },
              done
            );
          else fixture.authenticated({ package_name: 'fixture.tgz' }, destination, done);
        });
        assert.equal(await readFile(join(destination, 'fixture.node'), 'utf8'), 'TEST-binary');
      }
      const corrupt = join(directory, 'corrupt.tgz');
      await writeFile(corrupt, 'invalid archive');
      await assert.rejects(
        new Promise<void>((resolve, reject) =>
          fixture.local(corrupt, source, (error) => (error ? reject(error) : resolve()))
        )
      );
      const packageSource = await readFile(join(dirname(preGypPackage), 'lib/package.js'), 'utf8');
      const module = { exports: {} };
      const staged = join(directory, 'staged.tgz');
      const fixtureRequire = (name: string): unknown =>
        name === './util/versioning.js'
          ? {
              evaluate: () => ({
                module_path: source,
                module_name: 'fixture',
                staged_tarball: staged,
              }),
            }
          : preGypRequire(name.startsWith('.') ? join(dirname(preGypPackage), 'lib', name) : name);
      new Function('require', 'module', 'exports', packageSource)(
        fixtureRequire,
        module,
        module.exports
      );
      const packageBinary = module.exports as (
        gyp: object,
        args: string[],
        done: Completion
      ) => void;
      await new Promise<void>((resolve, reject) =>
        packageBinary({ package_json: { name: 'TEST-native-tar' }, opts: {} }, [], (error) =>
          error ? reject(error) : resolve()
        )
      );
      const unpacked = join(directory, 'unpacked');
      await mkdir(unpacked);
      await tar.extract({ file: staged, cwd: unpacked, strip: 1 });
      assert.equal(await readFile(join(unpacked, 'fixture.node'), 'utf8'), 'TEST-binary');
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
});

test('app-builder-lib toolset extraction uses installed tar 8 and strips prefix', async () => {
  await isolated(async (directory) => {
    const tar = tarFor(appBuilderRequire);
    const electronGet = appBuilderRequire('./util/electronGet.js') as {
      extractArchive(file: string, dir: string): Promise<void>;
    };
    assert.equal(typeof electronGet.extractArchive, 'function');
    const source = join(directory, 'source');
    const destination = join(directory, 'destination');
    await mkdir(source);
    await writeFile(join(source, 'payload.txt'), 'archive fixture');
    const file = join(directory, 'payload.tar.gz');
    await tar.create({ cwd: source, file, gzip: true, portable: true, prefix: 'package' }, [
      'payload.txt',
    ]);
    await electronGet.extractArchive(file, destination);
    assert.equal(await readFile(join(destination, 'payload.txt'), 'utf8'), 'archive fixture');
  });
});

test(
  'node-pre-gyp waits for HTTP EOF and reports transport errors after the tar terminator',
  { timeout: 5000 },
  async () => {
    await isolated(async (directory) => {
      const tar = tarFor(preGypRequire);
      const source = join(directory, 'binary');
      await mkdir(source);
      await writeFile(join(source, 'fixture.node'), 'TEST-binary');
      const archive = join(directory, 'binary.tar');
      await tar.create({ cwd: directory, file: archive }, ['binary']);
      const bytes = await readFile(archive);
      const fixture = await preGypFixture(bytes);
      let interrupt = false;
      let finishedTransport = false;
      const server = createServer((_request, response) => {
        response.write(bytes);
        // Separate the complete archive from transport EOF so an early callback is observable.
        setTimeout(() => {
          finishedTransport = true;
          if (interrupt) response.destroy();
          else response.end(Buffer.alloc(4096));
        }, 30);
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      try {
        const address = server.address();
        assert.ok(address && typeof address !== 'string');
        for (const interrupted of [false, true]) {
          interrupt = interrupted;
          finishedTransport = false;
          const destination = join(directory, interrupted ? 'interrupted' : 'complete');
          await mkdir(destination);
          let callbacks = 0;
          const error = await new Promise<Error | null | undefined>((resolve) => {
            fixture.network(
              `http://127.0.0.1:${address.port}/binary.tar`,
              destination,
              { proxy: '' },
              (failure) => {
                callbacks++;
                resolve(failure);
              }
            );
          });
          assert.equal(finishedTransport, true, 'install must wait for the original HTTP stream');
          if (interrupted) assert.ok(error, 'a late transport error must fail installation');
          else {
            assert.equal(error, undefined);
            assert.equal(await readFile(join(destination, 'fixture.node'), 'utf8'), 'TEST-binary');
          }
          await new Promise<void>((resolve) => setImmediate(resolve));
          assert.equal(callbacks, 1, 'the original stream must settle installation exactly once');
        }
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve()))
        );
      }
    });
  }
);

test('node-gyp cold HTTP headers preserve checksum validation and filtering', async () => {
  await isolated(async (directory) => {
    const tar = tarFor(gypRequire);
    const cafile = join(directory, 'download-ca.pem');
    assert.ok(rootCertificates[0], 'the configured dispatcher requires a valid public CA');
    await writeFile(cafile, rootCertificates[0]);
    const version = '26.12.1';
    const source = join(directory, `node-v${version}`);
    await mkdir(join(source, 'include/node'), { recursive: true });
    await writeFile(join(source, 'include/node/fixture.h'), '#define FIXTURE 1\n');
    // The tar 8 reader sniffs at least 512 compressed bytes. A tiny archive
    // would consume the trailer before the parser sees the tar end marker.
    const ignored = Array.from({ length: 128 }, (_, i) =>
      createHash('sha256').update(String(i)).digest('hex')
    ).join('\n');
    await writeFile(join(source, 'include/node/ignored.txt'), ignored);
    const archive = join(directory, 'headers.tgz');
    await tar.create({ cwd: directory, file: archive, gzip: true }, [`node-v${version}`]);
    const bytes = await readFile(archive);
    assert(bytes.length > 1024, 'compressed body must exceed tar format sniffing');
    const corruptTrailerBytes = Buffer.from(bytes);
    const trailerEnd = corruptTrailerBytes.length - 1;
    corruptTrailerBytes.writeUInt8(corruptTrailerBytes.readUInt8(trailerEnd) ^ 0xff, trailerEnd);
    const nestedGzipBytes = gzipSync(bytes);
    let servedBytes = bytes;
    let corruptChecksum = false;
    let interruptDownload = false;
    let archiveRequests = 0;
    const server = createServer((request, response) => {
      if (request.url?.endsWith('SHASUMS256.txt')) {
        const servedChecksum = createHash('sha256').update(servedBytes).digest('hex');
        response.end(
          `${corruptChecksum ? '0'.repeat(64) : servedChecksum}  node-v${version}-headers.tar.gz\n`
        );
      } else if (request.url?.endsWith('.tar.gz')) {
        archiveRequests++;
        if (interruptDownload) response.destroy();
        else {
          const archiveBytes = servedBytes;
          const trailerOffset = Math.max(0, archiveBytes.length - 8);
          response.write(archiveBytes.subarray(0, trailerOffset));
          // Deliver the gzip trailer after the archive body to prove the consumer drains to EOF.
          setTimeout(() => response.end(archiveBytes.subarray(trailerOffset)), 100);
        }
      } else {
        response.writeHead(404).end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      const args = [
        join(dirname(gypPackage), 'bin/node-gyp.js'),
        'install',
        `--target=${version}`,
        `--dist-url=http://127.0.0.1:${address.port}`,
        `--cafile=${cafile}`,
        `--devdir=${join(directory, 'valid')}`,
      ];
      await execute(process.execPath, args, { timeout: 30_000 });
      assert.equal(
        await readFile(join(directory, 'valid', version, 'include/node/fixture.h'), 'utf8'),
        '#define FIXTURE 1\n'
      );
      await assert.rejects(
        readFile(join(directory, 'valid', version, 'include/node/ignored.txt')),
        { code: 'ENOENT' }
      );
      servedBytes = corruptTrailerBytes;
      await assert.rejects(
        execute(
          process.execPath,
          [...args.slice(0, -1), `--devdir=${join(directory, 'invalid-gzip-trailer')}`],
          { timeout: 30_000 }
        ),
        /incorrect (?:length|data) check|Z_DATA_ERROR|unexpected end/i
      );
      await assert.rejects(
        readFile(join(directory, 'invalid-gzip-trailer', version, 'include/node/fixture.h')),
        { code: 'ENOENT' }
      );
      // An outer gzip must contain plain tar, not another compressed stream.
      servedBytes = nestedGzipBytes;
      await assert.rejects(
        execute(
          process.execPath,
          [...args.slice(0, -1), `--devdir=${join(directory, 'nested-gzip')}`],
          { timeout: 30_000 }
        ),
        /max decompression ratio exceeded/i
      );
      await assert.rejects(
        readFile(join(directory, 'nested-gzip', version, 'include/node/fixture.h')),
        { code: 'ENOENT' }
      );
      servedBytes = bytes;
      corruptChecksum = true;
      await assert.rejects(
        execute(
          process.execPath,
          [...args.slice(0, -1), `--devdir=${join(directory, 'invalid')}`],
          { timeout: 30_000 }
        ),
        /checksum/
      );
      await assert.rejects(
        readFile(join(directory, 'invalid', version, 'include/node/fixture.h')),
        { code: 'ENOENT' }
      );
      interruptDownload = true;
      await assert.rejects(
        execute(
          process.execPath,
          [...args.slice(0, -1), `--devdir=${join(directory, 'interrupted')}`],
          { timeout: 30_000 }
        ),
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.notEqual(
            (error as Error & { killed?: boolean }).killed,
            true,
            'the consumer must fail before its timeout'
          );
          assert.match(error.message, /socket|fetch|ECONNRESET/i);
          return true;
        }
      );
      await assert.rejects(
        readFile(join(directory, 'interrupted', version, 'include/node/fixture.h')),
        { code: 'ENOENT' }
      );
      assert.equal(archiveRequests, 5, 'all fresh dev directories must download headers');
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
});

test('node-gyp waits for concatenated gzip members and HTTP EOF', async () => {
  await isolated(async (directory) => {
    const tar = tarFor(gypRequire);
    const version = '26.12.1';
    const source = join(directory, `node-v${version}`);
    await mkdir(join(source, 'include/node'), { recursive: true });
    await writeFile(join(source, 'include/node/fixture.h'), '#define FIXTURE 1\n');
    await writeFile(join(source, 'include/node/ignored.txt'), 'not a header');
    const archive = join(directory, 'headers.tgz');
    await tar.create({ cwd: directory, file: archive, gzip: true }, [`node-v${version}`]);
    const archiveBytes = await readFile(archive);
    // A second gzip member adds valid tar padding after the first archive's terminator.
    const padding = gzipSync(Buffer.alloc(4096));
    const bytes = Buffer.concat([archiveBytes, padding]);
    const checksum = createHash('sha256').update(bytes).digest('hex');
    let corruptChecksum = false;
    let interruptDownload = false;
    let archiveRequests = 0;
    const server = createServer((request, response) => {
      if (request.url?.endsWith('SHASUMS256.txt')) {
        response.end(
          `${corruptChecksum ? '0'.repeat(64) : checksum}  node-v${version}-headers.tar.gz\n`
        );
      } else if (request.url?.endsWith('.tar.gz')) {
        archiveRequests++;
        response.write(archiveBytes);
        setTimeout(() => {
          if (interruptDownload) response.destroy();
          else response.end(padding);
        }, 30);
      } else {
        response.writeHead(404).end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      const args = [
        join(dirname(gypPackage), 'bin/node-gyp.js'),
        'install',
        `--target=${version}`,
        `--dist-url=http://127.0.0.1:${address.port}`,
        `--devdir=${join(directory, 'valid')}`,
      ];
      await execute(process.execPath, args, { timeout: 30_000 });
      assert.equal(
        await readFile(join(directory, 'valid', version, 'include/node/fixture.h'), 'utf8'),
        '#define FIXTURE 1\n'
      );
      await assert.rejects(
        readFile(join(directory, 'valid', version, 'include/node/ignored.txt')),
        { code: 'ENOENT' }
      );
      corruptChecksum = true;
      await assert.rejects(
        execute(
          process.execPath,
          [...args.slice(0, -1), `--devdir=${join(directory, 'invalid')}`],
          { timeout: 30_000 }
        ),
        /checksum/
      );
      await assert.rejects(
        readFile(join(directory, 'invalid', version, 'include/node/fixture.h')),
        { code: 'ENOENT' }
      );
      interruptDownload = true;
      await assert.rejects(
        execute(
          process.execPath,
          [...args.slice(0, -1), `--devdir=${join(directory, 'interrupted')}`],
          { timeout: 30_000 }
        ),
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.notEqual(
            (error as Error & { killed?: boolean }).killed,
            true,
            'the consumer must fail before its timeout'
          );
          assert.match(error.message, /socket|fetch|ECONNRESET|premature/i);
          return true;
        }
      );
      await assert.rejects(
        readFile(join(directory, 'interrupted', version, 'include/node/fixture.h')),
        { code: 'ENOENT' }
      );
      assert.equal(archiveRequests, 3, 'all fresh dev directories must download headers');
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
});

test(
  'uncached native node-gyp compilation uses the patched network header consumer',
  {
    skip: process.env.NATIVE_TAR_BUILD !== '1' && 'enabled only in the dedicated native CI job',
  },
  async () => {
    await isolated(async (directory) => {
      tarFor(gypRequire);
      await writeFile(
        join(directory, 'binding.gyp'),
        JSON.stringify({ targets: [{ target_name: 'fixture', sources: ['fixture.cc'] }] })
      );
      await writeFile(
        join(directory, 'fixture.cc'),
        '#include <node.h>\nvoid Init(v8::Local<v8::Object> exports) {}\nNODE_MODULE(NODE_GYP_MODULE_NAME, Init)\n'
      );
      await execute(
        process.execPath,
        [
          join(dirname(gypPackage), 'bin/node-gyp.js'),
          'rebuild',
          `--devdir=${join(directory, 'empty-header-cache')}`,
        ],
        { cwd: directory, timeout: 180_000 }
      );
      assert.ok((await readFile(join(directory, 'build/Release/fixture.node'))).length > 0);
    });
  }
);
