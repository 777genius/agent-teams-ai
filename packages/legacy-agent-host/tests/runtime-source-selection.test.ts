import assert from 'node:assert/strict';
import crypto, { createHash } from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { acquireProfileWriterLease } from '../dist/adapters/profile/ProfileWriterLease.js';
import {
  FileRuntimeSourceIndex,
  runtimeSourceRecordSchema,
  readStoredProtectedRuntimeSourcePublication,
} from '../dist/adapters/profile/FileRuntimeSourceIndex.js';
import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { createTestRuntimeSourceIndex } from './fixtures/protected-runtime-source-index.ts';
import { freezeFileTimes, rewriteInPlace } from './fixtures/same-tick-rewrite.ts';
import {
  PreparedRuntimeSourceSeed,
  PreparedRuntimeSourceSeeds,
  PreparedRuntimeSourceCandidate,
  assertOriginalRuntimeSourcePredecessor,
} from '../dist/composition/PreparedRuntimeSourceSeed.js';
import { RuntimeSourceIndex } from '../dist/composition/RuntimeSourceIndex.js';
import { ProviderManagementCoordinator } from '../dist/composition/ProviderManagementCoordinator.js';
import {
  PreparedRuntimeTransport,
  runtimeTransportMaterialSchema,
} from '../dist/management/runtimeTransport.js';
import type { RuntimeTransportMaterial } from '../dist/management/runtimeTransport.js';
import type { RuntimeSourceIndexOptions } from '../dist/composition/createRuntimeSourceMethods.js';
import {
  resolveRuntimeSourceRecipe,
  runtimeRecipeRawSelection,
  runtimeRecipeSelection,
} from '../dist/composition/runtimeRecipe.js';
import { selectedLaunchConfiguration } from '../dist/composition/launchConfiguration.js';
import { ManagementFingerprintIdentity } from '../dist/composition/ManagementFingerprintIdentity.js';
import { SkillCoordinator } from '../dist/skills/SkillCoordinator.js';
import { installRuntimeSourceAuthority } from '../dist/composition/readProfile.js';
import { teamHostProfileSchema } from '../dist/composition/teamHostProfile.js';
import { managementDigest } from '../dist/management/identity.js';
import {
  publishRuntimeSourceSchema,
  publishRuntimeSourceRequestSchema,
  runtimeSourceNativeExecutableDigest,
  runtimeSourceSummarySchema,
  runtimeSourceGrantSchema,
  runtimeSourceCandidateSchema,
  protectedRuntimeSourceGrantSchema,
  protectedRuntimeSourceInputSchema,
  protectedRuntimeSourceRecordSchema,
  runtimeSourceIdentitySchema,
  validRuntimeSourceIdentityPair,
  runtimeSourceFamilyAddress,
} from '../dist/composition/runtimeSourceContracts.js';
import * as sourceAuthority from '../dist/composition/runtimeSourceGrantAuthority.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import { providerManagementProfileSchema } from '../dist/management/profile.js';
import { legacyStoredRuntimeSourceCommandSchema } from '../dist/management/commandRecords.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import {
  captureRuntimeSource,
  captureRuntimeSourceMaterial,
  runtimeCaptureSourceSchema,
} from '../dist/composition/runtimeCaptureSource.js';
import { createTeamHost } from '../dist/composition/TeamHost.js';
import { prepareRuntimeCaptureProfiles } from '../dist/composition/createRuntimeTeamLaunch.js';
import type { RuntimeCaptureSource } from '../dist/composition/runtimeCaptureSource.js';
import type { SecretFingerprintKdf } from '../dist/management/secretFingerprint.js';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';
import type {
  RuntimeSourceCandidate,
  RuntimeSourceGrant,
  RuntimeSourcePublication,
  RuntimeSourceSummary,
  RuntimeSourceReference,
  ProtectedRuntimeSourceInput,
} from '../dist/composition/runtimeSourceContracts.js';
import type { TeamRosterConfiguration } from '../dist/team/rosterContracts.js';
import type { StoredRuntimeSourceCommand } from '../dist/management/commandRecords.js';
import type { TestContext } from 'node:test';

test('legacy desktop owner preimage is accepted only when the old profile bytes still match the snapshot digest', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-legacy-owner-preimage-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const snapshots = join(root, 'snapshots');
  mkdirSync(snapshots, { recursive: true });
  const profileBytes = JSON.stringify({ schemaVersion: 1, owner: 'TEST-owner' });
  const profileSha = createHash('sha256').update(profileBytes).digest('hex');
  const snapshotPath = join(snapshots, `profile-${profileSha}.json`);
  const legacyPath = join(root, 'host-profile.json');
  writeFileSync(snapshotPath, profileBytes);
  writeFileSync(legacyPath, profileBytes);
  const owner = {
    ownerId: 'TEST-owner',
    revision: 'TEST-revision',
    storageRoot: root,
    profile: {
      profileId: 'TEST-profile',
      nodeExecutable: join(root, 'node'),
      nodeVersion: 'v24.21.0',
      nodeSha256: 'a'.repeat(64),
      hostEntry: join(root, 'host.js'),
      hostEntrySha256: 'b'.repeat(64),
      expectedBuildId: 'TEST-build',
      cwd: root,
      env: {
        LEGACY_AGENT_HOST_PROFILE_PATH: snapshotPath,
        LEGACY_AGENT_HOST_PROFILE_SHA256: profileSha,
      },
      startupTimeoutMs: 60_000,
      requestTimeoutMs: 180_000,
      writeTimeoutMs: 5_000,
      shutdownTimeoutMs: 10_000,
    },
  } as Parameters<typeof sourceAuthority.historicalDesktopOwnerPreimage>[0];
  assert.equal(
    sourceAuthority.historicalDesktopOwnerPreimage(owner)?.profile.env.LEGACY_AGENT_HOST_PROFILE_PATH,
    legacyPath
  );
  writeFileSync(legacyPath, profileBytes + 'changed');
  assert.equal(sourceAuthority.historicalDesktopOwnerPreimage(owner), undefined);
});

function fixture(provider: 'claude' | 'codex' = 'claude') {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-runtime-source-')));
  mkdirSync(join(root, '.claude'), { mode: 0o700 });
  const bytes = '#!/bin/sh\nprintf TEST-source-fixture\n';
  const executable = (name: string) => {
    const path = join(root, name);
    writeFileSync(path, bytes, { mode: 0o700 });
    return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
  };
  const original = executable('TEST-original'),
    replacement = executable('TEST-replacement');
  const environment = {
    HOME: root,
    PATH: '/usr/bin',
    TEST_AUTH_VALUE: 'TEST-do-not-persist-secret',
    ...(provider === 'codex' ? { CODEX_HOME: root } : {}),
  };
  const scope = {
    projectId: 'TEST-host-project',
    workspaceId: 'TEST-host-workspace',
    teamId: 'TEST-team',
    runId: 'TEST-run',
    memberId: 'TEST-human',
    generation: '0',
  };
  const profile: TeamHostProfile = {
    schemaVersion: 1,
    principalId: 'TEST-human',
    owner: {
      ownerId: 'TEST-owner',
      revision: 'TEST-owner-v1',
      storageRoot: root,
      profileId: 'TEST-bootstrap',
      protocolVersion: 1,
      buildId: 'TEST-build',
      nodeSha256: 'a'.repeat(64),
      hostEntrySha256: 'b'.repeat(64),
    },
    management: [
      providerManagementProfileSchema.parse({
        provider,
        ...(provider === 'claude' ? { sdkRevision: '0.3.305' as const } : {}),
        profileId: 'TEST-management',
        configRevision: 'TEST-config',
        ...(provider === 'claude' ? { configNamespace: 'native-default' as const } : {}),
        accountBinding: 'TEST-account',
        cwd: root,
        environment,
        executable: original,
        timeoutMs: 1000,
        ...(provider === 'codex' ? { protocolRevision: '0.162.0' as const } : {}),
      }),
    ],
    runtime: {
      members: [
        runtimeMemberProfileSchema.parse({
          provider,
          teamId: 'TEST-team',
          memberId: 'lead',
          principalId: 'TEST-agent',
          sessionId: 'TEST-session',
          generation: 0,
          configRevision: 'TEST-runtime-config',
          model: 'TEST-model',
          accountBinding: 'TEST-account',
          cwd: root,
          environment,
          executable: original,
          ...(provider === 'claude'
            ? { nativeTools: ['Read'], autoAllowedTools: ['Read'] }
            : {
                protocolRevision: '0.162.0' as const,
                nativeOptions: { approvalPolicy: 'never' as const, sandbox: 'read-only' as const },
              }),
          limits: {
            queuedInputs: 8,
            inputBytes: 4096,
            outputBytes: 8192,
            outputEvents: 128,
            pendingInteractions: 8,
            timeoutMs: 1000,
          },
        }),
      ],
    },
    teams: [
      {
        binding: { backendId: 'TEST-owner', teamId: 'TEST-team', teamName: 'test-source-team' },
        scope,
        members: [{ memberId: 'lead', name: 'captain', role: 'lead' }],
        grants: [],
      },
    ],
  };
  const grant: RuntimeSourceGrant = {
    targetId: 'c'.repeat(64),
    ownerId: profile.owner.ownerId,
    ownerRevision: profile.owner.revision,
    contextId: 'TEST-desktop-context',
    projectPath: root,
    runtimeId: provider,
    profileId: 'TEST-management',
    configRevision: 'TEST-config',
    teamScopes: [
      { teamId: scope.teamId, projectId: scope.projectId, workspaceId: scope.workspaceId },
    ],
  };
  const roster: TeamRosterConfiguration = {
    revision: 'd'.repeat(64),
    savedSettings: { cwd: root },
    removedMembers: [],
    members: [{ memberId: 'lead', name: 'captain', role: 'lead', settings: {} }],
  };
  const candidate: RuntimeSourceCandidate = { sourceKind: 'app-managed', executable: replacement };
  return {
    root,
    profile,
    grant,
    candidate,
    original,
    replacement,
    roster,
    team: { definition: profile.teams[0]! },
  };
}

function leased(t: TestContext, provider: 'claude' | 'codex' = 'claude',
  admission: Pick<RuntimeSourceIndexOptions, 'assertRuntimeTransport'> = {}) {
  const f = fixture(provider);
  let lease = acquireProfileWriterLease(f.root);
  let nativeChecks = 0;
  let identity: ManagementFingerprintIdentity;
  t.after(() => {
    lease.release();
    rmSync(f.root, { recursive: true, force: true });
  });
  const open = () => {
    const captured = lease;
    const selectedIdentity = new ManagementFingerprintIdentity(
      f.root,
      { ownerId: f.profile.owner.ownerId, profileId: f.profile.owner.profileId },
      () => captured.assertCurrent(),
      new FileManagementCommandStore(f.root),
      () => selected.assertFingerprintIdentityCreationEligible()
    );
    identity = selectedIdentity;
    const selected: RuntimeSourceIndex = createTestRuntimeSourceIndex(
      f.profile,
      () => captured.assertCurrent(),
      {
        captureFingerprintIdentity: () => selectedIdentity.capture(),
        captureOriginalFingerprintIdentity: (saved) => selectedIdentity.captureOriginal(saved),
        ...admission,
        ...(provider === 'codex'
          ? {
              createNativeCheck: (_seed, candidate, current) => {
                const version = candidate.nativeCli?.version;
                assert.ok(version);
                return {
                  run: async () => {
                    assert.ok(current());
                    nativeChecks++;
                    return { nativeVersion: version };
                  },
                  close: async () => true,
                };
              },
            }
          : {}),
      }
    );
    return selected;
  };
  let index: RuntimeSourceIndex | undefined;
  const currentIndex = () => (index ??= open());
  return {
    ...f,
    get index() {
      return currentIndex();
    },
    captureFingerprintIdentity(descriptor?: Readonly<SecretFingerprintKdf>) {
      currentIndex();
      return descriptor ? identity.observeExistingHeader(descriptor) : identity.capture();
    },
    captureCurrent() {
      currentIndex();
      const captured = lease;
      return () => captured.assertCurrent();
    },
    get nativeChecks() {
      return nativeChecks;
    },
    async restart() {
      lease.release();
      lease = acquireProfileWriterLease(f.root);
      index = open();
      await index.initialize();
    },
  };
}

async function published(t: TestContext) {
  const f = leased(t),
    commandId = 'TEST-publication-decode';
  await f.index.publish(
    {
      grant: f.grant,
      commandId,
      expectedRevision: (await f.index.current({ grant: f.grant })).revision,
      candidate: f.candidate,
    },
    () => {}
  );
  const store = new FileManagementCommandStore(f.root),
    saved = store.read(commandId);
  assert(saved?.kind === 'runtime.source' && saved.publicationJson);
  await f.restart();
  return {
    ...f,
    get index() {
      return f.index;
    },
    store,
    saved,
  };
}

function capturePath(f: ReturnType<typeof leased>, commandId: string): string {
  return join(f.root, 'TEST-runtime-capture-' + runtimeDigest(commandId) + '.json');
}

async function captureFixtureSource(
  f: ReturnType<typeof leased>,
  commandId: string,
  rosterCommandId: string,
  roster: TeamRosterConfiguration,
  context: { deferMcp: true; sources?: RuntimeSourceIndex }
): Promise<RuntimeCaptureSource> {
  const assertOwner = f.captureCurrent(),
    originalProfile = structuredClone(f.profile);
  const current = () => {
    assertOwner();
    assert.deepEqual(f.profile, originalProfile);
  };
  const material = captureRuntimeSourceMaterial(
    f.profile,
    f.team,
    commandId,
    rosterCommandId,
    roster,
    { deferMcp: true, sourceReferences: [] }
  );
  const prepared = await prepareRuntimeCaptureProfiles({
    profile: f.profile,
    team: f.team,
    source: material.source,
    mode: 'model-preflight',
    ...(context.sources ? { sources: context.sources } : {}),
    captureFingerprintIdentity: f.captureFingerprintIdentity,
    assertStableOriginal: current,
    assertPreparationCurrent: current,
  });
  current();
  writeFileSync(capturePath(f, commandId), JSON.stringify(prepared.source), { mode: 0o600 });
  return prepared.source;
}

async function compileFixtureSource(f: ReturnType<typeof leased>, source: RuntimeCaptureSource) {
  const assertOwner = f.captureCurrent(),
    originalProfile = structuredClone(f.profile);
  const path = capturePath(f, source.commandId),
    bytes = readFileSync(path, 'utf8');
  const readOriginal = () =>
    runtimeCaptureSourceSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  assert.deepEqual(readOriginal(), source);
  const current = () => {
    assertOwner();
    assert.deepEqual(f.profile, originalProfile);
    assert.equal(readFileSync(path, 'utf8'), bytes);
  };
  return prepareRuntimeCaptureProfiles({
    profile: f.profile,
    team: f.team,
    source,
    mode: 'model-preflight',
    sources: f.index,
    readOriginal,
    captureFingerprintIdentity: f.captureFingerprintIdentity,
    assertStableOriginal: current,
    assertPreparationCurrent: current,
  });
}

test('source preparation joins equivalent canonical requests without poisoning the original on conflict', async (t) => {
  const f = leased(t, 'codex');
  const initial = await f.index.current({ grant: f.grant });
  await f.restart();
  const entered = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  const create = PreparedRuntimeSourceSeed.create;
  t.mock.method(PreparedRuntimeSourceSeed, 'create', async (...args: Parameters<typeof create>) => {
    entered.resolve();
    await release.promise;
    return create(...args);
  });
  const candidate = {
    ...f.candidate,
    nativeCli: { executable: f.candidate.executable, version: '0.162.0' },
  };
  const input = {
    grant: f.grant,
    commandId: 'TEST-shared-source-preparation',
    expectedRevision: initial.revision,
    candidate,
  };
  let admissions = 0;
  const first = f.index.publish(input, () => {
    admissions++;
  });
  const firstObserved = first.then(
    (value) => ({ value }),
    (error) => ({ error })
  );
  let duplicate: Promise<RuntimeSourcePublication> | undefined;
  let conflicting: Promise<RuntimeSourcePublication> | undefined;
  try {
    await Promise.race([
      entered.promise,
      first.then(() => assert.fail('preparation barrier was bypassed')),
    ]);
    const equivalent = structuredClone(f.grant);
    equivalent.teamScopes.push({ ...equivalent.teamScopes[0]! });
    const { candidate: _candidate, ...request } = input;
    duplicate = f.index.publish(
      {
        ...request,
        grant: equivalent,
        nativeSelection: { sourceKind: candidate.sourceKind, nativeCli: candidate.nativeCli },
      },
      () => assert.fail('duplicate cannot admit twice')
    );
    conflicting = f.index.publish({ ...input, expectedRevision: '0'.repeat(64) }, () =>
      assert.fail('conflicting request cannot admit')
    );
    void duplicate.catch(() => {});
    void conflicting.catch(() => {});
  } finally {
    release.resolve();
  }
  const original = await first;
  await firstObserved;
  assert.equal(original.phase, 'published');
  assert.deepEqual(await duplicate, original);
  await assert.rejects(conflicting!, { code: 'conflict' });
  assert.equal(admissions, 1);
  assert.equal(f.nativeChecks, 1);
  await f.index.close();
});

function observePublicationDecodes(t: TestContext) {
  let count = 0;
  const parse = publishRuntimeSourceSchema.parse.bind(publishRuntimeSourceSchema);
  t.mock.method(publishRuntimeSourceSchema, 'parse', (...args: Parameters<typeof parse>) => {
    count++;
    return parse(...args);
  });
  return () => count;
}

function observePublicationCopies(t: TestContext, commandId: string) {
  let count = 0;
  const copy = globalThis.structuredClone;
  t.mock.method(globalThis, 'structuredClone', function <
    T,
  >(value: T, options?: Parameters<typeof copy>[1]): T {
    if (
      value !== null &&
      typeof value === 'object' &&
      Object.hasOwn(value, 'expectedRevision') &&
      Object.hasOwn(value, 'grant') &&
      Object.hasOwn(value, 'candidate') &&
      Object.getOwnPropertyDescriptor(value, 'commandId')?.value === commandId
    )
      count++;
    return copy(value, options);
  });
  return () => count;
}

