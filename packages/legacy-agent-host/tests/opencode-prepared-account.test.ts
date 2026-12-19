import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';

import { PreparedOpenCodeConfigurationSource } from '../dist/adapters/providers/OpenCodeConfigurationSource.js';
import { captureOpenCodeV2SessionCredential } from '../dist/adapters/providers/OpenCodeV2SessionCredential.js';
import { OpenCodeV2CredentialScope } from '../dist/adapters/providers/OpenCodeV2CredentialScope.js';
import { PreparedOpenCodeAccount } from '../dist/adapters/providers/PreparedOpenCodeAccount.js';
import type { CapturedOpenCodeAccount } from '../dist/adapters/providers/PreparedOpenCodeAccount.js';
import { createOpenCodeLocalModelReadiness } from '../dist/adapters/providers/OpenCodeLocalModelReadiness.js';
import { observeOpenCodeV1Account } from '../dist/composition/observeOpenCodeV1Account.js';
import { captureOpenCodeProbeAccount, prepareOpenCodeProbeAccount } from '../dist/composition/openCodeProbeAccount.js';
import { createProviderModelProbePorts, prepareOpenCodeModelProbeAdmission } from '../dist/composition/ProviderModelProbePreparation.js';
import { ManagementCommandError } from '../dist/management/commandRecords.js';
import { PreparedManagementTarget } from '../dist/management/PreparedManagementTarget.js';
import { openCodeManagementProfileSchema } from '../dist/management/profile.js';
import { deriveSecretFingerprint } from '../dist/management/secretFingerprint.js';
import type { ProviderModelProbePreparationPorts } from '../dist/composition/ProviderModelProbePreparation.js';
import type { SecretFingerprintKdf } from '../dist/management/secretFingerprint.js';

const providerId = 'TEST-provider', modelId = 'TEST-model';
const descriptor: SecretFingerprintKdf = { version: 1, salt: '11'.repeat(16) };
const testOptions = { concurrency: false, timeout: 15_000 };
const held = (error: unknown) => error instanceof ManagementCommandError && error.code === 'held';
const refuse = (): never => { throw new ManagementCommandError('held'); };

async function fixture(t: TestContext, v2 = false, key: string | undefined = 'TEST-configured-key') {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-prepared-opencode-account-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, 'home'), data = join(root, 'data'), cwd = join(root, 'workspace');
  const config = join(root, 'config'), cache = join(root, 'cache'), authDirectory = join(data, 'opencode');
  for (const path of [home, data, cwd, config, cache, authDirectory]) mkdirSync(path, { mode: 0o700 });
  const configPath = join(cwd, 'opencode.json'), authPath = join(authDirectory, 'auth.json');
  const writeConfig = (apiKey: string | undefined) => writeFileSync(configPath, JSON.stringify({
    provider: { [providerId]: { npm: '@ai-sdk/openai-compatible',
      options: { baseURL: 'https://example.test/v1', ...(apiKey === undefined ? {} : { apiKey }) },
      models: { [modelId]: { name: 'TEST model' } },
    } },
  }), { mode: 0o600 });
  writeConfig(key);
  writeFileSync(authPath, '{}', { mode: 0o600 });
  const profile = openCodeManagementProfileSchema.parse({
    provider: 'opencode', profileId: 'TEST-profile', configRevision: 'TEST-revision',
    accountBinding: 'TEST-account', cwd,
    executable: { path: process.execPath, sha256: 'a'.repeat(64) },
    environment: { HOME: home, XDG_DATA_HOME: data, XDG_CONFIG_HOME: config, XDG_CACHE_HOME: cache },
    endpoint: 'http://127.0.0.1:12345', timeoutMs: 5000, modelProbeTimeoutMs: 5000,
    ...(v2 ? { nativeGeneration: 'v2', protocolRevision: '2.1.4', nativeModel: { providerId, modelId },
      embedded: { version: '2.1.4', directory: root, manifestSha256: 'b'.repeat(64),
        platform: process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux',
        arch: process.arch === 'arm64' ? 'arm64' : 'x64', externalDirectory: 'deny' },
    } : {}),
  });
  let current = true;
  const directories = [home, data, cwd, config, cache].map(path => {
    const stat = lstatSync(path);
    return { path, dev: stat.dev, ino: stat.ino };
  });
  const assertLifetime = () => {
    if (!current) refuse();
    for (const original of directories) {
      const stat = lstatSync(original.path);
      if (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync(original.path) !== original.path ||
          stat.dev !== original.dev || stat.ino !== original.ino) refuse();
    }
  };
  const isCurrent = () => { try { assertLifetime(); return true; } catch { return false; } };
  if (profile.embedded) profile.embedded.configurationSource =
    (await PreparedOpenCodeConfigurationSource.fresh(profile, descriptor, isCurrent, assertLifetime)).reference;
  const target = () => PreparedManagementTarget.create(profile,
    { resourceId: 'c'.repeat(64), directories }, descriptor, assertLifetime);
  const input = { commandId: 'TEST-probe', profileId: profile.profileId,
    configRevision: profile.configRevision, providerId, modelId };
  return { root, profile, input, configPath, authPath, writeConfig, target, assertLifetime,
    isCurrent,
    revoke: () => { current = false; },
    bytes: () => ({ configuration: readFileSync(configPath, 'utf8'), auth: readFileSync(authPath, 'utf8') }) };
}

