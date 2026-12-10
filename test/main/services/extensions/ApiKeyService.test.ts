import { renameSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ApiKeyService } from '@main/services/extensions/apikeys/ApiKeyService';
import { safeStorage } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: vi.fn(() => false),
    getSelectedStorageBackend: vi.fn(() => 'basic_text'),
    encryptString: vi.fn(),
    decryptString: vi.fn(),
  },
}));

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

  it.each(['save', 'replace', 'delete'] as const)(
    'preserves existing credentials when %s cannot read a fresh snapshot',
    async (operation) => {
      const file = path.join(tempDir, 'api-keys.json');
      const saved = await service.save({
        name: 'Existing key',
        envVarName: 'EXISTING_KEY',
        value: 'existing-secret',
        scope: 'user',
      });
      const before = await fs.readFile(file, 'utf8');
      await service.list();
      const error = Object.assign(new Error('synthetic credential read failure'), { code: 'EIO' });
      const readFailure = vi.spyOn(fs, 'readFile').mockRejectedValueOnce(error);
      const next = {
        name: 'New key',
        envVarName: 'NEW_KEY',
        value: 'new-secret',
        scope: 'user' as const,
      };
      try {
        const work =
          operation === 'save'
            ? service.save(next)
            : operation === 'replace'
              ? service.replaceByEnvVarName(next)
              : service.delete(saved.id);
        await expect(work).rejects.toBe(error);
      } finally {
        readFailure.mockRestore();
      }
      expect(await fs.readFile(file, 'utf8')).toBe(before);
      await expect(service.readValueById(saved.id)).resolves.toBe('existing-secret');
      await service.save(next);
      expect((await service.list()).map((key) => key.envVarName)).toEqual([
        'EXISTING_KEY',
        'NEW_KEY',
      ]);
    }
  );

  it.each(['{invalid', '{}'])(
    'refuses to overwrite invalid stored credentials after a fallback read: %s',
    async (invalid) => {
      const file = path.join(tempDir, 'api-keys.json');
      await fs.writeFile(file, invalid);
      await expect(service.list()).resolves.toEqual([]);
      await expect(
        service.save({ name: 'New key', envVarName: 'NEW_KEY', value: 'new-secret', scope: 'user' })
      ).rejects.toThrow();
      expect(await fs.readFile(file, 'utf8')).toBe(invalid);
    }
  );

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

  describe('captured original credentials', () => {
    const authKey = (value: string, projectPath?: string) => ({
      name: 'TEST compatible connection', envVarName: 'ANTHROPIC_AUTH_TOKEN', value,
      scope: projectPath ? 'project' as const : 'user' as const,
      ...(projectPath ? { projectPath } : {}),
    });

    it('captures the preferred exact project key from the same physical vault snapshot', async () => {
      const projectPath = path.join(tempDir, 'project-a');
      await service.save(authKey('TEST-user-key'));
      await service.save(authKey('TEST-other-project-key', path.join(tempDir, 'project-b')));
      const project = await service.save(authKey('TEST-project-key', projectPath));
      const captured = await service.capturePreferredOriginal('ANTHROPIC_AUTH_TOKEN', projectPath);
      expect(captured.id).toBe(project.id);
      expect(captured.value).toBe('TEST-project-key');
      expect(captured.file).toMatchObject({ state: 'present', path: path.join(tempDir, 'api-keys.json') });
    });

    it('retains an exact original user record or explicit absence when a preferred project record appears', async () => {
      const projectPath = path.join(tempDir, 'project-a');
      const user = await service.save(authKey('TEST-user-key'));
      await service.save(authKey('TEST-project-key', projectPath));
      await expect(service.capturePreferredOriginal('ANTHROPIC_AUTH_TOKEN', projectPath, user.id))
        .resolves.toMatchObject({ id: user.id, value: 'TEST-user-key' });
      await expect(service.capturePreferredOriginal('ANTHROPIC_AUTH_TOKEN', projectPath, null))
        .resolves.toMatchObject({ id: null, value: null });
    });

    it('rejects a missing original or a record from another environment or project scope', async () => {
      const projectPath = path.join(tempDir, 'project-a');
      const project = await service.save(authKey('TEST-project-key', projectPath));
      await expect(service.capturePreferredOriginal('OTHER_AUTH_TOKEN', projectPath, project.id))
        .rejects.toThrow('Captured credential unavailable');
      await expect(service.capturePreferredOriginal('ANTHROPIC_AUTH_TOKEN', path.join(tempDir, 'project-b'), project.id))
        .rejects.toThrow('Captured credential unavailable');
      await expect(service.capturePreferredOriginal('ANTHROPIC_AUTH_TOKEN', undefined, project.id))
        .rejects.toThrow('Captured credential unavailable');
      await expect(service.capturePreferredOriginal('ANTHROPIC_AUTH_TOKEN', projectPath, 'TEST-missing-record'))
        .rejects.toThrow('Captured credential unavailable');
    });

    it('refuses a physical vault replacement during decryption without returning a mixed snapshot', async () => {
      vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(true);
      vi.mocked(safeStorage.getSelectedStorageBackend).mockReturnValue('gnome_libsecret');
      vi.mocked(safeStorage.encryptString).mockReturnValue(Buffer.from('TEST-encrypted-key'));
      const user = await service.save(authKey('TEST-user-key'));
      const file = path.join(tempDir, 'api-keys.json');
      const bytes = await fs.readFile(file);
      vi.mocked(safeStorage.decryptString).mockImplementation(() => {
        // Identical contents in a different physical file cannot replace the captured owner.
        renameSync(file, file + '.original');
        writeFileSync(file, bytes, { mode: 0o600 });
        return 'TEST-user-key';
      });
      await expect(service.capturePreferredOriginal('ANTHROPIC_AUTH_TOKEN', undefined, user.id))
        .rejects.toThrow('Captured Claude connection unavailable');
      expect(safeStorage.decryptString).toHaveBeenCalledTimes(1);
      expect(await fs.readFile(file)).toEqual(bytes);
    });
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

  it('does not substitute an empty-store fallback for a strict operation read', async () => {
    const filePath = path.join(tempDir, 'api-keys.json');
    await fs.writeFile(filePath, '{TEST-invalid-json');
    await expect(service.readValueById('TEST-missing')).resolves.toBeNull();
    await expect(
      service.readValueById('TEST-missing', { requireSecureBackend: true })
    ).rejects.toThrow();
    expect(await fs.readFile(filePath, 'utf8')).toBe('{TEST-invalid-json');
  });

  it('preserves legacy base64 records until explicit secure re-entry', async () => {
    const filePath = path.join(tempDir, 'api-keys.json');
    const legacy = {
      id: 'TEST-legacy-record',
      name: testKey.name,
      envVarName: testKey.envVarName,
      encryptedValue: Buffer.from(testKey.value).toString('base64'),
      encrypted: false,
      scope: 'user',
      createdAt: '2026-12-09T00:00:00.000Z',
    };
    const original = JSON.stringify([legacy]);
    await fs.writeFile(filePath, original, { mode: 0o600 });

    await expect(service.readValueById(legacy.id, { requireSecureBackend: true })).rejects.toThrow(
      'Secure system credential storage is unavailable'
    );
    await expect(service.save(testKey, { requireSecureBackend: true })).rejects.toThrow(
      'Secure system credential storage is unavailable'
    );
    expect(await fs.readFile(filePath, 'utf8')).toBe(original);

    vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(true);
    vi.mocked(safeStorage.getSelectedStorageBackend).mockReturnValue('gnome_libsecret');
    vi.mocked(safeStorage.encryptString).mockImplementation((value) =>
      Buffer.from(`TEST-sealed:${value}`)
    );
    vi.mocked(safeStorage.decryptString).mockImplementation((value) =>
      value.toString().slice('TEST-sealed:'.length)
    );
    await expect(service.readValueById(legacy.id, { requireSecureBackend: true })).rejects.toThrow(
      'Secure system credential storage is unavailable'
    );
    expect(await fs.readFile(filePath, 'utf8')).toBe(original);

    const restored = await service.save(testKey, { requireSecureBackend: true });
    const stored = JSON.parse(await fs.readFile(filePath, 'utf8'));
    expect(stored).toEqual([
      legacy,
      expect.objectContaining({ id: restored.id, encryptionMethod: 'safeStorage' }),
    ]);
    await expect(service.readValueById(restored.id, { requireSecureBackend: true })).resolves.toBe(
      testKey.value
    );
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

  it('merges concurrent credential writes from independent Desktop vault owners', async () => {
    const otherOwner = new ApiKeyService(tempDir);
    await Promise.all([
      service.save({
        name: 'Gateway key',
        envVarName: 'GATEWAY_KEY_A',
        value: 'gateway-secret',
        scope: 'user',
      }),
      otherOwner.save({
        name: 'GetTok credential',
        envVarName: 'GETTOK_AUTH_A',
        value: 'native-secret',
        scope: 'user',
      }),
    ]);

    const fromFirst = await service.list();
    const fromSecond = await otherOwner.list();
    expect(fromFirst.map((entry) => entry.envVarName).sort()).toEqual([
      'GATEWAY_KEY_A',
      'GETTOK_AUTH_A',
    ]);
    expect(fromSecond.map((entry) => entry.envVarName).sort()).toEqual([
      'GATEWAY_KEY_A',
      'GETTOK_AUTH_A',
    ]);

    await otherOwner.replaceByEnvVarName({
      name: 'GetTok credential',
      envVarName: 'GETTOK_AUTH_A',
      value: 'rotated-native-secret',
      scope: 'user',
    });
    await expect(
      service.readValueById(fromFirst.find((entry) => entry.envVarName === 'GETTOK_AUTH_A')!.id)
    ).resolves.toBe('rotated-native-secret');
  });
});
