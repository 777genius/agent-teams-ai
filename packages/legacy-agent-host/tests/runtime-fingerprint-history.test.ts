import assert from 'node:assert/strict';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
  rmSync, symlinkSync, truncateSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { FileCheckpointStorage } from '../dist/adapters/runtime/FileCheckpointStorage.js';
import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { acquireProfileWriterLease } from '../dist/adapters/profile/ProfileWriterLease.js';
import { RuntimeFingerprintHistory } from '../dist/composition/RuntimeFingerprintHistory.js';
import { checkpointFingerprint, checkpointJson, checkpointPayloadDigest } from '../dist/runtime/checkpointIdentity.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { managementDigest } from '../dist/management/identity.js';
import type { SecretFingerprintKdf } from '../dist/management/secretFingerprint.js';
import type { TestContext } from 'node:test';

const nativeCheckpoint = { version: 1, engine: 'opencode-v2', nativeSessionId: 'ses_TESTowned',
  compatibility: '772f246ae4fb87d63d3da2d9b48448fcdc9166455519b56b5c21ea02b8ae2477' };
const descriptor = (value: string): SecretFingerprintKdf => ({ version: 1, salt: value.repeat(32) });

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-runtime-fingerprint-history-')));
  const lease = acquireProfileWriterLease(root), assertWriter = () => lease.assertCurrent();
  const history = new RuntimeFingerprintHistory(root, assertWriter);
  const header = new FileHostFingerprintIdentity(root, { ownerId: 'TEST-owner', profileId: 'TEST-profile' }, assertWriter);
  const directory = join(root, 'runtime-checkpoints');
  t.after(() => { lease.release(); rmSync(root, { recursive: true, force: true }); });
  const write = (checkpointId: string, value: unknown) => {
    const binding = { backendId: 'TEST-backend', teamId: 'TEST-team', runId: 'TEST-run',
      memberId: 'TEST-member', generation: 'TEST-generation' };
    const sourceConfig = { tenantId: 'TEST-tenant', projectId: 'TEST-project', sessionId: 'TEST-session',
      generation: 1, configRevision: 'TEST-config', requiredCapabilities: ['tools'] };
    const body = { schemaVersion: 1 as const, reference: 'cp1-' + runtimeDigest({ binding, checkpointId }),
      checkpointId, fingerprint: checkpointFingerprint(binding, 'TEST-profile', sourceConfig, checkpointId),
      sourceBinding: binding, profileId: 'TEST-profile', sourceConfig, sourceSessionRef: 'TEST-source',
      historyDigest: runtimeDigest({ baseline: null, operations: [] }), completedOperations: [],
      opaque: checkpointJson(value) };
    const payload = { ...body, digest: checkpointPayloadDigest(body) };
    new FileCheckpointStorage(root).writeCheckpoint(payload);
    return { payload, path: join(directory, payload.reference + '.json') };
  };
  const ordinary = (kdf: SecretFingerprintKdf) => ({ kind: 'opencode-v2-credential-checkpoint', version: 1,
    checkpoint: nativeCheckpoint, credential: { digest: 'a'.repeat(64), fingerprintKdf: kdf } });
  const file = (version: 1 | 2) => {
    // These are strict metadata vectors. Actual file/crypto verification remains the selected restore's job.
    const path = join(root, 'TEST-key');
    const dependency = { path, canonical: path, identity: Array.from({ length: 8 }, () => '1'),
      chain: [{ path, canonical: path, kind: 'file', identity: Array.from({ length: 8 }, () => '1'), link: null }] };
    let value: unknown;
    if (version === 2) {
      const body = { key: { fingerprintKdf: descriptor('2'), fingerprint: 'b'.repeat(64) },
        files: { fingerprintKdf: descriptor('3'), fingerprint: 'c'.repeat(64) }, dependencies: [dependency] };
      value = { schemaVersion: 2, key: body.key, files: body.files,
        scopeDigest: managementDigest({ domain: 'agent-teams/opencode-selected-file-scope/v2', ...body }),
        dependencies: body.dependencies };
    } else {
      const dependencies = [{ ...dependency, sha256: '4'.repeat(64) }];
      value = { schemaVersion: 1, descriptorDigest: '5'.repeat(64), sourceDigest: '6'.repeat(64),
        namespaceDigest: '7'.repeat(64), authDigest: '8'.repeat(64), providerId: 'TEST-provider',
        modelId: 'TEST-model', cwd: root,
        issuer: { nonce: '9'.repeat(64), pid: 1, integrationId: 'TEST-integration', reference: 'a'.repeat(64) },
        materializedKeyDigest: 'b'.repeat(64),
        scopeDigest: managementDigest({ kind: 'native-selected-file-key-v1', descriptorDigest: '5'.repeat(64),
          materializedKeyDigest: 'b'.repeat(64), dependencies }), dependencies };
    }
    return { kind: 'opencode-v2-file-checkpoint', version, checkpoint: nativeCheckpoint,
      nativeFileKeyWitness: Buffer.from(JSON.stringify(value)).toString('base64url') };
  };
  return { root, directory, history, header, write, ordinary, file };
}

