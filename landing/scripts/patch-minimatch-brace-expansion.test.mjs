import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInThisContext } from 'node:vm';

import {
  patchInstalledLegacyMinimatch,
  patchInstalledNodePreGyp,
  rewritePinnedNodePreGypFile,
  rewriteLegacyMinimatchSource,
  writeFileAtomically,
} from './patch-minimatch-brace-expansion.mjs';

const temporaryDirectories = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function createFixture(braceExpansionSource) {
  const landingRoot = mkdtempSync(join(tmpdir(), 'landing-minimatch-patch-'));
  temporaryDirectories.push(landingRoot);
  const packagePath = 'node_modules/minimatch';
  const packageDirectory = join(landingRoot, packagePath);
  const braceExpansionDirectory = join(packageDirectory, 'node_modules/brace-expansion');
  mkdirSync(braceExpansionDirectory, { recursive: true });
  const entrypointPath = join(packageDirectory, 'minimatch.js');
  const legacySource = [
    "'use strict'",
    "var expand = require('brace-expansion')",
    'module.exports = minimatch',
    'minimatch.braceExpand = braceExpand',
    'function minimatch(value, pattern) {',
    '  return braceExpand(pattern).includes(value)',
    '}',
    'function braceExpand(pattern) {',
    '  return expand(pattern)',
    '}',
  ].join('\n');
  writeFileSync(entrypointPath, legacySource, 'utf8');
  writeFileSync(join(braceExpansionDirectory, 'index.js'), braceExpansionSource, 'utf8');

  return {
    entrypointPath,
    landingRoot,
    legacySource,
    lockfile: {
      packages: {
        [packagePath]: {
          version: '3.1.5',
          dependencies: { 'brace-expansion': '^1.1.7' },
        },
      },
    },
  };
}

function createLinkedFixture() {
  const landingRoot = mkdtempSync(join(tmpdir(), 'landing-minimatch-linked-'));
  temporaryDirectories.push(landingRoot);
  const packageDirectory = join(
    landingRoot,
    'node_modules/.store/minimatch@opaque-fixture-hash/node_modules/minimatch',
  );
  const braceExpansionDirectory = join(packageDirectory, 'node_modules/brace-expansion');
  mkdirSync(braceExpansionDirectory, { recursive: true });
  const entrypointPath = join(packageDirectory, 'minimatch.js');
  writeFileSync(
    join(packageDirectory, 'package.json'),
    JSON.stringify({
      name: 'minimatch',
      version: '3.1.5',
      dependencies: { 'brace-expansion': '^1.1.7' },
    }),
    'utf8',
  );
  writeFileSync(
    entrypointPath,
    [
      "'use strict'",
      "var expand = require('brace-expansion')",
      'module.exports = minimatch',
      'minimatch.braceExpand = braceExpand',
      'function minimatch(value, pattern) { return braceExpand(pattern).includes(value) }',
      'function braceExpand(pattern) { return expand(pattern) }',
    ].join('\n'),
    'utf8',
  );
  writeFileSync(
    join(braceExpansionDirectory, 'index.js'),
    "module.exports = { expand: () => ['left', 'right'] }\n",
    'utf8',
  );

  return {
    entrypointPath,
    landingRoot,
    lockfile: {
      packages: {
        'node_modules/logical-parent/node_modules/minimatch': {
          version: '3.1.5',
          dependencies: { 'brace-expansion': '^1.1.7' },
        },
      },
    },
  };
}

