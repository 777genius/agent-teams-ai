import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { deriveSecretFingerprint } from '@agent-teams/legacy-agent-host/management/secret-fingerprint';
import { ApiKeyService } from '@main/services/extensions/apikeys/ApiKeyService';
import { safeStorage } from 'electron';
import { describe, expect, it, vi } from 'vitest';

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
});
