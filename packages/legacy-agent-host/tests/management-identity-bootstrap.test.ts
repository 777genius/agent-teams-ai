import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PassThrough } from 'node:stream';

import { ManagementFingerprintIdentity } from '../dist/composition/ManagementFingerprintIdentity.js';
import { createTeamHost } from '../dist/composition/TeamHost.js';
import { createHostProviderManagementComposition } from '../dist/composition/createHostProviderManagementComposition.js';
import { ProviderManagementCoordinator } from '../dist/composition/ProviderManagementCoordinator.js';
import { captureOpenCodeManagementCoordinates } from '../dist/composition/captureOpenCodeManagementCoordinates.js';
import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { acquireProfileWriterLease } from '../dist/adapters/profile/ProfileWriterLease.js';
import { managementDigest } from '../dist/management/identity.js';
import { passGuard, withVerificationPass } from '../dist/adapters/fs/verificationPass.js';
import { ManagementCommandError, storedManagementCommandSchema } from '../dist/management/commandRecords.js';
import * as originalReads from '../dist/management/readLegacyManagementTarget.js';
import type { ManagementCommandStore, StoredManagementCommand } from '../dist/management/commandRecords.js';
import type { SecretFingerprintKdf } from '../dist/management/secretFingerprint.js';
import type { ProviderManagementProfile } from '../dist/management/profile.js';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';

const owner = { ownerId: 'TEST-owner', profileId: 'TEST-profile' };
const current = () => {};
function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'TEST-management-identity-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const rows: StoredManagementCommand[] = [];
  const store: ManagementCommandStore = {
    list: () => structuredClone(rows),
    read: id => structuredClone(rows.find(row => row.commandId === id)),
    write: value => { rows.push(storedManagementCommandSchema.parse(value)); },
  };
  return { root, rows, store, file: join(root, '.host-fingerprint-identity.json') };
}
function retained(descriptor?: SecretFingerprintKdf): StoredManagementCommand {
  return storedManagementCommandSchema.parse({
    schemaVersion: 1, kind: 'credential.forget',
    commandId: 'TEST-command', providerId: 'TEST-provider',
    profileId: 'TEST-management-profile', configRevision: 'TEST-revision',
    selectionDigest: '1'.repeat(64), resourceId: '2'.repeat(64), fingerprint: '3'.repeat(64),
    ...(descriptor ? { selectionFingerprintKdf: descriptor } : {}),
    phase: 'completed', resourceHeld: false, finishedAtMs: 1,
  });
}

test('Host bootstrap and cold metadata retain one original descriptor without rewriting it', t => {
  const f = fixture(t);
  const identity = new ManagementFingerprintIdentity(f.root, owner, current, f.store);
  identity.initialize();
  const first = identity.capture();
  const original = readFileSync(f.file);
  f.rows.push(retained(first.value.fingerprintKdf));
  const cold = new ManagementFingerprintIdentity(f.root, owner, current, f.store);
  cold.initialize();
  assert.deepEqual(cold.capture().value, first.value);
  assert.deepEqual(readFileSync(f.file), original);
  assert.deepEqual(readdirSync(f.root), ['.host-fingerprint-identity.json']);
});

test('a missing header referenced by a protected original is never reminted on cold startup', t => {
  const f = fixture(t);
  const initial = new FileHostFingerprintIdentity(f.root, owner, current).createInitial(current);
  f.rows.push(retained(initial.value.fingerprintKdf));
  unlinkSync(f.file);
  const cold = new ManagementFingerprintIdentity(f.root, owner, current, f.store);
  cold.initialize();
  assert.throws(() => cold.capture(), { code: 'held' });
  assert.equal(existsSync(f.file), false);
  assert.equal(f.rows.length, 1);
});

test('a physically valid replacement header cannot qualify a different retained descriptor', t => {
  const f = fixture(t);
  const initial = new FileHostFingerprintIdentity(f.root, owner, current).createInitial(current);
  const salt = initial.value.fingerprintKdf.salt;
  f.rows.push(retained({ version: 1, salt: (salt[0] === '0' ? '1' : '0') + salt.slice(1) }));
  const bytes = readFileSync(f.file);
  const cold = new ManagementFingerprintIdentity(f.root, owner, current, f.store);
  cold.initialize();
  assert.throws(() => cold.capture(), { code: 'held' });
  assert.deepEqual(readFileSync(f.file), bytes);
});