test('warm source history reuses only publication decoding while every original store read remains fresh', async (t) => {
  const f = await published(t);
  f.store.write({ ...f.saved, publicationJson: f.saved.publicationJson + ' ' });
  const decodes = observePublicationDecodes(t),
    copies = observePublicationCopies(t, f.saved.commandId),
    reads: string[] = [];
  const readIndex = FileRuntimeSourceIndex.prototype.read,
    readCommand = FileManagementCommandStore.prototype.read;
  // Both inspections read and validate in full, as for any unprovable file state, however long
  // ago the receipt was written; the unchanged-state shortcuts have their own tests.
  t.mock.method(FileManagementCommandStore.prototype, 'stateSignature', () => undefined);
  t.mock.method(FileManagementCommandStore.prototype, 'receiptSignature', () => undefined);
  t.mock.method(FileRuntimeSourceIndex.prototype, 'read', function (this: FileRuntimeSourceIndex) {
    reads.push('index');
    return readIndex.call(this);
  });
  t.mock.method(
    FileManagementCommandStore.prototype,
    'read',
    function (this: FileManagementCommandStore, id: string) {
      reads.push(id);
      return readCommand.call(this, id);
    }
  );
  const first = await f.index.current({ grant: f.grant }),
    originalReads = [...reads];
  assert.ok(originalReads.filter((value) => value === 'index').length >= 2);
  assert.ok(originalReads.filter((value) => value === f.saved.commandId).length >= 3);
  reads.length = 0;
  assert.deepEqual(await f.index.current({ grant: f.grant }), first);
  assert.deepEqual(reads, originalReads, 'the exact original index/receipt read order remains');
  // Each current() also performs its independent public configuration projection.
  // Its copied result is separate from the history validator's private decode.
  const configurationCopies = copies(),
    totalDecodes = decodes();
  assert.equal(
    configurationCopies,
    2,
    'both configuration observations retain independent public copies'
  );
  assert.equal(
    totalDecodes - configurationCopies,
    1,
    'history parses identical publication bytes once across both full inspections'
  );
  sourceAuthority.readStoredRuntimeSourcePublication(f.saved);
  sourceAuthority.readStoredRuntimeSourcePublication(f.saved);
  assert.equal(decodes(), totalDecodes + 2, 'independent callers retain their uncached decoder');
  assert.equal(
    copies(),
    configurationCopies + 2,
    'each independent public read still returns its own publication copy'
  );
});

test('the production history signature reads a receipt rewritten inside one tick again', async (t) => {
  const f = await published(t);
  const path = join(f.root, 'management-commands', managementDigest(f.saved.commandId) + '.json');
  const ctimeMs = Number(lstatSync(path, { bigint: true }).ctimeNs / 1_000_000n);
  // Keep the receipt inside the racy window, where only its decoded bytes can prove it unchanged.
  t.mock.method(Date, 'now', () => ctimeMs + 10);
  const list = FileManagementCommandStore.prototype.list;
  let lists = 0;
  t.mock.method(FileManagementCommandStore.prototype, 'list', function (this: FileManagementCommandStore) {
    lists++;
    return list.call(this);
  });
  const first = await f.index.current({ grant: f.grant });
  lists = 0;
  assert.deepEqual(await f.index.current({ grant: f.grant }), first);
  const unchanged = lists;
  // Other bytes of the same receipt in the same inode, size and timestamps: every consumer accepts
  // them, so only the content proof inside the signatures can see that the file changed.
  const restore = freezeFileTimes(path);
  t.after(restore);
  const bytes = readFileSync(path, 'utf8');
  assert.ok(bytes.startsWith('{\n  "'));
  rewriteInPlace(path, '{ \n "' + bytes.slice('{\n  "'.length));
  lists = 0;
  assert.deepEqual(await f.index.current({ grant: f.grant }), first);
  assert.ok(lists > unchanged, `a same-tick rewrite is read again (${lists} > ${unchanged})`);
});

test('publication decode never lends its first or later nested result to the caller', async (t) => {
  const { saved } = await published(t),
    read = sourceAuthority.createStoredRuntimeSourcePublicationReader();
  const expected = sourceAuthority.readStoredRuntimeSourcePublication(saved),
    decodes = observePublicationDecodes(t);
  const copies = observePublicationCopies(t, saved.commandId);
  const first = read(saved);
  first.grant.teamScopes[0]!.teamId = 'TEST-foreign';
  first.candidate.executable.path = '/TEST-replaced';
  first.grant.teamScopes.push({
    teamId: 'TEST-injected',
    projectId: 'TEST-injected',
    workspaceId: 'TEST-injected',
  });
  const second = read(saved);
  assert.deepEqual(second, expected);
  second.grant.teamScopes[0]!.workspaceId = 'TEST-later-mutation';
  second.candidate.executable.sha256 = '0'.repeat(64);
  assert.deepEqual(read(saved), expected);
  assert.equal(decodes(), 1);
  assert.equal(copies(), 3, 'warm public reads still isolate every nested result');
  assert.deepEqual(sourceAuthority.createStoredRuntimeSourcePublicationReader()(saved), expected);
  assert.equal(decodes(), 2, 'a separate index owns an independent decode');
  assert.equal(copies(), 4, 'an independent reader also returns its own copy');
});

test('same publication text never caches receipt identity or a prior rejection', async (t) => {
  const { saved } = await published(t),
    read = sourceAuthority.createStoredRuntimeSourcePublicationReader();
  const expected = sourceAuthority.readStoredRuntimeSourcePublication(saved);
  const changes: Partial<StoredRuntimeSourceCommand>[] = [
    { commandId: 'TEST-other-command' },
    { expectedRevision: '0'.repeat(64) },
    { fingerprint: '0'.repeat(64) },
    { sourceId: '0'.repeat(64) },
    { resourceId: '0'.repeat(64) },
    { profileId: 'TEST-other-profile' },
    { configRevision: 'TEST-other-revision' },
    { providerId: 'opencode' },
    { revision: '0'.repeat(64) },
  ];
  const decodes = observePublicationDecodes(t);
  for (const change of changes) {
    assert.deepEqual(read(saved), expected);
    const before = decodes();
    assert.throws(() => read({ ...saved, ...change }), { code: 'held' });
    assert.equal(decodes(), before, 'same text still compares the newly observed receipt');
    assert.deepEqual(read(saved), expected);
    assert.equal(decodes(), before + 1, 'a failed receipt cannot retain the previous decode');
  }
});

test('validation-only publication checks preserve wrapper reads and refuse changed receipts or nested JSON', async (t) => {
  const { saved } = await published(t),
    input = sourceAuthority.readStoredRuntimeSourcePublication(saved);
  const observe = (read: (saved: StoredRuntimeSourceCommand) => unknown) => {
    const trace: PropertyKey[] = [];
    const value = read(
      new Proxy(saved, {
        get(target, key, receiver) {
          trace.push(key);
          return Reflect.get(target, key, receiver);
        },
      })
    );
    return { trace, value };
  };
  const copied = observe(sourceAuthority.createStoredRuntimeSourcePublicationReader());
  const checked = observe(sourceAuthority.createStoredRuntimeSourcePublicationValidator());
  assert.deepEqual(
    checked.trace,
    copied.trace,
    'validation preserves every original receipt access'
  );
  assert.deepEqual(copied.value, input);
  assert.equal(checked.value, undefined, 'no decoded object is lent to the validator caller');

  const validate = sourceAuthority.createStoredRuntimeSourcePublicationValidator();
  const decodes = observePublicationDecodes(t);
  const changes: Partial<StoredRuntimeSourceCommand>[] = [
    { commandId: 'TEST-other-command' },
    { expectedRevision: '0'.repeat(64) },
    { fingerprint: '0'.repeat(64) },
    { sourceId: '0'.repeat(64) },
    { resourceId: '0'.repeat(64) },
    { profileId: 'TEST-other-profile' },
    { configRevision: 'TEST-other-revision' },
    { providerId: 'opencode' },
    { revision: '0'.repeat(64) },
  ];
  for (const change of changes) {
    assert.equal(validate(saved), undefined);
    const before = decodes();
    assert.throws(() => validate({ ...saved, ...change }), { code: 'held' });
    assert.equal(decodes(), before, 'same text still compares the freshly observed receipt');
    assert.equal(validate(saved), undefined);
    assert.equal(decodes(), before + 1, 'a failed receipt clears the validator decode');
  }
  for (const publicationJson of [
    '{',
    '',
    JSON.stringify({ ...input, unknown: true }),
    JSON.stringify({ ...input, grant: { ...input.grant, unknown: true } }),
    JSON.stringify({ ...input, candidate: { ...input.candidate, unknown: true } }),
    JSON.stringify({
      ...input,
      candidate: {
        ...input.candidate,
        executable: { ...input.candidate.executable, unknown: true },
      },
    }),
  ]) {
    assert.equal(validate(saved), undefined);
    assert.throws(() => validate({ ...saved, publicationJson }), { code: 'held' });
    const afterFailure = decodes();
    assert.equal(validate(saved), undefined);
    assert.equal(
      decodes(),
      afterFailure + 1,
      'malformed or unknown nested JSON clears the validator decode'
    );
  }
});

test('changed or malformed publication bytes cannot reuse an earlier decode', async (t) => {
  const { saved } = await published(t),
    read = sourceAuthority.createStoredRuntimeSourcePublicationReader();
  const input = sourceAuthority.readStoredRuntimeSourcePublication(saved),
    decodes = observePublicationDecodes(t);
  for (const publicationJson of [
    '{',
    JSON.stringify({ ...input, unknown: true }),
    JSON.stringify({ ...input, commandId: 'TEST-other-command' }),
    '',
  ]) {
    assert.deepEqual(read(saved), input);
    assert.throws(() => read({ ...saved, publicationJson }), { code: 'held' });
    const afterFailure = decodes();
    assert.deepEqual(read(saved), input);
    assert.equal(decodes(), afterFailure + 1);
  }
  assert.deepEqual(read({ ...saved, publicationJson: saved.publicationJson + '\n' }), input);
  const afterChangedText = decodes();
  assert.deepEqual(read(saved), input);
  assert.equal(
    decodes(),
    afterChangedText,
    'two distinct valid full strings can each retain a decode'
  );
});

test('publication decode retains at most two values within one original UTF-8 publication budget', async (t) => {
  const { saved } = await published(t),
    original = sourceAuthority.readStoredRuntimeSourcePublication(saved);
  const receipt = (commandId: string, characters = 0): StoredRuntimeSourceCommand => {
    const input = { ...original, commandId, grant: { ...original.grant, ownerId: 'TEST-\u03c0' } };
    return {
      ...saved,
      commandId,
      publicationJson: JSON.stringify(input).padEnd(characters),
      fingerprint: runtimeDigest(input),
      revision: runtimeDigest({
        previousRevision: input.expectedRevision,
        commandId,
        grant: input.grant,
        candidate: input.candidate,
        ...(input.intent ? { intent: input.intent } : {}),
      }),
    };
  };
  const read = sourceAuthority.createStoredRuntimeSourcePublicationReader(),
    decodes = observePublicationDecodes(t);
  const a = receipt('TEST-A'),
    b = receipt('TEST-B'),
    c = receipt('TEST-C');
  read(a);
  read(b);
  read(a);
  assert.equal(decodes(), 2);
  read(c);
  read(a);
  assert.equal(decodes(), 3);
  read(b);
  assert.equal(decodes(), 4, 'the least recently used third value was evicted');
  const bounded = sourceAuthority.createStoredRuntimeSourcePublicationReader();
  const largeA = receipt('TEST-large-A', 1024 * 1024),
    largeB = receipt('TEST-large-B', 1024 * 1024);
  assert.equal(largeA.publicationJson!.length + largeB.publicationJson!.length, 2 * 1024 * 1024);
  assert.ok(
    Buffer.byteLength(largeA.publicationJson!) + Buffer.byteLength(largeB.publicationJson!) >
      2 * 1024 * 1024
  );
  const beforeLarge = decodes();
  bounded(largeA);
  bounded(largeB);
  bounded(largeA);
  assert.equal(
    decodes(),
    beforeLarge + 3,
    'the aggregate bound counts UTF-8 bytes, not just code units'
  );
  const oversized = receipt('TEST-uncached', 2 * 1024 * 1024 + 1),
    beforeOversized = decodes();
  bounded(oversized);
  bounded(oversized);
  assert.equal(decodes(), beforeOversized + 2, 'an over-budget direct input is never retained');
});

test('a lost retained source withholds observation and refuses prepare without an earlier guard projection', async (t) => {
  const f = leased(t),
    commandId = 'TEST-lost-retained-source';
  const publication = await f.index.publish(
    {
      grant: f.grant,
      commandId,
      expectedRevision: (await f.index.current({ grant: f.grant })).revision,
      candidate: f.candidate,
    },
    () => {}
  );
  assert.equal(publication.phase, 'published');
  const captured = await captureFixtureSource(f, 'TEST-lost-source-capture', 'TEST-roster', f.roster, {
    deferMcp: true,
    sources: f.index,
  });
  const reference = captured.recipeSources?.[0];
  assert.ok(reference);
  const teamId = f.team.definition.binding.teamId,
    scope = f.team.definition.scope;
  const providerId = runtimeRecipeSelection(f.profile.runtime, teamId, reference.memberId, undefined, true)
    .providerId;
  // The same source selection and projection a captured observation makes for its configuration.
  const observe = () => {
    const raw = runtimeRecipeRawSelection(f.profile.runtime, teamId, reference.memberId, providerId, true);
    const selected = f.index.captureRecipeSelection({
      slot: raw.slot,
      scope: { teamId, projectId: scope.projectId, workspaceId: scope.workspaceId },
      projectPath: captured.savedSettings.cwd,
      selection: {
        kind: 'reference',
        reference: { sourceId: reference.sourceId, revision: reference.revision },
      },
    });
    return f.index.projectRecipeConfiguration(selected, (recipe) => selectedLaunchConfiguration(recipe));
  };
  assert.ok(observe(), 'the healthy retained source projects its configuration');
  assert.deepEqual((await compileFixtureSource(f, captured)).profiles[0]!.executable, f.replacement);
  // A restarted owner has no earlier projection, memo or latch from any retained launch guard.
  await f.restart();
  const path = join(f.root, 'management-commands', runtimeDigest(commandId) + '.json');
  const bytes = readFileSync(path);
  rmSync(path);
  assert.throws(observe, 'a lost source withholds the observed configuration');
  await assert.rejects(compileFixtureSource(f, captured), { code: 'held' }, 'a lost source refuses prepare');
  writeFileSync(path, bytes, { mode: 0o600 });
});

test('warm source history still refuses changed physical receipts, missing history and revoked current authority', async (t) => {
  const f = await published(t),
    original = await f.index.current({ grant: f.grant });
  const changes: Partial<StoredRuntimeSourceCommand>[] = [
    { fingerprint: '0'.repeat(64) },
    { selectionDigest: '0'.repeat(64) },
    { revision: '0'.repeat(64) },
    { sourceId: '0'.repeat(64) },
    { profileId: 'TEST-foreign' },
    { configRevision: 'TEST-foreign' },
    { phase: 'held', resourceHeld: false },
    { phase: 'held', resourceHeld: true },
    { publicationJson: '{' },
  ];
  for (const change of changes) {
    assert.deepEqual(await f.index.current({ grant: f.grant }), original);
    f.store.write({ ...f.saved, ...change });
    await assert.rejects(async () => await f.index.current({ grant: f.grant }), { code: 'held' });
    f.store.write(f.saved);
    const lost = f.index;
    await f.restart();
    await assert.rejects(lost.current({ grant: f.grant }));
  }
  const path = join(f.root, 'management-commands', runtimeDigest(f.saved.commandId) + '.json');
  const bytes = readFileSync(path);
  rmSync(path);
  await assert.rejects(async () => await f.index.current({ grant: f.grant }), { code: 'held' });
  writeFileSync(path, bytes, { mode: 0o600 });
  const lost = f.index;
  await f.restart();
  await assert.rejects(lost.current({ grant: f.grant }));
  assert.deepEqual(await f.index.current({ grant: f.grant }), original);
  const ownerRevision = f.profile.owner.revision;
  f.profile.owner.revision = 'TEST-revoked-owner';
  await assert.rejects(async () => await f.index.current({ grant: f.grant }), { code: 'conflict' });
  f.profile.owner.revision = ownerRevision;
  const teams = f.profile.teams;
  f.profile.teams = [];
  await assert.rejects(async () => await f.index.current({ grant: f.grant }), { code: 'conflict' });
  f.profile.teams = teams;
  const management = f.profile.management;
  f.profile.management = [];
  await assert.rejects(async () => await f.index.current({ grant: f.grant }), { code: 'conflict' });
  f.profile.management = management;
  assert.deepEqual(await f.index.current({ grant: f.grant }), original);
  const stale = f.index;
  await f.restart();
  await assert.rejects(async () => await stale.current({ grant: f.grant }));
});

test('Codex source publication refuses an unqualified version before admission without changing its original selection', async (t) => {
  const f = leased(t, 'codex');
  const original = await f.index.current({ grant: f.grant });
  for (const version of [
    '0.170.0',
    ...(process.platform === 'darwin' && process.arch === 'arm64' ? [] : ['0.169.0']),
  ]) {
    await assert.rejects(
      f.index.publish(
        {
          grant: f.grant,
          commandId: 'TEST-codex-future-' + version,
          expectedRevision: original.revision,
          nativeSelection: {
            sourceKind: 'app-managed',
            nativeCli: { executable: f.replacement, version },
          },
        },
        () => assert.fail('unqualified version cannot be admitted')
      ),
      { reason: 'unqualified-version' }
    );
    assert.deepEqual(await f.index.current({ grant: f.grant }), original);
  }
});

