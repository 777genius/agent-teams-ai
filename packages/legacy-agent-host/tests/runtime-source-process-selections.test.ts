import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { z } from 'zod';

import { FileRuntimeSourceIndex } from '../dist/adapters/profile/FileRuntimeSourceIndex.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { createFilesystemTeamOwner } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import { FileTeamRuntimeBindings } from '../dist/adapters/team/FileTeamRuntimeBindings.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { RuntimeSourceIndex } from '../dist/composition/RuntimeSourceIndex.js';
import {
  createMemberObservation,
  qualifyMemberObservation,
} from '../dist/composition/createMemberEntry.js';
import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { PreparedRuntimeSourceSeeds } from '../dist/composition/PreparedRuntimeSourceSeed.js';
import {
  captureMemberLauncherSourceSelection,
  captureMemberProcessOrigin,
  captureRecipeLauncherSourceSelection,
  captureRuntimeSourceProcessOrigin,
} from '../dist/composition/captureRuntimeProcessOrigin.js';
import {
  captureRuntimeSource,
  captureRuntimeSourceMaterial,
  compileRuntimeCapture,
} from '../dist/composition/runtimeCaptureSource.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import { PreparedRuntimeProfileIdentity } from '../dist/composition/PreparedRuntimeRecipeTemplates.js';
import {
  runtimeSourceProcessOriginSchema,
  runtimeSourceRecipeIdentity,
} from '../dist/composition/runtimeSourceProcessOrigin.js';
import { teamHostProfileSchema } from '../dist/composition/TeamHost.js';
import { teamModelProbeProfile } from '../dist/composition/teamLaunchModelProbe.js';
import { WindowsCapturedProcess } from '../dist/adapters/providers/WindowsCapturedProcess.js';
import { publishRuntimeSourceSchema } from '../dist/composition/runtimeSourceContracts.js';
import { providerManagementProfileSchema } from '../dist/management/profile.js';
import {
  readPreparedRuntimeSourcePublication,
  readRetainedRuntimeSourceSelections,
  readRuntimeSourceConfigurationVersion,
  runtimeSourceProcessContextSchema,
  prepareRetainedRuntimeSourceSelection,
  prepareRuntimeSourcePublicationSelection,
} from '../dist/owned-process/runtimeSourceSelections.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { liveRuntimeCaptureSchema } from '../dist/composition/liveRuntimeCaptureSchema.js';

import type { TeamHostProfile } from '../dist/composition/TeamHost.js';
import type { HostedTeam, MemberEntry } from '../dist/composition/MemberEntry.js';
import type { RuntimeMemberProfile } from '../dist/composition/runtimeProfile.js';
import type {
  PublishRuntimeSource,
  RuntimeSourceCandidate,
  RuntimeSourceGrant,
} from '../dist/composition/runtimeSourceContracts.js';
import type { StoredRuntimeSourceCommand } from '../dist/management/commandRecords.js';
import type { TestContext } from 'node:test';