test('source namespace ineligibility refuses first creation and remains observed after recovery', t => {
  const f = fixture(t);
  let eligible = false;
  const identity = new ManagementFingerprintIdentity(f.root, owner, current, f.store, () => {
    if (!eligible) throw new ManagementCommandError('held');
  });
  identity.initialize();
  assert.equal(existsSync(f.file), false);
  eligible = true;
  assert.throws(() => identity.capture(), { code: 'held' });
  assert.equal(existsSync(f.file), false);
});

test('retained markerless receipts allow first protected identity without changing their contents', t => {
  const f = fixture(t), row = retained();
  f.rows.push(row);
  const identity = new ManagementFingerprintIdentity(f.root, owner, current, f.store);
  identity.initialize();
  assert.equal(identity.capture().value.ownerId, owner.ownerId);
  assert.deepEqual(f.store.read(row.commandId), row);
  assert.equal(f.rows[0]!.selectionFingerprintKdf, undefined);
});

test('a retained Runtime namespace defers its census and header creation until protected work', t => {
  const f = fixture(t);
  let histories = 0;
  const identity = new ManagementFingerprintIdentity(f.root, owner, current, f.store, current, descriptor => {
    histories++;
    assert.equal(descriptor, undefined);
  });
  identity.initialize(() => true);
  assert.equal(histories, 0);
  assert.equal(existsSync(f.file), false);
  const initial = identity.capture();
  assert.equal(histories, 1);
  const bytes = readFileSync(f.file);
  assert.deepEqual(identity.capture().value, initial.value);
  assert.equal(histories, 1);
  assert.deepEqual(readFileSync(f.file), bytes);
});

test('deferred protected Runtime history refuses missing-header recreation before any write', t => {
  const f = fixture(t);
  let histories = 0;
  const identity = new ManagementFingerprintIdentity(f.root, owner, current, f.store, current, descriptor => {
    histories++;
    assert.equal(descriptor, undefined);
    throw new ManagementCommandError('held');
  });
  identity.initialize(() => true);
  assert.equal(histories, 0);
  assert.throws(() => identity.capture(), { code: 'held' });
  assert.throws(() => identity.capture(), { code: 'held' });
  assert.equal(histories, 1);
  assert.deepEqual(readdirSync(f.root), []);
});

test('an existing descriptor is pinned before the deferred Runtime history comparison', t => {
  const f = fixture(t);
  const initial = new FileHostFingerprintIdentity(f.root, owner, current).createInitial(current);
  const bytes = readFileSync(f.file);
  let histories = 0;
  const identity = new ManagementFingerprintIdentity(f.root, owner, current, f.store, current, descriptor => {
    histories++;
    assert.deepEqual(descriptor, initial.value.fingerprintKdf);
    throw new ManagementCommandError('held');
  });
  identity.initialize(() => true);
  assert.equal(histories, 0);
  assert.throws(() => identity.capture(), { code: 'held' });
  assert.throws(() => identity.capture(), { code: 'held' });
  assert.equal(histories, 1);
  assert.deepEqual(readFileSync(f.file), bytes);
});

test('an invalid retained Runtime namespace keeps bootstrap cleanup available but holds protected work', t => {
  const f = fixture(t), row = retained();
  f.rows.push(row);
  const identity = new ManagementFingerprintIdentity(f.root, owner, current, f.store);
  assert.doesNotThrow(() => identity.initialize(() => { throw new ManagementCommandError('held'); }));
  assert.deepEqual(f.store.read(row.commandId), row);
  assert.throws(() => identity.capture(), { code: 'held' });
  assert.equal(existsSync(f.file), false);
});

function physicalFixture(t: TestContext) {
  const f = fixture(t);
  const header = new FileHostFingerprintIdentity(f.root, owner, current).createInitial(current);
  const store = new FileManagementCommandStore(f.root);
  const first = retained(header.value.fingerprintKdf);
  const second = storedManagementCommandSchema.parse({ ...first, commandId: 'TEST-second-command' });
  store.write(first); store.write(second);
  const path = (row: StoredManagementCommand) =>
    join(f.root, 'management-commands', managementDigest(row.commandId) + '.json');
  const bytes = () => [f.file, path(first), path(second)].map(file => readFileSync(file));
  return { ...f, store, header, first, second, path, bytes };
}

