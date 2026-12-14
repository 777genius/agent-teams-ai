// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { teamHostProfileSchema } from '@agent-teams/legacy-agent-host/team-host';
import { afterEach, expect, it, vi } from 'vitest';

import { ownerKey } from '../../../src/features/agent-backend/main/application/backendBinding';
import { BackendOwnerRouter } from '../../../src/features/agent-backend/main/application/BackendOwnerRouter';
import { createOriginalHostTeamOperations } from '../../../src/features/agent-backend/main/composition/createOriginalHostTeamOperations';
import { assertHostOpenCodeArtifactOwner } from '../../../src/features/agent-backend/main/infrastructure/assertHostOpenCodeArtifactOwner';
import { CapturedHostClient } from '../../../src/features/agent-backend/main/infrastructure/CapturedHostClient';
import { FileHandleBindingStore } from '../../../src/features/agent-backend/main/infrastructure/FileHandleBindingStore';
import { loadRetainedDesktopBackendDescriptor } from '../../../src/features/agent-backend/main/infrastructure/loadDesktopBackendDescriptor';
import {
  buildHostDescriptor,
  buildHostProfile,
} from '../../../src/main/composition/buildHostProfile';

import type { HostTeamOperation } from '../../../src/features/agent-backend/main/application/HostTeamOperations';
import type { DesktopBackendCompositionContext } from '../../../src/features/agent-backend/main/composition/DesktopBackendCompositionContext';
import type { HostProfileFacts } from '../../../src/main/composition/buildHostProfile';
import type { TeamHostProfile } from '@agent-teams/legacy-agent-host/team-host';

const roots: string[] = [];
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** Real retained descriptor/profile files and constructor-only clients; no process starts. */
async function fixture(change?: (profile: TeamHostProfile) => void) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-host-artifact-owner-')));
  roots.push(root);
  const configHome = join(root, 'private-config');
  await mkdir(configHome);
  const environment = {
    HOME: root,
    PATH: '/TEST/bin',
    XDG_CONFIG_HOME: configHome,
    XDG_DATA_HOME: join(root, 'data'),
    XDG_CACHE_HOME: join(root, 'cache'),
    OPENCODE_DISABLE_PROJECT_CONFIG: '1',
  };
  const facts: HostProfileFacts = {
    ownerId: 'TEST-owner',
    ownerRevision: 'TEST-revision',
    storageRoot: root,
    profileId: 'TEST-profile',
    buildId: 'TEST-build',
    principalId: 'TEST-human',
    node: { path: join(root, 'node'), sha256: '1'.repeat(64), version: 'v24.21.0' },
    hostEntry: { path: join(root, 'cli.js'), sha256: '2'.repeat(64) },
    cwd: root,
    contextIds: ['TEST-context'],
    claude: {
      executable: { path: join(root, 'claude'), sha256: '3'.repeat(64) },
      sdkRevision: '0.3.305',
      environment: { HOME: root, PATH: '/TEST/bin' },
      model: 'TEST-model',
      accountBinding: 'TEST-account',
    },
    opencode: {
      executable: { path: join(root, 'opencode'), sha256: '4'.repeat(64) },
      protocolRevision: '1.19.5',
      environment,
      providerId: 'TEST-provider',
      model: 'TEST-model',
      accountBinding: 'TEST-opencode-account',
      memberEndpoint: 'http://127.0.0.1:41001',
      managementEndpoint: 'http://127.0.0.1:41002',
    },
  };
  const profile = teamHostProfileSchema.parse(buildHostProfile(facts));
  change?.(profile);
  const profilePath = join(root, 'profile.json');
  const profileBytes = JSON.stringify(profile);
  await writeFile(profilePath, profileBytes, { mode: 0o600 });
  const raw = buildHostDescriptor(facts, { path: profilePath, sha256: hash(profileBytes) });
  const descriptorPath = join(root, 'descriptor.json');
  const descriptorBytes = JSON.stringify(raw);
  await writeFile(descriptorPath, descriptorBytes, { mode: 0o600 });
  const selection = { path: descriptorPath, sha256: hash(descriptorBytes) };
  const retained = await loadRetainedDesktopBackendDescriptor(selection);
  const descriptor = retained.descriptor;
  const owner = descriptor.owners[0];
  const client = new CapturedHostClient(owner.profile);
  const start = vi.spyOn(client, 'start');
  const captured = { ...owner, client };
  const clients = new Map([[ownerKey(owner), captured]]);
  const router = new BackendOwnerRouter(new FileHandleBindingStore(join(root, 'bindings')));
  router.registerOwner(captured);
  router.setDefault(owner);
  const definition = {
    handleId: 'TEST-handle',
    contextId: 'TEST-context',
    owner,
    label: 'TEST-team',
    members: [{ memberId: 'TEST-member', label: 'TEST-member' }],
    scope: {
      projectId: 'TEST-project',
      workspaceId: 'TEST-workspace',
      teamId: 'TEST-team',
      runId: 'TEST-run',
      memberId: 'TEST-member',
      generation: 1,
    },
  };
  const state = { sealed: false, authorized: true };
  const context: DesktopBackendCompositionContext = {
    get sealed() {
      return state.sealed;
    },
    state: 'ready',
    descriptor,
    retainedDescriptor: retained,
    router,
    clients,
    options: { descriptor: selection, bindingDirectory: join(root, 'bindings') },
    hostClientOptions: () => ({}),
    initialize: async () => undefined,
    definitions: () => [definition],
    authorizeHandle: (contextId, handle) =>
      state.authorized &&
      contextId === definition.contextId &&
      handle.handleId === definition.handleId,
  };
  const operation: HostTeamOperation = {
    ownerResourceRef: router.ownerDisplayRef(owner),
    contextId: 'TEST-context',
    commandId: 'TEST-command',
    method: 'team.creation.prepare',
    payload: {},
  };
  const assert = (input = operation) => assertHostOpenCodeArtifactOwner(context, input, configHome);
  return {
    root,
    configHome,
    profilePath,
    descriptorPath,
    client,
    context,
    operation,
    definition,
    state,
    start,
    assert,
  };
}

