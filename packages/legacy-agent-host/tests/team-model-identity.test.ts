import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import {
  FileHostFingerprintIdentity, HostFingerprintIdentityUnavailable,
} from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import {
  PreparedTeamModelIdentity, teamModelIdentityMaterial,
} from '../dist/composition/prepareTeamModelIdentity.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import { canonicalManagementValue } from '../dist/management/identity.js';
import { deriveSecretFingerprint } from '../dist/management/secretFingerprint.js';
import { TeamLaunchError } from '../dist/team-launch/contracts.js';
import type { JsonValue } from '../dist/contracts.js';
import type { ClaudeMemberProfile } from '../dist/composition/runtimeProfile.js';

const testOptions = { concurrency: false, timeout: 15_000 };
const held = (error: unknown) => error instanceof TeamLaunchError && error.code === 'hold';
const refuse = (): never => { throw new TeamLaunchError('hold', 'TEST-original'); };

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-model-identity-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const expected = { ownerId: 'TEST-owner', profileId: 'TEST-host' };
  const store = new FileHostFingerprintIdentity(root, expected, () => {});
  const identity = store.createInitial(() => {});
  const path = join(root, '.host-fingerprint-identity.json');
  const profile = runtimeMemberProfileSchema.parse({
    provider: 'claude', cwd: root,
    executable: { path: process.execPath, sha256: 'a'.repeat(64) },
    environment: { HOME: root, TEST_KEY: 'TEST-inline-secret' },
    teamId: 'TEST-team', memberId: 'TEST-member', principalId: 'TEST-principal',
    sessionId: 'TEST-session', generation: 0, configRevision: 'TEST-revision',
    model: 'TEST-model', accountBinding: 'TEST-account',
    limits: { queuedInputs: 4, inputBytes: 65536, outputBytes: 8192,
      outputEvents: 16, pendingInteractions: 4, timeoutMs: 1000 },
    nativeTools: [], autoAllowedTools: [], extraArgs: ['TEST-private-argument'],
    nativeOptions: { projectInstructions: { append: 'TEST private instructions' } },
  });
  if (profile.provider !== 'claude') throw new Error('TEST expected Claude profile');
  return { root, path, identity, profile,
    reopen: () => new FileHostFingerprintIdentity(root, expected, () => {}).readExisting()! };
}

/** Independent decoder: reconstruct source JSON instead of comparing implementation internals. */
function decode(material: ReturnType<typeof teamModelIdentityMaterial>): JsonValue[] {
  const reference = (value: JsonValue | undefined): number => {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 ||
        value >= material.nodes.length) throw new Error('TEST invalid material reference');
    return value;
  };
  const read = (index: number): JsonValue => {
    const node = material.nodes[index];
    assert.ok(Array.isArray(node));
    switch (node[0]) {
      case 'null': return null;
      case 'string':
      case 'number':
      case 'boolean':
        assert.equal(typeof node[1], node[0]);
        return node[1]!;
      case 'array':
        assert.ok(Array.isArray(node[1]));
        return node[1].map(value => read(reference(value)));
      case 'object':
        assert.ok(Array.isArray(node[1]));
        return Object.fromEntries(node[1].map(pair => {
          assert.ok(Array.isArray(pair));
          if (typeof pair[0] !== 'string') throw new Error('TEST invalid property');
          return [pair[0], read(reference(pair[1]))];
        }));
      default: throw new Error('TEST unknown material node');
    }
  };
  return material.roots.map(read);
}

