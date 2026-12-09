import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: vi.fn(() => false),
    getSelectedStorageBackend: vi.fn(() => 'basic_text'),
    encryptString: vi.fn(),
    decryptString: vi.fn(),
  },
}));

import { ApiKeyService } from '@main/services/extensions/apikeys/ApiKeyService';
import { safeStorage } from 'electron';

describe('ApiKeyService', () => {
  let tempDir: string;
  let service: ApiKeyService;

  beforeEach(async () => {
    vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(false);
    vi.mocked(safeStorage.getSelectedStorageBackend).mockReturnValue('basic_text');
    vi.mocked(safeStorage.encryptString).mockReset();
    vi.mocked(safeStorage.decryptString).mockReset();

    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'apikey-service-'));
    service = new ApiKeyService(tempDir);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('preserves the generic empty-store fallback for malformed stored JSON', async () => {
    await fs.writeFile(path.join(tempDir, 'api-keys.json'), '{invalid');
    await expect(service.list()).resolves.toEqual([]);
  });

  it('persists projectPath for project-scoped API keys', async () => {
    const projectPath = path.join(tempDir, 'project-a');
    const saved = await service.save({
      name: 'Project Tavily',
      envVarName: 'TAVILY_API_KEY',
      value: 'secret',
      scope: 'project',
      projectPath,
    });

    expect(saved.scope).toBe('project');
    expect(saved.projectPath).toBe(projectPath);

    await expect(service.list()).resolves.toEqual([
      expect.objectContaining({
        scope: 'project',
        projectPath,
      }),
    ]);
  });

  it('rejects project-scoped keys without a project path', async () => {
    await expect(
      service.save({
        name: 'Broken key',
        envVarName: 'TAVILY_API_KEY',
        value: 'secret',
        scope: 'project',
      })
    ).rejects.toThrow('project path');
  });

  it('prefers exact project matches over user keys during lookup', async () => {
    const projectPath = path.join(tempDir, 'project-a');
    await service.save({
      name: 'Shared Tavily',
      envVarName: 'TAVILY_API_KEY',
      value: 'user-secret',
      scope: 'user',
    });
    await service.save({
      name: 'Project Tavily',
      envVarName: 'TAVILY_API_KEY',
      value: 'project-secret',
      scope: 'project',
      projectPath,
    });

    await expect(service.lookup(['TAVILY_API_KEY'], projectPath)).resolves.toEqual([
      {
        envVarName: 'TAVILY_API_KEY',
        value: 'project-secret',
      },
    ]);
  });

  it('falls back to user keys when project-specific matches do not exist', async () => {
    const projectPath = path.join(tempDir, 'project-a');
    const otherProjectPath = path.join(tempDir, 'project-b');
    await service.save({
      name: 'Shared Tavily',
      envVarName: 'TAVILY_API_KEY',
      value: 'user-secret',
      scope: 'user',
    });
    await service.save({
      name: 'Other project Tavily',
      envVarName: 'TAVILY_API_KEY',
      value: 'project-secret',
      scope: 'project',
      projectPath: otherProjectPath,
    });

    await expect(service.lookup(['TAVILY_API_KEY'], projectPath)).resolves.toEqual([
      {
        envVarName: 'TAVILY_API_KEY',
        value: 'user-secret',
      },
    ]);
  });

  it('does not leak project-scoped keys without project context', async () => {
    const projectPath = path.join(tempDir, 'project-a');
    await service.save({
      name: 'Project only key',
      envVarName: 'TAVILY_API_KEY',
      value: 'project-secret',
      scope: 'project',
      projectPath,
    });

    await expect(service.lookup(['TAVILY_API_KEY'])).resolves.toEqual([]);
    await expect(service.lookupPreferred('TAVILY_API_KEY')).resolves.toBeNull();
  });

  it('checks preferred key presence without decrypting the stored value', async () => {
    vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(true);
    vi.mocked(safeStorage.getSelectedStorageBackend).mockReturnValue('gnome_libsecret');
    vi.mocked(safeStorage.encryptString).mockReturnValue(Buffer.from('encrypted-value'));

    await service.save({
      name: 'Anthropic API Key',
      envVarName: 'ANTHROPIC_API_KEY',
      value: 'secret',
      scope: 'user',
    });
    vi.mocked(safeStorage.decryptString).mockImplementation(() => {
      throw new Error('decrypt should not be called');
    });

    await expect(service.hasPreferred('ANTHROPIC_API_KEY')).resolves.toBe(true);
    expect(safeStorage.decryptString).not.toHaveBeenCalled();
  });

  it('does not print decrypt failures to the normal console', async () => {
    vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(true);
    vi.mocked(safeStorage.getSelectedStorageBackend).mockReturnValue('gnome_libsecret');
    vi.mocked(safeStorage.encryptString).mockReturnValue(Buffer.from('encrypted-value'));
    vi.mocked(safeStorage.decryptString).mockImplementation(() => {
      throw new Error(
        'Error while decrypting the ciphertext provided to safeStorage.decryptString.'
      );
    });

    await service.save({
      name: 'Anthropic API Key',
      envVarName: 'ANTHROPIC_API_KEY',
      value: 'secret',
      scope: 'user',
    });

    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    try {
      await expect(service.lookupPreferred('ANTHROPIC_API_KEY')).resolves.toEqual({
        envVarName: 'ANTHROPIC_API_KEY',
        value: '',
      });
      expect(consoleError).not.toHaveBeenCalled();
      expect(consoleWarn).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
      consoleWarn.mockRestore();
    }
  });

  const testKey = {
    name: 'TEST feature credential',
    envVarName: 'TEST_FEATURE_KEY',
    value: 'TEST-synthetic-feature-value',
    scope: 'user' as const,
  };

  it('refuses a strict operation without changing the shared vault fallback or mutation queue', async () => {
    await expect(service.save(testKey, { requireSecureBackend: true })).rejects.toThrow(
      'Secure system credential storage is unavailable'
    );
    await expect(fs.access(path.join(tempDir, 'api-keys.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    });

    const saved = await service.save(testKey);
    await expect(service.readValueById(saved.id)).resolves.toBe(testKey.value);
    const stored = JSON.parse(await fs.readFile(path.join(tempDir, 'api-keys.json'), 'utf8'));
    expect(stored).toEqual([
      expect.objectContaining({ id: saved.id, encryptionMethod: 'aes-local' }),
    ]);
  });

  it('rejects the Linux basic_text backend for a strict operation', async () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { ...platform, value: 'linux' });
    try {
      vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(true);
      vi.mocked(safeStorage.getSelectedStorageBackend).mockReturnValue('basic_text');
      await expect(service.save(testKey, { requireSecureBackend: true })).rejects.toThrow(
        'Secure system credential storage is unavailable'
      );
      expect(safeStorage.encryptString).not.toHaveBeenCalled();
      await expect(fs.access(path.join(tempDir, 'api-keys.json'))).rejects.toMatchObject({
        code: 'ENOENT',
      });
    } finally {
      Object.defineProperty(process, 'platform', platform);
    }
  });

  it('does not fall back when the secure backend fails during a strict save', async () => {
    vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(true);
    vi.mocked(safeStorage.getSelectedStorageBackend).mockReturnValue('gnome_libsecret');
    vi.mocked(safeStorage.encryptString).mockImplementation(() => {
      throw new Error('TEST keychain locked');
    });
    await expect(service.save(testKey, { requireSecureBackend: true })).rejects.toThrow(
      'Secure system credential storage failed'
    );
    await expect(fs.access(path.join(tempDir, 'api-keys.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('distinguishes retained fallback records without rewriting them during strict reads', async () => {
    const saved = await service.save(testKey);
    const before = await fs.readFile(path.join(tempDir, 'api-keys.json'), 'utf8');
    await expect(service.readValueById(saved.id, { requireSecureBackend: true })).rejects.toThrow(
      'Secure system credential storage is unavailable'
    );
    await expect(service.readValueById(saved.id)).resolves.toBe(testKey.value);
    expect(await fs.readFile(path.join(tempDir, 'api-keys.json'), 'utf8')).toBe(before);
  });

  it('cannot weaken the constructor policy with an operation override', async () => {
    const retained = await service.save(testKey);
    const strict = new ApiKeyService(tempDir, { requireSecureBackend: true });
    await expect(strict.save(testKey, { requireSecureBackend: false })).rejects.toThrow(
      'Secure system credential storage is unavailable'
    );
    await expect(
      strict.readValueById(retained.id, { requireSecureBackend: false })
    ).rejects.toThrow('Secure system credential storage is unavailable');
  });

  it('uses one serialized store for strict and ordinary saves and reads the secure record', async () => {
    vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(true);
    vi.mocked(safeStorage.getSelectedStorageBackend).mockReturnValue('gnome_libsecret');
    vi.mocked(safeStorage.encryptString).mockImplementation((value) =>
      Buffer.from(`TEST-sealed:${value}`)
    );
    vi.mocked(safeStorage.decryptString).mockImplementation((value) =>
      value.toString().slice('TEST-sealed:'.length)
    );

    const [ordinary, strict] = await Promise.all([
      service.save({ ...testKey, name: 'TEST ordinary key' }),
      service.save({ ...testKey, name: 'TEST strict key' }, { requireSecureBackend: true }),
    ]);
    expect(ordinary.id).not.toBe(strict.id);
    const stored = JSON.parse(await fs.readFile(path.join(tempDir, 'api-keys.json'), 'utf8'));
    expect(stored.map((record: { id: string }) => record.id)).toEqual([ordinary.id, strict.id]);
    expect(
      stored.every(
        (record: { encryptionMethod: string }) => record.encryptionMethod === 'safeStorage'
      )
    ).toBe(true);
    await expect(service.readValueById(strict.id, { requireSecureBackend: true })).resolves.toBe(
      testKey.value
    );
    vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(false);
    await expect(service.readValueById(strict.id, { requireSecureBackend: true })).rejects.toThrow(
      'Secure system credential storage is unavailable'
    );
  });
});
