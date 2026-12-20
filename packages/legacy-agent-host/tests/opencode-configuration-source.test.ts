import assert from 'node:assert/strict';
import crypto, { createHash } from 'node:crypto';
import fs, { fstatSync, linkSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, parse as parsePath, sep } from 'node:path';
import { test } from 'node:test';

import { captureOpenCodeReadinessOrigin, captureReadinessPreparation, originalReadinessSubset, readOpenCodeReadinessSource } from '../dist/adapters/providers/OpenCodeReadinessOrigin.js';
import { PreparedOpenCodeReadinessOrigin, protectRetainedReadinessOrigin } from '../dist/adapters/providers/PreparedOpenCodeReadinessOrigin.js';
import { createOpenCodeLocalModelReadiness } from '../dist/adapters/providers/OpenCodeLocalModelReadiness.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { ModelProbeOwner } from '../dist/management/ModelProbeOwner.js';
import { ManagementResourceFence } from '../dist/management/ManagementResourceFence.js';
import { managementDigest } from '../dist/management/identity.js';
import type { LocalModelReadinessOrigin, ReadinessSourceReference } from '../dist/management/commandRecords.js';
import { localModelReadinessOriginSchema, ManagementCommandError } from '../dist/management/commandRecords.js';
import { captureOpenCodeConfigurationSource, prepareOpenCodeConfigurationSource,
  PreparedOpenCodeConfigurationSource } from '../dist/adapters/providers/OpenCodeConfigurationSource.js';
import { openCodeConfigurationReferenceSchema } from '../dist/composition/openCodeConfigurationReference.js';
import { captureOpenCodeV2Configuration } from '../dist/adapters/providers/OpenCodeV2CapturedConfiguration.js';
import { captureOpenCodeV2SessionCredential } from '../dist/adapters/providers/OpenCodeV2SessionCredential.js';
import { capturedOpenCodeV2KeysEqual, OpenCodeV2CredentialScope } from '../dist/adapters/providers/OpenCodeV2CredentialScope.js';
import { PreparedOpenCodeV2Credential } from '../dist/adapters/providers/PreparedOpenCodeV2Credential.js';
import { deriveSecretFingerprint } from '../dist/management/secretFingerprint.js';
import { prepareOpenCodeTestAccount, prepareOpenCodeTestAuth, testOpenCodeFingerprintKdf } from './fixtures/prepared-opencode-account.ts';
import { AcceptedOpenCodeV2FileKey, DeferredOpenCodeV2FileKey, createOpenCodeV2FileMaterialization,
  openCodeV2NativeFileWitnessSchema, openCodeV2SelectedSourceReference, selectedFilePaths,
  originalOpenCodeV2FilePolicy,
} from '../dist/adapters/providers/OpenCodeV2SelectedFileKey.js';
import type { OpenCodeManagementProfile } from '../dist/management/profile.js';
import {
  mapOpenCodeV2SelectedModel,
  selectOpenCodeV2ProviderConfiguration,
} from '../dist/composition/openCodeSelectedProviderConfiguration.js';

function fixture(t: { after(cleanup: () => void): void }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-opencode-config-source-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, 'home'),
    project = join(root, 'project'),
    xdg = join(root, 'xdg');
  for (const path of [home, project, xdg]) mkdirSync(path);
  const write = (path: string, value: unknown) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(value), { mode: 0o600 });
  };
  const input = {
    cwd: project,
    environment: {
      HOME: home,
      XDG_CONFIG_HOME: xdg,
      OPENCODE_CONFIG: join(root, 'explicit.json'),
      OPENCODE_CONFIG_CONTENT:
        '{"provider":{"TEST-local":{"models":{"TEST-model":{"name":"inline"}}}}}',
    },
  };
  return { root, home, project, xdg, input, write };
}

async function freshV2Source(profile: OpenCodeManagementProfile, current: () => boolean = () => true) {
  const prepared = await PreparedOpenCodeConfigurationSource.fresh(profile, testOpenCodeFingerprintKdf,
    current, () => { assert.equal(current(), true); });
  profile.embedded!.configurationSource = prepared.reference;
  const source = captureOpenCodeConfigurationSource(profile, prepared.reference, current,
    undefined, undefined, prepared);
  return { source, config: source.read() };
}

test('protected configuration references retain complete raw material and expose no independent fast witness', async (t) => {
  const f = fixture(t), path = join(f.project, 'opencode.json');
  f.write(path, { provider: { 'TEST-local': { options: { apiKey: 'TEST-protected-reference-key' } } } });
  const legacy = captureOpenCodeConfigurationSource(f.input);
  const prepared = await PreparedOpenCodeConfigurationSource.fresh(
    f.input, testOpenCodeFingerprintKdf, () => true, () => {});
  const reference = prepared.reference, encoded = JSON.stringify(reference);
  assert.deepEqual(Object.keys(reference).sort(), ['fingerprint', 'fingerprintKdf', 'scope', 'version']);
  assert.equal(reference.version, 2);
  assert.deepEqual(reference.fingerprintKdf, testOpenCodeFingerprintKdf);
  for (const digest of [...legacy.reference.files.map(row => row.digest), legacy.reference.inlineDigest])
    if (digest) assert.ok(!encoded.includes(digest), 'fresh durable form omits every historical fast witness');
  assert.ok(!encoded.includes('TEST-protected-reference-key'));
  assert.deepEqual(openCodeConfigurationReferenceSchema.parse(reference), reference);
  const originalBytes = readFileSync(path);
  mkdirSync(join(f.xdg, 'opencode'));
  const cold = await prepareOpenCodeConfigurationSource(f.input, reference, () => true, () => {});
  assert.deepEqual(cold.reference, reference);
  assert.deepEqual(cold.read(), legacy.read());
  assert.deepEqual(readFileSync(path), originalBytes, 'cold verification does not rewrite configuration');
  const noKdf = t.mock.method(crypto, 'scrypt', () => assert.fail('completed synchronous capture must not derive'));
  try {
    syncBuiltinESMExports();
    const observed = captureOpenCodeConfigurationSource(f.input, reference,
      () => true, undefined, undefined, cold.prepared);
    assert.equal(observed.isCurrent(), true);
    assert.equal(observed.selectedKeyOrigin('TEST-local')?.value, 'TEST-protected-reference-key');
    assert.throws(() => captureOpenCodeConfigurationSource(f.input, legacy.reference),
      { reason: 'configuration-changed' }, 'retained weak material cannot requalify without its protected proof');
    assert.deepEqual(openCodeConfigurationReferenceSchema.parse(legacy.reference), legacy.reference);
  } finally { noKdf.mock.restore(); syncBuiltinESMExports(); }
  const padded = { ...f.input, environment: { ...f.input.environment,
    OPENCODE_CONFIG_CONTENT: ' \n' + f.input.environment.OPENCODE_CONFIG_CONTENT + '\n ' } };
  assert.deepEqual(captureOpenCodeConfigurationSource(padded).reference, legacy.reference,
    'legacy trimming remains exact');
  await assert.rejects(prepareOpenCodeConfigurationSource(padded, reference, () => true, () => {}),
    { reason: 'configuration-changed' }, 'protected verification includes the original inline bytes');
});

test('protected configuration consumption refuses absent, forged and structurally supplied native captures', async (t) => {
  const f = fixture(t);
  const prepared = await PreparedOpenCodeConfigurationSource.fresh(
    f.input, testOpenCodeFingerprintKdf, () => true, () => {});
  const reference = prepared.reference;
  const actual = captureOpenCodeConfigurationSource(f.input, reference, () => true,
    undefined, undefined, prepared);
  assert.throws(() => captureOpenCodeConfigurationSource(f.input, reference), { reason: 'configuration-changed' });
  const forged: PreparedOpenCodeConfigurationSource = Object.create(PreparedOpenCodeConfigurationSource.prototype);
  Object.defineProperty(forged, 'capture', { value: () => actual });
  assert.throws(() => captureOpenCodeConfigurationSource(f.input, reference, () => true,
    undefined, undefined, forged), { reason: 'configuration-changed' });
  const profile = { ...f.input, provider: 'opencode' as const, profileId: 'TEST-profile',
    configRevision: 'TEST-config', accountBinding: 'TEST-account', timeoutMs: 1000,
    endpoint: 'http://127.0.0.1:1', executable: { path: join(f.root, 'TEST-unused'), sha256: 'a'.repeat(64) },
    nativeGeneration: 'v2' as const, protocolRevision: '2.1.4' as const,
    nativeModel: { providerId: 'TEST-local', modelId: 'TEST-model' },
    embedded: { version: '2.1.4' as const, directory: f.root, manifestSha256: 'b'.repeat(64),
      platform: 'linux' as const, arch: 'x64' as const, externalDirectory: 'deny' as const,
      configurationSource: reference } };
  const { prepared: _nominal, ...structural } = actual;
  assert.throws(() => captureOpenCodeV2Configuration(profile, profile.nativeModel, () => true,
    'model', { source: structural, config: actual.read() }), { reason: 'configuration-changed' });
  assert.equal(captureOpenCodeV2Configuration(profile, profile.nativeModel, () => true,
    'model', { source: actual, config: actual.read() }).isCurrent(), true);
  const wrong = { ...reference, fingerprint: '0'.repeat(64) };
  assert.throws(() => captureOpenCodeConfigurationSource(f.input, wrong, () => true,
    undefined, undefined, prepared), { reason: 'configuration-changed' });
  assert.equal(actual.isCurrent(), true, 'another caller mismatch does not poison the original');
  for (const malformed of [
    { ...reference, version: 3 }, { ...reference, fingerprintKdf: undefined },
    { ...reference, fingerprintKdf: { version: 1, salt: 'invalid' } },
    { ...reference, files: [] }, { ...reference, inlineDigest: null },
  ]) assert.equal(openCodeConfigurationReferenceSchema.safeParse(malformed).success, false);
});

