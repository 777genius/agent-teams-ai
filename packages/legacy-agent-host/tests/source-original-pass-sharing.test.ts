import assert from 'node:assert/strict';
import fs, { mkdtempSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  verificationBarrier,
  verificationInterval,
  withVerificationPass,
} from '../dist/adapters/fs/verificationPass.js';
import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { FileRuntimeSourceIndex } from '../dist/adapters/profile/FileRuntimeSourceIndex.js';
import { acquireProfileWriterLease } from '../dist/adapters/profile/ProfileWriterLease.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { ManagementFingerprintIdentity } from '../dist/composition/ManagementFingerprintIdentity.js';
import { RuntimeSourceIndex } from '../dist/composition/RuntimeSourceIndex.js';
import { storedManagementCommandSchema } from '../dist/management/commandRecords.js';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';

const owner = { ownerId: 'TEST-owner', profileId: 'TEST-profile' };
const current = () => {};

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-pass-sharing-')));
  const lease = acquireProfileWriterLease(root);
  // Teardown runs newest first: an open index closes while its writer lease is still held.
  const cleanups: (() => unknown)[] = [
    () => rmSync(root, { recursive: true, force: true }),
    () => lease.release(),
  ];
  t.after(async () => {
    for (const cleanup of cleanups.reverse()) await cleanup();
  });
  const header = new FileHostFingerprintIdentity(root, owner, current).createInitial(current);
  const store = new FileManagementCommandStore(root);
  const saved = storedManagementCommandSchema.parse({
    schemaVersion: 1, kind: 'credential.forget', commandId: 'TEST-command',
    providerId: 'TEST-provider', profileId: 'TEST-management-profile', configRevision: 'TEST-revision',
    selectionDigest: '1'.repeat(64), resourceId: '2'.repeat(64), fingerprint: '3'.repeat(64),
    selectionFingerprintKdf: header.value.fingerprintKdf,
    phase: 'completed', resourceHeld: false, finishedAtMs: 1,
  });
  store.write(saved);
  // Physical observations are counted at the fs boundary: a shared repeat costs no lstat at all.
  const lstat = t.mock.method(fs, 'lstatSync');
  syncBuiltinESMExports();
  cleanups.push(() => {
    lstat.mock.restore();
    syncBuiltinESMExports();
  });
  const cost = (run: () => void) => {
    const before = lstat.mock.callCount();
    run();
    return lstat.mock.callCount() - before;
  };
  const capture = (writer: () => void) =>
    new ManagementFingerprintIdentity(root, owner, writer, store).captureOriginal(saved);
  const profile: TeamHostProfile = {
    schemaVersion: 1, principalId: 'TEST-human', teams: [], creation: { contextIds: ['TEST-context'] },
    owner: {
      ownerId: owner.ownerId, revision: 'TEST-owner-revision', profileId: owner.profileId,
      storageRoot: root, protocolVersion: 1, buildId: 'TEST-build',
      nodeSha256: 'a'.repeat(64), hostEntrySha256: 'b'.repeat(64),
    },
    management: [],
  };
  // The validated index read is private; these tests pin its pass contract only.
  const validatedRead = (writer: () => void) => {
    const index = new RuntimeSourceIndex(profile, writer);
    cleanups.push(() => index.close());
    return () => (index as unknown as { read(): { records: unknown[] } }).read();
  };
  return { root, lease, cost, capture, validatedRead, headerFile: join(root, '.host-fingerprint-identity.json') };
}

test('a repeated original check in one pass is shared only until a write or a bracket boundary', (t) => {
  const f = fixture(t);
  const captured = f.capture(f.lease.assertCurrent);
  const physical = f.cost(() => captured.assertCurrent());
  assert.ok(physical > 0);
  assert.equal(f.cost(() => captured.assertCurrent()), physical, 'outside a pass every check observes');
  withVerificationPass(() => {
    assert.equal(f.cost(() => captured.assertCurrent()), physical, 'the first check of a pass observes');
    assert.equal(f.cost(() => captured.assertCurrent()), 0, 'an identical repeat is shared');
    verificationBarrier();
    assert.equal(f.cost(() => captured.assertCurrent()), physical, 'a write makes the next check physical');
    verificationInterval();
    assert.equal(f.cost(() => captured.assertCurrent()), physical, 'a bracket boundary does too');
  });
});

test('a refused original check is never shared in the same pass', (t) => {
  const f = fixture(t);
  const captured = f.capture(f.lease.assertCurrent);
  const parked = f.headerFile + '.parked';
  withVerificationPass(() => {
    captured.assertCurrent();
    verificationInterval();
    renameSync(f.headerFile, parked);
    try {
      assert.throws(() => captured.assertCurrent(), { code: 'held' });
    } finally {
      renameSync(parked, f.headerFile);
    }
    // Neither the earlier success nor the refusal is served: the original stays retired.
    assert.throws(() => captured.assertCurrent(), { code: 'held' });
    let fresh: { assertCurrent(): void } | undefined;
    assert.ok(f.cost(() => (fresh = f.capture(f.lease.assertCurrent))) > 0, 'a new original observes');
    fresh?.assertCurrent();
  });
});

test('validated index copies are isolated and shared only within one pass', (t) => {
  const f = fixture(t);
  const reads = t.mock.method(FileRuntimeSourceIndex.prototype, 'read');
  const read = f.validatedRead(f.lease.assertCurrent);
  reads.mock.resetCalls();
  withVerificationPass(() => {
    const first = read();
    first.records.push('TEST-mutated');
    assert.deepEqual(read().records, [], 'a consumer mutation never reaches another consumer');
  });
  assert.equal(reads.mock.callCount(), 1);
  read();
  assert.equal(reads.mock.callCount(), 2, 'the next pass reads the index again');
});

test('an injected writer keeps original checks and the validated index read physical in a pass', (t) => {
  const f = fixture(t);
  const injected = () => f.lease.assertCurrent();
  const captured = f.capture(injected);
  const physical = f.cost(() => captured.assertCurrent());
  const reads = t.mock.method(FileRuntimeSourceIndex.prototype, 'read');
  const read = f.validatedRead(injected);
  reads.mock.resetCalls();
  withVerificationPass(() => {
    assert.equal(f.cost(() => captured.assertCurrent()), physical);
    assert.equal(f.cost(() => captured.assertCurrent()), physical, 'an opaque check is never shared');
    read();
    read();
  });
  assert.equal(reads.mock.callCount(), 2, 'an injected writer never receives a memo copy');
});
