// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { captureProfileOriginal } from '@agent-teams/legacy-agent-host/owned-process/captured-profile';
import { teamHostProfileSchema } from '@agent-teams/legacy-agent-host/team-host';
import { prepareHostSelection } from '@main/composition/prepareHostSelection';
import { setClaudeBasePathOverride } from '@main/utils/pathDecoder';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import lock from '../../../legacy-host.lock.json';

let root: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-host-restart-')));
  for (const key of ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME'])
    vi.stubEnv(key, join(root, key));
  vi.stubEnv('CLAUDE_MULTIMODEL_DATA_HOME', join(root, 'managed'));
  mkdirSync(join(root, 'managed', 'opencode'), { recursive: true });
  writeFileSync(join(root, 'managed', 'opencode', 'auth.json'), JSON.stringify({
    'kimi-code-plan': { type: 'api', key: 'TEST-private' },
  }), { mode: 0o600 });
  writeFileSync(join(root, 'managed', 'opencode', 'global-runtime-preferences.json'), JSON.stringify({
    defaultModelId: 'kimi-code-plan/kimi-for-coding',
  }), { mode: 0o600 });
  writeFileSync(join(root, 'inert-native'), 'TEST no native execution');
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true }); });

function prepare(metadata: unknown, claude = false) {
  const nodePath =
    process.env.AGENT_BACKEND_TEST_NODE ??
    (process.versions.node.startsWith('24.')
      ? process.execPath
      : join(
          process.cwd(),
          'resources',
          'legacy-agent-host',
          'node',
          `v${lock.nodeVersion}`,
          `${process.platform}-${process.arch}`,
          process.platform === 'win32' ? 'node.exe' : 'node'
        ));
  return prepareHostSelection({
    userDataPath: join(root, 'userdata'), homeDir: root, nodePath,
    hostEntryPath: join(root, 'inert-native'), opencodePath: join(root, 'inert-native'),
    opencodeProtocolRevision: '1.19.4',
    ...(claude ? { claudePath: join(root, 'inert-native') } : {}),
    openCodePublicProviders: { 'kimi-code-plan': {
      npm: '@ai-sdk/openai-compatible', options: { baseURL: 'https://api.kimi.ai/coding/v1' },
      models: { 'kimi-for-coding': metadata },
    } },
  });
}
function read(selection: { path: string }) {
  const descriptor = JSON.parse(readFileSync(selection.path, 'utf8'));
  const path = descriptor.owners[0].profile.env.LEGACY_AGENT_HOST_PROFILE_PATH as string;
  return { descriptor, path, profile: teamHostProfileSchema.parse(JSON.parse(readFileSync(path, 'utf8'))) };
}

it('reclaims a dead selection-lock owner without leaving a stale directory', () => {
  const lockPath = join(root, 'userdata', 'agent-backend', 'host', '.selection.lock');
  mkdirSync(lockPath, { recursive: true, mode: 0o700 });
  const owner = spawnSync(process.execPath, ['-e', 'process.exit(0)'], {
    cwd: root, env: {}, stdio: 'ignore', timeout: 5_000,
  });
  expect(owner.error).toBeUndefined();
  expect(owner.status).toBe(0);
  expect(owner.pid).toBeGreaterThan(0);
  writeFileSync(join(lockPath, 'owner'), String(owner.pid), { mode: 0o600 });

  prepare({});

  expect(existsSync(lockPath)).toBe(false);
});

it('reopens unchanged after public catalog compaction without invalidating original profile pins or source seeds', () => {
  const first = prepare({ name: 'Public model', limit: { context: 100_000, output: 10_000 }, tool_call: true });
  const original = read(first);
  const profilePin = captureProfileOriginal({ path: original.path,
    sha256: original.descriptor.owners[0].profile.env.LEGACY_AGENT_HOST_PROFILE_SHA256, role: 'host-profile' });
  const second = prepare({});
  expect(second).toEqual(first);
  expect(read(second).profile).toEqual(original.profile);
  expect(() => profilePin.assertCurrent()).not.toThrow();
  expect(prepare({ name: 'New catalog display name', limit: { context: 200_000, output: 20_000 } })).toEqual(first);
});

it('archives fixed-file originals before migration and appends a new runtime without moving old raw slots', () => {
  const first = prepare({ name: 'Original catalog model' });
  const original = read(first);
  const hostRoot = join(root, 'userdata', 'agent-backend', 'host');
  const oldProfile = join(hostRoot, 'host-profile.json');
  const oldDescriptor = join(hostRoot, 'host-descriptor.json');
  const bytes = readFileSync(original.path, 'utf8');
  writeFileSync(oldProfile, bytes, { mode: 0o600 });
  original.descriptor.owners[0].profile.env.LEGACY_AGENT_HOST_PROFILE_PATH = oldProfile;
  const descriptorBytes = JSON.stringify(original.descriptor);
  writeFileSync(oldDescriptor, descriptorBytes, { mode: 0o600 });
  unlinkSync(join(hostRoot, 'current-selection.json'));
  const migrated = prepare({});
  expect(read(migrated).profile).toEqual(original.profile);
  expect(readFileSync(oldProfile, 'utf8')).toBe(bytes);
  expect(readFileSync(oldDescriptor, 'utf8')).toBe(descriptorBytes);
  expect(read(migrated).path).toBe(oldProfile);
  expect(readFileSync(read(migrated).path, 'utf8')).toBe(bytes);
  const archivedProfile = join(
    hostRoot,
    'snapshots',
    `profile-${createHash('sha256').update(bytes).digest('hex')}.json`
  );
  expect(readFileSync(archivedProfile, 'utf8')).toBe(bytes);
  const appended = read(prepare({}, true));
  expect(appended.profile.runtime!.providerTemplates!.map((row) => row.provider)).toEqual(['opencode', 'claude']);
  expect(appended.profile.runtime!.providerTemplates![0]).toEqual(original.profile.runtime!.providerTemplates![0]);
  expect(appended.profile.runtime!.accountTemplates).toEqual(original.profile.runtime!.accountTemplates);
  expect(readFileSync(oldProfile, 'utf8')).toBe(bytes);
  expect(readFileSync(oldDescriptor, 'utf8')).toBe(descriptorBytes);
});

