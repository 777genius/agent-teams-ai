import assert from 'node:assert/strict';
import crypto, { createHash } from 'node:crypto';
import {
  lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';

import { captureOpenCodeConfigurationSource, PreparedOpenCodeConfigurationSource } from '../dist/adapters/providers/OpenCodeConfigurationSource.js';
import { captureOpenCodeV2Configuration } from '../dist/adapters/providers/OpenCodeV2CapturedConfiguration.js';
import {
  bindOpenCodeV2ConfigurationKey, capturedOpenCodeV2KeysEqual, OpenCodeV2CredentialScope,
} from '../dist/adapters/providers/OpenCodeV2CredentialScope.js';
import { PreparedOpenCodeV2Credential } from '../dist/adapters/providers/PreparedOpenCodeV2Credential.js';
import { ManagementCommandError } from '../dist/management/commandRecords.js';
import { managementDigest } from '../dist/management/identity.js';
import { deriveSecretFingerprint } from '../dist/management/secretFingerprint.js';
import type { OpenCodeManagementProfile } from '../dist/management/profile.js';
import type { SecretFingerprintKdf } from '../dist/management/secretFingerprint.js';

const providerId = 'TEST-provider', modelId = 'TEST-model';
const domain = 'agent-teams/opencode-ordinary-credential/v1';
const held = (error: unknown) => error instanceof ManagementCommandError && error.code === 'held';
const refuse = (): never => { throw new ManagementCommandError('held'); };
const testOptions = { concurrency: false, timeout: 15_000 };
const descriptor: SecretFingerprintKdf = { version: 1, salt: '11'.repeat(16) };

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-v2-prepared-credential-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, 'home'), data = join(root, 'data');
  const store = join(data, 'opencode'), cwd = join(root, 'workspace');
  for (const path of [home, data, store, cwd]) mkdirSync(path, { mode: 0o700 });
  const authPath = join(store, 'auth.json'), configPath = join(cwd, 'opencode.json');
  const profile: OpenCodeManagementProfile = {
    provider: 'opencode', profileId: 'TEST-profile', configRevision: 'TEST-revision',
    accountBinding: 'TEST-account', cwd,
    environment: { HOME: home, XDG_DATA_HOME: data, XDG_CONFIG_HOME: join(home, '.config') },
    executable: { path: process.execPath, sha256: 'a'.repeat(64) },
    endpoint: 'http://127.0.0.1:12345', timeoutMs: 5000,
    nativeGeneration: 'v2', protocolRevision: '2.1.4',
    nativeModel: { providerId, modelId },
    embedded: { version: '2.1.4', directory: root, manifestSha256: 'b'.repeat(64),
      platform: process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux',
      arch: process.arch === 'arm64' ? 'arm64' : 'x64', externalDirectory: 'deny' },
  };
  let current = true;
  const assertOriginal = () => { if (!current) refuse(); };
  const writeAuth = (value: unknown) =>
    writeFileSync(authPath, JSON.stringify(value), { mode: 0o600 });
  const writeConfig = (value: string) => writeFileSync(configPath, JSON.stringify({
    provider: { [providerId]: { npm: '@ai-sdk/openai-compatible',
      options: { baseURL: 'https://example.test/v1', apiKey: value },
      models: { [modelId]: { name: 'TEST model' } },
    } },
  }), { mode: 0o600 });
  const identity = (path: string) => {
    const stat = lstatSync(path);
    return { dev: stat.dev, ino: stat.ino };
  };
  const authMaterial = (value: unknown) => ({
    accountBinding: profile.accountBinding, providerId,
    namespace: [[data, identity(data)], [home, identity(home)]],
    directories: [identity(store)], value,
  });
  const config = async (value: string) => {
    writeConfig(value);
    const prepared = await PreparedOpenCodeConfigurationSource.fresh(
      profile, descriptor, () => current, assertOriginal);
    const source = captureOpenCodeConfigurationSource(profile, prepared.reference,
      () => current, undefined, undefined, prepared);
    const selected = structuredClone(profile);
    selected.embedded!.configurationSource = source.reference;
    const captured = captureOpenCodeV2Configuration(selected, { providerId, modelId }, () => current,
      'model', { source, config: source.read() });
    assert.ok(captured.key);
    return { source, key: captured.key, bindRunningSession: captured.bindRunningSession };
  };
  return {
    root, home, data, store, authPath, configPath, profile, authMaterial, config, writeAuth, writeConfig,
    assertOriginal, revoke: () => { current = false; },
    scope: () => new OpenCodeV2CredentialScope(profile, providerId, () => current),
  };
}