function deferredCrypto(t: TestContext) {
  const originalScrypt = crypto.scrypt;
  const originalWork: (() => Promise<void>)[] = [];
  const callbacks: Parameters<typeof crypto.scrypt>[4][] = [], buffers: Buffer[] = [];
  const work: Promise<unknown>[] = [];
  let calls = 0, enter!: () => void;
  const entered = new Promise<void>(resolve => { enter = resolve; });
  t.mock.method(crypto, 'scrypt', (...[input, salt, length, options, callback]: Parameters<typeof crypto.scrypt>) => {
    assert.ok(Buffer.isBuffer(input)); assert.ok(Buffer.isBuffer(salt));
    assert.equal(length, 32);
    assert.deepEqual(options, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
    calls++; buffers.push(input, salt); callbacks.push(callback);
    originalWork.push(() => new Promise<void>((resolve, reject) => {
      originalScrypt(input, salt, length, options, (error, derived) => {
        callback(error, derived);
        if (error) reject(error); else resolve();
      });
    }));
    enter();
  });
  syncBuiltinESMExports();
  const finish = () => {
    originalWork.shift();
    const callback = callbacks.shift();
    assert.ok(callback, 'TEST expected the actual pending crypto callback');
    callback(null, Buffer.alloc(32, 0x61));
  };
  t.after(async () => {
    let timer: NodeJS.Timeout | undefined;
    try {
      let drained = 0;
      while (callbacks.length) { assert.ok(++drained <= 8); finish(); }
      await Promise.race([Promise.allSettled(work), new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('TEST crypto cleanup did not settle')), 1000);
      })]);
    } finally { clearTimeout(timer); t.mock.restoreAll(); syncBuiltinESMExports(); }
  });
  return { entered, buffers, finish, calls: () => calls,
    nextEntry: () => new Promise<void>(resolve => { enter = resolve; }),
    finishOriginal() {
      const callback = callbacks.shift(), work = originalWork.shift();
      assert.ok(callback && work, 'TEST expected the actual pending original crypto invocation');
      return work();
    },
    track<T>(pending: Promise<T>): Promise<T> { work.push(pending); void pending.catch(() => {}); return pending; } };
}

test('V1 account identity derives the complete configured raw key under the original descriptor', testOptions, async t => {
  const f = await fixture(t), target = await f.target(), before = f.bytes();
  const account = await prepareOpenCodeProbeAccount({
    profile: f.profile, input: f.input, target, isCurrent: f.isCurrent, assertOperationOriginal: f.assertLifetime,
  });
  assert.ok(account.hasAccount());
  const expected = await deriveSecretFingerprint({ domain: 'agent-teams/opencode-account/v2',
    binding: f.profile.accountBinding, key: null, configuredKey: 'TEST-configured-key' }, descriptor);
  assert.equal(account.digest, expected.fingerprint);
  assert.deepEqual(account.fingerprintKdf, descriptor);
  assert.equal(captureOpenCodeProbeAccount(f.profile, f.input, f.isCurrent,
    undefined, undefined, undefined, account)?.digest, account.digest);
  assert.doesNotMatch(JSON.stringify(account), /TEST-configured-key/);
  assert.deepEqual(f.bytes(), before);
  assert.throws(() => captureOpenCodeProbeAccount(f.profile, f.input, f.isCurrent), held);
});

