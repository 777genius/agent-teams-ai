import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, mkdir, open, readFile, realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

import { FileRuntimeStore } from '../../packages/legacy-agent-host/dist/adapters/runtime/FileRuntimeStore.js';
import { readTeamHostProfile } from '../../packages/legacy-agent-host/dist/composition/readProfile.js';
import { fileDigest } from './desktop-file-digest.ts';

import type { TeamHostProfile } from '../../packages/legacy-agent-host/dist/composition/teamHostProfile.js';
import type { ClaudeMemberProfile } from '../../packages/legacy-agent-host/dist/composition/runtimeProfile.js';
import type { RuntimeBinding } from '../../packages/legacy-agent-host/dist/runtime/contracts.js';

/** Finite native SDK binaries already pinned by the frozen provider package closure. */
export function desktopClaudeSha256(): string {
  if (process.platform === 'darwin' && process.arch === 'arm64')
    return 'ea3ea3c08d2a9634a4651e687fcf900d410c489bce2b00f22bd7352b91ba704f';
  if (process.platform === 'linux' && process.arch === 'x64')
    return '86cb722ab68348877dba7971e4d0c659919e05e6228c05e006e83da320e656ef';
  throw new Error('Unqualified TEST Claude native tuple');
}

export interface DesktopCrossTeamSelection {
  node: string;
  executable: { path: string; sha256: string };
}

export interface DesktopTaskBoardPins {
  profileSha256: string;
  descriptorSha256: string;
}

const names = ['test-cross-alpha', 'test-cross-beta'] as const;
const labels = ['TEST Cross Alpha', 'TEST Cross Beta'] as const;
const row = (value: unknown): Record<string, unknown> => {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  return value as Record<string, unknown>;
};
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function samePackageFile(original: BigIntStats, current: BigIntStats): boolean {
  return (
    current.isFile() &&
    !current.isSymbolicLink() &&
    current.dev === original.dev &&
    current.ino === original.ino &&
    current.size === original.size &&
    current.mtimeNs === original.mtimeNs
  );
}

/** Read only one exact package leaf; an incomplete or oversized physical read refuses. */
async function readInstalledPackage(path: string): Promise<Record<string, unknown>> {
  assert.equal(await realpath(path), path);
  const original = await lstat(path, { bigint: true });
  assert.ok(original.isFile() && !original.isSymbolicLink());
  assert.ok(original.size >= 0n && original.size <= 65_536n);
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    assert.ok(samePackageFile(original, await file.stat({ bigint: true })));
    const bytes = Buffer.alloc(65_537);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await file.read(bytes, length, bytes.length - length, null);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    assert.ok(length <= 65_536);
    assert.equal(BigInt(length), original.size);
    assert.ok(samePackageFile(original, await file.stat({ bigint: true })));
    assert.ok(samePackageFile(original, await lstat(path, { bigint: true })));
    assert.equal(await realpath(path), path);
    return row(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)))
    );
  } finally {
    await file.close();
  }
}

