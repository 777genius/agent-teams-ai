import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import {
  PreparedRuntimeRecipeTemplates,
  PreparedRuntimeProfileIdentity,
  runtimeProfileMaterialRecipe,
  runtimeProfileDigestFromMaterial,
} from '../dist/composition/PreparedRuntimeRecipeTemplates.js';
import { RetainedRuntimeRecipeOriginal } from '../dist/composition/RetainedRuntimeRecipeOriginal.js';
import { resolveRuntimeRecipe } from '../dist/composition/runtimeRecipe.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import { storedModelProbeSchema } from '../dist/management/commandRecords.js';
import {
  profileDigestIdentitySchema,
  sameProfileDigestPair,
  validProfileDigestPairs,
} from '../dist/management/commandIdentity.js';
import {
  canonicalManagementValue,
  managementDigest,
  managementValuesEqual,
} from '../dist/management/identity.js';
import { deriveSecretFingerprint } from '../dist/management/secretFingerprint.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { effectId } from '../dist/team/identity.js';
import { TeamLaunchError } from '../dist/team-launch/contracts.js';
import type { RuntimeMemberProfile } from '../dist/composition/runtimeProfile.js';

const options = { concurrency: false, timeout: 15_000 };
const held = (error: unknown) => error instanceof TeamLaunchError && error.code === 'hold';

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-runtime-template-identity-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const owner = { ownerId: 'TEST-owner', profileId: 'TEST-host' };
  const header = new FileHostFingerprintIdentity(root, owner, () => {}).createInitial(() => {});
  const common = {
    cwd: root, executable: { path: realpathSync(process.execPath), sha256: 'a'.repeat(64) },
    environment: { HOME: root, TEST_KEY: 'TEST-private-template-key' },
    teamId: 'TEST-template-team', memberId: 'TEST-template-member', principalId: 'TEST-template-principal',
    sessionId: 'TEST-template-session', generation: 0, configRevision: 'TEST-template-revision',
    model: 'TEST-model', accountBinding: 'TEST-account',
    limits: { queuedInputs: 4, inputBytes: 65536, outputBytes: 8192,
      outputEvents: 16, pendingInteractions: 4, timeoutMs: 1000 },
  };
  const claude = runtimeMemberProfileSchema.parse({
    ...common, provider: 'claude', nativeTools: [], autoAllowedTools: [],
    extraArgs: ['TEST-private-argument'], nativeOptions: { projectInstructions: { append: 'TEST-private-instructions' } },
  });
  const opencode = runtimeMemberProfileSchema.parse({
    ...common, provider: 'opencode', protocolRevision: '1.19.4',
    environment: { ...common.environment, XDG_CONFIG_HOME: root, XDG_DATA_HOME: root, XDG_CACHE_HOME: root },
    endpoint: 'http://127.0.0.1:12345', nativeOptions: { providerId: 'TEST-provider', agent: 'build' },
  });
  const prepare = (templates: readonly RuntimeMemberProfile[], current = () => {},
    preparation?: () => void) => PreparedRuntimeRecipeTemplates.prepare({
    templates, identity: header, assertCurrent: current,
    ...(preparation ? { assertPreparationCurrent: preparation } : {}),
  });
  return { root, header, owner, claude, opencode, prepare,
    bytes: () => readFileSync(join(root, '.host-fingerprint-identity.json')) };
}

