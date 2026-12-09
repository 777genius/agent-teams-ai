import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { readOpenCodeV2CheckpointSessionId } from '@agent-teams/provider-implementations/opencode';
import { captureOpenCodeConfigurationSource } from '../dist/adapters/providers/OpenCodeConfigurationSource.js';
import {
  captureOpenCodeV2EmbeddedCheckpoint, prepareOpenCodeV2EmbeddedCheckpoint,
  PreparedOpenCodeV2EmbeddedCheckpoint, readOpenCodeV2EmbeddedCheckpoint,
} from '../dist/adapters/providers/OpenCodeV2EmbeddedCheckpoint.js';
import { PreparedOpenCodeV2Credential } from '../dist/adapters/providers/PreparedOpenCodeV2Credential.js';
import { PreparedOpenCodeV2MemberBinding, openCodeV2MemberBindingSelection } from '../dist/adapters/providers/PreparedOpenCodeV2MemberBinding.js';
import {
  AcceptedOpenCodeV2FileKey, createOpenCodeV2FileMaterialization, DeferredOpenCodeV2FileKey,
  openCodeV2SelectedSourceReference, originalOpenCodeV2FilePolicy, selectedFilePaths,
} from '../dist/adapters/providers/OpenCodeV2SelectedFileKey.js';
import { ManagementCommandError } from '../dist/management/commandRecords.js';
import { managementDigest } from '../dist/management/identity.js';
import { deriveSecretFingerprint } from '../dist/management/secretFingerprint.js';
import { captureOpenCodeTestFingerprintIdentity, prepareOpenCodeTestAccount } from './fixtures/prepared-opencode-account.ts';
import { prepareOpenCodeProbeAccount } from '../dist/composition/openCodeProbeAccount.js';
import { PreparedManagementTarget } from '../dist/management/PreparedManagementTarget.js';
import { openCodeManagementProfileSchema } from '../dist/management/profile.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { opencodeV2ModelProbeProfile } from './fixtures/opencode-v2-model-probe-profile.ts';
import type { MemberProviderContext } from '../dist/adapters/providers/MemberProvider.js';

const testOptions = { concurrency: false, timeout: 15_000 };
const providerId = 'TEST-provider', modelId = 'TEST-model';
const descriptor = { version: 1 as const, salt: '11'.repeat(16) };
// The unchanged pinned codec's existing TEST vector; no installed native engine is exercised.
const nativeCheckpoint = {
  version: 1, engine: 'opencode-v2', nativeSessionId: 'ses_TESTowned',
  compatibility: '772f246ae4fb87d63d3da2d9b48448fcdc9166455519b56b5c21ea02b8ae2477',
};
const unavailable = /unavailable/;

async function fixture(t: TestContext, present = true) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-ordinary-checkpoint-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, 'home'), data = join(root, 'data'), cwd = join(root, 'workspace');
  const config = join(root, 'config'), cache = join(root, 'cache'), authDirectory = join(data, 'opencode');
  for (const path of [home, data, cwd, config, cache, authDirectory]) mkdirSync(path, { mode: 0o700 });
  writeFileSync(join(authDirectory, 'auth.json'), JSON.stringify(present
    ? { [providerId]: { type: 'api', key: 'TEST-original-key' } } : {}), { mode: 0o600 });
  writeFileSync(join(cwd, 'opencode.json'), JSON.stringify({
    provider: { [providerId]: { npm: '@ai-sdk/openai-compatible',
      options: { baseURL: 'https://example.test/v1' }, models: { [modelId]: { name: 'TEST model' } } } },
  }), { mode: 0o600 });
  const profile = openCodeManagementProfileSchema.parse({
    provider: 'opencode', profileId: 'TEST-profile', configRevision: 'TEST-revision',
    accountBinding: 'TEST-account', cwd, executable: { path: process.execPath, sha256: 'a'.repeat(64) },
    environment: { HOME: home, ...(process.platform === 'win32' ? { USERPROFILE: home } : {}),
      XDG_DATA_HOME: data, XDG_CONFIG_HOME: config, XDG_CACHE_HOME: cache },
    endpoint: 'http://127.0.0.1:12345', timeoutMs: 5000,
    nativeGeneration: 'v2', protocolRevision: '2.1.4', nativeModel: { providerId, modelId },
    embedded: { version: '2.1.4', directory: root, manifestSha256: 'b'.repeat(64),
      platform: process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux',
      arch: process.arch === 'arm64' ? 'arm64' : 'x64', externalDirectory: 'deny' },
  });
  assert.ok(profile.embedded);
  profile.embedded.configurationSource = captureOpenCodeConfigurationSource(profile).reference;
  let current = true;
  const check = () => { if (!current) throw new Error('TEST original owner unavailable'); };
  const target = await PreparedManagementTarget.create(profile,
    { resourceId: 'c'.repeat(64), directories: { root, home, data, cwd, config, cache } }, descriptor, check);
  const account = await prepareOpenCodeProbeAccount({
    profile, input: { providerId, modelId }, target, isCurrent: () => current,
    assertOperationOriginal: check,
  });
  assert.ok(account.credential);
  const credential = account.credential;
  const request: MemberProviderContext['request'] = {
    tenantId: 'TEST-tenant', projectId: 'TEST-project', sessionId: 'TEST-session',
    generation: 2, configRevision: 'TEST-revision', requiredCapabilities: ['text'],
    checkpointRef: 'cp1-' + 'd'.repeat(64),
  };
  // Explicit pre-selection-binding historical bytes; fresh product capture cannot mint this format.
  const captured = { kind: 'opencode-v2-credential-checkpoint', version: 1, checkpoint: nativeCheckpoint,
    credential: { digest: credential.digest, fingerprintKdf: { ...credential.fingerprintKdf } } };
  const path = join(root, 'TEST-opaque-checkpoint.json');
  const write = (value: unknown) => writeFileSync(path, JSON.stringify(value), { mode: 0o600 });
  write(captured);
  let reads = 0;
  // This is an actual opaque-file reader, not a substitute for Runtime's preclaim authorization.
  const reader = (input = request): MemberProviderContext['readCheckpoint'] => async (reference, next) => {
    check();
    assert.equal(reference, input.checkpointRef);
    assert.deepEqual(next, input);
    reads++;
    return JSON.parse(readFileSync(path, 'utf8')) as unknown;
  };
  const read = reader();
  return { root, profile, account, credential, request, path, write, check, read, reader, reads: () => reads,
    bytes: () => readFileSync(path, 'utf8'), revoke: () => { current = false; } };
}