/** Capture the original pinned input without starting the provider or importing its SDK. */
export async function selectDesktopCrossTeamExecutable(
  repo: string,
  mode: string
): Promise<DesktopCrossTeamSelection['executable']> {
  const emulatedOnly = process.env.LEGACY_DESKTOP_EMULATED_ONLY;
  assert.ok(emulatedOnly === undefined || emulatedOnly === '1');
  if (emulatedOnly === undefined) {
    const path = process.env.LEGACY_DESKTOP_CLAUDE_PATH;
    assert.ok(
      typeof path === 'string' && path.trim().length > 0,
      'the existing captured Claude native executable is required'
    );
    return { path, sha256: desktopClaudeSha256() };
  }
  assert.equal(mode, 'task-board-cross-team-ui');
  assert.equal(process.platform, 'linux');
  assert.equal(process.arch, 'x64');
  assert.equal(
    process.env.LEGACY_DESKTOP_CLAUDE_PATH,
    undefined,
    'emulated input selection cannot inherit a vendor executable'
  );
  const providerRoot = await realpath(
    join(repo, 'packages/legacy-agent-host/node_modules/@agent-teams/provider-implementations')
  );
  const provider = await readInstalledPackage(join(providerRoot, 'package.json'));
  assert.equal(provider.name, '@agent-teams/provider-implementations');
  assert.equal(row(provider.dependencies)['@anthropic-ai/claude-agent-sdk'], '0.3.305');
  const sdkRoot = await realpath(resolve(providerRoot, '../../@anthropic-ai/claude-agent-sdk'));
  const sdk = await readInstalledPackage(join(sdkRoot, 'package.json'));
  assert.equal(sdk.name, '@anthropic-ai/claude-agent-sdk');
  assert.equal(sdk.version, '0.3.305');
  assert.equal(
    row(sdk.optionalDependencies)['@anthropic-ai/claude-agent-sdk-linux-x64'],
    '0.3.305'
  );
  const nativeRoot = await realpath(resolve(sdkRoot, '../claude-agent-sdk-linux-x64'));
  const native = await readInstalledPackage(join(nativeRoot, 'package.json'));
  assert.equal(native.name, '@anthropic-ai/claude-agent-sdk-linux-x64');
  assert.equal(native.version, '0.3.305');
  assert.deepEqual(native.os, ['linux']);
  assert.deepEqual(native.cpu, ['x64']);
  assert.deepEqual(native.libc, ['glibc']);
  const path = join(nativeRoot, 'claude');
  await assertFile(path);
  const stat = await lstat(path);
  assert.ok(stat.size > 0 && stat.size <= 512 * 1024 * 1024);
  const sha256 = await fileDigest(path);
  assert.equal(sha256, desktopClaudeSha256());
  return { path, sha256 };
}

/** Only the two original Cross-Team leads acquire captured input policy. */
export function desktopCrossTeamProfiles(
  root: string,
  selection: DesktopCrossTeamSelection
): ClaudeMemberProfile[] {
  return names.map(
    (_, index): ClaudeMemberProfile => ({
      provider: 'claude',
      teamId: `TEST-cross-${index}`,
      memberId: 'lead',
      principalId: `TEST-cross-session-${index}`,
      sessionId: `TEST-cross-session-${index}`,
      generation: 1,
      configRevision: `TEST-cross-config-${index}`,
      cwd: join(root, 'workspace'),
      model: 'claude-sonnet-4-6',
      accountBinding: `TEST-CROSS-LOCALHOST-ONLY-${index}`,
      executable: { ...selection.executable },
      environment: {
        HOME: join(root, `cross-team-claude-${index}`, 'home'),
        CLAUDE_CONFIG_DIR: join(root, `cross-team-claude-${index}`, 'config'),
        TMPDIR: join(root, `cross-team-claude-${index}`, 'tmp'),
        PATH: dirname(selection.node) + ':/usr/bin:/bin',
        SHELL: '/bin/sh',
        ANTHROPIC_API_KEY: 'TEST-LOCALHOST-ONLY',
        ANTHROPIC_BASE_URL: 'http://127.0.0.1:9',
        ANTHROPIC_CUSTOM_MODEL_OPTION: 'claude-opus-4-6',
        ANTHROPIC_CUSTOM_MODEL_OPTION_NAME: 'Opus 4.6',
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
        CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
        DISABLE_AUTOUPDATER: '1',
        DISABLE_TELEMETRY: '1',
        DISABLE_ERROR_REPORTING: '1',
        NO_COLOR: '1',
      },
      nativeTools: [],
      autoAllowedTools: [],
      limits: {
        queuedInputs: 2,
        inputBytes: 8192,
        outputBytes: 1_000_000,
        outputEvents: 1500,
        pendingInteractions: 4,
        timeoutMs: 45_000,
      },
    })
  );
}

