// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { teamHostProfileSchema } from '@agent-teams/legacy-agent-host/team-host';
import { afterEach, expect, it, vi } from 'vitest';

import { DesktopBackendManagementTargets } from '../../../src/features/agent-backend/main/composition/DesktopBackendManagementTargets';
import { loadRetainedDesktopBackendDescriptor } from '../../../src/features/agent-backend/main/infrastructure/loadDesktopBackendDescriptor';
import {
  buildHostDescriptor,
  buildHostProfile,
} from '../../../src/main/composition/buildHostProfile';
import { captureRuntimeInstallation } from '../../../src/main/composition/captureRuntimeInstallation';
import { createDesktopProviderStatusPort } from '../../../src/main/composition/createDesktopProviderStatusPort';

import type { DesktopBackendCompositionContext } from '../../../src/features/agent-backend/main/composition/DesktopBackendCompositionContext';
import type { HostProfileFacts } from '../../../src/main/composition/buildHostProfile';

const roots: string[] = [];
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** Real retained profile/descriptor with the computer account plus the Agent Teams saved account. */
async function twoConnectedAccounts() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-opencode-read-account-')));
  roots.push(root);
  const account = (kind: 'native' | 'managed') => ({
    executable: { path: join(root, 'opencode'), sha256: '4'.repeat(64) },
    protocolRevision: '1.19.5',
    environment: {
      HOME: root,
      PATH: '/TEST/bin',
      XDG_CONFIG_HOME: join(root, kind, 'config'),
      XDG_DATA_HOME: join(root, kind, 'data'),
      XDG_CACHE_HOME: join(root, kind, 'cache'),
    },
    providerId: 'TEST-provider',
    model: 'TEST-model',
    accountBinding: `TEST-${kind}-account`,
    profileId: `TEST-${kind}-management`,
    label: kind === 'native' ? 'OpenCode on this computer' : 'Saved in Agent Teams',
    connected: true,
    credentialSource: kind === 'native' ? ('native' as const) : ('app-managed' as const),
    memberEndpoint: `http://127.0.0.1:${kind === 'native' ? 41001 : 41003}`,
    managementEndpoint: `http://127.0.0.1:${kind === 'native' ? 41002 : 41004}`,
  });
  const accounts = [account('native'), account('managed')];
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
    contextIds: ['local'],
    // Same shape as prepareHostSelection: the first discovered account is the profile default.
    opencode: accounts[0],
    opencodeAccounts: accounts,
  };
  const profileBytes = JSON.stringify(teamHostProfileSchema.parse(buildHostProfile(facts)));
  const profilePath = join(root, 'profile.json');
  await writeFile(profilePath, profileBytes, { mode: 0o600 });
  const descriptorBytes = JSON.stringify(
    buildHostDescriptor(facts, { path: profilePath, sha256: hash(profileBytes) })
  );
  const descriptorPath = join(root, 'descriptor.json');
  await writeFile(descriptorPath, descriptorBytes, { mode: 0o600 });
  const selection = { path: descriptorPath, sha256: hash(descriptorBytes) };
  const retained = await loadRetainedDesktopBackendDescriptor(selection);
  const context: DesktopBackendCompositionContext = {
    descriptor: retained.descriptor,
    retainedDescriptor: retained,
    state: 'ready',
    sealed: false,
    router: undefined,
    clients: new Map(),
    options: { descriptor: selection, bindingDirectory: join(root, 'bindings') },
    hostClientOptions: () => ({}),
    initialize: () => Promise.resolve(),
    definitions: () => [],
    authorizeHandle: () => false,
  };
  const targets = new DesktopBackendManagementTargets(context);
  const selected = (row: { profileId: string } | undefined) => {
    throw new Error(`TEST-selected:${row?.profileId}`);
  };
  vi.spyOn(targets, 'captureSourceTarget').mockImplementation((row) =>
    Promise.resolve().then(() => selected(row))
  );
  vi.spyOn(targets, 'captureCurrentManagementTarget').mockImplementation((row) =>
    Promise.resolve().then(() => selected(row))
  );
  const port = createDesktopProviderStatusPort({
    feature: {
      captureProviderManagement: (...args) => targets.captureSelectedManagement(...args),
      captureRuntimeSources: (...args) => targets.captureRuntimeSources(...args),
      captureOpenCodeReadAccount: (...args) => targets.accounts.readToken(...args),
      readRuntimeHealth: () => Promise.resolve({ buildId: 'TEST-build' }),
    },
    captureSelection: () => ({ contextId: 'local', isCurrent: () => true }),
    isCurrent: () => true,
  });
  return { targets, port, context };
}