test('publication pins new captures while seed and retained captures replay unchanged after a cold restart', async (t) => {
  const f = leased(t),
    firstScope = f.grant.teamScopes[0]!;
  const otherScope = { ...firstScope, teamId: 'TEST-second-team' };
  f.profile.teams.push({
    ...f.profile.teams[0]!,
    binding: {
      ...f.profile.teams[0]!.binding,
      teamId: otherScope.teamId,
      teamName: 'second-source-team',
    },
    scope: { ...f.profile.teams[0]!.scope, teamId: otherScope.teamId },
  });
  f.grant.teamScopes = [firstScope, otherScope, firstScope];
  const equivalent = { ...f.grant, teamScopes: [otherScope, firstScope] };
  const initial = await f.index.current({ grant: f.grant });
  await f.index.initialize();
  assert.equal(initial.nativeExecutableDigest, undefined, 'the identity projection is Codex-only');
  const seed = await captureFixtureSource(f, 'TEST-seed', 'TEST-roster', f.roster, {
    deferMcp: true,
  });
  const seedJson = JSON.stringify(seed);
  assert.equal(seed.recipeSources, undefined);
  const input = {
    grant: f.grant,
    commandId: 'TEST-publish-1',
    expectedRevision: initial.revision,
    candidate: f.candidate,
  };
  const first = await f.index.publish(input, () => {});
  assert.equal(first.phase, 'published');
  const originalBytes = readFileSync(join(f.root, 'runtime-sources', 'index.json'), 'utf8');
  const originalReceipt = JSON.stringify(
    new FileManagementCommandStore(f.root).read(input.commandId)
  );
  assert.deepEqual(await f.index.current({ grant: equivalent }), first.selection);
  assert.deepEqual(await f.index.lookup({ grant: equivalent, commandId: input.commandId }), first);
  await assert.rejects(
    async () => await f.index.current({ grant: { ...equivalent, teamScopes: [firstScope] } }),
    { code: 'conflict' },
    'removing a real scope is not alias deduplication'
  );
  assert.deepEqual(
    await f.index.publish({ ...input, grant: equivalent }, () =>
      assert.fail('replay must not re-admit')
    ),
    first
  );
  assert.equal(readFileSync(join(f.root, 'runtime-sources', 'index.json'), 'utf8'), originalBytes);
  assert.equal(
    JSON.stringify(new FileManagementCommandStore(f.root).read(input.commandId)),
    originalReceipt
  );
  const selected = await captureFixtureSource(f, 'TEST-new', 'TEST-roster', f.roster, {
    deferMcp: true,
    sources: f.index,
  });
  assert.equal(selected.recipeSources?.[0]?.revision, first.selection?.revision);
  assert.throws(
    () =>
      f.index.resolveRecipe(
        selected.recipeSources![0]!,
        { ...f.team.definition.scope, teamId: 'TEST-foreign-team' },
        f.root,
        f.profile.runtime!.members[0]!
      ),
    { code: 'held' }
  );
  const next = await f.index.publish(
    {
      grant: equivalent,
      commandId: 'TEST-publish-2',
      expectedRevision: first.selection!.revision,
      candidate: { ...f.candidate, executable: f.original, sourceKind: 'override' },
    },
    () => {}
  );
  await assert.rejects(
    f.index.publish({ ...input, commandId: 'TEST-stale' }, () => {}),
    { code: 'conflict' }
  );
  assert.deepEqual(await f.index.lookup({ grant: f.grant, commandId: input.commandId }), first);
  await f.restart();
  assert.equal((await f.index.current({ grant: equivalent })).revision, next.selection!.revision);
  const retainedIndex = JSON.parse(
    readFileSync(join(f.root, 'runtime-sources', 'index.json'), 'utf8')
  );
  assert.deepEqual(
    retainedIndex.records.map((row: { grant: RuntimeSourceGrant }) => row.grant),
    [f.grant, f.grant]
  );
  assert.deepEqual(
    (await compileFixtureSource(f, selected)).profiles[0]!.executable,
    f.replacement
  );
  assert.deepEqual((await compileFixtureSource(f, seed)).profiles[0]!.executable, f.original);
  assert.equal(JSON.stringify(seed), seedJson);
  assert.equal((await f.index.retained({ grant: equivalent })).length, 3);
  assert.equal(
    f.index.retainedManagementProfiles()[0]!.environment.TEST_AUTH_VALUE,
    'TEST-do-not-persist-secret'
  );
  assert.equal(
    readFileSync(join(f.root, 'runtime-sources', 'index.json'), 'utf8').includes(
      'TEST-do-not-persist-secret'
    ),
    false
  );
  rmSync(join(f.root, 'runtime-sources', 'index.json'));
  await assert.rejects(async () => await f.index.current({ grant: f.grant }), { code: 'held' });
  await assert.rejects(
    async () => await f.restart(),
    { code: 'held' },
    'missing published index cannot fall back to the seed after restart'
  );

  const codex = leased(t, 'codex'),
    profileBytes = JSON.stringify(codex.profile);
  const captured = await codex.index.current({ grant: codex.grant });
  assert.equal(
    captured.cliVersion,
    undefined,
    'an initial protocol label is not a measured CLI version'
  );
  assert.equal(
    captured.nativeExecutableDigest,
    runtimeSourceNativeExecutableDigest(codex.original)
  );
  assert.equal(
    runtimeSourceNativeExecutableDigest({
      sha256: codex.original.sha256,
      path: codex.original.path,
    }),
    captured.nativeExecutableDigest,
    'the executable digest has one canonical property order'
  );
  assert.notEqual(
    runtimeSourceNativeExecutableDigest({ ...codex.original, sha256: 'f'.repeat(64) }),
    captured.nativeExecutableDigest,
    'the same pathname with different bytes is a different executable'
  );
  assert.throws(() =>
    runtimeSourceNativeExecutableDigest({ path: 'relative', sha256: codex.original.sha256 })
  );
  assert.equal(
    runtimeSourceSummarySchema.safeParse({ ...captured, nativeExecutableDigest: 'invalid' })
      .success,
    false
  );
  const seedCapture = await captureFixtureSource(
    codex,
    'TEST-codex-seed',
    'TEST-roster',
    codex.roster,
    { deferMcp: true }
  );
  const seedCaptureBytes = JSON.stringify(seedCapture);
  const original = await codex.index.publish(
    {
      grant: codex.grant,
      commandId: 'TEST-codex-A',
      expectedRevision: captured.revision,
      candidate: {
        sourceKind: 'captured',
        executable: codex.original,
        nativeCli: { executable: codex.original, version: '0.162.0' },
      },
    },
    () => {}
  );
  assert.equal(original.phase, 'published');
  const oldCapture = await captureFixtureSource(
    codex,
    'TEST-codex-retained',
    'TEST-roster',
    codex.roster,
    { deferMcp: true, sources: codex.index }
  );
  const oldCaptureBytes = JSON.stringify(oldCapture);
  const store = new FileManagementCommandStore(codex.root);
  const receiptBytes = JSON.stringify(store.read(original.commandId));
  const recordBytes = JSON.stringify(
    JSON.parse(readFileSync(join(codex.root, 'runtime-sources', 'index.json'), 'utf8')).records[0]
  );
  const version = process.platform === 'darwin' && process.arch === 'arm64' ? '0.169.0' : '0.162.0';
  const replacementInput = {
    grant: codex.grant,
    commandId: 'TEST-codex-B',
    expectedRevision: original.selection!.revision,
    nativeSelection: {
      sourceKind: 'app-managed',
      nativeCli: { executable: codex.replacement, version },
    },
  };
  const replacement = await codex.index.publish(replacementInput, (selected) => {
    assert.ok(selected.provider === 'codex');
    assert.equal(
      selected.protocolRevision,
      version,
      'metadata follows the exact verified native version'
    );
  });
  assert.equal(replacement.phase, 'published');
  assert.equal(replacement.selection?.cliVersion, version);
  assert.equal(
    replacement.selection?.nativeExecutableDigest,
    runtimeSourceNativeExecutableDigest(codex.replacement)
  );
  const newCapture = await captureFixtureSource(
    codex,
    'TEST-codex-new',
    'TEST-roster',
    codex.roster,
    { deferMcp: true, sources: codex.index }
  );
  const indexBytes = readFileSync(join(codex.root, 'runtime-sources', 'index.json'), 'utf8');
  await codex.restart();
  const oldProfile = (await compileFixtureSource(codex, oldCapture)).profiles[0]!;
  const newProfile = (await compileFixtureSource(codex, newCapture)).profiles[0]!;
  assert.ok(oldProfile.provider === 'codex' && newProfile.provider === 'codex');
  assert.equal(oldProfile.protocolRevision, '0.162.0');
  assert.equal(
    newProfile.protocolRevision,
    version,
    'fresh members follow B without relabelling retained A'
  );
  assert.deepEqual(oldProfile.executable, codex.original);
  assert.deepEqual(newProfile.executable, codex.replacement);
  const retained = codex.index.retainedManagementProfiles();
  const oldManagement = retained.find((row) => row.profileId === original.selection!.profileId);
  const newManagement = retained.find((row) => row.profileId === replacement.selection!.profileId);
  assert.ok(oldManagement?.provider === 'codex' && newManagement?.provider === 'codex');
  assert.equal(oldManagement.protocolRevision, '0.162.0');
  assert.equal(newManagement.protocolRevision, version);
  assert.deepEqual(
    await codex.index.publish(replacementInput, () =>
      assert.fail('same original publication cannot re-admit')
    ),
    replacement
  );
  assert.equal(codex.nativeChecks, 2, 'cold/current/replay never allocate another native verifier');
  assert.equal(readFileSync(join(codex.root, 'runtime-sources', 'index.json'), 'utf8'), indexBytes);
  assert.equal(JSON.stringify(JSON.parse(indexBytes).records[0]), recordBytes);
  assert.equal(JSON.stringify(store.read(original.commandId)), receiptBytes);
  assert.equal(JSON.stringify(codex.profile), profileBytes);
  assert.equal(JSON.stringify(seedCapture), seedCaptureBytes);
  assert.equal(JSON.stringify(oldCapture), oldCaptureBytes);
  for (const bytes of [
    indexBytes,
    receiptBytes,
    JSON.stringify(store.read(replacement.commandId)),
    profileBytes,
    seedCaptureBytes,
    oldCaptureBytes,
    JSON.stringify(newCapture),
  ])
    assert.equal(
      bytes.includes('nativeExecutableDigest'),
      false,
      'the private projection never rewrites stored or captured identity'
    );
  await codex.index.close();
});

test('cold source history isolates an unavailable seed without falling through its selected project scope', async (t) => {
  const f = leased(t);
  const originalSeed = structuredClone(f.profile.management![0]!);
  const original = await f.index.publish(
    {
      grant: f.grant,
      commandId: 'TEST-retained-A',
      expectedRevision: (await f.index.current({ grant: f.grant })).revision,
      candidate: f.candidate,
    },
    () => {}
  );
  assert.equal(original.phase, 'published');
  const originalReceipt = JSON.stringify(
    new FileManagementCommandStore(f.root).read(original.commandId)
  );
  const originalRecord = JSON.parse(
    readFileSync(join(f.root, 'runtime-sources', 'index.json'), 'utf8')
  ).records[0];
  const other = structuredClone(f.profile.teams[0]!);
  other.binding = { ...other.binding, teamId: 'TEST-valid-B', teamName: 'test-valid-source-b' };
  other.scope = { ...other.scope, teamId: other.binding.teamId };
  f.profile.teams.push(other);
  const otherSeed = {
    ...originalSeed,
    profileId: 'TEST-management-B',
    configRevision: 'TEST-config-B',
  };
  f.profile.management!.push(otherSeed);
  await f.restart();
  const globalGrant = {
    ...f.grant,
    targetId: 'e'.repeat(64),
    projectPath: null,
    profileId: otherSeed.profileId,
    configRevision: otherSeed.configRevision,
  };
  const global = await f.index.publish(
    {
      grant: globalGrant,
      commandId: 'TEST-valid-global',
      expectedRevision: (await f.index.current({ grant: globalGrant })).revision,
      candidate: f.candidate,
    },
    () => {}
  );
  assert.equal(global.phase, 'published');
  f.profile.management = [otherSeed];
  const retainedBytes = readFileSync(join(f.root, 'runtime-sources', 'index.json'), 'utf8');
  await f.restart();
  assert.deepEqual(await f.index.current({ grant: globalGrant }), global.selection);
  const state = f.index.retainedManagementState();
  assert.deepEqual(state.unavailable, [
    {
      profileId: original.selection!.profileId,
      configRevision: original.selection!.configRevision,
    },
  ]);
  assert.equal(state.profiles.length, 1);
  await assert.rejects(
    async () => await f.index.lookup({ grant: f.grant, commandId: original.commandId }),
    { code: 'conflict' }
  );
  assert.throws(
    () => f.index.currentForRecipe(f.team.definition.scope, f.root, f.profile.runtime!.members[0]!),
    { code: 'held' },
    'selected project A cannot fall through to valid global B'
  );
  assert.throws(
    () =>
      captureRuntimeSource(f.profile, f.team, 'TEST-no-fallback', 'TEST-roster', f.roster, {
        deferMcp: true,
        sources: f.index,
      }),
    { code: 'held' }
  );
  assert.equal(readFileSync(join(f.root, 'runtime-sources', 'index.json'), 'utf8'), retainedBytes);

  const grantB = {
    ...f.grant,
    targetId: 'f'.repeat(64),
    profileId: otherSeed.profileId,
    configRevision: otherSeed.configRevision,
    teamScopes: [
      {
        teamId: other.scope.teamId,
        projectId: other.scope.projectId,
        workspaceId: other.scope.workspaceId,
      },
    ],
  };
  const valid = await f.index.publish(
    {
      grant: grantB,
      commandId: 'TEST-valid-B-publication',
      expectedRevision: (await f.index.current({ grant: grantB })).revision,
      candidate: f.candidate,
    },
    () => {}
  );
  assert.equal(valid.phase, 'published');
  assert.deepEqual(await f.index.lookup({ grant: grantB, commandId: valid.commandId }), valid);
  assert.deepEqual(
    JSON.parse(readFileSync(join(f.root, 'runtime-sources', 'index.json'), 'utf8')).records[0],
    originalRecord
  );
  assert.equal(
    JSON.stringify(new FileManagementCommandStore(f.root).read(original.commandId)),
    originalReceipt
  );
  f.profile.management!.unshift(originalSeed);
  await f.restart();
  assert.deepEqual(
    await f.index.lookup({ grant: f.grant, commandId: original.commandId }),
    original
  );
  assert.deepEqual(
    f.index.resolveRecipe(
      { sourceId: f.grant.targetId, revision: original.selection!.revision },
      f.team.definition.scope,
      f.root,
      f.profile.runtime!.members[0]!
    ).executable,
    f.replacement
  );

  f.profile.management = [otherSeed];
  const corrupt = JSON.parse(readFileSync(join(f.root, 'runtime-sources', 'index.json'), 'utf8'));
  corrupt.records[0].previousRevision = '0'.repeat(64);
  writeFileSync(join(f.root, 'runtime-sources', 'index.json'), JSON.stringify(corrupt));
  await assert.rejects(
    async () => await f.restart(),
    { code: 'held' },
    'unavailable seed never hides corrupt original history'
  );
});

test('member project source is captured before preparation and retained through cold compile', async (t) => {
  const f = leased(t),
    workerCwd = join(f.root, 'TEST-worker-project');
  mkdirSync(workerCwd);
  f.profile.management!.push({
    ...f.profile.management![0]!,
    cwd: workerCwd,
    profileId: 'TEST-worker-management',
    configRevision: 'TEST-worker-config',
  });
  f.profile.runtime!.members.push({
    ...f.profile.runtime!.members[0]!,
    memberId: 'worker',
    principalId: 'TEST-worker-agent',
    sessionId: 'TEST-worker-session',
    cwd: workerCwd,
  });
  f.profile.teams[0]!.members.push({ memberId: 'worker', name: 'worker', role: 'member' });
  f.roster.members.push({
    memberId: 'worker',
    name: 'worker',
    role: 'member',
    settings: { cwd: workerCwd },
  });
  const workerGrant = {
    ...f.grant,
    targetId: 'e'.repeat(64),
    projectPath: workerCwd,
    profileId: 'TEST-worker-management',
    configRevision: 'TEST-worker-config',
  };
  const lead = await f.index.publish(
    {
      grant: f.grant,
      commandId: 'TEST-lead-project',
      expectedRevision: (await f.index.current({ grant: f.grant })).revision,
      candidate: f.candidate,
    },
    () => {}
  );
  const worker = await f.index.publish(
    {
      grant: workerGrant,
      commandId: 'TEST-worker-project',
      expectedRevision: (await f.index.current({ grant: workerGrant })).revision,
      candidate: { sourceKind: 'override', executable: f.original },
    },
    () => {}
  );
  const captured = await captureFixtureSource(f, 'TEST-project-capture', 'TEST-roster', f.roster, {
    deferMcp: true,
    sources: f.index,
  });
  assert.deepEqual(captured.recipeSources, [
    { memberId: 'lead', sourceId: f.grant.targetId, revision: lead.selection!.revision },
    { memberId: 'worker', sourceId: workerGrant.targetId, revision: worker.selection!.revision },
  ]);
  await f.index.publish(
    {
      grant: workerGrant,
      commandId: 'TEST-worker-new-default',
      expectedRevision: worker.selection!.revision,
      candidate: f.candidate,
    },
    () => {}
  );
  await f.restart();
  const profiles = (await compileFixtureSource(f, captured)).profiles;
  assert.deepEqual(
    profiles.map((row) => ({ cwd: row.cwd, executable: row.executable })),
    [
      { cwd: f.root, executable: f.replacement },
      { cwd: workerCwd, executable: f.original },
    ]
  );
});

test('duplicate OpenCode account profiles hold before recipe history capture', async (t) => {
  const f = fixture('codex');
  const previous = f.profile.management![0]!;
  const environment = {
    HOME: f.root,
    PATH: '/usr/bin:/bin',
    XDG_CONFIG_HOME: f.root,
    XDG_DATA_HOME: f.root,
    XDG_CACHE_HOME: f.root,
  };
  const seed = providerManagementProfileSchema.parse({
    provider: 'opencode',
    profileId: previous.profileId,
    configRevision: previous.configRevision,
    accountBinding: previous.accountBinding,
    cwd: f.root,
    executable: f.original,
    environment,
    endpoint: 'http://127.0.0.1:32123',
    timeoutMs: 1000,
  });
  f.profile.management = [seed, { ...seed, profileId: 'TEST-other-account-profile' }];
  f.profile.runtime!.members[0] = runtimeMemberProfileSchema.parse({
    ...f.profile.runtime!.members[0]!,
    provider: 'opencode',
    protocolRevision: '1.19.4',
    endpoint: 'http://127.0.0.1:32123',
    environment,
    nativeOptions: { providerId: 'TEST-provider', agent: 'TEST-agent' },
  });
  const profile = teamHostProfileSchema.parse(f.profile);
  const lease = acquireProfileWriterLease(f.root);
  const index = createTestRuntimeSourceIndex(profile, () => lease.assertCurrent());
  t.after(async () => {
    await index.close();
    lease.release();
    rmSync(f.root, { recursive: true, force: true });
  });
  let historyReads = 0;
  const read = FileRuntimeSourceIndex.prototype.read;
  t.mock.method(FileRuntimeSourceIndex.prototype, 'read', function (this: FileRuntimeSourceIndex) {
    historyReads++;
    return read.call(this);
  });
  const { teamId, projectId, workspaceId } = profile.teams[0]!.scope;
  assert.throws(
    () =>
      index.captureRecipeSelection({
        slot: { kind: 'member', index: 0 },
        scope: { teamId, projectId, workspaceId },
        projectPath: f.root,
        selection: { kind: 'current' },
      }),
    { code: 'held' }
  );
  assert.equal(historyReads, 0);
  assert.equal(existsSync(join(f.root, '.host-fingerprint-identity.json')), false);
});

test('source admission refuses scope widening, changed bytes and arbitrary configuration without changing current', async (t) => {
  const f = leased(t),
    initial = await f.index.current({ grant: f.grant });
  await f.index.initialize();
  const input = {
    grant: f.grant,
    commandId: 'TEST-refuse',
    expectedRevision: initial.revision,
    candidate: f.candidate,
  };
  for (const grant of [
    { ...f.grant, runtimeId: 'codex' },
    { ...f.grant, projectPath: tmpdir() },
    {
      ...f.grant,
      teamScopes: [{ teamId: 'foreign', projectId: 'foreign', workspaceId: 'foreign' }],
    },
  ])
    await assert.rejects(
      f.index.publish({ ...input, grant }, () => {}),
      { code: 'conflict' }
    );
  await assert.rejects(
    f.index.publish(
      { ...input, candidate: { ...f.candidate, environment: { HOME: '/foreign' } } },
      () => {}
    )
  );
  writeFileSync(f.replacement.path, '#!/bin/sh\nexit 2\n');
  await assert.rejects(
    f.index.publish(input, () => assert.fail('unverified bytes cannot be admitted'))
  );
  assert.deepEqual(await f.index.current({ grant: f.grant }), initial);
  assert.deepEqual(await f.index.lookup({ grant: f.grant, commandId: input.commandId }), {
    commandId: input.commandId,
    phase: 'held',
    reason: 'source-changed',
  });
  assert.equal(new FileManagementCommandStore(f.root).read(input.commandId)?.resourceHeld, false);
  assert.equal(
    f.index.currentForRecipe(
      { ...f.profile.teams[0]!.scope, teamId: 'foreign' },
      f.root,
      f.profile.runtime!.members[0]!
    ),
    undefined
  );
});