function witness(proof: PreparedOpenCodeV2Credential) {
  return { digest: proof.digest, fingerprintKdf: { ...proof.fingerprintKdf } };
}

async function assertRawProof(proof: PreparedOpenCodeV2Credential, material: unknown) {
  const expected = await deriveSecretFingerprint({ domain, material }, { ...proof.fingerprintKdf });
  assert.equal(proof.digest, expected.fingerprint);
}

function managedIdentity(f: ReturnType<typeof fixture>, path: string) {
  let directory = f.home;
  const directories: string[][] = [];
  for (const part of ['.config', 'opencode', 'agent-teams-credentials']) {
    directory = join(directory, part);
    const stat = lstatSync(directory, { bigint: true });
    directories.push([directory, String(stat.dev), String(stat.ino), String(stat.mode), String(stat.uid)]);
  }
  const stat = lstatSync(path, { bigint: true });
  return managementDigest({
    directories, path,
    file: [stat.dev, stat.ino, stat.mode, stat.uid, stat.nlink, stat.size, stat.mtimeNs, stat.ctimeNs].map(String),
  });
}

/** Only the await/currentness boundary is controlled; real scrypt qualifies the proofs above. */
function deferredCrypto(t: TestContext) {
  const callbacks: Parameters<typeof crypto.scrypt>[4][] = [];
  const buffers: Buffer[] = [];
  const pending: Promise<unknown>[] = [];
  let started = 0;
  t.mock.method(crypto, 'scrypt', (...[input, salt, length, options, callback]: Parameters<typeof crypto.scrypt>) => {
    assert.ok(Buffer.isBuffer(input));
    assert.ok(Buffer.isBuffer(salt));
    assert.equal(length, 32);
    assert.deepEqual(options, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
    started++;
    buffers.push(input, salt);
    callbacks.push(callback);
  });
  syncBuiltinESMExports();
  const finish = () => {
    const callback = callbacks.shift();
    assert.ok(callback, 'TEST expected one actual pending crypto callback');
    callback(null, Buffer.alloc(32, 0x61));
  };
  t.after(async () => {
    let timer: NodeJS.Timeout | undefined;
    try {
      let drained = 0;
      while (callbacks.length) {
        assert.ok(++drained <= 4, 'TEST bounded callback cleanup');
        finish();
      }
      await Promise.race([
        Promise.allSettled(pending),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('TEST proof cleanup did not settle')), 1000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });
  return {
    buffers, finish, started: () => started,
    track<T>(value: Promise<T>): Promise<T> {
      pending.push(value);
      void value.catch(() => {});
      return value;
    },
  };
}

test('direct raw auth proof survives an unrelated entry and verifies the same original after recapture', testOptions, async (t) => {
  const f = fixture(t);
  const selected = { type: 'api', key: 'TEST-selected-original-key' };
  f.writeAuth({ [providerId]: selected, 'TEST-other': { type: 'api', key: 'TEST-unrelated' } });
  const raw = f.scope().capture();
  const proof = await PreparedOpenCodeV2Credential.fresh(raw, f.assertOriginal, descriptor);
  await assertRawProof(proof, f.authMaterial(selected));
  assert.equal(proof.readKey(), selected.key);
  assert.deepEqual(proof.fingerprintKdf, descriptor);
  assert.equal(Reflect.set(proof.fingerprintKdf, 'salt', '22'.repeat(16)), false);
  assert.doesNotMatch(JSON.stringify({ raw, proof }), /TEST-selected-original-key|TEST-unrelated/);

  f.writeAuth({ [providerId]: selected, 'TEST-other': { type: 'api', key: 'TEST-changed-unrelated' } });
  const recaptured = f.scope().capture();
  assert.equal(capturedOpenCodeV2KeysEqual(raw, recaptured), true);
  assert.equal(proof.isCurrent(), true);
  proof.assertMatches(recaptured);
  const retained = await PreparedOpenCodeV2Credential.retained(recaptured, witness(proof), f.assertOriginal);
  assert.equal(retained.digest, proof.digest);
  assert.equal(retained.readKey(), selected.key);
  assert.throws(() => proof.assertMatches({ ...raw }), held);

  const foreign = new OpenCodeV2CredentialScope(
    { ...f.profile, accountBinding: 'TEST-other-account' }, providerId, () => true
  ).capture();
  assert.equal(capturedOpenCodeV2KeysEqual(raw, foreign), false);
  assert.throws(() => proof.assertMatches(foreign), held);
  f.writeAuth({ [providerId]: { type: 'api', key: 'TEST-replaced-key' } });
  assert.equal(proof.isCurrent(), false);
  assert.throws(() => proof.readKey(), held);
  await assert.rejects(PreparedOpenCodeV2Credential.retained(
    f.scope().capture(), witness(proof), f.assertOriginal
  ), held);
});

test('absence is exact null material and cannot authorize a later key', testOptions, async (t) => {
  const f = fixture(t), raw = f.scope().capture();
  const proof = await PreparedOpenCodeV2Credential.fresh(raw, f.assertOriginal);
  await assertRawProof(proof, f.authMaterial(null));
  assert.equal(raw.present, false);
  assert.equal(proof.readKey(), undefined);
  assert.match(proof.fingerprintKdf.salt, /^[a-f0-9]{32}$/u);
  f.writeAuth({ [providerId]: { type: 'api', key: 'TEST-later-key' } });
  assert.equal(proof.isCurrent(), false);
  assert.throws(() => proof.assertMatches(f.scope().capture()), held);
});

test('matching auth and configured key use the same raw identity and caller descriptor', testOptions, async (t) => {
  const f = fixture(t), key = 'TEST-shared-original-key';
  f.writeAuth({ [providerId]: { type: 'api', key } });
  const auth = f.scope().capture(), configured = await f.config(key);
  assert.equal(capturedOpenCodeV2KeysEqual(auth, configured.key), true);
  const proof = await PreparedOpenCodeV2Credential.fresh(auth, f.assertOriginal, descriptor);
  const joined = await PreparedOpenCodeV2Credential.fresh(configured.key, f.assertOriginal, descriptor);
  assert.equal(joined.digest, proof.digest);
  proof.assertMatches(configured.key);
  assert.equal(joined.readKey(), key);
});

test('configured proof binds original raw auth, source context and actual key while preserving session binding', testOptions, async (t) => {
  const f = fixture(t), auth = { type: 'api', key: 'TEST-auth-key' }, key = 'TEST-config-key';
  f.writeAuth({ [providerId]: auth });
  const captured = await f.config(key);
  const { value: _rawValue, ...origin } = captured.source.selectedKeyOrigin(providerId)!;
  const proof = await PreparedOpenCodeV2Credential.fresh(captured.key, f.assertOriginal, descriptor);
  await assertRawProof(proof, { kind: 'selected-config-key-v1',
    auth: f.authMaterial(auth), configuration: captured.source.digest, origin, key });
  assert.equal(proof.readKey(), key);
  assert.equal(capturedOpenCodeV2KeysEqual(captured.key, f.scope().capture()), false);
  captured.bindRunningSession();
  f.writeConfig('TEST-next-config-key');
  assert.equal(proof.isCurrent(), true, 'the existing running child owns its captured config');
  assert.equal(proof.readKey(), key);
  const next = await f.config('TEST-next-config-key');
  assert.throws(() => proof.assertMatches(next.key), held);
  f.writeAuth({ [providerId]: { type: 'api', key: 'TEST-next-auth-key' } });
  assert.equal(proof.isCurrent(), false);
});

test('managed file proof includes exact reversible bytes, original metadata and trimmed selected key', testOptions, async (t) => {
  const f = fixture(t);
  const directory = join(f.home, '.config', 'opencode', 'agent-teams-credentials');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, providerId + '-' +
    createHash('sha256').update(resolve(f.configPath)).digest('hex').slice(0, 16) + '.key');
  const bytes = Buffer.from('\ufeff \tTEST-managed-key\r\n', 'utf8');
  writeFileSync(path, bytes, { mode: 0o600 });
  const captured = await f.config('{file:' + path + '}');
  const { value: _rawValue, ...origin } = captured.source.selectedKeyOrigin(providerId)!;
  const proof = await PreparedOpenCodeV2Credential.fresh(captured.key, f.assertOriginal, descriptor);
  await assertRawProof(proof, { kind: 'selected-config-key-v1', auth: f.authMaterial(null),
    configuration: captured.source.digest, origin,
    file: { identity: managedIdentity(f, path), bytes: bytes.toString('hex') }, key: 'TEST-managed-key' });
  assert.equal(proof.readKey(), 'TEST-managed-key');
  assert.equal(readFileSync(path).equals(bytes), true);
  const retained = await PreparedOpenCodeV2Credential.retained(captured.key, witness(proof), f.assertOriginal);
  assert.equal(retained.digest, proof.digest);
  const replacement = path + '.replacement';
  writeFileSync(replacement, bytes, { mode: 0o600 });
  renameSync(replacement, path);
  assert.equal(proof.isCurrent(), false, 'equal text cannot adopt a different file identity');
  assert.throws(() => proof.readKey(), held);
});

test('retained verification never remints for malformed, missing or mismatched original proof', testOptions, async (t) => {
  const f = fixture(t);
  f.writeAuth({ [providerId]: { type: 'api', key: 'TEST-retained-key' } });
  const raw = f.scope().capture(), before = readFileSync(f.authPath);
  const proof = await PreparedOpenCodeV2Credential.fresh(raw, f.assertOriginal, descriptor);
  for (const original of [
    undefined, {}, { digest: proof.digest },
    { fingerprintKdf: descriptor },
    { digest: proof.digest, fingerprintKdf: { version: 1, salt: 'TEST-invalid' } },
    { ...witness(proof), unknown: true },
    { ...witness(proof), digest: '0'.repeat(64) },
  ]) await assert.rejects(PreparedOpenCodeV2Credential.retained(raw, original, f.assertOriginal), held);
  assert.equal(before.equals(readFileSync(f.authPath)), true);
  const original = witness(proof);
  const retained = await PreparedOpenCodeV2Credential.retained(raw, original, f.assertOriginal);
  original.fingerprintKdf.salt = '22'.repeat(16);
  assert.equal(retained.isCurrent(), false);
  assert.throws(() => retained.readKey(), held);
});

test('nominal capture and underlying source remain mandatory even with a permissive bound owner', testOptions, async (t) => {
  const f = fixture(t);
  f.writeAuth({ [providerId]: { type: 'api', key: 'TEST-bound-key' } });
  const raw = f.scope().capture();
  await assert.rejects(PreparedOpenCodeV2Credential.fresh({ ...raw }, f.assertOriginal, descriptor), held);
  const rebound = bindOpenCodeV2ConfigurationKey(raw, () => true);
  f.writeAuth({ [providerId]: { type: 'api', key: 'TEST-replaced-bound-key' } });
  assert.equal(rebound.isCurrent(), true, 'the existing wrapper delegates its owner predicate');
  assert.throws(() => rebound.readKey(), held);
  await assert.rejects(PreparedOpenCodeV2Credential.fresh(rebound, f.assertOriginal, descriptor), held);
});

for (const change of ['auth', 'configuration', 'owner', 'cancel', 'retained-original'] as const) {
  test('proof refuses ' + change + ' replacement during the original KDF await', testOptions, async (t) => {
    const f = fixture(t);
    f.writeAuth({ [providerId]: { type: 'api', key: 'TEST-await-key' } });
    const raw = change === 'configuration' ? (await f.config('TEST-await-config')).key : f.scope().capture();
    const signal = new AbortController();
    let originalCurrent = true;
    const assertOriginal = () => {
      f.assertOriginal();
      if (!originalCurrent || signal.signal.aborted) refuse();
    };
    const original = { digest: '61'.repeat(32), fingerprintKdf: { ...descriptor } };
    const cryptoBoundary = deferredCrypto(t);
    const pending = cryptoBoundary.track(change === 'retained-original'
      ? PreparedOpenCodeV2Credential.retained(raw, original, assertOriginal)
      : PreparedOpenCodeV2Credential.fresh(raw, assertOriginal, descriptor));
    let issued = false;
    void pending.then(() => { issued = true; }, () => {});
    assert.equal(cryptoBoundary.started(), 1);
    assert.ok(cryptoBoundary.buffers[0]!.some(byte => byte !== 0));
    if (change === 'auth')
      f.writeAuth({ [providerId]: { type: 'api', key: 'TEST-replaced-during-await' } });
    else if (change === 'configuration') f.writeConfig('TEST-replaced-during-await');
    else if (change === 'owner') originalCurrent = false;
    else if (change === 'cancel') signal.abort();
    else original.fingerprintKdf.salt = '22'.repeat(16);
    assert.equal(issued, false);
    assert.ok(cryptoBoundary.buffers[0]!.some(byte => byte !== 0),
      'caller refusal does not release crypto-owned input before the actual callback');
    cryptoBoundary.finish();
    await assert.rejects(pending, held);
    assert.equal(issued, false);
    assert.equal(cryptoBoundary.started(), 1);
    for (const buffer of cryptoBoundary.buffers) assert.ok(buffer.every(byte => byte === 0));
  });
}

for (const mode of ['fresh', 'retained'] as const) {
  test(mode + ' rechecks original ownership at the outer issuance continuation', testOptions, async (t) => {
    const f = fixture(t), raw = f.scope().capture(), cryptoBoundary = deferredCrypto(t);
    const pending = cryptoBoundary.track(mode === 'fresh'
      ? PreparedOpenCodeV2Credential.fresh(raw, f.assertOriginal, descriptor)
      : PreparedOpenCodeV2Credential.retained(raw,
          { digest: '61'.repeat(32), fingerprintKdf: { ...descriptor } }, f.assertOriginal));
    assert.equal(cryptoBoundary.started(), 1);
    cryptoBoundary.finish();
    // The inner derive continuation checks first; revoke before the outer factory resumes.
    queueMicrotask(f.revoke);
    await assert.rejects(pending, held);
    assert.equal(cryptoBoundary.started(), 1);
  });
}

for (const loss of ['auth', 'retained-original', 'owner'] as const) {
  test('observed ' + loss + ' loss cannot revive the same issued credential after restoration', testOptions, async t => {
    const f = fixture(t), value = { type: 'api', key: 'TEST-sticky-original-key' };
    f.writeAuth({ [providerId]: value });
    const raw = f.scope().capture();
    let owned = true;
    const assertOriginal = () => { f.assertOriginal(); if (!owned) refuse(); };
    const original = await PreparedOpenCodeV2Credential.fresh(raw, assertOriginal, descriptor);
    const saved = witness(original);
    const proof = loss === 'retained-original'
      ? await PreparedOpenCodeV2Credential.retained(raw, saved, assertOriginal) : original;
    if (loss === 'auth') f.writeAuth({ [providerId]: { type: 'api', key: 'TEST-temporary-key' } });
    else if (loss === 'retained-original') saved.fingerprintKdf.salt = '22'.repeat(16);
    else owned = false;
    if (loss === 'owner') assert.throws(() => proof.assertBinding(raw), held);
    else assert.equal(proof.isCurrent(), false);
    f.writeAuth({ [providerId]: value });
    saved.fingerprintKdf.salt = descriptor.salt;
    owned = true;
    assert.equal(proof.isCurrent(), false);
    assert.throws(() => proof.readKey(), held);
    assert.throws(() => proof.assertBinding(raw), held);
    const next = await PreparedOpenCodeV2Credential.retained(f.scope().capture(), saved, assertOriginal);
    assert.equal(next.readKey(), value.key, 'a new explicit verification can qualify the restored full original');
    assert.equal(proof.isCurrent(), false, 'the new proof never heals its predecessor');
  });
}

test('foreign nominal or structural arguments cannot revoke an unchanged original credential', testOptions, async t => {
  const f = fixture(t);
  f.writeAuth({ [providerId]: { type: 'api', key: 'TEST-original-key' } });
  const raw = f.scope().capture(), proof = await PreparedOpenCodeV2Credential.fresh(raw, f.assertOriginal, descriptor);
  const foreign = new OpenCodeV2CredentialScope(
    { ...f.profile, accountBinding: 'TEST-foreign-account' }, providerId, () => true
  ).capture();
  for (const argument of [foreign, { ...raw }]) {
    assert.throws(() => proof.assertBinding(argument), held);
    assert.throws(() => proof.assertMatches(argument), held);
    assert.equal(proof.isCurrent(), true);
    proof.assertBinding(raw);
    assert.equal(proof.readKey(), 'TEST-original-key');
  }
});

test('metadata-only binding keeps its raw freshness bracket and respects an already observed loss', testOptions, async t => {
  const f = fixture(t), selected = { type: 'api', key: 'TEST-original-key' };
  f.writeAuth({ [providerId]: selected });
  const raw = f.scope().capture(), proof = await PreparedOpenCodeV2Credential.fresh(raw, f.assertOriginal, descriptor);
  f.writeAuth({ [providerId]: { type: 'api', key: 'TEST-changed-key' } });
  assert.doesNotThrow(() => proof.assertBinding(raw), 'identity-only joining does not add an auth file observation');
  assert.equal(proof.isCurrent(), false, 'the caller still must check the original raw freshness');
  f.writeAuth({ [providerId]: selected });
  assert.throws(() => proof.assertBinding(raw), held);
});
