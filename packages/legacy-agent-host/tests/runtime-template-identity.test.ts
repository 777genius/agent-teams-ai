import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { PreparedRuntimeRecipeTemplates } from '../dist/composition/PreparedRuntimeRecipeTemplates.js';
import { RetainedRuntimeRecipeOriginal } from '../dist/composition/RetainedRuntimeRecipeOriginal.js';
import { resolveRuntimeRecipe } from '../dist/composition/runtimeRecipe.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import { storedModelProbeSchema } from '../dist/management/commandRecords.js';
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
    ...common,
    provider: 'opencode',
    protocolRevision: '1.19.4',
    environment: {
      ...common.environment,
      XDG_CONFIG_HOME: root,
      XDG_DATA_HOME: root,
      XDG_CACHE_HOME: root,
    },
    endpoint: 'http://127.0.0.1:12345',
    nativeOptions: { providerId: 'TEST-provider', agent: 'build' },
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