test('cold recovery keeps the original grant through prepared intent and lost pointer acknowledgement', async (t) => {
  const f = leased(t),
    equivalent = structuredClone(f.grant);
  f.grant.teamScopes.push({ ...f.grant.teamScopes[0]! });
  const current = await f.index.current({ grant: f.grant });
  let interrupt: 'prepared' | 'published' = 'prepared';
  const write = FileManagementCommandStore.prototype.write;
  const fault = t.mock.method(
    FileManagementCommandStore.prototype,
    'write',
    function (this: FileManagementCommandStore, record: Parameters<typeof write>[0]) {
      if (
        record.kind === 'runtime.source' &&
        record.phase === 'published' &&
        interrupt === 'published'
      )
        throw new Error('TEST crash before receipt completion');
      write.call(this, record);
      if (
        record.kind === 'runtime.source' &&
        record.phase === 'prepared' &&
        interrupt === 'prepared'
      )
        throw new Error('TEST crash after prepared intent');
    }
  );
  const input = {
    grant: f.grant,
    commandId: 'TEST-interrupted-publication',
    expectedRevision: current.revision,
    candidate: f.candidate,
  };
  await assert.rejects(
    f.index.publish(input, () => {}),
    /TEST crash after prepared intent/
  );
  const original = new FileManagementCommandStore(f.root).read(input.commandId)!;
  assert.equal(original.kind, 'runtime.source');
  assert(original.kind === 'runtime.source');
  await f.restart();
  interrupt = 'published';
  let admits = 0;
  await assert.rejects(
    f.index.recover({ grant: equivalent }, () => {
      admits++;
    }),
    /TEST crash before receipt completion/
  );
  assert.equal(admits, 1);
  fault.mock.restore();
  await f.restart();
  const recovered = await f.index.lookup({ grant: equivalent, commandId: input.commandId });
  assert.equal(recovered?.phase, 'published');
  assert.equal(
    (await f.index.current({ grant: f.grant })).revision,
    recovered?.selection?.revision
  );
  assert.deepEqual(
    await f.index.publish({ ...input, grant: equivalent }, () =>
      assert.fail('recovery cannot re-admit')
    ),
    recovered
  );
  assert.equal(new FileManagementCommandStore(f.root).read(input.commandId)?.phase, 'published');
  const saved = new FileManagementCommandStore(f.root).read(input.commandId)!;
  assert(saved.kind === 'runtime.source');
  for (const field of ['fingerprint', 'selectionDigest', 'revision', 'publicationJson'] as const)
    assert.equal(saved[field], original[field], 'the original request identity is not rewritten');
});

test('private Host RPC publishes and restores sources and admits existing Skills and extension targets', async (t) => {
  const f = fixture(),
    profile = { ...f.profile, teams: [] };
  delete profile.runtime;
  const grant = { ...f.grant, teamScopes: [] };
  let input: PassThrough,
    output: PassThrough,
    sequence = 0;
  const waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  let host!: ReturnType<typeof createTeamHost>;
  function start() {
    input = new PassThrough();
    output = new PassThrough();
    let pending = '';
    output.on('data', (chunk) => {
      pending += String(chunk);
      let newline;
      while ((newline = pending.indexOf('\n')) >= 0) {
        const frame = JSON.parse(pending.slice(0, newline));
        pending = pending.slice(newline + 1);
        const target = waiting.get(frame.id);
        if (target) {
          waiting.delete(frame.id);
          if (frame.error) target.reject(new Error(frame.error.message));
          else target.resolve(frame.result);
        }
      }
    });
    host = createTeamHost(profile, { input, output });
  }
  async function rpc<T>(method: string, params: unknown): Promise<T> {
    const id = ++sequence;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`TEST RPC timeout: ${method}`)), 5000);
      waiting.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value as T);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      input.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }
  start();
  t.after(async () => {
    await host.dispose();
    rmSync(f.root, { recursive: true, force: true });
  });
  const handshake = await rpc<{ capabilities: string[] }>('host.handshake', { protocolVersion: 1 });
  assert.ok(handshake.capabilities.includes('runtime.sources'));
  const current = await rpc<{ ok: true; value: RuntimeSourceSummary }>('runtime.source.current', {
    grant,
  });
  const published = await rpc<{ ok: true; value: RuntimeSourcePublication }>(
    'runtime.source.publish',
    {
      grant,
      commandId: 'TEST-private-publish',
      expectedRevision: current.value.revision,
      candidate: f.candidate,
    }
  );
  assert.equal(published.ok, true);
  const selected = published.value.selection!;
  for (const identity of [current.value, selected]) {
    const skills = await rpc<{ ok: boolean }>('management.skills.capture', {
      profileId: identity.profileId,
      configRevision: identity.configRevision,
      scope: 'project',
      rootKind: 'claude',
    });
    assert.equal(skills.ok, true, 'both old and new profile IDs serve existing Skills');
    const extensions = await rpc<{ ok: boolean }>('management.extension.capture', {
      profileId: identity.profileId,
      configRevision: identity.configRevision,
      panel: 'mcp',
      scope: 'project',
    });
    assert.equal(extensions.ok, true, 'both old and new profile IDs serve existing extensions');
  }
  await host.dispose();
  start();
  await rpc('host.handshake', { protocolVersion: 1 });
  const restored = await rpc<{ ok: true; value: RuntimeSourceSummary }>('runtime.source.current', {
    grant,
  });
  assert.deepEqual(restored.value, selected);
  assert.deepEqual(
    await rpc('runtime.source.lookup', { grant, commandId: 'TEST-private-publish' }),
    published
  );
  for (const operation of ['management.skills.capture', 'management.extension.capture']) {
    const result = await rpc<{ ok: boolean }>(operation, {
      profileId: selected.profileId,
      configRevision: selected.configRevision,
      scope: 'project',
      ...(operation === 'management.skills.capture' ? { rootKind: 'claude' } : { panel: 'mcp' }),
    });
    assert.equal(result.ok, true, 'cold selected source serves the existing management operation');
  }
  const originalIndex = readFileSync(join(f.root, 'runtime-sources', 'index.json'), 'utf8');
  const selectedSkills = {
    profileId: selected.profileId,
    configRevision: selected.configRevision,
    scope: 'project',
    rootKind: 'claude',
  };
  const originalCapture = SkillCoordinator.prototype.capture;
  let captures = 0;
  const changedOriginal = t.mock.method(
    SkillCoordinator.prototype,
    'capture',
    function (this: SkillCoordinator, raw: unknown) {
      captures++;
      rmSync(join(f.root, 'runtime-sources', 'index.json'));
      return originalCapture.call(this, raw);
    }
  );
  try {
    assert.deepEqual(
      await rpc('management.skills.capture', selectedSkills),
      { ok: false, code: 'held' },
      'the warm target retains its actual source through the real Skills consumer boundary'
    );
    assert.equal(captures, 1, 'source preparation completed before the original consumer ran');
  } finally {
    changedOriginal.mock.restore();
    writeFileSync(join(f.root, 'runtime-sources', 'index.json'), originalIndex, { mode: 0o600 });
  }
  assert.deepEqual(
    await rpc('management.skills.capture', selectedSkills),
    { ok: false, code: 'held' },
    'replacing missing source bytes cannot rebind a lost warm target to a new keeper'
  );
  assert.equal((await host.dispose()).cleanup, 'completed');
  delete profile.management;
  start();
  const retainedHandshake = await rpc<{ capabilities: string[] }>('host.handshake', {
    protocolVersion: 1,
  });
  assert.ok(
    retainedHandshake.capabilities.includes('runtime.sources'),
    'original history remains addressable without a seed'
  );
  assert.deepEqual(
    await rpc('management.skills.capture', {
      profileId: selected.profileId,
      configRevision: selected.configRevision,
      scope: 'project',
      rootKind: 'claude',
    }),
    { ok: false, code: 'held' },
    'unavailable original target cannot look like a fresh missing profile'
  );
  assert.deepEqual(
    await rpc('management.skills.capture', {
      profileId: 'TEST-unknown-management',
      configRevision: 'TEST-unknown-config',
      scope: 'project',
      rootKind: 'claude',
    }),
    { ok: false, code: 'profile-changed' },
    'an unrelated missing target is not a retained original'
  );
  assert.equal(
    (await host.dispose()).cleanup,
    'completed',
    'settled original source owes no native cleanup'
  );
  assert.equal(readFileSync(join(f.root, 'runtime-sources', 'index.json'), 'utf8'), originalIndex);
});

const protectedEmptyRevision = '3743a4c0574bf1ed63dfb79ccde5fd7d4d3938db94bf166b12636b5ae08a2c20';
function protectedPublication(
  kind: 'desktop' | 'host-profile' = 'desktop'
): ProtectedRuntimeSourceInput {
  const path = (name: string) => join(tmpdir(), 'TEST-protected-source-codecs', name);
  return {
    grant: {
      targetId: 'a'.repeat(64),
      ownerId: 'TEST-owner',
      ownerRevision: 'TEST-owner-v1',
      contextId: 'TEST-context',
      projectPath: null,
      runtimeId: 'opencode',
      profileId: 'TEST-seed',
      configRevision: 'TEST-config',
      teamScopes: [
        { teamId: 'TEST-team', projectId: 'TEST-project', workspaceId: 'TEST-workspace' },
      ],
      sourceAuthority: { version: 1, kind },
    },
    commandId: 'TEST-protected-publication',
    expectedRevision: protectedEmptyRevision,
    candidate: {
      sourceKind: 'override',
      executable: { path: path('bun'), sha256: '1'.repeat(64) },
      nativeCli: {
        executable: { path: path('opencode'), sha256: '2'.repeat(64) },
        version: '2.1.4',
        generation: 'v2',
      },
      embedded: {
        version: '2.1.4',
        directory: path('embedded'),
        manifestSha256: '3'.repeat(64),
        platform: 'linux',
        arch: 'x64',
      },
      openCodeConfiguration: {
        scope: 'project',
        files: [{ path: path('opencode.json'), digest: '4'.repeat(64) }],
        inlineDigest: '5'.repeat(64),
      },
      openCodeDefault: {
        providerId: 'TEST-provider',
        modelId: 'TEST-model',
        variant: 'TEST-variant',
      },
      openCodePreferences: {
        defaultModelId: 'TEST-provider/TEST-model',
        modelLimitOverrides: {
          'TEST-provider/TEST-model': { contextTokens: 8192, outputTokens: 1024 },
        },
      },
    },
    sourceIdentity: {
      version: 1,
      selectionDigest: 'd'.repeat(64),
      fingerprintKdf: { version: 1, salt: 'c'.repeat(32) },
      candidateFingerprint: 'e'.repeat(64),
      seedMetadata: { nativeGeneration: 'v2', engineVersion: '2.1.4' },
    },
    predecessor: { kind: 'seed' },
  };
}
function protectedOriginal(input = protectedPublication()) {
  const { expectedRevision, ...body } = input;
  const record = {
    revision: sourceAuthority.protectedRuntimeSourceRevision(input),
    previousRevision: expectedRevision,
    ...structuredClone(body),
  };
  const receipt = {
    schemaVersion: 1 as const,
    kind: 'runtime.source' as const,
    phase: 'published' as const,
    commandId: input.commandId,
    profileId: input.grant.profileId,
    configRevision: input.grant.configRevision,
    providerId: input.grant.runtimeId,
    fingerprint: sourceAuthority.protectedRuntimeSourceFingerprint(input),
    selectionDigest: input.sourceIdentity.selectionDigest,
    selectionFingerprintKdf: structuredClone(input.sourceIdentity.fingerprintKdf),
    resourceId: input.grant.targetId,
    resourceHeld: false,
    sourceId: input.grant.targetId,
    revision: record.revision,
    expectedRevision: input.expectedRevision,
    sourceIdentity: structuredClone(input.sourceIdentity),
    publicationJson: JSON.stringify(input),
  };
  return { input, record, receipt };
}

for (const kind of ['desktop', 'host-profile'] as const) {
  test(`protected source codecs retain the complete raw ${kind} publication without issuing material`, () => {
    const { input, record, receipt } = protectedOriginal(protectedPublication(kind));
    assert.deepEqual(protectedRuntimeSourceInputSchema.parse(input), input);
    assert.deepEqual(protectedRuntimeSourceRecordSchema.parse(record), record);
    assert.deepEqual(
      sourceAuthority.readStoredProtectedRuntimeSourcePublication(receipt, record),
      input
    );
    const first = sourceAuthority.readStoredProtectedRuntimeSourcePublication(receipt, record);
    assert.ok(first.candidate.openCodeConfiguration && !('version' in first.candidate.openCodeConfiguration));
    first.candidate.openCodeConfiguration!.files[0]!.digest = '6'.repeat(64);
    first.sourceIdentity.fingerprintKdf.salt = '7'.repeat(32);
    assert.deepEqual(
      sourceAuthority.readStoredProtectedRuntimeSourcePublication(receipt, record),
      input
    );
  });
}

test('protected source codecs require complete strict companions and the actual containing pair', () => {
  const { input, receipt } = protectedOriginal();
  for (const field of ['sourceIdentity', 'predecessor'] as const) {
    const absent = { ...input };
    delete (absent as Partial<typeof input>)[field];
    for (const value of [
      absent,
      { ...input, [field]: undefined },
      { ...input, [field]: null },
      { ...input, [field]: {} },
      { ...input, [field]: { ...input[field], extra: true } },
    ])
      assert.equal(protectedRuntimeSourceInputSchema.safeParse(value).success, false, field);
  }
  for (const field of Object.keys(input.sourceIdentity)) {
    const identity: Record<string, unknown> = { ...input.sourceIdentity };
    delete identity[field];
    assert.equal(runtimeSourceIdentitySchema.safeParse(identity).success, false, field);
    assert.equal(
      runtimeSourceIdentitySchema.safeParse({ ...input.sourceIdentity, [field]: undefined })
        .success,
      false,
      field
    );
  }
  for (const sourceAuthority of [
    undefined,
    null,
    {},
    { version: 1, kind: 'unknown' },
    { version: 1, kind: 'desktop', extra: true },
  ])
    assert.equal(
      protectedRuntimeSourceGrantSchema.safeParse({ ...input.grant, sourceAuthority }).success,
      false
    );
  const { sourceAuthority: _marker, ...unmarked } = input.grant;
  assert.equal(protectedRuntimeSourceGrantSchema.safeParse(unmarked).success, false);
  for (const runtimeId of ['claude', 'codex'])
    assert.equal(
      protectedRuntimeSourceGrantSchema.safeParse({ ...input.grant, runtimeId }).success,
      false
    );
  for (const engineVersion of ['2.1.5', 'arbitrary', undefined])
    assert.equal(
      runtimeSourceIdentitySchema.safeParse({
        ...input.sourceIdentity,
        seedMetadata: { nativeGeneration: 'v2', engineVersion },
      }).success,
      false
    );
  assert.equal(
    runtimeSourceIdentitySchema.safeParse({
      ...input.sourceIdentity,
      seedMetadata: { nativeGeneration: 'v1', engineVersion: null },
    }).success,
    true
  );
  assert.equal(validRuntimeSourceIdentityPair(receipt), true);
  for (const field of ['selectionDigest', 'selectionFingerprintKdf', 'sourceIdentity'] as const) {
    const absent = { ...receipt };
    delete (absent as Partial<typeof receipt>)[field];
    for (const value of [
      absent,
      { ...receipt, [field]: undefined },
      { ...receipt, [field]: null },
    ]) {
      assert.equal(validRuntimeSourceIdentityPair(value), false, field);
      assert.throws(() => sourceAuthority.readStoredProtectedRuntimeSourcePublication(value), {
        code: 'held',
      });
    }
  }
  assert.equal(
    validRuntimeSourceIdentityPair(Object.create(receipt) as object),
    false,
    'inherited pairs are not original own fields'
  );
  assert.equal(
    validRuntimeSourceIdentityPair({ ...receipt, selectionDigest: '0'.repeat(64) }),
    false
  );
  assert.equal(
    validRuntimeSourceIdentityPair({
      ...receipt,
      selectionFingerprintKdf: { version: 1, salt: '0'.repeat(32) },
    }),
    false
  );
  assert.equal(
    protectedRuntimeSourceInputSchema.safeParse({
      ...input,
      candidate: {
        ...input.candidate,
        openCodeConfiguration: {
          reference: input.candidate.openCodeConfiguration,
          identity: input.sourceIdentity,
        },
      },
    }).success,
    false
  );
});

test('protected source N F and R match independent fixed canonical vectors and preserve candidate separation', () => {
  const input = protectedPublication();
  assert.equal(
    sourceAuthority.emptyRuntimeSourceRevision(input.grant.targetId),
    protectedEmptyRevision
  );
  assert.equal(
    sourceAuthority.protectedRuntimeSourceFingerprint(input),
    '664421145f5066f29e08d801c02f03f5acb42d4649055b6fa60a338f2f86057a'
  );
  assert.equal(
    sourceAuthority.protectedRuntimeSourceRevision(input),
    'b6d152b5bd77e70c5a309a95e41d0cd2be5138c7479d254b1581fef4604386da'
  );
  const configured = { ...input, intent: 'configuration' as const };
  assert.equal(
    sourceAuthority.protectedRuntimeSourceFingerprint(configured),
    '7d33adfdda722ac8859f0f3ef54ed91bf1b8d8f8be2451dc955401e16574d624'
  );
  assert.equal(
    sourceAuthority.protectedRuntimeSourceRevision(configured),
    '7f14949e17fb099643a2d0bcf7d5dcd28b6055226a5005a56eb7287ed2db621f'
  );
  const reordered = {
    ...input,
    grant: Object.fromEntries(Object.entries(input.grant).reverse()),
    sourceIdentity: Object.fromEntries(Object.entries(input.sourceIdentity).reverse()),
  };
  assert.equal(
    sourceAuthority.protectedRuntimeSourceFingerprint(reordered),
    sourceAuthority.protectedRuntimeSourceFingerprint(input)
  );
  assert.equal(
    sourceAuthority.protectedRuntimeSourceRevision(reordered),
    sourceAuthority.protectedRuntimeSourceRevision(input)
  );
  for (const changed of [
    { ...input, commandId: 'TEST-other-command' },
    { ...input, expectedRevision: '0'.repeat(64) },
    { ...input, grant: { ...input.grant, contextId: 'TEST-other-context' } },
    { ...input, sourceIdentity: { ...input.sourceIdentity, candidateFingerprint: '0'.repeat(64) } },
    {
      ...input,
      predecessor: {
        kind: 'protected',
        sourceId: input.grant.targetId,
        revision: '0'.repeat(64),
        commandId: 'TEST-parent',
      },
    },
  ]) {
    assert.notEqual(
      sourceAuthority.protectedRuntimeSourceFingerprint(changed),
      sourceAuthority.protectedRuntimeSourceFingerprint(input)
    );
    assert.notEqual(
      sourceAuthority.protectedRuntimeSourceRevision(changed),
      sourceAuthority.protectedRuntimeSourceRevision(input)
    );
  }
  const candidate = structuredClone(input.candidate);
  assert.ok(candidate.openCodeConfiguration && !('version' in candidate.openCodeConfiguration));
  candidate.openCodeConfiguration!.inlineDigest = '0'.repeat(64);
  assert.equal(
    sourceAuthority.protectedRuntimeSourceFingerprint({ ...input, candidate }),
    sourceAuthority.protectedRuntimeSourceFingerprint(input)
  );
  assert.equal(
    sourceAuthority.protectedRuntimeSourceRevision({ ...input, candidate }),
    sourceAuthority.protectedRuntimeSourceRevision(input)
  );
  assert.throws(() => sourceAuthority.emptyRuntimeSourceRevision('not-a-source-id'));
});

