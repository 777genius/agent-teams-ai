import assert from 'node:assert/strict';
import crypto, { createHash } from 'node:crypto';
import fs, { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, parse as parsePath, resolve, sep } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { captureOpenCodeConfigurationSource, OpenCodeConfigurationError, PreparedOpenCodeConfigurationSource } from '../dist/adapters/providers/OpenCodeConfigurationSource.js';
import { PreparedOpenCodeReadinessOrigin, protectRetainedReadinessOrigin } from '../dist/adapters/providers/PreparedOpenCodeReadinessOrigin.js';
import { captureOpenCodeReadinessOrigin } from '../dist/adapters/providers/OpenCodeReadinessOrigin.js';
import { OpenCodeV2CredentialScope, RetainedOpenCodeProbeOriginal } from '../dist/adapters/providers/OpenCodeV2CredentialScope.js';
import { AcceptedOpenCodeV2FileKey, createOpenCodeV2FileMaterialization, DeferredOpenCodeV2FileKey,
  openCodeV2NativeFileWitnessSchema, openCodeV2SelectedSourceReference, selectedFilePaths } from '../dist/adapters/providers/OpenCodeV2SelectedFileKey.js';
import { PreparedOpenCodeAccount } from '../dist/adapters/providers/PreparedOpenCodeAccount.js';
import { PreparedOpenCodeV2Credential } from '../dist/adapters/providers/PreparedOpenCodeV2Credential.js';
import { RetainedOpenCodeAccount } from '../dist/adapters/providers/RetainedOpenCodeAccount.js';
import { captureOpenCodeProbeAccountInspection, prepareOpenCodeProbeAccount,
  prepareRetainedOpenCodeProbeAccount } from '../dist/composition/openCodeProbeAccount.js';
import { ManagementCommandError, storedModelProbeSchema } from '../dist/management/commandRecords.js';
import type { LocalModelReadinessOrigin, ReadinessSourceReference } from '../dist/management/commandRecords.js';
import { managementDigest } from '../dist/management/identity.js';
import { PreparedManagementTarget } from '../dist/management/PreparedManagementTarget.js';
import { openCodeManagementProfileSchema } from '../dist/management/profile.js';

const providerId = 'TEST-provider', modelId = 'TEST-model';
const authKey = 'TEST-original-auth-key', configuredKey = 'TEST-selected-config-key';
const testOptions = { concurrency: false, timeout: 15_000 };
const held = (error: unknown) => error instanceof ManagementCommandError && error.code === 'held';
type Mode = 'v1' | 'ordinary' | 'configured' | 'matching' | 'managed' | 'manual';
const inode = (path: string) => { const value = lstatSync(path); return { dev: value.dev, ino: value.ino }; };

