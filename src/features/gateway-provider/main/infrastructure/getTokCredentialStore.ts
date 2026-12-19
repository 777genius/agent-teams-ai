import { createHash } from 'node:crypto';

import type { NativeTokenResult } from '@get-tok/native-client';
import type { ApiKeyService } from '@main/services/extensions/apikeys/ApiKeyService';

const marker = (id: string) => `GETTOK_AUTH_${createHash('sha256').update(id).digest('hex')}`;
export function getTokCredentialStore(
  vault: Pick<
    ApiKeyService,
    | 'getStorageStatus'
    | 'findIdsByEnvVarName'
    | 'readValueById'
    | 'replaceByEnvVarName'
    | 'deleteByEnvVarNames'
  >
) {
  return {
    async available() {
      return (await vault.getStorageStatus()).encryptionMethod === 'os-keychain';
    },
    async read(grantId: string): Promise<NativeTokenResult | null> {
      const records = await vault.findIdsByEnvVarName(marker(grantId));
      if (records.length > 1)
        throw new Error('Agent Teams AI subscription credential state is ambiguous.');
      if (!records[0]) return null;
      const raw = await vault.readValueById(records[0]);
      if (!raw) return null;
      const value = JSON.parse(raw) as NativeTokenResult;
      if (
        value.contractVersion !== 1 ||
        !value.accessToken ||
        !value.refreshToken ||
        value.connection.grantId !== grantId
      )
        throw new Error('Stored Agent Teams AI subscription credentials are invalid.');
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
      await vault.deleteByEnvVarNames([marker(grantId)]);
    },
    async clearMany(grantIds: readonly string[]) {
      await vault.deleteByEnvVarNames(grantIds.map(marker));
    },
  };
}
export type GetTokCredentialStore = ReturnType<typeof getTokCredentialStore>;