test('protected source original relation checks every raw candidate branch independently of copied F R and C', () => {
  const { input, record, receipt } = protectedOriginal();
  const mutations: ((candidate: RuntimeSourceCandidate) => void)[] = [
    (value) => {
      value.sourceKind = 'path';
    },
    (value) => {
      value.executable.sha256 = '0'.repeat(64);
    },
    (value) => {
      value.nativeCli!.executable.path = join(tmpdir(), 'TEST-other-native');
    },
    (value) => {
      value.nativeCli!.generation = 'v1';
    },
    (value) => {
      value.embedded!.manifestSha256 = '0'.repeat(64);
    },
    (value) => {
      value.openCodeConfiguration!.scope = 'global';
    },
    (value) => {
      assert.ok(value.openCodeConfiguration && !('version' in value.openCodeConfiguration));
      value.openCodeConfiguration!.files[0]!.digest = '0'.repeat(64);
    },
    (value) => {
      assert.ok(value.openCodeConfiguration && !('version' in value.openCodeConfiguration));
      value.openCodeConfiguration!.inlineDigest = null;
    },
    (value) => {
      value.openCodeDefault!.variant = 'TEST-other-variant';
    },
    (value) => {
      value.openCodePreferences!.modelLimitOverrides['TEST-provider/TEST-model']!.outputTokens =
        2048;
    },
    (value) => {
      delete value.openCodePreferences;
    },
  ];
  for (const mutate of mutations) {
    const candidate = structuredClone(input.candidate);
    mutate(candidate);
    assert.equal(
      sourceAuthority.protectedRuntimeSourceFingerprint({ ...input, candidate }),
      receipt.fingerprint
    );
    assert.equal(
      sourceAuthority.protectedRuntimeSourceRevision({ ...input, candidate }),
      record.revision
    );
    assert.throws(
      () =>
        sourceAuthority.readStoredProtectedRuntimeSourcePublication(receipt, {
          ...record,
          candidate,
        }),
      { code: 'held' }
    );
    assert.throws(
      () =>
        sourceAuthority.readStoredProtectedRuntimeSourcePublication(
          { ...receipt, publicationJson: JSON.stringify({ ...input, candidate }) },
          record
        ),
      { code: 'held' }
    );
  }
  for (const field of [
    'profileId',
    'configRevision',
    'providerId',
    'sourceId',
    'resourceId',
    'commandId',
    'expectedRevision',
    'fingerprint',
    'revision',
  ] as const)
    assert.throws(
      () =>
        sourceAuthority.readStoredProtectedRuntimeSourcePublication(
          { ...receipt, [field]: '0'.repeat(64) },
          record
        ),
      { code: 'held' },
      field
    );
  assert.throws(
    () =>
      sourceAuthority.readStoredProtectedRuntimeSourcePublication(receipt, {
        ...record,
        extra: true,
      }),
    { code: 'held' }
  );
  assert.throws(
    () =>
      sourceAuthority.readStoredProtectedRuntimeSourcePublication(receipt, {
        ...record,
        intent: undefined,
      }),
    { code: 'held' }
  );
  assert.throws(
    () =>
      sourceAuthority.readStoredProtectedRuntimeSourcePublication(
        { ...receipt, publicationJson: JSON.stringify({ ...input, extra: true }) },
        record
      ),
    { code: 'held' }
  );
});

test('protected source structural reader preserves every receipt phase refinement without qualifying material', (t) => {
  const { input, record, receipt } = protectedOriginal();
  const scrypt = t.mock.method(crypto, 'scrypt', () =>
    assert.fail('metadata must not derive material')
  );
  syncBuiltinESMExports();
  t.after(() => {
    scrypt.mock.restore();
    syncBuiltinESMExports();
  });
  const create = t.mock.method(PreparedRuntimeSourceSeed, 'create', () =>
    assert.fail('metadata must not prepare a seed')
  );
  const header = t.mock.method(FileHostFingerprintIdentity.prototype, 'createInitial', () =>
    assert.fail('metadata must not create a Header')
  );
  const read = t.mock.method(FileManagementCommandStore.prototype, 'read', () =>
    assert.fail('pure relation has no store')
  );
  for (const state of [
    { phase: 'prepared', resourceHeld: false },
    { phase: 'verifying', resourceHeld: true },
    { phase: 'held', resourceHeld: false, reason: 'native-outcome-unknown' },
    { phase: 'held', resourceHeld: true },
    { phase: 'verified', resourceHeld: false, nativeVersion: '2.1.4' },
  ])
    assert.deepEqual(
      sourceAuthority.readStoredProtectedRuntimeSourcePublication({ ...receipt, ...state }, record),
      input
    );
  for (const state of [
    { phase: 'verifying', resourceHeld: false },
    { phase: 'verified', resourceHeld: false },
    { phase: 'prepared', resourceHeld: true },
    { phase: 'published', resourceHeld: true },
    { phase: 'published', reason: 'source-changed' },
  ])
    assert.throws(
      () =>
        sourceAuthority.readStoredProtectedRuntimeSourcePublication(
          { ...receipt, ...state },
          record
        ),
      { code: 'held' }
    );
  for (const publicationJson of [
    undefined,
    '',
    '{',
    receipt.publicationJson.padEnd(2 * 1024 * 1024 + 1),
    receipt.publicationJson + 'é'.repeat(1024 * 1024),
  ])
    assert.throws(
      () =>
        sourceAuthority.readStoredProtectedRuntimeSourcePublication({
          ...receipt,
          publicationJson,
        }),
      { code: 'held' }
    );
  assert.equal(scrypt.mock.callCount(), 0);
  assert.equal(create.mock.callCount(), 0);
  assert.equal(header.mock.callCount(), 0);
  assert.equal(read.mock.callCount(), 0);
});

function legacyPublication(
  algorithm: 'raw-seed-v1' | 'protected-seed-v2',
  publication = true,
  commandId = 'TEST-legacy-command'
) {
  const { grant: marked, candidate: rawCandidate } = protectedPublication();
  const candidate = runtimeSourceCandidateSchema.parse(rawCandidate);
  const { sourceAuthority: _marker, ...unmarked } = marked;
  const grant = { ...unmarked, targetId: 'b'.repeat(64) };
  const input = { grant, commandId, expectedRevision: 'f'.repeat(64), candidate };
  const record = {
    previousRevision: input.expectedRevision,
    commandId,
    grant,
    candidate,
    revision: runtimeDigest({
      previousRevision: input.expectedRevision,
      commandId,
      grant,
      candidate,
    }),
  };
  const receipt: StoredRuntimeSourceCommand = {
    schemaVersion: 1,
    kind: 'runtime.source',
    phase: 'published',
    commandId,
    profileId: grant.profileId,
    configRevision: grant.configRevision,
    providerId: grant.runtimeId,
    fingerprint: runtimeDigest(input),
    selectionDigest: input.expectedRevision,
    ...(algorithm === 'protected-seed-v2'
      ? { selectionFingerprintKdf: { version: 1, salt: 'c'.repeat(32) } }
      : {}),
    resourceId: grant.targetId,
    resourceHeld: false,
    sourceId: grant.targetId,
    revision: record.revision,
    expectedRevision: input.expectedRevision,
    ...(publication ? { publicationJson: JSON.stringify(input) } : {}),
  };
  return { record, receipt };
}

test('protected source predecessor relation joins exact seed and protected parents without freezing later material', () => {
  const parent = protectedOriginal(),
    input = parent.input;
  sourceAuthority.assertProtectedRuntimeSourcePredecessorRelation(input);
  assert.throws(
    () =>
      sourceAuthority.assertProtectedRuntimeSourcePredecessorRelation({
        ...input,
        expectedRevision: '0'.repeat(64),
      }),
    { code: 'held' }
  );
  assert.throws(
    () => sourceAuthority.assertProtectedRuntimeSourcePredecessorRelation(input, parent),
    { code: 'held' }
  );
  const child: ProtectedRuntimeSourceInput = {
    ...input,
    commandId: 'TEST-protected-child',
    expectedRevision: parent.record.revision,
    predecessor: {
      kind: 'protected',
      sourceId: input.grant.targetId,
      revision: parent.record.revision,
      commandId: input.commandId,
    },
    sourceIdentity: {
      ...input.sourceIdentity,
      selectionDigest: '0'.repeat(64),
      candidateFingerprint: '1'.repeat(64),
    },
  };
  sourceAuthority.assertProtectedRuntimeSourcePredecessorRelation(child, parent);
  assert.throws(() => sourceAuthority.assertProtectedRuntimeSourcePredecessorRelation(child), {
    code: 'held',
  });
  for (const field of ['sourceId', 'revision', 'commandId'] as const)
    assert.throws(
      () =>
        sourceAuthority.assertProtectedRuntimeSourcePredecessorRelation(
          { ...child, predecessor: { ...child.predecessor, [field]: '0'.repeat(64) } },
          parent
        ),
      { code: 'held' }
    );
  assert.throws(
    () =>
      sourceAuthority.assertProtectedRuntimeSourcePredecessorRelation(
        { ...child, commandId: parent.record.commandId },
        parent
      ),
    { code: 'held' }
  );
  assert.throws(
    () =>
      sourceAuthority.assertProtectedRuntimeSourcePredecessorRelation(
        { ...child, grant: { ...child.grant, targetId: '2'.repeat(64) } },
        parent
      ),
    { code: 'held' }
  );
  assert.throws(
    () =>
      sourceAuthority.assertProtectedRuntimeSourcePredecessorRelation(child, {
        ...parent,
        record: { ...parent.record, candidate: { ...parent.record.candidate, sourceKind: 'path' } },
      }),
    { code: 'held' }
  );
});

for (const algorithm of ['raw-seed-v1', 'protected-seed-v2'] as const) {
  test(`protected source predecessor preserves the actual ${algorithm} parent relation`, () => {
    const parent = legacyPublication(algorithm),
      input = protectedPublication();
    const child: ProtectedRuntimeSourceInput = {
      ...input,
      expectedRevision: parent.record.revision,
      predecessor: {
        kind: 'legacy',
        algorithm,
        sourceId: parent.receipt.sourceId,
        revision: parent.record.revision,
        commandId: parent.record.commandId,
      },
    };
    sourceAuthority.assertProtectedRuntimeSourcePredecessorRelation(child, parent);
    assert.throws(
      () =>
        sourceAuthority.assertProtectedRuntimeSourcePredecessorRelation(
          {
            ...child,
            predecessor: {
              ...child.predecessor,
              algorithm: algorithm === 'raw-seed-v1' ? 'protected-seed-v2' : 'raw-seed-v1',
            },
          },
          parent
        ),
      { code: 'held' }
    );
    const { publicationJson: _publication, ...missing } = parent.receipt;
    if (algorithm === 'raw-seed-v1')
      sourceAuthority.assertProtectedRuntimeSourcePredecessorRelation(child, {
        ...parent,
        receipt: missing,
      });
    else
      assert.throws(
        () =>
          sourceAuthority.assertProtectedRuntimeSourcePredecessorRelation(child, {
            ...parent,
            receipt: missing,
          }),
        { code: 'held' }
      );
    for (const receipt of [
      { ...parent.receipt, sourceIdentity: undefined },
      { ...parent.receipt, selectionDigest: undefined },
      { ...parent.receipt, resourceId: '0'.repeat(64) },
      {
        ...parent.receipt,
        publicationJson: JSON.stringify({ ...input, commandId: parent.record.commandId }),
      },
    ])
      assert.throws(
        () =>
          sourceAuthority.assertProtectedRuntimeSourcePredecessorRelation(child, {
            ...parent,
            receipt,
          }),
        { code: 'held' }
      );
    assert.throws(
      () =>
        sourceAuthority.assertProtectedRuntimeSourcePredecessorRelation(child, {
          ...parent,
          record: {
            ...parent.record,
            candidate: { ...parent.record.candidate, sourceKind: 'path' },
          },
        }),
      { code: 'held' }
    );
  });
}

test('protected source legacy predecessor retains the exact old indexed command ID grammar', () => {
  const parent = legacyPublication('raw-seed-v1', false, 'TEST-old\0command');
  assert.equal(runtimeSourceRecordSchema.safeParse(parent.record).success, true);
  assert.equal(legacyStoredRuntimeSourceCommandSchema.safeParse(parent.receipt).success, true);
  sourceAuthority.assertProtectedRuntimeSourcePredecessorRelation(
    {
      ...protectedPublication(),
      expectedRevision: parent.record.revision,
      predecessor: {
        kind: 'legacy',
        algorithm: 'raw-seed-v1',
        sourceId: parent.receipt.sourceId,
        revision: parent.record.revision,
        commandId: parent.record.commandId,
      },
    },
    parent
  );
  assert.equal(
    protectedRuntimeSourceInputSchema.safeParse({
      ...protectedPublication(),
      commandId: parent.record.commandId,
    }).success,
    false
  );
});

test('protected source additive codecs do not open legacy grant request record or version-one index grammar', (t) => {
  const { input, record, receipt } = protectedOriginal();
  assert.equal(runtimeSourceGrantSchema.safeParse(input.grant).success, false);
  assert.equal(publishRuntimeSourceSchema.safeParse(input).success, false);
  assert.equal(publishRuntimeSourceRequestSchema.safeParse(input).success, false);
  assert.equal(runtimeSourceRecordSchema.safeParse(record).success, false);
  assert.equal(legacyStoredRuntimeSourceCommandSchema.safeParse(receipt).success, false);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-protected-codec-v1-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const index = new FileRuntimeSourceIndex(root, () => {});
  const legacy = legacyPublication('raw-seed-v1');
  const legacyBody = {
    schemaVersion: 1,
    records: [legacy.record],
    current: [
      {
        sourceId: legacy.receipt.sourceId,
        revision: legacy.record.revision,
        commandId: legacy.record.commandId,
      },
    ],
  };
  writeFileSync(
    join(root, 'runtime-sources', 'index.json'),
    JSON.stringify({ ...legacyBody, digest: runtimeDigest(legacyBody) }),
    { mode: 0o600 }
  );
  assert.deepEqual(index.read(), legacyBody);
  const markedBody = {
    schemaVersion: 1,
    records: [record],
    current: [
      { sourceId: receipt.sourceId, revision: record.revision, commandId: record.commandId },
    ],
  };
  writeFileSync(
    join(root, 'runtime-sources', 'index.json'),
    JSON.stringify({ ...markedBody, digest: runtimeDigest(markedBody) }),
    { mode: 0o600 }
  );
  assert.throws(() => new FileRuntimeSourceIndex(root, () => {}, true).read(), { code: 'held' });
});

/** Actual installed Host profile, writer, Header and publisher; inert fixture bytes never launch. */
function installedSourceFixture(t: TestContext, closeHeld = false,
  admission: Pick<RuntimeSourceIndexOptions, 'assertRuntimeTransport'> = {}) {
  const base = fixture('codex'),
    previous = base.profile.management![0]!;
  base.profile.management = [
    providerManagementProfileSchema.parse({
      provider: 'opencode',
      profileId: previous.profileId,
      configRevision: previous.configRevision,
      accountBinding: previous.accountBinding,
      cwd: base.root,
      executable: base.original,
      environment: previous.environment,
      endpoint: 'http://127.0.0.1:32123',
      timeoutMs: 1000,
    }),
  ];
  const profile = teamHostProfileSchema.parse(base.profile);
  let lease = acquireProfileWriterLease(base.root);
  const assertWriter = () => lease.assertCurrent();
  const authority = {
    version: 1 as const,
    kind: 'host-profile' as const,
    owner: {
      ownerId: profile.owner.ownerId,
      profileId: profile.owner.profileId,
      storageRoot: base.root,
    },
    slot: { runtimeId: 'opencode' as const, managementSlot: 0, profileId: previous.profileId },
  };
  const grantFor = (contextId = base.grant.contextId, projectPath: string | null = base.root) =>
    protectedRuntimeSourceGrantSchema.parse({
      ...base.grant,
      runtimeId: 'opencode',
      contextId,
      projectPath,
      targetId: runtimeSourceFamilyAddress(authority, { contextId, projectPath }).sourceId,
      sourceAuthority: { version: 1, kind: 'host-profile' },
    });
  const grant = grantFor(),
    commands = new FileManagementCommandStore(base.root);
  let nativeRuns = 0,
    nativeCloses = 0;
  function open(ownedLease: typeof lease) {
    const current = () => ownedLease.assertCurrent();
    const issuer = installRuntimeSourceAuthority(profile, ownedLease, {
      kind: 'programmatic-host-profile',
    });
    const identity = new ManagementFingerprintIdentity(
      base.root,
      { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId },
      current,
      commands,
      () => owner.assertFingerprintIdentityCreationEligible()
    );
    const owner: RuntimeSourceIndex = new RuntimeSourceIndex(profile, current, {
      sourceAuthority: issuer,
      captureFingerprintIdentity: () => identity.capture(),
      captureOriginalFingerprintIdentity: (saved) => identity.captureOriginal(saved),
      ...admission,
      createNativeCheck: (_seed, candidate, isCurrent) => ({
        run: async () => {
          assert.equal(isCurrent(), true);
          nativeRuns++;
          assert.ok(candidate.nativeCli);
          return { nativeVersion: candidate.nativeCli.version };
        },
        close: async () => {
          nativeCloses++;
          return true;
        },
      }),
    });
    return { owner, identity };
  }
  let epoch = open(lease);
  t.after(async () => {
    try {
      if (closeHeld) await assert.rejects(epoch.owner.close(), { code: 'held' });
      else await epoch.owner.close();
    } finally {
      lease.release();
      rmSync(base.root, { recursive: true, force: true });
    }
  });
  const candidate: RuntimeSourceCandidate = { sourceKind: 'captured', executable: base.original };
  return {
    ...base,
    profile,
    get owner() {
      return epoch.owner;
    },
    grant,
    grantFor,
    commands,
    candidate,
    get identity() {
      return epoch.identity;
    },
    async restart(beforeOpen?: () => void) {
      await epoch.owner.close();
      lease.release();
      lease = acquireProfileWriterLease(base.root);
      beforeOpen?.();
      epoch = open(lease);
    },
    records: () => new FileRuntimeSourceIndex(base.root, assertWriter).read(),
    commandBytes: (id: string) =>
      readFileSync(join(base.root, 'management-commands', managementDigest(id) + '.json'), 'utf8'),
    nativeRuns: () => nativeRuns,
    nativeCloses: () => nativeCloses,
    headerPath: join(base.root, '.host-fingerprint-identity.json'),
  };
}

