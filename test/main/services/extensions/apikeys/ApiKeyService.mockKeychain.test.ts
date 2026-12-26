import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiKeyService } from '@main/services/extensions/apikeys/ApiKeyService';

process.env.AGENT_TEAMS_ELECTRON_MOCK_KEYCHAIN = '1';
const encryptString = vi.fn((value: string) => Buffer.from(value));
vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    commandLine: { hasSwitch: (name: string) => name === 'use-mock-keychain' },
    getPath: () => '/nonexistent-sandbox-user-data',
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'keychain',
    encryptString: (value: string) => encryptString(value),
    decryptString: (value: Buffer) => value.toString(),
  },
}));

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe('ApiKeyService with the sandbox mock keychain', () => {
  it('never treats the mock keychain as a secure backend', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'api-keys-mock-'));
    dirs.push(dir);
    const service = new ApiKeyService(dir);
    const status = await service.getStorageStatus();
    expect(status.encryptionMethod).toBe('aes-local');
    expect(status.backend).toMatch(/mock keychain/);
    await expect(
      service.save(
        { name: 'k', envVarName: 'TEST_KEY', value: 'secret', scope: 'user' },
        { requireSecureBackend: true }
      )
    ).rejects.toThrow(/Secure system credential storage is unavailable/);
    expect(encryptString).not.toHaveBeenCalled();
    await service.save({ name: 'k', envVarName: 'TEST_KEY', value: 'secret', scope: 'user' });
    expect(encryptString).not.toHaveBeenCalled();
  });

  it('defaults to the sandbox userData instead of the real ~/.claude', () => {
    const service = new ApiKeyService() as unknown as { filePath: string };
    expect(service.filePath).toBe('/nonexistent-sandbox-user-data/api-keys/api-keys.json');
  });
});
