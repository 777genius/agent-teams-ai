import assert from 'node:assert/strict';
import fs, { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  passGuard,
  passObservation,
  verificationBarrier,
  verificationFence,
  verificationInterval,
  withVerificationPass,
} from '../dist/adapters/fs/verificationPass.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { acquireProfileWriterLease } from '../dist/adapters/profile/ProfileWriterLease.js';
import {
  canonicalManagementValue,
  managementDigest,
  managementValuesEqual,
  managementValuesEqualToProven,
} from '../dist/management/identity.js';

import type { StoredRuntimeSourceCommand } from '../dist/management/commandRecords.js';

const receipt: StoredRuntimeSourceCommand = { schemaVersion: 1, kind: 'runtime.source', commandId: 'TEST-pass',
  profileId: 'TEST-profile', configRevision: 'TEST-config', providerId: 'codex', fingerprint: 'a'.repeat(64),
  selectionDigest: 'b'.repeat(64), resourceId: 'c'.repeat(64), sourceId: 'c'.repeat(64), revision: 'd'.repeat(64),
  expectedRevision: 'b'.repeat(64), resourceHeld: false, phase: 'prepared', publicationJson: '{}' };

const counted = () => {
  let count = 0;
  return { observe: () => ++count, get count() { return count; } };
};

test('a pass shares one successful observation; separate passes and plain calls always observe again', () => {
  const owner = {}, probe = counted();
  const shared = withVerificationPass(() => [
    passObservation(owner, 'k', probe.observe),
    passObservation(owner, 'k', probe.observe),
    withVerificationPass(() => passObservation(owner, 'k', probe.observe)),
  ]);
  assert.deepEqual(shared, [1, 1, 1]);
  assert.equal(withVerificationPass(() => passObservation(owner, 'k', probe.observe)), 2);
  assert.equal(passObservation(owner, 'k', probe.observe), 3);
  assert.equal(passObservation(owner, 'k', probe.observe), 4);
  assert.equal(probe.count, 4);
});

test('failures, barriers, fences and effects inside an observation are never shared', () => {
  const owner = {};
  let failures = 1, observed = 0;
  const flaky = () => {
    observed++;
    if (failures-- > 0) throw new Error('TEST-transient');
    return observed;
  };
  withVerificationPass(() => {
    assert.throws(() => passObservation(owner, 'flaky', flaky), /TEST-transient/);
    assert.equal(passObservation(owner, 'flaky', flaky), 2);
    assert.equal(passObservation(owner, 'flaky', flaky), 2);
    verificationBarrier();
    assert.equal(passObservation(owner, 'flaky', flaky), 3);
    // The fenced body starts without the outer observation; the outer pass resumes empty.
    assert.equal(verificationFence(() => passObservation(owner, 'flaky', flaky)), 4);
    assert.equal(passObservation(owner, 'flaky', flaky), 5);
    assert.equal(passObservation(owner, 'flaky', flaky), 5);
    // An observation that writes is not reusable, and it invalidates what was seen before it.
    let writes = 0;
    const writing = () => {
      verificationBarrier();
      return ++writes;
    };
    assert.equal(passObservation(owner, 'writing', writing), 1);
    assert.equal(passObservation(owner, 'writing', writing), 2);
    assert.equal(passObservation(owner, 'flaky', flaky), 6);
  });
});

test('an observation keeps its own before/after bracket fresh inside an outer pass', () => {
  const owner = {}, inner = counted();
  withVerificationPass(() => {
    assert.equal(passObservation(owner, 'inner', inner.observe), 1);
    // A bracketed reader: inner checks before and after its read must both observe the disk.
    const bracket = passObservation(owner, 'reader', () => [
      passObservation(owner, 'inner', inner.observe),
      passObservation(owner, 'inner', inner.observe),
    ]);
    assert.deepEqual(bracket, [2, 3]);
    assert.equal(inner.count, 3);
  });
});

