import assert from 'node:assert/strict';
import { test } from 'node:test';

import { assertManagementTarget } from '../dist/management/commandRecords.js';
import { deriveProtectedMaterialFingerprint } from '../dist/management/deriveProtectedMaterialFingerprint.js';
import { PreparedManagementTarget } from '../dist/management/PreparedManagementTarget.js';
import { PreparedManagementTargets } from '../dist/management/PreparedManagementTargets.js';
import { deriveSecretFingerprint } from '../dist/management/secretFingerprint.js';
import type { CapturedHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import type { OpenCodeManagementProfile } from '../dist/management/profile.js';
import type { SecretFingerprintKdf } from '../dist/management/secretFingerprint.js';

const descriptor: SecretFingerprintKdf = { version: 1, salt: '19'.repeat(16) };
const current = () => {};
const profile = (): OpenCodeManagementProfile => ({
  provider: 'opencode', profileId: 'TEST-profile', configRevision: 'TEST-revision',
  accountBinding: 'TEST-account', cwd: '/TEST/workspace',
  executable: { path: '/TEST/opencode', sha256: 'a'.repeat(64) },
  environment: { HOME: '/TEST/home', XDG_CONFIG_HOME: '/TEST/config',
    XDG_DATA_HOME: '/TEST/data', XDG_CACHE_HOME: '/TEST/cache', TEST_SECRET: 'TEST-secret-first' },
  endpoint: 'http://127.0.0.1:12456', timeoutMs: 1000,
});
const coordinates = () => ({
  resourceId: 'b'.repeat(64),
  directories: { HOME: { path: '/TEST/home', dev: 1, ino: 7 },
    XDG_DATA_HOME: { path: '/TEST/data', dev: 1, ino: 8 } },
});
const header = (check = current): CapturedHostFingerprintIdentity => ({
  value: { schemaVersion: 1, ownerId: 'TEST-owner', profileId: 'TEST-host', fingerprintKdf: descriptor },
  assertCurrent: check,
});

test('protected small material uses the original direct raw derivation and descriptor', async () => {
  const value = { domain: 'TEST-material', settings: { apiKey: 'TEST-never-a-real-key', z: 3 } };
  const expected = await deriveSecretFingerprint(value, descriptor);
  assert.deepEqual(await deriveProtectedMaterialFingerprint(value, descriptor, current), expected);
  const reordered = { settings: { z: 3, apiKey: 'TEST-never-a-real-key' }, domain: 'TEST-material' };
  assert.deepEqual(await deriveProtectedMaterialFingerprint(reordered, descriptor, current), expected);
});

test('large private material does not acquire the primitive queue permanent input limit', async () => {
  const value = { domain: 'TEST-large-private-profile', data: 'X'.repeat(9 * 1024 * 1024) };
  await assert.rejects(deriveSecretFingerprint(value, descriptor), { code: 'busy' });
  const first = await deriveProtectedMaterialFingerprint(value, descriptor, current);
  const second = await deriveProtectedMaterialFingerprint(value, descriptor, current);
  assert.deepEqual(second, first);
  const changed = { ...value, data: value.data.slice(0, -1) + 'Y' };
  assert.notEqual((await deriveProtectedMaterialFingerprint(changed, descriptor, current)).fingerprint,
    first.fingerprint);
  assert.deepEqual(first.fingerprintKdf, descriptor);
});

test('large-material derivation stops at the original guard before another chunk can start', async () => {
  let valid = true;
  const check = () => { if (!valid) throw new Error('TEST-original-lost'); };
  const pending = deriveProtectedMaterialFingerprint('X'.repeat(9 * 1024 * 1024), descriptor, check);
  valid = false;
  await assert.rejects(pending, /TEST-original-lost/u);
});

test('prepared target binds secret-only drift while preserving the existing account resource fence', async () => {
  const firstProfile = profile(), secondProfile = profile();
  secondProfile.environment.TEST_SECRET = 'TEST-secret-second';
  const first = await PreparedManagementTarget.create(firstProfile, coordinates(), descriptor, current);
  const second = await PreparedManagementTarget.create(secondProfile, coordinates(), descriptor, current);
  assert.notEqual(first.target.selectionDigest, second.target.selectionDigest);
  assert.equal(first.target.resourceId, second.target.resourceId);
  assert.deepEqual(first.target.selectionFingerprintKdf, descriptor);
  assert.throws(() => assertManagementTarget(first.target, second.target), { code: 'conflict' });
  const publicTarget = JSON.stringify(first.target);
  assert.equal(publicTarget.includes('TEST-secret'), false);
  assert.equal(publicTarget.includes('TEST/home'), false);
});

test('same descriptor and full original bytes reproduce a cold target without fresh salt', async () => {
  const first = await PreparedManagementTarget.create(profile(), coordinates(), descriptor, current);
  const reopened = await PreparedManagementTarget.create(profile(), coordinates(),
    structuredClone(descriptor), current);
  assert.deepEqual(reopened.target, first.target);
  const replacement = await PreparedManagementTarget.create(profile(), coordinates(),
    { version: 1, salt: '29'.repeat(16) }, current);
  assert.notEqual(replacement.target.selectionDigest, first.target.selectionDigest);
  assert.throws(() => assertManagementTarget(first.target, replacement.target), { code: 'conflict' });
  const { selectionFingerprintKdf: _descriptor, ...legacy } = first.target;
  assert.throws(() => assertManagementTarget(legacy, first.target), { code: 'conflict' });
});

test('raw input drift during crypto refuses the prepared target', async () => {
  const selected = profile();
  const pending = PreparedManagementTarget.create(selected, coordinates(), descriptor, current);
  selected.environment.TEST_SECRET = 'TEST-replaced-during-crypto';
  await assert.rejects(pending, { code: 'held' });
});

test('prepared target retains observed writer loss and rejects a foreign caller without retargeting', async () => {
  let valid = true;
  const check = () => { if (!valid) throw new Error('TEST-writer-lost'); };
  const selected = profile();
  const prepared = await PreparedManagementTarget.create(selected, coordinates(), descriptor, check);
  const foreign = profile();
  foreign.environment.TEST_SECRET = 'TEST-foreign';
  assert.throws(() => prepared.assertMatches(foreign), { code: 'conflict' });
  prepared.assertMatches(selected);
  valid = false;
  assert.throws(() => prepared.assertCurrent(), /TEST-writer-lost/u);
  valid = true;
  assert.throws(() => prepared.assertCurrent(), { code: 'held' });
});

test('shared preparation survives one cancelled waiter without retaining its operation guard', async () => {
  let operationCurrent = true, headerReads = 0;
  const selected = profile();
  const identities = new PreparedManagementTargets(() => { headerReads++; return header(); });
  const operation = () => { if (!operationCurrent) throw new Error('TEST-operation-cancelled'); };
  const pending = identities.prepare(selected, coordinates, current, operation);
  const survivor = identities.prepare(selected, coordinates, current, current);
  operationCurrent = false;
  await assert.rejects(pending, { code: 'held' });
  const prepared = await survivor;
  assert.equal(headerReads, 1);
  assert.equal(identities.current(selected), prepared);
  prepared.assertCurrent();
});

test('prepared target rechecks fresh physical directories and never heals observed replacement', async () => {
  const selected = profile(), observed = coordinates();
  const identities = new PreparedManagementTargets(() => header());
  const prepared = await identities.prepare(selected, () => structuredClone(observed), current, current);
  observed.directories.XDG_DATA_HOME.ino++;
  assert.throws(() => prepared.assertCurrent(), { code: 'held' });
  observed.directories.XDG_DATA_HOME.ino--;
  assert.throws(() => identities.current(selected), { code: 'held' });
});

test('same profile id cannot join a different raw profile while preparation is pending', async () => {
  const selected = profile(), foreign = profile();
  foreign.environment.TEST_SECRET = 'TEST-other-original';
  const identities = new PreparedManagementTargets(() => header());
  const pending = identities.prepare(selected, coordinates, current, current);
  await assert.rejects(identities.prepare(foreign, coordinates, current, current), { code: 'conflict' });
  const prepared = await pending;
  assert.equal(identities.current(selected), prepared);
});

test('a cancelled sole waiter cannot finish more chunks or publish a reusable target', async () => {
  let operationCurrent = true;
  const selected = profile();
  for (let index = 0; index < 145; index++)
    selected.environment['TEST_LARGE_' + index] = 'X'.repeat(64 * 1024);
  const identities = new PreparedManagementTargets(() => header());
  const pending = identities.prepare(selected, coordinates, current, () => {
    if (!operationCurrent) throw new Error('TEST-cancelled');
  });
  operationCurrent = false;
  await assert.rejects(pending, { code: 'held' });
  assert.throws(() => identities.current(selected), { code: 'held' });
});

test('readiness mechanism preserves identity-independent equality while selection remains exact', async () => {
  const firstProfile = profile(), nextProfile = profile();
  nextProfile.profileId = 'TEST-profile-next';
  nextProfile.configRevision = 'TEST-revision-next';
  const first = await PreparedManagementTarget.create(firstProfile, coordinates(), descriptor, current);
  const nextCoordinates = coordinates();
  nextCoordinates.directories.HOME.ino++;
  const next = await PreparedManagementTarget.create(nextProfile, nextCoordinates, descriptor, current);
  assert.notEqual(first.target.selectionDigest, next.target.selectionDigest);
  assert.equal(first.mechanismDigest, next.mechanismDigest);
  nextProfile.environment.TEST_SECRET = 'TEST-other-secret';
  const changed = await PreparedManagementTarget.create(nextProfile, nextCoordinates, descriptor, current);
  assert.notEqual(first.mechanismDigest, changed.mechanismDigest);
});

test('a surviving waiter cannot revive another caller after its original guard failed once', async () => {
  const targets = new PreparedManagementTargets(() => header());
  const raw = profile(), observed = Promise.withResolvers<void>();
  let failOnce = false;
  const firstGuard = () => {
    if (failOnce) {
      failOnce = false;
      observed.resolve();
      throw new Error('TEST-original-temporarily-unavailable');
    }
  };
  const first = targets.prepare(raw, coordinates, current, firstGuard);
  const surviving = targets.prepare(raw, coordinates, current, current);
  failOnce = true;
  const rejected = assert.rejects(first, { code: 'held' });
  await observed.promise;
  const proof = await surviving;
  await rejected;
  assert.equal(targets.current(raw), proof);
  proof.assertCurrent();
});

test('two preparations using the same live callback retain independent waiter lifetimes', async () => {
  const targets = new PreparedManagementTargets(() => header());
  const raw = profile();
  const [first, second] = await Promise.all([
    targets.prepare(raw, coordinates, current, current),
    targets.prepare(raw, coordinates, current, current),
  ]);
  assert.equal(first, second);
  first.assertMatches(raw);
});
