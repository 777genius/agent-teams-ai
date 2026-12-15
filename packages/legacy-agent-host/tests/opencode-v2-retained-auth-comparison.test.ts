import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { OpenCodeV2CredentialScope } from '../dist/adapters/providers/OpenCodeV2CredentialScope.js';
import { ManagementCommandError, storedCredentialCommandSchema } from '../dist/management/commandRecords.js';
import { managementDigest, managementValuesEqual } from '../dist/management/identity.js';
import { deriveOpenCodeV2AuthWitness, matchesOpenCodeV2AuthWitness } from '../dist/management/openCodeV2AuthWitness.js';
import { deriveSecretFingerprint } from '../dist/management/secretFingerprint.js';
import type { StoredCredentialCommand } from '../dist/management/commandRecords.js';

const descriptor = { version: 1 as const, salt: '11'.repeat(16) };
const testOptions = { concurrency: false, timeout: 15_000 };
const held = (error: unknown) => error instanceof ManagementCommandError && error.code === 'held';
type Version = 'markerless' | 'witness-v1' | 'direct-v2';

async function fixture(t: TestContext, version: Version, rejected = false) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-retained-auth-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, 'home'), data = join(root, 'data'), authDirectory = join(data, 'opencode');
  for (const path of [home, data, authDirectory]) mkdirSync(path, { mode: 0o700 });
  const providerId = 'TEST-provider', authPath = join(authDirectory, 'auth.json');
  const writeAuth = (key: string, extra = false) => writeFileSync(authPath, JSON.stringify({
    [providerId]: { type: 'api', key }, ...(extra ? { 'TEST-unselected': { type: 'api', key: 'TEST-unrelated' } } : {}),
  }), { mode: 0o600 });
  writeAuth('x');
  const profile = { accountBinding: 'TEST-account', environment: { HOME: home, XDG_DATA_HOME: data } };
  let current = true;
  const check = () => { if (!current) throw new ManagementCommandError('held'); };
  const capture = () => new OpenCodeV2CredentialScope(profile, providerId, () => current).capture();
  const raw = capture();
  const stat = (path: string) => { const value = lstatSync(path); return { dev: value.dev, ino: value.ino }; };
  // Reproduce only the historical fixture identity; production exposes no raw digest.
  const historical = managementDigest({ accountBinding: profile.accountBinding, providerId,
    namespace: [[data, stat(data)], [home, stat(home)]], directories: [stat(authDirectory)],
    value: { type: 'api', key: 'x' } });
  const proof = version === 'direct-v2' ? await deriveOpenCodeV2AuthWitness(raw, descriptor, check)
    : version === 'witness-v1' ? await deriveSecretFingerprint({
      kind: 'opencode-v2-auth-witness-v1', digest: historical,
    }, descriptor) : undefined;
  const row = storedCredentialCommandSchema.parse({
    schemaVersion: 1, commandId: 'TEST-original', kind: 'credential.set',
    profileId: 'TEST-profile', configRevision: 'TEST-revision', providerId,
    fingerprint: 'a'.repeat(64), selectionDigest: 'b'.repeat(64), resourceId: 'c'.repeat(64),
    ...(version === 'direct-v2' ? { selectionFingerprintKdf: descriptor } : {}),
    resourceHeld: false, phase: rejected ? 'held' : 'completed', finishedAtMs: 1,
    ...(rejected ? { terminalRejection: true } : {}),
    openCodeV2: {
      phase: 'probe-completed', integrationId: providerId, nativeNamespace: 'd'.repeat(64),
      beforeAuthDigest: 'e'.repeat(64), authDigest: proof?.fingerprint ?? historical,
      ...(proof ? { authWitnessKdf: proof.fingerprintKdf } : {}),
      ...(version === 'direct-v2' ? { authWitnessVersion: 2 } : {}),
      credentialId: 'cred_TEST', verification: { commandId: 'TEST-verification', modelId: 'TEST-model', ok: !rejected },
    },
  });
  const store = new FileManagementCommandStore(root);
  store.write(row);
  const path = join(root, 'management-commands', managementDigest(row.commandId) + '.json');
  const assertOriginal = () => {
    check();
    if (!managementValuesEqual(row, store.read(row.commandId))) throw new ManagementCommandError('held');
  };
  return { row, raw, capture, store, path, writeAuth, assertOriginal, revoke: () => { current = false; },
    bytes: () => readFileSync(path, 'utf8'), authBytes: () => readFileSync(authPath, 'utf8') };
}

