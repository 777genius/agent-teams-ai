import assert from 'node:assert/strict';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { FileHostFingerprintIdentity } from '../../packages/legacy-agent-host/dist/adapters/profile/FileHostFingerprintIdentity.js';
import { FileManagementCommandStore } from '../../packages/legacy-agent-host/dist/adapters/providers/FileManagementCommandStore.js';
import { runtimeSourceRecordSchema } from '../../packages/legacy-agent-host/dist/adapters/profile/FileRuntimeSourceIndex.js';
import {
  captureOpenCodeConfigurationSource,
  PreparedOpenCodeConfigurationSource,
} from '../../packages/legacy-agent-host/dist/adapters/providers/OpenCodeConfigurationSource.js';
import { applyOpenCodeRuntimeSource } from '../../packages/legacy-agent-host/dist/composition/applyOpenCodeRuntimeSource.js';
import {
  protectedRuntimeSourceGrantSchema,
  protectedRuntimeSourceInputSchema,
  protectedRuntimeSourceRecordSchema,
  protectedRuntimeSourceRevision,
  runtimeSourceFamilyAddress,
  runtimeSourceGrantSchema,
} from '../../packages/legacy-agent-host/dist/composition/runtimeSourceContracts.js';
import { captureOpenCodeManagementCoordinates } from '../../packages/legacy-agent-host/dist/composition/captureOpenCodeManagementCoordinates.js';
import { PreparedRuntimeSourceSeeds } from '../../packages/legacy-agent-host/dist/composition/PreparedRuntimeSourceSeed.js';
import type {
  PreparedRuntimeSourceCandidate,
  PreparedRuntimeSourceSeed,
} from '../../packages/legacy-agent-host/dist/composition/PreparedRuntimeSourceSeed.js';
import {
  readOriginalRuntimeSourcePublication,
  readStoredRuntimeSourcePublication,
  selectRuntimeSourceSeed,
  validateRuntimeSourceHistory,
} from '../../packages/legacy-agent-host/dist/composition/runtimeSourceGrantAuthority.js';
import {
  assertManagementTarget,
  storedManagementCommandSchema,
} from '../../packages/legacy-agent-host/dist/management/commandRecords.js';
import { deriveProtectedMaterialFingerprint } from '../../packages/legacy-agent-host/dist/management/deriveProtectedMaterialFingerprint.js';
import { managementDigest } from '../../packages/legacy-agent-host/dist/management/identity.js';
import { openCodeManagementProfileSchema } from '../../packages/legacy-agent-host/dist/management/profile.js';
import { runtimeDigest } from '../../packages/legacy-agent-host/dist/runtime/identity.js';
import type { TeamHostProfile } from '../../packages/legacy-agent-host/dist/composition/TeamHost.js';
import type { RuntimeSourceGrant } from '../../packages/legacy-agent-host/dist/composition/runtimeSourceContracts.js';
import type { OpenCodeManagementProfile } from '../../packages/legacy-agent-host/dist/management/profile.js';
import type {
  StoredManagementCommand,
  StoredRuntimeSourceCommand,
} from '../../packages/legacy-agent-host/dist/management/commandRecords.js';
import type { DesktopV2ManagementStep } from './desktop-opencode-v2-management-model.ts';

type Row = Record<string, unknown>;
const object = (value: unknown): Row => {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  return value as Row;
};
const array = (value: unknown): Row[] => {
  assert.ok(Array.isArray(value));
  return value.map(object);
};