function fixture(t: TestContext, mode: Mode = 'ordinary', present = true) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-retained-opencode-account-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, 'home'), data = join(root, 'data'), cwd = join(root, 'workspace');
  const config = join(root, 'config'), cache = join(root, 'cache'), authDirectory = join(data, 'opencode');
  for (const path of [home, data, cwd, config, cache, authDirectory]) mkdirSync(path, { mode: 0o700 });
  const authPath = join(authDirectory, 'auth.json'), configPath = join(cwd, 'opencode.json');
  const writeAuth = (key: string | undefined) => writeFileSync(authPath,
    JSON.stringify(key === undefined ? {} : { [providerId]: { type: 'api', key } }), { mode: 0o600 });
  writeAuth(present ? authKey : undefined);
  let rawKey: string | undefined, managedPath: string | undefined, manualPath: string | undefined;
  if (mode === 'v1' || mode === 'configured') rawKey = configuredKey;
  if (mode === 'matching') rawKey = authKey;
  if (mode === 'managed') {
    const directory = join(home, '.config', 'opencode', 'agent-teams-credentials');
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    managedPath = join(directory, providerId + '-' +
      createHash('sha256').update(resolve(configPath)).digest('hex').slice(0, 16) + '.key');
    writeFileSync(managedPath, '\ufeff  ' + configuredKey + '\n', { mode: 0o600 });
    rawKey = '{file:' + managedPath + '}';
  }
  if (mode === 'manual') {
    manualPath = join(root, 'TEST-manual.key');
    writeFileSync(manualPath, 'TEST-manual-key', { mode: 0o600 });
    rawKey = '{file:' + manualPath + '}';
  }
  writeFileSync(configPath, JSON.stringify({ provider: { [providerId]: {
    npm: '@ai-sdk/openai-compatible', options: {
      baseURL: 'https://example.test/v1', ...(rawKey === undefined ? {} : { apiKey: rawKey }),
    }, models: { [modelId]: { name: 'TEST model' } },
  } } }), { mode: 0o600 });
  const profile = openCodeManagementProfileSchema.parse({
    provider: 'opencode', profileId: 'TEST-profile', configRevision: 'TEST-revision',
    accountBinding: 'TEST-account', cwd, executable: { path: process.execPath, sha256: 'a'.repeat(64) },
    environment: { HOME: home, XDG_DATA_HOME: data, XDG_CONFIG_HOME: config, XDG_CACHE_HOME: cache,
      ...(process.platform === 'win32' ? { USERPROFILE: home } : {}) },
    endpoint: 'http://127.0.0.1:12345', timeoutMs: 5000,
    ...(mode === 'v1' ? {} : {
      nativeGeneration: 'v2', protocolRevision: '2.1.4', nativeModel: { providerId, modelId },
      embedded: { version: '2.1.4', directory: root, manifestSha256: 'b'.repeat(64),
        platform: process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux',
        arch: process.arch === 'arm64' ? 'arm64' : 'x64', externalDirectory: 'deny' },
    }),
  });
  const source = captureOpenCodeConfigurationSource(profile);
  const store = new FileManagementCommandStore(root);
  const directories = [home, data, config, cache, cwd].map(path => [path, inode(path)]);
  const coordinates = { resourceId: managementDigest({ account: profile.accountBinding, home, data }), directories };
  let current = true;
  const check = () => { if (!current) throw new ManagementCommandError('held'); };
  const isCurrent = () => current;
  const bytes = () => readdirSync(join(root, 'management-commands')).sort().map(name =>
    [name, readFileSync(join(root, 'management-commands', name), 'utf8')]);

  // Exact historical fixture material from the published owner, not a new credential API.
  const historicalAuth = managementDigest({
    accountBinding: profile.accountBinding, providerId,
    namespace: [[data, inode(data)], [home, inode(home)]], directories: [inode(authDirectory)],
    value: present ? { type: 'api', key: authKey } : null,
  });
  const historicalKey = () => {
    if (mode === 'v1') return null;
    if (rawKey === undefined || mode === 'matching') return historicalAuth;
    const origin = source.selectedKeyOrigin(providerId);
    assert.ok(origin);
    const { value: _value, ...selectedOrigin } = origin;
    let file: string | undefined;
    if (managedPath) {
      const paths = [join(home, '.config'), join(home, '.config', 'opencode'),
        join(home, '.config', 'opencode', 'agent-teams-credentials')];
      const observed = paths.map(path => { const s = lstatSync(path, { bigint: true });
        return [path, s.dev.toString(), s.ino.toString(), s.mode.toString(), s.uid.toString()]; });
      const s = lstatSync(managedPath, { bigint: true });
      const identity = managementDigest({ directories: observed, path: managedPath,
        file: [s.dev, s.ino, s.mode, s.uid, s.nlink, s.size, s.mtimeNs, s.ctimeNs].map(String) });
      file = managementDigest({ identity, bytes: createHash('sha256').update(readFileSync(managedPath)).digest('hex') });
    }
    return managementDigest({ kind: 'selected-config-key-v1', auth: historicalAuth,
      configuration: source.digest, origin: selectedOrigin, ...(file ? { file } : {}), key: configuredKey });
  };
  const oldAccount = (fileScope?: string) => managementDigest({
    binding: profile.accountBinding, key: fileScope ?? historicalKey(),
    configuredKey: rawKey ?? null,
  });
  const seed = (options: {
    target?: PreparedManagementTarget; accountDigest?: string; file?: Readonly<{ encoded: string; scopeDigest: string }>;
    omitAccount?: boolean; origin?: LocalModelReadinessOrigin; commandId?: string;
  } = {}) => {
    const target = options.target?.target ?? { profileId: profile.profileId, configRevision: profile.configRevision,
      resourceId: coordinates.resourceId, selectionDigest: managementDigest({ profile, directories }) };
    const row = storedModelProbeSchema.parse({
      schemaVersion: 1, ...target, kind: 'model.probe', commandId: options.commandId ?? 'TEST-original-probe',
      providerId, modelId, fingerprint: 'c'.repeat(64), context: 'd'.repeat(64),
      phase: 'completed', ok: true, resourceHeld: false, expiresAt: Date.now() + 60_000,
      readinessScope: {
        schemaVersion: 1, kind: 'native', teamBindingDigest: 'e'.repeat(64),
        actionDigest: 'f'.repeat(64), selectionDigest: '1'.repeat(64),
        sourceRevision: 'TEST-source', rosterRevision: 'TEST-roster',
        mechanismDigest: '2'.repeat(64), workspace: cwd, cutoff: Date.now() + 60_000,
        destinationKeys: ['TEST-member'],
        ...(options.omitAccount ? {} : { accountDigest: options.accountDigest ?? oldAccount(options.file?.scopeDigest) }),
      },
      ...(options.origin ? {
        purpose: 'native-local-readiness-v1', localModelReadinessOrigin: options.origin,
        localModelReadinessPreparation: {
          originDigest: managementDigest(options.origin), ownerDigest: options.origin.ownerDigest,
          contextId: options.origin.contextId, commandId: options.origin.commandId,
          selectionDigest: options.origin.selectionDigest, anchorCommandId: 'TEST-original-probe',
          expiresAt: Date.now() + 60_000,
        },
        readiness: { context: 'd'.repeat(64), selectionDigest: target.selectionDigest,
          evidence: { schemaVersion: 1, ordinary: 'confirmed', coordination: 'not-applicable',
            decision: 'allow', reasons: [], routeDigest: '3'.repeat(64), configurationDigest: '4'.repeat(64),
            accountDigest: options.accountDigest ?? oldAccount(options.file?.scopeDigest),
            metadata: { provider: 'custom', tools: null, modelListed: null, contextTokens: null,
              parameterCount: null, configuredContextTokens: null, trainedContextTokens: null, contextSource: 'unknown' },
          } },
      } : {}),
      ...(options.file ? { nativeFileKeyWitness: options.file.encoded } : {}),
    });
    store.write(row);
    const read = () => {
      const value = store.read(row.commandId);
      if (value?.kind !== 'model.probe') throw new Error('TEST original probe unavailable');
      return value;
    };
    const original = read();
    const prepare = (extra: Partial<Parameters<typeof prepareRetainedOpenCodeProbeAccount>[0]> = {}) =>
      prepareRetainedOpenCodeProbeAccount({
        profile, input: original, original, readOriginal: read, isCurrent,
        assertOperationOriginal: check, ...(options.target ? { target: options.target } : {}), ...extra,
      });
    return { original, read, prepare };
  };
  const prepareTarget = async (selected = profile) => {
    const identity = new FileHostFingerprintIdentity(root,
      { ownerId: 'TEST-owner', profileId: 'TEST-host' }, check).createInitial(() => {});
    if (selected.embedded) {
      const configuration = await PreparedOpenCodeConfigurationSource.fresh(selected, identity.value.fingerprintKdf,
        isCurrent, () => { check(); identity.assertCurrent(); });
      selected.embedded.configurationSource = configuration.reference;
    }
    return PreparedManagementTarget.create(selected, coordinates, { ...identity.value.fingerprintKdf },
      () => { check(); identity.assertCurrent(); });
  };
  const issueFile = async () => {
    const origin = source.selectedKeyOrigin(providerId);
    assert.ok(origin && manualPath);
    const deferred = DeferredOpenCodeV2FileKey.capture({
      sourceDigest: source.digest,
      namespaceDigest: managementDigest({ accountBinding: profile.accountBinding, providerId, home, data }),
      authDigest: historicalAuth, origin, providerId, modelId, cwd,
      home: process.platform === 'win32' ? profile.environment.USERPROFILE! : home,
      environment: profile.environment, isCurrent: () => current && source.isCurrent(),
    });
    const policy = { kind: 'protected' as const,
      key: { version: 1 as const, salt: '11'.repeat(16) }, files: { version: 1 as const, salt: '22'.repeat(16) } };
    const material = createOpenCodeV2FileMaterialization(deferred.descriptor, check, policy);
    const key = selectedFilePaths(deferred.descriptor).map(path => material.readFileString(path).trim()).join('');
    material.materializedKey(key);
    const issuer = { nonce: '4'.repeat(64), pid: process.pid, integrationId: providerId,
      reference: openCodeV2SelectedSourceReference(deferred.descriptor, '4'.repeat(64), providerId, 'restore') };
    const request = { method: 'POST' as const, deadline: Date.now() + 10_000 };
    const password = Buffer.alloc(32, 7).toString('base64url');
    await material.prepareIssue(key, issuer, request, password);
    const wire = material.issue(key, issuer);
    const accepted = AcceptedOpenCodeV2FileKey.accept(deferred, wire, issuer, () => { check(); return true; }, {
      policy, password, request,
    });
    const protectedBody = JSON.parse(Buffer.from(accepted.encoded, 'base64url').toString('utf8'));
    // Saved historical TEST bytes remain decodable; no current weak issuer is used.
    const dependencies = protectedBody.dependencies.map((file: { path: string }) => ({ ...file,
      sha256: createHash('sha256').update(readFileSync(file.path)).digest('hex') }));
    const materializedKeyDigest = createHash('sha256').update(key).digest('hex'), descriptor = deferred.descriptor;
    const scopeDigest = managementDigest({ kind: 'native-selected-file-key-v1', descriptorDigest: descriptor.digest,
      materializedKeyDigest, dependencies });
    const encoded = Buffer.from(JSON.stringify({ schemaVersion: 1, descriptorDigest: descriptor.digest,
      sourceDigest: descriptor.sourceDigest, namespaceDigest: descriptor.namespaceDigest, authDigest: descriptor.authDigest,
      providerId, modelId, cwd, issuer, materializedKeyDigest, scopeDigest, dependencies })).toString('base64url');
    assert.equal(openCodeV2NativeFileWitnessSchema.safeParse(encoded).success, true);
    return { encoded, scopeDigest };
  };
  return { root, profile, source, store, authPath, configPath, managedPath, manualPath,
    check, isCurrent, writeAuth, bytes, seed, prepareTarget, issueFile,
    revoke: () => { current = false; } };
}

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

