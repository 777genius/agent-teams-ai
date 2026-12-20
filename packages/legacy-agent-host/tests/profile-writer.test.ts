import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs, {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import {
  acquireProfileWriterLease,
  assertAcquiredProfileWriterLease,
  observeAcquiredWriterRoot,
  ProfileWriterUnavailable,
} from '../dist/adapters/profile/ProfileWriterLease.js';

function acquiredFixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-acquired-writer-')));
  const lease = acquireProfileWriterLease(root),
    release = lease.release;
  t.after(() => {
    release();
    rmSync(root, { recursive: true, force: true });
  });
  return { root, lease };
}

test('acquired writer proof uses the exact root without changing lock or namespace state', (t) => {
  const { root, lease } = acquiredFixture(t),
    before = readdirSync(root).sort();
  assert.deepEqual(Object.keys(lease), ['assertCurrent', 'release']);
  assert.equal(Object.hasOwn(lease, 'assertCurrent'), true);
  assert.equal(Object.hasOwn(lease, 'release'), true);
  assert.equal(assertAcquiredProfileWriterLease(lease, root), undefined);
  assert.equal(assertAcquiredProfileWriterLease(lease, root), undefined);
  assert.deepEqual(readdirSync(root).sort(), before);
  assert.throws(() => acquireProfileWriterLease(root), ProfileWriterUnavailable);
  writeFileSync(join(root, 'TEST-neighbor'), 'TEST ordinary sibling');
  assertAcquiredProfileWriterLease(lease, root);
});

for (const boundary of ['acquired-check', 'current', 'release'] as const) {
  for (const loss of ['changed', 'unavailable'] as const) {
    test(`writer ${boundary} rechecks the canonical path after ${loss} observation`, (t) => {
      const { root, lease } = acquiredFixture(t);
      const lock = join(root, '.legacy-agent-host-writer.lock');
      const before = readFileSync(lock);
      const original = fs.realpathSync;
      const originalNative = fs.realpathSync.native;
      let observation: 'current' | typeof loss = 'current';
      const observed =
        (resolve: (path: string) => string) =>
        (...args: Parameters<typeof original>) => {
          if (args[0] !== root || observation === 'current') return resolve(args[0] as string);
          if (observation === 'unavailable')
            throw Object.assign(new Error('TEST canonical path unavailable'), { code: 'ENOENT' });
          return root + '-TEST-other';
        };
      // Acquisition proves the root with the JS resolver; current fences resolve it natively.
      // Mock the native resolver first: mocking realpathSync wraps the same function object.
      t.mock.method(
        fs.realpathSync,
        'native',
        observed((path) => originalNative(path))
      );
      t.mock.method(
        fs,
        'realpathSync',
        observed((path) => original(path))
      );
      t.mock.method(process.hrtime, 'bigint', () => 1_000_000_000n);
      syncBuiltinESMExports();
      try {
        assertAcquiredProfileWriterLease(lease, root);
        observation = loss;
        assert.throws(
          () =>
            boundary === 'acquired-check'
              ? assertAcquiredProfileWriterLease(lease, root)
              : boundary === 'current'
                ? lease.assertCurrent()
                : lease.release(),
          ProfileWriterUnavailable
        );
        assert.deepEqual(readFileSync(lock), before);
      } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
      }
      assert.throws(() => assertAcquiredProfileWriterLease(lease, root), ProfileWriterUnavailable);
      lease.assertCurrent();
      lease.release();
    });
  }
}

// The Windows rules of the writer root run on any host through the platform they read. The
// absolute POSIX rule needs POSIX paths: a real Windows root resolves natively to another spelling.
const posixRuleSkip = process.platform === 'win32' ? 'the POSIX rule needs a POSIX host path' : false;
function asPlatform(t: TestContext, platform: NodeJS.Platform) {
  const original = Object.getOwnPropertyDescriptor(process, 'platform')!;
  Object.defineProperty(process, 'platform', { ...original, value: platform });
  t.after(() => Object.defineProperty(process, 'platform', original));
}

/** Replace the native resolution of `root` only; `answer` sees the call number from 1. */
function nativeFor(t: TestContext, root: string, answer: (call: number) => string) {
  const originalNative = fs.realpathSync.native;
  let calls = 0;
  t.mock.method(fs.realpathSync, 'native', (...args: Parameters<typeof originalNative>) =>
    args[0] === root ? answer(++calls) : originalNative(...args));
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
}