/** Exact descriptor normalization used by Main's capturedRuntimeSourceGrant, without starting Main. */
export function captureDesktopV2ManagementAuthority(
  root: string,
  profile: TeamHostProfile,
  raw: unknown
) {
  const descriptor = object(raw),
    owners = array(descriptor.owners),
    handles = array(descriptor.handles);
  assert.equal(descriptor.schemaVersion, 1);
  assert.equal(owners.length, 1);
  assert.equal(profile.runtime, undefined);
  const owner = owners[0]!,
    ownerRef = { ownerId: profile.owner.ownerId, revision: profile.owner.revision };
  assert.equal(owner.ownerId, ownerRef.ownerId);
  assert.equal(owner.revision, ownerRef.revision);
  assert.equal(owner.storageRoot, join(root, 'hoststore'));
  assert.equal(owner.storageRoot, profile.owner.storageRoot);
  assert.equal(object(owner.profile).profileId, profile.owner.profileId);
  assert.equal(object(owner.profile).nodeSha256, profile.owner.nodeSha256);
  assert.equal(object(owner.profile).hostEntrySha256, profile.owner.hostEntrySha256);
  const normalizedOwner = {
    ownerId: owner.ownerId,
    revision: owner.revision,
    storageRoot: owner.storageRoot,
    profile: owner.profile,
  };
  const selections = array(descriptor.management);
  assert.deepEqual(
    selections.map((row) => row.projectPath),
    [null, join(root, 'workspace'), join(root, 'workspace-other')]
  );
  const grants = selections.map((row) => {
    assert.equal(row.runtimeId, 'opencode');
    assert.equal(row.contextId, 'local');
    assert.deepEqual(row.owner, ownerRef);
    const preferences = object(row.preferences);
    assert.equal(preferences.globalRoot, join(root, 'preferences/global'));
    assert.equal(
      preferences.projectRoot,
      row.projectPath === null ? null : join(root, 'preferences', basename(String(row.projectPath)))
    );
    const selected = {
      runtimeId: row.runtimeId,
      owner: ownerRef,
      contextId: row.contextId,
      projectPath: row.projectPath,
      profileId: row.profileId,
      configRevision: row.configRevision,
      preferences: { projectRoot: preferences.projectRoot, globalRoot: preferences.globalRoot },
    };
    const scopes = handles
      .filter(
        (handle) =>
          handle.contextId === row.contextId &&
          object(handle.owner).ownerId === ownerRef.ownerId &&
          object(handle.owner).revision === ownerRef.revision
      )
      .map((handle) => {
        const scope = object(handle.scope);
        return {
          teamId: scope.teamId,
          projectId: scope.projectId,
          workspaceId: scope.workspaceId,
        };
      });
    const teamScopes = [
      ...new Map(
        scopes.map((scope) => [
          JSON.stringify([scope.teamId, scope.projectId, scope.workspaceId]),
          scope,
        ])
      ).values(),
    ];
    return runtimeSourceGrantSchema.parse({
      targetId: runtimeDigest({ selected, owner: normalizedOwner }),
      ownerId: ownerRef.ownerId,
      ownerRevision: ownerRef.revision,
      contextId: row.contextId,
      projectPath: row.projectPath,
      runtimeId: row.runtimeId,
      profileId: row.profileId,
      configRevision: row.configRevision,
      teamScopes,
    });
  });
  // These are expected observer coordinates, not an installed issuer or fresh publication authority.
  const protectedGrants = grants.map((grant) =>
    protectedRuntimeSourceGrantSchema.parse({
      ...grant,
      targetId: runtimeSourceFamilyAddress({
        version: 1,
        kind: 'desktop',
        owner: {
          ownerId: profile.owner.ownerId,
          profileId: profile.owner.profileId,
          storageRoot: profile.owner.storageRoot,
        },
        slot: { runtimeId: 'opencode', contextId: grant.contextId, projectPath: grant.projectPath },
      }).sourceId,
      sourceAuthority: { version: 1, kind: 'desktop' },
    })
  );
  return { root, profile, grants, protectedGrants };
}
export type DesktopV2ManagementAuthority = ReturnType<typeof captureDesktopV2ManagementAuthority>;

export async function readDesktopV2ManagementJson(path: string, maximum = 2 * 1024 * 1024) {
  const info = await lstat(path);
  assert.ok(info.isFile() && !info.isSymbolicLink() && info.size <= maximum);
  return object(JSON.parse(await readFile(path, 'utf8')));
}

export async function readDesktopV2ManagementCommands(root: string) {
  const directory = join(root, 'hoststore/management-commands');
  const entries = await readdir(directory, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  );
  assert.ok(entries.length <= 64);
  const result: StoredManagementCommand[] = [];
  for (const entry of entries) {
    assert.ok(entry.isFile() && !entry.isSymbolicLink());
    if (
      /^\.tmp-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(
        entry.name
      )
    )
      continue;
    assert.match(entry.name, /^[a-f0-9]{64}\.json$/u);
    const { digest, ...body } = await readDesktopV2ManagementJson(join(directory, entry.name));
    assert.equal(digest, managementDigest(body));
    const command = storedManagementCommandSchema.parse(body);
    assert.equal(entry.name, managementDigest(command.commandId) + '.json');
    result.push(command);
  }
  assert.equal(new Set(result.map((row) => row.commandId)).size, result.length);
  return result;
}

