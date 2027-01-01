import assert from 'node:assert/strict';
import crypto, { createHash } from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import fs, {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import {
  FileHostFingerprintIdentity,
  HostFingerprintIdentityUnavailable,
} from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import {
  FileRuntimeSourceIndex,
  validateMixedRuntimeSourceHistory,
  createRuntimeSourceHistoryValidator,
  createStoredRuntimeSourcePublicationReader,
  createStoredRuntimeSourcePublicationValidator,
} from '../dist/adapters/profile/FileRuntimeSourceIndex.js';
import { acquireProfileWriterLease } from '../dist/adapters/profile/ProfileWriterLease.js';
import { checkBracketResets, passGuard, withVerificationPass } from '../dist/adapters/fs/verificationPass.js';
import { createStoredRuntimeSourcePublicationChecks } from '../dist/adapters/profile/runtimeSourcePublicationReads.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import {
  PreparedRuntimeSourceSeed,
  PreparedRuntimeSourceSeeds,
  PreparedRuntimeSourceCandidate,
  captureOriginalRuntimeSourceMaterial,
} from '../dist/composition/PreparedRuntimeSourceSeed.js';
import { RuntimeSourceIndex } from '../dist/composition/RuntimeSourceIndex.js';
import { runtimeSourceSeedMaterial } from '../dist/composition/runtimeSourceProcessOrigin.js';
import { captureManagementRuntimeSourceLauncherSelection } from '../dist/composition/captureRuntimeProcessOrigin.js';
import { createHostProviderManagementComposition } from '../dist/composition/createHostProviderManagementComposition.js';
import { createRuntimeSourceMethods } from '../dist/composition/createRuntimeSourceMethods.js';
import { captureOpenCodeManagementCoordinates } from '../dist/composition/captureOpenCodeManagementCoordinates.js';
import { ProviderManagementCoordinator } from '../dist/composition/ProviderManagementCoordinator.js';
import { CredentialCommandOwner } from '../dist/management/CredentialCommandOwner.js';
import { OAuthOperationOwner } from '../dist/management/OAuthOperationOwner.js';
import { ManagementResourceFence } from '../dist/management/ManagementResourceFence.js';
import { PreparedManagementTarget } from '../dist/management/PreparedManagementTarget.js';
import { PreparedManagementTargets } from '../dist/management/PreparedManagementTargets.js';
import { OpenCodeV2ManagementHost } from '../dist/adapters/providers/OpenCodeV2ManagementHost.js';
import { RuntimeSourceNativeVersion } from '../dist/adapters/providers/RuntimeSourceNativeVersion.js';
import { ManagementFingerprintIdentity } from '../dist/composition/ManagementFingerprintIdentity.js';
import { createManagementCommandReads } from '../dist/composition/prepareManagementCommandRead.js';
import { RuntimeSourceRecipeOriginal, resolveRuntimeSourceRecipe } from '../dist/composition/RuntimeSourcePreparation.js';
import { assertRuntimeSourceQualification } from '../dist/composition/verifyRuntimeSourceCandidate.js';
import {
  applyLaunchConfiguration,
  selectedLaunchConfiguration,
} from '../dist/composition/launchConfiguration.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import { providerManagementProfileSchema } from '../dist/management/profile.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { canonicalManagementValue, managementDigest } from '../dist/management/identity.js';
import {
  ManagementCommandError,
  storedRuntimeSourceCommandSchema,
  legacyStoredRuntimeSourceCommandSchema,
  storedManagementCommandSchema,
} from '../dist/management/commandRecords.js';
import {
  emptyRuntimeSourceRevision,
  protectedRuntimeSourceFingerprint,
  protectedRuntimeSourceRevision,
  readStoredRuntimeSourcePublication,
  captureRuntimeSourceStructuralHistory,
  captureRuntimeSourceRecipeOriginalInput,
  validateRuntimeSourceHistory,
} from '../dist/composition/runtimeSourceGrantAuthority.js';
import {
  prepareRetainedRuntimeSourceSelection,
  readRetainedRuntimeSourceSelections,
  runtimeSourceProcessContextSchema,
} from '../dist/owned-process/runtimeSourceSelections.js';
import type { TestContext } from 'node:test';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';
import type { ProviderManagementProfile } from '../dist/management/profile.js';
import type {
  RuntimeSourceGrant,
  ProtectedRuntimeSourceGrant,
  RuntimeSourceCandidate,
  ProtectedRuntimeSourceInput,
  ProtectedRuntimeSourceRecord,
  RuntimeSourceIdentity,
} from '../dist/composition/runtimeSourceContracts.js';
import type { StoredRuntimeSourceCommand } from '../dist/management/commandRecords.js';

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-protected-source-')));
  const lease = acquireProfileWriterLease(root),
    headerPath = join(root, '.host-fingerprint-identity.json');
  t.after(() => {
    lease.release();
    rmSync(root, { recursive: true, force: true });
  });
  const bytes = 'TEST inert source bytes; never executed\n',
    path = join(root, 'TEST-source');
  writeFileSync(path, bytes, { mode: 0o700 });
  const executable = { path, sha256: createHash('sha256').update(bytes).digest('hex') };
  const profile: TeamHostProfile = {
    schemaVersion: 1,
    principalId: 'TEST-human',
    teams: [],
    creation: { contextIds: ['TEST-context'] },
    owner: {
      ownerId: 'TEST-owner',
      revision: 'TEST-owner-revision',
      profileId: 'TEST-host-profile',
      storageRoot: root,
      protocolVersion: 1,
      buildId: 'TEST-build',
      nodeSha256: 'a'.repeat(64),
      hostEntrySha256: 'b'.repeat(64),
    },
    management: [
      providerManagementProfileSchema.parse({
        provider: 'codex',
        protocolRevision: '0.162.0',
        profileId: 'TEST-seed',
        configRevision: 'TEST-seed-revision',
        accountBinding: 'TEST-account',
        cwd: root,
        executable,
        timeoutMs: 1000,
        environment: {
          HOME: root,
          CODEX_HOME: root,
          PATH: root,
          TEST_SECRET: 'TEST-private-original',
        },
      }),
    ],
  };
  const grant: RuntimeSourceGrant = {
    targetId: 'c'.repeat(64),
    ownerId: profile.owner.ownerId,
    ownerRevision: profile.owner.revision,
    contextId: 'TEST-context',
    projectPath: root,
    runtimeId: 'codex',
    profileId: 'TEST-seed',
    configRevision: 'TEST-seed-revision',
    teamScopes: [],
  };
  // The acquired lease's own check, exactly as the Host composition passes it.
  const assertWriter = lease.assertCurrent;
  let nativeChecks = 0;
  const open = (selected = profile, admission = assertWriter) => {
    const identity = new ManagementFingerprintIdentity(
      root,
      { ownerId: selected.owner.ownerId, profileId: selected.owner.profileId },
      assertWriter,
      new FileManagementCommandStore(root),
      () => index.assertFingerprintIdentityCreationEligible()
    );
    const index: RuntimeSourceIndex = new RuntimeSourceIndex(selected, admission, {
      assertCleanupWriter: assertWriter,
      captureFingerprintIdentity: () => {
        admission();
        const captured = identity.capture();
        admission();
        return captured;
      },
      captureOriginalFingerprintIdentity: (saved) => identity.captureOriginal(saved),
      createNativeCheck: () => {
        nativeChecks++;
        return assert.fail('TEST source proof must not allocate native work');
      },
    });
    return index;
  };
  const candidate = { sourceKind: 'captured' as const, executable };
  const publish = async (index: RuntimeSourceIndex, commandId: string) =>
    index.publish(
      {
        grant,
        commandId,
        expectedRevision: (await index.current({ grant })).revision,
        candidate,
      },
      () => {}
    );
  const legacy = (protectedSelection?: { selectionDigest: string; fingerprintKdf: { version: 1; salt: string } }) => {
    const seed = profile.management![0]!,
      selectionDigest = protectedSelection?.selectionDigest ?? runtimeDigest({ grant, seed });
    const input = { grant, commandId: 'TEST-legacy', expectedRevision: selectionDigest, candidate };
    const selected = {
      previousRevision: input.expectedRevision,
      commandId: input.commandId,
      grant,
      candidate,
    };
    const record = { ...selected, revision: runtimeDigest(selected) };
    const receipt: StoredRuntimeSourceCommand = {
      schemaVersion: 1,
      kind: 'runtime.source',
      commandId: input.commandId,
      profileId: seed.profileId,
      configRevision: seed.configRevision,
      providerId: seed.provider,
      fingerprint: runtimeDigest(input),
      selectionDigest,
      ...(protectedSelection ? { selectionFingerprintKdf: protectedSelection.fingerprintKdf } : {}),
      resourceId: grant.targetId,
      resourceHeld: false,
      sourceId: grant.targetId,
      revision: record.revision,
      expectedRevision: input.expectedRevision,
      publicationJson: JSON.stringify(input),
      phase: 'published',
    };
    new FileManagementCommandStore(root).write(receipt);
    new FileRuntimeSourceIndex(root, assertWriter).publish(record, selectionDigest);
    return { record, receipt, selectionDigest };
  };
  const protectedLegacy = async () => {
    const identity = new FileHostFingerprintIdentity(root,
      { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId }, assertWriter)
      .createInitial(assertWriter);
    const current = () => { assertWriter(); identity.assertCurrent(); };
    const proof = await new PreparedRuntimeSourceSeeds().prepare(profile.management![0]!,
      identity.value.fingerprintKdf, current, current);
    return legacy({ selectionDigest: proof.selectionDigest(grant), fingerprintKdf: proof.fingerprintKdf });
  };
  const files = () =>
    readdirSync(root, { recursive: true, encoding: 'utf8' })
      .sort()
      .map((name) => [
        name,
        statSync(join(root, name)).isFile() ? readFileSync(join(root, name)).toString('hex') : null,
      ]);
  return {
    root,
    headerPath,
    profile,
    grant,
    candidate,
    open,
    publish,
    legacy,
    protectedLegacy,
    files,
    assertWriter,
    commands: () => new FileManagementCommandStore(root),
    nativeChecks: () => nativeChecks,
  };
}

function selectedFixture(t: TestContext) {
  const f = fixture(t),
    seed = f.profile.management![0]!;
  const recipe = runtimeMemberProfileSchema.parse({
    provider: 'codex',
    protocolRevision: '0.162.0',
    teamId: 'TEST-team',
    memberId: 'TEST-lead',
    principalId: 'TEST-agent',
    sessionId: 'TEST-session',
    generation: 0,
    configRevision: 'TEST-runtime',
    model: 'TEST-model',
    accountBinding: seed.accountBinding,
    cwd: seed.cwd,
    executable: seed.executable,
    environment: seed.environment,
    nativeOptions: { approvalPolicy: 'never', sandbox: 'read-only' },
    limits: {
      queuedInputs: 8,
      inputBytes: 4096,
      outputBytes: 8192,
      outputEvents: 128,
      pendingInteractions: 8,
      timeoutMs: 1000,
    },
  });
  f.profile.runtime = {
    members: [recipe, { ...structuredClone(recipe), memberId: 'TEST-other' }],
    providerTemplates: [{ ...structuredClone(recipe), teamId: 'TEST-template' }],
  };
  const scope = { teamId: recipe.teamId, projectId: 'TEST-context', workspaceId: 'TEST-context' };
  const selection = {
    slot: { kind: 'member' as const, index: 0 },
    scope,
    projectPath: f.root,
    selection: { kind: 'current' as const },
  };
  return { ...f, recipe, selection };
}

async function retainedOpenCodeCredentialFixture(t: TestContext) {
  const f = fixture(t),
    originalSeed = f.profile.management![0]!;
  const directory = join(f.root, 'TEST-engine'),
    account = join(f.root, 'TEST-account');
  mkdirSync(account);
  const server = 'local-cli/node_modules/@opencode/server-v2.1.4';
  const effect = 'local-cli/node_modules/effect';
  const binding = `@yuuang/ffi-rs-win32-${process.arch}-msvc`;
  const files: Record<string, string> = {
    [`${server}/package.json`]: JSON.stringify({
      name: '@opencode/server',
      version: '2.1.4',
      dependencies: { effect: '4.0.1' },
    }),
    [`${server}/dist/process.js`]: 'export const TEST = true;\n',
    [`${effect}/package.json`]: JSON.stringify({
      name: 'effect',
      version: '4.0.1',
      exports: './dist/index.js',
    }),
    [`${effect}/dist/index.js`]: 'export const TEST = true;\n',
    ...(process.platform === 'win32'
      ? {
          [`local-cli/node_modules/${binding}/package.json`]: JSON.stringify({
            name: binding,
            version: '1.3.7',
          }),
          [`local-cli/node_modules/${binding}/ffi-rs.win32-${process.arch}-msvc.node`]:
            'TEST inert native binding; never executed',
        }
      : {}),
  };
  const hash = (value: string) => createHash('sha256').update(value).digest('hex');
  for (const [name, bytes] of Object.entries(files)) {
    mkdirSync(dirname(join(directory, name)), { recursive: true });
    writeFileSync(join(directory, name), bytes, { mode: 0o600 });
  }
  const manifest = JSON.stringify({
    schemaVersion: 1,
    platform: process.platform,
    arch: process.arch,
    requiredBunVersion:
      process.platform === 'darwin' ? '1.4.4' : process.platform === 'win32' ? '1.4.3' : '1.3.11',
    engineVersions: ['2.1.4'],
    files: Object.entries(files).map(([path, bytes]) => ({
      path,
      bytes: Buffer.byteLength(bytes),
      sha256: hash(bytes),
      executable: false,
    })),
  });
  writeFileSync(join(directory, 'opencode-v2-engine-manifest.json'), manifest, { mode: 0o600 });
  f.profile.management = [
    providerManagementProfileSchema.parse({
      provider: 'opencode',
      nativeGeneration: 'v2',
      protocolRevision: '2.1.4',
      profileId: originalSeed.profileId,
      configRevision: originalSeed.configRevision,
      accountBinding: originalSeed.accountBinding,
      cwd: f.root,
      executable: originalSeed.executable,
      environment: {
        HOME: f.root,
        XDG_CONFIG_HOME: f.root,
        XDG_DATA_HOME: account,
        XDG_CACHE_HOME: f.root,
      },
      endpoint: 'http://127.0.0.1:32123',
      timeoutMs: 1000,
      embedded: {
        version: '2.1.4',
        directory,
        manifestSha256: hash(manifest),
        platform: process.platform,
        arch: process.arch,
        externalDirectory: 'deny',
      },
      nativeModel: { providerId: 'TEST-provider', modelId: 'TEST-model' },
    }),
  ];
  f.grant.runtimeId = 'opencode';
  // Retain the historical family shape with an actual protected seed proof; no weak
  // selection becomes executable authority for the new credential-source publication.
  await f.protectedLegacy();
  const warmSource = f.open();
  const publication = await f.publish(warmSource, 'TEST-credential-source');
  await warmSource.initialize();
  const profiles = warmSource.retainedManagementProfiles();
  const selected = profiles.find(row => row.profileId === publication.selection!.profileId)!;
  const sourceProfiles = profiles.map(({ profileId, configRevision }) => ({ profileId, configRevision }));
  assert.equal(selected.profileId, publication.selection!.profileId);
  const store = f.commands();
  const identity = new ManagementFingerprintIdentity(
    f.root,
    { ownerId: f.profile.owner.ownerId, profileId: f.profile.owner.profileId },
    f.assertWriter,
    store
  );
  const warm = new ProviderManagementCoordinator([selected], f.assertWriter, f.root, {
    captureFingerprintIdentity: () => identity.capture(),
    originalFingerprintIdentity: identity,
  });
  const target = (await warm.prepareProfileTarget(selected, f.assertWriter)).target;
  // The real owner writes the original settled receipt; this fixture supplies only its native outcome.
  const commands = new CredentialCommandOwner({
    store,
    assertCurrent: f.assertWriter,
    select: () => target,
    perform: async (command) => ({
      ok: command.commandId !== 'TEST-original-pending',
      settled: true,
    }),
  });
  const input = {
    profileId: selected.profileId,
    configRevision: selected.configRevision,
    providerId: 'TEST-provider',
  };
  const set = {
    ...input,
    kind: 'credential.set' as const,
    commandId: 'TEST-original-set',
    key: 'TEST-original-key',
  };
  const forget = {
    ...input,
    kind: 'credential.forget' as const,
    commandId: 'TEST-original-forget',
  };
  const setReceipt = await commands.execute(set),
    forgetReceipt = await commands.execute(forget);
  const pendingSet = { ...set, commandId: 'TEST-original-pending' };
  const pendingReceipt = await commands.execute(pendingSet);
  assert.equal(pendingReceipt.phase, 'held');
  await commands.close();
  await warm.close();
  await warmSource.close();
  const opened: ReturnType<typeof createHostProviderManagementComposition>[] = [];
  const close = async () => {
    for (const cold of opened) {
      await cold.management?.close();
      await cold.sources?.close();
    }
  };
  const cold = (profile = f.profile) => {
    const owner = createHostProviderManagementComposition(profile, f.assertWriter, () => {});
    assert.ok(owner.management);
    opened.push(owner);
    return owner;
  };
  return {
    ...f,
    selected,
    sourceProfiles,
    account,
    store,
    target,
    set,
    forget,
    setReceipt,
    forgetReceipt,
    pendingSet,
    pendingReceipt,
    cold,
    close,
  };
}

const openCodeSourceTuple =
  (process.platform === 'linux' && process.arch === 'x64') ||
  (['darwin', 'win32'].includes(process.platform) && ['x64', 'arm64'].includes(process.arch));

test(
  'cold cancelled OAuth source join requires cancellation purpose and preserves released originals',
  { skip: !openCodeSourceTuple },
  async (t) => {
    const f = await retainedOpenCodeCredentialFixture(t);
    const authorization = Promise.withResolvers<{
      authorizationUrl: string;
      instructions: string;
      completionMethod: 'code';
    }>();
    let nativeConstructions = 0;
    const oauth = new OAuthOperationOwner({
      store: f.store,
      fence: new ManagementResourceFence(f.store.list()),
      assertWriter: f.assertWriter,
      select: (profileId, configRevision) => {
        assert.equal(profileId, f.target.profileId);
        assert.equal(configRevision, f.target.configRevision);
        return f.target;
      },
      prepare: () => {
        nativeConstructions++;
        return {
          timeoutMs: f.selected.timeoutMs,
          authorize: () => authorization.promise,
          complete: async () => assert.fail('TEST cancelled original cannot complete'),
          close: async () => true,
        };
      },
    });
    const input = {
      operationId: 'TEST-cancelled-source-original',
      profileId: f.selected.profileId,
      configRevision: f.selected.configRevision,
      providerId: 'TEST-provider',
      methodIndex: 0,
    };
    const identity = {
      operationId: input.operationId,
      profileId: input.profileId,
      configRevision: input.configRevision,
    };
    try {
      await oauth.start(input);
      assert.equal((await oauth.cancel(identity)).phase, 'cancelled');
      const saved = f.store.read(input.operationId);
      assert.ok(saved?.kind === 'oauth');
      assert.equal(saved.resourceHeld, false);
      assert.equal(saved.completionMethod, null);
      await oauth.close();
      const forbidden = [
        t.mock.method(PreparedRuntimeSourceSeed, 'create', () =>
          assert.fail('TEST no source material')
        ),
        t.mock.method(PreparedManagementTarget, 'create', () =>
          assert.fail('TEST no target material')
        ),
        t.mock.method(FileHostFingerprintIdentity.prototype, 'createInitial', () =>
          assert.fail('TEST no new Header')
        ),
        t.mock.method(RuntimeSourceNativeVersion.prototype, 'run', () =>
          assert.fail('TEST no source verification')
        ),
      ];
      const before = f.files(),
        cold = f.cold();
      assert.ok(cold.sources && cold.management);
      const method = createRuntimeSourceMethods(cold.sources, cold.management, f.assertWriter)[
        'runtime.source.management-original'
      ];
      assert.ok(method);
      const context = {
        requestId: 'TEST-original-source-read',
        signal: new AbortController().signal,
      };
      const request = { grant: f.grant, operationId: input.operationId };
      assert.deepEqual(await method.handle(request, context), { ok: false, code: 'held' });
      assert.deepEqual(
        await method.handle({ ...request, purpose: 'cancel' }, context),
        {
          ok: true,
          value: {
            operationId: input.operationId,
            sourceId: f.grant.targetId,
            revision: f.selected.profileId.slice('runtime-source:'.length),
            commandId: 'TEST-credential-source',
            profileId: f.selected.profileId,
            configRevision: f.selected.configRevision,
          },
        }
      );
      assert.deepEqual(
        await method.handle({ ...request, purpose: 'complete' }, context),
        { ok: false, code: 'invalid' }
      );
      assert.deepEqual(
        await method.handle(
          {
            ...request,
            grant: { ...f.grant, ownerRevision: 'TEST-foreign-owner' },
            purpose: 'cancel',
          },
          context
        ),
        { ok: false, code: 'conflict' }
      );
      assert.equal((await cold.management.oauth.cancel(identity)).phase, 'cancelled');
      assert.deepEqual(f.files(), before);
      assert.equal(nativeConstructions, 1);
      for (const spy of forbidden) assert.equal(spy.mock.callCount(), 0);
    } finally {
      authorization.resolve({
        authorizationUrl: 'https://TEST.invalid',
        instructions: 'TEST retired authorization',
        completionMethod: 'code',
      });
      await oauth.close();
      await f.close();
    }
  }
);

test(
  'cold retained OpenCode V2 credential resume checks originals before catalog or source material admission',
  { skip: !openCodeSourceTuple },
  async (t) => {
    const f = await retainedOpenCodeCredentialFixture(t);
    try {
      const sourceMaterial = t.mock.method(PreparedRuntimeSourceSeed, 'create', () =>
        assert.fail('TEST no new source material')
      );
      const targetMaterial = t.mock.method(PreparedManagementTarget, 'create', () =>
        assert.fail('TEST no new target material')
      );
      const newHeader = t.mock.method(FileHostFingerprintIdentity.prototype, 'createInitial', () =>
        assert.fail('TEST no new Header')
      );
      const native = t.mock.method(OpenCodeV2ManagementHost.prototype, 'keyOperation', () =>
        assert.fail('TEST no native credential replay')
      );
      const sourceNative = t.mock.method(RuntimeSourceNativeVersion.prototype, 'run', () =>
        assert.fail('TEST no source verification')
      );
      const before = f.files(),
        cold = f.cold();
      const management = cold.management!;
      assert.deepEqual(
        await management.credentials.resume(f.set),
        f.setReceipt,
        'the first cold management operation resumes the actual retained source command'
      );
      assert.deepEqual(await management.credentials.execute(f.set), f.setReceipt);
      await assert.rejects(
        management.credentials.resume({ ...f.set, key: 'TEST-substituted-key' }),
        { code: 'conflict' }
      );
      assert.throws(
        () => management.assertTargetAvailable(f.selected),
        { code: 'held' },
        'checking the original never clears fresh target unavailability'
      );
      assert.deepEqual(cold.sources!.retainedManagementState(), {
        profiles: [], unavailable: f.sourceProfiles, hasCommands: true,
      }, 'metadata reports original unavailable profiles without admitting source material');
      const noKdf = t.mock.method(crypto, 'scrypt', () =>
        assert.fail('TEST non-secret original read cannot derive material')
      );
      syncBuiltinESMExports();
      try {
        assert.deepEqual(await management.credentials.resume(f.forget), f.forgetReceipt);
        const lookup = {
          profileId: f.forget.profileId,
          configRevision: f.forget.configRevision,
          commandId: f.forget.commandId,
        };
        const assertOriginal = await management.prepareCredentialRead(lookup);
        assertOriginal();
        assert.deepEqual(management.credentials.lookup(lookup), f.forgetReceipt);
        assert.deepEqual(await management.credentials.execute(f.forget), f.forgetReceipt);
        const pending = {
          profileId: f.pendingSet.profileId,
          configRevision: f.pendingSet.configRevision,
          providerId: f.pendingSet.providerId,
        };
        const assertPending = await management.prepareCredentialRead(pending, true);
        assertPending();
        assert.deepEqual(
          management.pendingCredential(pending),
          { generation: 'v2', receipt: f.pendingReceipt },
          'cold pending projects the actual source generation without admitting runnable material'
        );
        const absent = { ...pending, providerId: 'TEST-no-pending-provider' };
        const assertAbsent = await management.prepareCredentialRead(absent, true);
        assertAbsent();
        assert.deepEqual(
          management.pendingCredential(absent),
          { generation: 'v2', receipt: null },
          'an empty exact pending selection still checks the actual retained namespace'
        );
        assert.equal(noKdf.mock.callCount(), 0);
      } finally {
        noKdf.mock.restore();
        syncBuiltinESMExports();
      }
      for (const spy of [sourceMaterial, targetMaterial, newHeader, native, sourceNative])
        assert.equal(spy.mock.callCount(), 0);
      assert.deepEqual(
        f.files(),
        before,
        'cold original reads preserve Header, source index, journal and fixture bytes'
      );
    } finally {
      await f.close();
    }
  }
);