it('reads status and models through the saved Agent Teams account when two OpenCode accounts are connected', async () => {
  const { targets, port, context } = await twoConnectedAccounts();
  const guard = { isCurrent: () => true };
  const choices = await targets.accounts.list('local', null, guard);
  expect(choices.map((choice) => [choice.label, choice.connected])).toEqual([
    ['OpenCode on this computer', true],
    ['Saved in Agent Teams', true],
  ]);
  // Read-only status and catalog reads use the saved Agent Teams data home, like the legacy
  // runtime, instead of refusing; the profile's launch default stays the computer account.
  await expect(port.readOpenCodeRuntimeStatus!()).rejects.toThrow(
    'TEST-selected:TEST-managed-management'
  );
  // Model catalog failures are reported as a provider failure; the selected account is the proof.
  await port.getProviderStatus('opencode');
  expect(targets.captureCurrentManagementTarget).toHaveBeenLastCalledWith(
    expect.objectContaining({ profileId: 'TEST-managed-management' }),
    expect.anything()
  );
  // Skills user roots follow the computer account's real HOME, not the private Agent Teams HOME.
  await expect(targets.captureSkillsManagement('local', null, guard)).rejects.toThrow(
    'TEST-selected:TEST-native-management'
  );
  // A retained profile keeps its saved default template (the computer account).
  const descriptorRows = context.descriptor!.management!.filter(
    (row) => row.runtimeId === 'opencode'
  );
  expect(targets.accounts.defaultRow(descriptorRows)?.profileId).toBe('TEST-native-management');
  // With the account choice hidden, binding paths (Create, install, provider changes) use the
  // saved Agent Teams account too, like the single data home on main.
  expect(choices.map((choice) => choice.preferred)).toEqual([undefined, true]);
  expect((await targets.accounts.select('local', null, guard)).row.profileId).toBe(
    'TEST-managed-management'
  );
  await expect(targets.captureRuntimeSources('local', null, 'opencode', guard)).rejects.toThrow(
    'TEST-selected:TEST-managed-management'
  );
  await expect(
    targets.creationAccounts.bind(
      'local',
      'TEST-create',
      {
        teamName: 'TEST-team',
        providerId: 'opencode',
        cwd: join(tmpdir(), 'TEST-project'),
        members: [],
      },
      guard
    )
  ).rejects.toThrow('TEST-selected:TEST-managed-management');
  // An explicit account choice still wins over the default.
  const computer = choices.find((choice) => choice.label === 'OpenCode on this computer')!;
  await expect(
    port.readOpenCodeRuntimeStatus!({ connectionContextToken: computer.connectionContextToken })
  ).rejects.toThrow('TEST-selected:TEST-native-management');
});

it('refreshes and installs for the account the global status shows when no account is chosen', async () => {
  const { targets } = await twoConnectedAccounts();
  const guard = { isCurrent: () => true };
  const feature = {
    runtimeInstallationMode: (...args: Parameters<typeof targets.runtimeInstallationMode>) =>
      targets.runtimeInstallationMode(...args),
    captureRuntimeSources: (...args: Parameters<typeof targets.captureRuntimeSources>) =>
      targets.captureRuntimeSources(...args),
    captureOpenCodeReadAccount: (...args: Parameters<typeof targets.accounts.readToken>) =>
      targets.accounts.readToken(...args),
    initializeFirstSelection: vi.fn(),
  };
  const context = { contextId: 'local', isCurrent: () => true };
  // The dashboard and model selector Refresh/Install send no account.
  const scope = await captureRuntimeInstallation(feature, context, () => true, 'opencode');
  if (scope.kind !== 'captured') throw new Error('Expected captured installation');
  await expect(scope.captureSources()).rejects.toThrow('TEST-selected:TEST-managed-management');
  // An explicit account still selects exactly that account.
  const computer = (await targets.accounts.list('local', null, guard)).find(
    (choice) => choice.label === 'OpenCode on this computer'
  )!;
  const scoped = await captureRuntimeInstallation(feature, context, () => true, 'opencode', {
    connectionContextToken: computer.connectionContextToken,
  });
  if (scoped.kind !== 'captured') throw new Error('Expected captured installation');
  await expect(scoped.captureSources()).rejects.toThrow('TEST-selected:TEST-native-management');
});