function desktopV2ManagementSeed(
  authority: DesktopV2ManagementAuthority,
  grant: RuntimeSourceGrant
) {
  const grants = Object.hasOwn(grant, 'sourceAuthority')
    ? authority.protectedGrants
    : authority.grants;
  const expected = grants.filter((row) => row.targetId === grant.targetId);
  assert.equal(expected.length, 1);
  assert.deepEqual(grant, expected[0]);
  return selectRuntimeSourceSeed(authority.profile, grant);
}

/** TEST observer only: read the existing physical Host header and exact original receipts, never create them. */
function captureDesktopV2ManagementIdentity(
  authority: DesktopV2ManagementAuthority,
  assertCurrent: () => void
) {
  assertCurrent();
  const owner = authority.profile.owner;
  assert.equal(owner.storageRoot, join(authority.root, 'hoststore'));
  const originalAuthority = structuredClone(authority);
  const checkAuthority = () => {
    assertCurrent();
    assert.deepEqual(authority, originalAuthority);
  };
  const identity = new FileHostFingerprintIdentity(
    owner.storageRoot,
    { ownerId: owner.ownerId, profileId: owner.profileId },
    checkAuthority
  ).readExisting();
  assert.ok(identity, 'original protected Host identity must already exist');
  const store = new FileManagementCommandStore(owner.storageRoot, true);
  const current = () => {
    checkAuthority();
    identity.assertCurrent();
  };
  const receipt = (row: StoredManagementCommand) => {
    current();
    assert.deepEqual(row.selectionFingerprintKdf, identity.value.fingerprintKdf);
    assert.deepEqual(store.read(row.commandId), row, 'same original protected receipt');
    current();
  };
  current();
  return { identity, current, receipt };
}

/** Live TEST observations require protected original publications; archived reads use the separate synchronous reader. */
export async function prepareDesktopV2ManagementSourceProofs(
  authority: DesktopV2ManagementAuthority,
  commands: readonly StoredManagementCommand[],
  assertCurrent: () => void = () => {},
  verifyConfiguration = false
): Promise<DesktopV2ManagementSourceProofs> {
  const rows = commands
    .filter((row): row is StoredRuntimeSourceCommand => row.kind === 'runtime.source')
    .map((row) => ({
      command: structuredClone(row),
      seed: undefined as PreparedRuntimeSourceSeed | undefined,
      candidate: undefined as PreparedRuntimeSourceCandidate | undefined,
      configuration: undefined as PreparedOpenCodeConfigurationSource | undefined,
    }));
  assert.ok(
    rows.length > 0 && rows.every((row) => row.command.selectionFingerprintKdf !== undefined),
    'live Settings publications retain protected original identity'
  );
  assert.equal(new Set(rows.map((row) => row.command.commandId)).size, rows.length);
  const observer = captureDesktopV2ManagementIdentity(authority, assertCurrent);
  const proofs = new PreparedRuntimeSourceSeeds();
  // Several publications can reuse one seed; its lifetime retains the whole original inventory.
  const originalsCurrent = () => {
    for (const row of rows) observer.receipt(row.command);
  };
  for (const row of rows) {
    const input = readStoredRuntimeSourcePublication(row.command),
      seed = desktopV2ManagementSeed(authority, input.grant);
    const check = () => observer.receipt(row.command);
    check();
    row.seed = await proofs.prepare(
      seed,
      { ...observer.identity.value.fingerprintKdf },
      originalsCurrent,
      check
    );
    if (Object.hasOwn(row.command, 'sourceIdentity')) {
      const original = protectedRuntimeSourceInputSchema.parse(input);
      row.candidate = await row.seed.prepareCandidate(
        original.grant,
        original.candidate,
        originalsCurrent,
        check
      );
      assert.deepEqual(
        row.seed.candidateIdentity(row.candidate, original.grant, original.candidate),
        original.sourceIdentity
      );
    }
    check();
    readOriginalRuntimeSourcePublication(
      row.command,
      (grant) => desktopV2ManagementSeed(authority, grant),
      proofs,
      row.candidate
    );
    const configuration = input.candidate.openCodeConfiguration;
    if (verifyConfiguration && configuration && 'version' in configuration) {
      assert.deepEqual(configuration.fingerprintKdf, observer.identity.value.fingerprintKdf);
      const originalSeed = row.seed;
      const current = () => {
        originalsCurrent();
        originalSeed.assertCurrent();
        originalsCurrent();
      };
      current();
      row.configuration = await PreparedOpenCodeConfigurationSource.retained(
        seed,
        configuration,
        () => {
          current();
          return true;
        },
        current
      );
      current();
    }
  }
  originalsCurrent();
  const originalRow = (command: StoredRuntimeSourceCommand) => {
    const selected = rows.filter((row) => row.command.commandId === command.commandId);
    assert.equal(selected.length, 1);
    assert.deepEqual(command, selected[0]!.command);
    // Enter the nominal lifetime before a direct inventory check, so observed loss remains sticky.
    for (const row of rows) {
      assert.ok(row.seed);
      row.seed.assertCurrent();
    }
    originalsCurrent();
    return selected[0]!;
  };
  return Object.freeze({
    seeds: proofs,
    candidate(command: StoredRuntimeSourceCommand) {
      return originalRow(command).candidate;
    },
    configuration(command: StoredRuntimeSourceCommand) {
      return originalRow(command).configuration;
    },
  });
}