function bindingOptions(f: Awaited<ReturnType<typeof fixture>>, request = f.request) {
  return {
    profile: runtimeMemberProfileSchema.parse({ ...opencodeV2ModelProbeProfile(f.root),
      generation: request.generation, cwd: f.profile.cwd, environment: f.profile.environment,
      executable: f.profile.executable, endpoint: f.profile.endpoint, embedded: f.profile.embedded }),
    binding: { backendId: 'TEST-backend', teamId: 'TEST-team', memberId: 'TEST-member' },
    request, fingerprintKdf: f.account.fingerprintKdf, assertCurrent: f.check,
  };
}

function forbidCrypto(t: TestContext) {
  const mock = t.mock.method(crypto, 'scrypt', () =>
    assert.fail('ordinary checkpoint parsing and prepared rereads cannot derive another proof'));
  syncBuiltinESMExports();
  t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
}

test('protected member binding retains the full private selection across a new generation and endpoint', testOptions, async t => {
  const f = await fixture(t);
  const { checkpointRef: _reference, ...request } = f.request;
  const options = bindingOptions(f, request);
  assert.equal(options.profile.provider, 'opencode');
  if (options.profile.provider !== 'opencode' || !options.profile.embedded) assert.fail();
  options.profile.embedded.providerConfiguration = { token: 'TEST-provider-token' };
  options.profile.capturedMcpServers = {
    local: { type: 'stdio', command: process.execPath, env: { TOKEN: 'TEST-local-token' } },
    remote: { type: 'http', url: 'https://example.test/mcp', headers: { Authorization: 'TEST-header-token' } },
  };
  const binding = await PreparedOpenCodeV2MemberBinding.prepare(options);
  const value = binding.read(options.profile, options.binding, request);
  assert.notEqual(value, runtimeDigest(openCodeV2MemberBindingSelection(options.profile, options.binding)));
  const captured = captureOpenCodeV2EmbeddedCheckpoint({
    result: { ok: true, value: nativeCheckpoint }, credential: f.credential, binding,
    nativeSessionId: nativeCheckpoint.nativeSessionId, scopeDigest: f.credential.digest,
  });
  assert.equal(captured.ok, true); if (!captured.ok) assert.fail();
  f.write(captured.value);
  const before = f.bytes(), marker = readOpenCodeV2EmbeddedCheckpoint(captured.value).selectionBinding;
  assert.deepEqual(marker, { version: 1, fingerprint: value, fingerprintKdf: descriptor });
  for (const secret of ['TEST-provider-token', 'TEST-local-token', 'TEST-header-token'])
    assert.equal(before.includes(secret), false);
  const restoreRequest = { ...f.request, generation: f.request.generation + 1 };
  const checkpoint = await prepareOpenCodeV2EmbeddedCheckpoint({
    request: restoreRequest, readCheckpoint: f.reader(restoreRequest), credential: f.credential, assertCurrent: f.check,
  });
  const restoredOptions = { ...bindingOptions(f, restoreRequest), profile: { ...structuredClone(options.profile),
    generation: restoreRequest.generation, endpoint: 'http://127.0.0.1:12346' }, checkpoint };
  const reads = f.reads();
  const restored = await PreparedOpenCodeV2MemberBinding.prepare(restoredOptions);
  assert.equal(f.reads(), reads + 2, 'the same complete original is read around the selection KDF');
  assert.equal(restored.read(restoredOptions.profile, restoredOptions.binding, restoreRequest), value);
  assert.deepEqual(restored.checkpointMarker(), marker);
  for (const change of ['provider', 'env', 'header'] as const) {
    const profile = structuredClone(restoredOptions.profile);
    if (change === 'provider') profile.embedded!.providerConfiguration = { token: 'TEST-other-token' };
    else if (change === 'env') profile.capturedMcpServers!.local = {
      type: 'stdio', command: process.execPath, env: { TOKEN: 'TEST-other-token' },
    };
    else profile.capturedMcpServers!.remote = {
      type: 'http', url: 'https://example.test/mcp', headers: { Authorization: 'TEST-other-token' },
    };
    await assert.rejects(PreparedOpenCodeV2MemberBinding.prepare({ ...restoredOptions, profile }), unavailable);
  }
  assert.equal(f.bytes(), before);
  forbidCrypto(t);
  await assert.rejects(PreparedOpenCodeV2MemberBinding.prepare({ ...restoredOptions,
    fingerprintKdf: { version: 1, salt: '22'.repeat(16) } }), unavailable);
  f.revoke();
  assert.deepEqual(captureOpenCodeV2EmbeddedCheckpoint({
    result: { ok: true, value: nativeCheckpoint }, credential: f.credential, binding: restored,
    nativeSessionId: nativeCheckpoint.nativeSessionId, scopeDigest: f.credential.digest,
  }), captured, 'sealed closing projects the same protected marker without another KDF or grant');
});

