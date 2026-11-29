import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { createFilesystemTeamOwner } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { captureOpenCodeConfigurationSource } from '../dist/adapters/providers/OpenCodeConfigurationSource.js';
import { createMemberEntry } from '../dist/composition/createMemberEntry.js';
import {
  attachInitialRuntimeModelAdmission, captureInitialRuntimeMemberAdmission, captureInitialRuntimeModelAdmission,
  initialRuntimeModelAdmissionSchema, initialRuntimeModelProbeScope, inspectInitialRuntimeModelAdmission,
  prepareInitialRuntimeModelAdmissionSource,
} from '../dist/composition/initialRuntimeModelAdmission.js';
import { prepareInitialRuntimeSource } from '../dist/composition/prepareInitialRuntimeSource.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import { teamModelProbeMechanism } from '../dist/composition/teamLaunchModelProbe.js';
import { PreparedManagementTarget } from '../dist/management/PreparedManagementTarget.js';
import { deriveProtectedMaterialFingerprint } from '../dist/management/deriveProtectedMaterialFingerprint.js';
import { managementDigest } from '../dist/management/identity.js';
import { RuntimeOwnerError } from '../dist/runtime/contracts.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { TeamLaunchOwner } from '../dist/team-launch/TeamLaunchOwner.js';
import type { HostedTeam } from '../dist/composition/MemberEntry.js';
import type { InitialRuntimeModelAdmission } from '../dist/composition/initialRuntimeModelAdmission.js';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';

const providerId = 'TEST-provider', modelId = 'TEST-model';
const options = { concurrency: false, timeout: 30_000 };
const held = (error: unknown) => error instanceof RuntimeOwnerError && error.code === 'hold';
const refuse = (): never => { throw new RuntimeOwnerError('hold'); };

function files(root: string, prefix = ''): [string, string][] {
  return readdirSync(join(root, prefix), { withFileTypes: true }).flatMap((row): [string, string][] => {
    const path = join(prefix, row.name);
    return row.isDirectory() ? files(root, path) : [[path, readFileSync(join(root, path)).toString('hex')]];
  });
}