function readinessOrigin(f: ReturnType<typeof fixture>, approval: string): LocalModelReadinessOrigin {
  const home = f.profile.environment.HOME!, workspace = f.profile.cwd;
  return {
    schemaVersion: 1, kind: 'team', ownerDigest: '6'.repeat(64),
    contextId: 'TEST-original-context', commandId: 'TEST-original-preparation', selectionDigest: '7'.repeat(64),
    workspaces: [{ path: workspace,
      project: { selectedPath: f.configPath, invalid: false, providers: [],
        sources: ['opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc']
          .map(name => readinessReference(join(workspace, name), workspace)) },
      global: { selectedPath: join(home, '.config', 'opencode', 'opencode.json'), invalid: false, providers: [],
        sources: ['opencode.json', 'opencode.jsonc']
          .map(name => readinessReference(join(home, '.config', 'opencode', name), home)) },
    }],
    approval: { source: readinessReference(approval, f.root), approved: [] },
  };
}

function forbidCrypto(t: TestContext) {
  t.mock.method(crypto, 'scrypt', () => assert.fail('TEST readonly legacy inspection must not start a KDF'));
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
}

for (const mode of ['v1', 'ordinary', 'configured', 'matching', 'managed'] as const) {
  test('retired ' + mode + ' raw account proof refuses without a header, KDF or journal update', testOptions, async t => {
    const f = fixture(t, mode), original = f.seed(), before = f.bytes();
    if (mode === 'v1') writeFileSync(f.authPath, '{ TEST auth must not be read', { mode: 0o600 });
    let materialReads = 0;
    const open = fs.openSync;
    t.mock.method(fs, 'openSync', (...args: Parameters<typeof fs.openSync>) => {
      if ([f.authPath, f.configPath, f.managedPath].includes(String(args[0]))) materialReads++;
      return Reflect.apply(open, fs, args) as ReturnType<typeof fs.openSync>;
    });
    forbidCrypto(t);
    await assert.rejects(original.prepare(), held);
    assert.equal(materialReads, 0, 'retired account authority is refused before source material preparation');
    assert.equal(existsSync(join(f.root, '.host-fingerprint-identity.json')), false);
    assert.deepEqual(f.bytes(), before);
    assert.equal([...f.store.list()].length, 1);
    if (mode !== 'v1') assert.equal('digest' in new OpenCodeV2CredentialScope(f.profile, providerId, f.isCurrent).capture(), false);
    if (mode === 'v1') {
      const metadata = f.seed({ omitAccount: true }), metadataBytes = f.bytes();
      assert.deepEqual(await metadata.prepare(), { account: undefined });
      assert.deepEqual(f.bytes(), metadataBytes);
      assert.equal(existsSync(join(f.root, '.host-fingerprint-identity.json')), false);
    }
  });
}