test('a retained markerless selection uses its exact historical digest but cannot grant a fresh request', testOptions, async t => {
  const f = await fixture(t), before = f.bytes();
  const checkpoint = await prepareOpenCodeV2EmbeddedCheckpoint({
    request: f.request, readCheckpoint: f.read, credential: f.credential, assertCurrent: f.check,
  });
  const options = { ...bindingOptions(f), checkpoint };
  forbidCrypto(t);
  const binding = await PreparedOpenCodeV2MemberBinding.prepare(options);
  assert.equal(binding.read(options.profile, options.binding, f.request),
    runtimeDigest(openCodeV2MemberBindingSelection(options.profile, options.binding)));
  assert.equal(binding.checkpointMarker(), undefined);
  const { checkpointRef: _reference, ...fresh } = f.request;
  assert.throws(() => binding.read(options.profile, options.binding, fresh), unavailable);
  await assert.rejects(PreparedOpenCodeV2MemberBinding.prepare({ ...options, request: fresh }), unavailable);
  const { checkpoint: _checkpoint, ...withoutCheckpoint } = options;
  await assert.rejects(PreparedOpenCodeV2MemberBinding.prepare(withoutCheckpoint), unavailable);
  assert.equal(PreparedOpenCodeV2MemberBinding.is({ ...binding }), false);
  assert.equal(f.bytes(), before);
});

test('selection markers reject absent-looking, malformed and accessor fields without observing their values', testOptions, async t => {
  const f = await fixture(t), original = JSON.parse(f.bytes());
  const marker = { version: 1, fingerprint: 'a'.repeat(64), fingerprintKdf: descriptor };
  let getters = 0;
  const accessor = Object.defineProperty({ ...original }, 'selectionBinding', {
    enumerable: true, get() { getters++; return marker; },
  });
  const nested = Object.defineProperty({ ...marker }, 'fingerprintKdf', {
    enumerable: true, get() { getters++; return descriptor; },
  });
  for (const selectionBinding of [undefined, null, {}, { ...marker, version: 2 },
    { ...marker, fingerprintKdf: undefined }, { ...marker, extra: true }, nested])
    assert.throws(() => readOpenCodeV2EmbeddedCheckpoint({ ...original, selectionBinding }), unavailable);
  assert.throws(() => readOpenCodeV2EmbeddedCheckpoint(accessor), unavailable);
  assert.throws(() => readOpenCodeV2EmbeddedCheckpoint({ ...nativeCheckpoint, selectionBinding: marker }));
  assert.equal(getters, 0);
});