test('fresh template selection requires a nominal raw proof; restoring alone grants no legacy path', options, async t => {
  const f = fixture(t), runtime = { members: [], providerTemplates: [f.claude] };
  for (const restoring of [false, true])
    assert.throws(() => resolveRuntimeRecipe(runtime, 'TEST-team', 'TEST-member', 'anthropic', restoring), held);
  const exact = resolveRuntimeRecipe({ members: [f.claude] }, f.claude.teamId, f.claude.memberId, 'anthropic');
  assert.deepEqual(exact, f.claude);
  assert.notEqual(exact, f.claude);
  const prepared = await f.prepare(runtime.providerTemplates);
  const material = {
    domain: 'agent-teams/runtime-template/v2', ownerId: f.owner.ownerId,
    profileId: f.owner.profileId, template: f.claude,
  };
  const expected = await deriveSecretFingerprint(material, { ...f.header.value.fingerprintKdf });
  assert.equal(prepared.fingerprint(f.claude), expected.fingerprint, 'the exact raw template enters the KDF');
  const selection = effectId('runtime-template', 'TEST-team', 'TEST-member', expected.fingerprint);
  const recipe = resolveRuntimeRecipe(runtime, 'TEST-team', 'TEST-member', 'anthropic', false, prepared);
  assert.equal(recipe.principalId, 'agent:' + selection);
  assert.equal(recipe.sessionId, effectId('session', selection));
  assert.equal(recipe.configRevision, 'template-' + selection);
  assert.equal(recipe.environment.TEST_KEY, f.claude.environment.TEST_KEY);
  assert.doesNotMatch(JSON.stringify(prepared), /TEST-private-template-key|TEST-private-argument|TEST-private-instructions/);
  const forged = Object.create(Object.getPrototypeOf(prepared)) as PreparedRuntimeRecipeTemplates;
  assert.throws(() => resolveRuntimeRecipe(runtime, 'TEST-team', 'TEST-member', 'anthropic', false, forged), held);
});

test('cold preparation and an unrelated provider retain the same original template identity', options, async t => {
  const f = fixture(t), before = f.bytes();
  const first = await f.prepare([f.claude]);
  const both = await f.prepare([f.opencode, f.claude]);
  const reopened = await PreparedRuntimeRecipeTemplates.prepare({
    templates: [structuredClone(f.claude)],
    identity: new FileHostFingerprintIdentity(f.root, f.owner, () => {}).readExisting()!,
    assertCurrent() {},
  });
  assert.equal(first.fingerprint(f.claude), both.fingerprint(f.claude));
  assert.equal(first.fingerprint(f.claude), reopened.fingerprint(f.claude));
  assert.notEqual(both.fingerprint(f.claude), both.fingerprint(f.opencode));
  assert.equal(f.bytes().equals(before), true);
  assert.equal(Reflect.set(first.fingerprintKdf, 'salt', 'f'.repeat(32)), false);
});

test('raw template changes and observed lifetime loss cannot heal an already issued proof', options, async t => {
  const f = fixture(t), templates = [f.claude];
  let preparing = true;
  const prepared = await f.prepare(templates, () => {}, () => {
    if (!preparing) throw new Error('TEST template preparation ended');
  });
  preparing = false;
  assert.doesNotThrow(() => prepared.fingerprint(f.claude), 'completed preparation authority is not retained');
  const other = structuredClone(f.claude);
  other.environment.TEST_KEY = 'TEST-another-key';
  assert.throws(() => prepared.fingerprint(other), held);
  assert.doesNotThrow(() => prepared.fingerprint(f.claude), 'a foreign argument does not replace or poison the original');
  const old = f.claude.environment.TEST_KEY;
  f.claude.environment.TEST_KEY = 'TEST-replaced-key';
  assert.throws(() => prepared.assertCurrent(), held);
  f.claude.environment.TEST_KEY = old!;
  assert.throws(() => prepared.assertCurrent(), held);
});

test('duplicate or excessive private templates refuse before crypto admission', options, async t => {
  const f = fixture(t);
  const mock = t.mock.method(crypto, 'scrypt', () => assert.fail('TEST invalid templates cannot derive a proof'));
  syncBuiltinESMExports();
  try {
    await assert.rejects(f.prepare([f.claude, structuredClone(f.claude)]), held);
    await assert.rejects(f.prepare([f.claude, f.opencode, f.claude, f.opencode]), held);
  } finally { mock.mock.restore(); syncBuiltinESMExports(); }
});