function readProfile(root: string): ProviderManagementProfile {
  return {
    provider: 'opencode',
    profileId: 'TEST-management-profile',
    configRevision: 'TEST-revision',
    accountBinding: 'TEST-account',
    cwd: realpathSync(root),
    executable: { path: realpathSync(process.execPath), sha256: 'a'.repeat(64) },
    environment: { HOME: root, XDG_CONFIG_HOME: root, XDG_DATA_HOME: root, XDG_CACHE_HOME: root },
    endpoint: 'http://127.0.0.1:12345',
    timeoutMs: 1000,
  };
}

for (const loss of ['lease', 'header', 'root'] as const) {
  test(
    'shared original Header survives admission seal but retains actual ' + loss + ' loss',
    async (t) => {
      const f = fixture(t),
        profile = readProfile(f.root);
      let admitted = true,
        lease = true;
      const host: TeamHostProfile = {
        schemaVersion: 1,
        principalId: 'TEST-human',
        teams: [],
        management: [profile],
        owner: {
          ...owner,
          revision: 'TEST-host-revision',
          storageRoot: f.root,
          protocolVersion: 1,
          buildId: 'TEST-build',
          nodeSha256: 'b'.repeat(64),
          hostEntrySha256: 'c'.repeat(64),
        },
      };
      const composition = createHostProviderManagementComposition(
        host,
        () => {
          if (!admitted) throw new ManagementCommandError('held');
        },
        () => {},
        undefined,
        () => {
          if (!lease) throw new ManagementCommandError('held');
        }
      );
      t.after(async () => {
        await Promise.allSettled([composition.management?.close(), composition.sources?.close()]);
      });
      const proof = composition.captureFingerprintIdentity(),
        bytes = readFileSync(f.file);
      admitted = false;
      proof.assertCurrent();
      assert.throws(() => composition.captureFingerprintIdentity(), { code: 'held' });
      proof.assertCurrent();
      const moved = loss === 'root' ? f.root + '-original' : f.file + '.original';
      if (loss === 'lease') lease = false;
      else renameSync(loss === 'root' ? f.root : f.file, moved);
      try {
        assert.throws(() => proof.assertCurrent());
      } finally {
        if (loss === 'lease') lease = true;
        else renameSync(moved, loss === 'root' ? f.root : f.file);
      }
      assert.throws(
        () => proof.assertCurrent(),
        'restoration cannot heal the same physical Header proof'
      );
      admitted = true;
      assert.throws(() => composition.captureFingerprintIdentity());
      assert.deepEqual(readFileSync(f.file), bytes);
    }
  );
}

test(
  'an external fresh identity cannot borrow a fallback original reader',
  { timeout: 15000 },
  async (t) => {
    const f = fixture(t),
      profile = readProfile(f.root),
      store = new FileManagementCommandStore(f.root);
    const identity = new ManagementFingerprintIdentity(f.root, owner, current, store);
    const owners: ProviderManagementCoordinator[] = [];
    const open = (paired: boolean) => {
      const coordinator = new ProviderManagementCoordinator([profile], current, f.root, {
        captureFingerprintIdentity: () => identity.capture(),
        ...(paired ? { originalFingerprintIdentity: identity } : {}),
      });
      owners.push(coordinator);
      return coordinator;
    };
    t.after(async () => {
      await Promise.allSettled(owners.map((coordinator) => coordinator.close()));
    });
    const fresh = open(true),
      target = await fresh.prepareProfileTarget(profile, current);
    const row = { ...retained(target.fingerprintKdf), ...target.target };
    store.write(row);
    const bytes = readFileSync(f.file),
      input = {
        commandId: row.commandId,
        profileId: row.profileId,
        configRevision: row.configRevision,
      };
    const unpaired = open(false);
    assert.throws(() => unpaired.credentials.lookup(input), { code: 'held' });
    assert.equal(open(true).credentials.lookup(input)?.commandId, row.commandId);
    assert.deepEqual(readFileSync(f.file), bytes);
  }
);

