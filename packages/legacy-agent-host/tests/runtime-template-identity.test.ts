import { attachRuntimeSourceOriginal } from '../dist/composition/observeRuntimeMemberMetadata.js';
import { readRuntimeSourceOriginals } from '../dist/composition/runtimeSourceOriginals.js';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { FileHostFingerprintIdentity, HostFingerprintIdentityUnavailable } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { createFilesystemTeamOwner } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import { FileTeamRuntimeBindings } from '../dist/adapters/team/FileTeamRuntimeBindings.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import {
  createMemberObservation,
  qualifyMemberObservation,
  readMemberProfilePairs,
  prepareMemberProfile,
  adoptMemberProfiles,
} from '../dist/composition/createMemberEntry.js';
import { applyLaunchConfiguration } from '../dist/composition/launchConfiguration.js';
import { createCapturedTeamLaunch } from '../dist/composition/TeamLaunchComposition.js';
import {
  PreparedRuntimeRecipeTemplates,
  PreparedRuntimeProfileIdentity,
  runtimeProfileMaterialRecipe,
  runtimeProfileDigestFromMaterial,
} from '../dist/composition/PreparedRuntimeRecipeTemplates.js';
import { RetainedRuntimeRecipeOriginal } from '../dist/composition/RetainedRuntimeRecipeOriginal.js';
import { resolveRuntimeRecipe } from '../dist/composition/runtimeRecipe.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import { selectRuntimeObservation } from '../dist/composition/resolveRuntimeControlEntry.js';
import {
  createInitialRuntimeMemberOriginal,
  createRuntimeCaptureRecordReader,
  readRuntimeCaptureRecord,
  readOriginalRuntimeBindings,
} from '../dist/composition/retainedRuntimeCapture.js';
import {
  registerRuntimeOpening,
  hasRuntimeOpening,
} from '../dist/composition/createRuntimeLifecyclePorts.js';
import { runtimeCaptureSourceSchema } from '../dist/composition/runtimeCaptureSource.js';
import type { RuntimeCaptureSource } from '../dist/composition/runtimeCaptureSource.js';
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
import { RuntimeOwnerError } from '../dist/runtime/contracts.js';
import { effectId } from '../dist/team/identity.js';
import { TeamLaunchError } from '../dist/team-launch/contracts.js';
import { TeamLaunchOwner } from '../dist/team-launch/TeamLaunchOwner.js';
import type { RuntimeMemberProfile } from '../dist/composition/runtimeProfile.js';
import type {
  HostedTeam,
  MemberEntry,
  MemberProfileOriginal,
  MemberProfilePairs,
} from '../dist/composition/MemberEntry.js';
import type { PreparedMemberProfileChange } from '../dist/composition/createMemberEntry.js';
import type { TeamLaunchRecord } from '../dist/team-launch/contracts.js';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';
import type { TeamStore } from '../dist/team/ports.js';

