import { describe, expect, it, vi } from 'vitest';

import { getTokCredentialStore } from '../../main/infrastructure/getTokCredentialStore';

import type { NativeTokenResult } from '@get-tok/native-client';
import type { ApiKeyService } from '@main/services/extensions/apikeys/ApiKeyService';

function fixture() {
  const vault = {
    getStorageStatus: vi.fn<ApiKeyService['getStorageStatus']>(),
    findIdsByEnvVarName: vi.fn<ApiKeyService['findIdsByEnvVarName']>(),
    readValueById: vi.fn<ApiKeyService['readValueById']>(),
    replaceByEnvVarName: vi.fn<ApiKeyService['replaceByEnvVarName']>(),
    deleteByEnvVarNames: vi.fn<ApiKeyService['deleteByEnvVarNames']>(),
  };
  return { vault, store: getTokCredentialStore(vault) };
}

describe('GetTok credential marker lookup', () => {
  it('decrypts only the exact matching grant record', async () => {
    const { vault, store } = fixture();
    const token: NativeTokenResult = {
      contractVersion: 1,
      accessToken: 'TEST-access',
      refreshToken: 'TEST-refresh',
      expiresAt: '2100-01-01T00:00:00Z',
      connection: {
        contractVersion: 1,
        accountId: 'TEST-account',
        grantId: 'TEST-grant',
        installationId: 'TEST-installation',
        revision: 1,
        capabilities: ['subscription:read'],
      },
    };
    vault.findIdsByEnvVarName.mockResolvedValue(['TEST-credential-id']);
    vault.readValueById.mockResolvedValue(JSON.stringify(token));

    await expect(store.read('TEST-grant')).resolves.toEqual(token);
    expect(vault.findIdsByEnvVarName).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^GETTOK_AUTH_[a-f0-9]{64}$/)
    );
    expect(vault.readValueById).toHaveBeenCalledExactlyOnceWith('TEST-credential-id');
  });

  it.each([{ ids: [] }, { ids: ['TEST-first', 'TEST-duplicate'] }])(
    'does not decrypt an absent or ambiguous marker ($ids)',
    async ({ ids }) => {
      const { vault, store } = fixture();
      vault.findIdsByEnvVarName.mockResolvedValue(ids);
      if (ids.length) await expect(store.read('TEST-grant')).rejects.toThrow('ambiguous');
      else await expect(store.read('TEST-grant')).resolves.toBeNull();
      expect(vault.readValueById).not.toHaveBeenCalled();
    }
  );

  it('deletes a revoked grant batch in one retriable marker operation', async () => {
    const { vault, store } = fixture();
    vault.deleteByEnvVarNames.mockRejectedValueOnce(new Error('TEST-durability-failure'));
    const grants = ['TEST-first', 'TEST-second'];
    await expect(store.clearMany(grants)).rejects.toThrow('TEST-durability-failure');
    await store.clearMany(grants);
    expect(vault.deleteByEnvVarNames).toHaveBeenCalledTimes(2);
    const markers = vault.deleteByEnvVarNames.mock.calls[0]?.[0];
    expect(markers).toHaveLength(2);
    expect(new Set(markers).size).toBe(2);
    expect(vault.deleteByEnvVarNames.mock.calls[1]?.[0]).toEqual(markers);
    expect(vault.findIdsByEnvVarName).not.toHaveBeenCalled();
    expect(vault.readValueById).not.toHaveBeenCalled();
  });
});