test(
  'cold retained credential namespace rejects missing authority and keeps observed original loss sticky',
  { skip: !openCodeSourceTuple },
  async (t) => {
    const f = await retainedOpenCodeCredentialFixture(t);
    try {
      const noKdf = t.mock.method(crypto, 'scrypt', () =>
        assert.fail('TEST original rejection cannot prepare material')
      );
      syncBuiltinESMExports();
      t.after(() => {
        noKdf.mock.restore();
        syncBuiltinESMExports();
      });
      const before = f.files();
      for (const kind of ['missing-seed', 'changed-owner', 'changed-namespace'] as const) {
        const profile = structuredClone(f.profile);
        if (kind === 'missing-seed') profile.management = [];
        if (kind === 'changed-owner') profile.owner.revision = 'TEST-other-owner-revision';
        if (kind === 'changed-namespace')
          profile.management![0]!.environment.XDG_DATA_HOME = f.root;
        const cold = f.cold(profile);
        await assert.rejects(
          cold.management!.credentials.resume(f.set),
          kind === 'changed-namespace' ? { code: 'conflict' } : { code: 'held' },
          kind
        );
      }
      const lookup = {
        profileId: f.forget.profileId,
        configRevision: f.forget.configRevision,
        commandId: f.forget.commandId,
      };
      for (const kind of [
        'parent',
        'source-receipt',
        'credential-receipt',
        'header',
        'namespace',
      ] as const) {
        const profile = structuredClone(f.profile),
          cold = f.cold(profile);
        const assertOriginal = await cold.management!.prepareCredentialRead(lookup);
        assertOriginal();
        let restore: () => void;
        if (kind === 'parent') {
          const ownerRevision = profile.owner.revision;
          profile.owner.revision = 'TEST-replaced-owner';
          restore = () => {
            profile.owner.revision = ownerRevision;
          };
        } else if (kind === 'source-receipt' || kind === 'credential-receipt') {
          const commandId =
            kind === 'source-receipt' ? 'TEST-credential-source' : f.forget.commandId;
          const row = f.store.read(commandId)!;
          f.store.write({ ...row, phase: 'held' });
          restore = () => f.store.write(row);
        } else if (kind === 'header') {
          const saved = f.headerPath + '.TEST-original';
          renameSync(f.headerPath, saved);
          writeFileSync(f.headerPath, readFileSync(saved), { mode: 0o600 });
          restore = () => {
            rmSync(f.headerPath);
            renameSync(saved, f.headerPath);
          };
        } else {
          const saved = f.account + '.TEST-original';
          renameSync(f.account, saved);
          mkdirSync(f.account);
          restore = () => {
            rmSync(f.account, { recursive: true });
            renameSync(saved, f.account);
          };
        }
        try {
          assert.throws(assertOriginal, { code: 'held' }, kind);
        } finally {
          restore();
        }
        assert.throws(
          assertOriginal,
          { code: 'held' },
          kind + ' cannot heal an already observed original loss'
        );
      }
      assert.equal(noKdf.mock.callCount(), 0);
      assert.deepEqual(f.files(), before);
    } finally {
      await f.close();
    }
  }
);

test(
  'cold original credential read cannot adopt a source added after its captured metadata frame',
  { skip: !openCodeSourceTuple },
  async (t) => {
    const f = await retainedOpenCodeCredentialFixture(t),
      before = f.files();
    const paths = [
      join(f.root, 'runtime-sources', 'index.json'),
      join(f.root, 'management-commands', managementDigest('TEST-credential-source') + '.json'),
      join(f.root, 'management-commands', managementDigest('TEST-legacy') + '.json'),
    ];
    const saved = paths.map((path, index) => ({
      path,
      held: join(f.root, `TEST-held-source-${index}`),
    }));
    const restore = () => {
      for (const file of saved) if (existsSync(file.held)) renameSync(file.held, file.path);
    };
    let boundary = false;
    try {
      for (const file of saved) renameSync(file.path, file.held);
      const cold = f.cold(),
        read = FileRuntimeSourceIndex.prototype.read;
      const observed = t.mock.method(
        FileRuntimeSourceIndex.prototype,
        'read',
        function (this: FileRuntimeSourceIndex) {
          const value = read.call(this);
          if (!boundary) {
            boundary = true;
            // Restore the actual valid files only after the history frame has selected absence.
            restore();
          }
          return value;
        }
      );
      const noKdf = t.mock.method(crypto, 'scrypt', () =>
        assert.fail('TEST late source cannot derive material')
      );
      syncBuiltinESMExports();
      try {
        await assert.rejects(cold.management!.credentials.resume(f.forget), { code: 'held' });
        assert.equal(boundary, true);
        assert.equal(noKdf.mock.callCount(), 0);
      } finally {
        observed.mock.restore();
        noKdf.mock.restore();
        syncBuiltinESMExports();
      }
      assert.deepEqual(f.files(), before);
    } finally {
      restore();
      await f.close();
    }
  }
);

test('a retained non-OpenCode source has no original-only read and keeps its cold restoration', async (t) => {
  const f = fixture(t),
    warm = f.open();
  const id = (await f.publish(warm, 'TEST-codex-source')).selection!.profileId;
  await warm.close();
  const noKdf = t.mock.method(crypto, 'scrypt', () =>
    assert.fail('TEST classification cannot derive material')
  );
  syncBuiltinESMExports();
  try {
    const cold = f.open();
    try {
      assert.equal(
        cold.observeOriginalOpenCodeSource(id, id),
        undefined,
        'a Codex source has no original-only read'
      );
    } finally {
      await cold.close();
    }
    assert.equal(noKdf.mock.callCount(), 0);
  } finally {
    noKdf.mock.restore();
    syncBuiltinESMExports();
  }
  await t.test(
    'actual retained OpenCode namespace preserves protected and legacy read classification',
    { skip: !openCodeSourceTuple },
    async (child) => {
      const original = await retainedOpenCodeCredentialFixture(child);
      try {
        const selected = original.selected;
        assert.equal(selected.provider, 'opencode');
        if (selected.provider !== 'opencode') assert.fail('TEST expected original OpenCode source');
        const coordinates = captureOpenCodeManagementCoordinates(selected);
        const legacyCommand = { ...original.forget, commandId: 'TEST-legacy-original-forget' };
        // A complete historical markerless receipt from the actual original profile/namespace.
        // It is read through the real journal; it never supplies a fresh material target.
        original.store.write({
          schemaVersion: 1,
          kind: legacyCommand.kind,
          commandId: legacyCommand.commandId,
          profileId: selected.profileId,
          configRevision: selected.configRevision,
          providerId: legacyCommand.providerId,
          selectionDigest: managementDigest({
            profile: selected,
            directories: coordinates.directories,
          }),
          resourceId: coordinates.resourceId,
          fingerprint: managementDigest(legacyCommand),
          phase: 'completed',
          resourceHeld: false,
        });
        const protectedRow = original.store.read(original.forget.commandId);
        const legacyRow = original.store.read(legacyCommand.commandId);
        assert.ok(protectedRow?.selectionFingerprintKdf);
        assert.ok(legacyRow);
        assert.equal(legacyRow.selectionFingerprintKdf, undefined);
        const cold = original.cold(),
          sources = cold.sources;
        assert.ok(sources);
        const input = { profileId: selected.profileId, configRevision: selected.configRevision };
        const observeOriginal = sources.observeOriginalOpenCodeSource.bind(sources);
        const observation = observeOriginal(input.profileId, input.configRevision);
        assert.ok(observation);
        observation.assertCurrent();
        assert.equal(observation.nativeGeneration, 'v2');
        let restorations = 0;
        const reads = (
          observeOriginalOpenCodeSource: NonNullable<
            Parameters<typeof createManagementCommandReads>[0]['observeOriginalOpenCodeSource']
          >
        ) =>
          createManagementCommandReads({
            store: original.store,
            profiles: new Map(),
            native: [],
            assertCurrent: original.assertWriter,
            observeOriginalOpenCodeSource,
            initializeProfiles: async () => {
              restorations++;
            },
            prepare: async () => assert.fail('TEST no fresh preparation'),
            pendingCredential: () => null,
          });
        const before = original.files();
        const noMaterial = child.mock.method(crypto, 'scrypt', () =>
          assert.fail('TEST classification cannot derive material')
        );
        syncBuiltinESMExports();
        try {
          assert.equal(
            reads(observeOriginal).restoreOriginalSelection(input, [protectedRow]),
            undefined,
            'an original OpenCode source read needs neither material nor a runnable profile'
          );
          await reads(() => undefined).restoreOriginalSelection(input, [protectedRow]);
          await reads(observeOriginal).restoreOriginalSelection(input, [protectedRow, legacyRow]);
          assert.equal(
            restorations,
            2,
            'a Codex source and a legacy original row keep the cold restoration'
          );
          assert.equal(noMaterial.mock.callCount(), 0);
          assert.deepEqual(original.files(), before);
        } finally {
          noMaterial.mock.restore();
          syncBuiltinESMExports();
        }
      } finally {
        await original.close();
      }
    }
  );
});

test('cold selected metadata and genuine absence perform no KDF or Header creation', async (t) => {
  const f = selectedFixture(t),
    owner = f.open();
  const derive = t.mock.method(
    PreparedRuntimeSourceSeed,
    'create',
    PreparedRuntimeSourceSeed.create
  );
  const createHeader = t.mock.method(
    FileHostFingerprintIdentity.prototype,
    'createInitial',
    FileHostFingerprintIdentity.prototype.createInitial
  );
  const before = readdirSync(f.root).sort();
  owner.initializeMetadata();
  const original = owner.captureRecipeSelection(f.selection);
  assert.equal(original.reference, undefined);
  assert.deepEqual(
    owner.projectRecipeConfiguration(original, selectedLaunchConfiguration),
    selectedLaunchConfiguration(f.recipe)
  );
  assert.throws(() => owner.resolvePreparedRecipe(original, f.recipe), { code: 'held' });
  const selected = owner.prepareRecipeSelection(original, () => {});
  const proof = await selected.result;
  assert.deepEqual(await selected.settlement, { confirmed: true });
  proof.assertCurrent();
  assert.deepEqual(owner.resolvePreparedRecipe(original, f.recipe), f.recipe);
  assert.deepEqual(readdirSync(f.root).sort(), before);
  assert.equal(existsSync(f.headerPath), false);
  assert.equal(derive.mock.callCount(), 0);
  assert.equal(createHeader.mock.callCount(), 0);
  assert.equal(f.nativeChecks(), 0);
  await owner.close();
});

test('selected protected originals stay metadata-only until one actual seed is prepared', async (t) => {
  const f = selectedFixture(t),
    warm = f.open(),
    published = await f.publish(warm, 'TEST-selected-original');
  await warm.close();
  const derive = t.mock.method(
    PreparedRuntimeSourceSeed,
    'create',
    PreparedRuntimeSourceSeed.create
  );
  const createHeader = t.mock.method(
    FileHostFingerprintIdentity.prototype,
    'createInitial',
    FileHostFingerprintIdentity.prototype.createInitial
  );
  const owner = f.open(),
    header = readFileSync(f.headerPath),
    rows = [...f.commands().list()];
  owner.initializeMetadata();
  const original = owner.captureRecipeSelection(f.selection);
  assert.deepEqual(original.reference, {
    sourceId: f.grant.targetId,
    revision: published.selection!.revision,
  });
  assert.equal(derive.mock.callCount(), 0);
  assert.deepEqual(owner.retainedManagementState(), { profiles: [], unavailable: [{
    profileId: published.selection!.profileId, configRevision: published.selection!.configRevision,
  }], hasCommands: true }, 'metadata reports the original unavailable profile without admitting material');
  const selected = owner.prepareRecipeSelection(original, () => {});
  (await selected.result).assertCurrent();
  assert.deepEqual(await selected.settlement, { confirmed: true });
  assert.equal(derive.mock.callCount(), 1);
  assert.equal(createHeader.mock.callCount(), 0);
  assert.deepEqual(owner.resolvePreparedRecipe(original, f.recipe), f.recipe);
  assert.deepEqual([...f.commands().list()], rows);
  assert.deepEqual(readFileSync(f.headerPath), header);
  assert.equal(f.nativeChecks(), 0);
  await owner.close();
});

test('cold source UI projection is finite original metadata without material preparation or writes', async (t) => {
  const f = selectedFixture(t),
    warm = f.open(),
    published = await f.publish(warm, 'TEST-cold-ui-original');
  await warm.close();
  const owner = f.open(),
    original = owner.captureRecipeSelection({
      ...f.selection,
      selection: {
        kind: 'reference',
        reference: { sourceId: f.grant.targetId, revision: published.selection!.revision },
      },
    });
  const before = f.files(),
    derive = t.mock.method(PreparedRuntimeSourceSeed, 'create', PreparedRuntimeSourceSeed.create);
  const createHeader = t.mock.method(
    FileHostFingerprintIdentity.prototype,
    'createInitial',
    FileHostFingerprintIdentity.prototype.createInitial
  );
  const scrypt = t.mock.method(crypto, 'scrypt', crypto.scrypt);
  syncBuiltinESMExports();
  try {
    const choices = {
      model: 'TEST-selected-model',
      effort: 'high' as const,
      permissions: 'manual' as const,
    };
    const project = (recipe: typeof f.recipe) =>
      selectedLaunchConfiguration(applyLaunchConfiguration(recipe, choices));
    const expected = project(f.recipe),
      selected = owner.projectRecipeConfiguration(original, project);
    assert.deepEqual(selected, expected);
    assert.equal(selected.workspace, f.root);
    assert.equal(selected.model, choices.model);
    assert.equal(selected.effort, choices.effort);
    assert.equal(selected.permissions, choices.permissions);
    assert.equal(JSON.stringify(selected).includes('TEST-private-original'), false);
    selected.model = 'TEST-mutated-copy';
    assert.deepEqual(owner.projectRecipeConfiguration(original, project), expected);
    for (const invalid of [
      { ...expected, environment: f.recipe.environment },
      { ...expected, provider: 'claude' },
      { ...expected, workspace: 'relative-workspace' },
      { ...expected, model: 'x'.repeat(257) },
      { ...expected, capabilities: ['model', 'model'] },
      Promise.resolve(expected),
    ])
      assert.throws(
        () => owner.projectRecipeConfiguration(original, () => invalid as typeof expected),
        { code: 'held' }
      );
    assert.throws(
      () => owner.resolvePreparedRecipe(original, f.recipe),
      { code: 'held' },
      'reading exact public configuration does not issue a prepared profile'
    );
    assert.deepEqual(owner.retainedManagementState(), { profiles: [], unavailable: [{
      profileId: published.selection!.profileId, configRevision: published.selection!.configRevision,
    }], hasCommands: true }, 'one original projection does not admit global source material');
    original.assertCurrent();
    assert.deepEqual(owner.projectRecipeConfiguration(original, project), expected);
    assert.equal(derive.mock.callCount(), 0);
    assert.equal(scrypt.mock.callCount(), 0);
    assert.equal(createHeader.mock.callCount(), 0);
    assert.equal(f.nativeChecks(), 0);
    assert.deepEqual(f.files(), before);
  } finally {
    scrypt.mock.restore();
    syncBuiltinESMExports();
    await owner.close();
  }
});

test('cold source UI projection rechecks its existing Header after the pure projection callback', async (t) => {
  const f = selectedFixture(t),
    warm = f.open();
  await f.publish(warm, 'TEST-cold-ui-header');
  await warm.close();
  const owner = f.open(),
    original = owner.captureRecipeSelection(f.selection);
  const rows = [...f.commands().list()];
  const createHeader = t.mock.method(
    FileHostFingerprintIdentity.prototype,
    'createInitial',
    FileHostFingerprintIdentity.prototype.createInitial
  );
  const scrypt = t.mock.method(crypto, 'scrypt', crypto.scrypt);
  syncBuiltinESMExports();
  try {
    assert.deepEqual(
      owner.projectRecipeConfiguration(original, selectedLaunchConfiguration),
      selectedLaunchConfiguration(f.recipe)
    );
    assert.throws(() =>
      owner.projectRecipeConfiguration(original, (recipe) => {
        const selected = selectedLaunchConfiguration(recipe);
        rmSync(f.headerPath);
        return selected;
      })
    );
    assert.doesNotThrow(() => original.assertCurrent(),
      'the structural selection does not grant qualified metadata or material authority');
    assert.throws(() => owner.projectRecipeConfiguration(original, selectedLaunchConfiguration),
      { code: 'held' }, 'the qualified projection retains observed physical Header loss');
    assert.throws(() => owner.resolvePreparedRecipe(original, f.recipe), { code: 'held' },
      'structural selection cannot issue a prepared profile after qualification loss');
    assert.equal(existsSync(f.headerPath), false);
    assert.equal(scrypt.mock.callCount(), 0);
    assert.equal(createHeader.mock.callCount(), 0);
    assert.equal(f.nativeChecks(), 0);
    assert.deepEqual([...f.commands().list()], rows);
  } finally {
    scrypt.mock.restore();
    syncBuiltinESMExports();
    await owner.close();
  }
});

test('intact selected history remains observable when current private source material is unavailable', async (t) => {
  const f = selectedFixture(t),
    warm = f.open(),
    published = await f.publish(warm, 'TEST-unavailable-original');
  await warm.close();
  const changed = structuredClone(f.profile);
  changed.management = [];
  const owner = f.open(changed),
    before = [...f.commands().list()],
    header = readFileSync(f.headerPath);
  const derive = t.mock.method(
    PreparedRuntimeSourceSeed,
    'create',
    PreparedRuntimeSourceSeed.create
  );
  owner.initializeMetadata();
  const original = owner.captureRecipeSelection(f.selection);
  assert.equal(original.reference!.revision, published.selection!.revision);
  assert.throws(() => owner.projectRecipeConfiguration(original, selectedLaunchConfiguration), {
    code: 'held',
  });
  const selected = owner.prepareRecipeSelection(original, () => {});
  await assert.rejects(selected.result, { code: 'held' });
  assert.deepEqual(await selected.settlement, { confirmed: true });
  original.assertCurrent();
  assert.equal(derive.mock.callCount(), 0);
  assert.deepEqual([...f.commands().list()], before);
  assert.deepEqual(readFileSync(f.headerPath), header);
  await owner.close();
});

test('one pass shares a completed prepared source guard only until an in-process write', async (t) => {
  const f = selectedFixture(t),
    warm = f.open();
  await f.publish(warm, 'TEST-selected-shared-pass');
  await warm.close();
  const owner = f.open();
  owner.initializeMetadata();
  const original = owner.captureRecipeSelection(f.selection);
  const selected = owner.prepareRecipeSelection(original, () => {});
  const guard = await selected.result;
  assert.deepEqual(await selected.settlement, { confirmed: true });
  // Every physical source history observation starts with exactly one index file-state signature.
  // Without a signature the history snapshot memo is never used, so the count is exact.
  const signatures = t.mock.method(FileRuntimeSourceIndex.prototype, 'stateSignature', () => undefined);
  const observations = (run: () => void) => {
    const before = signatures.mock.callCount();
    run();
    return signatures.mock.callCount() - before;
  };
  // One guard: the shared metadata check runs physically on both sides of the material read
  // bracket (opening and closing), each observing the history before and after its qualification.
  // Losing the closing interval would make this 2; losing the metadata pass guard would make it 10.
  const alone = observations(() => guard.assertCurrent());
  assert.equal(alone, 4, 'a guard observes the source history on both sides of its read bracket');
  assert.equal(observations(() => guard.assertCurrent()), alone, 'a later call outside a pass observes again');
  let first = 0;
  const shared = observations(() =>
    withVerificationPass(() => {
      first = observations(() => guard.assertCurrent());
      guard.assertCurrent();
    })
  );
  assert.equal(first, alone);
  assert.equal(shared, first, 'the next guard in the same pass reuses the completed effect-free one');
  const unrelated = storedManagementCommandSchema.parse({
    schemaVersion: 1, kind: 'credential.forget', commandId: 'TEST-unrelated-receipt',
    providerId: 'TEST-provider', profileId: 'TEST-unrelated-profile', configRevision: 'TEST-revision',
    selectionDigest: '1'.repeat(64), resourceId: '2'.repeat(64), fingerprint: '3'.repeat(64),
    phase: 'completed', resourceHeld: false, finishedAtMs: 1,
  });
  let afterWrite = 0;
  withVerificationPass(() => {
    guard.assertCurrent();
    f.commands().write(unrelated);
    afterWrite = observations(() => guard.assertCurrent());
  });
  assert.equal(afterWrite, alone, 'a receipt write between the guards makes the second one physical');
  await owner.close();
});

test('selected markerless originals remain metadata but refuse material qualification without creating a Header', async (t) => {
  const f = selectedFixture(t),
    legacy = f.legacy(),
    owner = f.open();
  const derive = t.mock.method(
    PreparedRuntimeSourceSeed,
    'create',
    PreparedRuntimeSourceSeed.create
  );
  owner.initializeMetadata();
  const original = owner.captureRecipeSelection({
    ...f.selection,
    selection: {
      kind: 'reference',
      reference: { sourceId: f.grant.targetId, revision: legacy.record.revision },
    },
  });
  const selected = owner.prepareRecipeSelection(original, () => {});
  await assert.rejects(selected.result, { code: 'held' });
  assert.deepEqual(await selected.settlement, { confirmed: true });
  original.assertCurrent();
  assert.throws(() => owner.resolvePreparedRecipe(original, f.recipe), { code: 'held' });
  assert.equal(existsSync(f.headerPath), false);
  assert.equal(derive.mock.callCount(), 0);
  assert.deepEqual(f.commands().read(legacy.receipt.commandId), legacy.receipt);
  await owner.close();
});

for (const surface of ['owner', 'unselected-member', 'template'] as const) {
  test(
    'selected original pins the full raw parent at owner construction: ' + surface,
    async (t) => {
      const f = selectedFixture(t),
        owner = f.open(),
        before = structuredClone(f.profile);
      if (surface === 'owner') f.profile.owner.profileId = 'TEST-substituted-parent';
      if (surface === 'unselected-member')
        f.profile.runtime!.members[1]!.model = 'TEST-substituted-model';
      if (surface === 'template')
        f.profile.runtime!.providerTemplates![0]!.environment.TEST_SECRET =
          'TEST-substituted-template';
      assert.throws(() => owner.captureRecipeSelection(f.selection), { code: 'held' });
      Object.assign(f.profile, before);
      assert.throws(() => owner.captureRecipeSelection(f.selection), { code: 'held' });
      const fresh = f.open();
      fresh.captureRecipeSelection(f.selection).assertCurrent();
      await fresh.close();
      await owner.close();
    }
  );
}

test('selected originals reject copied, forged and foreign holders without poisoning the actual original', async (t) => {
  const f = selectedFixture(t),
    owner = f.open(),
    other = f.open();
  const original = owner.captureRecipeSelection(f.selection);
  const forged = Object.create(
    RuntimeSourceRecipeOriginal.prototype
  ) as RuntimeSourceRecipeOriginal;
  for (const value of [
    { ...original } as RuntimeSourceRecipeOriginal,
    forged,
    other.captureRecipeSelection(f.selection),
  ]) {
    assert.throws(() => owner.projectRecipeConfiguration(value, selectedLaunchConfiguration), {
      code: 'held',
    });
    const rejected = owner.prepareRecipeSelection(value, () => {});
    await assert.rejects(rejected.result, { code: 'held' });
    assert.deepEqual(await rejected.settlement, { confirmed: true });
  }
  assert.throws(() =>
    Reflect.construct(RuntimeSourceRecipeOriginal, [Symbol('TEST-foreign'), {}, {}])
  );
  const selected = owner.prepareRecipeSelection(original, () => {});
  (await selected.result).assertCurrent();
  assert.throws(() => owner.resolvePreparedRecipe(original, { ...f.recipe, model: 'TEST-wrong' }), {
    code: 'held',
  });
  assert.deepEqual(owner.resolvePreparedRecipe(original, f.recipe), f.recipe);
  await Promise.all([owner.close(), other.close()]);
});