for (const loss of ['checkpoint', 'owner', 'profile', 'header', 'cancel'] as const)
  test('member binding cannot issue after original ' + loss + ' loss during its actual KDF callback', testOptions, async t => {
    const f = await fixture(t), headerPath = join(f.root, '.host-fingerprint-identity.json');
    writeFileSync(headerPath, JSON.stringify({ schemaVersion: 1, ownerId: 'TEST-owner',
      profileId: 'TEST-host', fingerprintKdf: descriptor }), { mode: 0o600 });
    const header = captureOpenCodeTestFingerprintIdentity(f.root);
    const current = () => { f.check(); header.assertCurrent(); };
    const { checkpointRef: _reference, ...fresh } = f.request;
    const originalBinding = await PreparedOpenCodeV2MemberBinding.prepare({
      ...bindingOptions(f, fresh), assertCurrent: current,
    });
    const marker = originalBinding.checkpointMarker(); assert.ok(marker);
    const captured = captureOpenCodeV2EmbeddedCheckpoint({
      result: { ok: true, value: nativeCheckpoint }, credential: f.credential, binding: originalBinding,
      nativeSessionId: nativeCheckpoint.nativeSessionId, scopeDigest: f.credential.digest,
    });
    assert.equal(captured.ok, true); if (!captured.ok) assert.fail();
    f.write(captured.value);
    const checkpoint = await prepareOpenCodeV2EmbeddedCheckpoint({
      request: f.request, readCheckpoint: f.read, credential: f.credential, assertCurrent: current,
    });
    let entered!: () => void, callback: Parameters<typeof crypto.scrypt>[4] | undefined;
    let preparing = true, settled = false, issued = false;
    const buffers: Buffer[] = [], ready = new Promise<void>(resolve => { entered = resolve; });
    const mock = t.mock.method(crypto, 'scrypt', (...[input, salt, length, parameters, next]: Parameters<typeof crypto.scrypt>) => {
      assert.ok(Buffer.isBuffer(input)); assert.ok(Buffer.isBuffer(salt)); assert.equal(length, 32);
      assert.deepEqual(parameters, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
      buffers.push(input, salt); callback = next; entered();
    });
    syncBuiltinESMExports();
    const finish = () => {
      const next = callback; callback = undefined;
      if (next) { const output = Buffer.from(marker.fingerprint, 'hex'); buffers.push(output); next(null, output); }
    };
    const options = { ...bindingOptions(f), checkpoint, assertCurrent: current,
      assertPreparationCurrent() { if (!preparing) throw new Error('TEST member preparation cancelled'); } };
    const pending = PreparedOpenCodeV2MemberBinding.prepare(options);
    const observed = pending.then(() => { issued = true; settled = true; }, () => { settled = true; });
    try {
      await Promise.race([ready, observed.then(() => assert.fail('the original KDF must await its callback'))]);
      if (loss === 'checkpoint') f.write({ ...JSON.parse(f.bytes()),
        checkpoint: { ...nativeCheckpoint, nativeSessionId: 'ses_TESTreplacement' } });
      else if (loss === 'owner') f.revoke();
      else if (loss === 'profile') options.profile.model = 'TEST-changed-model';
      else if (loss === 'header') rmSync(headerPath);
      else preparing = false;
      const before = f.bytes();
      await Promise.resolve();
      assert.equal(settled, false); assert.equal(issued, false);
      assert.ok(buffers[0]!.some(byte => byte !== 0));
      finish();
      await assert.rejects(pending, loss === 'cancel' ? /TEST member preparation cancelled/ : unavailable);
      assert.equal(issued, false);
      for (const buffer of buffers) assert.ok(buffer.every(byte => byte === 0));
      assert.equal(f.bytes(), before, 'failed preparation never rewrites the retained checkpoint');
    } finally { finish(); await observed; mock.mock.restore(); syncBuiltinESMExports(); }
  });

for (const present of [true, false]) {
  test('ordinary checkpoint preserves its original ' + (present ? 'present' : 'absent') + ' credential proof', testOptions, async t => {
    const f = await fixture(t, present), before = f.bytes();
    const parsed = readOpenCodeV2EmbeddedCheckpoint(JSON.parse(before));
    assert.equal(parsed.kind, 'credential');
    assert.deepEqual(parsed.credential, { digest: f.credential.digest, fingerprintKdf: descriptor });
    assert.equal(before.includes('TEST-original-key'), false);
    assert.throws(() => readOpenCodeV2CheckpointSessionId(JSON.parse(before)), /checkpoint-incompatible/);
    forbidCrypto(t);
    const prepared = await prepareOpenCodeV2EmbeddedCheckpoint({
      request: f.request, readCheckpoint: f.read, credential: f.credential, assertCurrent: f.check,
    });
    assert.equal(PreparedOpenCodeV2EmbeddedCheckpoint.is(prepared), true);
    assert.equal(PreparedOpenCodeV2EmbeddedCheckpoint.is({ ...prepared }), false);
    prepared.assertMatches(f.request, f.account);
    assert.equal(prepared.fileKeyOriginal, undefined);
    assert.equal(prepared.nativeSessionId, nativeCheckpoint.nativeSessionId);
    assert.equal(f.reads(), 2, 'preparation rereads the same complete opaque original');
    const value = await prepared.readCheckpoint(f.request.checkpointRef!, f.request);
    assert.deepEqual(value, nativeCheckpoint);
    assert.equal(readOpenCodeV2CheckpointSessionId(value), nativeCheckpoint.nativeSessionId);
    assert.equal(f.reads(), 3, 'the delegate returns through the actual original reader');
    assert.equal(f.bytes(), before);
  });
}

test('sealed closing capture retains already-issued nominal evidence without renewing owner authority', testOptions, async t => {
  const f = await fixture(t), expected = JSON.parse(f.bytes()) as unknown;
  const checkpoint = await prepareOpenCodeV2EmbeddedCheckpoint({ request: f.request,
    readCheckpoint: f.read, credential: f.credential, assertCurrent: f.check });
  const binding = await PreparedOpenCodeV2MemberBinding.prepare({ ...bindingOptions(f), checkpoint });
  f.revoke();
  const current = t.mock.method(PreparedOpenCodeV2Credential.prototype, 'isCurrent', () =>
    assert.fail('closing capture cannot renew a sealed owner'));
  t.after(() => current.mock.restore());
  forbidCrypto(t);
  const originalCapture: Parameters<typeof captureOpenCodeV2EmbeddedCheckpoint>[0] = {
    result: { ok: true, value: nativeCheckpoint }, credential: f.credential,
    binding,
    nativeSessionId: nativeCheckpoint.nativeSessionId, scopeDigest: f.credential.digest,
  };
  const result = captureOpenCodeV2EmbeddedCheckpoint(originalCapture);
  assert.deepEqual(result, { ok: true, value: expected });
  const { credential: _credential, ...withoutCredential } = originalCapture;
  const { binding: _binding, ...withoutBinding } = originalCapture;
  for (const options of [
    withoutCredential,
    Object.assign({ ...originalCapture }, { credential: undefined }),
    withoutBinding,
    { ...originalCapture, scopeDigest: 'f'.repeat(64) },
    { ...originalCapture, nativeSessionId: 'ses_TESTforeign' },
  ]) {
    assert.deepEqual(captureOpenCodeV2EmbeddedCheckpoint(options), { ok: false, code: 'unavailable' });
  }
  const failure = { ok: false, code: 'unsupported' } as const;
  assert.equal(captureOpenCodeV2EmbeddedCheckpoint({ result: failure }), failure);
});

test('a markerless historical checkpoint remains readable but cannot prepare a new ordinary native session', testOptions, async t => {
  const f = await fixture(t);
  f.write(nativeCheckpoint);
  const before = f.bytes();
  forbidCrypto(t);
  assert.deepEqual(readOpenCodeV2EmbeddedCheckpoint(JSON.parse(before)),
    { kind: 'legacy', checkpoint: nativeCheckpoint });
  await assert.rejects(prepareOpenCodeV2EmbeddedCheckpoint({
    request: f.request, readCheckpoint: f.read, credential: f.credential, assertCurrent: f.check,
  }), unavailable);
  assert.equal(f.reads(), 1);
  assert.equal(f.bytes(), before, 'legacy observation neither upgrades nor rewrites the retained original');
});

test('missing, changed or malformed original proof cannot be reminted while preparing an ordinary checkpoint', testOptions, async t => {
  const f = await fixture(t), original = JSON.parse(f.bytes()) as {
    credential: { digest: string; fingerprintKdf: { version: 1; salt: string } };
  };
  forbidCrypto(t);
  for (const credential of [
    { digest: original.credential.digest },
    { ...original.credential, digest: 'e'.repeat(64) },
    { ...original.credential, fingerprintKdf: { version: 1, salt: '22'.repeat(16) } },
    { ...original.credential, extra: true },
  ]) {
    f.write({ ...original, credential });
    const before = f.bytes(), reads = f.reads();
    await assert.rejects(prepareOpenCodeV2EmbeddedCheckpoint({
      request: f.request, readCheckpoint: f.read, credential: f.credential, assertCurrent: f.check,
    }), unavailable);
    assert.equal(f.reads(), reads + 1);
    assert.equal(f.bytes(), before);
  }
});

for (const change of ['checkpoint', 'credential'] as const) {
  test('replacement of the complete original ' + change + ' after the first read prevents capability issuance', testOptions, async t => {
    const f = await fixture(t), original = JSON.parse(f.bytes()) as {
      checkpoint: typeof nativeCheckpoint;
      credential: { digest: string; fingerprintKdf: { version: 1; salt: string } };
    };
    const changed = structuredClone(original);
    if (change === 'checkpoint') changed.checkpoint.compatibility = 'e'.repeat(64);
    else changed.credential.fingerprintKdf.salt = '22'.repeat(16);
    let calls = 0;
    forbidCrypto(t);
    await assert.rejects(prepareOpenCodeV2EmbeddedCheckpoint({
      request: f.request,
      readCheckpoint: async (ref, input) => {
        const value = await f.read(ref, input);
        if (++calls === 1) f.write(changed);
        return value;
      },
      credential: f.credential, assertCurrent: f.check,
    }), unavailable);
    assert.equal(calls, 2);
    assert.equal(f.reads(), 2);
    assert.deepEqual(JSON.parse(f.bytes()), changed);
  });
}

test('a prepared capability checks its original reader and exact request again without retaining preparation authority', testOptions, async t => {
  const f = await fixture(t);
  let preparing = true, forgedReads = 0;
  const options = {
    request: f.request, readCheckpoint: f.read, credential: f.credential, assertCurrent: f.check,
    assertPreparationCurrent() { if (!preparing) throw new Error('TEST preparation unavailable'); },
  };
  const prepared = await prepareOpenCodeV2EmbeddedCheckpoint(options);
  preparing = false;
  options.readCheckpoint = async () => { forgedReads++; return nativeCheckpoint; };
  prepared.assertMatches(f.request, f.account);
  const reads = f.reads();
  await assert.rejects(prepared.readCheckpoint('cp1-' + '0'.repeat(64), f.request), unavailable);
  await assert.rejects(prepared.readCheckpoint(f.request.checkpointRef!, { ...f.request, generation: 3 }), unavailable);
  assert.equal(f.reads(), reads);
  const original = JSON.parse(f.bytes()) as { checkpoint: typeof nativeCheckpoint };
  f.write({ ...original, checkpoint: { ...nativeCheckpoint, nativeSessionId: 'ses_TESTreplacement' } });
  const before = f.bytes();
  await assert.rejects(prepared.readCheckpoint(f.request.checkpointRef!, f.request), unavailable);
  assert.equal(f.reads(), reads + 1);
  assert.equal(forgedReads, 0);
  assert.equal(f.bytes(), before);
});

test('preparation cancellation at an awaited original read cannot issue a checkpoint capability', testOptions, async t => {
  const f = await fixture(t);
  let preparing = true, release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const ready = new Promise<void>(resolve => { entered = resolve; });
  const pending = prepareOpenCodeV2EmbeddedCheckpoint({
    request: f.request, credential: f.credential, assertCurrent: f.check,
    assertPreparationCurrent() { if (!preparing) throw new Error('TEST preparation unavailable'); },
    readCheckpoint: async (ref, input) => { entered(); await gate; return f.read(ref, input); },
  });
  void pending.catch(() => {});
  try {
    await ready;
    preparing = false;
    release();
    await assert.rejects(pending, /preparation unavailable/);
    assert.equal(f.reads(), 1);
  } finally { release(); await pending.catch(() => {}); }
});

test('strict ordinary wrapper inspection refuses accessor and proxy material without invoking it', testOptions, async t => {
  const f = await fixture(t), original = JSON.parse(f.bytes());
  let getters = 0, proxyReads = 0;
  const getter = Object.defineProperty({ ...original }, 'credential', {
    enumerable: true, get() { getters++; return original.credential; },
  });
  const nested = Object.defineProperty({ ...original.credential }, 'fingerprintKdf', {
    enumerable: true, get() { getters++; return descriptor; },
  });
  const kdf = Object.defineProperty({ ...descriptor }, 'salt', {
    enumerable: true, get() { getters++; return descriptor.salt; },
  });
  const proxy = new Proxy(original, { get() { proxyReads++; return undefined; } });
  for (const value of [getter, { ...original, credential: nested },
    { ...original, credential: { ...original.credential, fingerprintKdf: kdf } },
    { ...original, extra: true }, { ...original, version: 2 }, proxy]) {
    assert.throws(() => readOpenCodeV2EmbeddedCheckpoint(value), unavailable);
  }
  assert.equal(getters, 0);
  assert.equal(proxyReads, 0);
});

async function selectedFileFixture(t: TestContext) {
  const f = await fixture(t);
  const file = join(f.root, 'TEST-manual.key');
  writeFileSync(file, 'TEST-retained-file-key', { mode: 0o600 });
  writeFileSync(join(f.profile.cwd, 'opencode.json'), JSON.stringify({
    provider: { [providerId]: { options: { apiKey: '{file:' + file + '}' },
      models: { [modelId]: { name: 'TEST model' } } } },
  }), { mode: 0o600 });
  f.profile.embedded!.configurationSource = captureOpenCodeConfigurationSource(f.profile).reference;
  const current = () => { try { f.check(); return true; } catch { return false; } };
  const { account } = await prepareOpenCodeTestAccount(f.profile, { providerId, modelId }, current);
  const source = account.configuration?.selectedFile;
  assert.ok(source);
  const identity = (path: string) => {
    const stat = lstatSync(path);
    return { dev: stat.dev, ino: stat.ino };
  };
  // Historical fixture formula, independent of the new restore-only source builder.
  const data = f.profile.environment.XDG_DATA_HOME!, home = f.profile.environment.HOME!;
  const authDigest = managementDigest({
    accountBinding: f.profile.accountBinding, providerId,
    namespace: [[data, identity(data)], [home, identity(home)]],
    directories: [identity(join(data, 'opencode'))],
    value: { type: 'api', key: 'TEST-original-key' },
  });
  const oldSource = DeferredOpenCodeV2FileKey.capture({
    ...source.descriptor, authDigest,
    origin: { ...source.descriptor.origin, value: source.descriptor.rawKey },
    environment: f.profile.environment, isCurrent: source.isCurrent,
  });
  return { ...f, account, source, oldSource, file, current };
}

async function issueFile(source: DeferredOpenCodeV2FileKey, check: () => void,
  legacy = false) {
  const policy = legacy ? { kind: 'legacy' as const } : {
    kind: 'protected' as const,
    key: { version: 1 as const, salt: '22'.repeat(16) },
    files: { version: 1 as const, salt: '33'.repeat(16) },
  };
  const material = createOpenCodeV2FileMaterialization(source.descriptor, check, policy);
  const value = selectedFilePaths(source.descriptor).map(path => material.readFileString(path).trim()).join('');
  material.materializedKey(value);
  const issuer = { nonce: '4'.repeat(64), pid: process.pid, integrationId: providerId,
    reference: openCodeV2SelectedSourceReference(source.descriptor, '4'.repeat(64), providerId,
      legacy ? 'restore' : 'fresh') };
  const request = { method: legacy ? 'GET' as const : 'POST' as const, deadline: Date.now() + 10000 };
  const password = Buffer.alloc(32, 7).toString('base64url');
  await material.prepareIssue(value, issuer, request, password);
  const wire = material.issue(value, issuer);
  const observed = JSON.parse(Buffer.from(wire, 'base64url').toString('utf8')) as { scopeDigest: string };
  const proof = AcceptedOpenCodeV2FileKey.accept(source, wire, issuer, () => { check(); return true; }, {
    policy, password, request: { ...request, ...(legacy ? { originalScopeDigest: observed.scopeDigest } : {}) },
  });
  return { proof, wire, issuer, password, request, policy, scopeDigest: observed.scopeDigest };
}

test('the exact plain legacy selected-file checkpoint retains its GET-only source and original native scope', testOptions, async t => {
  const f = await selectedFileFixture(t);
  f.write(nativeCheckpoint);
  const before = f.bytes();
  forbidCrypto(t);
  const prepared = await prepareOpenCodeV2EmbeddedCheckpoint({
    request: f.request, readCheckpoint: f.read, source: f.source, assertCurrent: f.check,
  });
  prepared.assertMatches(f.request, f.account);
  assert.deepEqual(prepared.fileKeyOriginal, { kind: 'legacy-checkpoint' });
  const source = prepared.selectedFile;
  assert.ok(source);
  assert.equal(DeferredOpenCodeV2FileKey.isLegacyRestore(source), true);
  assert.deepEqual(source.descriptor, f.oldSource.descriptor);
  assert.notEqual(source.descriptor.authDigest, f.source.descriptor.authDigest);
  assert.throws(() => originalOpenCodeV2FilePolicy(source, 'fresh'));
  assert.throws(() => originalOpenCodeV2FilePolicy(source, 'catalog'));
  assert.deepEqual(originalOpenCodeV2FilePolicy(source, 'restore', prepared.fileKeyOriginal), { kind: 'legacy' });
  const observed = await issueFile(source, f.check, true);
  const binding = await PreparedOpenCodeV2MemberBinding.prepare({ ...bindingOptions(f), checkpoint: prepared });
  assert.throws(() => AcceptedOpenCodeV2FileKey.accept(source, observed.wire, observed.issuer, f.current, {
    policy: observed.policy, password: observed.password,
    request: { ...observed.request, originalScopeDigest: 'f'.repeat(64) },
  }));
  assert.throws(() => AcceptedOpenCodeV2FileKey.accept(source, observed.wire, observed.issuer, f.current, {
    policy: observed.policy, password: observed.password,
    request: { ...observed.request, method: 'POST', originalScopeDigest: observed.scopeDigest },
  }));
  const result = captureOpenCodeV2EmbeddedCheckpoint({
    result: { ok: true, value: nativeCheckpoint }, source, proof: observed.proof,
    binding,
    nativeSessionId: nativeCheckpoint.nativeSessionId, scopeDigest: observed.scopeDigest,
  });
  assert.deepEqual(result, { ok: true, value: nativeCheckpoint });
  assert.deepEqual(await prepared.readCheckpoint(f.request.checkpointRef!, f.request), nativeCheckpoint);
  assert.equal(f.bytes(), before);
});

for (const version of [1, 2] as const) {
  test('selected-file checkpoint version ' + version + ' verifies only its original auth identity recipe', testOptions, async t => {
    const f = await selectedFileFixture(t);
    const originalSource = version === 1 ? f.oldSource : f.source;
    const { proof } = await issueFile(originalSource, f.check);
    const original = { kind: 'opencode-v2-file-checkpoint', version, checkpoint: nativeCheckpoint,
      nativeFileKeyWitness: proof.encoded };
    f.write(original);
    const before = f.bytes();
    const prepared = await prepareOpenCodeV2EmbeddedCheckpoint({
      request: f.request, readCheckpoint: f.read, source: f.source, assertCurrent: f.check,
    });
    prepared.assertMatches(f.request, f.account);
    assert.ok(prepared.selectedFile);
    assert.ok(prepared.fileKeyOriginal instanceof AcceptedOpenCodeV2FileKey);
    assert.deepEqual(prepared.selectedFile.descriptor, originalSource.descriptor);
    assert.equal(DeferredOpenCodeV2FileKey.isLegacyRestore(prepared.selectedFile), version === 1);
    const binding = await PreparedOpenCodeV2MemberBinding.prepare({ ...bindingOptions(f), checkpoint: prepared });
    assert.deepEqual(captureOpenCodeV2EmbeddedCheckpoint({
      result: { ok: true, value: nativeCheckpoint }, source: prepared.selectedFile,
      binding,
      proof: prepared.fileKeyOriginal, nativeSessionId: nativeCheckpoint.nativeSessionId, scopeDigest: proof.scopeDigest,
    }), { ok: true, value: original });
    assert.equal(f.bytes(), before);
    f.write({ ...original, version: version === 1 ? 2 : 1 });
    await assert.rejects(prepareOpenCodeV2EmbeddedCheckpoint({
      request: f.request, readCheckpoint: f.read, source: f.source, assertCurrent: f.check,
    }), error => error instanceof Error && error.message === 'OpenCode V2 selected file source unavailable');
    await assert.rejects(prepared.readCheckpoint(f.request.checkpointRef!, f.request), /unavailable/);
  });
}

for (const version of [1, 2] as const) {
  test('the original file checkpoint version ' + version + ' completes the same prepared account before native work', testOptions, async t => {
    const f = await selectedFileFixture(t);
    const issued = await issueFile(version === 1 ? f.oldSource : f.source, f.check);
    const original = { kind: 'opencode-v2-file-checkpoint', version, checkpoint: nativeCheckpoint,
      nativeFileKeyWitness: issued.proof.encoded };
    f.write(original);
    const before = f.bytes();
    const checkpoint = await prepareOpenCodeV2EmbeddedCheckpoint({
      request: f.request, readCheckpoint: f.read, source: f.source, assertCurrent: f.check,
    });
    const proof = checkpoint.fileKeyOriginal;
    assert.ok(proof instanceof AcceptedOpenCodeV2FileKey);
    assert.notEqual(proof, issued.proof, 'only the exact retained proof belongs to this checkpoint');
    if (version === 1) await assert.rejects(f.account.withFileKey(f.profile, proof, f.check),
      error => error instanceof ManagementCommandError && error.code === 'held');
    await assert.rejects(f.account.withFileKey(f.profile, issued.proof, f.check, checkpoint), unavailable);
    const forged = Object.create(Object.getPrototypeOf(checkpoint)) as PreparedOpenCodeV2EmbeddedCheckpoint;
    await assert.rejects(f.account.withFileKey(f.profile, proof, f.check, forged),
      error => error instanceof ManagementCommandError && error.code === 'held');
    const reads = f.reads();
    const account = await f.account.withFileKey(f.profile, proof, f.check, checkpoint);
    assert.equal(f.reads(), reads + 2, 'the complete opaque original is read before and after the account KDF');
    assert.equal(account.configuration, f.account.configuration);
    assert.equal(account.configuration?.selectedFile, f.source);
    assert.equal(account.authCredential, f.account.authCredential);
    assert.equal(account.credential, undefined);
    assert.equal(account.nativeCredentialScopeDigest, proof.scopeDigest);
    const expected = await deriveSecretFingerprint({
      domain: 'agent-teams/opencode-account/v2', binding: f.profile.accountBinding,
      key: proof.scopeDigest, configuredKey: f.source.descriptor.rawKey,
    }, { ...account.fingerprintKdf });
    assert.equal(account.digest, expected.fingerprint);
    checkpoint.assertMatches(f.request, account);
    assert.equal(f.bytes(), before);
    assert.doesNotThrow(() => account.assertIdentity());
    account.configuration!.bindRunningSession();
    writeFileSync(join(f.profile.cwd, 'opencode.json'), '{}', { mode: 0o600 });
    assert.equal(account.isCurrent(), false);
    assert.equal(account.runtimeCurrent(), true, 'the same bound configuration survives a later Save');
    f.revoke();
    assert.equal(account.runtimeCurrent(), false);
  });
}

test('a replaced file checkpoint is refused before any account KDF starts', testOptions, async t => {
  const f = await selectedFileFixture(t), issued = await issueFile(f.oldSource, f.check);
  f.write({ kind: 'opencode-v2-file-checkpoint', version: 1, checkpoint: nativeCheckpoint,
    nativeFileKeyWitness: issued.proof.encoded });
  const checkpoint = await prepareOpenCodeV2EmbeddedCheckpoint({
    request: f.request, readCheckpoint: f.read, source: f.source, assertCurrent: f.check,
  });
  const proof = checkpoint.fileKeyOriginal;
  assert.ok(proof instanceof AcceptedOpenCodeV2FileKey);
  f.write({ kind: 'opencode-v2-file-checkpoint', version: 1,
    checkpoint: { ...nativeCheckpoint, nativeSessionId: 'ses_TESTreplacement' },
    nativeFileKeyWitness: issued.proof.encoded });
  const before = f.bytes();
  forbidCrypto(t);
  await assert.rejects(f.account.withFileKey(f.profile, proof, f.check, checkpoint), unavailable);
  assert.equal(f.bytes(), before);
  assert.equal(f.account.digest, undefined);
});

for (const loss of ['checkpoint', 'owner', 'cancel'] as const) {
  test('file account preparation cannot issue after original ' + loss + ' loss during its KDF', testOptions, async t => {
    const f = await selectedFileFixture(t), issued = await issueFile(f.oldSource, f.check);
    const original = { kind: 'opencode-v2-file-checkpoint', version: 1, checkpoint: nativeCheckpoint,
      nativeFileKeyWitness: issued.proof.encoded };
    f.write(original);
    const checkpoint = await prepareOpenCodeV2EmbeddedCheckpoint({
      request: f.request, readCheckpoint: f.read, source: f.source, assertCurrent: f.check,
    });
    const proof = checkpoint.fileKeyOriginal;
    assert.ok(proof instanceof AcceptedOpenCodeV2FileKey);
    let entered!: () => void, callback: Parameters<typeof crypto.scrypt>[4] | undefined;
    let preparing = true, exposed = false, calls = 0;
    const buffers: Buffer[] = [];
    const ready = new Promise<void>(resolve => { entered = resolve; });
    const mock = t.mock.method(crypto, 'scrypt', (...[input, salt, length, options, next]: Parameters<typeof crypto.scrypt>) => {
      assert.ok(Buffer.isBuffer(input));
      assert.ok(Buffer.isBuffer(salt));
      assert.equal(length, 32);
      assert.deepEqual(options, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
      calls++;
      buffers.push(input, salt);
      callback = next;
      entered();
    });
    syncBuiltinESMExports();
    const finish = () => {
      const next = callback;
      callback = undefined;
      if (next) next(null, Buffer.alloc(32, 0x61));
    };
    const pending = f.account.withFileKey(f.profile, proof, () => {
      f.check();
      if (!preparing) throw new Error('TEST account preparation cancelled');
    }, checkpoint);
    const observed = pending.then(() => { exposed = true; });
    void observed.catch(() => {});
    try {
      await Promise.race([ready, observed.then(() => assert.fail('TEST KDF must await its actual callback'))]);
      assert.equal(calls, 1);
      if (loss === 'checkpoint') f.write({ ...original,
        checkpoint: { ...nativeCheckpoint, nativeSessionId: 'ses_TESTreplacement' } });
      else if (loss === 'owner') f.revoke();
      else preparing = false;
      const before = f.bytes();
      assert.equal(exposed, false);
      assert.ok(buffers[0]!.some(byte => byte !== 0));
      finish();
      await assert.rejects(pending, loss === 'checkpoint' ? unavailable
        : loss === 'owner' ? /TEST original owner unavailable/ : /TEST account preparation cancelled/);
      assert.equal(exposed, false);
      assert.equal(calls, 1);
      for (const buffer of buffers) assert.ok(buffer.every(byte => byte === 0));
      assert.equal(f.bytes(), before);
      assert.equal(f.account.digest, undefined);
    } finally {
      finish();
      await observed.catch(() => {});
      mock.mock.restore();
      syncBuiltinESMExports();
    }
  });
}
