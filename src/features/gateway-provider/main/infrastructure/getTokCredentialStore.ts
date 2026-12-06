import { createHash } from 'node:crypto';

import type { NativeTokenResult } from '@get-tok/native-client';
import type { ApiKeyService } from '@main/services/extensions/apikeys/ApiKeyService';

const marker = (id: string) => `GETTOK_AUTH_${createHash('sha256').update(id).digest('hex')}`;
export function getTokCredentialStore(
  vault: Pick<
    ApiKeyService,
    'getStorageStatus' | 'list' | 'readValueById' | 'replaceByEnvVarName' | 'delete'
  >
) {
  return {
    async available() {
      return (await vault.getStorageStatus()).encryptionMethod === 'os-keychain';
    },
    async read(grantId: string): Promise<NativeTokenResult | null> {
      const records = (await vault.list()).filter((entry) => entry.envVarName === marker(grantId));
      if (records.length > 1) throw new Error('GetTok credential state is ambiguous.');
      if (!records[0]) return null;
      const raw = await vault.readValueById(records[0].id);
      if (!raw) return null;
      const value = JSON.parse(raw) as NativeTokenResult;
      if (
        value.contractVersion !== 1 ||
        !value.accessToken ||
        !value.refreshToken ||
        value.connection.grantId !== grantId
      )
        throw new Error('Stored GetTok credentials are invalid.');
      return value;
    },
    async save(value: NativeTokenResult, signal?: AbortSignal) {
      await vault.replaceByEnvVarName(
        {
          name: 'GetTok native connection',
          envVarName: marker(value.connection.grantId),
          value: JSON.stringify(value),
          scope: 'user',
        },
        signal
      );
    },
    async clear(grantId: string) {
      for (const entry of await vault.list())
        if (entry.envVarName === marker(grantId)) await vault.delete(entry.id);
    },
  };
}
export type GetTokCredentialStore = ReturnType<typeof getTokCredentialStore>;