test('qualified V1 source projections retain the actual CLI version after an owner restart', async (t) => {
  const f = installedSourceFixture(t);
  const seed = f.profile.management![0]!;
  const recipe = runtimeMemberProfileSchema.parse({
    ...f.profile.runtime!.members[0]!,
    provider: 'opencode',
    protocolRevision: '1.19.4',
    endpoint: 'http://127.0.0.1:19182',
    environment: {
      HOME: f.root,
      PATH: '/usr/bin:/bin',
      XDG_CONFIG_HOME: f.root,
      XDG_DATA_HOME: f.root,
      XDG_CACHE_HOME: f.root,
    },
    nativeOptions: { providerId: 'TEST-provider', agent: 'TEST-agent' },
  });
  assert.ok(recipe.provider === 'opencode');
  const candidate: RuntimeSourceCandidate = {
    sourceKind: 'app-managed',
    executable: f.replacement,
    nativeCli: { executable: f.replacement, version: '1.19.5', generation: 'v1' },
  };
  const selected = await f.owner.publish(
    {
      grant: f.grant,
      commandId: 'TEST-v1-compatible-update',
      expectedRevision: (await f.owner.current({ grant: f.grant })).revision,
      candidate,
    },
    () => {}
  );
  assert.equal(selected.phase, 'published');
  assert.equal(selected.selection?.cliVersion, '1.19.5');
  const resolved = resolveRuntimeSourceRecipe(f.records().records[0]!, seed, recipe);
  assert.ok(resolved.provider === 'opencode');
  assert.equal(resolved.protocolRevision, '1.19.5');
  assert.deepEqual(resolved.executable, f.replacement);
  assert.equal(recipe.protocolRevision, '1.19.4', 'the captured base recipe stays immutable');

  await f.restart();
  assert.equal((await f.owner.retained({ grant: f.grant })).length, 2);
  assert.deepEqual(resolveRuntimeSourceRecipe(f.records().records[0]!, seed, recipe), resolved);
  await assert.rejects(
    f.owner.publish(
      {
        grant: f.grant,
        commandId: 'TEST-v1-too-old',
        expectedRevision: selected.selection!.revision,
        candidate: { ...candidate, nativeCli: { ...candidate.nativeCli!, version: '1.15.9' } },
      },
      () => assert.fail('unsupported V1 cannot admit')
    ),
    { reason: 'unqualified-version' }
  );
  assert.equal((await f.owner.current({ grant: f.grant })).revision, selected.selection!.revision);
  assert.equal(f.nativeRuns(), 1, 'cold recovery and unsupported updates do not repeat native work');
});

test('installed OpenCode source publishes actual paired F/R/C while metadata stays cold', async (t) => {
  const f = installedSourceFixture(t),
    createSeed = PreparedRuntimeSourceSeed.create,
    createCandidate = PreparedRuntimeSourceSeed.prototype.prepareCandidate;
  let seedJobs = 0,
    candidateJobs = 0;
  t.mock.method(PreparedRuntimeSourceSeed, 'create', (...args: Parameters<typeof createSeed>) => {
    seedJobs++;
    return createSeed(...args);
  });
  t.mock.method(
    PreparedRuntimeSourceSeed.prototype,
    'prepareCandidate',
    function (this: PreparedRuntimeSourceSeed, ...args: Parameters<typeof createCandidate>) {
      candidateJobs++;
      return createCandidate.apply(this, args);
    }
  );
  const empty = await f.owner.current({ grant: f.grant });
  assert.equal(empty.revision, sourceAuthority.emptyRuntimeSourceRevision(f.grant.targetId));
  assert.equal(await f.owner.lookup({ grant: f.grant, commandId: 'TEST-absent' }), null);
  assert.equal(
    await f.owner.recover({ grant: f.grant }, () => assert.fail('absence cannot admit')),
    null
  );
  assert.equal(existsSync(f.headerPath), false);
  assert.deepEqual([seedJobs, candidateJobs, f.nativeRuns()], [0, 0, 0]);
  assert.equal((await f.owner.retained({ grant: f.grant })).length, 1);
  assert.equal(existsSync(f.headerPath), true);
  assert.deepEqual([seedJobs, candidateJobs, f.nativeRuns()], [1, 0, 0]);
  const { sourceAuthority: _marker, ...unmarked } = f.grant;
  await assert.rejects(
    f.owner.publish(
      {
        grant: unmarked,
        commandId: 'TEST-omitted-marker',
        expectedRevision: empty.revision,
        candidate: f.candidate,
      },
      () => assert.fail('omitted marker cannot admit')
    )
  );
  const first = await f.owner.publish(
    {
      grant: f.grant,
      commandId: 'TEST-actual-pair',
      expectedRevision: empty.revision,
      candidate: f.candidate,
    },
    () => {}
  );
  assert.equal(first.phase, 'published');
  const saved = f.commands.read(first.commandId);
  assert.ok(saved?.kind === 'runtime.source' && saved.publicationJson && 'sourceIdentity' in saved);
  const input = protectedRuntimeSourceInputSchema.parse(JSON.parse(saved.publicationJson));
  const firstRecord = f.records().records[0]!;
  assert.deepEqual(input.predecessor, { kind: 'seed' });
  assert.equal(saved.fingerprint, sourceAuthority.protectedRuntimeSourceFingerprint(input));
  assert.equal(saved.revision, sourceAuthority.protectedRuntimeSourceRevision(input));
  assert.equal(firstRecord.revision, saved.revision);
  assert.equal(f.records().schemaVersion, 2);
  assert.equal('sourceIdentity' in firstRecord, true);
  assert.deepEqual(Reflect.get(firstRecord, 'sourceIdentity'), saved.sourceIdentity);
  assert.deepEqual(saved.sourceIdentity, input.sourceIdentity);
  assert.deepEqual(
    saved.sourceIdentity.fingerprintKdf,
    f.identity.captureOriginal(saved).value.fingerprintKdf
  );
  assert.deepEqual([seedJobs, candidateJobs, f.nativeRuns()], [1, 1, 0]);
  const before = f.commandBytes(first.commandId);
  assert.equal((await f.owner.current({ grant: f.grant })).revision, firstRecord.revision);
  assert.equal(
    (await f.owner.lookup({ grant: f.grant, commandId: first.commandId }))?.phase,
    'published'
  );
  assert.equal((await f.owner.retained({ grant: f.grant })).length, 2);
  const replay = await f.owner.publish(
    {
      grant: f.grant,
      commandId: first.commandId,
      expectedRevision: empty.revision,
      candidate: f.candidate,
    },
    () => assert.fail('replay cannot readmit')
  );
  assert.deepEqual(replay, first);
  assert.equal(f.commandBytes(first.commandId), before);
  assert.deepEqual([seedJobs, candidateJobs], [1, 1]);
  const second = await f.owner.publish(
    {
      grant: f.grant,
      commandId: 'TEST-actual-next',
      expectedRevision: firstRecord.revision,
      candidate: { ...f.candidate, sourceKind: 'app-managed' },
    },
    () => {}
  );
  const nextSaved = f.commands.read(second.commandId);
  assert.ok(
    nextSaved?.kind === 'runtime.source' &&
      nextSaved.publicationJson &&
      'sourceIdentity' in nextSaved
  );
  const next = protectedRuntimeSourceInputSchema.parse(JSON.parse(nextSaved.publicationJson));
  assert.deepEqual(next.predecessor, {
    kind: 'protected',
    sourceId: f.grant.targetId,
    revision: firstRecord.revision,
    commandId: first.commandId,
  });
  assert.equal(next.sourceIdentity.selectionDigest, input.sourceIdentity.selectionDigest);
  assert.notEqual(
    next.sourceIdentity.candidateFingerprint,
    input.sourceIdentity.candidateFingerprint
  );
  assert.equal(nextSaved.revision, sourceAuthority.protectedRuntimeSourceRevision(next));
  assert.deepEqual([seedJobs, candidateJobs, f.records().records.length], [1, 2, 2]);
  const retainedBytes = readFileSync(join(f.root, 'runtime-sources', 'index.json'), 'utf8');
  const readIdentity = PreparedRuntimeSourceSeed.prototype.candidateIdentity;
  const warmReads = new Map<PreparedRuntimeSourceCandidate, number>();
  const observation = t.mock.method(PreparedRuntimeSourceSeed.prototype, 'candidateIdentity',
    function (this: PreparedRuntimeSourceSeed, ...args: Parameters<typeof readIdentity>) {
      warmReads.set(args[0], (warmReads.get(args[0]) ?? 0) + 1);
      return readIdentity.apply(this, args);
    });
  let warm: RuntimeSourceSummary[];
  try { warm = await f.owner.retained({ grant: f.grant }); }
  finally { observation.mock.restore(); }
  assert.equal(warm.length, 3);
  assert.deepEqual([...warmReads.values()], [1, 1],
    'each selected published C is checked once without recursively consuming older C');
  assert.deepEqual([seedJobs, candidateJobs, f.nativeRuns()], [1, 2, 0]);
  assert.equal(readFileSync(join(f.root, 'runtime-sources', 'index.json'), 'utf8'), retainedBytes);
  await f.restart();
  const retained = await f.owner.retained({ grant: f.grant });
  assert.deepEqual(retained, warm);
  assert.equal(retained.length, 3);
  assert.deepEqual(
    [seedJobs, candidateJobs, f.nativeRuns()],
    [2, 4, 0],
    'cold retained() qualifies the selected actual seed and both actual candidates'
  );
  assert.deepEqual(await f.owner.retained({ grant: f.grant }), retained);
  assert.deepEqual(
    [seedJobs, candidateJobs, f.nativeRuns()],
    [2, 4, 0],
    'warm retained() reuses only actual completed original material'
  );
  assert.equal(readFileSync(join(f.root, 'runtime-sources', 'index.json'), 'utf8'), retainedBytes);
});

for (const loss of ['selected-candidate', 'selected-seed', 'ancestor-before-publication',
  'ancestor-after-publication'] as const) {
  test(`published source purpose preserves ${loss} original semantics`, async (t) => {
    const f = installedSourceFixture(t);
    const create = PreparedRuntimeSourceSeed.create;
    const prepare = PreparedRuntimeSourceSeed.prototype.prepareCandidate;
    let rawSeed: Parameters<typeof create>[0] | undefined, seedJobs = 0;
    const originals: {
      owner: PreparedRuntimeSourceSeed;
      proof: PreparedRuntimeSourceCandidate;
      grant: Parameters<typeof prepare>[0];
      candidate: Parameters<typeof prepare>[1];
    }[] = [];
    let beforeSecondReturn: (() => void) | undefined;
    t.mock.method(PreparedRuntimeSourceSeed, 'create', (...args: Parameters<typeof create>) => {
      rawSeed = args[0]; seedJobs++; return create(...args);
    });
    t.mock.method(PreparedRuntimeSourceSeed.prototype, 'prepareCandidate',
      async function (this: PreparedRuntimeSourceSeed, ...args: Parameters<typeof prepare>) {
        const proof = await prepare.apply(this, args);
        originals.push({ owner: this, proof, grant: args[0], candidate: args[1] });
        if (originals.length === 2) beforeSecondReturn?.();
        return proof;
      });
    const publish = (commandId: string, expectedRevision: string) => f.owner.publish({
      grant: f.grant, commandId, expectedRevision, candidate: f.candidate,
    }, () => {});
    const poisonCandidate = (original: (typeof originals)[number]) => {
      const input = structuredClone(original.candidate);
      original.candidate.sourceKind = input.sourceKind === 'path' ? 'override' : 'path';
      try {
        assert.throws(() => original.owner.candidateIdentity(original.proof, original.grant, input),
          { code: 'held' });
      } finally { original.candidate.sourceKind = input.sourceKind; }
      assert.throws(() => original.owner.candidateIdentity(original.proof, original.grant, input),
        { code: 'held' }, 'restoring raw bytes cannot revive the observed nominal loss');
    };
    const first = await publish('TEST-purpose-A',
      (await f.owner.current({ grant: f.grant })).revision);
    assert.equal(first.phase, 'published');
    assert.ok(first.selection && originals[0]);
    const firstBytes = f.commandBytes(first.commandId);
    const headerBytes = readFileSync(f.headerPath);
    const indexPath = join(f.root, 'runtime-sources', 'index.json');
    if (loss === 'ancestor-before-publication') {
      const indexBytes = readFileSync(indexPath);
      beforeSecondReturn = () => poisonCandidate(originals[0]!);
      await assert.rejects(publish('TEST-purpose-B', first.selection.revision), { code: 'held' });
      assert.equal(f.commands.read('TEST-purpose-B'), undefined);
      assert.deepEqual(readFileSync(indexPath), indexBytes);
      assert.equal(f.commandBytes(first.commandId), firstBytes);
      assert.deepEqual(readFileSync(f.headerPath), headerBytes);
      assert.deepEqual([seedJobs, originals.length, f.nativeRuns()], [1, 2, 0]);
      return;
    }
    const second = await publish('TEST-purpose-B', first.selection.revision);
    assert.equal(second.phase, 'published');
    assert.ok(second.selection && originals[1]);
    const secondBytes = f.commandBytes(second.commandId);
    const records = f.records().records, indexBytes = readFileSync(indexPath);
    if (loss === 'selected-seed') {
      assert.ok(rawSeed);
      const original = rawSeed.environment.TEST_AUTH_VALUE;
      assert.equal(typeof original, 'string');
      rawSeed.environment.TEST_AUTH_VALUE = 'TEST-changed-original-seed';
      try { assert.throws(() => originals[1]!.owner.assertCurrent(), { code: 'held' }); }
      finally { rawSeed.environment.TEST_AUTH_VALUE = original!; }
      assert.throws(() => originals[1]!.owner.assertCurrent(), { code: 'held' });
    } else poisonCandidate(originals[loss === 'selected-candidate' ? 1 : 0]!);
    const next = publish('TEST-purpose-C', second.selection.revision);
    if (loss === 'ancestor-after-publication') {
      assert.equal((await next).phase, 'published',
        'published B keeps its own C without consuming an older nominal-only A proof');
      assert.deepEqual(f.records().records.slice(0, 2), records);
      assert.equal(f.records().records.length, 3);
      assert.throws(() => originals[0]!.owner.candidateIdentity(originals[0]!.proof,
        originals[0]!.grant, originals[0]!.candidate), { code: 'held' });
      assert.deepEqual([seedJobs, originals.length, f.nativeRuns()], [1, 3, 0]);
    } else {
      await assert.rejects(next, { code: 'held' });
      assert.equal(f.commands.read('TEST-purpose-C'), undefined);
      assert.deepEqual(readFileSync(indexPath), indexBytes);
      assert.deepEqual(f.records().records, records);
      assert.deepEqual([seedJobs, originals.length, f.nativeRuns()], [1, 2, 0]);
    }
    assert.equal(f.commandBytes(first.commandId), firstBytes);
    assert.equal(f.commandBytes(second.commandId), secondBytes);
    assert.deepEqual(readFileSync(f.headerPath), headerBytes);
  });
}

test('live publication keeps late ancestor custody loss after exact receipt restoration', async (t) => {
  const f = installedSourceFixture(t, true);
  const publish = (commandId: string, expectedRevision: string) => f.owner.publish({
    grant: f.grant, commandId, expectedRevision, candidate: f.candidate,
  }, () => {});
  const first = await publish('TEST-late-custody-A',
    (await f.owner.current({ grant: f.grant })).revision);
  assert.equal(first.phase, 'published');
  assert.ok(first.selection);
  const second = await publish('TEST-late-custody-B', first.selection.revision);
  assert.equal(second.phase, 'published');
  assert.ok(second.selection);
  const saved = f.commands.read(first.commandId);
  assert.ok(saved?.kind === 'runtime.source' && saved.phase === 'published');
  const firstBytes = f.commandBytes(first.commandId), secondBytes = f.commandBytes(second.commandId);
  const headerBytes = readFileSync(f.headerPath), records = f.records().records;
  let lateRead: Promise<RuntimeSourcePublication | null> | undefined, admissions = 0;
  await assert.rejects(f.owner.publish({
    grant: f.grant, commandId: 'TEST-late-custody-C',
    expectedRevision: second.selection.revision, candidate: f.candidate,
  }, () => {
    admissions++;
    f.commands.write({ ...saved, phase: 'held', resourceHeld: false, reason: 'source-changed' });
    try {
      // This real lookup records original custody loss before its first asynchronous boundary.
      lateRead = f.owner.lookup({ grant: f.grant, commandId: first.commandId });
      void lateRead.catch(() => {});
    } finally {
      writeFileSync(join(f.root, 'management-commands', managementDigest(first.commandId) + '.json'),
        firstBytes, { mode: 0o600 });
    }
  }), { code: 'held' });
  assert.equal(admissions, 1, 'the original closing boundary was actually reached');
  assert.ok(lateRead);
  await assert.rejects(lateRead, { code: 'held' });
  const pending = f.commands.read('TEST-late-custody-C');
  assert.ok(pending?.kind === 'runtime.source');
  assert.notEqual(pending.phase, 'published', 'late original loss cannot publish an ACK');
  assert.equal(pending.resourceHeld, false);
  assert.equal(f.records().records.length, 3, 'the pre-ACK physical publication remains owned');
  assert.deepEqual(f.records().records.slice(0, 2), records);
  assert.equal(f.commandBytes(first.commandId), firstBytes);
  assert.equal(f.commandBytes(second.commandId), secondBytes);
  assert.deepEqual(readFileSync(f.headerPath), headerBytes);
  assert.deepEqual([f.nativeRuns(), f.nativeCloses()], [0, 0]);
});