for (const generation of ['V1', 'V2'] as const)
test(generation + ' preparation groups nested synchronous account reads without sharing proof across operations', testOptions, async t => {
  const f = await fixture(t, generation === 'V2'), target = await f.target(), before = f.bytes();
  let depth = 0, authorityReads = 0, nestedReads = 0, brackets = 0, compositeReads = 0;
  const assertMatches = PreparedOpenCodeAccount.prototype.assertMatches;
  t.mock.method(PreparedOpenCodeAccount.prototype, 'assertMatches', function (
    this: PreparedOpenCodeAccount, ...args: Parameters<typeof assertMatches>
  ) {
    if (depth) compositeReads++;
    return assertMatches.apply(this, args);
  });
  const isCurrent = () => {
    if (depth) nestedReads++;
    else authorityReads++;
    return f.isCurrent();
  };
  const assertOriginal = () => {
    assert.equal(depth, 0, 'admission and asynchronous preparation remain outside the read bracket');
    f.assertLifetime();
  };
  const first = await prepareOpenCodeProbeAccount({
    profile: f.profile, input: f.input, target, isCurrent, assertOperationOriginal: assertOriginal,
  });
  const baseline = authorityReads;
  authorityReads = 0;
  const withAccountRead = <T>(read: () => T): T => {
    assert.equal(depth, 0);
    f.assertLifetime(); authorityReads++; brackets++; depth++;
    let result: T;
    try { result = read(); } finally { depth--; }
    f.assertLifetime(); authorityReads++;
    return result;
  };
  const account = await prepareOpenCodeProbeAccount({
    profile: f.profile, input: f.input, target, isCurrent, assertOperationOriginal: assertOriginal,
    withAccountRead,
  });
  assert.equal(account.digest, first.digest);
  assert.deepEqual(account.fingerprintKdf, first.fingerprintKdf);
  assert.ok(brackets > 0 && nestedReads > 0, 'the original nested checks still run');
  assert.equal(compositeReads, 1, 'the final identity comparison shares one enclosing observation');
  assert.ok(authorityReads < baseline, 'synchronous account reads share the owning bracket');
  // Each full owner check of a Runtime member costs a Team lock and physical profile reads on the
  // single Host thread (about 34 ms on Windows CI, where a V2 restore preparation ran ~1,400).
  if (generation === 'V2') assert.ok(authorityReads * 2 <= baseline, `${authorityReads} of ${baseline}`);
  assert.equal(depth, 0);
  assert.deepEqual(f.bytes(), before);
  f.writeConfig('TEST-next-key');
  assert.equal(account.isCurrent(), false, 'a new observation must read the changed source');
});

for (const generation of ['V1', 'V2'] as const)
test(generation + ' synchronous account read cannot publish after closing authority is revoked', testOptions, async t => {
  const f = await fixture(t, generation === 'V2'), target = await f.target();
  let entered = false;
  await assert.rejects(prepareOpenCodeProbeAccount({
    profile: f.profile, input: f.input, target, isCurrent: f.isCurrent,
    assertOperationOriginal: f.assertLifetime,
    withAccountRead<T>(read: () => T): T {
      f.assertLifetime();
      const result = read();
      entered = true;
      f.revoke();
      f.assertLifetime();
      return result;
    },
  }), held);
  assert.equal(entered, true);
});

test('V1 final composite account read cannot publish after its closing owner is revoked', testOptions, async t => {
  const f = await fixture(t), target = await f.target();
  let reading = false, completed = false;
  const assertMatches = PreparedOpenCodeAccount.prototype.assertMatches;
  t.mock.method(PreparedOpenCodeAccount.prototype, 'assertMatches', function (
    this: PreparedOpenCodeAccount, ...args: Parameters<typeof assertMatches>
  ) {
    assertMatches.apply(this, args);
    if (reading) completed = true;
  });
  await assert.rejects(prepareOpenCodeProbeAccount({
    profile: f.profile, input: f.input, target, isCurrent: f.isCurrent,
    assertOperationOriginal() {
      assert.equal(reading, false, 'preparation authority stays outside the read');
      f.assertLifetime();
    },
    withAccountRead<T>(read: () => T): T {
      assert.equal(reading, false, 'nested source checks do not reopen the enclosing bracket');
      f.assertLifetime();
      reading = true;
      let result: T;
      try { result = read(); } finally { reading = false; }
      if (completed) f.revoke();
      f.assertLifetime();
      return result;
    },
  }), held);
  assert.equal(completed, true, 'the actual final source comparison ran before refusal');
  assert.equal(reading, false);
});