for (const present of [false, true])
test('a retired account refuses while a new explicit protected operation keeps the same native store; present=' + present, testOptions, async t => {
  const f = fixture(t, 'ordinary', present), original = f.seed(), before = f.bytes(), auth = readFileSync(f.authPath);
  const mock = t.mock.method(crypto, 'scrypt', () => assert.fail('retired account cannot derive'));
  syncBuiltinESMExports();
  try {
    await assert.rejects(original.prepare(), held);
    assert.equal(mock.mock.callCount(), 0);
    assert.equal(existsSync(join(f.root, '.host-fingerprint-identity.json')), false);
    assert.deepEqual(f.bytes(), before);
  } finally { mock.mock.restore(); syncBuiltinESMExports(); }
  const target = await f.prepareTarget();
  const fresh = await prepareOpenCodeProbeAccount({ profile: f.profile, input: { providerId, modelId }, target,
    isCurrent: f.isCurrent, assertOperationOriginal: f.check });
  assert.ok(fresh.credential);
  assert.ok(fresh.digest);
  assert.equal(fresh.credential.present, present);
  const next = f.seed({ target, accountDigest: fresh.digest, commandId: 'TEST-explicit-new-probe' });
  const value = await next.prepare();
  assert.ok(value.account instanceof PreparedOpenCodeAccount);
  assert.equal(value.account.digest, fresh.digest);
  assert.deepEqual(original.read(), original.original, 'fresh admission never rewrites the old immutable command');
  assert.deepEqual(readFileSync(f.authPath), auth);
  await assert.rejects(original.prepare(), held);
  f.writeAuth('TEST-replaced-original-key');
  assert.throws(() => value.account!.assertCurrent(), held);
});

for (const omitAccount of [false, true]) {
  test('retired manual-file witness stays readable but cannot prepare an account; omitted account=' + omitAccount,
    testOptions, async t => {
      const f = fixture(t, 'manual'), file = await f.issueFile();
      const original = f.seed({ file, omitAccount }), before = f.bytes(), keyBytes = readFileSync(f.manualPath!);
      forbidCrypto(t);
      assert.equal(openCodeV2NativeFileWitnessSchema.safeParse(original.original.nativeFileKeyWitness).success, true);
      await assert.rejects(original.prepare(), (error: unknown) => held(error) || error instanceof Error && error.message === 'OpenCode V2 selected file source unavailable');
      assert.deepEqual(f.bytes(), before);
      assert.deepEqual(readFileSync(f.manualPath!), keyBytes);
      assert.equal(existsSync(join(f.root, '.host-fingerprint-identity.json')), false);
      writeFileSync(f.manualPath!, 'TEST-replaced-manual-key', { mode: 0o600 });
      await assert.rejects(original.prepare(), (error: unknown) => held(error) || error instanceof Error && error.message === 'OpenCode V2 selected file source unavailable');
      assert.deepEqual(f.bytes(), before);
    });
}

test('protected absence handoff compares the same native capture without returning a weak digest',
  testOptions, async t => {
    const f = fixture(t, 'ordinary', false), target = await f.prepareTarget();
    const fresh = await prepareOpenCodeProbeAccount({ profile: f.profile, input: { providerId, modelId }, target,
      isCurrent: f.isCurrent, assertOperationOriginal: f.check });
    assert.ok(fresh.digest);
    const original = f.seed({ target, accountDigest: fresh.digest }), value = await original.prepare();
    assert.ok(value.account instanceof PreparedOpenCodeAccount);
    const inspected = captureOpenCodeProbeAccountInspection(f.profile, original.original, f.isCurrent,
      original.original, undefined, undefined, value.fileKey, undefined, value.account);
    assert.ok(inspected);
    assert.equal(inspected.account.nativeCredentialScopeDigest, undefined);
    assert.equal(inspected.account.assertPreparedCredential, undefined);
    const credential = value.account.credential;
    assert.ok(credential);
    const before = f.bytes(), capture = new OpenCodeV2CredentialScope(f.profile, providerId, f.isCurrent).capture();
    credential.assertMatches(capture);
    assert.equal(PreparedOpenCodeV2Credential.is(undefined), false);
    assert.equal(PreparedOpenCodeV2Credential.is(Object.create(credential)), false);
    assert.throws(() => credential.assertMatches(Object.create(capture)), held);
    const other = new OpenCodeV2CredentialScope(f.profile, 'TEST-other-provider', f.isCurrent).capture();
    assert.throws(() => credential.assertMatches(other), held);
    assert.deepEqual(f.bytes(), before);
  });