test('installed source joins one actual candidate and blocks conflicting same-family placements', async (t) => {
  const f = installedSourceFixture(t),
    entered = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  const create = PreparedRuntimeSourceSeed.create;
  let seedJobs = 0;
  t.mock.method(PreparedRuntimeSourceSeed, 'create', async (...args: Parameters<typeof create>) => {
    seedJobs++;
    entered.resolve();
    await release.promise;
    return create(...args);
  });
  const initial = await f.owner.current({ grant: f.grant });
  const candidate = {
    ...f.candidate,
    sourceKind: 'app-managed' as const,
    nativeCli: { executable: f.original, version: '1.16.0', generation: 'v1' as const },
  };
  const input = {
    grant: f.grant,
    commandId: 'TEST-one-actual-source',
    expectedRevision: initial.revision,
    candidate,
  };
  let admissions = 0;
  const first = f.owner.publish(input, () => {
    admissions++;
  });
  void first.catch(() => {});
  let duplicate: Promise<RuntimeSourcePublication> | undefined;
  try {
    await Promise.race([
      entered.promise,
      first.then(() => assert.fail('actual preparation barrier was bypassed')),
    ]);
    const equivalent = structuredClone(f.grant);
    equivalent.teamScopes.push({ ...equivalent.teamScopes[0]! });
    duplicate = f.owner.publish(
      {
        grant: equivalent,
        commandId: input.commandId,
        expectedRevision: input.expectedRevision,
        nativeSelection: { sourceKind: candidate.sourceKind, nativeCli: candidate.nativeCli },
      },
      () => assert.fail('duplicate cannot admit twice')
    );
    assert.equal(duplicate, first);
    await assert.rejects(
      f.owner.publish({ ...input, expectedRevision: '0'.repeat(64) }, () =>
        assert.fail('conflict cannot admit')
      ),
      { code: 'conflict' }
    );
    const other = f.grantFor('TEST-other-placement', null);
    await assert.rejects(f.owner.current({ grant: other }), { code: 'held' });
    await assert.rejects(
      f.owner.publish(
        {
          ...input,
          grant: other,
          commandId: 'TEST-blocked-placement',
          expectedRevision: sourceAuthority.emptyRuntimeSourceRevision(other.targetId),
        },
        () => assert.fail('family debt cannot admit')
      )
    );
    assert.equal(f.commands.read('TEST-blocked-placement'), undefined);
  } finally {
    release.resolve();
  }
  assert.equal((await first).phase, 'published');
  assert.deepEqual(await duplicate, await first);
  assert.deepEqual([seedJobs, admissions, f.nativeRuns(), f.nativeCloses()], [1, 1, 1, 1]);
  assert.equal(
    (await f.owner.current({ grant: f.grantFor('TEST-other-placement', null) })).revision,
    sourceAuthority.emptyRuntimeSourceRevision(f.grantFor('TEST-other-placement', null).targetId)
  );
});

test('indexed source without admission ACK recovers exact original without repeating native work', async (t) => {
  const f = installedSourceFixture(t),
    initial = await f.owner.current({ grant: f.grant });
  const input = {
    grant: f.grant,
    commandId: 'TEST-index-without-ack',
    expectedRevision: initial.revision,
    candidate: {
      ...f.candidate,
      nativeCli: { executable: f.original, version: '1.16.0', generation: 'v1' as const },
    },
  };
  const lost = new Error('TEST admission stopped before publication ACK');
  await assert.rejects(
    f.owner.publish(input, () => {
      throw lost;
    }),
    (error) => error === lost
  );
  assert.equal(f.records().records.length, 1);
  const saved = f.commands.read(input.commandId);
  assert.ok(saved?.kind === 'runtime.source');
  assert.equal(saved.phase, 'verified');
  assert.equal(saved.resourceHeld, false);
  assert.equal(
    (await f.owner.lookup({ grant: f.grant, commandId: input.commandId }))?.phase,
    'verified'
  );
  await assert.rejects(f.owner.current({ grant: f.grant }), { code: 'held' });
  await assert.rejects(
    f.owner.publish({ ...input, commandId: 'TEST-ack-bypass' }, () =>
      assert.fail('index is not an acknowledgement')
    ),
    { code: 'held' }
  );
  assert.equal(f.commands.read('TEST-ack-bypass'), undefined);
  let admissions = 0;
  const recovered = await f.owner.recover({ grant: f.grant }, () => {
    admissions++;
  });
  assert.equal(recovered?.phase, 'published');
  assert.equal(recovered?.commandId, input.commandId);
  assert.equal(f.records().records.length, 1);
  assert.deepEqual([admissions, f.nativeRuns(), f.nativeCloses()], [1, 1, 1]);
  assert.equal((await f.owner.current({ grant: f.grant })).revision, saved.revision);
});

test('copied actual candidate proof cannot authorize a changed source candidate or append another command', async (t) => {
  const f = installedSourceFixture(t),
    prepare = PreparedRuntimeSourceSeed.prototype.prepareCandidate;
  let captured: Awaited<ReturnType<typeof prepare>> | undefined,
    copy = false;
  t.mock.method(
    PreparedRuntimeSourceSeed.prototype,
    'prepareCandidate',
    async function (this: PreparedRuntimeSourceSeed, ...args: Parameters<typeof prepare>) {
      if (copy) {
        assert.ok(captured);
        return captured;
      }
      captured = await prepare.apply(this, args);
      return captured;
    }
  );
  const first = await f.owner.publish(
    {
      grant: f.grant,
      commandId: 'TEST-proof-original',
      expectedRevision: (await f.owner.current({ grant: f.grant })).revision,
      candidate: f.candidate,
    },
    () => {}
  );
  assert.ok(first.selection);
  copy = true;
  await assert.rejects(
    f.owner.publish(
      {
        grant: f.grant,
        commandId: 'TEST-proof-copy',
        expectedRevision: first.selection.revision,
        candidate: { ...f.candidate, sourceKind: 'app-managed' },
      },
      () => assert.fail('a real proof for another candidate is not authority')
    ),
    { code: 'held' }
  );
  assert.equal(f.commands.read('TEST-proof-copy'), undefined);
  assert.equal(f.records().records.length, 1);
  assert.equal(f.nativeRuns(), 0);
  assert.deepEqual(
    await f.owner.publish(
      {
        grant: f.grant,
        commandId: first.commandId,
        expectedRevision: f.records().records[0]!.previousRevision,
        candidate: f.candidate,
      },
      () => assert.fail('a foreign candidate cannot retire or readmit the original')
    ),
    first
  );
});

test('cold completed source and configuration replays read exact ACKs without new material or admission', async (t) => {
  const f = installedSourceFixture(t);
  const input = {
    grant: f.grant,
    commandId: 'TEST-cold-completed-ack',
    expectedRevision: (await f.owner.current({ grant: f.grant })).revision,
    candidate: {
      ...f.candidate,
      nativeCli: { executable: f.original, version: '1.16.0', generation: 'v1' as const },
    },
  };
  let admissions = 0;
  const published = await f.owner.publish(input, () => {
    admissions++;
  });
  assert.equal(published.phase, 'published');
  assert.ok(published.selection);
  const configuration = {
    grant: f.grant,
    commandId: 'TEST-cold-configuration-ack',
    expectedRevision: published.selection.revision,
    openCodePreferences: { defaultModelId: null, modelLimitOverrides: {} },
  };
  const configured = await f.owner.refreshConfiguration(configuration, () => {
    admissions++;
  });
  assert.equal(configured.phase, 'published');
  assert.ok(configured.selection);
  const receiptBytes = f.commandBytes(input.commandId),
    configurationBytes = f.commandBytes(configuration.commandId),
    indexPath = join(f.root, 'runtime-sources', 'index.json'),
    indexBytes = readFileSync(indexPath, 'utf8'),
    headerBytes = readFileSync(f.headerPath, 'utf8'),
    nativeRuns = f.nativeRuns(),
    nativeCloses = f.nativeCloses();
  const create = PreparedRuntimeSourceSeed.create,
    prepare = PreparedRuntimeSourceSeed.prototype.prepareCandidate,
    original = PreparedRuntimeSourceCandidate.prepareOriginalPredecessor;
  let seeds = 0,
    candidates = 0,
    predecessors = 0;
  t.mock.method(PreparedRuntimeSourceSeed, 'create', (...args: Parameters<typeof create>) => {
    seeds++;
    return create(...args);
  });
  t.mock.method(
    PreparedRuntimeSourceSeed.prototype,
    'prepareCandidate',
    function (this: PreparedRuntimeSourceSeed, ...args: Parameters<typeof prepare>) {
      candidates++;
      return prepare.apply(this, args);
    }
  );
  t.mock.method(
    PreparedRuntimeSourceCandidate,
    'prepareOriginalPredecessor',
    (...args: Parameters<typeof original>) => {
      predecessors++;
      return original(...args);
    }
  );
  await f.restart();
  assert.equal((await f.owner.current({ grant: f.grant })).revision, configured.selection.revision);
  assert.equal(
    (await f.owner.lookup({ grant: f.grant, commandId: input.commandId }))?.phase,
    'published'
  );
  assert.deepEqual(
    await f.owner.publish(input, () => {
      admissions++;
    }),
    published
  );
  assert.deepEqual(
    await f.owner.refreshConfiguration(configuration, () => {
      admissions++;
    }),
    configured
  );
  await assert.rejects(
    f.owner.publish({ ...input, expectedRevision: '0'.repeat(64) }, () => {
      assert.fail('a conflicting completed command cannot admit');
    }),
    { code: 'conflict' }
  );
  await assert.rejects(
    f.owner.refreshConfiguration(
      {
        ...configuration,
        openCodePreferences: {
          defaultModelId: 'TEST-provider/TEST-other',
          modelLimitOverrides: {},
        },
      },
      () => assert.fail('changed original preferences cannot admit')
    ),
    { code: 'conflict' }
  );
  const { openCodePreferences: _preferences, ...withoutPreferences } = configuration;
  await assert.rejects(
    f.owner.refreshConfiguration(withoutPreferences, () =>
      assert.fail('the actual predecessor did not provide the original preference override')
    ),
    { code: 'conflict' }
  );
  await assert.rejects(
    f.owner.refreshConfiguration(
      { ...configuration, commandId: input.commandId, expectedRevision: input.expectedRevision },
      () => assert.fail('a source installation is not an original configuration command')
    ),
    { code: 'conflict' }
  );
  assert.deepEqual([seeds, candidates, predecessors, admissions], [0, 0, 0, 2]);
  assert.deepEqual([f.nativeRuns(), f.nativeCloses()], [nativeRuns, nativeCloses]);
  assert.equal(f.commandBytes(input.commandId), receiptBytes);
  assert.equal(f.commandBytes(configuration.commandId), configurationBytes);
  assert.equal(readFileSync(indexPath, 'utf8'), indexBytes);
  assert.equal(readFileSync(f.headerPath, 'utf8'), headerBytes);
  rmSync(f.headerPath);
  await assert.rejects(
    f.owner.refreshConfiguration(configuration, () =>
      assert.fail('a completed original still requires its actual existing Header')
    ),
    { code: 'held' }
  );
  assert.deepEqual([seeds, candidates, predecessors, admissions], [0, 0, 0, 2]);
  assert.equal(existsSync(f.headerPath), false);
});

test('cold append qualifies the actual predecessor C before preparing a new source', async (t) => {
  const f = installedSourceFixture(t);
  const first = await f.owner.publish(
    {
      grant: f.grant,
      commandId: 'TEST-cold-predecessor-original',
      expectedRevision: (await f.owner.current({ grant: f.grant })).revision,
      candidate: f.candidate,
    },
    () => {}
  );
  const saved = f.commands.read(first.commandId);
  assert.ok(saved?.kind === 'runtime.source' && saved.publicationJson && 'sourceIdentity' in saved);
  const input = protectedRuntimeSourceInputSchema.parse(JSON.parse(saved.publicationJson));
  const changed = protectedRuntimeSourceInputSchema.parse({
    ...input,
    candidate: { ...input.candidate, sourceKind: 'app-managed' },
  });
  assert.equal(sourceAuthority.protectedRuntimeSourceFingerprint(changed), saved.fingerprint);
  assert.equal(sourceAuthority.protectedRuntimeSourceRevision(changed), saved.revision);
  const create = PreparedRuntimeSourceSeed.create,
    prepare = PreparedRuntimeSourceSeed.prototype.prepareCandidate,
    original = PreparedRuntimeSourceCandidate.prepareOriginalPredecessor;
  let seeds = 0,
    candidates = 0,
    predecessors = 0;
  t.mock.method(PreparedRuntimeSourceSeed, 'create', (...args: Parameters<typeof create>) => {
    seeds++;
    return create(...args);
  });
  t.mock.method(
    PreparedRuntimeSourceSeed.prototype,
    'prepareCandidate',
    function (this: PreparedRuntimeSourceSeed, ...args: Parameters<typeof prepare>) {
      candidates++;
      return prepare.apply(this, args);
    }
  );
  t.mock.method(
    PreparedRuntimeSourceCandidate,
    'prepareOriginalPredecessor',
    (...args: Parameters<typeof original>) => {
      predecessors++;
      return original(...args);
    }
  );
  const indexPath = join(f.root, 'runtime-sources', 'index.json');
  await f.restart(() => {
    const index = f.records();
    const record = protectedRuntimeSourceRecordSchema.parse({
      ...index.records[0],
      candidate: changed.candidate,
    });
    const receipt = { ...saved, publicationJson: JSON.stringify(changed) };
    assert.deepEqual(readStoredProtectedRuntimeSourcePublication(receipt, record), changed);
    f.commands.write(receipt);
    const next = { ...index, records: [record] };
    writeFileSync(indexPath, JSON.stringify({ ...next, digest: runtimeDigest(next) }), {
      mode: 0o600,
    });
  });
  assert.equal((await f.owner.current({ grant: f.grant })).revision, saved.revision);
  assert.deepEqual([seeds, candidates, predecessors], [0, 0, 0]);
  const receiptBytes = f.commandBytes(first.commandId),
    indexBytes = readFileSync(indexPath, 'utf8'),
    headerBytes = readFileSync(f.headerPath, 'utf8');
  await assert.rejects(
    f.owner.publish(
      {
        grant: f.grant,
        commandId: 'TEST-cold-predecessor-refusal',
        expectedRevision: saved.revision,
        candidate: f.candidate,
      },
      () => assert.fail('a mismatched historical C cannot admit a successor')
    ),
    { code: 'held' }
  );
  assert.deepEqual([seeds, candidates, predecessors, f.nativeRuns()], [0, 0, 1, 0]);
  assert.equal(f.commands.read('TEST-cold-predecessor-refusal'), undefined);
  assert.equal(f.commandBytes(first.commandId), receiptBytes);
  assert.equal(readFileSync(indexPath, 'utf8'), indexBytes);
  assert.equal(readFileSync(f.headerPath, 'utf8'), headerBytes);
});

test('cold predecessor proof checks only its original and cannot become fresh source authority', async (t) => {
  const f = installedSourceFixture(t);
  const first = await f.owner.publish(
    {
      grant: f.grant,
      commandId: 'TEST-predecessor-purpose-original',
      expectedRevision: (await f.owner.current({ grant: f.grant })).revision,
      candidate: f.candidate,
    },
    () => {}
  );
  const saved = f.commands.read(first.commandId);
  assert.ok(saved?.kind === 'runtime.source' && saved.publicationJson && 'sourceIdentity' in saved);
  const input = protectedRuntimeSourceInputSchema.parse(JSON.parse(saved.publicationJson));
  const prepareOriginal = PreparedRuntimeSourceCandidate.prepareOriginalPredecessor,
    prepareSeed = PreparedRuntimeSourceSeeds.prototype.prepare,
    createSeed = PreparedRuntimeSourceSeed.create,
    prepareCandidate = PreparedRuntimeSourceSeed.prototype.prepareCandidate;
  let predecessor:
    | {
        proof: PreparedRuntimeSourceCandidate;
        input: Parameters<typeof prepareOriginal>[0];
        header: Parameters<typeof prepareOriginal>[1];
      }
    | undefined;
  const observed: { proofs?: PreparedRuntimeSourceSeeds } = {};
  let fresh: PreparedRuntimeSourceCandidate | undefined,
    seeds = 0,
    candidates = 0,
    predecessors = 0;
  t.mock.method(
    PreparedRuntimeSourceCandidate,
    'prepareOriginalPredecessor',
    async (...args: Parameters<typeof prepareOriginal>) => {
      predecessors++;
      const proof = await prepareOriginal(...args);
      predecessor = { proof, input: args[0], header: args[1] };
      return proof;
    }
  );
  t.mock.method(
    PreparedRuntimeSourceSeeds.prototype,
    'prepare',
    function (this: PreparedRuntimeSourceSeeds, ...args: Parameters<typeof prepareSeed>) {
      observed.proofs = this;
      return prepareSeed.apply(this, args);
    }
  );
  t.mock.method(PreparedRuntimeSourceSeed, 'create', (...args: Parameters<typeof createSeed>) => {
    seeds++;
    return createSeed(...args);
  });
  t.mock.method(
    PreparedRuntimeSourceSeed.prototype,
    'prepareCandidate',
    async function (this: PreparedRuntimeSourceSeed, ...args: Parameters<typeof prepareCandidate>) {
      candidates++;
      fresh = await prepareCandidate.apply(this, args);
      return fresh;
    }
  );
  await f.restart();
  const second = await f.owner.publish(
    {
      grant: f.grant,
      commandId: 'TEST-predecessor-purpose-next',
      expectedRevision: saved.revision,
      candidate: f.candidate,
    },
    () => {}
  );
  assert.equal(second.phase, 'published');
  assert.deepEqual([seeds, candidates, predecessors], [1, 1, 1]);
  const proofs = observed.proofs;
  assert.ok(predecessor && proofs && fresh);
  const seed = f.profile.management![0]!;
  const current = proofs.current(seed, input.sourceIdentity.fingerprintKdf);
  // The candidate and seed are identical: only the historical proof's private purpose differs.
  assert.deepEqual(
    current.candidateIdentity(fresh, input.grant, input.candidate),
    input.sourceIdentity
  );
  assert.deepEqual(
    sourceAuthority.readOriginalRuntimeSourcePublication(saved, () => seed, proofs, fresh),
    input
  );
  assert.equal(
    assertOriginalRuntimeSourcePredecessor(
      predecessor.proof,
      predecessor.input,
      predecessor.header
    ),
    undefined
  );
  assert.throws(() => current.candidateIdentity(predecessor!.proof, input.grant, input.candidate), {
    code: 'held',
  });
  assert.throws(
    () =>
      sourceAuthority.readOriginalRuntimeSourcePublication(
        saved,
        () => seed,
        proofs,
        predecessor!.proof
      ),
    { code: 'held' }
  );
  assert.throws(
    () =>
      assertOriginalRuntimeSourcePredecessor(
        predecessor!.proof,
        { ...predecessor!.input, commandId: 'TEST-foreign-original' },
        predecessor!.header
      ),
    { code: 'held' }
  );
  assert.throws(
    () =>
      assertOriginalRuntimeSourcePredecessor(predecessor!.proof, predecessor!.input, {
        ...predecessor!.header,
        value: structuredClone(predecessor!.header.value),
      }),
    { code: 'held' }
  );
  assert.equal(
    assertOriginalRuntimeSourcePredecessor(
      predecessor.proof,
      predecessor.input,
      predecessor.header
    ),
    undefined
  );
  assert.ok(second.selection);
  const third = await f.owner.publish(
    {
      grant: f.grant,
      commandId: 'TEST-predecessor-purpose-warm',
      expectedRevision: second.selection.revision,
      candidate: f.candidate,
    },
    () => {}
  );
  assert.equal(third.phase, 'published');
  assert.deepEqual([seeds, candidates, predecessors, f.nativeRuns()], [1, 2, 1, 0]);
  assert.equal(f.records().records.length, 3);
});