export type DesktopV2ManagementSourceProofs = Readonly<{
  seeds: PreparedRuntimeSourceSeeds;
  candidate(command: StoredRuntimeSourceCommand): PreparedRuntimeSourceCandidate | undefined;
  configuration(
    command: StoredRuntimeSourceCommand
  ): PreparedOpenCodeConfigurationSource | undefined;
}>;

/** Verify the exact native namespace from the original management target, not a legacy raw profile hash. */
export async function readDesktopV2ManagementProbePrefix(
  authority: DesktopV2ManagementAuthority,
  command: StoredManagementCommand,
  profile: OpenCodeManagementProfile,
  nativeCommandId: string
) {
  assert.ok(command.kind === 'credential.set' || command.kind === 'model.probe');
  assert.equal(
    nativeCommandId,
    command.kind === 'model.probe' ? command.commandId : command.openCodeV2?.verification?.commandId
  );
  assert.equal(command.profileId, profile.profileId);
  assert.equal(command.configRevision, profile.configRevision);
  const observer = captureDesktopV2ManagementIdentity(authority, () => {});
  const original = structuredClone(command),
    originalProfile = structuredClone(profile);
  const coordinates = captureOpenCodeManagementCoordinates(profile);
  const check = () => {
    observer.receipt(original);
    assert.deepEqual(command, original);
    assert.deepEqual(profile, originalProfile);
    assert.deepEqual(captureOpenCodeManagementCoordinates(profile), coordinates);
  };
  check();
  const proof = await deriveProtectedMaterialFingerprint(
    {
      domain: 'agent-teams/management-target/v2',
      profile: originalProfile,
      directories: coordinates.directories,
    },
    { ...observer.identity.value.fingerprintKdf },
    check
  );
  check();
  assertManagementTarget(original, {
    profileId: profile.profileId,
    configRevision: profile.configRevision,
    resourceId: coordinates.resourceId,
    selectionDigest: proof.fingerprint,
    selectionFingerprintKdf: proof.fingerprintKdf,
  });
  return (
    'agent-teams-v2-probe-' +
    managementDigest({
      kind: 'opencode-model-probe-v2',
      selectionDigest: proof.fingerprint,
      commandId: nativeCommandId,
    }).slice(0, 16) +
    '-'
  );
}