function fixture(t: TestContext, provider: 'codex' | 'opencode' = 'codex') {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-source-process-history-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const binary = (name: string) => {
    const bytes = `TEST immutable source ${name}; never executed\n`,
      path = join(root, name);
    writeFileSync(path, bytes, { mode: 0o700 });
    return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
  };
  const executable = binary('TEST-seed'),
    environment = { HOME: root, CODEX_HOME: root, PATH: root };
  const profile: TeamHostProfile = {
    schemaVersion: 1,
    principalId: 'TEST-human',
    teams: [],
    creation: { contextIds: ['TEST-context'] },
    owner: {
      ownerId: 'TEST-owner',
      revision: 'TEST-owner-v1',
      profileId: 'TEST-bootstrap',
      storageRoot: root,
      protocolVersion: 1,
      buildId: 'TEST-build',
      nodeSha256: 'a'.repeat(64),
      hostEntrySha256: 'b'.repeat(64),
    },
    management: [
      {
        profileId: 'TEST-management',
        configRevision: 'TEST-config',
        accountBinding: 'TEST-account',
        cwd: root,
        executable,
        environment,
        timeoutMs: 1000,
        ...(provider === 'codex'
          ? { provider, protocolRevision: '0.162.0' }
          : { provider, nativeGeneration: 'v1', endpoint: 'http://127.0.0.1:19182' }),
      },
    ],
  };
  profile.management = profile.management!.map((seed) =>
    providerManagementProfileSchema.parse(seed)
  );
  const grant: RuntimeSourceGrant = {
    targetId: 'c'.repeat(64),
    ownerId: profile.owner.ownerId,
    ownerRevision: profile.owner.revision,
    contextId: 'TEST-context',
    projectPath: root,
    runtimeId: provider,
    profileId: 'TEST-management',
    configRevision: 'TEST-config',
    teamScopes: [],
  };
  const context = () => runtimeSourceProcessContextSchema.parse(profile);
  let nativeReads = 0,
    latest: RuntimeSourceIndex | undefined;
  const assertCurrent = () => {};
  const header = new FileHostFingerprintIdentity(
    root,
    { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId },
    assertCurrent
  );
  const captureFingerprintIdentity = () =>
    header.readExisting() ??
    header.createInitial(() => {
      assert.ok(latest);
      latest.assertFingerprintIdentityCreationEligible();
    });
  const proofs = new PreparedRuntimeSourceSeeds();
  const open = () => {
    latest = new RuntimeSourceIndex(profile, assertCurrent, {
      captureFingerprintIdentity,
      captureOriginalFingerprintIdentity: (saved) => {
        const original = header.readExisting();
        assert.ok(original, 'Original fingerprint identity must already exist');
        assert.deepEqual(original.value.fingerprintKdf, saved.selectionFingerprintKdf);
        return original;
      },
      createNativeCheck: (_seed, candidate) => ({
        run: async () => {
          nativeReads++;
          return { nativeVersion: candidate.nativeCli!.version };
        },
        close: async () => true,
      }),
    });
    return latest;
  };
  const candidate = (name: string): RuntimeSourceCandidate => {
    const selected = binary(name);
    return {
      sourceKind: 'app-managed',
      executable: selected,
      nativeCli: {
        executable: selected,
        version: provider === 'codex' ? '0.162.0' : '1.19.4',
        ...(provider === 'opencode' ? { generation: 'v1' } : {}),
      },
    };
  };
  const pending = (
    input: PublishRuntimeSource,
    phase: StoredRuntimeSourceCommand['phase'] = 'prepared',
    originalSeed?: Pick<StoredRuntimeSourceCommand, 'selectionDigest' | 'selectionFingerprintKdf'>
  ) => {
    input = publishRuntimeSourceSchema.parse(input);
    const selection = {
      previousRevision: input.expectedRevision,
      commandId: input.commandId,
      grant: input.grant,
      candidate: input.candidate,
      ...(input.intent ? { intent: input.intent } : {}),
    };
    const store = new FileManagementCommandStore(root);
    const protectedOriginal =
      originalSeed ??
      [...store.list()].find(
        (row): row is StoredRuntimeSourceCommand =>
          row.kind === 'runtime.source' &&
          row.sourceId === grant.targetId &&
          row.selectionFingerprintKdf !== undefined
      );
    const receipt: StoredRuntimeSourceCommand = {
      schemaVersion: 1,
      kind: 'runtime.source',
      commandId: input.commandId,
      profileId: input.grant.profileId,
      configRevision: input.grant.configRevision,
      providerId: input.grant.runtimeId,
      fingerprint: runtimeDigest(input),
      selectionDigest:
        protectedOriginal?.selectionDigest ??
        runtimeDigest({ grant, seed: profile.management![0]! }),
      ...(protectedOriginal?.selectionFingerprintKdf
        ? { selectionFingerprintKdf: protectedOriginal.selectionFingerprintKdf }
        : {}),
      resourceId: input.grant.targetId,
      sourceId: input.grant.targetId,
      revision: runtimeDigest(selection),
      expectedRevision: input.expectedRevision,
      publicationJson: JSON.stringify(input),
      phase,
      resourceHeld: phase === 'verifying' || phase === 'held',
      ...(phase === 'verified' || phase === 'published'
        ? { nativeVersion: input.candidate.nativeCli!.version }
        : {}),
    };
    store.write(receipt);
    return receipt;
  };
  return {
    root,
    profile,
    grant,
    context,
    open,
    candidate,
    pending,
    proofs,
    captureFingerprintIdentity,
    assertCurrent,
    reads: () => nativeReads,
  };
}

test('Main read-only source observation creates no index, journal or native work', (t) => {
  const f = fixture(t),
    before = readdirSync(f.root);
  assert.deepEqual(
    readRetainedRuntimeSourceSelections(f.context(), [f.grant], () => {}, f.proofs),
    []
  );
  assert.equal(
    readPreparedRuntimeSourcePublication(f.context(), f.grant, () => {}),
    undefined
  );
  assert.deepEqual(readdirSync(f.root), before);
  assert.throws(() => new FileRuntimeSourceIndex(f.root, () => {}, true));
  assert.throws(() => new FileManagementCommandStore(f.root, true));
  assert.deepEqual(readdirSync(f.root), before);
  assert.equal(f.reads(), 0);
});

test('retained source preparation keeps distinct original proof owners within one shared pool', async (t) => {
  const f = fixture(t),
    owner = f.open();
  const published = await owner.publish(
    {
      grant: f.grant,
      commandId: 'TEST-independent-originals',
      expectedRevision: (await owner.current({ grant: f.grant })).revision,
      candidate: f.candidate('TEST-A'),
    },
    () => {}
  );
  const reference = { sourceId: f.grant.targetId, revision: published.selection!.revision };
  const before = new FileRuntimeSourceIndex(f.root, () => {}, true).read();
  let firstCurrent = true;
  const assertFirst = () => {
    if (!firstCurrent) throw new Error('TEST first original retired');
  };
  const first = await prepareRetainedRuntimeSourceSelection(
    f.context(),
    [f.grant],
    reference,
    f.proofs,
    assertFirst
  );
  const second = await prepareRetainedRuntimeSourceSelection(
    f.context(),
    [f.grant],
    reference,
    f.proofs,
    () => {}
  );
  first.assertCurrent();
  second.assertCurrent();
  // A compatibility read with no original selector must still reject ambiguous authority.
  assert.throws(
    () =>
      readRetainedRuntimeSourceSelections(f.context(), [f.grant], () => {}, f.proofs, reference),
    { code: 'held' }
  );
  firstCurrent = false;
  assert.throws(() => first.assertCurrent(), /first original retired/);
  second.assertCurrent();
  assert.deepEqual(new FileRuntimeSourceIndex(f.root, () => {}, true).read(), before);
  assert.equal(f.reads(), 1, 'Read-only original preparation must not allocate native work');
});

