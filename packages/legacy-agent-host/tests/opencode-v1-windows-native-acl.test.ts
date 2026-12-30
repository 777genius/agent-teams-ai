import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { captureOpenCodeConfigurationSource } from '../dist/adapters/providers/OpenCodeConfigurationSource.js';
import { OpenCodeV2CredentialScope } from '../dist/adapters/providers/OpenCodeV2CredentialScope.js';
import { protectWindowsTestDirectory } from './fixtures/windows-test-acl.ts';

test('Windows V1 file requires private ACLs and cannot revive after rotation', { skip: process.platform !== 'win32', timeout: 120_000 }, async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-v1-windows-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  await protectWindowsTestDirectory(root);
  const home = join(root, 'home'), cwd = join(root, 'project'), data = join(root, 'data');
  for (const dir of [home, cwd, data]) mkdirSync(dir);
  const directory = join(home, '.config', 'opencode', 'agent-teams-credentials');
  mkdirSync(directory, { recursive: true });
  await protectWindowsTestDirectory(directory);
  const config = join(cwd, 'opencode.json'), provider = 'test-local';
  const name = provider + '-' + createHash('sha256').update(config).digest('hex').slice(0, 16) + '.key';
  const file = join(directory, name);
  writeFileSync(file, 'TEST-first-key');
  writeFileSync(config, JSON.stringify({ provider: { [provider]: {
    npm: '@ai-sdk/openai-compatible', options: { baseURL: 'http://127.0.0.1:1234/v1', apiKey: '{file:~/.config/opencode/agent-teams-credentials/' + name + '}' },
  } } }));
  const profile = { cwd, accountBinding: 'TEST-account', environment: {
    HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: data,
  } };
  const source = captureOpenCodeConfigurationSource(profile);
  const scope = new OpenCodeV2CredentialScope(profile, provider, source.isCurrent);
  const key = scope.captureV1ConfigurationFile(source);
  assert.equal(key.readKey(), 'TEST-first-key');
  writeFileSync(file, 'TEST-next-key');
  assert.equal(key.isCurrent(), false);
  assert.throws(() => key.readKey());
  writeFileSync(file, 'TEST-first-key');
  assert.equal(key.isCurrent(), false);
  const otherProfile = { ...profile, environment: { ...profile.environment, USERPROFILE: cwd } };
  const otherSource = captureOpenCodeConfigurationSource(otherProfile);
  assert.throws(() => new OpenCodeV2CredentialScope(otherProfile, provider, otherSource.isCurrent).captureV1ConfigurationFile(otherSource));
});
