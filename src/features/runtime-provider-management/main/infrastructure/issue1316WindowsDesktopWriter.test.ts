import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { commitProviderConfigWithCredential, createProviderApiKeyReference } from './OpenCodeLocalProviderSupport';

describe.skipIf(process.platform !== 'win32')('Windows Desktop writer and Host selected credential', () => {
  let root = '';
  afterEach(async () => { if (root) await fs.rm(root, { recursive: true, force: true }); });
  it('accepts the actual Desktop-created key in an ordinary temporary user profile', async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'TEST-issue1316-desktop-writer-')));
    const home = path.join(root, 'home'), cwd = path.join(root, 'project'), data = path.join(root, 'data');
    await Promise.all([home, cwd, data].map(dir => fs.mkdir(dir)));
    const configPath = path.join(cwd, 'opencode.json'), providerId = 'test-local';
    const reference = createProviderApiKeyReference({ configPath, providerId });
    const contents = JSON.stringify({ provider: { [providerId]: {
      npm: '@ai-sdk/openai-compatible', options: { baseURL: 'http://127.0.0.1:1234/v1', apiKey: reference },
    } } });
    await commitProviderConfigWithCredential({ homePath: home, configPath, providerId,
      apiKeyReference: reference, previousApiKeyReference: null, apiKey: 'TEST-desktop-writer-key', contents, mode: 0o600 });
    const persisted = JSON.parse(await fs.readFile(configPath, 'utf8'));
    const actualReference = persisted.provider[providerId].options.apiKey as string;
    expect(actualReference.startsWith('{file:')).toBe(true);
    expect(path.isAbsolute(actualReference.slice(6, -1))).toBe(true);
    const credentialPath = actualReference.slice(6, -1);
    expect(await fs.readFile(credentialPath, 'utf8')).toBe('TEST-desktop-writer-key');
    const scope = providerId + '-' + createHash('sha256').update(path.resolve(configPath)).digest('hex').slice(0, 16);
    expect(path.basename(credentialPath)).toMatch(new RegExp('^' + scope + '-[a-f0-9-]+\\.key$'));
    const host = path.join(process.cwd(), 'packages/legacy-agent-host/dist/adapters/providers');
    const { captureOpenCodeConfigurationSource } = await import(/* @vite-ignore */ pathToFileURL(path.join(host, 'OpenCodeConfigurationSource.js')).href);
    const { OpenCodeV2CredentialScope } = await import(/* @vite-ignore */ pathToFileURL(path.join(host, 'OpenCodeV2CredentialScope.js')).href);
    const profile = { cwd, accountBinding: 'TEST-account', environment: {
      HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, '.config'), XDG_DATA_HOME: data,
    } };
    const source = captureOpenCodeConfigurationSource(profile);
    const key = new OpenCodeV2CredentialScope(profile, providerId, source.isCurrent).captureV1ConfigurationFile(source);
    expect(key.readKey()).toBe('TEST-desktop-writer-key');
  }, 120_000);
});
