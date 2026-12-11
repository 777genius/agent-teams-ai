import assert from 'node:assert/strict';
import {
  chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import {
  FileHostFingerprintIdentity, HostFingerprintIdentityUnavailable,
} from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import type { CapturedHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';

const filename = '.host-fingerprint-identity.json';
const maximumBytes = 4 * 1024;
const unavailable = (error: unknown) => error instanceof HostFingerprintIdentityUnavailable;

function fixture(t: TestContext, identity = { ownerId: 'TEST-owner', profileId: 'TEST-profile' }) {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-host-fingerprint-identity-')));
  const root = join(parent, 'host');
  mkdirSync(root, { mode: 0o755 });
  // Existing trusted roots need not be private; only the immutable header must be.
  if (process.platform !== 'win32') chmodSync(root, 0o755);
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const path = join(root, filename);
  return {
    parent, root, path, identity,
    open: (assertWriter = () => {}) => new FileHostFingerprintIdentity(root, identity, assertWriter),
    bytes: () => readFileSync(path),
    write: (bytes: string | Buffer) => writeFileSync(path, bytes, { mode: 0o600 }),
  };
}

test('absent reads and refused initial eligibility leave the actual root unchanged', t => {
  const f = fixture(t);
  if (process.platform === 'win32') {
    try {
      const nativeApi = typeof realpathSync.native === 'function';
      let nativeRead: 'unavailable' | 'ok' | 'error' = 'unavailable';
      let nativeEquivalent: boolean | null = null;
      let errorCode: 'ENOENT' | 'EACCES' | 'EPERM' | 'EINVAL' | 'other' | null = null;
      const normalize = (value: string): string =>
        value.replace(/^\\\\\?\\UNC\\/, '\\\\').replace(/^\\\\\?\\/, '').toLowerCase();
      try {
        if (nativeApi) {
          nativeRead = 'error';
          const nativeRoot = realpathSync.native(f.root);
          nativeRead = 'ok';
          nativeEquivalent = normalize(nativeRoot) === normalize(f.root);
        }
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        errorCode = code === 'ENOENT' || code === 'EACCES' || code === 'EPERM' || code === 'EINVAL'
          ? code : 'other';
      }
      console.info('TEST_HOST_FINGERPRINT_NATIVE_PATH ' +
        JSON.stringify({ nativeApi, nativeRead, nativeEquivalent, errorCode }));
    } catch { /* Observation never replaces the original Header test result. */ }
  }
  const store = f.open();
  assert.equal(store.readExisting(), undefined);
  assert.equal(store.readExisting(), undefined);
  assert.deepEqual(readdirSync(f.root), []);
  const refusal = new Error('TEST legacy eligibility denied');
  let checks = 0;
  assert.throws(() => store.createInitial(() => { checks++; throw refusal; }), error => error === refusal);
  assert.equal(checks, 1);
  assert.equal(store.readExisting(), undefined);
  assert.deepEqual(readdirSync(f.root), []);
  const original = store.createInitial(() => { checks++; });
  assert.equal(checks, 2);
  original.assertCurrent();
});

test('initial publication freezes its exact descriptor and a reopened Host reads the same original', t => {
  const f = fixture(t), store = f.open();
  const original = store.createInitial(() => {});
  const before = f.bytes();
  assert.deepEqual(JSON.parse(before.toString('utf8')), original.value);
  assert.equal(original.value.schemaVersion, 1);
  assert.equal(original.value.ownerId, f.identity.ownerId);
  assert.equal(original.value.profileId, f.identity.profileId);
  assert.match(original.value.fingerprintKdf.salt, /^[a-f0-9]{32}$/u);
  assert.equal(original.value.fingerprintKdf.version, 1);
  assert.ok(Object.isFrozen(original));
  assert.ok(Object.isFrozen(original.value));
  assert.ok(Object.isFrozen(original.value.fingerprintKdf));
  assert.equal(Reflect.set(original.value.fingerprintKdf, 'salt', 'f'.repeat(32)), false);
  const reopened = f.open().readExisting();
  assert.ok(reopened);
  assert.deepEqual(reopened.value, original.value);
  original.assertCurrent();
  reopened.assertCurrent();
  assert.equal(f.bytes().equals(before), true);
  let eligibilityCalls = 0;
  assert.throws(() => store.createInitial(() => { eligibilityCalls++; }), unavailable);
  assert.equal(eligibilityCalls, 0);
  original.assertCurrent();
  assert.equal(f.bytes().equals(before), true);
});

test('owner and profile bindings cannot adopt or overwrite an existing header', t => {
  const f = fixture(t), original = f.open().createInitial(() => {}), before = f.bytes();
  for (const expected of [
    { ...f.identity, ownerId: 'TEST-another-owner' },
    { ...f.identity, profileId: 'TEST-another-profile' },
  ]) {
    const wrong = new FileHostFingerprintIdentity(f.root, expected, () => {});
    assert.throws(() => wrong.readExisting(), unavailable);
    assert.throws(() => wrong.createInitial(() => assert.fail('TEST must not reconsider adoption')), unavailable);
    assert.equal(f.bytes().equals(before), true);
  }
  original.assertCurrent();
  const expected = { ...f.identity };
  const pinned = new FileHostFingerprintIdentity(f.root, expected, () => {});
  expected.ownerId = 'TEST-mutated-caller-object';
  assert.deepEqual(pinned.readExisting()?.value, original.value);
});

test('maximum literal Unicode and escaped IDs retain every UTF16 unit within the fixed file bound', t => {
  for (const identity of [
    { ownerId: '漢'.repeat(256), profileId: '🙂'.repeat(128) },
    { ownerId: '\u0001'.repeat(256), profileId: '\ud800'.repeat(256) },
  ]) {
    assert.equal(identity.ownerId.length, 256);
    assert.equal(identity.profileId.length, 256);
    const f = fixture(t, identity), original = f.open().createInitial(() => {});
    assert.equal(original.value.ownerId, identity.ownerId);
    assert.equal(original.value.profileId, identity.profileId);
    assert.ok(f.bytes().length <= maximumBytes);
    assert.deepEqual(f.open().readExisting()?.value, original.value);
  }
  const f = fixture(t);
  assert.throws(() => new FileHostFingerprintIdentity(f.root,
    { ...f.identity, ownerId: 'x'.repeat(257) }, () => {}), unavailable);
  assert.deepEqual(readdirSync(f.root), []);
});

test('strict invalid headers are held byte-for-byte and never regenerated', t => {
  const valid = {
    schemaVersion: 1, ownerId: 'TEST-owner', profileId: 'TEST-profile',
    fingerprintKdf: { version: 1, salt: 'a'.repeat(32) },
  };
  const cases: (string | Buffer)[] = [
    '{', Buffer.from([0xff]),
    JSON.stringify({ ...valid, schemaVersion: 2 }),
    JSON.stringify({ ...valid, fingerprintKdf: { version: 2, salt: 'a'.repeat(32) } }),
    JSON.stringify({ ...valid, fingerprintKdf: { version: 1, salt: 'A'.repeat(32) } }),
    JSON.stringify({ ...valid, fingerprintKdf: { ...valid.fingerprintKdf, ignored: true } }),
    JSON.stringify({ ...valid, ignored: true }),
    JSON.stringify({ ...valid, ownerId: '' }),
  ];
  for (const bytes of cases) {
    const f = fixture(t);
    f.write(bytes);
    const before = f.bytes(), store = f.open();
    assert.throws(() => store.readExisting(), unavailable);
    assert.throws(() => store.createInitial(() => assert.fail('TEST corrupt original is not legacy absence')), unavailable);
    assert.equal(f.bytes().equals(before), true);
  }
});

test('existing valid JSON at exactly 4KiB is readable and its next byte is refused', t => {
  const f = fixture(t), value = f.open().createInitial(() => {}).value;
  const json = JSON.stringify(value);
  assert.ok(Buffer.byteLength(json) < maximumBytes);
  f.write(json + ' '.repeat(maximumBytes - Buffer.byteLength(json)));
  assert.equal(f.bytes().length, maximumBytes);
  const captured = f.open().readExisting();
  assert.ok(captured);
  captured.assertCurrent();
  f.write(Buffer.concat([f.bytes(), Buffer.from(' ')]));
  const excessive = f.bytes();
  assert.equal(excessive.length, maximumBytes + 1);
  assert.throws(() => f.open().readExisting(), unavailable);
  assert.throws(() => captured.assertCurrent(), unavailable);
  assert.equal(f.bytes().equals(excessive), true);
});

test('missing or corrupt originals poison the same captured lifetime after bytes are restored', t => {
  for (const change of ['missing', 'corrupt'] as const) {
    const f = fixture(t), store = f.open(), original = store.createInitial(() => {}), before = f.bytes();
    if (change === 'missing') unlinkSync(f.path);
    else f.write('{');
    assert.throws(() => original.assertCurrent(), unavailable);
    f.write(before);
    assert.throws(() => original.assertCurrent(), unavailable);
    assert.throws(() => store.readExisting(), unavailable);
    assert.throws(() => store.createInitial(() => assert.fail('TEST cannot remint an observed original')), unavailable);
    assert.deepEqual(f.open().readExisting()?.value, original.value);
    assert.equal(f.bytes().equals(before), true);
  }
});

test('observed writer refusal remains sticky even when the unchanged physical original is available again', t => {
  const f = fixture(t);
  let current = true;
  const store = f.open(() => { if (!current) throw new Error('TEST original writer lost'); });
  const original = store.createInitial(() => {}), before = f.bytes(), stat = lstatSync(f.path, { bigint: true });
  current = false;
  assert.throws(() => original.assertCurrent(), unavailable);
  current = true;
  assert.equal(f.bytes().equals(before), true);
  const after = lstatSync(f.path, { bigint: true });
  for (const key of ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs', 'mode', 'nlink'] as const)
    assert.equal(after[key], stat[key], key);
  assert.throws(() => original.assertCurrent(), unavailable);
  assert.deepEqual(f.open().readExisting()?.value, original.value);
});

test('an equal-byte replacement cannot become the original captured file', t => {
  const f = fixture(t), original = f.open().createInitial(() => {}), before = f.bytes();
  const prior = lstatSync(f.path, { bigint: true }), replacement = join(f.parent, 'replacement');
  writeFileSync(replacement, before, { mode: 0o600 });
  renameSync(replacement, f.path);
  assert.notEqual(lstatSync(f.path, { bigint: true }).ino, prior.ino);
  assert.equal(f.bytes().equals(before), true);
  assert.throws(() => original.assertCurrent(), unavailable);
  assert.deepEqual(f.open().readExisting()?.value, original.value);
});

test('restoring the original directory cannot undo an observed root replacement', t => {
  const f = fixture(t), original = f.open().createInitial(() => {}), before = f.bytes();
  const retained = join(f.parent, 'retained-root');
  renameSync(f.root, retained);
  mkdirSync(f.root);
  f.write(before);
  assert.throws(() => original.assertCurrent(), unavailable);
  rmSync(f.root, { recursive: true });
  renameSync(retained, f.root);
  assert.equal(f.bytes().equals(before), true);
  assert.throws(() => original.assertCurrent(), unavailable);
  assert.deepEqual(f.open().readExisting()?.value, original.value);
});

test('initial eligibility is followed by the original writer guard before any file is created', t => {
  const f = fixture(t);
  let current = true, eligibilityCalls = 0;
  const store = f.open(() => { if (!current) throw new Error('TEST writer revoked during eligibility'); });
  assert.throws(() => store.createInitial(() => { eligibilityCalls++; current = false; }), unavailable);
  assert.equal(eligibilityCalls, 1);
  assert.equal(existsSync(f.path), false);
  assert.deepEqual(readdirSync(f.root), []);
});

test('a header published during eligibility wins without being adopted or overwritten by the first creator', t => {
  const f = fixture(t), contender = f.open();
  let winner: CapturedHostFingerprintIdentity | undefined;
  let retained: Buffer | undefined;
  assert.throws(() => contender.createInitial(() => {
    winner = f.open().createInitial(() => {});
    retained = f.bytes();
  }), unavailable);
  assert.ok(winner);
  assert.ok(retained);
  winner.assertCurrent();
  assert.equal(f.bytes().equals(retained), true);
  assert.throws(() => contender.readExisting(), unavailable);
  assert.deepEqual(f.open().readExisting()?.value, winner.value);
});

test('creation retains its own opened file even if a later caller guard replaces the path with equal bytes', t => {
  const f = fixture(t), replacement = join(f.parent, 'after-write-replacement');
  const retainedOriginal = join(f.parent, 'opened-original');
  let replaced = false;
  let operation = 'not-started', errno = 'none';
  const store = f.open(() => {
    try {
      operation = 'path-check';
      if (replaced || !existsSync(f.path)) return;
      operation = 'read';
      const bytes = f.bytes();
      if (!bytes.length) return;
      operation = 'write';
      writeFileSync(replacement, bytes, { mode: 0o600 });
      const opened = lstatSync(f.path, { bigint: true });
      // Windows can refuse overwrite of an open destination even when moving
      // that file to an unused name is allowed. Keep the original open inode
      // and complete the same equal-byte substitution inside this guard.
      if (process.platform === 'win32') {
        operation = 'move-open-original';
        renameSync(f.path, retainedOriginal);
      }
      operation = 'rename';
      renameSync(replacement, f.path);
      operation = 'verify-replacement';
      assert.notEqual(lstatSync(f.path, { bigint: true }).ino, opened.ino);
      if (process.platform === 'win32') {
        assert.equal(lstatSync(retainedOriginal, { bigint: true }).ino, opened.ino);
        assert.equal(readFileSync(retainedOriginal).equals(bytes), true);
      }
      replaced = true;
    } catch (error) {
      errno = 'unknown';
      try {
        const code = Object.getOwnPropertyDescriptor(error ?? {}, 'code')?.value;
        if (typeof code === 'string' && ['EACCES', 'EBUSY', 'EEXIST', 'EINVAL', 'EIO',
          'EMFILE', 'ENFILE', 'ENOENT', 'ENOSPC', 'ENOTDIR', 'ENOTEMPTY', 'EPERM', 'EROFS', 'EXDEV'].includes(code))
          errno = code;
      } catch { /* Preserve the original error without inspecting arbitrary properties. */ }
      throw error;
    }
  });
  assert.throws(() => store.createInitial(() => {}), unavailable);
  if (!replaced) {
    try {
      console.info('TEST_HOST_FINGERPRINT_REPLACEMENT ' + JSON.stringify({
        schemaVersion: 1, callbackStage: operation, callbackErrorCode: errno,
      }));
    } catch { /* Preserve the original failed replacement assertion. */ }
  }
  assert.equal(replaced, true, `Replacement callback operation=${operation}; errno=${errno}`);
  const retained = f.bytes();
  const original = f.open().readExisting();
  assert.ok(original);
  assert.equal(original.value.ownerId, f.identity.ownerId);
  assert.equal(f.bytes().equals(retained), true);
  assert.throws(() => store.readExisting(), unavailable);
});

test('header reads refuse hard links without changing the retained bytes', t => {
  const f = fixture(t), original = f.open().createInitial(() => {}), before = f.bytes();
  linkSync(f.path, join(f.parent, 'second-link'));
  assert.equal(lstatSync(f.path).nlink, 2);
  assert.throws(() => f.open().readExisting(), unavailable);
  assert.throws(() => original.assertCurrent(), unavailable);
  assert.equal(f.bytes().equals(before), true);
});

test('noncanonical root spellings do not bypass the original root guard', t => {
  const f = fixture(t);
  for (const root of [`${f.root}${sep}.`, `${f.root}${sep}..${sep}host`, `${f.root}${sep}`]) {
    assert.throws(() => new FileHostFingerprintIdentity(root, f.identity, () => {}), unavailable);
  }
  assert.equal(f.open().readExisting(), undefined);
  assert.deepEqual(readdirSync(f.root), []);
});

test('Windows equivalent drive and extended-length root spellings preserve the same identity', t => {
  if (process.platform !== 'win32') {
    t.skip('Windows path spelling qualification');
    return;
  }
  const f = fixture(t), original = f.open().createInitial(() => {});
  const plainRoot = f.root.startsWith('\\\\?\\') ? f.root.slice(4) : f.root;
  const drive = /^([a-z]):\\/i.exec(plainRoot);
  assert.ok(drive, 'Windows fixture root must use a drive-letter path');
  const driveLetter = drive[1]!;
  const alternateDrive =
    (driveLetter === driveLetter.toLowerCase() ? driveLetter.toUpperCase() : driveLetter.toLowerCase()) +
    plainRoot.slice(1);
  const extendedRoot = '\\\\?\\' + plainRoot;
  for (const root of [alternateDrive, extendedRoot]) {
    const reopened = new FileHostFingerprintIdentity(root, f.identity, () => {}).readExisting();
    assert.deepEqual(reopened?.value, original.value);
    reopened?.assertCurrent();
  }
});

test('an ancestor alias cannot retain a captured header even when the physical root is unchanged', t => {
  const f = fixture(t), parent = join(f.parent, 'original-parent');
  const retained = join(f.parent, 'retained-parent'), root = join(parent, 'host');
  mkdirSync(parent);
  mkdirSync(root);
  const store = new FileHostFingerprintIdentity(root, f.identity, () => {});
  const original = store.createInitial(() => {}), bytes = readFileSync(join(root, filename));
  const before = lstatSync(root, { bigint: true });
  renameSync(parent, retained);
  symlinkSync(retained, parent, process.platform === 'win32' ? 'junction' : 'dir');
  const aliased = lstatSync(root, { bigint: true });
  assert.equal(aliased.dev, before.dev);
  assert.equal(aliased.ino, before.ino);
  assert.equal(aliased.isSymbolicLink(), false);
  assert.throws(() => original.assertCurrent(), unavailable);
  assert.throws(() => new FileHostFingerprintIdentity(root, f.identity, () => {}), unavailable);
  assert.equal(readFileSync(join(root, filename)).equals(bytes), true);
  unlinkSync(parent);
  renameSync(retained, parent);
  assert.equal(readFileSync(join(root, filename)).equals(bytes), true);
  assert.throws(() => original.assertCurrent(), unavailable);
  assert.deepEqual(new FileHostFingerprintIdentity(root, f.identity, () => {}).readExisting()?.value, original.value);
});

test('symlinked headers and root aliases are refused without following or replacing them', t => {
  const f = fixture(t), target = join(f.parent, 'target'), alias = join(f.parent, 'root-alias');
  f.open().createInitial(() => {});
  renameSync(f.path, target);
  try {
    symlinkSync(target, f.path, 'file');
    symlinkSync(f.root, alias, process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    if (process.platform === 'win32' && ['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) {
      t.skip('Windows filesystem does not permit creating this TEST symlink');
      return;
    }
    throw error;
  }
  const before = readFileSync(target), store = f.open();
  assert.throws(() => store.readExisting(), unavailable);
  assert.throws(() => store.createInitial(() => assert.fail('TEST symlink is not absence')), unavailable);
  assert.throws(() => new FileHostFingerprintIdentity(alias, f.identity, () => {}), unavailable);
  assert.equal(readFileSync(target).equals(before), true);
  assert.equal(lstatSync(f.path).isSymbolicLink(), true);
});

test('published private file permissions stay separate from an existing 0755 root',
  { skip: process.platform === 'win32' ? 'POSIX permission bits are not Windows ACLs' : false }, t => {
    const f = fixture(t), original = f.open().createInitial(() => {}), before = f.bytes();
    assert.equal(lstatSync(f.root).mode & 0o777, 0o755);
    assert.equal(lstatSync(f.path).mode & 0o777, 0o600);
    if (process.getuid !== undefined) assert.equal(lstatSync(f.path).uid, process.getuid());
    chmodSync(f.path, 0o644);
    assert.throws(() => f.open().readExisting(), unavailable);
    assert.throws(() => original.assertCurrent(), unavailable);
    chmodSync(f.path, 0o600);
    assert.throws(() => original.assertCurrent(), unavailable);
    assert.deepEqual(f.open().readExisting()?.value, original.value);
    assert.equal(f.bytes().equals(before), true);
  });