test('a protected original reuses its exact descriptor and compares the retained account without journal writes',
  testOptions, async t => {
    for (const present of [true, false]) {
      const f = fixture(t, 'ordinary', present), target = await f.prepareTarget();
      const fresh = await prepareOpenCodeProbeAccount({
        profile: f.profile, input: { providerId, modelId }, target,
        isCurrent: f.isCurrent, assertOperationOriginal: f.check,
      });
      assert.ok(fresh.hasAccount(), 'an absent native key still has an original account identity');
      const original = f.seed({ target, accountDigest: fresh.digest }), before = f.bytes();
      const value = await original.prepare();
      assert.ok(value.account instanceof PreparedOpenCodeAccount);
      assert.equal(value.account.digest, fresh.digest);
      assert.deepEqual(value.account.fingerprintKdf, original.original.selectionFingerprintKdf);
      assert.deepEqual(f.bytes(), before);
      await assert.rejects(prepareRetainedOpenCodeProbeAccount({
        profile: f.profile, input: original.original, original: original.original,
        readOriginal: original.read, isCurrent: f.isCurrent, assertOperationOriginal: f.check,
      }), held);
      const missingTarget = {};
      Reflect.set(missingTarget, 'target', undefined);
      await assert.rejects(original.prepare(missingTarget), held);
      assert.deepEqual(f.bytes(), before);
      const unqualified = structuredClone(original.original);
      delete unqualified.readinessScope!.accountDigest;
      f.store.write(unqualified);
      const unqualifiedBytes = f.bytes();
      const cryptoMock = t.mock.method(crypto, 'scrypt', () => assert.fail('TEST absent original evidence cannot prepare another account'));
      syncBuiltinESMExports();
      try {
        await assert.rejects(original.prepare({ original: unqualified, input: unqualified }), held);
        assert.equal(cryptoMock.mock.callCount(), 0, 'missing original evidence refuses before any derivation');
        assert.deepEqual(f.bytes(), unqualifiedBytes);
      } finally {
        cryptoMock.mock.restore(); syncBuiltinESMExports(); f.store.write(original.original);
      }
      assert.deepEqual(f.bytes(), before);
    }
  });

test('markerless metadata without account evidence keeps its original zero-preparation path',
  testOptions, async t => {
    const f = fixture(t), original = f.seed({ omitAccount: true }), before = f.bytes();
    assert.equal(original.original.selectionFingerprintKdf, undefined);
    assert.equal(original.original.readiness, undefined);
    assert.equal(original.original.readinessScope?.accountDigest, undefined);
    assert.equal(original.original.nativeFileKeyWitness, undefined);
    forbidCrypto(t);
    assert.deepEqual(await original.prepare(), { account: undefined });
    assert.equal(existsSync(join(f.root, '.host-fingerprint-identity.json')), false);
    assert.deepEqual(f.bytes(), before);
  });

for (const mode of ['ordinary', 'manual'] as const) {
  test('protected ' + mode + ' original without account evidence is held before source preparation',
    testOptions, async t => {
      const f = fixture(t, mode), target = await f.prepareTarget();
      const original = f.seed({ target, omitAccount: true }), before = f.bytes();
      assert.ok(original.original.selectionFingerprintKdf);
      assert.equal(original.original.readiness, undefined);
      assert.equal(original.original.readinessScope?.accountDigest, undefined);
      assert.equal(original.original.nativeFileKeyWitness, undefined);
      const header = readFileSync(join(f.root, '.host-fingerprint-identity.json'));
      let sourceReads = 0, derivations = 0;
      const open = fs.openSync;
      t.mock.method(fs, 'openSync', (...args: Parameters<typeof fs.openSync>) => {
        if ([f.authPath, f.configPath, f.manualPath].includes(String(args[0]))) sourceReads++;
        return Reflect.apply(open, fs, args) as ReturnType<typeof fs.openSync>;
      });
      t.mock.method(crypto, 'scrypt', (...args: Parameters<typeof crypto.scrypt>) => {
        derivations++;
        args[4](new Error('TEST missing original evidence must refuse before crypto'), Buffer.alloc(32));
      });
      syncBuiltinESMExports();
      t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
      await assert.rejects(original.prepare(), held);
      assert.equal(sourceReads, 0);
      assert.equal(derivations, 0);
      assert.deepEqual(f.bytes(), before);
      assert.deepEqual(readFileSync(join(f.root, '.host-fingerprint-identity.json')), header);
    });
}

test('full original replacement remains sticky for the readonly account even after old journal bytes return',
  testOptions, async t => {
    const { f, original } = await historicalFixture(t, true), value = await original.prepare();
    assert.ok(value.account instanceof PreparedOpenCodeAccount);
    const replacement = { ...original.original, expiresAt: original.original.expiresAt + 1 };
    f.store.write(replacement);
    assert.throws(() => value.account!.assertCurrent(), held);
    f.store.write(original.original);
    assert.throws(() => value.account!.assertCurrent(), held);
    assert.throws(() => captureOpenCodeProbeAccountInspection(f.profile, original.original, f.isCurrent,
      original.original, undefined, undefined, value.fileKey, undefined, value.account), held);
    assert.deepEqual(original.read(), original.original);
  });

