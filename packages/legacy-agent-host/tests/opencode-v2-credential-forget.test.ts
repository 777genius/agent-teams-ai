import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createOpenCodeV2CredentialForgetOperation } from '../dist/adapters/providers/OpenCodeV2CredentialForgetOperation.js';
import { performProviderCredential, validateProviderCredential } from '../dist/composition/createProviderManagementMethods.js';
import { OpenCodeV2CredentialScope } from '../dist/adapters/providers/OpenCodeV2CredentialScope.js';
import { ManagementCommandError } from '../dist/management/commandIdentity.js';
import { openCodeManagementProfileSchema } from '../dist/management/profile.js';

function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-v2-credential-forget-')));
  const home = join(root, 'home'), data = join(root, 'data'), store = join(data, 'opencode');
  for (const path of [home, data, store]) mkdirSync(path, { mode: 0o700 });
  const file = join(store, 'auth.json');
  const selected = { environment: { HOME: home, XDG_DATA_HOME: data }, accountBinding: 'TEST-account' };
  let current = true;
  return {
    root, home, data, store, file, selected,
    scope: () => new OpenCodeV2CredentialScope(selected, 'TEST-provider', () => current),
    write: (value: unknown) => writeFileSync(file, JSON.stringify(value), { mode: 0o600 }),
    read: () => JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>,
    revoke: () => { current = false; },
    cleanup: () => rmSync(root, { force: true, recursive: true }),
  };
}

function testProfile(f: ReturnType<typeof fixture>) {
  return openCodeManagementProfileSchema.parse({
    provider: 'opencode', nativeGeneration: 'v2', protocolRevision: '2.1.4',
    profileId: 'TEST-profile', configRevision: 'TEST-config', accountBinding: 'TEST-account',
    cwd: f.root, executable: { path: join(f.root, 'TEST-bun'), sha256: 'a'.repeat(64) },
    environment: { HOME: f.home, XDG_CONFIG_HOME: f.root, XDG_DATA_HOME: f.data, XDG_CACHE_HOME: f.root },
    endpoint: 'http://127.0.0.1:19332', timeoutMs: 1000,
    nativeModel: { providerId: 'TEST-provider', modelId: 'TEST-model' },
    embedded: { version: '2.1.4', platform: process.platform, arch: process.arch,
      directory: join(f.root, 'engine'), manifestSha256: 'b'.repeat(64), externalDirectory: 'deny' },
  });
}

test('V2 forget removes only the selected provider key and preserves foreign entries', t => {
  const f = fixture(); t.after(f.cleanup);
  f.write({
    'TEST-provider': { type: 'api', key: 'TEST-forgotten-key' },
    'TEST-other': { type: 'api', key: 'TEST-other-key' },
  });
  const publication = f.scope().prepareForget();
  assert.equal(publication.before.present, true);
  assert.equal(publication.forget().present, false);
  assert.deepEqual(f.read(), { 'TEST-other': { type: 'api', key: 'TEST-other-key' } });
});

test('V2 forget refuses a store that changed after its capture', t => {
  const f = fixture(); t.after(f.cleanup);
  f.write({ 'TEST-provider': { type: 'api', key: 'TEST-forgotten-key' } });
  const publication = f.scope().prepareForget();
  f.write({ 'TEST-provider': { type: 'api', key: 'TEST-replacement-key' } });
  assert.throws(() => publication.forget(), (error: unknown) =>
    error instanceof ManagementCommandError && error.code === 'held');
  assert.deepEqual(f.read(), { 'TEST-provider': { type: 'api', key: 'TEST-replacement-key' } });
});

test('V2 forget refuses to write once its owning operation is revoked', t => {
  const f = fixture(); t.after(f.cleanup);
  f.write({ 'TEST-provider': { type: 'api', key: 'TEST-forgotten-key' } });
  const publication = f.scope().prepareForget();
  f.revoke();
  assert.throws(() => publication.forget(), (error: unknown) =>
    error instanceof ManagementCommandError && error.code === 'held');
  assert.deepEqual(f.read(), { 'TEST-provider': { type: 'api', key: 'TEST-forgotten-key' } });
});

