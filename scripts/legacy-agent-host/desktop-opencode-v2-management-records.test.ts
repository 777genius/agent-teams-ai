import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { link, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { FileHostFingerprintIdentity } from '../../packages/legacy-agent-host/dist/adapters/profile/FileHostFingerprintIdentity.js';
import {
  FileRuntimeSourceIndex,
  readStoredRuntimeSourcePublication,
  runtimeSourcePublicationRecord,
  validateRuntimeSourceHistory,
} from '../../packages/legacy-agent-host/dist/adapters/profile/FileRuntimeSourceIndex.js';
import { FileManagementCommandStore } from '../../packages/legacy-agent-host/dist/adapters/providers/FileManagementCommandStore.js';
import { PreparedOpenCodeConfigurationSource } from '../../packages/legacy-agent-host/dist/adapters/providers/OpenCodeConfigurationSource.js';
import { captureOpenCodeManagementCoordinates } from '../../packages/legacy-agent-host/dist/composition/captureOpenCodeManagementCoordinates.js';
import { deriveProtectedMaterialFingerprint } from '../../packages/legacy-agent-host/dist/management/deriveProtectedMaterialFingerprint.js';
import { teamHostProfileSchema } from '../../packages/legacy-agent-host/dist/composition/TeamHost.js';
import { selectRuntimeSourceSeed } from '../../packages/legacy-agent-host/dist/composition/runtimeSourceGrantAuthority.js';
import { runtimeSourceSeedMaterial } from '../../packages/legacy-agent-host/dist/composition/runtimeSourceProcessOrigin.js';
import { PreparedRuntimeSourceSeeds } from '../../packages/legacy-agent-host/dist/composition/PreparedRuntimeSourceSeed.js';
import {
  emptyRuntimeSourceRevision,
  protectedRuntimeSourceFingerprint,
  protectedRuntimeSourceInputSchema,
  protectedRuntimeSourceRevision,
  runtimeSourceFamilyAddress,
} from '../../packages/legacy-agent-host/dist/composition/runtimeSourceContracts.js';
import {
  ManagementCommandError,
  storedManagementCommandSchema,
} from '../../packages/legacy-agent-host/dist/management/commandRecords.js';
import { managementDigest } from '../../packages/legacy-agent-host/dist/management/identity.js';
import { runtimeDigest } from '../../packages/legacy-agent-host/dist/runtime/identity.js';
import {
  assertDesktopV2ManagementSourceHistory,
  bindDesktopV2ManagementReceipt,
  captureDesktopV2ManagementAuthority,
  desktopV2ManagementStepSelection,
  prepareDesktopV2ManagementSourceProofs,
  readDesktopV2ManagementPublication,
  readDesktopV2ManagementProbePrefix,
} from './desktop-opencode-v2-management-records.ts';
import { OPENCODE_SETTINGS_SCOPE_READY_MS, waitOpenCodeSettingsReady } from './desktop-opencode-settings-readiness.ts';
import { desktopJsLiteral } from './desktop-ui-controls.ts';
import {
  captureDesktopSourceMetadataLineage,
  assertDesktopMetadataLineageReleased,
} from './desktop-opencode-metadata-lineage.ts';
import {
  createDesktopMetadataWitness,
  readDesktopMetadataSourceFile,
} from './desktop-metadata-witness.ts';
import {
  createDesktopLinuxMetadataBirthReader,
  createDesktopMetadataBirthCensus,
} from './desktop-metadata-birth-census.ts';
import type { StoredRuntimeSourceCommand } from '../../packages/legacy-agent-host/dist/management/commandRecords.js';
import type {
  ProtectedRuntimeSourceInput,
  PublishRuntimeSource,
} from '../../packages/legacy-agent-host/dist/composition/runtimeSourceContracts.js';
import './desktop-live-membership-census.test.ts';

async function retainedEvidence() {
  const bytes = await readFile(
    new URL('./fixtures/c226-opencode-v2-management.json', import.meta.url)
  );
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    'f3720ccacff5f36965ed38f018da34e6427eac53249e3da7cafc857b9e202ce2'
  );
  const evidence = JSON.parse(bytes.toString('utf8'));
  assert.equal(evidence.provenance.artifactId, 14132244497);
  assert.equal(
    evidence.provenance.artifactSha256,
    '0bf8c381830ba401266d2702081e2a0a425e27838ead18b5bbedd34b14d94d44'
  );
  assert.equal(evidence.profile.management[0].embedded.platform, 'linux');
  assert.equal(evidence.profile.management[0].embedded.arch, 'x64');
  return evidence;
}

/** Pure archived records or injected in-memory I/O only: no real filesystem/native operation under this tuple. */
function withTuple<T>(platform: 'linux' | 'darwin', arch: 'x64' | 'arm64', work: () => T): T {
  const original = {
    platform: Object.getOwnPropertyDescriptor(process, 'platform')!,
    arch: Object.getOwnPropertyDescriptor(process, 'arch')!,
  };
  assert.ok(original.platform && original.arch);
  try {
    Object.defineProperties(process, {
      platform: { ...original.platform, value: platform },
      arch: { ...original.arch, value: arch },
    });
    return work();
  } finally {
    Object.defineProperties(process, original);
  }
}

function decodeRetained(evidence: Awaited<ReturnType<typeof retainedEvidence>>) {
  const profile = teamHostProfileSchema.parse(evidence.profile);
  const commands = evidence.commandFiles.map(
    (file: { name: string; envelope: Record<string, unknown> }) => {
      const { digest, ...body } = file.envelope;
      assert.equal(digest, managementDigest(body));
      const row = storedManagementCommandSchema.parse(body);
      assert.equal(file.name, managementDigest(row.commandId) + '.json');
      return row;
    }
  ) as ReturnType<typeof storedManagementCommandSchema.parse>[];
  const publication = commands.find(
    (row): row is StoredRuntimeSourceCommand => row.kind === 'runtime.source'
  )!;
  const command = commands.find((row) => row.kind === 'credential.set')!;
  assert.ok(publication && command);
  const authority = captureDesktopV2ManagementAuthority(
    evidence.root,
    profile,
    evidence.descriptor
  );
  return { evidence, profile, commands, publication, command, authority };
}

async function retained(assertions: (fixture: ReturnType<typeof decodeRetained>) => void) {
  const evidence = await retainedEvidence();
  const original = structuredClone(evidence);
  withTuple('linux', 'x64', () => assertions(decodeRetained(evidence)));
  assert.deepEqual(evidence, original, 'all retained checks preserve the immutable archive');
}

test('Settings effects after project selection, including the global default, bind the selected workspace', () => {
  const root = '/TEST/root';
  const workspace = join(root, 'workspace');
  assert.deepEqual(desktopV2ManagementStepSelection(root, 'reject-key'), { projectPath: null, defaultModelId: null });
  assert.deepEqual(desktopV2ManagementStepSelection(root, 'connect-key'), { projectPath: null, defaultModelId: null });
  assert.deepEqual(desktopV2ManagementStepSelection(root, 'global-default'), { projectPath: workspace, defaultModelId: null });
  assert.deepEqual(desktopV2ManagementStepSelection(root, 'project-default'),
    { projectPath: workspace, defaultModelId: 'test-local/TEST-model' });
  assert.deepEqual(desktopV2ManagementStepSelection(root, 'project-test'),
    { projectPath: workspace, defaultModelId: 'test-local/TEST-project-model' });
});

test('retained c226 records remain inspectable without authorizing markerless material', () =>
  retained(({ evidence, profile, commands, publication, command, authority }) => {
    // Preserve the immutable archive's recorded joins, without minting current authority for it.
    const input = readStoredRuntimeSourcePublication(publication);
    assert.deepEqual(input, JSON.parse(publication.publicationJson!));
    assert.equal(input.commandId, publication.commandId);
    assert.equal(input.grant.targetId, publication.sourceId);
    assert.deepEqual(
      readStoredRuntimeSourcePublication(publication, {
        revision: publication.revision,
        previousRevision: input.expectedRevision,
        commandId: input.commandId,
        grant: input.grant,
        candidate: input.candidate,
        ...(input.intent ? { intent: input.intent } : {}),
      }),
      input
    );
    assert.throws(() => assert.equal(command.profileId, profile.management![0]!.profileId));
    assert.equal(publication.selectionFingerprintKdf, undefined);
    assert.equal(command.selectionFingerprintKdf, undefined);
    assert.equal(command.profileId, 'runtime-source:' + publication.revision);
    assert.equal(command.configRevision, command.profileId);
    assert.equal(
      publication.sourceId,
      '5d2039fc7d18b20e4ae45268eddb08d91114a10e25fd8f3ad4eda588553c581c'
    );
    assert.equal(
      publication.revision,
      'b8f6d61925db80b67831f090b33414555515ab550bd85fa958ccd0c3a3d46c80'
    );
    assert.equal(command.kind, 'credential.set');
    assert.ok(
      basename(evidence.probe.dataRoot).startsWith('agent-teams-v2-probe-c66864101ac6d673-')
    );
    assert.throws(
      () => bindDesktopV2ManagementReceipt(authority, commands, command, 'reject-key'),
      (error: unknown) => error instanceof ManagementCommandError && error.code === 'held'
    );
  }));

test('retired c226 receipts cannot be revived by revision, scope or owner substitutions', () =>
  retained(({ commands, command, authority }) => {
    for (const field of ['profileId', 'configRevision'] as const)
      assert.throws(() =>
        bindDesktopV2ManagementReceipt(
          authority,
          commands,
          { ...command, [field]: 'runtime-source:' + 'f'.repeat(64) },
          'reject-key'
        )
      );
    assert.throws(() =>
      bindDesktopV2ManagementReceipt(authority, commands, command, 'project-default')
    );
    for (const mutate of [
      (next: typeof authority) => {
        next.profile.owner.ownerId = 'TEST-foreign-owner';
      },
      (next: typeof authority) => {
        next.profile.management![0]!.executable.sha256 = 'f'.repeat(64);
      },
      (next: typeof authority) => {
        const seed = next.profile.management![0]!;
        if (seed.provider !== 'opencode') throw new Error('Expected V2 seed');
        Object.defineProperty(seed, 'protocolRevision', { value: 'TEST-foreign-version' });
      },
    ]) {
      const changed = structuredClone(authority);
      mutate(changed);
      assert.throws(() => bindDesktopV2ManagementReceipt(changed, commands, command, 'reject-key'));
    }
  }));

test('retired c226 publications cannot be revived by internally rehashed replacements', () =>
  retained(({ publication, authority }) => {
    for (const mutate of [
      (input: PublishRuntimeSource) => {
        input.grant.ownerId = 'TEST-foreign-owner';
      },
      (input: PublishRuntimeSource) => {
        input.grant.contextId = 'TEST-foreign-context';
      },
      (input: PublishRuntimeSource) => {
        input.candidate.executable.sha256 = 'f'.repeat(64);
      },
    ]) {
      const input = JSON.parse(publication.publicationJson!);
      mutate(input);
      const changed = {
        ...publication,
        fingerprint: runtimeDigest(input),
        publicationJson: JSON.stringify(input),
        selectionDigest: runtimeDigest({
          grant: input.grant,
          seed: authority.profile.management![0],
        }),
        revision: runtimeDigest({
          previousRevision: input.expectedRevision,
          commandId: input.commandId,
          grant: input.grant,
          candidate: input.candidate,
          intent: input.intent,
        }),
      };
      assert.throws(() => readDesktopV2ManagementPublication(authority, changed));
    }
  }));

test('retired c226 source history cannot authorize markerless material', () =>
  retained(({ publication, authority, commands, command }) => {
    const input = readStoredRuntimeSourcePublication(publication);
    const body = {
      schemaVersion: 1,
      records: [
        {
          previousRevision: input.expectedRevision,
          commandId: input.commandId,
          grant: input.grant,
          candidate: input.candidate,
          intent: input.intent,
          revision: publication.revision,
        },
      ],
      current: [
        {
          sourceId: publication.sourceId,
          revision: publication.revision,
          commandId: publication.commandId,
        },
      ],
    };
    const index = { ...body, digest: runtimeDigest(body) };
    const readOriginal = (commandId: string) => commands.find((row) => row.commandId === commandId);
    validateRuntimeSourceHistory({ ...body, schemaVersion: 1 }, { read: readOriginal });
    assert.throws(
      () => assertDesktopV2ManagementSourceHistory(authority, commands, index),
      (error: unknown) => error instanceof ManagementCommandError && error.code === 'held'
    );
    assert.throws(() => assertDesktopV2ManagementSourceHistory(authority, [command], index));
    assert.throws(() =>
      assertDesktopV2ManagementSourceHistory(authority, [...commands, publication], index)
    );
    assert.throws(() =>
      assertDesktopV2ManagementSourceHistory(
        authority,
        commands.map((row) => (row.kind === 'runtime.source' ? { ...row, phase: 'held' } : row)),
        index
      )
    );
    const rewritten = structuredClone(body);
    rewritten.current[0]!.revision = 'f'.repeat(64);
    assert.throws(() =>
      assertDesktopV2ManagementSourceHistory(authority, commands, {
        ...rewritten,
        digest: runtimeDigest(rewritten),
      })
    );
    assert.throws(() =>
      assertDesktopV2ManagementSourceHistory(authority, commands, {
        ...index,
        digest: 'f'.repeat(64),
      })
    );
    validateRuntimeSourceHistory({ ...body, schemaVersion: 1 }, { read: readOriginal });
  }));

