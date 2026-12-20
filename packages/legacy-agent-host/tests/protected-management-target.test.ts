import assert from 'node:assert/strict';
import { test } from 'node:test';

import { assertManagementTarget } from '../dist/management/commandRecords.js';
import { deriveProtectedMaterialFingerprint } from '../dist/management/deriveProtectedMaterialFingerprint.js';
import { PreparedManagementTarget } from '../dist/management/PreparedManagementTarget.js';
import { PreparedManagementTargets } from '../dist/management/PreparedManagementTargets.js';
import { deriveSecretFingerprint } from '../dist/management/secretFingerprint.js';
import { PreparedRuntimeTransport, projectRuntimeTransportEnvironment,
  runtimeTransportMaterialSchema, runtimeTransportKeys, withoutRuntimeTransportEnvironment,
} from '../dist/management/runtimeTransport.js';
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


const transportSeed = { provider: 'codex' as const, profileId: 'TEST-network-seed', configRevision: 'TEST-seed-revision' };
const transportMaterial = (environment: Record<string, string> = {}) =>
  runtimeTransportMaterialSchema.parse({ version: 1, platform: process.platform, environment });

test('network projection preserves Main shell precedence, empties and the exact ten keys', () => {
  const processEnvironment = Object.fromEntries(runtimeTransportKeys.map(key => [key, 'TEST-' + key]));
  const selected = projectRuntimeTransportEnvironment({ ...processEnvironment,
    ALL_PROXY: 'TEST-not-supported', ANTHROPIC_API_KEY: 'TEST-not-network' },
  { HTTP_PROXY: '', SSL_CERT_FILE: './TEST-shell-ca.pem' }, 'linux');
  assert.deepEqual(selected, { ...processEnvironment, HTTP_PROXY: '', SSL_CERT_FILE: './TEST-shell-ca.pem' });
  assert.equal(Object.keys(selected).length, 10);
  assert.deepEqual(projectRuntimeTransportEnvironment({}, {}, 'linux'), {});
});

test('Windows projection keeps native sorted case winner before undefined omission', () => {
  assert.deepEqual(projectRuntimeTransportEnvironment({
    HTTP_PROXY: undefined, http_proxy: 'TEST-must-not-fill-undefined',
    HttpS_PrOxY: 'http://TEST-proxy.test', ssl_cert_file: './TEST-ca.pem', No_Proxy: 'localhost',
  }, undefined, 'win32'), { HTTPS_PROXY: 'http://TEST-proxy.test', SSL_CERT_FILE: './TEST-ca.pem', NO_PROXY: 'localhost' });
  assert.deepEqual(projectRuntimeTransportEnvironment({ HTTP_PROXY: 'TEST-process', http_proxy: 'TEST-lower' },
    { HTTP_PROXY: '' }, 'win32'), { HTTP_PROXY: '' });
  assert.deepEqual(projectRuntimeTransportEnvironment({ HTTPS_PROXY: 'TEST-uppercase' },
    { hTtPs_PrOxY: 'TEST-shell-other-spelling' }, 'win32'), { HTTPS_PROXY: 'TEST-uppercase' });
});

test('network projection neither reads unrelated values nor admits native-invalid strings', () => {
  const source = Object.defineProperty({ HTTP_PROXY: '' }, 'ANTHROPIC_API_KEY', {
    enumerable: true, get() { throw new Error('TEST unrelated secret must not be read'); },
  });
  assert.deepEqual(projectRuntimeTransportEnvironment(source, undefined, 'linux'), { HTTP_PROXY: '' });
  assert.throws(() => projectRuntimeTransportEnvironment({ HTTP_PROXY: 'TEST\0invalid' }, undefined, 'linux'), { code: 'held' });
  assert.throws(() => runtimeTransportMaterialSchema.parse({ version: 1, platform: 'linux',
    environment: { ALL_PROXY: 'TEST-extra' } }));
});

test('protected transport binds Host owner and original seed while reproducing the same cold material', async () => {
  const material = transportMaterial({ HTTPS_PROXY: 'http://TEST-user:TEST-proxy-secret@proxy.test:8080' });
  const first = await PreparedRuntimeTransport.prepare(material, transportSeed, header(), current);
  const reopened = await PreparedRuntimeTransport.prepare(structuredClone(material), { ...transportSeed }, header(), current);
  assert.deepEqual(first.reference, reopened.reference);
  const otherSeed = await PreparedRuntimeTransport.prepare(material,
    { ...transportSeed, profileId: 'TEST-other-seed' }, header(), current);
  assert.notEqual(first.reference.fingerprint, otherSeed.reference.fingerprint);
  const originalHeader = header();
  const otherOwner = await PreparedRuntimeTransport.prepare(material, transportSeed,
    { ...originalHeader, value: { ...originalHeader.value, ownerId: 'TEST-other-owner' } }, current);
  assert.notEqual(first.reference.fingerprint, otherOwner.reference.fingerprint);
  assert.equal(JSON.stringify(first).includes('TEST-proxy-secret'), false);
  assert.equal(JSON.stringify(first.reference).includes('TEST-user'), false);
  assert.deepEqual(first.reference.fingerprintKdf, descriptor);
  assert.equal(first.matches(reopened.reference), true);
  assert.equal(first.matches(otherSeed.reference), false);
  assert.throws(() => first.assertSeed({ ...transportSeed, configRevision: 'TEST-replaced' }), { code: 'held' });
  first.assertSeed(transportSeed);
});