it('qualifies the original creation and saved-team owner without starting a Host', async () => {
  const f = await fixture();
  f.assert();
  f.assert({ ...f.operation, handle: { handleId: f.definition.handleId } });
  expect(f.start).not.toHaveBeenCalled();
});

it('keeps an unrelated OpenCode account out of the selected native artifact destination', async () => {
  const f = await fixture((profile) => {
    const native = profile.runtime!.providerTemplates!.find((row) => row.provider === 'opencode')!;
    const management = profile.management!.find((row) => row.provider === 'opencode')!;
    const other = {
      ...structuredClone(native),
      accountBinding: 'TEST-unrelated-account',
      environment: { ...native.environment, XDG_CONFIG_HOME: '/TEST/unrelated-config' },
    };
    profile.management!.push({
      ...structuredClone(management),
      profileId: 'TEST-unrelated-management',
      accountBinding: other.accountBinding,
      environment: other.environment,
    });
    profile.runtime!.accountTemplates = [
      { profileId: management.profileId, template: structuredClone(native) },
      { profileId: 'TEST-unrelated-management', template: other },
    ];
  });
  f.assert();
  const profile = teamHostProfileSchema.parse(JSON.parse(await readFile(f.profilePath, 'utf8')));
  const nativeProfileId = profile.management!.find((row) => row.provider === 'opencode')!.profileId;
  f.assert({ ...f.operation, payload: { managementProfileId: nativeProfileId } });
  for (const managementProfileId of ['TEST-unrelated-management', 'TEST-unknown-management'])
    expect(() => f.assert({ ...f.operation, payload: { managementProfileId } })).toThrow(
      'Backend routing: hold'
    );
  // An opaque saved handle must not silently select the default over a captured account slot.
  expect(() => f.assert({ ...f.operation, handle: { handleId: f.definition.handleId } })).toThrow(
    'Backend routing: hold'
  );
  expect(f.start).not.toHaveBeenCalled();
});

