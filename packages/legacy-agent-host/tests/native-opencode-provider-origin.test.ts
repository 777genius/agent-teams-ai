import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import {
  captureGatewayOwnership,
  gatewayOwnershipLocation,
  readGatewayOwnership,
  OpenCodeGatewayArtifactOwnershipError,
} from '../dist/adapters/providers/OpenCodeGatewayArtifactOwnership.js';
import { PreparedOpenCodeConfigurationSource } from '../dist/adapters/providers/OpenCodeConfigurationSource.js';
import { assertNativeMemberAllocationAllowed } from '../dist/composition/assertNativeMemberAllocationAllowed.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import { NativeManagedModelAdmissionHold } from '../dist/team/contracts.js';
import type { TestContext } from 'node:test';

const providerId = 'gateway-test-ordinary-0123456789ab';
const held = (error: unknown) =>
  error instanceof NativeManagedModelAdmissionHold && error.code === 'hold';

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-native-provider-origin-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const configPath = join(root, '.config', 'opencode', 'opencode.json');
  const config = {
    provider: {
      [providerId]: {
        npm: '@ai-sdk/openai-compatible',
        options: {
          baseURL: 'https://ordinary.example/v1',
          apiKey: 'TEST-user-supplied-native-key',
        },
        models: { 'TEST-model': {} },
      },
    },
  };
  const writeConfig = () => {
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(configPath, JSON.stringify(config));
  };
  writeConfig();
  const profile = runtimeMemberProfileSchema.parse({
    provider: 'opencode',
    protocolRevision: '1.19.5',
    endpoint: 'http://127.0.0.1:12345',
    teamId: 'TEST-team',
    memberId: 'TEST-member',
    principalId: 'TEST-principal',
    sessionId: 'TEST-session',
    generation: 1,
    configRevision: 'TEST-config',
    model: 'TEST-model',
    accountBinding: 'TEST-account',
    cwd: root,
    executable: { path: join(root, 'TEST-never-executed'), sha256: 'a'.repeat(64) },
    environment: {
      HOME: root,
      XDG_CONFIG_HOME: join(root, '.config'),
      XDG_DATA_HOME: root,
      XDG_CACHE_HOME: root,
    },
    credentialSource: 'native',
    nativeOptions: { providerId, agent: 'build' },
    limits: {
      queuedInputs: 4,
      inputBytes: 65536,
      outputBytes: 65536,
      outputEvents: 100,
      pendingInteractions: 4,
      timeoutMs: 10000,
    },
  });
  assert.ok(profile.provider === 'opencode');
  const marker = {
    schemaVersion: 1,
    owner: 'agent-teams-gateway',
    teamName: 'TEST-team',
    memberName: 'TEST-member',
    gatewayUsageRef: 'TEST-usage',
    providerId,
    configPath,
    credentialReference: '{file:TEST-private-key}',
    providerDigest: 'b'.repeat(64),
    inputDigest: 'c'.repeat(64),
  };
  const writeMarker = (body: unknown = marker, home = root, selectedConfig = configPath) => {
    const location = gatewayOwnershipLocation(home, selectedConfig, providerId);
    mkdirSync(location.directory, { recursive: true });
    writeFileSync(location.markerPath, typeof body === 'string' ? body : JSON.stringify(body));
    return location.markerPath;
  };
  return { root, configPath, config, profile, marker, writeConfig, writeMarker };
}

test('actual ordinary provider and explicit native key are not rejected for their Gateway-shaped name', (t) => {
  const f = fixture(t),
    bytes = readFileSync(f.configPath);
  const current = assertNativeMemberAllocationAllowed(f.profile);
  current();
  current(structuredClone(f.profile));
  assert.deepEqual(readFileSync(f.configPath), bytes);
  assert.equal(
    existsSync(join(f.root, '.config', 'opencode', 'agent-teams-credentials')),
    false,
    'checking source ownership never creates artifacts'
  );
});

test('ordinary external native key remains bound to its exact original bytes and file', (t) => {
  const f = fixture(t),
    key = join(f.root, 'TEST-native.key');
  writeFileSync(key, 'TEST-external-original');
  f.config.provider[providerId]!.options.apiKey = `{file:${key}}`;
  f.writeConfig();
  const current = assertNativeMemberAllocationAllowed(f.profile);
  current();
  writeFileSync(key, 'TEST-external-changed');
  assert.throws(current, held);
  writeFileSync(key, 'TEST-external-original');
  assert.throws(current, held, 'restoring bytes cannot revive a lost operation capture');
});

for (const kind of ['legacy', 'protected', 'malformed', 'unknown'] as const) {
  test(`a ${kind} Gateway owner marker stays held even with credentialSource native`, (t) => {
    const f = fixture(t);
    f.writeMarker(
      kind === 'malformed'
        ? '{TEST-invalid-json'
        : kind === 'unknown'
          ? { unrelated: true }
          : kind === 'protected'
            ? { ...f.marker, inputFingerprintKdf: { version: 1, salt: 'a'.repeat(32) } }
            : f.marker
    );
    assert.throws(() => assertNativeMemberAllocationAllowed(f.profile), held);
  });
}

test('unknown actual provider or account-only credential does not become ordinary by name or credentialSource', (t) => {
  const f = fixture(t);
  writeFileSync(f.configPath, '{}');
  assert.throws(() => assertNativeMemberAllocationAllowed(f.profile), held);
  writeFileSync(
    f.configPath,
    JSON.stringify({
      provider: { [providerId]: { npm: '@ai-sdk/openai-compatible', options: {} } },
    })
  );
  assert.throws(() => assertNativeMemberAllocationAllowed(f.profile), held);
});