test('only a full actual markerless original authorizes historical template reconstruction', options, async t => {
  const f = fixture(t), teamId = 'TEST-retained-team', memberId = 'TEST-retained-member';
  // Independent historical fixture formula, never used by a fresh production capture.
  const selected = effectId('runtime-template', teamId, memberId, runtimeDigest(f.claude));
  const legacy = runtimeMemberProfileSchema.parse({ ...f.claude, teamId, memberId,
    principalId: 'agent:' + selected, sessionId: effectId('session', selected), configRevision: 'template-' + selected });
  const profileId = 'team-probe-' + runtimeDigest(legacy);
  const row = storedModelProbeSchema.parse({
    schemaVersion: 1, kind: 'model.probe', commandId: 'TEST-retained-template-probe',
    profileId, configRevision: profileId, resourceId: 'b'.repeat(64), selectionDigest: 'c'.repeat(64),
    providerId: 'TEST-provider', modelId: 'TEST-model', fingerprint: 'd'.repeat(64),
    phase: 'completed', ok: true, resourceHeld: false, context: 'e'.repeat(64), expiresAt: Date.now() + 60_000,
  });
  const store = new FileManagementCommandStore(f.root);
  store.write(row);
  const read = () => store.read(row.commandId);
  const original = RetainedRuntimeRecipeOriginal.capture({
    teamId, memberIds: [memberId], original: read(), readOriginal: read, assertCurrent() {},
  });
  const runtime = { members: [], providerTemplates: [f.claude] };
  const result = resolveRuntimeRecipe(runtime, teamId, memberId, 'anthropic', true, original);
  assert.deepEqual(result, legacy);
  assert.equal('team-probe-' + runtimeDigest(result), row.profileId);
  assert.throws(() => resolveRuntimeRecipe(runtime, teamId, 'TEST-new-member', 'anthropic', true, original), held);
  assert.throws(() => resolveRuntimeRecipe(runtime, 'TEST-new-team', memberId, 'anthropic', true, original), held);
  store.write({ ...row, expiresAt: row.expiresAt + 1 });
  assert.throws(() => resolveRuntimeRecipe(runtime, teamId, memberId, 'anthropic', true, original), held);
  store.write(row);
  assert.throws(() => resolveRuntimeRecipe(runtime, teamId, memberId, 'anthropic', true, original), held);
  const fresh = RetainedRuntimeRecipeOriginal.capture({
    teamId, memberIds: [memberId], original: read(), readOriginal: read, assertCurrent() {},
  });
  assert.deepEqual(resolveRuntimeRecipe(runtime, teamId, memberId, 'anthropic', true, fresh), legacy);
  assert.deepEqual(read(), row);
  const protectedRow = { ...row, selectionFingerprintKdf: f.header.value.fingerprintKdf };
  assert.throws(() => RetainedRuntimeRecipeOriginal.capture({
    teamId, memberIds: [memberId], original: protectedRow, readOriginal: () => protectedRow, assertCurrent() {},
  }), held);
});