test('V2 prepared configuration is the exact bound session capture while strict account freshness sees a later Save', testOptions, async t => {
  const f = await fixture(t, true), target = await f.target(), before = f.bytes();
  const account = await prepareOpenCodeProbeAccount({
    profile: f.profile, input: f.input, target, isCurrent: f.isCurrent, assertOperationOriginal: f.assertLifetime,
  });
  assert.ok(account.configuration?.key); assert.ok(account.credential); assert.ok(account.hasAccount());
  const configuration = account.configuration;
  const session = captureOpenCodeV2SessionCredential(f.profile, providerId, configuration.isCurrent,
    account.credential, configuration.key);
  assert.equal(session.isCurrent(), true);
  assert.equal(account.nativeCredentialScopeDigest, account.credential.digest);
  assert.deepEqual(f.bytes(), before);
  configuration.bindRunningSession();
  f.writeConfig('TEST-next-configured-key');
  assert.equal(account.configuration, configuration);
  assert.equal(account.isCurrent(), false);
  assert.equal(account.runtimeCurrent(), true);
  assert.equal(session.isCurrent(), true);
  assert.equal(account.credential.readKey(), 'TEST-configured-key');
  f.revoke();
  assert.equal(account.runtimeCurrent(), false);
  assert.equal(session.isCurrent(), false);
});

test('cold account verification requires both the supplied original descriptor and protected digest', testOptions, async t => {
  const f = await fixture(t), target = await f.target(), before = f.bytes();
  const first = await prepareOpenCodeProbeAccount({
    profile: f.profile, input: f.input, target, isCurrent: f.isCurrent, assertOperationOriginal: f.assertLifetime,
  });
  assert.ok(first.hasAccount());
  const original = { digest: first.digest, fingerprintKdf: { ...first.fingerprintKdf } };
  const second = await prepareOpenCodeProbeAccount({
    profile: f.profile, input: f.input, target: await f.target(), isCurrent: f.isCurrent,
    assertOperationOriginal: f.assertLifetime, originalAccount: original,
  });
  assert.equal(second.digest, first.digest);
  for (const invalid of [{ digest: first.digest }, { ...original, digest: 'f'.repeat(64) },
    { ...original, fingerprintKdf: { version: 1, salt: '22'.repeat(16) } }]) {
    await assert.rejects(prepareOpenCodeProbeAccount({
      profile: f.profile, input: f.input, target, isCurrent: f.isCurrent,
      assertOperationOriginal: f.assertLifetime, originalAccount: invalid,
    }), held);
  }
  assert.deepEqual(f.bytes(), before);
});

test('a deferred native file captures only its original auth proof before allocation', testOptions, async t => {
  const f = await fixture(t, true, '{file:TEST-manual-key}'), target = await f.target(), before = f.bytes();
  const boundary = deferredCrypto(t);
  const pending = boundary.track(prepareOpenCodeProbeAccount({
    profile: f.profile, input: f.input, target, isCurrent: f.isCurrent, assertOperationOriginal: f.assertLifetime,
  }));
  await boundary.entered;
  assert.equal(boundary.calls(), 1);
  assert.equal(JSON.parse(boundary.buffers[0]!.toString('utf8')).domain,
    'agent-teams/opencode-ordinary-credential/v1');
  const configurationEntered = boundary.nextEntry();
  boundary.finish();
  await configurationEntered;
  assert.equal(boundary.calls(), 2);
  assert.equal(JSON.parse(boundary.buffers[2]!.toString('utf8')).domain,
    'agent-teams/opencode-configuration-source/v2');
  await boundary.finishOriginal();
  const account = await pending;
  assert.ok(account.configuration?.selectedFile);
  assert.ok(account.authCredential);
  assert.equal(account.configuration.selectedFile.descriptor.authDigest, account.authCredential.digest);
  assert.equal(account.credential, undefined);
  assert.equal(account.hasAccount(), false);
  assert.equal(account.digest, undefined);
  assert.equal(boundary.calls(), 2, 'only the original auth and retained configuration derive; no unknown native file material is invented');
  assert.deepEqual(f.bytes(), before);
});