test('private transport overlays only its ten names and an explicit empty capture clears prior values', async () => {
  const material = transportMaterial({ HTTP_PROXY: '', SSL_CERT_FILE: './TEST-relative-ca.pem' });
  const selected = await PreparedRuntimeTransport.prepare(material, transportSeed, header(), current);
  const base = { HOME: '/TEST/home', HTTP_PROXY: 'TEST-old', HTTPS_PROXY: 'TEST-old-https',
    ANTHROPIC_API_KEY: 'TEST-auth-kept', OPENCODE_SERVER_PASSWORD: 'TEST-server-kept' };
  const original = structuredClone(base);
  const environment = selected.environment(base);
  assert.deepEqual(environment, { HOME: '/TEST/home', HTTP_PROXY: '', SSL_CERT_FILE: './TEST-relative-ca.pem',
    ANTHROPIC_API_KEY: 'TEST-auth-kept', OPENCODE_SERVER_PASSWORD: 'TEST-server-kept' });
  assert.deepEqual(base, original);
  material.environment.SSL_CERT_FILE = './TEST-caller-mutated.pem';
  environment.SSL_CERT_FILE = './TEST-consumer-mutated.pem';
  assert.equal(selected.environment(base).SSL_CERT_FILE, './TEST-relative-ca.pem');
  const empty = await PreparedRuntimeTransport.prepare(transportMaterial(), transportSeed, header(), current);
  assert.notEqual(empty.reference.fingerprint, selected.reference.fingerprint);
  assert.deepEqual(empty.environment(base), { HOME: '/TEST/home', ANTHROPIC_API_KEY: 'TEST-auth-kept',
    OPENCODE_SERVER_PASSWORD: 'TEST-server-kept' });
});

test('transport rejects original loss during real protected derivation', async () => {
  let live = true;
  const check = () => { if (!live) throw new Error('TEST-source-revoked'); };
  const pending = PreparedRuntimeTransport.prepare(transportMaterial({ HTTPS_PROXY: 'TEST-original' }),
    transportSeed, header(), check);
  live = false;
  await assert.rejects(pending, /TEST-source-revoked/u);
});

test('transport keeps source loss sticky without retaining the completed operation deadline', async () => {
  let live = true, preparing = true;
  const selected = await PreparedRuntimeTransport.prepare(transportMaterial(), transportSeed, header(),
    () => { if (!live) throw new Error('TEST-source-lost'); },
    () => { if (!preparing) throw new Error('TEST-operation-ended'); });
  preparing = false;
  selected.assertCurrent();
  assert.equal(selected.matchesMaterial(transportMaterial(), transportSeed), true);
  assert.equal(selected.matchesMaterial(transportMaterial({ HTTP_PROXY: 'TEST-new' }), transportSeed), false);
  live = false;
  assert.throws(() => selected.environment({}), /TEST-source-lost/u);
  live = true;
  assert.throws(() => selected.assertCurrent(), { code: 'held' });
});


test('transport refuses a non-synchronous owner or preparation guard before admission', async () => {
  await assert.rejects(PreparedRuntimeTransport.prepare(transportMaterial(), transportSeed, header(),
    async () => {}), { code: 'held' });
  await assert.rejects(PreparedRuntimeTransport.prepare(transportMaterial(), transportSeed, header(),
    current, () => false), { code: 'held' });
});

const targetTransport = (raw = profile(), check = current, environment = { HTTPS_PROXY: 'http://TEST-owner:TEST-proxy-secret@proxy.test' }) =>
  PreparedRuntimeTransport.prepare(transportMaterial(environment),
    { provider: raw.provider, profileId: raw.profileId, configRevision: raw.configRevision }, header(), check);
const transportHolder = (raw: OpenCodeManagementProfile, transport: PreparedRuntimeTransport) => ({
  ...raw, profileId: `runtime-transport:${transport.reference.fingerprint}`,
  configRevision: `runtime-transport:${transport.reference.fingerprint}`,
  runtimeTransport: transport.reference,
  environment: withoutRuntimeTransportEnvironment(raw.environment, transportMaterial().platform),
});

