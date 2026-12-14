import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FileRuntimeSourceIndex } from '../../dist/adapters/profile/FileRuntimeSourceIndex.js';
import { FileManagementCommandStore } from '../../dist/adapters/providers/FileManagementCommandStore.js';
import { RuntimeSourceIndex } from '../../dist/composition/RuntimeSourceIndex.js';
import { PreparedRuntimeSourceSeeds } from '../../dist/composition/PreparedRuntimeSourceSeed.js';
import { teamModelProbeProfile } from '../../dist/composition/teamLaunchModelProbe.js';
import { runtimeSourceProcessContextSchema } from '../../dist/owned-process/runtimeSourceSelections.js';
import { runtimeSourceRecipeIdentity } from '../../dist/composition/runtimeSourceProcessOrigin.js';
import { providerManagementProfileSchema } from '../../dist/management/profile.js';
import type { PreparedClaudeConnection } from '../../dist/management/claudeConnection.js';
import { runtimeDigest } from '../../dist/runtime/identity.js';
import { qualifiedHostLauncher } from './native-host.ts';
import type { QualifiedLauncherSourceOwner } from './native-host.ts';
import type { TeamHostProfile } from '../../dist/composition/TeamHost.js';
import type { RuntimeSourceGrant } from '../../dist/composition/runtimeSourceContracts.js';
import type { CapturedHostFingerprintIdentity } from '../../dist/adapters/profile/FileHostFingerprintIdentity.js';
import type { StoredManagementCommand } from '../../dist/management/commandRecords.js';
import type { CodexMemberProfile } from '../../dist/composition/runtimeProfile.js';
import type {
  HostLauncherSourceSelection,
  RuntimeSourceProcessOrigin,
} from '../../dist/composition/runtimeSourceProcessOrigin.js';

/** Real source journal with disposable equal-byte executables; no native provider is executed. */
export async function runtimeSourceSelectionFixture(
  profile: TeamHostProfile,
  assertWriter: () => void,
  captureFingerprintIdentity: () => CapturedHostFingerprintIdentity,
  captureOriginalFingerprintIdentity: (saved: StoredManagementCommand) => CapturedHostFingerprintIdentity
) {
  const template = profile.runtime!.providerTemplates![0]!;
  const bytes = '#!/bin/sh\nprintf TEST-source-selection\n';
  const executable = (name: string) => {
    const path = join(profile.owner.storageRoot, name);
    writeFileSync(path, bytes, { mode: 0o700 });
    return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
  };
  template.executable = executable('TEST-seed-provider');
  template.environment.PATH ??= '/usr/bin';
  const seed = await teamModelProbeProfile(template, captureFingerprintIdentity(), assertWriter);
  profile.management = [seed];
  const grant: RuntimeSourceGrant = {
    targetId: 'd'.repeat(64),
    ownerId: profile.owner.ownerId,
    ownerRevision: profile.owner.revision,
    contextId: profile.creation?.contextIds[0] ?? 'TEST-desktop-context',
    projectPath: template.cwd,
    runtimeId: template.provider,
    profileId: seed.profileId,
    configRevision: seed.configRevision,
    teamScopes: profile.teams.map(({ scope }) => ({
      teamId: scope.teamId,
      projectId: scope.projectId,
      workspaceId: scope.workspaceId,
    })),
  };
  // Sources published with a KDF header are re-read through the original-receipt port, exactly as the
  // production composition wires it (createHostProviderManagementComposition); without it the selected
  // source cannot be re-qualified and every original read holds.
  // Only real prepared TEST connections can be published by this fixture owner.
  const connections: PreparedClaudeConnection[] = [];
  const index = new RuntimeSourceIndex(profile, assertWriter, {
    assertClaudeConnection(reference) {
      const connection = connections.find(value => isDeepStrictEqual(value.reference, reference));
      assert.ok(connection, 'TEST connection must belong to this source fixture');
      connection.assertCurrent();
    },
    captureFingerprintIdentity,
    captureOriginalFingerprintIdentity,
  });
  await index.initialize();
  return {
    index,
    grant,
    // Historical fixture seeding must share the owner's CAS observation, not an external writer.
    historicalStore: index['store'],
    seed: template.executable,
    /** Publish an executable and optional owner-checked connection through the real source journal. */
    async publish(name: string, connection?: PreparedClaudeConnection) {
      if (connection) connections.push(connection);
      const selected = executable(name);
      const publication = await index.publish(
        {
          grant,
          commandId: name,
          expectedRevision: (await index.current({ grant })).revision,
          candidate: { sourceKind: 'app-managed', executable: selected,
            ...(connection ? { claudeConnection: connection.reference } : {}) },
        },
        () => {}
      );
      return { executable: selected, selection: publication.selection! };
    },
  };
}