function transportSourceFixture(t: TestContext, provider: 'claude' | 'codex',
  seedEnvironment: Readonly<Record<string, string>> = {}) {
  let management: ProviderManagementCoordinator | undefined;
  const f = leased(t, provider, { assertRuntimeTransport(seed, reference) {
    const value = management?.captureRuntimeTransport(reference);
    assert.ok(value);
    value.assertSeed({ provider: seed.provider, profileId: seed.profileId,
      configRevision: seed.configRevision });
  } });
  Object.assign(f.profile.management![0]!.environment, seedEnvironment);
  Object.assign(f.profile.runtime!.members[0]!.environment, seedEnvironment);
  const owner = () => (management ??= new ProviderManagementCoordinator(
    f.profile.management!, f.captureCurrent(), f.root,
    { captureFingerprintIdentity: () => f.captureFingerprintIdentity() },
  ));
  return {
    f, owner,
    capture(material: RuntimeTransportMaterial, original?: RuntimeSourceReference) {
      const current = f.captureCurrent(), selected = owner();
      return selected.trackPreparation(() => f.index.captureTransport({
        grant: f.grant, material, ...(original ? { original } : {}),
      }, input => selected.prepareRuntimeTransport(input), current));
    },
    async cold() {
      await management?.close();
      management = undefined;
      await f.restart();
    },
    async close() { await management?.close(); },
  };
}
const sourceTransportMaterial = (environment: Record<string, string> = {}) =>
  runtimeTransportMaterialSchema.parse({ version: 1, platform: process.platform, environment });

test('empty transport without an original ref or seed values creates neither Header nor source publication', async (t) => {
  const f = leased(t), original = structuredClone(f.profile);
  const before = new FileRuntimeSourceIndex(f.root, f.captureCurrent()).read();
  assert.equal(existsSync(join(f.root, '.host-fingerprint-identity.json')), false);
  const result = await f.index.captureTransport({ grant: f.grant, material: sourceTransportMaterial() },
    async () => { throw new Error('TEST-empty must not prepare private material'); }, f.captureCurrent());
  assert.equal(result, null);
  assert.equal(existsSync(join(f.root, '.host-fingerprint-identity.json')), false);
  assert.deepEqual(new FileRuntimeSourceIndex(f.root, f.captureCurrent()).read(), before);
  assert.deepEqual(f.profile, original);
});

for (const provider of ['claude', 'codex'] as const) {
  test(`${provider} transport publishes a protected immutable profile and explicit clear without rewriting its seed`, async (t) => {
    const n = transportSourceFixture(t, provider, { HTTPS_PROXY: 'http://TEST-old:TEST-secret@proxy.test' });
    const { f } = n;
    try {
      const seedBytes = JSON.stringify(f.profile);
      const material = sourceTransportMaterial({ HTTPS_PROXY: 'http://TEST-new:TEST-secret@proxy.test', SSL_CERT_FILE: '/TEST/ca.pem' });
      const reference = await n.capture(material);
      assert.ok(reference);
      const before = await f.index.current({ grant: f.grant });
      if (provider === 'codex') {
        let invalidAdmitted = false;
        await assert.rejects(f.index.publish({ grant: f.grant,
          commandId: 'TEST-network-no-ref', expectedRevision: before.revision, intent: 'configuration',
          candidate: { sourceKind: 'captured', executable: f.profile.management![0]!.executable },
        }, () => { invalidAdmitted = true; }), { code: 'invalid' });
        assert.equal(invalidAdmitted, false);
        assert.deepEqual(await f.index.current({ grant: f.grant }), before);
      }
      const admitted: unknown[] = [];
      const published = await f.index.refreshConfiguration({ grant: f.grant,
        commandId: 'TEST-network-source', expectedRevision: before.revision, runtimeTransport: reference,
      }, profile => { admitted.push(structuredClone(profile)); n.owner().admitRuntimeSourceProfile(profile); });
      assert.equal(published.phase, 'published');
      assert.ok(published.selection);
      assert.deepEqual(published.selection.runtimeTransport, reference);
      assert.ok(admitted.length > 0);
      assert.ok(!JSON.stringify(admitted).includes('TEST-secret'));
      assert.equal(JSON.stringify(f.profile), seedBytes);
      const record = new FileRuntimeSourceIndex(f.root, f.captureCurrent()).read().records.find(row =>
        row.commandId === 'TEST-network-source');
      assert.ok(record);
      const recipe = resolveRuntimeSourceRecipe(record, f.profile.management![0]!, f.profile.runtime!.members[0]!);
      assert.deepEqual(recipe.runtimeTransport, reference);
      assert.equal(recipe.environment.HTTPS_PROXY, undefined);
      assert.equal(recipe.environment.TEST_AUTH_VALUE, 'TEST-do-not-persist-secret');
      const selected = providerManagementProfileSchema.parse(admitted[0]);
      assert.equal(selected.environment.HTTPS_PROXY, undefined);
      assert.equal(selected.environment.TEST_AUTH_VALUE, 'TEST-do-not-persist-secret');
      const value = n.owner().captureRuntimeTransport(reference);
      assert.ok(value);
      assert.deepEqual(value.environment(selected.environment), { ...selected.environment, ...material.environment });
      const indexBeforeReuse = new FileRuntimeSourceIndex(f.root, f.captureCurrent()).read();
      assert.deepEqual(await n.capture(material), reference);
      assert.deepEqual(new FileRuntimeSourceIndex(f.root, f.captureCurrent()).read(), indexBeforeReuse);
      const cleared = await n.capture(sourceTransportMaterial());
      assert.ok(cleared);
      assert.notDeepEqual(cleared, reference);
      const clearPublication = await f.index.refreshConfiguration({ grant: f.grant,
        commandId: 'TEST-network-clear', expectedRevision: published.selection.revision, runtimeTransport: cleared,
      }, profile => n.owner().admitRuntimeSourceProfile(profile));
      assert.equal(clearPublication.phase, 'published');
      assert.deepEqual(clearPublication.selection?.runtimeTransport, cleared);
      const clearValue = n.owner().captureRuntimeTransport(cleared);
      assert.ok(clearValue);
      assert.equal(clearValue.environment(f.profile.management![0]!.environment).HTTPS_PROXY, undefined);
      assert.equal(JSON.stringify(f.profile), seedBytes);
      assert.ok(!JSON.stringify(new FileRuntimeSourceIndex(f.root, f.captureCurrent()).read()).includes('TEST-secret'));
      assert.ok(!JSON.stringify(new FileManagementCommandStore(f.root).read('TEST-network-source')).includes('TEST-secret'));
    } finally { await n.close(); }
  });
}

for (const provider of ['claude', 'codex'] as const) {
  test(`${provider} cold transport restores only the saved source ref while a newer publication remains current`, async (t) => {
    const n = transportSourceFixture(t, provider), { f } = n;
    try {
      const material = sourceTransportMaterial({ HTTPS_PROXY: 'http://TEST-old:TEST-private@proxy.test' });
      const newerMaterial = sourceTransportMaterial({ HTTPS_PROXY: 'http://TEST-new:TEST-private@proxy.test' });
      const reference = await n.capture(material);
      assert.ok(reference);
      const first = await f.index.refreshConfiguration({ grant: f.grant,
        commandId: 'TEST-transport-original', expectedRevision: (await f.index.current({ grant: f.grant })).revision,
        runtimeTransport: reference,
      }, profile => n.owner().admitRuntimeSourceProfile(profile));
      assert.equal(first.phase, 'published');
      assert.ok(first.selection);
      const original = { sourceId: first.selection.sourceId, revision: first.selection.revision };
      const newerRef = await n.capture(newerMaterial);
      assert.ok(newerRef);
      const second = await f.index.refreshConfiguration({ grant: f.grant,
        commandId: 'TEST-transport-newer', expectedRevision: original.revision, runtimeTransport: newerRef,
      }, profile => n.owner().admitRuntimeSourceProfile(profile));
      assert.equal(second.phase, 'published');
      assert.ok(second.selection);
      const indexBytes = readFileSync(join(f.root, 'runtime-sources', 'index.json'), 'utf8');
      const receipts = ['TEST-transport-original', 'TEST-transport-newer'].map(id =>
        new FileManagementCommandStore(f.root).read(id));
      await n.cold();
      assert.deepEqual((await f.index.current({ grant: f.grant })).runtimeTransport, newerRef);
      assert.throws(() => n.owner().captureRuntimeTransport(reference), { code: 'held' });
      assert.deepEqual(await n.capture(material, original), reference);
      await assert.rejects(n.capture(newerMaterial, original), { code: 'held' });
      await assert.rejects(n.capture(material, { ...original, sourceId: 'e'.repeat(64) }), { code: 'held' });
      await assert.rejects(n.capture(material, { ...original, revision: 'f'.repeat(64) }), { code: 'held' });
      const retained = n.owner().captureRuntimeTransport(reference);
      assert.ok(retained);
      assert.equal(retained.environment({}).HTTPS_PROXY, material.environment.HTTPS_PROXY);
      assert.equal((await f.index.current({ grant: f.grant })).revision, second.selection.revision);
      assert.equal(readFileSync(join(f.root, 'runtime-sources', 'index.json'), 'utf8'), indexBytes);
      assert.deepEqual(['TEST-transport-original', 'TEST-transport-newer'].map(id =>
        new FileManagementCommandStore(f.root).read(id)), receipts);
    } finally { await n.close(); }
  });
}

test('an old source without transport keeps authoritative absence and never borrows current private material', async (t) => {
  const f = leased(t);
  const publication = await f.index.publish({ grant: f.grant,
    commandId: 'TEST-old-source-no-network', expectedRevision: (await f.index.current({ grant: f.grant })).revision,
    candidate: f.candidate,
  }, () => {});
  assert.equal(publication.phase, 'published');
  assert.ok(publication.selection);
  const original = { sourceId: publication.selection.sourceId, revision: publication.selection.revision };
  const indexBytes = readFileSync(join(f.root, 'runtime-sources', 'index.json'), 'utf8');
  const result = await f.index.captureTransport({ grant: f.grant, original,
    material: sourceTransportMaterial({ HTTPS_PROXY: 'TEST-new-ambient-value' }),
  }, async () => { throw new Error('TEST-old absence must not allocate a replacement'); }, f.captureCurrent());
  assert.equal(result, null);
  assert.equal(readFileSync(join(f.root, 'runtime-sources', 'index.json'), 'utf8'), indexBytes);
});

test('protected source-family transport absence keeps its exact descriptor admission without allocating a Header', async (t) => {
  const f = installedSourceFixture(t), before = f.records();
  assert.equal(existsSync(f.headerPath), false);
  const result = await f.owner.captureTransport({ grant: f.grant, material: sourceTransportMaterial() },
    async () => { throw new Error('TEST-empty protected family must not prepare transport'); }, () => {});
  assert.equal(result, null);
  assert.equal(existsSync(f.headerPath), false);
  assert.deepEqual(f.records(), before);
  let prepareCalled = false;
  await assert.rejects(f.owner.captureTransport({ grant: { ...f.grant, contextId: 'TEST-foreign-context' },
    material: sourceTransportMaterial(),
  }, async () => { prepareCalled = true; throw new Error('TEST-foreign grant must not reach material'); }, () => {}));
  assert.equal(prepareCalled, false);
  assert.equal(existsSync(f.headerPath), false);
  assert.deepEqual(f.records(), before);
});


// Source-owner controls use the real private value without allocating a provider process.
function prepareSourceTransportValue(input: Parameters<ProviderManagementCoordinator['prepareRuntimeTransport']>[0]) {
  return PreparedRuntimeTransport.prepare(input.material, {
    provider: input.seed.provider, profileId: input.seed.profileId,
    configRevision: input.seed.configRevision,
  }, input.identity, () => input.identity.assertCurrent(), input.assertPreparing);
}

test('protected transport capture reuses its actual warm source candidate and still qualifies a cold original', async (t) => {
  let prepared: PreparedRuntimeTransport | undefined;
  const f = installedSourceFixture(t, false, { assertRuntimeTransport(seed, reference) {
    assert.ok(prepared);
    prepared.assertSeed({ provider: seed.provider, profileId: seed.profileId,
      configRevision: seed.configRevision });
    assert.equal(prepared.matches(reference), true);
  } });
  const prepareCandidate = PreparedRuntimeSourceSeed.prototype.prepareCandidate;
  const candidateJobs = t.mock.method(PreparedRuntimeSourceSeed.prototype, 'prepareCandidate',
    function (this: PreparedRuntimeSourceSeed, ...args: Parameters<typeof prepareCandidate>) {
      return prepareCandidate.apply(this, args);
    });
  const capture = (original?: RuntimeSourceReference) => f.owner.captureTransport({ grant: f.grant,
    material: sourceTransportMaterial({ HTTPS_PROXY: 'http://TEST-private@proxy.test' }),
    ...(original ? { original } : {}),
  }, async input => {
    prepared = await prepareSourceTransportValue(input);
    return prepared;
  }, () => {});
  const first = await capture();
  assert.ok(first);
  const published = await f.owner.refreshConfiguration({ grant: f.grant,
    commandId: 'TEST-transport-warm-candidate',
    expectedRevision: (await f.owner.current({ grant: f.grant })).revision,
    runtimeTransport: first,
    openCodePreferences: { defaultModelId: null, modelLimitOverrides: {} },
  }, () => {});
  assert.equal(published.phase, 'published');
  assert.ok(published.selection);
  assert.deepEqual(published.selection.runtimeTransport, first);
  const original = { sourceId: published.selection.sourceId, revision: published.selection.revision };
  assert.equal(candidateJobs.mock.callCount(), 1);
  const indexPath = join(f.root, 'runtime-sources', 'index.json');
  const indexBytes = readFileSync(indexPath), headerBytes = readFileSync(f.headerPath);
  const commandBytes = f.commandBytes(published.commandId);
  assert.deepEqual(await capture(original), first);
  assert.equal(candidateJobs.mock.callCount(), 1,
    'the original publication already completed this exact protected candidate');
  assert.deepEqual(await capture(), first);
  assert.equal(candidateJobs.mock.callCount(), 1);
  assert.deepEqual(readFileSync(indexPath), indexBytes);
  assert.equal(f.commandBytes(published.commandId), commandBytes);
  assert.deepEqual(readFileSync(f.headerPath), headerBytes);
  await f.restart();
  assert.deepEqual(await capture(original), first);
  assert.equal(candidateJobs.mock.callCount(), 2,
    'without original custody material the existing cold qualification must still run');
  assert.deepEqual(readFileSync(indexPath), indexBytes);
  assert.equal(f.commandBytes(published.commandId), commandBytes);
  assert.deepEqual(readFileSync(f.headerPath), headerBytes);
  assert.equal(f.nativeRuns(), 0);
});


for (const refusal of ['observed-candidate-loss', 'identity-mismatch'] as const) {
  test(`protected transport keeps ${refusal} on present original material without cold fallback`, async (t) => {
    const f = installedSourceFixture(t);
    const prepareCandidate = PreparedRuntimeSourceSeed.prototype.prepareCandidate;
    let original: { seed: PreparedRuntimeSourceSeed; candidate: PreparedRuntimeSourceCandidate;
      grant: Parameters<typeof prepareCandidate>[0]; input: Parameters<typeof prepareCandidate>[1] } | undefined;
    const candidateJobs = t.mock.method(PreparedRuntimeSourceSeed.prototype, 'prepareCandidate',
      async function (this: PreparedRuntimeSourceSeed, ...args: Parameters<typeof prepareCandidate>) {
        const candidate = await prepareCandidate.apply(this, args);
        original = { seed: this, candidate, grant: args[0], input: args[1] };
        return candidate;
      });
    const published = await f.owner.publish({ grant: f.grant,
      commandId: `TEST-transport-${refusal}`,
      expectedRevision: (await f.owner.current({ grant: f.grant })).revision,
      candidate: f.candidate,
    }, () => {});
    assert.equal(published.phase, 'published');
    assert.equal(candidateJobs.mock.callCount(), 1);
    assert.ok(original);
    const captured = original;
    const indexPath = join(f.root, 'runtime-sources', 'index.json');
    const indexBytes = readFileSync(indexPath), headerBytes = readFileSync(f.headerPath);
    const commandBytes = f.commandBytes(published.commandId);
    let identityReads = 0;
    if (refusal === 'observed-candidate-loss') {
      const input = structuredClone(captured.input), kind = captured.input.sourceKind;
      captured.input.sourceKind = kind === 'path' ? 'override' : 'path';
      try {
        assert.throws(() => captured.seed.candidateIdentity(captured.candidate, captured.grant, input),
          { code: 'held' });
      } finally { captured.input.sourceKind = kind; }
      assert.throws(() => captured.seed.candidateIdentity(captured.candidate, captured.grant, input),
        { code: 'held' }, 'restoring bytes cannot rearm the lost original');
    } else {
      const readIdentity = PreparedRuntimeSourceSeed.prototype.candidateIdentity;
      t.mock.method(PreparedRuntimeSourceSeed.prototype, 'candidateIdentity',
        function (this: PreparedRuntimeSourceSeed, ...args: Parameters<typeof readIdentity>) {
          const actual = readIdentity.apply(this, args);
          identityReads++;
          return { ...actual, candidateFingerprint:
            (actual.candidateFingerprint[0] === '0' ? '1' : '0') + actual.candidateFingerprint.slice(1) };
        });
    }
    let prepares = 0;
    const capture = () => f.owner.captureTransport({ grant: f.grant,
      material: sourceTransportMaterial({ HTTPS_PROXY: 'http://TEST-private@proxy.test' }),
    }, input => { prepares++; return prepareSourceTransportValue(input); }, () => {});
    await assert.rejects(capture(), { code: 'held' });
    await assert.rejects(capture(), { code: 'held' });
    if (refusal === 'identity-mismatch') assert.ok(identityReads >= 2,
      'the actual retained identity read must precede the comparison refusal');
    assert.equal(prepares, 0, 'no transport admission follows a present invalid original');
    assert.equal(candidateJobs.mock.callCount(), 1,
      'present invalid material cannot be converted into missing material and rederived');
    assert.deepEqual(readFileSync(indexPath), indexBytes);
    assert.equal(f.commandBytes(published.commandId), commandBytes);
    assert.deepEqual(readFileSync(f.headerPath), headerBytes);
    assert.equal(f.nativeRuns(), 0);
  });
}
