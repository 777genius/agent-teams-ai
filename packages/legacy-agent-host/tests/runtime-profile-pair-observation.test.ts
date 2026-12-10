import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { PreparedRuntimeProfileIdentity } from '../dist/composition/PreparedRuntimeRecipeTemplates.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import type { MemberProfilePairs } from '../dist/composition/MemberEntry.js';

async function fixture(t: TestContext, nominal = true) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-profile-pair-observation-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'TEST-original.json');
  writeFileSync(path, 'TEST-original');
  const identity = new FileHostFingerprintIdentity(
    root,
    { ownerId: 'TEST-owner', profileId: 'TEST-profile' },
    () => {}
  ).createInitial(() => {});
  const baseProfile = runtimeMemberProfileSchema.parse({
    provider: 'claude',
    cwd: root,
    executable: { path: realpathSync(process.execPath), sha256: 'a'.repeat(64) },
    environment: { HOME: root },
    teamId: 'TEST-team',
    memberId: 'TEST-member',
    principalId: 'TEST-principal',
    sessionId: 'TEST-base',
    generation: 1,
    configRevision: 'TEST-revision',
    model: 'TEST-model',
    accountBinding: 'TEST-account',
    nativeTools: [],
    autoAllowedTools: [],
    limits: {
      queuedInputs: 4,
      inputBytes: 65536,
      outputBytes: 8192,
      outputEvents: 16,
      pendingInteractions: 4,
      timeoutMs: 1000,
    },
  });
  const profile = { ...structuredClone(baseProfile), sessionId: 'TEST-effective', generation: 2 };
  let reads = 0,
    onRead = () => {};
  const originalInput = {
    profile: baseProfile,
    identity,
    assertPreparationCurrent() {},
    assertCurrent() {
      assert.equal(this.profile, baseProfile, 'the original callback keeps its actual receiver');
      reads++;
      assert.equal(readFileSync(path, 'utf8'), 'TEST-original');
      onRead();
    },
  };
  const base = await PreparedRuntimeProfileIdentity.prepare(originalInput);
  const effective = nominal
    ? await PreparedRuntimeProfileIdentity.prepareForOriginal({
        profile,
        previous: base,
        original: base,
        assertPreparationCurrent() {},
      })
    : await PreparedRuntimeProfileIdentity.prepareDerived({
        profile,
        previous: base,
        assertCurrent: () => base.assertCurrent(),
        assertPreparationCurrent() {},
      });
  const entry = { baseProfile, profile, baseProfileIdentity: base, profileIdentity: effective };
  const expected: MemberProfilePairs = {
    baseConfigurationDigest: base.digest(baseProfile),
    baseConfigurationIdentity: { ...base.identity },
    configurationDigest: effective.digest(profile),
    configurationIdentity: { ...effective.identity },
  };
  return {
    path,
    entry,
    base,
    effective,
    expected,
    originalInput,
    reset() {
      reads = 0;
    },
    reads: () => reads,
    onRead(callback: () => void) {
      onRead = callback;
    },
    read: (metadata = () => structuredClone(expected)) =>
      PreparedRuntimeProfileIdentity.readMemberPairs(entry, metadata),
  };
}

test('profile pair observation brackets each read with two actual original reads and no derivation', async (t) => {
  const f = await fixture(t),
    derive = t.mock.method(crypto, 'scrypt', crypto.scrypt);
  syncBuiltinESMExports();
  try {
    for (let index = 0; index < 3; index++) {
      f.reset();
      assert.deepEqual(f.read(), f.expected);
      assert.equal(f.reads(), 2, 'pure nominal digests do not recursively reread the same owner');
      await Promise.resolve();
    }
    assert.equal(derive.mock.callCount(), 0);
  } finally {
    derive.mock.restore();
    syncBuiltinESMExports();
  }
});

test('profile pair metadata mutation is refused by the closing original and remains lost', async (t) => {
  const f = await fixture(t);
  assert.throws(() =>
    f.read(() => {
      writeFileSync(f.path, 'TEST-replacement');
      return f.expected;
    })
  );
  writeFileSync(f.path, 'TEST-original');
  assert.throws(() => f.read(), { code: 'hold' });
});

test('profile pair observation cannot replace the captured root callback', async (t) => {
  const f = await fixture(t),
    original = f.originalInput.assertCurrent;
  assert.throws(
    () =>
      f.read(() => {
        writeFileSync(f.path, 'TEST-replacement');
        f.originalInput.assertCurrent = () => {};
        return f.expected;
      }),
    { code: 'hold' }
  );
  f.originalInput.assertCurrent = original;
  writeFileSync(f.path, 'TEST-original');
  assert.throws(() => f.read(), { code: 'hold' });
});

test('public reentrant profile reads receive no observation token and retain observed loss', async (t) => {
  const f = await fixture(t);
  assert.throws(
    () =>
      f.read(() => {
        writeFileSync(f.path, 'TEST-replacement');
        assert.throws(() => f.base.digest(f.entry.baseProfile));
        writeFileSync(f.path, 'TEST-original');
        return f.expected;
      }),
    { code: 'hold' }
  );
  assert.throws(() => f.read(), { code: 'hold' });
});

test('the closing profile owner cannot change a raw material alias after the pair was read', async (t) => {
  const f = await fixture(t);
  f.reset();
  f.onRead(() => {
    if (f.reads() === 2) f.entry.profile.model = 'TEST-other-model';
  });
  assert.throws(() => f.read(), { code: 'hold' });
  f.entry.profile.model = 'TEST-model';
  assert.throws(() => f.read(), { code: 'hold' });
});

test('ordinary reentry from the closing owner performs its own complete observation', async (t) => {
  const f = await fixture(t);
  f.reset();
  f.onRead(() => {
    if (f.reads() === 2) assert.deepEqual(f.read(), f.expected);
  });
  assert.deepEqual(f.read(), f.expected);
  assert.equal(f.reads(), 4, 'the nested public read has independent opening and closing owners');
});

test('an arbitrary equivalent callback does not claim the nominal profile relationship', async (t) => {
  const f = await fixture(t, false);
  f.reset();
  assert.deepEqual(f.read(), f.expected);
  assert.equal(f.reads(), 8, 'the existing full guard path remains for unassociated originals');
});

test('profile pair observation rejects accessor material without invoking it', async (t) => {
  const f = await fixture(t);
  let reads = 0;
  Object.defineProperty(f.entry, 'profile', {
    get() {
      reads++;
      return f.entry.baseProfile;
    },
  });
  assert.throws(() => f.read(), { code: 'hold' });
  assert.equal(reads, 0);
});