function writerRoot(t: TestContext, prefix: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('Windows writer fences compare the native root resolution with its own accepted result', (t) => {
  // Windows can resolve an accepted JS-canonical root natively to another spelling of the same
  // directory (short names, case, extended prefix). Only a change of that native result refuses.
  const root = writerRoot(t, 'TEST-native-writer-');
  asPlatform(t, 'win32');
  let native = root + '-TEST-native-spelling';
  nativeFor(t, root, () => native);
  const lease = acquireProfileWriterLease(root);
  lease.assertCurrent();
  assertAcquiredProfileWriterLease(lease, root);
  native = root + '-TEST-moved';
  assert.throws(() => assertAcquiredProfileWriterLease(lease, root), ProfileWriterUnavailable);
  native = root + '-TEST-native-spelling';
  lease.release();
});

test('other platforms keep the absolute native rule for writer fences', { skip: posixRuleSkip }, (t) => {
  const root = writerRoot(t, 'TEST-posix-writer-');
  asPlatform(t, 'linux');
  // A stable native spelling other than the root itself is refused: no reference is adopted.
  nativeFor(t, root, () => root + '-TEST-native-spelling');
  const lease = acquireProfileWriterLease(root);
  assert.throws(() => lease.assertCurrent(), ProfileWriterUnavailable);
  t.mock.restoreAll();
  syncBuiltinESMExports();
  lease.release();
});

test('a Windows ancestor replaced between the JS proof and the native reference is refused', (t) => {
  const root = writerRoot(t, 'TEST-window-writer-');
  asPlatform(t, 'win32');
  // The first native resolution precedes the JS proof; the change appears only after it.
  nativeFor(t, root, (call) => (call === 1 ? root : root + '-TEST-replaced-ancestor'));
  assert.throws(() => acquireProfileWriterLease(root), ProfileWriterUnavailable);
  assert.deepEqual(readdirSync(root), [], 'no writer lock is published');
});

test('a refused Windows native resolution fails closed and names only its errno code', (t) => {
  const root = writerRoot(t, 'TEST-native-error-writer-');
  asPlatform(t, 'win32');
  nativeFor(t, root, () => {
    throw Object.assign(new Error(`TEST refused ${root}`), { code: 'EISDIR' });
  });
  assert.throws(() => acquireProfileWriterLease(root), (error: unknown) =>
    error instanceof ProfileWriterUnavailable &&
    error.message === 'Profile writer unavailable: native realpath EISDIR' &&
    !error.message.includes(root));
  assert.deepEqual(readdirSync(root), []);
});

for (const platform of ['linux', 'win32'] as const)
  test(`an ancestor alias after acceptance refuses the writer (${platform} rule)`,
    { skip: platform === 'linux' && posixRuleSkip }, (t) => {
    const parent = writerRoot(t, 'TEST-writer-ancestor-');
    const original = join(parent, 'original-parent'), retained = join(parent, 'retained-parent');
    const root = join(original, 'host');
    mkdirSync(root, { recursive: true });
    asPlatform(t, platform);
    const lease = acquireProfileWriterLease(root);
    lease.assertCurrent();
    renameSync(original, retained);
    symlinkSync(retained, original, process.platform === 'win32' ? 'junction' : 'dir');
    try {
      assert.throws(() => lease.assertCurrent(), ProfileWriterUnavailable);
      assert.throws(() => acquireProfileWriterLease(root), ProfileWriterUnavailable);
    } finally {
      rmSync(original, { force: true });
      renameSync(retained, original);
    }
    lease.release();
  });

test('structural, copied, forged and proxied leases cannot issue acquired authority', (t) => {
  const { root, lease } = acquiredFixture(t);
  let callbacks = 0;
  const callbacksOnly = {
    assertCurrent: () => {
      callbacks++;
    },
    release: () => {
      callbacks++;
    },
  };
  const copy = { ...lease, ...callbacksOnly };
  const forged = Object.assign(
    Object.create(Object.getPrototypeOf(lease)),
    callbacksOnly
  ) as typeof lease;
  const proxy = new Proxy(lease, {
    get() {
      callbacks++;
      throw new Error('TEST public property must not be read');
    },
    getPrototypeOf() {
      callbacks++;
      throw new Error('TEST prototype must not be read');
    },
  });
  for (const invalid of [callbacksOnly, copy, forged, proxy])
    assert.throws(() => assertAcquiredProfileWriterLease(invalid, root), ProfileWriterUnavailable);
  const constructor = Object.getPrototypeOf(lease).constructor as new (
    ...args: unknown[]
  ) => object;
  assert.throws(
    () =>
      Reflect.construct(constructor, [
        Symbol('TEST foreign issuer'),
        root,
        callbacksOnly.assertCurrent,
        callbacksOnly.release,
      ]),
    ProfileWriterUnavailable
  );
  assert.equal(callbacks, 0);
  assertAcquiredProfileWriterLease(lease, root);
});

test('wrong-root and foreign-lease requests cannot poison either acquired original', (t) => {
  const first = acquiredFixture(t),
    second = acquiredFixture(t);
  for (const root of [second.root, first.root + '/.', first.root + '/..'])
    assert.throws(
      () => assertAcquiredProfileWriterLease(first.lease, root),
      ProfileWriterUnavailable
    );
  assert.throws(
    () => assertAcquiredProfileWriterLease(second.lease, first.root),
    ProfileWriterUnavailable
  );
  assertAcquiredProfileWriterLease(first.lease, first.root);
  assertAcquiredProfileWriterLease(second.lease, second.root);
});

test('acquired proof calls its retained original instead of a replaced public callback', (t) => {
  const { root, lease } = acquiredFixture(t),
    moved = root + '-TEST-moved';
  const current = lease.assertCurrent;
  let callbacks = 0;
  lease.assertCurrent = () => {
    callbacks++;
  };
  renameSync(root, moved);
  try {
    assert.throws(() => assertAcquiredProfileWriterLease(lease, root), ProfileWriterUnavailable);
  } finally {
    renameSync(moved, root);
    lease.assertCurrent = current;
  }
  assert.equal(callbacks, 0);
  assert.throws(() => assertAcquiredProfileWriterLease(lease, root), ProfileWriterUnavailable);
  current();
});

test('detached methods preserve cleanup and a later acquisition cannot revive a released lease', (t) => {
  const { root, lease } = acquiredFixture(t);
  const current = lease.assertCurrent,
    release = lease.release;
  current();
  release();
  release();
  assert.throws(current, ProfileWriterUnavailable);
  assert.throws(() => assertAcquiredProfileWriterLease(lease, root), ProfileWriterUnavailable);
  const next = acquireProfileWriterLease(root);
  try {
    assertAcquiredProfileWriterLease(next, root);
    assert.throws(() => assertAcquiredProfileWriterLease(lease, root), ProfileWriterUnavailable);
  } finally {
    next.release();
  }
});

for (const boundary of ['acquired-check', 'current', 'release'] as const) {
  test(
    'observed lease loss stays ineligible after original restoration through ' + boundary,
    (t) => {
      const { root, lease } = acquiredFixture(t),
        moved = root + '-TEST-original';
      assertAcquiredProfileWriterLease(lease, root);
      renameSync(root, moved);
      try {
        assert.throws(
          () =>
            boundary === 'acquired-check'
              ? assertAcquiredProfileWriterLease(lease, root)
              : boundary === 'current'
                ? lease.assertCurrent()
                : lease.release(),
          ProfileWriterUnavailable
        );
      } finally {
        renameSync(moved, root);
      }
      assert.throws(() => assertAcquiredProfileWriterLease(lease, root), ProfileWriterUnavailable);
      lease.assertCurrent();
      lease.release();
      lease.release();
      const next = acquireProfileWriterLease(root);
      try {
        assertAcquiredProfileWriterLease(next, root);
        assert.throws(
          () => assertAcquiredProfileWriterLease(lease, root),
          ProfileWriterUnavailable
        );
      } finally {
        next.release();
      }
    }
  );
}

test('failed release cannot touch a replacement root and still cleans its restored original', (t) => {
  const { root, lease } = acquiredFixture(t),
    moved = root + '-TEST-original';
  const lock = join(root, '.legacy-agent-host-writer.lock'),
    foreign = 'TEST foreign lock bytes';
  renameSync(root, moved);
  try {
    mkdirSync(root);
    writeFileSync(lock, foreign);
    assert.throws(() => lease.release(), ProfileWriterUnavailable);
    assert.equal(readFileSync(lock, 'utf8'), foreign);
  } finally {
    rmSync(root, { recursive: true, force: true });
    renameSync(moved, root);
  }
  assert.throws(() => assertAcquiredProfileWriterLease(lease, root), ProfileWriterUnavailable);
  lease.assertCurrent();
  lease.release();
  const next = acquireProfileWriterLease(root);
  try {
    assertAcquiredProfileWriterLease(next, root);
  } finally {
    next.release();
  }
});

test('a shared writer root observation is fresh, exact and refuses like the lease check', (t) => {
  const { root, lease } = acquiredFixture(t),
    moved = root + '-TEST-shared-original';
  const observed = observeAcquiredWriterRoot(lease.assertCurrent, root)!;
  assert.ok(Object.isFrozen(observed));
  assert.equal(observed.resolution, realpathSync.native(root));
  assert.equal(observed.stat.ino, fs.lstatSync(root, { bigint: true }).ino);
  // Only the exact acquired check of exactly its root shares; anything else observes itself.
  assert.equal(observeAcquiredWriterRoot(() => lease.assertCurrent(), root), undefined);
  assert.equal(observeAcquiredWriterRoot(lease.assertCurrent, root + '-TEST-other'), undefined);
  renameSync(root, moved);
  try {
    mkdirSync(root);
    assert.throws(() => observeAcquiredWriterRoot(lease.assertCurrent, root), ProfileWriterUnavailable);
  } finally {
    rmSync(root, { recursive: true, force: true });
    renameSync(moved, root);
  }
  // The refusal is the lease's own: its acquired authority stays lost, nothing is remembered.
  assert.throws(() => assertAcquiredProfileWriterLease(lease, root), ProfileWriterUnavailable);
  assert.ok(observeAcquiredWriterRoot(lease.assertCurrent, root));
  lease.release();
  assert.throws(() => observeAcquiredWriterRoot(lease.assertCurrent, root), ProfileWriterUnavailable);
});

test(
  'one captured writer per store; crash permits store recovery without adopting providers',
  { timeout: 10000 },
  async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-host-writer-')));
    const otherRoot = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-host-other-writer-')));
    const moduleUrl = new URL('../dist/adapters/profile/ProfileWriterLease.js', import.meta.url);
    const child = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
      import { acquireProfileWriterLease } from ${JSON.stringify(moduleUrl.href)};
      const lease = acquireProfileWriterLease(process.argv[1]);
      process.stdout.write('owned\\n');
      process.stdin.resume();
      process.once('SIGTERM', () => { lease.release(); process.exit(0); });
    `,
        root,
      ],
      { stdio: ['pipe', 'pipe', 'pipe'] }
    );
    const childExit = once(child, 'exit');
    let other: ReturnType<typeof acquireProfileWriterLease> | undefined;
    try {
      const readiness = await Promise.race([
        once(child.stdout, 'data').then(([data]) => String(data)),
        childExit.then(() => {
          throw new Error('Writer exited before readiness');
        }),
      ]);
      assert.equal(readiness, 'owned\n');
      assert.throws(() => acquireProfileWriterLease(root), ProfileWriterUnavailable);
      other = acquireProfileWriterLease(otherRoot);
      other.assertCurrent();
      child.kill('SIGKILL');
      const [, signal] = await childExit;
      assert.equal(signal, 'SIGKILL');
      const recovered = acquireProfileWriterLease(root);
      recovered.assertCurrent();
      other.assertCurrent();
      recovered.release();
      recovered.release();
      assert.throws(() => recovered.assertCurrent(), ProfileWriterUnavailable);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await childExit;
      other?.release();
      rmSync(root, { recursive: true, force: true });
      rmSync(otherRoot, { recursive: true, force: true });
    }
  }
);

test('store aliases cannot create a second writer and malformed lock is held', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-host-writer-alias-')));
  const alias = `${root}-alias`;
  let lease: ReturnType<typeof acquireProfileWriterLease> | undefined;
  try {
    symlinkSync(root, alias, process.platform === 'win32' ? 'junction' : 'dir');
    lease = acquireProfileWriterLease(root);
    assert.throws(() => acquireProfileWriterLease(alias), ProfileWriterUnavailable);
    assert.throws(() => acquireProfileWriterLease(`${root}/..`), ProfileWriterUnavailable);
    lease.assertCurrent();
    lease.release();
    writeFileSync(join(root, '.legacy-agent-host-writer.lock'), 'incomplete-unknown-owner');
    assert.throws(() => acquireProfileWriterLease(root), ProfileWriterUnavailable);
  } finally {
    lease?.release();
    rmSync(alias, { force: true });
    rmSync(root, { recursive: true, force: true });
  }
});