test('cold markerless credential metadata uses its actual namespace and receipt without requalifying material', async t => {
  const f = fixture(t), profile = readProfile(f.root), store = new FileManagementCommandStore(f.root);
  if (profile.provider !== 'opencode') assert.fail('TEST OpenCode profile required');
  const coordinates = captureOpenCodeManagementCoordinates(profile);
  const command = { commandId: 'TEST-markerless-credential', profileId: profile.profileId,
    configRevision: profile.configRevision, providerId: 'TEST-provider', kind: 'credential.set', key: 'TEST-same-key' };
  const row = storedManagementCommandSchema.parse({
    schemaVersion: 1, commandId: command.commandId, profileId: profile.profileId,
    configRevision: profile.configRevision, providerId: command.providerId, kind: command.kind,
    selectionDigest: managementDigest({ profile, directories: coordinates.directories }),
    resourceId: coordinates.resourceId, fingerprint: managementDigest(command), phase: 'held', resourceHeld: true,
  });
  store.write(row);
  const path = join(f.root, 'management-commands', managementDigest(row.commandId) + '.json');
  const bytes = readFileSync(path);
  const derive = t.mock.method(crypto, 'scrypt', () => assert.fail('historical metadata cannot derive material'));
  syncBuiltinESMExports();
  t.after(() => { derive.mock.restore(); syncBuiltinESMExports(); });
  const coordinator = new ProviderManagementCoordinator([profile], current, f.root, {
    captureFingerprintIdentity: () => assert.fail('historical metadata cannot mint a Header'),
    createProcess: () => assert.fail('historical metadata cannot launch native work'),
  });
  t.after(() => assert.rejects(coordinator.close(), { code: 'held' }));
  const input = { commandId: row.commandId, profileId: row.profileId, configRevision: row.configRevision };
  const receipt = coordinator.credentials.lookup(input);
  assert.equal(receipt?.phase, 'held');
  assert.deepEqual(coordinator.credentials.pending({ profileId: row.profileId,
    configRevision: row.configRevision, providerId: row.providerId }), receipt);
  await assert.rejects(coordinator.credentials.resume(command), { code: 'held' });
  assert.deepEqual(readFileSync(path), bytes);
  assert.equal(existsSync(f.file), false);
  store.write({ ...row, resourceId: 'f'.repeat(64) });
  const foreign = readFileSync(path);
  assert.throws(() => coordinator.credentials.lookup(input), { code: 'conflict' });
  assert.deepEqual(readFileSync(path), foreign, 'a different namespace is not rewritten or adopted');
  assert.equal(existsSync(f.file), false);
  assert.equal(derive.mock.callCount(), 0);
});

test('original read observation keeps receipt loss local and namespace progress separate', (t) => {
  const f = physicalFixture(t),
    bytes = f.bytes(),
    profile = readProfile(f.root);
  const identity = new ManagementFingerprintIdentity(f.root, owner, current, f.store);
  const namespace = originalReads.observeManagementNamespace(
    profile,
    () => {
      const { dev, ino } = statSync(f.root);
      return { resourceId: f.first.resourceId, directories: { path: f.root, dev, ino } };
    },
    current
  );
  const capture = (row: StoredManagementCommand) =>
    originalReads.captureOriginalManagementRead({
      input: row,
      original: row,
      namespace,
      store: f.store,
      identity,
      assertCurrent: current,
    });
  const first = capture(f.first),
    second = capture(f.second);
  unlinkSync(f.path(f.first));
  assert.throws(() => first.assertOriginal(), { code: 'held' });
  writeFileSync(f.path(f.first), bytes[1]!, { mode: 0o600 });
  assert.throws(() => first.assertNamespace(), { code: 'held' });
  second.assertOriginal();
  assert.equal(f.second.kind, 'credential.forget');
  if (f.second.kind !== 'credential.forget') assert.fail('TEST credential fixture changed');
  f.store.write({ ...f.second, finishedAtMs: 2 });
  second.assertNamespace();
  assert.throws(() => second.assertOriginal(), { code: 'held' });
  assert.throws(() => second.assertNamespace(), { code: 'held' });
  const changed = f.store.read(f.second.commandId);
  assert.ok(changed);
  capture(changed).assertOriginal();
});

test('original namespace checks require synchronous completion and reject copied Header proofs', (t) => {
  const f = physicalFixture(t),
    profile = readProfile(f.root);
  const coordinates = () => ({ resourceId: f.first.resourceId, directories: { path: f.root } });
  for (const result of [false, Promise.reject(new Error('TEST unfinished guard'))])
    assert.throws(
      () => originalReads.observeManagementNamespace(profile, coordinates, () => result),
      { code: 'held' }
    );
  const namespace = originalReads.observeManagementNamespace(profile, coordinates, current);
  const identity = new ManagementFingerprintIdentity(f.root, owner, current, f.store);
  assert.throws(
    () =>
      originalReads.captureOriginalManagementRead({
        input: f.first,
        original: f.first,
        namespace,
        store: f.store,
        assertCurrent: current,
        identity: {
          observeExistingHeader: (descriptor) => identity.observeExistingHeader(descriptor),
          captureOriginal: (row) => {
            const proof = identity.captureOriginal(row);
            return { value: structuredClone(proof.value), assertCurrent: proof.assertCurrent };
          },
        },
      }),
    { code: 'held' }
  );
  identity.captureOriginal(f.second).assertCurrent();
});

