import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  deriveSecretFingerprint,
  SecretFingerprintError,
} from '@agent-teams/legacy-agent-host/management/secret-fingerprint';
import { ApiKeyService } from '@main/services/extensions/apikeys/ApiKeyService';
import { safeStorage } from 'electron';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { GatewayCredentialStore } from '../main/adapters/output/GatewayCredentialStore';

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: vi.fn(() => false),
    getSelectedStorageBackend: vi.fn(() => 'basic_text'),
    encryptString: vi.fn(),
    decryptString: vi.fn(),
  },
}));

describe('GatewayCredentialStore secure storage', () => {
  beforeEach(() => {
    vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(false);
    vi.mocked(safeStorage.getSelectedStorageBackend).mockReturnValue('basic_text');
    vi.mocked(safeStorage.encryptString).mockReset();
    vi.mocked(safeStorage.decryptString).mockReset();
  });

  it('requires secure re-entry for a fallback record and retains its original history', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'TEST-gateway-secure-vault-'));
    try {
      const apiKeys = new ApiKeyService(directory);
      const credentials = new GatewayCredentialStore(apiKeys);
      const value = 'TEST-synthetic-retained-gateway-key';
      const original = await apiKeys.save({
        name: 'TEST retained gateway key',
        envVarName: 'TEST_GATEWAY_KEY',
        value,
        scope: 'user',
      });
      const proof = await deriveSecretFingerprint(value);
      const input = {
        apiKey: value,
        keyFingerprint: proof.fingerprint,
        keyFingerprintKdf: proof.fingerprintKdf,
        teamName: 'TEST-team',
        memberName: 'TEST-member',
        existingStorageRef: original.id,
      };
      const retained = await fs.readFile(path.join(directory, 'api-keys.json'), 'utf8');
      await expect(
        credentials.status(original.id, proof.fingerprint, proof.fingerprintKdf)
      ).resolves.toBe('credential_changed');
      await expect(credentials.readLegacyValue(original.id)).resolves.toBe(value);
      await expect(credentials.ensure(input)).rejects.toThrow(
        'Secure system credential storage is unavailable'
      );
      expect(await fs.readFile(path.join(directory, 'api-keys.json'), 'utf8')).toBe(retained);

      vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(true);
      vi.mocked(safeStorage.getSelectedStorageBackend).mockReturnValue('gnome_libsecret');
      vi.mocked(safeStorage.encryptString).mockImplementation((secret) =>
        Buffer.from(`TEST-sealed:${secret}`)
      );
      vi.mocked(safeStorage.decryptString).mockImplementation((secret) =>
        secret.toString().slice('TEST-sealed:'.length)
      );
      const restoredRef = await credentials.ensure(input);
      expect(restoredRef).not.toBe(original.id);
      const stored = JSON.parse(await fs.readFile(path.join(directory, 'api-keys.json'), 'utf8'));
      expect(stored).toHaveLength(2);
      expect(stored[0]).toEqual(JSON.parse(retained)[0]);
      expect(stored[1]).toMatchObject({ id: restoredRef, encryptionMethod: 'safeStorage' });
      await expect(
        credentials.readExact(restoredRef, proof.fingerprint, proof.fingerprintKdf)
      ).resolves.toEqual({
        storageRef: restoredRef,
        value,
        status: 'ready',
      });
      await expect(credentials.ensure({ ...input, existingStorageRef: restoredRef })).resolves.toBe(
        restoredRef
      );
      expect(
        JSON.parse(await fs.readFile(path.join(directory, 'api-keys.json'), 'utf8'))
      ).toHaveLength(2);
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  });

  it('routes managed credentials through their secure vault and preserves KDF verification', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'TEST-gateway-managed-vault-'));
    try {
      const apiKeys = new ApiKeyService(path.join(directory, 'ordinary'));
      const managedKeys = new ApiKeyService(path.join(directory, 'managed'), {
        requireSecureBackend: true,
      });
      const credentials = new GatewayCredentialStore(apiKeys, managedKeys);
      const value = 'TEST-synthetic-managed-gateway-key';
      const proof = await deriveSecretFingerprint(value);
      const input = {
        apiKey: value,
        keyFingerprint: proof.fingerprint,
        keyFingerprintKdf: proof.fingerprintKdf,
        teamName: 'TEST-team',
        memberName: 'TEST-managed-member',
        managed: true,
      };
      await expect(credentials.ensure(input)).rejects.toThrow(
        'Secure system credential storage is unavailable'
      );
      vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(true);
      vi.mocked(safeStorage.getSelectedStorageBackend).mockReturnValue('gnome_libsecret');
      vi.mocked(safeStorage.encryptString).mockImplementation((secret) =>
        Buffer.from(`TEST-sealed:${secret}`)
      );
      vi.mocked(safeStorage.decryptString).mockImplementation((secret) =>
        secret.toString().slice('TEST-sealed:'.length)
      );

      const storageRef = await credentials.ensure(input);
      expect(storageRef).toMatch(/^gettok:/);
      await expect(apiKeys.list()).resolves.toEqual([]);
      const stored = JSON.parse(
        await fs.readFile(path.join(directory, 'managed', 'api-keys.json'), 'utf8')
      );
      expect(stored).toEqual([
        expect.objectContaining({
          id: storageRef.slice(7),
          encryptionMethod: 'safeStorage',
        }),
      ]);
      await expect(
        credentials.readExact(storageRef, proof.fingerprint, proof.fingerprintKdf)
      ).resolves.toEqual({ storageRef, value, status: 'ready' });
      await expect(credentials.ensure({ ...input, existingStorageRef: storageRef })).resolves.toBe(
        storageRef
      );
      await expect(
        new GatewayCredentialStore(apiKeys).readExact(
          storageRef,
          proof.fingerprint,
          proof.fingerprintKdf
        )
      ).rejects.toThrow('cannot be decrypted');
      vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(false);
      await expect(
        credentials.readExact(storageRef, proof.fingerprint, proof.fingerprintKdf)
      ).rejects.toThrow('cannot be decrypted');
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  });

  it('reads retained managed fingerprints only through the secure vault without rewriting them', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'TEST-gateway-managed-legacy-'));
    try {
      vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(true);
      vi.mocked(safeStorage.getSelectedStorageBackend).mockReturnValue('gnome_libsecret');
      vi.mocked(safeStorage.encryptString).mockImplementation((secret) =>
        Buffer.from(`TEST-sealed:${secret}`)
      );
      vi.mocked(safeStorage.decryptString).mockImplementation((secret) =>
        secret.toString().slice('TEST-sealed:'.length)
      );
      const managedDirectory = path.join(directory, 'managed');
      const value = 'TEST-synthetic-retained-managed-key';
      const original = await new ApiKeyService(managedDirectory, {
        requireSecureBackend: true,
      }).save({ name: 'TEST managed', envVarName: 'TEST_MANAGED_KEY', value, scope: 'user' });
      const fingerprint = createHash('sha256').update(value, 'utf8').digest('hex');
      const storageRef = `gettok:${original.id}`;
      const storePath = path.join(managedDirectory, 'api-keys.json');
      const retained = await fs.readFile(storePath, 'utf8');
      const apiKeys = new ApiKeyService(path.join(directory, 'ordinary'));
      const ordinaryRead = vi.spyOn(apiKeys, 'readValueById');
      const managedKeys = new ApiKeyService(managedDirectory, { requireSecureBackend: true });
      const managedRead = vi.spyOn(managedKeys, 'readValueById');
      const managedSave = vi.spyOn(managedKeys, 'save');
      const credentials = new GatewayCredentialStore(apiKeys, managedKeys);

      await expect(credentials.status(storageRef, fingerprint)).resolves.toBe('ready');
      await expect(credentials.readExact(storageRef, fingerprint)).resolves.toEqual({
        storageRef,
        value,
        status: 'ready',
      });
      expect(managedRead).toHaveBeenCalledWith(original.id, { requireSecureBackend: true });
      for (const malformed of [
        'null',
        'false',
        JSON.stringify({ version: 2, salt: '0'.repeat(32) }),
      ]) {
        await expect(
          credentials.readExact(storageRef, fingerprint, JSON.parse(malformed))
        ).rejects.toThrow('Secret fingerprint invalid');
      }
      await expect(credentials.readExact(storageRef, '0'.repeat(64))).rejects.toThrow(
        'changed outside this binding'
      );
      await expect(credentials.readExact(storageRef, 'invalid-legacy-proof')).rejects.toThrow(
        'changed outside this binding'
      );
      await expect(
        new GatewayCredentialStore(apiKeys).readExact(storageRef, fingerprint)
      ).rejects.toThrow('cannot be decrypted');
      vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(false);
      await expect(credentials.readExact(storageRef, fingerprint)).rejects.toThrow(
        'cannot be decrypted'
      );
      expect(ordinaryRead).not.toHaveBeenCalled();
      expect(managedSave).not.toHaveBeenCalled();
      expect(await fs.readFile(storePath, 'utf8')).toBe(retained);
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  });

  it('refuses a legacy managed fingerprint backed by fallback storage', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'TEST-gateway-managed-fallback-'));
    try {
      const value = 'TEST-synthetic-fallback-managed-key';
      const original = await new ApiKeyService(directory).save({
        name: 'TEST fallback',
        envVarName: 'TEST_FALLBACK_KEY',
        value,
        scope: 'user',
      });
      const retained = await fs.readFile(path.join(directory, 'api-keys.json'), 'utf8');
      const credentials = new GatewayCredentialStore(
        new ApiKeyService(path.join(directory, 'ordinary')),
        new ApiKeyService(directory, { requireSecureBackend: true })
      );
      const fingerprint = createHash('sha256').update(value, 'utf8').digest('hex');
      await expect(credentials.readExact(`gettok:${original.id}`, fingerprint)).rejects.toThrow(
        'cannot be decrypted'
      );
      expect(await fs.readFile(path.join(directory, 'api-keys.json'), 'utf8')).toBe(retained);
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  });

  it.each(['ready', 'missing', 'unreadable'] as const)(
    'rechecks authority after a retained credential verification becomes %s',
    async (outcome) => {
      const value = 'TEST-synthetic-retained-authority-key';
      const proof = await deriveSecretFingerprint(value);
      const verification = Promise.withResolvers<void>();
      const save = vi.fn(async () => {
        throw new Error('TEST replacement write must not run');
      });
      const credentials = new GatewayCredentialStore({
        save,
        async readValueById() {
          await verification.promise;
          if (outcome === 'unreadable') throw new Error('TEST original vault unavailable');
          return outcome === 'missing' ? null : value;
        },
      });
      let current = true;
      const pending = credentials.ensure({
        apiKey: value,
        keyFingerprint: proof.fingerprint,
        keyFingerprintKdf: proof.fingerprintKdf,
        teamName: 'TEST-team',
        memberName: 'TEST-member',
        existingStorageRef: 'TEST-retained-record',
        assertCurrent() {
          if (!current) throw new Error('TEST binding authority expired');
        },
      });
      current = false;
      verification.resolve();
      await expect(pending).rejects.toThrow('TEST binding authority expired');
      expect(save).not.toHaveBeenCalled();
    }
  );

  it.each(['busy', 'failed'] as const)(
    'preserves a transient fingerprint %s failure without replacing a retained record',
    async (code) => {
      const save = vi.fn(async () => {
        throw new Error('TEST replacement write must not run');
      });
      const credentials = new GatewayCredentialStore({ save, readValueById: vi.fn() });
      const failure = new SecretFingerprintError(code);
      vi.spyOn(credentials, 'readExact').mockRejectedValue(failure);
      const input = {
        apiKey: 'TEST-synthetic-retained-key',
        keyFingerprint: 'a'.repeat(64),
        keyFingerprintKdf: { version: 1 as const, salt: 'b'.repeat(32) },
        teamName: 'TEST-team',
        memberName: 'TEST-member',
        existingStorageRef: 'TEST-retained-record',
      };

      await expect(
        credentials.status(input.existingStorageRef, input.keyFingerprint, input.keyFingerprintKdf)
      ).rejects.toBe(failure);
      await expect(credentials.ensure(input)).rejects.toBe(failure);
      expect(save).not.toHaveBeenCalled();
    }
  );

  it.each(['missing', 'unreadable'] as const)(
    'keeps explicit re-entry available when a retained record is %s',
    async (outcome) => {
      const save = vi.fn<ApiKeyService['save']>(async (request) => ({
        id: 'TEST-replacement-record',
        name: request.name,
        envVarName: request.envVarName,
        maskedValue: 'TEST-masked',
        scope: request.scope,
        createdAt: '2026-12-09T00:00:00.000Z',
      }));
      const credentials = new GatewayCredentialStore({
        save,
        async readValueById() {
          if (outcome === 'unreadable') throw new Error('TEST original vault unavailable');
          return null;
        },
      });
      const input = {
        apiKey: 'TEST-synthetic-reentered-key',
        keyFingerprint: 'a'.repeat(64),
        keyFingerprintKdf: { version: 1 as const, salt: 'b'.repeat(32) },
        teamName: 'TEST-team',
        memberName: 'TEST-member',
        existingStorageRef: 'TEST-retained-record',
      };

      await expect(
        credentials.status(input.existingStorageRef, input.keyFingerprint, input.keyFingerprintKdf)
      ).resolves.toBe(outcome === 'missing' ? 'credential_missing' : 'credential_changed');
      await expect(credentials.ensure(input)).resolves.toBe('TEST-replacement-record');
      expect(save).toHaveBeenCalledTimes(1);
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({ value: input.apiKey }),
        { requireSecureBackend: true }
      );
    }
  );
});
