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
import { FileTeamRuntimeBindings } from '../dist/adapters/team/FileTeamRuntimeBindings.js';
import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { captureOpenCodeConfigurationSource, PreparedOpenCodeConfigurationSource } from '../dist/adapters/providers/OpenCodeConfigurationSource.js';
import { testOpenCodeFingerprintKdf } from './fixtures/prepared-opencode-account.ts';
import { createMemberObservation, qualifyMemberObservation, readMemberProfilePairs } from '../dist/composition/createMemberEntry.js';
import { captureInitialRuntimeMemberAdmission, captureInitialRuntimeModelAdmission, initialRuntimeModelAdmissionSchema, initialRuntimeModelProbeScope, prepareInitialRuntimeModelAdmissionSource } from '../dist/composition/initialRuntimeModelAdmission.js';
import { attachInitialRuntimeModelAdmission, inspectInitialRuntimeModelAdmission } from '../dist/composition/PreparedModelReadinessSource.js';
import { assertInitialParent, prepareInitialRuntimeSource } from '../dist/composition/prepareInitialRuntimeSource.js';
import { runtimeMemberProfileSchema, runtimeProfileSchema } from '../dist/composition/runtimeProfile.js';
import { teamModelProbeMechanism } from '../dist/composition/teamLaunchModelProbe.js';
import { PreparedManagementTarget } from '../dist/management/PreparedManagementTarget.js';
import { deriveProtectedMaterialFingerprint } from '../dist/management/deriveProtectedMaterialFingerprint.js';
import { managementDigest, managementValuesEqual } from '../dist/management/identity.js';
import { RuntimeOwnerError } from '../dist/runtime/contracts.js';
import type { RuntimeLaunchPreparationEvidence } from '../dist/runtime/contracts.js';
import type { RuntimeSessionPreparation } from '../dist/runtime/RuntimeOpenPreparation.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { TeamLaunchOwner } from '../dist/team-launch/TeamLaunchOwner.js';
import type { RuntimeLaunchPort } from '../dist/team-launch/contracts.js';
import type { HostedTeam, MemberEntry } from '../dist/composition/MemberEntry.js';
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
  const definition = {
    binding,
    scope: { projectId: 'TEST-project', workspaceId: 'TEST-workspace', teamId: member.teamId,
      runId: 'TEST-run', memberId: 'human', generation: '1' },
    members: [{ memberId: member.memberId, name: 'alice', role: 'member',
      delivery: { ...binding, runId: 'TEST-run', memberId: member.memberId, generation: '1' } }],
    grants: [
      { principalId: 'TEST-human', memberName: 'user', permissions: ['read', 'admin'] },
      { principalId: member.principalId, memberName: 'alice', permissions: ['read'] },
    ],
  } satisfies TeamHostProfile['teams'][number];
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
  const writeConfig = async (key: string) => {
    writeFileSync(configPath, JSON.stringify({ provider: { [providerId]: {
      npm: '@ai-sdk/openai-compatible', options: { baseURL: 'https://example.test/v1', apiKey: key },
      models: { [modelId]: { name: 'TEST model' } },
    } } }), { mode: 0o600 });
    if (member.embedded) member.embedded.configurationSource = (await PreparedOpenCodeConfigurationSource.fresh(
      member, testOpenCodeFingerprintKdf, () => true, () => {})).reference;
  };
  let team: HostedTeam | undefined, launch: TeamLaunchOwner | undefined, opens = 0;
  const identityOwner = new FileHostFingerprintIdentity(root,
    { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId }, () => {});
  const makeEntry = async (admission: InitialRuntimeModelAdmission, selected = member) => {
    profile.runtime!.initialModelAdmissions = [admission];
    if (!team) {
      const owner = createFilesystemTeamOwner({ root, binding,
        members: definition.members.map(({ memberId, name, role }) => ({ memberId, name, role })),
        grants: definition.grants.map(({ revoked, ...grant }: TeamHostProfile['teams'][number]['grants'][number]) => ({
          ...grant, ...(revoked === undefined ? {} : { revoked }),
        })) });
      team = { definition: structuredClone(definition), owner, connection: owner.connect(profile.principalId) };
    }
    const originalParent = structuredClone(profile);
    const assertOriginal = () => {
      if (!managementValuesEqual(profile, originalParent)) refuse();
      team!.owner.withLaunchAuthority(profile.principalId, 'read', () => {});
    };
    const identity = identityOwner.readExisting() ?? identityOwner.createInitial(assertOriginal);
    const bindings = new FileTeamRuntimeBindings(new TeamOwnerStore(root, binding.teamName));
    const delivery = definition.members.find(row => row.memberId === selected.memberId)!.delivery;
    const readOriginal = () => team!.owner.withLaunchAuthority(profile.principalId, 'read',
      () => bindings.profileOriginal(delivery));
    const observation = createMemberObservation({ ownerId: profile.owner.ownerId, team,
      baseProfile: selected, assertOriginal, readOriginal,
      captureFingerprintIdentity: () => identityOwner.readExisting() ?? refuse() });
    const entry = await qualifyMemberObservation({ observation, baseProfile: selected, identity,
      assertStableOriginal: assertOriginal, assertPreparationCurrent: assertOriginal, readOriginal });
    const captured = captureInitialRuntimeMemberAdmission(profile, entry, assertOriginal);
    assert.ok(captured);
    entry.initialModelAdmission = captured;
    return entry;
  };
  const install = async (
    admission: InitialRuntimeModelAdmission,
    prepareMember?: RuntimeLaunchPort['prepareMember']
  ) => {
    const entries: MemberEntry[] = [];
    for (const target of admission.targets) {
      const selected = profile.runtime!.members.find(row => row.memberId === target.memberId);
      assert.ok(selected?.provider === 'opencode');
      entries.push(await makeEntry(admission, selected));
    }
    const entry = entries[0]!;
    assert.ok(team);
    const owner = team.owner;
    launch = new TeamLaunchOwner({
      definition: { launchId: entry.binding.runId, rosterRevision: runtimeDigest(definition),
        members: entries.map(row => ({ memberId: row.profile.memberId, binding: row.binding,
          ...readMemberProfilePairs(row),
          runtimeGeneration: row.profile.generation, contextDigest: runtimeDigest('TEST-no-input'),
          configRevision: row.profile.configRevision, skipped: false, timeoutMs: row.profile.limits.timeoutMs })) },
      hostIncarnation: 'TEST-host', store: new TeamOwnerStore(root, binding.teamName),
      authorized: (action, callback) => owner.withLaunchAuthority(profile.principalId, action, callback),
      runtime: { read: () => ({ attached: false, nativeReady: false }),
        ...(prepareMember ? { prepareMember } : {}),
        open: async () => { opens++; throw new Error('TEST no native allocation'); } },
    });
    const originalLaunch = launch;
    return {
      entry, entries, launch: originalLaunch,
      attach: (assertCurrent: () => void = () => {}) => attachInitialRuntimeModelAdmission({
        launch: originalLaunch, entries, ...admission.action,
        payload: admission.action.method === 'team.launch.start' ? { ...admission.action.payload,
          launchId: entry.binding.runId, rosterRevision: runtimeDigest(definition) } : admission.action.payload,
        actorDigest: runtimeDigest('TEST-actor'),
        hostIncarnation: 'TEST-host', assertCurrent,
      }),
      inspect: (selected = entry) => inspectInitialRuntimeModelAdmission({
        launch: originalLaunch, entry: selected, phase: 'preclaim', hostIncarnation: 'TEST-host',
        assertCurrent() {},
      }),
      read: () => originalLaunch.readModelReadiness({ binding: entry.binding,
        configRevision: member.configRevision, ...readMemberProfilePairs(entry) }),
    };
  };
  t.after(() => {
    try { launch?.seal(); }
    finally { rmSync(root, { recursive: true, force: true }); }
  });
  return { root, home, data, store, authPath, configPath, member, profile, action,
    writeAuth, writeConfig, makeEntry, install, opens: () => opens };
}