test('legacy recovery selects its original grant proof after another grant prepares the same private seed', async (t) => {
  const f = fixture(t),
    owner = f.open();
  const original = await owner.current({ grant: f.grant });
  const header = f.captureFingerprintIdentity();
  const request = {
    grant: f.grant,
    commandId: 'TEST-original-recovery',
    expectedRevision: original.revision,
    candidate: f.candidate('TEST-original'),
  };
  const receipt = f.pending(request, 'prepared', {
    selectionDigest: original.revision,
    selectionFingerprintKdf: header.value.fingerprintKdf,
  });
  await owner.current({ grant: { ...f.grant, targetId: 'd'.repeat(64) } });
  const recovered = await owner.recover({ grant: f.grant }, () => {});
  assert.equal(recovered?.phase, 'published');
  const saved = new FileManagementCommandStore(f.root, true).read(request.commandId);
  assert(saved?.kind === 'runtime.source');
  assert.equal(saved.selectionDigest, receipt.selectionDigest);
  assert.equal(saved.publicationJson, receipt.publicationJson);
  assert.equal(f.reads(), 1);
});

test('original released A and B remain eligible after publication and cold read; no latest substitution', async (t) => {
  const f = fixture(t),
    owner = f.open();
  for (const name of ['TEST-A', 'TEST-B'])
    await owner.publish(
      {
        grant: f.grant,
        commandId: name,
        expectedRevision: (await owner.current({ grant: f.grant })).revision,
        candidate: f.candidate(name),
      },
      () => {}
    );
  const retained = new FileRuntimeSourceIndex(f.root, () => {}, true).read().records;
  const prepared = [];
  for (const record of retained)
    prepared.push(
      await prepareRetainedRuntimeSourceSelection(
        f.context(),
        [f.grant],
        { sourceId: f.grant.targetId, revision: record.revision },
        f.proofs,
        () => {}
      )
    );
  for (const original of prepared) original.assertCurrent();
  assert.throws(
    () => readRetainedRuntimeSourceSelections(f.context(), [f.grant], () => {}, f.proofs),
    { code: 'held' },
    'an unscoped compatibility read cannot choose among distinct original owners'
  );
  const history: ReturnType<typeof readRetainedRuntimeSourceSelections> = [];
  for (const record of retained) {
    // Each synchronous compatibility read has one actual prepared original owner.
    const proofs = new PreparedRuntimeSourceSeeds();
    const reference = { sourceId: f.grant.targetId, revision: record.revision };
    await prepareRetainedRuntimeSourceSelection(
      f.context(),
      [f.grant],
      reference,
      proofs,
      () => {}
    );
    history.push(
      ...readRetainedRuntimeSourceSelections(f.context(), [f.grant], () => {}, proofs, reference)
    );
  }
  assert.deepEqual(
    history.map((row) => row.record.commandId),
    ['TEST-A', 'TEST-B']
  );
  assert.notEqual(history[0]!.record.revision, history[1]!.record.revision);
  assert.deepEqual(
    readRetainedRuntimeSourceSelections(
      f.context(),
      [{ ...f.grant, contextId: 'TEST-foreign' }],
      () => {}
    ),
    []
  );
  assert.equal(f.reads(), 2);
  const source = new FileRuntimeSourceIndex(f.root, () => {}, true),
    commands = new FileManagementCommandStore(f.root, true);
  assert.throws(() => source.publish(history[0]!.record, '0'.repeat(64)));
  assert.throws(() => commands.write(commands.read('TEST-A')!));
  assert.equal(f.reads(), 2);
});

test('changed original seed becomes unavailable and corrupt or dangling successful history is held', async (t) => {
  const f = fixture(t),
    owner = f.open(),
    candidate = f.candidate('TEST-A');
  await owner.publish(
    {
      grant: f.grant,
      commandId: 'TEST-A',
      expectedRevision: (await owner.current({ grant: f.grant })).revision,
      candidate,
    },
    () => {}
  );
  const published = (await owner.current({ grant: f.grant })).revision;
  await prepareRetainedRuntimeSourceSelection(
    f.context(),
    [f.grant],
    { sourceId: f.grant.targetId, revision: published },
    f.proofs,
    () => {}
  );
  const changed = f.context();
  changed.management![0]!.accountBinding = 'TEST-other-account';
  const changedProofs = new PreparedRuntimeSourceSeeds();
  await assert.rejects(
    prepareRetainedRuntimeSourceSelection(
      changed,
      [f.grant],
      { sourceId: f.grant.targetId, revision: published },
      changedProofs,
      () => {}
    )
  );
  assert.deepEqual(
    readRetainedRuntimeSourceSelections(changed, [f.grant], () => {}, changedProofs),
    []
  );
  const store = new FileManagementCommandStore(f.root),
    saved = store.read('TEST-A')!;
  store.write({ ...saved, fingerprint: 'e'.repeat(64) });
  assert.throws(() =>
    readRetainedRuntimeSourceSelections(f.context(), [f.grant], () => {}, f.proofs)
  );
  store.write(saved);
  const input = {
    grant: f.grant,
    commandId: 'TEST-dangling',
    expectedRevision: (await owner.current({ grant: f.grant })).revision,
    candidate,
  };
  f.pending(input, 'published');
  assert.throws(() =>
    readRetainedRuntimeSourceSelections(f.context(), [f.grant], () => {}, f.proofs)
  );
});