it('holds only a removed managed account across cold preparation and restores its original selection', () => {
  const first = prepare({}, true);
  const original = read(first);
  const authPath = join(root, 'managed', 'opencode', 'auth.json');
  const auth = readFileSync(authPath);
  unlinkSync(authPath);
  const removed = prepare({}, true);
  const managed = original.profile.management!.find((row) =>
    row.provider === 'opencode' && row.credentialSource === 'app-managed'
  )!;
  expect(removed.accountSettingsChanged).toEqual([
    { profileId: managed.profileId, reason: 'account-roots', blocked: true },
  ]);
  const held = read(removed);
  expect(held.profile).toEqual(original.profile);
  expect(held.descriptor.management.find((row: { profileId: string }) => row.profileId === managed.profileId))
    .toMatchObject({ hasSavedConnections: false });
  expect(prepare({}, true)).toEqual(removed);
  writeFileSync(authPath, auth, { mode: 0o600 });
  expect(prepare({}, true)).toEqual(first);
});

it('limits changed account roots to a scoped notice without replacing the last selected original', () => {
  const first = prepare({});
  const pointer = join(root, 'userdata', 'agent-backend', 'host', 'current-selection.json');
  const bytes = readFileSync(pointer, 'utf8');
  vi.stubEnv('XDG_DATA_HOME', join(root, 'different-account'));
  expect(prepare({})).toMatchObject({ ...first, accountSettingsChanged: [{ reason: 'account-roots', blocked: true }] });
  expect(readFileSync(pointer, 'utf8')).toBe(bytes);
  expect(read(first).profile.management).toHaveLength(2);
  const oldManaged = read(first).descriptor.management.find((row: { profileId: string }) => row.profileId.includes('managed-management'));
  const changedManaged = join(root, 'different-managed');
  mkdirSync(join(changedManaged, 'opencode'), { recursive: true });
  writeFileSync(join(changedManaged, 'opencode', 'auth.json'), JSON.stringify({
    'kimi-code-plan': { type: 'api', key: 'TEST-different-account' },
  }), { mode: 0o600 });
  vi.stubEnv('CLAUDE_MULTIMODEL_DATA_HOME', changedManaged);
  const appended = read(prepare({}, true));
  expect(appended.descriptor.management.find((row: { profileId: string }) => row.profileId === oldManaged.profileId))
    .toEqual(oldManaged);
});

it('captures an explicit Claude namespace only in its own new provider seeds', () => {
  const configuredRoot = join(root, 'configured-claude');
  mkdirSync(configuredRoot, { recursive: true, mode: 0o700 });
  setClaudeBasePathOverride(configuredRoot);
  try {
    const original = read(prepare({}, true)).profile;
    const management = original.management!.find((row) => row.provider === 'claude');
    const template = original.runtime!.providerTemplates!.find((row) => row.provider === 'claude');
    expect(management).toMatchObject({
      configNamespace: 'custom-directory',
      environment: { CLAUDE_CONFIG_DIR: configuredRoot },
    });
    expect(template).toMatchObject({
      configNamespace: 'custom-directory',
      environment: { CLAUDE_CONFIG_DIR: configuredRoot },
    });
    for (const row of original.management!.filter((row) => row.provider !== 'claude'))
      expect(row.environment.CLAUDE_CONFIG_DIR).toBeUndefined();
    expect(read(prepare({}, true)).profile).toEqual(original);
  } finally {
    setClaudeBasePathOverride(null);
  }
});

it('omits the default Claude root and refuses to retarget a retained account', () => {
  setClaudeBasePathOverride(null);
  const first = prepare({}, true);
  const original = read(first);
  const bytes = readFileSync(original.path, 'utf8');
  const management = original.profile.management!.find((row) => row.provider === 'claude');
  expect(management).toMatchObject({ configNamespace: 'native-default' });
  expect(management?.environment.CLAUDE_CONFIG_DIR).toBeUndefined();
  const different = join(root, 'different-claude');
  mkdirSync(different, { recursive: true, mode: 0o700 });
  setClaudeBasePathOverride(different);
  try {
    expect(() => prepare({}, true)).toThrow('Existing Host provider settings changed.');
    expect(readFileSync(original.path, 'utf8')).toBe(bytes);
  } finally {
    setClaudeBasePathOverride(null);
  }
});