describe('landing minimatch brace-expansion compatibility patch', () => {
  it('patches a legacy import and remains idempotent', () => {
    const legacySource = [
      "'use strict'",
      "const expand = require('brace-expansion');",
      'module.exports = pattern => expand(pattern)',
    ].join('\n');

    const firstPass = rewriteLegacyMinimatchSource(legacySource, 'node_modules/minimatch');
    const secondPass = rewriteLegacyMinimatchSource(firstPass.source, 'node_modules/minimatch');

    assert.equal(firstPass.patched, true);
    assert.deepEqual(secondPass, { patched: false, source: firstPass.source });
  });

  it('rejects a partially written compatibility bridge', () => {
    const partialSource = [
      "'use strict'",
      "var braceExpansion = require('brace-expansion')",
      'module.exports = pattern => expand(pattern)',
    ].join('\n');

    assert.throws(
      () => rewriteLegacyMinimatchSource(partialSource, 'node_modules/minimatch'),
      /unsupported brace-expansion import/,
    );
  });

  it('replaces files atomically without changing their mode', () => {
    const directory = mkdtempSync(join(tmpdir(), 'landing-minimatch-atomic-write-'));
    temporaryDirectories.push(directory);
    const filePath = join(directory, 'minimatch.js');
    writeFileSync(filePath, 'before', 'utf8');
    chmodSync(filePath, 0o640);

    writeFileAtomically(filePath, 'after');

    assert.equal(readFileSync(filePath, 'utf8'), 'after');
    assert.equal(statSync(filePath).mode & 0o777, 0o640);
  });

  it('verifies staged code before replacing the installed entrypoint', () => {
    const fixture = createFixture("'use strict'\nmodule.exports = {}\n");

    assert.throws(
      () =>
        patchInstalledLegacyMinimatch({
          landingRoot: fixture.landingRoot,
          lockfile: fixture.lockfile,
        }),
      /compatibility verification failed/,
    );
    assert.equal(readFileSync(fixture.entrypointPath, 'utf8'), fixture.legacySource);
    assert.deepEqual(readdirSync(join(fixture.landingRoot, 'node_modules/minimatch')).sort(), [
      'minimatch.js',
      'node_modules',
    ]);
  });

  it('leaves earlier targets unchanged when a later target is unsupported', () => {
    const fixture = createFixture("module.exports = { expand: () => ['left', 'right'] }\n");
    const unsupportedPackagePath = 'node_modules/unsupported/node_modules/minimatch';
    const unsupportedDirectory = join(fixture.landingRoot, unsupportedPackagePath);
    mkdirSync(unsupportedDirectory, { recursive: true });
    const unsupportedSource =
      "var braceExpansion = require('brace-expansion')\nmodule.exports = expand\n";
    writeFileSync(join(unsupportedDirectory, 'minimatch.js'), unsupportedSource, 'utf8');
    fixture.lockfile.packages[unsupportedPackagePath] = {
      version: '5.1.9',
      dependencies: { 'brace-expansion': '^2.0.1' },
    };

    assert.throws(
      () =>
        patchInstalledLegacyMinimatch({
          landingRoot: fixture.landingRoot,
          lockfile: fixture.lockfile,
        }),
      /unsupported brace-expansion import/,
    );
    assert.equal(readFileSync(fixture.entrypointPath, 'utf8'), fixture.legacySource);
    assert.equal(
      readFileSync(join(unsupportedDirectory, 'minimatch.js'), 'utf8'),
      unsupportedSource,
    );
  });

  it('commits a verified bridge and keeps subsequent runs byte-identical', () => {
    const fixture = createFixture(
      [
        "'use strict'",
        'module.exports = {',
        "  expand: pattern => pattern === '{left,right}' ? ['left', 'right'] : [pattern],",
        '}',
      ].join('\n'),
    );
    mkdirSync(join(fixture.landingRoot, 'node_modules/.store'), { recursive: true });

    const firstRun = patchInstalledLegacyMinimatch({
      landingRoot: fixture.landingRoot,
      lockfile: fixture.lockfile,
    });
    const patchedSource = readFileSync(fixture.entrypointPath, 'utf8');
    const secondRun = patchInstalledLegacyMinimatch({
      landingRoot: fixture.landingRoot,
      lockfile: fixture.lockfile,
    });

    assert.deepEqual(firstRun, { patchedCount: 1, verifiedLegacyCount: 1 });
    assert.deepEqual(secondRun, { patchedCount: 0, verifiedLegacyCount: 1 });
    assert.equal(readFileSync(fixture.entrypointPath, 'utf8'), patchedSource);
  });

  it('discovers and patches npm linked-layout packages by verified store metadata', () => {
    const fixture = createLinkedFixture();

    const result = patchInstalledLegacyMinimatch({
      installStrategy: 'linked',
      landingRoot: fixture.landingRoot,
      lockfile: fixture.lockfile,
    });

    assert.deepEqual(result, { patchedCount: 1, verifiedLegacyCount: 1 });
    assert.match(readFileSync(fixture.entrypointPath, 'utf8'), /braceExpansion\.expand/);
  });
});

const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));
const nodePreGypPatch = join(repositoryRoot, 'patches/@mapbox__node-pre-gyp@2.0.3.patch');
const pinnedTarFiles = ['lib/install.js', 'lib/package.js', 'lib/testpackage.js'];