test('an unmarked common app credential remains ambiguous instead of authorizing native allocation', (t) => {
  const f = fixture(t),
    location = gatewayOwnershipLocation(f.root, f.configPath, providerId);
  mkdirSync(location.directory, { recursive: true });
  const key = join(location.directory, 'TEST-common-app-key.key');
  writeFileSync(key, 'TEST-common-key');
  f.config.provider[providerId]!.options.apiKey = `{file:${key}}`;
  f.writeConfig();
  assert.equal(readGatewayOwnership(location.markerPath), null);
  assert.throws(() => assertNativeMemberAllocationAllowed(f.profile), held);
});

test('new Gateway ownership cannot replace a retained ordinary source after preparation', (t) => {
  const f = fixture(t),
    current = assertNativeMemberAllocationAllowed(f.profile);
  const marker = f.writeMarker();
  assert.throws(current, held);
  unlinkSync(marker);
  assert.throws(current, held);
});

test('configuration and selected-profile changes are sticky failures of the original capture', (t) => {
  const f = fixture(t),
    current = assertNativeMemberAllocationAllowed(f.profile),
    original = readFileSync(f.configPath);
  f.config.provider[providerId]!.options.apiKey = 'TEST-other-key';
  f.writeConfig();
  assert.throws(current, held);
  writeFileSync(f.configPath, original);
  assert.throws(current, held);
  const next = assertNativeMemberAllocationAllowed(f.profile);
  const foreign = structuredClone(f.profile);
  foreign.environment.OPENCODE_CONFIG_CONTENT = '{}';
  assert.throws(() => next(foreign), held);
  assert.throws(() => next(f.profile), held);
});

test('a private XDG artifact owner is observed separately from the native HOME', (t) => {
  const f = fixture(t),
    privateHome = join(f.root, 'TEST-private-home');
  mkdirSync(privateHome);
  f.profile.environment.XDG_CONFIG_HOME = join(privateHome, '.config');
  f.writeMarker(f.marker, privateHome, join(privateHome, '.config', 'opencode', 'opencode.json'));
  assert.throws(() => assertNativeMemberAllocationAllowed(f.profile), held);
});

test('disabled project configuration cannot lend an ordinary credential to the selected global route', (t) => {
  const f = fixture(t);
  writeFileSync(join(f.root, 'opencode.json'), JSON.stringify(f.config));
  writeFileSync(
    f.configPath,
    JSON.stringify({
      provider: { [providerId]: { npm: '@ai-sdk/openai-compatible', options: {} } },
    })
  );
  assert.doesNotThrow(() => assertNativeMemberAllocationAllowed(f.profile));
  f.profile.environment.OPENCODE_DISABLE_PROJECT_CONFIG = '1';
  assert.throws(() => assertNativeMemberAllocationAllowed(f.profile), held);
});

test('unsupported native directory overrides remain unknown rather than borrowing the ordinary source', (t) => {
  const f = fixture(t);
  f.profile.environment.OPENCODE_CONFIG_DIR = join(f.root, 'TEST-other-config');
  assert.throws(() => assertNativeMemberAllocationAllowed(f.profile), held);
});

test('a protected configuration reference without its completed nominal cannot downgrade to a fresh read', async (t) => {
  const f = fixture(t);
  const prepared = await PreparedOpenCodeConfigurationSource.fresh(
    f.profile,
    { version: 1, salt: 'a'.repeat(32) },
    () => true,
    () => {}
  );
  f.profile.embedded = {
    version: '2.1.4',
    directory: f.root,
    manifestSha256: 'd'.repeat(64),
    platform: 'linux',
    arch: 'x64',
    externalDirectory: 'deny',
    configurationSource: prepared.reference,
  };
  assert.throws(() => assertNativeMemberAllocationAllowed(f.profile), held);
});

test('canonical marker reads preserve the exact legacy form and retain replacement identity', (t) => {
  const f = fixture(t),
    path = f.writeMarker(),
    bytes = readFileSync(path);
  assert.deepEqual(readGatewayOwnership(path), f.marker);
  assert.deepEqual(readFileSync(path), bytes);
  const captured = captureGatewayOwnership(path);
  captured.assertCurrent();
  // Keep the replaced inode allocated: after an unlink, ext4 may hand the same inode number to the
  // new file within one timestamp tick, and an identical stat would make this replacement invisible.
  renameSync(path, `${path}.replaced`);
  writeFileSync(path, bytes);
  assert.throws(() => captured.assertCurrent(), OpenCodeGatewayArtifactOwnershipError);
});

test('canonical absence reads do not create artifacts and tolerate unrelated directory creation', (t) => {
  const f = fixture(t),
    location = gatewayOwnershipLocation(f.root, f.configPath, providerId);
  const captured = captureGatewayOwnership(location.markerPath);
  assert.equal(captured.ownership, null);
  assert.equal(existsSync(location.directory), false);
  mkdirSync(location.directory);
  captured.assertCurrent();
  f.writeMarker();
  assert.throws(() => captured.assertCurrent(), OpenCodeGatewayArtifactOwnershipError);
});

test('canonical marker reads retain the existing finite file bound', (t) => {
  const f = fixture(t),
    path = f.writeMarker(' '.repeat(16385));
  assert.throws(() => readGatewayOwnership(path), OpenCodeGatewayArtifactOwnershipError);
});