test('initial model readiness rechecks only its active preparation and retains the original claim clock', options, async t => {
  const f = fixture(t);
  f.member.limits.timeoutMs = 30_000;
  await f.writeConfig('TEST-original-preparation-key');
  const admission = await captureInitialRuntimeModelAdmission(f.profile, f.action);
  const flight = Promise.withResolvers<RuntimeSessionPreparation>();
  let preparation: RuntimeLaunchPreparationEvidence | undefined;
  const installed = await f.install(admission, (_member, _authority, original) => {
    preparation = original;
    return {
      result: flight.promise,
      settlement: Promise.resolve({ confirmed: true }),
      abandon: () => flight.reject(new RuntimeOwnerError('hold')),
    };
  });
  await installed.attach();
  installed.inspect().assertCurrent();
  const opening = installed.launch.startMember(f.member.memberId);
  assert.ok(opening && preparation);
  try {
    const original = installed.read();
    assert.equal(original.attempt.claimed, false);
    assert.equal(original.attempt.noAllocation, true);
    assert.ok(original.attempt.startedAtMs > 0);
    assert.throws(() => installed.inspect(), held, 'a persisted preparation clock alone is not authority');
    const inspect = (selected: RuntimeLaunchPreparationEvidence) => inspectInitialRuntimeModelAdmission({
      launch: installed.launch, entry: installed.entry, phase: 'preclaim', hostIncarnation: 'TEST-host',
      assertCurrent() {}, preparation: selected,
    });
    const source = inspect(preparation);
    source.assertCurrent();
    assert.deepEqual(installed.read(), original, 'the preclaim check never claims or rewrites the original');
    assert.throws(() => {
      assert.ok(preparation, 'the actual opening retains its preparation evidence');
      inspect({ ...preparation, deadlineMs: preparation.deadlineMs + 1 });
    }, held, 'preparation cannot extend the original allocation budget');
    installed.launch.abandonPreparation(f.member.memberId);
    await opening;
    assert.throws(() => source.assertCurrent(), /Team launch hold/,
      'retired opening evidence cannot qualify the retained initial source');
    assert.equal(f.opens(), 0);
  } finally {
    installed.launch.abandonPreparation(f.member.memberId);
    await opening;
    await installed.launch.settlePreparations();
  }
});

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