function fixture(t: TestContext, generation: 'v1' | 'v2' = 'v2') {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-initial-source-')));
  const home = join(root, 'home'), data = join(root, 'data'), cwd = join(root, 'workspace');
  const store = join(data, 'opencode'), config = join(root, 'config'), cache = join(root, 'cache');
  for (const path of [home, data, cwd, store, config, cache]) mkdirSync(path, { mode: 0o700 });
  const authPath = join(store, 'auth.json'), configPath = join(cwd, 'opencode.json');
  const member = runtimeMemberProfileSchema.parse({
    provider: 'opencode', ...(generation === 'v2' ? { nativeGeneration: 'v2' } : {}),
    protocolRevision: generation === 'v2' ? '2.1.4' : '1.19.4',
    teamId: 'TEST-team', memberId: 'TEST-member', principalId: 'TEST-agent',
    sessionId: 'TEST-session', generation: 1, configRevision: 'TEST-config', cwd, model: modelId,
    accountBinding: 'TEST-account', endpoint: 'http://127.0.0.1:12345',
    executable: { path: process.execPath, sha256: 'a'.repeat(64) },
    environment: { HOME: home, USERPROFILE: home, XDG_DATA_HOME: data,
      XDG_CONFIG_HOME: config, XDG_CACHE_HOME: cache, TEST_PRIVATE: 'TEST-private-environment' },
    ...(generation === 'v2' ? { embedded: {
      version: '2.1.4', directory: root, manifestSha256: 'b'.repeat(64), externalDirectory: 'deny',
      platform: process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux',
      arch: process.arch === 'arm64' ? 'arm64' : 'x64',
    } } : {}),
    nativeOptions: { providerId, agent: 'build' },
    limits: { queuedInputs: 1, inputBytes: 4096, outputBytes: 8192, outputEvents: 100,
      pendingInteractions: 1, timeoutMs: 1000 },
  });
  assert.ok(member.provider === 'opencode');
  const binding = { backendId: 'TEST-owner', teamId: member.teamId, teamName: 'test-initial-source' };
  const definition: TeamHostProfile['teams'][number] = {
    binding,
    scope: { projectId: 'TEST-project', workspaceId: 'TEST-workspace', teamId: member.teamId,
      runId: 'TEST-run', memberId: 'human', generation: '1' },
    members: [{ memberId: member.memberId, name: 'alice', role: 'member',
      delivery: { ...binding, runId: 'TEST-run', memberId: member.memberId, generation: '1' } }],
    grants: [
      { principalId: 'TEST-human', memberName: 'user', permissions: ['read', 'admin'] },
      { principalId: member.principalId, memberName: 'alice', permissions: ['read'] },
    ],
  };
  const profile: TeamHostProfile = {
    schemaVersion: 1, principalId: 'TEST-human', teams: [definition],
    owner: { ownerId: binding.backendId, revision: 'TEST-owner-revision', storageRoot: root,
      profileId: 'TEST-host-profile', protocolVersion: 1, buildId: 'TEST-build',
      nodeSha256: 'c'.repeat(64), hostEntrySha256: 'd'.repeat(64) },
    runtime: { members: [member] },
  };
  const action = { method: 'runtime.open' as const, teamId: member.teamId,
    commandId: 'TEST-initial-open', payload: { memberId: member.memberId } };
  const writeAuth = (key: string) =>
    writeFileSync(authPath, JSON.stringify({ [providerId]: { type: 'api', key } }), { mode: 0o600 });
  const writeConfig = (key: string) => {
    writeFileSync(configPath, JSON.stringify({ provider: { [providerId]: {
      npm: '@ai-sdk/openai-compatible', options: { baseURL: 'https://example.test/v1', apiKey: key },
      models: { [modelId]: { name: 'TEST model' } },
    } } }), { mode: 0o600 });
    if (member.embedded) member.embedded.configurationSource = captureOpenCodeConfigurationSource(member).reference;
  };
  let team: HostedTeam | undefined, launch: TeamLaunchOwner | undefined, opens = 0;
  const makeEntry = (admission: InitialRuntimeModelAdmission) => {
    profile.runtime!.initialModelAdmissions = [admission];
    if (!team) {
      const owner = createFilesystemTeamOwner({ root, binding,
        members: definition.members.map(({ memberId, name, role }) => ({ memberId, name, role })),
        grants: definition.grants.map(({ principalId, memberName, permissions, revoked }) => ({
          principalId,
          memberName,
          permissions,
          ...(revoked === undefined ? {} : { revoked }),
        })) });
      team = { definition: structuredClone(definition), owner, connection: owner.connect(profile.principalId) };
    }
    const entry = createMemberEntry({ root, ownerId: profile.owner.ownerId, team, baseProfile: member });
    const captured = captureInitialRuntimeMemberAdmission(profile, entry);
    assert.ok(captured);
    entry.initialModelAdmission = captured;
    return entry;
  };
  const install = (admission: InitialRuntimeModelAdmission) => {
    const entry = makeEntry(admission);
    assert.ok(team);
    const owner = team.owner;
    launch = new TeamLaunchOwner({
      definition: { launchId: entry.binding.runId, rosterRevision: runtimeDigest(definition),
        members: [{ memberId: member.memberId, binding: entry.binding,
          configurationDigest: runtimeDigest(member), baseConfigurationDigest: runtimeDigest(member),
          runtimeGeneration: member.generation, contextDigest: runtimeDigest('TEST-no-input'),
          configRevision: member.configRevision, skipped: false, timeoutMs: 1000 }] },
      hostIncarnation: 'TEST-host', store: new TeamOwnerStore(root, binding.teamName),
      authorized: (action, callback) => owner.withLaunchAuthority(profile.principalId, action, callback),
      runtime: { read: () => ({ attached: false, nativeReady: false }),
        open: async () => { opens++; throw new Error('TEST no native allocation'); } },
    });
    const originalLaunch = launch;
    return {
      entry, launch: originalLaunch,
      attach: (assertCurrent: () => void = () => {}) => attachInitialRuntimeModelAdmission({
        launch: originalLaunch, entries: [entry], ...action, actorDigest: runtimeDigest('TEST-actor'),
        hostIncarnation: 'TEST-host', assertCurrent,
      }),
      inspect: (selected = entry) => inspectInitialRuntimeModelAdmission({
        launch: originalLaunch, entry: selected, phase: 'preclaim', hostIncarnation: 'TEST-host',
        assertCurrent() {},
      }),
      read: () => originalLaunch.readModelReadiness({ binding: entry.binding,
        configRevision: member.configRevision, configurationDigest: runtimeDigest(member) }),
    };
  };
  t.after(() => {
    try { launch?.seal(); }
    finally { rmSync(root, { recursive: true, force: true }); }
  });
  return { root, home, data, store, authPath, configPath, member, profile, action,
    writeAuth, writeConfig, makeEntry, install, opens: () => opens };
}