for (const version of ['markerless', 'witness-v1', 'direct-v2'] as const) {
  for (const rejected of [false, true]) {
    test(version + ' retained ' + (rejected ? 'rejection' : 'completion') +
      (version === 'markerless' ? ' stays ineligible' : ' is compared') + ' without rewriting the original', testOptions, async t => {
      const f = await fixture(t, version, rejected), before = f.bytes(), auth = f.authBytes();
      if (version === 'markerless') {
        const mock = t.mock.method(crypto, 'scrypt', () => assert.fail('retired auth comparison cannot derive'));
        syncBuiltinESMExports();
        t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
      }
      assert.equal(await matchesOpenCodeV2AuthWitness(f.raw, f.row, f.assertOriginal), version !== 'markerless');
      assert.equal(f.bytes(), before);
      assert.equal(f.authBytes(), auth);
      f.writeAuth('x', true);
      assert.equal(await matchesOpenCodeV2AuthWitness(f.raw, f.row, f.assertOriginal), version !== 'markerless',
        'unselected entries neither retire protected evidence nor upgrade a raw verifier');
      f.writeAuth('TEST-changed-key');
      assert.equal(await matchesOpenCodeV2AuthWitness(f.capture(), f.row, f.assertOriginal), false);
      assert.equal(f.bytes(), before);
    });
  }
}

test('legacy comparison refuses unknown, unpublished and downgraded new rows without crypto', testOptions, async t => {
  const f = await fixture(t, 'markerless'), before = f.bytes();
  const mock = t.mock.method(crypto, 'scrypt', () => assert.fail('ineligible retained rows cannot derive'));
  syncBuiltinESMExports();
  t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
  for (const changed of [
    { ...f.row, resourceHeld: true },
    { ...f.row, phase: 'held' as const, terminalRejection: undefined },
    { ...f.row, finishedAtMs: undefined },
    { ...f.row, selectionFingerprintKdf: descriptor },
    { ...f.row, commandId: '' },
  ]) {
    assert.equal(await matchesOpenCodeV2AuthWitness(f.raw, changed, () => {}), false);
  }
  assert.equal(await matchesOpenCodeV2AuthWitness(f.raw,
    f.row.openCodeV2 as unknown as StoredCredentialCommand, () => {}), false,
    'a progress fragment is not a complete retained command');
  assert.equal(f.bytes(), before);
});

for (const version of ['witness-v1', 'direct-v2'] as const) {
  for (const change of ['row', 'owner'] as const) {
    test(version + ' comparison cannot return after original ' + change + ' loss during crypto', testOptions, async t => {
      const f = await fixture(t, version), before = f.bytes();
      let finish: (() => void) | undefined, calls = 0;
      const real = crypto.scrypt;
      const mock = t.mock.method(crypto, 'scrypt', (...args: Parameters<typeof crypto.scrypt>) => {
        calls++;
        const [input, salt, length, options] = args;
        assert.ok(Buffer.isBuffer(input) && Buffer.isBuffer(salt));
        assert.equal(length, 32);
        assert.deepEqual(options, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
        finish = () => { real(...args); };
      });
      syncBuiltinESMExports();
      const pending = matchesOpenCodeV2AuthWitness(f.raw, f.row, f.assertOriginal);
      void pending.catch(() => {});
      try {
        assert.equal(calls, 1);
        assert.ok(finish);
        if (change === 'row') f.store.write({ ...f.row, finishedAtMs: 2 });
        else f.revoke();
        finish();
        finish = undefined;
        await assert.rejects(pending, held);
        assert.equal(calls, 1);
        if (change === 'owner') assert.equal(f.bytes(), before);
      } finally {
        finish?.();
        await pending.catch(() => {});
        mock.mock.restore();
        syncBuiltinESMExports();
      }
    });
  }
}