/** Actual historical V1 body; only this retained version selects the old full-profile algorithms. */
function originalV1(f: ReturnType<typeof fixture>, admission: InitialRuntimeModelAdmission) {
  const { captureDigest: _capture, ...original } = structuredClone(admission);
  const team = f.profile.teams.find(row => row.binding.teamId === admission.action.teamId)!;
  const body = { ...original, schemaVersion: 1 as const,
    profileDigest: managementDigest({ owner: f.profile.owner, principalId: f.profile.principalId, team,
      members: f.profile.runtime?.members.filter(member => member.teamId === team.binding.teamId),
      providerTemplates: f.profile.runtime?.providerTemplates ?? null, management: f.profile.management ?? null }),
    targets: original.targets.map(target => ({ ...target,
      recipeDigest: managementDigest(f.profile.runtime!.members.find(member => member.memberId === target.memberId)) })) };
  return initialRuntimeModelAdmissionSchema.parse({ ...body, captureDigest: managementDigest(body) });
}

/** Independent vectors also check the actual fresh producer, with no Host-header authority. */
async function v2Admission(f: ReturnType<typeof fixture>, action = f.action as
  Parameters<typeof captureInitialRuntimeModelAdmission>[1]) {
  const value = await captureInitialRuntimeModelAdmission(f.profile, action);
  assert.equal(value.schemaVersion, 2);
  const legacy = originalV1(f, value);
  const descriptor = legacy.sourceFingerprintKdf; assert.ok(descriptor);
  const { captureDigest: _capture, ...old } = structuredClone(legacy);
  const team = f.profile.teams.find(row => row.binding.teamId === action.teamId)!;
  const aggregate = await deriveProtectedMaterialFingerprint({
    domain: 'agent-teams/initial-runtime-profile/v2', owner: f.profile.owner,
    principalId: f.profile.principalId, team,
    members: f.profile.runtime?.members.filter(member => member.teamId === action.teamId),
    providerTemplates: f.profile.runtime?.providerTemplates ?? null, management: f.profile.management ?? null,
  }, descriptor, () => {});
  const labels = ['teamId', 'memberId', 'principalId', 'sessionId', 'generation', 'configRevision'];
  const targets = [];
  for (const target of legacy.targets) {
    const member = f.profile.runtime!.members.find(row => row.memberId === target.memberId)!;
    const material = await deriveProtectedMaterialFingerprint({ domain: 'agent-teams/runtime-profile-material/v1',
      owner: { ownerId: f.profile.owner.ownerId, profileId: f.profile.owner.profileId },
      material: Object.fromEntries(Object.entries(member).filter(([key]) => !labels.includes(key))),
    }, descriptor, () => {});
    targets.push({ ...target, recipeDigest: managementDigest({ domain: 'agent-teams/runtime-profile/v1',
      fingerprintKdf: descriptor, materialFingerprint: material.fingerprint,
      labels: Object.fromEntries(Object.entries(member).filter(([key]) => labels.includes(key))),
    }) });
  }
  const body = { ...old, schemaVersion: 2 as const, sourceFingerprintKdf: descriptor,
    profileDigest: aggregate.fingerprint, targets };
  assert.deepEqual(value, initialRuntimeModelAdmissionSchema.parse({ ...body, captureDigest: managementDigest(body) }));
  return { legacy, value };
}

function addMember(f: ReturnType<typeof fixture>) {
  const member = structuredClone(f.member);
  member.memberId = 'TEST-second-member'; member.principalId = 'TEST-second-agent';
  member.sessionId = 'TEST-second-session';
  const team = f.profile.teams[0]!;
  f.profile.runtime!.members.push(member);
  team.members.push({ memberId: member.memberId, name: 'bob', role: 'member',
    delivery: { ...team.binding, runId: team.scope.runId, memberId: member.memberId, generation: '1' } });
  team.grants.push({ principalId: member.principalId, memberName: 'bob', permissions: ['read'] });
  return member;
}