for (const change of ['configuration', 'profile', 'owner', 'cancel'] as const) {
  test('original ' + change + ' loss during account preparation cannot issue a proof', testOptions, async t => {
    const f = await fixture(t), target = await f.target(), boundary = deferredCrypto(t);
    let preparing = true, issued = false;
    const pending = boundary.track(prepareOpenCodeProbeAccount({
      profile: f.profile, input: f.input, target, isCurrent: f.isCurrent,
      assertOperationOriginal() { if (!preparing) refuse(); },
    }));
    void pending.then(() => { issued = true; }, () => {});
    await boundary.entered;
    if (change === 'configuration') f.writeConfig('TEST-replaced-key');
    else if (change === 'profile') f.profile.environment.TEST_CHANGED = 'TEST-new-profile-value';
    else if (change === 'owner') f.revoke();
    else preparing = false;
    assert.equal(issued, false);
    assert.ok(boundary.buffers[0]!.some(value => value !== 0));
    boundary.finish();
    await assert.rejects(pending, held);
    assert.equal(issued, false);
    assert.equal(boundary.calls(), 1);
    for (const buffer of boundary.buffers) assert.ok(buffer.every(value => value === 0));
  });
}

test('preclaim admission prepares once and its exact synchronous factory is single-use', testOptions, async t => {
  const f = await fixture(t), target = await f.target();
  let dispatches = 0, preparing = true;
  const ports: ProviderModelProbePreparationPorts = {
    processCustody: undefined, assertCurrent: f.assertLifetime,
    captureTargetCurrent: current => () => f.isCurrent() && current(),
    withHost: async () => { dispatches++; return false; },
    createHost: () => assert.fail('TEST admission cannot construct a limited native host'),
    retireHost: async () => true, beginReplacement() {}, publishHost() {}, endReplacement() {},
  };
  const admission = await prepareOpenCodeModelProbeAdmission(f.profile, f.input, target, ports,
    () => { if (!preparing) refuse(); });
  assert.equal(dispatches, 0);
  assert.ok(admission.account?.hasAccount());
  preparing = false;
  assert.throws(() => admission.prepare({ ...f.input, modelId: 'TEST-foreign-model' }, f.isCurrent), held);
  const native = admission.prepare(f.input, f.isCurrent);
  assert.equal(dispatches, 0);
  assert.throws(() => admission.prepare(f.input, f.isCurrent), held);
  assert.equal(await native.run(new AbortController().signal), false);
  assert.equal(dispatches, 1);
  assert.equal(await native.close(), true);
});

test('V1 Main admission groups only synchronous target reads and rechecks later configuration', testOptions, async t => {
  const f = await fixture(t), target = await f.target(), before = f.bytes();
  let reading = 0, observations = 0, preparing = true;
  const observe = PreparedManagementTarget.prototype.observeCurrent;
  t.mock.method(PreparedManagementTarget.prototype, 'observeCurrent', function(
    this: PreparedManagementTarget, ...[profile, read]: Parameters<typeof observe>
  ) {
    return observe.call(this, profile, () => {
      if (this !== target) return read();
      observations++; reading++;
      try { return read(); } finally { reading--; }
    });
  });
  const ports = createProviderModelProbePorts(f.profile, f.input, () => target, {
    processCustody: undefined,
    withHost: async () => assert.fail('TEST account preparation cannot dispatch native work'),
    createHost: () => assert.fail('TEST account preparation cannot construct a native host'),
    retireHost: async () => true, beginReplacement() {}, publishHost() {}, endReplacement() {},
  });
  const admission = await prepareOpenCodeModelProbeAdmission(f.profile, f.input, target, ports, () => {
    assert.equal(reading, 0, 'operation checks and asynchronous preparation stay outside the account read');
    if (!preparing) refuse();
    f.assertLifetime();
  });
  assert.ok(observations > 0, 'the actual Main consumer uses its existing nominal target observation');
  assert.equal(reading, 0);
  assert.deepEqual(f.bytes(), before);
  assert.ok(admission.account?.hasAccount());
  preparing = false;
  await Promise.resolve();
  assert.doesNotThrow(() => admission.account!.assertCurrent(), 'a retained account uses lifetime, not old preparation authority');
  f.writeConfig('TEST-next-key');
  assert.equal(admission.account.isCurrent(), false, 'the next operation physically sees the changed configuration');
});