test('selected template resolution permits only the established public label projection', async (t) => {
  const f = selectedFixture(t),
    owner = f.open();
  const original = owner.captureRecipeSelection({
    ...f.selection,
    slot: { kind: 'template', index: 0 },
  });
  const selected = owner.prepareRecipeSelection(original, () => {});
  await selected.result;
  const recipe = {
    ...structuredClone(f.profile.runtime!.providerTemplates![0]!),
    teamId: f.selection.scope.teamId,
    memberId: 'TEST-added',
    principalId: 'TEST-added-agent',
    sessionId: 'TEST-added-session',
    generation: 2,
    configRevision: 'TEST-added-config',
  };
  assert.deepEqual(owner.resolvePreparedRecipe(original, recipe), recipe);
  assert.throws(
    () => owner.resolvePreparedRecipe(original, { ...recipe, teamId: 'TEST-foreign-team' }),
    { code: 'held' }
  );
  assert.throws(
    () =>
      owner.resolvePreparedRecipe(original, {
        ...recipe,
        environment: { ...recipe.environment, TEST_SECRET: 'TEST-substitution' },
      }),
    { code: 'held' }
  );
  assert.deepEqual(owner.resolvePreparedRecipe(original, recipe), recipe);
  await owner.close();
});

test('a captured current pointer can retire without poisoning an independent historical original', async (t) => {
  const f = selectedFixture(t),
    warm = f.open(),
    published = await f.publish(warm, 'TEST-current-first');
  await warm.close();
  const owner = f.open(),
    a = owner.captureRecipeSelection(f.selection);
  const b = owner.captureRecipeSelection({
    ...f.selection,
    selection: { kind: 'reference', reference: a.reference! },
  });
  const derive = t.mock.method(
    PreparedRuntimeSourceSeed,
    'create',
    PreparedRuntimeSourceSeed.create
  );
  const pa = owner.prepareRecipeSelection(a, () => {}),
    pb = owner.prepareRecipeSelection(b, () => {});
  await Promise.all([pa.result, pb.result, pa.settlement, pb.settlement]);
  assert.equal(derive.mock.callCount(), 2, 'Current and historical selections retain separate original owners');
  const next = await f.publish(owner, 'TEST-current-second');
  assert.equal(derive.mock.callCount(), 3, 'The publication prepares its own original owner');
  assert.notEqual(next.selection!.revision, published.selection!.revision);
  assert.throws(() => a.assertCurrent(), { code: 'held' });
  b.assertCurrent();
  assert.deepEqual(owner.resolvePreparedRecipe(b, f.recipe), f.recipe);
  const again = owner.prepareRecipeSelection(b, () => {});
  (await again.result).assertCurrent();
  assert.equal(derive.mock.callCount(), 3, 'Historical replay retains its own actual proof');
  assert.throws(() => a.assertCurrent(), { code: 'held' });
  await owner.close();
});

test('captured source absence cannot turn into a later current selection', async (t) => {
  const f = selectedFixture(t),
    owner = f.open(),
    original = owner.captureRecipeSelection(f.selection);
  assert.equal(original.reference, undefined);
  const published = await f.publish(owner, 'TEST-later-source');
  const selected = owner.prepareRecipeSelection(original, () => {});
  await assert.rejects(selected.result, { code: 'held' });
  assert.deepEqual(await selected.settlement, { confirmed: true });
  assert.equal(original.reference, undefined);
  assert.equal(
    owner.captureRecipeSelection(f.selection).reference!.revision,
    published.selection!.revision
  );
  await owner.close();
});

test('adopted selected source proof retains its original after a new current publication', async (t) => {
  const f = selectedFixture(t),
    owner = f.open();
  const first = await f.publish(owner, 'TEST-adopted-source');
  const original = owner.captureRecipeSelection(f.selection);
  const selected = owner.prepareRecipeSelection(original, () => {});
  const proof = await selected.result;
  assert.deepEqual(await selected.settlement, { confirmed: true });
  assert.deepEqual(owner.resolvePreparedRecipe(original, f.recipe), f.recipe);
  original.assertCurrent(); // The original relation still gates actual publication.
  const second = await f.publish(owner, 'TEST-next-current-source');
  assert.notEqual(second.selection!.revision, first.selection!.revision);
  assert.equal(
    owner.captureRecipeSelection(f.selection).reference!.revision,
    second.selection!.revision
  );
  proof.assertCurrent(); // The admitted run keeps its immutable source, not the new pointer.
  assert.equal(original.reference!.revision, first.selection!.revision);
  await owner.close();
});

test('selected Windows process origin uses its owned raw source without global initialization', async (t) => {
  const f = selectedFixture(t);
  // Metadata-only product broker selection; no broker executable or process is launched.
  const broker = { path: 'C:\\TEST\\broker.exe', sha256: 'b'.repeat(64),
    arch: 'x64' as const, protocol: 1 as const };
  f.profile.management![0]!.windowsBroker = broker;
  f.recipe.windowsBroker = broker;
  f.profile.processCustody = { kind: 'main-windows-v1' };
  const warm = f.open(),
    published = await f.publish(warm, 'TEST-selected-windows-origin');
  await warm.close();
  const owner = f.open(),
    other = f.open();
  const initialize = t.mock.method(owner, 'initialize', () =>
    assert.fail('TEST selected origin cannot initialize all sources')
  );
  const original = owner.captureRecipeSelection(f.selection);
  assert.throws(() => owner.preparedProcessOrigin(original, f.recipe), { code: 'held' });
  const preparation = owner.prepareRecipeSelection(original, () => {});
  const proof = await preparation.result;
  assert.deepEqual(await preparation.settlement, { confirmed: true });
  const derive = t.mock.method(PreparedRuntimeSourceSeed, 'create', () =>
    assert.fail('TEST prepared process origin cannot repeat source derivation')
  );
  const before = f.files();
  try {
    const origin = owner.preparedProcessOrigin(original, f.recipe);
    assert.ok(origin);
    assert.equal(origin.sourceId, f.grant.targetId);
    assert.equal(origin.revision, published.selection!.revision);
    assert.equal(origin.origin.kind, 'runtime');
    if (origin.origin.kind !== 'runtime') assert.fail('TEST runtime origin required');
    assert.deepEqual(origin.origin.scope, f.selection.scope);
    assert.equal(origin.origin.projectPath, f.selection.projectPath);
    assert.equal(origin.origin.memberId, f.recipe.memberId);
    assert.throws(
      () =>
        owner.preparedProcessOrigin(original, {
          ...f.recipe,
          environment: { ...f.recipe.environment, TEST_SECRET: 'TEST-other-material' },
        }),
      { code: 'held' }
    );
    assert.throws(() => other.preparedProcessOrigin(original, f.recipe), { code: 'held' });
    assert.deepEqual(owner.preparedProcessOrigin(original, f.recipe), origin);
    proof.assertCurrent();
    assert.deepEqual(f.files(), before);
    assert.equal(initialize.mock.callCount(), 0);
    assert.equal(derive.mock.callCount(), 0);
    assert.equal(f.nativeChecks(), 0);
  } finally {
    await owner.close();
    await other.close();
  }
});

test('an explicit retained source absence never selects the current source', async (t) => {
  const f = selectedFixture(t),
    warm = f.open();
  await f.publish(warm, 'TEST-existing-current-source');
  await warm.close();
  const owner = f.open();
  const derive = t.mock.method(
    PreparedRuntimeSourceSeed,
    'create',
    PreparedRuntimeSourceSeed.create
  );
  const original = owner.captureRecipeSelection({ ...f.selection, selection: { kind: 'absent' } });
  assert.equal(original.reference, undefined);
  const selected = owner.prepareRecipeSelection(original, () => {});
  const proof = await selected.result;
  assert.deepEqual(await selected.settlement, { confirmed: true });
  proof.assertCurrent();
  assert.deepEqual(owner.resolvePreparedRecipe(original, f.recipe), f.recipe);
  assert.equal(derive.mock.callCount(), 0);
  await owner.close();
});

for (const loss of ['header', 'index', 'receipt', 'outer-lease'] as const) {
  test(
    'selected source retains actual ' + loss + ' loss after identical restoration',
    async (t) => {
      const f = selectedFixture(t),
        warm = f.open();
      await f.publish(warm, 'TEST-selected-loss');
      await warm.close();
      const owner = f.open(),
        original = owner.captureRecipeSelection(f.selection);
      const selected = owner.prepareRecipeSelection(original, () => {}),
        proof = await selected.result;
      const receipt = f.commands().read('TEST-selected-loss')!;
      const indexPath = join(f.root, 'runtime-sources', 'index.json');
      const path = loss === 'header' ? f.headerPath : indexPath;
      const bytes = readFileSync(path),
        moved = f.root + '-TEST-moved';
      if (loss === 'outer-lease') renameSync(f.root, moved);
      else if (loss === 'receipt') f.commands().write({ ...receipt, fingerprint: 'f'.repeat(64) });
      else rmSync(path);
      try {
        assert.throws(() => proof.assertCurrent());
      } finally {
        if (loss === 'outer-lease') renameSync(moved, f.root);
        else if (loss === 'receipt') f.commands().write(receipt);
        else writeFileSync(path, bytes, { mode: 0o600 });
      }
      assert.throws(() => proof.assertCurrent(), { code: 'held' });
      assert.throws(() => owner.resolvePreparedRecipe(original, f.recipe), { code: 'held' });
      const fresh = f.open();
      fresh.initializeMetadata();
      fresh.captureRecipeSelection(f.selection).assertCurrent();
      await Promise.all([owner.close(), fresh.close()]);
    }
  );
}

test('completed selected proofs survive admission seal but refuse non-void preparation guards', async (t) => {
  const f = selectedFixture(t),
    warm = f.open();
  await f.publish(warm, 'TEST-seal-original');
  await warm.close();
  let admission = true;
  const owner = f.open(f.profile, () => {
    f.assertWriter();
    if (!admission) throw new Error('TEST sealed');
  });
  const original = owner.captureRecipeSelection(f.selection);
  for (const returned of [false, Promise.reject(new Error('TEST asynchronous guard'))]) {
    const invalid = owner.prepareRecipeSelection(original, () => returned);
    await assert.rejects(invalid.result, { code: 'held' });
    assert.deepEqual(await invalid.settlement, { confirmed: true });
  }
  const selected = owner.prepareRecipeSelection(original, () => {}),
    proof = await selected.result;
  owner.seal();
  admission = false;
  proof.assertCurrent();
  assert.deepEqual(owner.resolvePreparedRecipe(original, f.recipe), f.recipe);
  await assert.rejects(owner.prepareRecipeSelection(original, () => {}).result, { code: 'held' });
  await owner.close();
});

test(
  'selected source waiters keep independent cutoffs while sharing actual material',
  { timeout: 15000 },
  async (t) => {
    const f = selectedFixture(t),
      warm = f.open();
    await f.publish(warm, 'TEST-cutoff-original');
    await warm.close();
    const owner = f.open(),
      a = owner.captureRecipeSelection(f.selection);
    const entered = Promise.withResolvers<void>(),
      release = Promise.withResolvers<void>();
    const create = PreparedRuntimeSourceSeed.create;
    let active = true,
      observe: (() => void) | undefined;
    const derive = t.mock.method(
      PreparedRuntimeSourceSeed,
      'create',
      async (...args: Parameters<typeof create>) => {
        observe = args[3];
        entered.resolve();
        await release.promise;
        return create(...args);
      }
    );
    const pa = owner.prepareRecipeSelection(a, () => {
      if (!active) throw new Error('TEST expired A');
    });
    const pb = owner.prepareRecipeSelection(a, () => {});
    const refused = assert.rejects(pa.result, /TEST expired A|held/);
    try {
      await entered.promise;
      assert.ok(observe);
      active = false;
      observe();
      active = true;
      assert.equal(derive.mock.callCount(), 1);
    } finally {
      release.resolve();
    }
    await refused;
    (await pb.result).assertCurrent();
    assert.deepEqual(await pa.settlement, { confirmed: true });
    assert.deepEqual(await pb.settlement, { confirmed: true });
    assert.deepEqual(owner.resolvePreparedRecipe(a, f.recipe), f.recipe);
    assert.equal(derive.mock.callCount(), 1);
    await owner.close();
  }
);

