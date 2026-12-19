import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { PreparedRuntimeProfileIdentity } from '../dist/composition/PreparedRuntimeRecipeTemplates.js';
import { RuntimeCaptureProofs } from '../dist/composition/runtimeCaptureProofs.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';

async function fixture(t: TestContext, count: number) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-shared-parent-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'TEST-source.json');
  writeFileSync(path, 'TEST-current');
  const identity = new FileHostFingerprintIdentity(
    root,
    { ownerId: 'TEST-owner', profileId: 'TEST-profile' },
    () => {}
  ).createInitial(() => {});
  let parentRuns = 0;
  // One capture-wide stable original: every member proof is prepared under this same guard.
  const stable = () => {
    parentRuns++;
    assert.equal(readFileSync(path, 'utf8'), 'TEST-current');
  };
  const profiles = Array.from({ length: count }, (_, index) =>
    runtimeMemberProfileSchema.parse({
      provider: 'claude',
      cwd: root,
      executable: { path: realpathSync(process.execPath), sha256: 'a'.repeat(64) },
      environment: { HOME: root },
      teamId: 'TEST-team',
      memberId: `TEST-member-${index}`,
      principalId: `TEST-principal-${index}`,
      sessionId: `TEST-session-${index}`,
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
    })
  );
  const proofs: PreparedRuntimeProfileIdentity[] = [];
  for (const profile of profiles)
    proofs.push(
      await PreparedRuntimeProfileIdentity.prepare({
        profile,
        identity,
        assertCurrent: stable,
        assertPreparationCurrent() {},
      })
    );
  return {
    path,
    identity,
    stable,
    profiles,
    proofs,
    rows: () => proofs.map((proof, index) => [proof, profiles[index]!] as const),
    get parentRuns() {
      return parentRuns;
    },
    resetRuns() {
      parentRuns = 0;
    },
  };
}

const digestAll = (
  f: Awaited<ReturnType<typeof fixture>>,
  rows: readonly (readonly [PreparedRuntimeProfileIdentity, (typeof f.profiles)[number]])[] = f.rows()
) =>
  PreparedRuntimeProfileIdentity.withGuard(f.stable, (digest) =>
    rows.map(([proof, profile]) => digest(proof, profile))
  );

test('one Team guard bracket costs two guard reads at any member count', async (t) => {
  const f = await fixture(t, 5);
  f.resetRuns();
  const expected = f.proofs.map((proof, index) => proof.digest(f.profiles[index]!));
  assert.equal(f.parentRuns, 10, 'every separate digest observes the guard before and after');
  f.resetRuns();
  assert.deepEqual(digestAll(f), expected);
  assert.equal(f.parentRuns, 2, 'the bracket observes once before and once after all members');
});

test('a stale source refuses the bracket before any member and unreached proofs stay usable', async (t) => {
  const f = await fixture(t, 3);
  writeFileSync(f.path, 'TEST-replaced');
  f.resetRuns();
  assert.throws(() => digestAll(f));
  assert.equal(f.parentRuns, 1, 'the opening read refuses before any member digest');
  writeFileSync(f.path, 'TEST-current');
  // No member was covered by the refused bracket, so each keeps its own complete observation.
  assert.equal(typeof f.proofs[0]!.digest(f.profiles[0]!), 'string');
  assert.equal(digestAll(f).length, 3);
});

test('a member whose material changed is refused although the shared guard is current', async (t) => {
  const f = await fixture(t, 3);
  const rows = f.rows().map(([proof, profile]) => [proof, structuredClone(profile)] as const);
  rows[1]![1].model = 'TEST-changed-model';
  assert.throws(() => digestAll(f, rows), { reason: 'runtime-profile-original' });
  // A changed raw alias of the prepared profile is refused and the proof remains lost.
  f.profiles[2]!.model = 'TEST-mutated-original';
  assert.throws(() => digestAll(f, f.rows().slice(2)));
  f.profiles[2]!.model = 'TEST-model';
  assert.throws(() => f.proofs[2]!.digest(f.profiles[2]!), { reason: 'runtime-profile-original' });
  assert.throws(() => digestAll(f, f.rows().slice(2)), { reason: 'runtime-profile-original' });
});

test('a retained-original proof is covered through its original; another guard is not', async (t) => {
  const f = await fixture(t, 2);
  const effective = await PreparedRuntimeProfileIdentity.prepareForOriginal({
    profile: f.profiles[0]!,
    previous: f.proofs[0]!,
    original: f.proofs[0]!,
    assertPreparationCurrent() {},
  });
  f.resetRuns();
  assert.equal(digestAll(f, [[effective, f.profiles[0]!]])[0], effective.digest(f.profiles[0]!));
  assert.equal(f.parentRuns, 2 + 2, 'the bracket covers the original; the separate digest reads twice');
  const other = await PreparedRuntimeProfileIdentity.prepare({
    profile: f.profiles[1]!,
    identity: f.identity,
    assertCurrent: () => f.stable(),
    assertPreparationCurrent() {},
  });
  f.resetRuns();
  digestAll(f, [[other, f.profiles[1]!]]);
  assert.equal(f.parentRuns, 4, 'a proof prepared under another guard still reads it itself');
  writeFileSync(f.path, 'TEST-replaced');
  assert.throws(() => effective.digest(f.profiles[0]!));
  writeFileSync(f.path, 'TEST-current');
  assert.throws(() => digestAll(f, [[effective, f.profiles[0]!]]), {
    reason: 'runtime-profile-original',
  });
});

test('the capture proof index returns the first canonical match like the former linear scan', async (t) => {
  const f = await fixture(t, 2);
  const proofs = new RuntimeCaptureProofs();
  const profile = f.profiles[0]!;
  proofs.retain(profile, f.proofs[0]!);
  proofs.retain(structuredClone(profile), f.proofs[1]!);
  const reordered = Object.fromEntries(Object.entries(profile).reverse()) as typeof profile;
  assert.equal(proofs.find(reordered), f.proofs[0], 'key order is not identity; the first proof wins');
  const withUndefined = Object.assign(structuredClone(profile), { TESTabsent: undefined });
  assert.equal(proofs.find(withUndefined), f.proofs[0], 'undefined fields are not canonical');
  assert.equal(proofs.find({ ...profile, model: 'TEST-other' }), undefined);
  const original = structuredClone(profile);
  profile.model = 'TEST-mutated-after-retain';
  assert.equal(proofs.find(profile), undefined, 'a retained profile is a private clone');
  assert.equal(proofs.rows.length, 2);
  assert.throws(() => {
    proofs.rows[0]!.profile.model = 'TEST-in-place';
  }, TypeError, 'a published retained profile cannot change under the index');

  // The published rows stay the source of truth, exactly as for the former linear scan.
  proofs.rows[0]!.identity = f.proofs[1]!;
  assert.equal(proofs.find(original), f.proofs[1], 'a replaced row identity is seen');
  proofs.rows[0]!.identity = f.proofs[0]!;
  proofs.rows[0] = { profile: { ...original, model: 'TEST-replaced-row' }, identity: f.proofs[0]! };
  assert.equal(proofs.find(original), f.proofs[1], 'a replaced row falls back to the linear scan');
  proofs.rows.reverse();
  assert.equal(proofs.find({ ...original, model: 'TEST-replaced-row' }), f.proofs[0]);
});