/** A publication is admitted only by its original private descriptor grant and unchanged seed. */
export function readDesktopV2ManagementPublication(
  authority: DesktopV2ManagementAuthority,
  command: StoredRuntimeSourceCommand,
  verifyConfiguration = false,
  proofs?: DesktopV2ManagementSourceProofs
) {
  assert.equal(command.phase, 'published');
  assert.equal(command.resourceHeld, false);
  const input = readOriginalRuntimeSourcePublication(
    command,
    (grant) => desktopV2ManagementSeed(authority, grant),
    proofs?.seeds,
    proofs?.candidate(command)
  );
  const seed = selectRuntimeSourceSeed(authority.profile, input.grant);
  assert.equal(seed.provider, 'opencode');
  if (seed.provider !== 'opencode') throw new Error('Original OpenCode seed unavailable');
  assert.equal(seed.nativeGeneration, 'v2');
  assert.equal(seed.protocolRevision, '2.1.4');
  assert.ok(seed.embedded);
  assert.equal(input.intent, 'configuration');
  assert.deepEqual(Object.keys(input.candidate).sort(), [
    'executable',
    'openCodeConfiguration',
    'openCodePreferences',
    'sourceKind',
  ]);
  assert.equal(input.candidate.sourceKind, 'captured');
  assert.deepEqual(input.candidate.executable, seed.executable);
  const configuration = input.candidate.openCodeConfiguration!;
  assert.equal(configuration.scope, input.grant.projectPath === null ? 'global' : 'project');
  let observedConfiguration = 'version' in configuration ? undefined : configuration;
  if ('version' in configuration) {
    // Archived reads retain the original protected receipt without consulting later file bytes.
    assert.equal(configuration.version, 2);
    assert.deepEqual(configuration.fingerprintKdf, command.selectionFingerprintKdf);
    if (verifyConfiguration) {
      const prepared = proofs?.configuration(command);
      assert.ok(prepared, 'live protected configuration requires its actual completed capture');
      const current = () => {
        proofs!.candidate(command);
        prepared.assertCurrent();
        return true;
      };
      const captured = captureOpenCodeConfigurationSource(
        seed,
        configuration,
        current,
        configuration.scope,
        undefined,
        prepared
      );
      // This read-only projection preserves the fixture's path/inline assertions, never a durable verifier.
      observedConfiguration = captureOpenCodeConfigurationSource(
        seed,
        undefined,
        () => captured.isCurrent(),
        configuration.scope
      ).reference;
      assert.equal(captured.isCurrent(), true);
    }
  } else if (verifyConfiguration) {
    assert.equal(captureOpenCodeConfigurationSource(seed, configuration).isCurrent(), true);
  }
  const expectedFiles = [
    join(seed.environment.HOME!, '.config'),
    seed.environment.XDG_CONFIG_HOME!,
  ].flatMap((directory) =>
    ['opencode.json', 'opencode.jsonc'].map((name) => join(directory, 'opencode', name))
  );
  if (configuration.scope === 'project')
    expectedFiles.push(join(seed.cwd, 'opencode.json'), join(seed.cwd, 'opencode.jsonc'));
  if (observedConfiguration) {
    assert.equal(observedConfiguration.inlineDigest, null);
    assert.deepEqual(
      observedConfiguration.files.map((row) => row.path),
      expectedFiles
    );
  }
  const preferences = input.candidate.openCodePreferences!;
  assert.ok(
    [null, 'test-local/TEST-model', 'test-local/TEST-project-model'].includes(
      preferences.defaultModelId
    )
  );
  assert.deepEqual(preferences.modelLimitOverrides, {});
  const profileId = 'runtime-source:' + command.revision;
  const profile = openCodeManagementProfileSchema.parse({
    ...applyOpenCodeRuntimeSource(seed, input.candidate),
    profileId,
    configRevision: profileId,
    executable: input.candidate.executable,
  });
  return {
    input,
    profile,
    evidence: {
      commandId: command.commandId,
      sourceId: command.sourceId,
      revision: command.revision,
      previousRevision: command.expectedRevision,
      profileId,
      configRevision: profileId,
      projectPath: input.grant.projectPath,
      defaultModelId: preferences.defaultModelId,
    },
  };
}

/**
 * Runtime source each original Settings effect runs under. Credential steps precede any project
 * selection. A global default is verified under the selected project's account scope (the Settings
 * connection token is bound to it); its preference is still published only to the global file.
 */
export function desktopV2ManagementStepSelection(root: string, step: DesktopV2ManagementStep) {
  if (step === 'reject-key' || step === 'connect-key') return { projectPath: null, defaultModelId: null };
  return {
    projectPath: join(root, 'workspace'),
    defaultModelId:
      step === 'global-default'
        ? null
        : step === 'project-test'
          ? 'test-local/TEST-project-model'
          : 'test-local/TEST-model',
  };
}