test('checking-only Header and receipt observations do not census, derive, create or rewrite', t => {
  const f = physicalFixture(t), original = f.bytes();
  let reads = 0;
  const commands: ManagementCommandStore = {
    read: id => { reads++; return f.store.read(id); },
    list: () => { throw new Error('Unexpected original census'); },
    write: () => { throw new Error('Unexpected original write'); },
  };
  const forbidden = () => { throw new Error('Unexpected fresh admission'); };
  const identity = new ManagementFingerprintIdentity(f.root, owner, current, commands, forbidden, forbidden);
  const header = identity.observeExistingHeader(f.header.value.fingerprintKdf);
  assert.deepEqual(header.value, f.header.value);
  header.assertCurrent();
  assert.equal(reads, 0);
  const receipt = identity.captureOriginal(f.first);
  receipt.assertCurrent();
  assert.deepEqual(receipt.value, header.value);
  assert.ok(reads > 0, 'the full canonical receipt is read rather than trusting the caller DTO');
  assert.deepEqual(f.bytes(), original);
});

for (const boundary of ['read', 'readCanonical', 'caller'] as const) {
  test('receipt closing Header observes loss during ' + boundary + ' work and remains retired', t => {
    const f = physicalFixture(t), bytes = f.bytes(), parked = f.file + '.parked';
    let armed = false, changed = false;
    const moveHeader = () => {
      if (!armed || changed) return;
      renameSync(f.file, parked);
      changed = true;
    };
    const commands: ManagementCommandStore = {
      read(id) {
        const row = f.store.read(id);
        if (boundary === 'read') moveHeader();
        return row;
      },
      ...(boundary === 'readCanonical' ? { readCanonical(id: string) {
        const form = f.store.readCanonical(id);
        moveHeader();
        return form;
      } } : {}),
      list: () => f.store.list(),
      write: row => f.store.write(row),
    };
    const saved = { ...f.first };
    if (boundary === 'caller') Object.defineProperty(saved, 'commandId', {
      enumerable: true,
      get() { moveHeader(); return f.first.commandId; },
    });
    const identity = new ManagementFingerprintIdentity(f.root, owner, current, commands);
    const captured = identity.captureOriginal(saved);
    armed = true;
    try { assert.throws(() => captured.assertCurrent(), { code: 'held' }); }
    finally {
      armed = false;
      if (changed) renameSync(parked, f.file);
    }
    assert.equal(changed, true);
    assert.throws(() => captured.assertCurrent(), { code: 'held' });
    assert.throws(() => identity.captureOriginal(f.second));
    new ManagementFingerprintIdentity(f.root, owner, current, f.store)
      .captureOriginal(f.second).assertCurrent();
    assert.deepEqual(f.bytes(), bytes);
  });
}

test('an enclosing guard repeats generic receipt work and retains its second observed Header loss', t => {
  const f = physicalFixture(t), bytes = f.bytes(), parked = f.file + '.parked';
  let reads = 0, retire = false, changed = false;
  const commands: ManagementCommandStore = {
    read(id) {
      reads++;
      const row = f.store.read(id);
      if (retire && !changed) { renameSync(f.file, parked); changed = true; }
      return row;
    },
    list: () => f.store.list(),
    write: row => f.store.write(row),
  };
  const identity = new ManagementFingerprintIdentity(f.root, owner, current, commands);
  const captured = identity.captureOriginal(f.first), enclosing = {};
  reads = 0;
  try {
    withVerificationPass(() => {
      passGuard(enclosing, captured.assertCurrent);
      assert.equal(reads, 1);
      retire = true;
      assert.throws(() => passGuard(enclosing, captured.assertCurrent), { code: 'held' });
    });
  } finally {
    retire = false;
    if (changed) renameSync(parked, f.file);
  }
  assert.equal(reads, 2);
  assert.equal(changed, true);
  assert.throws(() => captured.assertCurrent(), { code: 'held' });
  assert.throws(() => identity.captureOriginal(f.second));
  new ManagementFingerprintIdentity(f.root, owner, current, f.store)
    .captureOriginal(f.second).assertCurrent();
  assert.deepEqual(f.bytes(), bytes);
});