test('only explicit recovery reads a protected original prepared never-allocated snapshot', async (t) => {
  const f = fixture(t), owner = f.open(), header = f.captureFingerprintIdentity();
  const current = () => header.assertCurrent();
  const proof = await f.proofs.prepare(f.profile.management![0]!, header.value.fingerprintKdf, current, current);
  const input: PublishRuntimeSource = {
    grant: f.grant,
    commandId: 'TEST-prepared',
    expectedRevision: proof.selectionDigest(f.grant),
    candidate: f.candidate('TEST-next'),
  };
  const original = f.pending(input, 'prepared', { selectionDigest: proof.selectionDigest(f.grant),
    selectionFingerprintKdf: header.value.fingerprintKdf });
  assert.deepEqual(
    readPreparedRuntimeSourcePublication(f.context(), f.grant, () => {}, f.proofs),
    input
  );
  for (const phase of ['verifying', 'held', 'verified'] as const) {
    f.pending(input, phase);
    assert.equal(
      readPreparedRuntimeSourcePublication(f.context(), f.grant, () => {}, f.proofs),
      undefined
    );
  }
  f.pending(input);
  assert.throws(() =>
    readPreparedRuntimeSourcePublication(
      f.context(),
      { ...f.grant, contextId: 'TEST-foreign' },
      () => {},
      f.proofs
    )
  );
  const store = new FileManagementCommandStore(f.root),
    saved = store.read(input.commandId)!;
  store.write({ ...saved, fingerprint: 'd'.repeat(64) });
  assert.throws(() => readPreparedRuntimeSourcePublication(f.context(), f.grant, () => {}, f.proofs));
  const { selectionFingerprintKdf: _descriptor, ...weak } = original;
  store.write(weak);
  assert.throws(() => readPreparedRuntimeSourcePublication(f.context(), f.grant, () => {}, f.proofs), { code: 'held' });
  assert.deepEqual(store.read(input.commandId), weak, 'retirement preserves the original receipt and custody');
  assert.equal(f.reads(), 0);
  await owner.close();
});

test('configuration version check uses its exact published predecessor or original prepared snapshot', async (t) => {
  const f = fixture(t, 'opencode'),
    owner = f.open();
  // Fresh OpenCode must use its installed source family; this test exercises retained legacy bytes.
  await assert.rejects(owner.current({ grant: f.grant }), { code: 'held' });
  const header = f.captureFingerprintIdentity();
  const assertHeader = () => header.assertCurrent();
  const bootstrapProofs = new PreparedRuntimeSourceSeeds();
  const seed = await bootstrapProofs.prepare(
    f.profile.management![0]!,
    header.value.fingerprintKdf,
    assertHeader,
    assertHeader
  );
  const seedRevision = seed.selectionDigest(f.grant);
  const initial = await prepareRuntimeSourcePublicationSelection(
    f.context(),
    f.grant,
    { commandId: 'TEST-first-config', expectedRevision: seedRevision },
    f.proofs,
    () => {}
  );
  assert.equal(
    readRuntimeSourceConfigurationVersion(
      f.context(),
      f.grant,
      { commandId: 'TEST-first-config', expectedRevision: seedRevision },
      () => {},
      f.proofs,
      initial
    ),
    undefined
  );
  const candidate = f.candidate('TEST-A');
  const publication = {
    grant: f.grant,
    commandId: 'TEST-A',
    expectedRevision: seedRevision,
    candidate,
  };
  // Retain the original prepared journal under its actual protected seed before resuming it.
  f.pending(publication, 'prepared', {
    selectionDigest: seedRevision,
    selectionFingerprintKdf: seed.fingerprintKdf,
  });
  assert.equal((await owner.current({ grant: f.grant })).revision, seedRevision);
  const published = await owner.publish(publication, () => {});
  const request = { commandId: 'TEST-config', expectedRevision: published.selection!.revision };
  const publishedProofs = new PreparedRuntimeSourceSeeds();
  await prepareRetainedRuntimeSourceSelection(
    f.context(),
    [f.grant],
    {
      sourceId: f.grant.targetId,
      revision: request.expectedRevision,
    },
    publishedProofs,
    () => {}
  );
  assert.deepEqual(
    readRuntimeSourceConfigurationVersion(f.context(), f.grant, request, () => {}, publishedProofs)
      ?.candidate,
    candidate
  );
  const input: PublishRuntimeSource = {
    ...request,
    grant: f.grant,
    candidate: {
      ...candidate,
      openCodePreferences: { defaultModelId: null, modelLimitOverrides: {} },
    },
    intent: 'configuration',
  };
  f.pending(input);
  assert.deepEqual(
    readRuntimeSourceConfigurationVersion(f.context(), f.grant, request, () => {}, publishedProofs),
    input
  );
  f.pending(input, 'verifying');
  assert.equal(
    readRuntimeSourceConfigurationVersion(f.context(), f.grant, request, () => {}, publishedProofs),
    undefined
  );
  assert.throws(() =>
    readRuntimeSourceConfigurationVersion(
      f.context(),
      f.grant,
      { ...request, expectedRevision: seedRevision },
      () => {},
      publishedProofs
    )
  );
  assert.equal(f.reads(), 1);
});