/** Controls only the await boundary; positive proofs in this file use the actual primitive. */
function deferredCrypto(t: TestContext) {
  const callbacks: Parameters<typeof crypto.scrypt>[4][] = [];
  const buffers: Buffer[] = [];
  const pending: Promise<unknown>[] = [];
  let starts = 0, restored = false;
  const mocked = t.mock.method(crypto, 'scrypt',
    (...[input, salt, length, parameters, callback]: Parameters<typeof crypto.scrypt>) => {
      assert.ok(Buffer.isBuffer(input) && Buffer.isBuffer(salt));
      assert.equal(length, 32);
      assert.deepEqual(parameters, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
      starts++; buffers.push(input, salt); callbacks.push(callback);
    });
  syncBuiltinESMExports();
  const finish = () => {
    const callback = callbacks.shift(); assert.ok(callback);
    callback(null, Buffer.alloc(32, 0x61));
  };
  return {
    starts: () => starts, buffers, finish,
    track<T>(promise: Promise<T>): Promise<T> {
      pending.push(promise); void promise.catch(() => {}); return promise;
    },
    async restore() {
      if (restored) return;
      restored = true;
      let timer: NodeJS.Timeout | undefined;
      try {
        for (let pass = 0; pass < 16; pass++) {
          while (callbacks.length) finish();
          await nextTurn();
        }
        await Promise.race([
          Promise.allSettled(pending),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => reject(new Error('TEST bounded crypto drain did not finish')), 1000);
          }),
        ]);
      } finally {
        clearTimeout(timer); mocked.mock.restore(); syncBuiltinESMExports();
      }
    },
  };
}

test('fresh V1 authoring protects raw source with its own descriptor and never reads native auth', options, async t => {
  const f = fixture(t, 'v1');
  writeFileSync(f.authPath, 'TEST deliberately invalid auth.json', { mode: 0o600 });
  const before = files(f.root);
  const admission = await captureInitialRuntimeModelAdmission(f.profile, f.action);
  const descriptor = admission.sourceFingerprintKdf;
  assert.ok(descriptor);
  assert.match(descriptor.salt, /^[a-f0-9]{32}$/u);
  assert.equal(Object.isFrozen(admission), true);
  assert.equal(Object.isFrozen(descriptor), true);
  const source = captureOpenCodeConfigurationSource(f.member);
  const expected = await deriveProtectedMaterialFingerprint({
    domain: 'agent-teams/initial-runtime-source/v2', nativeGeneration: 'v1',
    source: source.reference, configuration: source.read(), baseline: null, environment: f.member.environment,
  }, descriptor, () => {});
  assert.equal(admission.targets[0]!.sourceDigest, expected.fingerprint);
  const account = await deriveProtectedMaterialFingerprint({
    domain: 'agent-teams/initial-runtime-account/v2',
    binding: f.member.accountBinding, providerId, home: f.home, data: f.data, key: null, deferred: null,
  }, descriptor, () => {});
  assert.equal(admission.targets[0]!.accountDigest, account.fingerprint);
  const { captureDigest, ...body } = admission;
  assert.equal(captureDigest, managementDigest(body));
  assert.deepEqual(files(f.root), before, 'authoring neither creates a Host header nor modifies source files');
  assert.doesNotMatch(JSON.stringify(admission), /TEST-private-environment|deliberately invalid/);
});