test('foreign Header descriptors and caller receipts do not poison another original', t => {
  const f = physicalFixture(t), original = f.bytes();
  const identity = new ManagementFingerprintIdentity(f.root, owner, current, f.store);
  const salt = f.header.value.fingerprintKdf.salt;
  const foreign = { version: 1 as const, salt: (salt[0] === '0' ? '1' : '0') + salt.slice(1) };
  assert.throws(() => identity.observeExistingHeader(foreign), { code: 'held' });
  assert.throws(() => identity.captureOriginal({ ...f.first, fingerprint: '4'.repeat(64) }), { code: 'held' });
  assert.throws(() => identity.captureOriginal(retained()), { code: 'held' });
  const copiedDescriptor = { ...f.header.value.fingerprintKdf };
  const observation = identity.observeExistingHeader(copiedDescriptor);
  copiedDescriptor.salt = foreign.salt;
  assert.throws(() => observation.assertCurrent(), { code: 'held' });
  copiedDescriptor.salt = salt;
  assert.throws(() => observation.assertCurrent(), { code: 'held' });
  identity.captureOriginal(f.second).assertCurrent();
  identity.observeExistingHeader(f.header.value.fingerprintKdf).assertCurrent();
  assert.deepEqual(f.bytes(), original);
});

for (const loss of ['deleted', 'replaced'] as const) {
  test(loss + ' original receipt stays retired after restoration without retiring another receipt', t => {
    const f = physicalFixture(t), original = f.bytes();
    const identity = new ManagementFingerprintIdentity(f.root, owner, current, f.store);
    const first = identity.captureOriginal(f.first), second = identity.captureOriginal(f.second);
    if (loss === 'deleted') unlinkSync(f.path(f.first));
    else f.store.write({ ...f.first, fingerprint: '4'.repeat(64) });
    assert.throws(() => first.assertCurrent(), { code: 'held' });
    writeFileSync(f.path(f.first), original[1]!, { mode: 0o600 });
    assert.throws(() => first.assertCurrent(), { code: 'held' });
    second.assertCurrent();
    identity.captureOriginal(f.second).assertCurrent();
    assert.deepEqual(f.bytes(), original);
  });
}

test('physical Header loss stays sticky for the same owner even when the original file returns', t => {
  const f = physicalFixture(t), original = f.bytes();
  const identity = new ManagementFingerprintIdentity(f.root, owner, current, f.store);
  const captured = identity.captureOriginal(f.first), moved = f.file + '.moved';
  renameSync(f.file, moved);
  try { assert.throws(() => captured.assertCurrent()); }
  finally { renameSync(moved, f.file); }
  assert.throws(() => captured.assertCurrent());
  assert.throws(() => identity.captureOriginal(f.second));
  assert.throws(() => identity.observeExistingHeader(f.header.value.fingerprintKdf));
  assert.throws(() => identity.capture());
  new ManagementFingerprintIdentity(f.root, owner, current, f.store).captureOriginal(f.second).assertCurrent();
  assert.deepEqual(f.bytes(), original);
});

test('fresh history admission failure leaves valid checking-only originals readable', t => {
  const f = physicalFixture(t), original = f.bytes();
  let histories = 0;
  const identity = new ManagementFingerprintIdentity(f.root, owner, current, f.store, current, () => {
    histories++;
    throw new ManagementCommandError('held');
  });
  identity.initialize();
  assert.throws(() => identity.capture(), { code: 'held' });
  identity.captureOriginal(f.first).assertCurrent();
  identity.observeExistingHeader(f.header.value.fingerprintKdf).assertCurrent();
  assert.equal(histories, 1);
  assert.deepEqual(f.bytes(), original);
});

test('an absent required Header is never minted or healed by checking-only observation', t => {
  const f = physicalFixture(t), original = f.bytes(), moved = f.file + '.moved';
  let creations = 0;
  const identity = new ManagementFingerprintIdentity(f.root, owner, current, f.store, () => { creations++; });
  renameSync(f.file, moved);
  try {
    assert.throws(() => identity.observeExistingHeader(f.header.value.fingerprintKdf), { code: 'held' });
    assert.equal(existsSync(f.file), false);
  } finally { renameSync(moved, f.file); }
  assert.throws(() => identity.captureOriginal(f.first), { code: 'held' });
  assert.throws(() => identity.capture(), { code: 'held' });
  assert.equal(creations, 0);
  assert.deepEqual(f.bytes(), original);
});