test('protected V2 Settings publication and native probe namespace require the existing physical identity and exact original rows', async (t) => {
  const archived = await retainedEvidence();
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-v2-protected-settings-')));
  try {
    // Rebase only this constructed TEST fixture to real local paths; the archived receipt stays immutable.
    const rebase = <T>(value: T): T =>
      JSON.parse(
        JSON.stringify(value, (_key, entry) =>
          typeof entry === 'string' &&
          (entry === archived.root || entry.startsWith(archived.root + '/'))
            ? join(root, ...entry.slice(archived.root.length).split('/').filter(Boolean))
            : entry
        )
      );
    const profile = rebase(archived.profile);
    // The archive's Bun and engine paths are outside its Desktop root. For
    // this new TEST-only proof use real local coordinates, never the archived
    // runner's executable spelling (especially on Windows).
    const executablePath = join(root, process.platform === 'win32' ? 'TEST-bun.exe' : 'TEST-bun');
    const executableBytes = Buffer.from('TEST inert proof executable; never executed');
    await writeFile(executablePath, executableBytes, { mode: 0o700 });
    const executable = {
      path: executablePath,
      sha256: createHash('sha256').update(executableBytes).digest('hex'),
    };
    const engine = join(root, 'TEST-engine');
    await mkdir(engine, { mode: 0o700 });
    profile.management[0].executable = executable;
    profile.management[0].embedded.directory = engine;
    profile.management[0].embedded.platform = process.platform;
    profile.management[0].embedded.arch = process.arch;
    const parsedProfile = teamHostProfileSchema.parse(profile);
    const authority = captureDesktopV2ManagementAuthority(
      root,
      parsedProfile,
      rebase(archived.descriptor)
    );
    const grant = authority.grants.find((row) => row.projectPath === null)!;
    const seed = selectRuntimeSourceSeed(parsedProfile, grant);
    const storageRoot = parsedProfile.owner.storageRoot;
    await mkdir(storageRoot, { recursive: true, mode: 0o700 });
    const owner = new FileHostFingerprintIdentity(
      storageRoot,
      { ownerId: parsedProfile.owner.ownerId, profileId: parsedProfile.owner.profileId },
      () => {}
    );
    const identity = owner.createInitial(() => {});
    const store = new FileManagementCommandStore(storageRoot);
    const proof = await deriveProtectedMaterialFingerprint(
      {
        domain: 'agent-teams/runtime-source-seed/v2',
        seed: runtimeSourceSeedMaterial(seed),
      },
      { ...identity.value.fingerprintKdf },
      identity.assertCurrent
    );
    const selectionDigest = runtimeDigest({
      domain: 'agent-teams/runtime-source-selection/v2',
      grant,
      seed: proof,
    });
    const archivedCommand = archived.commandFiles.find(
      (row: { envelope: { kind: string } }) => row.envelope.kind === 'runtime.source'
    )!.envelope;
    const input: PublishRuntimeSource = rebase(JSON.parse(archivedCommand.publicationJson));
    input.grant = grant;
    input.expectedRevision = selectionDigest;
    input.candidate.executable = { ...executable };
    const revision = runtimeDigest({
      previousRevision: input.expectedRevision,
      commandId: input.commandId,
      grant,
      candidate: input.candidate,
      intent: input.intent,
    });
    const command = storedManagementCommandSchema.parse({
      schemaVersion: 1,
      kind: 'runtime.source',
      phase: 'published',
      resourceHeld: false,
      commandId: input.commandId,
      profileId: grant.profileId,
      configRevision: grant.configRevision,
      providerId: grant.runtimeId,
      sourceId: grant.targetId,
      resourceId: grant.targetId,
      revision,
      expectedRevision: input.expectedRevision,
      fingerprint: runtimeDigest(input),
      selectionDigest,
      selectionFingerprintKdf: proof.fingerprintKdf,
      publicationJson: JSON.stringify(input),
    });
    if (command.kind !== 'runtime.source') throw new Error('Expected original publication');
    store.write(command);
    const headerPath = join(storageRoot, '.host-fingerprint-identity.json');
    const recordPath = join(
      storageRoot,
      'management-commands',
      managementDigest(command.commandId) + '.json'
    );
    const before = await Promise.all([readFile(headerPath), readFile(recordPath)]);
    assert.throws(() => readDesktopV2ManagementPublication(authority, command));
    const proofs = await prepareDesktopV2ManagementSourceProofs(authority, [command]);
    const selected = readDesktopV2ManagementPublication(authority, command, false, proofs);
    assert.equal(selected.evidence.revision, revision);
    assert.deepEqual(selected.profile.executable, seed.executable);
    assert.deepEqual(selected.profile.environment, seed.environment);
    assert.equal(selected.profile.accountBinding, seed.accountBinding);
    assert.deepEqual(await Promise.all([readFile(headerPath), readFile(recordPath)]), before);
    await assert.rejects(
      prepareDesktopV2ManagementSourceProofs(authority, [
        { ...command, selectionFingerprintKdf: { version: 1, salt: 'f'.repeat(32) } },
      ])
    );
    await assert.rejects(
      prepareDesktopV2ManagementSourceProofs(authority, [
        { ...command, selectionDigest: 'f'.repeat(64) },
      ])
    );
    const changed = structuredClone(authority);
    changed.profile.management![0]!.executable.sha256 = 'f'.repeat(64);
    await assert.rejects(prepareDesktopV2ManagementSourceProofs(changed, [command]));
    for (const name of ['HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME'])
      await mkdir(selected.profile.environment[name]!, { recursive: true, mode: 0o700 });
    const coordinates = captureOpenCodeManagementCoordinates(selected.profile);
    const targetProof = await deriveProtectedMaterialFingerprint(
      {
        domain: 'agent-teams/management-target/v2',
        profile: selected.profile,
        directories: coordinates.directories,
      },
      { ...identity.value.fingerprintKdf },
      identity.assertCurrent
    );
    const probe = storedManagementCommandSchema.parse({
      schemaVersion: 1,
      kind: 'model.probe',
      phase: 'completed',
      ok: true,
      expiresAt: Date.now() + 1000,
      resourceHeld: false,
      commandId: 'TEST-protected-settings-probe',
      profileId: selected.profile.profileId,
      configRevision: selected.profile.configRevision,
      providerId: 'test-local',
      modelId: 'test-local/TEST-model',
      fingerprint: 'a'.repeat(64),
      selectionDigest: targetProof.fingerprint,
      selectionFingerprintKdf: targetProof.fingerprintKdf,
      resourceId: coordinates.resourceId,
    });
    store.write(probe);
    const bound = bindDesktopV2ManagementReceipt(
      authority, [command, probe], probe, 'reject-key', proofs
    );
    assert.equal(bound.evidence.commandId, command.commandId);
    assert.equal(bound.evidence.sourceId, command.sourceId);
    assert.equal(bound.evidence.revision, revision);
    assert.equal(bound.profile.profileId, probe.profileId);
    assert.deepEqual(bound.profile, selected.profile);
    assert.deepEqual(bound.profile.executable, seed.executable);
    assert.deepEqual(bound.profile.environment, seed.environment);
    assert.equal(bound.profile.accountBinding, seed.accountBinding);
    for (const field of ['profileId', 'configRevision'] as const)
      assert.throws(() => bindDesktopV2ManagementReceipt(
        authority, [command, probe], { ...probe, [field]: 'runtime-source:' + 'f'.repeat(64) },
        'reject-key', proofs
      ));
    assert.throws(() => bindDesktopV2ManagementReceipt(
      authority, [command, probe], probe, 'project-default', proofs
    ));
    for (const mutate of [
      (next: typeof authority) => { next.profile.owner.ownerId = 'TEST-foreign-owner'; },
      (next: typeof authority) => { next.profile.management![0]!.executable.sha256 = 'f'.repeat(64); },
      (next: typeof authority) => {
        Object.defineProperty(next.profile.management![0]!, 'protocolRevision', {
          value: 'TEST-foreign-version',
        });
      },
    ]) {
      const changed = structuredClone(authority);
      mutate(changed);
      assert.throws(() => bindDesktopV2ManagementReceipt(
        changed, [command, probe], probe, 'reject-key', proofs
      ));
    }
    for (const mutate of [
      (next: PublishRuntimeSource) => { next.grant.ownerId = 'TEST-foreign-owner'; },
      (next: PublishRuntimeSource) => { next.grant.contextId = 'TEST-foreign-context'; },
      (next: PublishRuntimeSource) => { next.candidate.executable.sha256 = 'f'.repeat(64); },
    ]) {
      const changed = structuredClone(input);
      mutate(changed);
      assert.throws(() => readDesktopV2ManagementPublication(authority, {
        ...command,
        fingerprint: runtimeDigest(changed),
        publicationJson: JSON.stringify(changed),
        revision: runtimeDigest({
          previousRevision: changed.expectedRevision,
          commandId: changed.commandId,
          grant: changed.grant,
          candidate: changed.candidate,
          intent: changed.intent,
        }),
      }, false, proofs));
    }
    assert.deepEqual(bindDesktopV2ManagementReceipt(
      authority, [command, probe], probe, 'reject-key', proofs
    ), bound);
    const prefix = await readDesktopV2ManagementProbePrefix(
      authority,
      probe,
      selected.profile,
      probe.commandId
    );
    assert.equal(
      prefix,
      'agent-teams-v2-probe-' +
        managementDigest({
          kind: 'opencode-model-probe-v2',
          selectionDigest: targetProof.fingerprint,
          commandId: probe.commandId,
        }).slice(0, 16) +
        '-'
    );
    await assert.rejects(
      readDesktopV2ManagementProbePrefix(
        authority,
        { ...probe, selectionDigest: 'b'.repeat(64) },
        selected.profile,
        probe.commandId
      )
    );
    await assert.rejects(
      readDesktopV2ManagementProbePrefix(authority, probe, selected.profile, 'TEST-foreign-command')
    );
    const replacement = structuredClone(selected.profile);
    replacement.executable.sha256 = 'f'.repeat(64);
    await assert.rejects(
      readDesktopV2ManagementProbePrefix(authority, probe, replacement, probe.commandId)
    );
    assert.deepEqual(await Promise.all([readFile(headerPath), readFile(recordPath)]), before);

    // Two real publications share one seed proof but retain separate original receipts.
    const nextInput = structuredClone(input);
    nextInput.commandId = 'TEST-second-protected-publication';
    nextInput.expectedRevision = revision;
    const nextRecord = {
      previousRevision: revision,
      commandId: nextInput.commandId,
      grant,
      candidate: nextInput.candidate,
      intent: nextInput.intent,
    };
    const nextRevision = runtimeDigest(nextRecord);
    const nextCommand = storedManagementCommandSchema.parse({
      ...command,
      commandId: nextInput.commandId,
      revision: nextRevision,
      expectedRevision: revision,
      fingerprint: runtimeDigest(nextInput),
      publicationJson: JSON.stringify(nextInput),
    });
    if (nextCommand.kind !== 'runtime.source') throw new Error('Expected chained publication');
    store.write(nextCommand);
    const index = new FileRuntimeSourceIndex(storageRoot, () => {});
    index.publish(
      {
        revision,
        previousRevision: input.expectedRevision,
        commandId: input.commandId,
        grant,
        candidate: input.candidate,
        intent: input.intent,
      },
      selectionDigest
    );
    index.publish({ revision: nextRevision, ...nextRecord }, selectionDigest);
    assert.deepEqual(
      index.read().records.map((row) => row.revision),
      [revision, nextRevision]
    );
    const nextPath = join(
      storageRoot,
      'management-commands',
      managementDigest(nextCommand.commandId) + '.json'
    );
    const indexPath = join(storageRoot, 'runtime-sources', 'index.json');
    const paths = [headerPath, recordPath, nextPath, indexPath];
    const originals = await Promise.all(paths.map((path) => readFile(path)));
    const rawIndex = JSON.parse(originals[3]!.toString('utf8'));
    const commands = [command, nextCommand];

    for (const loss of ['deleted', 'replaced'] as const) {
      await t.test(
        loss + ' later receipt retires the shared seed proof for earlier/history reads',
        async () => {
          const captured = await prepareDesktopV2ManagementSourceProofs(authority, commands);
          assert.equal(
            readDesktopV2ManagementPublication(authority, nextCommand, false, captured).evidence
              .revision,
            nextRevision
          );
          assert.equal(
            assertDesktopV2ManagementSourceHistory(authority, commands, rawIndex, false, captured)
              .length,
            2
          );
          // These counterexamples start from an accepted protected history, not a retired archive.
          for (const changed of [
            [probe], [...commands, command],
            commands.map((row) => ({ ...row, phase: 'held' as const })),
          ])
            assert.throws(() => assertDesktopV2ManagementSourceHistory(
              authority, changed, rawIndex, false, captured
            ));
          const { digest: _digest, ...body } = structuredClone(rawIndex);
          body.current[0].revision = 'f'.repeat(64);
          assert.throws(() => assertDesktopV2ManagementSourceHistory(
            authority, commands, { ...body, digest: runtimeDigest(body) }, false, captured
          ));
          assert.throws(() => assertDesktopV2ManagementSourceHistory(
            authority, commands, { ...rawIndex, digest: 'f'.repeat(64) }, false, captured
          ));
          assert.equal(
            assertDesktopV2ManagementSourceHistory(authority, commands, rawIndex, false, captured).length,
            2,
            'caller-history refusals do not retire the actual protected originals'
          );
          assert.deepEqual(await Promise.all(paths.map((path) => readFile(path))), originals);
          const observe = () =>
            loss === 'deleted'
              ? readDesktopV2ManagementPublication(authority, command, false, captured)
              : assertDesktopV2ManagementSourceHistory(
                  authority,
                  commands,
                  rawIndex,
                  false,
                  captured
                );
          if (loss === 'deleted') await rm(nextPath);
          else store.write({ ...nextCommand, fingerprint: 'f'.repeat(64) });
          try {
            assert.throws(
              observe,
              'the later physical receipt remains part of the earlier seed lifetime'
            );
          } finally {
            await writeFile(nextPath, originals[2]!, { mode: 0o600 });
          }
          assert.throws(observe, 'restoring identical bytes cannot revive a lost original proof');
          assert.deepEqual(await Promise.all(paths.map((path) => readFile(path))), originals);
          const fresh = await prepareDesktopV2ManagementSourceProofs(authority, commands);
          assert.equal(
            readDesktopV2ManagementPublication(authority, command, false, fresh).evidence.revision,
            revision
          );
          assert.equal(
            assertDesktopV2ManagementSourceHistory(authority, commands, rawIndex, false, fresh)
              .length,
            2
          );
          assert.deepEqual(await Promise.all(paths.map((path) => readFile(path))), originals);
        }
      );
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('sourceIdentity Settings observations retain real candidates and the complete schema 2 receipt chain', async (t) => {
  const archived = await retainedEvidence();
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-v2-source-identity-settings-')));
  try {
    const rebase = <T>(value: T): T =>
      JSON.parse(
        JSON.stringify(value, (_key, entry) =>
          typeof entry === 'string' &&
          (entry === archived.root || entry.startsWith(archived.root + '/'))
            ? join(root, ...entry.slice(archived.root.length).split('/').filter(Boolean))
            : entry
        )
      );
    const profile = rebase(archived.profile);
    const executablePath = join(root, process.platform === 'win32' ? 'TEST-bun.exe' : 'TEST-bun');
    const executableBytes = Buffer.from('TEST source identity proof executable; never executed');
    await writeFile(executablePath, executableBytes, { mode: 0o700 });
    const executable = {
      path: executablePath,
      sha256: createHash('sha256').update(executableBytes).digest('hex'),
    };
    const engine = join(root, 'TEST-engine');
    await mkdir(engine, { mode: 0o700 });
    profile.management[0].executable = executable;
    profile.management[0].embedded.directory = engine;
    profile.management[0].embedded.platform = process.platform;
    profile.management[0].embedded.arch = process.arch;
    const parsedProfile = teamHostProfileSchema.parse(profile);
    const descriptor = rebase(archived.descriptor);
    const authority = captureDesktopV2ManagementAuthority(root, parsedProfile, descriptor);
    const grant = authority.protectedGrants.find((row) => row.projectPath === null)!;
    const legacyGrant = authority.grants.find((row) => row.projectPath === null)!;
    assert.deepEqual(grant, {
      ...legacyGrant,
      targetId: runtimeSourceFamilyAddress({
        version: 1,
        kind: 'desktop',
        owner: {
          ownerId: parsedProfile.owner.ownerId,
          profileId: parsedProfile.owner.profileId,
          storageRoot: parsedProfile.owner.storageRoot,
        },
        slot: { runtimeId: 'opencode', contextId: 'local', projectPath: null },
      }).sourceId,
      sourceAuthority: { version: 1, kind: 'desktop' },
    });
    assert.notEqual(grant.targetId, legacyGrant.targetId);
    const seed = selectRuntimeSourceSeed(parsedProfile, grant);
    const storageRoot = parsedProfile.owner.storageRoot;
    await mkdir(storageRoot, { recursive: true, mode: 0o700 });
    const identity = new FileHostFingerprintIdentity(
      storageRoot,
      { ownerId: parsedProfile.owner.ownerId, profileId: parsedProfile.owner.profileId },
      () => {}
    ).createInitial(() => {});
    const store = new FileManagementCommandStore(storageRoot);
    const index = new FileRuntimeSourceIndex(storageRoot, () => {});
    const issuerSeeds = new PreparedRuntimeSourceSeeds();
    const issuerSeed = await issuerSeeds.prepare(
      seed,
      { ...identity.value.fingerprintKdf },
      identity.assertCurrent,
      identity.assertCurrent
    );
    const archivedCommand = archived.commandFiles.find(
      (row: { envelope: { kind: string } }) => row.envelope.kind === 'runtime.source'
    )!.envelope;
    const originalInput: PublishRuntimeSource = rebase(JSON.parse(archivedCommand.publicationJson));
    const configurationDirectory = join(seed.environment.HOME!, '.config', 'opencode');
    await mkdir(configurationDirectory, { recursive: true, mode: 0o700 });
    const configurationPath = join(configurationDirectory, 'opencode.json');
    const configurationBytes = JSON.stringify({ instructions: ['TEST original configuration'] });
    await writeFile(configurationPath, configurationBytes, { mode: 0o600 });
    const configuration = await PreparedOpenCodeConfigurationSource.fresh(
      seed,
      { ...identity.value.fingerprintKdf },
      () => {
        identity.assertCurrent();
        return true;
      },
      identity.assertCurrent,
      'global'
    );
    const candidate = {
      ...originalInput.candidate,
      executable: { ...executable },
      openCodeConfiguration: configuration.reference,
    };
    const publish = async (
      commandId: string,
      material: typeof candidate,
      expectedRevision: string,
      predecessor: ProtectedRuntimeSourceInput['predecessor'],
      sourceIndex = index
    ) => {
      const proof = await issuerSeed.prepareCandidate(
        grant,
        material,
        identity.assertCurrent,
        identity.assertCurrent
      );
      const sourceIdentity = issuerSeed.candidateIdentity(proof, grant, material);
      const input = protectedRuntimeSourceInputSchema.parse({
        commandId,
        grant,
        candidate: material,
        expectedRevision,
        intent: 'configuration',
        sourceIdentity,
        predecessor,
      });
      const command = storedManagementCommandSchema.parse({
        schemaVersion: 1,
        kind: 'runtime.source',
        phase: 'published',
        resourceHeld: false,
        commandId,
        profileId: grant.profileId,
        configRevision: grant.configRevision,
        providerId: grant.runtimeId,
        sourceId: grant.targetId,
        resourceId: grant.targetId,
        revision: protectedRuntimeSourceRevision(input),
        expectedRevision,
        fingerprint: protectedRuntimeSourceFingerprint(input),
        selectionDigest: sourceIdentity.selectionDigest,
        selectionFingerprintKdf: sourceIdentity.fingerprintKdf,
        sourceIdentity,
        publicationJson: JSON.stringify(input),
      });
      if (command.kind !== 'runtime.source')
        throw new Error('Expected source identity publication');
      store.write(command);
      sourceIndex.publish(runtimeSourcePublicationRecord(input), sourceIdentity.selectionDigest);
      return { command, input };
    };
    const first = await publish(
      'TEST-settings-source-identity-first',
      candidate,
      emptyRuntimeSourceRevision(grant.targetId),
      { kind: 'seed' }
    );
    const nextCandidate = structuredClone(candidate);
    assert.ok(nextCandidate.openCodePreferences);
    nextCandidate.openCodePreferences.defaultModelId = 'test-local/TEST-model';
    const second = await publish(
      'TEST-settings-source-identity-second',
      nextCandidate,
      first.command.revision,
      {
        kind: 'protected',
        sourceId: first.command.sourceId,
        revision: first.command.revision,
        commandId: first.command.commandId,
      }
    );
    assert.notEqual(
      first.input.sourceIdentity.candidateFingerprint,
      second.input.sourceIdentity.candidateFingerprint
    );
    assert.equal(index.read().schemaVersion, 2);
    const commands = [first.command, second.command];
    const paths = [
      join(storageRoot, '.host-fingerprint-identity.json'),
      ...commands.map((command) =>
        join(storageRoot, 'management-commands', managementDigest(command.commandId) + '.json')
      ),
      join(storageRoot, 'runtime-sources', 'index.json'),
    ];
    const originals = await Promise.all(paths.map((path) => readFile(path)));
    const rawIndex = JSON.parse(originals[3]!.toString('utf8'));
    const captured = await prepareDesktopV2ManagementSourceProofs(authority, commands);
    assert.equal(Object.isFrozen(captured), true);
    for (const command of commands)
      assert.equal(
        readDesktopV2ManagementPublication(authority, command, false, captured).evidence.revision,
        command.revision
      );
    assert.equal(
      assertDesktopV2ManagementSourceHistory(authority, commands, rawIndex, false, captured).length,
      2
    );
    assert.throws(() => readDesktopV2ManagementPublication(authority, first.command));
    assert.throws(
      () =>
        readDesktopV2ManagementPublication(authority, first.command, false, {
          ...captured,
          candidate: () => undefined,
        }),
      'Seeds alone cannot supply a sourceIdentity candidate'
    );
    assert.throws(
      () =>
        readDesktopV2ManagementPublication(authority, first.command, false, {
          ...captured,
          candidate: () => captured.candidate(second.command),
        }),
      'another real candidate cannot authorize the first row'
    );
    const originalCandidate = captured.candidate(first.command)!;
    const copiedCandidate = Object.create(
      Object.getPrototypeOf(originalCandidate),
      Object.getOwnPropertyDescriptors(originalCandidate)
    );
    assert.throws(
      () =>
        readDesktopV2ManagementPublication(authority, first.command, false, {
          ...captured,
          candidate: () => copiedCandidate,
        }),
      'copied nominal fields confer no candidate authority'
    );
    assert.throws(() =>
      readDesktopV2ManagementPublication(
        authority,
        { ...first.command, fingerprint: 'f'.repeat(64) },
        false,
        captured
      )
    );
    const foreignAuthority = structuredClone(authority);
    foreignAuthority.protectedGrants[0]!.sourceAuthority.kind = 'host-profile';
    assert.throws(() =>
      readDesktopV2ManagementPublication(foreignAuthority, first.command, false, captured)
    );
    for (const mutate of [
      (body: typeof rawIndex) => {
        body.schemaVersion = 1;
      },
      (body: typeof rawIndex) => {
        body.records[0].sourceIdentity = undefined;
      },
      (body: typeof rawIndex) => {
        delete body.records[0].sourceIdentity;
      },
      (body: typeof rawIndex) => {
        body.records[1].predecessor.commandId = 'TEST-foreign-predecessor';
      },
    ]) {
      const { digest: _digest, ...body } = structuredClone(rawIndex);
      mutate(body);
      assert.throws(() =>
        assertDesktopV2ManagementSourceHistory(
          authority,
          commands,
          { ...body, digest: runtimeDigest(body) },
          false,
          captured
        )
      );
    }
    assert.equal(
      readDesktopV2ManagementPublication(authority, first.command, false, captured).evidence
        .revision,
      first.command.revision,
      'caller mismatch does not retire intact original material'
    );
    assert.deepEqual(await Promise.all(paths.map((path) => readFile(path))), originals);

    await t.test(
      'live protected configuration uses its real nominal and archived reads survive changed files',
      async () => {
        assert.equal(captured.configuration(first.command), undefined);
        assert.throws(() =>
          readDesktopV2ManagementPublication(authority, first.command, true, captured)
        );
        const live = await prepareDesktopV2ManagementSourceProofs(
          authority,
          commands,
          () => {},
          true
        );
        assert.equal(
          assertDesktopV2ManagementSourceHistory(authority, commands, rawIndex, true, live).length,
          2
        );
        const nominal = live.configuration(first.command)!;
        assert.ok(nominal instanceof PreparedOpenCodeConfigurationSource);
        const copied = Object.create(
          Object.getPrototypeOf(nominal),
          Object.getOwnPropertyDescriptors(nominal)
        );
        assert.throws(() =>
          readDesktopV2ManagementPublication(authority, first.command, true, {
            ...live,
            configuration: () => copied,
          })
        );
        assert.deepEqual(await Promise.all(paths.map((path) => readFile(path))), originals);
        assert.equal(await readFile(configurationPath, 'utf8'), configurationBytes);
        try {
          await writeFile(
            configurationPath,
            JSON.stringify({ instructions: ['TEST changed configuration'] })
          );
          assert.equal(
            readDesktopV2ManagementPublication(authority, first.command, false, live).evidence
              .revision,
            first.command.revision
          );
          assert.throws(() =>
            readDesktopV2ManagementPublication(authority, first.command, true, live)
          );
          await assert.rejects(
            prepareDesktopV2ManagementSourceProofs(authority, commands, () => {}, true)
          );
          const archivedOnly = await prepareDesktopV2ManagementSourceProofs(authority, commands);
          assert.equal(
            assertDesktopV2ManagementSourceHistory(
              authority,
              commands,
              rawIndex,
              false,
              archivedOnly
            ).length,
            2
          );
        } finally {
          await writeFile(configurationPath, configurationBytes, { mode: 0o600 });
        }
        assert.throws(
          () => readDesktopV2ManagementPublication(authority, first.command, true, live),
          'restored bytes cannot revive an observed-lost configuration nominal'
        );
        const fresh = await prepareDesktopV2ManagementSourceProofs(
          authority,
          commands,
          () => {},
          true
        );
        assert.equal(
          assertDesktopV2ManagementSourceHistory(authority, commands, rawIndex, true, fresh).length,
          2
        );
        assert.deepEqual(await Promise.all(paths.map((path) => readFile(path))), originals);
      }
    );

    await t.test(
      'a protected publication cannot substitute a different configuration descriptor or fingerprint',
      async () => {
        for (const field of ['fingerprintKdf', 'fingerprint'] as const) {
          const material = structuredClone(candidate);
          if (field === 'fingerprintKdf')
            material.openCodeConfiguration.fingerprintKdf.salt = 'f'.repeat(32);
          else material.openCodeConfiguration.fingerprint = 'f'.repeat(64);
          const changed = await publish(
            'TEST-configuration-mismatch-' + field,
            material,
            second.command.revision,
            {
              kind: 'protected',
              sourceId: second.command.sourceId,
              revision: second.command.revision,
              commandId: second.command.commandId,
            },
            new FileRuntimeSourceIndex(storageRoot, () => {})
          );
          try {
            const observation = await prepareDesktopV2ManagementSourceProofs(authority, [
              changed.command,
            ]);
            if (field === 'fingerprintKdf')
              assert.throws(() =>
                readDesktopV2ManagementPublication(authority, changed.command, false, observation)
              );
            await assert.rejects(
              prepareDesktopV2ManagementSourceProofs(authority, [changed.command], () => {}, true)
            );
          } finally {
            await rm(
              join(
                storageRoot,
                'management-commands',
                managementDigest(changed.command.commandId) + '.json'
              )
            );
            await writeFile(paths[3]!, originals[3]!, { mode: 0o600 });
          }
        }
        assert.deepEqual(await Promise.all(paths.map((path) => readFile(path))), originals);
      }
    );

    for (const loss of ['deleted', 'replaced', 'foreign-header'] as const) {
      await t.test(
        loss + ' original retires the entire protected observation without rewriting records',
        async () => {
          const observation = await prepareDesktopV2ManagementSourceProofs(
            authority,
            commands,
            () => {},
            true
          );
          const changedPath = loss === 'foreign-header' ? paths[0]! : paths[2]!;
          const originalBytes = loss === 'foreign-header' ? originals[0]! : originals[2]!;
          if (loss === 'deleted') await rm(changedPath);
          else if (loss === 'replaced')
            store.write({ ...second.command, phase: 'held', resourceHeld: true });
          else {
            const foreignRoot = join(root, 'TEST-foreign-hoststore');
            await mkdir(foreignRoot, { mode: 0o700 });
            new FileHostFingerprintIdentity(
              foreignRoot,
              { ownerId: parsedProfile.owner.ownerId, profileId: parsedProfile.owner.profileId },
              () => {}
            ).createInitial(() => {});
            await writeFile(
              changedPath,
              await readFile(join(foreignRoot, '.host-fingerprint-identity.json')),
              { mode: 0o600 }
            );
          }
          const observe = () =>
            loss === 'replaced'
              ? assertDesktopV2ManagementSourceHistory(
                  authority,
                  commands,
                  rawIndex,
                  true,
                  observation
                )
              : readDesktopV2ManagementPublication(authority, first.command, true, observation);
          try {
            assert.throws(observe);
          } finally {
            await writeFile(changedPath, originalBytes, { mode: 0o600 });
          }
          assert.throws(
            observe,
            'restoring bytes cannot revive an observed-lost candidate or seed'
          );
          assert.deepEqual(await Promise.all(paths.map((path) => readFile(path))), originals);
          const fresh = await prepareDesktopV2ManagementSourceProofs(authority, commands);
          assert.equal(
            assertDesktopV2ManagementSourceHistory(authority, commands, rawIndex, false, fresh)
              .length,
            2
          );
          assert.deepEqual(await Promise.all(paths.map((path) => readFile(path))), originals);
        }
      );
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('original Host rejects old other-project cwd and accepts only its separate exact private-account seed', () =>
  retained(({ authority, evidence, profile }) => {
    const foreignCwd = authority.grants.find(
      (row) => row.projectPath === join(evidence.root, 'workspace-other')
    )!;
    assert.throws(() => selectRuntimeSourceSeed(profile, foreignCwd));
    const other = {
      ...structuredClone(profile.management![0]!),
      profileId: 'TEST-v2-settings-management-other',
      cwd: join(evidence.root, 'workspace-other'),
    };
    profile.management!.push(other);
    const descriptor = structuredClone(evidence.descriptor);
    descriptor.management[2].profileId = other.profileId;
    const corrected = captureDesktopV2ManagementAuthority(
      evidence.root,
      profile,
      descriptor
    );
    assert.deepEqual(
      corrected.grants.map((grant) => selectRuntimeSourceSeed(profile, grant).profileId),
      [profile.management![0]!.profileId, profile.management![0]!.profileId, other.profileId]
    );
    assert.deepEqual(other.environment, profile.management![0]!.environment);
    assert.deepEqual(other.executable, profile.management![0]!.executable);
    assert.equal(other.accountBinding, profile.management![0]!.accountBinding);
  }));

test('archived V2 tuple isolation restores the real runner and preserves foreign-platform refusal', async () => {
  const evidence = await retainedEvidence();
  const original = () => ({
    platform: Object.getOwnPropertyDescriptor(process, 'platform'),
    arch: Object.getOwnPropertyDescriptor(process, 'arch'),
  });
  const before = original();
  const refused = () => {
    const result = teamHostProfileSchema.safeParse(evidence.profile);
    assert.equal(result.success, false);
    if (result.success) assert.fail('Foreign archived tuple must remain inadmissible');
    assert.ok(
      result.error.issues.some(
        (issue) =>
          issue.message === 'OpenCode V2 delivery must match the native platform' &&
          JSON.stringify(issue.path) === JSON.stringify(['management', 0, 'embedded'])
      )
    );
  };
  if (process.platform !== 'linux' || process.arch !== 'x64') refused();
  withTuple('darwin', 'arm64', refused);
  withTuple('linux', 'arm64', refused);
  assert.deepEqual(original(), before);
  const failure = new Error('TEST pure archived assertion failure');
  assert.throws(
    () =>
      withTuple('linux', 'x64', () => {
        assert.equal(teamHostProfileSchema.safeParse(evidence.profile).success, true);
        throw failure;
      }),
    (error) => error === failure
  );
  assert.deepEqual(
    original(),
    before,
    'failed assertions also restore exact original property descriptors'
  );
});

test('original V2 default intent joins its selected saving row within the same receipt deadline', async () => {
  const source = await readFile(
    new URL('./desktop-opencode-v2-management-ui.ts', import.meta.url),
    'utf8'
  );
  const start = '  const originalStep = async (',
    end = '  const dialog = \'[role="dialog"]\';';
  assert.equal(source.split(start).length, 2);
  assert.equal(source.split(end).length, 2);
  let block = source.slice(source.indexOf(start), source.indexOf(end));
  for (const [before, after] of [
    ['(step: DesktopV2ManagementStep, selector: string, label: string)', '(step, selector, label)'],
    ['let receipt: Awaited<ReturnType<typeof commands>>[number] | undefined;', 'let receipt;'],
    ['new Promise<void>', 'new Promise'],
  ] as const) {
    assert.equal(
      block.split(before).length,
      2,
      'only the original TypeScript annotation is erased'
    );
    block = block.replace(before, after);
  }
  type State = {
    now: number;
    commands: number;
    clicks: number;
    scrolls: number;
    reads: number;
    pauses: number;
    finishes: number;
    begins: number;
    bindings: number;
    native: number;
    guards: number;
    busy: boolean;
    selected: boolean;
    rowCount: number;
    buttonCount: number;
    width: number;
    revoked: boolean;
  };
  const setup = (
    step: string,
    settings: {
      initial?: Partial<State>;
      onRead?: (state: State) => void;
      onPause?: (state: State) => void;
      onCommands?: (state: State) => void;
    } = {}
  ) => {
    const state: State = {
      now: 0,
      commands: 0,
      clicks: 0,
      scrolls: 0,
      reads: 0,
      pauses: 0,
      finishes: 0,
      begins: 0,
      bindings: 0,
      native: 0,
      guards: 0,
      busy: true,
      selected: true,
      rowCount: 1,
      buttonCount: 1,
      width: 10,
      revoked: false,
      ...settings.initial,
    };
    const modelA = 'test-local/TEST-model',
      modelB = 'test-local/TEST-project-model';
    const defaultIntent = step === 'global-default' || step === 'project-default';
    const expectedModel = step === 'global-default' ? modelA : modelB;
    const expectedRow =
      '[role="dialog"] [data-testid=' +
      JSON.stringify('runtime-provider-model-row-' + expectedModel) +
      ']';
    const receipt = {
      commandId: 'TEST-original-command',
      kind: 'model.probe',
      phase: 'completed',
      resourceHeld: false,
      providerId: 'test-local',
      ok: true,
      modelId: expectedModel,
      profileId: 'runtime-source:' + 'a'.repeat(64),
    };
    const publication = {
      commandId: 'TEST-original-source',
      kind: 'runtime.source',
      phase: 'published',
      resourceHeld: false,
      revision: 'a'.repeat(64),
    };
    const effects: Record<string, unknown>[] = [],
      authority = {},
      evidence = { original: true };
    const revoked = new Error('TEST original owner revoked');
    const button = {
      disabled: true,
      getBoundingClientRect: () => ({ width: state.width, height: 10 }),
      getAttribute: (name: string) => {
        assert.equal(name, 'aria-pressed');
        return String(state.selected);
      },
      querySelector: (selector: string) => {
        assert.equal(selector, ':scope > svg.animate-spin');
        return state.busy ? {} : null;
      },
    };
    const row = {
      querySelectorAll: (selector: string) => {
        assert.equal(selector, 'button[aria-pressed]');
        return Array.from({ length: state.buttonCount }, () => button);
      },
    };
    const run: (step: string, selector: string, label: string) => Promise<void> = runInNewContext(
      '(function () {\n' + block + '\nreturn originalStep; })()',
      {
        assert,
        desktopJsLiteral,
        desktopV2ProviderId: 'test-local',
        modelA,
        modelB,
        dialog: '[role="dialog"]',
        authority,
        effects,
        Date: { now: () => state.now },
        commands: async () => {
          state.commands++;
          settings.onCommands?.(state);
          return state.commands === 1 ? [] : [receipt, publication];
        },
        sourceProofsFor: async (rows: unknown[]) => {
          assert.equal(rows.length, 1);
          assert.equal(rows[0], publication);
        },
        bindDesktopV2ManagementReceipt: (
          owner: unknown,
          rows: unknown[],
          command: unknown,
          intent: string
        ) => {
          assert.equal(owner, authority);
          assert.equal(rows[0], receipt);
          assert.equal(command, receipt);
          assert.equal(intent, step);
          state.bindings++;
          return { evidence };
        },
        options: {
          assertOwnedRenderer: () => {
            state.guards++;
            if (state.revoked) throw revoked;
          },
          observeNative: async () => {
            state.native++;
          },
        },
        model: {
          begin: (intent: string) => {
            assert.equal(intent, step);
            state.begins++;
          },
          finish: (intent: string) => {
            assert.equal(intent, step);
            if (defaultIntent)
              assert.equal(
                state.busy,
                false,
                'terminal probe must not finish the still-saving default intent'
              );
            state.finishes++;
          },
        },
        ui: {
          scrollTo: async () => {
            state.scrolls++;
          },
          click: async () => {
            state.clicks++;
          },
        },
        cdp: {
          evaluate: async (expression: string) => {
            state.reads++;
            const result = runInNewContext(expression, {
              document: {
                querySelectorAll: (selector: string) => {
                  assert.equal(
                    selector,
                    expectedRow,
                    'read only the exact original model and dialog'
                  );
                  return Array.from({ length: state.rowCount }, () => row);
                },
              },
            });
            settings.onRead?.(state);
            return result;
          },
        },
        setTimeout: (complete: () => void, delay: number) => {
          assert.equal(delay, 100);
          state.pauses++;
          state.now += delay;
          if (settings.onPause) settings.onPause(state);
          else state.busy = false;
          complete();
        },
      }
    );
    return {
      state,
      receipt,
      effects,
      evidence,
      revoked,
      run: () => run(step, 'TEST original selector', 'TEST original label'),
    };
  };
  for (const step of ['global-default', 'project-default']) {
    const f = setup(step);
    await f.run();
    assert.deepEqual(
      {
        clicks: f.state.clicks,
        scrolls: f.state.scrolls,
        reads: f.state.reads,
        pauses: f.state.pauses,
        begins: f.state.begins,
        finishes: f.state.finishes,
        bindings: f.state.bindings,
        native: f.state.native,
        commands: f.state.commands,
      },
      {
        clicks: 1,
        scrolls: 1,
        reads: 2,
        pauses: 1,
        begins: 1,
        finishes: 1,
        bindings: 1,
        native: 2,
        commands: 4,
      }
    );
    assert.equal(f.state.now, 100);
    assert.equal(f.state.busy, false);
    assert.equal(f.effects.length, 1);
    assert.equal(f.effects[0]!.commandId, f.receipt.commandId);
    assert.equal(f.effects[0]!.source, f.evidence);
  }
  for (const initial of [
    { rowCount: 0 },
    { rowCount: 2 },
    { buttonCount: 0 },
    { buttonCount: 2 },
    { selected: false },
    { width: 0 },
    { busy: true },
  ]) {
    const f = setup('global-default', {
      initial: { busy: false, ...initial },
      onPause: (state) => {
        state.now = 250_000;
      },
    });
    await assert.rejects(f.run(), /original V2 Settings command settled before its deadline/u);
    assert.equal(f.state.clicks, 1);
    assert.equal(f.state.reads, 1);
    assert.equal(f.state.pauses, 1);
    assert.equal(f.state.finishes, 0);
    assert.equal(f.state.bindings, 0);
    assert.equal(f.effects.length, 0);
  }
  for (const now of [250_000, 250_001]) {
    const f = setup('project-default', {
      initial: { busy: false },
      onRead: (state) => {
        state.now = now;
      },
    });
    await assert.rejects(f.run(), /original default intent completes before its deadline/u);
    assert.equal(f.state.reads, 1);
    assert.equal(f.state.pauses, 0);
    assert.equal(f.state.finishes, 0);
    assert.equal(f.effects.length, 0);
  }
  const revoked = setup('global-default', {
    initial: { busy: false },
    onRead: (state) => {
      state.revoked = true;
    },
  });
  await assert.rejects(revoked.run(), (error) => error === revoked.revoked);
  assert.equal(revoked.state.clicks, 1);
  assert.equal(revoked.state.reads, 1);
  assert.equal(revoked.state.finishes, 0);
  assert.equal(revoked.effects.length, 0);
  for (const step of ['global-default', 'project-default']) {
    const beforeRead = setup(step, {
      initial: { busy: false },
      onCommands: (state) => {
        if (state.commands === 2) state.revoked = true;
      },
    });
    await assert.rejects(beforeRead.run(), (error) => error === beforeRead.revoked);
    assert.equal(
      beforeRead.state.commands,
      2,
      'owner is revoked by the original awaited receipt read'
    );
    assert.equal(beforeRead.state.clicks, 1);
    assert.equal(
      beforeRead.state.reads,
      0,
      'no DOM evaluation after the receipt read revokes its owner'
    );
    assert.equal(beforeRead.state.finishes, 0);
    assert.equal(beforeRead.state.bindings, 0);
    assert.equal(beforeRead.effects.length, 0);
  }
  const ordinary = setup('project-test');
  await ordinary.run();
  assert.equal(ordinary.state.clicks, 1);
  assert.equal(ordinary.state.reads, 0);
  assert.equal(ordinary.state.pauses, 0);
  assert.equal(ordinary.state.finishes, 1);
  assert.equal(ordinary.effects.length, 1);
});

test('metadata read failures cannot acquire or retire an original native lifecycle', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-metadata-observation-')));
  try {
    const host = { pid: 10, parentPid: 1, groupId: 10, birth: 'TEST-host', command: '/TEST/node' };
    const child = {
      pid: 11,
      parentPid: 10,
      groupId: 11,
      birth: 'TEST-child',
      command: '/TEST/bun',
    };
    const ready = {
      hostPid: host.pid,
      profileHash: 'a'.repeat(64),
      mode: 'directory',
      providerHash: null,
      pid: child.pid,
      startIdentityHash: 'b'.repeat(64),
      stage: 'ready',
    };
    const preReadyFailure = {
      hostPid: host.pid,
      profileHash: 'c'.repeat(64),
      mode: 'directory',
      providerHash: null,
      stage: 'read-failed',
      readStage: 'native-client',
      reason: 'unknown',
      elapsedMs: 0,
      deadlineExpired: false,
      aborted: null,
    };
    const liveFailure = {
      ...preReadyFailure,
      profileHash: ready.profileHash,
      mode: 'provider',
      providerHash: 'd'.repeat(64),
      readStage: 'directory',
      reason: 'transport_failure',
      elapsedMs: 3_600_000,
      deadlineExpired: true,
      aborted: true,
    };
    const captured = { host, children: [child] };
    const directory = join(root, 'userData/logs');
    await mkdir(directory, { recursive: true });
    const write = (rows: readonly unknown[]) =>
      writeFile(
        join(directory, 'app-errors.ndjson'),
        rows
          .map((row) =>
            JSON.stringify({
              namespace: 'Host:OpenCodeMetadata',
              message: 'OpenCode metadata stage ' + JSON.stringify(row),
            })
          )
          .join('\n') + '\n'
      );
    await write([ready]);
    const options = { root, host, profileHashes: [ready.profileHash], executable: child.command };
    const original = captureDesktopSourceMetadataLineage({ ...options, observed: [child] });
    await write([preReadyFailure, ready, liveFailure]);
    assert.deepEqual(
      captureDesktopSourceMetadataLineage({ ...options, observed: [child], original }),
      original,
      'closed read failures neither create another profile/partition nor retire the already-ready original child'
    );
    assert.throws(
      () => captureDesktopSourceMetadataLineage({ ...options, observed: [], original }),
      /original ready is physically present/
    );
    const partition = original.partitions[0];
    assert.ok(partition);
    const owned = { ...captured, metadataLineage: partition };
    assert.throws(() => assertDesktopMetadataLineageReleased(root, owned, []), /confirmed close/);
    await write([preReadyFailure]);
    assert.throws(
      () => captureDesktopSourceMetadataLineage({ ...options, observed: [] }),
      /finite original metadata lifecycle observations/,
      'a pre-ready failure cannot synthesize custody'
    );
    await write([ready, liveFailure, { ...ready, stage: 'cleanup-unknown' }]);
    assert.throws(() => assertDesktopMetadataLineageReleased(root, owned, []), /unknown cleanup/);
    const released = { ...ready, stage: 'released' };
    await write([
      preReadyFailure,
      ready,
      liveFailure,
      released,
      { ...liveFailure, aborted: false },
    ]);
    const closed = assertDesktopMetadataLineageReleased(root, owned, []);
    assert.deepEqual(closed.events, [ready, released]);
    assert.deepEqual(closed.births, [child]);
    assert.throws(
      () => assertDesktopMetadataLineageReleased(root, owned, [{ pid: child.pid }]),
      /metadata PID/
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('metadata observation separation still refuses malformed diagnostics and unknown lifecycle rows', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-metadata-closed-shape-')));
  try {
    const host = { pid: 10, parentPid: 1, groupId: 10, birth: 'TEST-host', command: '/TEST/node' };
    const child = {
      pid: 11,
      parentPid: 10,
      groupId: 11,
      birth: 'TEST-child',
      command: '/TEST/bun',
    };
    const ready = {
      hostPid: host.pid,
      profileHash: 'a'.repeat(64),
      mode: 'directory',
      providerHash: null,
      pid: child.pid,
      startIdentityHash: 'b'.repeat(64),
      stage: 'ready',
    };
    const failure = {
      hostPid: host.pid,
      profileHash: ready.profileHash,
      mode: 'directory',
      providerHash: null,
      stage: 'read-failed',
      readStage: 'native-client',
      reason: 'held',
      elapsedMs: 1,
      deadlineExpired: false,
      aborted: null,
    };
    const directory = join(root, 'userData/logs');
    await mkdir(directory, { recursive: true });
    for (const invalid of [
      { ...failure, extra: 'TEST-private' },
      { ...failure, pid: child.pid },
      { ...failure, startIdentityHash: ready.startIdentityHash },
      { ...failure, aborted: undefined },
      { ...failure, readStage: 'unknown-stage' },
      { ...failure, reason: 'TEST-private-reason' },
      { ...failure, profileHash: 'TEST-invalid' },
      { ...failure, mode: 'provider' },
      { ...failure, providerHash: 'd'.repeat(64) },
      { ...failure, elapsedMs: -1 },
      { ...failure, elapsedMs: 3_600_001 },
      { ...failure, elapsedMs: 0.5 },
      { ...failure, elapsedMs: null },
      { ...failure, deadlineExpired: 1 },
      { ...failure, aborted: 1 },
      { ...failure, stage: 'unknown' },
      { ...failure, stage: 'released' },
      { ...ready, extra: true },
      { ...ready, startIdentityHash: undefined },
      { ...ready, pid: 1 },
    ]) {
      await writeFile(
        join(directory, 'app-errors.ndjson'),
        [ready, invalid]
          .map((row) =>
            JSON.stringify({
              namespace: 'Host:OpenCodeMetadata',
              message: 'OpenCode metadata stage ' + JSON.stringify(row),
            })
          )
          .join('\n') + '\n'
      );
      assert.throws(() =>
        captureDesktopSourceMetadataLineage({
          root,
          host,
          profileHashes: [ready.profileHash],
          observed: [child],
          executable: child.command,
        })
      );
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// Constructed finite observations reproduce the original 806 Create-time handoff, not native acceptance.
async function withEarlyMetadata(
  work: (fixture: {
    root: string;
    host: { pid: number; parentPid: number; groupId: number; birth: string; command: string };
    child: { pid: number; parentPid: number; groupId: number; birth: string; command: string };
    ready: {
      hostPid: number;
      profileHash: string;
      mode: 'provider';
      providerHash: string;
      pid: number;
      startIdentityHash: string;
      stage: 'ready';
    };
    write(events: readonly unknown[]): Promise<unknown>;
  }) => Promise<void>
) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-early-metadata-')));
  try {
    const host = {
      pid: 10,
      parentPid: 1,
      groupId: 10,
      birth: 'linux-starttime:100',
      command: '/TEST/node',
    };
    const child = {
      pid: 11,
      parentPid: 10,
      groupId: 11,
      birth: 'linux-starttime:110',
      command: '/TEST/bun',
    };
    const ready = {
      hostPid: host.pid,
      profileHash: 'a'.repeat(64),
      mode: 'provider' as const,
      providerHash: 'c'.repeat(64),
      pid: child.pid,
      startIdentityHash: createHash('sha256').update('11:110').digest('hex'),
      stage: 'ready' as const,
    };
    const directory = join(root, 'userData/logs');
    await mkdir(directory, { recursive: true });
    const write = (events: readonly unknown[]) =>
      writeFile(
        join(directory, 'app-errors.ndjson'),
        events
          .map((event) =>
            JSON.stringify({
              namespace: 'Host:OpenCodeMetadata',
              message: 'OpenCode metadata stage ' + JSON.stringify(event),
            })
          )
          .join('\n') + '\n'
      );
    await work({ root, host, child, ready, write });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('early live metadata witness survives release before the first membership census', async () => {
  await withEarlyMetadata(async ({ root, host, child, ready, write }) => {
    const options = {
      root,
      host,
      profileHashes: ['d'.repeat(64), ready.profileHash],
      executable: child.command,
    };
    let observed = [child];
    const witness = createDesktopMetadataWitness(() => ({ ...options, observed }));
    await write([ready]);
    witness.observe();
    assert.deepEqual(witness.read()!.partitions[0]!.births, [child]);
    await write([ready, { ...ready, stage: 'released' }]);
    observed = [];
    witness.observe();
    assert.throws(
      () => captureDesktopSourceMetadataLineage({ ...options, observed }),
      /a retired profile needs its previously retained physical lineage/,
      'the original missing-witness refusal is unchanged'
    );
    const current = captureDesktopSourceMetadataLineage({ ...options, observed, witness });
    assert.deepEqual(current.live, []);
    assert.deepEqual(current.partitions[0]!.births, [child]);
    assert.deepEqual(
      current.events.map((row) => row.stage),
      ['ready', 'released']
    );
  });
});

test('a metadata release after the sampled live census cannot replace its original event snapshot', async () => {
  await withEarlyMetadata(async ({ root, host, child, ready, write }) => {
    const options = { root, host, profileHashes: [ready.profileHash], executable: child.command };
    // The reader already observed these ready bytes and this live kernel birth before release.
    const witness = createDesktopMetadataWitness(() => ({
      ...options,
      observed: [child],
      events: [ready],
    }));
    await write([ready, { ...ready, stage: 'released' }]);
    witness.observe();
    assert.deepEqual(witness.read()!.events, [ready]);
    const released = captureDesktopSourceMetadataLineage({ ...options, observed: [], witness });
    assert.deepEqual(released.partitions[0]!.births, [child]);
    assert.deepEqual(released.live, []);
    await write([
      { ...ready, startIdentityHash: 'e'.repeat(64) },
      { ...ready, stage: 'released' },
    ]);
    assert.throws(
      () => captureDesktopSourceMetadataLineage({ ...options, observed: [], witness }),
      /immutable whole-log prefix/
    );
  });
});

test('early metadata pending observations never supply readiness or erase a retained prefix', async () => {
  await withEarlyMetadata(async ({ root, host, child, ready, write }) => {
    const options = { root, host, profileHashes: [ready.profileHash], executable: child.command };
    let pending = true;
    const witness = createDesktopMetadataWitness(() =>
      pending ? undefined : { ...options, observed: [child] }
    );
    await write([]);
    witness.observe();
    assert.equal(witness.read(), undefined);
    assert.throws(
      () => captureDesktopSourceMetadataLineage({ ...options, observed: [], witness }),
      /finite original metadata lifecycle observations/
    );
    await write([ready]);
    pending = false;
    witness.observe();
    pending = true;
    let refusal: unknown;
    assert.throws(() => {
      try {
        witness.observe();
      } catch (error) {
        refusal = error;
        throw error;
      }
    }, /cannot disappear/);
    pending = false;
    assert.throws(
      () => witness.observe(),
      (error) => error === refusal
    );
    assert.throws(
      () => witness.read(),
      (error) => error === refusal
    );
  });
});

test('an unobserved retired metadata birth remains sticky debt even after a later live observation', async () => {
  await withEarlyMetadata(async ({ root, host, child, ready, write }) => {
    const options = { root, host, profileHashes: [ready.profileHash], executable: child.command };
    let observed: (typeof child)[] = [];
    const witness = createDesktopMetadataWitness(() => ({ ...options, observed }));
    await write([ready, { ...ready, stage: 'released' }]);
    let refusal: unknown;
    assert.throws(() => {
      try {
        witness.observe();
      } catch (error) {
        refusal = error;
        throw error;
      }
    }, /retired profile/);
    await write([ready]);
    observed = [child];
    assert.throws(
      () => witness.observe(),
      (error) => error === refusal
    );
    assert.throws(
      () => captureDesktopSourceMetadataLineage({ ...options, observed, witness }),
      (error) => error === refusal
    );
  });
});

test('polled source selection may accept a profile born and closed between censuses only by its journal', async () => {
  await withEarlyMetadata(async ({ root, host, child, ready, write }) => {
    const options = { root, host, profileHashes: [ready.profileHash], executable: child.command };
    await write([ready, { ...ready, stage: 'released' }]);
    assert.throws(() => captureDesktopSourceMetadataLineage({ ...options, observed: [] }), /retired profile/);
    const accepted = captureDesktopSourceMetadataLineage({ ...options, observed: [], allowUnobservedRetirement: true });
    assert.deepEqual(accepted.live, []);
    assert.deepEqual(accepted.partitions[0]?.births, []);
    assert.throws(
      () => captureDesktopSourceMetadataLineage({ ...options, observed: [child], allowUnobservedRetirement: true }),
      /unobserved retired metadata PID is absent/
    );
  });
});

test('a same-profile successor missed between early fences remains sticky missing-birth debt', async () => {
  await withEarlyMetadata(async ({ root, host, child, ready, write }) => {
    const options = { root, host, profileHashes: [ready.profileHash], executable: child.command };
    const successor = { ...child, pid: 12, groupId: 12, birth: 'linux-starttime:120' };
    const nextReady = {
      ...ready,
      pid: successor.pid,
      startIdentityHash: createHash('sha256').update('12:120').digest('hex'),
    };
    const later = { ...child, pid: 13, groupId: 13, birth: 'linux-starttime:130' };
    const laterReady = {
      ...ready,
      pid: later.pid,
      startIdentityHash: createHash('sha256').update('13:130').digest('hex'),
    };
    for (const route of ['observe', 'retain'] as const) {
      let observed = [child];
      const witness = createDesktopMetadataWitness(() => ({ ...options, observed }));
      await write([ready]);
      witness.observe();
      const retained = witness.read()!;
      const missed = [
        ready,
        { ...ready, stage: 'released' },
        nextReady,
        { ...nextReady, stage: 'released' },
      ];
      await write(missed);
      observed = [];
      let refusal: unknown;
      assert.throws(() => {
        try {
          if (route === 'observe') witness.observe();
          else
            witness.retain(captureDesktopSourceMetadataLineage({ ...options, observed, witness }));
        } catch (error) {
          refusal = error;
          throw error;
        }
      }, /every ready metadata process needs its original retained physical birth/);
      await write([...missed, laterReady]);
      observed = [later];
      assert.throws(
        () => witness.observe(),
        (error) => error === refusal
      );
      assert.throws(
        () => witness.read(),
        (error) => error === refusal
      );
      assert.throws(
        () => witness.retain(retained),
        (error) => error === refusal
      );
    }
  });
});

test('early metadata witness binds the ready hash to the actual Linux kernel birth', async () => {
  await withEarlyMetadata(async ({ root, host, child, ready, write }) => {
    const options = { root, host, profileHashes: [ready.profileHash], executable: child.command };
    for (const changed of [
      { ...child, birth: 'TEST-ps-only-birth' },
      { ...child, birth: 'linux-starttime:111' },
      { ...child, parentPid: 99 },
      { ...child, groupId: 99 },
      { ...child, command: '/TEST/other-bun' },
    ]) {
      await write([ready]);
      const witness = createDesktopMetadataWitness(() => ({ ...options, observed: [changed] }));
      assert.throws(() => witness.observe());
      assert.throws(() => witness.read());
    }
    await write([{ ...ready, startIdentityHash: 'f'.repeat(64) }]);
    const wrongReady = createDesktopMetadataWitness(() => ({ ...options, observed: [child] }));
    assert.throws(() => wrongReady.observe(), /exact native birth/);
  });
});

test('early metadata refuses changed source, prefix, PID reuse, unknown cleanup and live retired children', async () => {
  await withEarlyMetadata(async ({ root, host, child, ready, write }) => {
    const options = { root, host, profileHashes: [ready.profileHash], executable: child.command };
    for (const [events, observed] of [
      [[{ ...ready, startIdentityHash: 'e'.repeat(64) }], [child]],
      [[{ ...ready, profileHash: 'f'.repeat(64) }], [child]],
      [[ready, { ...ready, stage: 'cleanup-unknown' }], []],
      [[ready, { ...ready, stage: 'released' }], [child]],
      [
        [ready, { ...ready, stage: 'released' }, { ...ready, startIdentityHash: 'e'.repeat(64) }],
        [child],
      ],
    ] as const) {
      let current: readonly (typeof child)[] = [child];
      await write([ready]);
      const witness = createDesktopMetadataWitness(() => ({ ...options, observed: current }));
      witness.observe();
      await write(events);
      current = observed;
      assert.throws(() => witness.observe());
      assert.throws(() => witness.read());
    }
    let current = [child];
    await write([ready]);
    const witness = createDesktopMetadataWitness(() => ({ ...options, observed: current }));
    witness.observe();
    current = [{ ...child, birth: 'linux-starttime:999' }];
    assert.throws(() => witness.observe(), /birth is unchanged/);
  });
});

test('a full original census can extend the early witness without losing either physical birth', async () => {
  await withEarlyMetadata(async ({ root, host, child, ready, write }) => {
    const options = { root, host, profileHashes: [ready.profileHash], executable: child.command };
    const successor = { ...child, pid: 12, groupId: 12, birth: 'linux-starttime:120' };
    const nextReady = {
      ...ready,
      pid: successor.pid,
      mode: 'directory',
      providerHash: null,
      startIdentityHash: createHash('sha256').update('12:120').digest('hex'),
    };
    let observed = [child];
    const witness = createDesktopMetadataWitness(() => ({ ...options, observed }));
    await write([ready]);
    witness.observe();
    const prefix = [ready, { ...ready, stage: 'released' }, nextReady];
    await write(prefix);
    observed = [successor];
    const original = captureDesktopSourceMetadataLineage({ ...options, observed, witness });
    witness.retain(original);
    original.partitions[0]!.births[0]!.birth = 'TEST-mutated-return-value';
    await write([...prefix, { ...nextReady, stage: 'released' }]);
    observed = [];
    witness.observe();
    const closed = captureDesktopSourceMetadataLineage({
      ...options,
      observed,
      witness,
      released: true,
    });
    assert.deepEqual(closed.partitions[0]!.births, [child, successor]);
    const copied = witness.read()!;
    copied.host.birth = 'TEST-mutated-copy';
    assert.equal(witness.read()!.host.birth, host.birth);
    assert.throws(
      () => witness.retain({ ...closed, host: { ...host, birth: 'linux-starttime:999' } }),
      /original early metadata Host/
    );
    assert.throws(() => witness.read(), /original early metadata Host/);
  });
});

test('full-census retention cannot bypass early kernel-birth qualification', async () => {
  await withEarlyMetadata(async ({ root, host, child, ready, write }) => {
    const options = { root, host, profileHashes: [ready.profileHash], executable: child.command };
    await write([ready]);
    const wrong = captureDesktopSourceMetadataLineage({
      ...options,
      observed: [{ ...child, birth: 'linux-starttime:999' }],
    });
    const witness = createDesktopMetadataWitness(() => undefined);
    assert.throws(() => witness.retain(wrong), /exact native birth/);
    assert.throws(() => witness.read(), /exact native birth/);
  });
});

test('early metadata read errors stay exact and cannot be retried into a successful witness', () => {
  const refusal = Object.assign(new Error('TEST original proc read failed'), { code: 'ENOENT' });
  let reads = 0;
  const witness = createDesktopMetadataWitness(() => {
    reads++;
    if (reads === 1) throw refusal;
    return undefined;
  });
  assert.throws(
    () => witness.observe(),
    (error) => error === refusal
  );
  assert.throws(
    () => witness.observe(),
    (error) => error === refusal
  );
  assert.throws(
    () => witness.read(),
    (error) => error === refusal
  );
  assert.equal(reads, 1);
});

test('synchronous early metadata source read preserves the original regular-file limits', async () => {
  await withEarlyMetadata(async ({ root }) => {
    const path = join(root, 'source.json');
    await writeFile(path, '{"schemaVersion":1}');
    assert.deepEqual(readDesktopMetadataSourceFile(path, 64), { schemaVersion: 1 });
    assert.throws(() => readDesktopMetadataSourceFile(path, 1));
    assert.throws(() => readDesktopMetadataSourceFile(root, 64));
    await writeFile(path, '[]');
    assert.throws(() => readDesktopMetadataSourceFile(path, 64));
    await writeFile(path, Buffer.from([0xff]));
    assert.throws(() => readDesktopMetadataSourceFile(path, 64));
    await writeFile(path, '{}');
    const alias = join(root, 'alias.json');
    await symlink(path, alias);
    assert.throws(() => readDesktopMetadataSourceFile(alias, 64));
    await link(path, join(root, 'hardlink.json'));
    assert.throws(() => readDesktopMetadataSourceFile(path, 64));
  });
});

test('the real membership UI fence checks census health and original source freshness before owner and model guards', async () => {
  const source = await readFile(
    new URL('./desktop-live-membership-ui-smoke.ts', import.meta.url),
    'utf8'
  );
  const begin = source.indexOf('  const current = () => {'),
    end = source.indexOf('  const step = ', begin);
  assert.ok(begin > 0 && end > begin);
  const calls: string[] = [],
    state: { failure?: Error; sourceFailure?: Error } = {};
  const current = runInNewContext('(() => {' + source.slice(begin, end) + 'return current; })()', {
    metadataCensus: {
      assertHealthy: () => {
        calls.push('live-witness');
        if (state.failure) throw state.failure;
      },
    },
    sourceProfilesNow: () => {
      calls.push('original-source');
      if (state.sourceFailure) throw state.sourceFailure;
    },
    options: { assertOwnedRenderer: () => calls.push('original-owner') },
    modelRows: Array.from({ length: 3 }, () => ({ failures: [] })),
    models: {
      claude: { observations: [], notificationObservations: [] },
      codex: { observations: [], notificationObservations: [] },
    },
    assert: {
      deepEqual: (actual: unknown, expected: unknown) => {
        calls.push('original-model');
        assert.equal(JSON.stringify(actual), JSON.stringify(expected));
      },
      equal: assert.equal,
    },
  }) as () => void;
  current();
  assert.deepEqual(calls, [
    'live-witness',
    'original-source',
    'original-owner',
    'original-model',
    'original-model',
    'original-model',
  ]);
  state.failure = new Error('TEST original census observation failed');
  const before = calls.length;
  assert.throws(
    () => current(),
    (error) => error === state.failure
  );
  assert.deepEqual(
    calls.slice(before),
    ['live-witness'],
    'read uncertainty refuses before the original UI owner guard'
  );
  delete state.failure;
  state.sourceFailure = new Error('TEST original source prefix changed');
  const beforeSourceRefusal = calls.length;
  assert.throws(
    () => current(),
    (error) => error === state.sourceFailure
  );
  assert.deepEqual(calls.slice(beforeSourceRefusal), ['live-witness', 'original-source']);
});

async function preReadyMetadataFixture(
  work: (value: {
    root: string;
    host: { pid: number; parentPid: number; groupId: number; birth: string; command: string };
    birth: { pid: number; parentPid: number; groupId: number; birth: string; command: string };
    ready: {
      hostPid: number;
      profileHash: string;
      mode: 'provider';
      providerHash: string;
      pid: number;
      startIdentityHash: string;
      stage: 'ready';
    };
    write(events: readonly unknown[]): Promise<void>;
  }) => Promise<void>
) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-metadata-pre-ready-')));
  try {
    const directory = join(root, 'userData/logs');
    await mkdir(directory, { recursive: true });
    const host = {
      pid: 10,
      parentPid: 2,
      groupId: 2,
      birth: 'linux-starttime:100',
      command: '/TEST/node',
    };
    const birth = {
      pid: 11,
      parentPid: 10,
      groupId: 11,
      birth: 'linux-starttime:110',
      command: '/TEST/bun',
    };
    const ready = {
      hostPid: 10,
      profileHash: 'a'.repeat(64),
      mode: 'provider' as const,
      providerHash: 'b'.repeat(64),
      pid: 11,
      startIdentityHash: createHash('sha256').update('11:110').digest('hex'),
      stage: 'ready' as const,
    };
    const write = (events: readonly unknown[]) =>
      writeFile(
        join(directory, 'app-errors.ndjson'),
        events
          .map((value) =>
            JSON.stringify({
              namespace: 'Host:OpenCodeMetadata',
              message: 'OpenCode metadata stage ' + JSON.stringify(value),
            })
          )
          .join('\n') + '\n'
      );
    await work({ root, host, birth, ready, write });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('pre-ready physical birth remains required and sufficient after the first source profile retires', async () => {
  await preReadyMetadataFixture(async ({ root, host, birth, ready, write }) => {
    // The observer captures a real-shaped physical observation before any ready event exists.
    let observed = { host, births: [birth] };
    const census = createDesktopMetadataBirthCensus(() => observed);
    try {
      await write([ready, { ...ready, stage: 'released' }]);
      observed = { host, births: [] };
      census.sample();
      const originalOptions = {
        root,
        host,
        profileHashes: [ready.profileHash],
        observed: [],
        executable: birth.command,
      };
      assert.throws(
        () => captureDesktopSourceMetadataLineage(originalOptions),
        /previously retained physical lineage/
      );
      const witnessedOptions = { ...originalOptions, birthWitness: census.witness() };
      const result = captureDesktopSourceMetadataLineage(witnessedOptions);
      assert.deepEqual(result.partitions[0]!.births, [birth]);
      assert.deepEqual(result.live, []);
    } finally {
      census.close();
    }
  });
});

test('a retired predecessor cannot borrow an active successor physical witness', async () => {
  await preReadyMetadataFixture(async ({ root, host, birth, ready, write }) => {
    const successor = { ...birth, pid: 12, groupId: 12, birth: 'linux-starttime:120' };
    const next = {
      ...ready,
      pid: 12,
      startIdentityHash: createHash('sha256').update('12:120').digest('hex'),
    };
    await write([ready, { ...ready, stage: 'released' }, next]);
    const options = {
      root,
      host,
      profileHashes: [ready.profileHash],
      observed: [successor],
      executable: birth.command,
    };
    assert.throws(
      () =>
        captureDesktopSourceMetadataLineage({
          ...options,
          birthWitness: { host, births: [successor] },
        }),
      /retired predecessors.*retained physical birth/
    );
    const result = captureDesktopSourceMetadataLineage({
      ...options,
      birthWitness: { host, births: [birth, successor] },
    });
    assert.deepEqual(result.partitions[0]!.births, [birth, successor]);
    assert.deepEqual(result.live, [successor]);
    await write([ready, { ...ready, stage: 'released' }, next, { ...next, stage: 'released' }]);
    const closed = captureDesktopSourceMetadataLineage({
      ...options,
      observed: [],
      original: result,
      birthWitness: { host, births: [birth, successor] },
      released: true,
    });
    assert.deepEqual(closed.partitions[0]!.births, [birth, successor]);
    assert.deepEqual(closed.live, []);
  });
});

test('pre-ready lineage refuses foreign Host, mismatched birth, unknown cleanup, changed prefix and live retirement', async () => {
  await preReadyMetadataFixture(async ({ root, host, birth, ready, write }) => {
    const options = {
      root,
      host,
      profileHashes: [ready.profileHash],
      observed: [birth],
      executable: birth.command,
    };
    await write([ready]);
    for (const changed of [
      { ...birth, birth: 'linux-starttime:999' },
      { ...birth, birth: 'ps-only-date' },
      { ...birth, parentPid: 99 },
      { ...birth, groupId: 99 },
      { ...birth, command: '/TEST/foreign-bun' },
    ])
      assert.throws(() =>
        captureDesktopSourceMetadataLineage({
          ...options,
          birthWitness: { host, births: [changed] },
        })
      );
    assert.throws(
      () =>
        captureDesktopSourceMetadataLineage({
          ...options,
          birthWitness: { host: { ...host, birth: 'linux-starttime:999' }, births: [birth] },
        }),
      /exact original Host/
    );
    const original = captureDesktopSourceMetadataLineage({
      ...options,
      birthWitness: { host, births: [birth] },
    });
    for (const events of [
      [{ ...ready, profileHash: 'f'.repeat(64) }],
      [{ ...ready, startIdentityHash: 'f'.repeat(64) }],
      [ready, { ...ready, stage: 'cleanup-unknown' }],
      [ready, { ...ready, stage: 'released' }, ready],
    ]) {
      await write(events);
      assert.throws(() =>
        captureDesktopSourceMetadataLineage({
          ...options,
          original,
          birthWitness: { host, births: [birth] },
        })
      );
    }
    await write([ready, { ...ready, stage: 'released' }]);
    assert.throws(
      () =>
        captureDesktopSourceMetadataLineage({
          ...options,
          original,
          birthWitness: { host, births: [birth] },
        }),
      /retired birth is physically absent/
    );
    assert.throws(
      () =>
        captureDesktopSourceMetadataLineage({
          ...options,
          observed: [],
          original,
          birthWitness: { host, births: [] },
        }),
      /retained physical birth/
    );
  });
});

test('read-only census failure is sticky, copies are isolated and closure is idempotent', () => {
  const host = {
    pid: 10,
    parentPid: 2,
    groupId: 2,
    birth: 'linux-starttime:100',
    command: '/TEST/node',
  };
  const child = {
    pid: 11,
    parentPid: 10,
    groupId: 11,
    birth: 'linux-starttime:110',
    command: '/TEST/bun',
  };
  let reads = 0,
    fail = false;
  const error = new Error('TEST selected Bun observation failed');
  const census = createDesktopMetadataBirthCensus(() => {
    reads++;
    if (fail) throw error;
    return { host, births: [child] };
  });
  const first = census.witness();
  first.host.birth = 'changed';
  first.births[0]!.birth = 'changed';
  assert.deepEqual(census.witness(), { host, births: [child] });
  fail = true;
  assert.throws(
    () => census.sample(),
    (value) => value === error
  );
  assert.throws(
    () => census.assertHealthy(),
    (value) => value === error
  );
  assert.throws(
    () => census.witness(),
    (value) => value === error
  );
  const before = reads;
  assert.deepEqual(census.close(), census.close());
  assert.throws(
    () => census.sample(),
    (value) => value === error
  );
  assert.equal(reads, before);
});

test('cold census is armed before new Host discovery and cannot borrow the old epoch', () => {
  const host = {
    pid: 10,
    parentPid: 2,
    groupId: 2,
    birth: 'linux-starttime:100',
    command: '/TEST/node',
  };
  const birth = {
    pid: 11,
    parentPid: 10,
    groupId: 11,
    birth: 'linux-starttime:110',
    command: '/TEST/bun',
  };
  let current: { host?: typeof host; births: (typeof birth)[] } = { host, births: [birth] };
  const old = createDesktopMetadataBirthCensus(() => current);
  old.expectOriginalQuit();
  current = { births: [] };
  old.sample();
  assert.equal(old.close().originalExitObserved, true);
  const next = createDesktopMetadataBirthCensus(() => current);
  try {
    assert.throws(() => next.witness(), /physically captured original Host/);
    const coldHost = { ...host, pid: 20, groupId: 3, birth: 'linux-starttime:200' };
    const coldBirth = {
      ...birth,
      pid: 21,
      groupId: 21,
      parentPid: 20,
      birth: 'linux-starttime:210',
    };
    current = { host: coldHost, births: [coldBirth] };
    next.sample();
    assert.deepEqual(next.witness(), { host: coldHost, births: [coldBirth] });
    current = { host, births: [birth] };
    assert.throws(() => next.sample(), /same actual original metadata Host/);
  } finally {
    next.close();
  }
});

test('unexpected original Host disappearance and physical PID reuse remain refusal', () => {
  const host = {
    pid: 10,
    parentPid: 2,
    groupId: 2,
    birth: 'linux-starttime:100',
    command: '/TEST/node',
  };
  const birth = {
    pid: 11,
    parentPid: 10,
    groupId: 11,
    birth: 'linux-starttime:110',
    command: '/TEST/bun',
  };
  for (const next of [
    { births: [] },
    { host, births: [{ ...birth, birth: 'linux-starttime:111' }] },
  ]) {
    let current: { host?: typeof host; births: (typeof birth)[] } = { host, births: [birth] };
    const census = createDesktopMetadataBirthCensus(() => current);
    try {
      current = next;
      assert.throws(() => census.sample());
      assert.throws(() => census.witness());
    } finally {
      assert.equal(census.close().failed, true);
    }
  }
});

function finiteProcTree() {
  const files = new Map<string, Buffer>(),
    links = new Map<string, string>();
  const put = (path: string, value: string) => files.set(path, Buffer.from(value));
  const stat = (pid: number, parent: number, group: number, birth: number, state = 'S') => {
    const fields = Array<string>(20).fill('0');
    fields[0] = state;
    fields[1] = String(parent);
    fields[2] = String(group);
    fields[19] = String(birth);
    put(`/proc/${pid}/stat`, `${pid} (TEST finite observation) ${fields.join(' ')}`);
  };
  const child = (pid: number, birth: number, state = 'S') => {
    stat(pid, 10, pid, birth, state);
    links.set(`/proc/${pid}/exe`, '/TEST/bun');
    put(
      `/proc/${pid}/cmdline`,
      '/TEST/bun\0--no-env-file\0--config=/dev/null\0--no-install\0/TEST/embedded.js\0'
    );
  };
  stat(2, 1, 2, 20);
  put('/proc/2/cmdline', '/TEST/app\0');
  put('/proc/2/task/2/children', '10');
  stat(10, 2, 2, 100);
  links.set('/proc/10/exe', '/TEST/node');
  put('/proc/10/cmdline', '/TEST/node\0/TEST/host.js\0');
  put('/proc/10/task/10/children', '11');
  child(11, 110);
  const absent = () => Object.assign(new Error('TEST proc entry absent'), { code: 'ENOENT' });
  const io = {
    read(path: string, maximum: number) {
      const value = files.get(path);
      if (!value) throw absent();
      assert.ok(value.length <= maximum);
      return value;
    },
    realpath(path: string) {
      const value = links.get(path);
      if (!value) throw absent();
      return value;
    },
  };
  const options = {
    group: () => 2,
    node: '/TEST/node',
    hostEntry: '/TEST/host.js',
    executable: '/TEST/bun',
    embeddedEntry: '/TEST/embedded.js',
  };
  return { files, links, put, stat, child, absent, io, options };
}

test('actual Linux reader captures pre-ready stat/exe/argv/stat and rejects zombie or foreign identities', () =>
  withTuple('linux', 'x64', () => {
    const expected = {
      pid: 11,
      parentPid: 10,
      groupId: 11,
      birth: 'linux-starttime:110',
      command: '/TEST/bun',
    };
    const base = finiteProcTree();
    const reader = createDesktopLinuxMetadataBirthReader(base.options, base.io);
    const observed = reader({ quitExpected: false });
    assert.deepEqual(observed.births, [expected]);
    assert.equal(observed.host!.birth, 'linux-starttime:100');
    for (const mutate of [
      (tree: ReturnType<typeof finiteProcTree>) => tree.stat(11, 10, 11, 110, 'Z'),
      (tree: ReturnType<typeof finiteProcTree>) => tree.stat(11, 99, 11, 110),
      (tree: ReturnType<typeof finiteProcTree>) => tree.stat(11, 10, 99, 110),
      (tree: ReturnType<typeof finiteProcTree>) =>
        tree.put('/proc/11/cmdline', '/TEST/bun\0foreign\0'),
    ]) {
      const tree = finiteProcTree();
      mutate(tree);
      assert.throws(() =>
        createDesktopLinuxMetadataBirthReader(tree.options, tree.io)({ quitExpected: false })
      );
    }
    const changed = finiteProcTree();
    let reads = 0;
    const io = {
      ...changed.io,
      read(path: string, maximum: number) {
        if (path === '/proc/11/stat' && ++reads === 3) changed.stat(11, 10, 11, 999);
        return changed.io.read(path, maximum);
      },
    };
    assert.throws(
      () => createDesktopLinuxMetadataBirthReader(changed.options, io)({ quitExpected: false }),
      /kernel birth remains current/
    );
  }));

test('planned Quit racing an original Host read preserves births without adopting a successor', () =>
  withTuple('linux', 'x64', () => {
    const tree = finiteProcTree();
    let quit = false;
    const io = {
      ...tree.io,
      realpath(path: string) {
        if (quit && path === '/proc/10/exe') {
          tree.files.delete('/proc/10/stat');
          throw tree.absent();
        }
        return tree.io.realpath(path);
      },
    };
    const census = createDesktopMetadataBirthCensus(
      createDesktopLinuxMetadataBirthReader(tree.options, io)
    );
    const before = census.witness();
    try {
      census.expectOriginalQuit();
      quit = true;
      census.sample();
      assert.deepEqual(census.witness(), before);
      assert.equal(census.close().originalExitObserved, true);
    } finally {
      census.close();
    }
    const reused = finiteProcTree();
    const other = createDesktopMetadataBirthCensus(
      createDesktopLinuxMetadataBirthReader(reused.options, reused.io)
    );
    try {
      other.expectOriginalQuit();
      reused.stat(10, 2, 2, 999, 'Z');
      assert.throws(() => other.sample());
      assert.throws(() => other.witness());
    } finally {
      other.close();
    }
  }));

test('unknown pre-executable candidates never become witnesses and selected Bun uncertainty stays sticky during Quit', () =>
  withTuple('linux', 'x64', () => {
    const tree = finiteProcTree();
    tree.put('/proc/10/task/10/children', '11 99');
    const observed = createDesktopLinuxMetadataBirthReader(
      tree.options,
      tree.io
    )({ quitExpected: false });
    assert.deepEqual(observed.unobservedPids, [99]);
    assert.deepEqual(
      observed.births.map((row) => row.pid),
      [11]
    );
    let selected = false;
    const io = {
      ...tree.io,
      realpath(path: string) {
        if (path === '/proc/12/exe' && selected) throw tree.absent();
        if (path === '/proc/12/exe') selected = true;
        return tree.io.realpath(path);
      },
    };
    const census = createDesktopMetadataBirthCensus(
      createDesktopLinuxMetadataBirthReader(tree.options, io)
    );
    try {
      census.expectOriginalQuit();
      tree.child(12, 120);
      tree.put('/proc/10/task/10/children', '12');
      assert.throws(() => census.sample(), /TEST proc entry absent/);
      assert.throws(() => census.witness(), /TEST proc entry absent/);
    } finally {
      assert.equal(census.close().failed, true);
    }
  }));

test('one census timer samples before UI fences and outer disposal stops all future reads', async () => {
  let reads = 0;
  const host = {
    pid: 10,
    parentPid: 2,
    groupId: 2,
    birth: 'linux-starttime:100',
    command: '/TEST/node',
  };
  let births: {
    pid: number;
    parentPid: number;
    groupId: number;
    birth: string;
    command: string;
  }[] = [];
  const census = createDesktopMetadataBirthCensus(() => {
    reads++;
    return { host, births };
  });
  try {
    births = [
      { pid: 11, parentPid: 10, groupId: 11, birth: 'linux-starttime:110', command: '/TEST/bun' },
    ];
    const deadline = Date.now() + 1000;
    while (reads < 2 && Date.now() < deadline) await delay(10);
    assert.ok(reads >= 2);
    births = [];
    while (reads < 3 && Date.now() < deadline) await delay(10);
    assert.ok(reads >= 3);
    assert.equal(
      census.witness().births.length,
      1,
      'physical birth retained between two original UI fences'
    );
    const before = reads;
    const closure = census.close();
    await delay(75);
    assert.equal(reads, before);
    assert.equal(closure.closed, true);
    assert.deepEqual(census.close(), closure);
  } finally {
    census.close();
  }
});

test('planned Quit at the final same-Host read retains births across an observed zombie transition', () =>
  withTuple('linux', 'x64', () => {
    const tree = finiteProcTree();
    let quit = false;
    const io = {
      ...tree.io,
      read(path: string, maximum: number) {
        const value = tree.io.read(path, maximum);
        if (quit && path === '/proc/10/task/10/children') tree.stat(10, 2, 2, 100, 'Z');
        return value;
      },
    };
    const census = createDesktopMetadataBirthCensus(
      createDesktopLinuxMetadataBirthReader(tree.options, io)
    );
    const before = census.witness();
    try {
      census.expectOriginalQuit();
      tree.put('/proc/10/task/10/children', '');
      quit = true;
      census.sample();
      assert.deepEqual(census.witness(), before);
      assert.equal(census.close().originalExitObserved, true);
    } finally {
      census.close();
    }
  }));

test('planned Quit keeps an exiting Host observed while Linux has already dropped its executable link', () =>
  withTuple('linux', 'x64', () => {
    const tree = finiteProcTree();
    const census = createDesktopMetadataBirthCensus(
      createDesktopLinuxMetadataBirthReader(tree.options, tree.io)
    );
    const before = census.witness();
    try {
      census.expectOriginalQuit();
      tree.links.delete('/proc/10/exe');
      census.sample();
      assert.deepEqual(census.witness(), before, 'the same exiting Host birth stays the witness');
      tree.stat(10, 2, 2, 100, 'Z');
      census.sample();
      assert.equal(census.close().originalExitObserved, true);
    } finally {
      census.close();
    }
  }));

test('a planned Quit ends the original epoch when the restarted app owns a new group', () =>
  withTuple('linux', 'x64', () => {
    const tree = finiteProcTree();
    let group = 2;
    const census = createDesktopMetadataBirthCensus(
      createDesktopLinuxMetadataBirthReader({ ...tree.options, group: () => group }, tree.io)
    );
    const before = census.witness();
    try {
      census.expectOriginalQuit();
      group = 3;
      census.sample();
      assert.deepEqual(census.witness(), before);
      assert.equal(census.close().originalExitObserved, true);
    } finally {
      census.close();
    }
  }));

test('a new app group before the planned Quit stays a census failure', () =>
  withTuple('linux', 'x64', () => {
    const tree = finiteProcTree();
    let group = 2;
    const census = createDesktopMetadataBirthCensus(
      createDesktopLinuxMetadataBirthReader({ ...tree.options, group: () => group }, tree.io)
    );
    try {
      group = 3;
      assert.throws(() => census.sample(), /one captured app group/);
    } finally {
      census.close();
    }
  }));

test('a restarted epoch follows its launcher group to the adopted app group before any Host', () =>
  withTuple('linux', 'x64', () => {
    const tree = finiteProcTree();
    // The dev launcher's own group has no Host descendant.
    tree.stat(5, 1, 5, 50);
    tree.put('/proc/5/cmdline', '/TEST/launcher\0');
    tree.put('/proc/5/task/5/children', '');
    let group = 5;
    const census = createDesktopMetadataBirthCensus(
      createDesktopLinuxMetadataBirthReader({ ...tree.options, group: () => group, previousGroup: 7 }, tree.io)
    );
    try {
      assert.throws(() => census.witness(), /one physically captured original Host/);
      group = 2;
      census.sample();
      assert.equal(census.witness().host.pid, 10);
      group = 5;
      assert.throws(() => census.sample(), /one captured app group/);
    } finally {
      census.close();
    }
  }));

test('an unplanned missing Host executable link stays a census failure', () =>
  withTuple('linux', 'x64', () => {
    const tree = finiteProcTree();
    const census = createDesktopMetadataBirthCensus(
      createDesktopLinuxMetadataBirthReader(tree.options, tree.io)
    );
    try {
      tree.links.delete('/proc/10/exe');
      assert.throws(() => census.sample(), /ENOENT|absent|no such/i);
    } finally {
      census.close();
    }
  }));

test('finite reader tuple restores foreign process descriptors and preserves the production non-Linux refusal', () => {
  const descriptors = () => ({
    platform: Object.getOwnPropertyDescriptor(process, 'platform'),
    arch: Object.getOwnPropertyDescriptor(process, 'arch'),
  });
  const original = descriptors();
  withTuple('darwin', 'arm64', () => {
    const foreign = descriptors(),
      tree = finiteProcTree();
    let reads = 0;
    const io = {
      ...tree.io,
      read(path: string, maximum: number) {
        reads++;
        return tree.io.read(path, maximum);
      },
    };
    assert.throws(() =>
      createDesktopLinuxMetadataBirthReader(tree.options, io)({ quitExpected: false })
    );
    assert.equal(reads, 0, 'the original platform guard precedes any process observation');
    withTuple('linux', 'x64', () => {
      const observed = createDesktopLinuxMetadataBirthReader(
        tree.options,
        io
      )({ quitExpected: false });
      assert.equal(observed.births[0]!.birth, 'linux-starttime:110');
    });
    assert.deepEqual(
      descriptors(),
      foreign,
      'the synchronous fake-I/O case restores the actual outer platform'
    );
  });
  assert.deepEqual(descriptors(), original);
});


test('original V2 Settings readiness does not mistake account navigation for a settled account read', async () => {
  const source = await readFile(
    new URL('./desktop-opencode-v2-management-ui.ts', import.meta.url), 'utf8'
  );
  const start = '  const openSettings = async () => {', end = '  await ui.observeInput(); await openSettings();\n';
  assert.equal(source.split(start).length, 2);
  assert.equal(source.split(end).length, 2);
  const block = source.slice(source.indexOf(start), source.indexOf(end));
  const actions: string[] = [], observations: boolean[] = [];
  const failure = new Error('TEST original account readiness cutoff');
  let refuse = false;
  const ui = {
    async click(_selector: string, label: string) { actions.push(label); },
    async scrollTo(_selector: string, label: string) { actions.push(label); },
    async waitRead(expression: string, label: string, budget?: number) {
      if (label === 'original application menu' || label === 'original OpenCode Manage layout settled') return true;
      assert.equal(label, 'original OpenCode settings ready');
      assert.equal(budget, OPENCODE_SETTINGS_SCOPE_READY_MS, 'the shared Settings readiness budget');
      if (refuse) throw failure;
      for (const state of [
        { present: false, disabled: false, statuses: [] },
        { present: true, disabled: true, statuses: [] },
        { present: true, disabled: false, statuses: ['Checking OpenCode accounts...'] },
        { present: true, disabled: false, statuses: ['Native model catalog loaded.'] },
        { present: true, disabled: false, statuses: [] },
      ]) {
        const document = {
          querySelector(selector: string) {
            assert.equal(selector, '[role="dialog"] [data-testid="runtime-provider-tab-providers"]');
            return state.present ? {
              matches(query: string) { assert.equal(query, ':disabled'); return state.disabled; },
            } : null;
          },
          querySelectorAll(selector: string) {
            assert.equal(selector, '[role="dialog"] [role="status"]');
            return state.statuses.map(textContent => ({ textContent }));
          },
        };
        observations.push(runInNewContext(expression, { document }) as boolean);
      }
      return true;
    },
  };
  const openSettings = runInNewContext(block + '\nopenSettings', {
    ui, dialog: '[role="dialog"]', waitOpenCodeSettingsReady, desktopJsLiteral,
  }) as () => Promise<void>;
  await openSettings();
  assert.deepEqual(observations, [false, false, false, true, true]);
  const originalActions = ['original Settings menu', 'original Settings',
    'original Providers settings', 'original OpenCode Manage', 'original OpenCode Manage'];
  assert.deepEqual(actions, originalActions);
  refuse = true; actions.length = 0;
  await assert.rejects(openSettings(), error => error === failure);
  assert.deepEqual(actions, originalActions, 'a failed read never repeats an original input');
});
