// @vitest-environment node
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

import { acquireProfileWriterLease } from '../../../packages/legacy-agent-host/src/adapters/profile/ProfileWriterLease';
import { FileCodexAuthIntentStore } from '../../../src/features/runtime-provider-management/main/infrastructure/FileCodexAuthIntentStore';
import {
  agentBackendDirectory,
  hostRootDirectory,
} from '../../../src/main/composition/hostRootDirectory';
import { writeCurrentHostSelection } from '../../../src/main/composition/loadPreviousHostSelection';
import { prepareHostSelection } from '../../../src/main/composition/prepareHostSelection';
import { writeImmutableHostSnapshot } from '../../../src/main/composition/writeImmutableHostSnapshot';

const roots: string[] = [];
const nodePath = process.env.AGENT_BACKEND_TEST_NODE ?? process.execPath;
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** userData behind a symlink, under the raw (on macOS `/var` -> `/private/var`) temp path. */
function symlinkedUserData() {
  const raw = mkdtempSync(join(tmpdir(), 'TEST-host-userdata-link-'));
  roots.push(raw);
  const real = join(raw, 'moved-volume', 'agent-teams-ai');
  mkdirSync(real, { recursive: true });
  const userData = join(raw, 'agent-teams-ai');
  symlinkSync(real, userData, 'junction');
  const home = join(raw, 'home');
  mkdirSync(home);
  for (const key of ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME'])
    vi.stubEnv(key, join(raw, key));
  vi.stubEnv('CLAUDE_MULTIMODEL_DATA_HOME', join(raw, 'managed'));
  vi.stubEnv('CODEX_HOME', join(home, '.codex'));
  const fixture = join(raw, 'inert-fixture');
  writeFileSync(fixture, 'not an executable');
  const prepare = () =>
    prepareHostSelection({
      userDataPath: userData,
      homeDir: home,
      nodePath,
      hostEntryPath: fixture,
      codexPath: fixture,
      opencodePath: fixture,
      opencodeProtocolRevision: '1.19.4',
    });
  return { userData, canonicalRoot: join(realpathSync(real), 'agent-backend', 'host'), prepare };
}

const read = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));
const profileOf = (selection: { path: string }) => {
  const descriptor = read(selection.path) as {
    owners: { profile: { env: Record<string, string> } }[];
  };
  const path = descriptor.owners[0].profile.env.LEGACY_AGENT_HOST_PROFILE_PATH;
  return { path, bytes: readFileSync(path, 'utf8') };
};

it('derives every Host path from the resolved userData so the Host accepts its store root', () => {
  const { userData, canonicalRoot, prepare } = symlinkedUserData();
  expect(hostRootDirectory(userData)).toBe(canonicalRoot);

  const selection = prepare();
  const profile = profileOf(selection);
  const parsed = JSON.parse(profile.bytes) as { owner: { storageRoot: string } };
  expect(parsed.owner.storageRoot).toBe(join(canonicalRoot, 'store'));
  for (const bytes of [profile.bytes, readFileSync(selection.path, 'utf8')])
    expect(bytes).not.toContain(JSON.stringify(userData).slice(1, -1));

  // The Host's own fence, not a copy of it: the store root must be its real path.
  const lease = acquireProfileWriterLease(parsed.owner.storageRoot);
  lease.release();
});

it('moves a selection saved under the userData alias to the canonical root instead of holding it', () => {
  const { userData, canonicalRoot, prepare } = symlinkedUserData();
  const first = prepareHostSelectionAt(prepare);
  // Rewrite the published selection as a build that did not resolve userData would have.
  const aliasRoot = join(userData, 'agent-backend', 'host');
  const aliased = first.profile.bytes.split(canonicalRoot).join(aliasRoot);
  expect(aliased).not.toBe(first.profile.bytes);
  const profileFile = writeImmutableHostSnapshot(canonicalRoot, 'profile', aliased);
  const descriptor = read(first.selection.path) as {
    owners: { storageRoot: string; profile: { env: Record<string, string> } }[];
  };
  descriptor.owners[0].storageRoot = join(aliasRoot, 'store');
  descriptor.owners[0].profile.env.LEGACY_AGENT_HOST_PROFILE_PATH = profileFile.path;
  descriptor.owners[0].profile.env.LEGACY_AGENT_HOST_PROFILE_SHA256 = profileFile.sha256;
  const bytes = JSON.stringify(descriptor);
  const descriptorFile = writeImmutableHostSnapshot(canonicalRoot, 'descriptor', bytes);
  expect(descriptorFile.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
  writeCurrentHostSelection(canonicalRoot, descriptorFile);

  const selection = prepare();
  expect(selection.accountSettingsChanged).toBeUndefined();
  expect(selection.path).not.toBe(descriptorFile.path);
  const rebased = profileOf(selection);
  expect(rebased.path).not.toBe(profileFile.path);
  expect(rebased.bytes).toBe(first.profile.bytes);
  expect(readFileSync(selection.path, 'utf8')).not.toContain(aliasRoot);
  const snapshots = readdirSync(join(canonicalRoot, 'snapshots')).sort((a, b) =>
    a.localeCompare(b)
  );
  // The aliased originals stay archived next to the rebased ones.
  expect(snapshots).toEqual(
    expect.arrayContaining([
      `profile-${profileFile.sha256}.json`,
      `descriptor-${descriptorFile.sha256}.json`,
    ])
  );

  // Once moved, a restart reuses the rebased selection and publishes nothing new.
  const again = prepare();
  expect(again).toEqual(selection);
  expect(readdirSync(join(canonicalRoot, 'snapshots')).sort((a, b) => a.localeCompare(b))).toEqual(
    snapshots
  );
  expect(readFileSync(profileFile.path, 'utf8')).toBe(aliased);
});

it('keeps Codex auth intents usable under a symlinked userData', async () => {
  const { userData } = symlinkedUserData();
  const directory = join(agentBackendDirectory(userData), 'codex-auth-intents');
  expect(directory).toBe(join(realpathSync(userData), 'agent-backend', 'codex-auth-intents'));
  const store = new FileCodexAuthIntentStore(directory);
  const intent = {
    schemaVersion: 1 as const,
    commandId: 'codex-auth-00000000-0000-4000-8000-000000000000',
    targetId: 'a'.repeat(64),
    kind: 'credential.refresh' as const,
  };
  await expect(store.create(intent)).resolves.toBe(true);
  await expect(store.read(intent.targetId)).resolves.toEqual(intent);
});

function prepareHostSelectionAt(prepare: () => { path: string }) {
  const selection = prepare();
  return { selection, profile: profileOf(selection) };
}