test(
  'selected source settlement and close retain the actual derivation after seal',
  { timeout: 15000 },
  async (t) => {
    const f = selectedFixture(t),
      warm = f.open();
    await f.publish(warm, 'TEST-selected-drain');
    await warm.close();
    const owner = f.open(),
      original = owner.captureRecipeSelection(f.selection);
    const entered = Promise.withResolvers<void>(),
      release = Promise.withResolvers<void>();
    const create = PreparedRuntimeSourceSeed.create;
    t.mock.method(
      PreparedRuntimeSourceSeed,
      'create',
      async (...args: Parameters<typeof create>) => {
        entered.resolve();
        await release.promise;
        return create(...args);
      }
    );
    const selected = owner.prepareRecipeSelection(original, () => {});
    const refused = assert.rejects(selected.result, { code: 'held' });
    let settled = false,
      closed = false,
      closing: Promise<void> | undefined;
    const completion = selected.settlement.then((value) => {
      settled = true;
      return value;
    });
    try {
      await entered.promise;
      closing = owner.close().then(() => {
        closed = true;
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(settled, false);
      assert.equal(closed, false);
      original.assertCurrent();
    } finally {
      release.resolve();
      await Promise.allSettled([refused, closing, completion]);
    }
    assert.deepEqual(await completion, { confirmed: true });
    assert.equal(closed, true);
    assert.equal(f.nativeChecks(), 0);
  }
);

for (const boundary of ['metadata', 'capture', 'operation'] as const) {
  test('selected source latches actual outer admission loss at ' + boundary, async (t) => {
    const f = selectedFixture(t),
      owner = f.open(),
      original = owner.captureRecipeSelection(f.selection);
    const selected = owner.prepareRecipeSelection(original, () => {}),
      proof = await selected.result;
    const moved = f.root + '-TEST-outer',
      originalBytes = structuredClone(f.profile);
    let refused: Promise<void> | undefined;
    try {
      if (boundary === 'operation') {
        const invalid = owner.prepareRecipeSelection(original, () => {
          renameSync(f.root, moved);
        });
        refused = assert.rejects(invalid.result);
      } else {
        renameSync(f.root, moved);
        assert.throws(() =>
          boundary === 'metadata'
            ? owner.initializeMetadata()
            : owner.captureRecipeSelection(f.selection)
        );
      }
    } finally {
      if (existsSync(moved)) renameSync(moved, f.root);
    }
    await refused;
    assert.deepEqual(f.profile, originalBytes);
    assert.throws(
      () => proof.assertCurrent(),
      { code: 'held' },
      'Outer failure cannot disappear on identical restoration'
    );
    const fresh = f.open();
    fresh.captureRecipeSelection(f.selection).assertCurrent();
    await Promise.all([owner.close(), fresh.close()]);
  });
}

test('retained metadata inventory needs no raw slot and remains checking-only after seal', async (t) => {
  const f = fixture(t),
    owner = f.open(),
    before = readdirSync(f.root).sort();
  assert.equal(f.profile.runtime, undefined);
  const derive = t.mock.method(
    PreparedRuntimeSourceSeed,
    'create',
    PreparedRuntimeSourceSeed.create
  );
  const original = owner.initializeMetadata();
  assert.equal(original.assertCurrent(), undefined);
  await assert.rejects(
    owner.prepareRecipeSelection(original as RuntimeSourceRecipeOriginal, () => {}).result,
    { code: 'held' }
  );
  owner.seal();
  assert.equal(original.assertCurrent(), undefined);
  assert.throws(() => owner.initializeMetadata(), { code: 'held' });
  assert.equal(derive.mock.callCount(), 0);
  assert.equal(existsSync(f.headerPath), false);
  assert.deepEqual(readdirSync(f.root).sort(), before);
  const moved = f.root + '-TEST-metadata-original';
  renameSync(f.root, moved);
  try {
    assert.throws(() => original.assertCurrent());
  } finally {
    renameSync(moved, f.root);
  }
  assert.throws(() => original.assertCurrent(), { code: 'held' });
  await owner.close();
});

test('valid unrelated source publication preserves the exact selected original', async (t) => {
  const f = selectedFixture(t),
    warm = f.open();
  await f.publish(warm, 'TEST-first-family');
  await warm.close();
  const owner = f.open(),
    original = owner.captureRecipeSelection(f.selection);
  (await owner.prepareRecipeSelection(original, () => {}).result).assertCurrent();
  const grant = {
    ...f.grant,
    targetId: 'd'.repeat(64),
    contextId: 'TEST-unrelated-context',
    projectPath: null,
  };
  const revision = (await owner.current({ grant })).revision;
  const published = await owner.publish(
    {
      grant,
      commandId: 'TEST-unrelated-family',
      expectedRevision: revision,
      candidate: f.candidate,
    },
    () => {}
  );
  assert.equal(published.phase, 'published');
  original.assertCurrent();
  assert.deepEqual(owner.resolvePreparedRecipe(original, f.recipe), f.recipe);
  await owner.close();
});

test('source construction checks normal admission before creating either physical namespace', (t) => {
  const f = fixture(t),
    before = readdirSync(f.root).sort();
  let normal = 0,
    cleanup = 0;
  assert.throws(
    () =>
      new RuntimeSourceIndex(
        f.profile,
        () => {
          normal++;
          f.assertWriter();
          throw new Error('TEST admission sealed');
        },
        {
          assertCleanupWriter: () => {
            cleanup++;
            f.assertWriter();
          },
        }
      ),
    /TEST admission sealed/
  );
  assert.equal(normal, 1);
  assert.deepEqual(
    readdirSync(f.root).sort(),
    before,
    'a live cleanup lease is not new-admission authority'
  );
  assert.equal(cleanup, 0);
});

test('initial public source revision uses the full private seed and one retained descriptor across cold owners', async (t) => {
  const f = fixture(t),
    owner = f.open(),
    first = await owner.current({ grant: f.grant });
  assert.notEqual(
    first.revision,
    runtimeDigest({ grant: f.grant, seed: f.profile.management![0]! })
  );
  assert.equal(JSON.stringify(first).includes('TEST-private-original'), false);
  await owner.close();
  const cold = f.open();
  assert.deepEqual(await cold.current({ grant: f.grant }), first);
  await cold.close();
  const changed = structuredClone(f.profile);
  changed.management![0]!.environment.TEST_SECRET = 'TEST-private-replacement';
  assert.notEqual((await f.open(changed).current({ grant: f.grant })).revision, first.revision);
  assert.equal(f.nativeChecks(), 0);
});

test('new publication retains its strong marker and cold bootstrap prepares only referenced original seeds', async (t) => {
  const f = fixture(t),
    owner = f.open();
  const initial = await owner.current({ grant: f.grant }),
    published = await f.publish(owner, 'TEST-strong');
  assert.equal(published.phase, 'published');
  const saved = f.commands().read('TEST-strong');
  assert.ok(saved?.kind === 'runtime.source');
  assert.equal(saved.selectionFingerprintKdf?.version, 1);
  assert.equal(saved.selectionDigest, initial.revision);
  assert.equal(JSON.stringify(saved).includes('TEST-private-original'), false);
  await owner.close();
  const selected = structuredClone(f.profile);
  selected.management!.push({
    ...selected.management![0]!,
    profileId: 'TEST-unused',
    configRevision: 'TEST-unused-revision',
    environment: { ...selected.management![0]!.environment, TEST_SECRET: 'TEST-unreferenced' },
  });
  const calls: string[] = [],
    create = PreparedRuntimeSourceSeed.create;
  t.mock.method(PreparedRuntimeSourceSeed, 'create', async (...args: Parameters<typeof create>) => {
    calls.push(args[0].profileId);
    return create(...args);
  });
  const cold = f.open(selected);
  assert.deepEqual(cold.retainedManagementState(), { profiles: [], unavailable: [{
    profileId: published.selection!.profileId, configRevision: published.selection!.configRevision,
  }], hasCommands: true }, 'cold state reports the retained original without global admission');
  assert.deepEqual(calls, [], 'metadata observation does not derive referenced or unused seeds');
  await cold.initialize();
  assert.deepEqual(calls, ['TEST-seed']);
  assert.deepEqual(await cold.current({ grant: f.grant }), published.selection);
  assert.equal(cold.retainedManagementState().profiles.length, 1);
  assert.equal(f.nativeChecks(), 0);
});

test('a retained seed-protected selection preserves the first receipt anchor across continuation and replay', async (t) => {
  const f = fixture(t),
    legacy = await f.protectedLegacy(),
    owner = f.open();
  assert.equal((await owner.current({ grant: f.grant })).revision, legacy.record.revision);
  const next = await f.publish(owner, 'TEST-strong-continuation');
  const saved = f.commands().read('TEST-strong-continuation');
  assert.ok(saved?.kind === 'runtime.source' && saved.selectionFingerprintKdf);
  assert.equal(saved.expectedRevision, legacy.record.revision);
  assert.equal(saved.selectionDigest, legacy.selectionDigest, 'the same protected seed keeps its exact original digest');
  assert.deepEqual(f.commands().read(legacy.receipt.commandId), legacy.receipt);
  await owner.close();
  const cold = f.open();
  await cold.initialize();
  const retained = await cold.retained({ grant: f.grant });
  assert.equal(retained[0]!.revision, legacy.selectionDigest);
  assert.deepEqual(
    retained.slice(1).map((row) => row.revision),
    [legacy.record.revision, next.selection!.revision]
  );
  assert.equal(
    (await cold.lookup({ grant: f.grant, commandId: legacy.receipt.commandId }))?.phase,
    'published'
  );
  assert.equal(f.nativeChecks(), 0);
});

test('missing protected header cannot be recreated from a successful original source receipt', async (t) => {
  const f = fixture(t),
    owner = f.open();
  await f.publish(owner, 'TEST-strong');
  await owner.close();
  const receipt = f.commands().read('TEST-strong');
  rmSync(f.headerPath);
  const cold = f.open();
  assert.throws(() => cold.assertFingerprintIdentityCreationEligible(), { code: 'held' });
  await assert.rejects(cold.initialize());
  assert.equal(existsSync(f.headerPath), false);
  assert.deepEqual(f.commands().read('TEST-strong'), receipt);
  assert.equal(f.nativeChecks(), 0);
});

test('cold changed private seed remains unavailable without replacing the published source or namespace', async (t) => {
  const f = fixture(t),
    owner = f.open(),
    published = await f.publish(owner, 'TEST-strong');
  await owner.close();
  const header = readFileSync(f.headerPath),
    changed = structuredClone(f.profile);
  changed.management![0]!.environment.TEST_SECRET = 'TEST-different-private-value';
  const cold = f.open(changed);
  await cold.initialize();
  assert.deepEqual(cold.retainedManagementState().profiles, []);
  assert.deepEqual(cold.retainedManagementState().unavailable, [
    {
      profileId: published.selection!.profileId,
      configRevision: published.selection!.configRevision,
    },
  ]);
  await assert.rejects(cold.current({ grant: f.grant }));
  assert.deepEqual(readFileSync(f.headerPath), header);
  assert.equal(f.commands().read('TEST-strong')?.phase, 'published');
});

test('independent Main cold verification pins the original Header and cannot create one or allocate native work', async (t) => {
  const f = fixture(t),
    owner = f.open(),
    published = await f.publish(owner, 'TEST-strong');
  await owner.close();
  const profile = runtimeSourceProcessContextSchema.parse(f.profile);
  const reference = { sourceId: f.grant.targetId, revision: published.selection!.revision };
  const read = (proofs: PreparedRuntimeSourceSeeds) =>
    readRetainedRuntimeSourceSelections(profile, [f.grant], () => {}, proofs, reference);
  const prepare = (proofs: PreparedRuntimeSourceSeeds) =>
    prepareRetainedRuntimeSourceSelection(profile, [f.grant], reference, proofs, () => {});
  const derive = t.mock.method(
    PreparedRuntimeSourceSeed,
    'create',
    PreparedRuntimeSourceSeed.create
  );
  const before = readdirSync(f.root).sort(),
    header = readFileSync(f.headerPath),
    beforeFiles = f.files();
  const receipt = f.commands().read('TEST-strong'),
    proofs = new PreparedRuntimeSourceSeeds();
  assert.ok(receipt?.kind === 'runtime.source' && receipt.selectionFingerprintKdf);
  assert.throws(() => read(proofs));
  await prepare(proofs);
  assert.deepEqual(
    read(proofs).map((row) => row.record.revision),
    [reference.revision]
  );
  assert.equal(derive.mock.callCount(), 1);
  assert.deepEqual(readFileSync(f.headerPath), header);
  assert.deepEqual(readdirSync(f.root).sort(), before);
  assert.deepEqual(f.files(), beforeFiles);
  assert.equal(existsSync(f.headerPath), true);
  assert.deepEqual(f.commands().read('TEST-strong'), receipt);

  rmSync(f.headerPath);
  const missing = readdirSync(f.root).sort(),
    missingFiles = f.files(),
    cold = new PreparedRuntimeSourceSeeds();
  assert.throws(
    () => read(proofs),
    HostFingerprintIdentityUnavailable,
    'first observed header loss keeps its exact refusal'
  );
  assert.throws(() => read(proofs), { code: 'held' }, 'issued proof remains permanently held');
  await assert.rejects(prepare(cold), { code: 'held' });
  assert.throws(() => read(cold), { code: 'held' });
  assert.equal(
    derive.mock.callCount(),
    1,
    'missing original refuses before new crypto preparation'
  );
  assert.deepEqual(readdirSync(f.root).sort(), missing);
  assert.deepEqual(f.files(), missingFiles);
  assert.equal(existsSync(f.headerPath), false);
  assert.deepEqual(f.commands().read('TEST-strong'), receipt);
  assert.equal(f.nativeChecks(), 0);
});

for (const loss of ['missing', 'different-descriptor'] as const) {
  test(
    'independent Main refuses a ' + loss + ' protected Header before derivation without effects',
    async (t) => {
      const f = fixture(t),
        owner = f.open(),
        published = await f.publish(owner, 'TEST-strong');
      await owner.close();
      if (loss === 'missing') rmSync(f.headerPath);
      else {
        const identity = new FileHostFingerprintIdentity(
          f.root,
          {
            ownerId: f.profile.owner.ownerId,
            profileId: f.profile.owner.profileId,
          },
          () => {}
        ).readExisting();
        assert.ok(identity);
        const salt = identity.value.fingerprintKdf.salt;
        writeFileSync(
          f.headerPath,
          JSON.stringify({
            ...identity.value,
            fingerprintKdf: {
              ...identity.value.fingerprintKdf,
              salt: (salt[0] === '0' ? '1' : '0') + salt.slice(1),
            },
          }),
          { mode: 0o600 }
        );
      }
      const before = f.files(),
        profile = runtimeSourceProcessContextSchema.parse(f.profile);
      const proofs = new PreparedRuntimeSourceSeeds();
      const reference = { sourceId: f.grant.targetId, revision: published.selection!.revision };
      const create = t.mock.method(PreparedRuntimeSourceSeed, 'create', () =>
        assert.fail('lost protected Header must refuse before derivation')
      );
      await assert.rejects(
        prepareRetainedRuntimeSourceSelection(profile, [f.grant], reference, proofs, () => {}),
        { code: 'held' }
      );
      assert.throws(
        () => readRetainedRuntimeSourceSelections(profile, [f.grant], () => {}, proofs, reference),
        { code: 'held' }
      );
      assert.equal(create.mock.callCount(), 0);
      assert.deepEqual(f.files(), before);
      assert.equal(existsSync(f.headerPath), loss !== 'missing');
      assert.equal(f.nativeChecks(), 0);
    }
  );
}

test(
  'source seal joins the actual original fingerprint preparation before cleanup settles',
  { timeout: 15000 },
  async (t) => {
    const f = fixture(t),
      owner = f.open();
    const entered = Promise.withResolvers<void>(),
      release = Promise.withResolvers<void>();
    const create = PreparedRuntimeSourceSeed.create;
    t.mock.method(
      PreparedRuntimeSourceSeed,
      'create',
      async (...args: Parameters<typeof create>) => {
        entered.resolve();
        await release.promise;
        return create(...args);
      }
    );
    const pending = owner.current({ grant: f.grant });
    const rejected = assert.rejects(pending);
    let closed = false;
    let closing: Promise<void> | undefined;
    try {
      await Promise.race([
        entered.promise,
        pending.then(() => {
          throw new Error('TEST preparation completed before its barrier');
        }),
      ]);
      closing = owner.close().then(() => {
        closed = true;
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(
        closed,
        false,
        'public refusal does not settle the actual preparation dependency'
      );
      assert.equal([...f.commands().list()].length, 0);
      assert.equal(f.nativeChecks(), 0);
    } finally {
      release.resolve();
      await Promise.allSettled([closing, rejected]);
    }
    await rejected;
    assert.equal(closed, true);
    assert.equal([...f.commands().list()].length, 0);
  }
);

for (const surface of ['prepared', 'published', 'index'] as const)
  for (const boundary of ['before', 'after'] as const)
    test(`source ${surface} ${boundary}-write uncertainty retains its original owner`, async (t) => {
      const f = fixture(t),
        owner = f.open();
      const commandId = `TEST-uncertain-${surface}-${boundary}`;
      const input = {
        grant: f.grant,
        commandId,
        expectedRevision: (await owner.current({ grant: f.grant })).revision,
        candidate: f.candidate,
      };
      const write = FileManagementCommandStore.prototype.write;
      const publish = FileRuntimeSourceIndex.prototype.publish;
      let failures = 0,
        admissions = 0;
      const fail = () => {
        failures++;
        throw new Error('TEST own write uncertain');
      };
      const fault =
        surface === 'index'
          ? t.mock.method(
              FileRuntimeSourceIndex.prototype,
              'publish',
              function (this: FileRuntimeSourceIndex, ...args: Parameters<typeof publish>) {
                if (boundary === 'before') fail();
                publish.apply(this, args);
                fail();
              }
            )
          : t.mock.method(
              FileManagementCommandStore.prototype,
              'write',
              function (this: FileManagementCommandStore, row: Parameters<typeof write>[0]) {
                const selected = row.commandId === commandId && row.phase === surface;
                if (selected && boundary === 'before') fail();
                write.call(this, row);
                if (selected) fail();
              }
            );
      try {
        await assert.rejects(
          owner.publish(input, () => {
            admissions++;
          }),
          /TEST own write uncertain/
        );
      } finally {
        fault.mock.restore();
      }
      assert.equal(failures, 1);
      assert.equal(
        admissions,
        surface === 'prepared' ? 0 : 1,
        'existing admission ordering is unchanged'
      );
      const receipt = f.commands().read(commandId);
      const path = join(f.root, 'runtime-sources', 'index.json');
      const indexBytes = existsSync(path) ? readFileSync(path) : undefined;
      await assert.rejects(owner.lookup({ grant: f.grant, commandId }), { code: 'held' });
      await assert.rejects(owner.close(), { code: 'held' });
      assert.deepEqual(
        f.commands().read(commandId),
        receipt,
        'uncertain owner cannot adopt or repair a row'
      );
      assert.deepEqual(existsSync(path) ? readFileSync(path) : undefined, indexBytes);
      const cold = f.open();
      const recovered = await cold.lookup({ grant: f.grant, commandId });
      if (surface === 'prepared' && boundary === 'before') assert.equal(recovered, null);
      else
        assert.equal(
          recovered?.phase,
          surface === 'published' || (surface === 'index' && boundary === 'after')
            ? 'published'
            : 'prepared'
        );
      await cold.close();
      assert.equal(f.nativeChecks(), 0);
    });

test('source lookup retains physical index loss across exact byte restoration', async (t) => {
  const f = fixture(t),
    owner = f.open();
  const published = await f.publish(owner, 'TEST-lookup-index-original');
  await owner.close();
  const path = join(f.root, 'runtime-sources', 'index.json');
  const bytes = readFileSync(path),
    header = readFileSync(f.headerPath);
  const receipt = f.commands().read(published.commandId);
  const cold = f.open();
  const entered = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  const create = PreparedRuntimeSourceSeed.create;
  t.mock.method(PreparedRuntimeSourceSeed, 'create', async (...args: Parameters<typeof create>) => {
    entered.resolve();
    await release.promise;
    return create(...args);
  });
  const lookup = { grant: f.grant, commandId: published.commandId };
  const pending = cold.lookup(lookup);
  const refused = assert.rejects(pending, { code: 'held' });
  try {
    await Promise.race([
      entered.promise,
      pending.then(() => assert.fail('original preparation was bypassed')),
    ]);
    rmSync(path);
    await assert.rejects(cold.lookup(lookup), { code: 'held' });
    writeFileSync(path, bytes, { mode: 0o600 });
  } finally {
    release.resolve();
    await refused;
  }
  await assert.rejects(cold.lookup(lookup), { code: 'held' });
  await assert.rejects(cold.close(), { code: 'held' });
  const fresh = f.open();
  assert.deepEqual(await fresh.lookup(lookup), published);
  await fresh.close();
  assert.deepEqual(readFileSync(path), bytes);
  assert.deepEqual(readFileSync(f.headerPath), header);
  assert.deepEqual(f.commands().read(published.commandId), receipt);
  assert.equal(f.nativeChecks(), 0);
});

test(
  'a shared source-proof waiter cannot regain an original already observed lost while another waiter survives',
  { timeout: 15000 },
  async (t) => {
    const f = fixture(t),
      cache = new PreparedRuntimeSourceSeeds(),
      seed = f.profile.management![0]!;
    const originalDescriptor = { version: 1 as const, salt: '1'.repeat(32) };
    const entered = Promise.withResolvers<void>(),
      release = Promise.withResolvers<void>();
    const create = PreparedRuntimeSourceSeed.create;
    let aCurrent = true,
      observeWaiters: (() => void) | undefined,
      creations = 0;
    const sharedOriginal = () => {};
    t.mock.method(
      PreparedRuntimeSourceSeed,
      'create',
      async (...args: Parameters<typeof create>) => {
        creations++;
        observeWaiters = args[3];
        try {
          const value = await create(...args);
          entered.resolve();
          await release.promise;
          return value;
        } catch (error) {
          entered.reject(error);
          throw error;
        }
      }
    );
    const assertOriginal = () => {
      if (!aCurrent) throw new Error('TEST original A was lost');
    };
    const a = cache.prepare(seed, originalDescriptor, sharedOriginal, assertOriginal);
    const b = cache.prepare(seed, originalDescriptor, sharedOriginal, () => {});
    const settled = Promise.allSettled([a, b]);
    try {
      await entered.promise;
      assert.equal(creations, 1, 'Both waiters share the original owner and one real derivation');
      const check = observeWaiters;
      assert.ok(check);
      aCurrent = false;
      check(); // B keeps the real derivation alive; A's observed loss must remain sticky.
      aCurrent = true;
    } finally {
      release.resolve();
      await settled;
    }
    await assert.rejects(a);
    const retained = await b;
    assert.equal(cache.current(seed, originalDescriptor), retained);
    assert.equal(f.nativeChecks(), 0);
  }
);

test(
  'a synchronously failing seed or target creation still settles its published preparation slot',
  { timeout: 15000 },
  async (t) => {
    const f = fixture(t),
      cache = new PreparedRuntimeSourceSeeds(),
      seed = f.profile.management![0]!;
    const descriptor = { version: 1 as const, salt: '3'.repeat(32) };
    t.mock.method(PreparedRuntimeSourceSeed, 'create', () => {
      throw new Error('TEST synchronous creation failure');
    });
    await assert.rejects(
      cache.prepare(
        seed,
        descriptor,
        () => {},
        () => {}
      ),
      /TEST synchronous creation failure/
    );
    await cache.settlePreparations();
    assert.throws(() => cache.current(seed, descriptor), { code: 'held' });
    const identity = new FileHostFingerprintIdentity(
      f.root,
      { ownerId: 'TEST-owner', profileId: 'TEST-host' },
      () => {}
    );
    const original = identity.createInitial(() => {}),
      targets = new PreparedManagementTargets(() => original);
    t.mock.method(PreparedManagementTarget, 'create', () => {
      throw new Error('TEST synchronous target failure');
    });
    await assert.rejects(
      targets.prepare(
        seed,
        () => ({ resourceId: 'TEST-resource', directories: [] }),
        () => {},
        () => {}
      ),
      /TEST synchronous target failure/
    );
    await targets.settlePreparations();
    assert.throws(() => targets.current(seed), { code: 'held' });
  }
);

test(
  'selected seed completion joins its own actual cache finalizer, including a reentrant ready read',
  { timeout: 15000 },
  async (t) => {
    const f = fixture(t),
      cache = new PreparedRuntimeSourceSeeds(),
      seed = f.profile.management![0]!;
    const other = { ...structuredClone(seed), profileId: 'TEST-unrelated-source' };
    const descriptor = { version: 1 as const, salt: '2'.repeat(32) };
    const entered = Promise.withResolvers<void>(),
      release = Promise.withResolvers<void>();
    const create = PreparedRuntimeSourceSeed.create;
    t.mock.method(
      PreparedRuntimeSourceSeed,
      'create',
      async (...args: Parameters<typeof create>) => {
        if (args[0].profileId === other.profileId) {
          entered.resolve();
          await release.promise;
        }
        return create(...args);
      }
    );
    const pending = Reflect.get(cache, 'pending') as Map<string, unknown>;
    const prepared = Reflect.get(cache, 'prepared') as Map<string, PreparedRuntimeSourceSeed>;
    const remove = pending.delete.bind(pending),
      publish = prepared.set.bind(prepared);
    let finalized = false,
      unrelatedSettled = false,
      selectedKey: string | undefined;
    const selectedOriginal = () => {};
    t.mock.method(pending, 'delete', (key: string) => {
      if (key === selectedKey) finalized = true;
      return remove(key);
    });
    let ready: Promise<PreparedRuntimeSourceSeed> | undefined;
    t.mock.method(prepared, 'set', (key: string, value: PreparedRuntimeSourceSeed) => {
      publish(key, value);
      if (key === selectedKey) {
        ready = cache
          .prepare(
            seed,
            descriptor,
            selectedOriginal,
            () => {}
          )
          .then((result) => {
            assert.equal(
              finalized,
              true,
              'A ready value still joins the SAME pending cache finalizer'
            );
            return result;
          });
        void ready.catch(() => {});
      }
      return prepared;
    });
    const unrelated = cache
      .prepare(
        other,
        descriptor,
        () => {},
        () => {}
      )
      .then((value) => {
        unrelatedSettled = true;
        return value;
      });
    try {
      await entered.promise;
      const unrelatedKeys = new Set(pending.keys());
      const originalRead = cache.prepare(
        seed,
        descriptor,
        selectedOriginal,
        () => {}
      );
      const selectedKeys = [...pending.keys()].filter(key => !unrelatedKeys.has(key));
      assert.equal(selectedKeys.length, 1, 'The selected source publishes its own pending slot');
      selectedKey = selectedKeys[0]!;
      const original = await originalRead;
      assert.equal(
        finalized,
        true,
        'Material completion includes its actual pending-slot finalizer'
      );
      assert.ok(ready);
      assert.equal(await ready, original);
      assert.equal(unrelatedSettled, false, 'No global join of another source preparation');
    } finally {
      release.resolve();
      await Promise.allSettled([unrelated, ready]);
    }
  }
);

async function candidateMaterialFixture(t: TestContext) {
  const f = fixture(t),
    old = f.profile.management![0]!;
  const seed = providerManagementProfileSchema.parse({
    provider: 'opencode',
    profileId: old.profileId,
    configRevision: old.configRevision,
    accountBinding: old.accountBinding,
    cwd: f.root,
    executable: old.executable,
    environment: {
      HOME: f.root,
      PATH: f.root,
      XDG_CONFIG_HOME: f.root,
      XDG_DATA_HOME: f.root,
      XDG_CACHE_HOME: f.root,
      TEST_SECRET: 'TEST-candidate-secret',
    },
    endpoint: 'http://127.0.0.1:32123',
    timeoutMs: 1000,
    nativeGeneration: 'v2',
    protocolRevision: '2.1.4',
    embedded: {
      version: '2.1.4',
      directory: f.root,
      manifestSha256: '1'.repeat(64),
      platform: process.platform,
      arch: process.arch,
      externalDirectory: 'deny',
    },
    nativeModel: { providerId: 'TEST-provider', modelId: 'TEST-model' },
  });
  const identity = new FileHostFingerprintIdentity(
    f.root,
    { ownerId: f.profile.owner.ownerId, profileId: f.profile.owner.profileId },
    f.assertWriter
  ).createInitial(() => {
    assert.equal(existsSync(f.headerPath), false);
  });
  const current = () => {
    f.assertWriter();
    identity.assertCurrent();
  };
  const prepared = await PreparedRuntimeSourceSeed.create(
    seed,
    identity.value.fingerprintKdf,
    current,
    current
  );
  const grant: ProtectedRuntimeSourceGrant = {
    ...f.grant,
    runtimeId: 'opencode',
    sourceAuthority: { version: 1, kind: 'host-profile' },
  };
  const candidate: RuntimeSourceCandidate = {
    sourceKind: 'app-managed',
    executable: old.executable,
    embedded: {
      version: '2.1.4',
      directory: f.root,
      manifestSha256: '2'.repeat(64),
      platform: process.platform as 'linux' | 'darwin' | 'win32',
      arch: process.arch as 'x64' | 'arm64',
    },
    nativeCli: { executable: old.executable, version: '2.1.4', generation: 'v2' },
    openCodeConfiguration: {
      scope: 'project',
      files: [{ path: join(f.root, 'TEST-config.json'), digest: '3'.repeat(64) }],
      inlineDigest: '4'.repeat(64),
    },
    openCodeDefault: {
      providerId: 'TEST-provider',
      modelId: 'TEST-model',
      variant: 'TEST-variant',
    },
    openCodePreferences: {
      defaultModelId: 'TEST-provider/TEST-model',
      modelLimitOverrides: {
        'TEST-provider/TEST-model': { contextTokens: 2000, outputTokens: 1000 },
      },
    },
  };
  return { ...f, seed, prepared, identity, current, grant, candidate };
}

async function independentMaterial(value: unknown, salt: string): Promise<string> {
  const bytes = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(
      canonicalManagementValue(value),
      Buffer.from(salt, 'hex'),
      32,
      { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (error, result) => (error ? reject(error) : resolve(result))
    );
  });
  return bytes.toString('hex');
}

test('a repaired V2 support directory keeps the seed selection; its manifest and engine still count', async (t) => {
  const f = await candidateMaterialFixture(t);
  assert(f.seed.provider === 'opencode' && f.seed.embedded);
  const moved = { ...f.seed, embedded: { ...f.seed.embedded, directory: f.seed.embedded.directory + '-repaired' } };
  assert.deepEqual(runtimeSourceSeedMaterial(moved), runtimeSourceSeedMaterial(f.seed));
  const changed = { ...f.seed, embedded: { ...f.seed.embedded, manifestSha256: 'f'.repeat(64) } };
  assert.notDeepEqual(runtimeSourceSeedMaterial(changed), runtimeSourceSeedMaterial(f.seed));
});

test('protected candidate uses complete raw C and the unchanged D under one actual Header', async (t) => {
  const f = await candidateMaterialFixture(t),
    descriptor = f.identity.value.fingerprintKdf;
  const proof = await f.prepared.prepareCandidate(f.grant, f.candidate, f.current, () => {});
  const identity = f.prepared.candidateIdentity(proof, f.grant, f.candidate);
  // A repaired V2 support instance changes only its directory; the selection excludes it.
  assert(f.seed.provider === 'opencode' && f.seed.embedded);
  const { directory: _directory, ...embedded } = f.seed.embedded;
  const expectedSeed = await independentMaterial(
    { domain: 'agent-teams/runtime-source-seed/v2', seed: { ...f.seed, embedded } },
    descriptor.salt
  );
  assert.equal(
    identity.selectionDigest,
    runtimeDigest({
      domain: 'agent-teams/runtime-source-selection/v2',
      grant: f.grant,
      seed: { fingerprint: expectedSeed, fingerprintKdf: descriptor },
    })
  );
  assert.equal(
    identity.candidateFingerprint,
    await independentMaterial(
      {
        domain: 'agent-teams/runtime-source-candidate/v3',
        grant: f.grant,
        candidate: f.candidate,
        seedMetadata: { nativeGeneration: 'v2', engineVersion: '2.1.4' },
      },
      descriptor.salt
    )
  );
  assert.deepEqual(identity.fingerprintKdf, descriptor);
  assert.deepEqual(identity.seedMetadata, { nativeGeneration: 'v2', engineVersion: '2.1.4' });
  assert.equal(identity.selectionDigest, f.prepared.selectionDigest(f.grant));
  assert.deepEqual([...f.commands().list()], []);
  assert.equal(f.nativeChecks(), 0);
});

test('each nested candidate field participates in C without replacing the seed or Header', async (t) => {
  const f = await candidateMaterialFixture(t),
    original = structuredClone(f.candidate);
  const first = await f.prepared.prepareCandidate(f.grant, f.candidate, f.current, () => {});
  const initial = f.prepared.candidateIdentity(first, f.grant, f.candidate);
  const mutations: ((candidate: RuntimeSourceCandidate) => void)[] = [
    (row) => {
      row.sourceKind = 'path';
    },
    (row) => {
      row.executable.sha256 = '5'.repeat(64);
    },
    (row) => {
      row.embedded!.manifestSha256 = '6'.repeat(64);
    },
    (row) => {
      row.nativeCli!.version = '2.1.5';
    },
    (row) => {
      assert.ok(row.openCodeConfiguration && !('version' in row.openCodeConfiguration));
      row.openCodeConfiguration!.files[0]!.digest = '7'.repeat(64);
    },
    (row) => {
      assert.ok(row.openCodeConfiguration && !('version' in row.openCodeConfiguration));
      row.openCodeConfiguration!.inlineDigest = null;
    },
    (row) => {
      row.openCodeDefault!.variant = 'TEST-other-variant';
    },
    (row) => {
      row.openCodePreferences!.modelLimitOverrides['TEST-provider/TEST-model']!.outputTokens = 999;
    },
  ];
  for (const mutate of mutations) {
    const candidate = structuredClone(original);
    mutate(candidate);
    const proof = await f.prepared.prepareCandidate(f.grant, candidate, f.current, () => {});
    const next = f.prepared.candidateIdentity(proof, f.grant, candidate);
    assert.notEqual(next.candidateFingerprint, initial.candidateFingerprint);
    assert.equal(next.selectionDigest, initial.selectionDigest);
    assert.deepEqual(next.fingerprintKdf, initial.fingerprintKdf);
  }
  assert.deepEqual(f.prepared.candidateIdentity(first, f.grant, f.candidate), initial);
});

test('only the actual candidate and seed can consume a proof; caller mismatch does not poison it', async (t) => {
  const f = await candidateMaterialFixture(t);
  const proof = await f.prepared.prepareCandidate(f.grant, f.candidate, f.current, () => {});
  const original = f.prepared.candidateIdentity(proof, f.grant, f.candidate);
  for (const copied of [
    structuredClone(proof),
    Object.create(PreparedRuntimeSourceCandidate.prototype),
    new Proxy(proof, {}),
  ]) {
    assert.throws(() => f.prepared.candidateIdentity(copied, f.grant, f.candidate), {
      code: 'held',
    });
  }
  const other = await PreparedRuntimeSourceSeed.create(
    f.seed,
    f.identity.value.fingerprintKdf,
    f.current,
    () => {}
  );
  assert.throws(() => other.candidateIdentity(proof, f.grant, f.candidate), { code: 'held' });
  for (const copied of [
    structuredClone(f.prepared),
    Object.create(PreparedRuntimeSourceSeed.prototype),
    new Proxy(f.prepared, {}),
  ]) {
    await assert.rejects(
      PreparedRuntimeSourceSeed.prototype.prepareCandidate.call(
        copied,
        f.grant,
        f.candidate,
        f.current,
        () => {}
      ),
      { code: 'held' }
    );
  }
  const changed = structuredClone(f.candidate);
  changed.openCodePreferences!.defaultModelId = null;
  assert.throws(() => f.prepared.candidateIdentity(proof, f.grant, changed), { code: 'held' });
  const ownUndefined = structuredClone(f.candidate);
  Reflect.set(ownUndefined, 'TEST-undefined', undefined);
  assert.throws(() => f.prepared.candidateIdentity(proof, f.grant, ownUndefined), { code: 'held' });
  original.candidateFingerprint = '8'.repeat(64);
  assert.notEqual(
    f.prepared.candidateIdentity(proof, f.grant, f.candidate).candidateFingerprint,
    original.candidateFingerprint
  );
  assert.throws(
    () =>
      Reflect.construct(PreparedRuntimeSourceCandidate, [
        Symbol('TEST-forged'),
        f.prepared,
        f.grant,
        f.candidate,
        original,
        () => {},
      ]),
    { code: 'held' }
  );
});

test('fenced material rejects a caller grant getter without invoking it or poisoning the original', async (t) => {
  const f = await candidateMaterialFixture(t);
  const proof = await f.prepared.prepareCandidate(f.grant, f.candidate, f.current, () => {});
  const caller = structuredClone(f.grant);
  let effects = 0;
  Object.defineProperty(caller, 'toJSON', { get() { effects++; return undefined; } });
  assert.throws(() => f.prepared.originalMaterialIdentity(proof, caller, f.candidate, f.current),
    { code: 'held' });
  assert.equal(effects, 0);
  assert.doesNotThrow(() => f.prepared.originalMaterialIdentity(proof, f.grant, f.candidate, f.current));
});

test('fenced material rechecks a distinct caller candidate after the post guard', async (t) => {
  const f = await candidateMaterialFixture(t);
  const proof = await f.prepared.prepareCandidate(f.grant, f.candidate, f.current, () => {});
  const caller = structuredClone(f.candidate);
  let calls = 0;
  assert.throws(() => f.prepared.originalMaterialIdentity(proof, f.grant, caller, () => {
    if (++calls === 2) caller.sourceKind = caller.sourceKind === 'path' ? 'override' : 'path';
  }), { code: 'held' });
  assert.equal(calls, 2);
  assert.doesNotThrow(() => f.prepared.originalMaterialIdentity(proof, f.grant, f.candidate, f.current));
});

test('completed candidate cutoff can retire while a valid original remains available to another caller', async (t) => {
  const f = await candidateMaterialFixture(t);
  let current = true;
  const proof = await f.prepared.prepareCandidate(f.grant, f.candidate, f.current, () => {
    if (!current) throw new Error('TEST caller retired');
  });
  current = false;
  assert.doesNotThrow(() => f.prepared.candidateIdentity(proof, f.grant, f.candidate));
  await assert.rejects(
    f.prepared.prepareCandidate(f.grant, f.candidate, f.current, () => {
      throw new Error('TEST new caller already retired');
    })
  );
  assert.doesNotThrow(() => f.prepared.candidateIdentity(proof, f.grant, f.candidate));
});

test('observed candidate raw-body loss remains sticky after identical restoration', async (t) => {
  const f = await candidateMaterialFixture(t),
    raw = structuredClone(f.candidate);
  const proof = await f.prepared.prepareCandidate(f.grant, f.candidate, f.current, () => {});
  assert.ok(f.candidate.openCodeConfiguration && !('version' in f.candidate.openCodeConfiguration));
  assert.ok(raw.openCodeConfiguration && !('version' in raw.openCodeConfiguration));
  f.candidate.openCodeConfiguration!.files[0]!.digest = '9'.repeat(64);
  assert.throws(() => f.prepared.candidateIdentity(proof, f.grant, raw), { code: 'held' });
  f.candidate.openCodeConfiguration!.files[0]!.digest = raw.openCodeConfiguration!.files[0]!.digest;
  assert.throws(() => f.prepared.candidateIdentity(proof, f.grant, raw), { code: 'held' });
});

test('candidate retains the actual physical Header original after replacement and restoration', async (t) => {
  const f = await candidateMaterialFixture(t);
  const proof = await f.prepared.prepareCandidate(f.grant, f.candidate, f.current, () => {});
  const heldPath = join(f.root, 'TEST-original-header');
  renameSync(f.headerPath, heldPath);
  assert.throws(() => f.prepared.candidateIdentity(proof, f.grant, f.candidate));
  renameSync(heldPath, f.headerPath);
  assert.throws(() => f.prepared.candidateIdentity(proof, f.grant, f.candidate), { code: 'held' });
});

test('candidate guard callbacks must return actual void', async (t) => {
  const f = await candidateMaterialFixture(t);
  for (const callback of [
    () => 1,
    async () => {},
    () => Promise.reject(new Error('TEST async guard')),
  ]) {
    await assert.rejects(
      f.prepared.prepareCandidate(f.grant, f.candidate, callback, () => {}),
      { code: 'held' }
    );
    await assert.rejects(f.prepared.prepareCandidate(f.grant, f.candidate, f.current, callback), {
      code: 'held',
    });
  }
  const proof = await f.prepared.prepareCandidate(f.grant, f.candidate, f.current, () => {});
  assert.doesNotThrow(() => f.prepared.candidateIdentity(proof, f.grant, f.candidate));
});

test(
  'candidate retirement does not settle its actual still-pending crypto callback',
  { timeout: 15000 },
  async (t) => {
    const f = await candidateMaterialFixture(t),
      native = crypto.scrypt;
    const entered = Promise.withResolvers<void>(),
      release = Promise.withResolvers<void>();
    let operationCurrent = true,
      settled = false,
      retained: Buffer | undefined;
    t.mock.method(
      crypto,
      'scrypt',
      (...[input, salt, length, options, callback]: Parameters<typeof crypto.scrypt>) => {
        assert.ok(Buffer.isBuffer(input));
        retained = input;
        native(input, salt, length, options, (error, bytes) => {
          entered.resolve();
          void release.promise.then(() => callback(error, bytes));
        });
      }
    );
    syncBuiltinESMExports();
    const pending = f.prepared.prepareCandidate(f.grant, f.candidate, f.current, () => {
      if (!operationCurrent) throw new Error('TEST original operation retired');
    });
    void pending.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      }
    );
    const refused = assert.rejects(pending, /TEST original operation retired/u);
    try {
      await entered.promise;
      operationCurrent = false;
      await Promise.resolve();
      assert.equal(settled, false);
      assert.ok(retained?.some((byte) => byte !== 0));
    } finally {
      release.resolve();
      await refused;
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
    assert.equal(settled, true);
    assert.ok(retained?.every((byte) => byte === 0));
    const next = await f.prepared.prepareCandidate(f.grant, f.candidate, f.current, () => {});
    assert.doesNotThrow(() => f.prepared.candidateIdentity(next, f.grant, f.candidate));
  }
);

async function mixedSourceMetadataFixture(t: TestContext) {
  const f = await candidateMaterialFixture(t);
  const proof = await f.prepared.prepareCandidate(f.grant, f.candidate, f.current, () => {});
  const sourceIdentity = f.prepared.candidateIdentity(proof, f.grant, f.candidate);
  const receipts = new Map<string, StoredRuntimeSourceCommand>();
  const index = new FileRuntimeSourceIndex(f.root, f.assertWriter);
  const append = (
    input: ProtectedRuntimeSourceInput,
    phase: StoredRuntimeSourceCommand['phase'] = 'published'
  ) => {
    const { expectedRevision, ...fields } = input;
    const record: ProtectedRuntimeSourceRecord = {
      ...fields,
      previousRevision: expectedRevision,
      revision: protectedRuntimeSourceRevision(input),
    };
    const receipt: StoredRuntimeSourceCommand & { sourceIdentity: RuntimeSourceIdentity } = {
      schemaVersion: 1,
      kind: 'runtime.source',
      commandId: input.commandId,
      profileId: input.grant.profileId,
      configRevision: input.grant.configRevision,
      providerId: 'opencode',
      fingerprint: protectedRuntimeSourceFingerprint(input),
      selectionDigest: input.sourceIdentity.selectionDigest,
      selectionFingerprintKdf: input.sourceIdentity.fingerprintKdf,
      resourceId: input.grant.targetId,
      resourceHeld: phase === 'verifying',
      sourceId: input.grant.targetId,
      revision: record.revision,
      expectedRevision,
      sourceIdentity: input.sourceIdentity,
      publicationJson: JSON.stringify(input),
      phase,
      ...(phase === 'verified' || phase === 'published'
        ? { nativeVersion: input.candidate.nativeCli!.version }
        : {}),
    };
    receipts.set(input.commandId, receipt);
    index.publish(record, emptyRuntimeSourceRevision(input.grant.targetId));
    return { record, receipt };
  };
  const read = () => {
    const value = index.read();
    validateMixedRuntimeSourceHistory(
      value,
      { read: (id) => receipts.get(id) },
      validateRuntimeSourceHistory,
      readStoredRuntimeSourcePublication
    );
    return value;
  };
  return { ...f, sourceIdentity, receipts, index, append, read };
}

test('mixed source history keeps indexed unfinished protected originals without asserting runnable admission', async (t) => {
  const f = await mixedSourceMetadataFixture(t);
  const input: ProtectedRuntimeSourceInput = {
    grant: f.grant,
    commandId: 'TEST-protected-unacked',
    expectedRevision: emptyRuntimeSourceRevision(f.grant.targetId),
    candidate: f.candidate,
    sourceIdentity: f.sourceIdentity,
    predecessor: { kind: 'seed' },
  };
  const original = f.append(input, 'held');
  const value = f.read();
  assert.equal(value.schemaVersion, 2);
  assert.deepEqual(value.records, [original.record]);
  assert.equal(f.receipts.get(input.commandId)?.phase, 'held');
  assert.equal(f.receipts.get(input.commandId)?.resourceHeld, false);
  f.receipts.set(input.commandId, { ...original.receipt, phase: 'verifying', resourceHeld: true });
  assert.deepEqual(f.read(), value, 'Structural history preserves the actual unknown phase facts');
  f.receipts.set(input.commandId, {
    ...original.receipt,
    phase: 'verified',
    nativeVersion: '2.1.4',
  });
  assert.deepEqual(f.read(), value, 'Index presence does not write a published ACK');
  assert.equal(f.receipts.get(input.commandId)?.phase, 'verified');
  assert.equal(f.nativeChecks(), 0);
});

test('mixed source append consumes only the exact legacy tail and preserves historical rows and later version 2', async (t) => {
  const f = await mixedSourceMetadataFixture(t);
  const { sourceAuthority: _marker, ...grant } = { ...f.grant, targetId: 'd'.repeat(64) };
  const candidate = { sourceKind: 'captured' as const, executable: f.candidate.executable };
  const selectionDigest = runtimeDigest({ grant, seed: f.seed });
  const input = { grant, commandId: 'TEST-old-tail', expectedRevision: selectionDigest, candidate };
  const fields = {
    previousRevision: selectionDigest,
    commandId: input.commandId,
    grant,
    candidate,
  };
  const old = { ...fields, revision: runtimeDigest(fields) };
  const receipt: StoredRuntimeSourceCommand = {
    schemaVersion: 1,
    kind: 'runtime.source',
    commandId: input.commandId,
    profileId: grant.profileId,
    configRevision: grant.configRevision,
    providerId: grant.runtimeId,
    fingerprint: runtimeDigest(input),
    selectionDigest,
    resourceId: grant.targetId,
    resourceHeld: false,
    sourceId: grant.targetId,
    revision: old.revision,
    expectedRevision: selectionDigest,
    phase: 'published',
  };
  f.receipts.set(receipt.commandId, receipt);
  f.index.publish(old, selectionDigest);
  assert.equal(f.index.read().schemaVersion, 1);
  const next = f.append({
    grant: f.grant,
    commandId: 'TEST-bridge',
    expectedRevision: old.revision,
    candidate: f.candidate,
    sourceIdentity: f.sourceIdentity,
    predecessor: {
      kind: 'legacy',
      sourceId: grant.targetId,
      revision: old.revision,
      commandId: old.commandId,
      algorithm: 'raw-seed-v1',
    },
  });
  const mixed = f.read();
  assert.deepEqual(mixed.records, [old, next.record]);
  assert.deepEqual(mixed.current, [
    {
      sourceId: f.grant.targetId,
      revision: next.record.revision,
      commandId: next.record.commandId,
    },
  ]);
  assert.deepEqual(
    f.receipts.get(old.commandId),
    receipt,
    'No historical publication JSON or receipt rewrite'
  );
  const unrelatedGrant = { ...grant, targetId: 'e'.repeat(64), contextId: 'TEST-other-placement' };
  const otherDigest = runtimeDigest({ grant: unrelatedGrant, seed: f.seed });
  const otherInput = {
    grant: unrelatedGrant,
    commandId: 'TEST-later-legacy',
    expectedRevision: otherDigest,
    candidate,
  };
  const otherFields = {
    previousRevision: otherDigest,
    commandId: otherInput.commandId,
    grant: unrelatedGrant,
    candidate,
  };
  const other = { ...otherFields, revision: runtimeDigest(otherFields) };
  f.receipts.set(other.commandId, {
    ...receipt,
    commandId: other.commandId,
    fingerprint: runtimeDigest(otherInput),
    selectionDigest: otherDigest,
    sourceId: unrelatedGrant.targetId,
    resourceId: unrelatedGrant.targetId,
    revision: other.revision,
    expectedRevision: otherDigest,
  });
  f.index.publish(other, otherDigest);
  assert.equal(
    f.read().schemaVersion,
    2,
    'An actual legacy append cannot downgrade the mixed container'
  );
  assert.deepEqual(f.index.read().records[0], old);
});

test('mixed graph rejects forks, missing predecessors, reused identities and pointer invention', async (t) => {
  const f = await mixedSourceMetadataFixture(t);
  const first = f.append({
    grant: f.grant,
    commandId: 'TEST-graph-first',
    expectedRevision: emptyRuntimeSourceRevision(f.grant.targetId),
    candidate: f.candidate,
    sourceIdentity: f.sourceIdentity,
    predecessor: { kind: 'seed' },
  });
  const second = f.append({
    grant: f.grant,
    commandId: 'TEST-graph-second',
    expectedRevision: first.record.revision,
    candidate: f.candidate,
    sourceIdentity: f.sourceIdentity,
    predecessor: {
      kind: 'protected',
      sourceId: f.grant.targetId,
      revision: first.record.revision,
      commandId: first.record.commandId,
    },
  });
  const valid = f.read();
  const invalid = [
    { ...valid, current: valid.current.slice(0, 0) },
    { ...valid, current: [...valid.current, ...valid.current] },
    {
      ...valid,
      current: [
        {
          sourceId: f.grant.targetId,
          revision: first.record.revision,
          commandId: first.record.commandId,
        },
      ],
    },
    { ...valid, records: [second.record, first.record] },
    { ...valid, records: [...valid.records, first.record] },
  ];
  for (const value of invalid)
    assert.throws(() =>
      validateMixedRuntimeSourceHistory(
        value,
        { read: (id) => f.receipts.get(id) },
        validateRuntimeSourceHistory,
        readStoredRuntimeSourcePublication
      )
    );
  const fork: ProtectedRuntimeSourceInput = {
    grant: f.grant,
    commandId: 'TEST-graph-fork',
    expectedRevision: first.record.revision,
    candidate: f.candidate,
    sourceIdentity: f.sourceIdentity,
    predecessor: {
      kind: 'protected',
      sourceId: f.grant.targetId,
      revision: first.record.revision,
      commandId: first.record.commandId,
    },
  };
  assert.throws(() => f.append(fork));
  assert.deepEqual(f.index.read(), valid, 'Rejected append cannot replace the current pointer');
});

test('mixed graph still rejects malformed legacy state and complete protected candidate substitution', async (t) => {
  const f = await mixedSourceMetadataFixture(t);
  const selected = f.append({
    grant: f.grant,
    commandId: 'TEST-complete-body',
    expectedRevision: emptyRuntimeSourceRevision(f.grant.targetId),
    candidate: f.candidate,
    sourceIdentity: f.sourceIdentity,
    predecessor: { kind: 'seed' },
  });
  const valid = f.read(),
    changed = structuredClone(valid);
  changed.records[0]!.candidate.openCodeDefault!.modelId = 'TEST-replaced-model';
  assert.throws(() =>
    validateMixedRuntimeSourceHistory(
      changed,
      { read: (id) => f.receipts.get(id) },
      validateRuntimeSourceHistory,
      readStoredRuntimeSourcePublication
    )
  );
  assert.equal(
    changed.records[0]!.revision,
    selected.record.revision,
    'Copied protected F/R is insufficient'
  );
  const { sourceAuthority: _marker, ...grant } = { ...f.grant, targetId: 'f'.repeat(64) };
  const candidate = { sourceKind: 'captured' as const, executable: f.candidate.executable };
  const selectionDigest = runtimeDigest({ grant, seed: f.seed });
  const input = { grant, commandId: 'TEST-old-held', expectedRevision: selectionDigest, candidate };
  const fields = {
    previousRevision: selectionDigest,
    commandId: input.commandId,
    grant,
    candidate,
  };
  const old = { ...fields, revision: runtimeDigest(fields) };
  f.receipts.set(input.commandId, {
    schemaVersion: 1,
    kind: 'runtime.source',
    commandId: input.commandId,
    profileId: grant.profileId,
    configRevision: grant.configRevision,
    providerId: grant.runtimeId,
    fingerprint: runtimeDigest(input),
    selectionDigest,
    resourceId: grant.targetId,
    resourceHeld: false,
    sourceId: grant.targetId,
    revision: old.revision,
    expectedRevision: selectionDigest,
    phase: 'held',
  });
  f.index.publish(old, selectionDigest);
  assert.throws(
    f.read,
    { code: 'held' },
    'New structural allowances do not relax old held-history rejection'
  );
});

test('actual command store retains the protected source pair and the exact old source discriminator', async (t) => {
  const f = await mixedSourceMetadataFixture(t);
  const { receipt } = f.append(
    {
      grant: f.grant,
      commandId: 'TEST-protected-store',
      expectedRevision: emptyRuntimeSourceRevision(f.grant.targetId),
      candidate: f.candidate,
      sourceIdentity: f.sourceIdentity,
      predecessor: { kind: 'seed' },
    },
    'held'
  );
  const commands = f.commands();
  commands.write(receipt);
  assert.deepEqual(commands.read(receipt.commandId), receipt);
  assert.equal(legacyStoredRuntimeSourceCommandSchema.safeParse(receipt).success, false);
  assert.equal(storedRuntimeSourceCommandSchema.safeParse(receipt).success, true);
  for (const changed of [
    { ...receipt, sourceIdentity: undefined },
    { ...receipt, sourceIdentity: null },
    { ...receipt, sourceIdentity: { version: 1 } },
    { ...receipt, sourceIdentity: { ...receipt.sourceIdentity, TEST_unknown: 1 } },
    { ...receipt, selectionFingerprintKdf: undefined },
    { ...receipt, selectionFingerprintKdf: { version: 1, salt: '0'.repeat(32) } },
    { ...receipt, selectionDigest: '0'.repeat(64) },
    { ...receipt, providerId: 'codex' },
    { ...receipt, publicationJson: undefined },
    { ...receipt, phase: 'verifying', resourceHeld: false },
    { ...receipt, phase: 'verified', nativeVersion: undefined },
    { ...receipt, phase: 'published', resourceHeld: true },
  ]) {
    assert.equal(storedManagementCommandSchema.safeParse(changed).success, false);
    assert.equal(storedRuntimeSourceCommandSchema.safeParse(changed).success, false);
  }
  const { sourceIdentity: _newPair, ...legacyShape } = receipt;
  assert.equal(legacyStoredRuntimeSourceCommandSchema.safeParse(legacyShape).success, true);
  assert.deepEqual(
    storedRuntimeSourceCommandSchema.parse(legacyShape),
    legacyStoredRuntimeSourceCommandSchema.parse(legacyShape)
  );
  assert.throws(
    () => readStoredRuntimeSourcePublication(legacyShape),
    'Removing the new pair cannot reinterpret marked publication JSON as legacy history'
  );
  assert.deepEqual(commands.read(receipt.commandId), receipt);
  assert.equal(f.nativeChecks(), 0);
});

test('candidate preparation preserves actual original grant order in historical D', async (t) => {
  const f = await candidateMaterialFixture(t);
  const reordered: ProtectedRuntimeSourceGrant = {
    sourceAuthority: f.grant.sourceAuthority,
    teamScopes: f.grant.teamScopes,
    targetId: f.grant.targetId,
    ownerId: f.grant.ownerId,
    ownerRevision: f.grant.ownerRevision,
    contextId: f.grant.contextId,
    projectPath: f.grant.projectPath,
    runtimeId: 'opencode',
    profileId: f.grant.profileId,
    configRevision: f.grant.configRevision,
  };
  const before = f.prepared.selectionDigest(reordered);
  assert.notEqual(before, f.prepared.selectionDigest(f.grant));
  const proof = await f.prepared.prepareCandidate(reordered, f.candidate, f.current, () => {});
  assert.equal(f.prepared.candidateIdentity(proof, reordered, f.candidate).selectionDigest, before);
});

test('reordered candidate caller grant cannot consume or poison the actual original D', async (t) => {
  const f = await candidateMaterialFixture(t);
  const proof = await f.prepared.prepareCandidate(f.grant, f.candidate, f.current, () => {});
  const original = f.prepared.candidateIdentity(proof, f.grant, f.candidate);
  const reordered = Object.assign({ sourceAuthority: f.grant.sourceAuthority }, f.grant);
  assert.deepEqual(reordered, f.grant);
  assert.notEqual(f.prepared.selectionDigest(reordered), original.selectionDigest);
  assert.throws(() => f.prepared.candidateIdentity(proof, reordered, f.candidate), {
    code: 'held',
  });
  assert.deepEqual(f.prepared.candidateIdentity(proof, f.grant, f.candidate), original);
});

test('observed original grant order loss remains sticky after exact restoration', async (t) => {
  const f = await candidateMaterialFixture(t),
    original = structuredClone(f.grant);
  const proof = await f.prepared.prepareCandidate(f.grant, f.candidate, f.current, () => {});
  const before = f.prepared.candidateIdentity(proof, original, f.candidate);
  const targetId = f.grant.targetId;
  Reflect.deleteProperty(f.grant, 'targetId');
  f.grant.targetId = targetId;
  assert.deepEqual(f.grant, original);
  assert.notEqual(f.prepared.selectionDigest(f.grant), before.selectionDigest);
  assert.throws(() => f.prepared.candidateIdentity(proof, original, f.candidate), { code: 'held' });
  for (const key of Object.keys(f.grant)) Reflect.deleteProperty(f.grant, key);
  Object.assign(f.grant, original);
  assert.equal(JSON.stringify(f.grant), JSON.stringify(original));
  assert.throws(() => f.prepared.candidateIdentity(proof, original, f.candidate), { code: 'held' });
});

test('candidate consumption uses its captured checker and refuses proxies before their traps', async (t) => {
  const f = await candidateMaterialFixture(t);
  let originalChecks = 0,
    checkerCalls = 0,
    traps = 0;
  const proof = await f.prepared.prepareCandidate(
    f.grant,
    f.candidate,
    () => {
      originalChecks++;
      f.current();
    },
    () => {}
  );
  const original = f.prepared.candidateIdentity(proof, f.grant, f.candidate);
  t.mock.method(PreparedRuntimeSourceCandidate, 'identityFor', () => {
    checkerCalls++;
    return original;
  });
  const proxy = new Proxy(proof, {
    getPrototypeOf() {
      traps++;
      return PreparedRuntimeSourceCandidate.prototype;
    },
    get() {
      traps++;
      throw new Error('TEST candidate property trap');
    },
    has() {
      traps++;
      return true;
    },
  });
  const checked = originalChecks;
  for (const invalid of [
    proxy,
    null,
    undefined,
    Object.create(PreparedRuntimeSourceCandidate.prototype),
  ]) {
    assert.throws(() => f.prepared.candidateIdentity(invalid, f.grant, f.candidate), {
      code: 'held',
    });
  }
  assert.equal(traps, 0);
  assert.equal(originalChecks, checked);
  assert.deepEqual(f.prepared.candidateIdentity(proof, f.grant, f.candidate), original);
  assert.equal(checkerCalls, 0);
});

for (const loseOriginal of [false, true])
  test(`final source fd checks keep synchronous commit custody: original-loss=${loseOriginal}`, async (t) => {
    const f = fixture(t),
      owner = f.open();
    const expectedRevision = (await owner.current({ grant: f.grant })).revision;
    const open = fs.openSync,
      stat = fs.fstatSync,
      close = fs.closeSync;
    const publish = FileRuntimeSourceIndex.prototype.publish;
    let sourceFd: number | undefined,
      initialClosed = false,
      finalChecks = 0;
    let finalReached = false,
      microtaskRan = false,
      admissions = 0,
      commits = 0;
    const displaced = join(f.root, 'TEST-final-source-header');
    t.mock.method(fs, 'openSync', (...args: Parameters<typeof open>) => {
      const fd = open(...args);
      if (args[0] === f.candidate.executable.path) sourceFd = fd;
      return fd;
    });
    t.mock.method(fs, 'closeSync', (fd: number) => {
      close(fd);
      if (fd === sourceFd) {
        sourceFd = undefined;
        initialClosed = true;
      }
    });
    t.mock.method(fs, 'fstatSync', (...args: Parameters<typeof stat>) => {
      const value = stat(...args);
      if (initialClosed && args[0] === sourceFd && ++finalChecks === 3) {
        finalReached = true;
        if (loseOriginal) renameSync(f.headerPath, displaced);
        queueMicrotask(() => {
          microtaskRan = true;
        });
      }
      return value;
    });
    t.mock.method(
      FileRuntimeSourceIndex.prototype,
      'publish',
      function (this: FileRuntimeSourceIndex, ...args: Parameters<typeof publish>) {
        commits++;
        assert.equal(finalReached, true);
        assert.equal(microtaskRan, false);
        assert.notEqual(sourceFd, undefined);
        return publish.apply(this, args);
      }
    );
    syncBuiltinESMExports();
    try {
      const result = owner.publish(
        {
          grant: f.grant,
          commandId: 'TEST-final-fd-source',
          expectedRevision,
          candidate: f.candidate,
        },
        () => {
          admissions++;
          assert.equal(finalReached, true);
          assert.equal(microtaskRan, false);
          assert.notEqual(sourceFd, undefined);
        }
      );
      if (loseOriginal) await assert.rejects(result);
      else assert.equal((await result).phase, 'published');
      assert.equal(finalReached, true);
      assert.equal(microtaskRan, true);
      assert.equal(
        sourceFd,
        undefined,
        'The actual fd closes after the same finalizer returns or refuses'
      );
      assert.equal(admissions, loseOriginal ? 0 : 1);
      assert.equal(commits, loseOriginal ? 0 : 1);
      if (loseOriginal)
        assert.equal(new FileRuntimeSourceIndex(f.root, f.assertWriter).read().records.length, 0);
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
      if (existsSync(displaced)) renameSync(displaced, f.headerPath);
      await owner.close();
    }
    assert.equal(f.nativeChecks(), 0);
  });


async function fencedMaterialFixture(t: TestContext) {
  const f = await mixedSourceMetadataFixture(t);
  const { receipt } = f.append({ grant: f.grant, commandId: 'TEST-fenced-material',
    expectedRevision: emptyRuntimeSourceRevision(f.grant.targetId), candidate: f.candidate,
    sourceIdentity: f.sourceIdentity, predecessor: { kind: 'seed' } });
  // `shared`: the parent is wrapped exactly like the source authority's metadata guard.
  const make = (proofs = new PreparedRuntimeSourceSeeds(), shared?: object) => {
    let lost = false, calls = 0, hook: (() => void) | undefined;
    const history = captureRuntimeSourceStructuralHistory({
      commands: { list: () => f.receipts.values(), read: id => f.receipts.get(id) },
      read: f.read, validatePublication: () => {},
      assertOriginal: () => { if (lost) throw Error('TEST sticky history loss'); f.current(); },
      loseOriginal: () => { lost = true; },
    });
    const rawSeed = structuredClone(f.seed);
    const check = () => { calls++; history.assertCurrent(); f.current(); return hook?.(); };
    const material = captureOriginalRuntimeSourceMaterial({ receipt, grant: f.grant,
      candidate: f.candidate, seed: rawSeed, proofs,
      assertOriginal: shared
        ? () => withVerificationPass(() => passGuard(shared, () => { check(); }))
        : check,
    });
    return { material, rawSeed, count: () => calls, reset: () => { calls = 0; },
      hook: (next?: () => void) => { hook = next; } };
  };
  return { ...f, make };
}

test('restores a V2 receipt whose original seed included the support directory', async t => {
  const f = await mixedSourceMetadataFixture(t);
  const descriptor = f.identity.value.fingerprintKdf;
  const fingerprint = await independentMaterial(
    { domain: 'agent-teams/runtime-source-seed/v2', seed: f.seed }, descriptor.salt
  );
  const selectionDigest = runtimeDigest({
    domain: 'agent-teams/runtime-source-selection/v2', grant: f.grant,
    seed: { fingerprint, fingerprintKdf: descriptor },
  });
  const sourceIdentity = { ...f.sourceIdentity, selectionDigest };
  const { receipt } = f.append({ grant: f.grant, commandId: 'TEST-v2-old-seed',
    expectedRevision: emptyRuntimeSourceRevision(f.grant.targetId), candidate: f.candidate,
    sourceIdentity, predecessor: { kind: 'seed' } });
  const original = {
    receipt, grant: f.grant, candidate: f.candidate, seed: f.seed,
    proofs: new PreparedRuntimeSourceSeeds(), assertOriginal: f.current,
  };
  const material = captureOriginalRuntimeSourceMaterial(original);
  await material.prepare(() => {});
  material.assertCurrent();

  assert(f.seed.provider === 'opencode' && f.seed.embedded);
  const altered = {
    ...f.seed,
    embedded: { ...f.seed.embedded, manifestSha256: 'f'.repeat(64) },
  };
  const invalid = captureOriginalRuntimeSourceMaterial({
    ...original, seed: altered, proofs: new PreparedRuntimeSourceSeeds(),
  });
  await assert.rejects(invalid.prepare(() => {}));

  const next = await mixedSourceMetadataFixture(t);
  assert(next.seed.provider === 'opencode' && next.seed.embedded);
  const { receipt: currentReceipt } = next.append({
    grant: next.grant, commandId: 'TEST-v2-repaired-seed',
    expectedRevision: emptyRuntimeSourceRevision(next.grant.targetId), candidate: next.candidate,
    sourceIdentity: next.sourceIdentity, predecessor: { kind: 'seed' },
  });
  const moved = { ...next.seed, embedded: { ...next.seed.embedded, directory: next.seed.embedded.directory + '-repaired' } };
  const repaired = captureOriginalRuntimeSourceMaterial({
    receipt: currentReceipt, grant: next.grant, candidate: next.candidate, seed: moved,
    proofs: new PreparedRuntimeSourceSeeds(), assertOriginal: next.current,
  });
  await repaired.prepare(() => {});
  repaired.assertCurrent();
});

test('fenced material read checks one exact original before and after without nested history fanout', async t => {
  const f = await fencedMaterialFixture(t), a = f.make();
  await a.material.prepare(() => {}); a.reset();
  const resets = checkBracketResets();
  a.material.assertCurrent();
  assert.equal(a.count(), 4, '20 repeated parent callbacks collapse to the same-owner pre/post fence');
  // The seed read's closing interval surrounds a Host proof read only ('host-read'): resetting the
  // bracket there adds one reset to the 4 this read takes.
  assert.ok(checkBracketResets() - resets <= 4, `${checkBracketResets() - resets} bracket resets`);
  a.reset(); await Promise.resolve(); a.material.assertCurrent();
  assert.equal(a.count(), 4, 'no successful observation is cached across reads or await');
  assert.equal(f.nativeChecks(), 0);
});

test('a shared recipe parent is still observed physically on both sides of the material read', async t => {
  const f = await fencedMaterialFixture(t), plain = f.make(), shared = f.make(undefined, {});
  await plain.material.prepare(() => {});
  await shared.material.prepare(() => {});
  plain.reset(); shared.reset();
  plain.material.assertRecipeCurrent();
  shared.material.assertRecipeCurrent();
  // Five parent callbacks; the shared ones collapse to exactly the opening and the closing side.
  assert.deepEqual([plain.count(), shared.count()], [5, 2]);
  shared.reset();
  withVerificationPass(() => { shared.material.assertRecipeCurrent(); shared.material.assertRecipeCurrent(); });
  // The second opening reuses the first closing check; its own closing side is physical again.
  assert.equal(shared.count(), 3);
  assert.equal(f.nativeChecks(), 0);
});

test('fenced material read separately checks the cached seed original and the new candidate original', async t => {
  const f = await fencedMaterialFixture(t), proofs = new PreparedRuntimeSourceSeeds();
  const b = f.make(proofs); await b.material.prepare(() => {});
  const a = f.make(proofs); await a.material.prepare(() => {});
  a.reset(); b.reset(); a.material.assertCurrent();
  assert.deepEqual([a.count(), b.count()], [4, 0], 'A reads its own owner-scoped proof');
  b.rawSeed.environment.TEST_SECRET = 'TEST-revoked-B';
  assert.doesNotThrow(() => a.material.assertCurrent(), 'B mutations cannot invalidate A');
  assert.deepEqual([a.count(), b.count()], [8, 0]);
  assert.throws(() => b.material.assertCurrent(), { code: 'held' });
  b.rawSeed.environment.TEST_SECRET = f.seed.environment.TEST_SECRET!;
  assert.throws(() => b.material.assertCurrent(), { code: 'held' }, 'observed B loss remains sticky');
  assert.equal(f.nativeChecks(), 0);
});

for (const boundary of ['pre', 'post'] as const) {
  test(`fenced material ${boundary} physical Header ABA refuses and remains sticky`, async t => {
    const f = await fencedMaterialFixture(t), a = f.make();
    await a.material.prepare(() => {}); a.reset();
    let changed = false, parked: string | undefined;
    a.hook(() => {
      if (changed || a.count() !== (boundary === 'pre' ? 1 : 3)) return;
      changed = true;
      parked = join(f.root, 'TEST-parked-header');
      const bytes = readFileSync(f.headerPath);
      renameSync(f.headerPath, parked);
      writeFileSync(f.headerPath, bytes, { mode: 0o600 });
    });
    assert.throws(() => a.material.assertCurrent());
    assert.equal(changed, true);
    assert.ok(parked);
    rmSync(f.headerPath);
    renameSync(parked, f.headerPath);
    a.hook();
    assert.throws(() => a.material.assertCurrent(), { code: 'held' });
    assert.equal(f.nativeChecks(), 0);
  });

  test(`fenced material ${boundary} guard exception cannot confirm a pure tuple or survive restoration`, async t => {
    const f = await fencedMaterialFixture(t), a = f.make(), failure = Error('TEST original guard failure');
    await a.material.prepare(() => {}); a.reset();
    a.hook(() => { if (a.count() === (boundary === 'pre' ? 1 : 3)) throw failure; });
    assert.throws(() => a.material.assertCurrent(), error => error === failure);
    a.hook(); assert.throws(() => a.material.assertCurrent(), { code: 'held' });
  });
}

for (const boundary of ['pre', 'post'] as const)
 test(`fenced material ${boundary} guard reentry performs a fresh full check and retains an observed alias loss`, async t => {
  const f = await fencedMaterialFixture(t), a = f.make();
  await a.material.prepare(() => {}); a.reset();
  let reentered = false;
  a.hook(() => {
    if (reentered || a.count() !== (boundary === 'pre' ? 1 : 3)) return;
    reentered = true; a.hook();
    const original = a.rawSeed.environment.TEST_SECRET;
    a.rawSeed.environment.TEST_SECRET = 'TEST-reentrant-revocation';
    assert.throws(() => a.material.assertCurrent(), { code: 'held' });
    a.rawSeed.environment.TEST_SECRET = original!;
  });
  assert.throws(() => a.material.assertCurrent(), { code: 'held' });
  assert.equal(reentered, true);
  assert.throws(() => a.material.assertCurrent(), { code: 'held' });
  assert.equal(f.nativeChecks(), 0);
});


test('fenced material scope cannot be forged, leaked through a public hook or retained after a nonvoid guard', async t => {
  const f = await fencedMaterialFixture(t), a = f.make();
  await a.material.prepare(() => {});
  let intercepted = 0, traps = 0;
  t.mock.method(PreparedRuntimeSourceSeed.prototype, 'selectionDigestInOriginalRead', () => {
    intercepted++; throw Error('TEST forbidden scoped consumer callback');
  });
  a.material.assertCurrent();
  assert.equal(intercepted, 0, 'the fixed pure read uses its captured private implementation');
  const proxy = new Proxy({}, { get() { traps++; throw Error('TEST scope trap'); },
    has() { traps++; throw Error('TEST scope trap'); } });
  const method = PreparedRuntimeSourceSeed.prototype.originalMaterialIdentity;
  for (const invalid of [proxy, {}, null]) {
    assert.throws(() => Reflect.apply(method, invalid, [null, f.grant, f.candidate, f.current]), { code: 'held' });
  }
  assert.equal(traps, 0);
  a.hook(() => Promise.resolve());
  assert.throws(() => a.material.assertCurrent(), { code: 'held' });
  a.hook(); assert.throws(() => a.material.assertCurrent(), { code: 'held' });
});


for (const alias of ['seed', 'descriptor'] as const)
  test(`fenced material checks its own raw ${alias} again after the physical post guard`, async t => {
    const f = await fencedMaterialFixture(t), a = f.make();
    let armed = false, retainedDescriptor = f.identity.value.fingerprintKdf;
    const create = PreparedRuntimeSourceSeed.create;
    const capture = t.mock.method(PreparedRuntimeSourceSeed, 'create', (...args: Parameters<typeof create>) => {
      retainedDescriptor = args[1]; return create(...args);
    });
    await a.material.prepare(() => {});
    capture.mock.restore();
    const originalSalt = retainedDescriptor.salt;
    a.reset();
    a.hook(() => {
      if (!armed || a.count() !== 3) return;
      if (alias === 'seed') a.rawSeed.environment.TEST_SECRET = 'TEST-post-guard-mutation';
      else assert.equal(Reflect.set(retainedDescriptor, 'salt', 'e'.repeat(32)), true);
    });
    armed = true;
    assert.throws(() => a.material.assertCurrent(), { code: 'held' });
    a.rawSeed.environment.TEST_SECRET = f.seed.environment.TEST_SECRET!;
    assert.equal(Reflect.set(retainedDescriptor, 'salt', originalSalt), true);
    armed = false;
    a.hook();
    assert.throws(() => a.material.assertCurrent(), { code: 'held' }, 'observed post-guard local loss remains sticky');
    assert.equal(f.nativeChecks(), 0);
  });


for (const alias of ['getter', 'proxy'] as const)
  test(`fenced material refuses its own post-guard raw ${alias} before it can mutate the physical Header`, async t => {
    const f = await fencedMaterialFixture(t), a = f.make();
    const rawSeed = a.rawSeed, environment = structuredClone(rawSeed.environment);
    let armed = false, effects = 0;
    const effect = () => { effects++; writeFileSync(f.headerPath, 'TEST forbidden raw alias Header mutation'); };
    await a.material.prepare(() => {});
    const header = readFileSync(f.headerPath);
    a.reset();
    a.hook(() => {
      if (!armed || a.count() !== 3) return;
      if (alias === 'getter') Object.defineProperty(rawSeed.environment, 'TEST_SECRET', {
        configurable: true, enumerable: true, get() { effect(); return environment.TEST_SECRET; },
      });
      else rawSeed.environment = new Proxy(environment, {
        ownKeys(target) { effect(); return Reflect.ownKeys(target); },
        get(target, key, receiver) { effect(); return Reflect.get(target, key, receiver); },
        getOwnPropertyDescriptor(target, key) { effect(); return Reflect.getOwnPropertyDescriptor(target, key); },
      });
    });
    armed = true;
    assert.throws(() => a.material.assertCurrent(), { code: 'held' });
    assert.equal(effects, 0, 'the final pure check must not invoke a captured raw getter or Proxy trap');
    assert.deepEqual(readFileSync(f.headerPath), header);
    rawSeed.environment = environment; armed = false; a.hook();
    assert.throws(() => a.material.assertCurrent(), { code: 'held' }, 'unsafe original data loss is sticky');
  });

async function managementObservationFixture(t: TestContext) {
  const f = await mixedSourceMetadataFixture(t);
  f.profile.management = [f.seed];
  assert.ok(f.seed.provider === 'opencode' && f.seed.embedded);
  const candidate = { ...f.candidate, embedded: { ...f.candidate.embedded!,
    manifestSha256: f.seed.embedded.manifestSha256 } };
  const proof = await f.prepared.prepareCandidate(f.grant, candidate, f.current, () => {});
  const sourceIdentity = f.prepared.candidateIdentity(proof, f.grant, candidate);
  const { record, receipt } = f.append({ grant: f.grant, commandId: 'TEST-management-observation',
    expectedRevision: emptyRuntimeSourceRevision(f.grant.targetId), candidate,
    sourceIdentity, predecessor: { kind: 'seed' } });
  const commands = f.commands();
  commands.write(receipt);
  let historyLost = false, historyReads = 0, headerReads = 0;
  let historyHook: ((count: number) => void) | undefined;
  let headerHook: ((count: number) => void) | undefined;
  const history = captureRuntimeSourceStructuralHistory({
    commands, read: () => f.index.read(),
    validatePublication: saved => { readStoredRuntimeSourcePublication(saved); },
    assertOriginal: () => { if (historyLost) throw Error('TEST original history lost'); f.assertWriter(); },
    loseOriginal: () => { historyLost = true; },
  });
  const coordinates = { profileId: `runtime-source:${record.revision}`,
    configRevision: `runtime-source:${record.revision}` };
  const ports: Parameters<typeof captureManagementRuntimeSourceLauncherSelection>[0] = {
    profile: f.profile, proofs: new PreparedRuntimeSourceSeeds(), assertCurrent: f.assertWriter,
    captureHistory: () => ({ ...history, assertCurrent() {
      historyReads++; historyHook?.(historyReads);
      return history.assertCurrent();
    } }),
    captureOriginalFingerprintIdentity: () => ({ value: f.identity.value, assertCurrent() {
      headerReads++; headerHook?.(headerReads);
      f.identity.assertCurrent();
    } }),
    track: (run, guard) => {
      const settlement = Promise.withResolvers<Readonly<{ confirmed: true }>>();
      const result = run(guard);
      void result.then(() => settlement.resolve({ confirmed: true }),
        () => settlement.resolve({ confirmed: true }));
      return { result, settlement: settlement.promise };
    },
  };
  const original = captureManagementRuntimeSourceLauncherSelection(ports, coordinates);
  const flight = original.prepare(() => {}), prepared = await flight.result;
  await flight.settlement;
  return { ...f, ports, history, original, prepared, coordinates, commands, receipt,
    counts: () => ({ history: historyReads, header: headerReads }),
    reset() { historyReads = 0; headerReads = 0; },
    onHistory(hook?: (count: number) => void) { historyHook = hook; },
    onHeader(hook?: (count: number) => void) { headerHook = hook; },
  };
}

test('management material observation keeps four fresh physical history reads around its fixed protected tuple', async t => {
  const f = await managementObservationFixture(t);
  const derive = t.mock.method(crypto, 'scrypt', () => assert.fail('completed management read cannot derive'));
  syncBuiltinESMExports();
  try {
    for (let read = 0; read < 2; read++) {
      f.reset();
      f.prepared.assertCurrent();
      assert.deepEqual(f.counts(), { history: 4, header: 2 });
      await Promise.resolve();
    }
  } finally { derive.mock.restore(); syncBuiltinESMExports(); }
  assert.equal(f.nativeChecks(), 0);
});

for (const boundary of ['pre', 'post'] as const) {
  test(`management material ${boundary} physical Header replacement refuses after identical restoration`, async t => {
    const f = await managementObservationFixture(t), parked = join(f.root, 'TEST-management-Header');
    f.reset();
    let changed = false;
    f.onHeader(count => {
      if (count !== (boundary === 'pre' ? 1 : 2)) return;
      changed = true;
      const bytes = readFileSync(f.headerPath);
      renameSync(f.headerPath, parked);
      writeFileSync(f.headerPath, bytes, { mode: 0o600 });
    });
    try { assert.throws(() => f.prepared.assertCurrent()); }
    finally {
      f.onHeader();
      if (existsSync(parked)) { rmSync(f.headerPath); renameSync(parked, f.headerPath); }
    }
    assert.equal(changed, true);
    assert.throws(() => f.prepared.assertCurrent(), { code: 'held' });
  });

  test(`management material ${boundary} physical receipt drift remains lost after original restoration`, async t => {
    const f = await managementObservationFixture(t);
    f.reset();
    let changed = false;
    f.onHistory(count => {
      if (count !== (boundary === 'pre' ? 1 : 3)) return;
      changed = true;
      f.commands.write({ ...f.receipt, phase: 'held', reason: 'source-changed' });
    });
    assert.throws(() => f.prepared.assertCurrent());
    f.onHistory(); f.commands.write(f.receipt);
    assert.equal(changed, true);
    assert.throws(() => f.prepared.assertCurrent(), { code: 'held' });
  });

  test(`management material ${boundary} physical guard exception stays lost`, async t => {
    const f = await managementObservationFixture(t), failure = Error('TEST management guard failed');
    f.reset();
    f.onHistory(count => { if (count === (boundary === 'pre' ? 1 : 3)) throw failure; });
    assert.throws(() => f.prepared.assertCurrent(), error => error === failure);
    f.onHistory();
    assert.throws(() => f.prepared.assertCurrent(), { code: 'held' });
  });
}

test('management material preserves the closing history check after a Header callback changes its receipt', async t => {
  const f = await managementObservationFixture(t);
  f.reset();
  let changed = false, restoredInside = false;
  f.onHeader(count => {
    if (count === 1) { changed = true; f.commands.write({ ...f.receipt, phase: 'held', reason: 'source-changed' }); }
    if (count === 2) { restoredInside = true; f.commands.write(f.receipt); }
  });
  assert.throws(() => f.prepared.assertCurrent());
  f.onHeader(); f.commands.write(f.receipt);
  assert.equal(changed, true);
  assert.equal(restoredInside, false, 'closing history refuses before a later callback could conceal its change');
  assert.throws(() => f.prepared.assertCurrent(), { code: 'held' });
});

test('management material observes Header drift caused by its opening physical history callback', async t => {
  const f = await managementObservationFixture(t), parked = join(f.root, 'TEST-history-Header');
  f.reset();
  f.onHistory(count => {
    if (count !== 1) return;
    const bytes = readFileSync(f.headerPath);
    renameSync(f.headerPath, parked);
    writeFileSync(f.headerPath, bytes, { mode: 0o600 });
  });
  try { assert.throws(() => f.prepared.assertCurrent()); }
  finally { f.onHistory(); rmSync(f.headerPath); renameSync(parked, f.headerPath); }
  assert.throws(() => f.prepared.assertCurrent(), { code: 'held' });
});

for (const alias of ['coordinates-getter', 'profile-proxy', 'profile-slot-getter'] as const)
  test(`management material final physical guard refuses ${alias} with zero accessor effects`, async t => {
    const f = await managementObservationFixture(t), header = readFileSync(f.headerPath);
    const environment = f.seed.environment;
    let effects = 0, installed = false;
    const effect = () => { effects++; writeFileSync(f.headerPath, 'TEST forbidden getter effect'); };
    f.reset();
    f.onHistory(count => {
      if (count !== 4) return;
      installed = true;
      if (alias === 'coordinates-getter') Object.defineProperty(f.coordinates, 'configRevision', {
        configurable: true, enumerable: true, get() { effect(); return f.coordinates.profileId; },
      });
      else if (alias === 'profile-slot-getter') Object.defineProperty(f.ports, 'profile', {
        configurable: true, enumerable: true, get() { effect(); return f.profile; },
      });
      else f.seed.environment = new Proxy(environment, {
        get(target, key, receiver) { effect(); return Reflect.get(target, key, receiver); },
        ownKeys(target) { effect(); return Reflect.ownKeys(target); },
        getOwnPropertyDescriptor(target, key) { effect(); return Reflect.getOwnPropertyDescriptor(target, key); },
      });
    });
    assert.throws(() => f.prepared.assertCurrent(), { code: 'held' });
    assert.equal(installed, true);
    assert.equal(effects, 0);
    assert.deepEqual(readFileSync(f.headerPath), header);
    f.onHistory(); f.seed.environment = environment;
    Object.defineProperty(f.coordinates, 'configRevision', { value: f.coordinates.profileId,
      configurable: true, enumerable: true, writable: true });
    Object.defineProperty(f.ports, 'profile', { value: f.profile,
      configurable: true, enumerable: true, writable: true });
    assert.throws(() => f.prepared.assertCurrent(), { code: 'held' });
  });

for (const boundary of ['original', 'prepared'] as const)
  test(`management material reentrant public ${boundary} read checks physical originals inside the private tuple`, async t => {
    const f = await managementObservationFixture(t), create = crypto.createHash;
    let reentered = false;
    const interception = t.mock.method(crypto, 'createHash', (...args: Parameters<typeof create>) => {
      const hash = create(...args), update = hash.update.bind(hash);
      hash.update = (data: crypto.BinaryLike, inputEncoding?: crypto.Encoding) => {
        if (!reentered && typeof data === 'string' && data.includes('agent-teams/runtime-source-selection/v2')) {
          reentered = true;
          const before = f.counts().history, saved = f.coordinates.configRevision;
          f.coordinates.configRevision = 'TEST-observed-reentrant-loss';
          assert.throws(() => (boundary === 'original' ? f.original : f.prepared).assertCurrent(), { code: 'held' });
          assert.ok(f.counts().history > before, 'the public reentry performs a fresh physical history read');
          f.coordinates.configRevision = saved;
        }
        return typeof data === 'string' && inputEncoding !== undefined
          ? update(data, inputEncoding) : update(data);
      };
      return hash;
    });
    syncBuiltinESMExports();
    try { assert.throws(() => f.prepared.assertCurrent(), { code: 'held' }); }
    finally { interception.mock.restore(); syncBuiltinESMExports(); }
    assert.equal(reentered, true);
    assert.throws(() => f.prepared.assertCurrent(), { code: 'held' });
  });

test('management material caller DTO mismatch leaves its shared original and another prepared DTO current', async t => {
  const f = await managementObservationFixture(t), flight = f.original.prepare(() => {});
  const other = await flight.result;
  await flight.settlement;
  const originalEnvironment = structuredClone(f.prepared.profile.environment);
  f.prepared.profile.environment.TEST_SECRET = 'TEST-caller-only-mismatch';
  assert.throws(() => f.prepared.assertCurrent(), { code: 'held' });
  assert.doesNotThrow(() => f.original.assertCurrent());
  assert.doesNotThrow(() => other.assertCurrent());
  f.prepared.profile.environment = originalEnvironment;
  assert.doesNotThrow(() => f.prepared.assertCurrent());
});

test('management material markerless receipt refuses qualification without a replacement Header or native work', async t => {
  const f = fixture(t), { record } = f.legacy();
  const commands = f.commands(), index = new FileRuntimeSourceIndex(f.root, f.assertWriter);
  let reads = 0;
  const history = captureRuntimeSourceStructuralHistory({ commands, read: () => index.read(),
    validatePublication: saved => { readStoredRuntimeSourcePublication(saved); },
    assertOriginal: f.assertWriter, loseOriginal: () => assert.fail('legacy fixture remains current') });
  const original = captureManagementRuntimeSourceLauncherSelection({
    profile: f.profile, proofs: new PreparedRuntimeSourceSeeds(), assertCurrent: f.assertWriter,
    captureHistory: () => ({ ...history, assertCurrent() { reads++; return history.assertCurrent(); } }),
    captureOriginalFingerprintIdentity: () => assert.fail('legacy read cannot create or capture a Header'),
    track: (run, guard) => {
      const result = run(guard);
      return { result, settlement: result.then(() => ({ confirmed: true as const })) };
    },
  }, { profileId: `runtime-source:${record.revision}`, configRevision: `runtime-source:${record.revision}` });
  const before = f.files(), flight = original.prepare(() => {});
  await Promise.all([assert.rejects(flight.result, { code: 'held' }),
    assert.rejects(flight.settlement, { code: 'held' })]);
  assert.ok(reads > 0, 'the actual original is checked before material refusal');
  assert.deepEqual(f.files(), before);
  assert.equal(existsSync(f.headerPath), false);
  assert.equal(f.nativeChecks(), 0);
});

/**
 * Actual historical KDF publication and Runtime qualification ports, without a protected tuple.
 * `hostQualification`: the Host's own pure qualification instead of a counting caller wrapper.
 */
async function legacyRecipeFenceFixture(t: TestContext, hostQualification = false) {
  const f = selectedFixture(t), warm = f.open();
  try { await f.publish(warm, 'TEST-legacy-recipe-fence'); }
  finally { await warm.close(); }
  const commands = f.commands(), receipt = commands.read('TEST-legacy-recipe-fence');
  assert.ok(receipt?.kind === 'runtime.source');
  assert.ok(receipt.selectionFingerprintKdf);
  assert.equal(Object.hasOwn(receipt, 'sourceIdentity'), false);
  const index = new FileRuntimeSourceIndex(f.root, f.assertWriter);
  const identity = new ManagementFingerprintIdentity(f.root, {
    ownerId: f.profile.owner.ownerId, profileId: f.profile.owner.profileId,
  }, f.assertWriter, commands).captureOriginal(receipt);
  let historyLost = false, histories = 0, qualifications = 0;
  let hook: ((call: number, seed: ProviderManagementProfile, candidate: RuntimeSourceCandidate) => void) | undefined;
  const history = captureRuntimeSourceStructuralHistory({
    commands, read: () => index.read(),
    validatePublication: saved => { readStoredRuntimeSourcePublication(saved); },
    assertOriginal() {
      if (historyLost) throw new ManagementCommandError('held');
      f.assertWriter();
    },
    loseOriginal() { historyLost = true; },
  });
  const proofs = new PreparedRuntimeSourceSeeds();
  const input = captureRuntimeSourceRecipeOriginalInput({
    profile: f.profile, originalProfile: structuredClone(f.profile), proofs,
    assertCurrent: f.assertWriter,
    captureHistory: () => ({ ...history, assertCurrent() {
      histories++;
      return history.assertCurrent();
    } }),
    captureOriginalFingerprintIdentity: () => identity,
    assertQualification: hostQualification ? assertRuntimeSourceQualification : (seed, candidate) => {
      qualifications++;
      assertRuntimeSourceQualification(seed, candidate);
      hook?.(qualifications, seed, candidate);
    },
    resolveRecipe: resolveRuntimeSourceRecipe,
  }, f.selection);
  const create = PreparedRuntimeSourceSeed.create;
  let captured: Parameters<typeof create> | undefined;
  const observe = t.mock.method(PreparedRuntimeSourceSeed, 'create', function (
    this: typeof PreparedRuntimeSourceSeed, ...args: Parameters<typeof create>
  ) { captured = args; return create.apply(this, args); });
  let prepared: () => void;
  try { prepared = await input.prepare(() => {}); }
  finally { observe.mock.restore(); }
  assert.ok(captured);
  const [rawSeed, descriptor, parentOriginal] = captured;
  const seedProof = proofs.current(rawSeed, descriptor, parentOriginal);
  histories = 0; qualifications = 0;
  return { ...f, commands, receipt, identity, history, proofs, input, prepared, seedProof,
    rawSeed, descriptor,
    counts: () => ({ histories, qualifications }),
    reset() { histories = 0; qualifications = 0; },
    onQualification(next?: typeof hook) { hook = next; },
  };
}

test('one pass shares a completed Host-only metadata check, never one with an opaque qualification', async t => {
  for (const host of [true, false]) {
    const f = await legacyRecipeFenceFixture(t, host);
    f.reset();
    withVerificationPass(() => f.input.assertMetadataCurrent());
    // Both sides of the qualification observe the source history.
    assert.equal(f.counts().histories, 2);
    f.reset();
    withVerificationPass(() => {
      f.input.assertMetadataCurrent();
      f.input.assertMetadataCurrent();
    });
    assert.equal(f.counts().histories, host ? 2 : 4,
      host ? 'the adjacent second check reuses the completed one' : 'an opaque qualification stays physical');
    assert.equal(f.counts().qualifications, host ? 0 : 2);
  }
});

/** Independent material originals share real receipt/Header data, never another original's proof. */
async function legacyMaterialFenceFixture(
  t: TestContext, f: Awaited<ReturnType<typeof legacyRecipeFenceFixture>>
) {
  let calls = 0, current = true;
  let hook: ((call: number) => unknown) | undefined;
  const options = {
    receipt: structuredClone(f.receipt), grant: structuredClone(f.grant),
    candidate: structuredClone(f.candidate), seed: structuredClone(f.profile.management![0]!),
    proofs: f.proofs,
    assertOriginal() {
      assert.equal(arguments.length, 0, 'no private proof token reaches the owner');
      calls++;
      if (!current) throw new ManagementCommandError('held');
      f.history.assertCurrent(); f.identity.assertCurrent();
      return hook?.(calls);
    },
  };
  const material = captureOriginalRuntimeSourceMaterial(options);
  const create = PreparedRuntimeSourceSeed.create;
  let captured: Parameters<typeof create> | undefined;
  const observe = t.mock.method(PreparedRuntimeSourceSeed, 'create', function (
    this: typeof PreparedRuntimeSourceSeed, ...args: Parameters<typeof create>
  ) { captured = args; return create.apply(this, args); });
  try { await material.prepare(() => {}); }
  finally { observe.mock.restore(); }
  assert.ok(captured, 'a distinct original owner must prepare its own nominal seed');
  const [rawSeed, descriptor, parentOriginal] = captured;
  const seedProof = f.proofs.current(rawSeed, descriptor, parentOriginal);
  calls = 0;
  return { material, options, seedProof,
    calls: () => calls,
    onOwner(next?: typeof hook) { hook = next; calls = 0; },
    setCurrent(value: boolean) { current = value; },
  };
}

test('runtime legacy fence preserves D and never hashes after the closing qualification fence', async t => {
  const f = await legacyRecipeFenceFixture(t);
  assert.equal(f.seedProof.selectionDigest(f.grant), f.receipt.selectionDigest);
  const create = crypto.createHash;
  let digests = 0;
  const derive = t.mock.method(crypto, 'scrypt', () => assert.fail('completed recipe cannot derive'));
  const hashHook = t.mock.method(crypto, 'createHash', (...args: Parameters<typeof create>) => {
    const hash = create(...args), update = hash.update.bind(hash);
    hash.update = (data: crypto.BinaryLike, encoding?: crypto.Encoding) => {
      if (typeof data === 'string' && data.includes('agent-teams/runtime-source-selection/v2')) {
        digests++;
        assert.equal(f.counts().qualifications, 1, 'no digest may run after the closing owner');
      }
      return typeof data === 'string' && encoding !== undefined ? update(data, encoding) : update(data);
    };
    return hash;
  });
  syncBuiltinESMExports();
  try {
    for (let read = 0; read < 2; read++) {
      f.reset(); digests = 0; f.prepared();
      assert.deepEqual(f.counts(), { histories: 4, qualifications: 2 });
      assert.equal(digests, 1, 'the final proof/raw-state check performs no hash');
      await Promise.resolve();
    }
  } finally { hashHook.mock.restore(); derive.mock.restore(); syncBuiltinESMExports(); }
  assert.equal(f.nativeChecks(), 0);
});

for (const boundary of ['opening', 'closing'] as const) {
  for (const loss of ['header', 'receipt'] as const)
    test('runtime legacy fence ' + boundary + ' qualification cannot conceal ' + loss + ' loss', async t => {
      const f = await legacyRecipeFenceFixture(t), parked = join(f.root, 'TEST-recipe-fence-header');
      let changed = false, concealed = false;
      const at = boundary === 'opening' ? 1 : 2;
      f.onQualification(call => {
        if (call === at) {
          if (loss === 'header') {
            const bytes = readFileSync(f.headerPath);
            renameSync(f.headerPath, parked);
            writeFileSync(f.headerPath, bytes, { mode: 0o600 });
          } else f.commands.write({ ...f.receipt, phase: 'held', reason: 'source-changed' });
          changed = true;
        }
        if (call === at + 1) {
          concealed = true;
          if (loss === 'header') { rmSync(f.headerPath); renameSync(parked, f.headerPath); }
          else f.commands.write(f.receipt);
        }
      });
      try { assert.throws(() => f.prepared()); }
      finally {
        f.onQualification();
        if (existsSync(parked)) { rmSync(f.headerPath); renameSync(parked, f.headerPath); }
        if (loss === 'receipt') f.commands.write(f.receipt);
      }
      assert.equal(changed, true); assert.equal(concealed, false);
      assert.throws(() => f.prepared(), { code: 'held' });
      assert.equal(f.nativeChecks(), 0);
    });
  test('runtime legacy fence ' + boundary + ' qualification exception remains sticky', async t => {
    const f = await legacyRecipeFenceFixture(t), failure = Error('TEST qualification failure');
    f.onQualification(call => { if (call === (boundary === 'opening' ? 1 : 2)) throw failure; });
    assert.throws(() => f.prepared(), error => error === failure);
    f.onQualification();
    assert.throws(() => f.prepared(), { code: 'held' });
  });
}

for (const alias of ['seed', 'descriptor'] as const)
  test('runtime legacy fence closing qualification rechecks raw ' + alias + ' and retains loss', async t => {
    const f = await legacyRecipeFenceFixture(t), environment = structuredClone(f.rawSeed.environment);
    const salt = f.descriptor.salt;
    let changed = false;
    f.onQualification(call => {
      if (call !== 2) return;
      changed = true;
      if (alias === 'seed') f.rawSeed.environment.TEST_SECRET = 'TEST-raw-recipe-loss';
      else f.descriptor.salt = salt === 'e'.repeat(32) ? 'd'.repeat(32) : 'e'.repeat(32);
    });
    assert.throws(() => f.prepared(), { code: 'held' });
    f.onQualification(); f.rawSeed.environment = environment; f.descriptor.salt = salt;
    assert.equal(changed, true);
    assert.throws(() => f.prepared(), { code: 'held' });
  });

for (const alias of ['getter', 'proxy'] as const)
  test('runtime legacy fence final raw ' + alias + ' is refused without accessor effects', async t => {
    const f = await legacyRecipeFenceFixture(t), m = await legacyMaterialFenceFixture(t, f);
    const environment = structuredClone(m.options.seed.environment), bytes = readFileSync(f.headerPath);
    let effects = 0, changed = false;
    const effect = () => { effects++; writeFileSync(f.headerPath, 'TEST forbidden raw accessor'); };
    m.onOwner(call => {
      if (call !== 2) return;
      changed = true;
      if (alias === 'getter') Object.defineProperty(m.options.seed.environment, 'TEST_SECRET', {
        configurable: true, enumerable: true, get() { effect(); return environment.TEST_SECRET; },
      });
      else m.options.seed.environment = new Proxy(environment, {
        get(target, key, receiver) { effect(); return Reflect.get(target, key, receiver); },
        ownKeys(target) { effect(); return Reflect.ownKeys(target); },
        getOwnPropertyDescriptor(target, key) { effect(); return Reflect.getOwnPropertyDescriptor(target, key); },
      });
    });
    assert.throws(() => m.material.assertRecipeCurrent(), { code: 'held' });
    m.onOwner(); m.options.seed.environment = environment;
    assert.equal(changed, true); assert.equal(effects, 0);
    assert.deepEqual(readFileSync(f.headerPath), bytes);
    assert.throws(() => m.material.assertRecipeCurrent(), { code: 'held' });
    assert.doesNotThrow(() => f.prepared());
  });

for (const boundary of ['hash', 'closing'] as const)
  for (const observed of ['material', 'seed'] as const)
    test('runtime legacy fence ' + boundary + ' public ' + observed + ' loss survives owner restoration', async t => {
      const f = await legacyRecipeFenceFixture(t), m = await legacyMaterialFenceFixture(t, f);
      const create = crypto.createHash;
      let entered = false;
      const reenter = () => {
        if (entered) return;
        entered = true; m.setCurrent(false);
        try {
          assert.throws(() => observed === 'material'
            ? m.material.assertCurrent() : m.seedProof.assertCurrent(), { code: 'held' });
        } finally { m.setCurrent(true); }
      };
      m.onOwner(call => { if (boundary === 'closing' && call === 2) reenter(); });
      const hook = t.mock.method(crypto, 'createHash', (...args: Parameters<typeof create>) => {
        const hash = create(...args), update = hash.update.bind(hash);
        hash.update = (data: crypto.BinaryLike, encoding?: crypto.Encoding) => {
          if (boundary === 'hash' && typeof data === 'string' &&
              data.includes('agent-teams/runtime-source-selection/v2')) reenter();
          return typeof data === 'string' && encoding !== undefined ? update(data, encoding) : update(data);
        };
        return hash;
      });
      syncBuiltinESMExports();
      try { assert.throws(() => m.material.assertRecipeCurrent(), { code: 'held' }); }
      finally { hook.mock.restore(); syncBuiltinESMExports(); m.onOwner(); }
      assert.equal(entered, true);
      assert.throws(() => m.material.assertRecipeCurrent(), { code: 'held' });
      assert.doesNotThrow(() => f.prepared());
    });

for (const boundary of ['original', 'prepared'] as const)
  test('runtime legacy fence reentrant public Runtime ' + boundary + ' performs fresh physical reads', async t => {
    const f = await legacyRecipeObservationFixture(t), commands = f.commands();
    const create = crypto.createHash, read = FileRuntimeSourceIndex.prototype.read;
    let reads = 0, reentered = false;
    const observe = t.mock.method(FileRuntimeSourceIndex.prototype, 'read', function (
      this: FileRuntimeSourceIndex, ...args: Parameters<typeof read>
    ) { reads++; return read.apply(this, args); });
    const hook = t.mock.method(crypto, 'createHash', (...args: Parameters<typeof create>) => {
      const hash = create(...args), update = hash.update.bind(hash);
      hash.update = (data: crypto.BinaryLike, encoding?: crypto.Encoding) => {
        if (!reentered && typeof data === 'string' && data.includes('agent-teams/runtime-source-selection/v2')) {
          reentered = true;
          commands.write({ ...f.receipt, phase: 'held', reason: 'source-changed' });
          const before = reads;
          assert.throws(() => (boundary === 'original' ? f.original : f.prepared).assertCurrent());
          assert.ok(reads > before, 'a public read cannot inherit the private proof token');
          commands.write(f.receipt);
        }
        return typeof data === 'string' && encoding !== undefined ? update(data, encoding) : update(data);
      };
      return hash;
    });
    syncBuiltinESMExports();
    try {
      assert.throws(() => f.prepared.assertCurrent());
      assert.equal(reentered, true);
      assert.throws(() => f.prepared.assertCurrent(), { code: 'held' });
      assert.equal(f.nativeChecks(), 0);
    } finally {
      hook.mock.restore(); observe.mock.restore(); syncBuiltinESMExports();
      commands.write(f.receipt); await f.owner.close();
    }
  });

for (const boundary of ['opening', 'closing'] as const)
  test('runtime legacy fence ' + boundary + ' owner failure cannot poison another actual original', async t => {
    const f = await legacyRecipeFenceFixture(t);
    const first = await legacyMaterialFenceFixture(t, f), other = await legacyMaterialFenceFixture(t, f);
    assert.notEqual(first.seedProof, other.seedProof, 'equal seed bytes do not merge original-owner identity');
    const failure = Error('TEST independent material owner');
    first.onOwner(call => { if (call === (boundary === 'opening' ? 1 : 2)) throw failure; });
    assert.throws(() => first.material.assertRecipeCurrent(), error => error === failure);
    first.onOwner(); other.onOwner();
    assert.throws(() => first.material.assertRecipeCurrent(), { code: 'held' });
    other.material.assertRecipeCurrent();
    assert.equal(first.calls(), 0); assert.equal(other.calls(), 2);
    assert.doesNotThrow(() => other.seedProof.assertCurrent());
    assert.doesNotThrow(() => f.prepared());
  });

for (const mutation of ['value', 'order', 'getter'] as const)
  test('runtime legacy fence closing retained grant ' + mutation + ' is refused only for its original', async t => {
    const f = await legacyRecipeFenceFixture(t), m = await legacyMaterialFenceFixture(t, f);
    const original = structuredClone(m.options.grant);
    let effects = 0;
    m.onOwner(call => {
      if (call !== 2) return;
      if (mutation === 'value') m.options.grant.contextId = 'TEST-other-context';
      else if (mutation === 'order') {
        const target = m.options.grant.targetId;
        Reflect.deleteProperty(m.options.grant, 'targetId'); m.options.grant.targetId = target;
      } else Object.defineProperty(m.options.grant, 'contextId', {
        configurable: true, enumerable: true, get() { effects++; return original.contextId; },
      });
    });
    assert.throws(() => m.material.assertRecipeCurrent(), { code: 'held' });
    assert.equal(m.calls(), 2); assert.equal(effects, 0);
    m.onOwner(); m.options.grant = original;
    assert.throws(() => m.material.assertRecipeCurrent(), { code: 'held' });
    assert.doesNotThrow(() => f.prepared());
  });

for (const boundary of ['opening', 'hash'] as const)
  test('runtime legacy fence ' + boundary + ' retained grant mutation cannot hide in closing restoration', async t => {
    const f = await legacyRecipeFenceFixture(t), m = await legacyMaterialFenceFixture(t, f);
    const original = structuredClone(m.options.grant), create = crypto.createHash;
    let changed = false;
    m.onOwner(call => {
      if (call === 1 && boundary === 'opening') {
        changed = true; m.options.grant.contextId = 'TEST-temporary-original';
      }
      if (call === 2) m.options.grant = original;
    });
    const hook = t.mock.method(crypto, 'createHash', (...args: Parameters<typeof create>) => {
      const hash = create(...args), update = hash.update.bind(hash);
      hash.update = (data: crypto.BinaryLike, encoding?: crypto.Encoding) => {
        if (boundary === 'hash' && !changed && typeof data === 'string' &&
            data.includes('agent-teams/runtime-source-selection/v2')) {
          changed = true; m.options.grant.contextId = 'TEST-temporary-original';
        }
        return typeof data === 'string' && encoding !== undefined ? update(data, encoding) : update(data);
      };
      return hash;
    });
    syncBuiltinESMExports();
    try { assert.throws(() => m.material.assertRecipeCurrent(), { code: 'held' }); }
    finally { hook.mock.restore(); syncBuiltinESMExports(); }
    assert.equal(changed, true); assert.equal(m.calls(), 2);
    assert.deepEqual(m.options.grant, original);
    m.onOwner();
    assert.throws(() => m.material.assertRecipeCurrent(), { code: 'held' });
    assert.doesNotThrow(() => f.prepared());
  });

for (const boundary of ['opening', 'closing'] as const)
  for (const alias of ['getter', 'proxy'] as const)
    test('runtime legacy fence ' + boundary + ' retained options ' + alias + ' has no accessor effects', async t => {
      const f = await legacyRecipeFenceFixture(t), m = await legacyMaterialFenceFixture(t, f);
      const field = Object.getOwnPropertyDescriptor(m.options, 'grant')!;
      let effects = 0, changed = false;
      m.onOwner(call => {
        if (call !== (boundary === 'opening' ? 1 : 2)) return;
        changed = true;
        if (alias === 'getter') Object.defineProperty(m.options, 'grant', {
          configurable: true, enumerable: true, get() { effects++; return field.value; },
        });
        else m.options.grant = new Proxy(m.options.grant, {
          get(target, key, receiver) { effects++; return Reflect.get(target, key, receiver); },
          ownKeys(target) { effects++; return Reflect.ownKeys(target); },
          getOwnPropertyDescriptor(target, key) { effects++; return Reflect.getOwnPropertyDescriptor(target, key); },
        });
      });
      assert.throws(() => m.material.assertRecipeCurrent(), { code: 'held' });
      m.onOwner(); Object.defineProperty(m.options, 'grant', field);
      assert.equal(changed, true); assert.equal(effects, 0);
      assert.throws(() => m.material.assertRecipeCurrent(), { code: 'held' });
      assert.doesNotThrow(() => f.prepared());
    });

test('runtime legacy fence checking scope cannot be forged or intercepted through public prototypes', async t => {
  const f = await legacyRecipeFenceFixture(t);
  const original = PreparedRuntimeSourceSeed.prototype.assertCurrentInOriginalRead;
  let effects = 0;
  const check = t.mock.method(PreparedRuntimeSourceSeed.prototype, 'assertCurrentInOriginalRead', () => {
    effects++; throw Error('TEST public prototype must not receive the private read');
  });
  const read = t.mock.method(PreparedRuntimeSourceSeed.prototype, 'selectionDigestInOriginalRead', () => {
    effects++; throw Error('TEST public prototype must not receive the private read');
  });
  try { assert.doesNotThrow(() => f.prepared()); }
  finally { check.mock.restore(); read.mock.restore(); }
  for (const copied of [structuredClone(f.seedProof), Object.create(PreparedRuntimeSourceSeed.prototype),
    new Proxy(f.seedProof, { get() { effects++; return undefined; }, has() { effects++; return false; } })])
    assert.throws(() => Reflect.apply(original, copied, [{}]), { code: 'held' });
  assert.throws(() => Reflect.apply(original, f.seedProof, [{}]), { code: 'held' });
  assert.throws(() => Reflect.apply(PreparedRuntimeSourceSeed.prototype.selectionDigestInOriginalRead,
    f.seedProof, [f.grant, {}]), { code: 'held' });
  assert.equal(effects, 0);
  assert.doesNotThrow(() => f.prepared());
});

test('runtime legacy fence nonvoid owner refusal cannot poison an independent original', async t => {
  const f = await legacyRecipeFenceFixture(t);
  for (const callback of [() => false, () => Promise.resolve(), () => Promise.reject(Error('TEST async owner'))]) {
    const m = await legacyMaterialFenceFixture(t, f);
    m.onOwner(callback);
    assert.throws(() => m.material.assertRecipeCurrent(), { code: 'held' });
    m.onOwner();
    assert.throws(() => m.material.assertRecipeCurrent(), { code: 'held' });
    assert.doesNotThrow(() => f.prepared());
  }
});

test('runtime legacy fence cold malformed selection digest remains refused without changing its receipt', async t => {
  const f = await legacyRecipeFenceFixture(t);
  const malformed = { ...f.receipt,
    selectionDigest: f.receipt.selectionDigest === 'f'.repeat(64) ? 'e'.repeat(64) : 'f'.repeat(64) };
  f.commands.write(malformed);
  try {
    const identity = new ManagementFingerprintIdentity(f.root, {
      ownerId: f.profile.owner.ownerId, profileId: f.profile.owner.profileId,
    }, f.assertWriter, f.commands).captureOriginal(malformed);
    const index = new FileRuntimeSourceIndex(f.root, f.assertWriter);
    const history = captureRuntimeSourceStructuralHistory({
      commands: f.commands, read: () => index.read(),
      validatePublication: saved => { readStoredRuntimeSourcePublication(saved); },
      assertOriginal: f.assertWriter,
      loseOriginal: () => assert.fail('a private digest mismatch does not alter physical history'),
    });
    const material = captureOriginalRuntimeSourceMaterial({
      receipt: malformed, grant: f.grant, candidate: f.candidate,
      seed: f.profile.management![0]!, proofs: new PreparedRuntimeSourceSeeds(),
      assertOriginal() { history.assertCurrent(); identity.assertCurrent(); },
    });
    await assert.rejects(material.prepare(() => {}), { code: 'held' });
    assert.deepEqual(f.commands.read(f.receipt.commandId), malformed);
    assert.equal(f.nativeChecks(), 0);
  } finally { f.commands.write(f.receipt); }
});

async function legacyRecipeObservationFixture(t: TestContext, protectedSeed = true) {
  const f = selectedFixture(t);
  if (!protectedSeed) f.legacy();
  const owner = f.open();
  try {
    const commandId = protectedSeed ? 'TEST-runtime-seed-material' : 'TEST-legacy';
    if (protectedSeed) await f.publish(owner, commandId);
    const receipt = f.commands().read(commandId);
    assert.ok(receipt?.kind === 'runtime.source');
    assert.equal(Object.hasOwn(receipt, 'sourceIdentity'), false);
    assert.equal(receipt.selectionFingerprintKdf !== undefined, protectedSeed);
    const original = owner.captureRecipeSelection(f.selection);
    const flight = owner.prepareRecipeSelection(original, () => {});
    const prepared = await flight.result;
    assert.deepEqual(await flight.settlement, { confirmed: true });
    return { ...f, receipt, owner, original, prepared };
  } catch (error) { await owner.close(); throw error; }
}

for (const protectedSeed of [false, true])
test(`runtime legacy material ${protectedSeed ? 'seed-KDF' : 'markerless'} preserves only protected qualification`, async t => {
  if (!protectedSeed) {
    const f = selectedFixture(t), saved = f.legacy(), before = f.files(), owner = f.open();
    const derive = t.mock.method(PreparedRuntimeSourceSeed, 'create', PreparedRuntimeSourceSeed.create);
    try {
      const original = owner.captureRecipeSelection(f.selection);
      const flight = owner.prepareRecipeSelection(original, () => {});
      await assert.rejects(flight.result, { code: 'held' });
      assert.deepEqual(await flight.settlement, { confirmed: true });
      original.assertCurrent();
      assert.deepEqual(f.commands().read(saved.receipt.commandId), saved.receipt);
      assert.deepEqual(f.files(), before);
      assert.equal(derive.mock.callCount(), 0);
      assert.equal(f.nativeChecks(), 0);
    } finally { derive.mock.restore(); await owner.close(); }
    return;
  }
  const f = await legacyRecipeObservationFixture(t, protectedSeed), before = f.files();
  const list = FileManagementCommandStore.prototype.list;
  const derive = t.mock.method(crypto, 'scrypt', crypto.scrypt);
  syncBuiltinESMExports();
  let reads = 0;
  t.mock.method(FileManagementCommandStore.prototype, 'list', function (this: FileManagementCommandStore) {
    reads++;
    return list.call(this);
  });
  // Every observation takes the full read, as for any unprovable file state, however long ago the
  // receipt was written; the unchanged-state shortcut is covered by runtime-source-history-memo.
  t.mock.method(FileManagementCommandStore.prototype, 'stateSignature', () => undefined);
  try {
    for (let observation = 0; observation < 2; observation++) {
      reads = 0;
      f.prepared.assertCurrent();
      assert.equal(reads, 4, 'the actual journal brackets both effectful qualification callbacks');
      await Promise.resolve();
    }
    assert.deepEqual(f.files(), before);
    assert.equal(existsSync(f.headerPath), protectedSeed);
    assert.equal(derive.mock.callCount(), 0, 'currentness reuses the actual completed seed proof');
    assert.equal(f.nativeChecks(), 0);
  } finally { derive.mock.restore(); syncBuiltinESMExports(); await f.owner.close(); }
});

test('runtime legacy material observation retains loss after the original journal becomes held', async t => {
  const f = await legacyRecipeObservationFixture(t), commands = f.commands();
  try {
    f.prepared.assertCurrent();
    commands.write({ ...f.receipt, phase: 'held', reason: 'source-changed' });
    assert.throws(() => f.prepared.assertCurrent(), { code: 'held' });
    commands.write(f.receipt);
    assert.throws(() => f.prepared.assertCurrent(), { code: 'held' },
      'restoring the recorded phase cannot revive an original that observed custody loss');
    assert.deepEqual(commands.read(f.receipt.commandId), f.receipt);
    assert.equal(existsSync(f.headerPath), true);
    assert.equal(f.nativeChecks(), 0);
  } finally { await f.owner.close(); }
});

test('runtime legacy material observation leaves the source current after an ordinary recipe mismatch', async t => {
  const f = await legacyRecipeObservationFixture(t);
  try {
    assert.throws(() => f.owner.resolvePreparedRecipe(f.original,
      { ...f.recipe, model: 'TEST-other-requested-model' }), { code: 'held' });
    f.prepared.assertCurrent();
    assert.deepEqual(f.owner.resolvePreparedRecipe(f.original, f.recipe), f.recipe);
    assert.equal(existsSync(f.headerPath), true);
    assert.equal(f.nativeChecks(), 0);
  } finally { await f.owner.close(); }
});

test('runtime legacy material remembers owner loss observed through its public material reader', async t => {
  const f = fixture(t), legacy = f.legacy(), before = f.files();
  const unavailable = Error('TEST original source owner is unavailable');
  let current = true, reads = 0;
  const material = captureOriginalRuntimeSourceMaterial({
    receipt: legacy.receipt, grant: legacy.record.grant, candidate: legacy.record.candidate,
    seed: f.profile.management![0]!, proofs: new PreparedRuntimeSourceSeeds(),
    assertOriginal() { reads++; f.assertWriter(); if (!current) throw unavailable; },
  });
  await assert.rejects(material.prepare(() => {}), { code: 'held' });
  assert.throws(() => material.assertRecipeCurrent(), { code: 'held' });
  current = false;
  assert.throws(() => material.assertCurrent(), error => error === unavailable);
  current = true;
  reads = 0;
  assert.throws(() => material.assertCurrent(), { code: 'held' });
  assert.ok(reads > 0, 'restored owner authority cannot revive retired material');
  assert.throws(() => material.assertRecipeCurrent(), { code: 'held' });
  assert.deepEqual(f.files(), before);
  assert.equal(existsSync(f.headerPath), false);
  assert.equal(f.nativeChecks(), 0);
});

function appendProtectedPublication(
  f: Awaited<ReturnType<typeof mixedSourceMetadataFixture>>,
  commandId: string,
  previous?: ProtectedRuntimeSourceRecord
) {
  return f.append({
    grant: f.grant,
    commandId,
    expectedRevision: previous?.revision ?? emptyRuntimeSourceRevision(f.grant.targetId),
    candidate: f.candidate,
    sourceIdentity: f.sourceIdentity,
    predecessor: previous
      ? {
          kind: 'protected',
          sourceId: previous.grant.targetId,
          revision: previous.revision,
          commandId: previous.commandId,
        }
      : { kind: 'seed' },
  });
}

function observeExactPublicationParses(t: TestContext, texts: readonly string[]) {
  const selected = new Set(texts),
    counts = new Map<string, number>();
  const parse = JSON.parse;
  t.mock.method(JSON, 'parse', (text: string, reviver?: Parameters<typeof JSON.parse>[1]) => {
    if (selected.has(text)) counts.set(text, (counts.get(text) ?? 0) + 1);
    return parse(text, reviver);
  });
  return (text?: string) =>
    text === undefined
      ? [...counts.values()].reduce((total, value) => total + value, 0)
      : (counts.get(text) ?? 0);
}

function legacyPublicationForDecode(
  f: Awaited<ReturnType<typeof mixedSourceMetadataFixture>>,
  commandId: string
): StoredRuntimeSourceCommand {
  const { sourceAuthority: _marker, ...grant } = {
    ...f.grant,
    ownerId: 'TEST-owner-π',
    targetId: 'e'.repeat(64),
  };
  const input = {
    grant,
    commandId,
    expectedRevision: 'a'.repeat(64),
    candidate: { sourceKind: 'captured' as const, executable: f.candidate.executable },
  };
  return {
    schemaVersion: 1,
    kind: 'runtime.source',
    commandId,
    profileId: grant.profileId,
    configRevision: grant.configRevision,
    providerId: grant.runtimeId,
    fingerprint: runtimeDigest(input),
    selectionDigest: input.expectedRevision,
    resourceId: grant.targetId,
    resourceHeld: false,
    sourceId: grant.targetId,
    revision: runtimeDigest({
      previousRevision: input.expectedRevision,
      commandId,
      grant,
      candidate: input.candidate,
    }),
    expectedRevision: input.expectedRevision,
    publicationJson: JSON.stringify(input),
    phase: 'published',
  };
}

test('protected publication decoding preserves the warm physical mixed-history trace and every Header read', async (t) => {
  const f = await mixedSourceMetadataFixture(t);
  const a = appendProtectedPublication(f, 'TEST-decode-A');
  const b = appendProtectedPublication(f, 'TEST-decode-B', a.record);
  const commands = f.commands();
  commands.write(a.receipt);
  commands.write(b.receipt);
  const trace: string[] = [];
  const read = commands.read.bind(commands),
    list = commands.list.bind(commands),
    indexRead = f.index.read.bind(f.index);
  t.mock.method(commands, 'read', (id: string) => {
    trace.push(id);
    return read(id);
  });
  t.mock.method(commands, 'list', function* () {
    trace.push('list');
    yield* list();
  });
  t.mock.method(f.index, 'read', () => {
    trace.push('index');
    return indexRead();
  });
  const original = () => {
    trace.push('Header');
    f.current();
  };
  const capture = (checks: ReturnType<typeof createRuntimeSourceHistoryValidator>) =>
    captureRuntimeSourceStructuralHistory({
      commands,
      read: () => {
        const value = f.index.read();
        checks.validateHistory(value, commands);
        return value;
      },
      validatePublication: checks.validatePublication,
      assertOriginal: original,
      loseOriginal: () => assert.fail('TEST intact history cannot lose its original'),
    });
  const baseline = capture({
    validatePublication: (saved) => {
      readStoredRuntimeSourcePublication(saved);
    },
    validateHistory: (index, store) => validateRuntimeSourceHistory(index, store),
  });
  trace.length = 0;
  baseline.assertCurrent();
  const expectedTrace = [...trace];
  assert.ok(
    expectedTrace.includes('index') &&
      expectedTrace.includes('list') &&
      expectedTrace.includes('Header')
  );
  const decodes = observeExactPublicationParses(t, [
    a.receipt.publicationJson!,
    b.receipt.publicationJson!,
  ]);
  let cryptoCalls = 0;
  t.mock.method(crypto, 'scrypt', () => {
    cryptoCalls++;
    throw new Error('TEST metadata must not derive material');
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  const checks = createRuntimeSourceHistoryValidator(),
    warm = capture(checks);
  assert.equal(decodes(), 2);
  for (let repeat = 0; repeat < 2; repeat++) {
    await Promise.resolve();
    trace.length = 0;
    warm.assertCurrent();
    assert.deepEqual(
      trace,
      expectedTrace,
      'memoization leaves the exact physical/callback order intact'
    );
    assert.equal(
      decodes(),
      2,
      'history and publication validation share only the two exact decodes'
    );
  }
  capture(createRuntimeSourceHistoryValidator()).assertCurrent();
  assert.equal(decodes(), 4, 'another owner has no access to the first owner decode');
  commands.write({ ...a.receipt, fingerprint: '0'.repeat(64) });
  assert.throws(() => checks.validateHistory(f.index.read(), commands), { code: 'held' });
  commands.write(a.receipt);
  checks.validateHistory(f.index.read(), commands);
  assert.ok(decodes() > 4, 'a relation failure clears the private decode');
  assert.equal(cryptoCalls, 0);
  assert.equal(f.nativeChecks(), 0);
});

test('protected publication decoding returns independent nested DTOs across warm reads and owners', async (t) => {
  const f = await mixedSourceMetadataFixture(t),
    { receipt } = appendProtectedPublication(f, 'TEST-decode-copies');
  const expected = readStoredRuntimeSourcePublication(receipt);
  const decodes = observeExactPublicationParses(t, [receipt.publicationJson!]);
  const read = createStoredRuntimeSourcePublicationReader();
  const first = read(receipt);
  first.candidate.openCodeDefault!.modelId = 'TEST-mutated-first';
  first.grant.teamScopes.push({
    teamId: 'TEST-extra',
    projectId: 'TEST-extra',
    workspaceId: 'TEST-extra',
  });
  await Promise.resolve();
  const second = read(receipt);
  assert.deepEqual(second, expected);
  second.candidate.executable.sha256 = '0'.repeat(64);
  assert.deepEqual(read(receipt), expected);
  assert.equal(decodes(), 1);
  assert.deepEqual(createStoredRuntimeSourcePublicationReader()(receipt), expected);
  assert.equal(decodes(), 2);
  assert.deepEqual(readStoredRuntimeSourcePublication(receipt), expected);
  assert.equal(
    decodes(),
    3,
    'independent default public reads keep their original uncached behavior'
  );
});

test('protected publication decoding revalidates strict fresh receipt fields and clears every refusal', async (t) => {
  const f = await mixedSourceMetadataFixture(t),
    { receipt } = appendProtectedPublication(f, 'TEST-decode-receipt');
  const validate = createStoredRuntimeSourcePublicationValidator();
  const decodes = observeExactPublicationParses(t, [receipt.publicationJson!]);
  const changes = [
    { commandId: 'TEST-other-command' },
    { expectedRevision: '0'.repeat(64) },
    { fingerprint: '0'.repeat(64) },
    { revision: '0'.repeat(64) },
    { sourceId: '0'.repeat(64) },
    { resourceId: '0'.repeat(64) },
    { profileId: 'TEST-other-profile' },
    { configRevision: 'TEST-other-config' },
    { providerId: 'codex' },
    { selectionDigest: '0'.repeat(64) },
    { selectionFingerprintKdf: { version: 1, salt: '0'.repeat(32) } },
    { sourceIdentity: undefined },
    { sourceIdentity: { ...receipt.sourceIdentity, TEST_unknown: true } },
    { phase: 'published', resourceHeld: true },
    { phase: 'verifying', resourceHeld: false },
    { phase: 'verified', nativeVersion: undefined },
    { reason: 'TEST-unknown-reason' },
    { TEST_unknown: true },
  ];
  for (const change of changes) {
    validate(receipt);
    const before = decodes();
    assert.throws(() => validate({ ...receipt, ...change } as StoredRuntimeSourceCommand), {
      code: 'held',
    });
    assert.equal(
      decodes(),
      before,
      'a warm text never suppresses fresh receipt/pair/schema rejection'
    );
    validate(receipt);
    assert.equal(decodes(), before + 1, 'receipt failure retires the pure decode');
  }
  const valid = JSON.parse(receipt.publicationJson!) as ProtectedRuntimeSourceInput;
  const unicodeText = JSON.stringify({
    ...valid,
    candidate: {
      ...valid.candidate,
      openCodeDefault: { ...valid.candidate.openCodeDefault!, variant: 'TEST-π' },
    },
  }).padEnd(2 * 1024 * 1024);
  assert.equal(unicodeText.length, 2 * 1024 * 1024);
  assert.ok(Buffer.byteLength(unicodeText) > 2 * 1024 * 1024);
  validate(receipt);
  assert.throws(() => validate({ ...receipt, publicationJson: unicodeText }), { code: 'held' });
  const afterFailure = decodes();
  validate(receipt);
  assert.equal(
    decodes(),
    afterFailure + 1,
    'the original UTF-8 byte limit is checked before memo reuse'
  );
});

test('protected publication decoding compares fresh raw records and predecessors at identical protected F/R', async (t) => {
  const f = await mixedSourceMetadataFixture(t),
    a = appendProtectedPublication(f, 'TEST-decode-chain-A');
  const b = appendProtectedPublication(f, 'TEST-decode-chain-B', a.record),
    index = f.index.read();
  const checks = createRuntimeSourceHistoryValidator();
  const commands = { read: (id: string) => f.receipts.get(id) };
  const relation = createStoredRuntimeSourcePublicationChecks();
  const originalPredecessor = { record: a.record, receipt: a.receipt };
  relation.validateProtectedRelation(b.receipt, b.record, originalPredecessor);
  assert.throws(
    () => relation.validateProtectedRelation(b.receipt, b.record, {
      record: a.record, receipt: { ...a.receipt, fingerprint: '0'.repeat(64) },
    }),
    { code: 'held' },
    'the successor independently validates its warmed predecessor receipt'
  );
  relation.validateProtectedRelation(b.receipt, b.record, originalPredecessor);
  const replacedPredecessor = structuredClone(a.record);
  replacedPredecessor.candidate.openCodeDefault!.modelId = 'TEST-replaced-predecessor-body';
  assert.throws(
    () => relation.validateProtectedRelation(b.receipt, b.record, {
      record: replacedPredecessor, receipt: a.receipt,
    }),
    { code: 'held' },
    'copied predecessor F/R cannot hide a different raw record'
  );
  checks.validateHistory(index, commands);
  const changed = structuredClone(index);
  changed.records[1]!.candidate.openCodeDefault!.modelId = 'TEST-substituted';
  assert.equal(changed.records[1]!.revision, b.record.revision);
  assert.throws(() => checks.validateHistory(changed, commands), { code: 'held' });
  checks.validateHistory(index, commands);
  f.receipts.set(a.receipt.commandId, { ...a.receipt, fingerprint: '0'.repeat(64) });
  assert.throws(() => checks.validateHistory(index, commands), { code: 'held' });
  f.receipts.set(a.receipt.commandId, a.receipt);
  checks.validateHistory(index, commands);
  const predecessor = structuredClone(index);
  const successor = predecessor.records[1]!;
  assert.ok('predecessor' in successor);
  successor.predecessor = {
    kind: 'protected',
    sourceId: a.record.grant.targetId,
    commandId: 'TEST-replaced-original',
    revision: a.record.revision,
  };
  assert.throws(() => checks.validateHistory(predecessor, commands), { code: 'held' });
  checks.validateHistory(index, commands);
  const decodes = observeExactPublicationParses(t, [
    a.receipt.publicationJson!,
    b.receipt.publicationJson!,
  ]);
  assert.throws(
    () =>
      checks.validateHistory(index, {
        read: () => {
          throw new Error('TEST read failed');
        },
      }),
    /TEST read failed/u
  );
  checks.validateHistory(index, commands);
  assert.equal(decodes(), 2, 'an original command-read exception clears shared decoding');
});

test('protected publication decoding keeps valid held phases structural and never invents a runnable ACK', async (t) => {
  const f = await mixedSourceMetadataFixture(t),
    { receipt } = appendProtectedPublication(f, 'TEST-decode-phases');
  const checks = createRuntimeSourceHistoryValidator(),
    index = f.index.read();
  const decodes = observeExactPublicationParses(t, [receipt.publicationJson!]);
  for (const row of [
    receipt,
    { ...receipt, phase: 'held' as const, resourceHeld: false },
    { ...receipt, phase: 'verifying' as const, resourceHeld: true },
    { ...receipt, phase: 'verified' as const, resourceHeld: false },
  ]) {
    const original = structuredClone(row);
    checks.validateHistory(index, { read: () => row });
    checks.validatePublication(row);
    assert.deepEqual(
      row,
      original,
      'metadata validation cannot change phase, cleanup or native facts'
    );
  }
  assert.equal(decodes(), 1);
});

test('protected publication decoding shares the two-entry UTF-8 budget across legacy and protected formats', async (t) => {
  const f = await mixedSourceMetadataFixture(t),
    { receipt: protectedRow } = appendProtectedPublication(f, 'TEST-decode-protected-budget');
  const legacyA = legacyPublicationForDecode(f, 'TEST-decode-legacy-A'),
    legacyB = legacyPublicationForDecode(f, 'TEST-decode-legacy-B');
  const largeProtected = {
    ...protectedRow,
    publicationJson: protectedRow.publicationJson!.padEnd(1024 * 1024),
  };
  const largeLegacy = { ...legacyA, publicationJson: legacyA.publicationJson!.padEnd(1024 * 1024) };
  const decodes = observeExactPublicationParses(t, [
    protectedRow.publicationJson!,
    legacyA.publicationJson!,
    legacyB.publicationJson!,
    largeProtected.publicationJson,
    largeLegacy.publicationJson,
  ]);
  const checks = createRuntimeSourceHistoryValidator();
  checks.validatePublication(protectedRow);
  checks.validatePublication(legacyA);
  checks.validateHistory(f.index.read(), { read: () => protectedRow });
  assert.equal(decodes(), 2, 'history and publication validators share the same small memo');
  checks.validatePublication(legacyB);
  checks.validatePublication(protectedRow);
  assert.equal(decodes(), 3);
  checks.validatePublication(legacyA);
  assert.equal(decodes(), 4, 'a third format/text entry evicts the least recently used value');
  assert.equal(
    largeProtected.publicationJson.length + largeLegacy.publicationJson.length,
    2 * 1024 * 1024
  );
  assert.ok(
    Buffer.byteLength(largeProtected.publicationJson) +
      Buffer.byteLength(largeLegacy.publicationJson) >
      2 * 1024 * 1024
  );
  checks.validatePublication(largeProtected);
  checks.validatePublication(largeLegacy);
  checks.validatePublication(largeProtected);
  assert.equal(
    decodes(largeProtected.publicationJson),
    2,
    'the aggregate UTF-8 bound also spans formats'
  );
  const { sourceIdentity: _identity, ...legacyDiscriminator } = protectedRow;
  assert.throws(
    () => checks.validatePublication(legacyDiscriminator),
    { code: 'held' },
    'identical protected JSON cannot become a legacy memo hit'
  );
  checks.validatePublication(protectedRow);
  const before = decodes(protectedRow.publicationJson!);
  assert.throws(() => checks.validatePublication({ ...protectedRow, publicationJson: '{' }), {
    code: 'held',
  });
  checks.validatePublication(protectedRow);
  assert.equal(decodes(protectedRow.publicationJson!), before + 1);
});

test('management source track guard observes its originals again after the foreign operation inside a pass', async t => {
  const f = await managementObservationFixture(t), parked = join(f.root, 'TEST-management-Header');
  let guard: (() => void) | undefined, armed = false, substituted = false;
  const original = captureManagementRuntimeSourceLauncherSelection({ ...f.ports,
    track: (run, current) => { guard = current; return f.ports.track(run, current); } }, f.coordinates);
  const flight = original.prepare(() => {
    if (!armed) return;
    // The foreign operation callback physically replaces the Header with identical bytes.
    armed = false; substituted = true;
    const bytes = readFileSync(f.headerPath);
    renameSync(f.headerPath, parked);
    writeFileSync(f.headerPath, bytes, { mode: 0o600 });
  });
  await flight.result; await flight.settlement;
  armed = true;
  try { assert.throws(() => withVerificationPass(() => guard!())); }
  finally { if (existsSync(parked)) { rmSync(f.headerPath); renameSync(parked, f.headerPath); } }
  assert.equal(substituted, true);
});
