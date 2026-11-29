import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { ManagementFingerprintIdentity } from '../dist/composition/ManagementFingerprintIdentity.js';
import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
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
