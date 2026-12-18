import assert from 'node:assert/strict';
import fs, { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { withVerificationPass } from '../dist/adapters/fs/verificationPass.js';
import { OpenCodeV2ManagementHost } from '../dist/adapters/providers/OpenCodeV2ManagementHost.js';
import { OpenCodeV2CredentialScope } from '../dist/adapters/providers/OpenCodeV2CredentialScope.js';
import { PreparedOpenCodeConfigurationSource } from '../dist/adapters/providers/OpenCodeConfigurationSource.js';
import { ProviderManagementCoordinator } from '../dist/composition/ProviderManagementCoordinator.js';
import { openCodeManagementProfileSchema } from '../dist/management/profile.js';
import { captureOpenCodeTestFingerprintIdentity } from './fixtures/prepared-opencode-account.ts';

import type { TestContext } from 'node:test';

const providerId = 'TEST-provider';

function directories(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-v2-management-pass-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = (name: string) => join(root, name);
  for (const name of ['store', 'home', 'config', 'data', 'cache', 'workspace']) mkdirSync(path(name), { mode: 0o700 });
  mkdirSync(path('data/opencode'), { mode: 0o700 });
  return { root, path };
}

/** Physical observations of selected originals; every call keeps its native behavior. */
function observeOriginals(t: TestContext, originals: Record<string, ['openSync' | 'lstatSync' | 'statSync', string]>) {
  const counts = Object.fromEntries(Object.keys(originals).map(name => [name, 0]));
  for (const method of new Set(Object.values(originals).map(([method]) => method))) {
    const original = fs[method] as (...args: unknown[]) => unknown;
    t.mock.method(fs, method, (...args: unknown[]) => {
      for (const [name, [observed, path]] of Object.entries(originals))
        if (observed === method && args[0] === path) counts[name]!++;
      return original(...args);
    });
  }
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  return {
    counts,
    during<T>(run: () => T): { value: T; observed: Record<string, number> } {
      const before = { ...counts }, value = run();
      return { value, observed: Object.fromEntries(Object.entries(counts).map(([name, count]) => [name, count - before[name]!])) };
    },
  };
}

test('one V2 management currentness check observes the owner originals once per bracket, not per nested guard', async t => {
  const { path } = directories(t);
  const configuration = path('workspace/opencode.json'), auth = path('data/opencode/auth.json');
  writeFileSync(configuration, JSON.stringify({ provider: { [providerId]: { npm: '@ai-sdk/openai-compatible',
    options: { baseURL: 'http://127.0.0.1:19332/v1', apiKey: 'TEST-config-key' } } } }), { mode: 0o600 });
  writeFileSync(auth, JSON.stringify({ [providerId]: { type: 'api', key: 'TEST-config-key' } }), { mode: 0o600 });
  const profile = openCodeManagementProfileSchema.parse({
    provider: 'opencode', nativeGeneration: 'v2', protocolRevision: '2.1.4',
    profileId: 'TEST-profile', configRevision: 'TEST-config', accountBinding: 'TEST-account',
    cwd: path('workspace'), executable: { path: path('TEST-bun'), sha256: 'a'.repeat(64) },
    environment: { HOME: path('home'), XDG_CONFIG_HOME: path('config'), XDG_DATA_HOME: path('data'),
      XDG_CACHE_HOME: path('cache') },
    endpoint: 'http://127.0.0.1:19332', timeoutMs: 60_000,
    nativeModel: { providerId, modelId: 'TEST-model' },
    embedded: { version: '2.1.4', platform: process.platform, arch: process.arch,
      directory: path('engine'), manifestSha256: 'b'.repeat(64), externalDirectory: 'deny' },
  });
  const preparation = new ProviderManagementCoordinator([profile], () => {}, path('store'));
  try {
    const identity = preparation.captureFingerprintIdentity();
    profile.embedded!.configurationSource = (await PreparedOpenCodeConfigurationSource.fresh(
      profile, identity.value.fingerprintKdf, () => true, () => identity.assertCurrent())).reference;
  } finally { await preparation.close(); }
  const owner = new ProviderManagementCoordinator([profile], () => {}, path('store'));
  try {
    await owner.prepareProfileTarget(profile, () => {});
    // The management target's own originals: the Host fingerprint identity and the profile
    // directory coordinates. The configuration and auth files are the bracketed source reads.
    const originals = observeOriginals(t, {
      identity: ['lstatSync', path('store/.host-fingerprint-identity.json')],
      coordinates: ['statSync', path('data')],
      configuration: ['openSync', configuration],
      auth: ['openSync', auth],
    });
    const checks: Record<string, number>[] = [];
    t.mock.method(OpenCodeV2ManagementHost.prototype, 'catalog', async function (this: OpenCodeV2ManagementHost) {
      for (let index = 0; index < 2; index++) {
        const check = originals.during(() => (this as unknown as { current(): boolean }).current());
        assert.equal(check.value, true);
        checks.push(check.observed);
      }
      return { profileId: profile.profileId, configRevision: profile.configRevision,
        configuredDefaultModelId: null, providers: [] };
    });
    t.mock.method(OpenCodeV2ManagementHost.prototype, 'close', async () => true);
    const catalog = await owner.catalog({ profileId: profile.profileId, configRevision: profile.configRevision, providerId });
    assert.equal(catalog.providers.length, 0);
    t.diagnostic(JSON.stringify({ catalog: originals.counts, checks }));
    for (const check of checks) {
      // Nothing is shared between two checks: each observes every original physically again, and both
      // sides of the source bracket around the owner callback still read the configuration.
      assert.ok(check.identity! >= 1 && check.coordinates! >= 1, JSON.stringify(check));
      assert.equal(check.configuration, 2);
      assert.equal(check.auth, 1);
      // Before the verification pass the nested guards re-read the owner originals 58 and 29 times.
      assert.ok(check.identity! <= 8, JSON.stringify(check));
      assert.ok(check.coordinates! <= 4, JSON.stringify(check));
    }
    // The whole preparation stays linear in its guard calls instead of their nesting depth.
    assert.ok(originals.counts.identity! <= 600, JSON.stringify(originals.counts));
  } finally {
    await owner.close();
  }
});

test('a credential publication refuses an auth file substituted inside the same verification pass', t => {
  const { path } = directories(t);
  const auth = path('data/opencode/auth.json');
  const original = JSON.stringify({ [providerId]: { type: 'api', key: 'TEST-key' } });
  writeFileSync(auth, original, { mode: 0o600 });
  const profile = { environment: { HOME: path('home'), XDG_DATA_HOME: path('data') }, accountBinding: 'TEST-account' };
  const scope = new OpenCodeV2CredentialScope(profile, providerId, () => true);
  let returned: unknown;
  assert.throws(() => withVerificationPass(() => {
    // The same key needs no write: the closing check is the only guard before the credential is returned.
    const publication = scope.prepare('TEST-key');
    assert.equal(publication.before.isCurrent(), true);
    // A different directory with the same key bytes replaces the captured original.
    renameSync(path('data/opencode'), path('data/opencode-original'));
    mkdirSync(path('data/opencode'), { mode: 0o700 });
    writeFileSync(auth, original, { mode: 0o600 });
    returned = publication.publish();
  }), { code: 'held' });
  assert.equal(returned, undefined);
});

test('a foreign inspection that substitutes the configuration is refused by the closing check of its bracket', async t => {
  const { path } = directories(t);
  const configuration = path('workspace/opencode.json');
  const write = (key: string) => writeFileSync(configuration,
    JSON.stringify({ provider: { [providerId]: { options: { apiKey: key } } } }), { mode: 0o600 });
  write('TEST-original');
  const input = { cwd: path('workspace'), environment: { HOME: path('home'), XDG_CONFIG_HOME: path('config') } };
  const identity = captureOpenCodeTestFingerprintIdentity(path('store'));
  const prepared = await PreparedOpenCodeConfigurationSource.fresh(
    input, identity.value.fingerprintKdf, () => true, () => identity.assertCurrent());
  const reference = prepared.reference;
  let inspections = 0;
  assert.throws(() => withVerificationPass(() => prepared.capture(input, reference, () => true, reference.scope, () => {
    inspections++;
    write('TEST-substituted');
    return undefined;
  })), { reason: 'configuration-changed' });
  assert.equal(inspections, 1);
});