for (const loss of ['authority', 'observation'] as const) {
  test('V1 Main admission refuses closing ' + loss + ' loss after a real account read', testOptions, async t => {
    const f = await fixture(t);
    let current = true, observed = false;
    const target = await PreparedManagementTarget.create(f.profile,
      { resourceId: 'c'.repeat(64), directories: { root: f.root } }, descriptor, () => {
        f.assertLifetime();
        if (!current) refuse();
      });
    const observe = PreparedManagementTarget.prototype.observeCurrent;
    t.mock.method(PreparedManagementTarget.prototype, 'observeCurrent', function(
      this: PreparedManagementTarget, ...[profile, read]: Parameters<typeof observe>
    ) {
      return observe.call(this, profile, () => {
        const value = read();
        if (this === target && !observed) {
          observed = true;
          if (loss === 'observation') return false;
          current = false;
        }
        return value;
      });
    });
    const ports = createProviderModelProbePorts(f.profile, f.input, () => target, {
      processCustody: undefined,
      withHost: async () => assert.fail('TEST refused admission cannot dispatch native work'),
      createHost: () => assert.fail('TEST refused admission cannot construct a native host'),
      retireHost: async () => true, beginReplacement() {}, publishHost() {}, endReplacement() {},
    });
    await assert.rejects(prepareOpenCodeModelProbeAdmission(
      f.profile, f.input, target, ports, f.assertLifetime
    ), held);
    assert.equal(observed, true, 'the real synchronous account read completed before refusal');
    current = true;
    if (loss === 'authority')
      assert.throws(() => target.assertCurrent(), held, 'the observed original loss stays sticky');
    else assert.doesNotThrow(() => target.assertCurrent(), 'a caller refusal does not poison the current target');
  });
}

test('V1 Main account observation distinguishes undefined and refuses a thenable before publication', testOptions, async t => {
  const f = await fixture(t), target = await f.target();
  const current = () => { try { target.assertMatches(f.profile); return true; } catch { return false; } };
  let reads = 0;
  assert.equal(observeOpenCodeV1Account(target, f.profile, current, () => { reads++; return undefined; }), undefined);
  assert.equal(reads, 1);
  assert.throws(() => observeOpenCodeV1Account(target, f.profile, current, () => ({
    then() { assert.fail('TEST account observation cannot await or assimilate a thenable'); },
  })), held);
  assert.doesNotThrow(() => target.assertCurrent(), 'the failed read restores observation depth');
  f.revoke();
  assert.throws(() => target.assertCurrent(), held, 'a later check still observes physical owner loss');
});

test('V1 Main account read preserves the original throw unless closing authority is lost', testOptions, async t => {
  const f = await fixture(t), target = await f.target();
  const current = () => { try { target.assertMatches(f.profile); return true; } catch { return false; } };
  const failure = new Error('TEST original account read failure');
  assert.throws(() => observeOpenCodeV1Account(target, f.profile, current, () => {
    throw failure;
  }), error => error === failure, 'a current closing owner preserves the exact original throw');
  assert.doesNotThrow(() => target.assertCurrent(), 'a thrown read restores the observation depth');
  assert.throws(() => observeOpenCodeV1Account(target, f.profile, current, () => {
    f.revoke();
    throw failure;
  }), error => error !== failure && held(error), 'closing authority loss takes priority over the original throw');
  assert.throws(() => target.assertCurrent(), held);
});