it('retains actual inline environments and the original profile guard for later artifact publication', async () => {
  const inline = JSON.stringify({
    provider: { 'gateway-test': { options: { baseURL: 'https://captured.example' } } },
  });
  const f = await fixture((profile) => {
    profile.runtime!.providerTemplates!.find(
      (entry) => entry.provider === 'opencode'
    )!.environment.OPENCODE_CONFIG_CONTENT = inline;
  });
  const operations = createOriginalHostTeamOperations(
    f.context,
    async () => {
      throw new Error('No registry capture is needed');
    },
    { invalidate: () => undefined }
  );
  const authority = await operations.assertOpenCodeArtifacts(f.operation, f.configHome, {
    isCurrent: () => true,
  });
  expect(
    authority.environments.some((environment) => environment.OPENCODE_CONFIG_CONTENT === inline)
  ).toBe(true);
  expect(Object.isFrozen(authority.environments)).toBe(true);
  expect(() => authority.assertCurrent()).not.toThrow();
  await writeFile(f.profilePath, `${await readFile(f.profilePath, 'utf8')}\n`);
  expect(() => authority.assertCurrent()).toThrow('Backend routing: hold');
  expect(f.start).not.toHaveBeenCalled();
});

it('rejects foreign owners, contexts, handles, revoked scope and a different artifact directory', async () => {
  const f = await fixture();
  for (const input of [
    { ...f.operation, ownerResourceRef: 'TEST-foreign-owner' },
    { ...f.operation, contextId: 'TEST-foreign-context' },
    { ...f.operation, handle: { handleId: 'TEST-foreign-handle' } },
    {
      ...f.operation,
      contextId: 'TEST-foreign-context',
      handle: { handleId: f.definition.handleId },
    },
  ])
    expect(() => f.assert(input)).toThrow('Backend routing: hold');
  expect(() => assertHostOpenCodeArtifactOwner(f.context, f.operation, f.root)).toThrow(
    'Backend routing: hold'
  );
  expect(() =>
    assertHostOpenCodeArtifactOwner(f.context, f.operation, f.configHome, {
      isCurrent: () => false,
    })
  ).toThrow('Backend routing: forbidden');
  f.assert();
  f.state.authorized = false;
  expect(() => f.assert({ ...f.operation, handle: { handleId: f.definition.handleId } })).toThrow(
    'Backend routing: hold'
  );
  f.state.sealed = true;
  expect(f.assert).toThrow('Backend routing: hold');
  expect(f.start).not.toHaveBeenCalled();
});

it.each([
  'template',
  'management',
  'member',
  'explicit',
  'directory',
  'project',
  'case-shadow',
  'creation',
])('rejects an original profile whose %s source can bypass the private artifacts', async (kind) => {
  const f = await fixture((profile) => {
    const template = profile.runtime!.providerTemplates!.find(
      (row) => row.provider === 'opencode'
    )!;
    const management = profile.management!.find((row) => row.provider === 'opencode')!;
    if (kind === 'template') template.environment.XDG_CONFIG_HOME = '/TEST-other';
    if (kind === 'management') management.environment.XDG_CONFIG_HOME = '/TEST-other';
    if (kind === 'member')
      profile.runtime!.members.push({
        ...template,
        memberId: 'TEST-fixed-member',
        environment: { ...template.environment, XDG_CONFIG_HOME: '/TEST-other' },
      });
    if (kind === 'explicit') template.environment.OPENCODE_CONFIG = '/TEST-other/config.json';
    if (kind === 'directory') template.environment.OPENCODE_CONFIG_DIR = '/TEST-other';
    if (kind === 'project') template.environment.OPENCODE_DISABLE_PROJECT_CONFIG = '0';
    if (kind === 'case-shadow') template.environment.xdg_config_home = '/TEST-other';
    if (kind === 'creation') profile.creation = { contextIds: ['TEST-other'] };
  });
  expect(f.assert).toThrow('Backend routing: hold');
  expect(f.start).not.toHaveBeenCalled();
});

it.each(['profile', 'descriptor'])(
  'retains physical %s identity and refuses equal-byte replacement or later restoration',
  async (kind) => {
    const f = await fixture();
    f.assert();
    const path = kind === 'profile' ? f.profilePath : f.descriptorPath;
    const original = await readFile(path);
    await rename(path, path + '.original');
    await writeFile(path, original, { mode: 0o600 });
    expect(f.assert).toThrow('Backend routing: hold');
    await rm(path);
    await rename(path + '.original', path);
    expect(f.assert).toThrow('Backend routing: hold');
    expect(f.start).not.toHaveBeenCalled();
  }
);