export function desktopCrossTeamDefinitions(profile: TeamHostProfile): TeamHostProfile['teams'] {
  const base = profile.teams[0];
  assert.ok(base);
  return names.map((name, index): TeamHostProfile['teams'][number] => {
    const binding = {
      backendId: profile.owner.ownerId,
      teamId: `TEST-cross-${index}`,
      teamName: name,
    };
    const scope = { ...base.scope, teamId: binding.teamId, runId: `TEST-cross-run-${index}` };
    return {
      binding,
      scope,
      members: [
        {
          name: 'team-lead',
          memberId: 'lead',
          role: 'lead',
          delivery: { ...binding, runId: scope.runId, memberId: 'lead', generation: '1' },
        },
      ],
      grants: [
        {
          principalId: 'TEST-human',
          memberName: 'user',
          permissions: ['read', 'message.write', 'task.write', 'admin'],
        },
        {
          principalId: `TEST-cross-session-${index}`,
          memberName: 'team-lead',
          permissions: ['read', 'task.write', 'message.write'],
        },
      ],
    };
  });
}

async function assertFile(path: string): Promise<void> {
  assert.equal(await realpath(path), path);
  const stat = await lstat(path);
  assert.ok(stat.isFile() && !stat.isSymbolicLink());
}

async function assertNode(
  profile: TeamHostProfile,
  descriptor: Record<string, unknown>,
  node: string
): Promise<void> {
  assert.ok(Array.isArray(descriptor.owners) && descriptor.owners.length === 1);
  const client = row(row(descriptor.owners[0]).profile);
  assert.equal(client.nodeExecutable, node);
  assert.equal(client.nodeSha256, profile.owner.nodeSha256);
  await assertFile(node);
  assert.equal(await fileDigest(node), profile.owner.nodeSha256);
}

async function assertSelection(
  profile: TeamHostProfile,
  descriptor: Record<string, unknown>,
  selection: DesktopCrossTeamSelection
): Promise<void> {
  await assertNode(profile, descriptor, selection.node);
  assert.equal(selection.executable.sha256, desktopClaudeSha256());
  await assertFile(selection.executable.path);
  assert.equal(await fileDigest(selection.executable.path), selection.executable.sha256);
}

const accountDirectories = (root: string) =>
  names.flatMap((_, index) => {
    const account = join(root, `cross-team-claude-${index}`);
    return [account, join(account, 'home'), join(account, 'config'), join(account, 'tmp')];
  });

/** Pre-start setup under the caller's existing writer lease; no provider is constructed. */
export async function prepareDesktopCrossTeamProfiles(
  root: string,
  profile: TeamHostProfile,
  descriptor: Record<string, unknown>,
  selection: DesktopCrossTeamSelection
): Promise<ClaudeMemberProfile[]> {
  await assertSelection(profile, descriptor, selection);
  for (const directory of accountDirectories(root)) {
    await mkdir(directory, { mode: 0o700 });
    assert.equal(await realpath(directory), directory);
  }
  return desktopCrossTeamProfiles(root, selection);
}

