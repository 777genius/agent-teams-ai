import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as turn } from 'node:timers/promises';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { OpenCodeV2CredentialScope, capturedOpenCodeV2KeysEqual, deriveCapturedOpenCodeV2Credential } from '../dist/adapters/providers/OpenCodeV2CredentialScope.js';
import { OpenCodeV2ManagementHost } from '../dist/adapters/providers/OpenCodeV2ManagementHost.js';
import { ProviderManagementCoordinator } from '../dist/composition/ProviderManagementCoordinator.js';
import { captureOpenCodeManagementCoordinates } from '../dist/composition/captureOpenCodeManagementCoordinates.js';
import { prepareOpenCodeProbeAccount } from '../dist/composition/openCodeProbeAccount.js';
import { CredentialCommandOwner } from '../dist/management/CredentialCommandOwner.js';
import { testLegacyOpenCodeAuthDigest, testOpenCodeAuthMaterial } from './fixtures/opencode-auth-material.ts';
import { canonicalManagementValue, managementDigest } from '../dist/management/identity.js';
import { openCodeManagementProfileSchema } from '../dist/management/profile.js';
import { secretFingerprintKdfSchema } from '../dist/management/secretFingerprint.js';
import type { OpenCodeV2KeyOperation } from '../dist/adapters/providers/OpenCodeV2ManagementHost.js';
import type { OpenCodeV2CredentialHistory } from '../dist/composition/OpenCodeV2CredentialHistory.js';
import type { StoredCredentialCommand } from '../dist/management/commandRecords.js';
import type { createOpenCodeV2OwnedSessionClient } from '@agent-teams/provider-implementations/opencode';

const work = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

async function bounded<T>(promise: Promise<T>, description: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('TEST timeout: ' + description)), 5000);
    })]);
  } finally { clearTimeout(timer); }
}

async function until(predicate: () => boolean): Promise<void> {
  const deadline = performance.now() + 5000;
  while (!predicate()) {
    assert.ok(performance.now() < deadline, 'TEST finite native/crypto barrier');
    await turn();
  }
}

function fixture(t: TestContext, existing?: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-v2-auth-witness-')));
  const profile = openCodeManagementProfileSchema.parse({
    provider: 'opencode', nativeGeneration: 'v2', protocolRevision: '2.1.4',
    profileId: 'TEST-profile', configRevision: 'TEST-config', accountBinding: 'TEST-account',
    cwd: root, executable: { path: join(root, 'TEST-no-native-binary'), sha256: 'a'.repeat(64) },
    environment: Object.fromEntries(['HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME']
      .map(key => [key, root])), endpoint: 'http://127.0.0.1:19332', timeoutMs: 5000,
    nativeModel: { providerId: 'TEST-provider', modelId: 'TEST-model' },
    embedded: { version: '2.1.4', platform: process.platform, arch: process.arch,
      directory: join(root, 'engine'), manifestSha256: 'b'.repeat(64), externalDirectory: 'deny' },
  });
  mkdirSync(join(root, 'opencode'), { mode: 0o700 });
  const authPath = join(root, 'opencode/auth.json');
  writeFileSync(authPath, JSON.stringify(existing === undefined ? {} : {
    'TEST-provider': { type: 'api', key: existing },
  }), { mode: 0o600 });
  const store = new FileManagementCommandStore(root);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scope = () => new OpenCodeV2CredentialScope(profile, 'TEST-provider', () => true).capture();
  const command = { profileId: profile.profileId, configRevision: profile.configRevision,
    commandId: 'TEST-original', providerId: 'TEST-provider', kind: 'credential.set' as const, key: 'x' };
  const bytes = () => readFileSync(join(root, 'management-commands', managementDigest(command.commandId) + '.json'), 'utf8');
  return { root, profile, store, scope, command, authPath, bytes };
}