for (const drift of ['source', 'owner', 'descriptor', 'operation'] as const)
  test(`protected configuration refuses ${drift} drift during actual crypto settlement`, async (t) => {
    const f = fixture(t), path = join(f.project, 'opencode.json');
    f.write(path, { model: 'TEST-local/TEST-model' });
    let owner = true, operation = true;
    const issued = await PreparedOpenCodeConfigurationSource.fresh(
      f.input, testOpenCodeFingerprintKdf, () => true, () => {});
    const reference = issued.reference;
    const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    const derive = crypto.scrypt;
    const pause = t.mock.method(crypto, 'scrypt',
      (...args: Parameters<typeof crypto.scrypt>) => {
        const [password, salt, length, options, callback] = args;
        started.resolve();
        return derive(password, salt, length, options, (error, value) => {
          void release.promise.then(() => callback(error, value));
        });
      });
    try {
      syncBuiltinESMExports();
      const pending = prepareOpenCodeConfigurationSource(f.input, reference, () => owner,
        () => { assert.equal(operation, true, 'TEST original operation retired'); });
      const refusal = assert.rejects(pending);
      await started.promise;
      if (drift === 'source') f.write(path, { model: 'TEST-local/TEST-changed' });
      else if (drift === 'owner') owner = false;
      else if (drift === 'operation') operation = false;
      else reference.fingerprintKdf.salt = 'f'.repeat(32);
      release.resolve();
      await refusal;
    } finally {
      release.resolve(); pause.mock.restore(); syncBuiltinESMExports();
    }
  });

test('a completed protected configuration retains observed original input loss after byte restoration', async (t) => {
  const f = fixture(t);
  const prepared = await PreparedOpenCodeConfigurationSource.fresh(
    f.input, testOpenCodeFingerprintKdf, () => true, () => {});
  const reference = prepared.reference;
  const captured = captureOpenCodeConfigurationSource(f.input, reference, () => true,
    undefined, undefined, prepared);
  const original = f.input.environment.OPENCODE_CONFIG_CONTENT;
  f.input.environment.OPENCODE_CONFIG_CONTENT = '{"model":"TEST-changed-original"}';
  assert.equal(captured.isCurrent(), false);
  f.input.environment.OPENCODE_CONFIG_CONTENT = original;
  assert.equal(captured.isCurrent(), false, 'restoring identical original input does not restore lost custody');
  assert.throws(() => captureOpenCodeConfigurationSource(f.input, reference, () => true,
    undefined, undefined, prepared), { reason: 'configuration-changed' });
  const cold = await prepareOpenCodeConfigurationSource(f.input, reference, () => true, () => {});
  assert.equal(cold.isCurrent(), true, 'a separate cold verification may establish its own original');
});

test('a prepared configuration check brackets each original read with one owner check per side', async (t) => {
  const f = fixture(t);
  f.write(join(f.project, 'opencode.json'), { model: 'TEST-model' });
  const events: string[] = [];
  let ownerCalls = 0, loseAt = Infinity;
  const prepared = await PreparedOpenCodeConfigurationSource.fresh(f.input, testOpenCodeFingerprintKdf, () => {
    events.push('owner');
    return ++ownerCalls < loseAt;
  }, () => {});
  const captured = captureOpenCodeConfigurationSource(f.input, prepared.reference, () => {
    events.push('capture-owner');
    return true;
  }, undefined, undefined, prepared);
  const lstat = fs.lstatSync;
  const reads = t.mock.method(fs, 'lstatSync', function (this: unknown, ...args: Parameters<typeof lstat>) {
    if (events.at(-1) !== 'read') events.push('read');
    return Reflect.apply(lstat, this, args) as ReturnType<typeof lstat>;
  });
  syncBuiltinESMExports();
  try {
    const observe = (check: () => void) => {
      events.length = 0;
      check();
      return [...events];
    };
    assert.deepEqual(observe(() => prepared.assertCurrent()), ['owner', 'read', 'owner'],
      'adjacent owner checks around the bracket observe nothing new');
    assert.deepEqual(observe(() => assert.equal(captured.isCurrent(), true)),
      ['owner', 'read', 'owner', 'capture-owner', 'owner', 'read', 'owner'],
      'the capture owner is still checked between both physical original reads');
    // The owner check after the original read still refuses a loss during that read.
    loseAt = ownerCalls + 2;
    assert.throws(() => prepared.assertCurrent(), { reason: 'configuration-changed' });
    loseAt = Infinity;
    assert.throws(() => prepared.assertCurrent(), { reason: 'configuration-changed' },
      'an observed loss cannot heal');
  } finally {
    reads.mock.restore();
    syncBuiltinESMExports();
  }
});

test('captured configuration and selected key joins compare private values without hashing credentials', (t) => {
  const f = fixture(t);
  f.write(join(f.project, 'opencode.json'), {
    provider: { 'TEST-local': { options: { apiKey: 'TEST-original-key', baseURL: 'http://127.0.0.1:1' } } },
  });
  const captured = captureOpenCodeConfigurationSource(f.input), copy = captured.read();
  const observe = t.mock.method(crypto, 'createHash', () => {
    assert.fail('a synchronous private-value equality must not derive a credential fingerprint');
  });
  try {
    syncBuiltinESMExports();
    assert.equal(captured.matchesConfiguration(copy), true);
    assert.equal(captured.selectedKeyOrigin('TEST-local')?.value, 'TEST-original-key');
    const provider = copy.provider as Record<string, { options: Record<string, unknown> }>;
    provider['TEST-local']!.options.apiKey = 'TEST-replaced-key';
    assert.equal(captured.matchesConfiguration(copy), false, 'a different selected key still refuses the join');
    assert.equal(captured.selectedKeyOrigin('TEST-local')?.value, 'TEST-original-key', 'the captured original remains isolated');
  } finally {
    observe.mock.restore();
    syncBuiltinESMExports();
  }
});

test('synchronous OpenCode configuration observation preserves clone isolation and closing freshness', (t) => {
  const f = fixture(t), path = join(f.project, 'opencode.json');
  const value = { provider: { 'TEST-local': { options: { apiKey: 'TEST-original-key' } } } };
  f.write(path, value);
  const captured = captureOpenCodeConfigurationSource(f.input, undefined, () => true, 'project', config => {
    const provider = config.provider as typeof value.provider;
    provider['TEST-local'].options.apiKey = 'TEST-observed-copy-only';
  });
  assert.equal(captured.selectedKeyOrigin('TEST-local')?.value, 'TEST-original-key');
  assert.equal(((captured.read().provider as typeof value.provider)['TEST-local']).options.apiKey,
    'TEST-original-key', 'the synchronous observer cannot mutate the retained parsed documents');
  f.write(path, { model: 'TEST-replaced-after-capture' });
  assert.equal(captured.isCurrent(), false);
  assert.throws(captured.read, { reason: 'configuration-changed' },
    'the capture still exposes only freshly guarded reads after return');

  for (const change of ['source', 'owner'] as const) {
    const changed = fixture(t), source = join(changed.project, 'opencode.json');
    changed.write(source, value);
    let current = true;
    let derivedKey: unknown;
    assert.throws(() => captureOpenCodeConfigurationSource(changed.input, undefined, () => current, 'project', config => {
      derivedKey = (config.provider as typeof value.provider)['TEST-local'].options.apiKey;
      if (change === 'owner') current = false;
      else changed.write(source, { provider: { 'TEST-local': { options: { apiKey: 'TEST-replaced-key' } } } });
    }), { reason: 'configuration-changed' }, 'a change after key derivation refuses the entire capture');
    assert.equal(derivedKey, 'TEST-original-key', 'a derived key cannot escape a failed closing observation');
  }
  let observed = false;
  assert.throws(() => captureOpenCodeConfigurationSource(f.input, undefined, () => false, 'project', () => {
    observed = true;
  }), { reason: 'configuration-changed' });
  assert.equal(observed, false, 'original owner authority precedes configuration observation');
});

test('OpenCode creating its own config directory keeps an absent configuration current', async (t) => {
  const f = fixture(t);
  const input = { cwd: f.project, environment: { HOME: f.home, XDG_CONFIG_HOME: f.xdg } };
  const prepared = await PreparedOpenCodeConfigurationSource.fresh(
    input, testOpenCodeFingerprintKdf, () => true, () => {});
  const captured = captureOpenCodeConfigurationSource(
    input, prepared.reference, () => true, undefined, undefined, prepared);
  // Native startup creates XDG_CONFIG_HOME/opencode before the first member can be proved ready.
  mkdirSync(join(f.xdg, 'opencode'));
  writeFileSync(join(f.xdg, 'opencode/.gitignore'), 'node_modules\n');
  mkdirSync(join(f.home, '.config'));
  assert.equal(captured.isCurrent(), true, 'documents that are still absent remain the same configuration');
  const retained = await prepareOpenCodeConfigurationSource(input, captured.reference, () => true, () => {});
  assert.equal(retained.digest, captured.digest);
  f.write(join(f.xdg, 'opencode/opencode.json'), { model: 'TEST-local/TEST-model' });
  assert.equal(captured.isCurrent(), false, 'a document that appears is still a configuration change');
});