test('actual initial attach and cold preparation reuse the retained descriptor without native work', options, async t => {
  const f = fixture(t);
  f.writeAuth('TEST-original-auth');
  const admission = await captureInitialRuntimeModelAdmission(f.profile, f.action);
  const actual = crypto.scrypt;
  let calls = 0;
  const spy = t.mock.method(crypto, 'scrypt',
    (...[input, salt, length, parameters, callback]: Parameters<typeof crypto.scrypt>) => {
      calls++; actual(input, salt, length, parameters, callback);
    });
  syncBuiltinESMExports();
  try {
    const installed = f.install(admission);
    assert.equal(calls, 0, 'the constructor records provenance without asynchronous preparation');
    await installed.attach();
    const attached = installed.read(), before = files(f.root), preparedCalls = calls;
    assert.ok(preparedCalls > 0);
    assert.equal(attached.consumer.initialProfile?.captureDigest, admission.captureDigest);
    assert.equal(attached.attempt.claimed, false);
    installed.inspect().assertCurrent();
    assert.equal(calls, preparedCalls, 'synchronous inspection never starts a KDF');

    const cold = f.makeEntry(structuredClone(admission));
    assert.throws(() => installed.inspect(cold), held, 'a copied private record is not an in-memory proof');
    await prepareInitialRuntimeModelAdmissionSource(cold, admission.captureDigest, () => {});
    installed.inspect(cold).assertCurrent();
    const coldCalls = calls;
    installed.inspect(cold).assertCurrent();
    assert.equal(calls, coldCalls);
    assert.deepEqual(installed.read(), attached);
    assert.deepEqual(files(f.root), before);
    assert.equal(f.opens(), 0);
  } finally { spy.mock.restore(); syncBuiltinESMExports(); }
});

test('observed auth loss is sticky for an issued capture while a new exact recapture can recover', options, async t => {
  const f = fixture(t);
  f.writeAuth('TEST-original-auth');
  const admission = await captureInitialRuntimeModelAdmission(f.profile, f.action), installed = f.install(admission);
  await installed.attach();
  const original = installed.inspect(), retained = installed.read(), before = files(f.root);
  f.writeAuth('TEST-different-auth');
  assert.throws(original.assertCurrent, held);
  await assert.rejects(prepareInitialRuntimeModelAdmissionSource(
    installed.entry, admission.captureDigest, () => {}
  ), held);
  f.writeAuth('TEST-original-auth');
  assert.throws(original.assertCurrent, held);
  await prepareInitialRuntimeModelAdmissionSource(installed.entry, admission.captureDigest, () => {});
  installed.inspect().assertCurrent();
  assert.throws(original.assertCurrent, held, 'a new capture cannot heal the already invalidated object');
  assert.deepEqual(installed.read(), retained);
  assert.deepEqual(files(f.root), before);
  assert.equal(f.opens(), 0);
});

test('replacing the full initial record never revalidates an old issued source', options, async t => {
  const f = fixture(t), admission = await captureInitialRuntimeModelAdmission(f.profile, f.action);
  const installed = f.install(admission);
  await installed.attach();
  const original = installed.inspect(), retained = installed.entry.initialModelAdmission;
  assert.ok(retained);
  installed.entry.initialModelAdmission = structuredClone(retained);
  assert.throws(original.assertCurrent, held);
  installed.entry.initialModelAdmission = retained;
  assert.throws(original.assertCurrent, held);
  await prepareInitialRuntimeModelAdmissionSource(installed.entry, admission.captureDigest, () => {});
  installed.inspect().assertCurrent();
  assert.throws(original.assertCurrent, held);
  assert.equal(f.opens(), 0);
});