function nativeBoundary(t: TestContext) {
  const calls = { admitted: 0, reads: 0, connected: 0, catalog: 0, rollback: 0, closed: 0, checked: 0 };
  const native: OpenCodeV2KeyOperation & { assertCurrent(): void } = {
    integrationId: 'TEST-provider',
    async read() { calls.reads++; return { integrationId: 'TEST-provider', name: 'TEST-provider', plainKey: true, connections: [] }; },
    async connectKey(key) { calls.connected++; assert.equal(key, 'x'); return { integrationId: 'TEST-provider', credentialId: 'cred_TEST' }; },
    async rollbackOwnedKey() { calls.rollback++; },
    async readCatalog() { calls.catalog++; throw new Error('TEST controlled stop before model probe'); },
    assertCurrent() { calls.checked++; },
  };
  t.mock.method(OpenCodeV2ManagementHost.prototype, 'keyOperation', async <T>(
    providerId: string, operation: (original: OpenCodeV2KeyOperation) => Promise<T>
  ): Promise<T> => { assert.equal(providerId, 'TEST-provider'); calls.admitted++; return operation(native); });
  t.mock.method(OpenCodeV2ManagementHost.prototype, 'close', async () => { calls.closed++; return true; });
  return calls;
}

function controlledWitnesses(t: TestContext, raw = false) {
  const pending: { finished: boolean; finish(error?: Error): void }[] = [];
  t.mock.method(crypto, 'scrypt', (...[input, salt, length, options, callback]: Parameters<typeof crypto.scrypt>) => {
    assert.ok(Buffer.isBuffer(input) && Buffer.isBuffer(salt));
    assert.equal(length, 32); assert.deepEqual(options, work);
    const finish = (error?: Error) => callback(error ?? null,
      error ? Buffer.alloc(32) : crypto.scryptSync(input, salt, length, work));
    const material = JSON.parse(input.toString('utf8')) as { domain?: string; kind?: string };
    if (!(raw ? material.domain === 'agent-teams/opencode-ordinary-credential/v1'
      : material.kind === 'opencode-v2-auth-witness-v1')) { finish(); return; }
    const call = { finished: false, finish(error?: Error) {
      assert.equal(call.finished, false, 'one callback for the original derivation');
      call.finished = true; finish(error);
    } };
    pending.push(call);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  return {
    pending,
    async drain() {
      for (let count = 0; count < 12; count++) {
        for (const call of pending) if (!call.finished) call.finish();
        await turn();
      }
      assert.ok(pending.every(call => call.finished), 'no retained TEST crypto callback');
    },
  };
}

for (const existing of [undefined, 'x'] as const) {
  test('fresh auth witnesses protect short-key ' + (existing ? 'present' : 'absent') + ' before and published state', async t => {
    const f = fixture(t, existing), calls = nativeBoundary(t);
    const before = testOpenCodeAuthMaterial(f.profile, 'TEST-provider');
    const owner = new ProviderManagementCoordinator([f.profile], () => {}, f.root);
    try {
      const receipt = await bounded(owner.credentials.execute(f.command), 'original controlled Connect');
      assert.equal(receipt.phase, 'held', 'the TEST peer deliberately stops before probe');
      const saved = f.store.read(f.command.commandId);
      assert.ok(saved?.kind === 'credential.set' && saved.openCodeV2);
      const progress = saved.openCodeV2;
      assert.equal(progress.phase, 'key-published');
      const descriptor = secretFingerprintKdfSchema.parse(Reflect.get(progress, 'authWitnessKdf'));
      assert.equal(progress.authWitnessVersion, 2);
      const vector = (material: ReturnType<typeof testOpenCodeAuthMaterial>) => crypto.scryptSync(
        canonicalManagementValue({ domain: 'agent-teams/opencode-ordinary-credential/v1', material }),
        Buffer.from(descriptor.salt, 'hex'), 32, work).toString('hex');
      const after = testOpenCodeAuthMaterial(f.profile, 'TEST-provider');
      assert.equal(progress.beforeAuthDigest, vector(before));
      // Without an earlier key the unverifiable first key is removed again (no usable model).
      if (existing) assert.equal(progress.authDigest, vector(after));
      assert.notEqual(progress.beforeAuthDigest, managementDigest(before));
      assert.notEqual(progress.authDigest, managementDigest(after));
      assert.notDeepEqual(descriptor, saved.fingerprintKdf, 'command and auth witness have independent original salts');
      assert.equal(f.scope().readKey(), existing ? 'x' : undefined);
      if (!existing) assert.equal(receipt.reason, 'no-usable-model');
      assert.equal(calls.admitted, 1); assert.equal(calls.connected, 1); assert.equal(calls.catalog, 1);
      assert.equal(calls.rollback, 0); assert.ok(calls.checked >= 1, 'after-proof checks the original native deadline');
      const bytes = f.bytes(), publicValue = JSON.stringify(receipt);
      for (const forbidden of [managementDigest(before), managementDigest(after), '"key"', '"x"']) assert.equal(bytes.includes(forbidden), false, forbidden);
      for (const forbidden of ['authWitnessKdf', descriptor.salt, progress.beforeAuthDigest, progress.authDigest!])
        assert.equal(publicValue.includes(forbidden), false);
    } finally { await owner.close().catch(() => {}); }
  });
}

for (const mode of ['seal', 'before-failure', 'after-failure', 'before-receipt-drift', 'after-receipt-drift'] as const) {
  test('original raw auth preparation ' + mode + ' has no late native effect or invented rejection', async t => {
    const f = fixture(t), calls = nativeBoundary(t), cryptoControl = controlledWitnesses(t, true);
    const before = readFileSync(f.authPath, 'utf8');
    const owner = new ProviderManagementCoordinator([f.profile], () => {}, f.root);
    let finished = false;
    const run = owner.credentials.execute(f.command).finally(() => { finished = true; });
    void run.catch(() => {});
    let replaced: string | undefined;
    const replaceReceipt = async () => {
      const original = f.store.read(f.command.commandId);
      if (original) {
        assert.ok(original.kind === 'credential.set');
        f.store.write({ ...original, phase: 'held', resourceHeld: true });
      } else {
        // A real competing owner publishes its own command while the first raw proof is pending.
        const competing = new CredentialCommandOwner({ store: f.store, assertCurrent() {},
          select: () => owner.readinessTarget(f.profile),
          perform: async () => ({ ok: true, settled: true }) });
        const receipt = await competing.execute({ commandId: f.command.commandId,
          profileId: f.command.profileId, configRevision: f.command.configRevision,
          providerId: f.command.providerId, kind: 'credential.forget' });
        assert.equal(receipt.phase, 'completed');
      }
      replaced = f.bytes();
    };
    try {
      await until(() => cryptoControl.pending.length >= 1 || finished);
      assert.equal(cryptoControl.pending.length, 1, 'the original raw account proof is awaited before durable admission');
      assert.equal(f.store.read(f.command.commandId), undefined);
      assert.equal(calls.admitted, 0, 'no native allocation before before-proof completion');
      if (mode === 'seal') {
        owner.seal();
        cryptoControl.pending[0]!.finish();
      } else if (mode === 'before-failure') cryptoControl.pending[0]!.finish(new Error('TEST crypto failure'));
      else if (mode === 'before-receipt-drift') { await replaceReceipt(); cryptoControl.pending[0]!.finish(); }
      else {
        cryptoControl.pending[0]!.finish();
        await until(() => cryptoControl.pending.length >= 2 || finished);
        assert.equal(cryptoControl.pending.length, 2);
        assert.equal(calls.connected, 1); assert.equal(calls.catalog, 0);
        assert.equal(f.scope().readKey(), 'x', 'native connect and actual auth publication already succeeded');
        if (mode === 'after-receipt-drift') { await replaceReceipt(); cryptoControl.pending[1]!.finish(); }
        else cryptoControl.pending[1]!.finish(new Error('TEST after-publication crypto failure'));
      }
      if (mode.startsWith('after-')) {
        const receipt = await bounded(run, 'settle original publication');
        assert.equal(receipt.phase, 'held');
        const saved = f.store.read(f.command.commandId);
        assert.ok(saved?.kind === 'credential.set');
        assert.notEqual(saved.terminalRejection, true);
        assert.equal(saved.openCodeV2?.phase, 'key-connected');
        assert.equal(f.scope().readKey(), 'x', 'failed witness does not undo confirmed auth publication');
        assert.equal(calls.connected, 1);
      } else {
        await assert.rejects(bounded(run, 'refuse unclaimed original preparation'), {
          code: mode === 'seal' ? 'unavailable' : mode === 'before-failure' ? 'failed' : 'conflict',
        });
        if (mode === 'before-receipt-drift') {
          assert.equal(f.store.read(f.command.commandId)?.kind, 'credential.forget');
        } else assert.equal(f.store.read(f.command.commandId), undefined, 'failed preparation creates no credential claim');
        assert.equal(readFileSync(f.authPath, 'utf8'), before);
        assert.equal(calls.admitted, 0); assert.equal(calls.connected, 0);
      }
      assert.equal(calls.catalog, 0); assert.equal(calls.rollback, 0);
      if (replaced !== undefined) assert.equal(f.bytes(), replaced, 'late proof and catch never overwrite a changed original');
    } finally {
      await cryptoControl.drain(); await bounded(Promise.allSettled([run]), 'drain original run');
      await owner.close().catch(() => {});
    }
  });
}

type CatalogClient = Pick<ReturnType<typeof createOpenCodeV2OwnedSessionClient>,
  'identity' | 'builtinPluginsOnly' | 'savedPermissionsEmpty' | 'readMcp' | 'readDirectory' | 'dispose'>;

function catalogBoundary(t: TestContext, f: ReturnType<typeof fixture>, dispose: () => Promise<void> = async () => {}) {
  const calls: { directory: number; disposed: number; signal?: AbortSignal } = { directory: 0, disposed: 0 };
  const client: CatalogClient = {
    async identity() { return { pid: 1234, version: '2.1.4' }; },
    async builtinPluginsOnly() { return true; }, async savedPermissionsEmpty() { return true; },
    async readMcp() { return []; },
    async readDirectory() {
      calls.directory++;
      return { providers: ['TEST-provider', 'TEST-second'].map(id => ({ id, name: id, activation: 'enabled' as const })),
        models: [], integrations: ['TEST-provider', 'TEST-second'].map(id => ({ id, name: id, plainKey: true })), defaultModel: null };
    },
    async dispose() { calls.disposed++; await dispose(); },
  };
  // Replace only the existing native transport acquisition. Public catalog projection,
  // captured auth, Coordinator receipt selection and all post-await guards remain real.
  const prototype = OpenCodeV2ManagementHost.prototype;
  const original = Object.getOwnPropertyDescriptor(prototype, 'nativeClient');
  assert.ok(original && typeof original.value === 'function');
  t.after(() => { Object.defineProperty(prototype, 'nativeClient', original); });
  Object.defineProperty(prototype, 'nativeClient', { ...original, value: async (signal: AbortSignal, deadline: number) => {
    calls.signal = signal;
    return { client, ready: { pid: 1234 }, config: { endpoint: f.profile.endpoint,
      directory: f.profile.cwd, version: '2.1.4', signal, deadline,
      readPassword: () => 'TEST-finite-peer-password',
      fetchImpl: async () => { assert.fail('TEST catalog and deadline guards cannot issue credential requests'); },
    } };
  } });
  return calls;
}

function retainedSuccess(f: ReturnType<typeof fixture>, providerId: string, legacy: boolean): StoredCredentialCommand {
  const commandId = 'TEST-retained-' + providerId;
  const source = new OpenCodeV2CredentialScope(f.profile, providerId, () => true).capture();
  const descriptor = { version: 1 as const, salt: 'c'.repeat(32) };
  const historical = testLegacyOpenCodeAuthDigest(f.profile, providerId);
  const witness = legacy ? historical : crypto.scryptSync(JSON.stringify({ digest: historical,
    kind: 'opencode-v2-auth-witness-v1' }), Buffer.from(descriptor.salt, 'hex'), 32, work).toString('hex');
  const coordinates = captureOpenCodeManagementCoordinates(f.profile);
  const target = { profileId: f.profile.profileId, configRevision: f.profile.configRevision,
    resourceId: coordinates.resourceId, selectionDigest: managementDigest({ profile: f.profile, directories: coordinates.directories }) };
  const record: StoredCredentialCommand = {
    schemaVersion: 1, ...target, commandId, kind: 'credential.set', providerId,
    fingerprint: managementDigest({ ...f.command, commandId, providerId, key: source.readKey() }),
    phase: 'completed', resourceHeld: false, finishedAtMs: 1000,
    openCodeV2: { phase: 'probe-completed', integrationId: providerId,
      nativeNamespace: managementDigest({ profile: f.profile, commandId }),
      beforeAuthDigest: witness, authDigest: witness, ...(!legacy ? { authWitnessKdf: descriptor } : {}),
      credentialId: 'cred_TEST', verification: { commandId: 'TEST-probe-' + providerId,
        modelId: providerId + '/TEST-model', ok: true } },
  };
  f.store.write(record);
  return record;
}

function catalogFixture(t: TestContext) {
  const f = fixture(t);
  // Neither earlier provider is the configured provider: its independent global
  // configuration guard cannot accidentally stand in for the earlier proof guard.
  f.profile.nativeModel = { providerId: 'TEST-unconfigured-default', modelId: 'TEST-model' };
  writeFileSync(f.authPath, JSON.stringify({ 'TEST-provider': { type: 'api', key: 'x' },
    'TEST-second': { type: 'api', key: 'y' } }), { mode: 0o600 });
  const owner = new ProviderManagementCoordinator([f.profile], () => {}, f.root);
  const request = { profileId: f.profile.profileId, configRevision: f.profile.configRevision };
  return { ...f, owner, request };
}

for (const legacy of [true, false]) {
  test('public catalog ' + (legacy ? 'leaves direct weak originals disconnected' : 'matches historical scrypt originals') + ' without journal or auth writes', async t => {
    const f = catalogFixture(t), calls = catalogBoundary(t, f);
    const records = ['TEST-provider', 'TEST-second'].map(id => retainedSuccess(f, id, legacy));
    const auth = readFileSync(f.authPath, 'utf8');
    const journals = records.map(row => readFileSync(join(f.root, 'management-commands', managementDigest(row.commandId) + '.json'), 'utf8'));
    try {
      const result = await bounded(f.owner.catalog(f.request), 'read-only original catalog');
      assert.deepEqual(result.providers.map(row => [row.providerId, row.connected]), [['TEST-provider', !legacy], ['TEST-second', !legacy]]);
      assert.equal(calls.directory, 1); assert.equal(calls.disposed, 1);
      assert.equal(readFileSync(f.authPath, 'utf8'), auth);
      records.forEach((row, index) => assert.equal(readFileSync(join(f.root, 'management-commands', managementDigest(row.commandId) + '.json'), 'utf8'), journals[index]));
      const publicValue = JSON.stringify(result);
      for (const row of records) for (const privateValue of [row.openCodeV2!.authDigest!, 'authWitnessKdf', 'beforeAuthDigest', '"x"', '"y"'])
        assert.equal(publicValue.includes(privateValue), false);
    } finally { await f.owner.close(); }
  });
}

test('historical catalog evidence holds without its original read port instead of selecting a weak target', async t => {
  const f = catalogFixture(t), calls = catalogBoundary(t, f);
  const row = retainedSuccess(f, 'TEST-provider', false);
  const path = join(f.root, 'management-commands', managementDigest(row.commandId) + '.json');
  const original = readFileSync(path, 'utf8'), auth = readFileSync(f.authPath, 'utf8');
  const ports = Reflect.get(Reflect.get(f.owner, 'credentialHistory'), 'ports') as
    ConstructorParameters<typeof OpenCodeV2CredentialHistory>[0];
  const read = ports.captureRead, target = ports.target;
  assert.ok(typeof read === 'function', 'the actual Coordinator wires its checking-only original-read port');
  delete ports.captureRead;
  ports.target = (profile, saved) => {
    assert.equal(saved, undefined, 'missing read authority cannot fall back to legacy material selection');
    return target(profile, saved);
  };
  try {
    await assert.rejects(bounded(f.owner.catalog(f.request), 'hold missing original history observation'), { code: 'held' });
    assert.equal(calls.directory, 1); assert.equal(calls.disposed, 1);
    assert.equal(readFileSync(path, 'utf8'), original);
    assert.equal(readFileSync(f.authPath, 'utf8'), auth);
  } finally { ports.captureRead = read; ports.target = target; await f.owner.close(); }
});

for (const drift of ['none', 'earlier-receipt', 'earlier-auth', 'dispose-receipt', 'dispose-auth',
  'deadline-after-proof', 'deadline-after-dispose'] as const) {
  test('catalog historical scrypt proofs are sequential and recheck ' + drift + ' after the final await', async t => {
    const f = catalogFixture(t);
    const earlier = retainedSuccess(f, 'TEST-provider', false);
    retainedSuccess(f, 'TEST-second', false);
    const originalBytes = readFileSync(join(f.root, 'management-commands', managementDigest(earlier.commandId) + '.json'), 'utf8');
    let clock = Date.now();
    t.mock.method(Date, 'now', () => clock);
    let replacement: string | undefined;
    const mutate = () => {
      if (drift.endsWith('receipt')) {
        f.store.write({ ...earlier, finishedAtMs: 1001 });
        replacement = readFileSync(join(f.root, 'management-commands', managementDigest(earlier.commandId) + '.json'), 'utf8');
      } else writeFileSync(f.authPath, JSON.stringify({ 'TEST-provider': { type: 'api', key: 'z' },
        'TEST-second': { type: 'api', key: 'y' } }), { mode: 0o600 });
    };
    const calls = catalogBoundary(t, f, async () => {
      if (drift.startsWith('dispose-')) mutate();
      if (drift === 'deadline-after-dispose') clock += f.profile.timeoutMs + 1;
    });
    const second = new OpenCodeV2CredentialScope(f.profile, 'TEST-second', () => true).capture();
    const originalCapture = OpenCodeV2CredentialScope.prototype.capture,
      captures: ReturnType<typeof originalCapture>[] = [];
    const capturedSecond = () => captures.some(source => capturedOpenCodeV2KeysEqual(source, second));
    t.mock.method(OpenCodeV2CredentialScope.prototype, 'capture', function (this: OpenCodeV2CredentialScope) {
      const source = originalCapture.call(this);
      captures.push(source);
      return source;
    });
    const controlled = controlledWitnesses(t);
    let finished = false;
    const read = f.owner.catalog(f.request).finally(() => { finished = true; });
    void read.catch(() => {});
    try {
      await until(() => controlled.pending.length === 1 || finished);
      assert.equal(controlled.pending.length, 1, 'first provider starts exactly one witness');
      await turn(); assert.equal(capturedSecond(), false, 'second provider is not captured or queued before first proof settles');
      assert.equal(calls.disposed, 0);
      controlled.pending[0]!.finish();
      await until(() => controlled.pending.length === 2 || finished);
      assert.equal(controlled.pending.length, 2);
      assert.equal(capturedSecond(), true);
      if (drift.startsWith('earlier-')) mutate();
      if (drift === 'deadline-after-proof') clock += f.profile.timeoutMs + 1;
      assert.equal(calls.signal?.aborted, false, 'TEST uses the original clock deadline before its abort timer fires');
      controlled.pending[1]!.finish();
      if (drift === 'none') assert.deepEqual((await bounded(read, 'complete protected catalog')).providers.map(row => row.connected), [true, true]);
      else await assert.rejects(bounded(read, 'reject stale earlier catalog proof'), { code: 'held' });
      assert.equal(calls.disposed, 1);
      const bytes = readFileSync(join(f.root, 'management-commands', managementDigest(earlier.commandId) + '.json'), 'utf8');
      assert.equal(bytes, replacement ?? originalBytes, 'a read never rewrites original or changed receipts');
    } finally {
      await controlled.drain(); await bounded(Promise.allSettled([read]), 'drain catalog');
      await f.owner.close().catch(() => {});
    }
  });
}

test('native key operation rejects its expired original deadline after KDF before the abort timer fires', async t => {
  const f = fixture(t), calls = catalogBoundary(t, f);
  const owner = new ProviderManagementCoordinator([f.profile], () => {}, f.root);
  const target = await owner.prepareProfileTarget(f.profile, () => {});
  const account = await prepareOpenCodeProbeAccount({ profile: f.profile, input: f.profile.nativeModel!, target,
    configurationPurpose: 'catalog', isCurrent: () => true, assertOperationOriginal: () => {} });
  const controlled = controlledWitnesses(t, true);
  let clock = Date.now(); t.mock.method(Date, 'now', () => clock);
  const host = new OpenCodeV2ManagementHost(f.profile, () => true, undefined, {
    target, account, retainedCommandId: 'TEST-deadline' });
  let finished = false;
  const run = host.keyOperation('TEST-provider', async native => {
    await deriveCapturedOpenCodeV2Credential(f.scope(), { ...target.fingerprintKdf }, () => native.assertCurrent());
    native.assertCurrent();
    assert.fail('an expired original cannot continue to key publication');
  }).finally(() => { finished = true; });
  void run.catch(() => {});
  try {
    await until(() => controlled.pending.length === 1 || finished);
    assert.equal(controlled.pending.length, 1, 'actual native callback reached the finite derivation');
    clock += f.profile.timeoutMs + 1;
    assert.equal(calls.signal?.aborted, false);
    controlled.pending[0]!.finish();
    await assert.rejects(bounded(run, 'expired key operation'), { code: 'held' });
    assert.equal(calls.disposed, 1);
  } finally {
    await controlled.drain(); await bounded(Promise.allSettled([run]), 'drain expired key operation');
    await host.close();
    await owner.close();
  }
});