function assertScope(
  root: string,
  profile: TeamHostProfile,
  descriptor: Record<string, unknown>,
  node: string,
  profileSha256: string,
  hostBuildId: 'TEST-desktop-real-host' | 'TEST-desktop-diagnostic-host'
): void {
  const namespace = basename(root);
  const base = profile.teams[0];
  assert.ok(base && (base.members.length === 1 || base.members.length === 2));
  const members = [
    { memberId: 'alice-id', name: 'alice', role: 'member' },
    ...(base.members.length === 2
      ? [{ memberId: 'TEST-board-peer-id', name: 'board-peer', role: 'member' }]
      : []),
  ];
  const scope = {
    projectId: `TEST-project-${namespace}`,
    workspaceId: `TEST-workspace-${namespace}`,
    teamId: 'TEST-desktop-team',
    runId: `TEST-run-${namespace}`,
    memberId: 'human',
    generation: '1',
  };
  assert.deepEqual(profile.owner, {
    ownerId: `TEST-desktop-owner-${namespace}`,
    revision: 'TEST-desktop-revision-1',
    storageRoot: join(root, 'hoststore'),
    profileId: `TEST-desktop-profile-${namespace}`,
    protocolVersion: 1,
    buildId: hostBuildId,
    nodeSha256: profile.owner.nodeSha256,
    hostEntrySha256: profile.owner.hostEntrySha256,
  });
  assert.deepEqual(base, {
    scope,
    binding: {
      backendId: profile.owner.ownerId,
      teamId: scope.teamId,
      teamName: 'test-desktop-backend',
    },
    members,
    grants: [
      {
        principalId: 'TEST-human',
        memberName: 'user',
        permissions: ['read', 'task.write', 'message.write', 'admin'],
      },
    ],
  });
  if (profile.creation) {
    assert.ok(profile.runtime);
    assert.deepEqual(profile.creation, { contextIds: ['local'] });
  }
  const peers = profile.runtime ? desktopCrossTeamDefinitions(profile) : [];
  assert.deepEqual(profile, {
    schemaVersion: 1,
    owner: profile.owner,
    principalId: 'TEST-human',
    ...(profile.creation ? { creation: { contextIds: ['local'] } } : {}),
    ...(profile.runtime ? { runtime: profile.runtime } : {}),
    teams: [base, ...peers],
  });
  assert.ok(Array.isArray(descriptor.owners) && descriptor.owners.length === 1);
  const client = row(row(descriptor.owners[0]).profile);
  assert.equal(typeof client.hostEntry, 'string');
  const owner = { ownerId: profile.owner.ownerId, revision: profile.owner.revision };
  const originalHandle = {
    handleId: `TEST-desktop-handle-${namespace}`,
    owner,
    contextId: 'local',
    label: 'TEST private backend',
    members: members.map((member) => ({ memberId: member.memberId, label: member.name })),
    scope,
  };
  assert.deepEqual(descriptor, {
    schemaVersion: 1,
    defaultOwner: owner,
    ...(profile.creation ? { creation: { owner, contextIds: ['local'] } } : {}),
    owners: [
      {
        ...owner,
        storageRoot: profile.owner.storageRoot,
        profile: {
          profileId: profile.owner.profileId,
          nodeExecutable: node,
          nodeVersion: process.platform === 'linux' ? process.version : 'v24.21.0',
          nodeSha256: profile.owner.nodeSha256,
          hostEntry: client.hostEntry,
          hostEntrySha256: profile.owner.hostEntrySha256,
          expectedBuildId: profile.owner.buildId,
          cwd: join(root, 'workspace'),
          env: {
            HOME: join(root, 'home'),
            TMPDIR: join(root, 'tmp'),
            PATH: dirname(node) + ':/usr/bin:/bin',
            LEGACY_AGENT_HOST_PROFILE_PATH: join(root, 'host-profile.json'),
            LEGACY_AGENT_HOST_PROFILE_SHA256: profileSha256,
          },
          startupTimeoutMs: 60_000,
          requestTimeoutMs: 60_000,
          writeTimeoutMs: 5000,
          shutdownTimeoutMs: 10_000,
        },
      },
    ],
    handles: [
      originalHandle,
      ...peers.map((definition, index) => ({
        ...originalHandle,
        handleId: `TEST-cross-handle-${index}`,
        label: labels[index],
        scope: definition.scope,
        members: [{ memberId: 'lead', label: 'team-lead' }],
      })),
    ],
  });
}