for (const loss of ['template', 'cancel'] as const) {
  test('template ' + loss + ' loss during KDF cannot issue synchronous recipe authority', options, async t => {
    const f = fixture(t);
    let callback: Parameters<typeof crypto.scrypt>[4] | undefined, current = true, issued = false;
    const buffers: Buffer[] = [];
    const mock = t.mock.method(crypto, 'scrypt', (...[input, salt, length, settings, next]: Parameters<typeof crypto.scrypt>) => {
      assert.ok(Buffer.isBuffer(input)); assert.ok(Buffer.isBuffer(salt));
      assert.equal(length, 32);
      assert.deepEqual(settings, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
      buffers.push(input, salt); callback = next;
    });
    syncBuiltinESMExports();
    const pending = f.prepare([f.claude], () => {}, () => {
      if (!current) throw new Error('TEST original template preparation cancelled');
    });
    const observed = pending.then(() => { issued = true; });
    void observed.catch(() => {});
    const finish = () => { const next = callback; callback = undefined; next?.(null, Buffer.alloc(32, 0x61)); };
    try {
      assert.ok(callback, 'the actual bounded crypto queue owns the original operation');
      if (loss === 'template') f.claude.environment.TEST_KEY = 'TEST-replaced-during-crypto';
      else current = false;
      assert.equal(issued, false);
      assert.ok(buffers[0]!.some(byte => byte !== 0));
      finish();
      await assert.rejects(pending, loss === 'template' ? held : /TEST original template preparation cancelled/);
      assert.equal(issued, false);
      for (const buffer of buffers) assert.ok(buffer.every(byte => byte === 0));
    } finally {
      finish(); await observed.catch(() => {});
      mock.mock.restore(); syncBuiltinESMExports();
    }
  });
}

test(
  'profile companions validate their own digest while preserving historical and null pairs',
  options,
  () => {
    const hash = 'a'.repeat(64),
      identity = {
        version: 1 as const,
        fingerprintKdf: { version: 1 as const, salt: '22'.repeat(16) },
      };
    for (const [digest, companion] of [
      ['recipeDigest', 'recipeIdentity'],
      ['templateDigest', 'templateDigestIdentity'],
      ['configurationDigest', 'configurationIdentity'],
      ['baseConfigurationDigest', 'baseConfigurationIdentity'],
    ] as const) {
      assert.equal(validProfileDigestPairs({ [digest]: hash }), true);
      assert.equal(validProfileDigestPairs({ [digest]: hash, [companion]: identity }), true);
      for (const marker of [
        undefined,
        null,
        { ...identity, version: 2 },
        { ...identity, extra: true },
        { version: 1 },
        { ...identity, fingerprintKdf: { ...identity.fingerprintKdf, N: 32768 } },
      ])
        assert.equal(validProfileDigestPairs({ [digest]: hash, [companion]: marker }), false);
      for (const value of [undefined, null, 'invalid'])
        assert.equal(validProfileDigestPairs({ [digest]: value, [companion]: identity }), false);
      assert.equal(validProfileDigestPairs({ [companion]: identity }), false);
    }
    assert.equal(profileDigestIdentitySchema.safeParse(identity).success, true);
    assert.equal(
      validProfileDigestPairs({
        baseConfigurationDigest: hash,
        configurationDigest: hash,
        configurationIdentity: identity,
      }),
      true,
      'mixed original pairs are not upgraded'
    );
    assert.equal(
      validProfileDigestPairs({ configurationDigest: null }),
      true,
      'the owning Skip validator decides eligibility'
    );
    assert.equal(sameProfileDigestPair(null, undefined, null, undefined), true);
    assert.equal(
      sameProfileDigestPair(undefined, undefined, undefined, undefined),
      true,
      'structural equality deliberately does not satisfy a runnable required-hash check'
    );
    assert.equal(sameProfileDigestPair(hash, undefined, hash, identity), false);
    assert.equal(sameProfileDigestPair(hash, identity, hash, structuredClone(identity)), true);
    assert.equal(
      sameProfileDigestPair(hash, identity, hash, {
        ...identity,
        fingerprintKdf: { version: 1, salt: '33'.repeat(16) },
      }),
      false
    );
    assert.equal(sameProfileDigestPair(hash, identity, 'b'.repeat(64), identity), false);
  }
);

test(
  'profile material and each of six public labels have independent literal identities',
  options,
  async (t) => {
    const f = fixture(t),
      keys = [
        'teamId',
        'memberId',
        'principalId',
        'sessionId',
        'generation',
        'configRevision',
      ] as const;
    const material: Record<string, unknown> = structuredClone(f.claude);
    for (const key of keys) delete material[key];
    const expectedMaterial = {
      domain: 'agent-teams/runtime-profile-material/v1',
      owner: f.owner,
      material,
    };
    assert.deepEqual(runtimeProfileMaterialRecipe(f.claude, f.owner), expectedMaterial);
    const original = crypto.scrypt;
    let calls = 0;
    const mock = t.mock.method(crypto, 'scrypt', (...args: Parameters<typeof crypto.scrypt>) => {
      calls++;
      original(...args);
    });
    syncBuiltinESMExports();
    try {
      const proof = await PreparedRuntimeProfileIdentity.prepare({
        profile: f.claude,
        identity: f.header,
        assertCurrent() {},
        assertPreparationCurrent() {},
      });
      assert.equal(calls, 1);
      const expected = await deriveSecretFingerprint(
        expectedMaterial,
        f.header.value.fingerprintKdf
      );
      const beforeProjection = calls;
      const labels = Object.fromEntries(keys.map((key) => [key, f.claude[key]]));
      const digest = managementDigest({
        domain: 'agent-teams/runtime-profile/v1',
        fingerprintKdf: f.header.value.fingerprintKdf,
        materialFingerprint: expected.fingerprint,
        labels,
      });
      assert.equal(proof.digest(f.claude), digest);
      assert.equal(
        runtimeProfileDigestFromMaterial(
          f.claude,
          f.header.value.fingerprintKdf,
          expected.fingerprint
        ),
        digest
      );
      for (const key of keys) {
        const changed = structuredClone(f.claude);
        Reflect.set(
          changed,
          key,
          key === 'generation' ? f.claude.generation + 1 : `${String(f.claude[key])}-next`
        );
        assert.notEqual(proof.digest(changed), digest, key);
        assert.equal(
          proof.digest(changed),
          managementDigest({
            domain: 'agent-teams/runtime-profile/v1',
            fingerprintKdf: f.header.value.fingerprintKdf,
            materialFingerprint: expected.fingerprint,
            labels: { ...labels, [key]: changed[key] },
          })
        );
      }
      assert.equal(
        calls,
        beforeProjection,
        'synchronous public-label projection never starts material work'
      );
      assert.doesNotMatch(
        JSON.stringify(proof),
        /TEST-private-template-key|TEST-private-argument|TEST-private-instructions/
      );
      assert.equal(Reflect.set(proof.identity.fingerprintKdf, 'salt', 'f'.repeat(32)), false);
    } finally {
      mock.mock.restore();
      syncBuiltinESMExports();
    }
  }
);

test(
  'all strict provider materials and optional fields use the complete original schema projection',
  options,
  async (t) => {
    const f = fixture(t);
    const codex = runtimeMemberProfileSchema.parse({
      ...Object.fromEntries(
        Object.entries(f.claude).filter(
          ([key]) => !['nativeTools', 'autoAllowedTools'].includes(key)
        )
      ),
      provider: 'codex',
      protocolRevision: '0.169.0',
      environment: { ...f.claude.environment, CODEX_HOME: f.root },
      nativeOptions: {
        approvalPolicy: 'never',
        sandbox: 'read-only',
        developerInstructions: 'TEST-codex-private',
      },
    });
    const embedded = runtimeMemberProfileSchema.parse({
      ...f.opencode,
      nativeGeneration: 'v2',
      protocolRevision: '2.1.4',
      embedded: {
        version: '2.1.4',
        directory: f.root,
        manifestSha256: 'c'.repeat(64),
        platform: process.platform,
        arch: process.arch,
        externalDirectory: 'deny',
        providerConfiguration: {
          'TEST-provider': { options: { apiKey: 'TEST-embedded-private' } },
        },
      },
    });
    for (const profile of [f.claude, codex, f.opencode, embedded]) {
      const raw: Record<string, unknown> = structuredClone(profile);
      for (const key of [
        'teamId',
        'memberId',
        'principalId',
        'sessionId',
        'generation',
        'configRevision',
      ])
        delete raw[key];
      const expected = {
        domain: 'agent-teams/runtime-profile-material/v1',
        owner: f.owner,
        material: raw,
      };
      assert.deepEqual(runtimeProfileMaterialRecipe(profile, f.owner), expected);
      const proof = await PreparedRuntimeProfileIdentity.prepare({
        profile,
        identity: f.header,
        assertCurrent() {},
        assertPreparationCurrent() {},
      });
      const fingerprint = await deriveSecretFingerprint(expected, f.header.value.fingerprintKdf);
      assert.equal(
        proof.digest(profile),
        runtimeProfileDigestFromMaterial(
          profile,
          f.header.value.fingerprintKdf,
          fingerprint.fingerprint
        )
      );
      for (const changed of [
        { ...profile, environment: { ...profile.environment, TEST_KEY: 'TEST-replacement' } },
        { ...profile, accountBinding: 'TEST-other-account' },
        { ...profile, model: 'TEST-other-model' },
        { ...profile, cwd: join(f.root, 'TEST-other-workspace') },
        {
          ...profile,
          limits: { ...profile.limits, queuedInputs: profile.limits.queuedInputs + 1 },
        },
        { ...profile, executable: { ...profile.executable, sha256: 'd'.repeat(64) } },
      ])
        assert.throws(() => proof.digest(changed), held);
      assert.doesNotThrow(
        () => proof.digest(profile),
        'a foreign material argument never poisons the actual original'
      );
    }
    const absent = structuredClone(f.claude);
    delete absent.extraArgs;
    const explicit = { ...absent, extraArgs: undefined };
    assert.equal(
      canonicalManagementValue(runtimeProfileMaterialRecipe(absent, f.owner)),
      canonicalManagementValue(runtimeProfileMaterialRecipe(explicit, f.owner)),
      'strict optional undefined preserves the existing canonical omission semantics'
    );
    assert.throws(() =>
      runtimeProfileMaterialRecipe(
        Object.assign({}, absent, { TEST_unknown: 'TEST-value' }),
        f.owner
      )
    );
  }
);

test(
  'profile proof requires actual issuance and retains observed material and Header loss',
  options,
  async (t) => {
    const f = fixture(t);
    let operationCurrent = true;
    const proof = await PreparedRuntimeProfileIdentity.prepare({
      profile: f.claude,
      identity: f.header,
      assertCurrent() {},
      assertPreparationCurrent() {
        if (!operationCurrent) throw new Error('TEST operation retired');
      },
    });
    operationCurrent = false;
    assert.doesNotThrow(
      () => proof.digest(f.claude),
      'the completed operation is not a lifetime guard'
    );
    for (const fake of [
      structuredClone(proof),
      Object.create(Object.getPrototypeOf(proof)) as unknown,
      { identity: proof.identity },
    ]) {
      assert.equal(PreparedRuntimeProfileIdentity.is(fake), false);
      assert.throws(
        () => Reflect.apply(PreparedRuntimeProfileIdentity.prototype.assertCurrent, fake, []),
        held
      );
      assert.throws(
        () => Reflect.apply(PreparedRuntimeProfileIdentity.prototype.digest, fake, [f.claude]),
        held
      );
    }
    assert.throws(
      () =>
        Reflect.construct(PreparedRuntimeProfileIdentity, [
          Symbol('TEST-unissued'),
          f.header,
          runtimeProfileMaterialRecipe(f.claude, f.owner),
          'a'.repeat(64),
          () => {},
        ]),
      held
    );
    const old = f.claude.environment.TEST_KEY;
    f.claude.environment.TEST_KEY = 'TEST-observed-material-loss';
    assert.throws(() => proof.assertCurrent(), held);
    f.claude.environment.TEST_KEY = old!;
    assert.throws(() => proof.assertCurrent(), held);
    const fresh = await PreparedRuntimeProfileIdentity.prepare({
      profile: f.claude,
      identity: f.header,
      assertCurrent() {},
      assertPreparationCurrent() {},
    });
    const bytes = f.bytes(),
      path = join(f.root, '.host-fingerprint-identity.json');
    rmSync(path);
    assert.throws(() => fresh.assertCurrent());
    writeFileSync(path, bytes, { mode: 0o600 });
    assert.throws(
      () => fresh.assertCurrent(),
      held,
      'restoring bytes cannot revive the same observed loss'
    );
  }
);

for (const loss of ['material', 'source', 'cancel'] as const) {
  test(
    'profile ' + loss + ' retirement retains actual crypto settlement and cannot issue late',
    options,
    async (t) => {
      const f = fixture(t);
      let callback: Parameters<typeof crypto.scrypt>[4] | undefined,
        sourceCurrent = true,
        operationCurrent = true;
      let settled = false,
        issued = false;
      const buffers: Buffer[] = [];
      const mock = t.mock.method(
        crypto,
        'scrypt',
        (...[input, salt, length, settings, next]: Parameters<typeof crypto.scrypt>) => {
          assert.ok(Buffer.isBuffer(input));
          assert.ok(Buffer.isBuffer(salt));
          assert.equal(length, 32);
          assert.deepEqual(settings, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
          buffers.push(input, salt);
          callback = next;
        }
      );
      syncBuiltinESMExports();
      const pending = PreparedRuntimeProfileIdentity.prepare({
        profile: f.claude,
        identity: f.header,
        assertCurrent() {
          if (!sourceCurrent) throw new TeamLaunchError('hold', 'TEST-source-lost');
        },
        assertPreparationCurrent() {
          if (!operationCurrent) throw new Error('TEST operation retired');
        },
      });
      const observed = pending
        .then(() => {
          issued = true;
        })
        .finally(() => {
          settled = true;
        });
      void observed.catch(() => {});
      const finish = () => {
        const next = callback;
        callback = undefined;
        next?.(null, Buffer.alloc(32, 0x61));
      };
      try {
        assert.ok(callback);
        if (loss === 'material')
          f.claude.environment.TEST_KEY = 'TEST-replaced-during-material-work';
        if (loss === 'source') sourceCurrent = false;
        if (loss === 'cancel') operationCurrent = false;
        await Promise.resolve();
        assert.equal(settled, false);
        assert.equal(issued, false);
        assert.ok(buffers[0]!.some((byte) => byte !== 0));
        finish();
        await assert.rejects(pending, loss === 'cancel' ? /TEST operation retired/ : held);
        assert.equal(issued, false);
        for (const buffer of buffers) assert.ok(buffer.every((byte) => byte === 0));
      } finally {
        finish();
        await observed.catch(() => {});
        mock.mock.restore();
        syncBuiltinESMExports();
      }
    }
  );
}

for (const loss of ['material', 'source', 'header'] as const) {
  test(
    'derived profile survives predecessor retirement but retains stable ' + loss + ' loss',
    options,
    async (t) => {
      const f = fixture(t);
      let predecessorCurrent = true;
      const source = { revision: 'TEST-original-source' },
        originalSource = structuredClone(source);
      const previous = await PreparedRuntimeProfileIdentity.prepare({
        profile: f.claude,
        identity: f.header,
        assertCurrent() {
          if (!predecessorCurrent) throw new TeamLaunchError('hold', 'TEST-predecessor-retired');
        },
        assertPreparationCurrent() {},
      });
      const profile = { ...structuredClone(f.claude), model: 'TEST-derived-model' };
      const derived = await PreparedRuntimeProfileIdentity.prepareDerived({
        profile,
        previous,
        assertCurrent() {
          if (!managementValuesEqual(source, originalSource))
            throw new TeamLaunchError('hold', 'TEST-source-lost');
        },
        assertPreparationCurrent() {},
      });
      predecessorCurrent = false;
      assert.throws(() => previous.assertCurrent(), held);
      assert.doesNotThrow(
        () => derived.digest(profile),
        'successor does not permanently depend on the retired entry'
      );
      if (loss === 'material') profile.environment.TEST_KEY = 'TEST-derived-material-lost';
      if (loss === 'source') source.revision = 'TEST-replacement-source';
      const bytes = f.bytes(),
        path = join(f.root, '.host-fingerprint-identity.json');
      if (loss === 'header') rmSync(path);
      assert.throws(() => derived.assertCurrent());
      if (loss === 'material') profile.environment.TEST_KEY = f.claude.environment.TEST_KEY!;
      if (loss === 'source') source.revision = originalSource.revision;
      if (loss === 'header') writeFileSync(path, bytes, { mode: 0o600 });
      assert.throws(
        () => derived.assertCurrent(),
        held,
        'restored original bytes do not revive observed stable loss'
      );
    }
  );
}

test(
  'a label-only derived profile reuses material under its own stable original',
  options,
  async (t) => {
    const f = fixture(t),
      original = crypto.scrypt;
    let calls = 0,
      predecessorCurrent = true;
    const mock = t.mock.method(crypto, 'scrypt', (...args: Parameters<typeof crypto.scrypt>) => {
      calls++;
      original(...args);
    });
    syncBuiltinESMExports();
    try {
      const previous = await PreparedRuntimeProfileIdentity.prepare({
        profile: f.claude,
        identity: f.header,
        assertCurrent() {
          if (!predecessorCurrent) throw new TeamLaunchError('hold', 'TEST-retired');
        },
        assertPreparationCurrent() {},
      });
      const profile = { ...structuredClone(f.claude), generation: f.claude.generation + 1 };
      const derived = await PreparedRuntimeProfileIdentity.prepareDerived({
        previous,
        profile,
        assertCurrent() {},
        assertPreparationCurrent() {},
      });
      const old = previous.digest(f.claude);
      predecessorCurrent = false;
      assert.notEqual(derived.digest(profile), old);
      assert.equal(calls, 1, 'same original M requires no second derivation for new public labels');
    } finally {
      mock.mock.restore();
      syncBuiltinESMExports();
    }
  }
);

for (const extraByte of [0, 1]) {
  test(
    'profile material uses the existing direct/chunked boundary at 4MiB plus ' + extraByte,
    options,
    async (t) => {
      const f = fixture(t),
        profile = structuredClone(f.claude),
        boundary = 4 * 1024 * 1024;
      profile.environment.TEST_UNICODE = 'TEST-🚦-"-\\';
      profile.extraArgs = Array.from({ length: 64 }, () => 'a'.repeat(64 * 1024));
      const excess =
        Buffer.byteLength(
          canonicalManagementValue(runtimeProfileMaterialRecipe(profile, f.owner))
        ) - boundary;
      assert.ok(excess > 0 && excess < 64 * 1024);
      profile.extraArgs[63] = 'a'.repeat(64 * 1024 - excess + extraByte);
      const canonical = canonicalManagementValue(runtimeProfileMaterialRecipe(profile, f.owner));
      assert.equal(Buffer.byteLength(canonical), boundary + extraByte);
      assert.notEqual(
        canonical.length,
        Buffer.byteLength(canonical),
        'the boundary is UTF-8 bytes, not UTF-16 units'
      );
      const original = crypto.scrypt,
        calls: { domain: string; bytes: number }[] = [];
      const mock = t.mock.method(crypto, 'scrypt', (...args: Parameters<typeof crypto.scrypt>) => {
        const input = args[0];
        assert.ok(Buffer.isBuffer(input));
        const value = JSON.parse(input.toString('utf8')) as { domain: string };
        calls.push({ domain: value.domain, bytes: input.length });
        original(...args);
      });
      syncBuiltinESMExports();
      try {
        const proof = await PreparedRuntimeProfileIdentity.prepare({
          profile,
          identity: f.header,
          assertCurrent() {},
          assertPreparationCurrent() {},
        });
        assert.match(proof.digest(profile), /^[a-f0-9]{64}$/u);
        if (extraByte === 0)
          assert.deepEqual(calls, [
            { domain: 'agent-teams/runtime-profile-material/v1', bytes: boundary },
          ]);
        else {
          const chunks = new Set<string>();
          for (let offset = 0; offset < canonical.length; offset += 1024 * 1024)
            chunks.add(canonical.slice(offset, offset + 1024 * 1024));
          assert.equal(
            calls.length,
            chunks.size,
            'count distinct actual chunk jobs, including operation-local reuse'
          );
          assert.ok(
            calls.every(
              (call) =>
                call.domain === 'agent-teams/secret-material-chunk/v1' && call.bytes < boundary
            )
          );
        }
      } finally {
        mock.mock.restore();
        syncBuiltinESMExports();
      }
    }
  );
}