/** Join the original intent to its retained revision; a later current pointer cannot retarget it. */
export function bindDesktopV2ManagementReceipt(
  authority: DesktopV2ManagementAuthority,
  commands: readonly StoredManagementCommand[],
  receipt: StoredManagementCommand,
  step: DesktopV2ManagementStep,
  proofs?: DesktopV2ManagementSourceProofs
) {
  const sources = commands.filter(
    (row): row is StoredRuntimeSourceCommand =>
      row.kind === 'runtime.source' &&
      receipt.profileId === 'runtime-source:' + row.revision &&
      receipt.configRevision === 'runtime-source:' + row.revision
  );
  assert.equal(sources.length, 1, 'one original published source for this exact Settings receipt');
  const selected = readDesktopV2ManagementPublication(authority, sources[0]!, false, proofs);
  const expected = desktopV2ManagementStepSelection(authority.root, step);
  assert.equal(selected.evidence.projectPath, expected.projectPath);
  assert.equal(selected.evidence.defaultModelId, expected.defaultModelId);
  assert.equal(receipt.providerId, 'test-local');
  assert.ok(receipt.kind === 'credential.set' || receipt.kind === 'model.probe');
  return selected;
}

/** At final readback all records, including metadata publications, must be accounted for. */
export function assertDesktopV2ManagementSourceHistory(
  authority: DesktopV2ManagementAuthority,
  commands: readonly StoredManagementCommand[],
  rawIndex: unknown,
  verifyConfiguration = false,
  proofs?: DesktopV2ManagementSourceProofs
) {
  assert.ok(
    commands.every(
      (row) =>
        ['runtime.source', 'credential.set', 'model.probe'].includes(row.kind) && !row.resourceHeld
    )
  );
  const sourceCommands = commands.filter(
    (row): row is StoredRuntimeSourceCommand => row.kind === 'runtime.source'
  );
  const publications = sourceCommands.map((row) =>
    readDesktopV2ManagementPublication(authority, row, verifyConfiguration, proofs)
  );
  assert.ok(publications.length > 0 && publications.length <= 59);
  const { digest, ...body } = object(rawIndex);
  assert.equal(digest, runtimeDigest(body));
  assert.ok(body.schemaVersion === 1 || body.schemaVersion === 2);
  assert.deepEqual(Object.keys(body).sort(), ['current', 'records', 'schemaVersion']);
  const current = array(body.current).map((row) => {
    assert.deepEqual(Object.keys(row).sort(), ['commandId', 'revision', 'sourceId']);
    assert.ok(typeof row.commandId === 'string' && row.commandId.length > 0);
    assert.match(String(row.sourceId), /^[a-f0-9]{64}$/u);
    assert.match(String(row.revision), /^[a-f0-9]{64}$/u);
    return {
      commandId: row.commandId,
      sourceId: String(row.sourceId),
      revision: String(row.revision),
    };
  });
  const index =
    body.schemaVersion === 2
      ? {
          schemaVersion: 2 as const,
          records: array(body.records).map((row) =>
            Object.hasOwn(row, 'sourceIdentity')
              ? protectedRuntimeSourceRecordSchema.parse(row)
              : runtimeSourceRecordSchema.parse(row)
          ),
          current,
        }
      : {
          schemaVersion: 1 as const,
          records: array(body.records).map((row) => runtimeSourceRecordSchema.parse(row)),
          current,
        };
  const records = index.records;
  assert.equal(records.length, publications.length);
  assert.equal(new Set(records.map((row) => row.revision)).size, records.length);
  assert.equal(new Set(records.map((row) => row.commandId)).size, records.length);
  assert.equal(new Set(current.map((row) => row.sourceId)).size, current.length);
  for (const { revision, previousRevision, ...selection } of records)
    assert.equal(
      revision,
      Object.hasOwn(selection, 'sourceIdentity')
        ? protectedRuntimeSourceRevision({ expectedRevision: previousRevision, ...selection })
        : runtimeDigest({ previousRevision, ...selection })
    );
  assert.deepEqual(
    records.map((row) => row.commandId).sort(),
    sourceCommands.map((row) => row.commandId).sort()
  );
  validateRuntimeSourceHistory(index, {
    read: (commandId) => commands.find((row) => row.commandId === commandId),
  });
  for (const pointer of current)
    assert.equal(
      records.find((row) => row.revision === pointer.revision)?.commandId,
      pointer.commandId
    );
  return publications
    .map((row) => row.evidence)
    .sort((a, b) => a.commandId.localeCompare(b.commandId));
}