for (const loss of ['record', 'preparation'] as const) {
  test('protected original ' + loss + ' loss during KDF cannot issue a retained account', testOptions, async t => {
    const f = fixture(t), target = await f.prepareTarget();
    const fresh = await prepareOpenCodeProbeAccount({
      profile: f.profile, input: { providerId, modelId }, target,
      isCurrent: f.isCurrent, assertOperationOriginal: f.check,
    });
    assert.ok(fresh.hasAccount());
    const original = f.seed({ target, accountDigest: fresh.digest });
    const callbacks: Parameters<typeof crypto.scrypt>[4][] = [], buffers: Buffer[] = [];
    let preparing = true, calls = 0, issued = false;
    t.mock.method(crypto, 'scrypt', (...[input, salt, length, options, callback]: Parameters<typeof crypto.scrypt>) => {
      assert.ok(Buffer.isBuffer(input) && Buffer.isBuffer(salt));
      assert.equal(length, 32);
      assert.deepEqual(options, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
      calls++;
      if (calls > 1) { callback(new Error('TEST unexpected later KDF'), Buffer.alloc(32)); return; }
      buffers.push(input, salt); callbacks.push(callback);
    });
    syncBuiltinESMExports();
    const pending = original.prepare({ assertOperationOriginal() {
      f.check(); if (!preparing) throw new ManagementCommandError('held');
    } });
    void pending.then(() => { issued = true; }, () => {});
    try {
      assert.equal(calls, 1);
      if (loss === 'record') f.store.write({ ...original.original, expiresAt: original.original.expiresAt + 1 });
      else preparing = false;
      const before = f.bytes();
      assert.equal(issued, false);
      assert.ok(buffers[0]!.some(byte => byte !== 0));
      const callback = callbacks.shift();
      assert.ok(callback);
      callback(null, Buffer.alloc(32, 0x61));
      await assert.rejects(pending, held);
      assert.equal(issued, false);
      assert.equal(calls, 1);
      assert.deepEqual(f.bytes(), before);
      for (const buffer of buffers) assert.ok(buffer.every(byte => byte === 0));
    } finally {
      for (const callback of callbacks.splice(0)) callback(new Error('TEST cleanup'), Buffer.alloc(32));
      await pending.catch(() => {});
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });
}

for (const mode of ['ordinary', 'configured', 'matching', 'managed'] as const) {
  test('protected ' + mode + ' account refuses changed original raw material without rewriting its receipt',
    testOptions, async t => {
      const f = fixture(t, mode), target = await f.prepareTarget();
      const fresh = await prepareOpenCodeProbeAccount({ profile: f.profile, input: { providerId, modelId },
        target, isCurrent: f.isCurrent, assertOperationOriginal: f.check });
      assert.ok(fresh.digest, 'fresh protected account must expose its retained digest');
      const original = f.seed({ target, accountDigest: fresh.digest }), value = await original.prepare(), before = f.bytes();
      assert.ok(value.account instanceof PreparedOpenCodeAccount);
      if (mode === 'managed') {
        // The trimmed key is unchanged; the original byte identity still differs.
        writeFileSync(f.managedPath!, configuredKey + '\n', { mode: 0o600 });
      } else if (mode === 'configured') {
        const changed = JSON.parse(readFileSync(f.configPath, 'utf8')) as {
          provider: Record<string, { options: { apiKey: string } }>;
        };
        changed.provider[providerId]!.options.apiKey = 'TEST-replaced-selected-key';
        writeFileSync(f.configPath, JSON.stringify(changed), { mode: 0o600 });
      } else f.writeAuth('TEST-replaced-auth-key');
      assert.throws(() => value.account!.assertCurrent(), held);
      await assert.rejects(original.prepare(), mode === 'configured'
        ? (error: unknown) => error instanceof OpenCodeConfigurationError && error.reason === 'configuration-changed' : held);
      assert.deepEqual(f.bytes(), before);
      assert.equal(existsSync(join(f.root, '.host-fingerprint-identity.json')), true);
    });
}

for (const route of ['fresh', 'protected-original', 'legacy-original'] as const) {
  test(route + ' changed or retired policy refuses before any auth read or account proof', testOptions, async t => {
    const f = fixture(t), target = route === 'legacy-original' ? undefined : await f.prepareTarget();
    const approval = join(f.root, 'TEST-readiness-approval.json');
    writeFileSync(approval, JSON.stringify({ schemaVersion: 1, approvals: [] }), { mode: 0o600 });
    const legacyOrigin = readinessOrigin(f, approval);
    const origin = route === 'legacy-original' ? legacyOrigin : await protectRetainedReadinessOrigin(legacyOrigin, f.check);
    const preparedOrigin = route === 'legacy-original' ? undefined
      : await PreparedOpenCodeReadinessOrigin.prepare(origin, f.profile, providerId, f.isCurrent, f.check);
    if (route === 'legacy-original') {
      assert.throws(() => captureOpenCodeReadinessOrigin(origin, f.profile, providerId, f.isCurrent), held);
    } else {
      assert.ok(preparedOrigin);
      assert.equal(captureOpenCodeReadinessOrigin(origin, f.profile, providerId, f.isCurrent, preparedOrigin).isCurrent(), true);
    }
    const prepared = route === 'protected-original' ? await prepareOpenCodeProbeAccount({
      profile: f.profile, input: { providerId, modelId }, target: target!,
      isCurrent: f.isCurrent, assertOperationOriginal: f.check, capturedOrigin: origin,
    }) : undefined;
    if (prepared) assert.ok(prepared.hasAccount());
    const original = f.seed({ ...(prepared && target ? { target, accountDigest: prepared.digest } : {}), origin });
    const before = f.bytes();
    writeFileSync(approval, readFileSync(approval, 'utf8') + '\n', { mode: 0o600 });
    const changedSource = readFileSync(approval, 'utf8');
    let authReads = 0, derivations = 0;
    const open = fs.openSync, scrypt = crypto.scrypt;
    t.mock.method(fs, 'openSync', (...args: Parameters<typeof fs.openSync>) => {
      if (args[0] === f.authPath) authReads++;
      return Reflect.apply(open, fs, args) as ReturnType<typeof fs.openSync>;
    });
    t.mock.method(crypto, 'scrypt', (...args: Parameters<typeof crypto.scrypt>) => {
      derivations++;
      if (route !== 'legacy-original') return Reflect.apply(scrypt, crypto, args);
      args[4](new Error('TEST retired policy must refuse before crypto'), Buffer.alloc(32));
    });
    syncBuiltinESMExports();
    t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
    await assert.rejects(route === 'fresh' ? prepareOpenCodeProbeAccount({
      profile: f.profile, input: { providerId, modelId }, target: target!,
      isCurrent: f.isCurrent, assertOperationOriginal: f.check, capturedOrigin: origin,
    }) : original.prepare(), held);
    assert.equal(authReads, 0, 'policy refusal precedes the first native auth read and account proof');
    if (route === 'legacy-original') assert.equal(derivations, 0);
    else assert.ok(derivations > 0, 'protected policy compares actual material before refusing the changed approval');
    assert.deepEqual(f.bytes(), before);
    assert.equal(readFileSync(approval, 'utf8'), changedSource);
  });
}


async function historicalFixture(t: TestContext, protectedOriginal: boolean) {
  const f = fixture(t, 'ordinary', protectedOriginal);
  if (protectedOriginal) {
    const target = await f.prepareTarget();
    const account = await prepareOpenCodeProbeAccount({
      profile: f.profile, input: { providerId, modelId }, target,
      isCurrent: f.isCurrent, assertOperationOriginal: f.check,
    });
    assert.ok(account.hasAccount());
    return { f, original: f.seed({ target, accountDigest: account.digest }) };
  }
  return { f, original: f.seed() };
}

for (const protectedOriginal of [false, true]) {
  const format = protectedOriginal ? 'protected' : 'retired-markerless-metadata';
  test('historical ' + format + ' account permits one observed retirement but never fresh admission or rollback',
    testOptions, async t => {
      const { f, original } = await historicalFixture(t, protectedOriginal);
      const provenance = RetainedOpenCodeProbeOriginal.captureHistorical(
        f.profile, original.original, original.read, f.isCurrent);
      const strict = protectedOriginal ? undefined : RetainedOpenCodeProbeOriginal.capture(
        f.profile, original.original, original.read, f.isCurrent);
      if (!protectedOriginal) {
        await assert.rejects(original.prepare({ provenance }), held);
        const retired = { ...original.original, readinessRetired: true } satisfies typeof original.original;
        f.store.write(retired);
        assert.doesNotThrow(() => provenance.assertCurrent(original.read));
        assert.doesNotThrow(() => provenance.assertIdentity(f.profile, original.original));
        assert.throws(() => strict!.assertCurrent(), held);
        const alreadyRetired = RetainedOpenCodeProbeOriginal.captureHistorical(f.profile, retired, original.read, f.isCurrent);
        await assert.rejects(original.prepare({ original: retired, input: retired, provenance: alreadyRetired }), held);
        const before = f.bytes();
        f.store.write(original.original);
        try { assert.throws(() => provenance.assertCurrent(), held); assert.throws(() => alreadyRetired.assertCurrent(), held); }
        finally { f.store.write(retired); }
        assert.throws(() => provenance.assertCurrent(), held);
        assert.deepEqual(f.bytes(), before);
        assert.equal(existsSync(join(f.root, '.host-fingerprint-identity.json')), false);
        return;
      }
      const value = await original.prepare({ provenance });
      assert.ok(value.account);
      assert.equal(value.account instanceof PreparedOpenCodeAccount, protectedOriginal);
      assert.equal(value.account instanceof RetainedOpenCodeAccount, !protectedOriginal);
      const retired = { ...original.original, readinessRetired: true } satisfies typeof original.original;
      f.store.write(retired);
      assert.doesNotThrow(() => provenance.assertCurrent(original.read));
      assert.doesNotThrow(() => provenance.assertIdentity(f.profile, original.original),
        'a pure join to the immutable captured original is not a current-row rollback');
      assert.doesNotThrow(() => value.account!.assertCurrent());
      const inspected = captureOpenCodeProbeAccountInspection(f.profile, retired, f.isCurrent,
        retired, undefined, undefined, value.fileKey, undefined, value.account);
      assert.equal(inspected?.account.digest, original.original.readinessScope?.accountDigest);
      assert.equal(inspected?.account.isCurrent(), true);
      if (strict) assert.throws(() => strict.assertCurrent(), held);
      assert.throws(() => RetainedOpenCodeProbeOriginal.capture(f.profile, retired, original.read, f.isCurrent), held);
      await assert.rejects(original.prepare(), held);
      await assert.rejects(original.prepare({ original: retired, input: retired }), held);
      if (protectedOriginal) await assert.rejects(prepareRetainedOpenCodeProbeAccount({
        profile: f.profile, input: original.original, original: original.original,
        readOriginal: original.read, provenance, isCurrent: f.isCurrent, assertOperationOriginal: f.check,
      }), held);
      const alreadyRetired = RetainedOpenCodeProbeOriginal.captureHistorical(f.profile, retired, original.read, f.isCurrent);
      const recaptured = await original.prepare({ original: retired, input: retired, provenance: alreadyRetired });
      assert.equal(recaptured.account?.digest, value.account.digest);
      assert.doesNotThrow(() => alreadyRetired.assertCurrent());
      const beforeRollback = f.bytes();
      f.store.write(original.original);
      try {
        assert.throws(() => provenance.assertCurrent(), held);
        assert.throws(() => alreadyRetired.assertCurrent(), held);
      } finally { f.store.write(retired); }
      assert.throws(() => provenance.assertCurrent(), held);
      assert.throws(() => alreadyRetired.assertCurrent(), held);
      assert.throws(() => value.account!.assertCurrent(), held);
      assert.throws(() => recaptured.account!.assertCurrent(), held);
      assert.deepEqual(f.bytes(), beforeRollback);
      assert.equal([...f.store.list()].length, 1);
      assert.equal(existsSync(join(f.root, '.host-fingerprint-identity.json')), protectedOriginal);
    });

  for (const loss of ['authority', 'source', 'record', 'profile', 'account'] as const) {
    test('historical ' + format + ' complete account observation keeps ' + loss + ' loss after restoration',
      testOptions, async t => {
        const { f, original } = await historicalFixture(t, protectedOriginal);
        const retired = { ...original.original, readinessRetired: true } satisfies typeof original.original;
        f.store.write(retired);
        let authorized = true, readable = true;
        const read = () => {
          if (!readable) throw new ManagementCommandError('held');
          return original.read();
        };
        const current = () => authorized && f.isCurrent();
        const provenance = RetainedOpenCodeProbeOriginal.captureHistorical(f.profile, retired, read, current);
        const request = { original: retired, input: retired, readOriginal: read, provenance };
        const value = protectedOriginal ? await original.prepare(request) : undefined;
        if (!protectedOriginal) await assert.rejects(original.prepare(request), held);
        else assert.ok(value?.account);
        const observe = () => provenance.assertCurrent(() => {
          const saved = read();
          if (value) {
            const inspected = captureOpenCodeProbeAccountInspection(f.profile, saved, current,
              saved, undefined, undefined, value.fileKey, undefined, value.account);
            if (!inspected?.account.isCurrent()) throw new ManagementCommandError('held');
          }
          return saved;
        });
        assert.doesNotThrow(observe);
        const before = f.bytes(), binding = f.profile.accountBinding;
        if (loss === 'authority') authorized = false;
        else if (loss === 'source') readable = false;
        else if (loss === 'record') f.store.write({ ...retired, expiresAt: retired.expiresAt + 1 });
        else if (loss === 'profile') f.profile.accountBinding = 'TEST-replaced-binding';
        else f.writeAuth('TEST-replaced-auth-key');
        try { if (protectedOriginal || loss !== 'account') assert.throws(observe, held); else assert.doesNotThrow(observe); }
        finally {
          authorized = true; readable = true; f.profile.accountBinding = binding;
          if (loss === 'account') f.writeAuth(protectedOriginal ? authKey : undefined);
          if (loss === 'record') f.store.write(retired);
        }
        if (protectedOriginal || loss !== 'account') assert.throws(observe, held, 'restoration cannot revive a lost proof');
        else assert.doesNotThrow(observe, 'metadata observation does not compare native credential material');
        const replacement = RetainedOpenCodeProbeOriginal.captureHistorical(f.profile, retired, read, current);
        const next = { original: retired, input: retired, readOriginal: read, provenance: replacement };
        if (protectedOriginal) {
          const recaptured = await original.prepare(next);
          assert.ok(recaptured.account);
          assert.doesNotThrow(() => recaptured.account!.assertCurrent(),
            'the fixture source is restored; only the original lost proof must remain refused');
        } else await assert.rejects(original.prepare(next), held);
        assert.deepEqual(f.bytes(), before);
      });
  }
}

test('a historical protected proof cannot enter markerless key scope or account digest inspection',
  testOptions, async t => {
    const { f, original } = await historicalFixture(t, true);
    const provenance = RetainedOpenCodeProbeOriginal.captureHistorical(
      f.profile, original.original, original.read, f.isCurrent);
    assert.throws(() => provenance.assertScope(f.profile, providerId, modelId, f.profile.cwd), held);
    let materialReads = 0;
    const material = { get selection() { materialReads++; return { providerId, modelId }; },
      configuredKey: undefined, isCurrent: f.isCurrent };
    assert.throws(() => provenance.accountDigest(material), held);
    assert.equal(materialReads, 0, 'a protected original must refuse before reading legacy account material');
  });

test('historical retired file material preserves custody observation without issuing an account',
  testOptions, async t => {
    const f = fixture(t, 'manual'), file = await f.issueFile(), original = f.seed({ file });
    const provenance = RetainedOpenCodeProbeOriginal.captureHistorical(
      f.profile, original.original, original.read, f.isCurrent);
    forbidCrypto(t);
    const before = f.bytes();
    await assert.rejects(original.prepare({ provenance }), (error: unknown) => held(error) || error instanceof Error && error.message === 'OpenCode V2 selected file source unavailable');
    assert.doesNotThrow(() => provenance.assertCurrent(original.read));
    assert.deepEqual(f.bytes(), before);
    const retired = { ...original.original, readinessRetired: true } satisfies typeof original.original;
    f.store.write(retired);
    assert.doesNotThrow(() => provenance.assertCurrent(original.read));
    const alreadyRetired = RetainedOpenCodeProbeOriginal.captureHistorical(f.profile, retired, original.read, f.isCurrent);
    const retiredBytes = f.bytes();
    await assert.rejects(original.prepare({ original: retired, input: retired, provenance: alreadyRetired }),
      (error: unknown) => held(error) || error instanceof Error && error.message === 'OpenCode V2 selected file source unavailable');
    assert.doesNotThrow(() => alreadyRetired.assertCurrent());
    await assert.rejects(original.prepare(), held);
    assert.equal(openCodeV2NativeFileWitnessSchema.safeParse(original.read().nativeFileKeyWitness).success, true);
    assert.deepEqual(f.bytes(), retiredBytes);
    assert.equal(existsSync(join(f.root, '.host-fingerprint-identity.json')), false);
  });
