import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { commitProviderConfigWithCredential, createProviderApiKeyReference } from './OpenCodeLocalProviderSupport';

describe.skipIf(process.platform !== 'win32')('Windows main Desktop writer and selected runtime credential', () => {
  let root = '';
  afterEach(async () => { if (root) await fs.rm(root, { recursive: true, force: true }); });
  it('accepts the actual Desktop-written file without a test-created private ACL', async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'TEST-issue1316-main-writer-')));
    const home = path.join(root, 'home'), cwd = path.join(root, 'project');
    await fs.mkdir(home);
    await fs.mkdir(cwd);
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
    expect(await fs.readFile(actualReference.slice(6, -1), 'utf8')).toBe('TEST-desktop-writer-key');
    const modulePath = process.env.TEST_RUNTIME_CREDENTIAL_MODULE;
    expect(modulePath).toBeTruthy();
    const { captureOpenCodeLocalCredentialFile } = await import(/* @vite-ignore */ pathToFileURL(modulePath!).href);
    const key = await captureOpenCodeLocalCredentialFile({ home, configPath, providerId, reference: actualReference });
    expect(await key.readKey()).toBe('TEST-desktop-writer-key');
  }, 120_000);
});