async function runtimeFixture(
  t: TestContext,
  custody: 'main' | 'whole-job' | 'scoped-without-main',
  additionalMember?: (seed: RuntimeMemberProfile) => RuntimeMemberProfile
) {
  const f = fixture(t);
  const scope = {
    teamId: 'TEST-team',
    projectId: 'TEST-project',
    workspaceId: 'TEST-workspace',
    runId: 'TEST-run',
    memberId: 'TEST-human',
    generation: '1',
  };
  const broker = {
    path: 'C:\\TEST\\broker.exe',
    sha256: 'b'.repeat(64),
    arch: 'x64' as const,
    protocol: 1 as const,
    ...(custody === 'scoped-without-main' ? { capability: 'service-scopes-v1' as const } : {}),
  };
  f.profile.management![0]!.windowsBroker = broker;
  const seed = runtimeMemberProfileSchema.parse({
    provider: 'codex',
    protocolRevision: '0.162.0',
    teamId: scope.teamId,
    memberId: 'TEST-lead',
    principalId: 'TEST-agent',
    sessionId: 'TEST-session',
    generation: 1,
    configRevision: 'TEST-runtime-config',
    model: 'TEST-model',
    accountBinding: 'TEST-account',
    cwd: f.root,
    executable: f.profile.management![0]!.executable,
    environment: f.profile.management![0]!.environment,
    windowsBroker: broker,
    nativeOptions: { approvalPolicy: 'never', sandbox: 'read-only' },
    limits: {
      queuedInputs: 1,
      inputBytes: 4096,
      outputBytes: 4096,
      outputEvents: 128,
      pendingInteractions: 1,
      timeoutMs: 1000,
    },
  });
  f.profile.runtime = { members: [seed, ...(additionalMember ? [additionalMember(seed)] : [])] };
  if (custody === 'main') f.profile.processCustody = { kind: 'main-windows-v1' };
  const definition = {
    binding: {
      backendId: f.profile.owner.ownerId,
      teamId: scope.teamId,
      teamName: 'test-source-origin',
    },
    scope,
    members: [{ memberId: seed.memberId, name: 'team-lead', role: 'lead' }],
    grants: [
      { principalId: f.profile.principalId, memberName: 'user', permissions: ['read', 'admin'] },
    ],
  } satisfies HostedTeam['definition'];
  f.profile.teams = [definition];
  f.grant.teamScopes = [
    { teamId: scope.teamId, projectId: scope.projectId, workspaceId: scope.workspaceId },
  ];
  // Use the complete original private profile and its full Team scope, not a hand-trimmed Main surrogate.
  assert.deepEqual(teamHostProfileSchema.parse(f.profile), f.profile);
  const owner = f.open(),
    team = { definition };
  await owner.initialize();
  type Capture = ReturnType<typeof captureRuntimeSource>;
  const identities = new WeakMap<
    Capture,
    (recipe: RuntimeMemberProfile) => PreparedRuntimeProfileIdentity
  >();
  const roster = {
    revision: 'f'.repeat(64),
    savedSettings: { cwd: f.root },
    removedMembers: [],
    members: [{ memberId: seed.memberId, name: 'team-lead', role: 'lead' as const, settings: {} }],
  };
  const context = { deferMcp: true as const, sources: owner };
  const capture = async () => {
    const readMaterial = (sourceReferences?: NonNullable<Capture['recipeSources']>) =>
      captureRuntimeSourceMaterial(f.profile, team, 'TEST-model-preflight', 'TEST-roster', roster, {
        ...context,
        ...(sourceReferences === undefined ? {} : { sourceReferences }),
      });
    const material = structuredClone(readMaterial());
    assert.equal(material.recipes.length, 1);
    const recipe = material.recipes[0]!;
    const references = material.source.recipeSources ?? [];
    const assertCurrent = () => {
      f.assertCurrent();
      assert.deepEqual(readMaterial(references), material);
    };
    const assertPreparingCurrent = () => {
      assertCurrent();
      assert.deepEqual(readMaterial(), material);
    };
    assert.throws(
      () =>
        captureRuntimeSource(
          f.profile,
          team,
          'TEST-model-preflight',
          'TEST-roster',
          roster,
          context
        ),
      { code: 'hold', reason: 'capture-profile-unprepared' }
    );
    const identity = await PreparedRuntimeProfileIdentity.prepare({
      profile: recipe,
      identity: f.captureFingerprintIdentity(),
      assertCurrent,
      assertPreparationCurrent: assertPreparingCurrent,
    });
    const profileIdentity = (selected: RuntimeMemberProfile) => {
      assert.deepEqual(selected, recipe);
      identity.assertCurrent();
      return identity;
    };
    assertPreparingCurrent();
    const captured = captureRuntimeSource(
      f.profile,
      team,
      'TEST-model-preflight',
      'TEST-roster',
      roster,
      { ...context, sourceReferences: references, profileIdentity }
    );
    identities.set(captured, profileIdentity);
    return captured;
  };
  const compile = (capture: Capture) => {
    const profileIdentity = identities.get(capture);
    assert.ok(profileIdentity, 'compile only the actual prepared fixture capture');
    return compileRuntimeCapture(f.profile, team, capture, 'model-preflight', owner, undefined, {
      profileIdentity,
    });
  };
  return { ...f, scope, seed, owner, team, capture, compile };
}