test('receipt reads share one disk observation per pass but never across passes or writes', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-verification-pass-receipt-')));
  try {
    const store = new FileManagementCommandStore(root);
    store.write(receipt);
    const path = join(root, 'management-commands', managementDigest(receipt.commandId) + '.json');
    let opens = 0;
    const nativeOpen = fs.openSync;
    t.mock.method(fs, 'openSync', (...args: Parameters<typeof fs.openSync>) => {
      if (args[0] === path) opens++;
      return nativeOpen(...args);
    });
    syncBuiltinESMExports();
    withVerificationPass(() => {
      const first = store.read(receipt.commandId) as StoredRuntimeSourceCommand;
      first.phase = 'published';
      // A consumer never sees another consumer's copy.
      assert.equal((store.read(receipt.commandId) as StoredRuntimeSourceCommand).phase, 'prepared');
      assert.equal(store.readCanonical(receipt.commandId), canonicalManagementValue(receipt));
    });
    const sharedOpens = opens;
    assert.ok(sharedOpens <= 1, `four consumers in one pass opened the receipt ${sharedOpens} times`);
    // The before-bracket pass observed the original; a change before the after-bracket pass is seen.
    const changed = { ...receipt, revision: 'e'.repeat(64) };
    writeFileSync(path, JSON.stringify({ ...changed, digest: managementDigest(changed) }));
    withVerificationPass(() => {
      assert.equal((store.read(receipt.commandId) as StoredRuntimeSourceCommand).revision, 'e'.repeat(64));
    });
    assert.ok(opens > sharedOpens);
    // Tampering between passes fails closed in the next pass.
    writeFileSync(path, JSON.stringify({ ...changed, digest: 'f'.repeat(64) }));
    assert.throws(() => withVerificationPass(() => store.read(receipt.commandId)), { code: 'held' });
    // A write inside a pass is a barrier: a later read in the same pass observes the new receipt.
    rmSync(path);
    withVerificationPass(() => {
      assert.equal(store.read(receipt.commandId), undefined);
      store.write(receipt);
      assert.equal((store.read(receipt.commandId) as StoredRuntimeSourceCommand).revision, 'd'.repeat(64));
    });
  } finally {
    t.mock.restoreAll(); syncBuiltinESMExports();
    rmSync(root, { recursive: true, force: true });
  }
});

test('the writer lease root is re-observed by every pass, so a replaced root fails the next bracket', () => {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-verification-pass-lease-')));
  const root = join(parent, 'root');
  mkdirSync(root);
  try {
    const lease = acquireProfileWriterLease(root);
    withVerificationPass(() => {
      lease.assertCurrent();
      lease.assertCurrent();
    });
    renameSync(root, join(parent, 'moved'));
    mkdirSync(root);
    assert.throws(() => withVerificationPass(() => lease.assertCurrent()));
    assert.throws(() => lease.assertCurrent());
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test('comparison against a proven original keeps the exact canonical management equality', () => {
  const proven = { b: [1, { c: 'x' }], a: 'TEST' };
  canonicalManagementValue(proven);
  for (const value of [structuredClone(proven), { a: 'TEST', b: [1, { c: 'x' }] },
    { ...proven, extra: undefined }, { ...proven, a: 'TEST-changed' }, { b: [1, { c: 'y' }], a: 'TEST' },
    { ...proven, b: [1] }, Object.assign(Object.create(null), proven)])
    assert.equal(managementValuesEqualToProven(value, proven), managementValuesEqual(value, proven));
  // Data that cannot be canonical never passes through the structural shortcut.
  assert.throws(() => managementValuesEqualToProven({ ...proven, a: 1n }, proven), TypeError);
});

test('a composite guard repeats only across passes, writes, fences and failures', () => {
  const guard = {};
  let runs = 0, fail = false;
  const check = () => {
    runs++;
    if (fail) throw new Error('TEST-changed');
  };
  passGuard(guard, check);
  passGuard(guard, check);
  assert.equal(runs, 2);
  withVerificationPass(() => {
    passGuard(guard, check);
    passGuard(guard, check);
    assert.equal(runs, 3);
    verificationBarrier();
    passGuard(guard, check);
    verificationFence(() => passGuard(guard, check));
    passGuard(guard, check);
    assert.equal(runs, 6);
  });
  withVerificationPass(() => {
    fail = true;
    assert.throws(() => passGuard(guard, check), /TEST-changed/);
    assert.throws(() => passGuard(guard, check), /TEST-changed/);
  });
  assert.equal(runs, 8);
});

test('both sides of a bracket observe again; only an effect-free composite run is shared', () => {
  const owner = {}, probe = counted();
  let bracketed = 0, effectful = 0;
  withVerificationPass(() => {
    const bracket = () => {
      bracketed++;
      verificationInterval();
      passObservation(owner, 'k', probe.observe);
      verificationInterval();
      passObservation(owner, 'k', probe.observe);
    };
    passGuard(bracket, bracket);
    assert.equal(probe.count, 2, 'each side of the bracket observed the original itself');
    passGuard(bracket, bracket);
    assert.equal(bracketed, 1, 'a completed effect-free composite is shared until a boundary');
    verificationInterval();
    passGuard(bracket, bracket);
    assert.equal(bracketed, 2);
    const writing = () => {
      effectful++;
      verificationBarrier();
    };
    passGuard(writing, writing);
    passGuard(writing, writing);
    assert.equal(effectful, 2, 'a composite with effects is never shared');
  });
});