function installedNodePreGyp() {
  const candidates = [join(repositoryRoot, 'landing/node_modules/@mapbox/node-pre-gyp'),
    join(repositoryRoot, 'node_modules/.pnpm/node_modules/@mapbox/node-pre-gyp')];
  for (const store of [join(repositoryRoot, 'node_modules/.pnpm'), join(repositoryRoot, 'landing/node_modules/.store')]) {
    if (!existsSync(store)) continue;
    for (const name of readdirSync(store))
      candidates.push(join(store, name, 'node_modules/@mapbox/node-pre-gyp'));
  }
  const found = candidates.find(directory => {
    const metadataPath = join(directory, 'package.json');
    if (!existsSync(metadataPath)) return false;
    const metadata = JSON.parse(readFileSync(metadataPath, 'utf8'));
    if (metadata.name !== '@mapbox/node-pre-gyp' || metadata.version !== '2.0.3') return false;
    const requireInstalled = createRequire(metadataPath);
    return requireInstalled('tar/package.json').version === '8.1.12' && pinnedTarFiles.every(file =>
      rewritePinnedNodePreGypFile(readFileSync(join(directory, file), 'utf8'), file).patched === false);
  });
  assert.ok(found, 'install the locked dependency graph before checking the actual tar consumers');
  return found;
}

function createTarFixture(linked = false) {
  const landingRoot = mkdtempSync(join(tmpdir(), 'TEST-landing-tar-'));
  temporaryDirectories.push(landingRoot);
  const packagePath = 'node_modules/@mapbox/node-pre-gyp';
  const directory = linked
    ? join(landingRoot, 'node_modules/.store/pinned/node_modules/@mapbox/node-pre-gyp')
    : join(landingRoot, packagePath);
  mkdirSync(join(directory, 'lib'), { recursive: true });
  writeFileSync(join(directory, 'package.json'), JSON.stringify({ name: '@mapbox/node-pre-gyp', version: '2.0.3' }));
  const installed = installedNodePreGyp();
  for (const file of pinnedTarFiles) writeFileSync(join(directory, file), readFileSync(join(installed, file)));
  const patched = pinnedTarFiles.map(file => !rewritePinnedNodePreGypFile(readFileSync(join(directory, file), 'utf8'), file).patched);
  assert.ok(patched.every(value => value === patched[0]), 'the installed package must be one complete pinned version');
  if (patched[0]) execFileSync('git', ['apply', '--reverse', nodePreGypPatch], { cwd: directory });
  assert.equal(createHash('sha256').update(readFileSync(join(directory, 'lib/install.js'))).digest('hex'),
    'd8aa09d97ea682525b8921d9974cd668015234625a03c73b215379cc260a5ccb');
  return { landingRoot, directory, installed, lockfile: { packages: { [packagePath]: { version: '2.0.3' } } } };
}

function duplicateTarFixture(fixture) {
  const packagePath = 'node_modules/second/node_modules/@mapbox/node-pre-gyp';
  const directory = join(fixture.landingRoot, packagePath);
  mkdirSync(join(directory, 'lib'), { recursive: true });
  writeFileSync(join(directory, 'package.json'), readFileSync(join(fixture.directory, 'package.json')));
  for (const file of pinnedTarFiles) writeFileSync(join(directory, file), readFileSync(join(fixture.directory, file)));
  fixture.lockfile.packages[packagePath] = { version: '2.0.3' };
  return directory;
}

function loadActualTarConsumer(fixture, file, options, seams = {}) {
  const requireInstalled = createRequire(join(fixture.installed, `lib/${file}.js`));
  const source = readFileSync(join(fixture.directory, `lib/${file}.js`), 'utf8');
  assert.equal(rewritePinnedNodePreGypFile(source, `lib/${file}.js`).patched, false);
  const module = { exports: {} };
  const quiet = { info() {}, log() {}, warn() {}, error() {} };
  const requireConsumer = name => {
    if (name === './util/versioning.js') return { evaluate: () => options };
    if (name === './util/napi.js') return { get_napi_build_version_from_command_args: () => undefined };
    if (name === './util/log.js') return quiet;
    if (name === './util/s3_setup.js' && seams.s3) return seams.s3;
    if (name === 'node-fetch' && seams.fetch) return seams.fetch;
    return requireInstalled(name);
  };
  // The unchanged complete installed consumer runs with actual fs/tar/streams and TEST-only process data.
  const wrapper = runInThisContext(`(function(exports, require, module, __filename, __dirname, process, console) {\n${source}\n})`);
  wrapper(module.exports, requireConsumer, module, join(fixture.directory, `lib/${file}.js`), join(fixture.directory, 'lib'),
    { env: seams.env ?? {}, version: process.version, versions: process.versions, nextTick: process.nextTick.bind(process) }, quiet);
  return module.exports;
}