test('launcher source keeper refuses changed run, member and generation before preparation', async (t) => {
  const f = await runtimeFixture(t, 'main'),
    commandId = 'TEST-full-scope-keeper';
  const published = await f.owner.publish(
    {
      grant: f.grant,
      commandId,
      expectedRevision: (await f.owner.current({ grant: f.grant })).revision,
      candidate: f.candidate('TEST-full-scope-source.exe'),
    },
    () => {}
  );
  assert.ok(published.selection);
  const captured = await f.capture(),
    capturedBytes = JSON.stringify(captured),
    selected = captured.recipeSources?.find((row) => row.memberId === f.seed.memberId);
  assert.ok(selected);
  const reference = { sourceId: selected.sourceId, revision: selected.revision };
  const identity = f.captureFingerprintIdentity(),
    originalProfile = structuredClone(f.profile),
    headerPath = join(f.root, '.host-fingerprint-identity.json'),
    indexPath = join(f.root, 'runtime-sources', 'index.json'),
    headerBytes = readFileSync(headerPath, 'utf8'),
    indexBytes = readFileSync(indexPath, 'utf8'),
    commands = new FileManagementCommandStore(f.root),
    receipt = commands.read(commandId),
    nativeReads = f.reads();
  const current = () => {
    f.assertCurrent();
    identity.assertCurrent();
    assert.deepEqual(f.profile, originalProfile);
  };
  let preparations = 0;
  for (const field of ['runId', 'memberId', 'generation'] as const) {
    // Keep the actual profile/source valid so only the captured full-scope guard can refuse.
    const scope = structuredClone(f.scope);
    const keeper = captureRecipeLauncherSourceSelection({
      profile: f.profile,
      sources: f.owner,
      reference,
      scope,
      projectPath: f.root,
      teamId: f.scope.teamId,
      memberId: f.seed.memberId,
      provider: f.seed.provider,
      assertOriginal: current,
      assertQualified: () => assert.fail('changed scope cannot reach profile qualification'),
    });
    keeper.assertCurrent();
    assert.deepEqual(scope, f.scope);
    assert.deepEqual(keeper.selection, {
      kind: 'runtime-source',
      sourceId: f.grant.targetId,
      revision: published.selection.revision,
      role: 'member',
      index: 0,
      memberId: f.seed.memberId,
      scope: f.grant.teamScopes[0],
      projectPath: f.root,
    });
    scope[field] = 'TEST-changed-' + field;
    assert.deepEqual(
      { teamId: scope.teamId, projectId: scope.projectId, workspaceId: scope.workspaceId },
      f.grant.teamScopes[0],
      'the source locator is unchanged'
    );
    current();
    assert.throws(
      () =>
        keeper.prepare(identity, () => {
          preparations++;
          assert.fail('changed ' + field + ' cannot enter preparation');
        }),
      { code: 'held' },
      field
    );
    assert.throws(() => keeper.assertCurrent(), { code: 'held' }, field);
    assert.equal(preparations, 0);
    assert.deepEqual(f.owner.currentForRecipe(f.scope, f.root, f.seed), reference);
  }
  current();
  assert.equal(f.reads(), nativeReads);
  assert.equal(readFileSync(headerPath, 'utf8'), headerBytes);
  assert.equal(readFileSync(indexPath, 'utf8'), indexBytes);
  assert.deepEqual(commands.read(commandId), receipt);
  assert.equal(JSON.stringify(captured), capturedBytes);
});

test('a member launcher moves once to its adopted profile and keeps its source, member and launch', async (t) => {
  const f = await runtimeFixture(t, 'main'),
    commandId = 'TEST-adopted-launcher';
  const published = await f.owner.publish(
    {
      grant: f.grant,
      commandId,
      expectedRevision: (await f.owner.current({ grant: f.grant })).revision,
      candidate: f.candidate('TEST-adopted-launcher.exe'),
    },
    () => {}
  );
  assert.ok(published.selection);
  const captured = await f.capture();
  assert.ok(captured.recipeSources?.some((row) => row.memberId === f.seed.memberId));
  const entry = () => {
    const team = {
      definition: f.team.definition,
      owner: {},
      capture: structuredClone(captured),
      launchId: 'TEST-launch',
    };
    return {
      team,
      profile: structuredClone(f.seed),
      baseProfile: structuredClone(f.seed),
      binding: { principalId: 'TEST-agent' },
      config: { model: f.seed.model },
      selection: undefined,
    } as unknown as MemberEntry;
  };
  // A configured Launch changes only the member profile, config and selection.
  const adopt = (member: MemberEntry) => {
    const profile = { ...structuredClone(f.seed), model: 'TEST-configured-model' };
    Object.assign(member, { profile, config: { model: profile.model }, selection: { revision: 1 } });
    return structuredClone(profile);
  };
  const member = entry(),
    launcher = captureMemberLauncherSourceSelection(f.profile, member, f.owner);
  assert.equal(launcher.selection?.sourceId, f.grant.targetId);
  const expected = adopt(member);
  launcher.adoptEntryProfile!(expected);
  launcher.assertCurrent();
  assert.throws(() => launcher.adoptEntryProfile!(expected), { code: 'held' }, 'only once');
  const refusals: Record<string, (member: MemberEntry, expected: RuntimeMemberProfile) => void> = {
    'another target': (_, expected) => (expected.model = 'TEST-other-model'),
    'another launch': (member) => ((member.team as { launchId: string }).launchId = 'TEST-other'),
    'another provider': (member) =>
      (member.baseProfile = { ...member.baseProfile, provider: 'claude' } as RuntimeMemberProfile),
    'another workspace': (member) => (member.baseProfile = { ...member.baseProfile, cwd: join(f.root, 'TEST-other') }),
    'another binding': (member) => (member.binding = { ...member.binding, memberId: 'TEST-other' }),
    'another capture': (member) => ((member.team as { capture: unknown }).capture = { ...captured, recipeSources: [] }),
    // Not an adoption invariant: only the launcher's own full check refuses it.
    'another run': (member) =>
      ((member.team as { definition: unknown }).definition = {
        ...f.team.definition,
        scope: { ...f.team.definition.scope, runId: 'TEST-other-run' },
      }),
  };
  for (const [name, change] of Object.entries(refusals)) {
    const member = entry(),
      launcher = captureMemberLauncherSourceSelection(f.profile, member, f.owner);
    const expected = adopt(member);
    change(member, expected);
    assert.throws(() => launcher.adoptEntryProfile!(expected), { code: 'held' }, name);
  }
});