const options = { concurrency: false, timeout: 15_000 };
const held = (error: unknown) => error instanceof TeamLaunchError && error.code === 'hold';

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-runtime-template-identity-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const owner = { ownerId: 'TEST-owner', profileId: 'TEST-host' };
  const header = new FileHostFingerprintIdentity(root, owner, () => {}).createInitial(() => {});
  const common = {
    cwd: root,
    executable: { path: realpathSync(process.execPath), sha256: 'a'.repeat(64) },
    environment: { HOME: root, TEST_KEY: 'TEST-private-template-key' },
    teamId: 'TEST-template-team',
    memberId: 'TEST-template-member',
    principalId: 'TEST-template-principal',
    sessionId: 'TEST-template-session',
    generation: 0,
    configRevision: 'TEST-template-revision',
    model: 'TEST-model',
    accountBinding: 'TEST-account',
    limits: {
      queuedInputs: 4,
      inputBytes: 65536,
      outputBytes: 8192,
      outputEvents: 16,
      pendingInteractions: 4,
      timeoutMs: 1000,
    },
  };
  const claude = runtimeMemberProfileSchema.parse({
    ...common,
    provider: 'claude',
    nativeTools: [],
    autoAllowedTools: [],
    extraArgs: ['TEST-private-argument'],
    nativeOptions: { projectInstructions: { append: 'TEST-private-instructions' } },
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
  const prepare = (
    templates: readonly RuntimeMemberProfile[],
    current = () => {},
    preparation?: () => void
  ) =>
    PreparedRuntimeRecipeTemplates.prepare({
      templates,
      identity: header,
      assertCurrent: current,
      ...(preparation ? { assertPreparationCurrent: preparation } : {}),
    });
  return {
    root,
    header,
    owner,
    claude,
    opencode,
    prepare,
    bytes: () => readFileSync(join(root, '.host-fingerprint-identity.json')),
  };
}

function memberFixture(t: TestContext) {
  const f = fixture(t),
    base = f.claude,
    principalId = 'TEST-human';
  const binding = {
    backendId: 'TEST-backend',
    teamId: base.teamId,
    teamName: 'TEST-profile-pairs',
  };
  const delivery = {
    ...binding,
    runId: 'TEST-run',
    memberId: base.memberId,
    generation: 'TEST-initial',
  };
  const definition = {
    binding,
    scope: {
      projectId: 'TEST-project',
      workspaceId: 'TEST-workspace',
      teamId: base.teamId,
      runId: delivery.runId,
      memberId: principalId,
      generation: '0',
    },
    members: [
      { memberId: base.memberId, name: 'captain', role: 'lead', delivery, launchPolicy: 'launch' },
    ],
    grants: [
      {
        principalId,
        memberName: 'user',
        permissions: ['read', 'admin', 'task.write', 'message.write'],
      },
      {
        principalId: base.principalId,
        memberName: 'captain',
        permissions: ['read', 'task.write', 'message.write'],
      },
    ],
  } satisfies HostedTeam['definition'];
  const store = new TeamOwnerStore(f.root, binding.teamName);
  const owner = createFilesystemTeamOwner({
    root: f.root,
    binding,
    store,
    members: definition.members,
    grants: definition.grants,
  });
  const team: HostedTeam = {
    definition,
    owner,
    connection: owner.connect(principalId),
    operatorPrincipalId: principalId,
  };
  const sourcePath = join(f.root, 'TEST-base-profile.json'),
    sourceBytes = JSON.stringify(base);
  writeFileSync(sourcePath, sourceBytes);
  const assertStableOriginal = () => {
    if (readFileSync(sourcePath, 'utf8') !== sourceBytes)
      throw new TeamLaunchError('hold', 'TEST-source-original');
  };
  const bindings = new FileTeamRuntimeBindings(store);
  const readOriginal = (): MemberProfileOriginal =>
    owner.withLaunchAuthority(principalId, 'read', () =>
      store.fenced(() => bindings.profileOriginal(delivery))
    );
  const observe = () =>
    createMemberObservation({
      ownerId: f.owner.ownerId,
      team,
      baseProfile: base,
      readOriginal,
      assertOriginal: assertStableOriginal,
      captureFingerprintIdentity: (descriptor) => {
        f.header.assertCurrent();
        assert.deepEqual(descriptor, f.header.value.fingerprintKdf);
        return f.header;
      },
    });
  const qualify = (assertPreparationCurrent = () => {}) =>
    qualifyMemberObservation({
      observation: observe(),
      baseProfile: base,
      identity: f.header,
      assertStableOriginal,
      assertPreparationCurrent,
      readOriginal,
    });
  let opens = 0;
  const runtime = {
    read: () => ({ attached: false, nativeReady: false }),
    async open() {
      opens++;
      throw new Error('TEST unexpected native open');
    },
  };
  const fresh = (entry: MemberEntry) =>
    createCapturedTeamLaunch({
      root: f.root,
      team,
      principalId,
      hostIncarnation: 'TEST-incarnation',
      members: [{ entry, instructions: 'TEST instructions' }],
      runtime,
      onProgress() {},
    });
  const record = () =>
    store.read<TeamLaunchRecord>(`launches/${runtimeDigest(delivery.runId)}.json`);
  return {
    ...f,
    base,
    team,
    store,
    bindings,
    delivery,
    principalId,
    sourcePath,
    assertStableOriginal,
    readOriginal,
    observe,
    qualify,
    fresh,
    record,
    runtime,
    opens: () => opens,
  };
}

/** An actual stored historical fixture, not a fresh producer's algorithm fallback. */
function historicalMember(f: ReturnType<typeof memberFixture>, withoutGeneration = false) {
  const { base, delivery, store, runtime, team, principalId } = f;
  return new TeamLaunchOwner({
    definition: {
      launchId: delivery.runId,
      rosterRevision: 'TEST-original-roster',
      rosterScope: team.definition.scope,
      members: [
        {
          memberId: base.memberId,
          binding: {
            backendId: delivery.backendId,
            teamId: base.teamId,
            runId: delivery.runId,
            memberId: base.memberId,
            generation: delivery.generation,
          },
          configurationDigest: runtimeDigest(base),
          baseConfigurationDigest: runtimeDigest(base),
          contextDigest: 'b'.repeat(64),
          configRevision: base.configRevision,
          skipped: false,
          timeoutMs: base.limits.timeoutMs,
          ...(withoutGeneration ? {} : { runtimeGeneration: 0 }),
        },
      ],
    },
    store,
    hostIncarnation: 'TEST-incarnation',
    runtime,
    onProgress() {},
    authorized: (action, callback) => team.owner.withLaunchAuthority(principalId, action, callback),
    captureActor: () =>
      team.owner.withLaunchAuthority(principalId, 'control', (authorityRevision) => ({
        principalId,
        authorityRevision,
      })),
  });
}

function adoptMember(change: PreparedMemberProfileChange, selection: MemberEntry['selection']) {
  const entry = change.entry;
  entry.profile = structuredClone(change.profile);
  entry.binding = structuredClone(change.binding);
  entry.delivery = { ...entry.delivery, ...change.binding };
  entry.team.definition.members.find(
    (member) => member.memberId === change.profile.memberId
  )!.delivery = entry.delivery;
  entry.config = structuredClone(change.config);
  if (selection === undefined) delete entry.selection;
  else entry.selection = structuredClone(selection);
}

test(
  'member metadata stays cold and fresh launch publication uses both real protected pairs',
  options,
  async (t) => {
    const f = memberFixture(t),
      original = crypto.scrypt;
    let jobs = 0;
    const mock = t.mock.method(crypto, 'scrypt', (...args: Parameters<typeof crypto.scrypt>) => {
      jobs++;
      original(...args);
    });
    syncBuiltinESMExports();
    try {
      const observation = f.observe();
      observation.assertOriginal();
      assert.equal(jobs, 0);
      assert.equal(observation.profilePairs, undefined);
      assert.equal(f.record(), undefined, 'metadata cannot synthesize a launch');
      for (const key of ['environment', 'executable', 'accountBinding', 'limits', 'model'])
        assert.equal(Object.hasOwn(observation.profile, key), false);
      assert.equal(Object.hasOwn(observation, 'provider'), false);
      const entry = await f.qualify();
      assert.equal(jobs, 1, 'one actual base material, with effective material reuse');
      const selected = readMemberProfilePairs(entry);
      assert.ok(selected.baseConfigurationIdentity && selected.configurationIdentity);
      assert.notEqual(selected.configurationDigest, runtimeDigest(f.base));
      const launch = f.fresh(entry);
      assert.equal(launch.read().members.length, 1);
      const stored = f.readOriginal().pairs;
      assert.deepEqual(stored, selected);
      assert.deepEqual(readMemberProfilePairs(entry), selected);
      assert.equal(jobs, 1, 'synchronous consumers do not derive another material proof');
      assert.equal(JSON.stringify(f.record()).includes(f.base.environment.TEST_KEY!), false);
      assert.equal(f.opens(), 0);
    } finally {
      mock.mock.restore();
      syncBuiltinESMExports();
    }
  }
);

test(
  'actual historical pairs remain readable but cannot qualify an undefined generation selection',
  options,
  async (t) => {
    const f = memberFixture(t);
    historicalMember(f, true);
    const before = JSON.stringify(f.record()),
      path = join(f.store.directory, 'launches', runtimeDigest(f.delivery.runId) + '.json'),
      bytes = readFileSync(path), observation = f.observe();
    assert.equal(observation.selection, undefined);
    assert.equal(observation.profilePairs?.configurationDigest, runtimeDigest(f.base));
    assert.equal(Object.hasOwn(observation.profilePairs!, 'configurationIdentity'), false);
    assert.doesNotThrow(() => observation.assertOriginal());
    await assert.rejects(f.qualify(), held);
    assert.doesNotThrow(() => observation.assertOriginal());
    assert.deepEqual(readFileSync(path), bytes);
    assert.equal(
      JSON.stringify(f.record()),
      before,
      'qualification cannot relabel old stored bytes'
    );
    assert.equal(f.opens(), 0);
  }
);

test(
  'lost Header blocks a profile comparison without erasing structural original custody',
  options,
  async (t) => {
    const f = memberFixture(t),
      entry = await f.qualify();
    f.fresh(entry);
    const observation = f.observe();
    observation.assertProfileIdentity();
    rmSync(join(f.root, '.host-fingerprint-identity.json'));
    assert.throws(() => observation.assertProfileIdentity());
    assert.doesNotThrow(() => observation.assertOriginal());
    assert.deepEqual(observation.binding, entry.binding);
    assert.ok(f.record());
    assert.equal(f.opens(), 0);
  }
);

test(
  'configured adoption preserves the actual protected base pair and outlives its preparation caller',
  options,
  async (t) => {
    const f = memberFixture(t),
      entry = await f.qualify(),
      launch = f.fresh(entry);
    const base = readMemberProfilePairs(entry),
      configuration = { model: 'TEST-next-model' };
    const profile = applyLaunchConfiguration(entry.baseProfile, configuration);
    let active = true,
      publications = 0;
    const guard = () => {
      if (!active) throw new TeamLaunchError('hold', 'TEST-operation-retired');
    };
    const change = await prepareMemberProfile({
      entry,
      profile,
      assertPreparationCurrent: guard,
      readOriginal: entry.readProfileOriginal,
    });
    assert.equal(change.pairs.baseConfigurationDigest, base.baseConfigurationDigest);
    assert.deepEqual(change.pairs.baseConfigurationIdentity, base.baseConfigurationIdentity);
    assert.ok(change.pairs.baseConfigurationIdentity);
    assert.ok(change.pairs.configurationIdentity);
    const result = adoptMemberProfiles({
      changes: [change],
      assertCurrent: guard,
      readOriginal: (target) => target.readProfileOriginal(),
      adopt: adoptMember,
      publish(adopt) {
        publications++;
        launch.prepare(
          {
            commandId: 'TEST-configure',
            sourceRosterRevision: launch.read().rosterRevision,
            members: [
              {
                memberId: profile.memberId,
                configuration,
                ...change.pairs,
                configRevision: profile.configRevision,
              },
            ],
          },
          adopt
        );
        return 'TEST-published';
      },
    });
    assert.equal(result, 'TEST-published');
    assert.equal(publications, 1);
    active = false;
    assert.throws(() => change.assertCurrent(), held, 'retired operation cannot publish again');
    assert.deepEqual(
      readMemberProfilePairs(entry),
      change.pairs,
      'adopted source lifetime is independent'
    );
    assert.deepEqual(f.readOriginal().pairs, change.pairs);
    assert.equal(entry.profile.model, configuration.model);
    assert.equal(f.opens(), 0);
  }
);

for (const loss of ['header', 'material'] as const) {
  test(`profile-pair read rejects ${loss} loss inside its actual reader callback`, options, async (t) => {
    const f = memberFixture(t), entry = await f.qualify();
    f.fresh(entry);
    const read = entry.readProfilePairs;
    let reads = 0;
    entry.readProfilePairs = () => {
      const selected = read();
      reads++;
      if (loss === 'header') rmSync(join(f.root, '.host-fingerprint-identity.json'));
      else entry.profile.environment.TEST_KEY = 'TEST-replaced-after-original-read';
      return selected;
    };
    assert.throws(() => readMemberProfilePairs(entry), loss === 'header' ? HostFingerprintIdentityUnavailable : held);
    assert.equal(reads, 1);
    assert.equal(f.opens(), 0);
  });
}

for (const field of ['baseProfileIdentity', 'profileIdentity'] as const) {
  test(`profile-pair reader retains observed ${field} replacement after the original is restored`, options, async (t) => {
    const f = memberFixture(t), entry = await f.qualify();
    f.fresh(entry);
    const other = fixture(t), original = entry[field];
    const profile = field === 'baseProfileIdentity' ? entry.baseProfile : entry.profile;
    const replacement = await PreparedRuntimeProfileIdentity.prepare({
      profile, identity: other.header, assertCurrent() {}, assertPreparationCurrent() {},
    });
    assert.ok(PreparedRuntimeProfileIdentity.is(replacement));
    assert.doesNotThrow(() => replacement.digest(profile));
    assert.notDeepEqual(replacement.identity, original.identity);
    entry[field] = replacement;
    assert.throws(() => readMemberProfilePairs(entry), held);
    entry[field] = original;
    assert.throws(() => readMemberProfilePairs(entry), held,
      'restoring the original proof cannot revive an owner that observed a replacement');
    assert.equal(f.opens(), 0);
  });
}

test(
  'qualification retirement and missing nominal cannot authorize a fresh legacy witness',
  options,
  async (t) => {
    const f = memberFixture(t);
    let active = true;
    const pending = f.qualify(() => {
      if (!active) throw new TeamLaunchError('hold', 'TEST-retired');
    });
    active = false;
    await assert.rejects(pending, held);
    assert.equal(f.record(), undefined);
    const entry = await f.qualify();
    const forged = { ...entry, profileIdentity: { ...entry.profileIdentity } };
    assert.throws(() => Reflect.apply(readMemberProfilePairs, undefined, [forged]), held);
    assert.ok(
      readMemberProfilePairs(entry).configurationIdentity,
      'rejected caller does not poison shared material'
    );
    assert.equal(f.opens(), 0);
  }
);

test(
  'owned restart bookkeeping adopts its exact new binding without another material job',
  options,
  async (t) => {
    const f = memberFixture(t),
      original = crypto.scrypt;
    let jobs = 0;
    const mock = t.mock.method(crypto, 'scrypt', (...args: Parameters<typeof crypto.scrypt>) => {
      jobs++;
      original(...args);
    });
    syncBuiltinESMExports();
    try {
      const entry = await f.qualify(),
        launch = f.fresh(entry),
        actions = launch.memberActions();
      const commandId = 'TEST-restart',
        before = readMemberProfilePairs(entry);
      const profile = {
        ...structuredClone(entry.profile),
        generation: entry.profile.generation + 1,
      };
      const binding = {
        ...entry.binding,
        generation: `restart-${runtimeDigest({ commandId, sourceBinding: entry.binding })}`,
      };
      let active = true,
        receipt: string | undefined = undefined;
      const guard = () => {
        if (!active) throw new TeamLaunchError('hold', 'TEST-retired-action');
        f.team.owner.withLaunchAuthority(f.principalId, 'control', () => {
          if (receipt !== undefined && actions.lookup(commandId)?.fingerprint !== receipt)
            throw new TeamLaunchError('hold', 'TEST-action-original');
        });
      };
      const change = await prepareMemberProfile({
        entry,
        profile,
        binding,
        assertPreparationCurrent: guard,
        readOriginal: entry.readProfileOriginal,
      });
      const source = actions.source(profile.memberId);
      receipt = actions.prepare(
        {
          commandId,
          launchId: launch.read().launchId,
          rosterRevision: launch.read().rosterRevision,
          memberId: profile.memberId,
          expectedGeneration: entry.binding.generation,
          action: 'restart',
        },
        {
          ...source,
          ...change.pairs,
          binding,
          runtimeGeneration: profile.generation,
          skipped: false,
        }
      ).record.fingerprint;
      actions.request(commandId);
      assert.equal(f.readOriginal().selection?.workAllowed, false);
      assert.doesNotThrow(() => change.assertCurrent());
      assert.deepEqual(readMemberProfilePairs(entry), before);
      actions.closed(commandId, () => f.opens() === 0 && !f.runtime.read().attached);
      adoptMemberProfiles({
        changes: [change],
        assertCurrent: guard,
        readOriginal: (target) => target.readProfileOriginal(),
        adopt: adoptMember,
        publish: (adopt) => actions.publish(commandId, adopt),
      });
      active = false;
      assert.deepEqual(entry.binding, binding);
      assert.deepEqual(entry.selection, f.readOriginal().selection);
      assert.deepEqual(readMemberProfilePairs(entry), change.pairs);
      assert.notEqual(change.pairs.configurationDigest, before.configurationDigest);
      assert.equal(jobs, 1);
      assert.equal(f.opens(), 0);
    } finally {
      mock.mock.restore();
      syncBuiltinESMExports();
    }
  }
);

for (const loss of ['profile', 'pair', 'binding', 'source', 'guard'] as const) {
  test(
    'prepared member adoption refuses ' + loss + ' drift before publication',
    options,
    async (t) => {
      const f = memberFixture(t),
        entry = await f.qualify();
      f.fresh(entry);
      let active = true,
        publications = 0;
      const guard = () => {
        if (!active) throw new TeamLaunchError('hold', 'TEST-operation-lost');
      };
      const change = await prepareMemberProfile({
        entry,
        profile: { ...structuredClone(entry.profile), generation: entry.profile.generation + 1 },
        assertPreparationCurrent: guard,
        readOriginal: entry.readProfileOriginal,
      });
      if (loss === 'profile') entry.profile.environment.TEST_KEY = 'TEST-changed';
      if (loss === 'binding') entry.binding.generation = 'TEST-other-binding';
      if (loss === 'guard') active = false;
      if (loss === 'source') writeFileSync(f.sourcePath, '{}');
      if (loss === 'pair')
        f.store.fenced(() => {
          const record = f.record()!;
          record.definition.members[0]!.configurationDigest = 'c'.repeat(64);
          record.fingerprint = runtimeDigest(record.definition);
          f.store.write(`launches/${runtimeDigest(f.delivery.runId)}.json`, record);
        });
      assert.throws(
        () =>
          adoptMemberProfiles({
            changes: [change],
            assertCurrent: guard,
            readOriginal: (target) => target.readProfileOriginal(),
            adopt: adoptMember,
            publish: () => {
              publications++;
              throw new Error('TEST-unexpected-publication');
            },
          }),
        held
      );
      assert.equal(publications, 0);
      assert.equal(f.opens(), 0);
    }
  );
}

test(
  'a retained legacy action target is refused without rewriting it while a fresh target stays protected',
  options,
  async (t) => {
    const f = memberFixture(t),
      entry = await f.qualify(),
      launch = f.fresh(entry);
    const actions = launch.memberActions(),
      commandId = 'TEST-retained-restart';
    const profile = { ...structuredClone(entry.profile), generation: entry.profile.generation + 1 };
    const binding = {
      ...entry.binding,
      generation: `restart-${runtimeDigest({ commandId, sourceBinding: entry.binding })}`,
    };
    const { configurationIdentity: originalIdentity, ...source } = actions.source(profile.memberId);
    assert.ok(originalIdentity);
    const saved = actions.prepare(
      {
        commandId,
        launchId: launch.read().launchId,
        rosterRevision: launch.read().rosterRevision,
        memberId: profile.memberId,
        expectedGeneration: entry.binding.generation,
        action: 'restart',
      },
      {
        ...source,
        binding,
        runtimeGeneration: profile.generation,
        configurationDigest: runtimeDigest(profile),
        skipped: false,
      }
    ).record;
    const path = join(f.store.directory, 'launches', runtimeDigest(f.delivery.runId) + '.json');
    const bytes = readFileSync(path);
    const guard = () => assert.deepEqual(actions.lookup(commandId), saved);
    const readRetainedTarget = (): MemberProfilePairs => {
      const selected = actions.lookup(commandId)!.selected;
      return {
        configurationDigest: selected.configurationDigest!,
        baseConfigurationDigest: selected.baseConfigurationDigest!,
        ...(Object.hasOwn(selected, 'configurationIdentity')
          ? { configurationIdentity: selected.configurationIdentity! }
          : {}),
        ...(Object.hasOwn(selected, 'baseConfigurationIdentity')
          ? { baseConfigurationIdentity: selected.baseConfigurationIdentity! }
          : {}),
      };
    };
    assert.equal(Object.hasOwn(readRetainedTarget(), 'configurationIdentity'), false);
    assert.deepEqual(readRetainedTarget().baseConfigurationIdentity, source.baseConfigurationIdentity);
    await assert.rejects(prepareMemberProfile({
      entry,
      profile,
      binding,
      readRetainedTarget,
      assertPreparationCurrent: guard,
      readOriginal: entry.readProfileOriginal,
    }), held);
    guard();
    assert.deepEqual(readFileSync(path), bytes);
    const fresh = await prepareMemberProfile({
      entry,
      profile,
      binding,
      assertPreparationCurrent: guard,
      readOriginal: entry.readProfileOriginal,
    });
    assert.ok(fresh.pairs.configurationIdentity);
    assert.notEqual(fresh.pairs.configurationDigest, readRetainedTarget().configurationDigest);
    guard();
    assert.deepEqual(readFileSync(path), bytes);
    await assert.rejects(
      Reflect.apply(prepareMemberProfile, undefined, [
        {
          entry,
          profile,
          binding,
          readRetainedTarget: () => undefined,
          assertPreparationCurrent: guard,
          readOriginal: entry.readProfileOriginal,
        },
      ]),
      held,
      'a missing retained target cannot become fresh'
    );
    assert.equal(f.opens(), 0);
  }
);

test(
  'member qualification reuses only the same physical Header and retains its new source lifetime',
  options,
  async (t) => {
    const f = memberFixture(t),
      other = fixture(t),
      original = crypto.scrypt;
    let jobs = 0,
      predecessorCurrent = true;
    const mock = t.mock.method(crypto, 'scrypt', (...args: Parameters<typeof crypto.scrypt>) => {
      jobs++;
      original(...args);
    });
    syncBuiltinESMExports();
    try {
      const supplied = await PreparedRuntimeProfileIdentity.prepare({
        profile: f.base,
        identity: f.header,
        assertPreparationCurrent() {},
        assertCurrent() {
          f.assertStableOriginal();
          if (!predecessorCurrent) throw new TeamLaunchError('hold', 'TEST-old-preparation');
        },
      });
      const args = {
        observation: f.observe(),
        baseProfile: f.base,
        identity: f.header,
        preparedBaseIdentity: supplied,
        assertStableOriginal: f.assertStableOriginal,
        assertPreparationCurrent() {},
        readOriginal: f.readOriginal,
      };
      const entry = await qualifyMemberObservation(args);
      assert.notEqual(entry.baseProfileIdentity, supplied);
      assert.equal(jobs, 1);
      writeFileSync(join(other.root, '.host-fingerprint-identity.json'), f.bytes(), {
        mode: 0o600,
      });
      const copiedHeader = new FileHostFingerprintIdentity(
        other.root,
        f.owner,
        () => {}
      ).readExisting()!;
      assert.deepEqual(copiedHeader.value, f.header.value);
      assert.notEqual(copiedHeader.value, f.header.value);
      await assert.rejects(qualifyMemberObservation({ ...args, identity: copiedHeader }), held);
      assert.equal(jobs, 1, 'another physical header cannot borrow this supplied proof');
      predecessorCurrent = false;
      assert.ok(readMemberProfilePairs(entry).configurationIdentity);
      assert.equal(f.opens(), 0);
    } finally {
      mock.mock.restore();
      syncBuiltinESMExports();
    }
  }
);

test(
  'fresh template selection requires a nominal raw proof; restoring alone grants no legacy path',
  options,
  async (t) => {
    const f = fixture(t),
      runtime = { members: [], providerTemplates: [f.claude] };
    for (const restoring of [false, true])
      assert.throws(
        () => resolveRuntimeRecipe(runtime, 'TEST-team', 'TEST-member', 'anthropic', restoring),
        held
      );
    const exact = resolveRuntimeRecipe(
      { members: [f.claude] },
      f.claude.teamId,
      f.claude.memberId,
      'anthropic'
    );
    assert.deepEqual(exact, f.claude);
    assert.notEqual(exact, f.claude);
    const prepared = await f.prepare(runtime.providerTemplates);
    const material = {
      domain: 'agent-teams/runtime-template/v2',
      ownerId: f.owner.ownerId,
      profileId: f.owner.profileId,
      template: f.claude,
    };
    const expected = await deriveSecretFingerprint(material, { ...f.header.value.fingerprintKdf });
    assert.equal(
      prepared.fingerprint(f.claude),
      expected.fingerprint,
      'the exact raw template enters the KDF'
    );
    const selection = effectId(
      'runtime-template',
      'TEST-team',
      'TEST-member',
      expected.fingerprint
    );
    const recipe = resolveRuntimeRecipe(
      runtime,
      'TEST-team',
      'TEST-member',
      'anthropic',
      false,
      prepared
    );
    assert.equal(recipe.principalId, 'agent:' + selection);
    assert.equal(recipe.sessionId, effectId('session', selection));
    assert.equal(recipe.configRevision, 'template-' + selection);
    assert.equal(recipe.environment.TEST_KEY, f.claude.environment.TEST_KEY);
    assert.doesNotMatch(
      JSON.stringify(prepared),
      /TEST-private-template-key|TEST-private-argument|TEST-private-instructions/
    );
    const forged = Object.create(Object.getPrototypeOf(prepared)) as PreparedRuntimeRecipeTemplates;
    assert.throws(
      () => resolveRuntimeRecipe(runtime, 'TEST-team', 'TEST-member', 'anthropic', false, forged),
      held
    );
  }
);

test(
  'cold preparation and an unrelated provider retain the same original template identity',
  options,
  async (t) => {
    const f = fixture(t),
      before = f.bytes();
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
  }
);

test(
  'raw template changes and observed lifetime loss cannot heal an already issued proof',
  options,
  async (t) => {
    const f = fixture(t),
      templates = [f.claude];
    let preparing = true;
    const prepared = await f.prepare(
      templates,
      () => {},
      () => {
        if (!preparing) throw new Error('TEST template preparation ended');
      }
    );
    preparing = false;
    assert.doesNotThrow(
      () => prepared.fingerprint(f.claude),
      'completed preparation authority is not retained'
    );
    const other = structuredClone(f.claude);
    other.environment.TEST_KEY = 'TEST-another-key';
    assert.throws(() => prepared.fingerprint(other), held);
    assert.doesNotThrow(
      () => prepared.fingerprint(f.claude),
      'a foreign argument does not replace or poison the original'
    );
    const old = f.claude.environment.TEST_KEY;
    f.claude.environment.TEST_KEY = 'TEST-replaced-key';
    assert.throws(() => prepared.assertCurrent(), held);
    f.claude.environment.TEST_KEY = old!;
    assert.throws(() => prepared.assertCurrent(), held);
  }
);

test(
  'duplicate or excessive private templates refuse before crypto admission',
  options,
  async (t) => {
    const f = fixture(t);
    const mock = t.mock.method(crypto, 'scrypt', () =>
      assert.fail('TEST invalid templates cannot derive a proof')
    );
    syncBuiltinESMExports();
    try {
      await assert.rejects(f.prepare([f.claude, structuredClone(f.claude)]), held);
      await assert.rejects(f.prepare([f.claude, f.opencode, f.claude, f.opencode]), held);
    } finally {
      mock.mock.restore();
      syncBuiltinESMExports();
    }
  }
);

test(
  'only a full actual markerless original authorizes historical template reconstruction',
  options,
  async (t) => {
    const f = fixture(t),
      teamId = 'TEST-retained-team',
      memberId = 'TEST-retained-member';
    // Independent historical fixture formula, never used by a fresh production capture.
    const selected = effectId('runtime-template', teamId, memberId, runtimeDigest(f.claude));
    const legacy = runtimeMemberProfileSchema.parse({
      ...f.claude,
      teamId,
      memberId,
      principalId: 'agent:' + selected,
      sessionId: effectId('session', selected),
      configRevision: 'template-' + selected,
    });
    const profileId = 'team-probe-' + runtimeDigest(legacy);
    const row = storedModelProbeSchema.parse({
      schemaVersion: 1,
      kind: 'model.probe',
      commandId: 'TEST-retained-template-probe',
      profileId,
      configRevision: profileId,
      resourceId: 'b'.repeat(64),
      selectionDigest: 'c'.repeat(64),
      providerId: 'TEST-provider',
      modelId: 'TEST-model',
      fingerprint: 'd'.repeat(64),
      phase: 'completed',
      ok: true,
      resourceHeld: false,
      context: 'e'.repeat(64),
      expiresAt: Date.now() + 60_000,
    });
    const store = new FileManagementCommandStore(f.root);
    store.write(row);
    const read = () => store.read(row.commandId);
    const original = RetainedRuntimeRecipeOriginal.capture({
      teamId,
      memberIds: [memberId],
      original: read(),
      readOriginal: read,
      assertCurrent() {},
    });
    const runtime = { members: [], providerTemplates: [f.claude] };
    const result = resolveRuntimeRecipe(runtime, teamId, memberId, 'anthropic', true, original);
    assert.deepEqual(result, legacy);
    assert.equal('team-probe-' + runtimeDigest(result), row.profileId);
    assert.throws(
      () => resolveRuntimeRecipe(runtime, teamId, 'TEST-new-member', 'anthropic', true, original),
      held
    );
    assert.throws(
      () => resolveRuntimeRecipe(runtime, 'TEST-new-team', memberId, 'anthropic', true, original),
      held
    );
    store.write({ ...row, expiresAt: row.expiresAt + 1 });
    assert.throws(
      () => resolveRuntimeRecipe(runtime, teamId, memberId, 'anthropic', true, original),
      held
    );
    store.write(row);
    assert.throws(
      () => resolveRuntimeRecipe(runtime, teamId, memberId, 'anthropic', true, original),
      held
    );
    const fresh = RetainedRuntimeRecipeOriginal.capture({
      teamId,
      memberIds: [memberId],
      original: read(),
      readOriginal: read,
      assertCurrent() {},
    });
    assert.deepEqual(
      resolveRuntimeRecipe(runtime, teamId, memberId, 'anthropic', true, fresh),
      legacy
    );
    assert.deepEqual(read(), row);
    const protectedRow = { ...row, selectionFingerprintKdf: f.header.value.fingerprintKdf };
    assert.throws(
      () =>
        RetainedRuntimeRecipeOriginal.capture({
          teamId,
          memberIds: [memberId],
          original: protectedRow,
          readOriginal: () => protectedRow,
          assertCurrent() {},
        }),
      held
    );
  }
);

for (const loss of ['template', 'cancel'] as const) {
  test(
    'template ' + loss + ' loss during KDF cannot issue synchronous recipe authority',
    options,
    async (t) => {
      const f = fixture(t);
      let callback: Parameters<typeof crypto.scrypt>[4] | undefined,
        current = true,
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
      const pending = f.prepare(
        [f.claude],
        () => {},
        () => {
          if (!current) throw new Error('TEST original template preparation cancelled');
        }
      );
      const observed = pending.then(() => {
        issued = true;
      });
      void observed.catch(() => {});
      const finish = () => {
        const next = callback;
        callback = undefined;
        next?.(null, Buffer.alloc(32, 0x61));
      };
      try {
        assert.ok(callback, 'the actual bounded crypto queue owns the original operation');
        if (loss === 'template') f.claude.environment.TEST_KEY = 'TEST-replaced-during-crypto';
        else current = false;
        assert.equal(issued, false);
        assert.ok(buffers[0]!.some((byte) => byte !== 0));
        finish();
        await assert.rejects(
          pending,
          loss === 'template' ? held : /TEST original template preparation cancelled/
        );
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
    const absentProof = await PreparedRuntimeProfileIdentity.prepare({
      profile: absent, identity: f.header, assertCurrent() {}, assertPreparationCurrent() {},
    });
    assert.equal(absentProof.digest(explicit), absentProof.digest(absent));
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

test('cold aliases require the complete same original and preserve guard refusal', options, (t) => {
  const f = memberFixture(t);
  historicalMember(f);
  const first = f.observe(),
    second = f.observe();
  const isHeld = (error: unknown) => error instanceof RuntimeOwnerError && error.code === 'hold';
  assert.equal(selectRuntimeObservation([first, second], first.binding), first);
  const extraBinding = { ...first.binding, unownedCoordinate: 'TEST-extra' };
  assert.throws(() => selectRuntimeObservation([first], extraBinding), isHeld);
  assert.throws(() => selectRuntimeObservation([], first.binding), isHeld);
  for (const conflict of [
    { ...second, profile: { ...second.profile, cwd: join(f.root, 'TEST-other') } },
    { ...second, config: { ...second.config, sessionId: 'TEST-other-session' } },
    { ...second, delivery: { ...second.delivery, generation: 'TEST-other-generation' } },
    { ...second, profilePairs: { ...second.profilePairs!, configurationDigest: 'b'.repeat(64) } },
    { ...second, selection: { ...second.selection!, workAllowed: !second.selection!.workAllowed } },
  ])
    assert.throws(() => selectRuntimeObservation([first, conflict], first.binding), isHeld);
  writeFileSync(f.sourcePath, 'TEST-replaced-source');
  assert.throws(() => selectRuntimeObservation([first, second], first.binding));
});

test(
  'cleanup keeps actual delivery bindings when private material or a launch record is unavailable',
  options,
  (t) => {
    const f = memberFixture(t);
    historicalMember(f);
    const observation = f.observe();
    const profile: TeamHostProfile = {
      schemaVersion: 1,
      owner: {
        ...f.owner,
        storageRoot: f.root,
        revision: 'TEST-revision',
        protocolVersion: 1,
        buildId: 'TEST-build',
        nodeSha256: 'a'.repeat(64),
        hostEntrySha256: 'b'.repeat(64),
      },
      principalId: f.principalId,
      teams: [f.team.definition],
    };
    const input = { profile, teams: new Map([[f.base.teamId, f.team]]), assertOriginal() {} };
    rmSync(f.sourcePath);
    rmSync(join(f.root, '.host-fingerprint-identity.json'));
    assert.throws(() => observation.assertOriginal());
    const known = readOriginalRuntimeBindings(input);
    assert.equal(known.complete, true);
    assert.deepEqual(known.bindings, [observation.binding]);
    writeFileSync(
      join(f.store.directory, 'launches', runtimeDigest(f.delivery.runId) + '.json'),
      '{'
    );
    const incomplete = readOriginalRuntimeBindings(input);
    assert.equal(incomplete.complete, false);
    assert.deepEqual(incomplete.bindings, [observation.binding]);
  }
);

test(
  'joined original reader retains the actual Team fence and cannot escape its callback',
  options,
  (t) => {
    const f = memberFixture(t);
    historicalMember(f);
    let retained: Readonly<Pick<TeamStore, 'read'>> | undefined;
    const original = f.team.owner.withLaunchAuthority(f.principalId, 'read', (_revision, read) => {
      retained = read;
      return new FileTeamRuntimeBindings(read).profileOriginal(f.delivery);
    });
    assert.equal(original.pairs?.configurationDigest, runtimeDigest(f.base));
    assert.throws(
      () => retained!.read('launches/' + runtimeDigest(f.delivery.runId) + '.json'),
      (error: unknown) => error instanceof Error && 'code' in error && error.code === 'hold'
    );

    const profile: TeamHostProfile = {
      schemaVersion: 1,
      owner: { ...f.owner, storageRoot: f.root, revision: 'TEST-revision', protocolVersion: 1,
        buildId: 'TEST-build', nodeSha256: 'a'.repeat(64), hostEntrySha256: 'b'.repeat(64) },
      principalId: f.principalId, teams: [f.team.definition],
    };
    const subject = createInitialRuntimeMemberOriginal({ profile, team: f.team,
      delivery: f.delivery, base: f.base, assertCurrent: () => f.header.assertCurrent() });
    const decoders = new Set<FileTeamRuntimeBindings>();
    const readContext: { receiver: FileTeamRuntimeBindings | undefined } = { receiver: undefined };
    const readProfile = FileTeamRuntimeBindings.prototype.profileOriginal,
      readCurrent = FileTeamRuntimeBindings.prototype.current,
      actualRead = f.store.read.bind(f.store),
      launchName = 'launches/' + runtimeDigest(f.delivery.runId) + '.json';
    let reads = 0, reenter = false, failAfterNested = false;
    const isHeld = (error: unknown) => error instanceof Error && 'code' in error && error.code === 'hold';
    const profileSpy = t.mock.method(FileTeamRuntimeBindings.prototype, 'profileOriginal',
      function (this: FileTeamRuntimeBindings, ...args: Parameters<typeof readProfile>) {
        decoders.add(this);
        const previous = readContext.receiver;
        readContext.receiver = this;
        try { return readProfile.apply(this, args); } finally { readContext.receiver = previous; }
      });
    const currentSpy = t.mock.method(FileTeamRuntimeBindings.prototype, 'current',
      function (this: FileTeamRuntimeBindings, ...args: Parameters<typeof readCurrent>) {
        const previous = readContext.receiver;
        readContext.receiver = undefined;
        try { return readCurrent.apply(this, args); } finally { readContext.receiver = previous; }
      });
    const storeSpy = t.mock.method(f.store, 'read', function <T>(
      name: string, decode?: (text: string) => T
    ): T | undefined {
      if (readContext.receiver && decoders.has(readContext.receiver) && name === launchName && decode) {
        if (reenter) {
          reenter = false;
          const previous = readContext.receiver;
          // Nested initial-record decoding is outside its own FileBindings profile read.
          // Its profileOriginal wrapper still marks and counts the actual nested binding read.
          readContext.receiver = undefined;
          try { assert.deepEqual(subject.readOriginal(), original); }
          finally { readContext.receiver = previous; }
          if (failAfterNested) throw new Error('TEST outer read failed after reentrant original');
        }
        reads++;
      }
      return actualRead<T>(name, decode);
    });
    try {
      assert.deepEqual(subject.readOriginal(), original);
      assert.deepEqual(subject.readOriginal(), original);
      assert.equal(decoders.size, 1, 'one preparation keeps only its decoder between actual reads');
      assert.equal(reads, 2, 'equal launch bytes still require a fresh original physical read');
      const retainedDecoder = [...decoders][0]!;
      assert.throws(() => retainedDecoder.profileOriginal(f.delivery), isHeld);
      assert.equal(reads, 2, 'the original reader is revoked outside its authority callback');
      assert.deepEqual(subject.readOriginal(), original);
      assert.equal(reads, 3, 'revoked external use cannot poison the next actual authority callback');
      reenter = true;
      assert.deepEqual(subject.readOriginal(), original);
      assert.equal(reads, 5, 'nested and resumed outer reads both use their actual original');
      assert.throws(() => retainedDecoder.profileOriginal(f.delivery), isHeld);
      assert.equal(reads, 5, 'nested return cannot leak the restored outer original');
      reenter = true;
      failAfterNested = true;
      assert.throws(() => subject.readOriginal(), /TEST outer read failed after reentrant original/);
      const failedReads = reads;
      assert.throws(() => subject.readOriginal(), isHeld);
      assert.throws(() => retainedDecoder.profileOriginal(f.delivery), isHeld);
      assert.equal(reads, failedReads, 'failed outer read discards authority and keeps original loss sticky');
      assert.equal(f.opens(), 0);
    } finally {
      storeSpy.mock.restore(); currentSpy.mock.restore(); profileSpy.mock.restore();
    }
  }
);

function initialRecordValidationFixture(t: TestContext) {
  const f = memberFixture(t);
  historicalMember(f);
  const profile: TeamHostProfile = {
    schemaVersion: 1,
    owner: { ...f.owner, storageRoot: f.root, revision: 'TEST-revision', protocolVersion: 1,
      buildId: 'TEST-build', nodeSha256: 'a'.repeat(64), hostEntrySha256: 'b'.repeat(64) },
    principalId: f.principalId, teams: [f.team.definition],
  };
  const make = () => createInitialRuntimeMemberOriginal({ profile, team: f.team,
    delivery: f.delivery, base: f.base, assertCurrent: () => f.header.assertCurrent() });
  const subject = make(), name = 'launches/' + runtimeDigest(f.delivery.runId) + '.json';
  type BorrowedRead = Readonly<Pick<TeamStore, 'read'>>;
  type InspectRead = <T>(original: BorrowedRead, name: string,
    decode?: (text: string) => T) => T | undefined;
  let intercept: InspectRead | undefined;
  const authority = f.team.owner.withLaunchAuthority.bind(f.team.owner);
  t.mock.method(f.team.owner, 'withLaunchAuthority', function<T>(
    principalId: string, action: 'read' | 'control',
    callback: (revision: number, original: BorrowedRead) => T,
    inheritedNamespace?: true
  ): T {
    return authority(principalId, action, (revision, original) => {
      let first = true;
      return callback(revision, Object.freeze({
        read<R>(selected: string, decode?: (text: string) => R): R | undefined {
          if (first && selected === name) {
            first = false;
            if (intercept) return intercept<R>(original, selected, decode);
          }
          return original.read<R>(selected, decode);
        },
      }));
    }, inheritedNamespace);
  });
  return { ...f, subject, make, name, path: join(f.store.directory, name),
    intercept: (next?: InspectRead) => { intercept = next; } };
}

test('initial record validation rereads original bytes and never retains returned profile pairs', options, t => {
  const f = initialRecordValidationFixture(t);
  let reads = 0;
  f.intercept(function<T>(original: Readonly<Pick<TeamStore, 'read'>>, name: string,
    decode?: (text: string) => T): T | undefined {
    reads++;
    return original.read<T>(name, decode);
  });
  const first = f.subject.readOriginal(), expected = structuredClone(first);
  assert.ok(first.pairs);
  first.pairs.configurationDigest = 'e'.repeat(64);
  if (first.selection) first.selection.binding.generation = 'TEST-returned-value-change';
  assert.deepEqual(f.subject.readOriginal(), expected);
  assert.equal(reads, 2, 'both public observations use their actual original physical read');
  assert.equal(f.opens(), 0);
});

for (const loss of ['history', 'missing', 'budget'] as const) {
  test('initial record validation refuses changed ' + loss + ' after an unchanged-byte read', options, t => {
    const f = initialRecordValidationFixture(t), expected = f.subject.readOriginal();
    assert.deepEqual(f.subject.readOriginal(), expected);
    const bytes = readFileSync(f.path);
    if (loss === 'missing') rmSync(f.path);
    else if (loss === 'budget') writeFileSync(f.path, Buffer.concat([bytes, Buffer.alloc(1024 * 1024, 32)]));
    else {
      const row = f.record(); assert.ok(row);
      Reflect.set(row, 'nativeAdditions', 'TEST-invalid-native-history');
      f.store.write(f.name, row);
    }
    assert.throws(() => f.subject.readOriginal());
    writeFileSync(f.path, bytes);
    assert.throws(() => f.subject.readOriginal(), 'observed physical loss remains sticky');
    assert.deepEqual(f.make().readOriginal(), expected);
    assert.equal(f.opens(), 0);
  });
}

for (const mode of ['no-decoder', 'copied-token', 'getter-row'] as const) {
  test('initial record validation keeps strict full fallback for ' + mode, options, t => {
    const f = initialRecordValidationFixture(t), expected = f.subject.readOriginal();
    const bytes = readFileSync(f.path);
    let changed = false, getterReads = 0;
    f.intercept(function<T>(original: Readonly<Pick<TeamStore, 'read'>>, name: string,
      decode?: (text: string) => T): T | undefined {
      if (mode === 'copied-token') return structuredClone(original.read<T>(name, decode));
      const value = original.read<T>(name);
      assert.ok(value && typeof value === 'object');
      if (mode === 'getter-row') {
        const members: unknown = Reflect.get(value, 'members');
        Object.defineProperty(value, 'members', { get() {
          getterReads++;
          return getterReads === 1 ? members : [];
        } });
      } else if (changed) Reflect.set(value, 'nativeAdditions', 'TEST-invalid-current-read');
      return value;
    });
    if (mode === 'no-decoder') {
      assert.deepEqual(f.subject.readOriginal(), expected);
      changed = true;
    }
    assert.throws(() => f.subject.readOriginal(), held);
    if (mode === 'getter-row') assert.ok(getterReads >= 2, 'full validation sees changing accessor values');
    assert.deepEqual(readFileSync(f.path), bytes, 'the failed current row did not modify durable history');
    f.intercept();
    assert.throws(() => f.subject.readOriginal(), 'a restored reader cannot revive observed loss');
    assert.deepEqual(f.make().readOriginal(), expected);
    assert.equal(f.opens(), 0);
  });
}

test('initial record validation keeps both reentrant original reads and refuses a failed outer operation', options, t => {
  const f = initialRecordValidationFixture(t), expected = f.subject.readOriginal();
  let reenter = false, fail = false, reads = 0;
  f.intercept(function<T>(original: Readonly<Pick<TeamStore, 'read'>>, name: string,
    decode?: (text: string) => T): T | undefined {
    const value = original.read<T>(name, decode);
    reads++;
    if (reenter) {
      reenter = false;
      assert.deepEqual(f.subject.readOriginal(), expected);
      if (fail) throw undefined;
    }
    return value;
  });
  reenter = true;
  assert.deepEqual(f.subject.readOriginal(), expected);
  assert.equal(reads, 2, 'nested and outer reads both reach their actual original file');
  reenter = true; fail = true;
  assert.throws(() => f.subject.readOriginal(), error => error === undefined);
  assert.equal(reads, 4);
  f.intercept();
  assert.throws(() => f.subject.readOriginal(), 'outer failure cannot expose nested successful evidence');
  assert.deepEqual(f.make().readOriginal(), expected);
  assert.equal(f.opens(), 0);
});


test(
  'selected preparation registers its actual pending owner before invoking the callback',
  options,
  async () => {
    const opening = new Set<Promise<unknown>>(),
      work = Promise.withResolvers<string>();
    const scope = { teamId: 'TEST-team', operation: 'open', commandId: 'TEST-command' };
    let calls = 0;
    const pending = registerRuntimeOpening(
      opening,
      (original) => {
        calls++;
        assert.equal(opening.has(original), true);
        assert.equal(hasRuntimeOpening(opening, scope.teamId), true);
        return work.promise;
      },
      scope
    );
    assert.equal(
      calls,
      1,
      'the selected source is captured in this invocation, before another microtask'
    );
    assert.equal(opening.has(pending), true);
    assert.equal(
      registerRuntimeOpening(
        opening,
        () => {
          throw new Error('TEST duplicate preparation must reuse its actual owner');
        },
        scope
      ),
      pending
    );
    work.resolve('TEST-complete');
    assert.equal(await pending, 'TEST-complete');
    assert.equal(opening.size, 0);
  }
);

function captureSourceReaderFixture(t: TestContext) {
  const f = memberFixture(t);
  historicalMember(f);
  const initial = f.record();
  assert.ok(initial);
  const definition = structuredClone(initial.definition);
  const source = runtimeCaptureSourceSchema.parse({
    commandId: 'TEST-private-current-capture',
    rosterCommandId: definition.rosterRevision,
    configurationRevision: f.team.connection.readRoster().revision,
    savedSettings: { cwd: f.root },
    members: [
      {
        memberId: f.base.memberId,
        name: 'captain',
        role: 'lead',
        settings: {},
        recipeDigest: runtimeDigest(f.base),
      },
    ],
  });
  const name = 'launches/' + runtimeDigest(definition.launchId) + '.json';
  const path = join(f.store.directory, name);
  const publish = (
    capture: RuntimeCaptureSource,
    members: TeamLaunchRecord['definition']['members'] = definition.members
  ) =>
    f.team.owner.withLaunchAuthority(f.principalId, 'control', () => {
      // No Runtime was allocated. The real owner authors each historical record.
      rmSync(path, { force: true });
      return new TeamLaunchOwner({
        definition: { ...definition, members, capture: JSON.parse(JSON.stringify(capture)) },
        store: f.store,
        hostIncarnation: 'TEST-incarnation',
        runtime: f.runtime,
        onProgress() {},
        authorized: (action, callback) =>
          f.team.owner.withLaunchAuthority(f.principalId, action, callback),
      });
    });
  publish(source);
  const make = () => createRuntimeCaptureRecordReader(definition.launchId);
  return { ...f, source, path, name, publish, make, reader: make() };
}
function captureCanonicalCensus(t: TestContext, commandId: string) {
  let roots = 0;
  const entries = Object.entries;
  const observer = t.mock.method(Object, 'entries', (value: object) => {
    if (Object.getOwnPropertyDescriptor(value, 'commandId')?.value === commandId) roots++;
    return entries(value);
  });
  return { roots: () => roots, restore: () => observer.mock.restore() };
}
function expectCanonicalSource(f: ReturnType<typeof captureSourceReaderFixture>) {
  f.reader.beginSources({ ...structuredClone(f.source), commandId: 'TEST-other-capture' });
  f.reader.expectSource({ ...structuredClone(f.source), worktreeIntentDigest: undefined });
}
const captureSourceReason = (reason: string) => (error: unknown) =>
  error instanceof TeamLaunchError && error.code === 'hold' && error.reason === reason;

test(
  'capture source comparison owns fresh JSON and never trusts a returned mutable row',
  options,
  (t) => {
    const f = captureSourceReaderFixture(t);
    expectCanonicalSource(f);
    let reads = 0,
      tokens = 0,
      escapedReads = 0;
    const actual = f.store.read.bind(f.store);
    t.mock.method(f.store, 'read', function <T>(name: string, decode?: (text: string) => T):
      | T
      | undefined {
      reads++;
      const value = actual<T>(name, decode);
      if (decode) {
        tokens++;
        assert.ok(value && typeof value === 'object');
        assert.equal(Object.isFrozen(value), true);
        assert.deepEqual(Reflect.ownKeys(value), [], 'the delegated store sees no parsed record');
      }
      return value;
    });
    const census = captureCanonicalCensus(t, f.source.commandId);
    try {
      readRuntimeCaptureRecord(f.store, f.delivery.runId);
      const validation = census.roots();
      assert.equal(f.reader.assertSources(f.store, f.team), undefined);
      assert.equal(census.roots() - validation, validation + 1);
      const returned = f.reader(f.store);
      assert.ok(returned);
      Object.defineProperty(returned.definition, 'capture', {
        get() {
          escapedReads++;
          throw new Error('TEST previously exposed row must not be reused');
        },
      });
      const before = census.roots();
      f.reader.assertSources(f.store, f.team);
      assert.equal(
        census.roots() - before,
        1,
        'one current canonical value per ordered comparison'
      );
      assert.equal(escapedReads, 0);
      assert.equal(reads, 4);
      assert.equal(tokens, 3);
      assert.equal(f.opens(), 0);
    } finally {
      census.restore();
    }
  }
);

test(
  'capture source comparison keeps deep short circuit and generic comparison semantics',
  options,
  (t) => {
    const f = captureSourceReaderFixture(t);
    f.reader.beginSources(structuredClone(f.source));
    const census = captureCanonicalCensus(t, f.source.commandId);
    try {
      readRuntimeCaptureRecord(f.store, f.delivery.runId);
      const validation = census.roots();
      f.reader.assertSources(f.store, f.team);
      assert.equal(
        census.roots() - validation,
        validation,
        'deep equality does not serialize current'
      );
    } finally {
      census.restore();
    }
    const generic = f.make(),
      value = structuredClone(f.source);
    generic.beginSources({ ...structuredClone(f.source), commandId: 'TEST-other-capture' });
    generic.expectSource({ ...structuredClone(f.source), worktreeIntentDigest: undefined });
    let canonical = 0;
    const entries = Object.entries;
    const observer = t.mock.method(Object, 'entries', (current: object) => {
      if (current === value) canonical++;
      return entries(current);
    });
    try {
      assert.equal(generic.matchesSource(value), true);
      assert.equal(canonical, 2, 'external current values are inspected at every comparison');
      assert.equal(f.opens(), 0);
    } finally {
      observer.mock.restore();
    }
  }
);

for (const mode of ['no-decoder', 'copied-token', 'getter-row'] as const) {
  test(`capture source comparison preserves the original ${mode} fallback`, options, (t) => {
    const f = captureSourceReaderFixture(t);
    expectCanonicalSource(f);
    const bytes = readFileSync(f.path),
      actual = f.store.read.bind(f.store);
    let capture: object | undefined,
      canonical = 0,
      reads = 0;
    const entries = Object.entries;
    const observer = t.mock.method(Object, 'entries', (value: object) => {
      if (value === capture) canonical++;
      return entries(value);
    });
    t.mock.method(f.store, 'read', function <T>(name: string, decode?: (text: string) => T):
      | T
      | undefined {
      reads++;
      if (mode === 'copied-token') return structuredClone(actual<T>(name, decode));
      const value = actual<T>(name);
      assert.ok(value && typeof value === 'object');
      const definition: unknown = Reflect.get(value, 'definition');
      assert.ok(definition && typeof definition === 'object');
      const current: unknown = Reflect.get(definition, 'capture');
      assert.ok(current && typeof current === 'object');
      capture = current;
      if (mode === 'getter-row')
        Object.defineProperty(current, 'worktreeIntentDigest', {
          enumerable: true,
          get: () => (canonical === 1 ? 'e'.repeat(64) : undefined),
        });
      return value;
    });
    try {
      if (mode === 'copied-token') {
        assert.throws(() => f.reader.assertSources(f.store, f.team), held);
        assert.equal(canonical, 0, 'copied tokens remain invalid records');
      } else {
        f.reader.assertSources(f.store, f.team);
        assert.equal(
          canonical,
          2,
          'fallback accessors are observed separately in ordered comparisons'
        );
      }
      assert.equal(reads, 1);
      assert.deepEqual(readFileSync(f.path), bytes);
      assert.equal(f.opens(), 0);
    } finally {
      observer.mock.restore();
    }
  });
}

test(
  'capture source comparison invalidates provenance on reentry and preserves outer failure',
  options,
  (t) => {
    const f = captureSourceReaderFixture(t);
    expectCanonicalSource(f);
    const bytes = readFileSync(f.path),
      actual = f.store.read.bind(f.store);
    let reenter = true,
      fail = false,
      reads = 0;
    const wrapper = t.mock.method(f.store, 'read', function <
      T,
    >(name: string, decode?: (text: string) => T): T | undefined {
      const value = actual<T>(name, decode);
      reads++;
      if (reenter) {
        reenter = false;
        assert.ok(f.reader(f.store));
        if (fail) throw undefined;
      }
      return value;
    });
    const census = captureCanonicalCensus(t, f.source.commandId);
    try {
      f.reader.assertSources(f.store, f.team);
      assert.equal(census.roots(), 2, 'reentrant output retains per-comparison current reads');
      assert.equal(reads, 2);
      reenter = true;
      fail = true;
      assert.throws(
        () => f.reader.assertSources(f.store, f.team),
        (error) => error === undefined
      );
      assert.equal(reads, 4);
      assert.deepEqual(readFileSync(f.path), bytes);
      wrapper.mock.restore();
      const before = census.roots();
      f.reader.assertSources(f.store, f.team);
      assert.equal(
        census.roots() - before,
        1,
        'a later fresh read receives only its own provenance'
      );
      assert.equal(f.opens(), 0);
    } finally {
      census.restore();
    }
  }
);

test(
  'capture source comparison keeps validation, changed bytes and source-seen custody',
  options,
  (t) => {
    const f = captureSourceReaderFixture(t),
      bytes = readFileSync(f.path);
    f.reader.beginSources();
    f.reader.expectSource(structuredClone(f.source));
    rmSync(f.path);
    f.reader.assertSources(f.store, f.team);
    writeFileSync(f.path, bytes);
    f.reader.assertSources(f.store, f.team);
    rmSync(f.path);
    assert.throws(
      () => f.reader.assertSources(f.store, f.team),
      captureSourceReason('capture-record-lost')
    );
    writeFileSync(f.path, bytes);
    const corrupt = f.record();
    assert.ok(corrupt);
    Reflect.set(corrupt, 'nativeAdditions', 'TEST-invalid-current-record');
    f.store.write(f.name, corrupt);
    assert.throws(() => f.reader.assertSources(f.store, f.team), held);
    writeFileSync(f.path, bytes);
    f.publish({ ...structuredClone(f.source), commandId: 'TEST-replaced-capture' });
    assert.throws(
      () => f.reader.assertSources(f.store, f.team),
      captureSourceReason('capture-source-changed')
    );
    writeFileSync(f.path, bytes);
    f.reader.assertSources(f.store, f.team);
    assert.equal(f.opens(), 0);
  }
);

test(
  'capture source comparison records selected custody before a later source refusal',
  options,
  (t) => {
    const f = captureSourceReaderFixture(t),
      bytes = readFileSync(f.path);
    f.reader.beginSources({ ...structuredClone(f.source), commandId: 'TEST-other-capture' });
    f.reader.selectSource(structuredClone(f.source));
    assert.throws(
      () => f.reader.assertSources(f.store, f.team),
      captureSourceReason('capture-source-changed')
    );
    f.reader.expectSource(structuredClone(f.source));
    f.publish(f.source, []);
    assert.throws(
      () => f.reader.assertSources(f.store, f.team),
      captureSourceReason('capture-selection-lost')
    );
    writeFileSync(f.path, bytes);
    f.reader.assertSources(f.store, f.team);
    assert.equal(f.opens(), 0);
  }
);

test(
  'capture source comparison propagates the first canonical exception before later expectations',
  options,
  (t) => {
    const f = captureSourceReaderFixture(t);
    expectCanonicalSource(f);
    const actual = f.store.read.bind(f.store),
      failure = new Error('TEST current canonical failure');
    let capture: object | undefined;
    const wrapper = t.mock.method(f.store, 'read', function <T>(name: string): T | undefined {
      const value = actual<T>(name);
      assert.ok(value && typeof value === 'object');
      const definition: unknown = Reflect.get(value, 'definition');
      assert.ok(definition && typeof definition === 'object');
      const current: unknown = Reflect.get(definition, 'capture');
      assert.ok(current && typeof current === 'object');
      capture = current;
      return value;
    });
    const entries = Object.entries;
    const observer = t.mock.method(Object, 'entries', (value: object) => {
      if (value === capture) throw failure;
      return entries(value);
    });
    try {
      assert.throws(
        () => f.reader.assertSources(f.store, f.team),
        (error) => error === failure
      );
    } finally {
      observer.mock.restore();
      wrapper.mock.restore();
    }
    f.reader.assertSources(f.store, f.team);
    assert.equal(f.opens(), 0);
  }
);

test(
  'capture source comparison eagerly checks every admitted expected source before reading',
  options,
  (t) => {
    const f = captureSourceReaderFixture(t),
      original = structuredClone(f.source);
    const failure = new Error('TEST expected canonical failure'),
      entries = Object.entries;
    let reads = 0;
    const actual = f.store.read.bind(f.store);
    t.mock.method(f.store, 'read', function <T>(name: string, decode?: (text: string) => T):
      | T
      | undefined {
      reads++;
      return actual<T>(name, decode);
    });
    const observer = t.mock.method(Object, 'entries', (value: object) => {
      if (value === original) throw failure;
      return entries(value);
    });
    try {
      assert.throws(
        () => f.reader.beginSources(original),
        (error) => error === failure
      );
      assert.equal(reads, 0);
      f.reader.beginSources(structuredClone(f.source));
      assert.throws(
        () => f.reader.expectSource(original),
        (error) => error === failure
      );
      assert.equal(reads, 0);
    } finally {
      observer.mock.restore();
    }
    f.reader.assertSources(f.store, f.team);
    assert.equal(reads, 1);
    assert.equal(f.opens(), 0);
  }
);


function readColdSourceOriginal(f: ReturnType<typeof memberFixture>, entries: ReturnType<typeof f.observe>[]) {
  return readRuntimeSourceOriginals({ teamId: f.base.teamId, principalId: f.principalId,
    storageRoot: f.root, input: { kind: 'member', operation: 'open', memberId: f.base.memberId,
      expectedGeneration: f.delivery.generation }, readObservations: () => entries,
    readActiveTeam: () => f.team, assertCurrent: f.assertStableOriginal });
}

test('cold source metadata uses its original custody without qualifying profile or Header', options, t => {
  const f = memberFixture(t); historicalMember(f);
  const reference = { sourceId: 'a'.repeat(64), revision: 'b'.repeat(64) };
  const row = attachRuntimeSourceOriginal(f.observe(), () => ({ reference, projectPath: f.root }));
  row.assertProfileIdentity = () => { throw new Error('TEST private material preparation is forbidden'); };
  const result = readColdSourceOriginal(f, [row]);
  assert.deepEqual(result.rows, [{ memberId: f.base.memberId, generation: f.delivery.generation,
    provider: 'claude', source: reference, sourceProjectPath: f.root }]);
  result.rows[0]!.source!.revision = 'c'.repeat(64);
  assert.equal(readColdSourceOriginal(f, [row]).rows[0]!.source!.revision, reference.revision);
  assert.equal(f.opens(), 0);
});

test('cold same-binding aliases require the same exact reference and original project', options, t => {
  const f = memberFixture(t); historicalMember(f);
  const reference = { sourceId: 'a'.repeat(64), revision: 'b'.repeat(64) };
  const first = attachRuntimeSourceOriginal(f.observe(), () => ({ reference, projectPath: f.root }));
  for (const changed of [{ reference: { ...reference, revision: 'c'.repeat(64) }, projectPath: f.root },
    { reference, projectPath: join(f.root, 'TEST-other-source-project') }]) {
    const second = attachRuntimeSourceOriginal(f.observe(), () => changed);
    assert.throws(() => readColdSourceOriginal(f, [first, second]),
      error => error instanceof RuntimeOwnerError && error.code === 'hold');
  }
  assert.equal(f.opens(), 0);
});

test('cold metadata distinguishes owned absence from a missing original reader', options, t => {
  const f = memberFixture(t); historicalMember(f);
  assert.throws(() => readColdSourceOriginal(f, [f.observe()]),
    error => error instanceof RuntimeOwnerError && error.code === 'hold');
  const row = attachRuntimeSourceOriginal(f.observe(), () => ({ reference: undefined, projectPath: null }));
  assert.equal(readColdSourceOriginal(f, [row]).rows[0]!.source, null);
  assert.equal(readColdSourceOriginal(f, [row]).rows[0]!.sourceProjectPath, null);
});

test('physical source replacement during the private read remains refused after restoration', options, t => {
  const f = memberFixture(t); historicalMember(f);
  const original = readFileSync(f.sourcePath);
  const row = attachRuntimeSourceOriginal(f.observe(), () => {
    writeFileSync(f.sourcePath, 'TEST replaced while source metadata was read');
    return { reference: undefined, projectPath: f.root };
  });
  assert.throws(() => readColdSourceOriginal(f, [row]));
  writeFileSync(f.sourcePath, original);
  assert.throws(() => row.readSourceOriginal!(), error => error instanceof RuntimeOwnerError && error.code === 'hold');
  assert.equal(f.opens(), 0);
});