/** Controls only await/lifetime boundaries; cryptographic formula tests use actual scrypt. */
function deferredCrypto(t: TestContext) {
  const callbacks: Parameters<typeof crypto.scrypt>[4][] = [];
  const buffers: Buffer[] = [];
  const pending: Promise<unknown>[] = [];
  let started = 0;
  t.mock.method(crypto, 'scrypt', (...[input, salt, length, options, callback]: Parameters<typeof crypto.scrypt>) => {
    assert.ok(Buffer.isBuffer(input));
    assert.ok(Buffer.isBuffer(salt));
    assert.equal(length, 32);
    assert.deepEqual(options, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
    started++;
    buffers.push(input, salt);
    callbacks.push(callback);
  });
  syncBuiltinESMExports();
  const finish = () => {
    const callback = callbacks.shift();
    assert.ok(callback, 'TEST expected original pending crypto callback');
    callback(null, Buffer.alloc(32, 0x61));
  };
  t.after(async () => {
    let timer: NodeJS.Timeout | undefined;
    try {
      let count = 0;
      while (callbacks.length) {
        assert.ok(++count <= 4, 'TEST bounded callback cleanup');
        finish();
      }
      await Promise.race([
        Promise.allSettled(pending),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('TEST proof cleanup did not settle')), 1000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });
  return { buffers, finish, started: () => started,
    track<T>(value: Promise<T>): Promise<T> {
      pending.push(value);
      void value.catch(() => {});
      return value;
    } };
}

test('raw identity material preserves canonical JSON, special own keys, root order and multiplicity', () => {
  const own = Object.fromEntries([['__proto__', { key: 'TEST secret' }], ['constructor', 1]]);
  const documents = [
    { z: ['TEST-string', null, true, false, 0, -0, 1.25, undefined], a: own, omitted: undefined },
    'TEST-string', 0, null, ['number', 0], { zero: 0 },
  ];
  const material = teamModelIdentityMaterial(documents);
  assert.equal(canonicalManagementValue(decode(material)), canonicalManagementValue(documents));
  const decoded = decode(material)[0];
  assert.ok(decoded && typeof decoded === 'object' && !Array.isArray(decoded));
  const ownDecoded = decoded.a;
  assert.ok(ownDecoded && typeof ownDecoded === 'object' && !Array.isArray(ownDecoded));
  assert.ok(Object.hasOwn(ownDecoded, '__proto__'));
  assert.deepEqual(teamModelIdentityMaterial([{ b: 2, a: 1 }]),
    teamModelIdentityMaterial([{ a: 1, b: 2 }]));
  assert.notDeepEqual(teamModelIdentityMaterial(['first', 'second']),
    teamModelIdentityMaterial(['second', 'first']));
  assert.notDeepEqual(teamModelIdentityMaterial(['same']), teamModelIdentityMaterial(['same', 'same']));
});

test('256 full raw recipes use one direct KDF and retain their exact private material', testOptions, async (t) => {
  const f = fixture(t), chunk = 'TEST-' + 'x'.repeat(65531);
  const profiles: ClaudeMemberProfile[] = Array.from({ length: 256 }, (_unused, index) => ({
    ...structuredClone(f.profile),
    memberId: 'TEST-member-' + index, principalId: 'TEST-principal-' + index,
    sessionId: 'TEST-session-' + index, configRevision: 'TEST-revision-' + index,
    environment: { ...f.profile.environment, TEST_KEY: chunk },
  }));
  const context = { source: 'TEST-original-source', sourceRevision: 'TEST-publication' };
  const material = teamModelIdentityMaterial([context, ...profiles]);
  const expandedBytes = profiles.reduce((sum, profile) =>
    sum + Buffer.byteLength(canonicalManagementValue(profile)), 0);
  assert.ok(expandedBytes > 16 * 1024 * 1024);
  assert.ok(Buffer.byteLength(JSON.stringify(material)) < 256 * 1024);
  assert.deepEqual(decode(material), [context, ...profiles]);
  const real = crypto.scrypt;
  let calls = 0;
  t.mock.method(crypto, 'scrypt', (...args: Parameters<typeof crypto.scrypt>) => {
    calls++;
    return real(...args);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const proof = await PreparedTeamModelIdentity.prepare({
    purpose: 'saved-team-source-v2', profiles, context, identity: f.identity, assertCurrent() {},
  });
  assert.equal(calls, 1);
  const expected = await deriveSecretFingerprint({
    domain: 'agent-teams/saved-team-source-v2',
    ownerId: f.identity.value.ownerId, profileId: f.identity.value.profileId, material,
  }, { ...f.identity.value.fingerprintKdf });
  assert.equal(proof.fingerprint, expected.fingerprint);
  proof.assertMatches('saved-team-source-v2', profiles, context);
  const serialized = JSON.stringify(proof);
  assert.equal(serialized.includes(chunk), false);
  assert.doesNotMatch(serialized, /TEST-private-argument|TEST private instructions/);
});

test('the same original header produces stable reopened identities without changing private files', testOptions, async (t) => {
  const f = fixture(t), before = readFileSync(f.path), context = { source: 'TEST-source' };
  const first = await PreparedTeamModelIdentity.prepare({
    purpose: 'saved-team-source-v2', profiles: [f.profile], context,
    identity: f.identity, assertCurrent() {},
  });
  const reopened = await PreparedTeamModelIdentity.prepare({
    purpose: 'saved-team-source-v2', profiles: [structuredClone(f.profile)], context: structuredClone(context),
    identity: f.reopen(), assertCurrent() {},
  });
  assert.equal(first.token('saved-model-'), reopened.token('saved-model-'));
  assert.match(first.token('saved-model-'), /^saved-model-v2-[a-f0-9]{32}-[a-f0-9]{64}$/u);
  assert.equal(Reflect.set(first.fingerprintKdf, 'salt', '11'.repeat(16)), false);
  assert.equal(readFileSync(f.path).equals(before), true);
  assert.throws(() => first.assertMatches('team-model-profile-v2', [f.profile], context), held);
});

test('full Runtime arguments and instructions remain bound when other selected fields are unchanged', testOptions, async (t) => {
  const f = fixture(t);
  const capture = (profile: ClaudeMemberProfile) => PreparedTeamModelIdentity.prepare({
    purpose: 'team-model-profile-v2', profiles: [profile], context: {},
    identity: f.identity, assertCurrent() {},
  });
  const original = await capture(f.profile);
  const changedArgs = { ...structuredClone(f.profile), extraArgs: ['TEST-next-private-argument'] };
  const changedInstructions = { ...structuredClone(f.profile),
    nativeOptions: { ...f.profile.nativeOptions, projectInstructions: { append: 'TEST next private instructions' } } };
  assert.notEqual((await capture(changedArgs)).fingerprint, original.fingerprint);
  assert.notEqual((await capture(changedInstructions)).fingerprint, original.fingerprint);
  assert.throws(() => original.assertMatches('team-model-profile-v2', [changedArgs], {}), held);
});

test('issued identity keeps lifetime guards separate from its completed preparation', testOptions, async (t) => {
  const f = fixture(t);
  let preparing = true;
  const proof = await PreparedTeamModelIdentity.prepare({
    purpose: 'team-model-profile-v2', profiles: [f.profile], context: {},
    identity: f.identity, assertCurrent() {},
    assertPreparationCurrent() { if (!preparing) refuse(); },
  });
  preparing = false;
  assert.doesNotThrow(() => proof.assertCurrent());
  assert.doesNotThrow(() => proof.assertMatches('team-model-profile-v2', [f.profile], {}));
  const previous = f.profile.environment.TEST_KEY;
  f.profile.environment.TEST_KEY = 'TEST-replaced-key';
  assert.throws(() => proof.assertCurrent(), held);
  f.profile.environment.TEST_KEY = previous!;
  assert.throws(() => proof.assertCurrent(), held, 'observed original loss stays sticky after equal bytes return');
});

for (const change of ['profile', 'context', 'cancel', 'header'] as const) {
  test('original ' + change + ' loss during crypto cannot issue a public model identity', testOptions, async (t) => {
    const f = fixture(t), boundary = deferredCrypto(t), context = { source: 'TEST-original' };
    let preparing = true, issued = false;
    const pending = boundary.track(PreparedTeamModelIdentity.prepare({
      purpose: 'team-model-profile-v2', profiles: [f.profile], context,
      identity: f.identity, assertCurrent() {},
      assertPreparationCurrent() { if (!preparing) refuse(); },
    }));
    void pending.then(() => { issued = true; }, () => {});
    assert.equal(boundary.started(), 1);
    if (change === 'profile') f.profile.environment.TEST_KEY = 'TEST-replaced-key';
    else if (change === 'context') context.source = 'TEST-replaced-source';
    else if (change === 'cancel') preparing = false;
    else unlinkSync(f.path);
    assert.equal(issued, false);
    assert.ok(boundary.buffers[0]!.some(byte => byte !== 0),
      'caller loss never releases crypto-owned input ahead of the actual callback');
    boundary.finish();
    await assert.rejects(pending, change === 'header'
      ? (error: unknown) => error instanceof HostFingerprintIdentityUnavailable : held);
    assert.equal(issued, false);
    assert.equal(boundary.started(), 1);
    for (const buffer of boundary.buffers) assert.ok(buffer.every(byte => byte === 0));
  });
}