test('V2 forget reports a conflict when no key is present and never creates a store', t => {
  const f = fixture(); t.after(f.cleanup);
  const publication = f.scope().prepareForget();
  assert.equal(publication.before.present, false);
  assert.throws(() => publication.forget(), (error: unknown) =>
    error instanceof ManagementCommandError && error.code === 'conflict');
});

test('V2 forget operation completes for an unverified managed key and is idempotent', async t => {
  const f = fixture(); t.after(f.cleanup);
  f.write({ 'TEST-provider': { type: 'api', key: 'TEST-failed-proof-key' } });
  const profile = testProfile(f);
  const command = {
    commandId: 'TEST-forget', profileId: profile.profileId,
    configRevision: profile.configRevision, providerId: 'TEST-provider', kind: 'credential.forget' as const,
  };
  const operation = createOpenCodeV2CredentialForgetOperation(profile, command, () => !t.signal.aborted);
  assert.deepEqual(await operation.run(), { ok: true, settled: true });
  assert.deepEqual(f.read(), {});
  assert.equal(await operation.close(), true);
  const repeated = createOpenCodeV2CredentialForgetOperation(profile, command, () => !t.signal.aborted);
  assert.deepEqual(await repeated.run(), { ok: true, settled: true });
  assert.deepEqual(f.read(), {});
  assert.equal(await repeated.close(), true);
});

test('V2 forget operation reports an unsettled result when its key cannot be removed', async t => {
  const f = fixture(); t.after(f.cleanup);
  f.write({ 'TEST-provider': { type: 'api', key: 'TEST-failed-proof-key' } });
  const profile = testProfile(f);
  const command = {
    commandId: 'TEST-forget-held', profileId: profile.profileId,
    configRevision: profile.configRevision, providerId: 'TEST-provider', kind: 'credential.forget' as const,
  };
  let current = true;
  const operation = createOpenCodeV2CredentialForgetOperation(profile, command, () => current);
  current = false;
  assert.deepEqual(await operation.run(), { ok: false, settled: false });
  assert.deepEqual(f.read(), { 'TEST-provider': { type: 'api', key: 'TEST-failed-proof-key' } });
});

test('V2 forget passes the Host credential validation and performance without consulting pending sets', async t => {
  const f = fixture(); t.after(f.cleanup);
  f.write({
    'TEST-provider': { type: 'api', key: 'TEST-failed-proof-key' },
    'TEST-other': { type: 'api', key: 'TEST-other-key' },
  });
  const profile = testProfile(f);
  const target = {
    profileId: profile.profileId, configRevision: profile.configRevision,
    selectionDigest: 'a'.repeat(64), resourceId: 'b'.repeat(64),
  };
  const ports = {
    claude: new Set<string>(),
    profiles: { has: (id: string) => id === profile.profileId },
    select: () => profile,
    v2Hosts: new Map(),
    v2Keys: new Map(),
    preparedCredentials: new WeakMap(),
    assertCurrent: () => {},
    credentialTarget: () => target,
    credentials: { pending: () => { throw new Error('forget must not consult pending credentials'); } },
  };
  const command = {
    commandId: 'TEST-forget-through-ports', profileId: profile.profileId,
    configRevision: profile.configRevision, providerId: 'TEST-provider', kind: 'credential.forget' as const,
  };
  const portsForHost = ports as unknown as Parameters<typeof validateProviderCredential>[0];
  await validateProviderCredential(portsForHost, command, () => {});
  const result = await performProviderCredential(
    ports as unknown as Parameters<typeof performProviderCredential>[0],
    command,
    target,
    () => {},
    () => {},
  );
  assert.deepEqual(result, { ok: true, settled: true });
  assert.deepEqual(f.read(), { 'TEST-other': { type: 'api', key: 'TEST-other-key' } });
  assert.equal(ports.v2Keys.size, 0);
});