test('Runtime history presence and absent-namespace inspection create no files or directories', t => {
  const f = fixture(t), before = readdirSync(f.root).sort();
  assert.equal(f.history.present(), false);
  f.history.assertCompatible();
  assert.throws(() => FileCheckpointStorage.readExistingCheckpointPayload(f.root, 'cp1-' + 'a'.repeat(64)));
  assert.deepEqual(readdirSync(f.root).sort(), before);
  assert.equal(existsSync(f.directory), false);
});

test('a protected ordinary checkpoint forbids replacing a missing Header', t => {
  const f = fixture(t); f.write('TEST-protected', f.ordinary(descriptor('1')));
  const before = readdirSync(f.root).sort();
  assert.equal(f.history.present(), true);
  assert.throws(() => f.header.createInitial(() => f.history.assertCompatible()));
  assert.equal(f.header.readExisting(), undefined);
  assert.deepEqual(readdirSync(f.root).sort(), before);
});

test('every ordinary checkpoint descriptor must match the actual original Header', t => {
  const f = fixture(t), identity = f.header.createInitial(() => f.history.assertCompatible());
  f.write('TEST-original', f.ordinary({ ...identity.value.fingerprintKdf }));
  f.history.assertCompatible(identity.value.fingerprintKdf);
  f.write('TEST-other-original', f.ordinary(descriptor('4')));
  assert.throws(() => f.history.assertCompatible(identity.value.fingerprintKdf));
  identity.assertCurrent();
});

test('legacy native and file-v1 checkpoints preserve first protected Header eligibility', t => {
  const f = fixture(t);
  f.write('TEST-native-legacy', nativeCheckpoint);
  f.write('TEST-file-legacy', f.file(1));
  f.history.assertCompatible();
  const identity = f.header.createInitial(() => f.history.assertCompatible());
  f.history.assertCompatible(identity.value.fingerprintKdf);
  identity.assertCurrent();
});

test('file-v2 history requires an existing Header but its independent file salts are not Header descriptors', t => {
  const f = fixture(t), identity = f.header.createInitial(() => f.history.assertCompatible());
  const row = f.write('TEST-file-protected', f.file(2)), before = readFileSync(row.path, 'utf8');
  assert.throws(() => f.history.assertCompatible());
  assert.notDeepEqual(identity.value.fingerprintKdf, descriptor('2'));
  assert.notDeepEqual(identity.value.fingerprintKdf, descriptor('3'));
  f.history.assertCompatible(identity.value.fingerprintKdf);
  assert.equal(readFileSync(row.path, 'utf8'), before);
});

test('a protected file wrapper cannot disguise a legacy witness as file-v2', t => {
  const f = fixture(t), identity = f.header.createInitial(() => f.history.assertCompatible());
  f.write('TEST-wrong-file-version', { ...f.file(1), version: 2 });
  assert.throws(() => f.history.assertCompatible(identity.value.fingerprintKdf));
});

test('malformed protected markers and witness bytes are refused without repairs', t => {
  const f = fixture(t), identity = f.header.createInitial(() => f.history.assertCompatible());
  const value = { ...f.file(2), nativeFileKeyWitness: 'TEST-invalid' };
  const row = f.write('TEST-invalid-witness', value), before = readFileSync(row.path, 'utf8');
  assert.throws(() => f.history.assertCompatible(identity.value.fingerprintKdf));
  assert.equal(readFileSync(row.path, 'utf8'), before);
});

test('the readonly census shares complete checkpoint validation and the existing payload byte ceiling', t => {
  const f = fixture(t), row = f.write('TEST-size', nativeCheckpoint);
  writeFileSync(row.path, '{"schemaVersion":1}');
  assert.throws(() => f.history.assertCompatible());
  assert.equal(readFileSync(row.path, 'utf8'), '{"schemaVersion":1}');
  truncateSync(row.path, 8 * 1024 * 1024 + 1); // Sparse TEST file; no large payload allocation.
  assert.throws(() => f.history.assertCompatible());
});

test('checkpoint directory and published-reference symlinks cannot redirect the readonly census', t => {
  const f = fixture(t), outside = join(f.root, 'TEST-neighbor'); mkdirSync(outside);
  symlinkSync(outside, f.directory, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => f.history.present()); assert.throws(() => f.history.assertCompatible());
  rmSync(f.directory); mkdirSync(f.directory);
  symlinkSync(outside, join(f.directory, 'cp1-' + 'a'.repeat(64) + '.json'),
    process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => f.history.assertCompatible());
  assert.deepEqual(readdirSync(outside), []);
});

test('original writer loss is checked before even the cheap presence read', t => {
  const f = fixture(t);
  const revoked = new RuntimeFingerprintHistory(f.root, () => { throw new Error('TEST writer lost'); });
  assert.throws(() => revoked.present(), /TEST writer lost/);
  assert.throws(() => revoked.assertCompatible(), /TEST writer lost/);
  assert.equal(existsSync(f.directory), false);
});