test('captured OpenCode config keeps donor precedence and stores only original source identities', async (t) => {
  const f = fixture(t);
  f.write(join(f.home, '.config/opencode/opencode.json'), {
    model: 'TEST-local/TEST-model',
    provider: {
      'TEST-local': {
        npm: '@ai-sdk/openai-compatible',
        options: { baseURL: 'http://127.0.0.1:12345/v1', apiKey: 'TEST-private-key' },
        models: { 'TEST-model': { name: 'canonical', limit: { context: 20000, output: 1000 } } },
      },
    },
  });
  f.write(join(f.xdg, 'opencode/opencode.jsonc'), {
    provider: { 'TEST-local': { models: { 'TEST-model': { name: 'xdg' } } } },
  });
  f.write(f.input.environment.OPENCODE_CONFIG, {
    provider: {
      'TEST-local': { models: { 'TEST-model': { name: 'explicit', limit: { output: 128 } } } },
    },
  });
  f.write(join(f.project, 'opencode.jsonc'), {
    provider: { 'TEST-local': { models: { 'TEST-model': { name: 'project' } } } },
  });
  let current = true;
  const captured = captureOpenCodeConfigurationSource(f.input, undefined, () => current);
  assert.deepEqual(captured.read(), {
    model: 'TEST-local/TEST-model',
    provider: {
      'TEST-local': {
        npm: '@ai-sdk/openai-compatible',
        options: { baseURL: 'http://127.0.0.1:12345/v1', apiKey: 'TEST-private-key' },
        models: { 'TEST-model': { name: 'project', limit: { context: 20000, output: 128 } } },
      },
    },
  });
  assert.equal(captured.reference.files.length, 7);
  assert.equal(captured.selectedKeyOrigin('TEST-local')?.kind, 'file');
  const keyOrigin = captured.selectedKeyOrigin('TEST-local');
  assert.ok(keyOrigin?.kind === 'file');
  assert.equal(keyOrigin.path, join(f.home, '.config/opencode/opencode.json'),
    'later model-only documents retain the actual original key leaf');
  assert.ok(!JSON.stringify(captured.reference).includes('TEST-private-key'));
  assert.throws(() => captureOpenCodeConfigurationSource(f.input, captured.reference),
    { reason: 'configuration-changed' }, 'historical metadata cannot authorize the private donor');
  const protectedCapture = await PreparedOpenCodeConfigurationSource.fresh(f.input,
    testOpenCodeFingerprintKdf, () => current, () => { assert.equal(current, true); });
  const retained = await prepareOpenCodeConfigurationSource(f.input, protectedCapture.reference,
    () => current, () => { assert.equal(current, true); });
  assert.equal(retained.digest, managementDigest(protectedCapture.reference));
  assert.deepEqual(retained.read(), captured.read());
  const global = captureOpenCodeConfigurationSource(f.input, undefined, () => true, 'global');
  assert.equal(global.reference.files.length, 5);
  const protectedGlobal = await PreparedOpenCodeConfigurationSource.fresh(f.input,
    testOpenCodeFingerprintKdf, () => current, () => { assert.equal(current, true); }, 'global');
  assert.equal((await prepareOpenCodeConfigurationSource({ ...f.input, cwd: f.home },
    protectedGlobal.reference, () => current, () => { assert.equal(current, true); })).digest,
    managementDigest(protectedGlobal.reference), 'global sources cannot import the caller project');
  await assert.rejects(prepareOpenCodeConfigurationSource({ ...f.input, cwd: f.home },
    protectedCapture.reference, () => current, () => { assert.equal(current, true); }),
    { reason: 'configuration-changed' });
  const data = join(f.root, 'data'), auth = join(data, 'opencode', 'auth.json');
  mkdirSync(data, { mode: 0o700 });
  const selection = { providerId: 'TEST-local', modelId: 'TEST-model' };
  const profile: OpenCodeManagementProfile = {
    ...f.input, environment: { ...f.input.environment, XDG_DATA_HOME: data },
    provider: 'opencode', profileId: 'TEST-profile', accountBinding: 'TEST-account',
    configRevision: 'TEST-revision', executable: { path: process.execPath, sha256: 'a'.repeat(64) },
    endpoint: 'http://127.0.0.1:12345', timeoutMs: 1000,
    nativeGeneration: 'v2', protocolRevision: '2.1.4', nativeModel: selection,
    embedded: { version: '2.1.4', directory: f.root, manifestSha256: 'b'.repeat(64),
      platform: process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux',
      arch: process.arch === 'arm64' ? 'arm64' : 'x64', externalDirectory: 'deny' },
  };
  const profileSource = await freshV2Source(profile, () => current);
  const writeKey = (key: string) => f.write(auth, { 'TEST-local': { type: 'api', key } });
  writeKey('TEST-conflicting-key');
  const originalAuth = readFileSync(auth);
  const explicit = captureOpenCodeV2Configuration(profile, selection, () => current, 'model', profileSource);
  assert.equal(explicit.key?.readKey(), 'TEST-private-key', 'original explicit config wins same-account plain auth');
  assert.deepEqual(readFileSync(auth), originalAuth, 'selecting a config key cannot rewrite auth');
  assert.equal(capturedOpenCodeV2KeysEqual(explicit.key,
    new OpenCodeV2CredentialScope(profile, selection.providerId, () => current).capture()), false);
  writeKey('TEST-private-key');
  const configuration = captureOpenCodeV2Configuration(profile, selection, () => current, 'model', profileSource);
  assert.equal(capturedOpenCodeV2KeysEqual(configuration.key,
    new OpenCodeV2CredentialScope(profile, selection.providerId, () => current).capture()), true,
    'matching literal key retains the original auth-only material');
  const configuredKey = configuration.key;
  assert.ok(configuredKey);
  const preparedKey = await PreparedOpenCodeV2Credential.fresh(configuredKey, () => {}, testOpenCodeFingerprintKdf);
  assert.throws(() => captureOpenCodeV2SessionCredential(profile, selection.providerId,
    configuration.isCurrent, preparedKey, { ...configuredKey }), { code: 'held' }, 'a structurally equal view has no provenance');
  assert.throws(() => captureOpenCodeV2SessionCredential(profile, selection.providerId,
    () => configuration.isCurrent(), preparedKey, configuredKey), { code: 'held' }, 'another configuration owner cannot borrow it');
  assert.throws(() => captureOpenCodeV2SessionCredential({ ...profile, accountBinding: 'TEST-foreign' }, selection.providerId,
    configuration.isCurrent, preparedKey, configuredKey), { code: 'held' });
  const session = captureOpenCodeV2SessionCredential(profile, selection.providerId, configuration.isCurrent, preparedKey, configuredKey);
  assert.equal(session.isCurrent(), true);
  writeKey('TEST-replaced-key');
  assert.equal(configuration.isCurrent(), false, 'explicit config key keeps its original auth witness');
  assert.equal(session.isCurrent(), false, 'session current includes the captured config/key guard');
  writeKey('TEST-private-key');
  assert.equal(configuration.isCurrent(), true);

  const running = captureOpenCodeV2Configuration(profile, selection, () => current, 'model', profileSource);
  running.bindRunningSession();
  assert.ok(running.key);
  const runningKey = await PreparedOpenCodeV2Credential.fresh(running.key, () => {}, testOpenCodeFingerprintKdf);
  const runningSession = captureOpenCodeV2SessionCredential(profile, selection.providerId, running.isCurrent, runningKey, running.key);
  f.write(join(f.project, 'opencode.jsonc'), {
    provider: { 'TEST-local': { models: { 'TEST-model': { name: 'next-capture' } } } },
  });
  assert.equal(configuration.isCurrent(), false, 'unbound capture still checks original source bytes');
  assert.equal(session.isCurrent(), false);
  assert.equal(running.isCurrent(), true, 'running capture retains its original private config');
  assert.equal(runningSession.isCurrent(), true);
  current = false;
  assert.equal(running.isCurrent(), false, 'binding the config never removes owner authority');
  assert.equal(runningSession.isCurrent(), false);
  assert.equal(captured.isCurrent(), false);
  assert.throws(captured.read, { reason: 'configuration-changed' });

  const origins = fixture(t), originGlobal = join(origins.home, '.config/opencode/opencode.json');
  origins.write(originGlobal, { provider: { 'TEST-local': { options: { apiKey: 'TEST-same' } } } });
  origins.write(origins.input.environment.OPENCODE_CONFIG, { provider: { 'TEST-local': { options: null } } });
  const originProject = join(origins.project, 'opencode.jsonc');
  origins.write(originProject, { provider: { 'TEST-local': { options: { baseURL: 'http://127.0.0.1/v1' } } } });
  assert.equal(captureOpenCodeConfigurationSource(origins.input).selectedKeyOrigin('TEST-local'), undefined,
    'replacing an ancestor cannot retain a historical key origin');
  origins.write(originProject, { provider: { 'TEST-local': { options: { apiKey: 'TEST-same' } } } });
  const replacedOrigin = captureOpenCodeConfigurationSource(origins.input).selectedKeyOrigin('TEST-local');
  assert.ok(replacedOrigin?.kind === 'file'); assert.equal(replacedOrigin.path, originProject,
    'an equal later key value still belongs to its own actual source leaf');

  for (const mode of ['absolute', 'legacy', 'env', 'wrong-provider', 'wrong-config', 'missing',
    'empty', 'oversize', 'utf8', 'hardlink', 'inline', 'manual', 'relative',
    ...(process.platform === 'win32' ? [] : ['symlink'])]) {
    const v = fixture(t), leaf = join(v.project, 'opencode.jsonc'), dataRoot = join(v.root, 'data');
    mkdirSync(dataRoot, { mode: 0o700 });
    const owned = join(v.home, '.config/opencode/agent-teams-credentials');
    mkdirSync(owned, { recursive: true, mode: 0o700 });
    const scopePath = mode === 'wrong-config' ? join(v.project, 'other.json') : leaf;
    const provider = mode === 'wrong-provider' ? 'TEST-other' : selection.providerId;
    const filename = provider + '-' + createHash('sha256').update(scopePath).digest('hex').slice(0, 16) +
      (mode === 'absolute' ? '-12345678-1234-4123-8123-123456789abc' : '') + '.key';
    const file = join(owned, filename), keyValue = 'TEST-managed-original';
    if (mode !== 'missing') writeFileSync(file,
      mode === 'empty' ? ' \n' : mode === 'oversize' ? Buffer.alloc(65537, 65)
        : mode === 'utf8' ? Buffer.from([0xff]) : '  ' + keyValue + '\n', { mode: 0o600 });
    if (mode === 'hardlink') linkSync(file, file + '.linked');
    if (mode === 'symlink') {
      const target = join(v.root, 'target.key'); writeFileSync(target, keyValue, { mode: 0o600 });
      rmSync(file); symlinkSync(target, file);
    }
    const reference = mode === 'legacy' ? '{file:~/.config/opencode/agent-teams-credentials/' + filename + '}'
      : mode === 'manual' ? '{file:/TEST-never-read-this-key}'
        : mode === 'relative' ? '{file:' + filename + '}' : '{file:' + file + '}';
    const declaration = { provider: { [selection.providerId]: { npm: '@ai-sdk/openai-compatible',
      options: { baseURL: 'http://127.0.0.1:12345/v1', apiKey: mode === 'env' ? '{env:TEST_KEY}' : reference } } } };
    const environment = { ...v.input.environment, XDG_DATA_HOME: dataRoot, TEST_KEY: keyValue,
      ...(mode === 'manual' || mode === 'relative' ? { USERPROFILE: v.home } : {}),
      ...(mode === 'inline' ? { OPENCODE_CONFIG_CONTENT: JSON.stringify(declaration) } : {}) };
    if (mode !== 'inline') v.write(leaf, declaration);
    const keyProfile = { ...profile, ...v.input, environment, embedded: { ...profile.embedded! } };
    const keySource = await freshV2Source(keyProfile);
    const authPath = join(dataRoot, 'opencode/auth.json');
    v.write(authPath, { 'TEST-foreign': { type: 'api', key: 'TEST-unselected' },
      ...(mode === 'legacy' || mode === 'env' ? { [selection.providerId]: {
        type: 'api', key: mode === 'env' ? keyValue : 'TEST-different-primary' } } : {}) });
    const authBytes = readFileSync(authPath);
    if (mode === 'manual' || mode === 'relative') {
      const preparedAuth = await prepareOpenCodeTestAuth(keyProfile, selection.providerId);
      const deferred = captureOpenCodeV2Configuration(keyProfile, selection, () => true, 'model', keySource, preparedAuth);
      assert.ok(deferred.selectedFile, 'the original manual leaf is deferred without reading its missing file');
      assert.equal(deferred.key, undefined); assert.equal(deferred.selectedFile.isCurrent(), true);
      assert.equal(Object.hasOwn(deferred.selectedFile, 'readKey'), false);
      assert.deepEqual(readFileSync(authPath), authBytes);
      continue;
    }
    const accepted = mode === 'absolute' || mode === 'legacy' || mode === 'env';
    if (!accepted) {
      assert.throws(() => captureOpenCodeV2Configuration(keyProfile, selection, () => true, 'model', keySource), { code: 'held' }, mode);
      assert.deepEqual(readFileSync(authPath), authBytes);
      continue;
    }
    const actual = captureOpenCodeV2Configuration(keyProfile, selection, () => true, 'model', keySource);
    assert.equal(actual.key?.readKey(), keyValue, mode);
    assert.equal(capturedOpenCodeV2KeysEqual(captureOpenCodeV2Configuration(keyProfile, selection, () => true, 'model', keySource).key, actual.key), true,
      'cold recapture of the unchanged source/key has the same private material');
    if (mode === 'env') assert.equal(capturedOpenCodeV2KeysEqual(actual.key,
      new OpenCodeV2CredentialScope(keyProfile, selection.providerId, () => true).capture()), true,
      'matching resolved environment key preserves the original auth-only material');
    assert.equal(JSON.stringify(actual).includes(keyValue), false);
    if (mode === 'absolute') {
      let inputs = 0, closes = 0;
      const prepared = await prepareOpenCodeTestAccount(keyProfile, selection);
      assert.ok(prepared.account.credential);
      const probe = createOpenCodeLocalModelReadiness(keyProfile, { commandId: 'TEST-managed-readiness',
        profileId: keyProfile.profileId, configRevision: keyProfile.configRevision, ...selection }, () => true, {
        ordinary: observe => ({ timeoutMs: 1000, run: async () => {
          observe({ npm: '@ai-sdk/openai-compatible', options: { baseURL: 'http://127.0.0.1:12345/v1' },
            credentialScopeDigest: prepared.account.credential!.digest }); inputs++; return true;
        }, close: async () => { closes++; return true; } }),
        coordination: () => { throw Error('TEST managed key cannot enter authless coordination'); },
        fetchImpl: async () => { throw Error('TEST managed key cannot fetch local metadata'); },
      }, undefined, prepared);
      const cutoff = Date.now() + 900;
      try {
        assert.equal(await probe.run(t.signal, cutoff), true);
        assert.equal(probe.readiness?.()?.coordination, 'not-applicable'); assert.equal(inputs, 1);
      } finally { assert.equal(await probe.close(cutoff), true); assert.equal(closes, 1); }
    }
    actual.bindRunningSession();
    v.write(leaf, { model: 'TEST-local/TEST-next' });
    assert.equal(actual.isCurrent(), true, 'bound original key remains with config A');
    if (mode !== 'env') {
      writeFileSync(file, keyValue + '-changed', { mode: 0o600 });
      assert.equal(actual.isCurrent(), false, 'binding never discards the original file witness');
    }
    assert.deepEqual(readFileSync(authPath), authBytes);
  }

  // This is the private file witness with an explicitly synthetic issuer/materializer call.
  // The existing native cases separately qualify ConfigVariable and the real HTTP owner.
  for (const mode of ['absolute', 'home', 'relative', 'composite', 'inline', 'environment', 'hardlink',
    ...(process.platform === 'win32' ? [] : ['symlink'])]) {
    const v = fixture(t), leaf = join(v.project, 'opencode.jsonc'), dataRoot = join(v.root, 'data');
    mkdirSync(dataRoot, { mode: 0o700 });
    const first = join(v.root, 'absolute.key'), second = join(v.home, 'home.key'), third = join(v.project, 'relative.key');
    writeFileSync(first, ' TEST-\n', { mode: 0o600 });
    writeFileSync(second, ' original-\n', { mode: 0o600 });
    writeFileSync(third, ' manual\n', { mode: 0o600 });
    let selectedPath = first;
    if (mode === 'hardlink') { selectedPath = join(v.root, 'linked.key'); linkSync(first, selectedPath); }
    if (mode === 'symlink') { selectedPath = join(v.root, 'symbolic.key'); symlinkSync(first, selectedPath); }
    const raw = mode === 'home' ? '{file:~/home.key}' : mode === 'relative' ? '{file:relative.key}'
      : mode === 'composite' ? '{file:' + first + '}{file:~/home.key}{file:relative.key}'
        : mode === 'environment' ? '{file:{env:TEST_DIRECTORY}/relative.key}' : '{file:' + selectedPath + '}';
    const declaration = { provider: { [selection.providerId]: { npm: '@ai-sdk/openai-compatible',
      options: { baseURL: 'http://127.0.0.1:12345/v1', apiKey: raw } } } };
    const environment = { ...v.input.environment, USERPROFILE: v.home, XDG_DATA_HOME: dataRoot,
      TEST_DIRECTORY: v.project, ...(mode === 'inline' ? { OPENCODE_CONFIG_CONTENT: JSON.stringify(declaration) } : {}) };
    if (mode !== 'inline') v.write(leaf, declaration);
    const manualProfile = { ...profile, ...v.input, environment, embedded: { ...profile.embedded! } };
    let ownerCurrent = true;
    const manualSource = await freshV2Source(manualProfile, () => ownerCurrent);
    const preparedAuth = await prepareOpenCodeTestAuth(manualProfile, selection.providerId, () => ownerCurrent);
    const original = captureOpenCodeV2Configuration(manualProfile, selection, () => ownerCurrent, 'model', manualSource, preparedAuth),
      deferred = original.selectedFile;
    assert.ok(deferred); assert.equal(original.key, undefined);
    assert.equal(DeferredOpenCodeV2FileKey.is({ ...deferred }), false);
    const translatedSettings = original.configuration?.settings;
    assert.ok(translatedSettings && typeof translatedSettings === 'object' && !Array.isArray(translatedSettings));
    assert.equal(Object.hasOwn(translatedSettings, 'apiKey'), false);
    assert.throws(() => captureOpenCodeV2SessionCredential(manualProfile, selection.providerId,
      () => original.isCurrent(), undefined, undefined, deferred), { code: 'held' });
    assert.throws(() => captureOpenCodeV2SessionCredential({ ...manualProfile, accountBinding: 'TEST-foreign' },
      selection.providerId, original.isCurrent, undefined, undefined, deferred), { code: 'held' });
    const policy = originalOpenCodeV2FilePolicy(deferred, 'fresh'); assert.ok(policy);
    const password = Buffer.alloc(32, 7).toString('base64url');
    const request = { method: 'POST' as const, deadline: Date.now() + 5000 };
    const materializer = createOpenCodeV2FileMaterialization(deferred.descriptor, () => assert.equal(ownerCurrent, true), policy);
    const paths = selectedFilePaths(deferred.descriptor);
    const value = paths.map(path => materializer.readFileString(path).trim()).join('');
    assert.equal(materializer.materializedKey(value), value);
    const issuer = { nonce: 'd'.repeat(64), pid: process.pid, integrationId: selection.providerId,
      reference: openCodeV2SelectedSourceReference(deferred.descriptor, 'd'.repeat(64), selection.providerId, 'fresh') };
    await materializer.prepareIssue(value, issuer, request, password);
    const live = materializer.issue(value, issuer), accepted = AcceptedOpenCodeV2FileKey.accept(deferred, live, issuer,
      () => true, { policy, password, request }), encoded = accepted.encoded;
    assert.equal(openCodeV2NativeFileWitnessSchema.safeParse(live).success, false, 'live MAC and issuer are not a durable witness');
    assert.equal(openCodeV2NativeFileWitnessSchema.safeParse(encoded).success, true);
    assert.equal(AcceptedOpenCodeV2FileKey.matches({ ...accepted }, deferred), false);
    assert.equal(AcceptedOpenCodeV2FileKey.matches(accepted, deferred), true);
    assert.equal(JSON.stringify(JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))).includes(JSON.stringify(value)), false);
    assert.equal(accepted.filesCurrent(), true);
    assert.throws(() => AcceptedOpenCodeV2FileKey.accept(deferred, live, { ...issuer, nonce: 'e'.repeat(64) }, () => true,
      { policy, password, request }));
    assert.throws(() => AcceptedOpenCodeV2FileKey.accept(deferred, live, issuer, () => false, { policy, password, request }));
    let retainedChecks = 0;
    assert.equal((await AcceptedOpenCodeV2FileKey.retained(deferred, encoded, () => { retainedChecks++; })).scopeDigest, accepted.scopeDigest);
    assert.equal(retainedChecks, 3);
    await assert.rejects(AcceptedOpenCodeV2FileKey.retained(deferred, encoded, () => { throw Error('TEST unreleased original probe'); }));
    const cold = captureOpenCodeV2Configuration(manualProfile, selection, () => true, 'model', manualSource, preparedAuth);
    assert.ok(cold.selectedFile); assert.equal(cold.selectedFile.descriptor.digest, deferred.descriptor.digest);
    assert.equal((await AcceptedOpenCodeV2FileKey.retained(cold.selectedFile, encoded, () => {})).scopeDigest, accepted.scopeDigest);
    for (const invalid of ['', encoded + '=', 'a'.repeat(65537), Buffer.from(JSON.stringify({ ...JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')), extra: true })).toString('base64url')])
      assert.equal(openCodeV2NativeFileWitnessSchema.safeParse(invalid).success, false);
    ownerCurrent = false;
    assert.equal(deferred.isCurrent(), false);
    assert.equal(accepted.filesCurrent(), true, 'post-close file hashing is independent of a revoked native owner');
    ownerCurrent = true;
    writeFileSync(mode === 'home' ? second : mode === 'relative' || mode === 'environment' ? third : first,
      'TEST-changed-private-key', { mode: 0o600 });
    assert.equal(accepted.filesCurrent(), false, 'same spelling cannot borrow changed file bytes or identity');
    await assert.rejects(AcceptedOpenCodeV2FileKey.retained(deferred, encoded, () => {}));
  }
  for (const mode of ['missing', 'empty', 'oversize', 'utf8', 'directory', 'env-file', 'malformed']) {
    const v = fixture(t), leaf = join(v.project, 'opencode.jsonc'), dataRoot = join(v.root, 'data'), file = join(v.root, 'manual.key');
    mkdirSync(dataRoot, { mode: 0o700 });
    if (mode === 'directory') mkdirSync(file);
    else if (mode !== 'missing') writeFileSync(file, mode === 'empty' ? ' \n' : mode === 'oversize'
      ? Buffer.alloc(65537, 65) : mode === 'utf8' ? Buffer.from([0xff]) : 'TEST-original', { mode: 0o600 });
    const raw = mode === 'env-file' ? '{env:TEST_KEY}' : '{file:' + file + (mode === 'malformed' ? '' : '}');
    v.write(leaf, { provider: { [selection.providerId]: { options: { apiKey: raw } } } });
    const manualProfile = { ...profile, ...v.input,
      environment: { ...v.input.environment, USERPROFILE: v.home, XDG_DATA_HOME: dataRoot, TEST_KEY: '{file:' + file + '}' },
      embedded: { ...profile.embedded! } };
    const manualSource = await freshV2Source(manualProfile);
    if (mode === 'env-file' || mode === 'malformed') {
      assert.throws(() => captureOpenCodeV2Configuration(manualProfile, selection, () => true, 'model', manualSource)); continue;
    }
    const preparedAuth = await prepareOpenCodeTestAuth(manualProfile, selection.providerId);
    const deferred = captureOpenCodeV2Configuration(manualProfile, selection, () => true, 'model', manualSource, preparedAuth).selectedFile;
    assert.ok(deferred, 'file contents are not read by parent capture');
    const policy = originalOpenCodeV2FilePolicy(deferred, 'fresh'); assert.ok(policy);
    const materializer = createOpenCodeV2FileMaterialization(deferred.descriptor, () => {}, policy);
    if (mode === 'empty') {
      const value = materializer.readFileString(selectedFilePaths(deferred.descriptor)[0]!).trim();
      assert.throws(() => materializer.materializedKey(value));
    } else {
      assert.throws(() => materializer.readFileString(selectedFilePaths(deferred.descriptor)[0]!));
      assert.throws(() => materializer.materializedKey('TEST-fallback'), 'a caught native read error cannot turn into key success');
    }
  }
});

test('new or replaced config invalidates its original reference; malformed JSONC is never an empty success', (t) => {
  const f = fixture(t);
  const original = captureOpenCodeConfigurationSource(f.input);
  const path = join(f.project, 'opencode.json');
  f.write(path, { model: 'TEST-local/TEST-next' });
  assert.equal(original.isCurrent(), false);
  assert.throws(() => captureOpenCodeConfigurationSource(f.input, original.reference), {
    reason: 'configuration-changed',
  });
  const next = captureOpenCodeConfigurationSource(f.input);
  assert.equal(next.read().model, 'TEST-local/TEST-next');
  writeFileSync(path, '{"provider":{},"provider":{}}', { mode: 0o600 });
  assert.equal(next.isCurrent(), false);
  assert.throws(() => captureOpenCodeConfigurationSource(f.input), {
    reason: 'configuration-invalid',
  });
  writeFileSync(path, '{invalid JSONC', { mode: 0o600 });
  assert.throws(() => captureOpenCodeConfigurationSource(f.input), {
    reason: 'configuration-invalid',
  });
  if (process.platform !== 'win32') {
    const first = join(f.root, 'linked-A.json'), second = join(f.root, 'linked-B.json');
    f.write(first, { model: 'TEST-local/TEST-linked' });
    f.write(second, { model: 'TEST-local/TEST-linked' });
    rmSync(path);
    symlinkSync(first, path);
    const linked = captureOpenCodeConfigurationSource(f.input);
    assert.equal(linked.read().model, 'TEST-local/TEST-linked');
    rmSync(path);
    symlinkSync(second, path);
    assert.equal(linked.isCurrent(), false, 'same bytes at a new link target do not preserve original identity');
    assert.throws(() => captureOpenCodeConfigurationSource(f.input, linked.reference), {
      reason: 'configuration-changed',
    });
    rmSync(path);
    linkSync(first, path);
    assert.equal(captureOpenCodeConfigurationSource(f.input).read().model, 'TEST-local/TEST-linked');
  }
});

test('selected V2 declaration preserves alias, limits, variant body and captured environment without importing another model', () => {
  const selected = selectOpenCodeV2ProviderConfiguration(
    {
      provider: {
        'TEST-provider': {
          npm: '@ai-sdk/openai-compatible',
          options: { baseURL: 'http://127.0.0.1:12345/v1', apiKey: '{env:TEST_KEY}' },
          models: {
            'TEST-model': {
              id: 'TEST-upstream',
              name: 'TEST selected',
              tool_call: true,
              modalities: { input: ['text'], output: ['text'] },
              limit: { context: 32000, output: 128 },
              headers: { 'x-test-selected': '${TEST_HEADER}' },
              variants: [{ id: 'high', body: { reasoning_effort: 'high' } }],
            },
            'TEST-unselected': {
              mystery: true,
              headers: { authorization: '{file:/TEST-foreign}' },
            },
          },
        },
        'TEST-other': { options: { apiKey: '{env:TEST_MISSING}' } },
      },
    },
    { providerId: 'TEST-provider', modelId: 'TEST-model' },
    { TEST_KEY: 'TEST-private-key', TEST_HEADER: 'TEST-original-header' }
  );
  assert.equal(selected.apiKey, 'TEST-private-key');
  assert.deepEqual(selected.configuration, {
    package: 'aisdk:@ai-sdk/openai-compatible',
    settings: { baseURL: 'http://127.0.0.1:12345/v1' },
    models: {
      'TEST-model': {
        modelID: 'TEST-upstream',
        name: 'TEST selected',
        capabilities: { tools: true, input: ['text'], output: ['text'] },
        limit: { context: 32000, output: 128 },
        headers: { 'x-test-selected': 'TEST-original-header' },
        variants: [{ id: 'high', body: { reasoning_effort: 'high' } }],
      },
    },
  });
  assert.ok(!JSON.stringify(selected.configuration).includes('TEST-private-key'));
  assert.throws(() => selectOpenCodeV2ProviderConfiguration({ provider: { 'TEST-provider': {
    options: { apiKey: '{env:TEST_KEY}' },
  } } }, { providerId: 'TEST-provider', modelId: 'TEST-model' }, { TEST_KEY: '{file:/TEST-never-read}' }),
  { reason: 'configuration-invalid' }, 'an environment value cannot manufacture a file grant');
  assert.deepEqual(
    mapOpenCodeV2SelectedModel('TEST-model', { variants: { high: { reasoningEffort: 'high' } } }),
    { 'TEST-model': { variants: [{ id: 'high', settings: { reasoningEffort: 'high' } }] } }
  );
});

test('incompatible selected aliases and native declaration fields are refused without normalizing away intent', () => {
  for (const declaration of [
    { id: 'TEST-A', modelID: 'TEST-B' },
    { npm: '@ai-sdk/openai', package: '@ai-sdk/openai' },
    { limit: { context: 'unbounded' } },
    { capabilities: { tools: false } },
    { variants: { high: { disabled: true } } },
    { variants: [{ id: 'high' }, { id: 'high' }] },
    { mystery: true },
  ])
    assert.throws(() => mapOpenCodeV2SelectedModel('TEST-model', declaration), {
      reason: 'configuration-invalid',
    });
});

// A fixture reference is generated from complete local test files, independently of either bounded reader.
function readinessReference(path: string, root: string): ReadinessSourceReference {
  const directories: unknown[] = [];
  let directory = parsePath(path).root;
  for (const part of ['', ...dirname(path).slice(directory.length).split(sep).filter(Boolean)]) {
    if (part) directory = join(directory, part);
    let stat;
    try { stat = lstatSync(directory); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return { path, root, present: false, digest: managementDigest({ path, root, directories, missing: directory }) };
    }
    directories.push([directory, stat.dev, stat.ino, stat.mode, stat.uid]);
  }
  let stat;
  try { stat = lstatSync(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return { path, root, present: false, digest: managementDigest({ path, root, directories, missing: path }) };
  }
  return { path, root, present: true, digest: managementDigest({ path, root, directories,
    file: [stat.dev, stat.ino, stat.mode, stat.uid, stat.size, stat.mtimeMs, stat.ctimeMs, stat.nlink],
    bytes: createHash('sha256').update(readFileSync(path)).digest('hex'),
  }) };
}

test('OpenDesign Go readiness preserves the original remote keyed route and rejects unknown presets', async t => {
  const f = fixture(t), config = join(f.project, 'opencode.json');
  const providerId = 'opendesign-go', baseUrl = 'https://amr-link.open-design.ai/v1';
  const declaration = { npm: '@ai-sdk/openai-compatible', options: {
    baseURL: baseUrl, apiKey: 'TEST-opendesign-config-key',
  } };
  f.write(config, { provider: { [providerId]: declaration } });
  const originalBytes = readFileSync(config, 'utf8');
  const names = ['opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc'];
  const origin = await protectRetainedReadinessOrigin({
    schemaVersion: 1, kind: 'team', ownerDigest: managementDigest({ owner: 'TEST-owner' }),
    contextId: 'TEST-context', commandId: 'TEST-opendesign-readiness',
    selectionDigest: managementDigest({ providerId, modelId: 'TEST-model' }),
    workspaces: [{ path: f.project, project: {
      selectedPath: config, invalid: false,
      sources: names.map(name => readinessReference(join(f.project, name), f.project)),
      providers: [{ providerId, baseUrl, preset: 'opendesign-go', hasConfiguredApiKey: true }],
    }, global: { notConsulted: 'project-precedence' } }],
    approval: { notConsulted: 'no-private-target' },
  }, () => {});
  assert.deepEqual(localModelReadinessOriginSchema.parse(origin), origin);
  assert.equal(localModelReadinessOriginSchema.safeParse({ ...origin,
    workspaces: origin.workspaces.map(workspace => ({ ...workspace, project: { ...workspace.project,
      providers: [{ ...workspace.project.providers[0], preset: 'TEST-unknown-preset' }],
    } })),
  }).success, false, 'the runtime contract remains a closed set of supported presets');
  let ownerCurrent = true, ordinaryRuns = 0, ordinaryCloses = 0;
  const profile: OpenCodeManagementProfile = { ...f.input, provider: 'opencode',
    profileId: 'TEST-opendesign-profile', accountBinding: 'TEST-account', configRevision: 'TEST-revision',
    executable: { path: process.execPath, sha256: 'a'.repeat(64) },
    endpoint: 'http://127.0.0.1:12345', timeoutMs: 5000, modelProbeTimeoutMs: 5000 };
  const input = { commandId: origin.commandId, profileId: profile.profileId,
    configRevision: profile.configRevision, providerId, modelId: 'TEST-model' };
  const prepared = await prepareOpenCodeTestAccount(profile, input, () => ownerCurrent, { capturedOrigin: origin });
  const captured = captureOpenCodeReadinessOrigin(origin, profile, providerId, () => ownerCurrent,
    prepared.account.readinessOrigin);
  assert.deepEqual(captured.policy, origin.workspaces[0]!.project.providers[0]);
  assert.equal(captured.privateNetworkApproved, false);
  assert.equal(captured.isCurrent(), true);
  const probe = createOpenCodeLocalModelReadiness(profile, input, () => ownerCurrent, {
    ordinary: (observe, isCurrent) => ({ timeoutMs: 5000, run: async () => {
      ordinaryRuns++;
      assert.equal(isCurrent(), true);
      assert.equal(observe(declaration), false, 'the keyed remote route is not authless local readiness');
      return true;
    }, close: async () => { ordinaryCloses++; return true; } }),
    coordination: () => assert.fail('a remote preset must not start local coordination'),
    fetchImpl: async () => assert.fail('a remote preset must not inspect local model metadata'),
  }, origin, prepared);
  const deadline = Date.now() + 4000;
  try {
    assert.equal(await probe.run(new AbortController().signal, deadline), true);
    assert.equal(probe.readiness?.()?.ordinary, 'confirmed');
    assert.equal(probe.readiness?.()?.coordination, 'not-applicable');
    assert.equal(probe.readiness?.()?.metadata.provider, 'custom');
    assert.deepEqual(probe.readiness?.()?.reasons, ['not-applicable']);
    assert.equal(ordinaryRuns, 1);
    assert.equal(ordinaryCloses, 1, 'the original ordinary adapter must close before evidence is accepted');
  } finally { assert.equal(await probe.close(deadline), true); }
  assert.equal(readFileSync(config, 'utf8'), originalBytes);
  ownerCurrent = false;
  assert.equal(captured.isCurrent(), false, 'the supported preset cannot outlive its original owner');
  assert.throws(() => captureOpenCodeReadinessOrigin(origin, profile, providerId, () => ownerCurrent,
    prepared.account.readinessOrigin), { code: 'held' });
});

test('original Main source, exact approval and whole-command commitment survive bounded grouped probes', async (t) => {
  const f = fixture(t), second = join(f.root, 'second');
  mkdirSync(second);
  const config = join(f.project, 'opencode.json'), approvals = join(f.root, 'private-network-approvals.json');
  const providerId = 'home-server', baseUrl = 'http://192.168.1.20:8080/v1';
  const policy = { providerId, baseUrl, preset: 'custom' as const, hasConfiguredApiKey: true };
  f.write(config, { provider: { [providerId]: { npm: '@ai-sdk/openai-compatible', options: {
    baseURL: baseUrl, apiKey: '{file:/TEST-never-read-this-secret}',
  } } } });
  const tuple = { configPath: config, providerId, baseUrl };
  f.write(approvals, { schemaVersion: 1, approvals: [tuple] });
  assert.throws(() => readOpenCodeReadinessSource(readinessReference(approvals, parsePath(approvals).root),
    131072, () => {}), { code: 'held' }, 'retained present-source reads cannot use a fast reference');
  const otherPolicies = Array.from({ length: 96 }, (_, index) => ({ providerId: 'test-' + index,
    baseUrl: 'https://example.test/' + 'x'.repeat(900) + '/v1', preset: 'custom' as const, hasConfiguredApiKey: false }));
  f.write(join(second, 'opencode.json'), { provider: Object.fromEntries(otherPolicies.map(row => [row.providerId,
    { npm: '@ai-sdk/openai-compatible', options: { baseURL: row.baseUrl } }])) });
  const scope = (workspace: string, global: boolean, providers: typeof otherPolicies) => {
    const paths = global ? ['opencode.json', 'opencode.jsonc'].map(name => join(f.home, '.config', 'opencode', name))
      : ['opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc'].map(name => join(workspace, name));
    return { selectedPath: paths[0]!, invalid: false, sources: paths.map(path => readinessReference(path, global ? f.home : workspace)), providers };
  };
  const owner = { ownerId: 'TEST-owner' }, selection = { preparationId: 'TEST-preparation', workspaces: [f.project, second] };
  const origin = await protectRetainedReadinessOrigin({
    schemaVersion: 1, kind: 'create', ownerDigest: managementDigest(owner), contextId: 'TEST-main-context',
    commandId: 'TEST-preparation', selectionDigest: managementDigest(selection),
    workspaces: [
      { path: f.project, project: scope(f.project, false, [policy]), global: scope(f.project, true, []) },
      { path: second, project: scope(second, false, otherPolicies), global: scope(second, true, []) },
    ], approval: { source: readinessReference(approvals, f.root), approved: [tuple] },
  }, () => {});
  assert.ok(Buffer.byteLength(JSON.stringify(origin)) > 64 * 1024);
  const subset = originalReadinessSubset(origin, f.project, providerId);
  assert.ok(Buffer.byteLength(JSON.stringify(subset)) < 64 * 1024);
  const sourceProof = await PreparedOpenCodeReadinessOrigin.prepare(subset, { cwd: f.project }, providerId,
    () => true, () => {});
  assert.ok('source' in subset.approval);
  const observedSource = subset.approval.source;
  const rootOrigin = await protectRetainedReadinessOrigin({ ...subset,
    approval: { source: readinessReference(approvals, parsePath(approvals).root), approved: [tuple] } }, () => {});
  const rootProof = await PreparedOpenCodeReadinessOrigin.prepare(rootOrigin, { cwd: f.project }, providerId,
    () => true, () => {});
  assert.ok('source' in rootOrigin.approval);
  assert.equal(readOpenCodeReadinessSource(rootOrigin.approval.source, 131072, () => {}, rootProof),
    readFileSync(approvals, 'utf8'), 'filesystem root retains its single separator');
  const missingSource = readinessReference(join(f.root, 'missing-approvals.json'), f.root);
  let ownerCurrent = false, filesystemObservations = 0;
  let invalidateDuringRead = false, invalidateDuringMissing = false, observedFd: number | undefined;
  const observedFds = new Set<number>();
  const current = () => { if (!ownerCurrent) throw new ManagementCommandError('held'); };
  const originalLstat = fs.lstatSync, originalRead = fs.readSync;
  const statObservation = t.mock.method(fs, 'lstatSync', ((...args: Parameters<typeof fs.lstatSync>) => {
    filesystemObservations++;
    try { return Reflect.apply(originalLstat, fs, args) as ReturnType<typeof fs.lstatSync>; }
    finally { if (invalidateDuringMissing && args[0] === missingSource.path) ownerCurrent = false; }
  }) as typeof fs.lstatSync);
  const readObservation = t.mock.method(fs, 'readSync', ((...args: Parameters<typeof fs.readSync>) => {
    const count = Reflect.apply(originalRead, fs, args) as number;
    if (invalidateDuringRead) { observedFd = args[0]; observedFds.add(args[0]); ownerCurrent = false; }
    return count;
  }) as typeof fs.readSync);
  try {
    syncBuiltinESMExports();
    assert.throws(() => readOpenCodeReadinessSource(observedSource, 131072, current, sourceProof), { code: 'held' });
    assert.equal(filesystemObservations, 0, 'a stale owner cannot begin a filesystem observation');
    ownerCurrent = true;
    invalidateDuringRead = true;
    assert.throws(() => readOpenCodeReadinessSource(observedSource, 131072, current, sourceProof), { code: 'held' },
      'authority lost during the real read cannot return its bytes');
    assert.notEqual(observedFd, undefined);
    assert.throws(() => fstatSync(observedFd!), { code: 'EBADF' }, 'refusal closes the actual descriptor');
    ownerCurrent = true;
    observedFds.clear();
    assert.throws(() => captureOpenCodeReadinessOrigin(subset, { cwd: f.project }, providerId, () => ownerCurrent, sourceProof),
      { code: 'held' }, 'authority lost during a source read cannot return the complete origin');
    assert.ok(observedFds.size > 0, 'the whole-origin refusal follows an actual file read');
    for (const fd of observedFds)
      assert.throws(() => fstatSync(fd), { code: 'EBADF' }, 'the complete observation closes every observed descriptor');
    invalidateDuringRead = false;
    ownerCurrent = true;
    assert.equal(readOpenCodeReadinessSource(observedSource, 131072, current, sourceProof), readFileSync(approvals, 'utf8'));
    invalidateDuringMissing = true;
    assert.throws(() => readOpenCodeReadinessSource(missingSource, 131072, current), { code: 'held' },
      'authority lost during missing-source observation cannot return clean absence');
    invalidateDuringMissing = false;
    ownerCurrent = true;
    assert.equal(readOpenCodeReadinessSource(missingSource, 131072, current), null);
  } finally {
    readObservation.mock.restore();
    statObservation.mock.restore();
    syncBuiltinESMExports();
  }
  const captured = captureOpenCodeReadinessOrigin(subset, { cwd: f.project }, providerId, () => true, sourceProof);
  assert.equal(captured.privateNetworkApproved, true);
  assert.equal(captured.policy?.hasConfiguredApiKey, true);
  assert.equal(JSON.stringify(subset).includes('TEST-never-read-this-secret'), false);
  const expected = { kind: 'create' as const, owner, contextId: origin.contextId, commandId: origin.commandId,
    selection, workspaces: [f.project, second], anchorCommandId: 'TEST-first-probe', admittedAt: Date.now() };
  const prepared = captureReadinessPreparation({ origin, remainingMs: 90000 }, { ...expected, original: { present: false } });
  const store = new FileManagementCommandStore(f.root);
  const target = { profileId: 'TEST-Claude', configRevision: 'TEST-config', selectionDigest: 'a'.repeat(64), resourceId: 'b'.repeat(64) };
  let nativeCalls = 0;
  const options = { store, fence: new ManagementResourceFence(store.list()), assertWriter() {}, select: () => target,
    prepare: () => ({ timeoutMs: 180000, run: async () => { nativeCalls++; return true; }, close: async () => true }) };
  const probes = new ModelProbeOwner(options);
  const input = { commandId: expected.anchorCommandId, profileId: target.profileId, configRevision: target.configRevision,
    providerId: 'anthropic', modelId: 'TEST-model', context: 'c'.repeat(64) };
  const started = probes.startPrepared(input, () => true, { anchor: prepared.anchor });
  assert.ok(started.expiresAt > prepared.anchor.expiresAt, 'anchor does not shorten the non-OpenCode native timeout');
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(probes.read({ commandId: input.commandId, profileId: input.profileId, configRevision: input.configRevision })?.phase, 'completed');
  assert.equal(nativeCalls, 1);
  const original = probes.readPreparation(input.commandId);
  assert.deepEqual(original.anchor, prepared.anchor);
  const equal = captureReadinessPreparation({ origin: structuredClone(origin), remainingMs: 90000 },
    { ...expected, admittedAt: Date.now() + 100, original });
  assert.deepEqual(equal.anchor, prepared.anchor, 'an equal replay cannot renew the original cutoff');
  const otherWorkspaceChanged = structuredClone(origin);
  otherWorkspaceChanged.workspaces[1]!.project.sources[0]!.digest = 'd'.repeat(64);
  assert.throws(() => captureReadinessPreparation({ origin: otherWorkspaceChanged, remainingMs: 90000 },
    { ...expected, original }), { code: 'held' });
  const cold = new ModelProbeOwner({ ...options, fence: new ManagementResourceFence(store.list()) });
  assert.deepEqual(cold.readPreparation(input.commandId), original);
  assert.equal(nativeCalls, 1, 'cold reference reads allocate nothing');
  const historical = { ...input, commandId: 'TEST-historical' };
  probes.start(historical);
  await new Promise<void>(resolve => setImmediate(resolve));
  const old = store.read(historical.commandId);
  assert.throws(() => captureReadinessPreparation({ origin, remainingMs: 90000 }, {
    ...expected, anchorCommandId: historical.commandId, original: probes.readPreparation(historical.commandId),
  }), { code: 'held' });
  assert.deepEqual(store.read(historical.commandId), old);
  const compiledTargets = [
    { workspace: f.project, providerId },
    { workspace: second, providerId: otherPolicies[0]!.providerId },
  ];
  const projectOnly = structuredClone(origin);
  for (const workspace of projectOnly.workspaces)
    workspace.global = { notConsulted: 'project-precedence' };
  const originalRecord = store.read(input.commandId);
  for (const candidate of [projectOnly, { ...origin, approval: { notConsulted: 'no-private-target' as const } }]) {
    assert.throws(() => captureReadinessPreparation({ origin: candidate, remainingMs: 90000 },
      { ...expected, targets: compiledTargets, original }), { code: 'held' },
    'an existing commitment cannot acquire either unconsulted arm');
    assert.deepEqual(store.read(input.commandId), originalRecord);
  }
  const newSelection = { ...selection, preparationId: 'TEST-new-preparation' };
  projectOnly.commandId = newSelection.preparationId;
  projectOnly.selectionDigest = managementDigest(newSelection);
  const fresh = { ...expected, selection: newSelection, commandId: projectOnly.commandId,
    anchorCommandId: 'TEST-new-first-probe', original: { present: false } };
  assert.throws(() => captureReadinessPreparation({ origin: projectOnly, remainingMs: 90000 }, fresh), { code: 'held' });
  assert.throws(() => captureReadinessPreparation({ origin: projectOnly, remainingMs: 90000 },
    { ...fresh, targets: compiledTargets.slice(0, 1) }), { code: 'held' }, 'a group cannot hide another workspace');
  assert.throws(() => captureReadinessPreparation({ origin: projectOnly, remainingMs: 90000 },
    { ...fresh, targets: [...compiledTargets, { workspace: second, providerId: 'missing-provider' }] }),
  { code: 'held' }, 'every compiled provider must be covered before an unconsulted arm is accepted');
  const projectOnlyPrepared = captureReadinessPreparation({ origin: projectOnly, remainingMs: 90000 },
    { ...fresh, targets: compiledTargets });
  assert.equal(projectOnlyPrepared.anchor.originDigest, managementDigest(projectOnly));
  assert.deepEqual(store.read(input.commandId), originalRecord, 'source validation does not rewrite or admit a probe');

  const dependency = fixture(t), dependencyConfig = join(dependency.project, 'opencode.json');
  const publicPolicy = { providerId, baseUrl: 'https://api.example.test/v1', preset: 'custom' as const, hasConfiguredApiKey: false };
  dependency.write(dependencyConfig, { provider: { [providerId]: { npm: '@ai-sdk/openai-compatible',
    options: { baseURL: publicPolicy.baseUrl } } } });
  const unusedGlobal = join(dependency.home, '.config', 'opencode', 'opencode.json');
  mkdirSync(dirname(unusedGlobal), { recursive: true });
  writeFileSync(unusedGlobal, Buffer.alloc(1024 * 1024 + 1));
  writeFileSync(join(dependency.root, 'unused-approvals.json'), Buffer.alloc(131073));
  const dependencyOrigin = await protectRetainedReadinessOrigin({ ...projectOnly,
    workspaces: [{ path: dependency.project, project: scope(dependency.project, false, [publicPolicy]),
      global: { notConsulted: 'project-precedence' } }], approval: { notConsulted: 'no-private-target' },
  }, () => {});
  const dependencyProof = await PreparedOpenCodeReadinessOrigin.prepare(dependencyOrigin,
    { cwd: dependency.project }, providerId, () => true, () => {});
  const independent = captureOpenCodeReadinessOrigin(dependencyOrigin, { cwd: dependency.project }, providerId, () => true,
    dependencyProof);
  assert.equal(independent.policy?.baseUrl, publicPolicy.baseUrl);
  assert.equal(independent.privateNetworkApproved, false, 'unconsulted approval is never approval');
  const uncovered = structuredClone(dependencyOrigin);
  uncovered.workspaces[0]!.project.providers = [];
  const uncoveredProof = await PreparedOpenCodeReadinessOrigin.prepare(uncovered,
    { cwd: dependency.project }, providerId, () => true, () => {});
  assert.throws(() => captureOpenCodeReadinessOrigin(uncovered, { cwd: dependency.project }, providerId, () => true,
    uncoveredProof), { code: 'held' });
  dependency.write(dependencyConfig, { provider: {} });
  assert.equal(independent.isCurrent(), false, 'the consulted project identity remains mandatory');
  const profile: OpenCodeManagementProfile = { ...f.input, provider: 'opencode', profileId: 'TEST-profile',
    accountBinding: 'TEST-account', configRevision: 'TEST-revision', executable: { path: process.execPath, sha256: 'a'.repeat(64) },
    endpoint: 'http://127.0.0.1:12345', timeoutMs: 1000 };
  const probeInput = { ...input, profileId: profile.profileId,
    configRevision: profile.configRevision, providerId, modelId: 'TEST-model' };
  const refuse = (scope: LocalModelReadinessOrigin['workspaces'][number]['project']) => ({
    ...scope, selectedPath: null, invalid: true as const, selectorFailure: 'config-conflict' as const, providers: [],
  });
  const globalRefusal = structuredClone(subset);
  const originalGlobal = globalRefusal.workspaces[0]!.global;
  assert.ok('sources' in originalGlobal);
  globalRefusal.workspaces[0]!.global = refuse(originalGlobal);
  const globalProof = await PreparedOpenCodeReadinessOrigin.prepare(globalRefusal, profile, providerId, () => true, () => {});
  assert.equal(captureOpenCodeReadinessOrigin(globalRefusal, profile, providerId, () => true, globalProof).invalid,
    false, 'a clean project provider keeps original precedence over a global selector refusal');
  const unavailable = structuredClone(globalRefusal);
  unavailable.workspaces[0]!.project = refuse(unavailable.workspaces[0]!.project);
  assert.ok('approved' in unavailable.approval);
  unavailable.approval.approved = [];
  const unavailableProof = await PreparedOpenCodeReadinessOrigin.prepare(unavailable, profile, providerId, () => true, () => {});
  const unknown = captureOpenCodeReadinessOrigin(unavailable, profile, providerId, () => true, unavailableProof);
  assert.equal(unknown.invalid, true);
  assert.equal(unknown.policy, undefined);
  let ordinaryAdmissions = 0, ordinaryRuns = 0;
  const unused = { ordinary: () => {
    ordinaryAdmissions++;
    return { timeoutMs: 1000, run: async () => { ordinaryRuns++; return true; }, close: async () => true };
  }, coordination: () => { throw new Error('refused selector cannot authorize a challenge'); } };
  const preparedPrivate = await prepareOpenCodeTestAccount(profile, probeInput, () => true, { capturedOrigin: subset });
  assert.throws(() => createOpenCodeLocalModelReadiness(profile, probeInput, () => true, unused,
    { ...subset, approval: { notConsulted: 'no-private-target' } }, preparedPrivate), { code: 'held' },
  'an unconsulted approval cannot authorize the source-declared native private URL');
  assert.throws(() => createOpenCodeLocalModelReadiness(profile, probeInput, () => true, unused, unavailable, preparedPrivate),
    { code: 'held' }, 'an unknown ID cannot hide the captured native private URL');
  assert.throws(() => createOpenCodeLocalModelReadiness(profile, { ...probeInput, providerId: 'ollama' },
    () => true, unused, unavailable, preparedPrivate), { code: 'held' }, 'known local IDs retain selector-error blocking');
  assert.equal(ordinaryAdmissions, 0, 'private refusal happens before even constructing the ordinary adapter');
  assert.equal(ordinaryRuns, 0, 'private refusal happens before the ordinary phase, not only before model input');
  const preparedCloud = await prepareOpenCodeTestAccount(profile, { ...probeInput, providerId: 'public-cloud' },
    () => true, { capturedOrigin: unavailable });
  const publicCloud = createOpenCodeLocalModelReadiness(profile, { ...probeInput, providerId: 'public-cloud' },
    () => true, { ordinary: observe => ({ timeoutMs: 1000, run: async () => {
      ordinaryRuns++;
      observe({ npm: '@ai-sdk/openai', options: { baseURL: 'https://api.example.test/v1', apiKey: 'TEST-native-key' } });
      return true;
    }, close: async () => true }), coordination: unused.coordination,
    fetchImpl: async () => { throw new Error('unknown public provider must not receive local metadata requests'); },
  }, unavailable, preparedCloud);
  const cloudDeadline = Date.now() + 900;
  assert.equal(await publicCloud.run(new AbortController().signal, cloudDeadline), true);
  assert.equal(ordinaryRuns, 1);
  await publicCloud.close(cloudDeadline);
  let modelInputs = 0;
  const rejected = createOpenCodeLocalModelReadiness(profile, probeInput, () => true, {
    ordinary: observe => ({ timeoutMs: 1000, run: async () => {
      observe({ npm: '@ai-sdk/openai-compatible', options: { baseURL: 'http://192.168.1.21:8080/v1', apiKey: 'TEST-resolved-key' } });
      modelInputs++; return true;
    }, close: async () => true }),
    coordination: () => { throw new Error('keyed route cannot request an authless challenge'); },
  }, subset, preparedPrivate);
  const deadline = Date.now() + 900;
  await assert.rejects(rejected.run(new AbortController().signal, deadline), { code: 'held' });
  assert.equal(modelInputs, 0);
  await rejected.close(deadline);
  // Real original config/auth captures; only the ordinary adapter observation is synthetic.
  for (const mode of ['credential', 'missing-digest', 'null-digest', 'malformed-digest',
    'foreign-digest', 'auth-replaced', 'owner-revoked', 'wrong-url', 'unapproved-url',
    'authless', 'unexpected-digest', 'baseline', 'baseline-wrong-key',
    'baseline-foreign-provider', 'baseline-unbound-key'] as const) {
    const v = fixture(t), data = join(v.root, 'data'), nativeAuth = join(data, 'opencode/auth.json');
    mkdirSync(data, { mode: 0o700 });
    const baseline = mode.startsWith('baseline'), absent = baseline || mode === 'authless' || mode === 'unexpected-digest';
    const keyedPolicy = mode !== 'authless' && mode !== 'unexpected-digest';
    const url = keyedPolicy ? baseUrl : 'https://api.example.test/v1';
    const originalKey = 'TEST-original-V2-key';
    const nativeConfig = join(v.project, 'opencode.json'), approvalPath = join(v.root, 'approvals.json');
    v.write(nativeConfig, { provider: { [providerId]: { npm: '@ai-sdk/openai-compatible',
      options: { baseURL: url, ...(keyedPolicy ? { apiKey: originalKey } : {}) },
    } } });
    v.write(nativeAuth, { 'TEST-foreign': { type: 'api', key: 'TEST-unselected-key' },
      ...(!absent ? { [providerId]: { type: 'api', key: originalKey } } : {}) });
    const approved = mode === 'unapproved-url' || !keyedPolicy ? [] : [
      { configPath: nativeConfig, providerId, baseUrl: url },
    ];
    v.write(approvalPath, { schemaVersion: 1, approvals: approved });
    const originalScope = (global: boolean) => {
      const paths = global ? ['opencode.json', 'opencode.jsonc'].map(name => join(v.home, '.config/opencode', name))
        : ['opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc']
          .map(name => join(v.project, name));
      return { selectedPath: paths[0]!, invalid: false,
        sources: paths.map(path => readinessReference(path, global ? v.home : v.project)),
        providers: global ? [] : [{ providerId, baseUrl: url, preset: 'custom' as const, hasConfiguredApiKey: keyedPolicy }] };
    };
    const keyOrigin = await protectRetainedReadinessOrigin({ ...origin,
      selectionDigest: managementDigest({ preparationId: 'TEST-keyed-preparation', workspaces: [v.project] }),
      workspaces: [{ path: v.project, project: originalScope(false), global: originalScope(true) }],
      approval: { source: readinessReference(approvalPath, v.root), approved },
    }, () => {});
    let keyCurrent = true;
    const keyProfile: OpenCodeManagementProfile = { ...profile, ...v.input,
      environment: { ...v.input.environment, XDG_DATA_HOME: data, XDG_CACHE_HOME: v.xdg },
      nativeGeneration: 'v2', protocolRevision: '2.1.4', nativeModel: {
        providerId: mode === 'baseline-foreign-provider' ? 'TEST-other-provider' : providerId, modelId: 'TEST-model',
      }, embedded: { version: '2.1.4', directory: v.root, manifestSha256: 'b'.repeat(64),
        platform: process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux',
        arch: process.arch === 'arm64' ? 'arm64' : 'x64', externalDirectory: 'deny',
        ...(baseline && mode !== 'baseline-unbound-key'
          ? { providerConfiguration: { package: 'aisdk:@ai-sdk/openai-compatible', settings: { baseURL: url, apiKey: originalKey } } } : {}),
      },
    };
    keyProfile.embedded!.configurationSource = (await PreparedOpenCodeConfigurationSource.fresh(keyProfile,
      testOpenCodeFingerprintKdf, () => keyCurrent, () => {}, baseline ? 'global' : 'project')).reference;
    const capturedKey = new OpenCodeV2CredentialScope(keyProfile, providerId, () => keyCurrent).capture();
    assert.equal(capturedKey.present, !absent);
    const prepared = await prepareOpenCodeTestAccount(keyProfile, { providerId, modelId: probeInput.modelId },
      () => keyCurrent, { inputMode: 'probe', capturedOrigin: keyOrigin });
    assert.ok(prepared.account.authCredential);
    let runs = 0, inputs = 0, closes = 0, metadataReads = 0, challenges = 0;
    const ordinary = { ordinary: (observe: (provider: unknown) => boolean) => ({ timeoutMs: 1000,
      run: async () => {
        runs++;
        if (mode === 'auth-replaced') v.write(nativeAuth, { [providerId]: { type: 'api', key: 'TEST-replaced-key' } });
        if (mode === 'owner-revoked') keyCurrent = false;
        const digest = mode === 'null-digest' ? null : mode === 'malformed-digest' ? 'TEST-not-a-digest'
          : mode === 'foreign-digest' ? 'f'.repeat(64) : prepared.account.authCredential!.digest;
        observe({ npm: '@ai-sdk/openai-compatible', options: {
          baseURL: mode === 'wrong-url' ? 'http://192.168.1.21:8080/v1' : url,
          ...(baseline ? { apiKey: mode === 'baseline-wrong-key' ? 'TEST-unowned-key' : originalKey } : {}),
        }, ...(!baseline && mode !== 'authless' && mode !== 'missing-digest' ? { credentialScopeDigest: digest } : {}) });
        inputs++; return true;
      }, close: async () => { closes++; return true; },
    }), coordination: () => { challenges++; throw Error('TEST keyed/remote route cannot coordinate'); },
    fetchImpl: async () => { metadataReads++; throw Error('TEST keyed/remote route cannot inspect local metadata'); } };
    const prepare = () => createOpenCodeLocalModelReadiness(keyProfile,
      { ...probeInput, profileId: keyProfile.profileId, configRevision: keyProfile.configRevision },
      () => keyCurrent, ordinary, keyOrigin, prepared);
    if (mode === 'unapproved-url') {
      assert.throws(prepare, { code: 'held' });
      assert.equal(runs, 0); assert.equal(inputs, 0); assert.equal(closes, 0);
      continue;
    }
    const accepted = mode === 'credential' || mode === 'authless' || mode === 'baseline';
    const expected = accepted ? await deriveSecretFingerprint({ domain: 'agent-teams/opencode-account/v2', binding: keyProfile.accountBinding,
      key: prepared.account.credential?.digest ?? null, configuredKey: baseline || !keyedPolicy ? null : originalKey },
    testOpenCodeFingerprintKdf) : undefined;
    const probe = prepare(), originalDeadline = Date.now() + 900;
    try {
      if (accepted) {
        assert.equal(await probe.run(new AbortController().signal, originalDeadline), true);
        assert.equal(probe.readiness?.()?.coordination, 'not-applicable');
        assert.ok(expected);
        assert.equal(probe.readiness?.()?.accountDigest, expected.fingerprint);
        const serialized = JSON.stringify(probe.readiness?.());
        assert.equal(serialized.includes(originalKey), false);
        assert.equal(serialized.includes('credentialScopeDigest'), false);
      } else await assert.rejects(probe.run(new AbortController().signal, originalDeadline), { code: 'held' });
      assert.equal(runs, 1); assert.equal(inputs, accepted ? 1 : 0);
      assert.equal(metadataReads, 0); assert.equal(challenges, 0);
    } finally {
      assert.equal(await probe.close(originalDeadline), true);
      assert.equal(closes, 1, 'the same original adapter closes after success or refusal');
    }
  }
  const foreign = { ...tuple, configPath: join(f.home, '.config', 'opencode', 'opencode.json') };
  f.write(approvals, { schemaVersion: 1, approvals: [foreign] });
  assert.equal(captured.isCurrent(), false, 'approval-source replacement invalidates the original reference');
  const newOrigin = structuredClone(subset);
  newOrigin.approval = { source: readinessReference(approvals, f.root), approved: [foreign] };
  const protectedNewOrigin = await protectRetainedReadinessOrigin(newOrigin, () => {});
  const newProof = await PreparedOpenCodeReadinessOrigin.prepare(protectedNewOrigin, { cwd: f.project }, providerId,
    () => true, () => {});
  assert.equal(captureOpenCodeReadinessOrigin(protectedNewOrigin, { cwd: f.project }, providerId, () => true, newProof).privateNetworkApproved,
    false, 'same URL at a different config file cannot borrow approval');
  await probes.close(); await cold.close();
});