test('complete original Team scopes and member references produce private exact origins without changing retained bytes', async (t) => {
  const f = await runtimeFixture(t, 'main'),
    seedCapture = await f.capture();
  assert.equal(
    captureRuntimeSourceProcessOrigin(
      f.profile,
      f.scope,
      f.scope.teamId,
      seedCapture,
      f.seed,
      f.owner
    ),
    undefined,
    'a seed capture does not inherit a later source'
  );
  assert.deepEqual(
    runtimeSourceProcessContextSchema.parse(f.profile).teams[0]!.scope,
    f.grant.teamScopes[0]
  );
  const candidate = f.candidate('TEST-published.exe');
  const first = await f.owner.publish(
    {
      grant: f.grant,
      commandId: 'TEST-origin-A',
      expectedRevision: (await f.owner.current({ grant: f.grant })).revision,
      candidate,
    },
    () => {}
  );
  const captureA = await f.capture(),
    bytesA = JSON.stringify(captureA);
  const profileA = f.compile(captureA).profiles[0]!;
  const profileBytes = JSON.stringify(profileA),
    probeA = await teamModelProbeProfile(profileA, f.captureFingerprintIdentity(), f.assertCurrent);
  const recipeA = f.owner.resolveRecipe(captureA.recipeSources![0]!, f.scope, f.root, f.seed);
  const originA = captureRuntimeSourceProcessOrigin(
    f.profile,
    f.scope,
    f.scope.teamId,
    captureA,
    profileA,
    f.owner
  )!;
  assert.deepEqual(originA, {
    sourceId: f.grant.targetId,
    revision: first.selection!.revision,
    origin: {
      kind: 'runtime',
      scope: f.grant.teamScopes[0],
      projectPath: f.root,
      teamId: f.scope.teamId,
      memberId: f.seed.memberId,
      recipeIdentity: runtimeSourceRecipeIdentity(f.seed),
    },
  });
  assert.deepEqual(runtimeSourceProcessOriginSchema.parse(originA), originA);
  assert.throws(() =>
    runtimeSourceProcessOriginSchema.parse({ ...originA, memberId: f.seed.memberId })
  );
  assert.throws(
    () =>
      runtimeSourceProcessOriginSchema.parse({
        ...originA,
        origin: { ...originA.origin, scope: f.scope },
      }),
    'wire origin remains strict'
  );
  const receiptA = new FileManagementCommandStore(f.root).read('TEST-origin-A');
  const second = await f.owner.publish(
    {
      grant: f.grant,
      commandId: 'TEST-origin-B',
      expectedRevision: first.selection!.revision,
      candidate,
    },
    () => {}
  );
  const captureB = await f.capture();
  const profileB = f.compile(captureB).profiles[0]!;
  const recipeB = f.owner.resolveRecipe(captureB.recipeSources![0]!, f.scope, f.root, f.seed);
  assert.deepEqual(
    recipeB,
    recipeA,
    'two immutable source revisions can have identical private recipe bytes'
  );
  assert.deepEqual(
    await teamModelProbeProfile(recipeB, f.captureFingerprintIdentity(), f.assertCurrent),
    await teamModelProbeProfile(recipeA, f.captureFingerprintIdentity(), f.assertCurrent),
    'equal private recipes retain their original equal model-probe IDs'
  );
  assert.notEqual(
    profileB.configRevision,
    profileA.configRevision,
    'full captures retain their original distinct source lineage'
  );
  assert.deepEqual(f.compile(captureA).profiles[0], profileA);
  const originB = captureRuntimeSourceProcessOrigin(
    f.profile,
    f.scope,
    f.scope.teamId,
    captureB,
    profileB,
    f.owner
  )!;
  assert.equal(originB.revision, second.selection!.revision);
  assert.notEqual(originA.revision, originB.revision);
  assert.deepEqual(
    captureRuntimeSourceProcessOrigin(
      f.profile,
      f.scope,
      f.scope.teamId,
      captureA,
      profileA,
      f.owner
    ),
    originA,
    'A does not adopt the current B origin'
  );
  assert.equal(JSON.stringify(captureA), bytesA);
  assert.equal(JSON.stringify(profileA), profileBytes);
  assert.deepEqual(new FileManagementCommandStore(f.root).read('TEST-origin-A'), receiptA);
  assert.equal('processOrigin' in captureA, false);
  assert.equal('processOrigin' in profileA, false);
  assert.notEqual(probeA.profileId, 'team-probe-' + runtimeDigest(profileA));
  assert.equal(
    probeA.profileId,
    (await teamModelProbeProfile(profileA, f.captureFingerprintIdentity(), f.assertCurrent))
      .profileId
  );
});

