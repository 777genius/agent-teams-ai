import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { ManagementFingerprintIdentity } from '../dist/composition/ManagementFingerprintIdentity.js';
import { ProviderManagementCoordinator } from '../dist/composition/ProviderManagementCoordinator.js';
import { storedCredentialCommandSchema } from '../dist/management/commandIdentity.js';
import { CredentialCommandOwner } from '../dist/management/CredentialCommandOwner.js';
import { managementDigest } from '../dist/management/identity.js';
import { deriveSecretFingerprint } from '../dist/management/secretFingerprint.js';
import type { StoredManagementCommand } from '../dist/management/commandRecords.js';
import type { ProviderManagementProfile } from '../dist/management/profile.js';
import type {
  CredentialCommand,
  CredentialCommandStore,
  CredentialTarget,
} from '../src/management/CredentialCommandOwner.ts';

const command: CredentialCommand = {
  commandId: 'TEST-set',
  profileId: 'TEST-profile',
  configRevision: 'TEST-config',
  providerId: 'TEST-provider',
  kind: 'credential.set',
  key: 'TEST-private-credential',
  metadata: { 'TEST-field': 'TEST-private-metadata' },
};
const target: CredentialTarget = {
  profileId: command.profileId,
  configRevision: command.configRevision,
  selectionDigest: 'a'.repeat(64),
  resourceId: 'b'.repeat(64),
};
const lookup = {
  commandId: command.commandId,
  profileId: command.profileId,
  configRevision: command.configRevision,
};
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-management-credentials-')));
  const store = new FileManagementCommandStore(root);
  let current = true,
    selected = { ...target },
    calls = 0;
  let effect: () => Promise<{ ok: boolean; settled: boolean; rejected?: boolean }> = async () => ({
    ok: true,
    settled: true,
  });
  function owner(storage: CredentialCommandStore = store) {
    return new CredentialCommandOwner({
      store: storage,
      assertCurrent() {
        if (!current) throw new Error('TEST revoked writer');
      },
      select(profileId, configRevision) {
        assert.equal(profileId, selected.profileId);
        assert.equal(configRevision, selected.configRevision);
        return { ...selected };
      },
      async perform(input) {
        calls++;
        assert.equal(
          store.read(input.commandId)?.phase,
          'claimed',
          'native effects follow durable admission'
        );
        return effect();
      },
    });
  }
  return {
    root,
    store,
    owner,
    count: () => calls,
    setEffect: (next: typeof effect) => {
      effect = next;
    },
    revoke: () => {
      current = false;
    },
    changeSelection: () => {
      selected = { ...selected, selectionDigest: 'c'.repeat(64) };
    },
    files: () =>
      readdirSync(join(root, 'management-commands')).map((name) =>
        join(root, 'management-commands', name)
      ),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

function controlledFingerprints(t: TestContext) {
  const callbacks: ((error?: Error) => void)[] = [];
  t.mock.method(crypto, 'scrypt', (...[input, salt, , , callback]: Parameters<typeof crypto.scrypt>) => {
    assert.ok(Buffer.isBuffer(input) && Buffer.isBuffer(salt));
    callbacks.push(error => callback(error ?? null, crypto.createHash('sha256').update(input).update(salt).digest()));
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  return { finish(error?: Error) { const next = callbacks.shift(); assert.ok(next); next(error); } };
}

async function protectedOriginalFixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-original-credential-')));
  const account = join(root, 'account');
  mkdirSync(account);
  const profile: ProviderManagementProfile = {
    provider: 'opencode',
    profileId: command.profileId,
    configRevision: command.configRevision,
    accountBinding: 'TEST-account',
    cwd: root,
    executable: { path: realpathSync(process.execPath), sha256: 'a'.repeat(64) },
    environment: {
      HOME: root,
      XDG_CONFIG_HOME: account,
      XDG_DATA_HOME: account,
      XDG_CACHE_HOME: account,
    },
    endpoint: 'http://127.0.0.1:12345',
    timeoutMs: 1000,
  };
  const store = new FileManagementCommandStore(root),
    owners: ProviderManagementCoordinator[] = [];
  let material = 0,
    effects = 0;
  const open = () => {
    const identity = new ManagementFingerprintIdentity(
      root,
      { ownerId: 'TEST-owner', profileId: 'TEST-host' },
      () => {},
      store
    );
    const owner = new ProviderManagementCoordinator([profile], () => {}, root, {
      captureFingerprintIdentity: () => {
        material++;
        return identity.capture();
      },
      originalFingerprintIdentity: identity,
      createProcess: () => {
        effects++;
        return assert.fail('TEST original replay has no native effect');
      },
    });
    owners.push(owner);
    return owner;
  };
  t.after(async () => {
    await Promise.allSettled(owners.map((owner) => owner.close()));
    rmSync(root, { recursive: true, force: true });
  });
  const fresh = open(),
    prepared = await fresh.prepareProfileTarget(profile, () => {});
  await fresh.close();
  const secret = await deriveSecretFingerprint(command);
  const row: StoredManagementCommand = {
    schemaVersion: 1,
    ...prepared.target,
    commandId: command.commandId,
    kind: 'credential.set',
    providerId: command.providerId,
    ...secret,
    phase: 'claimed',
    resourceHeld: true,
  };
  store.write(row);
  const cold = open();
  material = 0;
  return {
    root,
    account,
    store,
    row,
    cold,
    counts: () => ({ material, effects }),
    rowPath: join(root, 'management-commands', managementDigest(command.commandId) + '.json'),
    headerPath: join(root, '.host-fingerprint-identity.json'),
  };
}

function retainRealFingerprintCallback(t: TestContext) {
  const original = crypto.scrypt,
    entered = Promise.withResolvers<void>();
  let release: (() => void) | undefined,
    calls = 0;
  t.mock.method(
    crypto,
    'scrypt',
    (...[input, salt, length, options, callback]: Parameters<typeof crypto.scrypt>) => {
      calls++;
      original(input, salt, length, options, (error, derived) => {
        release = () => callback(error, derived);
        entered.resolve();
      });
    }
  );
  syncBuiltinESMExports();
  const finish = () => {
    const callback = release;
    release = undefined;
    callback?.();
  };
  t.after(() => {
    finish();
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  return { ready: entered.promise, finish, count: () => calls };
}

for (const change of [
  'progress',
  'wrong-secret',
  'identity',
  'record',
  'header',
  'post-read-header',
  'account',
] as const) {
  test(
    'cold credential original retains only its real secret comparison across ' + change,
    { timeout: 15000 },
    async (t) => {
      const f = await protectedOriginalFixture(t),
        originalHeader = readFileSync(f.headerPath);
      const cryptoGate = retainRealFingerprintCallback(t);
      const replay = f.cold.credentials.resume(
        change === 'wrong-secret' ? { ...command, key: 'TEST-wrong-secret' } : command
      );
      const outcome = replay.then(
        (value) => ({ value }),
        (error) => ({ error })
      );
      await Promise.race([
        cryptoGate.ready,
        outcome.then(() => assert.fail('TEST saved secret verifier was not reached')),
      ]);
      try {
        assert.equal(cryptoGate.count(), 1, 'only the actual saved command-secret KDF runs');
        assert.equal(f.cold.credentials.lookup(lookup)?.phase, 'held');
        assert.equal(
          f.cold.credentials.pending({
            profileId: command.profileId,
            configRevision: command.configRevision,
            providerId: command.providerId,
          })?.phase,
          'held'
        );
        assert.equal(
          cryptoGate.count(),
          1,
          'original observations do not add profile-material work'
        );
        if (change === 'progress' || change === 'post-read-header')
          f.store.write({ ...f.row, phase: 'completed', resourceHeld: false, finishedAtMs: 2 });
        if (change === 'identity') f.store.write({ ...f.row, fingerprint: 'e'.repeat(64) });
        if (change === 'record') renameSync(f.rowPath, f.rowPath + '.original');
        if (change === 'header') renameSync(f.headerPath, f.headerPath + '.original');
        if (change === 'post-read-header') {
          const read = FileManagementCommandStore.prototype.read;
          let pending = true;
          t.mock.method(
            FileManagementCommandStore.prototype,
            'read',
            function (this: FileManagementCommandStore, id: string) {
              const row = read.call(this, id);
              if (pending && id === command.commandId) {
                pending = false;
                renameSync(f.headerPath, f.headerPath + '.original');
              }
              return row;
            }
          );
        }
        if (change === 'account') {
          renameSync(f.account, f.account + '.original');
          mkdirSync(f.account);
        }
      } finally {
        cryptoGate.finish();
      }
      const result = await outcome;
      if (change === 'progress') {
        assert.ok('value' in result);
        assert.equal(result.value.phase, 'completed');
        assert.deepEqual(result.value, f.cold.credentials.lookup(lookup));
      } else assert.ok('error' in result, 'changed original facts refuse the retained replay');
      assert.equal(cryptoGate.count(), 1);
      assert.deepEqual(f.counts(), { material: 0, effects: 0 });
      if (change === 'record') renameSync(f.rowPath + '.original', f.rowPath);
      if (change === 'header' || change === 'post-read-header') {
        renameSync(f.headerPath + '.original', f.headerPath);
        assert.throws(
          () => f.cold.credentials.lookup(lookup),
          'observed Header loss remains sticky'
        );
      }
      if (change === 'account') {
        rmSync(f.account, { recursive: true });
        renameSync(f.account + '.original', f.account);
      }
      assert.deepEqual(readFileSync(f.headerPath), originalHeader);
      const saved = f.store.read(command.commandId);
      assert.deepEqual(
        saved,
        change === 'progress' || change === 'post-read-header'
          ? { ...f.row, phase: 'completed', resourceHeld: false, finishedAtMs: 2 }
          : change === 'identity'
            ? { ...f.row, fingerprint: 'e'.repeat(64) }
            : f.row
      );
    }
  );
}

test('new one-character credential commands retain a salted fingerprint through cold replay without a parallel command digest', async t => {
  const f = fixture(); t.after(f.cleanup);
  const weak = { ...command, key: 'x' };
  const first = await f.owner().execute(weak);
  const saved = f.store.read(command.commandId);
  assert.ok(saved?.kind === 'credential.set' && saved.fingerprintKdf?.version === 1);
  assert.notEqual(saved.fingerprint, managementDigest(weak));
  const path = f.files()[0]!, bytes = readFileSync(path);
  assert.equal(bytes.includes(managementDigest(weak)), false);
  const cold = f.owner();
  assert.deepEqual(await cold.resume(weak), first);
  assert.deepEqual(await cold.execute(weak), first);
  await assert.rejects(cold.resume({ ...weak, key: 'y' }), { code: 'conflict' });
  assert.deepEqual(readFileSync(path), bytes);
  assert.equal('fingerprintKdf' in first, false);
  assert.equal(f.count(), 1);
});

test('legacy credential material is held while its original receipt and bytes remain unchanged', async t => {
  const f = fixture(); t.after(f.cleanup);
  f.store.write({ ...target, schemaVersion: 1, commandId: command.commandId,
    providerId: command.providerId, kind: 'credential.set', fingerprint: managementDigest(command),
    phase: 'completed', resourceHeld: false });
  const path = f.files()[0]!, bytes = readFileSync(path);
  t.mock.method(crypto, 'scrypt', () => { assert.fail('legacy replay does not derive a new witness'); });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const cold = f.owner(), receipt = cold.lookup(lookup);
  await assert.rejects(cold.execute(command), { code: 'held' });
  await assert.rejects(cold.resume(command), { code: 'held' });
  await assert.rejects(cold.resume({ ...command, key: 'TEST-other-key' }), { code: 'held' });
  assert.deepEqual(cold.lookup(lookup), receipt, 'retirement does not remove the original receipt');
  assert.deepEqual(readFileSync(path), bytes);
  assert.equal(f.count(), 0);
  await cold.close();
});

test('same command ID claimed in another namespace during derivation cannot be overwritten or dispatched twice', async t => {
  const f = fixture(); t.after(f.cleanup);
  const crypto = controlledFingerprints(t);
  let effects = 0;
  const owner = new CredentialCommandOwner({ store: f.store, assertCurrent() {},
    select(profileId, configRevision) { return { ...target, profileId, configRevision,
      resourceId: profileId === target.profileId ? target.resourceId : 'd'.repeat(64) }; },
    async perform() { effects++; return { ok: true, settled: true }; },
  });
  const first = owner.execute(command);
  const other = owner.execute({ ...command, profileId: 'TEST-other-profile' });
  crypto.finish();
  assert.equal((await first).phase, 'completed');
  const bytes = readFileSync(f.files()[0]!);
  crypto.finish();
  await assert.rejects(other, { code: 'conflict' });
  assert.deepEqual(readFileSync(f.files()[0]!), bytes);
  assert.equal(effects, 1);
  assert.equal((await owner.execute({ ...lookup, commandId: 'TEST-other-forget',
    profileId: 'TEST-other-profile', providerId: command.providerId, kind: 'credential.forget' })).phase, 'completed');
  assert.equal(effects, 2, 'a preclaim conflict releases only its own transient namespace reservation');
});

test('revocation, target drift and crypto failure before claim leave no receipt or invented durable hold', async t => {
  const crypto = controlledFingerprints(t);
  for (const fault of ['revoked', 'target', 'crypto'] as const) {
    const f = fixture(); t.after(f.cleanup);
    let current = true, selected = { ...target }, effects = 0;
    const owner = new CredentialCommandOwner({ store: f.store,
      assertCurrent() { if (!current) throw new Error('TEST revoked'); }, select: () => selected,
      async perform() { effects++; return { ok: true, settled: true }; },
    });
    const pending = owner.execute(command);
    if (fault === 'revoked') current = false;
    if (fault === 'target') selected.selectionDigest = 'c'.repeat(64);
    crypto.finish(fault === 'crypto' ? new Error('TEST crypto failure') : undefined);
    await assert.rejects(pending);
    assert.deepEqual([...f.store.list()], []);
    assert.equal(effects, 0);
    current = true; selected = { ...target };
    assert.equal((await owner.execute({ ...lookup, commandId: 'TEST-after-preclaim',
      providerId: command.providerId, kind: 'credential.forget' })).phase, 'completed');
  }
});

test('queue saturation rejects before claim and releases the credential namespace for a later intent', async t => {
  const f = fixture(); t.after(f.cleanup);
  const crypto = controlledFingerprints(t), owner = f.owner();
  const pending = Array.from({ length: 9 }, (_, index) => deriveSecretFingerprint('TEST-fill-' + index));
  await assert.rejects(owner.execute(command), { code: 'busy' });
  assert.deepEqual([...f.store.list()], []);
  assert.equal(f.count(), 0);
  for (let index = 0; index < pending.length; index++) crypto.finish();
  await Promise.all(pending);
  assert.equal((await owner.execute({ ...lookup, commandId: 'TEST-after-saturation',
    providerId: command.providerId, kind: 'credential.forget' })).phase, 'completed');
});

test('replay rereads completed progress after hashing and lookup/pending never enqueue crypto work', async t => {
  const f = fixture(); t.after(f.cleanup);
  const crypto = controlledFingerprints(t), entered = Promise.withResolvers<void>();
  const native = Promise.withResolvers<{ ok: boolean; settled: boolean }>();
  f.setEffect(() => { entered.resolve(); return native.promise; });
  const owner = f.owner(), first = owner.execute(command);
  crypto.finish(); await entered.promise;
  const resumed = owner.resume(command);
  assert.equal(owner.lookup(lookup)?.phase, 'held');
  assert.equal(owner.pending({ profileId: command.profileId, configRevision: command.configRevision,
    providerId: command.providerId })?.phase, 'held');
  native.resolve({ ok: true, settled: true });
  const completed = await first, bytes = readFileSync(f.files()[0]!);
  crypto.finish();
  assert.deepEqual(await resumed, completed);
  assert.deepEqual(readFileSync(f.files()[0]!), bytes);
  assert.equal(f.count(), 1);
});

test('execute replay and retained resume refuse identity or currentness changes across their await', async t => {
  const crypto = controlledFingerprints(t);
  for (const method of ['execute', 'resume'] as const) for (const fault of ['salt', 'fingerprint', 'target', 'revoked'] as const) {
    const f = fixture(); t.after(f.cleanup);
    const owner = f.owner(), first = owner.execute(command);
    crypto.finish(); await first;
    const resumed = owner[method](command);
    const saved: StoredManagementCommand = f.store.read(command.commandId)!;
    assert.equal(saved.kind, 'credential.set');
    if (fault === 'salt' && saved.kind === 'credential.set')
      f.store.write({ ...saved, fingerprintKdf: { version: 1, salt: 'f'.repeat(32) } });
    if (fault === 'fingerprint') f.store.write({ ...saved, fingerprint: 'e'.repeat(64) });
    if (fault === 'target') f.changeSelection();
    if (fault === 'revoked') f.revoke();
    const bytes = readFileSync(f.files()[0]!);
    crypto.finish(); await assert.rejects(resumed);
    assert.deepEqual(readFileSync(f.files()[0]!), bytes);
    assert.equal(f.count(), 1);
  }
});

test('claim write that commits then throws retains the live and cold namespace hold without rewriting or performing', async t => {
  const f = fixture(); t.after(f.cleanup);
  const storage: CredentialCommandStore = { read: id => f.store.read(id), list: () => f.store.list(),
    write(record) { f.store.write(record); throw new Error('TEST directory fsync failed after rename'); } };
  const owner = f.owner(storage);
  await assert.rejects(owner.execute(command), /fsync failed after rename/);
  const path = f.files()[0]!, bytes = readFileSync(path);
  assert.equal(f.store.read(command.commandId)?.phase, 'claimed');
  assert.equal(f.store.read(command.commandId)?.resourceHeld, true);
  const next = { ...lookup, commandId: 'TEST-after-uncertain-write',
    providerId: command.providerId, kind: 'credential.forget' };
  await assert.rejects(owner.execute(next), { code: 'held' });
  const cold = f.owner();
  assert.equal((await cold.resume(command)).phase, 'held');
  await assert.rejects(cold.execute(next), { code: 'held' });
  assert.deepEqual(readFileSync(path), bytes);
  assert.equal(f.count(), 0);
});

test('credential mutation persists before native action and replay/restart returns the receipt without secrets or redispatch', async (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const first = await f.owner().execute(command);
  assert.equal(first.phase, 'completed');
  const resumed = f.owner();
  assert.deepEqual(await resumed.execute(command), first);
  assert.deepEqual(resumed.lookup(lookup), first);
  assert.equal(f.count(), 1);
  await assert.rejects(resumed.execute({ ...command, key: 'TEST-different' }), {
    code: 'conflict',
  });
  assert.equal(f.count(), 1);
  const serialized = f
    .files()
    .map((path) => {
      assert.equal(statSync(path).mode & 0o077, 0);
      return readFileSync(path, 'utf8');
    })
    .join('\n');
  for (const value of [command.key, 'TEST-private-metadata']) {
    assert.equal(serialized.includes(value), false);
    assert.equal(JSON.stringify(first).includes(value), false);
  }
  assert.deepEqual(
    Object.keys(first).sort(),
    ['commandId', 'profileId', 'configRevision', 'providerId', 'kind', 'phase'].sort()
  );
  f.changeSelection();
  await assert.rejects(resumed.execute(command), { code: 'conflict' });
  assert.throws(() => resumed.lookup(lookup), { code: 'conflict' });
});

test('one credential namespace serializes native writers; uncertain writer blocks new IDs after restart', async (t) => {
  const f = fixture();
  t.after(f.cleanup);
  let finish!: (result: { ok: boolean; settled: boolean }) => void;
  const entered = Promise.withResolvers<void>();
  f.setEffect(
    () =>
      new Promise((done) => {
        finish = done;
        entered.resolve();
      })
  );
  const owner = f.owner(),
    pending = owner.execute(command);
  await entered.promise;
  assert.equal(f.count(), 1);
  const next = { ...command, commandId: 'TEST-next' };
  await assert.rejects(owner.execute(next), { code: 'busy' });
  assert.equal((await owner.execute(command)).phase, 'held');
  assert.equal(f.count(), 1);
  finish({ ok: false, settled: false });
  assert.equal((await pending).phase, 'held');
  const restarted = f.owner();
  assert.equal((await restarted.execute(command)).phase, 'held');
  await assert.rejects(restarted.execute(next), { code: 'held' });
  assert.equal(f.count(), 1);
});

test('original pending credentials survive cold lookup without replay; only explicit rejection plus cleanup permits a fresh intent', async (t) => {
  const pending = { profileId: command.profileId, configRevision: command.configRevision, providerId: command.providerId };
  for (const rejected of [false, true]) {
    const f = fixture();
    t.after(f.cleanup);
    f.setEffect(async () => ({ ok: false, settled: true, ...(rejected ? { rejected: true } : {}) }));
    const first = await f.owner().execute(command);
    const cold = f.owner();
    assert.equal(first.phase, 'held');
    assert.deepEqual(cold.pending(pending), rejected ? null : first);
    assert.deepEqual(await cold.resume(command), first);
    await assert.rejects(cold.resume({ ...command, key: 'TEST-changed-key' }), { code: 'conflict' });
    await assert.rejects(cold.resume({ ...command, commandId: 'TEST-never-claimed' }), { code: 'conflict' });
    assert.equal(f.count(), 1);
    if (rejected) {
      f.setEffect(async () => ({ ok: true, settled: true }));
      assert.equal((await cold.execute({ ...command, commandId: 'TEST-new-explicit-intent' })).phase, 'completed');
      assert.equal(cold.pending(pending), null);
      assert.equal(f.count(), 2);
    } else {
      f.changeSelection();
      assert.throws(() => cold.pending(pending), { code: 'conflict' });
      await assert.rejects(cold.resume(command), { code: 'conflict' });
      assert.equal(f.count(), 1);
    }
  }
});

test('a settled failure with a known cause and earlier-key fate is final: it reports both and never blocks a new intent', async (t) => {
  const pending = { profileId: command.profileId, configRevision: command.configRevision, providerId: command.providerId };
  const f = fixture();
  t.after(f.cleanup);
  f.setEffect(async () => ({ ok: false, settled: true, failure: 'no-usable-model', previousKey: 'none' }));
  const first = await f.owner().execute(command);
  assert.equal(first.phase, 'held');
  assert.equal(first.reason, 'no-usable-model');
  assert.equal(first.previousKey, 'none');
  const stored = f.store.read(command.commandId);
  assert.equal(stored?.kind, 'credential.set');
  assert.equal(JSON.stringify(stored).includes(command.key), false);
  const cold = f.owner();
  assert.equal(cold.pending(pending), null);
  f.setEffect(async () => ({ ok: true, settled: true }));
  assert.equal((await cold.execute({ ...command, commandId: 'TEST-after-final-failure' })).phase, 'completed');
  // The journal refuses half-final or contradictory records.
  const record = JSON.parse(JSON.stringify(stored)) as Record<string, unknown>;
  assert.equal(storedCredentialCommandSchema.safeParse(record).success, true);
  for (const bad of [
    { previousKey: undefined },
    { failure: undefined },
    { failure: 'TEST-raw-provider-text' },
    { previousKey: 'TEST-other' },
    { terminalRejection: true },
    { resourceHeld: true },
    { phase: 'completed' },
  ])
    assert.equal(storedCredentialCommandSchema.safeParse({ ...record, ...bad }).success, false, JSON.stringify(bad));
  // A cause without a settled fate of the earlier key is never final.
  const g = fixture();
  t.after(g.cleanup);
  g.setEffect(async () => ({ ok: false, settled: true, failure: 'provider-error' }));
  const unknown = await g.owner().execute(command);
  assert.equal(unknown.reason, undefined);
  assert.notEqual(g.owner().pending(pending), null);
});

test('publication loss never resubmits a completed native effect or releases its uncertain original claim', async (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const failing: CredentialCommandStore = {
    read: (id) => f.store.read(id),
    list: () => f.store.list(),
    write(record) {
      if (record.phase === 'completed') throw new Error('TEST final publication loss');
      f.store.write(record);
    },
  };
  const receipt = await f.owner(failing).execute(command);
  assert.equal(receipt.phase, 'held');
  const restarted = f.owner();
  assert.deepEqual(await restarted.execute(command), receipt);
  assert.equal(f.count(), 1);
  assert.equal(f.store.read(command.commandId)?.phase, 'claimed');
  assert.equal(f.store.read(command.commandId)?.resourceHeld, true);
  await assert.rejects(restarted.execute({
    commandId: 'TEST-forget',
    profileId: command.profileId,
    configRevision: command.configRevision,
    providerId: command.providerId,
    kind: 'credential.forget',
  }), { code: 'held' });
  assert.equal(f.count(), 1);
});

test('late native reply after writer revocation does not publish over the retained claim', async (t) => {
  const f = fixture();
  t.after(f.cleanup);
  f.setEffect(async () => {
    f.revoke();
    return { ok: true, settled: true };
  });
  assert.equal((await f.owner().execute(command)).phase, 'held');
  assert.equal(f.store.read(command.commandId)?.phase, 'claimed');
  assert.equal(f.store.read(command.commandId)?.resourceHeld, true);
});

test('corrupt, public or symlinked credential receipts refuse recovery without resetting state', async (t) => {
  for (const fault of ['corrupt', 'mode', 'symlink', 'directory'] as const) {
    const f = fixture();
    t.after(f.cleanup);
    await f.owner().execute(command);
    const path = f.files()[0]!;
    if (fault === 'corrupt')
      writeFileSync(path, readFileSync(path, 'utf8').replace('"completed"', '"held"'), {
        mode: 0o600,
      });
    if (fault === 'mode') chmodSync(path, 0o644);
    if (fault === 'symlink') {
      const other = join(f.root, 'TEST-other');
      renameSync(path, other);
      symlinkSync(other, path);
    }
    if (fault === 'directory') {
      renameSync(join(f.root, 'management-commands'), join(f.root, 'TEST-moved'));
      mkdirSync(join(f.root, 'management-commands'), { mode: 0o700 });
    }
    assert.throws(() => f.owner());
    assert.equal(f.count(), 1);
  }
});

test('credential refresh is admitted once and a changed original selection cannot publish success', async (t) => {
  const f = fixture();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const refresh: CredentialCommand = { ...lookup, providerId: 'codex', kind: 'credential.refresh' };
  const owner = f.owner();
  f.setEffect(async () => {
    f.changeSelection();
    return { ok: true, settled: true };
  });
  assert.equal((await owner.execute(refresh)).phase, 'held');
  assert.equal(f.count(), 1);
  await assert.rejects(owner.execute(refresh), /Provider management command conflict/);
  assert.equal(f.count(), 1, 'unknown original mutation is not resent with the changed binding');
});

test('unsupported credential actions reject before a journal claim or a native call', async (t) => {
  const f = fixture();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const owner = new CredentialCommandOwner({
    store: f.store,
    select: () => target,
    assertCurrent() {},
    validate() {
      throw new Error('TEST unsupported before admission');
    },
    async perform() {
      assert.fail('no native effect');
    },
  });
  await assert.rejects(
    owner.execute({ ...lookup, providerId: 'codex', kind: 'credential.refresh' }),
    /unsupported before admission/
  );
  assert.equal(f.store.read(lookup.commandId), undefined);
});


test('refresh reuse is durable across aliases/restarts, never extends rotation age, and logout or a different namespace cannot reuse it', async (t) => {
  const f = fixture();
  t.after(f.cleanup);
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  let effects = 0;
  const owner = () => new CredentialCommandOwner({
    store: f.store,
    assertCurrent() {},
    select(profileId, configRevision) {
      return { ...target, profileId, configRevision,
        resourceId: profileId === 'TEST-independent' ? 'd'.repeat(64) : target.resourceId };
    },
    async perform() {
      effects++;
      return { ok: true, settled: true };
    },
  });
  const refresh = (profileId: string, commandId: string) => ({
    profileId, configRevision: 'TEST-config', commandId, providerId: 'codex',
    kind: 'credential.refresh' as const, reuseWindowMs: 30_000,
  });
  assert.equal((await owner().execute(refresh('TEST-A', 'TEST-first'))).phase, 'completed');
  t.mock.timers.tick(10_000);
  const aliased = refresh('TEST-B', 'TEST-alias');
  assert.equal((await owner().execute(aliased)).phase, 'completed');
  assert.equal(effects, 1, 'same native namespace reuses the original rotation after Host restart');
  assert.equal(f.store.read('TEST-alias')?.profileId, 'TEST-B', 'receipt retains its own selection');
  t.mock.timers.setTime(90_000);
  await owner().execute(refresh('TEST-B', 'TEST-clock-rollback'));
  assert.equal(effects, 1, 'wall-clock rollback must not force an immediate second rotation');
  t.mock.timers.setTime(131_000);
  await owner().execute(refresh('TEST-A', 'TEST-expired'));
  assert.equal(effects, 2, 'a reused receipt must not extend the original rotation window');
  await owner().execute({ profileId: 'TEST-B', configRevision: 'TEST-config',
    commandId: 'TEST-logout', providerId: 'codex', kind: 'credential.forget' });
  await owner().execute(refresh('TEST-A', 'TEST-after-logout'));
  assert.equal(effects, 4, 'logout through an alias invalidates all same-namespace reuse');
  await owner().execute(refresh('TEST-independent', 'TEST-other-namespace'));
  assert.equal(effects, 5);
});

test('asynchronous validation settles before a credential claim or native effect', { timeout: 10_000 }, async t => {
  const f = fixture(); t.after(f.cleanup);
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  t.after(() => release.resolve());
  let effects = 0;
  const owner = new CredentialCommandOwner({
    store: f.store, select: () => target, assertCurrent() {},
    async validate() { entered.resolve(); await release.promise; },
    async perform() { effects++; return { ok: true, settled: true }; },
  });
  const running = owner.execute({ ...lookup, providerId: command.providerId, kind: 'credential.forget' });
  try {
    await entered.promise;
    assert.equal(f.store.read(command.commandId), undefined, 'validation must not race durable admission');
    assert.equal(effects, 0);
    release.resolve();
    assert.equal((await running).phase, 'completed');
    assert.equal(effects, 1);
  } finally { release.resolve(); await running.catch(() => {}); }
});

for (const change of ['writer', 'target', 'original-id'] as const) {
  test(`validation rechecks the original ${change} before reserve and claim`, { timeout: 10_000 }, async t => {
    const f = fixture(); t.after(f.cleanup);
    const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    t.after(() => release.resolve());
    let current = true, selected = { ...target }, effects = 0;
    const owner = new CredentialCommandOwner({
      store: f.store, select: () => selected,
      assertCurrent() { if (!current) throw new Error('TEST revoked during validation'); },
      async validate() { entered.resolve(); await release.promise; },
      async perform() { effects++; return { ok: true, settled: true }; },
    });
    const input = { ...lookup, providerId: command.providerId, kind: 'credential.forget' as const };
    const running = owner.execute(input);
    const observed = running.then(value => ({ value }), error => ({ error }));
    try {
      await entered.promise;
      if (change === 'writer') current = false;
      if (change === 'target') selected = { ...target, selectionDigest: 'd'.repeat(64) };
      if (change === 'original-id') f.store.write({ ...target, schemaVersion: 1,
        commandId: command.commandId, providerId: command.providerId, kind: 'credential.forget',
        fingerprint: 'e'.repeat(64), phase: 'completed', resourceHeld: false });
      const original = change === 'original-id' ? readFileSync(f.files()[0]!) : undefined;
      release.resolve();
      const result = await observed;
      assert.ok('error' in result, 'stale validation must not become a successful admission');
      assert.equal(effects, 0);
      if (original) assert.deepEqual(readFileSync(f.files()[0]!), original);
      else assert.equal(f.store.read(command.commandId), undefined);
    } finally { release.resolve(); await observed; }
  });
}

for (const change of ['replacement', 'deletion', 'corruption'] as const) {
  for (const outcome of ['success', 'failure'] as const) {
    test(`credential ${outcome} cannot overwrite original ${change} after its native await`, { timeout: 10_000 }, async t => {
      const f = fixture(); t.after(f.cleanup);
      const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
      t.after(() => release.resolve());
      let effects = 0;
      const owner = new CredentialCommandOwner({
        store: f.store, select: () => target, assertCurrent() {},
        async perform() {
          effects++; entered.resolve(); await release.promise;
          if (outcome === 'failure') throw new Error('TEST native result unavailable');
          return { ok: true, settled: true };
        },
      });
      const input = { ...lookup, providerId: command.providerId, kind: 'credential.forget' as const };
      const running = owner.execute(input);
      try {
        await entered.promise;
        const path = f.files()[0]!, saved = f.store.read(command.commandId);
        assert.ok(saved?.kind === 'credential.forget');
        if (change === 'replacement') f.store.write({ ...saved, fingerprint: 'f'.repeat(64) });
        if (change === 'deletion') rmSync(path);
        if (change === 'corruption') writeFileSync(path, '{"TEST-invalid-original":true}', { mode: 0o600 });
        const original = change === 'deletion' ? undefined : readFileSync(path);
        release.resolve();
        assert.equal((await running).phase, 'held');
        if (original) assert.deepEqual(readFileSync(path), original, 'terminal and catch both preserve the changed original');
        else assert.throws(() => readFileSync(path), { code: 'ENOENT' });
        await assert.rejects(owner.execute({ ...input, commandId: 'TEST-after-uncertain-original' }), { code: 'held' });
        assert.equal(effects, 1, 'unknown publication cannot release its namespace for another native effect');
      } finally { release.resolve(); await running.catch(() => {}); }
    });
  }
}

for (const acknowledgement of ['before-commit', 'after-commit'] as const) {
  test(`terminal write ${acknowledgement} failure retains the exact original and live reservation`, { timeout: 10_000 }, async t => {
    const f = fixture(); t.after(f.cleanup);
    let original: Buffer | undefined, effects = 0, writes = 0;
    const storage: CredentialCommandStore = {
      read: id => f.store.read(id), list: () => f.store.list(),
      write(record) {
        writes++;
        if (record.phase === 'completed') {
          if (acknowledgement === 'after-commit') f.store.write(record);
          original = readFileSync(f.files()[0]!);
          throw new Error('TEST original terminal acknowledgement lost');
        }
        f.store.write(record);
      },
    };
    const owner = new CredentialCommandOwner({
      store: storage, select: () => target, assertCurrent() {},
      async perform() { effects++; return { ok: true, settled: true }; },
    });
    const input = { ...lookup, providerId: command.providerId, kind: 'credential.forget' as const };
    assert.equal((await owner.execute(input)).phase, 'held');
    assert.ok(original);
    assert.deepEqual(readFileSync(f.files()[0]!), original, 'catch never publishes over a lost acknowledgement');
    assert.equal(writes, 2, 'one original claim and one terminal attempt only');
    await assert.rejects(owner.execute({ ...input, commandId: 'TEST-after-lost-ack' }), { code: 'held' });
    assert.equal(effects, 1);
    const cold = new CredentialCommandOwner({ store: f.store, select: () => target, assertCurrent() {},
      async perform() { assert.fail('cold original replay cannot resubmit the native mutation'); } });
    assert.equal((await cold.resume(input)).phase, acknowledgement === 'after-commit' ? 'completed' : 'held');
    assert.deepEqual(readFileSync(f.files()[0]!), original);
    await assert.rejects(owner.close(), { code: 'held' }, 'lost acknowledgement remains cleanup debt even for a completed disk row');
    await assert.rejects(owner.close(), { code: 'held' });
  });
}

for (const acknowledgement of ['before-commit', 'after-commit'] as const) {
  test(`progress write ${acknowledgement} failure cannot be repaired by a later clean native reply`, { timeout: 10_000 }, async t => {
    const f = fixture(); t.after(f.cleanup);
    let original: Buffer | undefined, writes = 0, effects = 0;
    const storage: CredentialCommandStore = {
      read: id => f.store.read(id), list: () => f.store.list(),
      write(record) {
        writes++;
        if (record.kind === 'credential.set' && record.openCodeV2?.phase === 'key-connected') {
          if (acknowledgement === 'after-commit') f.store.write(record);
          original = readFileSync(f.files()[0]!);
          throw new Error('TEST progress acknowledgement lost');
        }
        f.store.write(record);
      },
    };
    const owner = new CredentialCommandOwner({
      store: storage, select: () => target, assertCurrent() {},
      async perform(_command, _target, progress) {
        effects++;
        const intent = { phase: 'key-intent' as const, integrationId: 'TEST-original-integration',
          nativeNamespace: 'c'.repeat(64), beforeAuthDigest: 'd'.repeat(64),
          authWitnessVersion: 2 as const, authWitnessKdf: { version: 1 as const, salt: 'e'.repeat(32) } };
        try {
          progress(intent);
          progress({ ...intent, phase: 'key-connected', credentialId: 'cred_TEST' });
        } catch { return { ok: false, settled: true }; }
        assert.fail('TEST progress write must lose its acknowledgement');
      },
    });
    const result = await owner.execute(command);
    assert.equal(result.phase, 'held');
    assert.equal('reason' in result, false, 'publication uncertainty is not a confirmed verification rejection');
    assert.ok(original);
    assert.deepEqual(readFileSync(f.files()[0]!), original);
    assert.equal(writes, 3, 'claim, first protected intent and uncertain original progress only');
    await assert.rejects(owner.execute({ ...lookup, commandId: 'TEST-after-uncertain-progress',
      providerId: command.providerId, kind: 'credential.forget' }), { code: 'held' });
    assert.equal(effects, 1);
  });
}


test('credential close reentered from validation joins the same actual callback before releasing unclaimed work', async t => {
  const f = fixture(); t.after(f.cleanup);
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let closing: Promise<void> | undefined, closed = false, effects = 0;
  const owner = new CredentialCommandOwner({
    store: f.store, select: () => target, assertCurrent() {},
    async validate() {
      closing = owner.close().then(() => { closed = true; });
      entered.resolve();
      await release.promise;
    },
    async perform() { effects++; return { ok: true, settled: true }; },
  });
  const preparing = owner.execute(command), refused = assert.rejects(preparing, { code: 'held' });
  await entered.promise;
  try {
    await new Promise<void>(done => setImmediate(done));
    assert.equal(closed, false, 'close cannot skip the callback which reentered it');
    assert.deepEqual([...f.store.list()], []);
    await assert.rejects(owner.execute({ ...command, commandId: 'TEST-after-seal' }), { code: 'held' });
    assert.equal(effects, 0);
  } finally {
    release.resolve();
    await Promise.all([refused, closing]);
  }
  assert.equal(closed, true);
  assert.equal(effects, 0);
  assert.deepEqual([...f.store.list()], []);
  await owner.close();
});

for (const action of ['execute', 'resume'] as const) {
  test('credential close joins actual ' + action + ' fingerprint settlement with unchanged canonical bytes', async t => {
    const f = fixture(); t.after(f.cleanup);
    if (action === 'resume') await f.owner().execute(command);
    const original = f.store.read(command.commandId);
    const originalBytes = original ? readFileSync(f.files()[0]!) : undefined;
    const crypto = controlledFingerprints(t), owner = f.owner();
    const pending = owner[action](command), refused = assert.rejects(pending, { code: 'held' });
    let closed = false;
    const closing = owner.close().then(() => { closed = true; });
    try {
      await new Promise<void>(done => setImmediate(done));
      assert.equal(closed, false, 'an actual scrypt callback is still outstanding');
      assert.deepEqual(f.store.read(command.commandId), original);
    } finally {
      crypto.finish();
      await Promise.all([refused, closing]);
    }
    assert.equal(f.count(), action === 'resume' ? 1 : 0);
    assert.deepEqual(f.store.read(command.commandId), original);
    if (originalBytes) assert.deepEqual(readFileSync(f.files()[0]!), originalBytes);
  });
}

test('a credential claim write without an acknowledgement remains cleanup debt even with no disk row', async t => {
  const f = fixture(); t.after(f.cleanup);
  let writes = 0, effects = 0;
  const owner = new CredentialCommandOwner({
    store: { read: id => f.store.read(id), list: () => f.store.list(),
      write() { writes++; throw new Error('TEST claim acknowledgement lost before publication'); } },
    select: () => target, assertCurrent() {},
    async perform() { effects++; return { ok: true, settled: true }; },
  });
  const input = { ...lookup, providerId: command.providerId, kind: 'credential.forget' as const };
  await assert.rejects(owner.execute(input), /TEST claim acknowledgement lost/);
  assert.equal(writes, 1);
  assert.equal(effects, 0);
  assert.deepEqual([...f.store.list()], []);
  await assert.rejects(owner.close(), { code: 'held' });
  await assert.rejects(owner.close(), { code: 'held' }, 'empty canonical state cannot erase the original uncertainty');
});