/** A real protected Codex seed and actual Main source owner; no native process is opened. */
export async function qualifiedRuntimeSourceLauncher(
  root: string,
  identity: CapturedHostFingerprintIdentity,
  profile: CodexMemberProfile,
  assertOriginal: () => void
) {
  const { tsImport } = await import('tsx/esm/api');
  const [{ CapturedWindowsRuntimeSources }, { captureWindowsSourceAssociation }] =
    (await Promise.all([
      tsImport(
        new URL(
          '../../../../src/features/agent-backend/main/infrastructure/CapturedWindowsRuntimeSources.ts',
          import.meta.url
        ).href,
        { parentURL: import.meta.url, tsconfig: false }
      ),
      tsImport(
        new URL(
          '../../../../src/features/agent-backend/main/infrastructure/capturedWindowsSourceAssociation.ts',
          import.meta.url
        ).href,
        { parentURL: import.meta.url, tsconfig: false }
      ),
    ])) as [
      {
        CapturedWindowsRuntimeSources: new (
          context: unknown,
          grants: readonly RuntimeSourceGrant[],
          profiles: readonly unknown[],
          assertCurrent: () => void,
          plugin: undefined,
          readHeader: () => CapturedHostFingerprintIdentity
        ) => QualifiedLauncherSourceOwner;
      },
      {
        captureWindowsSourceAssociation(
          kind: 'member',
          raw: CodexMemberProfile,
          index: number
        ): unknown;
      },
    ];
  const seed = providerManagementProfileSchema.parse({
    provider: 'codex',
    profileId: 'TEST-source-management',
    configRevision: 'TEST-source-management-config',
    accountBinding: profile.accountBinding,
    cwd: profile.cwd,
    environment: profile.environment,
    executable: profile.executable,
    protocolRevision: profile.protocolRevision,
    timeoutMs: profile.limits.timeoutMs,
    ...(profile.windowsBroker ? { windowsBroker: profile.windowsBroker } : {}),
  });
  const scope = {
    teamId: profile.teamId,
    projectId: 'TEST-project',
    workspaceId: 'TEST-workspace',
  };
  const context = runtimeSourceProcessContextSchema.parse({
    owner: {
      ownerId: identity.value.ownerId,
      profileId: identity.value.profileId,
      revision: 'TEST-owner-revision',
      storageRoot: root,
    },
    teams: [{ scope }],
    management: [seed],
    runtime: { members: [profile] },
  });
  const snapshot = structuredClone(context),
    originalProfile = structuredClone(profile);
  const current = () => {
    assertOriginal();
    assert.deepEqual(context, snapshot);
    assert.deepEqual(profile, originalProfile);
  };
  const grant: RuntimeSourceGrant = {
    targetId: 'c'.repeat(64),
    ownerId: context.owner.ownerId,
    ownerRevision: context.owner.revision,
    contextId: 'TEST-context',
    projectPath: profile.cwd,
    runtimeId: 'codex',
    profileId: seed.profileId,
    configRevision: seed.configRevision,
    teamScopes: [scope],
  };
  const assertSeedOriginal = () => { current(); identity.assertCurrent(); };
  const preparedSeed = await new PreparedRuntimeSourceSeeds().prepare(
    seed, identity.value.fingerprintKdf, assertSeedOriginal, assertSeedOriginal
  );
  const selectionDigest = preparedSeed.selectionDigest(grant);
  const input = {
    grant,
    commandId: 'TEST-original-codex-source',
    expectedRevision: selectionDigest,
    candidate: { sourceKind: 'captured' as const, executable: profile.executable },
  };
  const selected = {
    previousRevision: input.expectedRevision,
    commandId: input.commandId,
    grant,
    candidate: input.candidate,
  };
  const record = { ...selected, revision: runtimeDigest(selected) };
  const commands = new FileManagementCommandStore(root);
  assert.equal(commands.read(input.commandId), undefined, 'TEST source receipt must be fresh');
  commands.write({
    schemaVersion: 1,
    kind: 'runtime.source',
    commandId: input.commandId,
    profileId: seed.profileId,
    configRevision: seed.configRevision,
    providerId: seed.provider,
    fingerprint: runtimeDigest(input),
    selectionDigest,
    selectionFingerprintKdf: structuredClone(preparedSeed.fingerprintKdf),
    resourceId: grant.targetId,
    resourceHeld: false,
    sourceId: grant.targetId,
    revision: record.revision,
    expectedRevision: input.expectedRevision,
    publicationJson: JSON.stringify(input),
    phase: 'published',
  });
  new FileRuntimeSourceIndex(root, current).publish(record, input.expectedRevision);
  const origin: RuntimeSourceProcessOrigin = {
    sourceId: grant.targetId,
    revision: record.revision,
    origin: {
      kind: 'runtime',
      scope,
      projectPath: profile.cwd,
      teamId: profile.teamId,
      memberId: profile.memberId,
      recipeIdentity: runtimeSourceRecipeIdentity(profile),
    },
  };
  const selection: HostLauncherSourceSelection = {
    kind: 'runtime-source',
    sourceId: grant.targetId,
    revision: record.revision,
    role: 'member',
    index: 0,
    memberId: profile.memberId,
    scope,
    projectPath: profile.cwd,
  };
  const association = captureWindowsSourceAssociation('member', profile, 0);
  assert.ok(association);
  const launcher = await qualifiedHostLauncher(root, identity, context, current, {
    selection,
    createOwner: (readHeader) =>
      new CapturedWindowsRuntimeSources(
        context,
        [grant],
        [{ ...profile, association }],
        current,
        undefined,
        readHeader
      ),
  });
  return { ...launcher, origin };
}