test('live member retains its own original source and rejects a capture from another configuration', async (t) => {
  const f = await runtimeFixture(t, 'main', (seed) =>
    runtimeMemberProfileSchema.parse({
      ...seed,
      memberId: 'TEST-live-member',
      principalId: 'TEST-live-agent',
      sessionId: 'TEST-live-session',
      configRevision: 'TEST-live-config',
    })
  );
  const originalProfile = structuredClone(f.profile);
  const candidate = f.candidate('TEST-live-source.exe');
  const first = await f.owner.publish(
    {
      grant: f.grant,
      commandId: 'TEST-live-origin-A',
      expectedRevision: (await f.owner.current({ grant: f.grant })).revision,
      candidate,
    },
    () => {}
  );
  const initialCapture = await f.capture();
  const seed = f.profile.runtime?.members[1];
  assert.ok(seed, 'the live member recipe was captured before source ownership');
  const sourceReference = { sourceId: f.grant.targetId, revision: first.selection!.revision };
  const baseProfile = {
    ...f.owner.resolveRecipe(sourceReference, f.scope, f.root, seed),
    cwd: join(f.root, 'TEST-selected-worktree'),
  };
  const delivery = {
    ...f.team.definition.binding,
    runId: f.scope.runId,
    memberId: seed.memberId,
    generation: f.scope.generation,
  };
  const definition = {
    ...f.team.definition,
    members: [
      ...f.team.definition.members,
      { memberId: seed.memberId, name: 'live-member', role: 'member', delivery },
    ],
    grants: [
      ...f.team.definition.grants,
      {
        principalId: seed.principalId,
        memberName: 'live-member',
        permissions: ['read', 'task.write', 'message.write'],
      },
    ],
  } satisfies HostedTeam['definition'];
  const store = new TeamOwnerStore(f.root, definition.binding.teamName);
  const teamOwner = createFilesystemTeamOwner({
    root: f.root,
    store,
    binding: definition.binding,
    members: definition.members,
    grants: definition.grants,
  });
  const team: HostedTeam = {
    definition,
    owner: teamOwner,
    connection: teamOwner.connect(f.profile.principalId),
    operatorPrincipalId: f.profile.principalId,
    capture: z.json().parse(initialCapture),
    launchId: f.scope.runId,
  };
  const readOriginal = () =>
    teamOwner.withLaunchAuthority(f.profile.principalId, 'read', (_revision, original) =>
      new FileTeamRuntimeBindings(original).profileOriginal(delivery)
    );
  const assertOriginal = () => {
    f.assertCurrent();
    teamOwner.withLaunchAuthority(f.profile.principalId, 'read', () => {});
  };
  assert.deepEqual(
    readOriginal(),
    { selection: undefined, pairs: undefined },
    'the selected fresh member has genuine absent launch history'
  );
  const header = f.captureFingerprintIdentity();
  const observation = createMemberObservation({
    ownerId: f.profile.owner.ownerId,
    team,
    baseProfile,
    readOriginal,
    assertOriginal,
    captureFingerprintIdentity: (descriptor) => {
      header.assertCurrent();
      assert.deepEqual(descriptor, header.value.fingerprintKdf);
      return header;
    },
  });
  const entry = await qualifyMemberObservation({
    observation,
    baseProfile,
    identity: header,
    assertStableOriginal: assertOriginal,
    assertPreparationCurrent: assertOriginal,
    readOriginal,
  });
  const capture = liveRuntimeCaptureSchema.parse({
    schemaVersion: 1,
    commandId: 'TEST-live-capture',
    requestDigest: '1'.repeat(64),
    sourceCaptureDigest: runtimeDigest(initialCapture),
    expectedRevision: '2'.repeat(64),
    launchId: f.scope.runId,
    sourceCwd: f.root,
    savedSettings: { cwd: f.root },
    leadProvider: 'codex',
    member: {
      memberId: seed.memberId,
      name: 'live-member',
      role: 'member',
      settings: { providerId: 'codex' },
    },
    sourceReference,
    templateDigest: runtimeDigest(seed),
    previous: null,
    workspace: baseProfile.cwd,
    mcpRecipeReference: { memberId: seed.memberId, digest: '3'.repeat(64) },
    recipeDigest: runtimeDigest(seed),
    configurationDigest: entry.baseProfileIdentity.digest(baseProfile),
    configurationIdentity: entry.baseProfileIdentity.identity,
    runtimeGeneration: 1,
  });
  entry.liveRosterCapture = capture;
  t.mock.method(teamOwner, 'connect', () =>
    assert.fail('origin capture must not allocate Team connection')
  );
  assert.equal(
    initialCapture.recipeSources!.some((row) => row.memberId === seed.memberId),
    false
  );
  const original = captureMemberProcessOrigin(f.profile, entry, f.owner)!;
  assert.equal(original.revision, first.selection!.revision);
  assert.equal(original.origin.kind, 'runtime');
  if (original.origin.kind === 'runtime') {
    assert.equal(original.origin.memberId, seed.memberId);
    assert.equal(
      original.origin.projectPath,
      f.root,
      'the original source cwd survives the worktree overlay'
    );
  }
  await f.owner.publish(
    {
      grant: f.grant,
      commandId: 'TEST-live-origin-B',
      expectedRevision: first.selection!.revision,
      candidate,
    },
    () => {}
  );
  assert.deepEqual(captureMemberProcessOrigin(f.profile, entry, f.owner), original);
  assert.deepEqual(f.profile, originalProfile);
  entry.liveRosterCapture = { ...entry.liveRosterCapture!, configurationDigest: '4'.repeat(64) };
  assert.throws(() => captureMemberProcessOrigin(f.profile, entry, f.owner), { code: 'held' });
  assert.equal(f.reads(), 2, 'origin reads and rejection perform no new native version checks');
});

for (const custody of ['whole-job', 'main', 'scoped-without-main'] as const)
  test(`source origin preserves original ${custody} admission without manufacturing Main ownership`, async (t) => {
    const f = await runtimeFixture(t, custody),
      candidate = f.candidate('TEST-published.exe');
    await f.owner.publish(
      {
        grant: f.grant,
        commandId: 'TEST-publish',
        expectedRevision: (await f.owner.current({ grant: f.grant })).revision,
        candidate,
      },
      () => {}
    );
    const captured = await f.capture();
    const origin = captureRuntimeSourceProcessOrigin(
      f.profile,
      f.scope,
      f.scope.teamId,
      captured,
      f.seed,
      f.owner
    );
    assert.equal(origin !== undefined, custody === 'main');
    const reference = captured.recipeSources![0]!;
    assert.throws(() =>
      f.owner.processOrigin(reference, { ...f.scope, teamId: 'TEST-foreign' }, f.root, f.seed)
    );
    assert.throws(() =>
      f.owner.processOrigin({ ...reference, revision: '0'.repeat(64) }, f.scope, f.root, f.seed)
    );
    if (custody === 'scoped-without-main')
      assert.throws(
        () =>
          new WindowsCapturedProcess(
            {
              ...f.seed,
              executable: candidate.executable,
            },
            () => true,
            () => {}
          ),
        /Scoped Windows custody requires the original Main owner/
      );
  });
