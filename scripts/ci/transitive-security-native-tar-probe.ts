// Verify installed node-pre-gyp consumers with disposable archives and loopback HTTP.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

type Completion = (error?: Error | null) => void;
type Runtime = (gyp: object, args: string[], done: Completion) => void;
interface InstallFixture {
  local(from: string, destination: string, done: Completion): void;
  network(uri: string, destination: string, options: object, done: Completion): void;
  authenticated(options: object, destination: string, done: Completion): void;
}
interface Tar {
  create(options: { cwd: string; file: string; gzip: boolean }, files: string[]): Promise<void>;
}

// Bound callback-based operations and reject callbacks reported more than once.
async function completed(run: (done: Completion) => void): Promise<void> {
  let calls = 0;
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Native tar callback timed out')), 2000);
    try {
      run((error) => {
        calls++;
        clearTimeout(timeout);
        if (error) reject(error);
        else resolve();
      });
    } catch (error) {
      clearTimeout(timeout);
      reject(error);
    }
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(calls, 1, 'each native operation must complete exactly once');
}

// Load the installed runtime, replacing only provider and binary-test dependencies.
async function loadRuntime(
  root: string,
  filename: string,
  overrides: Record<string, unknown>,
  suffix = ''
): Promise<unknown> {
  const source = await readFile(join(root, 'lib', filename), 'utf8');
  const installedRequire = createRequire(join(root, 'lib', filename));
  const fixtureRequire = (name: string): unknown =>
    Object.hasOwn(overrides, name) ? overrides[name] : installedRequire(name);
  const module = { exports: {} };
  new Function('require', 'module', 'exports', 'process', source + suffix)(
    fixtureRequire,
    module,
    module.exports,
    {
      env: { AWS_ACCESS_KEY_ID: 'TEST-key', AWS_SECRET_ACCESS_KEY: 'TEST-secret' },
      version: process.version,
    }
  );
  return module.exports;
}

// Exercise every changed tar consumer without loading a native binary or contacting AWS.
export async function verifyNodePreGypBehavior(root: string): Promise<void> {
  const installedRequire = createRequire(join(root, 'package.json'));
  assert.equal(installedRequire('tar/package.json').version, '8.1.12');
  const tar = installedRequire('tar') as Tar;
  const directory = await mkdtemp(join(tmpdir(), 'TEST-npm-native-tar-'));
  try {
    const source = join(directory, 'binary');
    await mkdir(source);
    await writeFile(join(source, 'fixture.node'), 'TEST-binary');
    const archive = join(directory, 'binary.tgz');
    await tar.create({ cwd: directory, file: archive, gzip: true }, ['binary']);
    const bytes = await readFile(archive);
    const fixture = (await loadRuntime(
      root,
      'install.js',
      {
        './util/s3_setup.js': {
          detect: () => ({ bucket: 'fixture', prefix: '' }),
          get_s3: () => ({
            getObject: (_options: object, done: (error: null, data: { Body: Buffer }) => void) =>
              done(null, { Body: bytes }),
          }),
        },
      },
      '\nmodule.exports = { local: extract_from_local, network: place_binary, authenticated: place_binary_authenticated };'
    )) as InstallFixture;
    const server = createServer((_request, response) => response.end(bytes));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      for (const mode of ['local', 'HTTP', 'S3']) {
        const destination = join(directory, mode);
        // Public install creates this directory before entering these private consumers.
        await mkdir(destination);
        await completed((done) => {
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
      await assert.rejects(completed((done) => fixture.local(corrupt, source, done)));
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      );
    }
    const staged = join(directory, 'staged.tgz');
    const versioning = {
      evaluate: () => ({ module_path: source, module_name: 'fixture', staged_tarball: staged }),
    };
    const packageBinary = (await loadRuntime(root, 'package.js', {
      './util/versioning.js': versioning,
    })) as Runtime;
    const gyp = { package_json: { name: 'TEST-native-tar' }, opts: {} };
    await completed((done) => packageBinary(gyp, [], done));
    assert.ok((await readFile(staged)).length > 0);
    const destination = join(directory, 'testpackage');
    let binaryTests = 0;
    const testPackage = (await loadRuntime(root, 'testpackage.js', {
      './util/versioning.js': {
        evaluate: () => ({ module_path: destination, staged_tarball: staged }),
      },
      './testbinary.js': (_gyp: object, _args: string[], done: Completion) => {
        binaryTests++;
        done();
      },
    })) as Runtime;
    await completed((done) => testPackage(gyp, [], done));
    assert.equal(binaryTests, 1);
    assert.equal(await readFile(join(destination, 'fixture.node'), 'utf8'), 'TEST-binary');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