for (const method of ['header', 'receipt'] as const) test(method + ' root failure before a usable File owner cannot be healed', t => {
  const f = physicalFixture(t), original = f.bytes(), moved = f.root + '-moved';
  const identity = new ManagementFingerprintIdentity(f.root, owner, current, f.store);
  renameSync(f.root, moved);
  try { assert.throws(() => method === 'header'
    ? identity.observeExistingHeader(f.header.value.fingerprintKdf) : identity.captureOriginal(f.first)); }
  finally { renameSync(moved, f.root); }
  assert.throws(() => identity.captureOriginal(f.first), { code: 'held' });
  assert.throws(() => identity.capture(), { code: 'held' });
  assert.deepEqual(f.bytes(), original);
});

test('an issued receipt observes root loss on the same Header owner before its canonical read', t => {
  const f = physicalFixture(t), original = f.bytes(), moved = f.root + '-moved';
  const identity = new ManagementFingerprintIdentity(f.root, owner, current, f.store);
  const captured = identity.captureOriginal(f.first);
  renameSync(f.root, moved);
  try { assert.throws(() => captured.assertCurrent()); }
  finally { renameSync(moved, f.root); }
  assert.throws(() => captured.assertCurrent());
  assert.throws(() => identity.captureOriginal(f.second));
  assert.throws(() => identity.observeExistingHeader(f.header.value.fingerprintKdf));
  assert.deepEqual(f.bytes(), original);
});

test('writer loss observed before Header capture remains sticky after writer recovery', t => {
  const f = physicalFixture(t), original = f.bytes();
  let live = false;
  const identity = new ManagementFingerprintIdentity(f.root, owner, () => {
    if (!live) throw new ManagementCommandError('held');
  }, f.store);
  assert.throws(() => identity.observeExistingHeader(f.header.value.fingerprintKdf), { code: 'held' });
  live = true;
  assert.throws(() => identity.captureOriginal(f.first), { code: 'held' });
  assert.throws(() => identity.capture(), { code: 'held' });
  assert.deepEqual(f.bytes(), original);
});

/** Runs of one composite guard around two original checks inside a single verification pass. */
function sharedOriginalRuns(
  proof: { assertCurrent(): void },
  between: () => void = () => {}
): number {
  const guard = {};
  let runs = 0;
  const check = () =>
    passGuard(guard, () => {
      runs++;
      proof.assertCurrent();
    });
  withVerificationPass(() => {
    check();
    between();
    check();
  });
  return runs;
}

/** The Host's own writer check: the `assertCurrent` of an actually acquired lease on `root`. */
function hostWriter(t: TestContext, root: string) {
  const lease = acquireProfileWriterLease(realpathSync(root));
  t.after(() => {
    try { lease.release(); } catch { /* the TEST root may already be removed */ }
  });
  return lease.assertCurrent;
}

test('only the Host-created genuine store over plain retained data makes the Header original check shareable', t => {
  const f = physicalFixture(t), original = f.bytes(), writer = hostWriter(t, f.root);
  const capture = (
    commands: ManagementCommandStore,
    saved: StoredManagementCommand = f.first,
    assertWriter: () => void = writer
  ) => new ManagementFingerprintIdentity(f.root, owner, assertWriter, commands).captureOriginal(saved);
  assert.equal(sharedOriginalRuns(capture(f.store)), 1, 'the genuine store read is a Host-owned observation');
  assert.equal(sharedOriginalRuns(capture(f.store, f.first, current)), 2,
    'an injected writer keeps the opaque barrier even over the genuine store');
  assert.equal(sharedOriginalRuns(capture(f.store, f.first, () => writer())), 2,
    'a caller wrapper around the Host writer is still caller code');
  const readCanonical = FileManagementCommandStore.prototype.readCanonical;
  const mocked = t.mock.method(FileManagementCommandStore.prototype, 'readCanonical', readCanonical);
  assert.equal(sharedOriginalRuns(capture(f.store)), 2, 'a replaced prototype read method is caller code');
  mocked.mock.restore();
  assert.equal(sharedOriginalRuns(capture(f.store)), 1);
  class InjectedStore extends FileManagementCommandStore {}
  const shadowed = new FileManagementCommandStore(f.root);
  Object.defineProperty(shadowed, 'readCanonical', {
    value: (commandId: string) => FileManagementCommandStore.prototype.readCanonical.call(shadowed, commandId),
  });
  const replaced = new FileManagementCommandStore(f.root);
  Object.setPrototypeOf(replaced, Object.create(FileManagementCommandStore.prototype));
  const structural: ManagementCommandStore = {
    list: () => f.store.list(),
    read: id => f.store.read(id),
    write: value => f.store.write(value),
  };
  const injected = { subclass: new InjectedStore(f.root), shadowed, replaced, structural };
  for (const [name, store] of Object.entries(injected))
    assert.equal(sharedOriginalRuns(capture(store)), 2, `an injected ${name} store keeps its opaque barrier`);
  const vouch = t.mock.method(FileManagementCommandStore, 'isGenuine', () => true);
  assert.equal(sharedOriginalRuns(capture(structural)), 2, 'a replaced static check cannot vouch for a store');
  vouch.mock.restore();
  const accessor = { ...f.first };
  Object.defineProperty(accessor, 'phase', { enumerable: true, get: () => f.first.phase });
  assert.equal(sharedOriginalRuns(capture(f.store, accessor)), 2, 'a caller accessor keeps the opaque barrier');
  const later = structuredClone(f.first), proof = capture(f.store, later);
  assert.equal(sharedOriginalRuns(proof), 1);
  Object.defineProperty(later, 'phase', { enumerable: true, get: () => f.first.phase });
  assert.equal(sharedOriginalRuns(proof), 2, 'an accessor added after capture is opaque again');
  assert.deepEqual(f.bytes(), original);
});