test('a completed preparation guard expires independently of the retained source lifetime', options, async t => {
  const f = fixture(t, 'v1');
  const descriptor = { version: 1 as const, salt: '11'.repeat(16) };
  let live = true, preparing = true;
  const lifetime = () => { if (!live) refuse(); }, operation = () => { if (!preparing) refuse(); };
  const proof = await prepareInitialRuntimeSource(f.member, descriptor, lifetime, operation);
  preparing = false;
  proof.assertCurrent();
  live = false;
  assert.throws(proof.assertCurrent, held);
  live = true;
  assert.throws(proof.assertCurrent, held);
  const recovered = await prepareInitialRuntimeSource(f.member, descriptor, lifetime, () => {});
  assert.equal(recovered.sourceDigest, proof.sourceDigest);
  assert.equal(recovered.accountDigest, proof.accountDigest);
  recovered.assertCurrent();
  assert.throws(proof.assertCurrent, held);
});

for (const change of ['cancel', 'original-input'] as const) {
  test('initial authoring refuses ' + change + ' across the actual crypto continuation', options, async t => {
    const f = fixture(t, 'v1'), before = files(f.root), boundary = deferredCrypto(t);
    let current = true;
    const input = structuredClone(f.action);
    try {
      const pending = boundary.track(captureInitialRuntimeModelAdmission(f.profile, input,
        () => { if (!current) refuse(); }));
      assert.equal(boundary.starts(), 1);
      if (change === 'cancel') current = false;
      else input.payload.memberId = 'TEST-other-member';
      assert.ok(boundary.buffers[0]!.some(value => value !== 0));
      boundary.finish();
      await assert.rejects(pending, held);
      assert.equal(boundary.starts(), 1, 'no further source/account derivation follows refusal');
      for (const buffer of boundary.buffers) assert.ok(buffer.every(value => value === 0));
      assert.equal(f.profile.runtime?.initialModelAdmissions, undefined);
      assert.deepEqual(files(f.root), before);
    } finally { await boundary.restore(); }
  });
}

test('a previous member source is rechecked after later member preparation', options, async t => {
  const f = fixture(t);
  f.writeAuth('TEST-original-first-auth');
  const second = structuredClone(f.member);
  second.memberId = 'TEST-second-member'; second.principalId = 'TEST-second-agent';
  second.sessionId = 'TEST-second-session'; second.nativeOptions.providerId = 'TEST-second-provider';
  f.profile.runtime!.members.push(second);
  const definition = f.profile.teams[0]!;
  definition.members.push({ memberId: second.memberId, name: 'bob', role: 'member',
    delivery: { ...definition.binding, runId: definition.scope.runId, memberId: second.memberId, generation: '1' } });
  definition.grants.push({ principalId: second.principalId, memberName: 'bob', permissions: ['read'] });
  const boundary = deferredCrypto(t);
  try {
    const pending = boundary.track(captureInitialRuntimeModelAdmission(f.profile, {
      method: 'team.launch.start', teamId: f.member.teamId, commandId: 'TEST-initial-group', payload: {},
    }));
    for (let step = 0; step < 3; step++) { boundary.finish(); await nextTurn(); }
    assert.equal(boundary.starts(), 4, 'the second member has begun after all first-member derivations');
    f.writeAuth('TEST-replaced-first-auth');
    await boundary.restore();
    await assert.rejects(pending, held);
    assert.ok(boundary.starts() <= 6);
    assert.equal(f.profile.runtime?.initialModelAdmissions, undefined);
    assert.equal(f.opens(), 0);
  } finally { await boundary.restore(); }
});

test('manual file authoring retains only the original descriptor and never materializes a native key', options, async t => {
  const f = fixture(t), absent = join(f.member.cwd, 'TEST-missing-manual.key');
  f.writeConfig('{file:TEST-missing-manual.key}');
  assert.equal(existsSync(absent), false);
  const before = files(f.root);
  const admission = await captureInitialRuntimeModelAdmission(f.profile, f.action);
  assert.ok(admission.sourceFingerprintKdf);
  assert.equal(admission.targets[0]!.source.kind, 'native-bootstrap');
  assert.equal(existsSync(absent), false);
  assert.deepEqual(files(f.root), before);
  assert.equal(f.opens(), 0);
});