async function invokeTarConsumer(consumer, onComplete = () => {}) {
  let calls = 0;
  const error = await new Promise((resolve, reject) => consumer({ package_json: { name: 'TEST-benign-tar', version: '1.0.0' }, opts: {}, todo: [] }, [], failure => {
    calls += 1;
    try { onComplete(failure); resolve(failure); } catch (error) { reject(error); }
  }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  return error;
}

async function benignArchive(fixture) {
  const tar = createRequire(join(fixture.installed, 'package.json'))('tar');
  const sourceRoot = join(fixture.landingRoot, 'archive-input');
  mkdirSync(join(sourceRoot, 'payload'), { recursive: true });
  writeFileSync(join(sourceRoot, 'payload/fixture.node'), 'TEST archive data; never loaded as code\n');
  writeFileSync(join(sourceRoot, 'payload/readme.txt'), 'complete before callback\n');
  const archive = join(fixture.landingRoot, 'fixture.tgz');
  await tar.create({ cwd: sourceRoot, file: archive, gzip: true }, ['payload']);
  return { tar, archive, bytes: readFileSync(archive) };
}

describe('landing pinned tar consumer compatibility', () => {
  it('patches all exact files atomically, preserves mode and is byte-idempotent', () => {
    const fixture = createTarFixture();
    chmodSync(join(fixture.directory, 'lib/install.js'), 0o640);
    assert.deepEqual(patchInstalledNodePreGyp(fixture), { verifiedPackages: 1, patchedFiles: 3 });
    const before = pinnedTarFiles.map(file => readFileSync(join(fixture.directory, file)));
    assert.deepEqual(patchInstalledNodePreGyp(fixture), { verifiedPackages: 1, patchedFiles: 0 });
    assert.deepEqual(pinnedTarFiles.map(file => readFileSync(join(fixture.directory, file))), before);
    assert.equal(statSync(join(fixture.directory, 'lib/install.js')).mode & 0o777, 0o640);
    assert.deepEqual(readdirSync(join(fixture.directory, 'lib')).sort(), ['install.js', 'package.js', 'testpackage.js']);
  });

  it('preflights every installed copy before changing the first one', () => {
    const fixture = createTarFixture(), second = duplicateTarFixture(fixture);
    const original = readFileSync(join(fixture.directory, 'lib/install.js'));
    writeFileSync(join(second, 'lib/testpackage.js'), '// unknown upstream source\n');
    assert.throws(() => patchInstalledNodePreGyp(fixture), /unexpected source/);
    assert.deepEqual(readFileSync(join(fixture.directory, 'lib/install.js')), original);
    assert.deepEqual(readdirSync(join(fixture.directory, 'lib')).sort(), ['install.js', 'package.js', 'testpackage.js']);
  });

  it('finds linked physical copies, deduplicates aliases and rejects unknown metadata', () => {
    const fixture = createTarFixture(true);
    mkdirSync(join(fixture.landingRoot, 'node_modules/@mapbox'), { recursive: true });
    symlinkSync(fixture.directory, join(fixture.landingRoot, 'node_modules/@mapbox/node-pre-gyp'), 'junction');
    assert.deepEqual(patchInstalledNodePreGyp({ ...fixture, installStrategy: 'linked' }), { verifiedPackages: 1, patchedFiles: 3 });
    writeFileSync(join(fixture.directory, 'package.json'), JSON.stringify({ name: '@mapbox/node-pre-gyp', version: '2.0.4' }));
    assert.throws(() => patchInstalledNodePreGyp({ ...fixture, installStrategy: 'linked' }), /unexpected installed metadata/);
  });

  it('refuses missing or ambiguous installed copies instead of silently skipping them', () => {
    const fixture = createTarFixture();
    fixture.lockfile.packages['node_modules/missing/node_modules/@mapbox/node-pre-gyp'] = { version: '2.0.3' };
    const original = readFileSync(join(fixture.directory, 'lib/install.js'));
    assert.throws(() => patchInstalledNodePreGyp(fixture), /ambiguous npm install layout/);
    assert.deepEqual(readFileSync(join(fixture.directory, 'lib/install.js')), original);
    rmSync(fixture.directory, { recursive: true });
    assert.throws(() => patchInstalledNodePreGyp(fixture), /missing installed package/);
  });

  it('the actual local consumer finishes extraction before invoking its callback once', async () => {
    const fixture = createTarFixture();
    patchInstalledNodePreGyp(fixture);
    const { archive } = await benignArchive(fixture), output = join(fixture.landingRoot, 'local-output');
    const consumer = loadActualTarConsumer(fixture, 'install', { module_path: output, module_name: 'fixture', hosted_tarball: `file://${archive}` });
    const error = await invokeTarConsumer(consumer, failure => {
      assert.equal(failure, undefined);
      assert.equal(readFileSync(join(output, 'readme.txt'), 'utf8'), 'complete before callback\n');
    });
    assert.equal(error, undefined);
  });

  for (const authenticated of [false, true]) {
    it(`the actual ${authenticated ? 'authenticated' : 'public'} consumer awaits complete tar extraction`, async () => {
      const fixture = createTarFixture();
      patchInstalledNodePreGyp(fixture);
      const { bytes } = await benignArchive(fixture), output = join(fixture.landingRoot, 'remote-output');
      let requests = 0, authenticatedReads = 0;
      const server = createServer((_request, response) => {
        requests += 1;
        response.writeHead(authenticated ? 403 : 200);
        response.end(authenticated ? '' : bytes);
      });
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
      try {
        const consumer = loadActualTarConsumer(fixture, 'install', {
          module_path: output, module_name: 'fixture', hosted_tarball: `http://127.0.0.1:${server.address().port}/fixture.tgz`, package_name: 'fixture.tgz',
        }, { env: { AWS_ACCESS_KEY_ID: 'TEST-only', AWS_SECRET_ACCESS_KEY: 'TEST-only' }, s3: {
          detect: () => ({ bucket: 'TEST-only', prefix: '' }),
          get_s3: () => ({ getObject(_input, callback) { authenticatedReads += 1; setImmediate(() => callback(null, { Body: bytes })); } }),
        } });
        assert.equal(await invokeTarConsumer(consumer, failure => {
          assert.equal(failure, undefined);
          assert.equal(readFileSync(join(output, 'fixture.node'), 'utf8'), 'TEST archive data; never loaded as code\n');
        }), undefined);
        assert.equal(requests, 1);
        assert.equal(authenticatedReads, authenticated ? 1 : 0);
      } finally { await new Promise(resolve => server.close(resolve)); }
    });
  }

  it('the actual consumer reports a read or extraction failure once', async () => {
    for (const readError of [false, true]) {
      const fixture = createTarFixture();
      patchInstalledNodePreGyp(fixture);
      const body = readError
        ? new Readable({ read() { this.destroy(new Error('TEST input read failed')); } })
        : Readable.from([Buffer.from('TEST invalid archive, not executable')]);
      const consumer = loadActualTarConsumer(fixture, 'install', {
        module_path: join(fixture.landingRoot, 'bad-output'), module_name: 'fixture', hosted_tarball: 'http://127.0.0.1/TEST-no-network',
      }, { fetch: async () => ({ ok: true, body }) });
      const error = await invokeTarConsumer(consumer);
      assert.ok(error instanceof Error);
      if (readError) assert.match(error.message, /TEST input read failed/);
    }
  });

  it('the actual packaging consumer awaits archive completion and preserves its filter', async () => {
    const fixture = createTarFixture();
    patchInstalledNodePreGyp(fixture);
    const { tar } = await benignArchive(fixture), input = join(fixture.landingRoot, 'archive-input/payload');
    writeFileSync(join(input, '.private'), 'excluded\n');
    const archive = join(fixture.landingRoot, 'packaged/result.tgz');
    const consumer = loadActualTarConsumer(fixture, 'package', { module_path: input, module_name: 'fixture', staged_tarball: archive });
    assert.equal(await invokeTarConsumer(consumer, failure => {
      assert.equal(failure, undefined);
      assert.ok(statSync(archive).size > 0);
    }), undefined);
    const entries = [];
    await tar.list({ file: archive, onentry: entry => entries.push(entry.path) });
    assert.deepEqual(entries.sort(), ['payload/fixture.node', 'payload/readme.txt']);
    writeFileSync(join(fixture.landingRoot, 'blocked'), 'not a directory');
    const failure = loadActualTarConsumer(fixture, 'package', { module_path: input, module_name: 'fixture', staged_tarball: join(fixture.landingRoot, 'blocked/result.tgz') });
    assert.ok(await invokeTarConsumer(failure) instanceof Error);
  });
});
