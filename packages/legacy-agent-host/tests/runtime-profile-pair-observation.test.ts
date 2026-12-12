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
import { ProfileGuardBracket } from '../dist/composition/profileGuardBrackets.js';
import { passGuard, verificationBarrier, withVerificationPass } from '../dist/adapters/fs/verificationPass.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import type { MemberProfilePairs } from '../dist/composition/MemberEntry.js';
import { assertMemberProfilePairsMatch, normalizeMemberProfilePairs } from '../dist/composition/memberProfilePairChecks.js';
import { runtimeDigest } from '../dist/runtime/identity.js';

function testRoot(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-profile-pair-observation-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'TEST-original.json');
  writeFileSync(path, 'TEST-original');
  const identity = new FileHostFingerprintIdentity(
    root,
    { ownerId: 'TEST-owner', profileId: 'TEST-profile' },
    () => {}
  ).createInitial(() => {});
  return { root, path, identity };
}

function testProfile(root: string, memberId = 'TEST-member') {
  return runtimeMemberProfileSchema.parse({
    provider: 'claude',
    cwd: root,
    executable: { path: realpathSync(process.execPath), sha256: 'a'.repeat(64) },
    environment: { HOME: root },
    teamId: 'TEST-team',
    memberId,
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
}

async function fixture(t: TestContext, nominal = true) {
  const { root, path, identity } = testRoot(t);
  const baseProfile = testProfile(root);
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

test('shared original methods preserve distinct receivers and invalidate an enclosing guard after caller code', async (t) => {
  const f = await fixture(t), secondPath = `${f.path}.second`;
  writeFileSync(secondPath, 'TEST-original');
  const firstProfile = structuredClone(f.entry.baseProfile), secondProfile = structuredClone(f.entry.baseProfile);
  const paths = new WeakMap<object, string>([[firstProfile, f.path], [secondProfile, secondPath]]);
  function assertCurrent(this: { profile: object }): void {
    const path = paths.get(this.profile);
    assert.ok(path, 'the original method receives its captured profile receiver');
    assert.equal(readFileSync(path, 'utf8'), 'TEST-original');
  }
  const first = await PreparedRuntimeProfileIdentity.prepareDerived({
    profile: firstProfile, previous: f.base, assertCurrent, assertPreparationCurrent() {},
  });
  const second = await PreparedRuntimeProfileIdentity.prepareDerived({
    profile: secondProfile, previous: f.base, assertCurrent, assertPreparationCurrent() {},
  });
  withVerificationPass(() => {
    first.assertCurrent();
    writeFileSync(secondPath, 'TEST-replacement');
    assert.throws(() => second.assertCurrent());
  });
  writeFileSync(secondPath, 'TEST-original');
  assert.throws(() => second.assertCurrent(), { code: 'hold' });
  assert.doesNotThrow(() => first.assertCurrent(), 'the independent receiver remains current');
  const enclosing = {}, check = () => first.assertCurrent();
  withVerificationPass(() => {
    passGuard(enclosing, check);
    writeFileSync(f.path, 'TEST-replacement');
    assert.throws(() => passGuard(enclosing, check));
  });
  writeFileSync(f.path, 'TEST-original');
  assert.throws(() => first.assertCurrent(), { code: 'hold' });
});

for (const boundary of ['profile-parser', 'header-callback'] as const) {
  test(`physical Header loss inside the ${boundary} is observed by the closing profile check`, async (t) => {
    const f = await fixture(t), header = f.originalInput.identity;
    const path = join(f.entry.baseProfile.cwd, '.host-fingerprint-identity.json'), bytes = readFileSync(path);
    let changed = false;
    const lose = () => { if (!changed) { changed = true; rmSync(path); } };
    let check: () => unknown;
    if (boundary === 'profile-parser') {
      const profile = { ...f.entry.baseProfile };
      Object.defineProperty(profile, 'model', {
        enumerable: true,
        get() { lose(); return f.entry.baseProfile.model; },
      });
      check = () => f.base.digest(profile);
    } else {
      check = () => f.base.assertHeader({
        value: header.value,
        assertCurrent() { header.assertCurrent(); lose(); },
      });
    }
    assert.throws(() => withVerificationPass(check));
    assert.equal(changed, true, 'the actual caller-code boundary removed the physical Header');
    writeFileSync(path, bytes, { mode: 0o600 });
    assert.throws(() => f.base.assertCurrent(), { code: 'hold' });
  });
}

for (const kind of ['base', 'effective'] as const)
test(`retained ${kind} material without its companion stays metadata and cannot qualify a profile`, async (t) => {
  const f = await fixture(t), selected = structuredClone(f.expected);
  if (kind === 'base') {
    delete selected.baseConfigurationIdentity;
    selected.baseConfigurationDigest = runtimeDigest(f.entry.baseProfile);
  } else {
    delete selected.configurationIdentity;
    selected.configurationDigest = runtimeDigest(f.entry.profile);
  }
  const original = structuredClone(selected);
  assert.deepEqual(normalizeMemberProfilePairs(selected), original);
  assert.throws(() => assertMemberProfilePairsMatch(f.entry, selected, f.expected),
    { code: 'hold', reason: 'runtime-profile-original' });
  assert.deepEqual(selected, original);
  assert.doesNotThrow(() => assertMemberProfilePairsMatch(f.entry, f.expected, f.read()));
});

test('one guard brackets nominal checks of every proof issued for it and loses them on a failed close', async (t) => {
  const { root, path, identity } = testRoot(t);
  let reads = 0;
  const read = () => {
    reads++;
    assert.equal(readFileSync(path, 'utf8'), 'TEST-original');
  };
  const guard = () => read(),
    foreign = () => read();
  const profiles = ['TEST-a', 'TEST-b', 'TEST-c'].map((memberId) => testProfile(root, memberId));
  const prepare = (profile: (typeof profiles)[number], assertCurrent: () => void) =>
    PreparedRuntimeProfileIdentity.prepare({
      profile,
      identity,
      assertCurrent,
      assertPreparationCurrent() {},
    });
  const proofs = await Promise.all(profiles.map((profile) => prepare(profile, guard)));
  const other = await prepare(profiles[0]!, foreign);
  const expected = proofs.map((proof, index) => proof.digest(profiles[index]!));
  reads = 0;
  assert.deepEqual(
    PreparedRuntimeProfileIdentity.withGuard(guard, (digest) =>
      proofs.map((proof, index) => digest(proof, profiles[index]!))
    ),
    expected
  );
  assert.equal(reads, 2, 'one opening and one closing read cover every proof issued for the guard');
  reads = 0;
  PreparedRuntimeProfileIdentity.withGuard(guard, (digest) => digest(other, profiles[0]!));
  assert.equal(reads, 4, 'a proof issued for another guard still reads its own original twice');
  let leaked:
    | ((proof: (typeof proofs)[number], profile: (typeof profiles)[number]) => string)
    | undefined;
  PreparedRuntimeProfileIdentity.withGuard(guard, (digest) => {
    leaked = digest;
  });
  reads = 0;
  assert.equal(leaked!(proofs[0]!, profiles[0]!), expected[0]);
  assert.equal(reads, 2, 'the bracket token never outlives its call');
  assert.throws(() =>
    PreparedRuntimeProfileIdentity.withGuard(guard, (digest) => {
      digest(proofs[1]!, profiles[1]!);
      writeFileSync(path, 'TEST-replacement');
    })
  );
  writeFileSync(path, 'TEST-original');
  assert.throws(() => proofs[1]!.digest(profiles[1]!), { code: 'hold' }, 'covered loss is sticky');
  assert.equal(
    proofs[2]!.digest(profiles[2]!),
    expected[2],
    'an uncovered proof keeps its own state'
  );
});

test('a current scope reads the base guard only at its boundaries and loses the proof on a failed close', async (t) => {
  const f = await fixture(t);
  f.reset();
  const digest = PreparedRuntimeProfileIdentity.withCurrent(f.base, () => {
    for (let index = 0; index < 3; index++) {
      assert.deepEqual(f.read(), f.expected);
      f.effective.assertCurrent();
    }
    return f.base.digest(f.entry.baseProfile);
  });
  assert.equal(digest, f.expected.baseConfigurationDigest);
  assert.equal(f.reads(), 2, 'nested pair, derived and digest reads reuse the two boundary reads');
  f.reset();
  assert.deepEqual(f.read(), f.expected);
  assert.equal(f.reads(), 2, 'the cover never outlives its synchronous call');
  f.reset();
  PreparedRuntimeProfileIdentity.withCurrent(f.base, () => {
    f.read();
    verificationBarrier('write');
    f.read();
  });
  assert.equal(f.reads(), 4, 'an original write ends the cover for every later read');
  assert.throws(() =>
    PreparedRuntimeProfileIdentity.withCurrent(f.base, () => {
      f.read();
      writeFileSync(f.path, 'TEST-replacement');
      f.read();
    })
  );
  writeFileSync(f.path, 'TEST-original');
  assert.throws(() => f.read(), { code: 'hold' }, 'the failed closing read loses the proof');
});

test('profile brackets read a nested template guard once per boundary and lose its dependents on a failed close', async (t) => {
  const { root, path, identity } = testRoot(t);
  let reads = 0;
  const team = () => {
    reads++;
    assert.equal(readFileSync(path, 'utf8'), 'TEST-original');
  };
  const profiles = ['TEST-a', 'TEST-b'].map((memberId) => testProfile(root, memberId));
  const prepare = (profile: (typeof profiles)[number], assertCurrent: () => void) =>
    PreparedRuntimeProfileIdentity.prepare({ profile, identity, assertCurrent, assertPreparationCurrent() {} });
  // Template proofs are issued for the Team guard; member proofs check every template under it.
  const chain = async () => {
    const templates = await Promise.all(profiles.map((profile) => prepare(profile, team)));
    const inspect = () => {
      PreparedRuntimeProfileIdentity.withGuard(team, (digest) =>
        templates.forEach((proof, index) => digest(proof, profiles[index]!))
      );
    };
    return { templates, members: await Promise.all(profiles.map((profile) => prepare(profile, inspect))) };
  };
  const { templates, members } = await chain();
  reads = 0;
  members[0]!.assertCurrent();
  assert.equal(reads, 2, 'an unbracketed member read brackets the Team guard itself');
  reads = 0;
  PreparedRuntimeProfileIdentity.withCurrent(members[0]!, () => {
    members[0]!.assertCurrent();
    members[1]!.digest(profiles[1]!);
  });
  assert.equal(reads, 2, 'the scope and every member read inside it share one Team read per boundary');
  assert.throws(() =>
    PreparedRuntimeProfileIdentity.withCurrent(members[0]!, () => {
      members[1]!.digest(profiles[1]!);
      writeFileSync(path, 'TEST-replacement');
    })
  );
  writeFileSync(path, 'TEST-original');
  for (const proof of [...members, ...templates])
    assert.throws(() => proof.assertCurrent(), { code: 'hold' }, 'every proof relying on the open guard is lost');

  const second = await chain();
  reads = 0;
  const projected = ProfileGuardBracket.read(() => {
    for (const member of second.members) for (let index = 0; index < 3; index++) member.assertCurrent();
    return 'TEST-projected';
  });
  assert.equal(projected, 'TEST-projected');
  assert.equal(reads, 2, 'a pure read opens the Team guard once and closes it once');
  let runs = 0;
  const current = ProfileGuardBracket.read(() => {
    runs++;
    const result = second.members.map((member) => {
      try {
        member.assertCurrent();
        return true;
      } catch {
        return false;
      }
    });
    if (runs === 1) writeFileSync(path, 'TEST-replacement');
    return result;
  });
  writeFileSync(path, 'TEST-original');
  assert.equal(runs, 2, 'a failed closing guard runs the pure read again');
  assert.deepEqual(current, [false, false], 'the second run reports the losses of the failed close');
});