test('legacy ordinary qualification compares only the exact retained old record without new crypto', options, async t => {
  const f = fixture(t), key = 'TEST-legacy-original-auth';
  f.writeAuth(key);
  const fresh = await captureInitialRuntimeModelAdmission(f.profile, f.action);
  const { captureDigest: _captureDigest, sourceFingerprintKdf: _descriptor, ...body } = structuredClone(fresh);
  const identity = (path: string) => {
    const stat = lstatSync(path); return { dev: stat.dev, ino: stat.ino };
  };
  const oldKey = managementDigest({ accountBinding: f.member.accountBinding, providerId,
    namespace: [[f.data, identity(f.data)], [f.home, identity(f.home)]],
    directories: [identity(f.store)], value: { type: 'api', key } });
  body.targets[0]!.sourceDigest = managementDigest(null);
  body.targets[0]!.accountDigest = managementDigest({ binding: f.member.accountBinding, providerId,
    home: f.home, data: f.data, key: oldKey, deferred: null });
  const legacy = initialRuntimeModelAdmissionSchema.parse({ ...body, captureDigest: managementDigest(body) });
  const installed = f.install(legacy), actual = crypto.scrypt;
  let calls = 0;
  const spy = t.mock.method(crypto, 'scrypt',
    (...[input, salt, length, parameters, callback]: Parameters<typeof crypto.scrypt>) => {
      calls++; actual(input, salt, length, parameters, callback);
    });
  syncBuiltinESMExports();
  try {
    await installed.attach();
    const before = installed.read();
    installed.inspect().assertCurrent();
    assert.equal(calls, 0, 'legacy read-only comparison never creates a new KDF witness');
    f.writeAuth('TEST-other-legacy-auth');
    assert.throws(() => installed.inspect(), held);
    assert.deepEqual(installed.read(), before);
    assert.equal(calls, 0);
    assert.equal(f.opens(), 0);
  } finally { spy.mock.restore(); syncBuiltinESMExports(); }
});

test('new scoped readiness requires the nominal exact target and preserves its original cutoff', options, async t => {
  const f = fixture(t, 'v1');
  const profile = { ...teamModelProbeMechanism(f.member),
    profileId: 'TEST-original-management-profile', configRevision: 'TEST-original-management-revision' };
  f.profile.management = [profile];
  const probe = { memberId: f.member.memberId, commandId: 'TEST-original-probe',
    profileId: profile.profileId, configRevision: profile.configRevision, context: 'a'.repeat(64) };
  const admission = await captureInitialRuntimeModelAdmission(f.profile, { ...f.action, prepared: [probe] });
  const target = await PreparedManagementTarget.create(profile,
    { resourceId: 'TEST-original-resource', directories: { home: f.home, cwd: f.member.cwd } },
    { version: 1, salt: '22'.repeat(16) }, () => {});
  const cutoff = 123456789;
  const scope = initialRuntimeModelProbeScope(admission, f.member, cutoff, target);
  assert.equal(scope.cutoff, cutoff);
  assert.equal(scope.mechanismDigest, target.mechanismDigest);
  assert.equal(scope.sourceRevision, admission.captureDigest);
  assert.equal(scope.selectionDigest, managementDigest(admission.targets[0]));
  const changed = structuredClone(f.member);
  changed.environment.TEST_PRIVATE = 'TEST-changed-private-value';
  assert.throws(() => initialRuntimeModelProbeScope(admission, changed, cutoff, target));
  const foreign = await PreparedManagementTarget.create({ ...profile, profileId: 'TEST-other-original' },
    { resourceId: 'TEST-original-resource', directories: { home: f.home, cwd: f.member.cwd } },
    { version: 1, salt: '22'.repeat(16) }, () => {});
  assert.throws(() => initialRuntimeModelProbeScope(admission, f.member, cutoff, foreign), held);
  const { captureDigest: _captureDigest, sourceFingerprintKdf: _descriptor, ...legacyBody } = structuredClone(admission);
  const legacy = initialRuntimeModelAdmissionSchema.parse({ ...legacyBody, captureDigest: managementDigest(legacyBody) });
  assert.throws(() => initialRuntimeModelProbeScope(legacy, f.member, cutoff, target), held,
    'the new authoring API cannot mint an old markerless scope');
});