test('new durable transport copies strip all effective network spellings without rewriting the seed', () => {
  const seed = { HOME: '/TEST/home', HTTP_PROXY: 'TEST-proxy-secret', http_proxy: '',
    HtTpS_pRoXy: 'TEST-Windows-secret', NODE_EXTRA_CA_CERTS: './TEST-ca.pem',
    ANTHROPIC_API_KEY: 'TEST-auth-preserved', OPENCODE_CONFIG_CONTENT: '{"model":"TEST/model"}' };
  const original = structuredClone(seed);
  assert.deepEqual(withoutRuntimeTransportEnvironment(seed, 'win32'), {
    HOME: seed.HOME, ANTHROPIC_API_KEY: seed.ANTHROPIC_API_KEY,
    OPENCODE_CONFIG_CONTENT: seed.OPENCODE_CONFIG_CONTENT,
  });
  assert.equal(withoutRuntimeTransportEnvironment(seed, 'linux').HtTpS_pRoXy, 'TEST-Windows-secret');
  assert.deepEqual(seed, original);
});

test('an unresolved protected transport reference never becomes a ready management target', async () => {
  const raw = profile(), transport = await targetTransport(raw);
  const selected = { ...raw, runtimeTransport: transport.reference };
  const targets = new PreparedManagementTargets(() => header());
  await assert.rejects(targets.prepare(selected, coordinates, current, current), { code: 'held' });
  await assert.rejects(PreparedManagementTarget.create(selected, coordinates(), descriptor, current), { code: 'held' });
  assert.throws(() => targets.forSelection(raw.profileId, raw.configRevision), { code: 'held' });
});

test('admitted immutable holder supplies the exact nominal to concurrent published targets', async () => {
  const raw = profile(), transport = await targetTransport(raw);
  const targets = new PreparedManagementTargets(() => header());
  const holder = transportHolder(raw, transport);
  const admitted = await targets.prepare(holder, coordinates, current, current, transport);
  assert.equal(admitted.captureRuntimeTransport(), transport);
  const published = { ...raw, profileId: 'runtime-source:' + 'c'.repeat(64),
    configRevision: 'runtime-source:' + 'c'.repeat(64), runtimeTransport: transport.reference };
  const [first, second] = await Promise.all([
    targets.prepare(published, coordinates, current, current),
    targets.prepare(structuredClone(published), coordinates, current, current),
  ]);
  assert.equal(first, second);
  assert.equal(first.captureRuntimeTransport(), transport);
  assert.equal(targets.captureRuntimeTransport(transport.reference), transport);
  assert.equal(JSON.stringify(first.target).includes('TEST-proxy-secret'), false);
  await targets.settlePreparations();
});

test('pending and ready target IDs reject a different transport without replacing their original', async () => {
  const raw = profile(), first = await targetTransport(raw),
    second = await targetTransport(raw, current, { HTTPS_PROXY: 'TEST-other-proxy' });
  const targets = new PreparedManagementTargets(() => header());
  const selected = transportHolder(raw, first);
  const pending = targets.prepare(selected, coordinates, current, current, first);
  await assert.rejects(targets.prepare({ ...selected, runtimeTransport: second.reference },
    coordinates, current, current, second), { code: 'conflict' });
  const ready = await pending;
  await assert.rejects(targets.prepare({ ...selected, runtimeTransport: second.reference },
    coordinates, current, current, second), { code: 'conflict' });
  assert.equal(ready.captureRuntimeTransport(), first);
  ready.assertMatches(selected);
});

test('transport namespace loss during target preparation settles and remains sticky after restoration', async () => {
  let live = true;
  const check = () => { if (!live) throw new Error('TEST-network-namespace-lost'); };
  const raw = profile(), transport = await targetTransport(raw, check);
  const targets = new PreparedManagementTargets(() => header());
  const pending = targets.prepare(transportHolder(raw, transport), coordinates, current, current, transport);
  live = false;
  await assert.rejects(pending, { code: 'held' });
  live = true;
  assert.throws(() => transport.assertCurrent(), { code: 'held' });
  await targets.settlePreparations();
  assert.throws(() => targets.captureRuntimeTransport(transport.reference), { code: 'held' });
});

test('a nominal from another provider cannot satisfy a matching reference on a target', async () => {
  const raw = profile();
  const foreign = await PreparedRuntimeTransport.prepare(transportMaterial({ HTTP_PROXY: 'TEST-proxy' }),
    transportSeed, header(), current);
  await assert.rejects(PreparedManagementTarget.create({ ...raw, runtimeTransport: foreign.reference },
    coordinates(), descriptor, current, current, foreign), { code: 'held' });
  foreign.assertSeed(transportSeed);
});

test('a present stale holder is never treated as an absent reusable transport', async () => {
  let live = true;
  const raw = profile(), check = () => { if (!live) throw new Error('TEST-holder-source-lost'); };
  const value = await targetTransport(raw, check), targets = new PreparedManagementTargets(() => header());
  await targets.prepare(transportHolder(raw, value), coordinates, current, current, value);
  live = false;
  assert.throws(() => targets.findRuntimeTransport(value.reference), /TEST-holder-source-lost/u);
  live = true;
  assert.throws(() => targets.findRuntimeTransport(value.reference), { code: 'held' });
});