/** Read-only member fences: absent metadata is never synthesized into a Runtime row. */
export function observeDesktopUnopenedCrossTeam(profile: TeamHostProfile) {
  if (!profile.runtime) return [];
  assert.equal(profile.runtime.members.length, 2);
  const store = new FileRuntimeStore(profile.owner.storageRoot);
  return profile.runtime.members.map((member, index) => {
    const binding: RuntimeBinding = {
      backendId: profile.owner.ownerId,
      teamId: `TEST-cross-${index}`,
      runId: `TEST-cross-run-${index}`,
      memberId: 'lead',
      generation: '1',
    };
    assert.equal(member.teamId, binding.teamId);
    return store.fenced(binding, (tx) => {
      const originals = tx.siblings();
      assert.ok(originals.length <= 1, 'no additional original member generation');
      const original = originals[0];
      if (!original) return { binding, record: null };
      assert.deepEqual(original.binding, binding);
      assert.equal(original.profileId, profile.owner.profileId);
      assert.ok(original.phase === 'unopened' || original.phase === 'closed');
      assert.equal(original.config, null);
      assert.equal(original.openFingerprint, null);
      assert.equal(original.custody, 'released');
      assert.equal(original.nativeReady, false);
      assert.equal(original.sessionRef, undefined);
      assert.equal(original.control, undefined);
      assert.deepEqual(original.interactions, []);
      for (const input of original.inputs) {
        assert.ok(input.phase === 'admitted' || input.phase === 'cancelled');
        assert.equal(input.terminal, undefined);
      }
      return {
        binding,
        record: {
          phase: original.phase,
          sealed: original.sealed,
          config: original.config,
          openFingerprint: original.openFingerprint,
          custody: original.custody,
          nativeReady: original.nativeReady,
          admitted: original.inputs.filter((input) => input.phase === 'admitted').length,
          cancelled: original.inputs.filter((input) => input.phase === 'cancelled').length,
        },
      };
    });
  });
}

/** Exactly the original board fixture, optionally with its two unopened Cross-Team leads. */
export async function readDesktopTaskBoardFixture(
  root: string,
  evidence: Record<string, unknown>,
  requireCrossTeam = false
) {
  assert.equal(await realpath(root), root);
  assert.match(basename(root), /^TEST-desktop-backend-/);
  const pins = row(evidence.pins),
    paths = row(evidence.paths);
  assert.ok(typeof paths.node === 'string');
  const node = paths.node;
  assert.ok(typeof pins.profileSha256 === 'string');
  assert.ok(typeof pins.descriptorSha256 === 'string');
  assert.match(pins.profileSha256, /^[a-f0-9]{64}$/);
  assert.match(pins.descriptorSha256, /^[a-f0-9]{64}$/);
  const profilePath = join(root, 'host-profile.json');
  const descriptorPath = join(root, 'desktop-descriptor.json');
  const profile = readTeamHostProfile(profilePath, pins.profileSha256);
  const descriptorBytes = await readFile(descriptorPath);
  assert.equal(hash(descriptorBytes), pins.descriptorSha256);
  const descriptor = row(JSON.parse(descriptorBytes.toString('utf8')));
  const hostBuildId =
    evidence.hostBuildId === undefined ? 'TEST-desktop-real-host' : evidence.hostBuildId;
  assert.ok(
    hostBuildId === 'TEST-desktop-real-host' || hostBuildId === 'TEST-desktop-diagnostic-host'
  );
  if (hostBuildId === 'TEST-desktop-diagnostic-host') {
    assert.equal(requireCrossTeam, false);
    assert.equal(profile.runtime, undefined);
  }
  assertScope(root, profile, descriptor, node, pins.profileSha256, hostBuildId);
  if (requireCrossTeam) assert.ok(profile.runtime, 'the original two target policies are required');
  if (profile.runtime) {
    const selected = profile.runtime.members[0];
    assert.ok(selected && selected.provider === 'claude');
    const selection = { node, executable: selected.executable };
    assert.deepEqual(profile.runtime, { members: desktopCrossTeamProfiles(root, selection) });
    await assertSelection(profile, descriptor, selection);
    for (const directory of accountDirectories(root)) {
      const stat = await lstat(directory);
      assert.ok(stat.isDirectory() && !stat.isSymbolicLink());
      assert.equal(await realpath(directory), directory);
    }
  } else {
    await assertNode(profile, descriptor, node);
  }
  assert.equal(await fileDigest(profilePath), pins.profileSha256);
  assert.equal(await fileDigest(descriptorPath), pins.descriptorSha256);
  return { profile, descriptor, unopenedRuntime: observeDesktopUnopenedCrossTeam(profile) };
}