for (const loss of ['cancel', 'deadline'] as const) {
  test('clean native custody can close during evidence crypto after original ' + loss, testOptions, async t => {
    const f = await fixture(t), target = await f.target();
    const account = await prepareOpenCodeProbeAccount({
      profile: f.profile, input: f.input, target, isCurrent: f.isCurrent, assertOperationOriginal: f.assertLifetime,
    });
    let runs = 0, closes = 0;
    const probe = createOpenCodeLocalModelReadiness(f.profile, f.input, f.isCurrent, {
      ordinary: observe => ({
        timeoutMs: 5000,
        run: async () => { runs++; observe({ npm: '@ai-sdk/openai-compatible',
          options: { baseURL: 'https://example.test/v1', apiKey: 'TEST-configured-key' }, models: {} }); return true; },
        close: async () => { closes++; return true; },
      }),
      coordination: () => assert.fail('TEST configured credential cannot start coordination'),
      fetchImpl: async () => assert.fail('TEST configured credential cannot fetch metadata'),
    }, undefined, { target, account });
    const boundary = deferredCrypto(t), abort = new AbortController(), deadline = Date.now() + 5000;
    const pending = boundary.track(probe.run(abort.signal, deadline));
    await boundary.entered;
    assert.equal(runs, 1); assert.equal(closes, 1); assert.equal(probe.readiness?.(), undefined);
    if (loss === 'cancel') abort.abort();
    else t.mock.method(Date, 'now', () => deadline);
    assert.equal(await probe.close(deadline), true);
    assert.ok(boundary.buffers[0]!.some(value => value !== 0));
    boundary.finish();
    await assert.rejects(pending);
    assert.equal(probe.readiness?.(), undefined);
    assert.equal(runs, 1); assert.equal(closes, 1);
    for (const buffer of boundary.buffers) assert.ok(buffer.every(value => value === 0));
  });
}

test('unconfirmed native cleanup never enters evidence-only crypto or claims a clean release', testOptions, async t => {
  const f = await fixture(t), target = await f.target();
  const account = await prepareOpenCodeProbeAccount({
    profile: f.profile, input: f.input, target, isCurrent: f.isCurrent, assertOperationOriginal: f.assertLifetime,
  });
  let closes = 0;
  const probe = createOpenCodeLocalModelReadiness(f.profile, f.input, f.isCurrent, {
    ordinary: observe => ({
      timeoutMs: 5000,
      run: async () => { observe({ npm: '@ai-sdk/openai-compatible',
        options: { baseURL: 'https://example.test/v1', apiKey: 'TEST-configured-key' }, models: {} }); return true; },
      close: async () => { closes++; return false; },
    }),
    coordination: () => assert.fail('TEST no coordination after dirty cleanup'),
  }, undefined, { target, account });
  const boundary = deferredCrypto(t), deadline = Date.now() + 5000;
  await assert.rejects(probe.run(new AbortController().signal, deadline), held);
  assert.equal(boundary.calls(), 0);
  assert.equal(await probe.close(deadline), false);
  assert.equal(closes, 2);
  assert.equal(probe.readiness?.(), undefined);
});

for (const change of ['configuration', 'selection'] as const) {
  test('the exact pre-KDF normalized ' + change + ' cannot be replaced during preparation', testOptions, async t => {
    const f = await fixture(t, true), target = await f.target();
    const first = await prepareOpenCodeProbeAccount({
      profile: f.profile, input: f.input, target, isCurrent: f.isCurrent,
      assertOperationOriginal: f.assertLifetime,
    });
    const configuration = first.configuration, selection = { providerId, modelId };
    assert.ok(configuration?.key); assert.ok(first.credential); assert.ok(first.authCredential);
    const captured: CapturedOpenCodeAccount = {
      selection, configuration, configuredKey: 'TEST-configured-key', key: configuration.key,
      authKey: new OpenCodeV2CredentialScope(f.profile, providerId, f.isCurrent).capture(),
      isCurrent: () => f.isCurrent() && configuration.isCurrent(),
    };
    const boundary = deferredCrypto(t);
    const pending = boundary.track(PreparedOpenCodeAccount.fresh(f.profile, captured, target,
      { selected: first.credential, auth: first.authCredential }, f.assertLifetime));
    await boundary.entered;
    if (change === 'configuration') configuration.configuration!.settings = { TEST_changed: 'foreign' };
    else selection.modelId = 'TEST-foreign-model';
    boundary.finish();
    await assert.rejects(pending, held);
    assert.equal(boundary.calls(), 1);
    for (const buffer of boundary.buffers) assert.ok(buffer.every(value => value === 0));
  });
}
