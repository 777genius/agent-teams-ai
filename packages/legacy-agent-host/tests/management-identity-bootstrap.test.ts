import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { ManagementFingerprintIdentity } from '../dist/composition/ManagementFingerprintIdentity.js';
import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { managementDigest } from '../dist/management/identity.js';
import { ManagementCommandError, storedManagementCommandSchema } from '../dist/management/commandRecords.js';
import type { ManagementCommandStore, StoredManagementCommand } from '../dist/management/commandRecords.js';
import type { SecretFingerprintKdf } from '../dist/management/secretFingerprint.js';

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