test('fresh V2 admission for native V1 protects raw source and never reads native auth', options, async t => {
  const f = fixture(t, 'v1');
  writeFileSync(f.authPath, 'TEST deliberately invalid auth.json', { mode: 0o600 });
  const before = files(f.root);
  const admission = await captureInitialRuntimeModelAdmission(f.profile, f.action);
  assert.equal(admission.schemaVersion, 2);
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

test('fresh initial attachment never hashes raw profile material for equality', options, async t => {
  const f = fixture(t), admission = await captureInitialRuntimeModelAdmission(f.profile, f.action);
  const update = crypto.Hash.prototype.update;
  let hashes = 0;
  const observed = t.mock.method(crypto.Hash.prototype, 'update', function (
    this: crypto.Hash, ...args: Parameters<crypto.Hash['update']>
  ) {
    hashes++;
    if (typeof args[0] === 'string')
      assert.equal(args[0].includes(f.member.environment.TEST_PRIVATE!), false,
        'the raw TEST profile secret cannot enter an ordinary hash during fresh attachment');
    return Reflect.apply(update, this, args);
  });
  try {
    const installed = await f.install(admission);
    await installed.attach();
    installed.inspect().assertCurrent();
    assert.ok(hashes > 0, 'the observer saw the actual metadata hashes');
    assert.equal(installed.read().consumer.initialProfile?.captureDigest, admission.captureDigest);
    assert.equal(f.opens(), 0);
  } finally { observed.mock.restore(); }
});

test('actual initial attach and cold preparation reuse the retained descriptor without native work', options, async t => {
  const f = fixture(t);
  f.writeAuth('TEST-original-auth');
  const admission = await captureInitialRuntimeModelAdmission(f.profile, f.action);
  const installed = await f.install(admission);
  const actual = crypto.scrypt;
  let calls = 0;
  const spy = t.mock.method(crypto, 'scrypt',
    (...[input, salt, length, parameters, callback]: Parameters<typeof crypto.scrypt>) => {
      calls++; actual(input, salt, length, parameters, callback);
    });
  syncBuiltinESMExports();
  try {
    captureInitialRuntimeMemberAdmission(f.profile, installed.entry, () => {});
    assert.equal(calls, 0, 'the holder records provenance after the separate Host qualification');
    await installed.attach();
    const attached = installed.read(), before = files(f.root), preparedCalls = calls;
    assert.ok(preparedCalls > 0);
    assert.equal(attached.consumer.initialProfile?.captureDigest, admission.captureDigest);
    assert.equal(attached.attempt.claimed, false);
    installed.inspect().assertCurrent();
    assert.equal(calls, preparedCalls, 'synchronous inspection never starts a KDF');

    const cold = await f.makeEntry(structuredClone(admission));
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

test('observed auth loss retires the issued holder; only a new actual entry can verify restored originals', options, async t => {
  const f = fixture(t);
  f.writeAuth('TEST-original-auth');
  const admission = await captureInitialRuntimeModelAdmission(f.profile, f.action), installed = await f.install(admission);
  await installed.attach();
  const original = installed.inspect(), retained = installed.read(), before = files(f.root);
  f.writeAuth('TEST-different-auth');
  assert.throws(original.assertCurrent, held);
  await assert.rejects(prepareInitialRuntimeModelAdmissionSource(
    installed.entry, admission.captureDigest, () => {}
  ), held);
  f.writeAuth('TEST-original-auth');
  assert.throws(original.assertCurrent, held);
  await assert.rejects(prepareInitialRuntimeModelAdmissionSource(installed.entry, admission.captureDigest, () => {}), held);
  const cold = await f.makeEntry(admission);
  await prepareInitialRuntimeModelAdmissionSource(cold, admission.captureDigest, () => {});
  installed.inspect(cold).assertCurrent();
  assert.throws(original.assertCurrent, held, 'a new entry cannot heal the already invalidated holder');
  assert.deepEqual(installed.read(), retained);
  assert.deepEqual(files(f.root), before);
  assert.equal(f.opens(), 0);
});

test('replacing the full initial record never revalidates an old issued source', options, async t => {
  const f = fixture(t), admission = await captureInitialRuntimeModelAdmission(f.profile, f.action);
  const installed = await f.install(admission);
  await installed.attach();
  const original = installed.inspect(), retained = installed.entry.initialModelAdmission;
  assert.ok(retained);
  installed.entry.initialModelAdmission = structuredClone(retained);
  assert.throws(original.assertCurrent, held);
  installed.entry.initialModelAdmission = retained;
  assert.throws(original.assertCurrent, held);
  await assert.rejects(prepareInitialRuntimeModelAdmissionSource(installed.entry, admission.captureDigest, () => {}), held);
  const cold = await f.makeEntry(admission);
  await prepareInitialRuntimeModelAdmissionSource(cold, admission.captureDigest, () => {});
  installed.inspect(cold).assertCurrent();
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

for (const change of ['cancel', 'original-input', 'parent-admissions'] as const) {
  test('initial authoring refuses ' + change + ' across the actual crypto continuation', options, async t => {
    const f = fixture(t, 'v1'), before = files(f.root), boundary = deferredCrypto(t);
    let current = true;
    const input = structuredClone(f.action);
    try {
      const pending = boundary.track(captureInitialRuntimeModelAdmission(f.profile, input,
        () => { if (!current) refuse(); }));
      assert.equal(boundary.starts(), 1);
      if (change === 'cancel') current = false;
      else if (change === 'original-input') input.payload.memberId = 'TEST-other-member';
      else f.profile.runtime!.initialModelAdmissions = [];
      assert.ok(boundary.buffers[0]!.some(value => value !== 0));
      boundary.finish();
      await assert.rejects(pending, held);
      assert.equal(boundary.starts(), 1, 'no further source/account derivation follows refusal');
      for (const buffer of boundary.buffers) assert.ok(buffer.every(value => value === 0));
      if (change === 'parent-admissions') delete f.profile.runtime!.initialModelAdmissions;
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
    for (let step = 0; step < 5; step++) { boundary.finish(); await nextTurn(); }
    assert.equal(boundary.starts(), 6, 'the second recipe follows the aggregate and complete first source');
    f.writeAuth('TEST-replaced-first-auth');
    await boundary.restore();
    await assert.rejects(pending, held);
    assert.ok(boundary.starts() <= 9);
    assert.equal(f.profile.runtime?.initialModelAdmissions, undefined);
    assert.equal(f.opens(), 0);
  } finally { await boundary.restore(); }
});

test('manual file authoring retains only the original descriptor and never materializes a native key', options, async t => {
  const f = fixture(t), absent = join(f.member.cwd, 'TEST-missing-manual.key');
  await f.writeConfig('{file:TEST-missing-manual.key}');
  assert.equal(existsSync(absent), false);
  const before = files(f.root);
  const admission = await captureInitialRuntimeModelAdmission(f.profile, f.action);
  assert.ok(admission.sourceFingerprintKdf);
  assert.equal(admission.targets[0]!.source.kind, 'native-bootstrap');
  assert.equal(existsSync(absent), false);
  assert.deepEqual(files(f.root), before);
  assert.equal(f.opens(), 0);
});

test('legacy ordinary qualification refuses the old profile proof without new crypto or effects', options, async t => {
  const f = fixture(t), key = 'TEST-legacy-original-auth';
  f.writeAuth(key);
  const fresh = originalV1(f, await captureInitialRuntimeModelAdmission(f.profile, f.action));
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
  const installed = await f.install(legacy);
  const before = files(f.root), original = structuredClone(legacy), actual = crypto.scrypt;
  let calls = 0;
  const spy = t.mock.method(crypto, 'scrypt',
    (...[input, salt, length, parameters, callback]: Parameters<typeof crypto.scrypt>) => {
      calls++; actual(input, salt, length, parameters, callback);
    });
  syncBuiltinESMExports();
  try {
    assert.deepEqual(initialRuntimeModelAdmissionSchema.parse(legacy), original);
    assert.doesNotThrow(() => assertInitialParent(f.profile, legacy, f.member));
    await assert.rejects(installed.attach(), held);
    await assert.rejects(prepareInitialRuntimeModelAdmissionSource(installed.entry, legacy.captureDigest, () => {}), held);
    assert.deepEqual(legacy, original);
    assert.deepEqual(files(f.root), before);
    assert.equal(calls, 0, 'a retired profile proof does not mint a replacement KDF witness');
    assert.equal(f.opens(), 0);
  } finally { spy.mock.restore(); syncBuiltinESMExports(); }
});

test('retained schema1 profile material remains retired even when its source has a protected descriptor', options, async t => {
  const f = fixture(t, 'v1');
  const admission = originalV1(f, await captureInitialRuntimeModelAdmission(f.profile, f.action));
  const installed = await f.install(admission);
  const before = files(f.root), original = structuredClone(admission), actual = crypto.scrypt, domains: string[] = [];
  const spy = t.mock.method(crypto, 'scrypt', (...args: Parameters<typeof crypto.scrypt>) => {
    domains.push(JSON.parse(args[0].toString()).domain); actual(...args);
  });
  syncBuiltinESMExports();
  try {
    assert.ok(admission.sourceFingerprintKdf);
    assert.deepEqual(initialRuntimeModelAdmissionSchema.parse(admission), original);
    assert.doesNotThrow(() => assertInitialParent(f.profile, admission, f.member));
    await assert.rejects(installed.attach(), held);
    await assert.rejects(prepareInitialRuntimeModelAdmissionSource(installed.entry, admission.captureDigest, () => {}), held);
    assert.deepEqual(domains, []);
    assert.deepEqual(admission, original);
    assert.deepEqual(files(f.root), before);
    assert.equal(f.opens(), 0);
  } finally { spy.mock.restore(); syncBuiltinESMExports(); }
});

for (const field of ['configurationIdentity', 'baseConfigurationIdentity'] as const)
test('initial inspection refuses substituted ' + field + ' without rewriting the consumer', options, async t => {
  const f = fixture(t, 'v1'), admission = await captureInitialRuntimeModelAdmission(f.profile, f.action);
  const installed = await f.install(admission);
  await installed.attach();
  const before = files(f.root), original = installed.entry.readProfilePairs;
  const pairs = original(), companion = pairs[field]; assert.ok(companion);
  installed.entry.readProfilePairs = () => ({ ...pairs,
    [field]: { ...companion, fingerprintKdf: { version: 1,
      salt: (companion.fingerprintKdf.salt[0] === 'f' ? 'e' : 'f') + companion.fingerprintKdf.salt.slice(1) } } });
  assert.throws(() => installed.inspect());
  installed.entry.readProfilePairs = original;
  installed.inspect().assertCurrent();
  assert.deepEqual(files(f.root), before); assert.equal(f.opens(), 0);
});

test('new scoped readiness requires the nominal exact target and preserves its original cutoff', options, async t => {
  const f = fixture(t, 'v1');
  const profile = { ...teamModelProbeMechanism(f.member),
    profileId: 'TEST-original-management-profile', configRevision: 'TEST-original-management-revision' };
  f.profile.management = [profile];
  const probe = { memberId: f.member.memberId, commandId: 'TEST-original-probe',
    profileId: profile.profileId, configRevision: profile.configRevision, context: 'a'.repeat(64) };
  const admission = await captureInitialRuntimeModelAdmission(f.profile, { ...f.action, prepared: [probe] });
  f.profile.runtime!.initialModelAdmissions = [admission];
  const originalParent = structuredClone(f.profile), cutoff = Date.now() + 90000;
  const assertParentCurrent = () => { if (!managementValuesEqual(f.profile, originalParent)) refuse(); };
  const target = await PreparedManagementTarget.create(profile,
    { resourceId: 'TEST-original-resource', directories: { home: f.home, cwd: f.member.cwd } },
    { version: 1, salt: '22'.repeat(16) }, () => {});
  const request = { profile: f.profile, admission, member: f.member, cutoff, prepared: target,
    assertParentCurrent, assertPreparationCurrent: assertParentCurrent };
  const scope = await initialRuntimeModelProbeScope(request);
  assert.equal(scope.cutoff, cutoff);
  assert.equal(scope.mechanismDigest, target.mechanismDigest);
  assert.equal(scope.sourceRevision, admission.captureDigest);
  assert.equal(scope.selectionDigest, managementDigest(admission.targets[0]));
  const changed = structuredClone(f.member);
  changed.environment.TEST_PRIVATE = 'TEST-changed-private-value';
  await assert.rejects(initialRuntimeModelProbeScope({ ...request, member: changed }));
  const foreign = await PreparedManagementTarget.create({ ...profile, profileId: 'TEST-other-original' },
    { resourceId: 'TEST-original-resource', directories: { home: f.home, cwd: f.member.cwd } },
    { version: 1, salt: '22'.repeat(16) }, () => {});
  await assert.rejects(initialRuntimeModelProbeScope({ ...request, prepared: foreign }), held);
  const { captureDigest: _captureDigest, sourceFingerprintKdf: _descriptor, ...legacyBody } = originalV1(f, admission);
  const legacy = initialRuntimeModelAdmissionSchema.parse({ ...legacyBody, captureDigest: managementDigest(legacyBody) });
  for (const old of [legacy, originalV1(f, admission)]) {
    const parent = structuredClone(f.profile);
    parent.runtime!.initialModelAdmissions = [old];
    const originalParent = structuredClone(parent);
    assert.doesNotThrow(() => assertInitialParent(parent, old, f.member));
    await assert.rejects(initialRuntimeModelProbeScope({ ...request, profile: parent, admission: old,
      assertParentCurrent: () => { if (!managementValuesEqual(parent, originalParent)) refuse(); } }), held,
    'schema1 cannot mint a scope, with or without a source KDF');
  }
});

test('V2 verifies one whole-parent aggregate and each selected recipe before actual group attachment', options, async t => {
  const f = fixture(t, 'v1'); addMember(f);
  const { legacy, value } = await v2Admission(f, { method: 'team.launch.start', teamId: f.member.teamId,
    commandId: 'TEST-v2-group', payload: {} });
  assert.notEqual(value.profileDigest, legacy.profileDigest);
  for (const [index, target] of value.targets.entries()) {
    assert.notEqual(target.recipeDigest, legacy.targets[index]!.recipeDigest);
    assert.equal(target.sourceDigest, legacy.targets[index]!.sourceDigest);
    assert.equal(target.accountDigest, legacy.targets[index]!.accountDigest);
  }
  const installed = await f.install(value);
  const actual = crypto.scrypt, domains: string[] = [];
  const spy = t.mock.method(crypto, 'scrypt', (...args: Parameters<typeof crypto.scrypt>) => {
    domains.push(JSON.parse(args[0].toString()).domain); actual(...args);
  });
  syncBuiltinESMExports();
  try {
    for (const entry of installed.entries) captureInitialRuntimeMemberAdmission(f.profile, entry, () => {});
    assert.deepEqual(domains, [], 'structural holders start no material work');
    await installed.attach();
    assert.deepEqual(domains, ['agent-teams/initial-runtime-profile/v2',
      'agent-teams/runtime-profile-material/v1', 'agent-teams/initial-runtime-source/v2', 'agent-teams/initial-runtime-account/v2',
      'agent-teams/runtime-profile-material/v1', 'agent-teams/initial-runtime-source/v2', 'agent-teams/initial-runtime-account/v2']);
    const before = files(f.root);
    for (const entry of installed.entries) {
      installed.inspect(entry).assertCurrent();
      await prepareInitialRuntimeModelAdmissionSource(entry, value.captureDigest, () => {});
    }
    assert.equal(domains.length, 7, 'completed holders and repeated source inspection perform zero KDF');
    assert.deepEqual(files(f.root), before); assert.equal(f.opens(), 0);
  } finally { spy.mock.restore(); syncBuiltinESMExports(); }
});

for (const corruption of ['aggregate', 'recipe', 'unselected-material'] as const)
test('V2 refuses ' + corruption + ' with a recomputed outer checksum and no legacy fallback', options, async t => {
  const f = fixture(t, 'v1'), other = addMember(f), { value } = await v2Admission(f);
  const { captureDigest: _capture, ...body } = structuredClone(value);
  if (corruption === 'aggregate') body.profileDigest = managementDigest(f.profile);
  else if (corruption === 'recipe') body.targets[0]!.recipeDigest = managementDigest(f.member);
  else other.environment.TEST_PRIVATE = 'TEST-changed-unselected-material';
  const changed = initialRuntimeModelAdmissionSchema.parse({ ...body, captureDigest: managementDigest(body) });
  const installed = await f.install(changed), before = files(f.root);
  await assert.rejects(installed.attach(), held);
  assert.deepEqual(files(f.root), before); assert.equal(f.opens(), 0);
});

for (const change of ['unselected-member', 'templates', 'management', 'completed-admissions'] as const)
test('the actual whole Initial parent remains guarded across await: ' + change, options, async t => {
  const f = fixture(t, 'v1'); addMember(f);
  const { value } = await v2Admission(f), installed = await f.install(value);
  const originalParent = structuredClone(f.profile), before = files(f.root), boundary = deferredCrypto(t);
  try {
    const pending = boundary.track(installed.attach());
    assert.equal(boundary.starts(), 1);
    if (change === 'unselected-member') f.profile.runtime!.members[1]!.environment.TEST_PRIVATE = 'TEST-other-material';
    else if (change === 'templates') f.profile.runtime!.providerTemplates = [structuredClone(f.member)];
    else if (change === 'management') f.profile.management = [{ ...teamModelProbeMechanism(f.member),
      profileId: 'TEST-other-profile', configRevision: 'TEST-other-revision' }];
    else {
      const { captureDigest: _capture, ...body } = structuredClone(value);
      body.action.commandId = 'TEST-another-completed-original';
      f.profile.runtime!.initialModelAdmissions!.push(initialRuntimeModelAdmissionSchema.parse({
        ...body, captureDigest: managementDigest(body),
      }));
    }
    boundary.finish(); await assert.rejects(pending, held);
    assert.equal(boundary.starts(), 1, 'no selected recipe/source work follows original loss');
    Object.assign(f.profile, originalParent);
    await assert.rejects(prepareInitialRuntimeModelAdmissionSource(installed.entry, value.captureDigest, () => {}), held);
    assert.deepEqual(files(f.root), before); assert.equal(f.opens(), 0);
  } finally { await boundary.restore(); }
});

test('only the actual issued entry/parent can retain a holder, and deleting its DTO cannot reset issuance', options, async t => {
  const f = fixture(t, 'v1'), admission = await captureInitialRuntimeModelAdmission(f.profile, f.action);
  const installed = await f.install(admission), holder = installed.entry.initialModelAdmission;
  assert.ok(holder);
  assert.equal(captureInitialRuntimeMemberAdmission(f.profile, installed.entry, () => {}), holder);
  assert.throws(() => captureInitialRuntimeMemberAdmission(structuredClone(f.profile), installed.entry, () => {}), held);
  await installed.attach();
  installed.inspect().assertCurrent();
  const copied = { ...installed.entry, initialModelAdmission: structuredClone(holder) };
  await assert.rejects(prepareInitialRuntimeModelAdmissionSource(copied, admission.captureDigest, () => {}), held);
  installed.inspect().assertCurrent();
  delete installed.entry.initialModelAdmission;
  assert.throws(() => captureInitialRuntimeMemberAdmission(f.profile, installed.entry, () => {}), held);
  installed.entry.initialModelAdmission = holder;
  await assert.rejects(prepareInitialRuntimeModelAdmissionSource(installed.entry, admission.captureDigest, () => {}), held);
  const fresh = await f.makeEntry(admission);
  await prepareInitialRuntimeModelAdmissionSource(fresh, admission.captureDigest, () => {});
  installed.inspect(fresh).assertCurrent(); assert.equal(f.opens(), 0);
});

test('cancelled multi-target verification publishes no earlier member witness', options, async t => {
  const f = fixture(t, 'v1'); addMember(f);
  const { value } = await v2Admission(f, { method: 'team.launch.start', teamId: f.member.teamId,
    commandId: 'TEST-v2-cancel-group', payload: {} });
  const installed = await f.install(value), before = files(f.root), actual = crypto.scrypt;
  const entered = Promise.withResolvers<void>(), released = Promise.withResolvers<void>();
  let recipes = 0, calls = 0, current = true;
  const spy = t.mock.method(crypto, 'scrypt', (...args: Parameters<typeof crypto.scrypt>) => {
    calls++;
    const hold = JSON.parse(args[0].toString()).domain === 'agent-teams/runtime-profile-material/v1' && ++recipes === 2;
    const [input, salt, length, parameters, callback] = args;
    actual(input, salt, length, parameters, (error, bytes) => {
      if (!hold) { callback(error, bytes); return; }
      entered.resolve(); void released.promise.then(() => callback(error, bytes));
    });
  });
  syncBuiltinESMExports();
  const pending = installed.attach(() => { if (!current) refuse(); }); void pending.catch(error => entered.reject(error));
  try {
    await entered.promise;
    assert.equal(calls, 5, 'the second selected recipe follows the complete first source/account check');
    current = false; released.resolve(); await assert.rejects(pending, held);
    assert.deepEqual(files(f.root), before);
    const beforeFresh = calls;
    await prepareInitialRuntimeModelAdmissionSource(installed.entry, value.captureDigest, () => {});
    assert.equal(calls - beforeFresh, 4, 'a separate operation must verify the unpublished first witness again');
    assert.deepEqual(files(f.root), before); assert.equal(f.opens(), 0);
  } finally { released.resolve(); await Promise.allSettled([pending]); spy.mock.restore(); syncBuiltinESMExports(); }
});

test('V2 retains strict version, descriptor, target uniqueness and exact 256 KiB record bounds', options, async t => {
  const f = fixture(t, 'v1'), { value } = await v2Admission(f);
  const seal = (body: object) => ({ ...body, captureDigest: managementDigest(body) });
  const { captureDigest: _capture, ...body } = structuredClone(value);
  const { sourceFingerprintKdf: _descriptor, ...missing } = body;
  assert.equal(initialRuntimeModelAdmissionSchema.safeParse(seal(missing)).success, false);
  assert.equal(initialRuntimeModelAdmissionSchema.safeParse(seal({ ...body, sourceFingerprintKdf: undefined })).success, false);
  assert.equal(initialRuntimeModelAdmissionSchema.safeParse(seal({ ...body, schemaVersion: 3 })).success, false);
  assert.equal(initialRuntimeModelAdmissionSchema.safeParse(seal({ ...body, targets: [...body.targets, body.targets[0]] })).success, false);
  const padded = { ...body, action: { method: 'team.launch.start' as const, teamId: f.member.teamId,
    commandId: 'TEST-size-bound', payload: { initialPrompt: 'x' } },
    targets: Array.from({ length: 90 }, (_, index) => {
      const memberId = ('TEST-member-' + index).padEnd(256, 'x');
      return { ...body.targets[0]!, memberId, binding: { ...body.targets[0]!.binding, memberId,
        backendId: 'b'.repeat(256), runId: 'r'.repeat(256), generation: 'g'.repeat(256) },
        source: { kind: 'native-local-readiness' as const, probe: { commandId: 'c'.repeat(256),
          profileId: 'p'.repeat(256), configRevision: 'v'.repeat(256), context: 'a'.repeat(64) } } };
    }) };
  const length = 256 * 1024 - Buffer.byteLength(JSON.stringify(seal(padded))) + 1;
  assert.ok(length > 0 && length <= 100000);
  padded.action.payload.initialPrompt = 'x'.repeat(length);
  assert.equal(Buffer.byteLength(JSON.stringify(seal(padded))), 256 * 1024);
  assert.equal(initialRuntimeModelAdmissionSchema.safeParse(seal(padded)).success, true);
  padded.action.payload.initialPrompt += 'x';
  assert.equal(initialRuntimeModelAdmissionSchema.safeParse(seal(padded)).success, false);
  padded.action.payload.initialPrompt = 'x'.repeat(length - 2);
  assert.equal(Buffer.byteLength(JSON.stringify([seal(padded)])), 256 * 1024);
  assert.equal(runtimeProfileSchema.safeParse({ ...f.profile.runtime, initialModelAdmissions: [seal(padded)] }).success, true);
  padded.action.payload.initialPrompt += 'x';
  assert.equal(initialRuntimeModelAdmissionSchema.safeParse(seal(padded)).success, true);
  assert.equal(runtimeProfileSchema.safeParse({ ...f.profile.runtime, initialModelAdmissions: [seal(padded)] }).success, false);
});

test(
  'initial model admission retains the original prompt limit below its byte budget',
  options,
  async (t) => {
    const f = fixture(t, 'v1'),
      { value } = await v2Admission(f);
    const { captureDigest: _capture, ...body } = structuredClone(value);
    for (const length of [100_000, 100_001]) {
      const candidate = {
        ...body,
        action: {
          method: 'team.launch.start' as const,
          teamId: f.member.teamId,
          commandId: 'TEST-prompt-bound',
          payload: { initialPrompt: 'x'.repeat(length) },
        },
      };
      const sealed = { ...candidate, captureDigest: managementDigest(candidate) };
      assert.ok(
        Buffer.byteLength(JSON.stringify(sealed)) < 256 * 1024,
        'the original prompt contract, not the aggregate record budget, owns this boundary'
      );
      const parsed = initialRuntimeModelAdmissionSchema.safeParse(sealed);
      assert.equal(parsed.success, length === 100_000);
      if (!parsed.success)
        assert.ok(
          parsed.error.issues.some(
            (issue) =>
              issue.code === 'too_big' &&
              issue.maximum === 100_000 &&
              issue.path.join('.') === 'action.payload.initialPrompt'
          )
        );
    }
  }
);

test('V2 scoped readiness verifies its actual parent and keeps the pre-captured cutoff across crypto', options, async t => {
  const f = fixture(t, 'v1');
  const management = { ...teamModelProbeMechanism(f.member),
    profileId: 'TEST-v2-management', configRevision: 'TEST-v2-management-revision' };
  f.profile.management = [management];
  const { value } = await v2Admission(f, { ...f.action, prepared: [{ memberId: f.member.memberId,
    commandId: 'TEST-v2-probe', profileId: management.profileId, configRevision: management.configRevision,
    context: 'a'.repeat(64) }] });
  f.profile.runtime!.initialModelAdmissions = [value];
  const originalParent = structuredClone(f.profile), cutoff = Date.now() + 90000;
  const assertParentCurrent = () => { if (!managementValuesEqual(f.profile, originalParent)) refuse(); };
  const prepared = await PreparedManagementTarget.create(management,
    { resourceId: 'TEST-v2-resource', directories: { home: f.home, cwd: f.member.cwd } },
    { version: 1, salt: '33'.repeat(16) }, assertParentCurrent);
  const request = { profile: f.profile, admission: value, member: f.member, cutoff, prepared,
    assertParentCurrent, assertPreparationCurrent: assertParentCurrent };
  const scope = await initialRuntimeModelProbeScope(request);
  assert.equal(scope.cutoff, cutoff); assert.equal(scope.sourceRevision, value.captureDigest);
  assert.equal(scope.mechanismDigest, prepared.mechanismDigest);
  const before = files(f.root), boundary = deferredCrypto(t);
  try {
    await assert.rejects(initialRuntimeModelProbeScope({ ...request, cutoff: Date.now() - 1 }), held);
    assert.equal(boundary.starts(), 0, 'expired original never enters crypto');
    const pending = boundary.track(initialRuntimeModelProbeScope(request));
    assert.equal(boundary.starts(), 1);
    const { captureDigest: _capture, ...body } = structuredClone(value);
    body.action.commandId = 'TEST-later-completed-original';
    f.profile.runtime!.initialModelAdmissions!.push(initialRuntimeModelAdmissionSchema.parse({
      ...body, captureDigest: managementDigest(body),
    }));
    boundary.finish(); await assert.rejects(pending, held);
    assert.equal(boundary.starts(), 1, 'completed-admission drift cannot be hidden by the aggregate projection');
    assert.deepEqual(files(f.root), before); assert.equal(f.opens(), 0);
  } finally { await boundary.restore(); }
});