test('the Team Host composes its identity with its own writer check and store, so the original check is shared', async t => {
  const f = physicalFixture(t), root = realpathSync(f.root);
  const composed: ManagementFingerprintIdentity[] = [];
  const initialize = ManagementFingerprintIdentity.prototype.initialize;
  t.mock.method(ManagementFingerprintIdentity.prototype, 'initialize', function (
    this: ManagementFingerprintIdentity,
    ...args: Parameters<typeof initialize>
  ) {
    composed.push(this);
    return initialize.apply(this, args);
  });
  const host = createTeamHost(
    {
      schemaVersion: 1,
      principalId: 'TEST-human',
      teams: [],
      management: [readProfile(root)],
      owner: {
        ...owner,
        revision: 'TEST-host-revision',
        storageRoot: root,
        protocolVersion: 1,
        buildId: 'TEST-build',
        nodeSha256: 'b'.repeat(64),
        hostEntrySha256: 'c'.repeat(64),
      },
    },
    { input: new PassThrough(), output: new PassThrough() }
  );
  try {
    assert.equal(composed.length, 1);
    // A wrapped writer check or a replaced store would silently repeat every physical read.
    assert.equal(sharedOriginalRuns(composed[0]!.captureOriginal(f.first)), 1);
  } finally {
    await host.dispose();
  }
});

test('an in-process store or Header write between two original checks in one pass keeps the second physical', t => {
  const f = physicalFixture(t);
  const proof = new ManagementFingerprintIdentity(f.root, owner, hostWriter(t, f.root), f.store)
    .captureOriginal(f.first);
  const other = mkdtempSync(join(tmpdir(), 'TEST-management-identity-other-'));
  t.after(() => rmSync(other, { recursive: true, force: true }));
  const third = storedManagementCommandSchema.parse({ ...f.first, commandId: 'TEST-third-command' });
  assert.equal(sharedOriginalRuns(proof), 1);
  assert.equal(sharedOriginalRuns(proof, () => f.store.write(third)), 2, 'a receipt write ends the shared run');
  assert.equal(
    sharedOriginalRuns(proof, () => {
      new FileHostFingerprintIdentity(other, owner, current).createInitial(current);
    }),
    2,
    'a Header write ends the shared run'
  );
  // The physical second check still observes the actual original: a changed receipt is refused.
  assert.throws(
    () =>
      sharedOriginalRuns(proof, () =>
        f.store.write(storedManagementCommandSchema.parse({ ...f.first, finishedAtMs: 2 }))
      ),
    { code: 'held' }
  );
});

test('an external Header change inside one pass is seen by the next pass, never later', t => {
  const f = physicalFixture(t);
  const proof = new ManagementFingerprintIdentity(f.root, owner, hostWriter(t, f.root), f.store)
    .captureOriginal(f.first);
  // The accepted trade-off: with no write, fence or boundary of its own, an out-of-process rename
  // between two completed guards of one pass is not seen by the reused second guard.
  assert.equal(sharedOriginalRuns(proof, () => renameSync(f.file, f.file + '.moved')), 1);
  assert.throws(() => proof.assertCurrent(), { code: 'held' }, 'the next pass observes the rename');
  renameSync(f.file + '.moved', f.file);
  assert.throws(() => proof.assertCurrent(), { code: 'held' }, 'the observed loss stays sticky');
});
