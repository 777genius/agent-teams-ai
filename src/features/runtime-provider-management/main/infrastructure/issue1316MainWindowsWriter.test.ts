import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { createProviderApiKeyReference, writeProviderApiKeyReference } from './OpenCodeLocalProviderSupport';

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
    const created = await writeProviderApiKeyReference({ homePath: home, apiKeyReference: reference, apiKey: 'TEST-desktop-writer-key' });
    expect(await fs.readFile(created.credentialPath, 'utf8')).toBe('TEST-desktop-writer-key');
    const modulePath = process.env.TEST_RUNTIME_CREDENTIAL_MODULE;
    expect(modulePath).toBeTruthy();
    const { captureOpenCodeLocalCredentialFile } = await import(/* @vite-ignore */ pathToFileURL(modulePath!).href);
    const key = await captureOpenCodeLocalCredentialFile({ home, configPath, providerId, reference });
    expect(await key.readKey()).toBe('TEST-desktop-writer-key');
  }, 120_000);
});
